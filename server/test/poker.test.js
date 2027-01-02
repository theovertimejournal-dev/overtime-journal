// Run with: cd server && npm test   (needs `npm install` in the main folder too, for the browser client)
const test = require("node:test"), assert = require("node:assert"), http = require("http"), Module = require("module");

// ── A pretend Supabase. Login tokens are simply "token-<user id>". ──────────
const profiles = {}, ledger = [];
const START = 20000;
for (const n of ["ann", "bob", "cat", "dan", "eve", "fay"]) profiles[n] = { username: n, bankroll: START };
profiles.poor = { username: "poor", bankroll: 100 };
const supabase = {
    auth: { getUser: async (t) => (t.startsWith("token-") ? { data: { user: { id: t.slice(6) } }, error: null } : { data: {}, error: { message: "bad token" } }) },
    from() {
        const where = [];
        let patch = null;
        const run = async () => {
            await new Promise((r) => setTimeout(r, Math.random() * 4));
            const hit = Object.entries(profiles).filter(([id, p]) => where.every(([k, v]) => (k === "user_id" ? id : p[k]) === v));
            return { data: hit.map(([, p]) => ({ ...Object.assign(p, patch) })), error: null };
        };
        const q = {
            select: () => q, update: (x) => { patch = x; return q; },
            eq: (k, v) => { where.push([k, v]); return q; }, is: (k, v) => q.eq(k, v),
            single: async () => { const { data } = await run(); return data[0] ? { data: data[0], error: null } : { data: null, error: { code: "PGRST116" } }; },
            insert: async (row) => { ledger.push(row); return { error: null }; },
            then: (ok, no) => run().then(ok, no),
        };
        return q;
    },
};
const load = Module._load;
Module._load = (name, ...rest) => (name === "@supabase/supabase-js" ? { createClient: () => supabase } : load(name, ...rest));
const { Server } = require("colyseus");
const { Client } = require("colyseus.js");
const { PokerRoom, TIME } = require("../rooms/PokerRoom");
Module._load = load;
console.log = () => {};

const NORMAL = { turn: 30, showdown: 40, foldedOut: 30, seatHold: 400 };
test.beforeEach(() => Object.assign(TIME, NORMAL));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 6000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw Error("waited too long for " + what); await sleep(5); } };
const rooms = new Map();
class TestRoom extends PokerRoom { onCreate(o) { super.onCreate(o); rooms.set(this.roomId, this); }
    async onDispose() { await super.onDispose(); this.settled = true; } }
let server, url;
test.before(async () => {
    server = new Server({ server: http.createServer(), greet: false });
    server.define("poker", TestRoom).filterBy(["tier"]);
    await server.listen(0);
    url = "ws://localhost:" + server.transport.server.address().port;
});
test.after(() => server.gracefullyShutdown(false));

async function join(name, at, options = {}) {
    const c = new Client(url), o = { token: "token-" + name, tier: "rookie", ...options };
    const room = at ? await c.joinById(at.roomId, o) : await c.create("poker", o);
    const p = { name, room, st: null, errors: [], raw: [], results: [] };
    room.onMessage("*", () => {});
    room.onMessage("game_state", (s) => { p.raw.push(JSON.stringify(s)); p.st = s; });
    room.onMessage("error", (e) => p.errors.push(e.message));
    room.onMessage("showdown", (r) => p.results.push(r));
    room.onLeave((code) => { p.left = code; });
    await until(() => p.st, "first state");
    return p;
}
const sit = async (p, seatIndex, buyIn = 500) => { p.room.send("sit_down", { seatIndex, buyIn }); await until(() => p.st.mySeat === seatIndex, p.name + " seated"); };
async function table(...names) {
    const a = await join(names[0]), r = rooms.get(a.room.roomId), ps = [a];
    for (const n of names.slice(1)) ps.push(await join(n, r));
    TIME.showdown = TIME.foldedOut = 1e6; // one hand at a time
    r.canPlay = () => false;
    for (const [i, p] of ps.entries()) await sit(p, i);
    delete r.canPlay;
    r.tryStartNewHand();
    return { r, ps };
}
const drop = (r, seat) => r.clients.find((c) => c.sessionId === r.seats[seat].sessionId).ref.terminate();
// Every Buck there is: in the bank, on the table, in the pot, or taken as rake (minus free top-ups).
const money = (...rs) => Object.values(profiles).reduce((s, p) => s + p.bankroll, 0)
    - ledger.filter((l) => l.type === "bankroll_floor").reduce((s, l) => s + l.amount, 0)
    + rs.reduce((s, r) => s + r.rakeCollected + r.seats.reduce((t, p) => t + (p ? p.chips : 0), 0)
        + (r.handRunning() ? r.pot : 0), 0);
const closed = async (r) => { for (const c of [...r.clients]) c.leave(4000); await until(() => r.settled, "room to close"); };

test("the server decides who you are, not the browser", async () => {
    for (const o of [{}, { token: "ann", userId: "ann" }, { token: null }, { token: { a: 1 } }])
        await assert.rejects(new Client(url).create("poker", { tier: "rookie", ...o }));
    const p = await join("ann", null, { userId: "bob", username: "bob" });
    await sit(p, 0);
    const r = rooms.get(p.room.roomId);
    assert.equal(r.seats[0].userId, "ann"); assert.equal(r.seats[0].username, "ann");
    assert.equal(profiles.ann.bankroll, START - 500); assert.equal(profiles.bob.bankroll, START);
    await closed(r); assert.equal(profiles.ann.bankroll, START);
});

test("every tier plays at its own blinds, and unknown tiers are refused", async () => {
    for (const [tier, blinds] of [["rookie", [5, 10]], ["regular", [25, 50]], ["high_roller", [100, 200]]]) {
        const p = await join("ann", null, { tier });
        assert.deepEqual(p.st.blinds, blinds); await closed(rooms.get(p.room.roomId));
    }
    await assert.rejects(join("ann", null, { tier: "highroller" }));
    await assert.rejects(join("ann", null, { tier: "toString" }));
    const lobby = require("fs").readFileSync(require("path").join(__dirname, "../../src/pages/PokerLobby.jsx"), "utf8");
    for (const tier of ["rookie", "regular", "high_roller"]) assert.match(lobby, new RegExp(`^  ${tier}: \\{`, "m"));
});

test("bad amounts and double taps never move Bucks", async () => {
    const before = money(), p = await join("ann"), r = rooms.get(p.room.roomId);
    for (const buyIn of [-500, 199, 1001, "500", 200.5, null, undefined]) p.room.send("sit_down", { seatIndex: 0, buyIn });
    for (const seatIndex of [-1, 6, "0", 0.5, null]) p.room.send("sit_down", { seatIndex, buyIn: 500 });
    for (const t of ["sit_down", "raise", "chat", "add_chips", "emoji_reaction", "stand_up"]) { p.room.send(t); p.room.send(t, 7); }
    await sleep(60); assert.equal(profiles.ann.bankroll, START);
    for (let i = 0; i < 4; i++) p.room.send("sit_down", { seatIndex: i, buyIn: 500 });
    await sleep(60); assert.equal(r.seats.filter(Boolean).length, 1); assert.equal(money(r), before);
    for (const amount of [-100, 0, "50", 1.5, 501, null]) p.room.send("add_chips", { amount });
    await sleep(60); assert.equal(r.seats[0].chips, 500);
    p.room.send("add_chips", { amount: 500 }); await until(() => r.seats[0].chips === 1000, "chips");
    assert.equal(money(r), before);
    const poor = await join("poor", r); poor.room.send("sit_down", { seatIndex: 1, buyIn: 200 });
    await until(() => poor.errors.length, "refusal"); assert.match(poor.errors[0], /Not enough/);
    await closed(r); assert.equal(money(), before);
});

test("wrong moves change nothing, and the clock keeps running", async () => {
    TIME.turn = 1;
    const { r, ps } = await table("ann", "bob", "cat"), turn = r.currentTurn, pot = r.pot;
    const cur = ps[turn], other = ps[(turn + 1) % 3];
    other.room.send("fold"); cur.room.send("check");
    for (const amount of [undefined, "90", -5, 11, 20.5]) cur.room.send("raise", { amount });
    await sleep(100);
    assert.equal(r.currentTurn, turn); assert.equal(r.pot, pot); assert.ok(r.seats.every((s) => !s || Number.isInteger(s.chips)));
    await until(() => r.currentTurn !== turn, "the clock to fold them"); assert.equal(r.seats[turn].status, "folded");
    await closed(r);
});

test("dropping on your turn doesn't freeze the hand", async () => {
    TIME.turn = 1; TIME.seatHold = 5000;
    const { r } = await table("ann", "bob", "cat"), turn = r.currentTurn;
    drop(r, turn); await until(() => !r.seats[turn].connected, "drop");
    await until(() => r.currentTurn !== turn, "play to move on", 2500);
    assert.equal(r.seats[turn].status, "folded"); assert.ok(r.handRunning());
    await closed(r);
});

test("a seat given up on your turn doesn't freeze the hand either", async () => {
    TIME.seatHold = 50;
    const before = money();
    const { r } = await table("ann", "bob", "cat"), turn = r.currentTurn;
    drop(r, turn); await until(() => !r.seats[turn], "seat to open");
    assert.ok(r.handRunning()); assert.notEqual(r.currentTurn, turn); assert.ok(r.seats[r.currentTurn]);
    await sleep(40); assert.equal(money(r), before);
    await closed(r);
});

test("a dropped player who returns gets the same seat, chips and cards without paying again", async () => {
    TIME.seatHold = 5000;
    const { r, ps } = await table("ann", "bob"), cards = r.seats[0].holeCards, bank = profiles.ann.bankroll;
    drop(r, 0); await until(() => ps[1].st.seats[0].status === "disconnected", "drop shown");
    const back = await join("ann", r);
    assert.equal(back.st.mySeat, 0); assert.deepEqual(back.st.seats[0].holeCards, cards);
    assert.equal(profiles.ann.bankroll, bank); assert.equal(r.seats[0].connected, true);
    const second = await join("ann", r); // a second window takes over from the first
    await until(() => back.left === 4001, "first window to close"); assert.equal(second.st.mySeat, 0); assert.equal(r.seats[0].connected, true);
    await closed(r);
});

test("leaving the last opponent pays the pot once", async () => {
    const before = money(), { r, ps } = await table("ann", "bob");
    ps[0].room.send("stand_up"); await until(() => r.phase === "showdown", "award");
    const chips = r.seats[1].chips;
    for (const m of ["check", "call", "all_in", "fold"]) ps[1].room.send(m);
    await sleep(50); assert.equal(r.seats[1].chips, chips); assert.equal(money(r), before);
    assert.deepEqual(ps[1].st.seats[1].status, "active");
    ps[1].room.send("stand_up"); await sleep(50); assert.equal(money(r), before);
    await closed(r); assert.equal(money(r), before);
});

test("leaving while all in still plays for the pot", async () => {
    const before = money(), { r, ps } = await table("ann", "bob", "cat");
    const first = r.currentTurn;
    ps[first].room.send("all_in"); await until(() => r.seats[first].status === "allin", "all in");
    ps[first].room.send("stand_up"); await sleep(40);
    assert.ok(r.seats[first].leaving);
    TIME.showdown = 20;
    for (let n = 0; n < 2; n++) { const t = r.currentTurn; ps[t].room.send("call"); await until(() => r.currentTurn !== t, "call"); }
    await until(() => !r.seats[first], "seat to open"); await sleep(40);
    assert.equal(money(r), before);
    await closed(r);
});

test("nobody is sent cards they shouldn't see", async () => {
    const { r, ps } = await table("ann", "bob"), w = await join("eve", r);
    const cards = [0, 1].map((i) => r.seats[i].holeCards);
    ps[r.currentTurn].room.send("fold"); await until(() => ps[0].st.phase === "showdown", "end"); await sleep(30);
    for (const [p, hidden] of [[ps[0], [1]], [ps[1], [0]], [w, [0, 1]]])
        for (const i of hidden) for (const c of cards[i]) assert.ok(!p.raw.join().includes(`"${c}"`), `${p.name} was sent ${c}`);
    await closed(r);
});

test("a server restart in the middle of a hand gives everyone their bets back", async () => {
    const before = money(), { r, ps } = await table("ann", "bob", "cat");
    ps[r.currentTurn].room.send("raise", { amount: 200 }); await until(() => r.pot > 200, "raise");
    const first = ps.find((p, i) => r.seats[i].lastAction === "raise");
    first.room.send("stand_up"); await until(() => r.seats.filter(Boolean).length === 2, "leaver");
    r.onBeforeShutdown(); await until(() => r.settled, "close");
    assert.equal(money(), before);
    for (const p of ps) assert.equal(profiles[p.name].bankroll, START - (ledger.filter((l) => l.user_id === p.name).reduce((s, l) => s - l.amount, 0)));
});

test("hundreds of random hands: nothing freezes, and no Buck is made or lost", async () => {
    Object.assign(TIME, { turn: 1, showdown: 0, foldedOut: 0, seatHold: 60 });
    let seed = 7; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
    const names = ["ann", "bob", "cat", "dan", "eve", "fay"], before = money();
    const host = await join("ann"), r = rooms.get(host.room.roomId);
    const at = { ann: host }; r.autoDispose = false;
    const end = Date.now() + 12000; let lastHand = 0, lastMove = Date.now(), drops = 0;
    const bot = async (name, i) => {
        while (Date.now() < end) {
            const p = at[name] && at[name].left === undefined ? at[name] : (at[name] = await join(name, r));
            const st = p.st, me = st.mySeat, roll = rnd(1000);
            if (me === null) { if (st.seats[i] === null) p.room.send("sit_down", { seatIndex: i, buyIn: 200 + 10 * rnd(40) }); await sleep(8); }
            else if (roll < 4) { p.room.send("stand_up"); await sleep(8); }
            else if (roll < 8 && r.seats[me] && r.seats[me].userId === name && r.seats[me].connected) { drops++; drop(r, me); await until(() => p.left !== undefined, "drop"); await sleep(rnd(120)); }
            else if (st.seats[me].chips === 0 && st.seats[me].status === "sitting_out") { p.room.send("add_chips", { amount: 300 }); await sleep(8); }
            else if (st.currentTurn === me) {
                const k = rnd(20);
                p.room.send(...(k < 3 ? ["fold"] : k < 5 ? ["all_in"] : k < 8 ? ["raise", { amount: 10 * (1 + rnd(40)) }] : k < 14 ? ["call"] : ["check"]));
            }
            await sleep(2);
        }
    };
    const watch = (async () => { while (Date.now() < end) { if (r.handNumber !== lastHand) { lastHand = r.handNumber; lastMove = Date.now(); } assert.ok(Date.now() - lastMove < 7000, "table froze"); assert.ok(r.seats.every((s) => !s || (Number.isInteger(s.chips) && s.chips >= 0))); await sleep(20); } })();
    await Promise.all([watch, ...names.map(bot)]);
    assert.ok(r.handNumber > 100, "only " + r.handNumber + " hands"); assert.ok(drops > 5);
    r.autoDispose = true; r.onBeforeShutdown(); await until(() => r.settled, "close");
    assert.equal(money() + r.rakeCollected, before);
    process.stderr.write(`# ${r.handNumber} hands, ${drops} drops\n`);
});
