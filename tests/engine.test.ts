import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game, GameError } from "../src/server/engine";
import { validateConfig } from "../src/shared/config";
import type { Action, GameConfig } from "../src/shared/types";

const config: GameConfig = JSON.parse(
  readFileSync(new URL("../examples/chalet-maudit.json", import.meta.url), "utf8"),
);

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function setup(n: number, seed = 1) {
  const g = new Game("TEST", config, seeded(seed));
  for (let i = 0; i < n; i++) {
    g.join(`player-${i}`, `J${i}`);
    g.pickCharacter(`player-${i}`, config.characters[i].id);
  }
  g.start("player-0");
  return g;
}

/** Choisit une action légale au hasard pour le joueur actif. */
function botAction(g: Game, rnd: () => number): Action {
  const v = g.view(g.current!.id);
  const others = v.players.filter((p) => !p.ko && p.id !== v.you);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  switch (v.phase) {
    case "move": return { type: "roll" };
    case "chooseRoom":
      return { type: "chooseRoom", room: pick(config.rooms.filter((r) => r.id !== v.players.find((p) => p.id === v.you)!.room)).id };
    case "room":
      return rnd() < 0.8 ? { type: "useRoom", mode: rnd() < 0.5 ? "hurt" : "heal", target: pick(others).id } : { type: "skipRoom" };
    case "cardTarget": return { type: "cardTarget", target: pick(v.pendingCard!.targets) };
    case "attack": {
      if (rnd() < 0.15) return { type: "reveal" };
      if (rnd() < 0.1) return { type: "campPower", target: pick(others).id };
      return rnd() < 0.8 ? { type: "attack", target: pick(others).id } : { type: "endTurn" };
    }
    default: throw new Error("phase inattendue " + v.phase);
  }
}

describe("configuration", () => {
  it("l'exemple est valide", () => {
    expect(validateConfig(config)).toEqual([]);
  });
  it("refuse un fichier incomplet", () => {
    expect(validateConfig({ name: "x" }).length).toBeGreaterThan(0);
  });
});

describe("partie", () => {
  it("répartit les camps selon le nombre de joueurs", () => {
    const g = setup(6);
    const camps = g.players.map((p) => p.camp);
    expect(camps.filter((c) => c === "hero")).toHaveLength(2);
    expect(camps.filter((c) => c === "villain")).toHaveLength(2);
    expect(camps.filter((c) => c === "neutral")).toHaveLength(2);
  });

  it("le Retardataire joue en dernier", () => {
    const g = setup(5);
    expect(g.order.at(-1)).toBe("player-0");
  });

  it("cache les camps des autres joueurs", () => {
    const g = setup(5);
    const v = g.view("player-1");
    for (const p of v.players) {
      if (p.id === "player-1") expect(p.camp).not.toBeNull();
      else expect(p.camp).toBeNull();
    }
  });

  it("refuse d'agir hors de son tour", () => {
    const g = setup(4);
    const other = g.players.find((p) => p.id !== g.current!.id)!;
    expect(() => g.act(other.id, { type: "roll" })).toThrow(GameError);
  });

  for (const n of [4, 5, 6, 7, 8, 9, 10]) {
    it(`des parties aléatoires à ${n} joueurs vont jusqu'au bout`, () => {
      for (let seed = 1; seed <= 40; seed++) {
        const g = setup(n, seed * 7 + n);
        const rnd = seeded(seed * 13);
        let steps = 0;
        while (g.phase !== "over" && steps < 5000) {
          steps++;
          try {
            g.act(g.current!.id, botAction(g, rnd));
          } catch (e) {
            if (!(e instanceof GameError)) throw e;
            g.act(g.current!.id, { type: "endTurn" } as Action) ;
          }
        }
        expect(g.phase).toBe("over");
        expect(g.winners!.length).toBeGreaterThan(0);
      }
    });
  }
});

describe("thème", () => {
  it("les textes du journal viennent du thème", () => {
    const custom = { ...config, theme: { ...config.theme, texts: { logTurn: "Au tour de {name} !!" } } };
    const g = new Game("TEST", custom, seeded(3));
    for (let i = 0; i < 4; i++) {
      g.join(`player-${i}`, `J${i}`);
      g.pickCharacter(`player-${i}`, config.characters[i].id);
    }
    g.start("player-0");
    expect(g.view("player-1").log.at(-1)!.text).toMatch(/!!$/);
  });

  it("les cartes piochées en secret ne fuient pas dans les événements", () => {
    for (let seed = 1; seed < 200; seed++) {
      const g = setup(5, seed);
      const rnd = seeded(seed);
      for (let k = 0; k < 400 && g.phase !== "over"; k++) {
        try { g.act(g.current!.id, botAction(g, rnd)); } catch (e) { if (!(e instanceof GameError)) throw e; g.act(g.current!.id, { type: "endTurn" }); }
        if (g.phase === "cardTarget" && g.pendingCard?.effect.type === "ragot") {
          const drawer = g.current!.id;
          const other = g.players.find((p) => p.id !== drawer)!.id;
          const ev = g.view(other).events.filter((e) => e.kind === "draw").at(-1)!;
          expect(ev.kind === "draw" && ev.card).toBeNull();
          const mine = g.view(drawer).events.filter((e) => e.kind === "draw").at(-1)!;
          expect(mine.kind === "draw" && mine.card?.deck).toBe("ragot");
          return;
        }
      }
    }
    throw new Error("aucun ragot pioché");
  });
});
