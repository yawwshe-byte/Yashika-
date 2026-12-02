export type FocusTrackId =
  | 'rainy_cafe'
  | 'fireplace_piano'
  | 'midnight_lofi'
  | 'lavender_ambient'
  | 'forest_rain'
  | 'brown_study';

export interface FocusTrackInfo {
  id: FocusTrackId;
  name: string;
  subtitle: string;
}

export const FOCUS_TRACKS: FocusTrackInfo[] = [
  { id: 'rainy_cafe', name: 'Rainy Cafe Rhodes', subtitle: 'Warm jazz 9th chords & soft rain' },
  { id: 'fireplace_piano', name: 'Cozy Fireplace Piano', subtitle: 'Soft felt piano & gentle hearth crackle' },
  { id: 'midnight_lofi', name: 'Midnight Study Lo-Fi', subtitle: '72 BPM chill chords & warm bass' },
  { id: 'lavender_ambient', name: 'Lavender Night Drift', subtitle: 'Lush pad & soft celesta chimes' },
  { id: 'forest_rain', name: 'Forest Cabin Rain', subtitle: 'Gentle rainfall & acoustic fifths' },
  { id: 'brown_study', name: 'Deep Cozy Hum', subtitle: 'Ultra-soft brown noise for deep focus' },
];

class FocusAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeNodes: AudioNode[] = [];
  private timers: number[] = [];
  private isPlaying = false;
  private currentTrack: FocusTrackId = 'rainy_cafe';
  private volume = 0.38;

  private ensureContext() {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private clearActiveNodes() {
    for (const t of this.timers) {
      window.clearInterval(t);
    }
    this.timers = [];
    for (const node of this.activeNodes) {
      try {
        if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
          (node as AudioScheduledSourceNode).stop();
        }
        node.disconnect();
      } catch {
        // Ignore already stopped nodes
      }
    }
    this.activeNodes = [];
  }

  private createNoiseBuffer(seconds: number, mode: 'brown' | 'pink' | 'crackle'): AudioBuffer {
    const ctx = this.ctx!;
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * seconds;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;

    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (mode === 'brown') {
        data[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = data[i];
        data[i] *= 2.8;
      } else if (mode === 'pink') {
        lastOut = 0.96 * lastOut + 0.04 * white;
        data[i] = lastOut * 1.85 + white * 0.14;
      } else {
        // Cozy soft vinyl / fireplace crackle
        lastOut = 0.985 * lastOut + 0.015 * white;
        const pop = Math.random() < 0.00045 ? (Math.random() * 0.7 + 0.25) * (Math.random() > 0.5 ? 1 : -1) : 0;
        data[i] = lastOut * 0.9 + pop * 0.45;
      }
    }
    return buffer;
  }

  private addAmbientLayer(mode: 'brown' | 'pink' | 'crackle', filterType: BiquadFilterType, freq: number, gainVal: number) {
    if (!this.ctx || !this.masterGain) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.createNoiseBuffer(6, mode);
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    if (filterType === 'bandpass') filter.Q.value = 0.55;

    const g = this.ctx.createGain();
    g.gain.value = gainVal;

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start();
    this.activeNodes.push(src, filter, g);
  }

  private playWarmVoice(
    freq: number,
    delaySec: number,
    durationSec: number,
    peakGain: number,
    type: OscillatorType = 'triangle',
    cutoff = 850
  ) {
    if (!this.ctx || !this.masterGain || !this.isPlaying) return;
    const start = this.ctx.currentTime + delaySec;

    const osc = this.ctx.createOscillator();
    const sub = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    // Subtle warm detune chorus
    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq * 1.0022, start);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff * 1.35, start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(220, cutoff * 0.65), start + durationSec);

    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(peakGain, start + 0.09);
    env.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

    osc.connect(filter);
    sub.connect(filter);
    filter.connect(env);
    env.connect(this.masterGain);

    osc.start(start);
    sub.start(start);
    osc.stop(start + durationSec + 0.12);
    sub.stop(start + durationSec + 0.12);
  }

  private playChordArpeggio(
    freqs: number[],
    durationSec: number,
    peakGain: number,
    spreadSec: number,
    type: OscillatorType = 'triangle',
    cutoff = 820
  ) {
    freqs.forEach((f, idx) => {
      this.playWarmVoice(f, idx * spreadSec, durationSec, peakGain, type, cutoff);
    });
  }

  private startTrackNodes(track: FocusTrackId) {
    if (!this.ctx || !this.masterGain) return;
    this.clearActiveNodes();

    if (track === 'rainy_cafe') {
      // Warm Fmaj9 -> Em7 -> Dm9 -> Cmaj9
      const chords = [
        [174.61, 220.0, 261.63, 329.63, 392.0],
        [164.81, 196.0, 246.94, 293.66, 392.0],
        [146.83, 220.0, 261.63, 329.63, 349.23],
        [130.81, 196.0, 246.94, 293.66, 329.63],
      ];
      let step = 0;
      const playStep = () => {
        this.playChordArpeggio(chords[step], 4.2, 0.055, 0.11, 'sine', 780);
        step = (step + 1) % chords.length;
      };
      playStep();
      this.timers.push(window.setInterval(playStep, 3900));
      this.addAmbientLayer('pink', 'bandpass', 720, 0.14);
      this.addAmbientLayer('crackle', 'lowpass', 1400, 0.07);
    } else if (track === 'fireplace_piano') {
      // Cozy felt piano progression in D major (Dmaj7 -> Bm7 -> Gmaj7 -> A6)
      const progressions = [
        [146.83, 220.0, 277.18, 369.99],
        [123.47, 185.0, 246.94, 293.66],
        [196.0, 246.94, 293.66, 369.99],
        [220.0, 277.18, 329.63, 369.99],
      ];
      const melodyPool = [587.33, 659.25, 739.99, 554.37, 493.88, 440.0];
      let step = 0;
      const playBar = () => {
        this.playChordArpeggio(progressions[step], 4.4, 0.06, 0.22, 'triangle', 640);
        // Gentle felt-piano top note
        const note1 = melodyPool[(step * 2) % melodyPool.length];
        const note2 = melodyPool[(step * 2 + 1) % melodyPool.length];
        this.playWarmVoice(note1, 1.35, 2.2, 0.035, 'sine', 900);
        this.playWarmVoice(note2, 2.55, 2.0, 0.03, 'sine', 850);
        step = (step + 1) % progressions.length;
      };
      playBar();
      this.timers.push(window.setInterval(playBar, 4200));
      this.addAmbientLayer('crackle', 'bandpass', 1100, 0.11);
      this.addAmbientLayer('brown', 'lowpass', 240, 0.14);
    } else if (track === 'midnight_lofi') {
      // 72 BPM mellow chill chords + warm sub bass
      const chords = [
        { bass: 87.31, notes: [220.0, 261.63, 329.63, 392.0] },
        { bass: 82.41, notes: [196.0, 246.94, 293.66, 392.0] },
        { bass: 73.42, notes: [174.61, 220.0, 261.63, 329.63] },
        { bass: 65.41, notes: [196.0, 246.94, 293.66, 349.23] },
      ];
      let step = 0;
      const tick = () => {
        const current = chords[step];
        this.playWarmVoice(current.bass, 0, 3.0, 0.09, 'sine', 280);
        this.playChordArpeggio(current.notes, 2.1, 0.048, 0.04, 'triangle', 720);
        this.playChordArpeggio(current.notes, 1.4, 0.032, 0.05, 'sine', 620);
        step = (step + 1) % chords.length;
      };
      tick();
      this.timers.push(window.setInterval(tick, 3333));
      this.addAmbientLayer('crackle', 'lowpass', 1200, 0.09);
    } else if (track === 'lavender_ambient') {
      const chords = [
        [130.81, 196.0, 293.66, 329.63],
        [146.83, 220.0, 261.63, 392.0],
        [164.81, 246.94, 293.66, 392.0],
      ];
      const chimes = [523.25, 587.33, 659.25, 783.99, 880.0];
      let step = 0;
      const drift = () => {
        this.playChordArpeggio(chords[step], 6.4, 0.052, 0.3, 'sine', 650);
        const chime = chimes[(step * 2 + Math.floor(Math.random() * 2)) % chimes.length];
        this.playWarmVoice(chime, 2.2, 3.2, 0.022, 'sine', 1200);
        step = (step + 1) % chords.length;
      };
      drift();
      this.timers.push(window.setInterval(drift, 5800));
      this.addAmbientLayer('brown', 'lowpass', 300, 0.12);
    } else if (track === 'forest_rain') {
      this.addAmbientLayer('pink', 'bandpass', 820, 0.28);
      this.addAmbientLayer('brown', 'lowpass', 260, 0.18);
      const drone = [130.81, 196.0, 261.63];
      for (const f of drone) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = f;
        const g = this.ctx.createGain();
        g.gain.value = 0.032;
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start();
        this.activeNodes.push(osc, g);
      }
    } else {
      this.addAmbientLayer('brown', 'lowpass', 250, 0.48);
    }
  }

  public start(track?: FocusTrackId) {
    if (track) this.currentTrack = track;
    this.ensureContext();
    this.isPlaying = true;
    this.startTrackNodes(this.currentTrack);
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.linearRampToValueAtTime(this.volume, this.ctx.currentTime + 0.65);
    }
  }

  public stop() {
    this.isPlaying = false;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.3);
    }
    window.setTimeout(() => {
      if (!this.isPlaying) {
        this.clearActiveNodes();
      }
    }, 340);
  }

  public setTrack(track: FocusTrackId) {
    this.currentTrack = track;
    if (this.isPlaying) {
      this.startTrackNodes(track);
    }
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.ctx && this.masterGain && this.isPlaying) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.08);
    }
  }
}

export const focusAudio = new FocusAudioEngine();
