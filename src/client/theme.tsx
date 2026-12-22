import { createContext, useContext, useEffect, useMemo, useState, type CSSProperties } from "react";
import type { CampKind, GameConfig, PawnConfig, ThemeColors, ThemeMode } from "../shared/types";
import { IMAGE_URL } from "../shared/config";
import { pawnsOf } from "../shared/pawns";
import { DECK, PLAIN_FIGURE } from "../shared/figures";
import { makeT } from "../shared/texts";
import { setThemeSounds } from "./sound";

// Thème neutre, utilisé quand la configuration n'en fournit pas.
const DEFAULT_COLORS: ThemeColors = {
  background: "#14171f",
  surface: "#1d222d",
  surfaceHigh: "#283040",
  border: "#3b4456",
  text: "#eef1f6",
  textMuted: "#a7b0bf",
  onColor: "#14110d",
  primary: "#eef1f6",
  onPrimary: "#14110d",
  accent: "#f59e42",
  damage: "#ef5b4b",
  heal: "#4fc48e",
  board: "#3a3f4d",
  boardWing: "#4b5263",
  boardRoom: "#232834",
  boardLabel: "#f2f4f8",
  veil: "rgba(8,10,14,0.72)",
  pieceShadow: "0 4px 0 rgba(0,0,0,0.45)",
  modalShadow: "0 24px 60px rgba(0,0,0,0.55)",
};
const DEFAULT_CAMPS: Record<CampKind, string> = { hero: "#f2b134", villain: "#4a9be0", neutral: "#8fbf5a" };
const DEFAULT_DECKS = ["#e0a43c", "#e5533d", "#cc6b8f", "#93a4bb", "#6cc0c9", "#b48ee0"];
const DEFAULT_PAWN_COLORS = ["#ff8a70", "#4fd1b5", "#efe36b", "#b3a5f5", "#f5a3cf", "#d9b98c", "#f3ede3", "#7f8a99", "#7ed957", "#c084fc"];

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
const safeUrl = (u?: string) => (u && IMAGE_URL.test(u) ? u : undefined);

/** SVG en ligne transformé en adresse d'image, `currentColor` remplacé par la couleur donnée. */
const svgUri = (svg: string, color: string) => {
  const markup = svg.includes("xmlns") ? svg : svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  return `data:image/svg+xml;utf8,${encodeURIComponent(markup.replace(/currentColor/g, color))}`;
};
const isSvg = (s: string) => s.trimStart().startsWith("<svg");

/** Un pion prêt à afficher, dans le mode de couleurs actuel. */
export interface PawnLook extends PawnConfig {
  color: string;
  /** Adresse de l'image de la figurine. */
  art: string;
  /** Image de la figurine en marche, si elle en a une. */
  walkArt?: string;
  /** Image d'un geste, rejouée depuis le début à chaque nouvelle `key`. */
  gesture: (kind: "attack" | "draw", key: number, deckColor?: string) => string | undefined;
  /** Le thème ne donne qu'une silhouette : la figurine neutre la porte sur le ventre. */
  plain: boolean;
}

const lookOf = (p: PawnConfig, color: string): PawnLook => {
  const image = (ref?: string) => ref && (isSvg(ref) ? svgUri(ref.trim(), color) : safeUrl(ref));
  const own = image(p.figure);
  const art = own || svgUri(PLAIN_FIGURE.figure, color);
  // La silhouette d'un thème reste posée sur la figurine neutre : elle sautille, sans marche dessinée.
  const gesture = (kind: "attack" | "draw", key: number, deckColor = color) => {
    const ref = p[kind];
    // Le commentaire rend chaque adresse unique : sans lui, le navigateur ne relancerait pas l'animation.
    return own && ref ? image(`${ref.replaceAll(DECK, deckColor)}<!--${key}-->`) : undefined;
  };
  return { ...p, color, art, walkArt: own ? image(p.walk) : undefined, gesture, plain: !own };
};

export interface Theme {
  t: ReturnType<typeof makeT>;
  mode: ThemeMode;
  modes: ThemeMode[];
  setMode: (id: string) => void;
  campColor: (k: CampKind) => string;
  deckColor: (deckId: string) => string;
  /** Pions proposés, avec leur couleur dans le mode actuel. */
  pawns: PawnLook[];
  /** Le pion d'un joueur (le premier si l'id est inconnu). */
  pawn: (pawnId: string) => PawnLook;
  icon: (kind: "camps" | "decks" | "actions", id: string) => string | undefined;
  logo?: string;
}

const Ctx = createContext<Theme | null>(null);
export const useTheme = () => useContext(Ctx)!;

export function ThemeProvider({ config, children }: { config: GameConfig | null; children: React.ReactNode }) {
  const th = config?.theme;
  const modes = th?.modes?.length ? th.modes : [{ id: "defaut", name: "Défaut" }];
  const [modeId, setModeId] = useState(() => localStorage.getItem("themeMode") ?? "");
  const mode = modes.find((m) => m.id === modeId) ?? modes[0];

  // Variables CSS sur <html>.
  useEffect(() => {
    const root = document.documentElement.style;
    const colors = { ...DEFAULT_COLORS, ...mode.colors };
    for (const [k, v] of Object.entries(colors)) root.setProperty(`--${kebab(k)}`, String(v));
    root.setProperty("--font-title", th?.fonts?.title ?? `Georgia, "Times New Roman", serif`);
    root.setProperty("--font-text", th?.fonts?.text ?? `system-ui, -apple-system, "Segoe UI", sans-serif`);
    root.setProperty("--radius-s", th?.radius?.s ?? "6px");
    root.setProperty("--radius-m", th?.radius?.m ?? "12px");
    root.setProperty("--radius-l", th?.radius?.l ?? "20px");
    const bg = safeUrl(th?.backgroundImage);
    root.setProperty("--bg-image", bg ? `url("${bg.replace(/"/g, "%22")}")` : "none");
    for (const k of ["hero", "villain", "neutral"] as CampKind[])
      root.setProperty(`--camp-${k}`, mode.camps?.[k] ?? DEFAULT_CAMPS[k]);
  }, [mode, th]);

  useEffect(() => setThemeSounds(th?.sounds), [th?.sounds]);

  // Polices externes.
  useEffect(() => {
    const href = th?.fonts?.stylesheet;
    if (!href || !href.startsWith("https://")) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
    return () => link.remove();
  }, [th?.fonts?.stylesheet]);

  const value = useMemo<Theme>(() => {
    const deckIds = config?.decks.map((d) => d.id) ?? [];
    const pawns = pawnsOf(config ?? {}).map((x, i) => lookOf(x, mode.pawns?.[i] ?? DEFAULT_PAWN_COLORS[i % DEFAULT_PAWN_COLORS.length]));
    return {
      t: makeT(th?.texts),
      mode,
      modes,
      setMode: (id) => {
        localStorage.setItem("themeMode", id);
        setModeId(id);
      },
      campColor: (k) => mode.camps?.[k] ?? DEFAULT_CAMPS[k],
      deckColor: (id) => mode.decks?.[id] ?? DEFAULT_DECKS[Math.max(0, deckIds.indexOf(id)) % DEFAULT_DECKS.length],
      pawns,
      pawn: (id) => pawns.find((x) => x.id === id) ?? pawns[0],
      icon: (kind, id) => (th?.icons?.[kind] as Record<string, string> | undefined)?.[id] ?? DEFAULT_ICONS[kind]?.[id],
      logo: th?.logo,
    };
  }, [config, th, mode, modes]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const svg = (inner: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

// Pictos génériques (actions communes à tous les thèmes).
const DEFAULT_ICONS: Record<string, Record<string, string>> = {
  actions: {
    roll: svg('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 8h.01M16 16h.01M12 12h.01M16 8h.01M8 16h.01" stroke-width="3"/>'),
    secret: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    hp: svg('<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>'),
    attack: svg('<path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/>'),
    reveal: svg('<path d="M12 3v3M5.6 5.6l2.1 2.1M3 12h3M18.4 5.6l-2.1 2.1M21 12h-3"/><circle cx="12" cy="15" r="5"/>'),
    room: svg('<path d="M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17M3 21h18M15 12h.01"/>'),
  },
};

/** Affiche un picto : SVG en ligne (masque à la couleur du texte) ou image https/data. */
export function Icon({ src, size = 20, style }: { src?: string; size?: number; style?: CSSProperties }) {
  if (!src) return null;
  const s = src.trim();
  if (isSvg(s)) {
    const url = `url("${svgUri(s, "black")}")`;
    return (
      <span
        aria-hidden
        className="icon"
        style={{ width: size, height: size, WebkitMaskImage: url, maskImage: url, ...style }}
      />
    );
  }
  const url = safeUrl(s);
  return url ? <img aria-hidden className="icon-img" src={url} width={size} height={size} style={style} /> : null;
}

export { safeUrl };
