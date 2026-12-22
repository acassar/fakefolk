import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game, GameError } from "../src/server/engine";
import { playBotStep } from "../src/server/bot";
import { DEAL_MS, validateConfig } from "../src/shared/config";
import { amountFor, modsErrors, powerErrors } from "../src/shared/powers";
import type { GameConfig } from "../src/shared/types";

/** Un second univers, sans rien du premier : la preuve que le moteur est neutre. */
const orbit: GameConfig = JSON.parse(readFileSync(new URL("fixtures/theme-orbite.json", import.meta.url), "utf8"));

function seeded(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 4294967296), seed / 4294967296);
}

/** Partie à personnages choisis (pouvoirs actifs d'emblée), au tour du porteur du personnage `who`. */
function turnOf(who: string, players = 4) {
  const others = orbit.characters.map((c) => c.id).filter((id) => id !== who);
  const g = new Game("TEST", orbit, seeded(3));
  for (let i = 0; i < players; i++) g.join(`p${i}`, `J${i}`);
  g.setRevealMode("p0", false);
  [who, ...others.slice(0, players - 1)].forEach((id, i) => g.pickCharacter(`p${i}`, id));
  g.start("p0");
  g.currentIdx = g.order.indexOf("p0");
  const [me, other] = g.players;
  return { g, me, other };
}

describe("briques de pouvoirs", () => {
  it("le thème de test est valide", () => {
    expect(validateConfig(orbit)).toEqual([]);
  });

  it("un nombre peut dépendre de la taille de la table", () => {
    expect([4, 5, 6, 10].map((n) => amountFor({ "4-5": 1, "6+": 2 }, n))).toEqual([1, 1, 2, 2]);
    expect(amountFor(3, 7)).toBe(3);
  });

  it("refuse les pouvoirs mal écrits", () => {
    const ok = { name: "P", text: "", when: "turn", target: "other", do: [{ type: "damage", who: "target", amount: 1 }] };
    expect(powerErrors("X", ok)).toEqual([]);
    for (const bad of [
      { ...ok, when: "lundi" },
      { ...ok, target: undefined },
      { ...ok, do: [] },
      { ...ok, do: [{ type: "danse", who: "self" }] },
      { ...ok, do: [{ type: "heal", who: "attacker", amount: 1 }] },
      { ...ok, uses: { "4-5": 1 } },
      { ...ok, do: [{ type: "boostAttack", who: "target", factor: 2 }] },
      { ...ok, do: [{ type: "stealItem", who: "target" }] },
      { name: "P", text: "", when: "passive", mods: { vol: 1 } },
      { name: "P", text: "", when: "passive", mods: { maxHp: 1 } },
      { name: "P", text: "", when: "passive", mods: { playsLast: 1 } },
    ])
      expect(powerErrors("X", bad), JSON.stringify(bad)).toHaveLength(1);
  });

  it("combine plusieurs effets, avec une cible et un nombre d'utilisations", () => {
    const { g, me, other } = turnOf("beta");
    me.hp -= 2;
    const [mine, theirs] = [me.hp, other.hp];
    for (let k = 0; k < 2; k++) {
      g.act(me.id, { type: "power", power: 0, target: other.id });
      // Une seule fois par tour, même s'il reste des utilisations.
      expect(g.view(me.id).offers).toEqual([]);
      me.usedThisTurn = [];
    }
    expect([me.hp, other.hp]).toEqual([mine + 2, theirs - 2]);
    expect(g.view(me.id).offers).toEqual([]);
    expect(() => g.act(me.id, { type: "power", power: 0, target: other.id })).toThrow(GameError);
  });

  it("refuse une cible absente ou soi-même", () => {
    const { g, me } = turnOf("beta");
    for (const target of [undefined, me.id, "personne"])
      expect(() => g.act(me.id, { type: "power", power: 0, target })).toThrow(/Cible/);
  });

  it("à la place du déplacement : le tour se termine, et les utilisations suivent la table", () => {
    for (const [players, uses] of [[4, 1], [6, 2]] as const) {
      const { g, me } = turnOf("alpha", players);
      me.hp = 1;
      let used = 0;
      while (g.view(me.id).offers.length) {
        g.act(me.id, { type: "power", power: 1 });
        expect(g.current!.id).not.toBe(me.id);
        used++;
        me.usedThisTurn = [];
        g.currentIdx = g.order.indexOf(me.id);
        g.phase = "move";
      }
      expect(used).toBe(uses);
      expect(me.hp).toBe(1 + 3 * uses);
    }
  });

  it("riposte : les effets visent l'attaquant, avec la phrase du thème", () => {
    const { g, me, other } = turnOf("beta", 6);
    const gamma = g.players[g.players.findIndex((p) => p.characterId === "gamma")];
    me.room = gamma.room = other.room = g.wings[0][0];
    gamma.hasPlayed = true;
    let k = 0;
    const [mine, theirs] = [me.hp, gamma.hp];
    while (gamma.hp === theirs && k++ < 20) {
      g.currentIdx = g.order.indexOf(me.id);
      g.phase = "attack";
      g.act(me.id, { type: "attack", target: gamma.id });
    }
    expect(mine - me.hp).toBe(2);
    expect(g.view(me.id).log.some((l) => l.text.includes("renvoie tout sur"))).toBe(true);
  });

  it("la victoire arrête les effets qui suivent", () => {
    const { g, me } = turnOf("beta");
    me.camp = "hero";
    for (const p of g.players.filter((p) => p !== me)) p.camp = "villain";
    const [last, ...rest] = g.players.filter((p) => p !== me);
    for (const p of rest) p.ko = true;
    last.hp = 1;
    me.hp = 5;
    g.act(me.id, { type: "power", power: 0, target: last.id });
    expect(g.phase).toBe("over");
    expect(me.hp).toBe(5);
  });

  it("un objet peut être un malus au combat, pas un malus de PV max", () => {
    expect(modsErrors("X", { attackBonus: 2, defense: -1 })).toEqual([]);
    expect(modsErrors("X", { maxHp: -1 })).toHaveLength(1);
    expect(modsErrors("X", { defense: 0 })).toHaveLength(1);
  });

  it("un pouvoir qui met son porteur KO passe la main", () => {
    const { g, me, other } = turnOf("zeta");
    me.hp = 2;
    g.act(me.id, { type: "power", power: 0, target: other.id });
    expect(me.ko).toBe(true);
    expect(g.current!.id).not.toBe(me.id);
  });

  it("des parties entières entre bots se terminent, à toutes les tailles", () => {
    for (let n = 4; n <= 10; n++)
      for (let seed = 1; seed <= 10; seed++) {
        let clock = 0;
        const g = new Game("SIM", orbit, seeded(seed * 41 + n), () => clock);
        for (let i = 0; i < n; i++) g.join(`p${i}`, `J${i}`);
        g.start("p0");
        clock += DEAL_MS;
        const rnd = seeded(seed + n);
        for (let k = 0; k < 3000 && g.phase !== "over"; k++) playBotStep(g, rnd);
        expect(g.phase, `${n} joueurs, graine ${seed}`).toBe("over");
      }
  }, 30_000);
});
