import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game, GameError } from "../src/server/engine";
import { DEFAULT_PAWNS, pawnsOf } from "../src/shared/pawns";
import { validateConfig, MAX_PLAYERS } from "../src/shared/config";
import type { GameConfig, PawnConfig } from "../src/shared/types";

const config: GameConfig = JSON.parse(
  readFileSync(new URL("../examples/chalet-maudit.json", import.meta.url), "utf8"),
);

const ids = (g: Game) => g.players.map((p) => p.pawnId);

describe("pions", () => {
  it("chaque joueur et chaque bot reçoit d'office un pion différent", () => {
    const g = new Game("PION", config);
    g.join("a", "Adrien");
    g.join("b", "Bea");
    for (let i = 0; i < MAX_PLAYERS - 2; i++) g.addBot("a");
    expect(new Set(ids(g)).size).toBe(MAX_PLAYERS);
    expect(ids(g).every(Boolean)).toBe(true);
    expect(g.view("b").players.find((p) => p.id === "a")?.pawnId).toBe(DEFAULT_PAWNS[0].id);
  });

  it("un joueur choisit un pion libre dans le salon, et libère l'ancien", () => {
    const g = new Game("PION", config);
    g.join("a", "Adrien");
    g.join("b", "Bea");
    const old = g.players[0].pawnId;
    g.choosePawn("a", "viking");
    expect(g.players[0].pawnId).toBe("viking");
    expect(g.freePawns()).toContain(old);
    expect(() => g.choosePawn("b", "viking")).toThrow(GameError);
    expect(() => g.choosePawn("b", "dragon")).toThrow(GameError);
    expect(() => g.choosePawn("spectateur", "robot")).toThrow(GameError);
  });

  it("le pion reste visible de tous et ne change plus une fois la partie lancée", () => {
    const g = new Game("PION", config);
    g.join("a", "Adrien");
    g.choosePawn("a", "pirate");
    for (let i = 0; i < 3; i++) g.addBot("a");
    g.start("a");
    expect(() => g.choosePawn("a", "robot")).toThrow(GameError);
    // Personnage caché (mode révélation), mais le pion se voit : c'est ainsi qu'on se repère.
    const seen = g.view("bot-1").players.find((p) => p.id === "a")!;
    expect(seen.characterId).toBeNull();
    expect(seen.pawnId).toBe("pirate");
  });

  it("un thème peut fournir ses pions, vérifiés au chargement", () => {
    const own: PawnConfig[] = Array.from({ length: MAX_PLAYERS }, (_, i) => ({ id: `p${i}`, name: `Pion ${i}`, icon: "🙂" }));
    const themed = { ...config, theme: { ...config.theme, pawns: own } };
    expect(validateConfig(themed)).toEqual([]);
    expect(pawnsOf(themed).map((p) => p.id)).toEqual(own.map((p) => p.id));
    const g = new Game("PION", themed);
    g.join("a", "Adrien");
    expect(g.players[0].pawnId).toBe("p0");

    expect(validateConfig({ ...themed, theme: { pawns: own.slice(0, 3) } })).toHaveLength(1);
    expect(validateConfig({ ...themed, theme: { pawns: [...own.slice(1), own[1]] } })[0]).toMatch(/double/);
    expect(validateConfig({ ...themed, theme: { pawns: [{ id: "x" }, ...own.slice(1)] } })[0]).toMatch(/obligatoires/);
    expect(validateConfig({ ...themed, theme: { pawns: [{ id: "x", name: "X" }, ...own.slice(1)] } })[0]).toMatch(/figure/);
    const figures = own.map(({ id, name }) => ({ id, name, figure: "https://exemple.fr/p.png" }));
    expect(validateConfig({ ...themed, theme: { pawns: figures } })).toEqual([]);
    const withFirst = (extra: Partial<PawnConfig>) =>
      validateConfig({ ...themed, theme: { pawns: [{ ...figures[0], ...extra }, ...figures.slice(1)] } });
    expect(withFirst({ figure: "images/pion.png" })[0]).toMatch(/figure/);
    expect(withFirst({ attack: "https://exemple.fr/coup.gif" })[0]).toMatch(/SVG en ligne/);
  });

  it("les pions par défaut couvrent une table pleine, sans doublon", () => {
    expect(DEFAULT_PAWNS.length).toBeGreaterThanOrEqual(MAX_PLAYERS);
    expect(new Set(DEFAULT_PAWNS.map((p) => p.id)).size).toBe(DEFAULT_PAWNS.length);
    // Chaque figurine porte la couleur de son pion.
    for (const p of DEFAULT_PAWNS)
      for (const art of [p.figure, p.walk, p.attack, p.draw]) {
        expect(art?.startsWith("<svg") && art.includes("currentColor")).toBe(true);
        expect(art).not.toMatch(/undefined|NaN/);
      }
  });
});

describe("pions des bots", () => {
  it("prennent les derniers pions, les premiers restent aux humains", () => {
    const g = new Game("PION", config);
    g.join("a", "Adrien");
    g.addBot("a");
    g.addBot("a");
    expect(ids(g)).toEqual([DEFAULT_PAWNS[0].id, DEFAULT_PAWNS.at(-1)!.id, DEFAULT_PAWNS.at(-2)!.id]);
    g.join("b", "Bea");
    expect(g.players.at(-1)!.pawnId).toBe(DEFAULT_PAWNS[1].id);
  });
});
