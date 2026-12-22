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

/** Met une carte du thème sur le dessus de sa pioche. */
function stack(g: Game, deck: string, id: string) {
  const pile = (g as unknown as { decks: Record<string, { id: string }[]> }).decks[deck];
  pile.push(pile.splice(pile.findIndex((c) => c.id === id), 1)[0]);
}

/** Le porteur du tour pioche la carte `id` dans la pièce qui mène à cette pioche. */
function drawNow(g: Game, id: string, deck = "caisses") {
  const me = g.current!;
  me.room = orbit.rooms.find((r) => r.effect.type === "draw" && r.effect.deck === deck)!.id;
  g.phase = "room";
  stack(g, deck, id);
  g.act(me.id, { type: "useRoom" });
}

describe("briques de cartes", () => {
  it("un voisin peut prendre pour lui une carte étiquetée, ou la laisser", () => {
    for (const answer of ["yes", "no"]) {
      const { g, me, other } = turnOf("iota");
      // Ici, c'est le voisin qui pioche : le porteur du pouvoir est « me ».
      g.currentIdx = g.order.indexOf(other.id);
      me.hp = other.hp = 3;
      me.room = orbit.rooms.find((r) => r.effect.type === "draw" && r.effect.deck === "caisses")!.id;
      drawNow(g, "ration");
      expect(g.view(me.id).decision?.options.map((o) => o.id)).toEqual(["yes", "no"]);
      expect(g.view(other.id).decision).toBeNull();
      expect(g.view(other.id).deciding).toBe(me.id);
      expect(() => g.act(other.id, { type: "endTurn" })).toThrow(/choix/);
      g.act(me.id, { type: "choose", option: answer });
      expect([me.hp, other.hp]).toEqual(answer === "yes" ? [5, 3] : [3, 5]);
      expect(g.decision).toBeNull();
    }
  });

  it("une carte sans l'étiquette ne propose rien", () => {
    const { g, me, other } = turnOf("iota");
    g.currentIdx = g.order.indexOf(other.id);
    me.room = orbit.rooms.find((r) => r.effect.type === "draw" && r.effect.deck === "caisses")!.id;
    drawNow(g, "court");
    expect(g.decision).toBeNull();
  });

  it("piocher une carte de plus, puis la donner ou la détruire", () => {
    for (const give of [true, false]) {
      const { g, me, other } = turnOf("kappa");
      drawNow(g, "parasite", "ondes");
      const d = g.view(me.id).decision!;
      expect(d.options.at(-1)!.id).toBe("destroy");
      const hp = me.hp;
      g.act(me.id, { type: "choose", option: give ? other.id : "destroy" });
      // La carte donnée agit chez l'autre : c'est lui qui choisit alors la cible.
      if (give) {
        expect(g.view(other.id).decision?.card?.id).toBe("parasite");
        g.act(other.id, { type: "choose", option: me.id });
        expect(me.hp).toBe(hp - 1);
      }
      // Puis la carte d'origine agit.
      expect(g.view(me.id).decision?.card?.id).toBe("parasite");
      const theirs = other.hp;
      g.act(me.id, { type: "choose", option: other.id });
      expect(other.hp).toBe(theirs - 1);
      expect(g.decision).toBeNull();
    }
  });

  it("un pouvoir peut faire piocher quelqu'un d'autre", () => {
    const { g, me, other } = turnOf("theta");
    other.hp = 5;
    stack(g, "caisses", "ration");
    g.act(me.id, { type: "power", power: 0, target: other.id });
    expect(other.hp).toBe(7);
  });

  it("un choix abandonné au temps écoulé passe le tour sans perdre la carte", () => {
    const { g, me } = turnOf("kappa");
    const count = () => {
      const { decks, discards } = g as unknown as Record<"decks" | "discards", Record<string, unknown[]>>;
      return decks.ondes.length + discards.ondes.length;
    };
    const before = count();
    drawNow(g, "parasite", "ondes");
    me.bot = true;
    expect(g.skipTurn(me.id)).toBe(true);
    expect(g.current!.id).not.toBe(me.id);
    expect(g.decision).toBeNull();
    expect(count()).toBe(before);
  });

  it("refuse les cartes mal écrites", () => {
    const card = (c: object) => validateConfig({ ...orbit, decks: [...orbit.decks, { id: "x", name: "X", cards: [{ id: "c", name: "C", text: "", ...c }] }] });
    expect(card({ do: [{ type: "heal", who: "self", amount: 1 }] })).toEqual([]);
    for (const bad of [
      {},
      { do: [{ type: "heal", who: "target", amount: 1 }] },
      { do: [{ type: "discardCard" }] },
      { item: { vol: 1 } },
      { secret: true, do: [{ type: "heal", who: "self", amount: 1 }] },
      { effect: { type: "healSelf", amount: 1 } },
      { do: [{ type: "roll", on: [7], then: [{ type: "heal", who: "self", amount: 1 }] }] },
      { do: [{ type: "dealCard", who: "self", deck: "nulle" }] },
    ])
      expect(card(bad), JSON.stringify(bad)).toHaveLength(1);
  });

  it("un joueur parti ou KO n'est jamais attendu", () => {
    for (const state of ["away", "ko"] as const) {
      const { g, me, other } = turnOf("iota");
      g.currentIdx = g.order.indexOf(other.id);
      me[state] = true;
      me.room = orbit.rooms.find((r) => r.effect.type === "draw" && r.effect.deck === "caisses")!.id;
      drawNow(g, "ration");
      expect(g.decision).toBeNull();
    }
  });

  it("refuse un bonus d'attaque hors de son tour et un « ifCamp » sur un groupe", () => {
    const base = { name: "P", text: "" };
    expect(powerErrors("X", { ...base, when: "attacked", do: [{ type: "boostAttack", who: "self", bonus: 1 }] })).toHaveLength(1);
    const then = [{ type: "heal", who: "self", amount: 1 }];
    expect(powerErrors("X", { ...base, when: "turn", do: [{ type: "ifCamp", who: "room", camp: "hero", then }] })).toHaveLength(1);
  });
});

/** Six joueurs dans la même pièce ; `p0` porte le personnage `who`, et `p1` est au tour d'attaquer. */
function ambush(who: string) {
  const t = turnOf(who, 6);
  const { g, me, other } = t;
  for (const p of g.players) {
    p.room = g.wings[0][0];
    p.hasPlayed = true;
  }
  g.currentIdx = g.order.indexOf(other.id);
  g.phase = "attack";
  return t;
}

/** `by` attaque jusqu'à toucher (les dés peuvent rater). */
function hit(g: Game, by: { id: string }, target: { id: string; hp: number }) {
  const before = target.hp;
  for (let k = 0; k < 30 && target.hp === before && !g.decision; k++) {
    g.currentIdx = g.order.indexOf(by.id);
    g.phase = "attack";
    g.act(by.id, { type: "attack", target: target.id });
  }
}

describe("réactions hors de son tour", () => {
  it("prendre une partie des dégâts à la place d'un voisin, au choix", () => {
    for (const answer of ["yes", "no"]) {
      const { g, me, other } = ambush("lambda");
      const victim = g.players[2];
      victim.hp = me.hp = 10;
      hit(g, other, victim);
      expect(g.view(me.id).decision?.power).toBe("Bouclier humain");
      expect(victim.hp).toBe(10);
      g.act(me.id, { type: "choose", option: answer });
      const taken = answer === "yes" ? 1 : 0;
      expect(me.hp).toBe(10 - taken);
      expect(victim.hp).toBeLessThanOrEqual(10);
      expect(g.decision).toBeNull();
      expect(g.current!.id).not.toBe(other.id);
    }
  });

  it("sans réponse au bout du délai, c'est non, et le chrono du tour n'a pas bougé", () => {
    let clock = 0;
    const g = new Game("T", orbit, seeded(3), () => clock);
    ["lambda", "alpha", "beta", "delta"].forEach((_, i) => g.join(`p${i}`, `J${i}`));
    g.setRevealMode("p0", false);
    ["lambda", "alpha", "beta", "delta"].forEach((id, i) => g.pickCharacter(`p${i}`, id));
    g.setTurnSeconds("p0", 60);
    g.start("p0");
    const [me, other, victim] = g.players;
    for (const p of g.players) p.room = g.wings[0][0], (p.hasPlayed = true);
    clock = 100_000;
    g.tick();
    g.currentIdx = g.order.indexOf(other.id);
    g.phase = "attack";
    (g as unknown as { turnDeadline: number }).turnDeadline = clock + 40_000;
    hit(g, other, victim);
    expect(g.decision?.player).toBe(me.id);
    const left = g.view(other.id).turnRemainingMs!;
    clock += 10_000;
    expect(g.tick()).toBe(false);
    expect(g.view(other.id).turnRemainingMs).toBe(left);
    const hp = me.hp;
    clock += 60_000;
    expect(g.tick()).toBe(true);
    expect(g.decision).toBeNull();
    expect(me.hp).toBe(hp);
    expect(victim.hp).toBeLessThan(victim.maxHp);
  });

  it("rester debout une fois au lieu de tomber", () => {
    const { g, me, other } = ambush("mu");
    me.hp = 1;
    for (let k = 0; k < 30 && !g.view(me.id).log.some((l) => l.text.includes("tient bon")); k++) {
      g.currentIdx = g.order.indexOf(other.id);
      g.phase = "attack";
      g.act(other.id, { type: "attack", target: me.id });
    }
    expect([me.ko, me.hp]).toEqual([false, 1]);
    hit(g, other, me);
    expect(me.ko).toBe(true);
  });

  it("riposter une seule fois entre deux de ses tours", () => {
    const { g, me, other } = ambush("mu");
    me.hp = me.maxHp = 30;
    const riposte = () => g.view(me.id).log.filter((l) => l.text.includes("riposte contre")).length;
    hit(g, other, me);
    hit(g, other, me);
    expect(riposte()).toBe(1);
  });

  it("faire relancer l'attaquant, et se soigner de ce qu'on inflige", () => {
    const { g, me, other } = ambush("nu");
    hit(g, other, me);
    expect(g.view(me.id).decision?.power).toBe("Pas si vite");
    g.act(me.id, { type: "choose", option: "yes" });
    expect(g.view(me.id).log.some((l) => l.text.includes("fait relancer les dés"))).toBe(true);
    me.hp = 2;
    const theirs = other.hp;
    hit(g, me, other);
    expect(me.hp - 2).toBe(Math.min(theirs - other.hp, me.maxHp - 2));
  });

  it("des réactions à des dégâts ne s'enchaînent pas sans fin", () => {
    const { g, me, other } = ambush("xi");
    const victim = g.players[2];
    const hp = me.hp;
    hit(g, other, me);
    // « Partage » demande une cible ; l'autre joueur perd autant, sans déclencher « Empathie ».
    expect(g.view(me.id).decision?.power).toBe("Partage");
    const lost = hp - me.hp;
    const theirs = victim.hp;
    g.act(me.id, { type: "choose", option: victim.id });
    expect(victim.hp).toBe(theirs - lost);
    expect(me.hp).toBe(hp - lost);
    expect(g.decision).toBeNull();
    hit(g, other, victim);
    expect(me.hp).toBe(hp - lost - 1);
  });

  it("refuse les réactions mal écrites", () => {
    const base = { name: "P", text: "" };
    const heal = [{ type: "heal", who: "self", amount: "same" }];
    expect(powerErrors("X", { ...base, when: "hurt", do: heal })).toEqual([]);
    for (const bad of [
      { ...base, when: "turn", do: heal },
      { ...base, when: "attacked", choice: "peut-être", do: heal },
      { ...base, when: "attacked", whose: "self", do: heal },
      { ...base, when: "beforeHurt", do: [{ type: "takeOver", amount: 1 }] },
      { ...base, when: "attacked", do: [{ type: "endure", hp: 1 }] },
    ])
      expect(powerErrors("X", bad), JSON.stringify(bad)).toHaveLength(1);
  });

  it("protéger un voisin sur le point de tomber, même avec plus de PV que le coup", () => {
    const custom = structuredClone(orbit);
    const shield = custom.characters.find((c) => c.id === "lambda")!.powers[0] as { lethal?: boolean; choice?: string };
    shield.lethal = true;
    (custom.characters.find((c) => c.id === "lambda")!.powers[0] as { do: { amount: string }[] }).do[0].amount = "same";
    const g = new Game("T", custom, seeded(3));
    ["lambda", "alpha", "beta", "delta"].forEach((_, i) => g.join(`p${i}`, `J${i}`));
    g.setRevealMode("p0", false);
    ["lambda", "alpha", "beta", "delta"].forEach((id, i) => g.pickCharacter(`p${i}`, id));
    g.start("p0");
    const [me, other, victim] = g.players;
    for (const p of g.players) p.room = g.wings[0][0], (p.hasPlayed = true);
    victim.hp = 1;
    hit(g, other, victim);
    expect(g.view(me.id).decision?.power).toBe("Bouclier humain");
    expect(g.view(me.id).decision?.about).toBe(victim.id);
    g.act(me.id, { type: "choose", option: "yes" });
    expect([victim.ko, victim.hp]).toEqual([false, 1]);
  });

  it("refuse l'ancien « optional »", () => {
    const power = { name: "P", text: "", when: "attacked", optional: true, do: [{ type: "heal", who: "self", amount: 1 }] };
    expect(powerErrors("X", power).join()).toMatch(/choice/);
  });
});
