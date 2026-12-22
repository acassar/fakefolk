import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game } from "../src/server/engine";
import { validateConfig } from "../src/shared/config";
import type { Condition } from "../src/shared/victory";
import type { GameConfig } from "../src/shared/types";

const config: GameConfig = JSON.parse(readFileSync(new URL("../examples/chalet-maudit.json", import.meta.url), "utf8"));

function seeded(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 4294967296), seed / 4294967296);
}

function start(cfg: GameConfig, n: number) {
  const g = new Game("TEST", cfg, seeded(2));
  g.join("p0", "J0");
  g.setRevealMode("p0", false);
  for (let i = 0; i < n; i++) {
    if (i) g.join(`p${i}`, `J${i}`);
    g.pickCharacter(`p${i}`, cfg.characters[i].id);
  }
  g.start("p0");
  return g;
}

/** Met KO ces joueurs puis laisse le moteur juger. */
function knockOut(g: Game, players: Game["players"]) {
  const engine = g as unknown as { damage(p: unknown, n: number, by: null): void };
  for (const p of players) engine.damage(p, 99, null);
}

const camp = (g: Game, k: string) => g.players.filter((p) => p.camp === k);

/** Une partie à cinq où l'unique neutre a l'objectif `all`. */
function withObjective(all: Condition[]) {
  const cfg = structuredClone(config);
  cfg.objectives = [{ id: "x", name: "X", text: "", all }];
  for (const c of cfg.characters) c.objective = "x";
  const g = start(cfg, 5);
  return { g, neutral: camp(g, "neutral")[0] };
}

describe("victoire des camps", () => {
  it("les méchants gagnent quand assez de joueurs hors de leur camp sont KO, selon la table", () => {
    for (const [n, goal] of [[8, 3], [9, 4]]) {
      const g = start(config, n);
      const others = [...camp(g, "neutral"), ...camp(g, "hero")];
      knockOut(g, others.slice(0, goal - 1));
      expect(g.phase).not.toBe("over");
      knockOut(g, [others[goal - 1]]);
      expect(g.phase).toBe("over");
      expect(g.winners).toEqual(expect.arrayContaining(camp(g, "villain").map((p) => p.id)));
    }
  });

  it("le fichier peut changer les conditions", () => {
    const cfg = structuredClone(config);
    cfg.camps.hero.win = [{ type: "ko", camp: "not-hero", min: 1 }];
    const g = start(cfg, 5);
    knockOut(g, [camp(g, "neutral")[0]]);
    expect(g.phase).toBe("over");
    expect(g.winners).toEqual(expect.arrayContaining(camp(g, "hero").map((p) => p.id)));
  });
});

describe("objectifs en briques", () => {
  const ends = (g: Game) => knockOut(g, camp(g, "villain"));

  it("chaque personnage neutre a l'objectif que lui donne le fichier", () => {
    const g = start(config, 10);
    for (const p of camp(g, "neutral"))
      expect(p.objectiveId).toBe(config.characters.find((c) => c.id === p.characterId)!.objective);
  });

  it("toutes les conditions doivent être vraies", () => {
    for (const [hp, won] of [[4, true], [5, false]] as const) {
      const { g, neutral } = withObjective([{ type: "alive" }, { type: "hp", max: 4 }, { type: "hidden" }]);
      neutral.hp = hp;
      ends(g);
      expect(g.winners!.includes(neutral.id)).toBe(won);
    }
  });

  it("premier KO de la partie", () => {
    for (const first of [true, false]) {
      const { g, neutral } = withObjective([{ type: "firstKo" }]);
      const hero = camp(g, "hero")[0];
      knockOut(g, first ? [neutral, hero] : [hero, neutral]);
      ends(g);
      expect(g.winners!.includes(neutral.id)).toBe(first);
    }
  });

  it("compter les cartes d'une pioche ou d'une étiquette", () => {
    const cfg = structuredClone(config);
    cfg.decks[0].cards[0].tags = ["animal"];
    const card = { deck: cfg.decks[0].id, id: "c", name: "C", text: "", config: cfg.decks[0].cards[0] };
    for (const [all, won] of [
      [[{ type: "count", what: "cardsPlayed", decks: [card.deck], min: 2 }], true],
      [[{ type: "count", what: "cardsPlayed", tag: "animal", max: 0 }], false],
      [[{ type: "count", what: "cardsGiven", min: 1 }], false],
    ] as [Condition[], boolean][]) {
      const { g, neutral } = withObjective(all);
      neutral.played.push(card, card);
      ends(g);
      expect(g.winners!.includes(neutral.id), JSON.stringify(all)).toBe(won);
    }
  });

  it("refuse un objectif mal écrit ou manquant", () => {
    const bad = (o: object) => validateConfig({ ...config, objectives: config.objectives.map((x, i) => (i ? x : { id: x.id, name: "X", text: "", ...o })) });
    expect(bad({ all: [{ type: "alive" }] })).toEqual([]);
    for (const o of [
      { effect: "survive" },
      { all: [] },
      { all: [{ type: "danse" }] },
      { all: [{ type: "count", what: "items" }] },
      { all: [{ type: "count", what: "cardsPlayed", decks: ["nulle"], min: 1 }] },
    ])
      expect(bad(o), JSON.stringify(o)).toHaveLength(1);
    const lost = structuredClone(config);
    delete lost.characters[0].objective;
    expect(validateConfig(lost).join()).toMatch(/objective/);
    expect(validateConfig({ ...config, villainKoGoal: {} }).join()).toMatch(/villainKoGoal/);
  });

  it("une carte secrète compte pour celui qui la subit", () => {
    const g = start(config, 5);
    const [from, to] = g.players;
    const deck = config.decks.find((d) => d.cards.some((c) => c.secret))!;
    const card = { deck: deck.id, id: "s", name: "S", text: "", config: deck.cards.find((c) => c.secret)! };
    (g as unknown as { resolveCard(h: unknown, c: unknown, t: unknown): void }).resolveCard(from, card, to);
    expect([from.played.length, from.given.length, to.played.length]).toEqual([0, 1, 1]);
  });

  it("dit clairement ce qui cloche dans un fichier mal formé", () => {
    for (const objectives of [[null], {}, ["x"]])
      expect(validateConfig({ ...config, objectives }).join()).toMatch(/objectives/);
    const camps = { ...config.camps, villain: { ...config.camps.villain, win: [{ type: "ko", camp: "hero", min: "all" }] } };
    expect(validateConfig({ ...config, camps }).join()).toMatch(/kos/);
  });
});
