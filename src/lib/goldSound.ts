// Web Audio API sound synthesizer & browser notification helper (no external audio assets needed)

export type GoldSoundType = "open" | "close" | "signal" | "alert";

export function playGoldSound(type: GoldSoundType, enabled = true): void {
  if (!enabled || typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number, wave: OscillatorType = "sine", vol = 0.42) => {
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
      playTone(587.33, now, 0.12, "triangle", 0.45); // D5
      playTone(880.0, now + 0.1, 0.22, "triangle", 0.45); // A5
    } else if (type === "close") {
      // Double soft bell
      playTone(783.99, now, 0.12, "sine", 0.42); // G5
      playTone(1046.5, now + 0.11, 0.24, "sine", 0.42); // C6
    } else if (type === "signal") {
      playTone(659.25, now, 0.14, "sine", 0.3); // E5
    } else {
      // Alert / Kill
      playTone(330, now, 0.18, "sawtooth", 0.3);
      playTone(261.63, now + 0.15, 0.25, "sawtooth", 0.3);
    }

    setTimeout(() => {
      try {
        ctx.close();
      } catch {}
    }, 800);
  } catch {}
}

export function speakGoldEvent(text: string, enabled = true): void {
  if (!enabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-US";
    utterance.volume = 1.0;
    utterance.rate = 1.05;
    utterance.pitch = 1.0;
    const voices = synth.getVoices();
    const preferred =
      voices.find((v) => v.lang.startsWith("en") && /natural|google|microsoft|aria|jenny|guy/i.test(v.name)) ||
      voices.find((v) => v.lang.startsWith("en"));
    if (preferred) utterance.voice = preferred;
    synth.speak(utterance);
  } catch {}
}

export function announceGoldOrder(
  action: "placed" | "closed",
  side: "BUY" | "SELL",
  enabled = true
): void {
  if (!enabled || typeof window === "undefined") return;
  playGoldSound(action === "placed" ? "open" : "close", enabled);
  const label = side === "BUY" ? "Buy" : "Sell";
  const phrase = `${label} order ${action}`;
  setTimeout(() => {
    speakGoldEvent(phrase, enabled);
  }, 180);
}

export async function registerPwaServiceWorker(): Promise<void> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  } catch {}
}

export async function requestBrowserPushPermission(): Promise<NotificationPermission | "unsupported"> {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  await registerPwaServiceWorker();
  if (Notification.permission === "granted") return "granted";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function triggerBrowserNotification(title: string, body: string): void {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  try {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => {
          return reg.showNotification(title, {
            body,
            icon: "/icon.svg",
            badge: "/icon.svg",
            tag: "gold-portal-alert",
          });
        })
        .catch(() => {
          new Notification(title, { body, icon: "/icon.svg" });
        });
    } else {
      new Notification(title, { body, icon: "/icon.svg" });
    }
  } catch {}
}
