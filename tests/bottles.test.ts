import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game } from "../src/server/engine";
import type { GameConfig } from "../src/shared/types";

const example: GameConfig = JSON.parse(readFileSync(new URL("../examples/chalet-maudit.json", import.meta.url), "utf8"));

/** Une table où le premier joueur vient de piocher `card` dans une pioche qu'on peut garder. */
function drawing(card: string) {
  const config = {
    ...example,
    decks: example.decks.map((d) => (d.id === "bouteille" ? { ...d, cards: d.cards.filter((c) => c.id === card) } : d)),
  };
  const g = new Game("TEST", config, () => 0.5);
  for (let i = 0; i < 4; i++) g.join(`p${i}`, `J${i}`);
  g.settings = { ...g.settings, revealMode: false };
  for (let i = 0; i < 4; i++) g.pickCharacter(`p${i}`, config.characters[i].id);
  g.start("p0");
  const [me, other] = g.order.map((id) => g.players.find((p) => p.id === id)!);
  me.room = config.rooms.find((r) => r.effect.type === "draw" && r.effect.deck === "bouteille")!.id;
  g.phase = "room";
  g.act(me.id, { type: "useRoom" });
  return { g, me, other };
}

const drawnBy = (g: Game, viewer: string) => g.view(viewer).events.filter((e) => e.kind === "draw").map((e) => e.card?.name ?? null);
const lines = (g: Game, viewer: string) => g.view(viewer).log.map((l) => l.text).join("\n");

describe("cartes gardables", () => {
  it("seul le piocheur voit ce qu'il a pioché et gardé", () => {
    const { g, me, other } = drawing("piquette");
    g.act(me.id, { type: "choose", option: "keep" });
    expect(drawnBy(g, me.id)).toEqual(["Piquette"]);
    expect(drawnBy(g, other.id)).toEqual([null]);
    expect(lines(g, other.id)).not.toContain("Piquette");
    expect(g.view(other.id).players.find((p) => p.id === me.id)!.kept).toEqual(["bouteille"]);
  });

  it("l'utiliser tout de suite la montre à tous", () => {
    const { g, me, other } = drawing("piquette");
    g.act(me.id, { type: "choose", option: "use" });
    expect(lines(g, other.id)).toContain("joue Piquette");
  });

  it("volée, elle reste inconnue du voleur jusqu'à ce qu'il la joue", () => {
    const { g, me, other } = drawing("piquette");
    g.act(me.id, { type: "choose", option: "keep" });
    // Un KO fait passer la réserve au vainqueur, comme ses objets.
    g.currentIdx = g.order.indexOf(other.id);
    other.room = me.room;
    me.hp = 1;
    g.phase = "attack";
    let n = 0;
    (g as unknown as { rng: () => number }).rng = () => [0.99, 0][n++] ?? 0;
    g.act(other.id, { type: "attack", target: me.id });
    expect(me.ko).toBe(true);
    expect(me.kept).toEqual([]);
    expect(g.view(other.id).kept).toMatchObject([{ deck: "bouteille", id: "", name: "Bouteille" }]);
    expect(lines(g, other.id)).not.toContain("Piquette");

    g.currentIdx = g.order.indexOf(other.id);
    g.decision = null;
    g.phase = "move";
    const hp = other.hp;
    g.act(other.id, { type: "drink", card: 0 });
    expect(other.hp).toBeLessThan(hp);
    expect(lines(g, other.id)).toContain("Piquette");
  });
});
