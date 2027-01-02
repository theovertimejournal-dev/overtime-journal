// Run with: cd server && npm test   (needs `npm install` in the main folder too, for the browser client)
const test = require("node:test"), assert = require("node:assert"), http = require("http"), { pretendSupabase } = require("./pretendSupabase");
const START = 20000, profiles = {}, ledger = [];
for (const n of ["ann", "bob", "cat", "dan"]) profiles[n] = { username: n, bankroll: START };
pretendSupabase(profiles, ledger);
const { Server } = require("colyseus");
const { Client } = require("colyseus.js");
const { BlackjackRoom, TIME } = require("../rooms/BlackjackRoom");
console.log = () => {};

test.beforeEach(() => { Object.assign(TIME, { betting: 20, insurance: 40, beat: 0.005, nextHand: 15 }); for (const p of Object.values(profiles)) p.bankroll = START; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 5000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw Error("waited too long for " + what); await sleep(4); } };
const rooms = new Map();
class TestRoom extends BlackjackRoom {
    onCreate(o) { super.onCreate(o); rooms.set(this.roomId, this); }
    async onDispose() { await super.onDispose(); this.settled = true; }
}
let server, url;
test.before(async () => { server = new Server({ server: http.createServer(), greet: false }); server.define("blackjack", TestRoom).filterBy(["tier"]); await server.listen(0); url = "ws://localhost:" + server.transport.server.address().port; });
test.after(() => server.gracefullyShutdown(false));

async function join(name, at, options = {}) {
    const c = new Client(url), o = { token: "token-" + name, tier: "low", ...options };
    const room = at ? await c.joinById(at.roomId, o) : await c.create("blackjack", o);
    const p = { name, room, st: null, errors: [], results: [] };
    room.onMessage("*", () => {});
    room.onMessage("game_state", (s) => { p.st = s; });
    room.onMessage("error", (e) => p.errors.push(e.message));
    room.onMessage("payout_results", (r) => p.results.push(r));
    room.onLeave((code) => { p.left = code; });
    await until(() => p.st, "first state");
    return p;
}
const sit = async (p, seatIndex) => { p.room.send("sit_down", { seatIndex, buyIn: 500 }); await until(() => p.st.mySeat === seatIndex, p.name + " seated"); };
const close = async (r) => { r.onBeforeShutdown(); await until(() => r.settled, "room to close"); };
const bank = (n) => profiles[n].bankroll;
// Cards come off the end: player, dealer, player, dealer, then extras.
const stack = (r, ...cards) => { r.shoe.push(...cards.reverse()); };
async function dealt(...cards) {
    const a = await join("ann"), r = rooms.get(a.room.roomId);
    await sit(a, 0); stack(r, ...cards); a.room.send("place_bet", { amount: 100 });
    await until(() => r.handNumber === 1, "deal");
    return { a, r };
}

test("the server decides who you are, not the browser", async () => {
    for (const o of [{}, { token: "ann", userId: "ann" }, { token: 5 }]) await assert.rejects(new Client(url).create("blackjack", { tier: "low", ...o }));
    await assert.rejects(join("ann", null, { tier: "nope" }));
    const a = await join("ann", null, { userId: "bob", username: "bob" }), r = rooms.get(a.room.roomId);
    await sit(a, 0); assert.equal(r.seats[0].userId, "ann"); assert.equal(r.seats[0].username, "ann");
    const again = await join("ann", r); // a second window takes over the seat
    await until(() => a.left === 4001, "first window to close"); assert.equal(again.st.mySeat, 0);
    await close(r);
});

test("bad messages change nothing", async () => {
    const a = await join("ann"), r = rooms.get(a.room.roomId);
    for (const d of [{ seatIndex: "0", buyIn: 500 }, { seatIndex: 9, buyIn: 500 }, { seatIndex: 0 }, { seatIndex: 0, buyIn: "x" }]) a.room.send("sit_down", d);
    for (const t of ["sit_down", "stand_up", "place_bet", "hit", "stand", "double_down", "split", "chat", "emoji_reaction", "cut_card", "insurance"]) { a.room.send(t); a.room.send(t, 7); }
    await sleep(40); assert.ok(r.seats.every((s) => !s));
    await sit(a, 0); a.room.send("sit_down", { seatIndex: 1, buyIn: 500 });
    for (const amount of [-100, 0, 24, 251, 30.5, "100", null]) a.room.send("place_bet", { amount });
    await sleep(40); assert.equal(r.seats.filter(Boolean).length, 1); assert.equal(r.seats[0].bet, 0); assert.equal(bank("ann"), START);
    await close(r);
});

test("bets come out at once, and wins, losses, doubles and blackjacks pay right, once", async () => {
    for (const [cards, moves, change] of [
        [["Kh", "9h", "Qh", "8h"], ["stand"], 100],                 // 20 beats 17
        [["Kh", "9h", "6h", "9d"], ["stand"], -100],                // 16 loses to 18
        [["Kh", "9h", "8h", "9d"], ["stand"], 0],                   // push
        [["6h", "9h", "5h", "8h", "Kd"], ["double_down"], 200],     // 21 doubled
        [["8h", "9h", "8d", "8c", "Kd", "Ks"], ["split", "stand", "stand"], 200], // two 18s beat 17
        [["Ah", "9h", "Kh", "8h"], [], 150],                        // blackjack
        [["Ah", "Kd", "Kh", "Ac"], ["stand", "stand", "hit"], 0],   // both blackjack, and no second payout
    ]) {
        profiles.ann.bankroll = START;
        const { a, r } = await dealt(...cards);
        if (moves.length && change) assert.equal(bank("ann"), START - 100);
        for (const m of moves) { a.room.send(m, {}); await sleep(15); }
        await until(() => a.results.length, "payout"); await until(() => r.phase === "betting", "next hand"); await sleep(40);
        assert.equal(bank("ann"), START + change, cards.join()); assert.equal(a.results.length, 1); assert.equal(r.seats[0].chips, START + change);
        await close(r);
    }
});

test("insurance: taking it pays 2 to 1, and declining costs nothing", async () => {
    for (const [amount, change] of [[50, 0], [0, -100]]) {
        profiles.ann.bankroll = START; TIME.insurance = 1000;
        const { a, r } = await dealt("Kh", "Ah", "9h", "Kd");
        for (let i = 0; i < 3; i++) a.room.send("insurance", { amount });
        await until(() => r.phase === "betting", "next hand"); assert.equal(bank("ann"), START + change);
        await close(r);
    }
});

test("Bucks spent somewhere else can't be bet again, or come back", async () => {
    const a = await join("ann"), r = rooms.get(a.room.roomId);
    await sit(a, 0); profiles.ann.bankroll = 60; a.room.send("place_bet", { amount: 100 });
    await until(() => a.errors.length, "refusal"); assert.match(a.errors[0], /Not enough/); await until(() => r.phase === "betting", "betting");
    await a.room.leave(); await sleep(40); assert.equal(bank("ann"), 60);
    await close(r);
});

test("cutting the deck by hand lets the deal go on", async () => {
    const a = await join("ann"), r = rooms.get(a.room.roomId);
    await sit(a, 0); r.shoe = r.shoe.slice(0, 20); a.room.send("place_bet", { amount: 100 });
    await until(() => r.cutRequested, "cut request"); a.room.send("cut_card", { position: 170 });
    await until(() => r.handNumber === 1, "deal"); await close(r);
});

test("a server restart gives unfinished bets back", async () => {
    const { a, r } = await dealt("Kh", "9h", "6h", "9d");
    assert.equal(bank("ann"), START - 100); await close(r); assert.equal(bank("ann"), START); assert.ok(a);
});

test("hundreds of random hands: nothing freezes and every payout matches the screen", async () => {
    let seed = 11; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
    TIME.insurance = 5; TIME.nextHand = 1; TIME.beat = 0.001;
    const ps = [await join("ann")], r = rooms.get(ps[0].room.roomId); for (const n of ["bob", "cat", "dan"]) ps.push(await join(n, r));
    for (const [i, p] of ps.entries()) await sit(p, i);
    const end = Date.now() + 10000; let last = 0, moved = Date.now();
    await Promise.all(ps.map(async (p, i) => { while (Date.now() < end) {
        if (profiles[p.name].bankroll < 1000 && r.seats[i]) break;
        if (r.phase === "betting" && r.seats[i] && !r.seats[i].bet) p.room.send("place_bet", { amount: 25 * (1 + rnd(4)) });
        else if (r.cutRequested) p.room.send("cut_card", { position: rnd(260) });
        else if (r.currentSeat === i) { const k = rnd(10); p.room.send(k < 4 ? "hit" : k < 7 ? "stand" : k < 8 ? "split" : "double_down", {}); if (k > 6) p.room.send("hit"); }
        if (r.handNumber !== last) { last = r.handNumber; moved = Date.now(); } assert.ok(Date.now() - moved < 3000, "table froze");
        await sleep(3);
    } }));
    assert.ok(r.handNumber > 100, "only " + r.handNumber); await close(r); await sleep(20);
    for (const p of ps) {
        const won = ps[0].results.flatMap((x) => x.results).filter((x) => x.username === p.name).reduce((s, x) => s + x.chipChange, 0);
        assert.equal(bank(p.name), START + won, p.name);
    }
    process.stderr.write(`# ${r.handNumber} blackjack hands\n`);
});
