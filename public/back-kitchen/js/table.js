// Cards and chips: how they look and how they move across the felt.
{
  const V = (x, y, z) => new THREE.Vector3(x, y, z), COL = { s: '#1c1714', h: '#c1231b', d: '#c1231b', c: '#1c1714' }, CW = .112, CH = .158, Y = .8;
  const PIP = { h: 'M50 88C20 62 8 46 8 30 8 16 18 8 29 8c9 0 17 5 21 14C54 13 62 8 71 8c11 0 21 8 21 22 0 16-12 32-42 58z', d: 'M50 4 86 50 50 96 14 50z', s: 'M50 6C62 26 92 40 92 62c0 13-10 21-20 21-8 0-14-4-18-10 1 10 4 16 10 21H36c6-5 9-11 10-21-4 6-10 10-18 10C18 83 8 75 8 62 8 40 38 26 50 6z', c: 'M50 6c13 0 22 9 22 21 0 6-2 11-6 15 3-1 6-2 9-2 12 0 20 9 20 20S87 81 75 81c-9 0-16-4-20-11 1 11 4 18 10 24H35c6-6 9-13 10-24-4 7-11 11-20 11C13 81 5 71 5 60s8-20 20-20c3 0 6 1 9 2-4-4-6-9-6-15C28 15 37 6 50 6z' };
  const P2 = {}; const pip = (g, s, x, y, k) => { P2[s] ??= new Path2D(PIP[s]); g.save(); g.translate(x - k / 2, y - k / 2); g.scale(k / 100, k / 100); g.fill(P2[s]); g.restore(); };
  const faces = {};
  function face(card) { // big index, big pip: readable at thumb size
    if (faces[card]) return faces[card]; const c = document.createElement('canvas'); c.width = 260; c.height = 366; const g = c.getContext('2d'), r = card[0] === 'T' ? '10' : card[0], s = card[1];
    g.fillStyle = '#fbf6ea'; g.beginPath(); g.roundRect(0, 0, 260, 366, 24); g.fill(); g.strokeStyle = '#d9cdb4'; g.lineWidth = 4; g.stroke(); g.fillStyle = COL[s]; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.font = `${r === '10' ? '104px' : '128px'} "Alfa Slab One", Rockwell, Georgia, serif`; g.fillText(r, r === '10' ? 80 : 68, 122); pip(g, s, 68, 172, 72); pip(g, s, 172, 262, 150); return faces[card] = c;
  }
  let backC; function back() {
    if (backC) return backC; const c = backC = document.createElement('canvas'); c.width = 260; c.height = 366; const g = c.getContext('2d'); g.fillStyle = '#fbf6ea'; g.beginPath(); g.roundRect(0, 0, 260, 366, 24); g.fill(); g.fillStyle = '#8e1d19'; g.beginPath(); g.roundRect(16, 16, 228, 334, 14); g.fill();
    g.save(); g.clip(); g.strokeStyle = 'rgba(244,222,170,.28)'; g.lineWidth = 3; for (let i = -366; i < 640; i += 24) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 366, 366); g.moveTo(i, 366); g.lineTo(i + 366, 0); g.stroke(); } g.restore();
    g.fillStyle = '#f4dea9'; g.beginPath(); g.ellipse(130, 183, 74, 92, 0, 0, 7); g.fill(); g.fillStyle = '#8e1d19'; // Frank's snout
    g.beginPath(); g.ellipse(130, 192, 52, 40, 0, 0, 7); g.fill(); g.fillStyle = '#f4dea9'; for (const k of [-1, 1]) { g.beginPath(); g.ellipse(130 + k * 19, 192, 9, 15, 0, 0, 7); g.fill(); } g.fillStyle = '#8e1d19'; for (const k of [-1, 1]) { g.beginPath(); g.arc(130 + k * 26, 134, 9, 0, 7); g.fill(); } return c;
  }
  const tx = {}; const tex = (k, c) => { if (tx[k]) return tx[k]; const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return tx[k] = t; };
  const shape = new THREE.Shape(); { const w = CW / 2, h = CH / 2, r = .0103; shape.moveTo(-w + r, -h); shape.lineTo(w - r, -h); shape.quadraticCurveTo(w, -h, w, -h + r); shape.lineTo(w, h - r); shape.quadraticCurveTo(w, h, w - r, h); shape.lineTo(-w + r, h); shape.quadraticCurveTo(-w, h, -w, h - r); shape.lineTo(-w, -h + r); shape.quadraticCurveTo(-w, -h, -w + r, -h); }
  const sg = new THREE.ShapeGeometry(shape, 5); { const p = sg.attributes.position, u = sg.attributes.uv; for (let i = 0; i < p.count; i++) u.setXY(i, p.getX(i) / CW + .5, p.getY(i) / CH + .5); }

  const moves = []; // everything that glides is a little function run each frame
  const glide = (secs, f, ease = t => 1 - (1 - t) ** 3, delay = 0) => new Promise(r => moves.push({ t: -delay, d: secs, f, ease, r }));
  function tick(dt) { for (const m of [...moves]) { m.t += dt; if (m.t < 0) continue; const u = Math.min(1, m.t / m.d); m.f(m.ease(u), u); if (u >= 1) { moves.splice(moves.indexOf(m), 1); m.r(); } } }

  const halt = () => { moves.length = 0; }; // drop everything in flight, including whatever was waiting for it

  class Card {
    constructor(scene) { this.o = new THREE.Group(); this.fm = new THREE.MeshStandardMaterial({ color: '#fbf6ea', roughness: .5 }); this.bm = new THREE.MeshStandardMaterial({ map: tex('back', back()), color: '#b9b9b9', roughness: .5 }); const f = new THREE.Mesh(sg, this.fm), b = new THREE.Mesh(sg, this.bm); f.position.z = .0011; b.position.z = -.0011; b.rotation.y = Math.PI; f.castShadow = b.castShadow = f.receiveShadow = b.receiveShadow = true; this.o.add(f, b); scene.add(this.o); this.up = false; this.yaw = 0; this.flip = 0; this.tilt = 0; this.pose(); }
    // The face is only painted on once everyone is allowed to see it.
    show(card) { this.card = card; this.fm.map = tex(card, face(card)); this.fm.color.setScalar(.6); this.fm.needsUpdate = true; }
    pose() { this.o.rotation.set(-Math.PI / 2, 0, 0); this.o.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), this.tilt)).premultiply(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), this.yaw)); this.o.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI * (1 - this.flip))); }
    to(x, y, z, yaw, secs = .4, arc = .12, delay = 0, spin = 0) { const p = this.o.position.clone(), q = V(x, y, z), a = this.yaw; return glide(secs, e => { this.o.position.lerpVectors(p, q, e); this.o.position.y += Math.sin(e * Math.PI) * arc; this.yaw = a + (yaw + spin - a) * e; if (e === 1) this.yaw = yaw; this.pose(); }, undefined, delay); }
    turn(secs = .45, delay = 0, lift = .1) { const y = this.o.position.y; this.up = true; return glide(secs, e => { this.flip = e; this.o.position.y = y + Math.sin(e * Math.PI) * lift; this.pose(); }, t => t * t * (3 - 2 * t), delay); }
    lean(v) { this.tilt = v; this.pose(); }
    dim(k) { this.fm.color.setScalar(k * .6); }
    gone() { this.o.removeFromParent(); this.fm.dispose(); this.bm.dispose(); }
  }

  // ---- chips, drawn in batches by colour
  const DEN = [[500, '#5b2a78'], [100, '#1d1b1c'], [50, '#a81f1b'], [10, '#e9e1cf'], [1, '#2c6aa0']], CR = .0295, CHh = .0088, MAX = 260;
  class Chips {
    constructor(scene) {
      const g = new THREE.CylinderGeometry(CR, CR, CHh, 26); this.list = new Set(); this.m = {};
      for (const [v, col] of DEN) { const spot = v === 10 ? '#a81f1b' : '#f3ead6';
        const c = document.createElement('canvas'); c.width = 256; c.height = 256; const x = c.getContext('2d'); x.fillStyle = col; x.fillRect(0, 0, 256, 256); x.strokeStyle = spot; x.lineWidth = 34; x.setLineDash([46, 46.6]); x.beginPath(); x.arc(128, 128, 112, 0, 7); x.stroke(); x.setLineDash([]); x.lineWidth = 5; x.beginPath(); x.arc(128, 128, 82, 0, 7); x.stroke(); x.fillStyle = spot; x.font = '700 64px Georgia,serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(v, 128, 132);
        const s = document.createElement('canvas'); s.width = 256; s.height = 16; const y = s.getContext('2d'); y.fillStyle = col; y.fillRect(0, 0, 256, 16); y.fillStyle = spot; for (let i = 0; i < 8; i++) y.fillRect(i * 32, 2, 15, 12); y.fillStyle = 'rgba(0,0,0,.45)'; y.fillRect(0, 0, 256, 2); y.fillRect(0, 14, 256, 2);
        const mt = new THREE.MeshStandardMaterial({ map: tex('ct' + v, c), roughness: .42 }), ms = new THREE.MeshStandardMaterial({ map: tex('cs' + v, s), roughness: .42 }); const m = new THREE.InstancedMesh(g, [ms, mt, mt], MAX); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m); this.m[v] = m; }
    }
    static split(n) { const out = []; let left = n; for (const [v] of DEN) { let k = Math.floor(left / v); if (v === 500) k = Math.floor(Math.max(0, left - 500) / v); if (v === 100) k = Math.floor(Math.max(0, left - (left > 250 ? 100 : 0)) / v); if (v === 50) k = Math.max(0, Math.floor((left - (left >= 100 ? 50 : 0)) / v)); left -= k * v; for (let i = 0; i < k; i++) out.push(v); } return out; }
    stack(n, x, z) { const s = { n: 0, x, y: Y, z, chips: [], seed: Math.random() * 99 }; this.list.add(s); this.set(s, n); return s; }
    set(s, n) { s.n = n; s.chips = Chips.split(n); }
    drop(s) { this.list.delete(s); }
    async fly(s, x, z, secs = .45, arc = .16, delay = 0) { const a = { x: s.x, z: s.z }; await glide(secs, e => { s.x = a.x + (x - a.x) * e; s.z = a.z + (z - a.z) * e; s.y = Y + Math.sin(e * Math.PI) * arc; }, undefined, delay); s.y = Y; }
    draw() {
      const n = {}, o = this.o ??= new THREE.Object3D(); for (const [v] of DEN) n[v] = 0;
      for (const s of this.list) { // up to three little towers side by side
        const per = Math.max(7, Math.ceil(s.chips.length / 3)); s.chips.forEach((v, i) => { if (n[v] >= MAX) return; const c = Math.floor(i / per), k = i % per, j = Math.sin(s.seed + i * 12.9) * .0017; o.position.set(s.x + [0, .064, .032][c] + j, s.y + CHh / 2 + .002 + k * CHh, s.z + [0, 0, .056][c] + Math.cos(s.seed + i * 7) * .0017); o.rotation.y = Math.sin(s.seed * 3 + i * 5) * 3; o.updateMatrix(); this.m[v].setMatrixAt(n[v]++, o.matrix); });
      }
      for (const [v] of DEN) { this.m[v].count = n[v]; this.m[v].instanceMatrix.needsUpdate = true; }
    }
  }
  const say = c => `${{ T: 'ten', J: 'jack', Q: 'queen', K: 'king', A: 'ace' }[c[0]] || c[0]} of ${{ s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' }[c[1]]}`;
  window.Felt = { say, Card, Chips, face, back, glide, tick, halt, Y, CW, CH };
}
