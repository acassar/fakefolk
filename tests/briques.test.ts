import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game, GameError } from "../src/server/engine";
import { playBotStep } from "../src/server/bot";
import { DEAL_MS, validateConfig } from "../src/shared/config";
import { powerErrors } from "../src/shared/powers";
import type { GameConfig } from "../src/shared/types";

/** L'exemple livré : ses personnages n'existent que par les briques. */
const example: GameConfig = JSON.parse(readFileSync(new URL("../examples/chalet-maudit.json", import.meta.url), "utf8"));

function seeded(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 4294967296), seed / 4294967296);
}

/** Partie à personnages choisis, au tour du joueur p0 qui a le personnage `who`, dans le camp voulu. */
function turnOf(who: string, camp: "hero" | "villain" | "neutral", players = 6, config = example) {
  const others = config.characters.map((c) => c.id).filter((id) => id !== who);
  const g = new Game("TEST", config, seeded(5));
  for (let i = 0; i < players; i++) g.join(`p${i}`, `J${i}`);
  g.setRevealMode("p0", false);
  [who, ...others.slice(0, players - 1)].forEach((id, i) => g.pickCharacter(`p${i}`, id));
  g.start("p0");
  const [me, ...rest] = g.players;
  me.revealed = true;
  // Le camp voulu s'échange avec un joueur qui l'a, pour garder la répartition.
  const holder = g.players.find((p) => p.camp === camp)!;
  [me.camp, holder.camp] = [holder.camp, me.camp];
  me.objectiveId = config.characters.find((c) => c.id === who)!.objective ?? null;
  g.currentIdx = g.order.indexOf(me.id);
  g.phase = "move";
  const wings = g.view(me.id).wings;
  // Tout le monde dans la même pièce, sauf indication contraire.
  for (const p of g.players) p.room = wings[0][0];
  return { g, me, other: rest[0], rest, config, wings };
}

const power = (g: Game, id: string, name: string) => {
  const me = g.players.find((p) => p.id === id)!;
  return g.config.characters.find((c) => c.id === me.characterId)!.powers.findIndex((p) => p.name === name);
};

describe("dernières briques", () => {
  it("l'exemple est valide et ses parties se terminent, à toutes les tailles", () => {
    expect(validateConfig(example)).toEqual([]);
    for (let players = 4; players <= 10; players++)
      for (let seed = 0; seed < 15; seed++) {
        let clock = 0;
        const g = new Game("BOT", example, seeded(seed * 31 + players), () => clock);
        for (let i = 0; i < players; i++) g.join(`p${i}`, `J${i}`);
        g.start("p0");
        clock += DEAL_MS;
        let steps = 0;
        while (g.phase !== "over" && steps++ < 5000) playBotStep(g);
        expect(g.phase, `${players} joueurs, graine ${seed}`).toBe("over");
      }
  }, 30000);

  it("attaque au dé à 4 seul : jamais raté", () => {
    for (let i = 0; i < 8; i++) {
      const { g, me, other } = turnOf("bagarreur", "hero");
      g.phase = "attack";
      const hp = other.hp;
      g.act(me.id, { type: "attack", target: other.id });
      expect(hp - other.hp).toBeGreaterThanOrEqual(1);
      expect(hp - other.hp).toBeLessThanOrEqual(4);
    }
  });

  it("allonger le bras : une aile voisine devient attaquable, pour ce tour seulement", () => {
    const { g, me, other, wings } = turnOf("bagarreur", "villain");
    other.room = wings[1][0];
    g.phase = "attack";
    expect(g.view(me.id).attackable).not.toContain(other.id);
    expect(() => g.act(me.id, { type: "attack", target: other.id })).toThrow(GameError);
    g.act(me.id, { type: "power", power: power(g, me.id, "Coup de pression") });
    expect(g.view(me.id).attackable).toContain(other.id);
    g.act(me.id, { type: "attack", target: other.id });
    expect(other.hp).toBeLessThan(other.maxHp);
  });

  it("choisir sa pièce, seulement avant de se déplacer", () => {
    const { g, me, wings } = turnOf("bonvivant", "neutral");
    const index = power(g, me.id, "Gueuleton");
    g.act(me.id, { type: "power", power: index });
    expect(g.phase).toBe("chooseRoom");
    g.act(me.id, { type: "chooseRoom", room: wings[1][0] });
    expect(me.room).toBe(wings[1][0]);
    expect(g.view(me.id).offers.map((o) => o.index)).not.toContain(index);
  });

  it("fixer les blessures d'un joueur sur le dé", () => {
    const { g, me, other } = turnOf("parieur", "villain");
    other.hp = 1;
    g.act(me.id, { type: "power", power: power(g, me.id, "Tapis"), target: other.id });
    const wounds = other.maxHp - other.hp;
    expect(wounds).toBeGreaterThanOrEqual(1);
    expect(wounds).toBeLessThanOrEqual(6);
  });

  it("un dé peut fixer les dégâts, d'un côté ou de l'autre", () => {
    const { g, me, other } = turnOf("parieur", "hero");
    const before = [me.hp, other.hp];
    g.act(me.id, { type: "power", power: power(g, me.id, "Quitte ou double"), target: other.id });
    const [lost, dealt] = [before[0] - me.hp, before[1] - other.hp];
    expect([lost, dealt].filter(Boolean)).toHaveLength(1);
    const face = lost || dealt;
    expect(face % 2).toBe(dealt ? 0 : 1);
  });

  it("miser en secret, et prendre la place du gagnant", () => {
    const { g, me, rest } = turnOf("parieur", "neutral");
    const picked = rest.find((p) => p.camp === "hero")!;
    expect(g.view(me.id).designation?.targets).toContain(picked.id);
    g.act(me.id, { type: "designate", target: picked.id });
    expect(g.view(me.id).designation).toEqual({ picked: picked.id, targets: [] });
    expect(g.view(picked.id).designation).toBeNull();
    // Le dernier Possédé tombe : les Fêtards gagnent.
    const villains = g.players.filter((p) => p.camp === "villain");
    for (const v of villains) v.hp = 0, v.ko = v !== villains[0];
    villains[0].ko = false;
    villains[0].hp = 1;
    g.phase = "attack";
    g.currentIdx = g.order.indexOf(picked.id);
    let tries = 0;
    while (!villains[0].ko && tries++ < 50) {
      villains[0].room = picked.room;
      g.phase = "attack";
      g.act(picked.id, { type: "attack", target: villains[0].id });
      g.currentIdx = g.order.indexOf(picked.id);
    }
    expect(g.winners).toContain(me.id);
    expect(g.winners).not.toContain(picked.id);
  });

  it("la mise passe avant le premier déplacement", () => {
    const { g, me, other } = turnOf("parieur", "neutral");
    expect(() => g.act(me.id, { type: "roll" })).toThrow(/mise/);
    g.act(me.id, { type: "designate", target: other.id });
    g.act(me.id, { type: "roll" });
  });

  it("fixer les blessures ne profite d'aucun bonus de soin", () => {
    // Même graine, donc même face du dé, avec et sans le bonus aux soins.
    const wounds = ["bagarreur", "altruiste"].map((character) => {
      const { g, me, other } = turnOf("parieur", "villain");
      Object.assign(other, { characterId: character, camp: "hero", revealed: true, hp: 1 });
      g.act(me.id, { type: "power", power: power(g, me.id, "Tapis"), target: other.id });
      return other.maxHp - other.hp;
    });
    expect(wounds[1]).toBe(wounds[0]);
  });

  it("rejouer un tour après le KO d'un autre", () => {
    const { g, me, other } = turnOf("noctambule", "hero");
    other.hp = 1;
    g.phase = "attack";
    let tries = 0;
    while (!other.ko && tries++ < 50) {
      g.act(me.id, { type: "attack", target: other.id });
      if (!other.ko) (g.currentIdx = g.order.indexOf(me.id)), (g.phase = "attack");
    }
    // Le tour fini, c'est de nouveau le sien.
    expect(g.current!.id).toBe(me.id);
    expect(g.phase).toBe("move");
  });

  it("une carte étiquetée marque son mangeur, et l'objectif compte la marque", () => {
    const { g, me, config } = turnOf("vegan", "neutral");
    const apero = config.decks.find((d) => d.id === "apero")!;
    const only = { ...config, decks: config.decks.map((d) => (d === apero ? { ...d, cards: d.cards.filter((c) => c.id === "saucisson") } : d)) };
    const t = turnOf("vegan", "neutral", 6, only);
    t.me.room = only.rooms.find((r) => r.effect?.type === "draw" && r.effect.deck === "apero")!.id;
    t.g.phase = "room";
    const hp = t.me.hp;
    t.g.act(t.me.id, { type: "useRoom" });
    // Le Régime strict propose de jeter la carte : on refuse, on la subit.
    expect(t.g.view(t.me.id).decision?.options.map((o) => o.id)).toContain("no");
    t.g.act(t.me.id, { type: "choose", option: "no" });
    expect(t.me.hp).toBe(hp - 1);
    expect(t.me.marks.viande).toBe(1);
    expect(me.marks.viande).toBeUndefined();
    expect(g.phase).toBe("move");
  });

  it("le premier KO d'un autre révèle de force", () => {
    const { g, me, rest } = turnOf("altruiste", "neutral");
    g.players.forEach((p) => (p.revealed = false));
    const victim = rest.find((p) => p.camp === "hero")!;
    victim.hp = 1;
    g.currentIdx = g.order.indexOf(rest.find((p) => p !== victim)!.id);
    const attacker = g.current!;
    g.phase = "attack";
    let tries = 0;
    while (!victim.ko && tries++ < 50) {
      g.act(attacker.id, { type: "attack", target: victim.id });
      g.currentIdx = g.order.indexOf(attacker.id);
      g.phase = "attack";
    }
    expect(me.revealed).toBe(true);
  });

  it("à la place de l'attaque : le tour se termine", () => {
    const config: GameConfig = {
      ...example,
      characters: example.characters.map((c) => c.id !== "bonvivant" ? c : {
        ...c,
        powers: [{ name: "Cul sec", text: "", when: "insteadOfAttack", target: "room", do: [{ type: "dealCard", who: "target", deck: "bouteille" }] }],
      }),
    };
    const { g, me, other } = turnOf("bonvivant", "hero", 6, config);
    expect(g.view(me.id).offers).toEqual([]);
    g.phase = "attack";
    g.act(me.id, { type: "power", power: 0, target: other.id });
    expect(g.current!.id).not.toBe(me.id);
  });

  /** La pioche réduite à une carte, et le joueur dans la pièce qui la fait piocher. */
  function drawing(who: string, camp: "hero" | "villain" | "neutral", deck: string, card?: string) {
    const config = !card ? example : {
      ...example,
      decks: example.decks.map((d) => (d.id === deck ? { ...d, cards: d.cards.filter((c) => c.id === card) } : d)),
    };
    const t = turnOf(who, camp, 6, config);
    t.me.room = config.rooms.find((r) => r.effect.type === "draw" && r.effect.deck === deck)!.id;
    t.g.phase = "room";
    return t;
  }

  it("garder une carte, la compter, puis la jouer", () => {
    const { g, me } = drawing("barman", "hero", "bouteille", "grandcru");
    me.hp = 3;
    g.act(me.id, { type: "useRoom" });
    g.act(me.id, { type: "choose", option: "keep" });
    expect([me.hp, me.kept.length]).toEqual([3, 1]);
    expect(g.view("p1").players[0].kept).toEqual(["bouteille"]);
    expect(g.view("p1").kept).toEqual([]);
    g.currentIdx = g.order.indexOf(me.id);
    g.phase = "move";
    g.act(me.id, { type: "drink", card: 0 });
    expect([me.hp, me.kept.length]).toEqual([7, 0]);
    expect(() => g.act(me.id, { type: "drink", card: 0 })).toThrow(GameError);
  });

  it("regarder plusieurs cartes et en garder une", () => {
    const { g, me } = drawing("barman", "neutral", "bouteille");
    g.act(me.id, { type: "useRoom" });
    const first = g.view(me.id).decision!;
    expect(first.options.map((o) => o.kind)).toEqual(["card", "card"]);
    expect(g.view("p1").decision).toBeNull();
    g.act(me.id, { type: "choose", option: "1" });
    expect(g.view(me.id).decision!.options.map((o) => o.kind)).toEqual(["use", "keep"]);
    expect(g.view(me.id).decision!.card!.id).toBe(first.options[1].card!.id);
  });

  it("devant un ragot, le menteur choisit son camp et tous les destinataires confirment", () => {
    for (const [who, options] of [["mytho", 3], ["bagarreur", 1]] as const) {
      const { g, me, other, config } = drawing("pipelette", "hero", "ragot", "r1");
      // La Pipelette envoie le ragot à un joueur ; le Mytho est à la table.
      other.characterId = who;
      const liar = g.players[2];
      liar.characterId = who === "mytho" ? "bagarreur" : "mytho";
      me.revealed = false;
      g.act(me.id, { type: "useRoom" });
      g.act(me.id, { type: "choose", option: other.id });
      expect(g.view(other.id).decision!.options).toHaveLength(options);
      const villain = config.camps.villain.name;
      expect(villain).toBeTruthy();
      other.camp = "hero";
      const hp = other.hp;
      g.act(other.id, { type: "choose", option: options === 3 ? "villain" : "ok" });
      expect(hp - other.hp).toBe(options === 3 ? 2 : 0);
      expect(other.lies).toBe(options === 3 ? 1 : 0);
    }
  });

  it("un ragot donné à plusieurs attend chacun à son tour", () => {
    const { g, me, rest } = turnOf("pipelette", "hero");
    rest[0].characterId = "mytho";
    g.act(me.id, { type: "power", power: power(g, me.id, "Tournée de potins") });
    const asked: string[] = [];
    while (g.decision) {
      asked.push(g.decision.player);
      g.act(g.decision.player, { type: "choose", option: g.decision.options[0].id });
    }
    expect(asked.sort()).toEqual(rest.map((p) => p.id).sort());
  });

  it("annoncer un camp, vrai ou faux, avec la même phrase", () => {
    const lines = (["hero", "villain"] as const).map((camp) => {
      const { g, me, rest } = turnOf("voyante", camp);
      me.revealed = false;
      const target = rest.find((p) => p.camp === "neutral")!;
      g.act(me.id, { type: "power", power: power(g, me.id, "Vision") + (camp === "villain" ? 1 : 0), target: target.id });
      // Dans les deux cas la table attend une confirmation avant la phrase.
      expect(g.view(target.id).deciding).toBe(me.id);
      g.act(me.id, { type: "choose", option: camp === "villain" ? "neutral" : "ok" });
      expect(me.revealed).toBe(false);
      return g.view(target.id).log.slice(-2).map((l) => l.text);
    });
    expect(lines[0]).toEqual(lines[1]);
  });

  it("imiter un personnage révélé : ses pouvoirs deviennent jouables", () => {
    const { g, me, other } = turnOf("mytho", "villain");
    other.characterId = "parieur";
    other.camp = "villain";
    other.revealed = true;
    g.act(me.id, { type: "power", power: power(g, me.id, "Imitateur"), target: other.id });
    const copied = g.view(me.id).myPowers.map((p) => p.name);
    expect(copied).toContain("Tapis");
    const index = copied.indexOf("Tapis");
    expect(g.view(me.id).offers.map((o) => o.index)).toContain(index);
    g.act(me.id, { type: "power", power: index, target: other.id });
  });

  it("refuse les nouvelles briques mal écrites", () => {
    const turn = { name: "P", text: "", when: "turn", target: "other", do: [{ type: "setDamage", who: "target", amount: 2 }] };
    expect(powerErrors("X", turn)).toEqual([]);
    for (const bad of [
      { ...turn, do: [{ type: "setDamage", who: "target", amount: "roll" }] },
      { ...turn, when: "insteadOfMove", do: [{ type: "chooseRoom" }] },
      { ...turn, when: "insteadOfAttack", do: [{ type: "reach" }] },
      { ...turn, do: [{ type: "mark" }] },
    ])
      expect(powerErrors("X", bad), JSON.stringify(bad)).toHaveLength(1);
  });
});

describe("briques des cartes à fort impact", () => {
  const item = (mods: object) => ({ deck: "bagarre", id: "essai", name: "Essai", text: "", config: { id: "essai", name: "Essai", text: "", item: mods } });
  /** `p0` joue la carte `id` de l'exemple, piochée dans la pièce qui la distribue. */
  function play(deck: string, id: string) {
    const config = { ...example, decks: example.decks.map((d) => (d.id === deck ? { ...d, cards: d.cards.filter((c) => c.id === id) } : d)) };
    const t = turnOf("bagarreur", "hero", 6, config);
    const room = config.rooms.find((r) => r.effect.type === "draw" && r.effect.deck === deck)!.id;
    for (const p of t.g.players) Object.assign(p, { room, revealed: p === t.me });
    t.g.phase = "room";
    return t;
  }

  it("toucher toute une pièce, ou tous les autres", () => {
    const boules = play("bagarre", "boules");
    const away = boules.rest[1];
    away.room = boules.wings[2][0];
    const before = boules.g.players.map((p) => p.hp);
    boules.g.act(boules.me.id, { type: "useRoom" });
    boules.g.act(boules.me.id, { type: "choose", option: boules.other.id });
    // La pièce visée, le piocheur compris ; pas celui qui est ailleurs.
    expect(boules.g.players.map((p, i) => before[i] - p.hp)).toEqual([2, 2, 0, 2, 2, 2]);

    const alarme = play("bagarre", "alarme");
    const hp = alarme.g.players.map((p) => p.hp);
    alarme.g.act(alarme.me.id, { type: "useRoom" });
    expect(alarme.g.players.map((p, i) => hp[i] - p.hp)).toEqual([0, 1, 1, 1, 1, 1]);
  });

  it("viser l'aile voisine, mais pas plus loin", () => {
    const { g, me, other, rest, wings } = play("bagarre", "poussee");
    // La pièce des pioches est mélangée : on place tout le monde à partir d'une aile du haut.
    me.room = wings[0][0];
    other.room = wings[1][0];
    rest[1].room = wings[2][0];
    (g as unknown as { playCard(p: unknown, c: unknown): void }).playCard(me, { deck: "bagarre", id: "poussee", name: "", text: "", config: g.config.decks[1].cards[0] });
    const offered = g.view(me.id).decision!.options.map((o) => o.id);
    expect(offered).toContain(other.id);
    expect(offered).not.toContain(rest[1].id);
  });

  it("à l'abri jusqu'à son prochain tour", () => {
    const { g, me, other } = play("apero", "sieste");
    g.act(me.id, { type: "useRoom" });
    expect(g.view(other.id).players.find((p) => p.id === me.id)!.shielded).toBe(true);
    g.currentIdx = g.order.indexOf(other.id);
    g.phase = "attack";
    other.room = me.room;
    expect(g.view(other.id).attackable).not.toContain(me.id);
    expect(() => g.act(other.id, { type: "attack", target: me.id })).toThrow(GameError);
    let turns = 0;
    do { g.phase = "attack"; g.act(g.current!.id, { type: "endTurn" }); }
    while (g.current!.id !== me.id && turns++ < 10);
    expect(me.shielded).toBe(false);
  });

  it("un effet selon que le joueur est révélé", () => {
    for (const [revealed, gained] of [[true, 6], [false, 1]] as const) {
      const { g, me } = play("bouteille", "champagne");
      me.hp = me.maxHp - 6;
      me.revealed = revealed;
      g.act(me.id, { type: "useRoom" });
      g.act(me.id, { type: "choose", option: "use" });
      expect(me.hp).toBe(me.maxHp - 6 + gained);
    }
  });

  it("objets : longue portée et éclats autour de la cible", () => {
    const { g, me, other, rest, wings } = turnOf("noctambule", "hero");
    for (const p of g.players) p.revealed = false;
    other.room = rest[1].room = wings[1][0];
    g.phase = "attack";
    expect(g.view(me.id).attackable).not.toContain(other.id);
    me.items = [item({ longReach: true, splash: 1, d4Attack: true })];
    const before = [other.hp, rest[1].hp, rest[2].hp];
    g.act(me.id, { type: "attack", target: other.id });
    expect(before[0] - other.hp).toBeGreaterThan(0);
    expect([before[1] - rest[1].hp, before[2] - rest[2].hp]).toEqual([1, 0]);
  });

  it("objets : PV à chaque tour, à chaque coup donné, et dégâts en retour", () => {
    const { g, me, other } = turnOf("noctambule", "hero");
    for (const p of g.players) p.revealed = false;
    me.items = [item({ leech: 2, d4Attack: true })];
    other.items = [item({ thorns: 1 })];
    me.hp = me.maxHp - 5;
    g.phase = "attack";
    g.act(me.id, { type: "attack", target: other.id });
    expect(me.hp).toBe(me.maxHp - 4);

    const next = g.current!;
    next.items = [item({ regen: 1 })];
    next.hp = next.maxHp - 3;
    let turns = 0;
    do { g.phase = "attack"; g.act(g.current!.id, { type: "endTurn" }); }
    while (g.current!.id !== next.id && turns++ < 10);
    expect(next.hp).toBe(next.maxHp - 2);
  });

  it("les éclats laissent jouer les réactions, et les boules touchent une cible pas encore placée", () => {
    const { g, me, other, rest } = turnOf("noctambule", "hero");
    const sleeper = rest[1];
    Object.assign(sleeper, { characterId: "noctambule", camp: "neutral", revealed: true, hp: 1 });
    me.items = [item({ splash: 1, d4Attack: true })];
    g.phase = "attack";
    g.act(me.id, { type: "attack", target: other.id });
    expect([sleeper.hp, sleeper.ko]).toEqual([1, false]);

    const boules = play("bagarre", "boules");
    boules.other.room = null;
    const hp = boules.other.hp;
    boules.g.act(boules.me.id, { type: "useRoom" });
    boules.g.act(boules.me.id, { type: "choose", option: boules.other.id });
    expect(boules.other.hp).toBe(hp - 2);
  });

  it("à l'abri : annoncé, et sans riposte reçue ; les confidences restent discrètes", () => {
    const sieste = play("apero", "sieste");
    sieste.g.act(sieste.me.id, { type: "useRoom" });
    expect(sieste.g.view(sieste.other.id).log.some((l) => l.text.includes("à l'abri"))).toBe(true);
    Object.assign(sieste.other, { characterId: "bagarreur", camp: "hero", revealed: true });
    sieste.g.phase = "attack";
    sieste.me.characterId = "noctambule";
    const hp = sieste.me.hp;
    sieste.g.act(sieste.me.id, { type: "attack", target: sieste.other.id });
    expect(sieste.me.hp).toBe(hp);

    const { g, me, other } = play("ragot", "r10");
    g.act(me.id, { type: "useRoom" });
    g.act(me.id, { type: "choose", option: other.id });
    while (g.decision) g.act(g.decision.player, { type: "choose", option: g.decision.options[0].id });
    expect(g.view(other.id).log.some((l) => l.text.includes("espionne"))).toBe(false);
    expect(g.view(me.id).players.find((p) => p.id === other.id)!.camp).toBe(other.camp);
  });

  it("compter les soins : seuls ceux qui rendent des PV", () => {
    const { g, me } = play("apero", "raclette");
    me.hp = me.maxHp;
    g.act(me.id, { type: "useRoom" });
    expect(me.heals).toBe(0);
    const again = play("apero", "raclette");
    again.me.hp = again.me.maxHp - 3;
    again.g.act(again.me.id, { type: "useRoom" });
    expect(again.me.heals).toBe(1);
  });
});
