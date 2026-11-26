// Synthétiseur audio autonome via Web Audio API pour la musique et les effets sonores

class SoundManager {
  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  public isMusicMuted: boolean = false;
  public isSfxMuted: boolean = false;
  private isPlayingMusic: boolean = false;
  private musicTimeout: number | null = null;

  private init() {
    if (!this.ctx) {
      const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioContextClass();

      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      this.musicGain.gain.value = this.isMusicMuted ? 0 : 0.12;
      this.sfxGain.gain.value = this.isSfxMuted ? 0 : 0.4;

      this.musicGain.connect(this.ctx.destination);
      this.sfxGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume();
    }
  }

  public toggleMusic(): boolean {
    this.init();
    this.isMusicMuted = !this.isMusicMuted;
    if (this.musicGain) {
      this.musicGain.gain.setValueAtTime(this.isMusicMuted ? 0 : 0.12, this.ctx!.currentTime);
    }
    if (!this.isMusicMuted && !this.isPlayingMusic) {
      this.startMusic();
    }
    return this.isMusicMuted;
  }

  public toggleSfx(): boolean {
    this.init();
    this.isSfxMuted = !this.isSfxMuted;
    if (this.sfxGain) {
      this.sfxGain.gain.setValueAtTime(this.isSfxMuted ? 0 : 0.4, this.ctx!.currentTime);
    }
    return this.isSfxMuted;
  }

  // --- SOUND FX ---

  public playClick() {
    if (this.isSfxMuted) return;
    this.init();
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(600, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(400, ctx.currentTime + 0.05);
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.05);

    osc.connect(gain);
    gain.connect(this.sfxGain!);

    osc.start();
    osc.stop(ctx.currentTime + 0.05);
  }

  public playThrow() {
    if (this.isSfxMuted) return;
    this.init();
    const ctx = this.ctx!;
    // Effet de "woosh"
    const bufferSize = ctx.sampleRate * 0.2;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(800, ctx.currentTime);
    filter.frequency.linearRampToValueAtTime(300, ctx.currentTime + 0.2);
    filter.Q.value = 3;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.5, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain!);

    noise.start();
    noise.stop(ctx.currentTime + 0.2);
  }

  public playImpact(type: "normal" | "bonus" | "miss") {
    if (this.isSfxMuted) return;
    this.init();
    const ctx = this.ctx!;

    if (type === "normal") {
      // Bruit sec "thump" dans la cible
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(150, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(40, ctx.currentTime + 0.08);

      gain.gain.setValueAtTime(0.7, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.08);

      osc.connect(gain);
      gain.connect(this.sfxGain!);

      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    } else if (type === "bonus") {
      // Double, triple, bullseye (Thump + clochette/accord)
      this.playImpact("normal");

      [523.25, 659.25, 783.99].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.04);
        gain.gain.setValueAtTime(0.3, ctx.currentTime + idx * 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4 + idx * 0.04);

        osc.connect(gain);
        gain.connect(this.sfxGain!);

        osc.start(ctx.currentTime + idx * 0.04);
        osc.stop(ctx.currentTime + 0.4 + idx * 0.04);
      });
    } else if (type === "miss") {
      // Bruit métallique/mur ou sourd
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(80, ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(50, ctx.currentTime + 0.15);

      gain.gain.setValueAtTime(0.4, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);

      osc.connect(gain);
      gain.connect(this.sfxGain!);

      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    }
  }

  public playBust() {
    if (this.isSfxMuted) return;
    this.init();
    const ctx = this.ctx!;
    [200, 160, 120, 90].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.14);
      gain.gain.setValueAtTime(0.3, ctx.currentTime + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + idx * 0.14 + 0.14);

      osc.connect(gain);
      gain.connect(this.sfxGain!);

      osc.start(ctx.currentTime + idx * 0.14);
      osc.stop(ctx.currentTime + idx * 0.14 + 0.14);
    });
  }

  public playWin() {
    if (this.isSfxMuted) return;
    this.init();
    const ctx = this.ctx!;
    // Petite fanfare de victoire
    const notes = [
      { f: 440, t: 0, d: 0.15 },
      { f: 554.37, t: 0.15, d: 0.15 },
      { f: 659.25, t: 0.3, d: 0.15 },
      { f: 880, t: 0.45, d: 0.4 },
      { f: 783.99, t: 0.85, d: 0.15 },
      { f: 880, t: 1.0, d: 0.6 },
    ];

    notes.forEach((n) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(n.f, ctx.currentTime + n.t);
      gain.gain.setValueAtTime(0.4, ctx.currentTime + n.t);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + n.t + n.d);

      osc.connect(gain);
      gain.connect(this.sfxGain!);

      osc.start(ctx.currentTime + n.t);
      osc.stop(ctx.currentTime + n.t + n.d);
    });
  }

  // --- BACKGROUND MUSIC LOOP ---

  public startMusic() {
    this.init();
    if (this.isPlayingMusic) return;
    this.isPlayingMusic = true;

    // Séquence d'accords doux relaxants (Lo-fi / synth lounge)
    const chords = [
      [220, 277.18, 329.63], // A major
      [196, 246.94, 293.66], // G major
      [174.61, 220, 261.63], // F major
      [196, 246.94, 293.66], // G major
    ];

    let step = 0;
    const playNextChord = () => {
      if (!this.isPlayingMusic || this.isMusicMuted || !this.ctx) return;

      const chord = chords[step % chords.length];
      step++;

      chord.forEach((freq) => {
        const osc = this.ctx!.createOscillator();
        const gain = this.ctx!.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, this.ctx!.currentTime);
        gain.gain.setValueAtTime(0.08, this.ctx!.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.005, this.ctx!.currentTime + 2.5);

        osc.connect(gain);
        gain.connect(this.musicGain!);

        osc.start();
        osc.stop(this.ctx!.currentTime + 2.5);
      });

      this.musicTimeout = window.setTimeout(playNextChord, 2600);
    };

    playNextChord();
  }

  public stopMusic() {
    this.isPlayingMusic = false;
    if (this.musicTimeout) {
      clearTimeout(this.musicTimeout);
      this.musicTimeout = null;
    }
  }
}

export const soundManager = new SoundManager();
