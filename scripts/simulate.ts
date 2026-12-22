import { readFileSync } from "node:fs";
import { Game } from "../src/server/engine";
import { DEFAULT_PROFILE, playBotStep, type BotProfile } from "../src/server/bot";
import { DEAL_MS, MAX_PLAYERS, MIN_PLAYERS, validateConfig } from "../src/shared/config";
import type { GameConfig, CampKind } from "../src/shared/types";

/**
 * Simule des parties entre robots pour estimer l'équilibre d'un fichier de configuration.
 *   npm run simulate -- [fichier.json] [nombre de parties par taille de table] [--classic] [--duel]
 * Les robots sont les bots du jeu (src/server/bot.ts) : les chiffres donnent une tendance, pas une vérité.
 * --duel mesure la force du cerveau : un camp à la fois joue avec le caractère du jeu, les autres avec un
 * caractère naïf (beaucoup de hasard, aucune déduction, jamais de mensonge).
 */
// Mode révélation par défaut (le seul mode du jeu). --classic : personnages choisis et traits toujours actifs,
// pour comparer l'équilibre.
const reveal = !process.argv.includes("--classic");
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const file = args[0] ?? new URL("../examples/chalet-maudit.json", import.meta.url).pathname;
const config: GameConfig = JSON.parse(readFileSync(file, "utf8"));
const errors = validateConfig(config);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}

const N = Number(args[1] ?? 1000);
const NAIVE: BotProfile = { noise: 0.6, deduce: 0, bluff: 0 };
const duel = process.argv.includes("--duel");
/** Une partie entière entre bots ; null si elle ne finit pas. `profile` choisit le caractère de chacun. */
function play(n: number, profile: (camp: CampKind) => BotProfile = () => DEFAULT_PROFILE): Game | null {
  // Horloge qui saute la distribution des cartes du mode révélation.
  let clock = 0;
  const g = new Game("SIM", config, Math.random, () => clock);
  const chars = [...config.characters].sort(() => Math.random() - 0.5);
  for (let i = 0; i < n; i++) g.join("p" + i, "J" + i);
  if (!reveal) g.setRevealMode("p0", false);
  if (!reveal) for (let i = 0; i < n; i++) g.pickCharacter("p" + i, chars[i].id);
  g.start("p0");
  clock += DEAL_MS;
  let steps = 0;
  while (g.phase !== "over" && steps++ < 5000) playBotStep(g, Math.random, profile(g.actor!.camp!));
  return g.phase === "over" ? g : null;
}
const sizes = Array.from({ length: Math.min(MAX_PLAYERS, config.characters.length) - MIN_PLAYERS + 1 }, (_, i) => MIN_PLAYERS + i);

if (duel) {
  console.log(`${config.name} : un camp au caractère du jeu contre des naïfs, ${N} parties par taille de table`);
  for (const side of [null, "hero", "villain", "neutral"] as const) {
    const rate: Record<CampKind, [number, number]> = { hero: [0, 0], villain: [0, 0], neutral: [0, 0] };
    for (const n of sizes)
      for (let k = 0; k < N; k++) {
        const g = play(n, (camp) => (camp === side ? DEFAULT_PROFILE : NAIVE));
        for (const p of g?.players ?? []) {
          rate[p.camp!][0]++;
          if (g!.winners!.includes(p.id)) rate[p.camp!][1]++;
        }
      }
    const pct = (c: CampKind) => `${config.camps[c].name} ${Math.round((100 * rate[c][1]) / (rate[c][0] || 1))}%`;
    console.log(`  ${(side ? config.camps[side].name : "tous naïfs").padEnd(20)} : ${pct("hero")} | ${pct("villain")} | ${pct("neutral")}`);
  }
  process.exit(0);
}

console.log(`${config.name} : ${N} parties par taille de table${reveal ? " (mode révélation)" : ""}`);
/** Par personnage : somme des écarts (victoire − taux de victoire moyen de son camp à cette table), parties, KO. */
const charStats: Record<string, { edge: number; games: number; ko: number }> = {};
for (const n of sizes) {
  const wins: Record<CampKind, number> = { hero: 0, villain: 0, neutral: 0 };
  const neutralSeats = { total: 0, won: 0 };
  let turns = 0, stuck = 0;
  const turnList: number[] = [];
  const objs: Record<string, [number, number]> = {};
  const seats: { char: string; camp: CampKind; won: boolean; ko: boolean }[] = [];
  for (let k = 0; k < N; k++) {
    const g = play(n);
    if (!g) { stuck++; continue; }
    const w = g.winners!;
    const winCamp = g.players.find((p) => w.includes(p.id) && p.camp !== "neutral")?.camp;
    if (winCamp) wins[winCamp]++;
    for (const p of g.players.filter((p) => p.camp === "neutral")) { neutralSeats.total++; if (w.includes(p.id)) neutralSeats.won++; const o = (objs[p.objectiveId!] ??= [0, 0]); o[0]++; if (w.includes(p.id)) o[1]++; }
    for (const p of g.players) seats.push({ char: p.characterId!, camp: p.camp!, won: w.includes(p.id), ko: p.ko });
    const st = g.view("p0").stats!;
    turns += st.turns; turnList.push(st.turns);
  }
  const campRate = (c: CampKind) => {
    const l = seats.filter((x) => x.camp === c);
    return l.length ? l.filter((x) => x.won).length / l.length : 0;
  };
  const rates = { hero: campRate("hero"), villain: campRate("villain"), neutral: campRate("neutral") };
  for (const x of seats) {
    const c = (charStats[x.char] ??= { edge: 0, games: 0, ko: 0 });
    c.edge += (x.won ? 1 : 0) - rates[x.camp];
    c.games++;
    if (x.ko) c.ko++;
  }
  turnList.sort((a, b) => a - b);
  const pct = (x: number) => ((100 * x) / N).toFixed(0).padStart(3) + "%";
  console.log(`${n} joueurs : héros ${pct(wins.hero)} | méchants ${pct(wins.villain)} | neutres gagnants ${neutralSeats.total ? ((100 * neutralSeats.won) / neutralSeats.total).toFixed(0) : "-"}% | tours moyens ${(turns / N).toFixed(0)} (médiane ${turnList[N >> 1]}, p90 ${turnList[Math.floor(N * 0.9)]}) | bloquées ${stuck} | ${Object.entries(objs).map(([k, [a, b]]) => (config.objectives.find((o) => o.id === k)?.name ?? k) + " " + Math.round((100 * b) / a) + "%").join(" ")}`);
}

console.log("\nPersonnages (écart au taux de victoire de leur camp, toutes tables) :");
for (const [id, c] of Object.entries(charStats).sort((a, b) => b[1].edge / b[1].games - a[1].edge / a[1].games)) {
  const name = config.characters.find((x) => x.id === id)?.name ?? id;
  const edge = (100 * c.edge) / c.games;
  console.log(`  ${name.padEnd(24)} ${(edge >= 0 ? "+" : "") + edge.toFixed(1)} pts | KO ${((100 * c.ko) / c.games).toFixed(0)}%`);
}
