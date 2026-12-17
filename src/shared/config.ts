import type { CampKind, GameConfig } from "./types";

export const DEFAULT_DISTRIBUTION: Record<string, [number, number, number]> = {
  "4": [2, 2, 0],
  "5": [2, 2, 1],
  "6": [2, 2, 2],
  "7": [3, 3, 1],
  "8": [3, 3, 2],
  "9": [3, 3, 3],
  "10": [4, 4, 2],
};

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 10;

const CARD_TYPES = new Set([
  "healSelf", "damageSelf", "healRoom", "healTargetAndSelf", "damageWing",
  "damageTarget", "risky", "gamble", "stealItem", "pullToMyRoom", "item", "ragot",
]);
const TRAIT_TYPES = new Set([
  "none", "lateStarter", "bigEater", "rerollMiss", "nap", "looter", "lostOn7", "vengeful", "spy",
]);
const CAMPS: CampKind[] = ["hero", "villain", "neutral"];

/** Vérifie un fichier de configuration. Renvoie la liste des erreurs (vide si OK). */
export function validateConfig(raw: unknown): string[] {
  const errors: string[] = [];
  const c = raw as GameConfig;
  if (!c || typeof c !== "object") return ["Le fichier doit contenir un objet JSON."];
  if (typeof c.name !== "string" || !c.name) errors.push("« name » manquant.");

  for (const k of CAMPS) {
    const camp = c.camps?.[k];
    if (!camp?.name) errors.push(`Camp « ${k} » manquant ou sans nom.`);
    else if (!["healFull", "doubleAttack", "stealItem"].includes(camp.power?.effect))
      errors.push(`Pouvoir du camp « ${k} » invalide.`);
  }

  if (!Array.isArray(c.rooms) || c.rooms.length !== 6) {
    errors.push("Il faut exactement 6 pièces (« rooms »).");
  } else {
    const covered = new Map<number, string>();
    for (const r of c.rooms) {
      if (!r.id || !r.name) errors.push("Chaque pièce doit avoir un id et un nom.");
      for (const d of r.dice ?? []) {
        if (d === 7 || d < 2 || d > 10) errors.push(`Pièce « ${r.id} » : total de dés ${d} invalide.`);
        if (covered.has(d)) errors.push(`Le total ${d} mène à deux pièces.`);
        covered.set(d, r.id);
      }
      const eff = r.effect;
      if (!eff || !["draw", "heal", "hurtOrHeal"].includes(eff.type))
        errors.push(`Pièce « ${r.id} » : effet inconnu.`);
      else if (eff.type === "draw" && !c.decks?.some((d) => d.id === eff.deck))
        errors.push(`Pièce « ${r.id} » : pioche « ${eff.deck} » inconnue.`);
    }
    for (const d of [2, 3, 4, 5, 6, 8, 9, 10])
      if (!covered.has(d)) errors.push(`Aucune pièce pour le total ${d}.`);
  }

  if (!Array.isArray(c.decks) || c.decks.length === 0) errors.push("Il faut au moins une pioche.");
  for (const deck of c.decks ?? []) {
    if (!deck.cards?.length) errors.push(`La pioche « ${deck.id} » est vide.`);
    for (const card of deck.cards ?? [])
      if (!CARD_TYPES.has(card.effect?.type)) errors.push(`Carte « ${card.id} » : effet inconnu.`);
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
  }

  if (!Array.isArray(c.objectives) || c.objectives.length === 0)
    errors.push("Il faut au moins un objectif pour le camp neutre.");
  if (c.wings && c.wings.length !== 3) errors.push("« wings » doit contenir 3 noms.");
  return errors;
}
