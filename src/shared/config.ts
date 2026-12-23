import { BOARD_FLOORS, BOARD_LINKS, BOARD_TOPS, BOARD_WALLS } from "./types";
import type { CampKind, CardConfig, CharacterConfig, GameConfig, ObjectiveConfig, PawnConfig, RoomEffect } from "./types";
import { amountFor, effectListErrors, isObject, modsErrors, powerErrors, TARGETS } from "./powers";
import { campWinErrors, conditionErrors } from "./victory";
import { tableTextErrors, textAt } from "./tableText";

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

const CAMPS: CampKind[] = ["hero", "villain", "neutral"];

const posInt = (v: unknown) => Number.isInteger(v) && (v as number) > 0;

/** Champs numériques obligatoires de chaque effet de pièce. */
function numericErrors(where: string, e: RoomEffect): string[] {
  const need: Record<string, string[]> = { heal: ["amount"], hurtOrHeal: ["damage", "heal"] };
  return (need[e.type] ?? [])
    .filter((k) => !posInt((e as unknown as Record<string, unknown>)[k]))
    .map((k) => `${where} : « ${k} » doit être un entier positif.`);
}

function cardErrors(card: CardConfig, decks: string[]): string[] {
  const where = `Carte « ${card.id} »`;
  if ("effect" in card) return [`${where} : ancien format (« effect »). Une carte a maintenant « do » ou « item ».`];
  if (card.tags !== undefined && !(Array.isArray(card.tags) && card.tags.every((t) => typeof t === "string")))
    return [`${where} : « tags » doit être une liste de textes.`];
  if (card.item !== undefined) return card.do === undefined ? modsErrors(where, card.item) : [`${where} : « item » ou « do », pas les deux.`];
  if (card.target !== undefined && !TARGETS.includes(card.target)) return [`${where} : « target » invalide.`];
  if (card.secret && !card.target) return [`${where} : une carte secrète demande un « target ».`];
  const who = ["self", "room", "roomOthers", "wingOthers", "others", ...(card.target ? ["target", "targetRoom"] as const : [])] as const;
  return effectListErrors(where, card.do, { who: [...who], drawn: false, decks, target: card.target, canBoost: true });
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
    else if ("power" in camp)
      errors.push(`Camp « ${k} » : les pouvoirs de camp n'existent plus, donne un pouvoir avec « camp » aux personnages.`);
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

  if (c.reactionSeconds !== undefined && !posInt(c.reactionSeconds)) errors.push("« reactionSeconds » doit être un entier positif.");
  const deckIds = (Array.isArray(c.decks) ? c.decks : []).map((d) => d.id);
  if (!Array.isArray(c.decks) || c.decks.length === 0) errors.push("Il faut au moins une pioche.");
  for (const deck of c.decks ?? []) {
    if (deck.keepable !== undefined && typeof deck.keepable !== "boolean") errors.push(`Pioche « ${deck.name} » : « keepable » doit valoir true ou false.`);
    if (deck.keepable && deck.cards?.some((card) => card.secret)) errors.push(`Pioche « ${deck.name} » : une carte secrète ne se garde pas.`);
    if (!deck.cards?.length) errors.push(`La pioche « ${deck.id} » est vide.`);
    for (const card of deck.cards ?? []) errors.push(...cardErrors(card, deckIds));
  }

  if (!Array.isArray(c.characters) || c.characters.length < 4)
    errors.push("Il faut au moins 4 personnages.");
  const ids = new Set<string>();
  for (const ch of c.characters ?? []) {
    if (!ch.id || !ch.name) errors.push("Chaque personnage doit avoir un id et un nom.");
    if (ids.has(ch.id)) errors.push(`Personnage en double : ${ch.id}.`);
    ids.add(ch.id);
    const hp = typeof ch.hp === "number" ? ch.hp : posInt(ch.hp?.die) && posInt(ch.hp?.base) ? ch.hp.base : 0;
    if (!(hp > 0)) errors.push(`Personnage « ${ch.id} » : PV invalides.`);
    if (!Array.isArray(ch.powers)) errors.push(`Personnage « ${ch.id} » : « powers » doit être une liste de pouvoirs.`);
    else errors.push(...ch.powers.flatMap((p) => powerErrors(`Personnage « ${ch.id} »`, p, deckIds)));
  }

  const objectives = Array.isArray(c.objectives) ? c.objectives.filter(isObject) as unknown as ObjectiveConfig[] : [];
  if (!objectives.length || objectives.length !== (c.objectives as unknown[]).length)
    errors.push("« objectives » doit lister au moins un objectif pour le camp neutre.");
  for (const o of objectives)
    errors.push(...("effect" in o
      ? [`Objectif « ${o.id} » : ancien format (« effect »). Un objectif a maintenant une liste « all ».`]
      : conditionErrors(`Objectif « ${o.id} »`, o.all, deckIds)));
  for (const ch of c.characters ?? [])
    if (!objectives.some((o) => o.id === ch.objective))
      errors.push(`Personnage « ${ch.id} » : « objective » doit désigner un des « objectives » (son but quand il est neutre).`);
  for (const camp of ["hero", "villain"] as const) errors.push(...campWinErrors(`Camp « ${camp} »`, c.camps?.[camp]?.win));
  for (const [camp, { description, win }] of Object.entries(c.camps ?? {}))
    if (description?.includes("{kos}") && !(Array.isArray(win) && win.some((w) => w?.min !== "all")))
      errors.push(`Camp « ${camp} » : « {kos} » demande une condition « win » avec un nombre.`);
  if (c.wings && c.wings.length !== 3) errors.push("« wings » doit contenir 3 noms.");
  for (const [n, d] of Object.entries(c.distribution ?? {})) {
    const ok = Array.isArray(d) && d.length === 3 && d.every((x) => Number.isInteger(x) && x >= 0) &&
      d[0] + d[1] + d[2] === Number(n) && d[0] >= 1 && d[1] >= 1;
    if (!ok) errors.push(`« distribution » pour ${n} joueurs : 3 nombres dont la somme fait ${n}, avec au moins 1 héros et 1 méchant.`);
  }
  if ("villainKoGoal" in c) errors.push("« villainKoGoal » n'existe plus : écris la condition dans « camps.villain.win ».");
  for (const [k, v] of Object.entries(c.theme?.texts ?? {}))
    if (typeof v !== "string") errors.push(`Texte de thème « ${k} » : doit être une chaîne.`);
  errors.push(...pawnErrors(c.theme?.pawns));
  errors.push(...boardErrors(c.theme?.board));
  errors.push(...tableTextErrors(c));
  return errors;
}

/** Durées proposées dans le salon (0 = sans limite). */
export const TURN_SECONDS_OPTIONS = [0, 60, 90, 120, 180, 300];

/**
 * Mode révélation : durées (ms) de l'animation de début de partie. Le paquet est mélangé, distribué,
 * puis chacun voit sa carte. Personne ne peut jouer avant la fin.
 */
export const DEAL_STEPS = { shuffle: 2600, deal: 2400, reveal: 20000 };
/** Temps laissé à un joueur pour répondre hors de son tour, si le thème n'en dit rien. */
export const REACTION_SECONDS = 15;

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

/** But d'un camp, tel que l'écrit le thème. « {kos} » devient le nombre de KO à atteindre à cette table. */
export function campGoal(config: GameConfig, camp: CampKind, players: number): string {
  const counted = config.camps[camp].win?.find((w) => w.min !== "all");
  const kos = counted && counted.min !== "all" ? String(amountFor(counted.min, players)) : "";
  return textAt(config.camps[camp].description ?? "", players).replaceAll("{kos}", kos);
}

/** PV de départ tels qu'on les annonce : un nombre, ou une fourchette si un dé les complète. */
export function hpRange(hp: CharacterConfig["hp"]): string {
  return typeof hp === "number" ? String(hp) : `${hp.base + 1}-${hp.base + hp.die}`;
}

export const maxStartHp = (hp: CharacterConfig["hp"]) => (typeof hp === "number" ? hp : hp.base + hp.die);
