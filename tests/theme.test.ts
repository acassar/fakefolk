import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { validateConfig } from "../src/shared/config";
import { makeT } from "../src/shared/texts";
import type { GameConfig } from "../src/shared/types";

const config: GameConfig = JSON.parse(
  readFileSync(new URL("fixtures/theme-chalet.json", import.meta.url), "utf8"),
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
    for (const bad of [null, [], "roof", { top: "igloo" }, { floor: "lave" }, { links: "ascenseur" }, { topImage: 3 }, { topImage: "toit.png" }, { topImage: "http://exemple/toit.png" },
      { walls: ["plain"] }, { walls: ["plain", "plain", "bois"] }, { walls: ["plain", null, "plain"] }])
      expect(validateConfig(withBoard(bad)), JSON.stringify(bad)).toHaveLength(1);
  });
});

describe("neutralité", () => {
  it("les phrases propres au chalet viennent de son fichier, pas des textes par défaut", () => {
    const own = makeT(config.theme?.texts);
    const base = makeT();
    for (const k of ["logRerollMiss", "logSevenLost"] as const) expect(own(k)).not.toBe(base(k));
    const lines = config.characters.flatMap((c) => c.powers.flatMap((p) => p.log ?? []));
    expect(lines).toEqual(["{name} fait la sieste.", "{name} a la rancune tenace !"]);
  });

  it("le moteur et le code partagé ne citent aucun nom ni identifiant de l'exemple", () => {
    const words = [
      ...config.rooms.flatMap((r) => [r.id, r.name]),
      ...config.decks.flatMap((d) => [d.name, ...d.cards.flatMap((c) => [c.id, c.name])]),
      ...config.characters.flatMap((c) => [c.id, c.name]),
      ...Object.values(config.camps).map((c) => c.name),
    ];
    const code = ["../src/server/", "../src/shared/"].flatMap((d) => {
      const dir = new URL(d, import.meta.url);
      return readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(new URL(f, dir), "utf8"));
    }).join("\n").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    // Une alternative par type de guillemet : une apostrophe dans "l'hôte" ne décale pas la lecture.
    const literal = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
    const quoted = [...code.matchAll(literal)].map((m) => m[1] ?? m[2] ?? m[3]);
    // Les noms en plusieurs mots sont aussi cherchés à l'intérieur des phrases.
    const proper = words.filter((w) => w.includes(" "));
    expect(words.filter((w) => quoted.includes(w))).toEqual([]);
    expect(proper.filter((w) => quoted.some((q) => q.includes(w)))).toEqual([]);
  });
});
