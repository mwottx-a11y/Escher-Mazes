// Tiny synthesised soundscape: no audio files.
export class Sound {
  constructor() { this.ctx = null; this.muted = false; }

  start() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.out = this.ctx.createGain(); this.out.gain.value = 0.5; this.out.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, len);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      // a slow organ-like drone
      for (const [f, v] of [[55, 0.05], [82.6, 0.03], [110.4, 0.018]]) {
        const o = this.ctx.createOscillator(), g = this.ctx.createGain(), l = this.ctx.createOscillator(), lg = this.ctx.createGain();
        o.type = 'sine'; o.frequency.value = f; g.gain.value = v;
        l.frequency.value = 0.05 + Math.random() * 0.1; lg.gain.value = v * 0.6;
        l.connect(lg); lg.connect(g.gain); o.connect(g); g.connect(this.out); o.start(); l.start();
      }
    } catch { this.ctx = null; }
  }

  toggleMute() { this.muted = !this.muted; if (this.out) this.out.gain.value = this.muted ? 0 : 0.5; return this.muted; }

  tone(freq, dur, { type = 'sine', vol = 0.15, delay = 0, slide = 0 } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t + dur + 0.05);
  }

  hiss(dur, f0, f1, vol = 0.2) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noise; f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + dur * 0.3); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    s.connect(f); f.connect(g); g.connect(this.out); s.start(t); s.stop(t + dur + 0.05);
  }

  step() { this.hiss(0.07, 500 + Math.random() * 300, 180, 0.09); }
  land(k) { this.hiss(0.2, 300, 70, Math.min(0.4, 0.12 + k * 0.03)); this.tone(70, 0.2, { vol: 0.2, slide: 0.5 }); }
  flip() { this.hiss(0.65, 200, 1800, 0.16); this.tone(196, 0.7, { vol: 0.07, slide: 1.5, type: 'triangle' }); }
  key() { [659, 880, 1319].forEach((f, i) => this.tone(f, 0.5, { delay: i * 0.08, vol: 0.12, type: 'triangle' })); }
  deny() { this.tone(140, 0.25, { type: 'square', vol: 0.05, slide: 0.7 }); }
  hint() { this.tone(988, 0.3, { vol: 0.06 }); }
  win() { [392, 494, 587, 784, 988].forEach((f, i) => this.tone(f, 0.9, { delay: i * 0.12, vol: 0.11, type: 'triangle' })); }

  // --- music: a slow improvisation in the level's own scale that quickens with your pace
  scale(root, notes) { this.root = root; this.notes = notes; this.walk = 4; }
  pitch(n) { const k = this.notes.length, o = Math.floor(n / k); return this.root * 2 ** (o + this.notes[((n % k) + k) % k] / 12); }
  pluck(freq, vol, when, dur = 1.8) {
    const c = this.ctx, o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain(), g2 = c.createGain();
    o.type = 'triangle'; o.frequency.value = freq; o2.type = 'sine'; o2.frequency.value = freq * 2.003; g2.gain.value = 0.35;
    g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(vol, when + 0.012); g.gain.exponentialRampToValueAtTime(0.0004, when + dur);
    o.connect(g); o2.connect(g2); g2.connect(g); g.connect(this.out); if (this.echo) g.connect(this.echo);
    o.start(when); o2.start(when); o.stop(when + dur + 0.05); o2.stop(when + dur + 0.05);
  }
  music(on, flow) {
    if (!this.ctx || !on || this.muted || this.ctx.state !== 'running' || !this.notes) return;
    const now = this.ctx.currentTime, beat = 0.52 - 0.2 * flow;
    if (!this.echo) {
      const d = this.ctx.createDelay(1), f = this.ctx.createGain(), l = this.ctx.createBiquadFilter(); d.delayTime.value = 0.39; f.gain.value = 0.38; l.type = 'lowpass'; l.frequency.value = 1900;
      d.connect(l); l.connect(f); f.connect(d); l.connect(this.out); this.echo = d; this.next = now + 0.5; this.bar = 0;
    }
    if (this.next < now) this.next = now + 0.05;
    while (this.next < now + 0.15) {
      const b = this.bar++ % 16;
      if (b % 8 === 0) this.pluck(this.pitch([-5, -3, -4, -2][(this.bar >> 3) % 4]) / 1, 0.10, this.next, 3.2);
      if (Math.random() < 0.34 + 0.45 * flow || b % 8 === 4) {
        this.walk = Math.max(0, Math.min(11, this.walk + Math.floor(Math.random() * 5) - 2));
        this.pluck(this.pitch(this.walk), 0.035 + 0.03 * flow, this.next);
      }
      this.next += beat;
    }
  }
  spark(n) { if (this.ctx && this.notes) this.pluck(this.pitch(5 + Math.min(n, 15)), 0.1, this.ctx.currentTime, 0.7); }
  launch() { this.hiss(1.3, 250, 2600, 0.22); [0, 2, 4, 7].forEach((n, i) => this.ctx && this.notes && this.pluck(this.pitch(5 + n), 0.09, this.ctx.currentTime + i * 0.09, 1.4)); }
  hello() { this.tone(520, 0.12, { type: 'triangle', vol: 0.07, slide: 1.3 }); this.tone(780, 0.16, { type: 'triangle', vol: 0.07, delay: 0.12, slide: 0.9 }); }
  wind(level) {
    if (!this.ctx) return;
    if (!this.gust) {
      if (!level) return;
      const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain(); s.buffer = this.noise; s.loop = true; f.type = 'bandpass'; f.frequency.value = 620; f.Q.value = 0.8; g.gain.value = 0;
      s.connect(f); f.connect(g); g.connect(this.out); s.start(); this.gust = g;
    }
    if (this.gustAt !== level) { this.gustAt = level; this.gust.gain.setTargetAtTime(level * 0.16, this.ctx.currentTime, 0.25); }
  }
}
