import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { validateConfig } from "../src/shared/config";
import { makeT } from "../src/shared/texts";
import type { GameConfig } from "../src/shared/types";

const config: GameConfig = JSON.parse(
  readFileSync(new URL("../examples/chalet-maudit.json", import.meta.url), "utf8"),
);
const withBoard = (board: unknown) => ({ ...config, theme: { ...config.theme, board } }) as GameConfig;

describe("décor du plateau", () => {
  it("est facultatif, et l'exemple garde son chalet", () => {
    expect(validateConfig(withBoard(undefined))).toEqual([]);
    expect(validateConfig(config)).toEqual([]);
    expect(config.theme?.board).toEqual({
      top: "snowyRoof", walls: ["planks", "stripes", "stone"], floor: "planks", links: "stairs",
    });
  });

  it("accepte un autre univers et refuse les valeurs inconnues", () => {
    expect(validateConfig(withBoard({ top: "flat", walls: ["plain", "plain", "stone"], links: "ladder" }))).toEqual([]);
    for (const bad of [null, [], "roof", { top: "igloo" }, { floor: "lave" }, { links: "ascenseur" }, { topImage: 3 },
      { walls: ["plain"] }, { walls: ["plain", "plain", "bois"] }, { walls: ["plain", null, "plain"] }])
      expect(validateConfig(withBoard(bad)), JSON.stringify(bad)).toHaveLength(1);
  });
});

describe("neutralité", () => {
  it("les phrases propres au chalet viennent de son fichier, pas des textes par défaut", () => {
    const own = makeT(config.theme?.texts);
    const base = makeT();
    for (const k of ["logNap", "logRerollMiss", "logVengeful", "logSevenLost"] as const)
      expect(own(k)).not.toBe(base(k));
  });

  it("le moteur ne cite aucun nom ni identifiant de l'exemple", () => {
    const words = [
      ...config.rooms.flatMap((r) => [r.id, r.name]),
      ...config.decks.flatMap((d) => [d.name, ...d.cards.flatMap((c) => [c.id, c.name])]),
      ...config.characters.flatMap((c) => [c.id, c.name]),
      ...Object.values(config.camps).map((c) => c.name),
    ];
    const dir = new URL("../src/server/", import.meta.url);
    const code = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
    const quoted = new Set([...code.matchAll(/["'`]([^"'`\n]+)["'`]/g)].map((m) => m[1]));
    expect(words.filter((w) => quoted.has(w))).toEqual([]);
  });
});
