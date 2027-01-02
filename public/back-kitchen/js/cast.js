// Puts each animal together from its sculpted parts and brings it to life:
// blinking, breathing, looking around, reaching, talking, and the emotes.
{
  const V = (x, y, z) => new THREE.Vector3(x, y, z), rand = (a, b) => a + Math.random() * (b - a);
  const ease = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

  // ---- unpack the baked models
  const raw = Uint8Array.from(atob(MODELS.data), c => c.charCodeAt(0)).buffer, heads = {};
  MODELS.head.forEach(h => heads[h.name] = h);
  function geo(name, flip) {
    const h = heads[name], n = h.n, p = new Uint16Array(raw, h.at, n * 4), b = new Uint8Array(raw, h.at + n * 8, n * 12), s = new Int8Array(raw, h.at + n * 8, n * 12);
    const pos = new Float32Array(n * 3), nor = new Int8Array(n * 4), col = new Uint8Array(n * 4), mat = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) for (let a = 0; a < 4; a++) {
      if (a < 3) { pos[i * 3 + a] = h.lo[a] + p[i * 4 + a] / 65535 * (h.hi[a] - h.lo[a]); nor[i * 4 + a] = s[i * 12 + a]; col[i * 4 + a] = b[i * 12 + 4 + a]; }
      mat[i * 4 + a] = b[i * 12 + 8 + a];
    }
    const idx = new Uint16Array(raw.slice(h.at + n * 20, h.at + n * 20 + h.t * 2));
    if (flip) { for (let i = 0; i < n; i++) { pos[i * 3] *= -1; nor[i * 4] *= -1; } for (let i = 0; i < idx.length; i += 3) { const t = idx[i]; idx[i] = idx[i + 1]; idx[i + 1] = t; } }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    g.setAttribute('paint', new THREE.BufferAttribute(col, 4, true)); g.setAttribute('mat', new THREE.BufferAttribute(mat, 4, true));
    g.setIndex(new THREE.BufferAttribute(idx, 1)); return g;
  }
  delete MODELS.data;

  // ---- one material for skin, fur and cloth. The sculpt says which is which at every point.
  const pics = {}; let waiting = 0; const loaded = [];
  function photos(name) {
    if (pics[name]) return pics[name]; const h = heads[name];
    return pics[name] = h.img.map(b => { const im = new Image(), t = new THREE.Texture(im); t.anisotropy = 4; waiting++; im.onload = () => { t.needsUpdate = true; if (!--waiting) loaded.splice(0).forEach(f => f()); }; im.src = 'data:image/webp;base64,' + b; return t; });
  }
  const ready = () => new Promise(r => waiting ? loaded.push(r) : r());
  // suit is a shared { value: Color }, so recolouring one animal changes every piece of its suit at once
  function clay(suit, front) {
    const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
    m.userData.suit = suit || { value: new THREE.Color('#888') }; if (front) { m.defines = { ...m.defines, FRONT: 1 }; } const h = heads[front], im = front && photos(front); m.userData.glow = { value: 0 };
    m.onBeforeCompile = s => {
      s.uniforms.uSuit = m.userData.suit; s.uniforms.uGlow = m.userData.glow; if (front) { im.forEach((t, i) => s.uniforms['uF' + i] = { value: t }); s.uniforms.uFr = { value: new THREE.Vector4(...h.frame) }; s.uniforms.uZ = { value: new THREE.Vector2(...h.z) }; }
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 paint, mat; varying vec3 vPaint; varying vec4 vMat; varying vec3 vObj, vON;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaint = paint.rgb; vMat = mat; vObj = position; vON = normal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        uniform vec3 uSuit; uniform float uGlow; varying vec3 vPaint; varying vec4 vMat; varying vec3 vObj, vON;
        #ifdef FRONT
        uniform sampler2D uF0, uF1, uF2; uniform vec4 uFr; uniform vec2 uZ;
        #endif
        uniform mat3 normalMatrix; vec4 gMat; vec3 gPaint, gN; float gK;
        float h31(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
        float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);}`)
        .replace('#include <color_fragment>', `
          gMat = vMat; gPaint = vPaint; gK = 0.;
          #ifdef FRONT
          { vec2 uv = (vObj.xy - uFr.xy) / (uFr.zw - uFr.xy); vec3 b = texture2D(uF1, uv).xyz; float in01 = step(abs(uv.x - .5), .497) * smoothstep(.5, .48, abs(uv.y - .5));
            gK = in01 * smoothstep(.22, .42, normalize(vON).z) * smoothstep(.03, .018, abs(mix(uZ.x, uZ.y, b.z) - vObj.z));
            vec3 c = texture2D(uF2, uv).xyz; gPaint = mix(gPaint, texture2D(uF0, uv).xyz, gK); gMat.xyz = mix(gMat.xyz, c, gK); vec2 nn = (b.xy - .5) * 2.; gN = vec3(nn, sqrt(max(0.02, 1. - dot(nn, nn)))); }
          #endif
          vec3 albedo = gPaint * gPaint * 2. + uSuit * gMat.x * 3.;
          float fur = gMat.w , strands = n3(vObj * vec3(420., 130., 420.)), weave = n3(vObj * vec3(700.));
          albedo *= 1. + fur * (strands - .5) * .3 + step(.04, gMat.x) * (weave - .5) * .3;
          diffuseColor.rgb = albedo;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(gMat.z, .08, 1.);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = (gMat.z < .24 && gMat.z > .2 && gPaint.r > .5 && gPaint.b < .35) ? .9 : 0.;')
        .replace('#include <normal_fragment_maps>', `
          #ifdef FRONT
          { normal = normalize(mix(normal, normalize(normalMatrix * gN), gK)); }
          #endif
          { vec3 q = vObj * vec3(420.,130.,420.); float a = n3(q), bx = n3(q + vec3(.6,0,0)) - a, by = n3(q + vec3(0,.6,0)) - a, bz = n3(q + vec3(0,0,.6)) - a;
            normal = normalize(normal + (normalMatrix * vec3(bx, by, bz)) * fur * .38); }`)
        .replace('#include <aomap_fragment>', `
          float ao = gMat.y; reflectedLight.indirectDiffuse *= ao * mix(vec3(1.), vec3(1.15,.95,.88), 1. - ao); reflectedLight.indirectSpecular *= ao * ao; reflectedLight.directDiffuse *= mix(.45, 1., ao); reflectedLight.directSpecular *= ao;
          float rim = pow(1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.), 3.); reflectedLight.indirectDiffuse += diffuseColor.rgb * rim * (.25 + .9 * gMat.w) * ao * (.35 + reflectedLight.directDiffuse * .6);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uGlow;`);
    };
    m.customProgramCacheKey = () => 'clay' + (front ? 1 : 0);
    return m;
  }

  // ---- eyes
  const eyeTex = {};
  function eyeMap(iris, rim, pupil, slit) {
    const k = iris + rim + pupil + slit; if (eyeTex[k]) return eyeTex[k];
    const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d');
    g.fillStyle = '#f4ecdf'; g.fillRect(0, 0, 512, 256);
    // sphere UV: +z sits at u = .25 on a three.js sphere, so draw the iris there
    const X = 128, Y = 128, R = 42; g.save(); g.translate(X, Y);
    const r = g.createRadialGradient(0, 0, R * .2, 0, 0, R); r.addColorStop(0, iris); r.addColorStop(.72, iris); r.addColorStop(1, rim);
    g.fillStyle = r; g.beginPath(); g.ellipse(0, 0, R, R, 0, 0, 7); g.fill();
    g.globalAlpha = .35; g.strokeStyle = '#fff3c0'; for (let i = 0; i < 46; i++) { const a = i / 46 * 6.283; g.beginPath(); g.moveTo(Math.cos(a) * R * .4, Math.sin(a) * R * .4); g.lineTo(Math.cos(a) * R * .8, Math.sin(a) * R * .8); g.stroke(); }
    g.globalAlpha = 1; g.fillStyle = '#0b0706'; g.beginPath(); g.ellipse(0, 0, R * pupil * (slit ? .36 : 1), R * pupil * (slit ? 1.5 : 1), 0, 0, 7); g.fill(); g.restore();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return eyeTex[k] = t;
  }
  const ball = new THREE.SphereGeometry(1, 28, 20), lidG = new THREE.SphereGeometry(1.07, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2), dot = new THREE.SphereGeometry(1, 10, 8);
  const gold = new THREE.MeshStandardMaterial({ color: '#e3a936', metalness: 1, roughness: .24 });

  // ---- who is who
  const SPEC = {
    rat: { name: 'Sal', animal: 'Rat', head: 1.0, neck: [0, .56, 0], shoulder: [.172, .45, -.005], eye: [.066, .207, .108, .036], look: ['#c33a1e', '#3d0a06', .5, 0], lid: 0x6a6360, ear: [.115, .285, -.03, -.5, .35, .1], earScale: 1.1, rest: .5, mean: .3 },
    tiger: { name: 'The Don', animal: 'Tiger', head: 1.1, neck: [0, .575, 0], shoulder: [.208, .455, -.005], eye: [.081, .21, .15, .041], look: ['#f0b62a', '#6b3206', .36, 0], lid: 0xc9661a, rest: .64, mean: .2, scale: 1.06 },
    chi: { name: 'Jitters', animal: 'Chihuahua', head: .98, neck: [0, .565, 0], shoulder: [.212, .458, -.005], eye: [.08, .203, .1, .058], look: ['#5a2f14', '#1c0b05', .62, 0], lid: 0xb8793d, ear: [.115, .32, -.02, -.62, .2, 0], earScale: 1.12, rest: .2, mean: -.16 },
    croc: { name: 'Slick', animal: 'Crocodile', head: 1.16, neck: [0, .59, 0], shoulder: [.19, .455, -.005], eye: [.08, .268, .052, .038], look: ['#d9c234', '#4f5a12', .6, 1], lid: 0x46692a, rest: .55, mean: .2, shades: 1 },
    pig: { name: 'Frank', animal: 'Pig', head: 1.08, neck: [0, 1.5, 0], shoulder: [.245, 1.32, -.01], eye: [.077, .232, .135, .031], look: ['#4b7ea8', '#16283a', .5, 0], lid: 0xe08f86, ear: [.125, .335, -.02, -.5, .15, .2], rest: .62, mean: -.02, stand: 1, arm: 1.12 },
  };

  class Animal {
    constructor(id, suit = '#7a2230') {
      const s = this.spec = SPEC[id]; this.id = id; this.root = new THREE.Group(); this.root.scale.setScalar(s.scale || 1);
      this.suit = { value: new THREE.Color(suit) }; this.mat = clay(this.suit); this.time = Math.random() * 9; this.fx = {}; this.mood = { lid: s.rest, brow: 0, jaw: 0, ears: 0, lean: 0, slump: 0 }; this.now = { ...this.mood };
      this.blink = rand(1, 4); this.gaze = V(0, 1, 3); this.gazeNow = V(0, 1, 3); this.headQ = new THREE.Quaternion();
      const mesh = (g, m = this.mat) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; return o; };
      this.spine = new THREE.Group(); this.root.add(this.spine);
      this.spine.add(mesh(geo(id + '.body'), clay(this.suit, id + '.body')));
      this.head = new THREE.Group(); this.head.position.set(...s.neck); this.head.scale.setScalar(s.head); this.spine.add(this.head);
      this.head.add(mesh(geo(id + '.head'), clay(this.suit, id + '.head'))); this._whiskers(id);
      this.jaw = new THREE.Group(); this.jaw.position.set(0, .1, .0); const jm = mesh(geo(id + '.jaw')); jm.position.y = -.1; this.jaw.add(jm); this.head.add(this.jaw);
      this.ears = []; this.eyes = []; this.lids = [];
      const em = new THREE.MeshStandardMaterial({ map: eyeMap(...s.look), roughness: .08, envMapIntensity: 1.3 });
      const lm = new THREE.MeshStandardMaterial({ color: s.lid, roughness: .8, side: THREE.DoubleSide });
      for (const k of [1, -1]) {
        if (s.ear) { const e = mesh(geo(id + '.ear', k < 0)); e.position.set(s.ear[0] * k, s.ear[1], s.ear[2]); e.scale.setScalar(s.earScale || 1); e.userData.r = [s.ear[5], s.ear[4] * k, s.ear[3] * k]; e.rotation.set(...e.userData.r); this.head.add(e); this.ears.push(e); }
        const sock = new THREE.Group(); sock.position.set(s.eye[0] * k, s.eye[1], s.eye[2]); sock.scale.setScalar(s.eye[3]); this.head.add(sock);
        const e = new THREE.Mesh(ball, em); e.receiveShadow = true; sock.add(e); this.eyes.push(e);
        const glint = new THREE.Mesh(dot, new THREE.MeshBasicMaterial({ color: '#fff' })); glint.scale.setScalar(.11); glint.position.set(-.3, .42, .86); sock.add(glint);
        const up = new THREE.Mesh(lidG, lm), lo = new THREE.Mesh(lidG, lm); lo.rotation.x = Math.PI; sock.add(up, lo); this.lids.push([up, lo, k]);
      }
      this.arms = [1, -1].map(k => this._arm(id, k, s));
      if (id === 'rat' || id === 'tiger') this._chain(id);
      if (s.shades) this._shades();
      if (id === 'chi') this._hat();
      if (id === 'pig') this._frank();
      this.root.traverse(o => { o.frustumCulled = false; });
    }
    setSuit(c) { this.suit.value.set(c); }

    _arm(id, k, s) {
      const g = geo(id + '.arm', k < 0), n = g.attributes.position.count, si = new Uint8Array(n * 4), sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) { const y = g.attributes.position.getY(i), t = THREE.MathUtils.smoothstep(-y, .25 - .06, .25 + .06); si[i * 4 + 1] = 1; sw[i * 4] = 1 - t; sw[i * 4 + 1] = t; }
      g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
      const up = new THREE.Bone(), lo = new THREE.Bone(); lo.position.y = -.25; up.add(lo);
      const m = new THREE.SkinnedMesh(g, this.mat); m.castShadow = m.receiveShadow = true; m.add(up); m.bind(new THREE.Skeleton([up, lo])); m.position.set(s.shoulder[0] * k, s.shoulder[1], s.shoulder[2]); m.scale.setScalar(s.arm || 1);
      this.spine.add(m);
      const hand = new THREE.Group(); hand.position.y = -.235; lo.add(hand); const hm = new THREE.Mesh(geo(id + '.hand', k > 0), this.mat); hm.castShadow = hm.receiveShadow = true; hand.add(hm);
      const A = { k, m, up, lo, hand, len: .25 * (s.arm || 1), to: V(), at: V(), q: new THREE.Quaternion(), qAt: new THREE.Quaternion(), speed: 9, lock: null, pole: V(k * .9, -.55, -.35) };
      this.rest(A); A.at.copy(A.to); A.qAt.copy(A.q); return A;
    }
    // where the hands sit when nothing is happening (in the animal's own space)
    rest(A) { const k = A.k; if (this.spec.stand) { A.to.set(k > 0 ? .19 : -.09, 1.03, .36); this.turn(A, -.35 * k, .5, 1.25 * k); } else { A.to.set(.165 * k, .335, .44); this.turn(A, -k * .38, 0, 0); } A.speed = 7; }
    // palm down and pointing forward by default, then yaw / pitch / roll
    turn(A, yaw = 0, pitch = 0, roll = 0) { A.q.setFromEuler(new THREE.Euler(-Math.PI / 2 - pitch, 0, 0)); A.q.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0))); A.q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, roll, 0))); }

    _whiskers(id) {
      const W = { rat: [.036, .115, .285, .15, 4], tiger: [.075, .12, .215, .17, 4], chi: [.03, .11, .2, .06, 3] }[id]; if (!W) return;
      const m = new THREE.MeshBasicMaterial({ color: id === 'chi' ? '#4a3a30' : '#d8cfc4' }), g = new THREE.CylinderGeometry(.0003, .0011, 1, 4); g.translate(0, .5, 0);
      for (const k of [1, -1]) for (let i = 0; i < W[4]; i++) { const w = new THREE.Mesh(g, m); w.position.set(W[0] * k, W[1] + (i - 1.5) * .009, W[2] - i * .006); w.quaternion.setFromUnitVectors(V(0, 1, 0), V(k, (i - 1.2) * .16 - .05, .12 - i * .1).normalize()); w.scale.set(1, W[3] * (1 - Math.abs(i - 1.5) * .1), 1); this.head.add(w); }
    }
    _chain(id) {
      const big = id === 'tiger', link = new THREE.TorusGeometry(big ? .0125 : .007, big ? .0042 : .0024, 6, 12), n = big ? 30 : 34, m = new THREE.InstancedMesh(link, gold, n), o = new THREE.Object3D();
      const pts = big ? [[-.085, .51, .0], [-.085, .46, .085], [-.05, .4, .142], [0, .368, .166], [.05, .4, .142], [.085, .46, .085], [.085, .51, .0]] : [[-.085, .53, .02], [-.07, .47, .108], [-.03, .42, .142], [0, .405, .15], [.03, .42, .142], [.07, .47, .108], [.085, .53, .02]];
      const c = new THREE.CatmullRomCurve3(pts.map(p => V(...p)));
      for (let i = 0; i < n; i++) { const t = i / (n - 1); c.getPointAt(t, o.position); const d = c.getTangentAt(t); o.quaternion.setFromUnitVectors(V(1, 0, 0), d); o.scale.set(1.35, .9, 1); o.rotateX(i % 2 ? .75 : -.75); o.updateMatrix(); m.setMatrixAt(i, o.matrix); }
      m.castShadow = true; this.spine.add(m);
      if (big) { const p = new THREE.Mesh(new THREE.CylinderGeometry(.026, .026, .007, 24), gold); p.rotation.x = Math.PI / 2 - .5; p.position.set(0, .34, .178); this.spine.add(p); }
    }
    _shades() {
      const g = new THREE.Group(), lens = new THREE.MeshPhysicalMaterial({ color: '#0a0a0e', roughness: .16, clearcoat: .6, envMapIntensity: .8 }), fr = new THREE.MeshStandardMaterial({ color: '#15100d', roughness: .25 });
      const sh = new THREE.Shape(); sh.moveTo(-.055, .03); sh.quadraticCurveTo(0, .037, .056, .03); sh.quadraticCurveTo(.06, -.01, .03, -.034); sh.quadraticCurveTo(-.02, -.042, -.046, -.018); sh.quadraticCurveTo(-.056, 0, -.055, .03);
      const ex = new THREE.ExtrudeGeometry(sh, { depth: .006, bevelEnabled: true, bevelSize: .004, bevelThickness: .003, bevelSegments: 3, curveSegments: 14 });
      for (const k of [1, -1]) { const a = new THREE.Mesh(ex, lens); a.position.set(.07 * k, .262, .103); a.scale.x = k; a.rotation.y = .18 * k; if (k < 0) { a.material = lens.clone(); a.material.side = THREE.DoubleSide; } g.add(a); const arm = new THREE.Mesh(new THREE.BoxGeometry(.006, .01, .16), fr); arm.position.set(.136 * k, .28, .02); g.add(arm); }
      const br = new THREE.Mesh(new THREE.BoxGeometry(.04, .009, .009), fr); br.position.set(0, .284, .112); g.add(br);
      g.traverse(o => o.castShadow = true); this.shades = g; this.head.add(g);
      const pick = new THREE.Mesh(new THREE.CylinderGeometry(.0022, .0012, .13, 6), new THREE.MeshStandardMaterial({ color: '#dcb67a' })); pick.position.set(.085, .085, .32); pick.rotation.set(.2, 0, -1.25); this.head.add(pick);
    }
    _hat() {
      const felt = new THREE.MeshStandardMaterial({ color: '#2a211e', roughness: .9 }), g = new THREE.Group();
      const pr = [[0, .1], [.03, .098], [.075, .112], [.098, .1], [.108, .06], [.115, 0], [.15, -.006], [.185, .004], [.19, .008], [.186, .012], [.15, .004], [.112, .012]].map(p => new THREE.Vector2(...p));
      const c = new THREE.Mesh(new THREE.LatheGeometry(pr, 40), felt); const a = c.geometry.attributes.position; for (let i = 0; i < a.count; i++) { const x = a.getX(i), y = a.getY(i), z = a.getZ(i), r = Math.hypot(x, z); if (r > .13) a.setY(i, y + (x * x - z * z) * .9 * (r - .11) / .08); else if (y > .07) { a.setY(i, y - Math.exp(-x * x * 900) * .022); a.setX(i, x * (z > 0 ? .8 : 1)); } } c.geometry.computeVertexNormals(); felt.side = THREE.DoubleSide;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(.1115, .1165, .028, 40, 1, true), this.band = new THREE.MeshStandardMaterial({ color: '#b5231f', roughness: .6 })); b.position.y = .02;
      g.add(c, b); g.traverse(o => o.castShadow = true); g.position.set(0, .345, -.03); g.rotation.set(-.12, 0, .1); g.scale.setScalar(.92); this.hat = g; this.head.add(g);
    }
    _frank() {
      const wire = new THREE.MeshStandardMaterial({ color: '#c79a3a', metalness: 1, roughness: .28 }); this.fog = [];
      const g = new THREE.Group();
      for (const k of [1, -1]) {
        const r = new THREE.Mesh(new THREE.TorusGeometry(.058, .0055, 10, 36), wire); r.position.set(.071 * k, .228, .198); r.rotation.y = .12 * k; g.add(r);
        const gl = new THREE.Mesh(new THREE.CircleGeometry(.056, 32), new THREE.MeshStandardMaterial({ color: '#eaf4f2', transparent: true, opacity: .1, roughness: .12, envMapIntensity: 1.6, depthWrite: false })); gl.position.copy(r.position); gl.rotation.copy(r.rotation); g.add(gl); this.fog.push(gl.material);
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(.003, .003, .19, 6), wire); arm.rotation.x = Math.PI / 2; arm.position.set(.147 * k, .235, .1); arm.rotation.z = -.18 * k; g.add(arm);
      }
      const br = new THREE.Mesh(new THREE.TorusGeometry(.014, .004, 8, 14, Math.PI), wire); br.position.set(0, .232, .204); g.add(br); g.traverse(o => { if (o.material && !o.material.transparent) o.castShadow = true; }); this.glasses = g; this.head.add(g);
      const coil = new THREE.CatmullRomCurve3(Array.from({ length: 90 }, (_, i) => { const t = i / 89, a = i * 1.25; return V(.172 + Math.cos(a) * .009 - t * .02, .21 - t * .24, -.03 - t * .07 + Math.sin(a) * .009); }));
      const w = new THREE.Mesh(new THREE.TubeGeometry(coil, 220, .0032, 5), new THREE.MeshStandardMaterial({ color: '#e9e6dc', roughness: .4 })); this.head.add(w);
      // clipboard
      const cb = this.board = new THREE.Group(), c = document.createElement('canvas'); c.width = 256; c.height = 340; const x = c.getContext('2d'); x.fillStyle = '#f5efdf'; x.fillRect(0, 0, 256, 340); x.fillStyle = '#2a211c'; x.font = '700 30px Georgia,serif'; x.fillText('Tonight', 28, 62); x.font = '22px Georgia,serif'; ['Sal', 'The Don', 'Jitters', 'Slick'].forEach((n, i) => { x.fillText(n, 62, 116 + i * 42); x.strokeRect(28, 99 + i * 42, 20, 20); }); x.strokeStyle = '#b3201c'; x.lineWidth = 4; for (let i = 0; i < 4; i++) { x.beginPath(); x.moveTo(30, 108 + i * 42); x.lineTo(37, 118 + i * 42); x.lineTo(52, 94 + i * 42); x.stroke(); } x.fillStyle = '#b3201c'; x.fillText('no cops', 62, 304);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const b = new THREE.Mesh(new THREE.BoxGeometry(.2, .27, .008), new THREE.MeshStandardMaterial({ color: '#7a4d28', roughness: .7 })), pp = new THREE.Mesh(new THREE.PlaneGeometry(.178, .236), new THREE.MeshStandardMaterial({ map: t, roughness: .9 })), cl = new THREE.Mesh(new THREE.BoxGeometry(.08, .022, .018), wire); pp.position.set(0, -.008, .0052); cl.position.set(0, .125, .006); cb.add(b, pp, cl); cb.traverse(o => o.castShadow = o.receiveShadow = true);
      this.boardHome = { p: V(.05, 1.16, .42), r: [-.5, 0, .05] }; cb.position.copy(this.boardHome.p); cb.rotation.set(...this.boardHome.r); this.root.add(cb); this.fogged = 0;
    }

    // ---- short performances
    play(name, secs = 1.6) { this.fx[name] = { t: 0, d: secs }; }
    fxv(n) { const f = this.fx[n]; if (!f) return 0; const u = f.t / f.d; return Math.min(1, u * 7) * Math.min(1, (1 - u) * 5); }
    say(secs) { this.play('talk', secs); }

    update(dt) {
      dt = Math.min(dt, .05); const t = this.time += dt, s = this.spec, m = this.mood, n = this.now, calm = Animal.calm ? .25 : 1;
      for (const k in this.fx) { const f = this.fx[k]; f.t += dt; if (f.t >= f.d) { delete this.fx[k]; if (k === 'drop') this._pickUp(); } }
      const shake = this.fxv('shake'), laugh = this.fxv('laugh'), slam = this.fx.slam, stare = this.fxv('stare'), win = this.fxv('win'), lose = this.fxv('lose'), squeal = this.fxv('squeal'), talk = this.fxv('talk');
      for (const k in n) n[k] = ease(n[k], m[k], 6, dt);
      // blink
      this.blink -= dt; if (this.blink < -.16) this.blink = rand(1.6, 5.5) * (this.id === 'croc' ? 3 : 1); const bl = this.blink < 0 ? Math.sin(-this.blink / .16 * Math.PI) : 0;
      // spine: breath, lean, hops
      const br = Math.sin(t * 1.5) * calm; this.spine.scale.set(1 + br * .005, 1 + br * .006, 1 + br * .012);
      const jit = shake * .011; this.spine.position.set(Math.sin(t * 71) * jit, Math.abs(Math.sin(t * 9)) * (laugh * .012 + win * .03 + squeal * .05) - lose * .03, Math.sin(t * 63) * jit * .5);
      const sl = slam ? Math.sin(Math.min(1, slam.t / slam.d * 2.2) * Math.PI) : 0;
      this.spine.rotation.set(n.lean * .22 + Math.sin(t * .7) * .008 * calm + stare * .3 - laugh * .1 + lose * .16 + sl * .12 - squeal * .06, Math.sin(t * .43) * .02 * calm, Math.sin(t * .31) * .012 * calm);
      // head follows the gaze
      this.gazeNow.lerp(this.gaze, 1 - Math.exp(-5 * dt)); this.root.updateWorldMatrix(true, false); this.spine.updateMatrixWorld();
      const q = this.head.parent.worldToLocal(this.gazeNow.clone()).sub(this.head.position).sub(V(0, .2 * s.head, 0)); let yaw = Math.atan2(q.x, q.z), pit = -Math.atan2(q.y, Math.hypot(q.x, q.z));
      const hy = THREE.MathUtils.clamp(yaw * .78, -1, 1), hp = THREE.MathUtils.clamp(pit * .6, -.35, .42);
      this.head.rotation.set(hp + Math.sin(t * 15) * laugh * .1 - laugh * .2 - win * .18 + lose * (this.id === 'croc' ? .16 : .3) + Math.sin(t * 57) * shake * .035 - squeal * .2 + Math.sin(t * .9) * .012 * calm, hy + Math.sin(t * 67) * shake * .05, Math.sin(t * .6) * .03 * calm + Math.sin(t * 9) * win * .07 + Math.sin(t * 31) * squeal * .05, 'YXZ');
      const ey = THREE.MathUtils.clamp(yaw - hy, -.5, .5), ep = THREE.MathUtils.clamp(pit - hp, -.35, .35); for (const e of this.eyes) { e.rotation.set(ep, ey, 0, 'YXZ'); }
      // lids: 0 wide open, 1 shut
      const open = THREE.MathUtils.clamp(n.lid + stare * .25 - squeal * .5 - shake * .2 + laugh * .75 + lose * .3 + win * .3, -.12, .92), L = Math.max(open, bl);
      for (const [u, l, k] of this.lids) { u.rotation.set(-1.15 + L * 1.45, 0, (s.mean + stare * .18 + n.brow * .25 - shake * .4) * k); l.rotation.set(Math.PI + .95 - Math.max(laugh * .62 + win * .2, bl * .45) - L * .12, 0, 0); }
      this.jaw.rotation.x = THREE.MathUtils.clamp(n.jaw + talk * (.1 + .12 * Math.sin(t * 17) * Math.sin(t * 7.3)) + laugh * (.28 + .1 * Math.sin(t * 19)) + win * .3 + squeal * .42 + shake * .035 * (1 + Math.sin(t * 80)), 0, .5) * (this.id === 'croc' ? .75 : 1);
      this.ears.forEach((e, i) => { const k = i ? -1 : 1, r = e.userData.r; if (!e.userData.n || e.userData.n < t) { e.userData.n = t + rand(2, 7); e.userData.tw = t; } const tw = Math.max(0, 1 - (t - (e.userData.tw || -9)) * 4) * Math.sin(t * 40) * .1 * calm; e.rotation.set(r[0] - lose * .5 - shake * .35, r[1] + tw, r[2] - k * (lose * .6 + shake * .35) + Math.sin(t * 73 + i) * shake * .08 + tw + Math.sin(t * 22) * squeal * .2); });
      if (this.hat) this.hat.position.y = .345 + Math.abs(Math.sin(t * 9)) * (win + laugh * .4) * .03;
      if (this.shades) { const d = stare; this.shades.position.set(0, -d * .012, d * .03); this.shades.rotation.x = d * .24; }
      // hands
      for (const A of this.arms) {
        const want = V().copy(A.to), wq = A.q.clone(); let sp = A.speed;
        if (win > .01) { want.lerp(V(.36 * A.k, (s.stand ? 1.6 : .78) + Math.sin(t * 9) * .03, .2), win); wq.slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, -.3 * A.k)), win); }
        if (slam && A.k > 0) { const u = slam.t / slam.d, up = u < .3 ? u / .3 : Math.max(0, 1 - (u - .3) / .07); want.y += up * .3; want.z += .06; sp = 30; if (u > .36 && !slam.hit) { slam.hit = 1; this.onSlam && this.onSlam(this); } }
        if (laugh > .01 && A.k < 0) { want.y += laugh * Math.max(0, Math.sin(t * 15)) * .13; sp = 26; } // slaps the table
        if (squeal > .01) { want.lerp(V(.19 * A.k, 1.56, .24), squeal); wq.slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, A.k * .9, 0)), squeal); sp = 16; }
        want.x += Math.sin(t * 77 + A.k) * shake * .012; want.y += Math.abs(Math.sin(t * 61 + A.k)) * shake * .012;
        A.at.lerp(want, 1 - Math.exp(-sp * dt)); A.qAt.slerp(wq, 1 - Math.exp(-sp * dt)); this._ik(A);
      }
      if (this.board) this._boardTick(dt);
    }
    _ik(A) { // two-bone reach
      const inv = new THREE.Matrix4().copy(this.spine.matrix); this.spine.updateMatrix(); inv.copy(this.spine.matrix).invert();
      const tgt = A.at.clone().applyMatrix4(inv).sub(A.m.position).divideScalar(A.m.scale.x), a = .25, b = .235; let d = THREE.MathUtils.clamp(tgt.length(), .08, a + b - .004);
      const dir = tgt.clone().normalize(), pole = A.pole.clone().addScaledVector(dir, -A.pole.dot(dir)).normalize();
      const ca = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1), sa = Math.sqrt(1 - ca * ca), elbow = dir.clone().multiplyScalar(a * ca).addScaledVector(pole, a * sa), wrist = dir.clone().multiplyScalar(d);
      const aim = (y, hint) => { const Y = y.clone().normalize().negate(), X = hint.clone().addScaledVector(Y, -hint.dot(Y)).normalize(), Z = X.clone().cross(Y); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z)); };
      const axis = dir.clone().cross(pole).normalize(), hint = axis.clone().cross(dir).multiplyScalar(A.k).normalize();
      const q1 = aim(elbow, hint), q2 = aim(wrist.clone().sub(elbow), hint); A.up.quaternion.copy(q1); A.lo.quaternion.copy(q1.clone().invert().multiply(q2));
      A.hand.quaternion.copy(this.spine.quaternion.clone().multiply(q2).invert().multiply(A.qAt));
    }
    handWorld(i, out = V()) { return this.arms[i].hand.getWorldPosition(out); }

    // ---- the clipboard falls, then gets picked up
    drop() { if (this.fall) return; this.fall = { v: V(rand(-.3, .3), .9, .9), w: V(rand(3, 6), rand(-3, 3), rand(-4, 4)), t: 0 }; this.play('drop', 4.2); }
    _pickUp() { this.fall = null; this.lift = 0; }
    _boardTick(dt) {
      const b = this.board, f = this.fall;
      if (f) { f.t += dt; if (!f.rest) { f.v.y -= 6.5 * dt; b.position.addScaledVector(f.v, dt); b.rotation.x += f.w.x * dt; b.rotation.y += f.w.y * dt; b.rotation.z += f.w.z * dt; if (b.position.y < .02) { b.position.y = .02; if (!f.b) { f.b = 1; f.v.set(f.v.x * .4, 1.1, f.v.z * .4); this.onClatter && this.onClatter(); } else { f.rest = 1; b.rotation.set(-Math.PI / 2, 0, b.rotation.z % 1); } } } }
      else if (this.lift !== undefined && this.lift < 1) { this.lift = Math.min(1, this.lift + dt * 1.6); b.position.lerp(this.boardHome.p, this.lift ** 2); b.rotation.x += (this.boardHome.r[0] - b.rotation.x) * this.lift; b.rotation.y += (0 - b.rotation.y) * this.lift; b.rotation.z += (this.boardHome.r[2] - b.rotation.z) * this.lift; }
      this.fogged = Math.max(0, this.fogged - dt * .16); const o = Math.min(1, this.fogged); for (const m of this.fog) { m.opacity += (.1 + o * .84 - m.opacity) * Math.min(1, dt * 5); m.roughness = .12 + o * .8; }
    }
  }
  window.Cast = { Animal, SPEC, ready };
}
