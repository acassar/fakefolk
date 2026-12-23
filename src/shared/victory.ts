/*
 * Les briques de victoire. Un camp gagne dès qu'une de ses conditions est vraie ; un objectif est rempli quand
 * toutes les siennes le sont à la fin de la partie. Le moteur ne connaît aucun camp ni aucun personnage.
 */

import { amountErrors, amountFor, isObject, quoted, type Amount, type CampCondition } from "./powers";

/** Une façon de gagner pour un camp : assez de joueurs KO parmi ceux que désigne `camp` (`"all"` : tous). */
export interface CampWin {
  type: "ko";
  camp: CampCondition;
  min: Amount | "all";
}

export const COUNTERS = ["items", "kos", "kosOnOwnTurn", "cardsPlayed", "cardsGiven", "marks", "kept", "lies", "heals"] as const;
export type Counter = (typeof COUNTERS)[number];

/** Restreint les compteurs de cartes à certaines pioches ou à une étiquette. */
export interface CardFilter {
  decks?: string[];
  tag?: string;
  /** Pour `marks` : le nom de la marque. */
  mark?: string;
}

export type Condition =
  /** Debout, KO, premier KO de la partie, ou jamais révélé. */
  | { type: "alive" | "ko" | "firstKo" | "hidden" }
  | { type: "hp"; max: Amount }
  /** La mise secrète du joueur : elle gagne la partie (`instead` : il prend sa place), ou elle est KO. */
  | { type: "pickedWins"; instead?: boolean }
  | { type: "pickedKo" }
  /** Au moins une de ces conditions. */
  | { type: "any"; of: Condition[] }
  | ({ type: "count"; what: Counter; min?: Amount; max?: number } & CardFilter);

/** Ce que la partie sait d'un joueur au moment de juger son objectif. */
export interface Facts {
  alive: boolean;
  firstKo: boolean;
  hidden: boolean;
  hp: number;
  /** Le joueur sur qui il a misé. */
  picked: { won: boolean; ko: boolean } | null;
  count(what: Counter, filter: CardFilter): number;
}

export function meets(c: Condition, f: Facts, players: number): boolean {
  switch (c.type) {
    case "alive": return f.alive;
    case "ko": return !f.alive;
    case "firstKo": return f.firstKo;
    case "hidden": return f.hidden;
    case "hp": return f.hp <= amountFor(c.max, players);
    case "pickedWins": return !!f.picked?.won;
    case "pickedKo": return !!f.picked?.ko;
    case "any": return c.of.some((x) => meets(x, f, players));
    case "count": {
      const n = f.count(c.what, c);
      return (c.min === undefined || n >= amountFor(c.min, players)) && (c.max === undefined || n <= c.max);
    }
  }
}

/** Le camp a-t-il atteint une de ses conditions ? `isKo` liste, pour chaque joueur désigné, s'il est KO. */
export function campWins(wins: CampWin[], isKo: (camp: CampCondition) => boolean[], players: number): boolean {
  return wins.some((w) => {
    const list = isKo(w.camp);
    const ko = list.filter(Boolean).length;
    return w.min === "all" ? list.length > 0 && ko === list.length : ko >= amountFor(w.min, players);
  });
}

// ---------------------------------------------------------------- vérification

const CONDITIONS = ["alive", "ko", "firstKo", "hidden", "hp", "count", "pickedWins", "pickedKo", "any"];

/** Toutes les conditions d'une liste, celles des « any » comprises. */
export function allConditions(list: Condition[]): Condition[] {
  return list.flatMap((c) => (c.type === "any" ? [c, ...allConditions(c.of)] : [c]));
}

export function campWinErrors(where: string, wins: unknown): string[] {
  if (!Array.isArray(wins) || !wins.length) return [`${where} : « win » doit lister au moins une façon de gagner.`];
  return wins.flatMap((w) => {
    if (!isObject(w) || w.type !== "ko") return [`${where} : chaque façon de gagner a « type » : "ko".`];
    const errors = w.min === "all" ? [] : amountErrors(where, "min", w.min);
    if (!/^(not-)?(hero|villain|neutral)$/.test(String(w.camp))) errors.push(`${where} : « camp » invalide.`);
    return errors;
  });
}

export function conditionErrors(where: string, all: unknown, decks: string[]): string[] {
  if (!Array.isArray(all) || !all.length) return [`${where} : « all » doit lister au moins une condition.`];
  return all.flatMap((c) => {
    if (!isObject(c) || !CONDITIONS.includes(String(c.type))) return [`${where} : condition inconnue.`];
    if (c.type === "hp") return amountErrors(where, "max", c.max);
    if (c.type === "any") return conditionErrors(where, c.of, decks);
    if (c.type !== "count") return [];
    const errors: string[] = [];
    if (!(COUNTERS as readonly string[]).includes(String(c.what))) errors.push(`${where} : « what » doit valoir ${quoted(COUNTERS)}.`);
    if (c.min === undefined && c.max === undefined) errors.push(`${where} : un compteur demande « min » ou « max ».`);
    if (c.min !== undefined) errors.push(...amountErrors(where, "min", c.min));
    if (c.max !== undefined && !(Number.isInteger(c.max) && (c.max as number) >= 0)) errors.push(`${where} : « max » doit être un entier positif ou nul.`);
    if (c.decks !== undefined && !(Array.isArray(c.decks) && c.decks.every((d) => decks.includes(String(d)))))
      errors.push(`${where} : « decks » doit lister des pioches qui existent.`);
    if (c.what === "marks" && typeof c.mark !== "string") errors.push(`${where} : « marks » demande un « mark ».`);
    if (c.tag !== undefined && typeof c.tag !== "string") errors.push(`${where} : « tag » doit être un texte.`);
    return errors;
  });
}
