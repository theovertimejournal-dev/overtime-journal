/**
 * PokerRoom.js — Colyseus Texas Hold'em Room
 * 
 * Server-authoritative. Client never sees other players' hole cards.
 * Full game loop: blinds → deal → preflop → flop → turn → river → showdown
 */

const { Room, ServerError } = require("colyseus");
const { determineWinners, createDeck, shuffleDeck } = require("./pokerEval");
const { createWallet } = require("../lib/wallet");
const { createClient } = require("@supabase/supabase-js");

// Supabase server-side client (use service role key for server operations)
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

// Tier configs
const TIERS = {
    rookie:      { blinds: [5, 10],    minBuy: 200,   maxBuy: 1000  },
    regular:     { blinds: [25, 50],   minBuy: 1000,  maxBuy: 5000  },
    high_roller: { blinds: [100, 200], minBuy: 5000,  maxBuy: 10000 },
};

const MAX_SEATS = 6;
const REPLACED = 4001; // close code: the same player opened the table somewhere else

const TIME = {
    turn: 30,           // seconds to act
    showdown: 9000,     // ms between hands — long enough to read the board & shown hands
    foldedOut: 2000,    // ms before the next hand when everyone else folded
    seatHold: 60000,    // ms a dropped player keeps their seat
};
const RAKE_PCT = 0.05;
const RAKE_CAP = 250;
class PokerRoom extends Room {

    onCreate(options) {
        this.tier = options.tier || "regular";
        // Refuse a tier we don't know, so a typo can't quietly open the wrong stakes.
        if (!Object.hasOwn(TIERS, this.tier)) throw new ServerError(400, "Unknown table tier.");
        this.config = TIERS[this.tier];
        this.tableName = options.tableName || "OTJ Table";
        this.isPrivate = options.isPrivate || false;
        this.roomCode = options.roomCode || this.generateRoomCode();

        // Make room discoverable and joinable
        this.maxClients = MAX_SEATS + 10; // seats + spectators
        this.setMetadata({
            tier: this.tier,
            roomCode: this.roomCode,
            tableName: this.tableName,
            blinds: this.config.blinds.join(" / "),
        });

        // Game state
        this.seats = new Array(MAX_SEATS).fill(null);
        this.spectators = new Map(); // sessionId -> { userId, username }
        this.deck = [];
        this.communityCards = [];
        this.pot = 0;
        this.goneBets = []; // bets left in the pot by players who folded and left: { userId, amount }
        this.contested = false; // did the last hand reach a real showdown?
        this.phase = "waiting"; // waiting/preflop/flop/turn/river/showdown
        this.dealerSeat = -1;
        this.currentTurn = -1;
        this.handNumber = 0;
        this.minRaise = this.config.blinds[1]; // big blind
        this.turnTimer = null;
        this.chatLog = [];
        this.rakeCollected = 0;

        this.closing = false;
        this.pending = new Set(); // users whose Bucks are being moved right now
        this.unfinished = new Set(); // payments the room must see through before it closes

        // Message handlers. Anything a browser sends can be malformed, so one bad
        // message must never be able to take the table down.
        const on = (type, fn) => this.onMessage(type, (client, data) =>
            this.track((async () => fn(client, data && typeof data === "object" ? data : {}))().catch((err) => {
                console.error(`PokerRoom ${type}:`, err.message);
                client.send("error", { message: "That didn't go through. Try again." });
            })));
        on("sit_down", (client, data) => this.handleSitDown(client, data));
        on("stand_up", (client) => this.handleStandUp(client));
        on("fold", (client) => this.handleAction(client, "fold"));
        on("check", (client) => this.handleAction(client, "check"));
        on("call", (client) => this.handleAction(client, "call"));
        on("raise", (client, data) => this.handleAction(client, "raise", data.amount));
        on("all_in", (client) => this.handleAction(client, "all_in"));
        on("chat", (client, data) => this.handleChat(client, data));
        on("add_chips", (client, data) => this.handleAddChips(client, data));
        on("emoji_reaction", (client, data) => {
            const fromSeat = this.findSeatBySession(client.sessionId);
            if (fromSeat === null) return;
            const { toSeat, emoji } = data;
            // Validate: target seat must exist and be occupied
            if (!Number.isInteger(toSeat) || toSeat === fromSeat || !this.seats[toSeat]) return;
            // Whitelist safe emojis only
            const allowed = ['🥧','💸','😡','😂','👏','💀','🔥','🥶'];
            if (!allowed.includes(emoji)) return;
            // Broadcast to all clients so everyone sees the animation
            this.broadcast("emoji_reaction", {
                fromSeat,
                toSeat,
                emoji,
                fromUsername: this.seats[fromSeat].username,
            });
        });

        console.log(`🃏 PokerRoom created: ${this.tableName} (${this.tier}) — code: ${this.roomCode}`);
    }

    generateRoomCode() {
        const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        let code = "";
        for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
        return code;
    }

    resetIdleTimer() {
        if (this.idleTimer) clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => {
            const hasPlayers = this.seats.some(s => s !== null);
            const hasClients = this.clients.length > 0;
            if (!hasPlayers && !hasClients) {
                console.log(`🃏 PokerRoom idle timeout: ${this.tableName}`);
                this.disconnect();
            }
        }, 5 * 60 * 1000); // 5 minutes
    }

    // ── Player Join/Leave ───────────────────────────────────────────────────

    // The browser hands over its login token and Supabase says who that is.
    // A user id or name sent by the browser is never trusted.
    async onAuth(client, options) {
        const userId = await PokerRoom.identify(options && options.token);
        if (!userId) throw new ServerError(401, "Refresh the page and sign in again to play.");
        const profile = await PokerRoom.wallet.read(userId);
        if (!profile) throw new ServerError(403, "Finish setting up your profile first.");
        return { userId, username: profile.username || "Player" };
    }

    onJoin(client, options, auth) {
        // Cancel idle timer — someone is here
        if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }

        client.userData = {
            userId: auth.userId,
            username: auth.username,
            avatar: options.avatar || { base: "rookie" },
        };

        // Coming back? Hand them the seat they already have.
        const seat = this.seats.findIndex(s => s && s.userId === auth.userId);
        const returning = seat !== -1;
        if (returning) {
            const player = this.seats[seat];
            clearTimeout(player.holdTimer);
            player.sessionId = client.sessionId;
            player.connected = true;
            player.leaving = false;
        } else {
            this.spectators.set(client.sessionId, { userId: auth.userId, username: auth.username });
        }

        // One connection per player per table: the newest one wins.
        let replaced = false;
        for (const other of [...this.clients]) {
            if (other !== client && other.userData && other.userData.userId === auth.userId) {
                replaced = true;
                other.leave(REPLACED);
            }
        }

        if (returning) {
            this.broadcastState();
            this.tryStartNewHand();
        } else {
            client.send("game_state", this.getGameState(client));
        }
        if (!returning && !replaced) {
            console.log(`  → ${auth.username} joined ${this.tableName}`);
            setTimeout(() => this.systemMessage(`${auth.username} joined the table`), 100);
        }

        // Broadcast updated spectator count
        this.broadcastTableInfo();
    }

    onLeave(client, consented) {
        this.spectators.delete(client.sessionId);

        // When the room itself is closing, onDispose settles everybody up.
        const seat = this.closing ? null : this.findSeatBySession(client.sessionId);
        if (seat !== null) {
            if (consented) {
                this.playerStandUp(seat);
            } else {
                // Dropped: they keep their cards and their seat for a while. If it's
                // their turn the clock keeps running, and folds for them at zero.
                const player = this.seats[seat];
                player.connected = false;
                player.holdTimer = setTimeout(() => {
                    if (this.seats[seat] === player && !player.connected) this.playerStandUp(seat);
                }, TIME.seatHold);
                this.broadcastState();
            }
        }
        this.broadcastTableInfo();

        // Restart idle timer if room is now empty
        if (!this.clients.length) this.resetIdleTimer();
    }

    // ── Sit Down / Stand Up ─────────────────────────────────────────────────

    track(promise) {
        this.unfinished.add(promise);
        promise.finally(() => this.unfinished.delete(promise));
    }

    // Takes Bucks out of a player's bankroll, one payment at a time per player.
    async pay(client, amount, type, note) {
        const { userId } = client.userData;
        if (this.pending.has(userId)) return false;
        this.pending.add(userId);
        try {
            const paid = await PokerRoom.wallet.take(userId, amount, type, note);
            if (!paid.ok) client.send("error", { message: `Not enough OTJ Bucks (need ${amount}, have ${paid.bank})` });
            return paid.ok;
        } finally {
            this.pending.delete(userId);
        }
    }

    async handleSitDown(client, { seatIndex, buyIn }) {
        const { userId, username, avatar } = client.userData;
        if (!Number.isInteger(seatIndex) || seatIndex < 0 || seatIndex >= MAX_SEATS) return;

        const problem = () => {
            if (this.seats.some(s => s && s.userId === userId)) return "Already seated";
            if (this.seats[seatIndex] !== null) return "Seat is taken";
            return null;
        };
        if (problem()) {
            client.send("error", { message: problem() });
            return;
        }

        // Validate buy-in range
        if (!Number.isInteger(buyIn) || buyIn < this.config.minBuy || buyIn > this.config.maxBuy) {
            client.send("error", { message: `Buy-in must be ${this.config.minBuy}-${this.config.maxBuy}` });
            return;
        }

        // Deduct buy-in from Supabase bankroll before seating
        if (!(await this.pay(client, buyIn, "poker_buyin", `Poker buy-in (${this.tier} table — ${this.tableName})`))) return;

        // Paying took a moment, so look again before handing over the seat.
        const here = this.clients.includes(client);
        if (this.closing || !here || problem()) {
            const why = problem();
            await PokerRoom.wallet.give(userId, buyIn, "poker_cashout", "Poker buy-in returned");
            if (here && why) client.send("error", { message: why });
            return;
        }

        this.seats[seatIndex] = {
            sessionId: client.sessionId,
            userId,
            username,
            avatar,
            chips: buyIn,
            holeCards: [],
            currentBet: 0,
            totalBetThisHand: 0,
            status: "sitting_out",
            lastAction: null,
            isDealer: false,
            connected: true,
            leaving: false,
            holdTimer: null,
        };

        // Remove from spectators
        this.spectators.delete(client.sessionId);

        console.log(`  🪑 ${username} sat at seat ${seatIndex} (${buyIn} chips deducted from bankroll)`);

        this.broadcast("player_joined", { seat: seatIndex, username, avatar, chips: buyIn });

        this.broadcastState();
        this.tryStartNewHand();
    }

    handleStandUp(client) {
        const seat = this.findSeatBySession(client.sessionId);
        if (seat === null) return;
        this.playerStandUp(seat);
    }

    playerStandUp(seat) {
        const player = this.seats[seat];

        // All in: their chips are still being played for, so the seat stays
        // until the hand is over and they get whatever it wins them.
        if (this.handRunning() && player.status === "allin") {
            player.leaving = true;
            this.broadcastState();
            return;
        }

        const wasTurn = this.handRunning() && this.currentTurn === seat;
        const wasIn = this.handRunning() && player.status === "active";
        if (this.handRunning() && player.totalBetThisHand > 0) {
            this.goneBets.push({ userId: player.userId, amount: player.totalBetThisHand });
        }
        this.cashOut(seat);

        // Leaving in the middle of a hand is a fold.
        if (wasIn && (wasTurn || this.getActivePlayers().length === 1)) this.nextToAct(seat);
        else this.broadcastState();
    }

    // Empties the seat and sends the chips back to the player's bankroll.
    cashOut(seat) {
        const { userId, username, chips, sessionId, holdTimer } = this.seats[seat];
        clearTimeout(holdTimer);
        this.seats[seat] = null;
        if (chips > 0) this.track(PokerRoom.wallet.give(userId, chips, "poker_cashout", `Poker cashout from ${this.tier} table`));

        console.log(`  🚶 ${username} left seat ${seat} (${chips} chips returned)`);
        this.systemMessage(`${username} left the table`);
        this.broadcast("player_left", { seat, username, chipsReturned: chips });

        // Back to watching, if they're still here
        if (this.clients.some(c => c.sessionId === sessionId)) this.spectators.set(sessionId, { userId, username });
        this.broadcastTableInfo();
    }

    // ── Hand Flow ───────────────────────────────────────────────────────────

    tryStartNewHand() {
        if (this.closing || this.phase !== "waiting") return;

        // Count players with chips who can play
        const activePlayers = this.seats.filter(s => this.canPlay(s));
        if (activePlayers.length < 2) return;

        this.startNewHand();
    }

    canPlay(player) {
        return Boolean(player && player.connected && player.chips > 0);
    }

    // True while cards are out and bets are open (not between hands).
    handRunning() {
        return this.phase !== "waiting" && this.phase !== "showdown";
    }

    startNewHand() {
        this.handNumber++;
        this.communityCards = [];
        this.pot = 0;
        this.goneBets = [];
        this.contested = false;
        this.minRaise = this.config.blinds[1];

        // Reset all seated players
        for (let i = 0; i < MAX_SEATS; i++) {
            if (this.seats[i]) {
                this.seats[i].status = this.canPlay(this.seats[i]) ? "active" : "sitting_out";
                this.seats[i].holeCards = [];
                this.seats[i].currentBet = 0;
                this.seats[i].totalBetThisHand = 0;
                this.seats[i].lastAction = null;
                this.seats[i].isDealer = false;
            }
        }

        // Move dealer button
        this.dealerSeat = this.nextActiveSeat(this.dealerSeat);
        this.seats[this.dealerSeat].isDealer = true;

        // Shuffle deck
        this.deck = shuffleDeck(createDeck());

        // Post blinds
        const sbSeat = this.nextActiveSeat(this.dealerSeat);
        const bbSeat = this.nextActiveSeat(sbSeat);
        const [sb, bb] = this.config.blinds;

        this.postBlind(sbSeat, sb);
        this.postBlind(bbSeat, bb);

        // Deal hole cards
        const activePlayers = this.getActivePlayers();
        for (const seat of activePlayers) {
            this.seats[seat].holeCards = [this.deck.pop(), this.deck.pop()];
        }

        // Send hole cards privately to each player
        for (const seat of activePlayers) {
            const client = this.findClientBySeat(seat);
            if (client) {
                client.send("hole_cards", { cards: this.seats[seat].holeCards });
            }
        }

        this.phase = "preflop";

        this.broadcast("new_hand", {
            handNumber: this.handNumber,
            dealerSeat: this.dealerSeat,
            sbSeat,
            bbSeat,
            blinds: this.config.blinds,
        });

        // Action starts left of big blind (that's the SB in heads-up)
        this.nextToAct(bbSeat);
    }

    postBlind(seat, amount) {
        const player = this.seats[seat];
        const actual = Math.min(amount, player.chips);
        player.chips -= actual;
        player.currentBet = actual;
        player.totalBetThisHand = actual;
        this.pot += actual;
        if (player.chips === 0) player.status = "allin";
    }

    // ── Actions ─────────────────────────────────────────────────────────────

    handleAction(client, action, amount = 0) {
        const seat = this.findSeatBySession(client.sessionId);
        if (seat === null || seat !== this.currentTurn) {
            client.send("error", { message: "Not your turn" });
            return;
        }
        if (!this.handRunning()) return;

        this.executeAction(seat, action, amount);
    }

    executeAction(seat, action, amount = 0) {
        const player = this.seats[seat];
        if (!player || player.status !== "active") return;

        const highestBet = this.getHighestBet();
        const toCall = highestBet - player.currentBet;

        switch (action) {
            case "fold":
                player.status = "folded";
                player.lastAction = "fold";
                break;

            case "check":
                if (toCall > 0) return; // can't check if there's a bet
                player.lastAction = "check";
                break;

            case "call": {
                const callAmount = Math.min(toCall, player.chips);
                player.chips -= callAmount;
                player.currentBet += callAmount;
                player.totalBetThisHand += callAmount;
                this.pot += callAmount;
                player.lastAction = "call";
                if (player.chips === 0) player.status = "allin";
                break;
            }

            case "raise": {
                const everything = player.chips + player.currentBet;
                if (!Number.isInteger(amount)) return;
                if (amount < highestBet + this.minRaise && amount < everything) return; // raise too small
                const raiseTotal = Math.min(amount, everything);
                const raiseCost = raiseTotal - player.currentBet;
                player.chips -= raiseCost;
                this.pot += raiseCost;
                this.minRaise = Math.max(this.minRaise, raiseTotal - highestBet);
                player.currentBet = raiseTotal;
                player.totalBetThisHand += raiseCost;
                player.lastAction = "raise";
                if (player.chips === 0) player.status = "allin";
                break;
            }

            case "all_in": {
                const allInAmount = player.chips;
                player.chips = 0;
                player.currentBet += allInAmount;
                player.totalBetThisHand += allInAmount;
                this.pot += allInAmount;
                player.status = "allin";
                player.lastAction = "all_in";
                this.minRaise = Math.max(this.minRaise, player.currentBet - highestBet);
                break;
            }
        }

        this.broadcast("player_action", {
            seat,
            action: player.lastAction,
            amount: player.currentBet,
            chips: player.chips,
            pot: this.pot,
        });

        this.nextToAct(seat);
    }

    // The one place that decides what happens after someone acts, leaves, or a
    // new card comes: end the hand, deal on, or give the next player their turn.
    nextToAct(fromSeat) {
        this.clearTurnTimer();

        const remaining = this.getActivePlayers();
        if (remaining.length <= 1) {
            this.awardPot(remaining[0]);
            return;
        }

        const highestBet = this.getHighestBet();
        const canAct = remaining.filter(s => this.seats[s].status === "active");
        for (let i = 1; i <= MAX_SEATS; i++) {
            const seat = (fromSeat + i) % MAX_SEATS;
            if (!canAct.includes(seat)) continue;
            const p = this.seats[seat];
            // Owes chips, or hasn't spoken yet and has someone left to bet against
            if (p.currentBet < highestBet || (p.lastAction === null && canAct.length > 1)) {
                this.currentTurn = seat;
                this.broadcastState();
                this.startTurnTimer();
                return;
            }
        }
        this.advancePhase();
    }

    advancePhase() {
        // Reset bets for new round
        for (let i = 0; i < MAX_SEATS; i++) {
            if (this.seats[i]) {
                this.seats[i].currentBet = 0;
                this.seats[i].lastAction = null;
            }
        }
        this.minRaise = this.config.blinds[1];

        // Nobody left to bet against (the rest are all in): run out the board
        const canAct = this.getActivePlayers().filter(s => this.seats[s].status === "active");
        if (canAct.length <= 1) {
            while (this.communityCards.length < 5) {
                this.deck.pop(); // burn
                this.communityCards.push(this.deck.pop());
            }
            this.broadcast("community_cards", { cards: this.communityCards, phase: "runout" });
            this.showdown();
            return;
        }

        switch (this.phase) {
            case "preflop":
                this.phase = "flop";
                this.deck.pop(); // burn
                this.communityCards.push(this.deck.pop(), this.deck.pop(), this.deck.pop());
                this.broadcast("flop", { cards: this.communityCards.slice(0, 3) });
                break;
            case "flop":
                this.phase = "turn";
                this.deck.pop(); // burn
                this.communityCards.push(this.deck.pop());
                this.broadcast("turn", { card: this.communityCards[3] });
                break;
            case "turn":
                this.phase = "river";
                this.deck.pop(); // burn
                this.communityCards.push(this.deck.pop());
                this.broadcast("river", { card: this.communityCards[4] });
                break;
            case "river":
                this.showdown();
                return;
        }

        // First to act after flop = first active player left of dealer
        this.nextToAct(this.dealerSeat);
    }

    // ── Showdown ────────────────────────────────────────────────────────────

    showdown() {
        this.phase = "showdown";
        this.contested = true;
        this.currentTurn = -1;
        this.clearTurnTimer();

        const pots = this.calculateSidePots(this.getActivePlayers());
        const totalPot = pots.reduce((sum, p) => sum + p.amount, 0);
        const rake = Math.min(Math.floor(totalPot * RAKE_PCT), RAKE_CAP);
        this.rakeCollected += rake;

        const results = [];
        let rakeLeft = rake;
        pots.forEach((pot, n) => {
            // Each pot pays its share of the rake, so a small pot can't be charged for a big one
            const potRake = n === pots.length - 1 ? rakeLeft : Math.floor(rake * pot.amount / totalPot);
            rakeLeft -= potRake;
            const toWin = pot.amount - potRake;

            const winners = determineWinners(
                pot.eligible.map(seat => ({ seatIndex: seat, holeCards: this.seats[seat].holeCards })),
                this.communityCards,
            ).filter(w => w.isWinner);

            winners.forEach((w, i) => {
                // Odd chips from a split go to the first winners
                const share = Math.floor(toWin / winners.length) + (i < toWin % winners.length ? 1 : 0);
                const player = this.seats[w.seatIndex];
                player.chips += share;
                results.push({
                    seat: w.seatIndex,
                    username: player.username,
                    holeCards: player.holeCards,
                    handName: w.hand.name,
                    handCards: w.hand.cards,
                    chipsWon: share,
                });
            });
        });

        // Broadcast showdown results (reveal hole cards)
        this.broadcast("showdown", {
            results,
            communityCards: this.communityCards,
            pot: totalPot,
            rake,
        });

        // Log hand (would save to Supabase)
        console.log(`  🃏 Hand #${this.handNumber} — pot: ${totalPot}, rake: ${rake}, winner(s): ${results.map(r => r.username).join(', ')}`);

        this.finishHand(TIME.showdown);
    }

    // Shows the result for a moment, then clears the table and deals again.
    finishHand(pause) {
        this.broadcastState();
        this.handTimer = setTimeout(() => {
            this.phase = "waiting";
            this.pot = 0;
            this.goneBets = [];
            this.communityCards = [];

            for (let i = 0; i < MAX_SEATS; i++) {
                const player = this.seats[i];
                if (!player) continue;
                Object.assign(player, { status: "sitting_out", holeCards: [], currentBet: 0, totalBetThisHand: 0, lastAction: null });
                if (player.chips <= 0) {
                    // Keep them seated but sitting_out — they can add chips
                    this.broadcast("player_busted", { seat: i, username: player.username });
                    // Bankroll floor — if player has less than 1000 total, top them up
                    this.track(PokerRoom.wallet.floor(player.userId).catch((err) =>
                        console.error(`  ❌ Bankroll floor failed for ${player.username}:`, err.message)));
                }
                if (player.leaving) this.cashOut(i);
            }

            this.broadcastState();
            this.tryStartNewHand();
        }, pause);
    }

    calculateSidePots(inHand) {
        // Get all-in amounts sorted
        const bets = inHand.map(seat => ({
            seat,
            totalBet: this.seats[seat].totalBetThisHand,
        })).sort((a, b) => a.totalBet - b.totalBet);

        const everyBet = [
            ...this.seats.filter(Boolean).map(s => s.totalBetThisHand),
            ...this.goneBets.map(b => b.amount),
        ];
        const pots = [];
        let previousBet = 0;

        for (let i = 0; i < bets.length; i++) {
            const currentBet = bets[i].totalBet;
            if (currentBet <= previousBet) continue;

            const increment = currentBet - previousBet;
            // Everyone who bet at least this much contributes
            const eligible = bets.filter(b => b.totalBet >= currentBet).map(b => b.seat);
            // Count everyone who contributed to this level, including players who folded or left
            let potAmount = 0;
            for (const total of everyBet) {
                const contributed = Math.min(total - previousBet, increment);
                if (contributed > 0) potAmount += contributed;
            }

            if (potAmount > 0) {
                pots.push({ amount: potAmount, eligible });
            }
            previousBet = currentBet;
        }

        // A player who folded may have bet more than anyone still in. That goes in the last pot.
        pots[pots.length - 1].amount += this.pot - pots.reduce((sum, p) => sum + p.amount, 0);

        return pots;
    }

    awardPot(winningSeat) {
        this.phase = "showdown"; // the hand is over, so nobody can act on it again
        this.currentTurn = -1;
        const player = this.seats[winningSeat];
        const rake = Math.min(Math.floor(this.pot * RAKE_PCT), RAKE_CAP);
        const winnings = this.pot - rake;
        player.chips += winnings;
        this.rakeCollected += rake;

        this.broadcast("pot_awarded", {
            seat: winningSeat,
            username: player.username,
            amount: winnings,
            rake,
            reason: "everyone_folded",
        });

        console.log(`  🃏 Hand #${this.handNumber} — ${player.username} wins ${winnings} (all folded), rake: ${rake}`);
        this.systemMessage(`${player.username} wins $${winnings.toLocaleString()} — everyone folded`);

        this.finishHand(TIME.foldedOut);
    }

    // ── Turn Timer ──────────────────────────────────────────────────────────

    startTurnTimer() {
        this.clearTurnTimer();

        let timeLeft = TIME.turn;

        this.broadcast("turn_change", {
            seat: this.currentTurn,
            timeLimit: TIME.turn,
        });

        this.turnTimer = setInterval(() => {
            timeLeft--;
            if (timeLeft <= 5) {
                this.broadcast("timer_warning", { seat: this.currentTurn, secondsLeft: timeLeft });
            }
            if (timeLeft <= 0) {
                this.clearTurnTimer();
                // Auto-fold on timeout
                this.executeAction(this.currentTurn, "fold");
            }
        }, 1000);
    }

    clearTurnTimer() {
        if (this.turnTimer) {
            clearInterval(this.turnTimer);
            this.turnTimer = null;
        }
    }

    // ── Chat ────────────────────────────────────────────────────────────────

    handleChat(client, { message, type }) {
        if (typeof message !== "string" || !message || message.length > 200) return;

        const chatMsg = {
            username: client.userData.username,
            message,
            type: type === "emote" ? "emote" : "text", // "system" is only for the table itself
            timestamp: Date.now(),
        };

        this.chatLog.push(chatMsg);
        if (this.chatLog.length > 50) this.chatLog.shift();

        this.broadcast("chat_message", chatMsg);
    }

    // ── Add Chips (between hands) ───────────────────────────────────────────

    async handleAddChips(client, { amount }) {
        const seat = this.findSeatBySession(client.sessionId);
        if (seat === null) return;

        const player = this.seats[seat];
        const problem = () => {
            if (this.seats[seat] !== player) return "You're not seated";
            if (this.phase !== "waiting" && player.status !== "sitting_out") return "Can only add chips between hands";
            if (player.chips + amount > this.config.maxBuy) return `Max buy-in is ${this.config.maxBuy}`;
            return null;
        };
        if (!Number.isInteger(amount) || amount <= 0) return;
        if (problem()) {
            client.send("error", { message: problem() });
            return;
        }

        if (!(await this.pay(client, amount, "poker_addon", `Poker add-on (${this.tier} table)`))) return;

        // A hand may have started while the payment went through
        if (this.closing || problem()) {
            const why = problem();
            await PokerRoom.wallet.give(player.userId, amount, "poker_cashout", "Poker add-on returned");
            if (why) client.send("error", { message: why });
            return;
        }

        player.chips += amount;
        this.broadcast("chips_added", { seat, amount, total: player.chips });
        this.broadcastState();
        this.tryStartNewHand();
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    findSeatBySession(sessionId) {
        for (let i = 0; i < MAX_SEATS; i++) {
            if (this.seats[i] && this.seats[i].sessionId === sessionId) return i;
        }
        return null;
    }

    findClientBySeat(seat) {
        const player = this.seats[seat];
        if (!player) return null;
        for (const client of this.clients) {
            if (client.sessionId === player.sessionId) return client;
        }
        return null;
    }

    getActivePlayers() {
        // Returns seat indices of players who are in the current hand
        const seats = [];
        for (let i = 0; i < MAX_SEATS; i++) {
            if (this.seats[i] && (this.seats[i].status === "active" || this.seats[i].status === "allin")) {
                seats.push(i);
            }
        }
        return seats;
    }

    nextActiveSeat(fromSeat) {
        // Find next occupied seat with chips (clockwise)
        for (let i = 1; i <= MAX_SEATS; i++) {
            const seat = (fromSeat + i) % MAX_SEATS;
            if (this.seats[seat] && this.seats[seat].chips > 0 && this.seats[seat].status !== "sitting_out") {
                return seat;
            }
        }
        return fromSeat;
    }

    getHighestBet() {
        let max = 0;
        for (const s of this.seats) {
            if (s && s.currentBet > max) max = s.currentBet;
        }
        return max;
    }

    systemMessage(text) {
        const msg = { username: "🃏 OTJ", message: text, type: "system", timestamp: Date.now() };
        this.chatLog.push(msg);
        if (this.chatLog.length > 50) this.chatLog.shift();
        this.broadcast("chat_message", msg);
    }

        // ── State Broadcasting ──────────────────────────────────────────────────

    getGameState(forClient) {
        const mySeat = this.findSeatBySession(forClient.sessionId);

        return {
            tableName: this.tableName,
            tier: this.tier,
            blinds: this.config.blinds,
            roomCode: this.roomCode,
            phase: this.phase,
            pot: this.pot,
            communityCards: this.communityCards,
            dealerSeat: this.dealerSeat,
            currentTurn: this.currentTurn,
            handNumber: this.handNumber,
            minRaise: this.minRaise,
            seats: this.seats.map((s, i) => {
                if (!s) return null;
                return {
                    username: s.username,
                    avatar: s.avatar,
                    chips: s.chips,
                    currentBet: s.currentBet,
                    status: s.connected ? s.status : "disconnected",
                    lastAction: s.lastAction,
                    isDealer: s.isDealer,
                    // Only show hole cards to the player themselves
                    holeCards: i === mySeat ? s.holeCards : (this.phase === "showdown" && this.contested && (s.status === "active" || s.status === "allin") ? s.holeCards : []),
                };
            }),
            spectatorCount: this.spectators.size,
            mySeat,
        };
    }

    broadcastState() {
        for (const client of this.clients) {
            client.send("game_state", this.getGameState(client));
        }
    }

    broadcastTableInfo() {
        this.broadcast("table_info", {
            tableName: this.tableName,
            tier: this.tier,
            playerCount: this.seats.filter(s => s !== null).length,
            spectatorCount: this.spectators.size,
            roomCode: this.roomCode,
        });
    }

    // ── Closing up ──────────────────────────────────────────────────────────

    onBeforeShutdown() {
        this.closing = true; // so that being disconnected doesn't count as folding
        super.onBeforeShutdown();
    }

    // Also runs when the server restarts for an update. A hand that was cut
    // short is called off: everyone gets their stack and their bets back.
    async onDispose() {
        if (!this.seats) return; // the room was refused before it opened
        this.closing = true;
        this.clearTurnTimer();
        clearTimeout(this.handTimer);
        clearTimeout(this.idleTimer);

        const owed = this.handRunning() ? [...this.goneBets] : [];
        for (const player of this.seats) {
            if (!player) continue;
            clearTimeout(player.holdTimer);
            owed.push({ userId: player.userId, amount: player.chips + (this.handRunning() ? player.totalBetThisHand : 0) });
        }
        this.seats.fill(null);

        for (const { userId, amount } of owed) {
            if (amount > 0) this.track(PokerRoom.wallet.give(userId, amount, "poker_cashout", `Poker table closed (${this.tier})`));
        }
        await Promise.allSettled([...this.unfinished]);
        console.log(`🃏 PokerRoom disposed: ${this.tableName}`);
    }
}

// Who is this, and where are their Bucks? The tests plug in pretend ones.
PokerRoom.wallet = createWallet(supabase);
PokerRoom.identify = async (token) => {
    if (typeof token !== "string") return null;
    const { data, error } = await supabase.auth.getUser(token);
    return error ? null : data.user.id;
};

module.exports = { PokerRoom, TIME };
