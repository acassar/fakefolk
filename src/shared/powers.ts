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
  /** PV en plus à chaque soin, d'où qu'il vienne. */
  healBonus?: Amount;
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
  /** Attaque avec le d4 seul : de 1 à 4, sans jamais rater. */
  d4Attack?: boolean;
  /** Peut aussi attaquer dans une aile voisine. */
  longReach?: boolean;
  /** Une attaque qui touche blesse aussi les autres joueurs de la pièce de la cible. */
  splash?: Amount;
  /** PV rendus au début de chacun de ses tours. */
  regen?: Amount;
  /** PV rendus par attaque qui touche. */
  leech?: Amount;
  /** Dégâts subis par celui dont l'attaque le touche. */
  thorns?: Amount;
  /** Quand une carte secrète juge son camp, il choisit celui auquel elle a affaire : il peut mentir. */
  chooseCamp?: boolean;
}

const NUMBER_MODS = ["attackBonus", "defense", "maxHp", "healBonus", "cardHealBonus", "lootCount", "splash", "regen", "leech", "thorns"] as const;
const FLAG_MODS = ["missToOne", "rerollMiss", "randomOnSeven", "playsLast", "untargetableBeforeFirstTurn", "d4Attack", "chooseCamp", "longReach"] as const;

type NumberMod = (typeof NUMBER_MODS)[number];
export type ResolvedMods = Record<NumberMod, number> & Record<(typeof FLAG_MODS)[number], boolean>;

/**
 * Qui subit un effet. `self` : le porteur du pouvoir ou de la carte ; `target` : le joueur choisi ;
 * `attacker` : celui qui vient d'attaquer ; `drawer` : celui qui vient de piocher ; `room` : tout le monde
 * dans la pièce du porteur ; `roomOthers` : les mêmes sans lui ; `wingOthers` : les autres de son aile ;
 * `victim` : celui qui subit les dégâts auxquels on réagit ; `others` : tous les joueurs sauf le porteur ;
 * `targetRoom` : tout le monde dans la pièce du joueur choisi, lui compris.
 */
export const WHO = ["self", "target", "attacker", "drawer", "victim", "room", "roomOthers", "wingOthers", "others", "targetRoom"] as const;
export type Who = (typeof WHO)[number];

export type CampCondition = CampKind | `not-${CampKind}`;

export type Effect = {
  /** Phrase du journal à la place de celle par défaut : `{name}` (qui subit, ou qui se fait voler), `{self}`, `{amount}`, `{roll}`, `{card}`. */
  log?: string;
} & (
  /** `"full"` : retour aux PV max. `"same"` : autant que les dégâts auxquels on réagit. */
  /** `"roll"` : la face du dernier dé lancé par `roll`. */
  | { type: "heal"; who: Who; amount: Amount | "full" | "same" | "roll" }
  | { type: "damage"; who: Who; amount: Amount | "same" | "roll" }
  /** Les blessures du joueur deviennent égales à `amount` (blesse ou soigne). */
  | { type: "setDamage"; who: Who; amount: Amount | "roll" }
  /** Le porteur va dans la pièce de son choix au lieu de lancer les dés. */
  | { type: "chooseRoom" }
  /** À ce tour, le porteur peut aussi attaquer dans une aile voisine. */
  | { type: "reach" }
  /** Le porteur rejouera un tour complet juste après le sien. */
  | { type: "extraTurn" }
  /** Le joueur est révélé de force (le porteur sans `who`). */
  | { type: "reveal"; who?: Who }
  /** Le joueur ne peut plus être attaqué jusqu'à son prochain tour. */
  | { type: "shield"; who: Who }
  /** Selon que le joueur est blessé, ou révélé. */
  | { type: "ifState"; who: Who; is: PlayerState; then: Effect[]; else?: Effect[] }
  /** Note quelque chose sur le porteur, qu'un objectif pourra compter. */
  | { type: "mark"; name: string }
  /** Le porteur mise (ou change sa mise) sur le joueur visé, en secret. */
  | { type: "designate"; who: Who }
  /** Annonce à toute la table le camp d'un joueur ; avec `lie`, le porteur choisit ce qu'il annonce. */
  | { type: "announceCamp"; who: Who; lie?: boolean }
  /** Le porteur prend les pouvoirs qu'a ce joueur (à la place de ceux copiés avant). */
  | { type: "copyPowers"; who: Who }
  /** Avant qu'un voisin encaisse : le porteur prend une partie des dégâts à sa place. */
  | { type: "takeOver"; amount: Amount | "same" }
  /** Avant des dégâts qui mettraient le porteur KO : il reste à `hp` PV. */
  | { type: "endure"; hp: Amount }
  /** Avant d'encaisser une attaque : l'attaquant relance ses dés. */
  | { type: "rerollAttack" }
  /** Le porteur attaque son attaquant, sans compter pour son tour. */
  | { type: "counterAttack" }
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

export const PLAYER_STATES = ["wounded", "revealed"] as const;
export type PlayerState = (typeof PLAYER_STATES)[number];

/** Qui le joueur peut choisir. `near` : un autre, dans son aile ou une aile voisine ; `anyone` : n'importe qui, lui compris. */
export const TARGETS = ["near", "anyone", "other", "otherWithItems", "room", "roomAndSelf", "wing", "revealed"] as const;
export type TargetKind = (typeof TARGETS)[number];

export type PowerConfig = {
  name: string;
  text: string;
  /** Phrase du journal quand le pouvoir agit (`{name}` : son porteur, `{target}` : la cible ou l'attaquant). */
  log?: string;
  /** Réservé à ce camp ; absent : le personnage l'a quel que soit son camp. */
  camp?: CampKind;
  /** Agit même si son porteur ne s'est pas révélé (à réserver à ce qui ne trahit rien, ou qui le révèle). */
  hidden?: boolean;
} & (
  | { when: "passive"; mods: Mods }
  /** En piochant, il regarde `look` cartes et en garde une ; les autres retournent sur la pioche ou à la défausse. */
  | { when: "drawing"; deck?: string; look: Amount; rest: "top" | "discard" }
  | {
      /**
       * Au plus une fois par tour. `turn` : bouton pendant son tour. `insteadOfMove`, `insteadOfAttack` :
       * à la place du déplacement ou de l'attaque, et le tour se termine.
       */
      when: "turn" | "insteadOfMove" | "insteadOfAttack";
      /** Nombre d'utilisations par partie ; sans limite si absent. */
      uses?: Amount;
      /** Le joueur choisit un joueur, que les effets désignent par `target`. */
      target?: TargetKind;
      do: Effect[];
    }
  | ({
      /** `ask` : le joueur décide s'il réagit ; `auto` (par défaut) : la réaction part toute seule. */
      choice?: "ask" | "auto";
      uses?: Amount;
      /** `uses` compte par partie (par défaut) ou entre deux tours du porteur. */
      per?: "game" | "round";
      target?: TargetKind;
      do: Effect[];
    } & (
      /** Quand un joueur tombe KO ; `first` : seulement pour le premier de la partie. */
      | { when: "ko"; whose?: "roomOthers" | "others"; first?: boolean }
      /** Après avoir survécu à une attaque qui a fait des dégâts. */
      | { when: "attacked" }
      /** Après une attaque du porteur qui a fait des dégâts. */
      | { when: "attackHit" }
      /** Avant des dégâts, qu'on peut encore changer ; `lethal` : seulement s'ils mettraient KO. */
      | { when: "beforeHurt"; whose?: "self" | "roomOthers"; lethal?: boolean }
      /** Après des dégâts. */
      | { when: "hurt"; whose?: "self" | "roomOthers" | "others" }
      /** Quand une carte est piochée (par soi, ou par un autre dans sa pièce), avant qu'elle agisse. */
      | { when: "draw"; deck?: string; tag?: string; whose?: "self" | "roomOthers" }
    ))
);

export type ActivePower = Extract<PowerConfig, { when: "turn" | "insteadOfMove" | "insteadOfAttack" }>;
export type TriggeredPower = Exclude<PowerConfig, ActivePower | { when: "passive" | "drawing" }>;
export type When = TriggeredPower["when"];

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
  return Object.entries(amount).find(([range]) => inRange(range, players))?.[1] ?? 0;
}

/** La table de `players` joueurs est-elle dans la tranche « 4 », « 4-5 » ou « 6+ » ? */
export function inRange(range: string, players: number): boolean {
  const [, from, to] = RANGE.exec(range) ?? [];
  const max = range.endsWith("+") ? Infinity : Number(to ?? from);
  return players >= Number(from) && players <= max;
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
      else if ((NUMBER_MODS as readonly string[]).includes(k)) out[k as NumberMod] += amountFor(m[k] as Amount, players);
      else out[k as (typeof FLAG_MODS)[number]] ||= !!m[k];
    }
  }
  return out;
}

// ---------------------------------------------------------------- vérification

const posInt = (v: unknown) => Number.isInteger(v) && (v as number) > 0;
const natural = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
const covers = (ranges: Record<string, number>, players: number) =>
  Object.keys(ranges).some((range) => amountFor({ [range]: 1 }, players) === 1);
const nonZeroInt = (v: unknown) => Number.isInteger(v) && v !== 0;
export const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const quoted = (list: readonly string[]) => list.map((w) => `"${w}"`).join(", ");

/** Seuls les bonus au combat peuvent être des malus (objet maudit, défaut d'un personnage). */
const SIGNED = new Set(["attackBonus", "defense"]);

/** Un entier, ou un par tranche couvrant toutes les tailles de table. */
export function amountErrors(where: string, key: string, v: unknown): string[] {
  // « uses » peut valoir 0 pour certaines tailles de table : le pouvoir n'y existe pas.
  const [valid, kind] = SIGNED.has(key) ? [nonZeroInt, "non nul"] : key === "uses" ? [natural, "positif ou nul"] : [posInt, "positif"];
  if (valid(v)) return [];
  const bad = [`${where} : « ${key} » doit être un entier ${kind}, ou un par tranche ({ "4-5": 1, "6+": 2 }).`];
  if (!isObject(v) || !Object.entries(v).every(([range, n]) => RANGE.test(range) && valid(n))) return bad;
  for (let players = 4; players <= 10; players++)
    if (!covers(v as Record<string, number>, players)) return [`${where} : « ${key} » ne dit rien pour ${players} joueurs.`];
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

const GROUPS: Who[] = ["room", "roomOthers", "wingOthers", "others", "targetRoom"];
/** Les réactions à des dégâts : `"same"` y désigne leur montant. */
const HURTS = ["attacked", "attackHit", "beforeHurt", "hurt"];
/** Les effets qui n'ont de sens que sur un bouton joué avant de bouger ou d'attaquer. */
const AT_TURN: Partial<Record<Effect["type"], string>> = { chooseRoom: "turn", reach: "turn" };
/** Les effets qui ne valent que pour une réaction précise. */
const ONLY: Partial<Record<Effect["type"], { when: string; whose: string }>> = {
  takeOver: { when: "beforeHurt", whose: "roomOthers" },
  endure: { when: "beforeHurt", whose: "self" },
  rerollAttack: { when: "beforeHurt", whose: "self" },
  counterAttack: { when: "attacked", whose: "self" },
};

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
  /** La réaction qui porte la liste, et qui elle surveille. */
  trigger?: { when: unknown; whose: unknown };
  /** Un dé a été lancé : `"roll"` en désigne la face. */
  rolled?: boolean;
}

/** Ce que chaque effet demande, en plus de `who`. Oublier un effet ici est une erreur de compilation. */
const EFFECTS: Record<Effect["type"], { who: boolean; amounts?: string[]; drawn?: boolean }> = {
  heal: { who: true, amounts: ["amount"] },
  damage: { who: true, amounts: ["amount"] },
  peekCamp: { who: true },
  boostAttack: { who: true },
  stealItem: { who: true },
  takeOver: { who: false, amounts: ["amount"] },
  endure: { who: false, amounts: ["hp"] },
  rerollAttack: { who: false },
  counterAttack: { who: false },
  setDamage: { who: true, amounts: ["amount"] },
  chooseRoom: { who: false },
  reach: { who: false },
  extraTurn: { who: false },
  reveal: { who: false },
  shield: { who: true },
  ifState: { who: true },
  mark: { who: false },
  designate: { who: true },
  announceCamp: { who: true },
  copyPowers: { who: true },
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
  const word = (e.amount === "roll" && ["heal", "damage", "setDamage"].includes(type) && !!scope.rolled) ||
    (type === "heal" && e.amount === "full") ||
    (["heal", "damage", "takeOver"].includes(type) && e.amount === "same" && HURTS.includes(String(scope.trigger?.when)));
  const errors = word ? [] : (spec.amounts ?? []).flatMap((k) => amountErrors(where, k, e[k]));
  const only = ONLY[type];
  if (AT_TURN[type] && scope.trigger?.when !== AT_TURN[type]) errors.push(`${where} : « ${type} » demande « when » : "${AT_TURN[type]}".`);
  if (type === "mark" && !(typeof e.name === "string" && e.name)) errors.push(`${where} : « mark » demande un « name ».`);
  if (only && (scope.trigger?.when !== only.when || scope.trigger.whose !== only.whose))
    errors.push(`${where} : « ${type} » demande « when » : "${only.when}" et « whose » : "${only.whose}".`);
  // `ifCamp` juge un joueur à la fois : sa branche ne saurait pas lequel d'un groupe a été retenu.
  const allowed = type === "ifCamp" || type === "ifState" ? scope.who.filter((w) => !GROUPS.includes(w)) : scope.who;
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
  if (type === "reveal" && e.who !== undefined && !scope.who.includes(e.who as Who)) errors.push(`${where} : « who » doit valoir ${quoted(scope.who)}.`);
  if (type === "ifState" && !(PLAYER_STATES as readonly string[]).includes(String(e.is))) errors.push(`${where} : « is » doit valoir ${quoted(PLAYER_STATES)}.`);
  if (type === "ifCamp" && !/^(not-)?(hero|villain|neutral)$/.test(String(e.camp))) errors.push(`${where} : « camp » invalide.`);
  if (type === "dealCard" && !scope.decks.includes(String(e.deck))) errors.push(`${where} : pioche « ${String(e.deck)} » inconnue.`);
  const inner = type === "roll" ? { ...scope, rolled: true } : scope;
  if (type === "roll" || type === "ifCamp" || type === "ifState") errors.push(...effectListErrors(where, e.then, inner));
  if (e.else !== undefined) errors.push(...effectListErrors(where, e.else, inner));
  return errors;
}

export function effectListErrors(where: string, effects: unknown, scope: EffectScope): string[] {
  if (!Array.isArray(effects) || !effects.length) return [`${where} : il faut au moins un effet dans la liste.`];
  return effects.flatMap((e) => effectErrors(where, e, scope));
}

const WHEN = ["passive", "drawing", "turn", "insteadOfMove", "insteadOfAttack", "ko", "attacked", "attackHit", "beforeHurt", "hurt", "draw"];
const WHOSE: Record<string, string[]> = {
  beforeHurt: ["self", "roomOthers"],
  hurt: ["self", "roomOthers", "others"],
  draw: ["self", "roomOthers"],
  ko: ["roomOthers", "others"],
};

export function powerErrors(where: string, raw: unknown, decks: string[] = []): string[] {
  if (!isObject(raw) || typeof raw.name !== "string" || !raw.name || typeof raw.text !== "string")
    return [`${where} : chaque pouvoir a un « name » et un « text ».`];
  const at = `${where}, pouvoir « ${raw.name} »`;
  if (raw.log !== undefined && typeof raw.log !== "string") return [`${at} : « log » doit être un texte.`];
  if (raw.camp !== undefined && !["hero", "villain", "neutral"].includes(String(raw.camp)))
    return [`${at} : « camp » doit valoir "hero", "villain" ou "neutral".`];
  if (raw.hidden !== undefined && typeof raw.hidden !== "boolean") return [`${at} : « hidden » doit valoir true ou false.`];
  if (raw.when === "passive") {
    const errors = modsErrors(at, raw.mods);
    if (isObject(raw.mods) && raw.mods.maxHp !== undefined) errors.push(`${at} : « maxHp » est réservé aux objets.`);
    return errors;
  }
  if (raw.when === "drawing") {
    const errors = amountErrors(at, "look", raw.look);
    if (raw.rest !== "top" && raw.rest !== "discard") errors.push(`${at} : « rest » doit valoir "top" ou "discard".`);
    if (raw.deck !== undefined && !decks.includes(String(raw.deck))) errors.push(`${at} : pioche « ${String(raw.deck)} » inconnue.`);
    return errors;
  }
  if (!WHEN.includes(String(raw.when))) return [`${at} : « when » doit valoir ${quoted(WHEN)}.`];
  const errors: string[] = [];
  const scope: EffectScope = { who: ["self", "room", "roomOthers", "wingOthers", "others"], drawn: false, decks, target: raw.target, canBoost: false };
  scope.canBoost = raw.when === "turn" || (raw.when === "draw" && raw.whose !== "roomOthers");
  if (raw.uses !== undefined) errors.push(...amountErrors(at, "uses", raw.uses));
  if (raw.optional !== undefined) return [`${at} : « optional » n'existe plus, écris « choice » : "ask".`];
  if (raw.choice !== undefined && raw.choice !== "ask" && raw.choice !== "auto") errors.push(`${at} : « choice » doit valoir "ask" ou "auto".`);
  if (raw.per !== undefined && raw.per !== "game" && raw.per !== "round") errors.push(`${at} : « per » doit valoir "game" ou "round".`);
  const whose = WHOSE[String(raw.when)];
  if (raw.whose !== undefined && !whose?.includes(String(raw.whose)))
    errors.push(whose ? `${at} : « whose » doit valoir ${quoted(whose)}.` : `${at} : « whose » n'a pas de sens ici.`);
  scope.trigger = { when: raw.when, whose: raw.whose ?? (raw.when === "ko" ? "others" : "self") };
  if (raw.target !== undefined) {
    if ((TARGETS as readonly string[]).includes(String(raw.target))) scope.who.push("target", "targetRoom");
    else errors.push(`${at} : « target » doit valoir ${quoted(TARGETS)}.`);
  }
  if (raw.when === "attacked") scope.who.push("attacker");
  else if (raw.when === "ko" || HURTS.includes(String(raw.when))) scope.who.push("victim");
  if (raw.when === "draw") {
    scope.who.push("drawer");
    scope.drawn = true;
    if (raw.deck !== undefined && !decks.includes(String(raw.deck))) errors.push(`${at} : pioche « ${String(raw.deck)} » inconnue.`);
    if (raw.tag !== undefined && typeof raw.tag !== "string") errors.push(`${at} : « tag » doit être un texte.`);
  }
  return [...errors, ...effectListErrors(at, raw.do, scope)];
}
