/*
 * Les briques de pouvoirs. Un pouvoir est décrit dans le fichier du thème : quand il agit, qui il vise et
 * ce qu'il fait. Le moteur ne connaît aucun personnage : une mécanique nouvelle s'ajoute ici comme une
 * brique générale, réutilisable par tous.
 */

import type { CampKind } from "./types";

/** Un nombre, qui peut dépendre de la taille de la table : `{ "4-5": 1, "6+": 2 }`. */
export type Amount = number | Record<string, number>;

/** Modificateurs de règle, apportés en permanence par un pouvoir passif ou par un objet. */
export interface Mods {
  /** Dégâts en plus par attaque qui touche. */
  attackBonus?: Amount;
  /** Dégâts en moins par attaque subie. */
  defense?: Amount;
  /** PV max en plus, et soin immédiat du même montant (objets seulement : un personnage a ses PV). */
  maxHp?: Amount;
  /** PV en plus à chaque soin venant d'une carte. */
  cardHealBonus?: Amount;
  /** Nombre d'objets pris à un joueur qu'on met KO (1 par défaut). */
  lootCount?: Amount;
  /** Une attaque à 0 inflige quand même 1. */
  missToOne?: boolean;
  /** Une attaque à 0 est relancée une fois. */
  rerollMiss?: boolean;
  /** Sur un 7 au déplacement, la pièce est tirée au hasard au lieu d'être choisie. */
  randomOnSeven?: boolean;
  /** Joue en dernier dans le tour de table. */
  playsLast?: boolean;
  /** Ne peut pas être attaqué tant qu'il n'a pas joué. */
  untargetableBeforeFirstTurn?: boolean;
}

const NUMBER_MODS = ["attackBonus", "defense", "maxHp", "cardHealBonus", "lootCount"] as const;
const FLAG_MODS = ["missToOne", "rerollMiss", "randomOnSeven", "playsLast", "untargetableBeforeFirstTurn"] as const;

export type ResolvedMods = Record<(typeof NUMBER_MODS)[number], number> & Record<(typeof FLAG_MODS)[number], boolean>;

/** Qui subit un effet : le porteur du pouvoir, la cible choisie, ou celui qui vient de l'attaquer. */
export type Who = "self" | "target" | "attacker";

export type Effect =
  /** `"full"` : retour aux PV max. */
  | { type: "heal"; who: Who; amount: Amount | "full" }
  | { type: "damage"; who: Who; amount: Amount }
  /** Le porteur découvre en secret le camp du joueur visé. */
  | { type: "peekCamp"; who: Who }
  /** La prochaine attaque du porteur, ce tour-ci, voit ses dégâts multipliés. */
  | { type: "boostAttack"; who: Who; factor: Amount }
  /** Le porteur prend au hasard un objet au joueur visé. */
  | { type: "stealItem"; who: Who };

/** Qui le joueur peut viser : n'importe quel autre joueur debout, ou seulement ceux qui ont un objet. */
export type TargetKind = "other" | "otherWithItems";

export type PowerConfig = {
  name: string;
  text: string;
  /** Phrase du journal quand le pouvoir agit (`{name}` : son porteur, `{target}` : la cible ou l'attaquant). */
  log?: string;
  /** Réservé à ce camp ; absent : le personnage l'a quel que soit son camp. */
  camp?: CampKind;
} & (
  | { when: "passive"; mods: Mods }
  | {
      /** Au plus une fois par tour. `turn` : bouton pendant son tour. `insteadOfMove` : à la place du déplacement, et le tour se termine. */
      when: "turn" | "insteadOfMove";
      /** Nombre d'utilisations par partie ; sans limite si absent. */
      uses?: Amount;
      /** Le joueur choisit un autre joueur, que les effets désignent par `target`. */
      target?: TargetKind;
      do: Effect[];
    }
  /** Après avoir survécu à une attaque qui a fait des dégâts. */
  | { when: "attacked"; do: Effect[] }
);

export type ActivePower = Extract<PowerConfig, { when: "turn" | "insteadOfMove" }>;

/** Un bouton de pouvoir que le joueur peut utiliser maintenant. */
export interface PowerOffer {
  /** Position du pouvoir dans la liste du personnage. */
  index: number;
  /** Cibles possibles, ou null si le pouvoir ne demande pas de cible. */
  targets: string[] | null;
}

/** Les pouvoirs qu'a un personnage dans un camp (seulement les communs si le camp est inconnu). */
export function powersOf(character: { powers: PowerConfig[] } | undefined, camp: CampKind | null): PowerConfig[] {
  return character?.powers.filter((p) => !p.camp || p.camp === camp) ?? [];
}

const RANGE = /^(\d+)(?:-(\d+)|\+)?$/;

/** La valeur d'un nombre pour une table de `players` joueurs (0 si aucune tranche ne correspond). */
export function amountFor(amount: Amount | undefined, players: number): number {
  if (amount === undefined) return 0;
  if (typeof amount === "number") return amount;
  for (const [range, value] of Object.entries(amount)) {
    const [, from, to] = RANGE.exec(range) ?? [];
    const max = range.endsWith("+") ? Infinity : Number(to ?? from);
    if (players >= Number(from) && players <= max) return value;
  }
  return 0;
}

const NO_MODS = Object.fromEntries([...NUMBER_MODS.map((k) => [k, 0]), ...FLAG_MODS.map((k) => [k, false])]) as ResolvedMods;

/** Additionne des modificateurs (le butin ne s'additionne pas : on garde le plus grand). */
export function combineMods(list: Mods[], players: number): ResolvedMods {
  const out = { ...NO_MODS };
  // Appelé très souvent (chaque vue, pour chaque joueur) : on ne parcourt que ce que chaque entrée déclare.
  for (const m of list) {
    for (const key in m) {
      const k = key as keyof Mods;
      if (k === "lootCount") out[k] = Math.max(out[k], amountFor(m[k], players));
      else if (k === "attackBonus" || k === "defense" || k === "maxHp" || k === "cardHealBonus") out[k] += amountFor(m[k], players);
      else out[k] ||= !!m[k];
    }
  }
  return out;
}

// ---------------------------------------------------------------- vérification

const posInt = (v: unknown) => Number.isInteger(v) && (v as number) > 0;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const nonZeroInt = (v: unknown) => Number.isInteger(v) && v !== 0;

/** Seuls les bonus au combat peuvent être des malus (objet maudit, défaut d'un personnage). */
const SIGNED = new Set(["attackBonus", "defense"]);

/** Un entier, ou un par tranche couvrant toutes les tailles de table. */
function amountErrors(where: string, key: string, v: unknown): string[] {
  const [valid, kind] = SIGNED.has(key) ? [nonZeroInt, "non nul"] : [posInt, "positif"];
  if (valid(v)) return [];
  const bad = [`${where} : « ${key} » doit être un entier ${kind}, ou un par tranche ({ "4-5": 1, "6+": 2 }).`];
  if (!isObject(v) || !Object.entries(v).every(([range, n]) => RANGE.test(range) && valid(n))) return bad;
  for (let players = 4; players <= 10; players++)
    if (!amountFor(v as Record<string, number>, players)) return [`${where} : « ${key} » ne dit rien pour ${players} joueurs.`];
  return [];
}

export function modsErrors(where: string, mods: unknown): string[] {
  if (!isObject(mods)) return [`${where} : « mods » manquant.`];
  return Object.entries(mods).flatMap(([k, v]) => {
    if ((NUMBER_MODS as readonly string[]).includes(k)) return amountErrors(where, k, v);
    if ((FLAG_MODS as readonly string[]).includes(k))
      return typeof v === "boolean" ? [] : [`${where} : « ${k} » doit valoir true ou false.`];
    return [`${where} : modificateur « ${k} » inconnu.`];
  });
}

/** Les champs de chaque effet, en plus de `who`. Oublier un effet ici est une erreur de compilation. */
const EFFECT_AMOUNTS: Record<Effect["type"], string[]> = {
  heal: ["amount"], damage: ["amount"], peekCamp: [], boostAttack: ["factor"], stealItem: [],
};

function effectErrors(where: string, e: unknown, who: string[]): string[] {
  if (!isObject(e) || !Object.hasOwn(EFFECT_AMOUNTS, String(e.type))) return [`${where} : effet inconnu.`];
  const full = e.type === "heal" && e.amount === "full";
  const errors = full ? [] : EFFECT_AMOUNTS[e.type as Effect["type"]].flatMap((k) => amountErrors(where, k, e[k]));
  if (!who.includes(String(e.who))) errors.push(`${where} : « who » doit valoir ${who.map((w) => `"${w}"`).join(" ou ")}.`);
  return errors;
}

export function powerErrors(where: string, raw: unknown): string[] {
  if (!isObject(raw) || typeof raw.name !== "string" || !raw.name || typeof raw.text !== "string")
    return [`${where} : chaque pouvoir a un « name » et un « text ».`];
  const at = `${where}, pouvoir « ${raw.name} »`;
  if (raw.log !== undefined && typeof raw.log !== "string") return [`${at} : « log » doit être un texte.`];
  if (raw.camp !== undefined && !["hero", "villain", "neutral"].includes(String(raw.camp)))
    return [`${at} : « camp » doit valoir "hero", "villain" ou "neutral".`];
  if (raw.when === "passive") {
    const errors = modsErrors(at, raw.mods);
    if (isObject(raw.mods) && raw.mods.maxHp !== undefined) errors.push(`${at} : « maxHp » est réservé aux objets.`);
    return errors;
  }
  if (raw.when !== "turn" && raw.when !== "insteadOfMove" && raw.when !== "attacked")
    return [`${at} : « when » doit valoir "passive", "turn", "insteadOfMove" ou "attacked".`];
  const errors: string[] = [];
  const who = ["self"];
  if (raw.when === "attacked") who.push("attacker");
  else {
    if (raw.uses !== undefined) errors.push(...amountErrors(at, "uses", raw.uses));
    if (raw.target === "other" || raw.target === "otherWithItems") who.push("target");
    else if (raw.target !== undefined) errors.push(`${at} : « target » doit valoir "other" ou "otherWithItems".`);
  }
  if (!Array.isArray(raw.do) || !raw.do.length) return [...errors, `${at} : « do » doit lister au moins un effet.`];
  for (const e of raw.do.filter(isObject)) {
    // Un bonus d'attaque ne vaut que pour son tour, et pour celui qui s'en sert.
    if (e.type === "boostAttack" && (raw.when !== "turn" || e.who !== "self"))
      errors.push(`${at} : « boostAttack » demande « when » : "turn" et « who » : "self".`);
    if (e.type === "stealItem" && !(e.who === "attacker" || (e.who === "target" && raw.target === "otherWithItems")))
      errors.push(`${at} : « stealItem » vise "attacker", ou "target" avec « target » : "otherWithItems".`);
  }
  return [...errors, ...raw.do.flatMap((e) => effectErrors(at, e, who))];
}
