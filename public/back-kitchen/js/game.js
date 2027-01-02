// The show: turns what the rules say happened into camera moves, hands reaching, chips flying and buttons.
{
  const $ = s => document.querySelector(s), V = (x, y, z) => new THREE.Vector3(x, y, z), { Card, Chips, face, back, glide, Y } = Felt, TAU = Math.PI * 2;
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
  const money = n => n.toLocaleString('en-US'), wait = s => glide(s / speed, () => {}), calm = matchMedia('(prefers-reduced-motion: reduce)').matches; Cast.Animal.calm = calm;
  let speed = 1, net = null, lock = false; // net: set by online.js when this is a real table. lock: keep the camera on the seat being picked
  const SUITS = [['Oxblood', '#8f1f24'], ['Bottle green', '#1f4d46'], ['Midnight', '#2b3350'], ['Plum', '#5a2f63'], ['Mustard', '#c08a1e'], ['Powder blue', '#7fa3b8'], ['Cream', '#d9ccb0']];
  const CREW = [{ id: 'rat', suit: 0, line: 'Runs the numbers. Runs from the numbers.' }, { id: 'tiger', suit: 1, line: 'Owns the restaurant. Owns the street.' }, { id: 'chi', suit: 2, line: 'Shaking. Always shaking. Says it’s the coffee.' }, { id: 'croc', suit: 3, line: 'Has never blinked at a table.' }].map(c => ({ ...c, name: Cast.SPEC[c.id].name, animal: Cast.SPEC[c.id].animal, on: true }));
  const START = 1000, save = { get() { try { return JSON.parse(localStorage.getItem('back-kitchen')); } catch { return null; } }, put(v) { try { localStorage.setItem('back-kitchen', JSON.stringify(v)); } catch {} } };
  { const s = save.get(); if (s && s.crew) s.crew.forEach((c, i) => { if (CREW[i] && SUITS[c.suit]) { CREW[i].suit = c.suit; CREW[i].on = c.on !== false; } }); if (CREW.filter(c => c.on).length < 2) CREW.forEach(c => c.on = true); }

  // ---------- picture
  const cv = $('#stage'), R = new THREE.WebGLRenderer({ canvas: cv, antialias: false, powerPreference: 'high-performance' }); R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap; R.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(45, 1, .08, 30), room = Room.build(scene);
  { const e = new THREE.Scene(); e.background = new THREE.Color('#2a2019'); const b = (c, i, x, y, z, w, h) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: 2 })); m.position.set(x, y, z); m.lookAt(0, 0, 0); e.add(m); }; b('#ffd9a0', 14, 0, 5, 1, 3, 3); b('#9fd8d0', 2.5, 5, 1, 0, 3, 4); b('#ff7a3a', 3, -5, 1, -2, 2, 3); b('#c8dde6', 2, 0, 2, 6, 5, 2); scene.environment = new THREE.PMREMGenerator(R).fromScene(e, .03).texture; scene.environmentIntensity = .42; }
  const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }), comp = new THREE.EffectComposer(R, rt); comp.addPass(new THREE.RenderPass(scene, cam)); const bloom = new THREE.UnrealBloomPass(new THREE.Vector2(4, 4), .24, .6, 1.3); comp.addPass(bloom);
  bloom.materialHighPassFilter.fragmentShader = bloom.materialHighPassFilter.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );', 'vec4 texel = texture2D( tDiffuse, vUv ); texel.rgb = (texel.r >= 0. && texel.g >= 0. && texel.b >= 0.) ? min(texel.rgb, vec3(5.)) : vec3(0.);');
  const grade = new THREE.ShaderPass({ uniforms: { tDiffuse: { value: null }, t: { value: 0 }, dim: { value: 0 } }, vertexShader: 'varying vec2 u; void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: `
    varying vec2 u; uniform sampler2D tDiffuse; uniform float t, dim;
    vec3 fit(vec3 v){vec3 a=v*(v+.0245786)-.000090537;vec3 b=v*(.983729*v+.4329510)+.238081;return a/b;}
    vec3 aces(vec3 c){const mat3 A=mat3(vec3(.59719,.07600,.02840),vec3(.35458,.90834,.13383),vec3(.04823,.01566,.83777));const mat3 B=mat3(vec3(1.60475,-.10208,-.00327),vec3(-.53108,1.10813,-.07276),vec3(-.07367,-.00605,1.07602));return clamp(B*fit(A*(c/.6)),0.,1.);}
    void main(){ vec3 c=min(texture2D(tDiffuse,u).rgb,vec3(40.)); vec2 q=u-.5; c*=1.-dot(q,q)*.75; c=aces(c*1.08); c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,1.06); c=mix(c,c*vec3(1.03,1.,.94),.6);
      c=mix(c*12.92,1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,step(.0031308,c)); float n=fract(sin(dot(gl_FragCoord.xy+t,vec2(12.9898,78.233)))*43758.5453); c+=(n-.5)*.022; gl_FragColor=vec4(c*(1.-dim),1.); }` }); comp.addPass(grade);

  // ---------- seats
  const ANG = [-100, -33, 33, 100], seats = CREW.map((c, i) => {
    const a = ANG[i] * Math.PI / 180, dx = Math.sin(a), dz = -Math.cos(a), an = new Cast.Animal(c.id, SUITS[c.suit][1]); an.root.position.set(dx * 1.25, .52, dz * 1.25); an.root.rotation.y = Math.atan2(-dx, -dz); scene.add(an.root); room.stool(dx * 1.25, dz * 1.25);
    const side = V(-dz, 0, dx); // to the animal's right-hand side on the felt
    const at = (r, s) => [dx * r + side.x * s, dz * r + side.z * s];
    return { i, c, an, yaw: an.root.rotation.y, cardAt: k => at(.66, (k - .5) * .125), chipAt: at(.66, i < 2 ? -.2 : .2), betAt: at(i === 0 || i === 3 ? .47 : .47, i === 0 ? -.06 : i === 3 ? .06 : 0), dealerAt: at(.5, i < 2 ? .2 : -.2), head: V(dx * 1.2, 1.36, dz * 1.2), cards: [], chips: null, bet: null, plate: null, folded: false };
  });
  const pig = new Cast.Animal('pig'); pig.root.position.set(0, 0, -2.5); scene.add(pig.root); room.fuse(); pig.onClatter = () => Sound.play('clatter');
  const chips = new Chips(scene), MID = [0, -.19];
  const button = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#f6efdc'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#8e1d19'; g.font = '700 30px Georgia,serif'; g.textAlign = 'center'; g.fillText('DEALER', 64, 74); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const s = new THREE.MeshStandardMaterial({ color: '#b9b2a2', roughness: .4 }), m = new THREE.Mesh(new THREE.CylinderGeometry(.036, .036, .01, 30), [s, new THREE.MeshStandardMaterial({ map: t, color: '#b9b2a2', roughness: .4 }), s]); m.castShadow = true; m.visible = false; scene.add(m); return m; })();

  // ---------- sweat and falling cash
  const bits = (geo, mat, n) => { const m = new THREE.InstancedMesh(geo, mat, n), L = []; m.frustumCulled = false; m.count = 0; scene.add(m); const o = new THREE.Object3D(); return { L, add(b) { if (L.length < n) L.push(b); }, tick(dt, move) { for (let i = L.length - 1; i >= 0; i--) if (move(L[i], dt) === false) L.splice(i, 1); L.forEach((b, i) => { o.position.copy(b.p); o.rotation.set(b.r.x, b.r.y, b.r.z); o.scale.copy(b.s); o.updateMatrix(); m.setMatrixAt(i, o.matrix); }); m.count = L.length; m.instanceMatrix.needsUpdate = true; } }; }, rnd = (a, b) => a + Math.random() * (b - a);
  const sweat = bits(new THREE.SphereGeometry(.0085, 8, 6), new THREE.MeshStandardMaterial({ color: '#bfe6f2', roughness: .05, envMapIntensity: 2.5 }), 70);
  const billTex = (() => { const c = document.createElement('canvas'); c.width = 256; c.height = 112; const g = c.getContext('2d'); g.fillStyle = '#a9bf94'; g.fillRect(0, 0, 256, 112); g.strokeStyle = '#38583c'; g.lineWidth = 6; g.strokeRect(9, 9, 238, 94); g.fillStyle = '#38583c'; g.beginPath(); g.ellipse(128, 56, 33, 38, 0, 0, 7); g.fill(); g.fillStyle = '#a9bf94'; g.beginPath(); g.ellipse(128, 61, 20, 15, 0, 0, 7); g.fill(); g.fillStyle = '#38583c'; for (const k of [-1, 1]) { g.beginPath(); g.ellipse(128 + k * 7, 61, 3.5, 6, 0, 0, 7); g.fill(); } g.font = '700 30px Georgia,serif'; g.textAlign = 'center'; g.fillText('OTJ', 50, 66); g.fillText('OTJ', 207, 66); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const cash = bits(new THREE.PlaneGeometry(.16, .07), new THREE.MeshStandardMaterial({ map: billTex, side: THREE.DoubleSide, roughness: .85 }), 130);
  function drip(s) { for (let i = 0; i < 2; i++) { const a = rnd(0, TAU), p = s.head.clone().add(V(Math.cos(a) * .17, rnd(.08, .2), Math.sin(a) * .17)); sweat.add({ p, v: V(Math.cos(a) * rnd(.4, .9), rnd(.6, 1.3), Math.sin(a) * rnd(.4, .9)), r: V(0, 0, 0), s: V(1, 1.5, 1) }); } }
  function rain(x, z, n) { for (let i = 0; i < n; i++) cash.add({ p: V(x * .8 + rnd(-.55, .55), rnd(2.3, 3.6), z * .8 + rnd(-.45, .45)), v: V(0, -rnd(.55, .9), 0), r: V(rnd(0, 6), rnd(0, 6), 0), w: V(rnd(1, 4), rnd(-2, 2), 0), s: V(1, 1, 1), q: rnd(0, 6), t: 0 }); }
  function fall(dt) {
    sweat.tick(dt, (b, d) => { b.v.y -= 5 * d; b.p.addScaledVector(b.v, d); return b.p.y > Y; });
    cash.tick(dt, (b, d) => { b.q += d * 3; b.t += d; const floor = Math.hypot(b.p.x, b.p.z) < .93 ? Y + .006 : .012; if (b.p.y <= floor) { b.p.y = floor; b.r.x = -Math.PI / 2; b.r.y = 0; b.r.z += 0; b.rest = (b.rest || 0) + d; if (b.rest > 3.2) b.s.multiplyScalar(Math.exp(-7 * d)); return b.s.x > .05; } b.p.addScaledVector(b.v, d); b.p.x += Math.sin(b.q) * d * .28; b.p.z += Math.cos(b.q * .8) * d * .2; b.r.x += b.w.x * d; b.r.y += b.w.y * d; });
  }

  // ---------- camera
  const size = { w: innerWidth, h: innerHeight, q: 1 };
  const shot = { p: V(0, 2.15, 4.2), l: V(0, 1.05, -.3), w: 3, h: 1.7 }, now = { p: shot.p.clone(), l: shot.l.clone(), w: 3, h: 1.7 }; let look = { x: 0, y: 0, tx: 0, ty: 0 }, drift = 0, inset = { b: 0, r: 0 }, insetNow = { b: 0, r: 0 }, camK = 3.2, jolt = 0;
  const tall = () => size.h > size.w * 1.1; const SHOTS = {
    wide: () => tall() ? [V(0, 2.55, 3.1), V(0, .86, -.3), 2.9, 1.9] : [V(0, 2.1, 4.1), V(0, 1.0, -.35), 2.95, 1.75],
    felt: () => [V(0, 2.0, 1.15), V(0, .8, -.02), 1.15, .8],
    show: () => { const xs = seats.filter(s => s.in && !s.folded).map(s => s.head.x), a = Math.min(-.35, ...xs), b = Math.max(.35, ...xs), m = (a + b) / 2; return [V(m * .6, tall() ? 2.5 : 2.12, tall() ? 2.1 : 2.35), V(m * .8, tall() ? .95 : 1.12, -.3), Math.max(1.6, b - a + .75), tall() ? 1.35 : 1.95]; },
    pig: () => [V(.1, 1.62, -.7), V(0, 1.47, -2.5), .95, 1.1],
    turn: i => { const s = seats[i], far = i === 0 || i === 3; return [V(-s.head.x * (far ? .34 : .45), 1.72, far ? 1.75 : 1.7), s.head.clone().lerp(V(0, tall() ? .74 : .9, .14), .46), far ? 1.5 : 1.3, tall() ? 1.35 : 1.6]; },
    face: i => { const s = seats[i], d = V(-s.head.x, 0, -s.head.z).normalize(); return [s.head.clone().addScaledVector(d, 1.35).add(V(d.z * .28, .1, -d.x * .28)), s.head.clone().add(V(0, -.12, 0)), .95, 1.02]; },
  };
  function go(name, arg, cut) { if (lock && name !== 'face') return; const [p, l, w, h] = SHOTS[name](arg); shot.p.copy(p); shot.l.copy(l); shot.w = w; shot.h = h; shot.name = name; shot.arg = arg; if (cut || calm) { now.p.copy(p); now.l.copy(l); now.w = w; now.h = h; drift = 0; } }
  const phone = matchMedia('(pointer: coarse)').matches; let maxQ = phone ? 1.6 : 1.75;
  function resize() { const w = innerWidth, h = innerHeight; if (!w || !h) return; const q = Math.min(devicePixelRatio || 1, maxQ) * size.q; size.w = w; size.h = h; R.setPixelRatio(q); R.setSize(w, h, false); comp.setPixelRatio(q); comp.setSize(w, h); bloom.setSize(w * q / 2, h * q / 2); cam.aspect = w / h; measure(); }
  const panel = $('#panel'); function measure() { const r = panel.getBoundingClientRect(), show = !panel.hidden && panel.childElementCount; const sideways = r.left > innerWidth * .45 && r.height > innerHeight * .6; inset = !show ? { b: 0, r: 0 } : sideways ? { b: 0, r: innerWidth - r.left } : { b: Math.max(0, innerHeight - r.top), r: 0 }; document.body.style.setProperty('--pb', inset.b + 'px'); }
  new ResizeObserver(measure).observe(panel); addEventListener('resize', resize);
  function aim(dt) {
    const k = calm ? 1 : 1 - Math.exp(-camK * dt); now.p.lerp(shot.p, k); now.l.lerp(shot.l, k); now.w += (shot.w - now.w) * k; now.h += (shot.h - now.h) * k; const ki = 1 - Math.exp(-6 * dt); insetNow.b += (inset.b - insetNow.b) * ki; insetNow.r += (inset.r - insetNow.r) * ki; look.x += (look.tx - look.x) * ki; look.y += (look.ty - look.y) * ki; if (!drag) { look.tx *= Math.exp(-1.2 * dt); look.ty *= Math.exp(-1.2 * dt); }
    drift += dt; const d = now.p.clone().sub(now.l), sp = new THREE.Spherical().setFromVector3(d); sp.theta += look.x + (calm ? 0 : Math.sin(drift * .25) * .02); sp.phi = THREE.MathUtils.clamp(sp.phi + look.y + (calm ? 0 : Math.sin(drift * .33) * .008), .35, 1.62); cam.position.setFromSpherical(sp).add(now.l); cam.position.y = Math.min(cam.position.y, 2.75); cam.position.x = THREE.MathUtils.clamp(cam.position.x, -3, 3); cam.lookAt(now.l); if (jolt > .001) { jolt *= Math.exp(-7 * dt); if (!calm) cam.position.add(V(Math.sin(drift * 91) * jolt * .6, Math.sin(drift * 73) * jolt, 0)); }
    const vw = size.w - insetNow.r, vh = size.h - insetNow.b, t = Math.max(now.h / 2, now.w / 2 / (vw / vh)) / sp.radius; cam.fov = Math.min(100, 2 * Math.atan(t * size.h / vh) * 180 / Math.PI); cam.setViewOffset(size.w, size.h, insetNow.r / 2, insetNow.b / 2, size.w, size.h);
  }
  let drag = null; cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, m: 0 }; cv.setPointerCapture(e.pointerId); }); cv.addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.m += Math.abs(dx) + Math.abs(dy); look.tx = THREE.MathUtils.clamp(look.tx - dx * .005, -.9, .9); look.ty = THREE.MathUtils.clamp(look.ty - dy * .004, -.45, .3); drag.x = e.clientX; drag.y = e.clientY; });
  const up = e => { if (drag && drag.m < 8 && e.type === 'pointerup') poke(e); drag = null; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  function poke(e) { const r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2(e.clientX / size.w * 2 - 1, 1 - e.clientY / size.h * 2), cam); const c = V(0, 1.3, -2.5); if (r.ray.distanceToPoint(c) < .38) { Sound.play('snort'); pig.say(.5); pig.gaze.copy(cam.position); pig.look = 2; } }

  // ---------- labels that follow things in the world
  const tags = $('#tags'); function tag(cls) { const e = el('div', cls); tags.append(e); return e; }
  for (const s of seats) { s.plate = tag('plate'); s.pn = el('b', '', s.c.name); s.pc = el('span', 'n'); s.ps = el('i'); s.hand = el('div', 'mini'); s.plate.append(s.pn, s.pc, s.ps, s.hand); s.bt = tag('bet'); }
  const strip = $('#board'), mini = (c, w) => { const e = el('canvas'); e.width = 130; e.height = 183; e.getContext('2d').drawImage(face(c), 0, 0, 130, 183); e.dataset.c = c; return e; };
  const potTag = tag('bet pot'); const tv = V(0, 0, 0);
  function pin(e, x, y, z, on) { if (!on) { e.style.opacity = 0; return; } tv.set(x, y, z).project(cam); const vis = tv.z < 1; const px = (tv.x + 1) / 2 * size.w, py = (1 - tv.y) / 2 * size.h, w = e.offsetWidth / 2, h = e.offsetHeight; const ok = vis && px > -w && px < size.w + w && py > -size.h * .4 && py < size.h - insetNow.b + 30; e.style.opacity = ok ? 1 : 0; const cx = THREE.MathUtils.clamp(px, w + 6, size.w - insetNow.r - w - 6), cy = Math.max(h + topPad, py); e.style.transform = `translate(${cx - w}px,${cy - h}px)`; }
  let topPad = 56; function labels() { topPad = strip.hidden || strip.offsetTop > size.h / 2 ? 50 : strip.offsetTop + strip.offsetHeight + 8; const playing = mode !== 'menu'; for (const s of seats) { const close = shot.name === 'pig' || shot.name === 'felt'; pin(s.plate, s.head.x, s.c.id === 'croc' ? 1.72 : 1.86, s.head.z, playing && s.in && !close); pin(s.bt, s.bet ? s.bet.x + .02 : 0, Y + .11 + (s.bet ? s.bet.chips.length * .004 : 0), s.bet ? s.bet.z : 0, playing && s.bet && s.bet.n > 0 && shot.name !== 'pig'); if (s.bet) s.bt.textContent = money(s.bet.n); } pin(potTag, pot ? pot.x + .03 : 0, Y + .12, pot ? pot.z : 0, playing && pot && pot.n > 0 && shot.name !== 'pig'); if (pot) potTag.textContent = 'Pot ' + money(pot.n); }

  // ---------- table state on screen
  let T = null, mode = 'menu', pot = null, board = [], map = [], stage = 0; const seat = i => seats[map[i]];
  const say = (t, who) => { const c = $('#caption'); c.replaceChildren(); if (!t) { c.hidden = true; return; } if (who) c.append(el('b', '', who)); c.append(el('span', '', t)); c.hidden = false; };
  const status = (s, t, hot) => { s.ps.textContent = t || ''; s.plate.classList.toggle('hot', !!hot); };
  const stackTo = (s, n) => { s.n = n; s.pc.textContent = money(n); if (!s.chips) s.chips = chips.stack(n, ...s.chipAt); else chips.set(s.chips, n); };
  const lookAll = (p, but) => { for (const s of seats) if (s !== but) s.an.gaze.copy(p); if (!pig.look) pig.gaze.copy(p); };
  function reach(s, x, z, secs = .5, arm = 0, y = .07) { const A = s.an.arms[arm]; A.speed = 11; A.to.copy(s.an.root.worldToLocal(V(x, Y + y, z))); glide(secs, () => {}).then(() => s.an.rest(A)); }
  const armFor = s => s.i < 2 ? 1 : 0;

  const ON = {
    async hand(e) { clear(); for (let i = 0; i < T.p.length; i++) { const s = seat(i); s.folded = T.p[i].folded; } const d = seat(e.dealer); button.visible = true; const a = button.position.clone(); button.position.y = Y + .007; glide(.5, k => { button.position.x = a.x + (d.dealerAt[0] - a.x) * k; button.position.z = a.z + (d.dealerAt[1] - a.z) * k; }); go('wide'); lookAll(V(0, .9, 0)); await wait(.35); },
    async blind(e) { const s = seat(e.seat); bet(s, e.amt); status(s, e.big ? 'Big blind' : 'Small blind'); await wait(.3); },
    async deal(e) { const n = e.seats.length, from = e.seats.indexOf(e.from), order = e.seats.slice(from).concat(e.seats.slice(0, from)); const all = []; let k = 0; for (let r = 0; r < 2; r++) for (const i of order) { const s = seat(i), c = new Card(scene); c.o.position.set(0, Y + .25, -.05); const [x, z] = s.cardAt(r); s.cards.push(c); const dl = k++ * .11 / speed; all.push(c.to(x, Y + .004 + r * .002, z, s.yaw + Math.PI + (r ? -.06 : .06), .38 / speed, .08, dl, TAU)); glide(dl + .01, () => {}).then(() => Sound.play('card')); } await Promise.all(all); await wait(.15); },
    async turn(e) { const s = seat(e.seat); for (const q of seats) q.plate.classList.toggle('turn', q === s); go('turn', s.i); lookAll(s.head, s); s.an.gaze.set(0, .95, .35); if (net) { net.turn(e.seat); await wait(.1); } else if (mode === 'play') { Sound.play('turn'); turnPanel(e.seat); } else await wait(.55); },
    async act(e) {
      const s = seat(e.seat), A = armFor(s); s.plate.classList.remove('turn');
      if (e.kind === 'fold') { status(s, 'Folded'); s.plate.classList.add('out'); s.folded = true; Sound.play('fold'); s.an.mood.slump = 1; reach(s, ...s.cardAt(.5), .3, A); await Promise.all(s.cards.map((c, i) => c.to(-.06 + i * .03, Y + .003 + i * .002, -.42, Math.random() * 3, .45 / speed, .03))); s.cards.forEach(c => c.gone()); s.cards = []; return; }
      if (e.kind === 'check') { status(s, 'Check'); reach(s, s.head.x * .62, s.head.z * .62, .5, A, .03); await wait(.2); Sound.play('knock'); await wait(.35); checks++; if (mode !== 'demo' && checks >= T.live.length && checks >= 2 && T.hand - lastYawn >= 3) { lastYawn = T.hand; checks = 0; await frank('yawn'); } return; }
      checks = 0; const word = e.allin ? 'All in' : e.kind === 'call' ? 'Call' : e.first ? 'Bet' : 'Raise'; status(s, word, e.allin); reach(s, ...s.betAt, .6, A); await bet(s, e.amt, e.allin); if (e.allin && e.amt >= T.bb * 10) { emote(s, 'slam'); await wait(.9); await frank('fog'); } else await wait(.25);
    },
    async refund(e) { const s = seat(e.seat); if (!s.bet || !s.bet.n) return; const back = chips.stack(e.amt, s.bet.x, s.bet.z); chips.set(s.bet, Math.max(0, s.bet.n - e.amt)); await chips.fly(back, ...s.chipAt, .4 / speed); chips.drop(back); stackTo(s, s.n + e.amt); Sound.play('chip', 3); say(`${money(e.amt)} that nobody matched goes back to ${s.c.name}.`); await wait(1.1); say(); },
    async collect(e) { checks = 0; const fly = []; for (const s of seats) { if (s.bet && s.bet.n) { const b = s.bet; fly.push(chips.fly(b, ...MID, .45 / speed).then(() => chips.drop(b))); } else if (s.bet) chips.drop(s.bet); s.bet = null; if (!s.folded) status(s, s.n ? '' : 'All in', !s.n); } if (fly.length) { Sound.play('chip', 6); await Promise.all(fly); } if (pot) chips.set(pot, e.pot); else pot = chips.stack(e.pot, ...MID); },
    async board(e) { go(e.runout ? 'show' : 'felt'); lookAll(V(0, Y, .1)); await wait(.45); if (e.runout) await wait(.5); const cs = e.cards.map((c, i) => { const k = new Card(scene); k.o.position.set(.0, Y + .2, -.45); board.push(k); return [k, c, e.start + i]; }); for (const [k, c, n] of cs) { Sound.play('card'); k.to((n - 2) * .125, Y + .004, .14, 0, .32 / speed, .05); await wait(.1); } await wait(.25); for (const [k, c] of cs) { k.show(c); strip.append(mini(c)); strip.hidden = false; Sound.play('flip'); k.turn(.36 / speed, 0, .09); await wait(.16); } await wait(e.runout ? .8 : .7); },
    async reveal(e) { go('show'); say(e.runout ? 'All in. Cards on the table.' : 'Showdown.'); for (const i of e.seats) { const s = seat(i); s.cards.forEach((c, k) => { c.show(T.p[i].cards[k]); s.hand.append(mini(T.p[i].cards[k])); const [x, z] = s.cardAt(k); const out = s.i === 0 || s.i === 3 ? .09 : .06, L = Math.hypot(x, z); c.to(s.head.x * .48 + (k - .5) * .122, Y + .004 + k * .001, s.head.z * .48 + (s.i === 0 || s.i === 3 ? .02 : -.02), 0, .45 / speed, .1, k * .05); c.turn(.45 / speed, k * .05, .0); }); Sound.play('flip'); await wait(.5); } await wait(.5); say(); },
    async hands(e) { let top = 0, who; for (const i in e.hands) { const h = e.hands[i], s = seat(+i); status(s, h.name); if (h.score[0] > top) { top = h.score[0]; who = s; } } await wait(.7); if (top >= 5) await frank('flush', who, e.hands[map.indexOf(who.i)].name); },
    async win(e) {
      go('show'); const names = e.winners.map(w => seat(w.seat).c.name).join(' and '), which = e.of > 1 ? (e.i ? `side pot of ${money(e.amount)}` : `main pot of ${money(e.amount)}`) : money(e.amount); say(`${names} ${e.winners.length > 1 ? 'split' : 'takes'} ${e.of > 1 ? 'the ' : ''}${which}${e.name ? ` with ${e.name.toLowerCase()}` : '. Everyone else folded'}.`);
      if (e.cards) for (const c of [...board, ...seats.flatMap(s => s.cards)]) if (c.up) { const hit = e.cards.includes(c.card); c.dim(hit ? 1 : .32); if (hit) { const y = c.o.position.y; glide(.3, k => { c.o.position.y = Y + .004 + .022 * k; }); } }
      if (e.cards) for (const q of document.querySelectorAll('#board canvas, .mini canvas')) q.classList.toggle('no', !e.cards.includes(q.dataset.c));
      Sound.play('win'); const W = e.winners.map(w => seat(w.seat)); for (const s of seats) if (s.in) { if (W.includes(s)) { s.an.play('win', 2.2); s.plate.classList.add('won'); } else if (!s.folded) s.an.play('lose', 2.4); }
      if (e.amount >= T.bb * 25) for (const s of W) rain(s.head.x, s.head.z, Math.min(64, 26 + e.amount / T.bb * .4 | 0));
      await wait(.7); chips.set(pot, Math.max(0, pot.n - e.amount)); await Promise.all(e.winners.map(async w => { const s = seat(w.seat), c = chips.stack(w.amt, ...MID); await chips.fly(c, ...s.chipAt, .6 / speed, .2); chips.drop(c); stackTo(s, s.n + w.amt); })); Sound.play('chip', 7); await wait(e.amount >= T.bb * 25 ? 2.3 : 1.5); W.forEach(s => s.plate.classList.remove('won'));
    },
    async end(e) { go('wide'); if (mode === 'demo') return demoDone(); if (net) { if (e.out.length) { e.out.forEach(i => status(seat(i), 'Busted')); await frank('bust', seat(e.out[0])); go('wide'); } await wait(1.2); return clear(); } store(); const fresh = e.out.map(seat).filter(s => s.pc.textContent === '0' && !s.gone); e.out.forEach(i => status(seat(i), 'Busted')); for (const s of fresh) s.gone = true; if (fresh.length) { await frank('bust', fresh[0]); go('wide'); } between(e); },
  };
  async function bet(s, amt, big) { if (!s.bet) s.bet = chips.stack(0, ...s.betAt); stackTo(s, s.n - amt); const f = chips.stack(amt, ...s.chipAt), b = s.bet; Sound.play('chip', big ? 7 : 3); await chips.fly(f, ...s.betAt, .36 / speed, big ? .22 : .12); chips.drop(f); chips.set(b, b.n + amt); }
  function clear() { say(); strip.replaceChildren(); strip.hidden = true; for (const s of seats) { s.cards.forEach(c => c.gone()); s.cards = []; if (s.bet) chips.drop(s.bet); s.bet = null; s.hand.replaceChildren(); status(s, ''); s.plate.classList.remove('out', 'turn', 'won'); s.an.mood.slump = 0; } board.forEach(c => c.gone()); board = []; if (pot) chips.drop(pot); pot = null; }

  // Frank only reacts to things everybody can already see.
  async function frank(what, who, name) {
    closeup++; go('pig', 0, true); pig.look = 3; pig.gaze.copy(cam.position);
    if (what === 'fog') { pig.gaze.set(0, .9, 0); pig.fogged = 2.3; pig.mood.jaw = .12; Sound.play('fog'); say(['Madonna. All of it?', 'Is it hot in here? It’s hot in here.', 'I did not see that. I cannot see anything.'][stage++ % 3], 'Frank'); await wait(1.9); pig.mood.jaw = 0; }
    else if (what === 'yawn') { pig.mood.lid = .95; pig.play('talk', 1.5); pig.mood.jaw = .4; Sound.play('snort'); say(['Everybody checks. Beautiful. Thrilling.', 'I left my kids for this?', 'You want I should deal solitaire?'][yawns++ % 3], 'Frank'); await wait(2); pig.mood.jaw = 0; pig.mood.lid = Cast.SPEC.pig.rest; }
    else if (what === 'bust') { pig.say(1.4); pig.mood.brow = .6; say([`${who.c.name}. Dishes. Now.`, `${who.c.name}, the mop is where you left it.`, `Somebody call ${who.c.name} a cab. A cheap one.`][busts++ % 3], 'Frank'); await wait(2); pig.mood.brow = 0; }
    else { await wait(.25); pig.play('squeal', 1.5); pig.drop(); Sound.play('squeal'); say(name === 'A flush' ? 'FLUSH! That’s a FLUSH!' : `${name.toUpperCase()}! Lock the door!`, 'Frank'); await wait(2.1); }
    say(); go('show', 0, true);
  }

  let yawns = 0, busts = 0, checks = 0, lastYawn = -9, busy = false;
  async function run(ev) { busy = true; const my = T; for (const e of ev) { if (T !== my) return; if (e.t === 'turn' || e.t === 'end') busy = false; await ON[e.t](e); } }

  // ---------- panels
  const fill = (...k) => { panel.replaceChildren(...k); panel.hidden = !k.length; measure(); };
  const btn = (txt, cls, f, id) => { const b = el('button', cls, txt); b.type = 'button'; if (id) b.id = id; b.addEventListener('click', () => { Sound.start(); Sound.play('tap'); f(b); }); return b; };
  const ICON = { shake: 'M4 8l3 4-3 4M20 8l-3 4 3 4M9 7h6v10H9z', laugh: 'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M8 10h2M14 10h2M8 14c1 3 7 3 8 0z', slam: 'M12 3v9M8 9l4 4 4-4M4 17h16M6 21l-2-2M18 21l2-2', stare: 'M3 12c4-6 14-6 18 0-4 6-14 6-18 0zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5' };
let closeup = 0;
  function emote(s, k) {
    const long = k === 'slam' ? 1.1 : 1.9; s.an.fx = {}; s.an.play(k, long); if (k !== 'slam') Sound.play(k, s.c.id);
    s.an.onSlam = () => { jolt = .035; Sound.play('slam'); for (const q of chips.list) if (q.n) glide(.25, e => { q.y = Y + Math.sin(e * Math.PI) * .035; }); for (const q of seats) if (q !== s && q.an.root.visible) q.an.blink = 0; };
    if (k === 'shake') { if (s.c.id === 'rat') s.an.say(1); for (let i = 0; i < 11; i++) glide(.12 + i * .14, () => {}).then(() => drip(s)); }
    if (k === 'laugh') for (let i = 0; i < 4; i++) glide(.3 + i * .42, () => {}).then(() => Sound.play('thump'));
    if (mode === 'menu') return; // on the table, cut in close, then go back to the hand
    if (lock || shot.name === 'pig') return; const my = ++closeup, old = s.an.gaze.clone(), from = shot.name === 'face' ? ['turn', s.i] : [shot.name, shot.arg]; go('face', s.i); s.an.gaze.copy(k === 'stare' ? SHOTS.face(s.i)[0] : V(0, 1.15, .3)); glide(long + .15, () => {}).then(() => { if (my === closeup && shot.name === 'face') { s.an.gaze.copy(old); go(...from); } });
  }

  function emotes(s) {
    const em = el('div', 'emotes'); em.setAttribute('aria-label', 'Table talk'); for (const k of ['shake', 'laugh', 'slam', 'stare']) { const b = btn('', '', () => net ? net.send('emote', { k }) : emote(s, k)); b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[k]}"/></svg>`; b.append(el('span', '', k[0].toUpperCase() + k.slice(1))); em.append(b); }
    return em;
  }
  const hold = cards => { const h = el('div', 'peek open'); h.setAttribute('role', 'img'); h.setAttribute('aria-label', 'Your cards: ' + cards.map(c => Felt.say(c)).join(' and ')); for (const k of cards) { const c = el('canvas'); c.width = 260; c.height = 366; c.getContext('2d').drawImage(face(k), 0, 0); h.append(c); } return h; };
  const ahead = (s, title, line) => { const t = el('div', 'who'); t.append(el('h2', '', title), el('p', '', line)); return t; };

  function turnPanel(i) {
    const s = seat(i), L = T.legal(), P = T.p[i]; let peeked = false;
    const top = el('div', 'who'), h = el('h2', '', net ? 'Your turn' : s.c.name); top.append(h, el('p', '', `${L.canCheck ? 'Nothing to call' : money(L.call) + ' to call'}, pot ${money(T.pot)}`));
    const em = emotes(s);
    let pk = el('button', 'peek'); pk.type = 'button'; pk.id = 'peek'; pk.setAttribute('aria-label', `Hold to peek at ${s.c.name}'s cards`); const inner = P.cards.map(() => { const c = el('canvas'); c.width = 260; c.height = 366; c.getContext('2d').drawImage(back(), 0, 0); pk.append(c); return c; }), hint = el('span', 'hint', 'Hold to peek'); pk.append(hint);
    const see = on => { if (pk.on === on) return; pk.on = on; pk.classList.toggle('open', on); inner.forEach((c, k) => { const g = c.getContext('2d'); g.clearRect(0, 0, 260, 366); g.drawImage(on ? face(P.cards[k]) : back(), 0, 0); }); hint.textContent = on ? 'Let go to hide' : 'Hold to peek'; if (on) Sound.play('flip'); const a = s.cards[0]?.tilt || 0; glide(.2, e => s.cards.forEach(c => c.lean(a + ((on ? -.5 : 0) - a) * e))); s.cards.forEach(c => { c.o.position.y = Y + (on ? .035 : .004); }); if (on) { s.an.gaze.set(s.head.x * .55, Y, s.head.z * .55); reach(s, ...s.cardAt(.5), .6, armFor(s), .06); } else s.an.gaze.set(0, .95, .35); };
    pk.addEventListener('pointerdown', e => { e.preventDefault(); Sound.start(); pk.setPointerCapture(e.pointerId); see(true); }); for (const k of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) pk.addEventListener(k, () => see(false)); pk.addEventListener('contextmenu', e => e.preventDefault()); pk.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); see(true); } }); pk.addEventListener('keyup', () => see(false)); turnPanel.see = see; if (net) pk = hold(P.cards);
    const row = el('div', 'acts'), done = (k, to) => { if (net) return net.act(k, to); if (busy) return; closeup++; see(false); fill(); s.an.gaze.set(0, 1, 0); run(T.act(k, to)); };
    const fold = btn('Fold', 'plain', () => done('fold'), 'fold'), call = btn(L.canCheck ? 'Check' : L.call === P.chips ? `All in ${money(L.call)}` : `Call ${money(L.call)}`, 'go', () => done(L.canCheck ? 'check' : 'call'), 'call'); row.append(fold, call);
    const kids = [top, em, pk, row];
    if (L.canRaise) {
      const verb = T.cur ? 'Raise' : 'Bet', big = btn(verb, 'hot', () => { box.hidden = false; row.hidden = true; measure(); sl.focus({ preventScroll: true }); }, 'raise'); row.append(big); const only = L.min >= L.max; if (only) { const b2 = btn(`All in ${money(L.max)}`, 'hot', () => done('raise', L.max), 'raise'); big.replaceWith(b2); }
      const box = el('div', 'size'); box.hidden = true; const sl = el('input'); sl.type = 'range'; sl.id = 'amount'; sl.min = 0; sl.max = 1000; sl.setAttribute('aria-label', `${verb} size`); let to = L.min; const fit = v => { v = Math.round(v / 10) * 10; return v >= L.max - 5 ? L.max : Math.max(L.min, Math.min(L.max, v)); }, set = v => { to = fit(v); sl.value = Math.sqrt((to - L.min) / Math.max(1, L.max - L.min)) * 1000; okb.textContent = to === L.max ? `All in ${money(to)}` : `${verb}${T.cur ? ' to' : ''} ${money(to)}`; sl.setAttribute('aria-valuetext', okb.textContent); };
      sl.addEventListener('input', () => { const u = sl.value / 1000; to = fit(L.min + u * u * (L.max - L.min)); okb.textContent = to === L.max ? `All in ${money(to)}` : `${verb}${T.cur ? ' to' : ''} ${money(to)}`; });
      const okb = btn('', 'hot', () => done('raise', to), 'confirm'), pre = el('div', 'pre'), po = T.pot + L.owe; for (const [n, v] of [['Min', L.min], ['Half pot', T.cur + po / 2], ['Pot', T.cur + po], ['All in', L.max]]) pre.append(btn(n, 'chipb', () => set(v))); const r2 = el('div', 'acts'); r2.append(btn('Back', 'plain', () => { box.hidden = true; row.hidden = false; measure(); }), okb); box.append(pre, sl, r2); set(L.min); kids.push(box);
    }
    fill(...kids);
  }
  function between(e) {
    const alive = T.alive.length, top = el('div', 'who'); const outs = T.p.filter(p => !p.chips);
    if (e.over) { const w = seat(T.alive[0].seat); top.append(el('h2', '', `${w.c.name} cleaned the place out`), el('p', '', 'Everyone else is washing dishes.')); const a = el('div', 'acts'); a.append(btn('Change the crew', 'plain', menu), btn('Run it back', 'hot', () => sit())); fill(top, a); w.an.play('win', 4); return; }
    top.append(el('h2', '', 'Next hand?'), el('p', '', `Hand ${T.hand} done. Blinds 10 and 20.`)); const a = el('div', 'acts'); a.append(btn('Deal', 'hot', () => { fill(); run(T.startHand()); }, 'deal')); const kids = [top];
    if (outs.length) { const r = el('div', 'rebuy'); for (const p of outs) r.append(btn(`Buy ${seat(p.seat).c.name} back in for 1,000`, 'plain', b => { p.chips = START; stackTo(seat(p.seat), START); seat(p.seat).gone = false; status(seat(p.seat), ''); Sound.play('chip', 7); b.remove(); store(); measure(); })); kids.push(r); } fill(...kids, a);
  }
  const store = () => save.put({ crew: CREW.map(c => ({ suit: c.suit, on: c.on })), table: mode === 'play' && T && T.alive.length > 1 ? { dealer: T.dealer, hand: T.hand, chips: seats.map(s => s.in ? T.p[map.indexOf(s.i)].chips : null) } : mode === 'demo' ? (save.get() || {}).table : null });

  function sit(old, opt) {
    clear(); const use = opt ? [0, 1, 2, 3] : CREW.map((c, i) => i).filter(i => old ? old.chips[i] !== null : CREW[i].on); map = use; T = new Rules.Table({ players: use.map(i => ({ name: CREW[i].name, chips: old ? old.chips[i] : START })), sb: 10, bb: 20, ...opt }); if (old) { T.dealer = old.dealer; T.hand = old.hand; }
    for (const s of seats) { s.in = use.includes(s.i); s.an.root.visible = s.in; if (s.in) stackTo(s, T.p[map.indexOf(s.i)].chips); else if (s.chips) { chips.drop(s.chips); s.chips = null; } s.folded = !s.in; s.gone = false; }
    mode = opt ? 'demo' : 'play'; document.body.dataset.mode = mode; $('#home').hidden = false; fill(); camK = 3.2; if (mode === 'play') run(T.startHand());
  }

  // ---------- picking the crew
  let pick = 1;
  function menu() {
    T = null; clear(); mode = 'menu'; document.body.dataset.mode = mode; speed = 1; $('#home').hidden = true; $('#demo').hidden = true; button.visible = false; for (const s of seats) { s.in = true; s.an.root.visible = true; if (s.chips) { chips.drop(s.chips); s.chips = null; } } draw();
    function draw() {
      const c = CREW[pick], s = seats[pick]; go('face', pick); lookAll(s.head, s); s.an.gaze.copy(SHOTS.face(pick)[0]); seats.forEach((q, i) => q.an.mood.lid = Cast.SPEC[q.c.id].rest + (CREW[i].on ? 0 : .4));
      const tabs = el('div', 'tabs'); CREW.forEach((k, i) => { const b = btn(k.name, i === pick ? 'on' : '', () => { pick = i; draw(); emote(seats[i], ['laugh', 'stare', 'shake', 'stare'][i]); }); b.setAttribute('aria-pressed', i === pick); if (!k.on) b.classList.add('off'); tabs.append(b); });
      const top = el('div', 'who'); top.append(el('h2', '', c.name), el('p', '', c.line));
      const sw = el('div', 'sw'); sw.setAttribute('role', 'group'); sw.setAttribute('aria-label', 'Suit colour'); SUITS.forEach(([n, h], i) => { const b = btn('', i === c.suit ? 'on' : '', () => { c.suit = i; s.an.setSuit(h); store(); [...sw.children].forEach((q, j) => { q.classList.toggle('on', j === i); q.setAttribute('aria-pressed', j === i); }); }); b.style.setProperty('--c', h); b.setAttribute('aria-label', n + ' suit'); b.setAttribute('aria-pressed', i === c.suit); sw.append(b); });
      const n = CREW.filter(k => k.on).length, tog = btn(c.on ? 'Playing tonight' : 'Sitting out', 'plain seat' + (c.on ? ' yes' : ''), () => { if (c.on && n <= 2) { say('A table needs at least two players.'); setTimeout(() => mode === 'menu' && say(), 2200); return; } c.on = !c.on; store(); draw(); }); tog.setAttribute('aria-pressed', c.on);
      const a = el('div', 'acts'), old = (save.get() || {}).table; a.append(btn('Watch a demo hand', 'plain', demo, 'watch'), btn(`Deal ${n} in`, 'hot', () => sit(), 'dealin')); const mid = el('div', 'mid'); mid.append(sw, tog); const kids = [tabs, top, mid, a]; if (old && old.chips.filter(x => x > 0).length > 1) kids.push(btn(`Carry on from hand ${old.hand}`, 'link', () => sit(old), 'resume')); kids.push(el('p', 'fine', 'One phone, two to four players. Hold your cards to peek, then pass it on. Play money only.')); fill(...kids);
    }
  }

  // ---------- a scripted hand, clearly marked as one
  const SCRIPT = [['call'], ['call'], ['raise', 80], ['call'], ['fold'], ['call'], ['raise', 120, 'stare'], ['call'], ['fold'], ['raise', 800], ['call', 0, 'shake']];
  async function demo() {
    const hole = [['Kd', 'Kc'], ['Qh', '7h'], ['6c', '5d'], ['As', '8d']], b = ['9h', '4h', 'Ks', '2c', 'Jh'], first = [...hole.map(h => h[0]), ...hole.map(h => h[1])], used = new Set([...first, ...b]), rest = Rules.newDeck().filter(c => !used.has(c)); const seq = [...first, rest.pop(), b[0], b[1], b[2], rest.pop(), b[3], rest.pop(), b[4]];
    sit(null, { deckFn: () => [...rest, ...seq.reverse()] }); $('#demo').hidden = false; const my = T; await run(T.startHand()); for (const [k, to, fx] of SCRIPT) { if (T !== my) return; const s = seat(T.turn); if (fx) { emote(s, fx); await wait(1.5); } else await wait(.5); if (T !== my) return; await run(T.act(k, to || undefined)); }
  }
  function demoDone() { const top = el('div', 'who'); top.append(el('h2', '', 'Your turn to deal'), el('p', '', 'That hand was scripted. The real ones are shuffled.')); const a = el('div', 'acts'); a.append(btn('Watch again', 'plain', demo), btn('Set up a table', 'hot', () => window.Kitchen.front ? Kitchen.front() : menu())); fill(top, a); }

  // ---------- buttons outside the panel
  $('#home').addEventListener('click', () => { Sound.play('tap'); if (window.Kitchen.home) Kitchen.home(); else menu(); }); const snd = $('#sound'); snd.addEventListener('click', () => { Sound.start(); const on = Sound.toggle(); snd.setAttribute('aria-pressed', on); snd.setAttribute('aria-label', on ? 'Sound on' : 'Sound off'); });
  addEventListener('keydown', e => { if (e.target.matches('input') || e.metaKey || e.ctrlKey || e.altKey || (mode !== 'play' && mode !== 'online') || e.repeat) return; const k = { f: '#fold', c: '#call', r: '#raise' }[e.key.toLowerCase()], b = k && panel.querySelector(k); if (b && b.offsetParent) b.click(); });

  // ---------- heartbeat, with picture quality that adjusts itself to the phone
  let last = 0, slow = 0, fast = 0, frames = 0; const dbg = {};
  function step(dt) { Felt.tick(dt); fall(dt); for (const s of seats) if (s.an.root.visible) s.an.update(dt); if (pig.look) { pig.look -= dt; if (pig.look <= 0) pig.look = 0; } pig.update(dt); Room.tick(room, dt, calm); chips.draw(); aim(dt); cam.updateMatrixWorld(); labels(); grade.uniforms.t.value = calm ? 0 : (grade.uniforms.t.value + 1) % 97; }
  function draw() { comp.render(); }
  function loop(t) { requestAnimationFrame(loop); if (dbg.hold) return; const raw = (t - last) / 1000; last = t; if (raw > .5) return; step(Math.min(raw, .05)); draw(); if (++frames > 40) { if (raw > .026) slow++; else slow = Math.max(0, slow - .5); if (slow > 45 && size.q > .55) { size.q *= .82; slow = 0; resize(); } } }
  resize(); if (location.hash !== '#online') menu(); now.p.set(0, 2.1, 4.1); now.l.set(0, 1, -.35); now.w = 2.95; now.h = 1.75; camK = 2;
  const fonts = Promise.race([Promise.allSettled([document.fonts.load('40px "Alfa Slab One"')]), new Promise(r => setTimeout(r, 2500))]);
  Promise.all([Cast.ready(), fonts]).then(() => { step(.016); draw(); document.body.classList.add('ready'); $('#load').remove(); requestAnimationFrame(t => { last = t; loop(t); }); });
  window.Kitchen = { step, draw, dbg, go, seats, pig, get T() { return T; }, size, R, set speed(v) { speed = v; }, demo, emote, ON,
    // what online.js needs to run the same table from the server's messages
    inside: { el, btn, fill, say, money, go, clear, menu, status, stackTo, lookAll, emote, emotes, hold, ahead, turnPanel, measure, chips, button, panel, CREW, SUITS, MID, SHOTS, wait,
      set T(v) { T = v; }, set map(v) { map = v; }, get mode() { return mode; }, set mode(v) { mode = v; document.body.dataset.mode = v; }, set net(v) { net = v; }, set lock(v) { lock = v; }, get closeup() { return closeup; }, set closeup(v) { closeup = v; }, get board() { return board; }, get pot() { return pot; }, set pot(v) { pot = v; }, mini } };
}
