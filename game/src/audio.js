// Procedural sound: a puttering engine tied to the throttle, slipstream wind,
// and little synthesized events — ring chime, parcel whistle, touchdown thump,
// stall beeper. No audio files; everything is oscillators and filtered noise,
// started on the first user gesture as browsers require.

export class SoundBank {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engine = null;
    this.windGain = null;
    this.beepAt = 0;
  }

  // Build the graph once, on first input.
  ensureStarted() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a lowpass, amplitude-chopped by a
    // square LFO so it putters like a small piston engine.
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    engineFilter.Q.value = 2.2;
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    const oscB = ctx.createOscillator();
    oscB.type = 'square';
    const chop = ctx.createOscillator();
    chop.type = 'square';
    const chopGain = ctx.createGain();
    chopGain.gain.value = 0.32;
    chop.connect(chopGain);
    chopGain.connect(engineGain.gain);
    oscA.connect(engineFilter);
    oscB.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(this.master);
    oscA.start();
    oscB.start();
    chop.start();
    this.engine = { oscA, oscB, chop, gain: engineGain, filter: engineFilter };

    // Wind: looped noise through a bandpass that opens with airspeed.
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.72 + white * 0.28; // soften toward pink
      data[i] = last * 1.6;
    }
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noise;
    windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 520;
    this.windFilter.Q.value = 0.55;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    windSrc.start();
    this.noiseBuffer = noise;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.85;
  }

  // Per-frame: engine pitch/putter from throttle and rpm, wind from speed.
  update(plane, flying) {
    if (!this.ctx || !this.engine) return;
    const t = this.ctx.currentTime;
    const rpm = flying ? 0.25 + plane.throttle * 0.95 + clamp01(plane.speed / 90) * 0.18 : 0;
    const base = 46 + rpm * 74;
    this.engine.oscA.frequency.setTargetAtTime(base, t, 0.08);
    this.engine.oscB.frequency.setTargetAtTime(base * 0.5 + 2, t, 0.08);
    this.engine.chop.frequency.setTargetAtTime(9 + rpm * 26, t, 0.08);
    this.engine.filter.frequency.setTargetAtTime(320 + rpm * 900, t, 0.1);
    this.engine.gain.gain.setTargetAtTime(flying ? 0.05 + plane.throttle * 0.085 : 0, t, 0.12);
    const windLevel = flying ? clamp01((plane.speed - 18) / 75) * 0.16 : 0;
    this.windGain.gain.setTargetAtTime(windLevel, t, 0.15);
    this.windFilter.frequency.setTargetAtTime(420 + plane.speed * 13, t, 0.15);
    // Stall warning beeper, two chirps a second while she buffets.
    if (flying && plane.stalled && !plane.onGround && t > this.beepAt) {
      this.beepAt = t + 0.5;
      this.tone(1180, 0.11, 'square', 0.05);
    }
  }

  tone(freq, dur, type = 'sine', vol = 0.14, slideTo = null, delay = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  noiseBurst(dur, vol, filterFreq, type = 'lowpass') {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = filterFreq;
    const gain = ctx.createGain();
    const t0 = ctx.currentTime;
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(t0, Math.random() * 1.2);
    src.stop(t0 + dur + 0.05);
  }

  ringChime() {
    this.tone(880, 0.5, 'sine', 0.16);
    this.tone(1318, 0.65, 'sine', 0.13, null, 0.07);
    this.tone(1760, 0.8, 'sine', 0.09, null, 0.14);
  }

  checkpoint() {
    this.tone(659, 0.28, 'triangle', 0.15);
    this.tone(988, 0.42, 'triangle', 0.15, null, 0.11);
  }

  delivered() {
    this.tone(784, 0.3, 'triangle', 0.14);
    this.tone(1047, 0.45, 'triangle', 0.14, null, 0.1);
  }

  dropWhistle() {
    this.tone(1500, 0.85, 'sine', 0.07, 620);
  }

  scrape() {
    this.noiseBurst(0.32, 0.22, 2600, 'bandpass');
    this.tone(190, 0.25, 'square', 0.06, 120);
  }

  touchdown(hard) {
    this.noiseBurst(hard ? 0.5 : 0.3, hard ? 0.34 : 0.2, 240);
    this.tone(hard ? 62 : 78, 0.4, 'sine', 0.22, 44);
    if (hard) this.noiseBurst(0.25, 0.16, 1800, 'bandpass');
  }

  crash() {
    this.noiseBurst(1.1, 0.42, 320);
    this.noiseBurst(0.7, 0.25, 1400, 'bandpass');
    this.tone(70, 1.0, 'sine', 0.28, 34);
  }

  splash() {
    this.noiseBurst(1.2, 0.36, 900);
    this.tone(90, 0.8, 'sine', 0.18, 40);
  }

  click() {
    this.tone(660, 0.07, 'triangle', 0.08);
  }

  fanfare() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.55, 'triangle', 0.13, null, i * 0.13));
  }
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
