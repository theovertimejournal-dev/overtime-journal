/**
 * BlackjackRoom.js — OTJ Blackjack
 * Colyseus 0.16 | Up to 5 players vs dealer (house)
 * Vegas rules: dealer hits soft 17, BJ pays 3:2, double down, split
 * House bank: 2% rake on losses funds the economy
 */

const { Room, ServerError } = require("colyseus");
const { createClient } = require("@supabase/supabase-js");
const { createWallet } = require("../lib/wallet");
const { createIdentify } = require("../lib/identify");

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

// ── Config ────────────────────────────────────────────────────────────────────

const TIERS = {
    low:  { minBet: 25,  maxBet: 250,  label: "Low Stakes"  },
    mid:  { minBet: 100, maxBet: 1000, label: "Mid Stakes"  },
    high: { minBet: 500, maxBet: 5000, label: "High Roller" },
};

const RAKE_PCT     = 1.0; // 100% of losses go to house, wins come from house
const BJ_PAYOUT    = 1.5;   // 3:2
const MAX_SEATS    = 5;
const TURN_TIME    = 30;
const NUM_DECKS     = 5;
const CUT_CARD_MIN  = 0.55;   // cut card no earlier than 55% through shoe
const CUT_CARD_MAX  = 0.75;   // cut card no later than 75% through shoe
const CUT_TIMER     = 15;     // seconds to cut before auto-cut
const REPLACED      = 4001;   // close code: the same player opened the table somewhere else

const TIME = {
    betting:   20,    // seconds
    insurance: 10000, // ms, and so are the rest
    beat:      1,     // multiplies every dramatic pause (the tests turn it down)
    nextHand:  5000,
};

// ── Card utils ────────────────────────────────────────────────────────────────

const RANKS = ['2','3','4','5','6','7','8','9','T','J','Q','K','A'];
const SUITS = ['h','d','c','s'];

function createShoe() {
    const shoe = [];
    for (let d = 0; d < NUM_DECKS; d++)
        for (const r of RANKS)
            for (const s of SUITS)
                shoe.push(r + s);
    return shoe;
}

function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

function cardVal(card) {
    const r = card[0];
    if (['T','J','Q','K'].includes(r)) return 10;
    if (r === 'A') return 11;
    return parseInt(r);
}

function handTotal(cards) {
    let total = 0, aces = 0;
    for (const c of cards) { total += cardVal(c); if (c[0] === 'A') aces++; }
    while (total > 21 && aces > 0) { total -= 10; aces--; }
    return total;
}

function isSoft17(cards) {
    let total = 0, aces = 0;
    for (const c of cards) { total += cardVal(c); if (c[0] === 'A') aces++; }
    while (total > 21 && aces > 0) { total -= 10; aces--; }
    return total === 17 && aces > 0;
}

function isBust(cards)      { return handTotal(cards) > 21; }
function isBlackjack(cards) { return cards.length === 2 && handTotal(cards) === 21; }
function canSplit(hand)     { return hand.cards.length === 2 && cardVal(hand.cards[0]) === cardVal(hand.cards[1]); }
function canDouble(hand)    { return hand.cards.length === 2; }

// ── Room ──────────────────────────────────────────────────────────────────────

class BlackjackRoom extends Room {

    onCreate(options) {
        this.maxClients  = MAX_SEATS;

        this.tier      = options.tier || 'mid';
        if (!Object.hasOwn(TIERS, this.tier)) throw new ServerError(400, 'Unknown table tier.');
        this.config    = TIERS[this.tier];
        this.autoDispose = false;
        this.tableName = `OTJ BJ — ${this.config.label}`;
        this.shoe         = shuffle(createShoe());
        this.cutCardPos   = this.getDefaultCutPos();
        this.roomCode     = Math.random().toString(36).slice(2,6).toUpperCase();
        this.cutRequested = false;  // waiting for player to cut
        this.cutTimer     = null;
        this.cutRotation  = 0;      // which seat gets to cut next
        this.phase        = 'betting';
        this.seats        = new Array(MAX_SEATS).fill(null);
        this.dealerCards  = [];
        this.handNumber   = 0;
        this.betTimer     = null;
        this.turnTimer    = null;
        this.currentSeat  = -1;
        this.chatLog      = [];
        this.insuranceBets = {}; // { userId: amount }
        this.insuranceOpen = false;
        this.dealing       = false; // a deal is being set up right now
        this.closing       = false;
        this.unfinished    = new Set(); // payments the room must see through before it closes

        // CRITICAL: metadata makes filterBy(['tier']) work for room matching
        this.setMetadata({
            tier:      this.tier,
            roomCode:  this.roomCode,
            tableName: this.tableName,
            phase:     'betting',
        });

        // Anything a browser sends can be malformed, so one bad message must
        // never be able to take the table down.
        const on = (type, fn) => this.onMessage(type, (client, data) =>
            this.track((async () => fn.call(this, client, data && typeof data === 'object' ? data : {}))().catch((err) => {
                console.error(`[BJ] ${type}:`, err.message);
                client.send('error', { message: "That didn't go through. Try again." });
            })));
        on('sit_down',       this.handleSitDown);
        on('stand_up',       this.handleStandUp);
        on('place_bet',      this.handlePlaceBet);
        on('hit',            this.handleHit);
        on('stand',          this.handleStand);
        on('double_down',    this.handleDouble);
        on('split',          this.handleSplit);
        on('chat',           this.handleChat);
        on('emoji_reaction', this.handleEmoji);
        on('cut_card',       this.handleCutCard);
        on('insurance',      this.handleInsurance);

        console.log(`[BJ] Room created — ${this.tableName}`);
    }

    track(promise) {
        this.unfinished.add(promise);
        promise.finally(() => this.unfinished.delete(promise));
    }

    // The browser hands over its login token and Supabase says who that is.
    // A user id or name sent by the browser is never trusted.
    async onAuth(client, options) {
        const userId = await BlackjackRoom.identify(options && options.token);
        if (!userId) throw new ServerError(401, 'Refresh the page and sign in again to play.');
        const profile = await BlackjackRoom.wallet.read(userId);
        if (!profile) throw new ServerError(403, 'Finish setting up your profile first.');
        return { userId, username: profile.username || 'Player' };
    }

    onJoin(client, options, auth) {
        client.userData = { ...auth, avatar: options.avatar || {} };

        // One connection per player per table: the newest takes over the seat.
        const seat = this.seats.find(s => s && s.userId === auth.userId);
        if (seat) seat.sessionId = client.sessionId;
        const others = [...this.clients].filter(c => c !== client && c.userData?.userId === auth.userId);
        others.forEach(c => c.leave(REPLACED));

        if (!others.length) this.systemMsg(`${auth.username} joined the table`);
        this.broadcastState();
    }

    onLeave(client) {
        // When the room itself is closing, onDispose settles everybody up.
        if (this.closing) return;
        const seat = this.findSeat(client.sessionId);
        // A bet already on the table is lost, as it would be in a casino.
        if (seat !== -1) this.seats[seat] = null;
        if (!this.clients.some(c => c.userData?.userId === client.userData.userId)) {
            this.systemMsg(`${client.userData.username} left the table`);
        }
        this.broadcastState();
    }

    onBeforeShutdown() {
        this.closing = true;
        super.onBeforeShutdown();
    }

    // Also runs when the server restarts for an update. A hand that was cut
    // short is called off and the bets go back.
    async onDispose() {
        if (!this.seats) return; // the room was refused before it opened
        this.closing = true;
        this.clearTimers();
        clearInterval(this.cutTimer);
        this.finishCut?.();
        clearTimeout(this.insuranceTimer);
        for (const seat of this.seats) {
            if (seat && seat.staked > 0) this.track(this.payOut(seat, seat.staked, 'Table closed, bet returned'));
        }
        this.seats.fill(null);
        await Promise.allSettled([...this.unfinished]);
    }

    // ── Bucks ─────────────────────────────────────────────────────────────────
    // The bankroll is always up to date: a bet comes out when it is made and a
    // win goes in when it is paid. seat.chips is a copy of it for the screen.

    async takeBet(seat, amount, note) {
        const paid = await BlackjackRoom.wallet.take(seat.userId, amount, 'bj_bet', `BJ ${note} — ${this.tier} table`);
        seat.chips = paid.bank;
        if (paid.ok) seat.staked += amount;
        return paid.ok;
    }

    async payOut(seat, amount, note) {
        seat.staked = 0;
        if (!(amount > 0)) return;
        const paid = await BlackjackRoom.wallet.give(seat.userId, amount, 'bj_payout', `BJ ${note} — ${this.tier} table`);
        if (paid.ok) seat.chips = paid.bank;
    }

    // Extra money in the middle of a hand (double, split, insurance).
    // stillOk: paying takes a moment, so check the move is still possible after.
    async raiseStake(client, seat, amount, note, stillOk) {
        if (seat.paying || this.closing) return false;
        seat.paying = true;
        try {
            if (!(await this.takeBet(seat, amount, note))) {
                client.send('error', { message: 'Not enough OTJ Bucks' });
                return false;
            }
            if (!this.closing && stillOk()) return true;
            seat.staked -= amount;
            const back = await BlackjackRoom.wallet.give(seat.userId, amount, 'bj_payout', `BJ ${note} returned — ${this.tier} table`);
            if (back.ok) seat.chips = back.bank;
            return false;
        } finally {
            seat.paying = false;
        }
    }

    // ── Seats ─────────────────────────────────────────────────────────────────

    findSeat(sessionId) {
        return this.seats.findIndex(s => s?.sessionId === sessionId);
    }

    async handleSitDown(client, { seatIndex, buyIn }) {
        const { userId, username, avatar } = client.userData;
        if (!Number.isInteger(seatIndex) || seatIndex < 0 || seatIndex >= MAX_SEATS) return;
        const problem = () => {
            if (this.seats.some(s => s && s.userId === userId)) return 'Already seated';
            if (this.seats[seatIndex]) return 'Seat taken';
            return null;
        };
        if (problem()) { client.send('error', { message: problem() }); return; }

        const minBuyIn = this.config.minBet * 5;
        if (!(buyIn >= minBuyIn)) {
            client.send('error', { message: `Min buy-in is ${minBuyIn.toLocaleString()} Bucks` });
            return;
        }

        // Their full bankroll IS their chip stack — no separate deduction
        // (bets come out of it one at a time, see takeBet)
        const startingChips = (await BlackjackRoom.wallet.read(userId))?.bankroll || 0;
        if (startingChips < minBuyIn) {
            client.send('error', { message: 'Not enough OTJ Bucks to sit' });
            return;
        }
        if (this.closing || !this.clients.includes(client)) return;
        if (problem()) { client.send('error', { message: problem() }); return; }

        this.seats[seatIndex] = {
            sessionId:  client.sessionId,
            userId,
            username,
            avatar,
            chips:      startingChips,
            staked:     0,     // already paid in for the hand being played
            paying:     false, // a payment is on its way
            bet:        0,
            hands:      [],
            activeHand: 0,
            status:     'waiting',
        };

        this.systemMsg(`${client.userData.username} sat down with ${startingChips.toLocaleString()} OTJ`);
        this.broadcastState();
        if (this.phase === 'betting') this.startBetTimer();
    }

    handleStandUp(client) {
        const seat = this.findSeat(client.sessionId);
        if (seat === -1) return;
        if (this.phase !== 'betting') {
            client.send('error', { message: 'Finish the hand before leaving' });
            return;
        }
        this.seats[seat] = null;
        this.broadcastState();
    }

    // ── Betting ───────────────────────────────────────────────────────────────

    startBetTimer() {
        this.clearTimers();
        // Only start if someone is seated
        if (this.seats.every(s => s === null)) return;

        let timeLeft = TIME.betting;
        this.broadcast('bet_timer', { timeLeft });

        this.betTimer = setInterval(() => {
            timeLeft--;
            this.broadcast('bet_timer', { timeLeft });
            if (timeLeft <= 0) {
                clearInterval(this.betTimer);
                this.betTimer = null;
                this.startDeal();
            }
        }, 1000);
    }

    handlePlaceBet(client, { amount }) {
        if (this.phase !== 'betting') return;
        const seatIdx = this.findSeat(client.sessionId);
        if (seatIdx === -1) return;
        const seat = this.seats[seatIdx];

        if (!Number.isInteger(amount) || amount < this.config.minBet || amount > this.config.maxBet) {
            client.send('error', { message: `Bet ${this.config.minBet}–${this.config.maxBet}` });
            return;
        }
        if (amount > seat.chips) {
            client.send('error', { message: 'Not enough chips' });
            return;
        }

        seat.bet    = amount;
        seat.status = 'betting';
        this.broadcastState();

        // Deal early if everyone has bet
        const seated = this.seats.filter(Boolean);
        if (seated.length > 0 && seated.every(s => s.bet > 0)) {
            clearInterval(this.betTimer);
            this.betTimer = null;
            setTimeout(() => this.startDeal(), 500 * TIME.beat);
        }
    }

    // ── Deal ──────────────────────────────────────────────────────────────────

    async startDeal() {
        if (this.closing || this.dealing || this.phase !== 'betting') return;
        this.dealing = true;
        try {
            const deal = this.setUpDeal();
            this.track(deal);
            await deal;
        } finally {
            this.dealing = false;
        }
    }

    async setUpDeal() {
        // Check if we've hit the cut card
        if (this.seats.some(s => s?.bet > 0) && this.shouldReshuffle()) {
            await this.reshuffleShoe();
        }

        this.clearTimers();
        this.phase       = 'dealing';
        this.dealerCards = [];

        // Collect the bets
        await Promise.all(this.seats.map(async (seat, i) => {
            if (!(seat?.bet > 0)) return;
            const paid = await this.takeBet(seat, seat.bet, 'bet').catch((err) => {
                console.error('[BJ] bet failed:', err.message);
                return false;
            });
            if (this.closing || this.seats[i] !== seat) { // left while paying, before any cards came out
                if (paid) await this.payOut(seat, seat.staked, 'bet returned');
            } else if (!paid) {
                seat.bet = 0;
                seat.status = 'waiting';
                this.clients.find(c => c.sessionId === seat.sessionId)?.send('error', { message: 'Not enough OTJ Bucks for that bet' });
            }
        }));
        if (this.closing) return;

        const bettors = this.seats.map((s, i) => s?.staked > 0 ? i : -1).filter(i => i !== -1);
        if (bettors.length === 0) {
            this.phase = 'betting';
            this.broadcastState();
            this.startBetTimer();
            return;
        }

        this.handNumber++;

        for (const i of bettors) {
            const seat = this.seats[i];
            seat.hands      = [{ cards: [], bet: seat.bet, status: 'active', doubled: false }];
            seat.activeHand = 0;
            seat.status     = 'playing';
        }

        // Deal round 1 then round 2 (player, dealer, player, dealer)
        for (let round = 0; round < 2; round++) {
            for (const i of bettors) this.seats[i].hands[0].cards.push(this.dealCard());
            this.dealerCards.push(this.dealCard());
        }

        this.phase = 'player_turn';
        this.broadcast('deal_complete', { handNumber: this.handNumber });
        this.broadcastState();

        // ── Insurance window: dealer shows Ace ──
        const dealerUpCard = this.dealerCards[0]; // first card is face-up (dealt face-up in round 1)
        if (dealerUpCard && dealerUpCard[0] === 'A') {
            this.insuranceBets  = {};
            this.insuranceOpen  = true;
            this.broadcast('insurance_offered', {
                timeLimit: 10,
                dealerUpCard,
            });
            // Auto-close after 10s
            this.insuranceTimer = setTimeout(() => this.resolveInsurance(), TIME.insurance);
            return;
        }

        this.resolveDealOutcomes();
    }

    dealCard() {
        if (this.shoe.length === 0) {
            // Emergency reshuffle (shouldn't happen with cut card but safety net)
            this.shoe       = shuffle(createShoe());
            this.cutCardPos = this.getDefaultCutPos();
        }
        return this.shoe.pop();
    }

    // ── Player actions ────────────────────────────────────────────────────────


    async handleInsurance(client, { amount }) {
        const canInsure = () => this.insuranceOpen && this.seats[seatIdx] === seat && !Object.hasOwn(this.insuranceBets, seat.userId);
        const seatIdx = this.findSeat(client.sessionId);
        const seat = this.seats[seatIdx];
        if (!seat || !canInsure()) return;
        if (amount != null && !Number.isInteger(amount)) return;
        const maxInsurance = Math.floor(seat.bet / 2);
        const insAmount    = Math.max(0, Math.min(amount ?? maxInsurance, maxInsurance, Math.floor(seat.chips)));
        if (insAmount > 0 && !(await this.raiseStake(client, seat, insAmount, 'insurance', canInsure))) return;
        this.insuranceBets[seat.userId] = insAmount;
        this.systemMsg(`${seat.username} ${insAmount > 0 ? `insured for ${insAmount.toLocaleString()} OTJ` : 'declined insurance'}`);
        this.broadcastState();

        // If all seated players have responded, resolve early
        const seated = this.seats.filter(Boolean);
        const responded = seated.every(s => this.insuranceBets.hasOwnProperty(s.userId));
        if (responded) {
            this.resolveInsurance();
        }
    }

    resolveInsurance() {
        if (!this.insuranceOpen) return;
        this.insuranceOpen = false;
        clearTimeout(this.insuranceTimer);

        const dealerBJ = isBlackjack(this.dealerCards);

        if (dealerBJ) {
            // Pay out insurance bets 2:1, then resolve hand
            for (const [userId, insAmount] of Object.entries(this.insuranceBets)) {
                if (insAmount > 0) {
                    const seat = this.seats.find(s => s && s.userId === userId);
                    if (seat) {
                        seat.insuranceWon = insAmount * 3; // bet back + 2:1, paid with the hand
                        this.systemMsg(`${seat.username} insurance pays out ${(insAmount * 2).toLocaleString()} OTJ`);
                    }
                }
            }
            this.insuranceBets = {};
            this.broadcastState();
            this.broadcast('dealer_blackjack', { cards: this.dealerCards });
            setTimeout(() => this.resolvePayout(), 2000 * TIME.beat);
            return;
        }

        // No dealer BJ — insurance bets already deducted, just continue
        if (Object.values(this.insuranceBets).some(v => v > 0)) {
            this.systemMsg('No dealer blackjack — insurance bets lost');
        }
        this.insuranceBets = {};
        this.broadcast('insurance_resolved', { dealerBJ: false });
        this.resolveDealOutcomes();
    }

    resolveDealOutcomes() {
        const bettors = this.seats.map((s, i) => s?.bet > 0 ? i : -1).filter(i => i !== -1);
        const dealerBJ = isBlackjack(this.dealerCards);

        let allDone = true;
        for (const i of bettors) {
            const seat = this.seats[i];
            if (isBlackjack(seat.hands[0].cards)) {
                seat.hands[0].status = dealerBJ ? 'push' : 'blackjack';
                seat.status = 'done';
            } else if (dealerBJ) {
                seat.hands[0].status = 'lose';
                seat.status = 'done';
            } else {
                allDone = false;
            }
        }

        this.broadcastState();

        if (dealerBJ) {
            this.broadcast('dealer_blackjack', { cards: this.dealerCards });
            setTimeout(() => this.resolvePayout(), 2000 * TIME.beat);
            return;
        }

        if (allDone) {
            setTimeout(() => this.dealerPlay(), 500 * TIME.beat);
            return;
        }

        // Find first player who needs to act
        const firstActive = this.seats.findIndex((s, i) =>
            bettors.includes(i) && s && s.status === 'playing'
        );
        this.currentSeat = firstActive;
        this.broadcastState();
        this.startTurnTimer();
    }

    canAct(seatIdx) {
        const seat = this.seats[seatIdx];
        return Boolean(seat) && seatIdx === this.currentSeat && this.phase === 'player_turn'
            && !this.insuranceOpen && seat.status === 'playing' && !seat.paying;
    }

    // For moves that cost money: is this still the same untouched hand?
    sameHand(seatIdx, seat, hand) {
        return () => this.seats[seatIdx] === seat && this.currentSeat === seatIdx && this.phase === 'player_turn'
            && seat.hands[seat.activeHand] === hand && hand.cards.length === 2;
    }

    handleHit(client) {
        const seatIdx = this.findSeat(client.sessionId);
        if (!this.canAct(seatIdx)) return;
        const seat = this.seats[seatIdx];
        const hand = seat.hands[seat.activeHand];

        hand.cards.push(this.dealCard());
        this.clearTimers();

        if (isBust(hand.cards)) {
            hand.status = 'bust';
            this.broadcast('player_bust', { seatIndex: seatIdx, total: handTotal(hand.cards) });
            this.advancePlayer();
        } else if (handTotal(hand.cards) === 21) {
            this.advancePlayer(); // auto-stand on 21
        } else {
            this.broadcastState();
            this.startTurnTimer();
        }
    }

    handleStand(client) {
        const seatIdx = this.findSeat(client.sessionId);
        if (!this.canAct(seatIdx)) return;
        this.clearTimers();
        this.advancePlayer();
    }

    async handleDouble(client, { betAmount }) {
        const seatIdx = this.findSeat(client.sessionId);
        if (!this.canAct(seatIdx)) return;
        const seat = this.seats[seatIdx];
        const hand = seat.hands[seat.activeHand];

        if (!canDouble(hand)) { client.send('error', { message: 'Cannot double now' }); return; }
        if (betAmount != null && !Number.isInteger(betAmount)) return;
        const extra = Math.min(betAmount || hand.bet, hand.bet, Math.floor(seat.chips));
        if (extra <= 0) { client.send('error', { message: 'Not enough chips to double' }); return; }

        if (!(await this.raiseStake(client, seat, extra, 'double down', this.sameHand(seatIdx, seat, hand)))) return;

        hand.bet   += extra;
        hand.doubled = true;
        hand.cards.push(this.dealCard());
        if (isBust(hand.cards)) hand.status = 'bust';

        this.clearTimers();
        this.broadcast('player_doubled', { seatIndex: seatIdx, newTotal: handTotal(hand.cards) });
        this.advancePlayer();
    }

    async handleSplit(client) {
        const seatIdx = this.findSeat(client.sessionId);
        if (!this.canAct(seatIdx)) return;
        const seat = this.seats[seatIdx];
        const hand = seat.hands[seat.activeHand];

        if (!canSplit(hand))       { client.send('error', { message: 'Cannot split' }); return; }
        if (seat.chips < hand.bet) { client.send('error', { message: 'Not enough chips to split' }); return; }

        if (!(await this.raiseStake(client, seat, hand.bet, 'split', this.sameHand(seatIdx, seat, hand)))) return;

        const card2 = hand.cards.pop();
        hand.cards.push(this.dealCard());

        seat.hands.splice(seat.activeHand + 1, 0, {
            cards:   [card2, this.dealCard()],
            bet:     hand.bet,
            status:  'active',
            doubled: false,
        });

        this.clearTimers();
        this.broadcast('player_split', { seatIndex: seatIdx });
        this.broadcastState();
        this.startTurnTimer();
    }

    advancePlayer() {
        const seat = this.seats[this.currentSeat];

        // More hands from a split?
        if (seat && seat.activeHand < seat.hands.length - 1) {
            seat.activeHand++;
            this.broadcastState();
            this.startTurnTimer();
            return;
        }

        if (seat) seat.status = 'done';

        const nextActive = this.seats.findIndex((s, i) =>
            i > this.currentSeat && s && s.status === 'playing'
        );

        if (nextActive !== -1) {
            this.currentSeat = nextActive;
            this.broadcastState();
            this.startTurnTimer();
        } else {
            this.currentSeat = -1;
            this.broadcastState();
            setTimeout(() => this.dealerPlay(), 600 * TIME.beat);
        }
    }

    // ── Dealer ────────────────────────────────────────────────────────────────

    async dealerPlay() {
        if (this.closing || this.phase !== 'player_turn') return; // once per hand
        this.phase = 'dealer_turn';
        this.broadcast('dealer_reveal', { cards: this.dealerCards });
        this.broadcastState();

        const hasContenders = this.seats.some(s =>
            s && s.hands.some(h => h.status === 'active' && !isBust(h.cards))
        );

        if (hasContenders) {
            await this.delay(800);
            while (handTotal(this.dealerCards) < 17 || isSoft17(this.dealerCards)) {
                this.dealerCards.push(this.dealCard());
                this.broadcast('dealer_hit', {
                    cards: this.dealerCards,
                    total: handTotal(this.dealerCards),
                });
                this.broadcastState();
                await this.delay(700);
            }
        }

        await this.delay(400);
        this.resolvePayout();
    }

    delay(ms) { return new Promise(r => setTimeout(r, ms * TIME.beat)); }

    // ── Payout ────────────────────────────────────────────────────────────────

    async resolvePayout() {
        if (this.closing || this.phase === 'payout' || this.phase === 'betting') return; // once per hand
        this.phase = 'payout';
        const dealerTotal = handTotal(this.dealerCards);
        const dealerBust  = isBust(this.dealerCards);
        const dealerBJ    = isBlackjack(this.dealerCards);
        const results     = [];
        const payments    = [];
        let   totalRake   = 0; // net house profit/loss this hand

        for (let i = 0; i < MAX_SEATS; i++) {
            const seat = this.seats[i];
            if (!seat) continue;

            let totalWon = 0;
            const handResults = [];

            for (const hand of seat.hands) {
                const pTotal   = handTotal(hand.cards);
                const pBJ      = isBlackjack(hand.cards);
                const pBust    = isBust(hand.cards) || hand.status === 'bust';
                let outcome, payout;

                if (pBust) {
                    outcome = 'bust';
                    payout  = 0;
                    totalRake += hand.bet; // full loss to house
                } else if (pBJ && !dealerBJ) {
                    outcome = 'blackjack';
                    payout  = Math.floor(hand.bet * (1 + BJ_PAYOUT));
                    totalRake -= Math.floor(hand.bet * BJ_PAYOUT); // house pays the bonus
                } else if (dealerBJ && !pBJ) {
                    outcome = 'lose';
                    payout  = 0;
                    totalRake += hand.bet; // full loss to house
                } else if (pBJ && dealerBJ) {
                    outcome = 'push';
                    payout  = hand.bet; // no change
                } else if (dealerBust) {
                    outcome = 'win';
                    payout  = hand.bet * 2;
                    totalRake -= hand.bet; // house pays winnings
                } else if (pTotal > dealerTotal) {
                    outcome = 'win';
                    payout  = hand.bet * 2;
                    totalRake -= hand.bet; // house pays winnings
                } else if (pTotal === dealerTotal) {
                    outcome = 'push';
                    payout  = hand.bet; // no change
                } else {
                    outcome = 'lose';
                    payout  = 0;
                    totalRake += hand.bet; // full loss to house
                }

                hand.status = outcome;
                hand.payout = payout;
                totalWon   += payout;
                handResults.push({ outcome, payout, cards: hand.cards, total: pTotal, doubled: hand.doubled });
            }

            const toPay = totalWon + (seat.insuranceWon || 0);
            seat.insuranceWon = 0;
            seat.staked = 0;
            seat.chips += toPay;
            if (toPay > 0) payments.push(this.payOut(seat, toPay, `hand #${this.handNumber} payout`));
            const totalBet = seat.hands.reduce((s, h) => s + h.bet, 0);

            results.push({
                seatIndex:  i,
                username:   seat.username,
                hands:      handResults,
                chipChange: totalWon - totalBet,
                newChips:   seat.chips,
            });
        }

        this.broadcast('payout_results', { results, dealerCards: this.dealerCards, dealerTotal });
        this.broadcastState();

        payments.forEach(p => this.track(p));
        await Promise.all(payments);
        if (totalRake !== 0) await this.creditHouseBank(totalRake);

        // Award OTJ points per result
        for (const r of results) {
            const seat = this.seats[r.seatIndex];
            if (!seat) continue;
            const pts = r.hands.reduce((sum, h) => {
                if (h.outcome === 'blackjack') return sum + 25;
                if (h.outcome === 'win')       return sum + 10;
                if (h.outcome === 'push')      return sum + 3;
                return sum + 2;
            }, 0);
            await this.awardPoints(seat.userId, pts);
        }

        setTimeout(() => this.resetHand(), TIME.nextHand);
    }

    resetHand() {
        if (this.closing) return;
        for (let i = 0; i < MAX_SEATS; i++) {
            const seat = this.seats[i];
            if (!seat) continue;
            if (seat.chips <= 0) {
                this.systemMsg(`${seat.username} ran out of chips`);
                this.seats[i] = null;
                continue;
            }

            seat.bet        = 0;
            seat.hands      = [];
            seat.activeHand = 0;
            seat.status     = 'waiting';
        }
        this.dealerCards = [];
        this.currentSeat = -1;
        this.phase       = 'betting';
        this.broadcast('new_round', { handNumber: this.handNumber + 1 });
        this.broadcastState();
        this.startBetTimer();
    }

    // ── Turn timer ────────────────────────────────────────────────────────────

    startTurnTimer() {
        this.clearTimers();
        let timeLeft  = TURN_TIME;
        const seatIdx = this.currentSeat;
        this.broadcast('turn_change', { seatIndex: seatIdx, timeLeft });

        this.turnTimer = setInterval(() => {
            timeLeft--;
            this.broadcast('turn_timer', { seatIndex: seatIdx, timeLeft });
            if (timeLeft <= 0) {
                clearInterval(this.turnTimer);
                this.turnTimer = null;
                this.systemMsg(`${this.seats[seatIdx]?.username} timed out — auto stand`);
                this.advancePlayer();
            }
        }, 1000);
    }

    clearTimers() {
        if (this.betTimer)  { clearInterval(this.betTimer);  this.betTimer  = null; }
        if (this.turnTimer) { clearInterval(this.turnTimer); this.turnTimer = null; }
    }

    // ── House bank ────────────────────────────────────────────────────────────

    async creditHouseBank(amount) {
        if (amount === 0) return;
        try {
            const { data } = await supabase.from('house_bank').select('id,balance,total_raked,total_paid_out').eq('id', 1).single();
            if (data) {
                await supabase.from('house_bank').update({
                    balance:        data.balance + amount,
                    total_raked:    amount > 0 ? data.total_raked + amount : data.total_raked,
                    total_paid_out: amount < 0 ? data.total_paid_out + Math.abs(amount) : data.total_paid_out,
                    updated_at:     new Date().toISOString(),
                }).eq('id', 1);
            } else {
                await supabase.from('house_bank').insert({ id: 1, balance: amount, total_raked: Math.max(0,amount), total_paid_out: Math.max(0,-amount) });
            }
            await supabase.from('house_bank_ledger').insert({
                type: amount >= 0 ? 'bj_profit' : 'bj_payout', amount,
                note: `BJ net — ${this.tier} — hand #${this.handNumber} (${amount >= 0 ? 'house profit' : 'house loss'})`,
            });
        } catch (err) {
            console.error('[BJ] house bank error:', err.message);
        }
    }

    // ── OTJ Points ────────────────────────────────────────────────────────────

    async awardPoints(userId, points) {
        if (!userId || points <= 0) return;
        try {
            const { data } = await supabase.from('otj_points').select('points,lifetime_points').eq('user_id', userId).single();
            if (data) {
                await supabase.from('otj_points').update({
                    points:          data.points + points,
                    lifetime_points: data.lifetime_points + points,
                    updated_at:      new Date().toISOString(),
                }).eq('user_id', userId);
            } else {
                await supabase.from('otj_points').insert({ user_id: userId, points, lifetime_points: points });
            }
        } catch (err) {
            console.error('[BJ] awardPoints error:', err.message);
        }
    }

    // ── Chat / emoji ──────────────────────────────────────────────────────────

    handleChat(client, { message }) {
        if (typeof message !== 'string' || !message.trim()) return;
        const msg = { username: client.userData.username, message: message.trim().slice(0, 200), type: 'chat', timestamp: Date.now() };
        this.chatLog.push(msg);
        if (this.chatLog.length > 50) this.chatLog.shift();
        this.broadcast('chat_message', msg);
    }

    handleEmoji(client, { toSeat, emoji }) {
        const fromSeat = this.findSeat(client.sessionId);
        if (fromSeat === -1) return;
        if (!Number.isInteger(toSeat) || toSeat === fromSeat || !this.seats[toSeat]) return;
        const allowed = ['🥧','💸','😡','😂','👏','💀','🔥','🥶'];
        if (!allowed.includes(emoji)) return;
        this.broadcast('emoji_reaction', { fromSeat, toSeat, emoji, fromUsername: client.userData.username });
    }

    systemMsg(text) {
        const msg = { username: '🎰 OTJ', message: text, type: 'system', timestamp: Date.now() };
        this.chatLog.push(msg);
        this.broadcast('chat_message', msg);
    }

    // ── Cut card helpers ─────────────────────────────────────────────────────

    getDefaultCutPos() {
        const total = NUM_DECKS * 52;
        const pct = CUT_CARD_MIN + Math.random() * (CUT_CARD_MAX - CUT_CARD_MIN);
        return Math.floor(total * pct);
    }

    reshuffleShoe() {
        this.shoe       = shuffle(createShoe());
        this.cutCardPos = this.getDefaultCutPos();
        const total     = this.shoe.length;

        // Find the seat to ask for cut — rotate through seated players
        const seatedIndices = this.seats.map((s, i) => s ? i : -1).filter(i => i !== -1);
        if (seatedIndices.length === 0) {
            this.systemMsg('Shoe reshuffled 🃏');
            this.broadcastState();
            return Promise.resolve();
        }

        const cutSeatIdx = seatedIndices[this.cutRotation % seatedIndices.length];
        this.cutRotation++;
        const cutSeat    = this.seats[cutSeatIdx];

        this.cutRequested = true;
        this.systemMsg(`${cutSeat.username} is cutting the deck...`);

        // Send cut request to that specific client
        const cutClient = this.clients.find(c => c.sessionId === cutSeat.sessionId);
        if (cutClient) {
            cutClient.send('cut_card_request', {
                deckSize:    total,
                minCut:      Math.floor(total * CUT_CARD_MIN),
                maxCut:      Math.floor(total * CUT_CARD_MAX),
                timeLimit:   CUT_TIMER,
                cutterName:  cutSeat.username,
            });
        }

        this.broadcast('cut_card_pending', {
            cutterName: cutSeat.username,
            timeLimit:  CUT_TIMER,
        });

        // Auto-cut timer
        return new Promise(resolve => {
            this.finishCut = resolve;
            let t = CUT_TIMER;
            this.cutTimer = setInterval(() => {
                t--;
                if (t <= 0) {
                    clearInterval(this.cutTimer);
                    this.cutTimer     = null;
                    this.cutRequested = false;
                    this.systemMsg('Deck auto-cut 🃏');
                    this.broadcastState();
                    resolve();
                }
            }, 1000);
        });
    }

    handleCutCard(client, { position }) {
        if (!this.cutRequested) return;
        const seat = this.seats[this.findSeat(client.sessionId)];
        if (!seat) return;

        clearInterval(this.cutTimer);
        this.cutTimer     = null;
        this.cutRequested = false;

        // Validate position is within allowed range
        const total  = this.shoe.length;
        const minCut = Math.floor(total * CUT_CARD_MIN);
        const maxCut = Math.floor(total * CUT_CARD_MAX);
        const pos    = Math.max(minCut, Math.min(maxCut, Math.floor(Number(position)) || minCut));

        // Cut the shoe: move cards after cut point to the front
        this.shoe = [...this.shoe.slice(total - pos), ...this.shoe.slice(0, total - pos)];
        this.cutCardPos = pos;

        this.systemMsg(`${seat.username} cut the deck at ${Math.round((pos/total)*100)}% 🃏`);
        this.broadcastState();
        this.finishCut(); // the deal was waiting for this
    }

    shouldReshuffle() {
        return this.shoe.length <= (NUM_DECKS * 52) - this.cutCardPos;
    }

        // ── State broadcast ───────────────────────────────────────────────────────

    broadcastState() {
        // Keep metadata fresh so room listing shows correct player count + phase
        this.setMetadata({
            tier:        this.tier,
            roomCode:    this.roomCode,
            tableName:   this.tableName,
            phase:       this.phase,
            playerCount: this.seats.filter(s => s !== null).length,
        });
        for (const client of this.clients) {
            const mySeat = this.findSeat(client.sessionId);
            client.send('game_state', {
                phase:       this.phase,
                handNumber:  this.handNumber,
                currentSeat: this.currentSeat,
                mySeat,
                dealerCards: this.phase === 'player_turn'
                    ? [this.dealerCards[0], '??']
                    : this.dealerCards,
                dealerTotal: this.phase === 'player_turn'
                    ? handTotal([this.dealerCards[0]])
                    : handTotal(this.dealerCards),
                seats: this.seats.map(s => s ? {
                    username:   s.username,
                    avatar:     s.avatar,
                    chips:      s.chips,
                    bet:        s.bet,
                    hands:      s.hands,
                    activeHand: s.activeHand,
                    status:     s.status,
                } : null),
                config: { minBet: this.config.minBet, maxBet: this.config.maxBet, tier: this.tier, label: this.config.label },
                roomCode: this.roomCode,
                shoe: {
                    remaining:    this.shoe.length,
                    total:        NUM_DECKS * 52,
                    cutCardPos:   this.cutCardPos,
                    pctRemaining: Math.round((this.shoe.length / (NUM_DECKS * 52)) * 100),
                },
                cutPending:     this.cutRequested,
                insuranceOpen:  this.insuranceOpen,
            });
        }
    }
}

// Who is this, and where are their Bucks? The tests plug in pretend ones.
BlackjackRoom.wallet = createWallet(supabase);
BlackjackRoom.identify = createIdentify(supabase);

module.exports = { BlackjackRoom, TIME };
