import { describe, expect, it } from "vitest";
import example from "../examples/chalet-maudit.json";
import { campGoal, validateConfig } from "../src/shared/config";
import { atTable, textAt } from "../src/shared/tableText";
import type { GameConfig } from "../src/shared/types";

const config = example as unknown as GameConfig;

describe("textes selon la taille de la table", () => {
  it("ne garde que la version de la table en cours", () => {
    const s = "Au moins {4-5:2|6+:3} Ragots ({4-5:une fois|6+:deux fois}).";
    expect(textAt(s, 5)).toBe("Au moins 2 Ragots (une fois).");
    expect(textAt(s, 8)).toBe("Au moins 3 Ragots (deux fois).");
    // Dans un salon pas encore rempli, on lit la version de la plus petite table.
    expect(textAt(s, 1)).toBe(textAt(s, 4));
  });

  it("laisse les autres accolades en place", () => {
    expect(textAt("{name} perd {amount} {hp} : {kos}", 6)).toBe("{name} perd {amount} {hp} : {kos}");
  });

  it("l'exemple n'annonce plus la règle d'une autre table", () => {
    for (let players = 4; players <= 10; players++)
      expect(JSON.stringify(atTable(config, players))).not.toMatch(/\{\d|à \d+ joueurs/);
    expect(campGoal(config, "villain", 4)).toContain("2 personnages");
  });

  it("refuse un passage qui oublie une taille de table", () => {
    expect(validateConfig(config)).toEqual([]);
    expect(validateConfig({ ...config, description: "{4-5:peu}" }).join()).toContain("{4-5:peu}");
  });
});
