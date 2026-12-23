import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game } from "../src/server/engine";
import { PACE, paceOf, textPace } from "../src/shared/pace";
import { DEAL_MS } from "../src/shared/config";
import type { GameConfig, GameEvent } from "../src/shared/types";

const config: GameConfig = JSON.parse(readFileSync(new URL("fixtures/theme-chalet.json", import.meta.url), "utf8"));

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const clock = { t: 1_000_000 };

/** Partie lancée, distribution des cartes terminée. */
function setup() {
  clock.t = 1_000_000;
  const g = new Game("TEST", config, seeded(3), () => clock.t);
  for (let i = 0; i < 4; i++) g.join(`player-${i}`, `J${i}`);
  g.start("player-0");
  clock.t += DEAL_MS;
  return g;
}

const says = (evs: GameEvent[]) => evs.filter((e): e is Extract<GameEvent, { kind: "say" }> => e.kind === "say");

describe("Annonces au centre de l'écran", () => {
  it("n'annonce pas le texte de lancement, seulement les actions", () => {
    const g = setup();
    expect(says(g.view("player-0").events)).toEqual([]);
  });

  it("annonce le déplacement après un lancer de dés", () => {
    const g = setup();
    const me = g.current!.id;
    g.act(me, { type: "roll" });
    const s = says(g.view("player-1").events);
    expect(s.length).toBeGreaterThan(0);
    expect(s[0].text).toContain(g.view(me).players.find((p) => p.id === me)!.name);
  });

  it("une attaque est annoncée par sa propre carte, sans phrase en double", () => {
    const g = setup();
    // Joue jusqu'à la première attaque.
    for (let i = 0; i < 400; i++) {
      const v = g.view(g.current!.id);
      const id = v.you;
      if (v.phase === "attack") {
        const t = v.players.find((p) => p.id !== id && !p.ko);
        try {
          g.act(id, { type: "attack", target: t!.id });
          break;
        } catch {
          g.act(id, { type: "endTurn" });
          continue;
        }
      }
      if (v.phase === "move") g.act(id, { type: "roll" });
      else if (v.phase === "chooseRoom") g.act(id, { type: "chooseRoom", room: config.rooms[0].id });
      else if (v.phase === "room") g.act(id, { type: "skipRoom" });
      else if (v.decision) g.act(id, { type: "choose", option: v.decision.options[0].id });
    }
    const evs = g.view("player-0").events;
    const atk = evs.map((e) => e.kind).lastIndexOf("attack");
    expect(atk).toBeGreaterThanOrEqual(0);
    const after = evs.slice(atk + 1);
    expect(says(after).some((e) => /attaque/.test(e.text))).toBe(false);
  });

  it("les bots attendent que les annonces aient été lues", () => {
    const g = setup();
    // Seul le bandeau du tour de départ reste à afficher.
    const start = g.screenBusyUntil();
    expect(start).toBeLessThanOrEqual(clock.t + PACE.yourTurn);
    g.act(g.current!.id, { type: "roll" });
    const evs = g.view("player-0").events.filter((e) => e.seq > 0);
    const added = evs.slice(1).reduce((n, e) => n + paceOf(e), 0);
    expect(added).toBeGreaterThanOrEqual(PACE.roll + PACE.text - PACE.moveTrim);
    // La phrase du déplacement fait moins attendre qu'une autre : le pion qui marche le montre déjà.
    const moved = says(evs).find((e) => e.afterMove)!;
    expect(paceOf(moved)).toBe(textPace(moved.text) - PACE.moveTrim);
    expect(g.screenBusyUntil()).toBe(start + added);
    // Le temps passé est décompté : rien de neuf, et l'écran est libre une fois l'heure dépassée.
    clock.t += 60_000;
    expect(g.screenBusyUntil()).toBe(clock.t);
  });
});
