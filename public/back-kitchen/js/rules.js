// The rules of Texas Hold'em, with no drawing code in here at all.
// The same file can later run on the game server, so the server and the screen always agree.
(function (root) {
  const RANKS = '23456789TJQKA', SUITS = 'shdc';
  const NAMES = ['High card', 'A pair', 'Two pair', 'Three of a kind', 'A straight', 'A flush', 'A full house', 'Four of a kind', 'A straight flush'];
  const rank = c => RANKS.indexOf(c[0]) + 2;

  function newDeck() { const d = []; for (const s of SUITS) for (const r of RANKS) d.push(r + s); return d; }
  function shuffle(d, rnd) { for (let i = d.length - 1; i > 0; i--) { const j = rnd(i + 1); [d[i], d[j]] = [d[j], d[i]]; } return d; }
  function fairRandom(n) { // unbiased, from the browser's secure generator
    const max = Math.floor(0x100000000 / n) * n, b = new Uint32Array(1);
    do { root.crypto.getRandomValues(b); } while (b[0] >= max);
    return b[0] % n;
  }

  // Score five cards as a list that can be compared left to right.
  function score5(cs) {
    const rs = cs.map(rank).sort((a, b) => b - a);
    const flush = cs.every(c => c[1] === cs[0][1]);
    const n = {}; rs.forEach(r => n[r] = (n[r] || 0) + 1);
    const g = Object.keys(n).map(Number).sort((a, b) => n[b] - n[a] || b - a);
    let st = 0;
    if (g.length === 5) { if (rs[0] - rs[4] === 4) st = rs[0]; else if (rs[0] === 14 && rs[1] === 5) st = 5; }
    const k = n[g[0]], k2 = n[g[1]];
    if (flush && st) return [8, st];
    if (k === 4) return [7, ...g];
    if (k === 3 && k2 === 2) return [6, ...g];
    if (flush) return [5, ...rs];
    if (st) return [4, st];
    if (k === 3) return [3, ...g];
    if (k === 2 && k2 === 2) return [2, ...g];
    if (k === 2) return [1, ...g];
    return [0, ...rs];
  }
  function cmp(a, b) { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; }
  function best(cards) {
    let top = null, five = null;
    const n = cards.length;
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
      const f = [cards[a], cards[b], cards[c], cards[d], cards[e]], s = score5(f);
      if (!top || cmp(s, top) > 0) { top = s; five = f; }
    }
    return { score: top, cards: five, name: top[0] === 8 && top[1] === 14 ? 'A royal flush' : NAMES[top[0]] };
  }

  class Table {
    // players: [{name, chips}] in seat order. rnd(n) gives 0..n-1. deckFn lets a test or the demo stack the deck.
    constructor({ players, sb = 10, bb = 20, rnd = fairRandom, deckFn = null }) {
      Object.assign(this, { sb, bb, rnd, deckFn, hand: 0, dealer: -1, phase: 'idle' });
      this.p = players.map((x, i) => ({ seat: i, name: x.name, chips: x.chips, bet: 0, total: 0, cards: [], folded: true, acted: false, seen: 0 }));
    }
    _next(i, ok) { const n = this.p.length; for (let k = 1; k <= n; k++) { const q = this.p[(i + k + n) % n]; if (ok(q)) return q.seat; } return -1; }
    _put(q, amt) { const a = Math.min(amt, q.chips); q.chips -= a; q.bet += a; q.total += a; return a; }
    get live() { return this.p.filter(q => !q.folded); }
    get pot() { return this.p.reduce((s, q) => s + q.total, 0); }
    get alive() { return this.p.filter(q => q.chips > 0); }

    startHand() {
      if (this.phase !== 'idle') throw Error('hand already running');
      if (this.alive.length < 2) throw Error('need two players with chips');
      const ev = []; this.hand++;
      this.dealer = this._next(this.dealer, q => q.chips > 0);
      for (const q of this.p) Object.assign(q, { bet: 0, total: 0, cards: [], folded: q.chips <= 0, acted: false, seen: 0 });
      this.board = []; this.deck = this.deckFn ? this.deckFn(this.hand) : shuffle(newDeck(), this.rnd);
      const inHand = q => !q.folded, heads = this.live.length === 2;
      const s = heads ? this.dealer : this._next(this.dealer, inHand), b = this._next(s, inHand);
      ev.push({ t: 'hand', n: this.hand, dealer: this.dealer });
      ev.push({ t: 'blind', seat: s, amt: this._put(this.p[s], this.sb), big: false });
      ev.push({ t: 'blind', seat: b, amt: this._put(this.p[b], this.bb), big: true });
      for (let r = 0; r < 2; r++) { let i = this.dealer; for (let k = 0; k < this.live.length; k++) { i = this._next(i, inHand); this.p[i].cards.push(this.deck.pop()); } }
      ev.push({ t: 'deal', from: this._next(this.dealer, inHand), seats: this.live.map(q => q.seat) });
      this.phase = 'bet'; this.street = 0; this.cur = this.bb; this.step = this.bb; this.shown = false;
      this.turn = b; this._advance(ev);
      return ev;
    }
    legal() {
      if (this.phase !== 'bet') return null;
      const q = this.p[this.turn], owe = Math.max(0, this.cur - q.bet), call = Math.min(owe, q.chips), max = q.bet + q.chips;
      // A short all-in does not let players who already acted raise again, until the shortfalls add up to a full raise.
      const open = !q.acted || this.cur - q.seen >= this.step;
      const someone = this.live.some(o => o !== q && o.chips > 0);
      const canRaise = open && someone && q.chips > owe;
      return { seat: q.seat, owe, call, canCheck: owe === 0, canRaise, min: Math.min(this.cur + this.step, max), max };
    }
    act(kind, to) {
      const L = this.legal(); if (!L) throw Error('nobody to act');
      const q = this.p[this.turn], ev = [];
      if (kind === 'fold') { q.folded = true; ev.push({ t: 'act', seat: q.seat, kind }); }
      else if (kind === 'check') { if (!L.canCheck) throw Error('cannot check'); ev.push({ t: 'act', seat: q.seat, kind }); }
      else if (kind === 'call') { if (L.canCheck) throw Error('nothing to call'); const amt = this._put(q, L.owe); ev.push({ t: 'act', seat: q.seat, kind, amt, bet: q.bet, allin: !q.chips }); }
      else if (kind === 'raise') {
        if (!L.canRaise) throw Error('cannot raise');
        if (!Number.isInteger(to) || to > L.max || to < L.min) throw Error('bad raise size');
        const first = this.cur === 0, by = to - this.cur, amt = this._put(q, to - q.bet);
        if (by >= this.step) { this.step = by; for (const o of this.p) if (o !== q) o.acted = false; }
        this.cur = to;
        ev.push({ t: 'act', seat: q.seat, kind, first, amt, bet: q.bet, allin: !q.chips });
      } else throw Error('unknown action');
      q.acted = true; q.seen = this.cur;
      this._advance(ev);
      return ev;
    }
    _advance(ev) {
      if (this.live.length === 1) { this._refund(ev); ev.push({ t: 'collect', pot: this.pot }); return this._finish(ev, false); }
      const able = this.live.filter(q => q.chips > 0);
      const top = q => Math.max(...this.live.filter(o => o !== q).map(o => o.bet));
      const wants = q => !q.folded && q.chips > 0 && (q.bet < this.cur || !q.acted) && !(able.length === 1 && q.bet >= top(q));
      const t = this._next(this.turn, wants);
      if (t >= 0) { this.turn = t; ev.push({ t: 'turn', seat: t }); return; }
      this._refund(ev);
      ev.push({ t: 'collect', pot: this.pot });
      for (const q of this.p) { q.bet = 0; q.acted = false; q.seen = 0; }
      this.cur = 0; this.step = this.bb;
      if (this.street === 3) return this._finish(ev, true);
      const runout = this.live.filter(q => q.chips > 0).length < 2;
      if (runout && !this.shown) { this.shown = true; ev.push({ t: 'reveal', seats: this.live.map(q => q.seat), runout: true }); }
      this.street++; this.deck.pop(); // burn one
      const cards = []; for (let i = 0; i < (this.street === 1 ? 3 : 1); i++) cards.push(this.deck.pop());
      this.board.push(...cards);
      ev.push({ t: 'board', street: this.street, cards, start: this.board.length - cards.length, runout });
      this.turn = this.dealer;
      this._advance(ev);
    }
    _refund(ev) { // chips nobody matched go straight back
      const s = [...this.p].sort((a, b) => b.total - a.total), d = s[0].total - s[1].total;
      if (d > 0) { s[0].total -= d; s[0].bet -= Math.min(d, s[0].bet); s[0].chips += d; ev.push({ t: 'refund', seat: s[0].seat, amt: d }); }
    }
    pots() {
      const out = [], lv = [...new Set(this.p.filter(q => !q.folded).map(q => q.total))].sort((a, b) => a - b); let prev = 0;
      for (const l of lv) {
        const amount = this.p.reduce((s, q) => s + Math.max(0, Math.min(q.total, l) - prev), 0), seats = this.live.filter(q => q.total >= l).map(q => q.seat);
        if (amount) out.push({ amount, seats }); prev = l;
      }
      const extra = this.p.reduce((s, q) => s + Math.max(0, q.total - prev), 0); // folded chips above the last level
      if (extra) out[out.length - 1].amount += extra;
      return out;
    }
    _finish(ev, showdown) {
      const res = {};
      if (showdown) {
        if (!this.shown) ev.push({ t: 'reveal', seats: this.live.map(q => q.seat), runout: false });
        for (const q of this.live) res[q.seat] = best([...q.cards, ...this.board]);
        ev.push({ t: 'hands', hands: res });
      }
      const pots = this.pots();
      pots.forEach((pot, i) => {
        let win = pot.seats;
        if (showdown) { const top = pot.seats.reduce((m, s) => !m || cmp(res[s].score, m) > 0 ? res[s].score : m, null); win = pot.seats.filter(s => cmp(res[s].score, top) === 0); }
        const n = this.p.length, order = [...win].sort((a, b) => ((a - this.dealer - 1 + n) % n) - ((b - this.dealer - 1 + n) % n));
        const each = Math.floor(pot.amount / order.length); let odd = pot.amount - each * order.length;
        const winners = order.map(seat => { const amt = each + (odd-- > 0 ? 1 : 0); this.p[seat].chips += amt; return { seat, amt }; });
        ev.push({ t: 'win', i, of: pots.length, amount: pot.amount, winners, name: showdown ? res[order[0]].name : null, cards: showdown ? res[order[0]].cards : null });
      });
      for (const q of this.p) { q.bet = 0; q.total = 0; }
      this.phase = 'idle';
      ev.push({ t: 'end', out: this.p.filter(q => q.chips === 0).map(q => q.seat), over: this.alive.length === 1 });
    }
  }
  const api = { Table, best, cmp, newDeck, shuffle, RANKS, SUITS };
  if (typeof module !== 'undefined') module.exports = api; else root.Rules = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
