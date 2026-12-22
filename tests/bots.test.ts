import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game as RevealGame, GameError } from "../src/server/engine";

/**
 * Ces tests choisissent des personnages précis : ils jouent sans le tirage au sort du mode révélation
 * (le seul mode proposé aux joueurs, testé dans reveal.test.ts).
 */
class Game extends RevealGame {
  constructor(...args: ConstructorParameters<typeof RevealGame>) {
    super(...args);
    this.settings = { ...this.settings, revealMode: false };
  }
}
import { playBotStep } from "../src/server/bot";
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

function soloWithBots(bots: number, seed = 1) {
  const g = new Game("BOTS", config, seeded(seed));
  g.join("me", "Adrien");
  g.pickCharacter("me", config.characters[0].id);
  for (let i = 0; i < bots; i++) g.addBot("me");
  return g;
}

describe("bots", () => {
  it("l'hôte ajoute des bots qui prennent chacun un personnage libre", () => {
    const g = soloWithBots(4);
    const bots = g.players.filter((p) => p.bot);
    expect(bots).toHaveLength(4);
    const chars = g.players.map((p) => p.characterId);
    expect(new Set(chars).size).toBe(5);
    expect(chars.every(Boolean)).toBe(true);
    const v = g.view("me");
    expect(v.players.filter((p) => p.bot).map((p) => p.name)).toEqual(["Bot 1", "Bot 2", "Bot 3", "Bot 4"]);
  });

  it("seul l'hôte gère les bots, et seulement dans le salon", () => {
    const g = soloWithBots(1);
    g.join("friend", "Ami");
    expect(() => g.addBot("friend")).toThrow(GameError);
    expect(() => g.removeBot("friend", "bot-1")).toThrow(GameError);
    expect(() => g.removeBot("me", "friend")).toThrow(GameError);
    g.removeBot("me", "bot-1");
    expect(g.players.some((p) => p.bot)).toBe(false);
    g.pickCharacter("friend", config.characters[1].id);
    g.addBot("me");
    g.addBot("me");
    g.start("me");
    expect(() => g.addBot("me")).toThrow(GameError);
  });

  it("un humain peut prendre le personnage d'un bot : le bot en change", () => {
    const g = soloWithBots(3);
    const bot = g.players.find((p) => p.bot)!;
    const wanted = bot.characterId!;
    g.join("friend", "Ami");
    g.pickCharacter("friend", wanted);
    expect(g.players.find((p) => p.id === "friend")!.characterId).toBe(wanted);
    expect(bot.characterId).not.toBe(wanted);
    expect(bot.characterId).toBeTruthy();
    const chars = g.players.map((p) => p.characterId);
    expect(new Set(chars).size).toBe(chars.length);
  });

  it("pas de bots sans humain, et l'hôte reste un humain", () => {
    const g = soloWithBots(2);
    g.join("friend", "Ami");
    g.leave("me");
    expect(g.hostId).toBe("friend");
    g.leave("friend");
    expect(g.players).toHaveLength(0);
  });

  it("on peut jouer seul contre des bots jusqu'à la fin, quelle que soit la taille de table", () => {
    for (let bots = 3; bots <= 9; bots++) {
      for (let seed = 1; seed <= 15; seed++) {
        const g = soloWithBots(bots, seed * 31 + bots);
        g.start("me");
        let steps = 0;
        while (g.phase !== "over" && steps++ < 5000) {
          // L'humain joue ici avec le même cerveau que les bots.
          expect(playBotStep(g, seeded(seed + steps))).toBe(true);
        }
        expect(g.phase).toBe("over");
        expect(g.waitingFor).toEqual([]);
      }
    }
    // Plus d'une centaine de parties entières : la CI dépasse parfois les 5 s par défaut.
  }, 30000);

  it("un bot ne connaît pas les camps cachés des autres", () => {
    const g = soloWithBots(4);
    g.start("me");
    const v = g.view("bot-1");
    const hidden = v.players.filter((p) => p.id !== "bot-1" && !p.revealed);
    expect(hidden.every((p) => p.camp === null)).toBe(true);
  });
});

describe("bots et pouvoirs de personnage", () => {
  it("un bot utilise les pouvoirs que le fichier donne à son camp, quels qu'ils soient", () => {
    // Pouvoirs échangés entre camps : le bot ne doit pas supposer « méchant = double attaque ».
    const custom: GameConfig = structuredClone(config);
    const next = { hero: "villain", villain: "neutral", neutral: "hero" } as const;
    for (const power of custom.characters.flatMap((c) => c.powers)) if (power.camp) power.camp = next[power.camp];
    const used = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const g = new Game("BOTS", custom, seeded(seed));
      g.join("me", "Adrien");
      g.pickCharacter("me", custom.characters[0].id);
      for (let i = 0; i < 6; i++) g.addBot("me");
      g.start("me");
      let steps = 0;
      while (g.phase !== "over" && steps++ < 5000) expect(playBotStep(g, seeded(seed * 7 + steps))).toBe(true);
      expect(g.phase).toBe("over");
      for (const p of g.players) {
        const powers = custom.characters.find((c) => c.id === p.characterId)!.powers;
        p.uses.forEach((n, i) => n && used.add((powers[i] as { do: { type: string }[] }).do[0].type));
      }
    }
    for (const type of ["heal", "boostAttack", "stealItem"]) expect(used).toContain(type);
  });

  it("un bot coincé passe son tour au lieu de bloquer la partie", () => {
    const g = soloWithBots(4);
    g.start("me");
    while (!g.current!.bot) playBotStep(g);
    const id = g.current!.id;
    expect(g.skipTurn(id)).toBe(true);
    expect(g.current!.id).not.toBe(id);
    expect(g.skipTurn("me")).toBe(false);
  });
});
