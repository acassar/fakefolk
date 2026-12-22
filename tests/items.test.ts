import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game } from "../src/server/engine";
import type { GameConfig } from "../src/shared/types";

const config: GameConfig = JSON.parse(
  readFileSync(new URL("../examples/chalet-maudit.json", import.meta.url), "utf8"),
);

describe("objets", () => {
  it("voler un objet « PV max » ne blesse pas le voleur", () => {
    const g = new Game("TEST", config, () => 0.5);
    for (let i = 0; i < 4; i++) g.join(`p${i}`, `J${i}`);
    g.settings = { ...g.settings, revealMode: false }; // sans distribution animée à attendre
    for (let i = 0; i < 4; i++) g.pickCharacter(`p${i}`, config.characters[i].id);
    g.start("p0");
    const [thief, victim] = g.players;
    const powers = config.characters.find((c) => c.id === thief.characterId)!.powers;
    const power = powers.findIndex((p) => "do" in p && p.do[0].type === "stealItem");
    const camp = powers[power].camp!;
    Object.assign(thief, { camp, revealed: true, hp: thief.maxHp - 4 });
    const config_ = { id: "charm", name: "Porte-bonheur", text: "", item: { maxHp: 3 } };
    const charm = { deck: "test", id: "charm", name: "Porte-bonheur", text: "", config: config_ };
    victim.items = [charm];
    victim.maxHp += 3;
    g.order = [thief.id, ...g.order.filter((id) => id !== thief.id)];
    g.currentIdx = 0;
    const before = { hp: thief.hp, maxHp: thief.maxHp };

    g.act(thief.id, { type: "power", power, target: victim.id });

    expect(thief.items).toEqual([charm]);
    expect(thief.maxHp).toBe(before.maxHp + 3);
    expect(thief.hp).toBe(before.hp + 3);
    expect(g.view("p0").players.find((p) => p.id === thief.id)!.damage).toBe(4);
  });
});
