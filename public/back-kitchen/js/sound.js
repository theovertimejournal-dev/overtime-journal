// Every sound is made on the spot from simple waves and noise, so there are no audio files to load.
{
  let ac, out, noiseB, on = true, band;
  function start() {
    if (ac) { ac.resume(); return; } const A = window.AudioContext || window.webkitAudioContext; if (!A) return; ac = new A();
    const comp = ac.createDynamicsCompressor(); out = ac.createGain(); out.gain.value = on ? .8 : 0; out.connect(comp); comp.connect(ac.destination);
    noiseB = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate); const d = noiseB.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; ambience(); music();
  }
  const env = (g, t, a, v, d) => { g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(v, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); };
  function hiss(t, d, f, q, v, type = 'bandpass', a = .004) { const s = ac.createBufferSource(), b = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noiseB; b.type = type; b.frequency.value = f; b.Q.value = q; env(g, t, a, v, d); s.connect(b); b.connect(g); g.connect(out); s.start(t, Math.random()); s.stop(t + a + d + .05); }
  function tone(t, f0, f1, d, v, type = 'sine', dest = out, a = .004) { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d); env(g, t, a, v, d); o.connect(g); g.connect(dest); o.start(t); o.stop(t + a + d + .05); }
  function ambience() { const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noiseB; s.loop = true; f.type = 'lowpass'; f.frequency.value = 240; g.gain.value = .035; s.connect(f); f.connect(g); g.connect(out); s.start(); }
  function music() { // a walking bass and brushes, very quiet, from the radio nobody admits owning
    band = ac.createGain(); band.gain.value = .32; const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500; band.connect(lp); lp.connect(out);
    const line = [45, 48, 52, 50, 49, 52, 55, 53, 50, 53, 57, 55, 52, 56, 59, 47], beat = 60 / 104; let n = 0, next = ac.currentTime + .3;
    setInterval(() => { if (document.hidden || ac.state !== 'running') { next = ac.currentTime + .2; return; } while (next < ac.currentTime + .5) { const m = line[n % 16] - 12, f = 440 * 2 ** ((m - 69) / 12); tone(next, f * 1.01, f, .48, .5, 'triangle', band, .008); tone(next, f * 2, f * 2, .16, .1, 'sine', band); if (n % 2) brush(next, .1); brush(next + beat * .66, .035); n++; next += beat; } }, 120);
    const brush = (t, v) => { const s = ac.createBufferSource(), b = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noiseB; b.type = 'highpass'; b.frequency.value = 3800; env(g, t, .012, v, .11); s.connect(b); b.connect(g); g.connect(band); s.start(t, Math.random()); s.stop(t + .2); };
  }
  const P = {
    card: t => hiss(t, .07, 3200, .8, .22), flip: t => { hiss(t, .05, 2200, 1, .25); hiss(t + .05, .04, 4200, 1, .14); },
    chip: (t, n = 3) => { for (let i = 0; i < Math.min(n, 7); i++) { const k = t + i * .034 + Math.random() * .012; tone(k, 3100 + Math.random() * 900, 2700, .05, .1, 'triangle'); hiss(k, .025, 5200, 2, .1); } },
    knock: t => { for (const k of [0, .15]) { tone(t + k, 190, 85, .08, .5); hiss(t + k, .03, 900, 1, .2); } }, fold: t => hiss(t, .18, 1500, .6, .16, 'bandpass', .03),
    thump: t => { tone(t, 150, 60, .1, .4); hiss(t, .03, 700, 1, .2); },
    slam: t => { tone(t, 120, 42, .28, .95); hiss(t, .1, 500, .7, .5); P.chip(t + .05, 5); }, clatter: t => { for (const k of [0, .1, .17, .22]) { hiss(t + k, .05, 1500 + k * 3000, 2, .4 - k); tone(t + k, 640 - k * 900, 320, .05, .2, 'square'); } },
    squeal: t => { const o = ac.createOscillator(), v = ac.createOscillator(), vg = ac.createGain(), f = ac.createBiquadFilter(), g = ac.createGain(); o.type = 'sawtooth'; f.type = 'bandpass'; f.frequency.value = 2100; f.Q.value = 1.6; const q = o.frequency; q.setValueAtTime(620, t); q.exponentialRampToValueAtTime(1750, t + .13); q.linearRampToValueAtTime(1500, t + .42); q.exponentialRampToValueAtTime(1950, t + .62); q.exponentialRampToValueAtTime(700, t + 1.05); v.frequency.value = 31; vg.gain.value = 130; v.connect(vg); vg.connect(q); env(g, t, .03, .5, 1.05); o.connect(f); f.connect(g); g.connect(out); o.start(t); v.start(t); o.stop(t + 1.2); v.stop(t + 1.2); },
    snort: t => { for (const k of [0, .16]) { hiss(t + k, .11, 420, 3, .7); tone(t + k, 95, 70, .11, .25, 'sawtooth'); } }, fog: t => { hiss(t, .9, 900, .7, .16, 'bandpass', .25); tone(t + .1, 420, 250, .7, .05, 'sine'); },
    win: t => [57, 61, 64, 69].forEach((m, i) => { const f = 440 * 2 ** ((m - 69) / 12); tone(t + i * .09, f, f, .5, .16, 'triangle'); tone(t + i * .09, f * 2, f * 2, .25, .05); }), turn: t => { tone(t, 1320, 1318, .35, .1); tone(t, 2640, 2636, .15, .03); },
    shake: t => { for (let i = 0; i < 16; i++) hiss(t + i * .055, .02, 3600 + Math.random() * 1400, 4, .2); }, laugh: (t, who) => { const b = { rat: 620, chi: 760, tiger: 150, croc: 120, pig: 260 }[who] || 300; for (let i = 0; i < 6; i++) tone(t + i * .15, b * (1.25 - i * .04), b * .8, .09, .22, 'sawtooth'); },
    stare: t => tone(t, 82, 78, .9, .3, 'triangle'), tap: t => tone(t, 700, 520, .035, .1),
  };
  window.Sound = { start, play(n, ...a) { if (ac && on && ac.state === 'running') P[n](ac.currentTime + .01, ...a); }, toggle() { on = !on; if (out) out.gain.setTargetAtTime(on ? .8 : 0, ac.currentTime, .05); return on; }, get on() { return on; }, P, _use(a, o, n) { ac = a; out = o; noiseB = n; } };
  document.addEventListener('visibilitychange', () => { if (ac) document.hidden ? ac.suspend() : ac.resume(); });
}
