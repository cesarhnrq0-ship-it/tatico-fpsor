// =====================================================================
// audio.js — Sons 100% procedurais com Web Audio API (sem arquivos)
// =====================================================================

export class AudioSys {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.volume = 0.6;
    this.listener = { x: 0, y: 0, z: 0, yaw: 0 };
    this.noiseBuf = null;
  }

  // Precisa ser chamado num gesto do usuário (clique)
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    this.noiseBuf = this._makeNoise(4);
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  setListener(x, y, z, yaw) {
    this.listener.x = x; this.listener.y = y; this.listener.z = z; this.listener.yaw = yaw;
  }

  _makeNoise(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  // Cria a "saída" com volume por distância e pan estéreo pela direção.
  // pos = null → som "na cabeça" do jogador (local)
  _out(pos, maxDist = 70, baseGain = 1) {
    if (!this.ctx) return null;
    const g = this.ctx.createGain();
    const p = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
    let vol = baseGain, pan = 0;
    if (pos) {
      const l = this.listener;
      const dx = pos.x - l.x, dy = (pos.y || 0) - l.y, dz = pos.z - l.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist > maxDist) return null;
      vol = baseGain * Math.min(1, 1 / (1 + dist * 0.09)) * (1 - dist / maxDist * 0.6);
      // vetor "direita" do ouvinte (câmera olha para -Z quando yaw = 0)
      const rx = Math.cos(l.yaw), rz = -Math.sin(l.yaw);
      const inv = dist > 0.001 ? 1 / Math.sqrt(dx * dx + dz * dz || 1) : 0;
      pan = Math.max(-1, Math.min(1, (dx * rx + dz * rz) * inv)) * 0.85;
    }
    g.gain.value = vol;
    if (p) { p.pan.value = pan; g.connect(p); p.connect(this.master); }
    else g.connect(this.master);
    return g;
  }

  _noise(dest, { dur = 0.2, type = 'lowpass', freq = 1000, freqEnd = null, Q = 1, gain = 1, attack = 0.002, delay = 0 }) {
    const c = this.ctx, t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = type; f.Q.value = Q;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(dest);
    src.start(t, Math.max(0, Math.random() * (this.noiseBuf.duration - dur - 0.1)));
    src.stop(t + dur + 0.05);
  }

  _tone(dest, { type = 'sine', freq = 440, freqEnd = null, dur = 0.2, gain = 0.5, attack = 0.003, delay = 0 }) {
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
  }

  // ---------- ARMAS ----------
  gunshot(kind, pos = null) {
    const out = this._out(pos, 120, 1);
    if (!out) return;
    const P = {
      pistol:  { crack: 3200, body: 900,  thump: 140, dur: 0.16, g: 0.7 },
      heavy:   { crack: 2400, body: 600,  thump: 90,  dur: 0.32, g: 1.0 },
      smg:     { crack: 4200, body: 1300, thump: 170, dur: 0.11, g: 0.55 },
      rifle:   { crack: 2600, body: 700,  thump: 100, dur: 0.24, g: 0.9 },
      rifle2:  { crack: 3600, body: 1100, thump: 130, dur: 0.17, g: 0.65 },
      sniper:  { crack: 1800, body: 420,  thump: 60,  dur: 0.6,  g: 1.1 },
    }[kind] || { crack: 3000, body: 900, thump: 120, dur: 0.18, g: 0.7 };
    this._noise(out, { dur: 0.05, type: 'highpass', freq: P.crack, gain: P.g, attack: 0.001 });
    this._noise(out, { dur: P.dur, type: 'lowpass', freq: P.body * 3, freqEnd: P.body * 0.5, gain: P.g * 0.9, attack: 0.001 });
    this._tone(out, { type: 'sine', freq: P.thump * 2, freqEnd: P.thump * 0.5, dur: P.dur * 0.9, gain: P.g * 0.8, attack: 0.001 });
    // cauda / eco
    this._noise(out, { dur: P.dur * 2.2, type: 'bandpass', freq: 500, Q: 0.7, gain: P.g * 0.18, attack: 0.02, delay: 0.03 });
  }

  knife(pos = null) {
    const out = this._out(pos, 25, 0.8); if (!out) return;
    this._noise(out, { dur: 0.18, type: 'bandpass', freq: 2500, freqEnd: 900, Q: 2, gain: 0.5, attack: 0.01 });
  }

  empty() {
    const out = this._out(null); if (!out) return;
    this._tone(out, { type: 'square', freq: 1800, dur: 0.03, gain: 0.15 });
  }

  reload() {
    const out = this._out(null); if (!out) return;
    this._noise(out, { dur: 0.06, type: 'bandpass', freq: 1500, Q: 4, gain: 0.35 });
    this._noise(out, { dur: 0.05, type: 'bandpass', freq: 2200, Q: 5, gain: 0.35, delay: 0.35 });
    this._noise(out, { dur: 0.07, type: 'bandpass', freq: 1200, Q: 4, gain: 0.4, delay: 0.75 });
  }

  equip() {
    const out = this._out(null); if (!out) return;
    this._noise(out, { dur: 0.08, type: 'bandpass', freq: 1800, Q: 3, gain: 0.25 });
  }

  // ---------- MOVIMENTO ----------
  footstep(pos = null, loud = 1) {
    const out = this._out(pos, 40, 0.55 * loud); if (!out) return;
    const f = 300 + Math.random() * 250;
    this._noise(out, { dur: 0.09, type: 'lowpass', freq: f * 3, freqEnd: f, gain: 0.8, attack: 0.002 });
    this._tone(out, { type: 'sine', freq: 90 + Math.random() * 30, freqEnd: 50, dur: 0.08, gain: 0.4 });
  }

  land(pos = null) {
    const out = this._out(pos, 40, 0.7); if (!out) return;
    this._noise(out, { dur: 0.14, type: 'lowpass', freq: 900, freqEnd: 200, gain: 0.8 });
  }

  jump(pos = null) {
    const out = this._out(pos, 30, 0.35); if (!out) return;
    this._noise(out, { dur: 0.08, type: 'bandpass', freq: 700, Q: 1.5, gain: 0.5 });
  }

  // ---------- FEEDBACK ----------
  hit(head = false) {
    const out = this._out(null); if (!out) return;
    if (head) {
      this._tone(out, { type: 'triangle', freq: 2400, dur: 0.18, gain: 0.35 });
      this._tone(out, { type: 'sine', freq: 3600, dur: 0.12, gain: 0.2, delay: 0.02 });
    } else {
      this._tone(out, { type: 'triangle', freq: 1300, dur: 0.07, gain: 0.25 });
    }
  }

  kill() {
    const out = this._out(null); if (!out) return;
    this._tone(out, { type: 'sine', freq: 880, dur: 0.12, gain: 0.3 });
    this._tone(out, { type: 'sine', freq: 1320, dur: 0.2, gain: 0.3, delay: 0.08 });
  }

  hurt() {
    const out = this._out(null); if (!out) return;
    this._noise(out, { dur: 0.15, type: 'lowpass', freq: 600, gain: 0.6 });
    this._tone(out, { type: 'sawtooth', freq: 160, freqEnd: 90, dur: 0.15, gain: 0.15 });
  }

  impact(pos) {
    const out = this._out(pos, 30, 0.35); if (!out) return;
    this._noise(out, { dur: 0.05, type: 'highpass', freq: 2500, gain: 0.4 });
  }

  // ---------- UTILITÁRIOS ----------
  throwNade() {
    const out = this._out(null); if (!out) return;
    this._noise(out, { dur: 0.2, type: 'bandpass', freq: 800, freqEnd: 2400, Q: 1, gain: 0.3 });
  }

  bounce(pos) {
    const out = this._out(pos, 30, 0.4); if (!out) return;
    this._tone(out, { type: 'triangle', freq: 900 + Math.random() * 300, dur: 0.05, gain: 0.3 });
  }

  smokePop(pos) {
    const out = this._out(pos, 60, 0.9); if (!out) return;
    this._noise(out, { dur: 2.2, type: 'lowpass', freq: 2500, freqEnd: 400, gain: 0.5, attack: 0.02 });
  }

  flashBang(pos, ring = 0) {
    const out = this._out(pos, 90, 1); if (out) {
      this._noise(out, { dur: 0.4, type: 'lowpass', freq: 5000, freqEnd: 300, gain: 1, attack: 0.001 });
      this._tone(out, { type: 'sine', freq: 120, freqEnd: 40, dur: 0.4, gain: 0.8 });
    }
    if (ring > 0.3) {
      const o2 = this._out(null);
      if (o2) this._tone(o2, { type: 'sine', freq: 3200, dur: 1.5 * ring, gain: 0.07 * ring, attack: 0.05 });
    }
  }

  // ---------- SPIKE / ROUND ----------
  beep(pos, urgent = false) {
    const out = this._out(pos, 70, 0.8); if (!out) return;
    this._tone(out, { type: 'square', freq: urgent ? 1750 : 1400, dur: 0.08, gain: 0.18 });
  }

  plantTick() {
    const out = this._out(null); if (!out) return;
    this._tone(out, { type: 'square', freq: 700, dur: 0.05, gain: 0.08 });
  }

  planted() {
    const out = this._out(null); if (!out) return;
    [0, 0.18, 0.36].forEach((d, i) => this._tone(out, { type: 'sawtooth', freq: 440 + i * 110, dur: 0.16, gain: 0.15, delay: d }));
  }

  defused() {
    const out = this._out(null); if (!out) return;
    this._tone(out, { type: 'sine', freq: 600, freqEnd: 1800, dur: 0.5, gain: 0.3 });
  }

  explosion(pos) {
    const out = this._out(pos, 300, 1.4); if (!out) return;
    this._noise(out, { dur: 2.5, type: 'lowpass', freq: 3000, freqEnd: 60, gain: 1.2, attack: 0.005 });
    this._tone(out, { type: 'sine', freq: 90, freqEnd: 25, dur: 1.6, gain: 1 });
  }

  buy() {
    const out = this._out(null); if (!out) return;
    this._tone(out, { type: 'triangle', freq: 1046, dur: 0.06, gain: 0.25 });
    this._tone(out, { type: 'triangle', freq: 1568, dur: 0.09, gain: 0.25, delay: 0.06 });
  }

  denied() {
    const out = this._out(null); if (!out) return;
    this._tone(out, { type: 'square', freq: 200, dur: 0.15, gain: 0.12 });
  }

  roundStart() {
    const out = this._out(null); if (!out) return;
    this._tone(out, { type: 'sine', freq: 523, dur: 0.15, gain: 0.25 });
    this._tone(out, { type: 'sine', freq: 784, dur: 0.25, gain: 0.25, delay: 0.15 });
  }

  combat() {
    const out = this._out(null); if (!out) return;
    this._tone(out, { type: 'sawtooth', freq: 220, freqEnd: 440, dur: 0.35, gain: 0.15 });
    this._noise(out, { dur: 0.4, type: 'bandpass', freq: 1200, Q: 1, gain: 0.15 });
  }

  roundEnd(win) {
    const out = this._out(null); if (!out) return;
    const notes = win ? [523, 659, 784, 1046] : [392, 330, 262];
    notes.forEach((f, i) => this._tone(out, { type: 'triangle', freq: f, dur: 0.3, gain: 0.25, delay: i * 0.13 }));
  }
  // ---------- HABILIDADES / SKINS ----------
  dash(pos = null) {
    const out = this._out(pos, 40, 0.8); if (!out) return;
    this._noise(out, { dur: 0.3, type: 'bandpass', freq: 600, freqEnd: 3000, Q: 1.2, gain: 0.6, attack: 0.01 });
  }

  ability(pos = null) {
    const out = this._out(pos, 50, 0.7); if (!out) return;
    this._tone(out, { type: 'sine', freq: 520, freqEnd: 1040, dur: 0.25, gain: 0.25 });
    this._noise(out, { dur: 0.25, type: 'bandpass', freq: 1800, Q: 3, gain: 0.15 });
  }

  heal() {
    const out = this._out(null); if (!out) return;
    [660, 880, 1100].forEach((f, i) => this._tone(out, { type: 'sine', freq: f, dur: 0.25, gain: 0.15, delay: i * 0.08 }));
  }

  wallUp(pos) {
    const out = this._out(pos, 60, 1); if (!out) return;
    this._noise(out, { dur: 0.6, type: 'lowpass', freq: 400, freqEnd: 1600, gain: 0.7, attack: 0.02 });
    this._tone(out, { type: 'sawtooth', freq: 80, freqEnd: 160, dur: 0.5, gain: 0.2 });
  }

  caseTick() {
    const out = this._out(null); if (!out) return;
    this._tone(out, { type: 'square', freq: 1500, dur: 0.02, gain: 0.07 });
  }

  caseReveal(rare = false) {
    const out = this._out(null); if (!out) return;
    const notes = rare ? [523, 659, 784, 1046, 1318] : [523, 784];
    notes.forEach((f, i) => this._tone(out, { type: 'triangle', freq: f, dur: 0.35, gain: 0.25, delay: i * 0.1 }));
  }

  pickup() {
    const out = this._out(null); if (!out) return;
    this._noise(out, { dur: 0.1, type: 'bandpass', freq: 1400, Q: 3, gain: 0.35 });
    this._tone(out, { type: 'triangle', freq: 900, dur: 0.06, gain: 0.15, delay: 0.05 });
  }
}
