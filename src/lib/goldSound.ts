// Web Audio API sound synthesizer & browser notification helper (no external audio assets needed)

export type GoldSoundType = "open" | "close" | "signal" | "alert";

export function playGoldSound(type: GoldSoundType, enabled = true): void {
  if (!enabled || typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number, wave: OscillatorType = "sine", vol = 0.12) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(vol, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.02);
    };

    if (type === "open") {
      // Crisp ascending confirmation chime
      playTone(587.33, now, 0.12, "triangle", 0.14); // D5
      playTone(880.0, now + 0.1, 0.22, "triangle", 0.14); // A5
    } else if (type === "close") {
      // Double soft bell
      playTone(783.99, now, 0.12, "sine", 0.13); // G5
      playTone(1046.5, now + 0.11, 0.24, "sine", 0.13); // C6
    } else if (type === "signal") {
      playTone(659.25, now, 0.14, "sine", 0.09); // E5
    } else {
      // Alert / Kill
      playTone(330, now, 0.18, "sawtooth", 0.08);
      playTone(261.63, now + 0.15, 0.25, "sawtooth", 0.08);
    }

    setTimeout(() => {
      try {
        ctx.close();
      } catch {}
    }, 800);
  } catch {}
}

export function triggerBrowserNotification(title: string, body: string): void {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission === "granted") {
    try {
      new Notification(title, { body });
    } catch {}
  }
}
