import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { Game } from "../src/server/engine";
import { Screen } from "../src/server/screens";
import { MAX_WAITING_MS, StepQueue, type Step } from "../src/client/stepQueue";
import { DEAL_SEQ, PACE } from "../src/shared/pace";
import type { GameConfig } from "../src/shared/types";

const config: GameConfig = JSON.parse(readFileSync(new URL("fixtures/theme-chalet.json", import.meta.url), "utf8"));

/** Partie à deux humains et deux bots, en mode révélation. */
function setup() {
  const clock = { t: 1_000_000 };
  const g = new Game("TEST", config, Math.random, () => clock.t);
  g.join("a", "A");
  g.join("b", "B");
  g.addBot("a");
  g.addBot("a");
  g.setRevealMode("a", true);
  g.start("a");
  return { g, clock };
}

describe("« OK » des annonces", () => {
  it("la distribution se termine quand tous les humains ont cliqué", () => {
    const { g } = setup();
    g.acknowledge("a", DEAL_SEQ);
    g.acknowledge("a", DEAL_SEQ);
    expect(g.dealRemainingMs).toBeGreaterThan(0);
    g.acknowledge("b", DEAL_SEQ);
    expect(g.dealRemainingMs).toBe(0);
  });

  it("une phrase validée par tous libère les écrans, sans compter les bots ni les absents", () => {
    const { g, clock } = setup();
    clock.t += 600_000;
    g.setConnected("b", false);
    g.setConnected("b", true);
    const cur = g.current!.id;
    // Fait jouer la table jusqu'à ce que « a » ait quelque chose à lire.
    g.act(cur, { type: "roll" });
    const say = g.view("a").events.find((e) => e.kind === "say")!;
    const before = g.screenBusyUntil();
    g.acknowledge("a", say.seq);
    expect(g.view("a").skipped).toEqual([]);
    g.acknowledge("b", say.seq);
    expect(g.view("a").skipped).toEqual([say.seq]);
    expect(g.screenBusyUntil()).toBeLessThan(before);
  });

  it("on n'attend plus le « OK » de quelqu'un qui se déconnecte", () => {
    const { g } = setup();
    g.acknowledge("a", DEAL_SEQ);
    g.setConnected("b", false);
    expect(g.dealRemainingMs).toBe(0);
  });

  it("une distribution écourtée ne rallonge pas le chrono du premier tour", () => {
    const clock = { t: 1_000_000 };
    const g = new Game("TEST", config, Math.random, () => clock.t);
    g.join("a", "A");
    for (let i = 0; i < 3; i++) g.addBot("a");
    g.setRevealMode("a", true);
    g.setTurnSeconds("a", 60);
    g.start("a");
    g.acknowledge("a", DEAL_SEQ);
    // Reste au plus le bandeau du tour avant que le chrono parte.
    expect(g.view("a").turnRemainingMs).toBeLessThanOrEqual(60_000 + PACE.yourTurn);
  });

  it("une carte piochée se ferme chez celui qui clique, sans attendre les autres", () => {
    const { g } = setup();
    const card = { id: "c", deck: "d", name: "Carte", text: "" };
    g["emit"]({ kind: "draw", player: "a", deck: "d", card });
    const draw = g.view("a").events.find((e) => e.kind === "draw")!;
    const [mine, other] = [g.screenBusyUntil("a"), g.screenBusyUntil("b")];
    g.acknowledge("a", draw.seq);
    expect(g.screenBusyUntil("a")).toBe(mine - PACE.drawCard);
    expect(g.screenBusyUntil("b")).toBe(other);
    expect(g.view("b").skipped).toEqual([]);
    g.acknowledge("b", draw.seq);
    expect(g.view("b").skipped).toEqual([draw.seq]);
  });

  it("on ne valide pas un coup d'œil", () => {
    const { g } = setup();
    const turn = g.view("a").events.find((e) => e.kind === "turn")!;
    g.acknowledge("a", turn.seq);
    g.acknowledge("b", turn.seq);
    expect(g.view("a").skipped).toEqual([]);
  });
});

describe("files d'affichage", () => {
  afterEach(() => vi.useRealTimers());

  it("côté serveur : passer l'annonce affichée démarre la suivante tout de suite", () => {
    const s = new Screen();
    s.push(1, PACE.attack, 0);
    s.push(2, PACE.text, 0);
    s.skip(1, 1000);
    expect(s.busyUntil(1000)).toBe(1000 + PACE.text);
  });

  it("côté écran : un gros retard ne rejoue pas les vieilles annonces", () => {
    vi.useFakeTimers();
    const shown: number[] = [];
    const q = new StepQueue(() => {});
    q.push(Array.from({ length: 30 }, (_, i) => ({ seq: i + 1, ms: 10_000, start: () => shown.push(i + 1) })));
    vi.advanceTimersByTime(MAX_WAITING_MS);
    expect(shown).toHaveLength(30);
  });

  it("côté écran : les étapes s'enchaînent, et une étape validée finit avant son terme", () => {
    vi.useFakeTimers();
    const seen: string[] = [];
    let busy = false;
    const q = new StepQueue((b) => (busy = b));
    const step = (seq: number, ms: number): Step => ({ seq, ms, start: () => seen.push(`+${seq}`), end: () => seen.push(`-${seq}`) });
    q.push([step(1, 5000), step(2, 0), step(3, 5000)]);
    expect(seen).toEqual(["+1"]);
    q.skip([1]);
    expect(seen).toEqual(["+1", "-1", "+2", "-2", "+3"]);
    expect(busy).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(busy).toBe(false);
  });
});
