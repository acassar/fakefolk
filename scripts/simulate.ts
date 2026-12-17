import { readFileSync } from "node:fs";
import { Game, GameError } from "../src/server/engine";
import { MAX_PLAYERS, MIN_PLAYERS, validateConfig } from "../src/shared/config";
import type { Action, GameConfig, CampKind } from "../src/shared/types";

/**
 * Simule des parties entre robots pour estimer l'équilibre d'un fichier de configuration.
 *   npm run simulate -- [fichier.json] [nombre de parties par taille de table]
 * Les robots sont simples (ils attaquent les ennemis connus, sinon au hasard dans leur aile) :
 * les chiffres donnent une tendance, pas une vérité.
 */
const file = process.argv[2] ?? new URL("../examples/chalet-maudit.json", import.meta.url).pathname;
const config: GameConfig = JSON.parse(readFileSync(file, "utf8"));
const errors = validateConfig(config);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}

function bot(g: Game): Action {
  const v = g.view(g.current!.id);
  const me = v.players.find((p) => p.id === v.you)!;
  const myCamp = me.camp!;
  const rnd = Math.random;
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const others = v.players.filter((p) => !p.ko && p.id !== v.you);
  const enemy = (p: typeof me) => p.camp !== null && p.camp !== myCamp && (myCamp !== "neutral");
  const ally = (p: typeof me) => p.camp === myCamp && myCamp !== "neutral";
  const wingOf = (room: string | null) => v.wings.findIndex((w) => room && w.includes(room));
  const inWing = others.filter((p) => p.room && wingOf(p.room) === wingOf(me.room));
  const lowHp = me.hp <= Math.max(3, me.maxHp / 3);
  const hostileTarget = (list: typeof others) => {
    const e = list.filter(enemy);
    if (e.length) return pick(e);
    const unknown = list.filter((p) => !ally(p));
    return unknown.length ? pick(unknown) : null;
  };
  switch (v.phase) {
    case "move":
      if (!me.revealed && myCamp === "hero" && lowHp && !me.campPowerUsed) return { type: "reveal" };
      if (me.revealed && myCamp === "hero" && !me.campPowerUsed && lowHp) return { type: "campPower" };
      return { type: "roll" };
    case "chooseRoom": {
      const rooms = config.rooms.filter((r) => r.id !== me.room);
      const heal = rooms.find((r) => r.effect.type === "heal");
      return { type: "chooseRoom", room: (lowHp && heal ? heal : pick(rooms)).id };
    }
    case "room": {
      const room = config.rooms.find((r) => r.id === me.room)!;
      if (room.effect.type === "hurtOrHeal") {
        const t = hostileTarget(others);
        if (lowHp || !t) return { type: "useRoom", mode: "heal" };
        return { type: "useRoom", mode: "hurt", target: t.id };
      }
      return { type: "useRoom" };
    }
    case "cardTarget": {
      const pc = v.pendingCard!;
      const ts = v.players.filter((p) => pc.targets.includes(p.id));
      const card = config.decks.flatMap((d) => d.cards).find((c) => c.id === pc.id)!;
      if (card.effect.type === "healTargetAndSelf") {
        const a = ts.filter(ally);
        return { type: "cardTarget", target: (a.length ? pick(a) : pick(ts)).id };
      }
      const t = hostileTarget(ts) ?? pick(ts);
      return { type: "cardTarget", target: t.id };
    }
    case "attack": {
      const t = hostileTarget(inWing);
      if (!t) return { type: "endTurn" };
      if (myCamp === "neutral") {
        // Les neutres attaquent surtout pour leur objectif.
        const obj = config.objectives.find((o) => o.id === me.objectiveId);
        if (obj?.effect === "survive" && rnd() < 0.6) return { type: "endTurn" };
        if (obj?.effect === "koOnOwnTurn" && t.hp > 4 && rnd() < 0.3) return { type: "endTurn" };
      }
      if (myCamp === "villain" && !me.revealed && t.hp <= 6 && rnd() < 0.5) return { type: "reveal" };
      if (myCamp === "villain" && me.revealed && !me.campPowerUsed && !v.doubleAttack) return { type: "campPower" };
      if (myCamp === "neutral" && !me.revealed && rnd() < 0.05 && others.some((p) => p.items.length)) return { type: "reveal" };
      if (myCamp === "neutral" && me.revealed && !me.campPowerUsed) {
        const rich = others.find((p) => p.items.length);
        if (rich) return { type: "campPower", target: rich.id };
      }
      return { type: "attack", target: t.id };
    }
  }
  throw new Error("phase " + v.phase);
}

const N = Number(process.argv[3] ?? 1000);
console.log(`${config.name} : ${N} parties par taille de table`);
for (let n = MIN_PLAYERS; n <= Math.min(MAX_PLAYERS, config.characters.length); n++) {
  const wins: Record<CampKind, number> = { hero: 0, villain: 0, neutral: 0 };
  const neutralSeats = { total: 0, won: 0 };
  let turns = 0, stuck = 0;
  const turnList: number[] = [];
  const objs: Record<string, [number, number]> = {};
  for (let k = 0; k < N; k++) {
    const g = new Game("SIM", config, Math.random);
    const chars = [...config.characters].sort(() => Math.random() - 0.5);
    for (let i = 0; i < n; i++) { g.join("p" + i, "J" + i); g.pickCharacter("p" + i, chars[i].id); }
    g.start("p0");
    let steps = 0;
    while (g.phase !== "over" && steps++ < 5000) {
      const id = g.current!.id;
      try {
        g.act(id, bot(g));
        if (Math.random() < 0.02) { const t = g.players.find((p) => p.id !== id)!; try { g.act(id, { type: "spy", target: t.id }); } catch {} }
      } catch (e) { if (!(e instanceof GameError)) throw e; try { g.act(id, { type: "endTurn" }); } catch { g.act(id, { type: "roll" }); } }
    }
    if (g.phase !== "over") { stuck++; continue; }
    const w = g.winners!;
    const winCamp = g.players.find((p) => w.includes(p.id) && p.camp !== "neutral")?.camp;
    if (winCamp) wins[winCamp]++;
    for (const p of g.players.filter((p) => p.camp === "neutral")) { neutralSeats.total++; if (w.includes(p.id)) neutralSeats.won++; const o = (objs[p.objectiveId!] ??= [0, 0]); o[0]++; if (w.includes(p.id)) o[1]++; }
    const st = g.view("p0").stats!;
    turns += st.turns; turnList.push(st.turns);
  }
  turnList.sort((a, b) => a - b);
  const pct = (x: number) => ((100 * x) / N).toFixed(0).padStart(3) + "%";
  console.log(`${n} joueurs : héros ${pct(wins.hero)} | méchants ${pct(wins.villain)} | neutres gagnants ${neutralSeats.total ? ((100 * neutralSeats.won) / neutralSeats.total).toFixed(0) : "-"}% | tours moyens ${(turns / N).toFixed(0)} (médiane ${turnList[N >> 1]}, p90 ${turnList[Math.floor(N * 0.9)]}) | bloquées ${stuck} | ${Object.entries(objs).map(([k, [a, b]]) => (config.objectives.find((o) => o.id === k)?.name ?? k) + " " + Math.round((100 * b) / a) + "%").join(" ")}`);
}
