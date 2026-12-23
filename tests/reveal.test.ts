import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game, GameError } from "../src/server/engine";
import { playBotStep } from "../src/server/bot";
import { DEAL_MS } from "../src/shared/config";
import type { GameConfig } from "../src/shared/types";

const config: GameConfig = JSON.parse(
  readFileSync(new URL("fixtures/theme-chalet.json", import.meta.url), "utf8"),
);

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

/** Salon en mode révélation, avec une horloge qu'on avance à la main. */
function lobby(humans: number, bots = 0, seed = 1, cfg = config) {
  const clock = { now: 1_000 };
  const g = new Game("REVL", cfg, seeded(seed), () => clock.now);
  for (let i = 0; i < humans; i++) g.join(`p${i}`, `J${i}`);
  for (let i = 0; i < bots; i++) g.addBot("p0");
  return { g, clock };
}

/** Salon en mode révélation (le seul mode du jeu). */
describe("mode révélation", () => {
  it("seul l'hôte l'active, et seulement dans le salon", () => {
    const g = new Game("REVL", config, seeded(1));
    g.join("p0", "Hôte");
    g.join("p1", "Ami");
    expect(() => g.setRevealMode("p1", true)).toThrow(GameError);
    g.setRevealMode("p0", true);
    expect(g.view("p1").settings.revealMode).toBe(true);
  });

  it("c'est le mode par défaut : on ne choisit pas son personnage, il est tiré au hasard au lancement", () => {
    const g = new Game("REVL", config, seeded(2));
    for (let i = 0; i < 4; i++) g.join(`p${i}`, `J${i}`);
    expect(g.view("p0").settings.revealMode).toBe(true);
    expect(() => g.pickCharacter("p1", config.characters[5].id)).toThrow(GameError);
    g.start("p0");
    const chars = g.players.map((p) => p.characterId);
    expect(chars.every(Boolean)).toBe(true);
    expect(new Set(chars).size).toBe(4);
    expect(g.players.every((p) => p.camp)).toBe(true);
  });

  it("le tirage change d'une partie à l'autre", () => {
    const deals = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const { g } = lobby(4, 0, seed);
      g.start("p0");
      deals.add(g.players.map((p) => p.characterId).join(","));
    }
    expect(deals.size).toBeGreaterThan(6);
  });

  it("le tirage est équitable : chaque place a les mêmes chances pour chaque camp et chaque personnage", () => {
    const n = 6, games = 3000;
    const camp = new Map<string, number>(), char = new Map<string, number>(), first = Array(n).fill(0);
    for (let k = 0; k < games; k++) {
      const { g } = lobby(n, 0, k + 1);
      g.start("p0");
      g.players.forEach((pl, i) => {
        camp.set(`${i}:${pl.camp}`, (camp.get(`${i}:${pl.camp}`) ?? 0) + 1);
        char.set(`${i}:${pl.characterId}`, (char.get(`${i}:${pl.characterId}`) ?? 0) + 1);
      });
      first[g.players.findIndex((pl) => pl.id === g.view("p0").order[0])]++;
    }
    // À 6 joueurs : 2 héros, 2 méchants, 2 neutres. Chaque place devrait tomber 1 fois sur 3 dans chaque camp.
    for (let i = 0; i < n; i++)
      for (const c of ["hero", "villain", "neutral"]) expect(Math.abs(camp.get(`${i}:${c}`)! / games - 1 / 3)).toBeLessThan(0.04);
    for (let i = 0; i < n; i++)
      for (const c of config.characters) expect(Math.abs(char.get(`${i}:${c.id}`)! / games - 1 / config.characters.length)).toBeLessThan(0.025);
    for (const f of first) expect(Math.abs(f / games - 1 / n)).toBeLessThan(0.03);
  });

  it("chacun ne voit que son propre camp après la distribution", () => {
    const { g } = lobby(5);
    g.start("p0");
    const v = g.view("p1");
    expect(v.players.find((p) => p.id === "p1")!.camp).not.toBeNull();
    expect(v.players.filter((p) => p.id !== "p1").every((p) => p.camp === null)).toBe(true);
    expect(v.log.some((l) => l.private && l.text.includes("Tu as tiré"))).toBe(true);
  });

  it("l'objectif d'un neutre devient public quand il se révèle, pas avant", () => {
    const { g, clock } = lobby(5);
    g.start("p0");
    clock.now += DEAL_MS;
    const neutral = g.players.find((p) => p.camp === "neutral")!;
    const other = g.players.find((p) => p !== neutral)!;
    const seen = () => g.view(other.id).players.find((p) => p.id === neutral.id)!.objectiveId;
    expect(neutral.objectiveId).toBeTruthy();
    expect(seen()).toBeNull();
    g.act(neutral.id, { type: "reveal" });
    expect(seen()).toBe(neutral.objectiveId);
  });

  it("le personnage des autres reste caché jusqu'à leur révélation, PV compris", () => {
    const { g, clock } = lobby(5);
    g.start("p0");
    clock.now += DEAL_MS;
    const others = (id: string) => g.view(id).players.filter((p) => p.id !== id);
    const mine = g.view("p1").players.find((p) => p.id === "p1")!;
    expect(mine.characterId).toBeTruthy();
    expect(mine.hp).toBeGreaterThan(0);
    for (const p of others("p1")) {
      expect(p.characterId).toBeNull();
      expect(p.hp).toBeNull();
      expect(p.maxHp).toBeNull();
      expect(p.damage).toBe(0);
    }
    // Les spectateurs ne voient rien non plus.
    g.spectate("spy", "Curieux");
    expect(g.view("spy").players.every((p) => p.characterId === null)).toBe(true);

    // Quelques tours : le journal ne doit jamais nommer un personnage caché.
    for (let k = 0; k < 40 && g.phase !== "over"; k++) {
      const cur = g.current!;
      if (cur.revealed) { playBotStep(g, seeded(k)); continue; }
      for (const a of [{ type: "roll" }, { type: "useRoom", mode: "heal" }, { type: "skipRoom" }, { type: "endTurn" }] as const) {
        try { g.act(cur.id, a as never); } catch { /* action impossible à ce moment */ }
        if (g.current!.id !== cur.id) break;
      }
      if (g.current!.id === cur.id && g.decision) g.act(cur.id, { type: "choose", option: g.decision.options[0].id });
      if (g.current!.id === cur.id && g.phase === "attack") g.act(cur.id, { type: "endTurn" });
    }
    const names = g.players.filter((p) => !p.revealed).map((p) => config.characters.find((c) => c.id === p.characterId)!.name);
    const publicLog = g.view("spy").log.map((l) => l.text).join("\n");
    for (const n of names) expect(publicLog).not.toContain(n);

    // Une fois révélé, tout le monde voit le personnage.
    const cur = g.current!;
    if (g.phase !== "over" && !cur.revealed) {
      g.act(cur.id, { type: "reveal" });
      const seen = g.view("spy").players.find((p) => p.id === cur.id)!;
      expect(seen.characterId).toBe(cur.characterId);
      expect(seen.hp).toBe(cur.hp);
    }
  });

  it("personne ne joue pendant la distribution, et le chrono du tour attend la fin", () => {
    const { g, clock } = lobby(4);
    g.setTurnSeconds("p0", 60);
    g.start("p0");
    const cur = g.current!.id;
    expect(g.view(cur).dealRemainingMs).toBe(DEAL_MS);
    expect(() => g.act(cur, { type: "roll" })).toThrow(/distribution/);
    expect(g.view(cur).turnRemainingMs).toBe(DEAL_MS + 60_000);
    clock.now += DEAL_MS;
    expect(g.view(cur).dealRemainingMs).toBeNull();
    g.act(cur, { type: "roll" });
    expect(g.phase).not.toBe("move");
  });

  it("un bot ne passe pas son tour pendant la distribution", () => {
    const { g, clock } = lobby(1, 4);
    g.start("p0");
    const before = g.current!.id;
    if (g.current!.bot) expect(playBotStep(g)).toBe(false);
    expect(g.current!.id).toBe(before);
    clock.now += DEAL_MS;
    if (g.current!.bot) expect(playBotStep(g)).toBe(true);
  });

  it("le trait dort tant que le joueur ne s'est pas révélé", () => {
    // Tout le monde a la sieste : facile à tester quel que soit le tirage.
    const napping: GameConfig = {
      ...config,
      characters: config.characters.map((c) => ({
        ...c, powers: [{ name: "Sieste", text: "", when: "insteadOfMove", do: [{ type: "heal", who: "self", amount: 2 }] }],
      })),
    };
    const { g, clock } = lobby(4, 0, 3, napping);
    g.start("p0");
    clock.now += DEAL_MS;
    const cur = g.current!.id;
    expect(g.view(cur).offers).toEqual([]);
    expect(() => g.act(cur, { type: "power", power: 0 })).toThrow(/pouvoir/);
    g.act(cur, { type: "reveal" });
    expect(g.view(cur).log.some((l) => l.text.includes("s'active"))).toBe(true);
    expect(g.view(cur).offers).toEqual([{ index: 0, targets: null }]);
    g.act(cur, { type: "power", power: 0 });
    expect(g.current!.id).not.toBe(cur);
  });

  it("les traits de combat aussi : « costaud » ne protège qu'une fois révélé", () => {
    const tough: GameConfig = {
      ...config,
      characters: config.characters.map((c) => ({ ...c, hp: 40, powers: [{ name: "Costaud", text: "", when: "passive", mods: { defense: 30 } }] })),
    };
    const { g, clock } = lobby(4, 0, 4, tough);
    g.start("p0");
    clock.now += DEAL_MS;
    // Tous dans la même pièce pour pouvoir s'attaquer.
    for (const p of g.players) p.room = g.wings[0][0];
    const attackUntilHit = (target: string) => {
      for (let k = 0; k < 50; k++) {
        const me = g.current!;
        const hpBefore = g.players.find((p) => p.id === target)!.hp;
        g.phase = "attack";
        if (me.id === target) { g.act(me.id, { type: "endTurn" }); continue; }
        g.act(me.id, { type: "attack", target });
        const ev = g.view(target).events.filter((e) => e.kind === "attack").at(-1) as { d6: number; d4: number };
        if (Math.abs(ev.d6 - ev.d4) > 0) return hpBefore - g.players.find((p) => p.id === target)!.hp;
      }
      throw new Error("aucune attaque réussie");
    };
    expect(attackUntilHit("p1")).toBeGreaterThan(0);
    const target = g.players.find((p) => p.id === "p1")!;
    target.revealed = true;
    expect(attackUntilHit("p1")).toBe(0);
  });

  it("les bots rejoignent sans personnage et en reçoivent un au lancement", () => {
    const { g } = lobby(1, 4);
    expect(g.players.filter((p) => p.bot).every((p) => p.characterId === null)).toBe(true);
    g.start("p0");
    expect(new Set(g.players.map((p) => p.characterId)).size).toBe(5);
  });

  it("pas plus de joueurs que de personnages", () => {
    const small: GameConfig = { ...config, characters: config.characters.slice(0, 4) };
    const { g } = lobby(1, 3, 1, small);
    expect(() => g.addBot("p0")).toThrow(GameError);
    g.join("p9", "Retard");
    expect(() => g.start("p0")).toThrow(/personnages/);
  });

  it("en coupant le mode, les bots reprennent un personnage et les humains choisissent", () => {
    const { g } = lobby(2, 3);
    g.setRevealMode("p0", false);
    expect(g.players.filter((p) => p.bot).every((p) => p.characterId)).toBe(true);
    expect(g.players.filter((p) => !p.bot).every((p) => p.characterId === null)).toBe(true);
    g.pickCharacter("p0", g.players.find((p) => p.bot)!.characterId!);
  });

  it("des parties entières entre bots se terminent", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const { g, clock } = lobby(1, 3 + (seed % 7), seed);
      g.players[0].bot = true; // l'hôte joue aussi en bot pour la simulation
      g.start("p0");
      clock.now += DEAL_MS;
      let steps = 0;
      while (g.phase !== "over" && steps++ < 5000) playBotStep(g, seeded(seed * 7));
      expect(g.phase).toBe("over");
    }
  });

  it("les bots finissent par se révéler pour réveiller leur trait", () => {
    let reveals = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const { g, clock } = lobby(1, 5, seed);
      g.players[0].bot = true;
      g.start("p0");
      clock.now += DEAL_MS;
      for (let k = 0; k < 120 && g.phase !== "over"; k++) playBotStep(g, seeded(seed));
      reveals += g.players.filter((p) => p.revealed && !p.ko).length;
    }
    expect(reveals).toBeGreaterThan(0);
  });
});

describe("mode révélation : le retardataire", () => {
  /** Partie lancée où le premier joueur de l'ordre a tiré le Retardataire. */
  function withLate() {
    const { g, clock } = lobby(4, 0, 3);
    g.start("p0");
    clock.now += DEAL_MS;
    const order = [...g.order];
    const late = g.players.find((p) => p.id === order[0])!;
    const holder = g.players.find((p) => p.characterId === "retard");
    if (holder && holder !== late) holder.characterId = late.characterId;
    late.characterId = "retard";
    return { g, order, late };
  }
  const finish = (g: Game) => {
    g.phase = "attack";
    g.act(g.current!.id, { type: "endTurn" });
  };

  it("son trait dort avant la révélation : il joue à sa place et peut être attaqué", () => {
    const { g, order, late } = withLate();
    expect(g.current!.id).toBe(late.id);
    finish(g);
    const attacker = g.current!;
    expect(g.view(attacker.id).players.find((p) => p.id === late.id)!.notArrived).toBe(false);
    expect(g.order).toEqual(order);
  });

  it("une fois révélé, il passe en dernier au tour de table suivant, sans que personne ne saute son tour", () => {
    const { g, order, late } = withLate();
    g.act(late.id, { type: "reveal" });
    const seen: string[] = [];
    for (let k = 0; k < 7; k++) {
      finish(g);
      seen.push(g.current!.id);
    }
    // Chacun joue une fois entre deux tours du retardataire, qui finit chaque tour de table.
    expect(seen).toEqual([order[1], order[2], order[3], late.id, order[1], order[2], order[3]]);
    expect(g.order).toEqual([order[1], order[2], order[3], late.id]);
  });

  it("une fois révélé, on ne peut pas l'attaquer avant son tour suivant", () => {
    const { g, late } = withLate();
    g.act(late.id, { type: "reveal" });
    finish(g);
    const attacker = g.players.find((p) => p.id === g.current!.id)!;
    attacker.room = late.room = g.wings[0][0];
    g.phase = "attack";
    expect(g.view(attacker.id).players.find((p) => p.id === late.id)!.notArrived).toBe(true);
    expect(() => g.act(attacker.id, { type: "attack", target: late.id })).toThrow(/pas encore arrivé/);
    // Son tour revient : il est arrivé, on peut l'attaquer.
    while (g.current!.id !== late.id) finish(g);
    finish(g);
    expect(g.view(g.current!.id).players.find((p) => p.id === late.id)!.notArrived).toBe(false);
  });
});

describe("but des camps", () => {
  it("le nombre de KO visé par les méchants remplace {kos}", async () => {
    const { campGoal } = await import("../src/shared/config");
    expect(campGoal(config, "villain", 9)).toContain("4 personnages hors des Possédés");
    expect(campGoal(config, "villain", 8)).toContain("3 personnages hors des Possédés");
    expect(campGoal(config, "hero", 3)).not.toContain("{kos}");
  });
});
