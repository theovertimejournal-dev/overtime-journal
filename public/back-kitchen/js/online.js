// The table when everyone is on their own phone.
// The server is the referee. It sends batches: { ev: what just happened, st: the whole table afterwards }.
// This file queues them so each one is acted out in order, and keeps the order pad showing the right thing.
// The website page around this one owns the connection, and hands it over as `line` through Kitchen.connect().
{
  const K = window.Kitchen, I = K.inside, { el, btn, fill, money, say, go, seats, CREW, SUITS, panel } = { ...I, seats: K.seats }, $ = s => document.querySelector(s);
  const STAKES = [['rookie', '5 / 10', 200], ['regular', '25 / 50', 1000], ['high_roller', '100 / 200', 5000]];
  const NAMES = CREW.map(c => c.name);
  let line = null, st = null, queue = [], run = 0, busy = false, showing = '', pick = -1, suit = 0, buy = 0, sent = -1, endsAt = 0, missed = null, stale = false, waiting = false, tier = 'rookie', leaving = 0;
  const now = () => performance.now(), idle = () => st.phase === 'idle', mine = () => st.me >= 0 ? st.seats[st.me] : null;
  const ready = s => s && s.online && !s.away && !s.leaving && s.chips > 0;

  // ---------- a stand-in for the referee, holding only what this player may know
  const T = { p: [], get live() { return this.p.filter(q => !q.folded); }, get alive() { return this.p.filter(q => q.chips > 0); }, legal: () => st.legal };
  function know(s) {
    st = s; T.sb = s.sb; T.bb = s.bb; T.hand = s.hand; T.dealer = s.dealer; T.phase = s.phase; T.turn = s.turn; T.cur = s.cur; T.pot = s.pot;
    T.p = s.seats.map((q, i) => ({ seat: i, chips: q ? q.chips : 0, bet: q ? q.bet : 0, total: q ? q.total : 0, folded: !q || !q.in, cards: i === s.me ? s.cards : q && q.cards || [] }));
  }

  // ---------- one batch after another
  function batch(b) {
    b.at = now();
    if (document.hidden) { missed = b; return; }
    if (!st || stale || (queue.length && b.at - queue[0].at > 12000)) return jump(b); // too far behind to act it all out
    queue.push(b); if (!busy) pump();
  }
  async function pump() {
    const my = run; busy = true;
    while (queue.length) {
      const b = queue[0]; know(b.st); endsAt = b.at + b.st.clock;
      if (!b.ev.length && sent === st.turnId) sent = -1; // the server didn't take our move, so ask again
      if (b.ev.length && showing.startsWith('turn')) hide(); // the clock ran out on us
      else if (b.ev.length && showing.startsWith('in')) { showing = 'in'; panel.querySelector('h2').textContent = 'You’re in'; }
      for (const e of b.ev) { if (e.cards && e.t === 'reveal') for (const i in e.cards) T.p[i].cards = e.cards[i]; if (e.t === 'hand') { hide(); T.p.forEach((q, i) => seats[i].an.mood.slump = 0); } await K.ON[e.t](e); if (my !== run) return; }
      queue.shift(); settle(); show();
    }
    busy = false;
  }
  // Skip the show and set the table exactly as it stands.
  function jump(b) {
    run++; queue = []; busy = false; missed = null; stale = false; sent = -1; Felt.halt(); I.chips.list.clear(); I.pot = null; for (const s of seats) { s.chips = null; s.bet = null; s.an.fx = {}; s.an.arms.forEach(a => s.an.rest(a)); } I.clear(); K.pig.mood.jaw = 0; K.pig.mood.lid = Cast.SPEC.pig.rest;
    know(b.st); endsAt = b.at + st.clock; settle(); const Y = Felt.Y, scene = I.button.parent;
    I.button.visible = st.dealer >= 0 && st.hand > 0; if (st.dealer >= 0) { const [x, z] = seats[st.dealer].dealerAt; I.button.position.set(x, Y + .007, z); }
    if (!idle()) {
      let middle = st.pot;
      st.seats.forEach((q, i) => {
        if (!q) return; const s = seats[i]; middle -= q.bet; if (q.bet) s.bet = I.chips.stack(q.bet, ...s.betAt); s.folded = !q.in; if (!q.in) { if (q.total) I.status(s, 'Folded'); s.plate.classList.add('out'); return; } if (!q.chips) I.status(s, 'All in', true);
        for (let k = 0; k < 2; k++) { const c = new Felt.Card(scene), [x, z] = s.cardAt(k); c.o.position.set(x, Y + .004 + k * .002, z); c.yaw = q.cards ? 0 : s.yaw + Math.PI; if (q.cards) { c.show(q.cards[k]); c.flip = 1; c.up = true; s.hand.append(I.mini(q.cards[k])); } c.pose(); s.cards.push(c); }
      });
      if (middle > 0) I.pot = I.chips.stack(middle, ...I.MID);
      st.board.forEach((c, n) => { const k = new Felt.Card(scene); k.o.position.set((n - 2) * .125, Y + .004, .14); k.show(c); k.flip = 1; k.up = true; k.pose(); I.board.push(k); $('#board').append(I.mini(c)); $('#board').hidden = false; });
    }
    hide(); go('wide'); if (st.turn >= 0) { queue = [{ at: b.at, st: b.st, ev: [{ t: 'turn', seat: st.turn }] }]; pump(); } else show();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && missed) jump(missed); });

  // Make names, suits, stacks and empty chairs match the server.
  function settle() {
    st.seats.forEach((q, i) => {
      const s = seats[i]; s.in = !!q; s.an.root.visible = !!q || i === pick; s.c.name = q ? q.name : NAMES[i]; s.pn.textContent = s.c.name + (i === st.me ? ' (you)' : ''); s.plate.classList.toggle('me', i === st.me);
      if (!q) { s.folded = true; s.cards.forEach(c => c.gone()); s.cards = []; if (s.chips) I.chips.drop(s.chips); s.chips = null; s.n = 0; I.status(s, ''); s.hand.replaceChildren(); s.plate.classList.remove('out', 'turn', 'won'); return; }
      if (s.suitNow !== q.suit) { s.suitNow = q.suit; s.an.setSuit(SUITS[q.suit][1]); }
      if (!s.chips || s.n !== q.chips) I.stackTo(s, q.chips);
      const off = !q.online ? 'No signal' : q.leaving ? 'Leaving' : q.away ? 'Sitting out' : idle() && !q.chips ? 'Out of chips' : ''; if (off || s.off) { if (off || idle()) I.status(s, off); s.off = off; }
    });
    $('#invite').hidden = st.seats.every(Boolean);
    $('#home').hidden = false; $('#home').textContent = 'Leave table';
  }

  // ---------- what goes on the order pad
  const hide = () => { showing = ''; fill(); };
  function show() {
    const me = mine(); let key, draw;
    if (!me) { const free = st.seats.some(s => !s); key = free ? 'pick' + st.seats.map(s => s ? s.name : '').join('|') + st.bank + waiting : 'watch'; draw = free ? picker : () => fill(I.ahead(0, 'The table is full', 'You can watch from the door with Frank.')); }
    else if (st.legal && sent !== st.turnId) { key = 'turn' + st.turnId; draw = () => I.turnPanel(st.me); }
    else if (me.in) { const w = st.seats[st.turn]; key = 'in' + st.hand + st.turn + st.pot + sent; draw = () => fill(I.ahead(0, w && st.turn !== st.me ? `${w.name} is thinking` : 'You’re in', `Pot ${money(st.pot)}`), I.emotes(seats[st.me]), I.hold(st.cards)); }
    else if (!me.chips) { key = 'broke' + st.bank + waiting; draw = broke; }
    else if (me.away) { key = 'away'; draw = () => fill(I.ahead(0, 'You’re sitting out', 'Your chips are safe. Frank is watching them.'), row(btn('Deal me back in', 'hot', () => line.send('back')))); }
    else if (idle() && st.seats.filter(ready).length < 2) { key = 'alone' + st.seats.filter(Boolean).length; draw = alone; }
    else { key = 'out' + idle() + st.hand; draw = () => fill(I.ahead(0, idle() ? 'Shuffling' : 'You’re out of this one', idle() ? 'Next hand coming up.' : 'Back in on the next hand.'), I.emotes(seats[st.me])); }
    if (key === showing) return; if (!key.startsWith('pick')) unpick(); showing = key; draw();
  }
  const row = (...b) => { const a = el('div', 'acts'); a.append(...b); return a; };
  const unpick = () => { if (pick < 0) return; const s = seats[pick]; pick = -1; I.lock = false; s.an.root.visible = s.in; go('wide'); };
  // Three sizes of buy-in. Ones the player can't afford are greyed out.
  function buyins() {
    const { minBuy: a, maxBuy: z } = st, sizes = [a, (a + z) / 2, z], box = el('div', 'pre'); if (!sizes.includes(buy) || buy > st.bank) buy = a;
    for (const n of sizes) { const b = btn(money(n), 'chipb' + (n === buy ? ' on' : ''), () => { buy = n; [...box.children].forEach(c => { c.classList.toggle('on', c === b); c.setAttribute('aria-pressed', c === b); }); }); b.disabled = n > st.bank; b.setAttribute('aria-pressed', n === buy); box.append(b); }
    return box;
  }
  const purse = () => st.bank < st.minBuy ? `You have ${money(st.bank)} OTJ Bucks. This table starts at ${money(st.minBuy)}.` : `Blinds ${st.sb} and ${st.bb}. You have ${money(st.bank)} OTJ Bucks.`;
  const pay = (b, ...msg) => { waiting = true; b.disabled = true; b.textContent = 'Counting it out'; line.send(...msg); setTimeout(() => { if (waiting) { waiting = false; if (st) show(); } }, 6000); };

  function picker() {
    if (pick < 0 || st.seats[pick]) { const old = pick; pick = [1, 0, 2, 3].find(i => !st.seats[i]); if (old >= 0) seats[old].an.root.visible = seats[old].in; if (old < 0) suit = (pick * 2 + 1) % SUITS.length; }
    const c = CREW[pick], s = seats[pick]; s.an.root.visible = true; I.lock = true; go('face', pick); s.an.gaze.copy(I.SHOTS.face(pick)[0]); s.an.setSuit(SUITS[suit][1]); s.suitNow = -1;
    const tabs = el('div', 'tabs'); CREW.forEach((k, i) => { const q = st.seats[i], b = btn(NAMES[i], i === pick ? 'on' : '', () => { seats[pick].an.root.visible = seats[pick].in; pick = i; picker(); I.emote(seats[i], ['laugh', 'stare', 'shake', 'stare'][i]); }); b.setAttribute('aria-pressed', i === pick); if (q) { b.disabled = true; b.classList.add('off'); b.setAttribute('aria-label', `${NAMES[i]}, taken by ${q.name}`); } tabs.append(b); });
    const sw = el('div', 'sw'); sw.setAttribute('role', 'group'); sw.setAttribute('aria-label', 'Suit colour'); SUITS.forEach(([n, h], i) => { const b = btn('', i === suit ? 'on' : '', () => { suit = i; s.an.setSuit(h); [...sw.children].forEach((q, j) => { q.classList.toggle('on', j === i); q.setAttribute('aria-pressed', j === i); }); }); b.style.setProperty('--c', h); b.setAttribute('aria-label', n + ' suit'); b.setAttribute('aria-pressed', i === suit); sw.append(b); });
    const sit = btn('Sit down', 'hot', b => pay(b, 'sit', { seat: pick, suit, buyIn: buy }), 'sit'); sit.disabled = st.bank < st.minBuy;
    fill(tabs, I.ahead(0, NAMES[pick], c.line), sw, buyins(), el('p', 'fine', purse()), row(sit));
  }
  function broke() {
    const b = btn('Buy back in', 'hot', x => pay(x, 'rebuy', { amount: buy }), 'rebuy'); const box = buyins(); b.disabled = st.bank < st.minBuy;
    fill(I.ahead(0, 'Cleaned out', purse()), box, row(b));
  }
  function alone() {
    const n = st.seats.filter(Boolean).length; go('wide');
    fill(I.ahead(0, n > 1 ? 'Waiting for the others' : 'Nobody else is here yet', 'Send the link. Cards go out when two of you are ready.'), el('p', 'code', st.code), row(btn('Share the link', 'hot', share, 'share')), I.emotes(seats[st.me]));
  }
  async function share() {
    const url = `${location.origin}/poker/kitchen/${st.code}`, text = 'There’s a seat for you in the back kitchen.';
    try { if (navigator.share && matchMedia('(pointer: coarse)').matches) return await navigator.share({ title: 'The Back Kitchen', text, url }); await navigator.clipboard.writeText(url); note('Link copied. Paste it to your friends.'); }
    catch (e) { if (e.name !== 'AbortError') note(`Tell them the code: ${st.code}`); }
  }
  let noteTimer; function note(t, stay) { clearTimeout(noteTimer); const n = $('#note'); n.textContent = t || ''; n.hidden = !t; if (t && !stay) noteTimer = setTimeout(() => n.hidden = true, 3500); }

  // ---------- my moves
  const net = {
    send: (...m) => line && line.send(...m),
    act(kind, to) { if (sent === st.turnId) return; sent = st.turnId; I.closeup++; line.send('act', { kind, to, turnId: st.turnId }); show(); },
    turn(i) { if (i === st.me && st.legal) { Sound.play('turn'); if (navigator.vibrate) try { navigator.vibrate(60); } catch { /* not allowed until the first tap */ } } show(); },
  };
  // The shot clock: a bar on your own pad, and the last ten seconds on everybody's name plate.
  setInterval(() => {
    if (!st || st.turn < 0) return; const left = Math.max(0, Math.ceil((endsAt - now()) / 1000)), s = seats[st.turn], my = showing.startsWith('turn');
    if (my) panel.style.setProperty('--left', Math.min(1, (endsAt - now()) / 30000)); panel.classList.toggle('clock', my);
    if (s.plate.classList.contains('turn') && left <= 10 && st.seats[st.turn].online) I.status(s, `${left}s`, left <= 5);
  }, 250);
  const unclock = new MutationObserver(() => { if (!showing.startsWith('turn')) panel.classList.remove('clock'); }); unclock.observe(panel, { childList: true });

  // ---------- the front door: open a table, or knock with a code
  function front(problem) {
    off(); I.net = null; CREW.forEach((c, i) => { c.name = NAMES[i]; seats[i].pn.textContent = c.name; seats[i].suitNow = -1; seats[i].an.setSuit(SUITS[c.suit][1]); seats[i].plate.classList.remove('me'); }); I.menu(); go('wide'); showing = 'front';
    $('#home').hidden = false; $('#home').textContent = 'Back to OTJ';
    const tabs = el('div', 'pre'); for (const [id, label] of STAKES) { const b = btn(label, 'chipb' + (id === tier ? ' on' : ''), () => { tier = id; [...tabs.children].forEach(c => { c.classList.toggle('on', c === b); c.setAttribute('aria-pressed', c === b); }); info.textContent = blurb(); }); b.setAttribute('aria-pressed', id === tier); tabs.append(b); }
    const blurb = () => `Blinds ${STAKES.find(s => s[0] === tier)[1]}. Sit down with ${money(STAKES.find(s => s[0] === tier)[2])} OTJ Bucks or more.`, info = el('p', 'fine', blurb());
    const code = el('input', 'codebox'); code.id = 'code'; code.maxLength = 5; code.placeholder = 'Code'; code.autocomplete = 'off'; code.autocapitalize = 'characters'; code.spellcheck = false; code.setAttribute('aria-label', 'Table code');
    const knock = () => { const c = code.value.trim().toUpperCase(); if (c.length === 5) enter(() => line.join(c)); else note('Codes are five letters or numbers.'); }; code.addEventListener('keydown', e => e.key === 'Enter' && knock());
    const join = row(code, btn('Knock', 'plain', knock, 'join')), more = row(btn('Watch a demo hand', 'link', () => { hide(); K.demo(); $('#home').textContent = 'Back'; }), btn('Share one phone', 'link', () => { showing = ''; I.menu(); $('#home').hidden = false; $('#home').textContent = 'Back'; }));
    fill(I.ahead(0, 'Tell Frank who sent you', 'Two to four players, each on their own phone. Invite only.'), tabs, info, row(btn('Open a table', 'hot', () => enter(() => line.open(tier)), 'open')), join, more); if (problem) note(problem);
  }
  async function enter(how) { note('Frank is checking the list', true); panel.inert = true; try { await how(); note(); } catch (e) { note(e.message || 'Frank isn’t answering. Try again.'); } panel.inert = false; }
  function off() { run++; queue = []; busy = false; missed = null; stale = false; st = null; sent = -1; pick = -1; waiting = false; showing = ''; leaving = 0; I.lock = false; Felt.halt(); I.chips.list.clear(); I.pot = null; for (const s of seats) { s.chips = null; s.bet = null; s.off = ''; } $('#invite').hidden = true; note(); panel.classList.remove('clock'); }

  Object.assign(K, {
    front,
    home() {
      if (!st) return I.mode === 'menu' && showing === 'front' ? line.exit() : front();
      const me = mine(); if (me && me.in && now() - leaving > 4000) { leaving = now(); return note('Leaving folds your hand. Tap again to go.'); }
      line.leave(); front();
    },
    // the page around us calls these
    connect(l) { line = l; front(); },
    enter: code => enter(() => line.join(code)),
    seated() { off(); I.menu(); I.T = T; I.map = [0, 1, 2, 3]; I.mode = 'online'; I.net = net; fill(); }, // a connection is open; the first batch sets the table
    batch(b) { if (I.mode !== 'online') return; waiting = false; batch(b); },
    emoted(e) { if (st && !document.hidden && seats[e.seat].in) I.emote(seats[e.seat], e.k); },
    dropped() { stale = true; note('Lost the signal. Getting you back to the table.', true); },
    note,
  });
  Object.defineProperties(K, { showing: { get: () => showing }, st: { get: () => st }, behind: { get: () => queue.length } });
  $('#invite').addEventListener('click', () => { Sound.play('tap'); share(); });
}
