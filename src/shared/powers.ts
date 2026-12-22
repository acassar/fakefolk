/*
 * Les briques de pouvoirs et de cartes. Un pouvoir ou une carte est décrit dans le fichier du thème : quand il
 * agit, qui il vise et ce qu'il fait. Le moteur ne connaît aucun personnage ni aucune carte : une mécanique
 * nouvelle s'ajoute ici comme une brique générale, réutilisable par tous.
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

/**
 * Qui subit un effet. `self` : le porteur du pouvoir ou de la carte ; `target` : le joueur choisi ;
 * `attacker` : celui qui vient d'attaquer ; `drawer` : celui qui vient de piocher ; `room` : tout le monde
 * dans la pièce du porteur ; `roomOthers` : les mêmes sans lui ; `wingOthers` : les autres de son aile.
 */
export const WHO = ["self", "target", "attacker", "drawer", "room", "roomOthers", "wingOthers"] as const;
export type Who = (typeof WHO)[number];

export type CampCondition = CampKind | `not-${CampKind}`;

export type Effect = {
  /** Phrase du journal à la place de celle par défaut : `{name}` (qui subit, ou qui se fait voler), `{self}`, `{amount}`, `{roll}`, `{card}`. */
  log?: string;
} & (
  /** `"full"` : retour aux PV max. */
  | { type: "heal"; who: Who; amount: Amount | "full" }
  | { type: "damage"; who: Who; amount: Amount }
  /** Le porteur découvre en secret le camp du joueur visé. */
  | { type: "peekCamp"; who: Who }
  /** La prochaine attaque de ce tour fait `bonus` dégâts de plus, puis les multiplie par `factor`. */
  | { type: "boostAttack"; who: Who; factor?: Amount; bonus?: Amount }
  /** Le porteur prend au hasard un objet au joueur visé ; `else` s'il n'en a pas. */
  | { type: "stealItem"; who: Who; else?: Effect[] }
  /** Le joueur visé est attiré dans la pièce du porteur. */
  | { type: "pull"; who: Who }
  /** Un d6 : `then` s'il tombe sur une face de `on`, sinon `else`. */
  | { type: "roll"; on: number[]; then: Effect[]; else?: Effect[] }
  /** Selon le camp du joueur visé. */
  | { type: "ifCamp"; who: Who; camp: CampCondition; then: Effect[]; else?: Effect[] }
  /** Une carte de la pioche `deck` est donnée au joueur visé, qui la subit. */
  | { type: "dealCard"; who: Who; deck: string }
  /** Pioche une carte de plus dans la même pioche ; avec `offer`, la donner à quelqu'un ou la détruire. */
  | { type: "drawExtra"; offer?: boolean }
  /** La carte qui vient d'être piochée est détruite sans effet. */
  | { type: "discardCard" }
  /** La carte qui vient d'être piochée passe au joueur visé, qui la subit à la place. */
  | { type: "giveCard"; who: Who }
);

/** Qui le joueur peut choisir. */
export const TARGETS = ["other", "otherWithItems", "room", "wing"] as const;
export type TargetKind = (typeof TARGETS)[number];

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
      /** Le joueur choisit un joueur, que les effets désignent par `target`. */
      target?: TargetKind;
      do: Effect[];
    }
  | ({
      /** Réaction automatique, ou proposée au joueur avec `optional`. */
      optional?: boolean;
      uses?: Amount;
      target?: TargetKind;
      do: Effect[];
    } & (
      /** Après avoir survécu à une attaque qui a fait des dégâts. */
      | { when: "attacked" }
      /** Quand une carte est piochée (par soi, ou par un autre dans sa pièce), avant qu'elle agisse. */
      | { when: "draw"; deck?: string; tag?: string; whose?: "self" | "roomOthers" }
    ))
);

export type ActivePower = Extract<PowerConfig, { when: "turn" | "insteadOfMove" }>;
export type TriggeredPower = Extract<PowerConfig, { when: "attacked" | "draw" }>;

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

/** Tous les effets d'une liste, branches comprises. */
export function allEffects(effects: Effect[] = []): Effect[] {
  return effects.flatMap((e) => [
    e,
    ...allEffects("then" in e ? e.then : []),
    ...allEffects("else" in e ? e.else : []),
  ]);
}

/** Ces effets font-ils surtout du bien à la cible choisie ? (pour les bots) */
export function helpsTarget(effects: Effect[]) {
  const onTarget = allEffects(effects).filter((e) => "who" in e && e.who === "target");
  return onTarget.length > 0 && onTarget.every((e) => e.type === "heal");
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
const nonZeroInt = (v: unknown) => Number.isInteger(v) && v !== 0;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const quoted = (list: readonly string[]) => list.map((w) => `"${w}"`).join(", ");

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

const GROUPS: Who[] = ["room", "roomOthers", "wingOthers"];

/** Ce que le contexte d'une liste d'effets permet de désigner. */
export interface EffectScope {
  who: Who[];
  /** La liste agit sur une carte qui vient d'être piochée. */
  drawn: boolean;
  decks: string[];
  /** Comment la cible est choisie. */
  target?: unknown;
  /** La liste peut agir pendant le tour du porteur, avant son attaque. */
  canBoost: boolean;
}

/** Ce que chaque effet demande, en plus de `who`. Oublier un effet ici est une erreur de compilation. */
const EFFECTS: Record<Effect["type"], { who: boolean; amounts?: string[]; drawn?: boolean }> = {
  heal: { who: true, amounts: ["amount"] },
  damage: { who: true, amounts: ["amount"] },
  peekCamp: { who: true },
  boostAttack: { who: true },
  stealItem: { who: true },
  pull: { who: true },
  roll: { who: false },
  ifCamp: { who: true },
  dealCard: { who: true },
  drawExtra: { who: false, drawn: true },
  discardCard: { who: false, drawn: true },
  giveCard: { who: true, drawn: true },
};

function effectErrors(where: string, e: unknown, scope: EffectScope): string[] {
  if (!isObject(e) || !Object.hasOwn(EFFECTS, String(e.type))) return [`${where} : effet inconnu.`];
  const type = e.type as Effect["type"];
  const spec = EFFECTS[type];
  const full = type === "heal" && e.amount === "full";
  const errors = full ? [] : (spec.amounts ?? []).flatMap((k) => amountErrors(where, k, e[k]));
  // `ifCamp` juge un joueur à la fois : sa branche ne saurait pas lequel d'un groupe a été retenu.
  const allowed = type === "ifCamp" ? scope.who.filter((w) => !GROUPS.includes(w)) : scope.who;
  if (spec.who && !allowed.includes(e.who as Who)) errors.push(`${where} : « who » doit valoir ${quoted(allowed)}.`);
  if (spec.drawn && !scope.drawn) errors.push(`${where} : « ${type} » n'a de sens que sur une carte qui vient d'être piochée.`);
  if (e.log !== undefined && typeof e.log !== "string") errors.push(`${where} : « log » doit être un texte.`);
  if (type === "boostAttack") {
    if (e.who !== "self") errors.push(`${where} : « boostAttack » demande « who » : "self".`);
    else if (!scope.canBoost) errors.push(`${where} : « boostAttack » ne sert que pendant le tour de son porteur.`);
    const set = ["factor", "bonus"].filter((k) => e[k] !== undefined);
    if (!set.length) errors.push(`${where} : « boostAttack » demande « factor » ou « bonus ».`);
    errors.push(...set.flatMap((k) => amountErrors(where, k, e[k])));
  }
  if (type === "stealItem" && e.who === "target" && scope.target !== "otherWithItems" && e.else === undefined)
    errors.push(`${where} : « stealItem » sur la cible demande « target » : "otherWithItems", ou un « else ».`);
  if (type === "roll" && !(Array.isArray(e.on) && e.on.length && e.on.every((n) => posInt(n) && (n as number) <= 6)))
    errors.push(`${where} : « on » doit lister des faces de 1 à 6.`);
  if (type === "ifCamp" && !/^(not-)?(hero|villain|neutral)$/.test(String(e.camp))) errors.push(`${where} : « camp » invalide.`);
  if (type === "dealCard" && !scope.decks.includes(String(e.deck))) errors.push(`${where} : pioche « ${String(e.deck)} » inconnue.`);
  if (type === "roll" || type === "ifCamp") errors.push(...effectListErrors(where, e.then, scope));
  if (e.else !== undefined) errors.push(...effectListErrors(where, e.else, scope));
  return errors;
}

export function effectListErrors(where: string, effects: unknown, scope: EffectScope): string[] {
  if (!Array.isArray(effects) || !effects.length) return [`${where} : il faut au moins un effet dans la liste.`];
  return effects.flatMap((e) => effectErrors(where, e, scope));
}

const WHEN = ["passive", "turn", "insteadOfMove", "attacked", "draw"];

export function powerErrors(where: string, raw: unknown, decks: string[] = []): string[] {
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
  if (!WHEN.includes(String(raw.when))) return [`${at} : « when » doit valoir ${quoted(WHEN)}.`];
  const errors: string[] = [];
  const scope: EffectScope = { who: ["self", "room", "roomOthers", "wingOthers"], drawn: false, decks, target: raw.target, canBoost: false };
  scope.canBoost = raw.when === "turn" || (raw.when === "draw" && raw.whose !== "roomOthers");
  if (raw.uses !== undefined) errors.push(...amountErrors(at, "uses", raw.uses));
  if (raw.optional !== undefined && typeof raw.optional !== "boolean") errors.push(`${at} : « optional » doit valoir true ou false.`);
  if (raw.target !== undefined) {
    if ((TARGETS as readonly string[]).includes(String(raw.target))) scope.who.push("target");
    else errors.push(`${at} : « target » doit valoir ${quoted(TARGETS)}.`);
  }
  if (raw.when === "attacked") scope.who.push("attacker");
  if (raw.when === "draw") {
    scope.who.push("drawer");
    scope.drawn = true;
    if (raw.deck !== undefined && !decks.includes(String(raw.deck))) errors.push(`${at} : pioche « ${String(raw.deck)} » inconnue.`);
    if (raw.tag !== undefined && typeof raw.tag !== "string") errors.push(`${at} : « tag » doit être un texte.`);
    if (raw.whose !== undefined && raw.whose !== "self" && raw.whose !== "roomOthers")
      errors.push(`${at} : « whose » doit valoir "self" ou "roomOthers".`);
  }
  return [...errors, ...effectListErrors(at, raw.do, scope)];
}
