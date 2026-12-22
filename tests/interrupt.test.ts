import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { Game, GameError } from "../src/server/engine";
import { Screen } from "../src/server/screens";
import { StepQueue, type Step } from "../src/client/stepQueue";
import { DEAL_MS } from "../src/shared/config";
import { PACE } from "../src/shared/pace";
import type { GameConfig } from "../src/shared/types";

const config: GameConfig = JSON.parse(readFileSync(new URL("fixtures/theme-chalet.json", import.meta.url), "utf8"));

/** Partie à quatre humains, distribution passée, annonces lues. */
function setup(turnSeconds = 0) {
  const clock = { t: 1_000_000 };
  const g = new Game("TEST", config, Math.random, () => clock.t);
  for (const id of ["a", "b", "c", "d"]) g.join(id, id.toUpperCase());
  g.setTurnSeconds("a", turnSeconds);
  g.start("a");
  clock.t += DEAL_MS + 20_000;
  const cur = g.current!.id;
  const other = g.players.find((p) => p.id !== cur)!.id;
  return { g, clock, cur, other };
}

describe("se révéler à tout moment", () => {
  it("hors de son tour, sans rien changer au déroulé", () => {
    const { g, cur, other } = setup();
    g.act(other, { type: "reveal" });
    expect(g.view(cur).players.find((p) => p.id === other)!.revealed).toBe(true);
    expect(g.view(cur).current).toBe(cur);
    expect(g.view(cur).phase).toBe("move");
    expect(() => g.act(other, { type: "reveal" })).toThrow(GameError);
    expect(() => g.act(other, { type: "roll" })).toThrow(GameError);
    g.act(cur, { type: "roll" });
  });

  it("pas quand on est KO, ni pendant la distribution", () => {
    const { g, other } = setup();
    g.players.find((p) => p.id === other)!.ko = true;
    expect(() => g.act(other, { type: "reveal" })).toThrow(GameError);
    const fresh = new Game("TEST", config);
    for (const id of ["a", "b", "c", "d"]) fresh.join(id, id);
    fresh.start("a");
    expect(() => fresh.act("b", { type: "reveal" })).toThrow(GameError);
  });

  it("pendant le choix d'un autre : le choix reste, son délai s'allonge", () => {
    const { g, cur, other } = setup(60);
    const third = g.players.find((p) => p.id !== cur && p.id !== other)!.id;
    g["ask"]({ player: other, card: null, power: null, helps: false, options: [{ id: "yes", kind: "yes" }], resolve: () => {} });
    const before = g.view(other).decisionRemainingMs!;
    const turn = g.view(cur).turnRemainingMs!;
    g.act(third, { type: "reveal" });
    expect(g.view(other).deciding).toBe(other);
    expect(g.view(other).decisionRemainingMs).toBe(before + PACE.reveal);
    expect(g.view(cur).turnRemainingMs).toBe(turn);
  });

  it("choix d'un autre, chrono intact que tout le monde valide la révélation ou non", () => {
    for (const ok of [true, false]) {
      const { g, clock, cur, other } = setup(60);
      const third = g.players.find((p) => p.id !== cur && p.id !== other)!.id;
      g["ask"]({ player: other, card: null, power: null, helps: false, options: [{ id: "yes", kind: "yes" }], resolve: () => {} });
      clock.t += 5_000;
      const left = g.view(cur).turnRemainingMs!;
      g.act(third, { type: "reveal" });
      expect(g.view(cur).turnRemainingMs).toBe(left);
      if (ok) {
        const seq = g.view(cur).events.find((e) => e.kind === "reveal")!.seq;
        for (const p of g.players) g.acknowledge(p.id, seq);
        expect(g.view(cur).turnRemainingMs).toBe(left);
      }
      clock.t += 20_000;
      g.act(other, { type: "choose", option: "yes" });
      // Tout le temps de l'autre est rendu, lecture comprise : reste le chrono d'avant sa question.
      expect(g.view(cur).turnRemainingMs).toBe(left);
    }
  });

  it("retardataire : hors de son tour, la protection attend son prochain tour", () => {
    const { g, other, cur } = setup();
    const late = config.characters.find((c) => c.powers.some((p) => p.when === "passive" && p.mods.untargetableBeforeFirstTurn))!;
    const player = g.players.find((p) => p.id === other)!;
    player.characterId = late.id;
    g.act(other, { type: "reveal" });
    expect(g.view(cur).players.find((p) => p.id === other)!.notArrived).toBe(false);
    while (g.current!.id !== other) g["endTurn"]();
    expect(g.view(cur).players.find((p) => p.id === other)!.notArrived).toBe(true);
  });

  it("la lecture de la révélation n'est pas prise sur le chrono du joueur actif", () => {
    const { g, cur, other } = setup(60);
    const left = g.view(cur).turnRemainingMs!;
    g.act(other, { type: "reveal" });
    expect(g.view(cur).turnRemainingMs).toBe(left + PACE.reveal);
  });

  it("serveur : la révélation passe devant, puis l'annonce interrompue finit le temps qu'il lui restait", () => {
    const s = new Screen();
    s.push(1, 8000, 0);
    s.push(2, 4000, 0);
    s.push(3, PACE.reveal, 3000, { full: true, urgent: true });
    expect(s.busyUntil(3000)).toBe(8000 + 4000 + PACE.reveal);
    s.skip(3, 4000);
    expect(s.busyUntil(4000)).toBe(4000 + 5000 + 4000);
  });
});

describe("file d'affichage interrompue", () => {
  afterEach(() => vi.useRealTimers());

  function queue() {
    vi.useFakeTimers();
    const seen: string[] = [];
    const q = new StepQueue(() => {});
    const step = (seq: number, ms: number, rank: Partial<Step> = {}): Step =>
      ({ seq, ms, ...rank, start: () => seen.push(`+${seq}`), end: () => seen.push(`-${seq}`) });
    return { q, seen, step, reveal: (seq: number) => step(seq, 9000, { full: true, urgent: true }) };
  }

  it("suspend l'annonce en cours, puis la reprend sans la rejouer", () => {
    const { q, seen, step, reveal } = queue();
    q.push([step(1, 8000), step(2, 4000)]);
    vi.advanceTimersByTime(3000);
    q.push([reveal(3)]);
    vi.advanceTimersByTime(9000);
    expect(seen).toEqual(["+1", "+3", "-3"]);
    vi.advanceTimersByTime(4999);
    expect(seen).toEqual(["+1", "+3", "-3"]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["+1", "+3", "-3", "-1", "+2"]);
  });

  it("ne coupe pas une autre carte plein écran, et deux révélations gardent leur ordre", () => {
    const { q, seen, step, reveal } = queue();
    q.push([step(1, 9000, { full: true }), step(2, 4000)]);
    q.push([reveal(3)]);
    q.push([reveal(4)]);
    vi.advanceTimersByTime(9000 * 3);
    expect(seen).toEqual(["+1", "-1", "+3", "-3", "+4", "-4", "+2"]);
  });

  it("coupée pendant ses effets, une annonce les rejoue à la reprise", () => {
    const { q, seen, step, reveal } = queue();
    q.push([step(1, 8000)]);
    vi.advanceTimersByTime(500);
    q.push([reveal(2)]);
    vi.advanceTimersByTime(9000);
    expect(seen).toEqual(["+1", "+2", "-2", "+1"]);
  });

  it("une annonce validée par tous pendant la révélation ne revient pas", () => {
    const { q, seen, step, reveal } = queue();
    q.push([step(1, 8000), step(2, 4000)]);
    q.push([reveal(3)]);
    q.skip([1]);
    q.skip([3]);
    expect(seen).toEqual(["+1", "+3", "-3", "-1", "+2"]);
  });
});
