/**
 * KitchenRoom.js — The Back Kitchen, the 3D Texas Hold'em table.
 *
 * The rules live in kitchenRules.js. This file is the door and the clock: who is
 * sitting where, whose turn it is, how long they have, and who may see what.
 *
 * Each seat belongs to one animal: 0 Sal (rat), 1 The Don (tiger),
 * 2 Jitters (chihuahua), 3 Slick (crocodile).
 *
 * Everything goes out as a "batch": { ev, st }. `ev` is what just happened, for
 * the screen to act out. `st` is the whole table afterwards, so a phone that was
 * asleep can always catch up from the latest batch alone. A player's own cards
 * are only ever put in their own batch.
 */

const crypto = require("crypto");
const { Room, matchMaker, ServerError } = require("colyseus");
const { Table } = require("./kitchenRules");

const TIERS = {
    rookie:      { blinds: [5, 10],    minBuy: 200,  maxBuy: 1000  },
    regular:     { blinds: [25, 50],   minBuy: 1000, maxBuy: 5000  },
    high_roller: { blinds: [100, 200], minBuy: 5000, maxBuy: 10000 },
};
const SEATS = 4;
const SUIT_COLOURS = 7;
const EMOTES = ["shake", "laugh", "slam", "stare"];
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const REPLACED = 4001; // close code: the same player opened the table somewhere else

const TIME = {
    turn: 30000,        // to act
    autoAct: 1500,      // to act for someone who has left or is away
    nextHand: 3500,
    seatHold: 180000,   // a dropped player keeps the seat this long
    emptyRoom: 600000,  // an invite link stays good this long with nobody there
    emote: 1200,
};

// Roughly how long the screen takes to act out each event, so the shot clock
// doesn't eat into a player's 30 seconds while chips are still flying.
const SHOW = {
    hand: () => 500, blind: () => 750, deal: (e) => 600 + e.seats.length * 220, turn: () => 0,
    act: (e, bb) => (e.allin && e.amt >= bb * 10 ? 3800 : 900), refund: () => 1700, collect: () => 550,
    board: (e) => 1700 + e.cards.length * 300 + (e.runout ? 700 : 0), reveal: (e) => 900 + e.seats.length * 500,
    hands: (e) => (Object.values(e.hands).some((h) => h.score[0] >= 5) ? 3200 : 800), win: () => 4200, end: (e) => (e.out.length ? 2200 : 0),
};

class KitchenRoom extends Room {
    async onCreate(options) {
        this.tier = Object.hasOwn(TIERS, options.tier) ? options.tier : "rookie";
        this.config = TIERS[this.tier];
        this.maxClients = 12; // four seats and a few people watching
        this.autoDispose = false; // phones drop off while sharing the link; see checkEmpty()
        this.seats = new Array(SEATS).fill(null);
        this.pending = new Set(); // users whose buy-in is being paid right now
        this.unfinished = new Set(); // work the room must see through before it closes
        this.turnId = 0;
        this.deadline = 0;
        this.showUntil = 0;

        const [sb, bb] = this.config.blinds;
        this.table = new Table({
            players: new Array(SEATS).fill({ name: "", chips: 0 }),
            sb, bb, rnd: (n) => crypto.randomInt(n),
        });

        do {
            this.roomId = Array.from({ length: 5 }, () => CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)]).join("");
        } while ((await matchMaker.query({ roomId: this.roomId })).length);
        await this.setPrivate(true); // by invite only, so it never shows up in a list

        const on = (type, fn) => this.onMessage(type, (client, data) =>
            this.track((async () => fn.call(this, client, data || {}))().catch((err) => {
                console.error(`KitchenRoom ${type}:`, err.message);
                client.send("note", { text: "That didn't go through. Try again." });
                this.sendTo(client);
            })));
        on("sit", this.onSit);
        on("act", this.onAct);
        on("rebuy", this.onRebuy);
        on("back", this.onBack);
        on("emote", this.onEmote);
        on("stand", (client) => this.standUp(this.seatOf(client)));

        this.checkEmpty();
    }

    // ── Who is at the door ──────────────────────────────────────────────────

    // The browser hands over its login token and we ask Supabase who that is.
    // A user id sent by the browser is never trusted.
    async onAuth(client, options) {
        const userId = await KitchenRoom.identify(options && options.token);
        if (!userId) throw new ServerError(401, "Sign in again to play.");
        const profile = await KitchenRoom.wallet.read(userId);
        if (!profile || !profile.username) throw new ServerError(403, "Pick a username first.");
        return { userId, name: profile.username, bank: profile.bankroll || 0 };
    }

    onJoin(client, options, auth) {
        client.userData = { ...auth, emoteAt: 0 };
        for (const other of [...this.clients]) {
            if (other !== client && other.userData && other.userData.userId === auth.userId) other.leave(REPLACED);
        }
        const i = this.seats.findIndex((s) => s && s.userId === auth.userId);
        if (i >= 0) {
            const s = this.seats[i];
            clearTimeout(s.holdTimer);
            s.sessionId = client.sessionId;
            s.online = true;
            s.away = false;
            this.broadcastBatch([]);
            this.maybeDeal();
        } else {
            this.sendTo(client);
        }
    }

    onLeave(client, consented) {
        const i = this.seatOf(client);
        if (i >= 0) {
            if (consented) {
                this.standUp(i);
            } else {
                const s = this.seats[i];
                s.online = false;
                s.holdTimer = setTimeout(() => { if (this.seats[i] === s) this.standUp(i); }, TIME.seatHold);
                this.broadcastBatch([]);
            }
        }
        this.checkEmpty();
    }

    track(promise) {
        this.unfinished.add(promise);
        promise.finally(() => this.unfinished.delete(promise));
    }

    checkEmpty() {
        clearTimeout(this.emptyTimer);
        this.emptyTimer = setTimeout(() => {
            if (this.clients.length || this.seats.some(Boolean)) this.checkEmpty();
            else this.disconnect();
        }, TIME.emptyRoom);
    }

    // ── Sitting down, buying chips, leaving ─────────────────────────────────

    seatOf(client) {
        return this.seats.findIndex((s) => s && s.sessionId === client.sessionId);
    }

    async pay(client, amount, type) {
        const { userId } = client.userData;
        if (this.pending.has(userId)) return false;
        this.pending.add(userId);
        try {
            const paid = await KitchenRoom.wallet.take(userId, amount, type, `The Back Kitchen (${this.tier} table)`);
            client.userData.bank = paid.bank;
            if (!paid.ok) client.send("note", { text: `You have ${paid.bank.toLocaleString("en-US")} OTJ Bucks, so that's too much.` });
            return paid.ok;
        } finally {
            this.pending.delete(userId);
        }
    }

    validBuyIn(amount, held = 0) {
        return Number.isInteger(amount) && amount >= this.config.minBuy && held + amount <= this.config.maxBuy;
    }

    async onSit(client, { seat, suit, buyIn }) {
        const { userId, name } = client.userData;
        const free = () => Number.isInteger(seat) && seat >= 0 && seat < SEATS && !this.seats[seat]
            && !this.seats.some((s) => s && s.userId === userId);
        if (!free()) { client.send("note", { text: "Somebody just took that seat." }); return this.sendTo(client); }
        if (!this.validBuyIn(buyIn)) return this.sendTo(client);
        if (!(await this.pay(client, buyIn, "poker_buyin"))) return this.sendTo(client);

        // Paying took a moment, so look again before handing over the chair.
        const here = this.clients.includes(client);
        if (this.closing || !here || !free()) {
            const back = await KitchenRoom.wallet.give(userId, buyIn, "poker_cashout", "The Back Kitchen buy-in returned");
            if (here) {
                if (back.ok) client.userData.bank = back.bank;
                client.send("note", { text: "Somebody just took that seat. Your Bucks are back." });
                this.sendTo(client);
            }
            return;
        }
        this.seats[seat] = {
            userId, name, sessionId: client.sessionId,
            suit: Number.isInteger(suit) && suit >= 0 && suit < SUIT_COLOURS ? suit : 0,
            online: true, away: false, leaving: false, holdTimer: null,
        };
        this.table.p[seat].chips = buyIn;
        this.broadcastBatch([]);
        this.maybeDeal();
    }

    async onRebuy(client, { amount }) {
        const i = this.seatOf(client);
        if (i < 0) return;
        const seat = this.seats[i], q = this.table.p[i];
        const allowed = () => this.seats[i] === seat && !seat.leaving && !this.inHand(i) && q.chips === 0;
        if (!allowed() || !this.validBuyIn(amount)) return this.sendTo(client);
        if (!(await this.pay(client, amount, "poker_addon"))) return this.sendTo(client);
        if (this.closing || !allowed()) {
            await KitchenRoom.wallet.give(seat.userId, amount, "poker_cashout", "The Back Kitchen add-on returned");
            return;
        }
        q.chips = amount;
        seat.away = false;
        this.broadcastBatch([]);
        this.maybeDeal();
    }

    onBack(client) {
        const i = this.seatOf(client);
        if (i < 0) return;
        this.seats[i].away = false;
        this.broadcastBatch([]);
        this.maybeDeal();
    }

    // In the middle of a hand the chair stays taken until the hand is over,
    // because the chips already in the pot are still being played for.
    standUp(i) {
        const s = this.seats[i];
        if (!s || s.leaving) return;
        s.leaving = true;
        if (this.inHand(i)) {
            if (this.table.phase === "bet" && this.table.turn === i) this.armClock();
            this.broadcastBatch([]);
        } else {
            this.cashOut(i);
            this.broadcastBatch([]);
        }
    }

    cashOut(i) {
        const s = this.seats[i], q = this.table.p[i], chips = q.chips;
        clearTimeout(s.holdTimer);
        this.seats[i] = null;
        q.chips = 0;
        q.cards = [];
        q.folded = true;
        if (!chips) return;
        const client = this.clients.find((c) => c.sessionId === s.sessionId);
        this.track(KitchenRoom.wallet.give(s.userId, chips, "poker_cashout", `The Back Kitchen cashout (${this.tier} table)`).then((r) => {
            if (client && r.ok && this.clients.includes(client)) { client.userData.bank = r.bank; this.sendTo(client); }
        }));
    }

    onEmote(client, { k }) {
        const i = this.seatOf(client), now = Date.now();
        if (i < 0 || !EMOTES.includes(k) || now - client.userData.emoteAt < TIME.emote) return;
        client.userData.emoteAt = now;
        this.broadcast("emote", { seat: i, k });
    }

    // ── Playing ─────────────────────────────────────────────────────────────

    inHand(i) {
        return this.table.phase === "bet" && !this.table.p[i].folded;
    }

    ready(i) {
        const s = this.seats[i];
        return s && s.online && !s.away && !s.leaving && this.table.p[i].chips > 0;
    }

    readyCount() {
        return this.seats.filter((_, i) => this.ready(i)).length;
    }

    maybeDeal() {
        if (this.closing || this.dealTimer || this.table.phase !== "idle" || this.readyCount() < 2) return;
        this.dealTimer = setTimeout(() => {
            this.dealTimer = null;
            if (!this.closing && this.table.phase === "idle" && this.readyCount() >= 2) this.deal();
        }, Math.max(0, this.showUntil - Date.now()) + TIME.nextHand);
    }

    deal() {
        // The rules deal in everyone who has chips, so set the chips of anyone
        // sitting this one out to the side for a moment.
        const aside = this.table.p.map((q, i) => (this.ready(i) ? 0 : q.chips));
        aside.forEach((n, i) => { if (n) this.table.p[i].chips = 0; });
        const ev = this.table.startHand();
        aside.forEach((n, i) => { if (n) this.table.p[i].chips = n; });
        this.played(ev);
    }

    onAct(client, { kind, to, turnId }) {
        const i = this.seatOf(client);
        // turnId stops a late or doubled tap from counting as the next decision.
        if (i < 0 || this.table.phase !== "bet" || this.table.turn !== i || turnId !== this.turnId) return this.sendTo(client);
        this.seats[i].away = false;
        let ev;
        try { ev = this.table.act(kind, to); } catch { return this.sendTo(client); }
        this.played(ev);
    }

    played(ev) {
        this.turnId++;
        clearTimeout(this.clock_);
        const now = Date.now(), bb = this.config.blinds[1];
        this.showUntil = Math.max(now, this.showUntil) + ev.reduce((ms, e) => ms + SHOW[e.t](e, bb), 0);

        const over = this.table.phase === "idle";
        const reveal = ev.find((e) => e.t === "reveal");
        if (reveal) reveal.cards = Object.fromEntries(reveal.seats.map((i) => [i, this.table.p[i].cards]));
        const end = ev.find((e) => e.t === "end");
        // Only mention people who went broke in this hand, not empty chairs.
        if (end) end.out = end.out.filter((i) => this.seats[i] && !this.table.p[i].folded);

        if (!over) this.armClock();
        this.broadcastBatch(ev);
        if (!over) return;

        for (const i of end.out) KitchenRoom.wallet.floor(this.seats[i].userId).then((r) => {
            const client = this.seats[i] && this.clients.find((c) => c.sessionId === this.seats[i].sessionId);
            if (client && r.ok) { client.userData.bank = r.bank; this.sendTo(client); }
        }).catch((err) => console.error("Bankroll floor failed:", err.message));
        const leavers = this.seats.map((s, i) => (s && s.leaving ? i : -1)).filter((i) => i >= 0);
        leavers.forEach((i) => this.cashOut(i));
        if (leavers.length) this.broadcastBatch([]);
        this.maybeDeal();
    }

    armClock() {
        clearTimeout(this.clock_);
        const i = this.table.turn, s = this.seats[i], id = this.turnId;
        const still = Math.max(0, this.showUntil - Date.now());
        const wait = still + (s.leaving || s.away ? TIME.autoAct : TIME.turn);
        this.deadline = Date.now() + wait;
        this.clock_ = setTimeout(() => {
            if (this.turnId !== id || this.table.phase !== "bet") return;
            if (!s.leaving) s.away = true; // ran out the clock: sit out until they say they're back
            this.played(this.table.act(!s.leaving && this.table.legal().canCheck ? "check" : "fold"));
        }, wait);
    }

    // ── What each player is told ────────────────────────────────────────────

    view(client) {
        const t = this.table, me = this.seatOf(client), playing = t.phase === "bet";
        return {
            code: this.roomId, tier: this.tier, sb: t.sb, bb: t.bb, minBuy: this.config.minBuy, maxBuy: this.config.maxBuy,
            hand: t.hand, dealer: t.dealer, phase: t.phase, board: playing ? t.board : [], pot: t.pot,
            turn: playing ? t.turn : -1, turnId: this.turnId, clock: playing ? Math.max(0, this.deadline - Date.now()) : 0,
            cur: playing ? t.cur : 0, shown: playing && t.shown,
            seats: this.seats.map((s, i) => s && {
                name: s.name, suit: s.suit, online: s.online, away: s.away, leaving: s.leaving,
                chips: t.p[i].chips, bet: t.p[i].bet, total: t.p[i].total, in: this.inHand(i),
                // Once everyone is all in the cards are face up for the whole table.
                cards: playing && t.shown && !t.p[i].folded ? t.p[i].cards : null,
            }),
            me, bank: client.userData.bank,
            cards: me >= 0 && this.inHand(me) ? t.p[me].cards : [],
            legal: playing && t.turn === me ? t.legal() : null,
        };
    }

    sendTo(client, ev = []) {
        if (client.userData) client.send("batch", { ev, st: this.view(client) });
    }

    broadcastBatch(ev) {
        for (const client of this.clients) this.sendTo(client, ev);
    }

    // ── Closing up ──────────────────────────────────────────────────────────

    // Also runs when the server restarts for an update. A hand that was cut
    // short is called off: everyone gets their stack and their bets back.
    async onDispose() {
        this.closing = true;
        [this.clock_, this.dealTimer, this.emptyTimer].forEach(clearTimeout);
        await Promise.all(this.seats.map((s, i) => {
            if (!s) return null;
            clearTimeout(s.holdTimer);
            const q = this.table.p[i], owed = q.chips + q.total;
            this.seats[i] = null;
            return owed ? KitchenRoom.wallet.give(s.userId, owed, "poker_cashout", `The Back Kitchen closed (${this.tier} table)`) : null;
        }));
        await Promise.all(this.unfinished);
    }
}

// Connected to Supabase in index.js; the tests plug in a pretend one.
KitchenRoom.wallet = null;
KitchenRoom.identify = null;

module.exports = { KitchenRoom, TIME };
