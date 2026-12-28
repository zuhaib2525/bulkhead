// Everything is synthesised, so there are no files to load.

export class Sound {
  toggle() {
    if (!this.context) this.open();
    this.on = !this.on;
    this.out.gain.setTargetAtTime(this.on ? 0.8 : 0, this.context.currentTime, 0.2);
    return this.on;
  }

  open() {
    const c = (this.context = new AudioContext());
    this.out = c.createGain();
    this.out.gain.value = 0;
    this.out.connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 4, c.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    // Water outside and machines below.
    this.wind('bandpass', 95, 0.12, 0);
    const swell = this.wind('lowpass', 260, 0.16, 0);
    const slow = c.createOscillator();
    const depth = c.createGain();
    slow.frequency.value = 0.11;
    depth.gain.value = 0.07;
    slow.connect(depth).connect(swell.gain);
    slow.start();
  }

  wind(type, frequency, volume, length) {
    const c = this.context;
    const source = c.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    const gain = c.createGain();
    gain.gain.value = volume;
    source.connect(filter).connect(gain).connect(this.out);
    source.start(0, Math.random() * 3);
    if (length) source.stop(c.currentTime + length);
    return { gain: gain.gain, frequency: filter.frequency };
  }

  tone(type, from, to, volume, length, delay = 0) {
    const c = this.context;
    const at = c.currentTime + delay;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + Math.min(0.03, length / 4));
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(this.out);
    osc.start(at);
    osc.stop(at + length);
  }

  whoosh() {
    if (!this.on) return;
    const air = this.wind('bandpass', 300, 0.5, 0.7);
    const now = this.context.currentTime;
    air.frequency.exponentialRampToValueAtTime(2400, now + 0.5);
    air.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
  }

  slam() {
    if (!this.on) return;
    this.tone('sine', 95, 30, 1, 1.3);
    // Steel rings in tones that do not fit together.
    for (const f of [211, 397, 641, 1013]) this.tone('triangle', f, f * 0.98, 0.09, 1.5);
    const dust = this.wind('lowpass', 900, 0.5, 0.6);
    dust.gain.exponentialRampToValueAtTime(0.001, this.context.currentTime + 0.5);
  }

  alarm() {
    if (!this.on) return;
    this.slam();
    for (let i = 0; i < 4; i++) this.tone('sawtooth', 330, 520, 0.09, 0.42, 0.3 + i * 0.55);
  }

  chime() {
    if (!this.on) return;
    [587, 880, 1175].forEach((f, i) => this.tone('sine', f, f, 0.09, 1.1, i * 0.07));
  }
}
