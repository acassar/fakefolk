/*
 * Ce que le bot cherche, lu dans les conditions de victoire du fichier : ce que lui rapporte le KO de chaque
 * joueur, ce que valent ses PV, et s'il a intérêt à rester caché.
 */
import { amountFor } from "../../shared/powers";
import { DEFAULT_DISTRIBUTION } from "../../shared/config";
import { allConditions, type Condition } from "../../shared/victory";
import type { CampKind } from "../../shared/types";
import { matchesCamp } from "../effects";
import type { Sight } from "./sight";

export interface Goal {
  /** Pour chaque autre joueur : ce que me rapporte son KO, de -1.5 (à protéger) à 1.5 (à abattre). */
  ko: Record<string, number>;
  /** Le poids de mes propres PV (négatif : tomber m'arrange). */
  self: number;
  /** Les PV à ne pas dépasser pour mon objectif (sans limite en général). */
  maxHp: number;
  /** Je ne me révèle pas de moi-même. */
  secretive: boolean;
  /** Les conditions de mon objectif à surveiller : pas encore vraies, ou qu'on peut encore perdre. */
  wanted: Condition[];
}

const CAMPS: CampKind[] = ["hero", "villain", "neutral"];

function campSizes(s: Sight): Record<CampKind, number> {
  const d = (s.config.distribution ?? DEFAULT_DISTRIBUTION)[String(s.n)] ?? DEFAULT_DISTRIBUTION[String(s.n)] ?? [1, 1, 1];
  return { hero: d[0], villain: d[1], neutral: d[2] };
}

/** Ce que le KO d'un joueur de ce camp apporte à un camp (part du but le plus proche qu'il remplit). */
function advance(s: Sight, side: CampKind, victim: CampKind): number {
  const sizes = campSizes(s);
  return Math.max(0, ...(s.config.camps[side].win ?? []).filter((w) => matchesCamp(victim, w.camp)).map((w) => {
    const goal = w.min === "all" ? CAMPS.reduce((n, c) => n + (matchesCamp(c, w.camp) ? sizes[c] : 0), 0) : amountFor(w.min, s.n);
    return 1 / Math.max(1, goal);
  }));
}

/** Où en est ce camp : part accomplie de sa façon de gagner la plus avancée. */
export function progress(s: Sight, side: CampKind): number {
  const sizes = campSizes(s);
  return Math.max(0, ...(s.config.camps[side].win ?? []).map((w) => {
    const done = s.v.players.filter((p) => p.ko && p.camp && matchesCamp(p.camp, w.camp)).length;
    const goal = w.min === "all" ? CAMPS.reduce((n, c) => n + (matchesCamp(c, w.camp) ? sizes[c] : 0), 0) : amountFor(w.min, s.n);
    return done / Math.max(1, goal);
  }));
}

/** Pour un joueur de `side` : ce que vaut le KO d'un joueur de chaque camp. */
function sideValue(s: Sight, side: "hero" | "villain"): Record<CampKind, number> {
  const rival = side === "hero" ? "villain" : "hero";
  const raw = CAMPS.map((c) => advance(s, side, c) - advance(s, rival, c) - (c === side ? 0.15 : 0));
  const scale = Math.max(...raw.map(Math.abs)) || 1;
  return { hero: raw[0] / scale, villain: raw[1] / scale, neutral: raw[2] / scale };
}

export function goalOf(s: Sight): Goal {
  const { me, others, odds, config } = s;
  const camp = me.camp!;
  const ko: Record<string, number> = {};
  const expect = (id: string, value: Record<CampKind, number>) => CAMPS.reduce((n, c) => n + odds[id][c] * value[c], 0);
  if (camp !== "neutral") {
    const value = sideValue(s, camp);
    // Un inconnu vaut un peu plus que sa moyenne : ne rien tenter n'apprend rien et la partie s'enlise.
    for (const p of others) ko[p.id] = expect(p.id, value) + (p.camp === null ? 0.2 : 0);
    return { ko, self: 1, maxHp: Infinity, secretive: false, wanted: [] };
  }

  const all = config.objectives.find((o) => o.id === me.objectiveId)?.all ?? [];
  // Une limite (« max ») est vraie tant qu'on ne la dépasse pas, et un « ou » peut l'être par une seule
  // branche : les deux restent à surveiller même quand elles sont vraies.
  const wanted = all.filter((c, i) => !s.v.goalMet?.[i] || c.type === "any" || (c.type === "count" && c.max !== undefined));
  const conditions = allConditions(all);
  const open = allConditions(wanted);
  const picked = s.v.designation?.picked ?? null;
  const firstKoOpen = conditions.some((c) => c.type === "firstKo") && !s.v.players.some((p) => p.ko);

  // Sans autre envie, un neutre tape peu : il se ferait des ennemis pour rien.
  let base = 0.12;
  // Objectif rempli : il faut maintenant que la partie finisse, du côté le plus avancé.
  const done = (!firstKoOpen && !!s.v.goalMet?.every(Boolean)) || (conditions.some((c) => c.type === "pickedWins") && !!picked);
  const leader = progress(s, "hero") >= progress(s, "villain") ? "hero" : "villain";
  const ending = sideValue(s, leader);
  if (open.some((c) => c.type === "count" && (c.what === "kos" || c.what === "kosOnOwnTurn") && c.min !== undefined)) base = 0.6;
  for (const p of others) ko[p.id] = done ? expect(p.id, ending) * 0.8 : base;

  if (picked && picked in ko) {
    if (conditions.some((c) => c.type === "pickedKo")) {
      // Tant que ma mise n'est pas tombée, tout se concentre sur elle.
      for (const p of others) ko[p.id] = Math.min(ko[p.id], 0.05);
      ko[picked] = 1.5;
    } else if (conditions.some((c) => c.type === "pickedWins")) {
      // Sa victoire est la mienne : je sers son camp.
      const sides = (["hero", "villain"] as const).map((side) => ({ weight: odds[picked][side], value: sideValue(s, side) }));
      for (const p of others) ko[p.id] = sides.reduce((n, x) => n + x.weight * expect(p.id, x.value), 0);
      ko[picked] = -1.5;
    }
  }

  const alive = conditions.some((c) => c.type === "alive");
  return {
    ko,
    self: firstKoOpen ? -0.3 : alive ? 1.4 : 1,
    maxHp: Math.min(Infinity, ...conditions.flatMap((c) => (c.type === "hp" ? [amountFor(c.max, s.n)] : []))),
    secretive: conditions.some((c) => c.type === "hidden"),
    wanted: open,
  };
}
