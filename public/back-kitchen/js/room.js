// The back kitchen: walls, stove, fridge door, shelves, the table and its lights.
{
  const C = c => new THREE.Color(c), rnd = (() => { let s = 7; return (a = 0, b = 1) => { s = (s * 16807) % 2147483647; return a + s / 2147483647 * (b - a); }; })();
  const canvas = (w, h, f) => { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d'), w, h); return c; };
  const tex = (c, rx = 1, ry = 1, data) => { const t = new THREE.CanvasTexture(c); if (!data) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 8; return t; };
  const W = 3.3, N = -3.3, S = 5.2, H = 3.05;
  function speckle(g, w, h, n, col, r) { const b = document.createElement('canvas'); b.width = b.height = 64; const q = b.getContext('2d'), a = q.createRadialGradient(32, 32, 0, 32, 32, 32), c = '#' + C(col).getHexString(); a.addColorStop(0, c + 'ff'); a.addColorStop(.5, c + '66'); a.addColorStop(1, c + '00'); q.fillStyle = a; q.fillRect(0, 0, 64, 64);
    for (let i = 0; i < n; i++) { g.globalAlpha = rnd(.02, .14); const x = rnd(0, w), y = rnd(0, h), s = rnd(2, r * 1.5), t = rnd(.5, 1.5); g.drawImage(b, x - s, y - s * t, s * 2, s * 2 * t); } g.globalAlpha = 1; }

  // Soft corner darkening for everything in the room, worked out from position so it costs almost nothing.
  function grime(m, k = 1) {
    m.onBeforeCompile = s => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 q = vec4(transformed, 1.);\n#ifdef USE_INSTANCING\n q = instanceMatrix * q;\n#endif\n vW = (modelMatrix * q).xyz; }');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <opaque_fragment>', `
        { float a = 1.; a *= mix(.42, 1., smoothstep(0., .55, vW.y)); a *= mix(.3, 1., smoothstep(0., .8, ${H.toFixed(2)} - vW.y)); a *= mix(.45, 1., smoothstep(0., .7, vW.z - (${N.toFixed(2)}))); a *= mix(.45, 1., smoothstep(0., .7, ${W.toFixed(2)} - abs(vW.x)));
          a *= mix(.5, 1., smoothstep(.55, 1.5, length(vW.xz) + vW.y * 2.)); outgoingLight *= mix(1., a, ${k.toFixed(2)}); }
        #include <opaque_fragment>`);
    }; m.customProgramCacheKey = () => 'grime' + k; return m;
  }
  const std = (color, rough = .8, metal = 0, { k = .6, ...rest } = {}) => grime(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...rest }), k);

  function build(scene) {
    const room = new THREE.Group(); scene.add(room); const live = { t: 0, steam: [] };
    const add = (g, m, x = 0, y = 0, z = 0, o = {}) => { const e = new THREE.Mesh(g, m); e.position.set(x, y, z); if (o.r) e.rotation.set(...o.r); if (o.s) e.scale.set(...o.s); e.castShadow = !!o.cast; e.receiveShadow = o.recv !== false; (o.in || room).add(e); return e; };
    const box = (x, y, z, r = .012) => new THREE.RoundedBoxGeometry(x, y, z, 2, Math.min(r, x / 2.1, y / 2.1, z / 2.1)), cyl = (a, b, h, n = 28, open = false) => new THREE.CylinderGeometry(a, b, h, n, 1, open);
    const steel = std('#aeb2b0', .34, .95), dark = std('#3a3b3c', .45, .8), iron = std('#1d1c1c', .6, .5), copper = std('#c8703d', .28, 1), wood = std('#6b4023', .7), brass = std('#d3a243', .3, 1), cream = std('#efe4cc', .75), rubber = std('#171515', .9);

    // --- tiles
    const tile = (base, n, grout, vary) => {
      const col = canvas(512, 512, (g, w) => { g.fillStyle = grout; g.fillRect(0, 0, w, w); const s = w / n; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const c = C(base), v = rnd(-vary, vary); c.offsetHSL(v * .1, 0, v); g.fillStyle = '#' + c.getHexString(); g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4); g.fillStyle = 'rgba(255,255,255,.10)'; g.fillRect(i * s + 3, j * s + 3, s - 6, 3); g.fillStyle = 'rgba(0,0,0,.16)'; g.fillRect(i * s + 3, j * s + s - 7, s - 6, 4); } speckle(g, w, w, 60, '#2a1a0c', 50); });
      const bump = canvas(256, 256, (g, w) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, w); const s = w / n; g.fillStyle = '#fff'; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4); });
      return { col, bump };
    };
    const wallTile = tile('#7fa796', 8, '#3c4a42', .035), wallMat = (rx, ry) => std('#fff', .26, 0, { map: tex(wallTile.col, rx, ry), bumpMap: tex(wallTile.bump, rx, ry, 1), bumpScale: 1.2, k: 1 });
    const plaster = canvas(512, 512, (g, w) => { g.fillStyle = '#a58a63'; g.fillRect(0, 0, w, w); speckle(g, w, w, 260, '#3b2510', 90); speckle(g, w, w, 120, '#e8d4a4', 50); g.globalAlpha = .18; g.strokeStyle = '#2a190b'; for (let i = 0; i < 9; i++) { let x = rnd(0, w), y = rnd(0, 120); g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 8; k++) g.lineTo(x += rnd(-14, 14), y += rnd(8, 34)); g.stroke(); } });
    const wall = (len, x, z, ry) => { const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; room.add(g);
      add(new THREE.PlaneGeometry(len, 1.62), wallMat(len / 1.08, 1.5), 0, .81, 0, { in: g }); add(new THREE.PlaneGeometry(len, H - 1.62), std('#fff', .95, 0, { map: tex(plaster, len / 2.4, .6), k: 1 }), 0, (H + 1.62) / 2, 0, { in: g });
      add(box(len, .07, .035), std('#6e1d1b', .3), 0, 1.63, .01, { in: g }); add(box(len, .14, .03), std('#3b1513', .4), 0, .07, .01, { in: g }); return g; };
    const back = wall(W * 2, 0, N, 0), left = wall(S - N, -W, (S + N) / 2, Math.PI / 2), right = wall(S - N, W, (S + N) / 2, -Math.PI / 2);
    const fl = canvas(1024, 1024, (g, w) => { for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { const c = C((i + j) % 2 ? '#d9cba9' : '#2a2422'); c.offsetHSL(0, 0, rnd(-.03, .03)); g.fillStyle = '#' + c.getHexString(); g.fillRect(i * 128, j * 128, 128, 128); g.strokeStyle = 'rgba(20,12,6,.7)'; g.lineWidth = 3; g.strokeRect(i * 128, j * 128, 128, 128); } speckle(g, w, w, 260, '#1c0f06', 90); });
    const fr = canvas(512, 512, (g, w) => { g.fillStyle = '#9a9a9a'; g.fillRect(0, 0, w, w); speckle(g, w, w, 200, '#fff', 80); speckle(g, w, w, 260, '#000', 60); });
    add(new THREE.PlaneGeometry(W * 2, S - N), std('#fff', .62, 0, { map: tex(fl, 2.4, 3.1), roughnessMap: tex(fr, 1.3, 1.7, 1), k: 1 }), 0, 0, (S + N) / 2, { r: [-Math.PI / 2, 0, 0] });
    add(new THREE.PlaneGeometry(W * 2, S - N), std('#4b3b2a', 1, 0, { k: 1 }), 0, H, (S + N) / 2, { r: [Math.PI / 2, 0, 0] });
    for (const z of [-2.1, -.2, 1.7]) add(box(W * 2, .16, .2), std('#33231a', .9, 0, { k: .5 }), 0, H - .08, z);
    // duct
    add(cyl(.17, .17, W * 2, 24), steel, 0, 2.66, -2.55, { r: [0, 0, Math.PI / 2] }); for (let x = -2.9; x < 3.2; x += .75) add(cyl(.185, .185, .035, 24), steel, x, 2.66, -2.55, { r: [0, 0, Math.PI / 2] });
    for (const [x, r] of [[-3.12, .035], [-3.02, .022]]) add(cyl(r, r, H, 12), copper, x, H / 2, N + .12);

    // --- the steel door Frank guards
    const door = new THREE.Group(); door.position.set(.62, 0, N + .02); room.add(door);
    add(box(1.16, 2.28, .08), dark, 0, 1.14, .0, { in: door }); add(box(1.0, 2.14, .07, .02), steel, 0, 1.07, .045, { in: door });
    add(box(.94, .42, .01), std('#8d908e', .25, 1), 0, .28, .085, { in: door }); add(cyl(.17, .17, .03, 36), brass, 0, 1.63, .085, { in: door, r: [Math.PI / 2, 0, 0] });
    const port = canvas(256, 256, (g, w) => { const a = g.createRadialGradient(150, 90, 10, 128, 128, 150); a.addColorStop(0, '#ff8a5c'); a.addColorStop(.4, '#8e1f1c'); a.addColorStop(1, '#1b0606'); g.fillStyle = a; g.fillRect(0, 0, w, w); g.globalAlpha = .5; g.fillStyle = '#ffd0a0'; for (let i = 0; i < 60; i++) { g.beginPath(); g.ellipse(rnd(0, w), rnd(0, w), rnd(1, 3), rnd(2, 7), 0, 0, 7); g.fill(); } });
    add(new THREE.CircleGeometry(.135, 36), new THREE.MeshBasicMaterial({ map: tex(port) }), 0, 1.63, .102, { in: door, recv: false });
    add(box(.05, .3, .05), brass, -.4, 1.08, .11, { in: door }); for (let i = 0; i < 3; i++) add(box(.14, .035, .03), brass, .36, 1.35 - i * .13, .1, { in: door });
    const sign = canvas(512, 150, (g, w, h) => { g.fillStyle = '#efe3c6'; g.fillRect(0, 0, w, h); g.strokeStyle = '#7c1a17'; g.lineWidth = 8; g.strokeRect(10, 10, w - 20, h - 20); g.fillStyle = '#7c1a17'; g.textAlign = 'center'; g.font = '700 54px Georgia,serif'; g.fillText('STAFF ONLY', w / 2, 72); g.font = 'italic 30px Georgia,serif'; g.fillText('you never saw this room', w / 2, 116); });
    add(new THREE.PlaneGeometry(.62, .18), std('#fff', .6, 0, { map: tex(sign), k: .2 }), 0, 2.42, .03, { in: door });
    add(cyl(.05, .16, .12, 24, true), std('#24503f', .35, .2, { side: THREE.DoubleSide }), .0, 2.66, .28, { in: door }); add(new THREE.SphereGeometry(.035, 12, 10), new THREE.MeshBasicMaterial({ color: C('#ffdf9a').multiplyScalar(3) }), 0, 2.61, .28, { in: door, recv: false });

    // --- neon
    const neon = (txt, font, col, w, h) => { const c = canvas(1024, 1024 * h / w | 0, (g, W2, H2) => { g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.globalCompositeOperation = 'lighter'; for (const [b, l, a] of [[60, 16, .5], [24, 12, .7], [0, 11, 1]]) { g.shadowColor = col; g.shadowBlur = b; g.strokeStyle = b ? col : col; g.globalAlpha = a; g.lineWidth = l; g.strokeText(txt, W2 / 2, H2 / 2); } g.shadowBlur = 0; g.globalAlpha = 1; g.lineWidth = 4; g.strokeStyle = '#fff4e6'; g.strokeText(txt, W2 / 2, H2 / 2); }); const m = new THREE.MeshBasicMaterial({ map: tex(c), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }); m.color.setScalar(1.9); return new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); };
    const ot = live.neon = neon('Overtime', 'italic 700 200px Georgia,serif', '#ff3a26', 1.9, .62); ot.position.set(-1.42, 2.12, N + .07); room.add(ot);

    // --- stove, hood and pots on the left
    const L = new THREE.Group(); L.position.set(-W + .36, 0, -1.25); L.rotation.y = Math.PI / 2; room.add(L);
    add(box(1.9, .88, .66, .02), steel, 0, .46, 0, { in: L }); add(box(1.94, .05, .7), dark, 0, .92, 0, { in: L });
    const oven = new THREE.MeshBasicMaterial({ map: tex(canvas(128, 64, g => { const a = g.createRadialGradient(64, 70, 4, 64, 60, 80); a.addColorStop(0, '#ffb055'); a.addColorStop(.35, '#c8450f'); a.addColorStop(1, '#2a0a04'); g.fillStyle = a; g.fillRect(0, 0, 128, 64); g.fillStyle = 'rgba(0,0,0,.6)'; for (const y of [22, 42]) g.fillRect(0, y, 128, 2); })) });
    for (const x of [-.47, .47]) { add(box(.8, .5, .03), dark, x, .42, .335, { in: L }); add(box(.62, .03, .04), steel, x, .62, .37, { in: L }); add(box(.52, .24, .01), oven, x, .42, .352, { in: L, recv: false }); }
    for (let i = 0; i < 6; i++) add(cyl(.028, .032, .035, 16), rubber, -.78 + i * .31, .79, .345, { in: L, r: [Math.PI / 2, 0, 0] });
    const flame = new THREE.MeshBasicMaterial({ color: C('#3f9dff').multiplyScalar(2.4), transparent: true, opacity: .85, blending: THREE.AdditiveBlending, depthWrite: false }); live.flames = [];
    const burner = (x, z) => { add(new THREE.TorusGeometry(.13, .009, 8, 24), iron, x, .965, z, { in: L, r: [Math.PI / 2, 0, 0] }); for (let i = 0; i < 10; i++) { const a = i / 10 * 6.283; live.flames.push(add(new THREE.ConeGeometry(.01, .05, 6), flame, x + Math.cos(a) * .075, .965, z + Math.sin(a) * .075, { in: L, recv: false })); } };
    const pot = (x, z, r, h, m) => { add(cyl(r, r * .96, h, 36, true), m, x, .985 + h / 2, z, { in: L }); add(new THREE.TorusGeometry(r, .008, 8, 36), m, x, .985 + h, z, { in: L, r: [Math.PI / 2, 0, 0] }); add(new THREE.CircleGeometry(r * .97, 30), std('#8e1f10', .3), x, .97 + h * .86, z, { in: L, r: [-Math.PI / 2, 0, 0] }); for (const k of [-1, 1]) add(new THREE.TorusGeometry(.035, .009, 8, 14, Math.PI), m, x + k * r, .98 + h * .75, z, { in: L, r: [0, 0, -k * Math.PI / 2] }); };
    burner(-.55, 0); burner(.05, .02); burner(.62, 0); pot(-.55, 0, .22, .34, steel); pot(.05, .02, .16, .2, copper); pot(.62, 0, .19, .24, steel);
    const hood = new THREE.CylinderGeometry(.36, 1.02, .55, 4, 1, false, Math.PI / 4); add(hood, steel, 0, 2.28, -.02, { in: L, s: [1.32, 1, .5] }); add(box(1.94, .09, .76), dark, 0, 1.99, 0, { in: L }); add(box(.5, .6, .36), steel, 0, 2.8, -.1, { in: L });
    // hanging pans under the hood's rail
    add(cyl(.011, .011, 1.85, 8), brass, 0, 1.87, .4, { in: L, r: [0, 0, Math.PI / 2] });
    const pan = (x, r, m, y = 1.87) => { const g = new THREE.Group(); g.position.set(x, y, .4); g.rotation.y = rnd(-.3, .3); L.add(g); add(box(.022, .2, .008), m, 0, -.11, 0, { in: g }); add(cyl(r, r * .86, .05, 30, true), m, 0, -.2 - r, 0, { in: g, r: [Math.PI / 2, 0, 0] }); add(new THREE.CircleGeometry(r * .9, 30), m, 0, -.2 - r, .022, { in: g }); add(new THREE.CircleGeometry(r * .9, 30), m, 0, -.2 - r, -.02, { in: g, r: [0, Math.PI, 0] }); };
    copper.side = THREE.DoubleSide; pan(-.75, .11, copper); pan(-.48, .09, iron); pan(-.22, .13, copper); pan(.1, .08, copper); pan(.72, .12, iron);

    // --- shelves with tins on the back wall, left of the door
    const label = (a, b, t1, t2) => canvas(512, 200, (g, w, h) => { g.fillStyle = a; g.fillRect(0, 0, w, h); g.fillStyle = b; g.fillRect(0, 22, w, 12); g.fillRect(0, h - 34, w, 12); for (const x of [128, 384]) { g.fillStyle = b; g.beginPath(); g.ellipse(x, 100, 92, 52, 0, 0, 7); g.fill(); g.fillStyle = a; g.textAlign = 'center'; g.font = '700 30px Georgia,serif'; g.fillText(t1, x, 98); g.font = 'italic 21px Georgia,serif'; g.fillText(t2, x, 124); } });
    const tins = [label('#b3261a', '#f5e6c0', 'POMODORO', 'extra time'), label('#1f5a43', '#f3dfa6', 'OLIVE', 'nessuno parla'), label('#e0b13a', '#7a1d16', 'PASTA', 'al nero')].map(c => std('#fff', .4, .1, { map: tex(c), k: .5 }));
    const tin = (x, y, z, r, h, k, g = room) => { add(cyl(r, r, h, 24, true), tins[k], x, y + h / 2, z, { in: g, r: [0, rnd(0, 6), 0] }); add(cyl(r * 1.02, r * 1.02, .008, 24), steel, x, y + h, z, { in: g }); };
    for (const y of [1.2, 1.58]) { add(box(1.7, .035, .26), wood, -1.5, y, N + .15); }
    for (let i = 0; i < 9; i++) if (i !== 4) tin(-2.22 + i * .18, 1.218, N + .15, .07, rnd(.15, .2), i * 7 % 3);
    const jar = std('#c9d8c8', .08, 0, { transparent: true, opacity: .35 }), fill = ['#c9a15a', '#7c2a14', '#e3d3a0', '#3f4a22'].map(c => std(c, .9));
    for (let i = 0; i < 4; i++) { const x = -2.1 + i * .2; add(cyl(.065, .065, .17, 20), jar, x, 1.685, N + .15); add(cyl(.057, .057, .11, 20), fill[i], x, 1.66, N + .15); add(cyl(.05, .05, .025, 20), brass, x, 1.78, N + .15); }
    add(box(1.9, .05, .6), steel, -1.5, .9, N + .32); add(box(1.84, .5, .54), dark, -1.5, .62, N + .32); for (const x of [-2.38, -.62]) for (const z of [.08, .56]) add(cyl(.022, .022, .9, 10), steel, x, .45, N + z);
    // dough, flour, rolling pin, cheese and a grater full of cash
    add(cyl(.16, .17, .11, 32), std('#e8b64a', .55), -2.05, .98, N + .33); add(new THREE.SphereGeometry(.13, 20, 14), std('#f0dfbd', .9), -1.55, .97, N + .34, { s: [1, .6, 1] }); add(cyl(.028, .028, .34, 16), wood, -1.2, .955, N + .42, { r: [0, .5, Math.PI / 2] });
    const cash = std('#7f9c72', .9); for (let i = 0; i < 5; i++) add(box(.15, .022, .07, .003), cash, -.86 + rnd(-.01, .01), .937 + i * .024, N + .36, { r: [0, rnd(-.12, .12), 0] }); add(box(.018, .124, .074, .002), cream, -.86, .985, N + .36);

    // --- things on the side walls that explain a lot about this restaurant
    const art = (w, h, px, f) => tex(canvas(px, Math.round(px * h / w), f)), hangUp = (g, x, y, w, h, t, tilt = 0) => { const q = new THREE.Group(); q.position.set(x, y, .03); q.rotation.z = tilt; g.add(q); add(box(w + .05, h + .05, .025), wood, 0, 0, 0, { in: q }); add(new THREE.PlaneGeometry(w, h), std('#fff', .7, 0, { map: t, k: .5 }), 0, 0, .0145, { in: q }); };
    const snout = (g, x, y, k) => { g.fillStyle = '#eea297'; g.beginPath(); g.moveTo(x - 62 * k, y - 38 * k); g.lineTo(x - 50 * k, y - 98 * k); g.lineTo(x - 18 * k, y - 62 * k); g.moveTo(x + 62 * k, y - 38 * k); g.lineTo(x + 50 * k, y - 98 * k); g.lineTo(x + 18 * k, y - 62 * k); g.fill(); g.beginPath(); g.ellipse(x, y, 68 * k, 72 * k, 0, 0, 7); g.fill(); g.fillStyle = '#d97a74'; g.beginPath(); g.ellipse(x, y + 16 * k, 31 * k, 23 * k, 0, 0, 7); g.fill(); g.fillStyle = '#4a1a1c'; for (const s of [-1, 1]) { g.beginPath(); g.ellipse(x + s * 11 * k, y + 16 * k, 5 * k, 8 * k, 0, 0, 7); g.fill(); g.beginPath(); g.arc(x + s * 27 * k, y - 18 * k, 6 * k, 0, 7); g.fill(); g.strokeStyle = '#c79a3a'; g.lineWidth = 4 * k; g.beginPath(); g.arc(x + s * 27 * k, y - 18 * k, 21 * k, 0, 7); g.stroke(); } };
    const txt = (g, s, x, y, f, c) => { g.font = f; g.fillStyle = c; g.textAlign = 'center'; g.fillText(s, x, y); };
    // on the left wall, x runs from the back of the room (+) to the front (-); on the right wall it is the other way round
    const at = z => (S + N) / 2 - z;
    hangUp(left, at(.32), 2.12, .42, .54, art(.42, .54, 256, (g, w, h) => { g.fillStyle = '#31544a'; g.fillRect(0, 0, w, h); snout(g, w / 2, 150, 1.05); g.fillStyle = '#26222a'; g.fillRect(70, 222, 116, 50); g.fillStyle = '#efe3c6'; g.fillRect(0, 262, w, h - 262); txt(g, 'Employee', w / 2, 290, '700 28px Georgia,serif', '#7c1a17'); txt(g, 'of every month', w / 2, 315, 'italic 20px Georgia,serif', '#2a1b14'); }), .03);
    hangUp(left, at(.95), 2.2, .5, .34, art(.5, .34, 300, (g, w, h) => { g.fillStyle = '#f2ead6'; g.fillRect(0, 0, w, h); txt(g, 'HEALTH INSPECTION', w / 2, 36, '700 24px Georgia,serif', '#27456b'); txt(g, 'D', w / 2, 150, '700 120px Georgia,serif', '#27456b'); txt(g, 'inspector on holiday', w / 2, 188, 'italic 20px Georgia,serif', '#a81f1b'); }), -.035);
    hangUp(left, at(-.2), 2.2, .3, .38, art(.3, .38, 200, (g, w, h) => { const a = g.createLinearGradient(0, 0, 0, h); a.addColorStop(0, '#d7a867'); a.addColorStop(.55, '#b0603a'); a.addColorStop(.56, '#3f6b70'); a.addColorStop(1, '#244449'); g.fillStyle = a; g.fillRect(0, 0, w, h); g.fillStyle = '#4a2c22'; g.beginPath(); g.moveTo(20, 142); g.lineTo(104, 52); g.lineTo(186, 142); g.fill(); g.fillStyle = '#e9d3b0'; g.beginPath(); g.moveTo(84, 73); g.lineTo(104, 52); g.lineTo(125, 74); g.lineTo(105, 82); g.fill(); }));
    const pen = new THREE.Shape(); pen.moveTo(-.34, .14); pen.lineTo(.36, 0); pen.lineTo(-.34, -.14); const pg = new THREE.ShapeGeometry(pen), pu = pg.attributes.uv, pp = pg.attributes.position; for (let i = 0; i < pu.count; i++) pu.setXY(i, (pp.getX(i) + .34) / .7, (pp.getY(i) + .14) / .28);
    add(pg, std('#fff', .95, 0, { map: art(.7, .28, 420, (g, w, h) => { g.fillStyle = '#1d3f63'; g.fillRect(0, 0, w, h); g.fillStyle = '#e6bb5c'; g.fillRect(0, 0, 22, h); txt(g, 'OVERTIME', 168, 96, '700 44px Georgia,serif', '#f4e6c4'); }), k: .5 }), at(1.75), 2.2, .03, { in: left, r: [0, 0, -.06] });
    hangUp(right, -at(-.15), 2.3, .34, .46, art(.34, .46, 220, (g, w, h) => { g.fillStyle = '#f2ead6'; g.fillRect(0, 0, w, h); g.fillStyle = '#a81f1b'; g.fillRect(0, 0, w, 64); txt(g, 'JANUARY', w / 2, 44, '700 32px Georgia,serif', '#f2ead6'); for (let i = 0; i < 31; i++) txt(g, i + 1, 24 + i % 7 * 29, 100 + (i / 7 | 0) * 38, '700 17px Georgia,serif', i % 7 === 6 ? '#a81f1b' : '#2a1b14'); g.strokeStyle = '#a81f1b'; g.lineWidth = 4; g.beginPath(); g.arc(111, 132, 17, 0, 7); g.stroke(); txt(g, 'collect', w / 2, 284, 'italic 22px Georgia,serif', '#a81f1b'); }), .02);

    // --- garlic and sausages
    const hang = new THREE.Group(); room.add(hang); const sausage = std('#8a3123', .42), rope = std('#cdb48a', .9);
    const links = (x, z, n, sag) => { add(cyl(.004, .004, .5, 5), rope, x, 2.7, z, { in: hang }); for (let i = 0; i < n; i++) { const e = add(new THREE.CapsuleGeometry(.03, .11, 6, 12), sausage, x + Math.sin(i * 1.7) * .03, 2.42 - i * .15, z, { in: hang, r: [0, 0, (i % 2 ? .5 : -.5) * sag] }); e.receiveShadow = true; } };
    links(1.75, N + .5, 6, .8); links(1.95, N + .5, 5, .9); links(2.13, N + .5, 7, .7);
    const garlic = std('#efe6d4', .7); for (let i = 0; i < 15; i++) add(new THREE.SphereGeometry(.042, 12, 10), garlic, 2.45 + Math.cos(i * 2.4) * .045, 2.5 - i * .062, N + .5 + Math.sin(i * 2.4) * .045, { in: hang, s: [1, .85, 1] }); add(cyl(.006, .006, 1.2, 5), rope, 2.45, 2.4, N + .5, { in: hang }); add(cyl(.012, .012, 1.3, 8), steel, 2.1, 2.9, N + .5, { in: hang, r: [0, 0, Math.PI / 2] });

    // --- right side: crates, fridge, the old telly with the game on mute
    const Rr = new THREE.Group(); Rr.position.set(W - .36, 0, -1.1); Rr.rotation.y = -Math.PI / 2; room.add(Rr);
    add(box(1.7, .05, .62), steel, 0, .92, 0, { in: Rr }); add(box(1.64, .03, .56), steel, 0, .32, 0, { in: Rr }); for (const x of [-.8, .8]) for (const z of [-.26, .26]) add(cyl(.022, .022, .9, 10), steel, x, .45, z, { in: Rr });
    const crate = (x, y, z, r, c, ry) => { const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; Rr.add(g); for (let i = 0; i < 3; i++) for (const k of [-1, 1]) { add(box(.5, .055, .014), wood, 0, .04 + i * .075, .16 * k, { in: g }); add(box(.014, .055, .32), wood, .25 * k, .04 + i * .075, 0, { in: g }); } for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) add(new THREE.SphereGeometry(r, 14, 10), c, -.19 + i * .095 + rnd(-.01, .01), .19 + rnd(-.015, .02), -.1 + j * .1, { in: g }); };
    crate(-.5, .945, 0, .052, std('#c62a17', .22), .1); crate(.15, .34, 0, .05, std('#5d2a63', .25), -.06); crate(-.5, .34, 0, .05, std('#d8a92d', .35), .04);
    const tv = new THREE.Group(); tv.position.set(.42, .945, .0); tv.rotation.y = .22; Rr.add(tv);
    add(box(.62, .5, .42, .04), std('#3a2a20', .5), 0, .25, 0, { in: tv }); add(box(.47, .39, .03, .03), rubber, -.05, .26, .205, { in: tv }); for (let i = 0; i < 2; i++) add(cyl(.024, .024, .03, 14), brass, .245, .36 - i * .09, .215, { in: tv, r: [Math.PI / 2, 0, 0] });
    for (const k of [-1, 1]) add(cyl(.003, .003, .42, 5), steel, k * .09, .68, 0, { in: tv, r: [0, 0, -k * .45] });
    const tvc = live.tv = canvas(256, 200, () => {}), tvt = live.tvt = tex(tvc); const scr = new THREE.Mesh(new THREE.PlaneGeometry(.42, .33, 8, 8), new THREE.MeshBasicMaterial({ map: tvt })); scr.material.color.setScalar(1.5); { const p = scr.geometry.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, .016 - (p.getX(i) ** 2 + p.getY(i) ** 2) * .25); } scr.position.set(-.05, .26, .212); tv.add(scr);
    const fg = new THREE.Group(); fg.position.set(W - .05, 0, .75); fg.rotation.y = -Math.PI / 2; room.add(fg);
    add(box(1.3, 2.3, .12), dark, 0, 1.15, 0, { in: fg }); add(box(1.12, 2.1, .1, .03), steel, 0, 1.1, .07, { in: fg }); add(box(.06, .42, .07), brass, -.42, 1.15, .16, { in: fg }); for (const y of [.45, 1.8]) add(box(.3, .06, .03), brass, .42, y, .13, { in: fg });

    // --- the table: red check cloth, green felt on top
    const T = new THREE.Group(); room.add(T); const R = .95, Y = .8;
    const check = canvas(256, 256, (g, w) => { g.fillStyle = '#f0e6d2'; g.fillRect(0, 0, w, w); g.fillStyle = 'rgba(176,28,24,.62)'; for (let i = 0; i < 4; i += 2) { g.fillRect(i * 64, 0, 64, w); g.fillRect(0, i * 64, w, 64); } g.globalAlpha = .08; g.fillStyle = '#000'; for (let i = 0; i < w; i += 3) { g.fillRect(i, 0, 1, w); g.fillRect(0, i, w, 1); } });
    const cloth = new THREE.BufferGeometry(); { const p = [], uv = [], ix = [], A = 180, B = 14; for (let j = 0; j <= B; j++) for (let i = 0; i <= A; i++) { const a = i / A * Math.PI * 2, v = j / B, drop = v * .44, f = Math.max(0, v - .12), r = R + .035 * Math.min(1, v * 7) + f * (.1 + .065 * Math.sin(a * 14 + Math.sin(a * 3) * 1.4) + .02 * Math.sin(a * 31)); p.push(Math.cos(a) * r, Y - .012 - drop + (v > .9 ? Math.sin(a * 4) * .02 : 0), Math.sin(a) * r); uv.push(a * 2.2, v * .9); } for (let j = 0; j < B; j++) for (let i = 0; i < A; i++) { const a = j * (A + 1) + i; ix.push(a, a + 1, a + A + 1, a + 1, a + A + 2, a + A + 1); } cloth.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); cloth.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); cloth.setIndex(ix); cloth.computeVertexNormals(); }
    add(cloth, std('#fff', .9, 0, { map: tex(check, 1, 1), side: THREE.DoubleSide, k: .8 }), 0, 0, 0, { in: T });
    const felt = canvas(1024, 1024, (g, w) => { const a = g.createRadialGradient(512, 512, 60, 512, 512, 512); a.addColorStop(0, '#1b6343'); a.addColorStop(.75, '#124b33'); a.addColorStop(1, '#0a2f20'); g.fillStyle = a; g.fillRect(0, 0, w, w); for (let i = 0; i < 26000; i++) { g.fillStyle = rnd() > .5 ? 'rgba(255,255,255,.035)' : 'rgba(0,0,0,.06)'; g.fillRect(rnd(0, w), rnd(0, w), rnd(1, 3), 1.4); } speckle(g, w, w, 8, '#2a1208', 30);
      g.strokeStyle = 'rgba(233,200,120,.75)'; g.lineWidth = 3; g.beginPath(); g.arc(512, 512, 470, 0, 7); g.stroke(); g.lineWidth = 2; g.strokeStyle = 'rgba(233,200,120,.5)'; for (let i = 0; i < 5; i++) { const x = 512 + (i - 2) * 67, y = 512 + 72; g.beginPath(); g.roundRect(x - 30, y - 42, 60, 84, 6); g.stroke(); }
      g.fillStyle = 'rgba(233,200,120,.5)'; g.textAlign = 'center'; g.font = 'italic 700 44px Georgia,serif'; g.fillText('The Back Kitchen', 512, 690); });
    add(new THREE.CircleGeometry(R - .03, 96), std('#fff', .95, 0, { map: tex(felt), k: 0 }), 0, Y + .002, 0, { in: T, r: [-Math.PI / 2, 0, 0] });
    add(new THREE.TorusGeometry(R - .015, .034, 14, 110), std('#4a2415', .38, 0, { k: 0 }), 0, Y, 0, { in: T, r: [Math.PI / 2, 0, 0], cast: true });
    add(cyl(R - .03, R - .03, .02, 48), rubber, 0, Y - .02, 0, { in: T, cast: true }); add(cyl(.1, .3, .75, 24), iron, 0, .38, 0, { in: T });
    // things on the table: espresso, cannoli
    const china = std('#c9c3b6', .16, 0, { k: 0 }), cof = std('#2a1409', .15, 0, { k: 0 });
    const cup = (x, z) => { add(cyl(.055, .035, .012, 28), china, x, Y + .01, z, { in: T, cast: true }); add(cyl(.032, .021, .045, 24), china, x, Y + .037, z, { in: T, cast: true }); add(new THREE.CircleGeometry(.028, 20), cof, x, Y + .0602, z, { in: T, r: [-Math.PI / 2, 0, 0] }); add(new THREE.TorusGeometry(.014, .004, 8, 14), china, x + .036, Y + .038, z, { in: T }); };
    cup(.06, -.82); cup(-.77, -.38);
    const plate = (x, z) => { add(cyl(.11, .07, .014, 36), china, x, Y + .01, z, { in: T, cast: true }); const sh = std('#c98437', .6, 0, { k: 0 }), cr = std('#fbf3e0', .7, 0, { k: 0 }); for (let i = 0; i < 2; i++) { add(cyl(.021, .021, .1, 16), sh, x - .025 + i * .05, Y + .04, z, { in: T, r: [Math.PI / 2, 0, .25], cast: true }); for (const k of [-1, 1]) add(new THREE.SphereGeometry(.02, 12, 10), cr, x - .025 + i * .05 + k * -.012, Y + .04, z + k * .05, { in: T }); } }; plate(.78, -.35);

    // --- stools
    live.stools = []; live.stool = (x, z) => { const g = new THREE.Group(); g.position.set(x, 0, z); room.add(g); add(cyl(.2, .19, .06, 32), std('#7c1d1b', .35), 0, .47, 0, { in: g }); add(new THREE.TorusGeometry(.195, .012, 8, 32), steel, 0, .445, 0, { in: g, r: [Math.PI / 2, 0, 0] }); add(cyl(.025, .025, .42, 12), steel, 0, .23, 0, { in: g }); add(cyl(.17, .2, .025, 28), steel, 0, .015, 0, { in: g }); return g; };

    // --- the lamp and the lights
    const lamp = live.lamp = new THREE.Group(); lamp.position.set(0, H, 0); room.add(lamp);
    const shade = new THREE.LatheGeometry([[.03, .2], [.05, .19], [.06, .13], [.16, .1], [.3, -.03], [.31, -.045], [.3, -.04], [.15, .085], [.05, .115]].map(p => new THREE.Vector2(...p)), 48);
    add(cyl(.006, .006, .62, 6), rubber, 0, -.3, 0, { in: lamp, recv: false }); add(shade, std('#8e1d19', .3, .1, { side: THREE.DoubleSide, k: 0 }), 0, -.78, 0, { in: lamp, recv: false }); add(new THREE.CircleGeometry(.285, 40), new THREE.MeshBasicMaterial({ color: C('#ffd896').multiplyScalar(1.1) }), 0, -.79, 0, { in: lamp, r: [Math.PI / 2, 0, 0], recv: false }); add(new THREE.SphereGeometry(.06, 16, 12), new THREE.MeshBasicMaterial({ color: C('#fff0cc').multiplyScalar(4) }), 0, -.79, 0, { in: lamp, recv: false });
    const key = live.key = new THREE.SpotLight('#ffd9a0', 14, 7, 1.18, .6, 1.6); key.position.set(0, H - .72, .1); key.target.position.set(0, 0, 0); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.camera.near = .25; key.shadow.camera.far = 5; key.shadow.bias = -.0006; key.shadow.normalBias = .018; key.shadow.radius = 5; scene.add(key, key.target);
    const pt = (c, i, x, y, z, d) => { const p = new THREE.PointLight(c, i, d, 1.8); p.position.set(x, y, z); scene.add(p); return p; };
    live.red = pt('#ff4630', 5, -1.3, 2.1, N + .75, 6); live.stove = pt('#ff9a4a', 4.5, -2.45, 1.45, -.9, 5); live.blue = pt('#8fd0ff', 3.2, 2.35, 1.5, -.9, 5); pt('#ffd9a0', 4.5, .5, 2.55, -2.35, 3.4); pt('#bcd6e0', 5, .9, 2.5, 3.6, 7);
    scene.add(new THREE.HemisphereLight('#8a7a66', '#3a2418', .55)); scene.fog = new THREE.Fog('#1a120d', 6, 15); scene.background = C('#0c0806');

    // light cone and drifting smoke
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(.3, 1.5, 1.75, 48, 1, true), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { t: { value: 0 } }, vertexShader: 'varying vec2 u; varying vec3 n, v; void main(){u=uv;vec4 p=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-p.xyz;gl_Position=projectionMatrix*p;}', fragmentShader: 'varying vec2 u; varying vec3 n, v; uniform float t; void main(){float f=pow(abs(dot(normalize(n),normalize(v))),2.5);float s=.8+.2*sin(u.x*25.+t*.3)*sin(u.y*9.-t*.5);gl_FragColor=vec4(vec3(1.,.78,.45)*f*pow(u.y,1.6)*.07*s,1.);}' })); cone.position.set(0, H - .82 - .87, 0); room.add(cone); live.cone = cone;
    const puff = tex(canvas(128, 128, (g) => { const a = g.createRadialGradient(64, 64, 2, 64, 64, 62); a.addColorStop(0, 'rgba(255,240,215,.5)'); a.addColorStop(.5, 'rgba(255,235,205,.16)'); a.addColorStop(1, 'rgba(255,230,200,0)'); g.fillStyle = a; g.fillRect(0, 0, 128, 128); }));
    const sm = (x, y, z, s, up, o, tint = '#fff') => { const e = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, transparent: true, depthWrite: false, opacity: 0, color: tint, rotation: rnd(0, 6) })); room.add(e); live.steam.push({ e, x, y, z, s, up, o, p: rnd() }); };
    for (let i = 0; i < 9; i++) sm(-W + .36, 1.3, -1.25 + [-.62, -.05, .55][i % 3], .4, .9, .5, '#ffe0c0'); for (let i = 0; i < 6; i++) sm(rnd(-1, 1), 1.75, rnd(-.9, .3), 1.3, .35, .045, '#ffd9a8');

    room.traverse(o => { if (o.isMesh) { o.updateMatrix(); } });
    live.fuse = () => fuse(room, live); live.Y = Y; live.R = R; live.room = room; return live;
  }

  // Glue everything that never moves into one mesh per material. Hundreds of objects become about thirty.
  function fuse(room, live) {
    room.updateMatrixWorld(true); const keep = new Set([live.lamp, live.cone, live.neon, ...live.flames]), by = new Map();
    const skip = o => { for (let q = o; q; q = q.parent) if (keep.has(q)) return true; return false; };
    room.traverse(o => { if (!o.isMesh || o.isInstancedMesh || skip(o)) return; const k = o.material.uuid + o.castShadow + o.receiveShadow; (by.get(k) || by.set(k, []).get(k)).push(o); });
    for (const list of by.values()) { if (list.length < 2) continue; const gs = list.map(o => { let g = o.geometry.clone(); if (g.index) g = g.toNonIndexed(); for (const n of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(n)) g.deleteAttribute(n); return g.applyMatrix4(o.matrixWorld); });
      const m = new THREE.Mesh(THREE.mergeGeometries(gs), list[0].material); m.castShadow = list[0].castShadow; m.receiveShadow = list[0].receiveShadow; list.forEach(o => o.removeFromParent()); room.add(m); }
  }

  function tick(live, dt, calm) {
    const t = live.t += dt;
    live.lamp.rotation.z = Math.sin(t * .7) * .018; live.lamp.rotation.x = Math.sin(t * .53) * .012; live.cone.material.uniforms.t.value = t;
    const fl = Math.sin(t * 2.3) * Math.sin(t * 7.1) > .86 && !calm ? .55 : 1; live.neon.material.color.setScalar(1.9 * fl); live.red.intensity = 5 * fl; live.stove.intensity = 4.5 + (calm ? 0 : Math.sin(t * 11) * .3 + Math.sin(t * 17) * .2);
    live.flames.forEach((f, i) => f.scale.y = 1 + Math.sin(t * 20 + i * 2) * .22);
    for (const s of live.steam) { s.p += dt * (s.up > .5 ? .22 : .05); if (s.p > 1) s.p -= 1; const p = s.p; s.e.position.set(s.x + Math.sin(p * 5 + s.z * 9) * .07, s.y + p * s.up, s.z + Math.cos(p * 4) * .05); s.e.scale.setScalar(s.s * (.35 + p)); s.e.material.opacity = Math.sin(p * Math.PI) * s.o * .5; }
    if ((live.tvn = (live.tvn || 0) - dt) < 0) { // a basketball game on mute, four frames a second
      live.tvn = .25; const g = live.tv.getContext('2d'), k = Math.floor(t * 4); g.fillStyle = '#2b4a6a'; g.fillRect(0, 0, 256, 200); g.fillStyle = '#c98b4a'; g.fillRect(0, 62, 256, 112); g.strokeStyle = '#f5e5c5'; g.lineWidth = 3; g.beginPath(); g.ellipse(128, 118, 30, 17, 0, 0, 7); g.moveTo(128, 62); g.lineTo(128, 174); g.stroke();
      for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#e8e8ee' : '#a81e22'; const x = 128 + Math.sin(t * .5 + i * 1.7) * 105, y = 100 + Math.sin(i * 2.6 + t * .7) * 30; g.fillRect(x, y, 9, 22); g.fillStyle = '#3a2013'; g.fillRect(x + 1, y - 8, 7, 8); } g.fillStyle = '#ff9a3c'; g.beginPath(); g.arc(128 + Math.sin(t * .9) * 90, 92 + Math.cos(t * 3) * 16, 5, 0, 7); g.fill();
      g.fillStyle = '#10131a'; g.fillRect(40, 176, 176, 22); g.fillStyle = '#ffe9a0'; g.font = '700 17px Arial'; g.textAlign = 'center'; g.fillText('OT 101 - 101  0:0' + (9 - k % 40 / 4.5 | 0), 128, 193); g.fillStyle = 'rgba(0,0,0,.16)'; for (let y = k % 2; y < 200; y += 4) g.fillRect(0, y, 256, 1.6); live.tvt.needsUpdate = true; if (!calm) live.blue.intensity = 2.9 + Math.random() * .6;
    }
  }
  window.Room = { build, tick };
}
