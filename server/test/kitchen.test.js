// Run with: cd server && npm test   (needs `npm install` in the main folder too, for the browser client)
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path"), http = require("http");
const { Server } = require("colyseus");
const { Client } = require("colyseus.js");
const { setUp } = require("./fakes");

const profiles = {};
for (const n of ["ann", "bob", "cat", "dan", "eve"]) profiles[n] = { username: n, bankroll: 20000 };
profiles.poor = { username: "poor", bankroll: 100 };
profiles.noname = { username: null, bankroll: 5000 };
const { KitchenRoom, TIME, ledger } = setUp(profiles);
Object.assign(TIME, { turn: 250, autoAct: 10, nextHand: 15, seatHold: 400, emptyRoom: 300 });
const normalShow = Date.now;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 8000) => { const t = normalShow(); while (!f()) { if (normalShow() - t > ms) throw Error("waited too long for " + what); await sleep(5); } };
const rooms = new Set();
class TestRoom extends KitchenRoom {
    async onCreate(o) { await super.onCreate(o); rooms.add(this); }
    get showUntil() { return 0; } set showUntil(_) {} // no screen to wait for
}
let server, port;
test.before(async () => { server = new Server({ server: http.createServer(), greet: false }); server.define("kitchen", TestRoom); await server.listen(0); port = server.transport.server.address().port; });
test.after(() => server.gracefullyShutdown(false));

async function join(name, code, tier = "rookie") {
    const c = new Client("ws://localhost:" + port), o = { token: "token-" + name, tier };
    const room = code ? await c.joinById(code, o) : await c.create("kitchen", o);
    const p = { name, room, st: null, log: [], notes: [], raw: [], emotes: [] };
    room.onMessage("batch", (b) => { p.raw.push(JSON.stringify(b)); p.st = b.st; p.log.push(...b.ev); if (p.bot && b.st.legal) p.bot(b.st); });
    room.onMessage("note", (n) => p.notes.push(n.text));
    room.onMessage("emote", (e) => p.emotes.push(e));
    room.onLeave((c) => { p.left = c; });
    await until(() => p.st, "first batch");
    return p;
}
const act = (p, kind, to) => p.room.send("act", { kind, to, turnId: p.st.turnId });
const sit = async (p, seat, buyIn = 500) => { p.room.send("sit", { seat, suit: 1, buyIn }); await until(() => p.st.me === seat, p.name + " seated"); };
const money = (r) => Object.values(profiles).reduce((s, p) => s + p.bankroll, 0) + (r ? r.table.p.reduce((s, q) => s + q.chips + q.total, 0) : 0);
const roomOf = (p) => [...rooms].find((r) => r.roomId === p.room.roomId);

test("the screen and the server use the same rules", () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, f), "utf8");
    assert.equal(read("../rooms/kitchenRules.js"), read("../../public/back-kitchen/js/rules.js"));
});

test("the door: no fake logins, no nameless players, no overdrafts", async () => {
    await assert.rejects(new Client("ws://localhost:" + port).create("kitchen", { token: "ann", userId: "ann" }));
    await assert.rejects(new Client("ws://localhost:" + port).create("kitchen", {}));
    await assert.rejects(join("noname"));
    await assert.rejects(join("ann", "NOPE2"));
    const p = await join("poor");
    for (const buyIn of [500, 199, 1001, -500, NaN, "500", null, 200.5]) p.room.send("sit", { seat: 0, buyIn });
    p.room.send("sit", { seat: 9, buyIn: 200 }); p.room.send("sit"); p.room.send("act", { kind: "fold" });
    await sleep(80);
    assert.equal(p.st.me, -1); assert.equal(profiles.poor.bankroll, 100); assert.equal(p.notes.filter((n) => /too much/.test(n)).length, 1);
    await p.room.leave();
});

test("two players racing for one seat: one sits, the other keeps their Bucks", async () => {
    const before = money(), a = await join("ann"), b = await join("bob", a.room.roomId);
    a.room.send("sit", { seat: 2, buyIn: 500 }); b.room.send("sit", { seat: 2, buyIn: 500 });
    a.room.send("sit", { seat: 3, buyIn: 500 }); // impatient double tap
    await sleep(120);
    const r = roomOf(a); assert.equal(r.seats.filter(Boolean).length, 1); assert.equal(money(r), before);
    await a.room.leave(); await b.room.leave(); await sleep(60); assert.equal(money(), before);
});

test("nobody is ever sent cards they shouldn't see", async () => {
    const a = await join("ann"), b = await join("bob", a.room.roomId), w = await join("eve", a.room.roomId);
    TIME.turn = 5000; await sit(a, 0); await sit(b, 1);
    await until(() => a.st.cards.length === 2 && b.st.cards.length === 2, "deal");
    const r = roomOf(a), cards = r.table.p.map((q) => [...q.cards]);
    for (const [p, hidden] of [[a, [1]], [b, [0]], [w, [0, 1]]]) for (const i of hidden) for (const c of cards[i]) assert.ok(!p.raw.join().includes(c), p.name + " was sent " + c);
    // wrong player, stale tap and nonsense all do nothing
    const cur = r.table.turn === 0 ? a : b, other = cur === a ? b : a, turn = r.turnId;
    act(other, "fold"); cur.room.send("act", { kind: "fold", turnId: turn - 1 }); act(cur, "raise", 1e9); act(cur, "raise", "50"); act(cur, "raise"); act(cur, "dance");
    await sleep(60); assert.equal(r.turnId, turn);
    // fold: still hidden
    act(cur, "fold"); await until(() => a.log.some((e) => e.t === "end"), "end");
    for (const [p, i] of [[a, 1], [b, 0]]) for (const c of cards[i]) assert.ok(!p.raw.join().includes(c));
    TIME.turn = 250; await a.room.leave(); await b.room.leave(); await w.room.leave(); await sleep(50);
});

test("all in: both hands go face up before the board is dealt", async () => {
    const before = money(), a = await join("ann"), b = await join("bob", a.room.roomId);
    for (const p of [a, b]) p.bot = (st) => act(p, st.legal.canRaise ? "raise" : st.legal.canCheck ? "check" : "call", st.legal.max);
    await sit(a, 0, 300); await sit(b, 3, 300);
    await until(() => a.log.some((e) => e.t === "end"), "end");
    const ev = a.log, rev = ev.find((e) => e.t === "reveal"); assert.deepEqual(Object.keys(rev.cards), ["0", "3"]);
    assert.ok(ev.indexOf(rev) < ev.findIndex((e) => e.t === "board"));
    a.bot = b.bot = null; await a.room.leave(); await b.room.leave(); await sleep(60); assert.equal(money(), before);
});

test("a dropped player keeps the seat, and comes back to the same chips and cards", async () => {
    TIME.turn = 3000; TIME.seatHold = 3000;
    const a = await join("ann"), b = await join("bob", a.room.roomId); await sit(a, 0); await sit(b, 1);
    await until(() => a.st.cards.length === 2, "deal"); const cards = a.st.cards;
    a.room.connection.close(); await until(() => b.st.seats[0].online === false, "drop seen");
    const a2 = await join("ann", b.room.roomId); assert.equal(a2.st.me, 0); assert.deepEqual(a2.st.cards, cards); assert.equal(a2.st.seats[0].online, true);
    const a3 = await join("ann", b.room.roomId); await until(() => a2.left, "old tab closed"); assert.equal(a2.left, 4001); assert.equal(a3.st.me, 0);
    await a3.room.leave(); await b.room.leave(); TIME.turn = 250; TIME.seatHold = 400; await sleep(50);
});

test("walking away: the clock plays for you, you sit out, then your chips go home", async () => {
    const before = money(), a = await join("ann"), b = await join("bob", a.room.roomId); await sit(a, 0); await sit(b, 1);
    await until(() => a.st.seats.some((s) => s && s.away), "away"); await sleep(400);
    const hand = a.st.hand, lazy = [a, b].filter((p) => p.st.seats[p.st.me].away); assert.ok(lazy.length);
    await sleep(100); assert.equal(a.st.hand, hand, "no new hand is dealt to someone who is away");
    lazy.forEach((p) => p.room.send("back")); await until(() => a.st.hand > hand, "next hand");
    a.room.connection.close(); b.room.connection.close(); await sleep(1600); // longer than the seat hold, then the room closes
    assert.equal(money(), before); assert.ok(![...rooms].some((r) => r.roomId === a.room.roomId && !r.closing));
});

test("emotes reach everyone, but not too often", async () => {
    const a = await join("ann"), b = await join("bob", a.room.roomId); await sit(a, 2);
    for (let i = 0; i < 5; i++) a.room.send("emote", { k: "shake" }); a.room.send("emote", { k: "<b>" }); b.room.send("emote", { k: "slam" });
    await sleep(60); assert.deepEqual(b.emotes, [{ seat: 2, k: "shake" }]); await a.room.leave(); await b.room.leave(); await sleep(60);
});

test("server restart in the middle of a hand pays back stacks and bets", async () => {
    TIME.turn = 5000; const before = money(), a = await join("ann"), b = await join("bob", a.room.roomId); await sit(a, 0); await sit(b, 1);
    await until(() => a.st.pot > 0, "blinds"); await roomOf(a).disconnect(); await sleep(60); assert.equal(money(), before); TIME.turn = 250;
});

test("four robots, hundreds of hands, people dropping, leaving and rebuying: no Buck appears or vanishes", async () => {
    TIME.nextHand = 1; const start = normalShow(), names = ["ann", "bob", "cat", "dan"], floors = () => ledger.filter((l) => l.type === "bankroll_floor").reduce((s, l) => s + l.amount, 0);
    const before = money() - floors(); let code = null, drops = 0, leaves = 0; const ps = {};
    const play = (p) => { p.bot = (st) => { const L = st.legal, k = Math.random(); if (Math.random() < .004) return; if (L.canRaise && k < .25) act(p, "raise", k < .06 ? L.max : Math.min(L.max, L.min + Math.floor(Math.random() * 60))); else if (L.canCheck) act(p, "check"); else act(p, k < .55 ? "fold" : "call"); }; if (p.st.legal) p.bot(p.st); };
    const arrive = async (n) => { const p = ps[n] = await join(n, code); code ??= p.room.roomId; play(p); return p; };
    for (const n of names) await arrive(n);
    const r = roomOf(ps.ann); TIME.turn = 60;
    while (normalShow() - start < 7000) {
        for (const n of names) { const p = ps[n], st = p.st, i = st.me;
            if (i < 0) p.room.send("sit", { seat: st.seats.findIndex((s) => !s), suit: 0, buyIn: 200 + Math.floor(Math.random() * 800) });
            else if (st.seats[i].away) p.room.send("back"); else if (!st.seats[i].in && st.seats[i].chips === 0) p.room.send("rebuy", { amount: 200 });
            const k = Math.random();
            if (k < .01) { drops++; p.room.connection.close(); await arrive(n); } else if (k < .02) { leaves++; await p.room.leave(); await arrive(n); } else if (k < .03 && i >= 0) { leaves++; p.room.send("stand"); }
        }
        await sleep(12);
    }
    const hands = r.table.hand; names.forEach((n) => { ps[n].bot = null; }); for (const n of names) await ps[n].room.leave(); await sleep(1500);
    console.log({ hands, drops, leaves }); assert.ok(hands > 60, "hands " + hands);
    assert.deepEqual(r.seats, [null, null, null, null]); assert.equal(money(r) - floors(), before);
});
