/*
 * Les soupçons : la probabilité de chaque camp pour chaque joueur, à partir de la répartition des camps
 * (connue de tous) et des gestes vus. Qui frappe qui, qui soigne qui, les annonces et les cartes secrètes.
 */
import { DEFAULT_DISTRIBUTION } from "../../shared/config";
import type { CampKind, Deed, GameConfig, GameView } from "../../shared/types";

export type Suspicion = Record<CampKind, number>;

const CAMPS: CampKind[] = ["hero", "villain", "neutral"];

/** À quel point un geste est attendu selon les camps de son auteur et de sa cible (1 : il ne dit rien). */
const likelihood = {
  hurt: (a: CampKind, b: CampKind) => (a === "neutral" ? 1 : b === "neutral" ? 0.8 : a === b ? 0.3 : 1.3),
  help: (a: CampKind, b: CampKind) => (a === "neutral" || b === "neutral" ? 0.8 : a === b ? 2 : 0.45),
};

/** Au-delà, répéter le même geste entre les deux mêmes joueurs n'apprend plus rien. */
const REPEATS = 3;

export function suspicions(v: GameView, config: GameConfig, deduce: number): Record<string, Suspicion> {
  const n = v.players.length;
  const dist = (config.distribution ?? DEFAULT_DISTRIBUTION)[String(n)] ?? DEFAULT_DISTRIBUTION[String(n)] ?? [1, 1, 1];
  const left: Suspicion = { hero: dist[0], villain: dist[1], neutral: dist[2] };
  const unknown = v.players.filter((p) => p.camp === null);
  for (const p of v.players) if (p.camp) left[p.camp] = Math.max(0, left[p.camp] - 1);

  const share = (w: Suspicion): Suspicion => {
    const total = w.hero + w.villain + w.neutral;
    return total ? { hero: w.hero / total, villain: w.villain / total, neutral: w.neutral / total } : { hero: 1 / 3, villain: 1 / 3, neutral: 1 / 3 };
  };
  const prior = share(left);
  const odds: Record<string, Suspicion> = {};
  for (const p of v.players)
    odds[p.id] = p.camp ? { hero: 0, villain: 0, neutral: 0, [p.camp]: 1 } : { ...prior };
  if (!deduce || !unknown.length) return odds;

  // Si un personnage du thème peut mentir sur son camp, ce qu'une carte secrète a montré n'est pas sûr.
  const liars = config.characters.some((c) => c.powers.some((p) => p.when === "passive" && p.mods.chooseCamp));
  const doubt = liars ? 0.25 : 0.05;

  const seen = new Map<string, number>();
  const deeds = v.deeds.filter((d) => {
    const key = `${d.by}>${d.on}>${d.act}`;
    const k = (seen.get(key) ?? 0) + 1;
    seen.set(key, k);
    return k <= REPEATS;
  });
  /** Ce que dit ce geste si `id` est du camp `c`. */
  const says = (d: Deed, id: string, c: CampKind): number => {
    if (d.act === "probe") return d.on === id ? (d.camps.includes(c) ? 1 : doubt) : 1;
    if (d.act === "claim") {
      if (d.on !== id) return 1;
      // On croit une annonce autant qu'on fait confiance à son auteur.
      const by = odds[d.by];
      const truth = by.hero * 0.9 + by.villain * 0.35 + by.neutral * 0.5;
      return c === d.camp ? truth : (1 - truth) / 2;
    }
    if (d.by !== id && d.on !== id) return 1;
    const other = odds[d.by === id ? d.on : d.by];
    return CAMPS.reduce((sum, o) => sum + other[o] * likelihood[d.act](d.by === id ? c : o, d.by === id ? o : c), 0);
  };
  for (let round = 0; round < 3; round++) {
    for (const p of unknown) {
      const w = { ...prior };
      for (const d of deeds) {
        if (d.by !== p.id && d.on !== p.id) continue;
        for (const c of CAMPS) // Ce qu'il a vu d'une carte secrète n'est pas une interprétation : il compte en entier.
        w[c] *= Math.pow(says(d, p.id, c), d.act === "probe" ? 1 : deduce);
        Object.assign(w, share(w));
      }
      odds[p.id] = share(w);
    }
    // Les camps restants se partagent entre les inconnus : la somme doit rester celle de la répartition.
    for (const c of CAMPS) {
      const total = unknown.reduce((s, p) => s + odds[p.id][c], 0);
      if (total) for (const p of unknown) odds[p.id][c] *= left[c] / total;
    }
    for (const p of unknown) odds[p.id] = share(odds[p.id]);
  }
  return odds;
}
