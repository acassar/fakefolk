import type { SoundKey } from "../shared/types";

// Sons du jeu : fichiers fournis par le thème, sinon petits sons synthétiques.

let muted = localStorage.getItem("muted") === "1";
let themeSounds: Partial<Record<SoundKey, string>> = {};
let ctx: AudioContext | null = null;
const cache = new Map<string, HTMLAudioElement>();

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  localStorage.setItem("muted", m ? "1" : "0");
}
export function setThemeSounds(s?: Partial<Record<SoundKey, string>>) {
  themeSounds = s ?? {};
}

type Note = [freq: number, start: number, dur: number, type?: OscillatorType, gain?: number, slideTo?: number];

const SYNTH: Record<SoundKey, Note[] | "noise"> = {
  roll: "noise",
  move: [[520, 0, 0.08, "triangle", 0.15], [780, 0.07, 0.1, "triangle", 0.12]],
  draw: [[900, 0, 0.12, "sine", 0.08, 1500]],
  attack: [[180, 0, 0.18, "square", 0.12, 60]],
  damage: [[220, 0, 0.22, "sawtooth", 0.1, 90]],
  heal: [[523, 0, 0.12, "sine", 0.12], [659, 0.1, 0.12, "sine", 0.12], [784, 0.2, 0.2, "sine", 0.12]],
  reveal: [[392, 0, 0.18, "triangle", 0.15], [587, 0.15, 0.18, "triangle", 0.15], [880, 0.3, 0.4, "triangle", 0.15]],
  ko: [[330, 0, 0.25, "sawtooth", 0.12, 110], [110, 0.25, 0.4, "sawtooth", 0.1, 55]],
  turn: [[660, 0, 0.12, "sine", 0.15], [990, 0.12, 0.25, "sine", 0.15]],
  win: [[523, 0, 0.15, "triangle", 0.15], [659, 0.15, 0.15, "triangle", 0.15], [784, 0.3, 0.15, "triangle", 0.15], [1047, 0.45, 0.6, "triangle", 0.18]],
  click: [[700, 0, 0.04, "square", 0.05]],
};

function synth(key: SoundKey) {
  ctx ??= new AudioContext();
  const now = ctx.currentTime;
  const def = SYNTH[key];
  if (def === "noise") {
    // Dés qui roulent : quelques claquements de bruit.
    for (let i = 0; i < 7; i++) {
      const len = 0.03;
      const buf = ctx.createBuffer(1, ctx.sampleRate * len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let j = 0; j < data.length; j++) data[j] = (Math.random() * 2 - 1) * (1 - j / data.length);
      const src = ctx.createBufferSource();
      const g = ctx.createGain();
      g.gain.value = 0.25 * (1 - i / 9);
      src.buffer = buf;
      src.connect(g).connect(ctx.destination);
      src.start(now + i * 0.09 + Math.random() * 0.03);
    }
    return;
  }
  for (const [freq, start, dur, type = "sine", gain = 0.1, slideTo] of def) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now + start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + start + dur);
    g.gain.setValueAtTime(0.0001, now + start);
    g.gain.exponentialRampToValueAtTime(gain, now + start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(now + start);
    osc.stop(now + start + dur + 0.05);
  }
}

export function playSound(key: SoundKey) {
  if (muted) return;
  try {
    const url = themeSounds[key];
    if (url === "") return;
    if (url && /^(https:|data:audio\/)/.test(url)) {
      let a = cache.get(url);
      if (!a) cache.set(url, (a = new Audio(url)));
      a.currentTime = 0;
      void a.play().catch(() => {});
      return;
    }
    synth(key);
  } catch {
    /* son indisponible : on ignore */
  }
}
