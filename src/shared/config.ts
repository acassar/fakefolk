import { BOARD_FLOORS, BOARD_LINKS, BOARD_TOPS, BOARD_WALLS } from "./types";
import type { CampKind, CardEffect, GameConfig, PawnConfig, RoomEffect, TraitEffect } from "./types";

export const DEFAULT_DISTRIBUTION: Record<string, [number, number, number]> = {
  "4": [2, 2, 0],
  "5": [2, 2, 1],
  "6": [2, 2, 2],
  "7": [3, 3, 1],
  "8": [3, 3, 2],
  "9": [3, 3, 3],
  "10": [4, 4, 2],
};

/**
 * Les méchants gagnent aussi quand ce nombre de personnages hors de leur camp sont KO.
 * Si la valeur atteint le nombre de non-méchants, il faut en fait éliminer tous les héros.
 */
export const DEFAULT_VILLAIN_KO_GOAL: Record<string, number> = {
  "4": 3, "5": 3, "6": 3, "7": 3, "8": 3, "9": 4, "10": 4,
};

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 10;

const CARD_TYPES = new Set([
  "healSelf", "damageSelf", "healRoom", "healTargetAndSelf", "damageWing",
  "damageTarget", "risky", "gamble", "stealItem", "pullToMyRoom", "item", "ragot",
]);
const TRAIT_TYPES = new Set([
  "none", "lateStarter", "bigEater", "rerollMiss", "nap", "looter", "lostOn7", "vengeful", "spy",
  "tough", "strong",
]);
const CAMPS: CampKind[] = ["hero", "villain", "neutral"];

const posInt = (v: unknown) => Number.isInteger(v) && (v as number) > 0;

/** Champs numériques obligatoires de chaque effet. */
function numericErrors(where: string, e: CardEffect | RoomEffect | TraitEffect): string[] {
  const need: Record<string, string[]> = {
    healSelf: ["amount"], damageSelf: ["amount"], healRoom: ["amount"], damageWing: ["amount"],
    damageTarget: ["amount"], risky: ["amount"], healTargetAndSelf: ["target", "self"],
    gamble: ["heal", "damage"], ragot: ["amount"], heal: ["amount"], hurtOrHeal: ["damage", "heal"],
    bigEater: ["bonus"], nap: ["amount"], looter: ["count"], vengeful: ["amount"],
    tough: ["amount"], strong: ["bonus"],
  };
  const errors = (need[e.type] ?? [])
    .filter((k) => !posInt((e as unknown as Record<string, unknown>)[k]))
    .map((k) => `${where} : « ${k} » doit être un entier positif.`);
  if (e.type === "risky" && !(Array.isArray(e.failOn) && e.failOn.every((n) => posInt(n) && n <= 6)))
    errors.push(`${where} : « failOn » doit être une liste de faces de 1 à 6.`);
  if (e.type === "damageTarget" && e.range !== "any" && e.range !== "wing")
    errors.push(`${where} : « range » doit valoir "any" ou "wing".`);
  if (e.type === "ragot") {
    if (!/^(not-)?(hero|villain|neutral)$/.test(e.condition)) errors.push(`${where} : « condition » invalide.`);
    if (!["damage", "heal", "giveItemOrDamage"].includes(e.action)) errors.push(`${where} : « action » invalide.`);
  }
  if (e.type === "item" && (typeof e.mods !== "object" || !e.mods)) errors.push(`${where} : « mods » manquant.`);
  return errors;
}

/** Vérifie un fichier de configuration. Renvoie la liste des erreurs (vide si OK). */
export function validateConfig(raw: unknown): string[] {
  const errors: string[] = [];
  const c = raw as GameConfig;
  if (!c || typeof c !== "object") return ["Le fichier doit contenir un objet JSON."];
  if (typeof c.name !== "string" || !c.name) errors.push("« name » manquant.");

  for (const k of CAMPS) {
    const camp = c.camps?.[k];
    if (!camp?.name) errors.push(`Camp « ${k} » manquant ou sans nom.`);
    else if (!["healFull", "heal", "doubleAttack", "stealItem"].includes(camp.power?.effect))
      errors.push(`Pouvoir du camp « ${k} » invalide.`);
    else if (camp.power.effect === "heal" && !posInt(camp.power.amount))
      errors.push(`Pouvoir du camp « ${k} » : « amount » doit être un entier positif.`);
  }

  if (!Array.isArray(c.rooms) || c.rooms.length !== 6) {
    errors.push("Il faut exactement 6 pièces (« rooms »).");
  } else {
    const covered = new Map<number, string>();
    for (const r of c.rooms) {
      if (!r.id || !r.name) errors.push("Chaque pièce doit avoir un id et un nom.");
      if (r.image !== undefined && typeof r.image !== "string") errors.push(`Pièce « ${r.id} » : « image » doit être un texte (URL https ou data:).`);
      for (const d of Array.isArray(r.dice) ? r.dice : []) {
        if (d === 7 || d < 2 || d > 10) errors.push(`Pièce « ${r.id} » : total de dés ${d} invalide.`);
        if (covered.has(d)) errors.push(`Le total ${d} mène à deux pièces.`);
        covered.set(d, r.id);
      }
      const eff = r.effect;
      if (!Array.isArray(r.dice)) errors.push(`Pièce « ${r.id} » : « dice » doit être une liste.`);
      if (!eff || !["draw", "heal", "hurtOrHeal"].includes(eff.type))
        errors.push(`Pièce « ${r.id} » : effet inconnu.`);
      else {
        errors.push(...numericErrors(`Pièce « ${r.id} »`, eff));
        if (eff.type === "draw" && !c.decks?.some((d) => d.id === eff.deck))
          errors.push(`Pièce « ${r.id} » : pioche « ${eff.deck} » inconnue.`);
      }
    }
    for (const d of [2, 3, 4, 5, 6, 8, 9, 10])
      if (!covered.has(d)) errors.push(`Aucune pièce pour le total ${d}.`);
  }

  if (!Array.isArray(c.decks) || c.decks.length === 0) errors.push("Il faut au moins une pioche.");
  for (const deck of c.decks ?? []) {
    if (!deck.cards?.length) errors.push(`La pioche « ${deck.id} » est vide.`);
    for (const card of deck.cards ?? [])
      if (!CARD_TYPES.has(card.effect?.type)) errors.push(`Carte « ${card.id} » : effet inconnu.`);
      else errors.push(...numericErrors(`Carte « ${card.id} »`, card.effect));
  }

  if (!Array.isArray(c.characters) || c.characters.length < 4)
    errors.push("Il faut au moins 4 personnages.");
  const ids = new Set<string>();
  for (const ch of c.characters ?? []) {
    if (!ch.id || !ch.name) errors.push("Chaque personnage doit avoir un id et un nom.");
    if (ids.has(ch.id)) errors.push(`Personnage en double : ${ch.id}.`);
    ids.add(ch.id);
    if (!(ch.hp > 0)) errors.push(`Personnage « ${ch.id} » : PV invalides.`);
    if (!TRAIT_TYPES.has(ch.trait?.effect?.type)) errors.push(`Personnage « ${ch.id} » : trait inconnu.`);
    else errors.push(...numericErrors(`Personnage « ${ch.id} »`, ch.trait.effect));
  }

  if (!Array.isArray(c.objectives) || c.objectives.length === 0)
    errors.push("Il faut au moins un objectif pour le camp neutre.");
  if (c.wings && c.wings.length !== 3) errors.push("« wings » doit contenir 3 noms.");
  for (const [n, d] of Object.entries(c.distribution ?? {})) {
    const ok = Array.isArray(d) && d.length === 3 && d.every((x) => Number.isInteger(x) && x >= 0) &&
      d[0] + d[1] + d[2] === Number(n) && d[0] >= 1 && d[1] >= 1;
    if (!ok) errors.push(`« distribution » pour ${n} joueurs : 3 nombres dont la somme fait ${n}, avec au moins 1 héros et 1 méchant.`);
  }
  for (const [n, v] of Object.entries(c.villainKoGoal ?? {}))
    if (!posInt(v)) errors.push(`« villainKoGoal » pour ${n} joueurs : doit être un entier positif.`);
  for (const [k, v] of Object.entries(c.theme?.texts ?? {}))
    if (typeof v !== "string") errors.push(`Texte de thème « ${k} » : doit être une chaîne.`);
  errors.push(...pawnErrors(c.theme?.pawns));
  errors.push(...boardErrors(c.theme?.board));
  return errors;
}

/** Durées proposées dans le salon (0 = sans limite). */
export const TURN_SECONDS_OPTIONS = [0, 60, 90, 120, 180, 300];

/**
 * Mode révélation : durées (ms) de l'animation de début de partie. Le paquet est mélangé, distribué,
 * puis chacun voit sa carte. Personne ne peut jouer avant la fin.
 */
export const DEAL_STEPS = { shuffle: 2600, deal: 2400, reveal: 20000 };
export const DEAL_MS = DEAL_STEPS.shuffle + DEAL_STEPS.deal + DEAL_STEPS.reveal;

/** Erreurs de la liste de pions d'un thème (absente = pions par défaut). */
export function pawnErrors(pawns: unknown): string[] {
  if (pawns === undefined) return [];
  if (!Array.isArray(pawns) || pawns.length < MAX_PLAYERS)
    return [`« theme.pawns » doit contenir au moins ${MAX_PLAYERS} pions (un par place).`];
  const errors: string[] = [];
  const ids = new Set<string>();
  pawns.forEach((p: Partial<PawnConfig>, i) => {
    if (!p || typeof p.id !== "string" || !p.id || typeof p.name !== "string" || !p.name)
      errors.push(`Pion n° ${i + 1} : « id » et « name » sont obligatoires.`);
    else if (![p.figure, p.icon].some((x) => typeof x === "string" && x))
      errors.push(`Pion « ${p.id} » : il faut une « figure » (ou au moins une « icon »).`);
    else if (ids.has(p.id)) errors.push(`Pion « ${p.id} » en double.`);
    else {
      ids.add(p.id);
      for (const key of ["figure", "walk"] as const)
        if (p[key] !== undefined && !/^(\s*<svg|https:|data:image\/)/.test(String(p[key])))
          errors.push(`Pion « ${p.id} » : « ${key} » doit être un SVG en ligne ou une image https ou data:.`);
      // Les gestes sont rejoués et recolorés à chaque fois : seul un SVG en ligne le permet.
      for (const key of ["attack", "draw"] as const)
        if (p[key] !== undefined && !/^\s*<svg/.test(String(p[key])))
          errors.push(`Pion « ${p.id} » : « ${key} » doit être un SVG en ligne.`);
    }
  });
  return errors;
}

/** Adresses d'image que le navigateur acceptera d'afficher. */
export const IMAGE_URL = /^(https:|data:image\/)/;

/** Erreurs du décor de plateau d'un thème (absent = décor sobre). */
export function boardErrors(board: unknown): string[] {
  if (board === undefined) return [];
  if (!board || typeof board !== "object" || Array.isArray(board)) return ["« theme.board » doit être un objet."];
  const b = board as Record<string, unknown>;
  const errors: string[] = [];
  const oneOf = (where: string, v: unknown, allowed: readonly string[]) => {
    if (v !== undefined && !allowed.includes(v as string))
      errors.push(`« theme.board.${where} » doit valoir ${allowed.map((x) => `"${x}"`).join(", ")}.`);
  };
  oneOf("top", b.top, BOARD_TOPS);
  oneOf("floor", b.floor, BOARD_FLOORS);
  oneOf("links", b.links, BOARD_LINKS);
  if (b.topImage !== undefined && !(typeof b.topImage === "string" && IMAGE_URL.test(b.topImage)))
    errors.push("« theme.board.topImage » doit être une URL https ou data:image/.");
  if (b.walls !== undefined && (!Array.isArray(b.walls) || b.walls.length !== 3))
    errors.push("« theme.board.walls » doit contenir 3 motifs (un par aile).");
  else (b.walls as unknown[] | undefined)?.forEach((w, i) => oneOf(`walls[${i}]`, w ?? null, BOARD_WALLS));
  return errors;
}

/** But d'un camp, tel que l'écrit le thème. « {kos} » devient le nombre de KO visé par les méchants à cette table. */
export function campGoal(config: GameConfig, camp: CampKind, villainKoGoal: number): string {
  return (config.camps[camp].description ?? "").replaceAll("{kos}", String(villainKoGoal));
}
