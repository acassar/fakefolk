import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Game as RevealGame, GameError } from "../src/server/engine";

/**
 * Ces tests choisissent des personnages précis : ils jouent sans le tirage au sort du mode révélation
 * (le seul mode proposé aux joueurs, testé dans reveal.test.ts).
 */
class Game extends RevealGame {
  constructor(...args: ConstructorParameters<typeof RevealGame>) {
    super(...args);
    this.settings = { ...this.settings, revealMode: false };
  }
}
import { validateConfig } from "../src/shared/config";
import { PACE, textPace } from "../src/shared/pace";
import { DEFAULT_TEXTS, makeT } from "../src/shared/texts";
import type { Action, GameConfig, Phase } from "../src/shared/types";
import type { Mods, PowerConfig } from "../src/shared/powers";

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
      if (rnd() < 0.1) return { type: "power", power: Math.floor(rnd() * 4), target: pick(others).id };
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
    }, 30_000);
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

  it("contracte « de Le » et « à Le » devant un nom du thème", () => {
    const t = makeT({});
    expect(t("turnOf", { name: "Le Débatteur" })).toBe("Au tour du Débatteur");
    expect(t("logTurn", { name: "Les Jumeaux (Adri)" })).toBe("C'est aux Jumeaux (Adri) de jouer.");
    expect(t("turnOf", { name: "La DJ" })).toBe("Au tour de La DJ");
    expect(t("turnOf", { name: "Lecteur" })).toBe("Au tour de Lecteur");
    const custom = makeT({ x: "{name}{hp} monde {name}" });
    expect(custom("x" as never, { name: "Le Z" })).toBe("Le ZPV monde Le Z");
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

describe("corrections de relecture", () => {
  it("refuse une répartition sans héros ou sans méchant", () => {
    expect(validateConfig({ ...config, distribution: { "4": [0, 2, 2] } }).join()).toMatch(/distribution/);
    expect(validateConfig({ ...config, distribution: { "4": [2, 1, 1] } })).toEqual([]);
  });

  it("refuse un effet sans valeur numérique", () => {
    const decks = structuredClone(config.decks);
    delete (decks[0].cards[0].effect as { amount?: number }).amount;
    expect(validateConfig({ ...config, decks }).join()).toMatch(/amount/);
  });

  it("un texte de thème invalide retombe sur le texte par défaut", () => {
    const g = new Game("T", { ...config, theme: { texts: { logJoin: 5 as unknown as string } } });
    expect(() => g.join("a", "A")).not.toThrow();
  });

  it("une déconnexion dans le salon garde la place et le personnage", () => {
    const g = new Game("T", config);
    g.join("a", "A");
    g.pickCharacter("a", config.characters[0].id);
    g.setConnected("a", false);
    g.join("a", "A");
    expect(g.players).toHaveLength(1);
    expect(g.players[0].characterId).toBe(config.characters[0].id);
    expect(g.hostId).toBe("a");
    g.leave("a");
    expect(g.players).toHaveLength(0);
  });

  it("les KO de méchants ne comptent pas pour leur victoire", () => {
    const g = setup(7, 5);
    const villains = g.players.filter((p) => p.camp === "villain");
    const neutral = g.players.find((p) => p.camp === "neutral")!;
    for (const p of [villains[0], villains[1], neutral]) { p.ko = true; p.hp = 0; }
    (g as unknown as { checkWin(): void }).checkWin();
    expect(g.phase).not.toBe("over");
  });
});

describe("pause à la déconnexion", () => {
  it("met la partie en pause puis la reprend au retour du joueur", () => {
    const g = setup(5, 9);
    const other = g.players.find((p) => p.id !== g.current!.id)!;
    g.setConnected(other.id, false);
    expect(g.view(g.current!.id).waitingFor).toEqual([other.id]);
    expect(() => g.act(g.current!.id, { type: "roll" })).toThrow(/pause/);
    g.setConnected(other.id, true);
    expect(g.waitingFor).toEqual([]);
    expect(() => g.act(g.current!.id, { type: "roll" })).not.toThrow();
  });

  it("l'hôte peut continuer sans le joueur absent, dont les tours sont passés", () => {
    const g = setup(5, 11);
    const cur = g.current!.id;
    const host = g.hostId!;
    const absent = cur !== host ? cur : g.players.find((p) => p.id !== host)!.id;
    g.setConnected(absent, false);
    const notHost = g.players.find((p) => p.id !== host && p.id !== absent)!.id;
    expect(() => g.continueWithout(notHost, absent)).toThrow(/hôte/);
    g.continueWithout(host, absent);
    expect(g.waitingFor).toEqual([]);
    expect(g.current!.id).not.toBe(absent);
    // Sur un tour complet, l'absent n'est jamais le joueur actif.
    for (let k = 0; k < 6 && g.phase !== "over"; k++) {
      expect(g.current!.id).not.toBe(absent);
      g.act(g.current!.id, { type: "roll" });
      if (g.phase === "chooseRoom") g.act(g.current!.id, { type: "chooseRoom", room: config.rooms.find((r) => r.id !== g.current!.room)!.id });
      if (g.phase === "room") g.act(g.current!.id, { type: "skipRoom" });
      if (g.phase === "attack") g.act(g.current!.id, { type: "endTurn" });
    }
    g.setConnected(absent, true);
    expect(g.players.find((p) => p.id === absent)!.away).toBe(false);
  });

  it("si l'hôte est absent, un joueur présent peut décider", () => {
    const g = setup(4, 2);
    g.setConnected(g.hostId!, false);
    const other = g.players.find((p) => p.id !== g.hostId)!.id;
    expect(() => g.continueWithout(other, g.hostId!)).not.toThrow();
  });
});

describe("pause : cas limites", () => {
  it("revenir via join lève le statut d'absent", () => {
    const g = setup(4, 4);
    const host = g.hostId!;
    const absent = g.players.find((p) => p.id !== host)!.id;
    g.setConnected(absent, false);
    g.continueWithout(host, absent);
    g.join(absent, "x");
    expect(g.players.find((p) => p.id === absent)!.away).toBe(false);
    expect(g.view(host).log.at(-1)!.text).toMatch(/reprend/);
  });

  it("refuse de continuer sans le dernier joueur présent", () => {
    const g = setup(4, 6);
    const host = g.players.find((p) => p.id === g.hostId)!;
    const others = g.players.filter((p) => p.id !== host.id);
    host.ko = true;
    g.setConnected(others[1].id, false);
    g.setConnected(others[2].id, false);
    g.continueWithout(host.id, others[1].id);
    g.continueWithout(host.id, others[2].id);
    g.setConnected(others[0].id, false);
    expect(() => g.continueWithout(host.id, others[0].id)).toThrow(/au moins un joueur/);
    expect(g.waitingFor).toEqual([others[0].id]);
  });
});

describe("spectateurs", () => {
  it("un spectateur ne voit aucun secret et ne peut pas jouer", () => {
    for (let seed = 1; seed < 200; seed++) {
      const g = setup(5, seed);
      g.spectate("spec", "Spec");
      expect(() => g.act("spec", { type: "roll" })).toThrow(GameError);
      const rnd = seeded(seed);
      for (let k = 0; k < 400 && g.phase !== "over"; k++) {
        const v = g.view("spec");
        expect(v.spectator).toBe(true);
        for (const p of v.players) if (!p.revealed) expect(p.camp).toBeNull();
        expect(v.log.some((l) => l.private)).toBe(false);
        expect(v.pendingCard).toBeNull();
        for (const e of v.events) if (e.kind === "draw" && e.deck === "ragot") expect(e.card).toBeNull();
        try { g.act(g.current!.id, botAction(g, rnd)); } catch (e) { if (!(e instanceof GameError)) throw e; g.act(g.current!.id, { type: "endTurn" }); }
      }
      if (g.view("spec").events.some((e) => e.kind === "draw" && e.deck === "ragot")) return;
    }
    throw new Error("aucun ragot vu par le spectateur");
  });

  it("un spectateur absent ne met pas la partie en pause", () => {
    const g = setup(4, 1);
    g.spectate("spec", "Spec");
    g.setConnected("spec", false);
    expect(g.waitingFor).toEqual([]);
    expect(() => g.spectate(g.players[0].id, "x")).toThrow(/joues déjà/);
  });
});

describe("spectateurs : cas limites", () => {
  it("les spectateurs partis libèrent leur place", () => {
    const g = new Game("T", config);
    for (let i = 0; i < 20; i++) {
      g.spectate(`s${i}`, "s");
      g.setConnected(`s${i}`, false);
    }
    expect(() => g.spectate("new", "n")).not.toThrow();
  });

  it("dans le salon, on peut passer de spectateur à joueur et inversement", () => {
    const g = new Game("T", config);
    g.setRole("a", "A", true);
    expect(g.isSpectator("a")).toBe(true);
    g.setRole("a", "A", false);
    expect(g.isSpectator("a")).toBe(false);
    expect(g.players.map((p) => p.id)).toEqual(["a"]);
    g.setRole("a", "A", true);
    expect(g.players).toHaveLength(0);
  });
});

describe("statistiques de fin de partie", () => {
  function playOut(g: Game, seed: number) {
    const rnd = seeded(seed);
    for (let k = 0; k < 5000 && g.phase !== "over"; k++) {
      try { g.act(g.current!.id, botAction(g, rnd)); } catch (e) { if (!(e instanceof GameError)) throw e; g.act(g.current!.id, { type: "endTurn" }); }
    }
  }

  it("restent cachées pendant la partie", () => {
    const g = setup(5, 4);
    expect(g.view("player-0").stats).toBeNull();
  });

  it("sont cohérentes avec la partie jouée", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const g = setup(6, seed);
      playOut(g, seed * 3);
      expect(g.phase).toBe("over");
      const st = g.view("player-0").stats!;
      expect(st).not.toBeNull();
      const all = Object.values(st.players);
      expect(all).toHaveLength(6);
      expect(st.turns).toBe(all.reduce((n, p) => n + p.turns, 0));
      // Chaque KO causé par un joueur est compté chez son auteur, jamais plus que les KO réels.
      const kos = g.players.filter((p) => p.ko).length;
      expect(all.reduce((n, p) => n + p.kos, 0)).toBeLessThanOrEqual(kos);
      // Les dégâts infligés par des joueurs ne dépassent jamais les dégâts encaissés.
      expect(all.reduce((n, p) => n + p.damageDealt, 0)).toBeLessThanOrEqual(all.reduce((n, p) => n + p.damageTaken, 0));
      for (const p of all) {
        expect(p.misses).toBeLessThanOrEqual(p.attacks);
        expect(p.biggestHit).toBeLessThanOrEqual(p.damageDealt);
      }
      for (const a of st.awards) {
        expect(a.value).toBeGreaterThan(0);
        expect(a.players.length).toBeGreaterThan(0);
      }
    }
  });

  it("chaque titre a ses textes par défaut", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const g = setup(7, seed);
      playOut(g, seed);
      for (const a of g.view("player-0").stats!.awards) seen.add(a.id);
    }
    expect(seen.size).toBeGreaterThan(5);
    for (const id of seen) {
      expect(DEFAULT_TEXTS).toHaveProperty(`award_${id}`);
      expect(DEFAULT_TEXTS).toHaveProperty(`award_${id}_text`);
    }
  });
});

describe("temps par tour", () => {
  function timed(seconds: number) {
    let t = 1_000_000;
    const clock = { now: () => t, advance: (ms: number) => (t += ms) };
    const g = new Game("TEST", config, seeded(9), clock.now);
    for (let i = 0; i < 4; i++) {
      g.join(`player-${i}`, `J${i}`);
      g.pickCharacter(`player-${i}`, config.characters[i].id);
    }
    if (seconds) g.setTurnSeconds("player-0", seconds);
    g.start("player-0");
    return { g, clock };
  }

  it("sans limite par défaut", () => {
    const { g, clock } = timed(0);
    expect(g.settings.turnSeconds).toBe(0);
    expect(g.view("player-0").turnRemainingMs).toBeNull();
    const cur = g.current!.id;
    clock.advance(3_600_000);
    expect(g.tick()).toBe(false);
    expect(g.current!.id).toBe(cur);
  });

  it("seul l'hôte règle la durée, dans le salon, parmi les valeurs proposées", () => {
    const g = new Game("TEST", config, seeded(1));
    g.join("a", "A");
    g.join("b", "B");
    expect(() => g.setTurnSeconds("b", 60)).toThrow(GameError);
    expect(() => g.setTurnSeconds("a", 7)).toThrow(GameError);
    g.setTurnSeconds("a", 90);
    expect(g.view("b").settings.turnSeconds).toBe(90);
    const { g: started } = timed(60);
    expect(() => started.setTurnSeconds("player-0", 120)).toThrow(GameError);
  });

  it("passe le tour quand le temps est écoulé", () => {
    const { g, clock } = timed(60);
    const first = g.current!.id;
    // Le chrono part une fois le bandeau « à toi de jouer » passé.
    clock.advance(PACE.yourTurn);
    expect(g.view(first).turnRemainingMs).toBe(60_000);
    clock.advance(59_000);
    expect(g.tick()).toBe(false);
    expect(g.view(first).turnRemainingMs).toBe(1_000);
    clock.advance(1_000);
    expect(g.tick()).toBe(true);
    expect(g.current!.id).not.toBe(first);
    // Le chrono du suivant part une fois lues les annonces (temps écoulé, changement de tour).
    const timeout = [...g.view(first).log].reverse().find((l) => l.text.includes("Temps écoulé"))!.text;
    expect(g.view(first).turnRemainingMs).toBe(60_000 + textPace(timeout) + PACE.turn);
    expect(g.view(first).log.some((l) => l.text.includes("Temps écoulé"))).toBe(true);
  });

  it("le temps de lecture des annonces de son tour n'est pas pris sur le chrono", () => {
    const { g, clock } = timed(60);
    const cur = g.current!.id;
    clock.advance(PACE.yourTurn);
    g.act(cur, { type: "roll" });
    expect(g.current!.id).toBe(cur);
    // Le lancer de dés s'affiche d'abord : le chrono l'attend.
    expect(g.view(cur).turnRemainingMs).toBeGreaterThanOrEqual(60_000 + PACE.roll);
  });

  it("un tour en attente de cible est aussi passé", () => {
    for (let seed = 1; seed < 300; seed++) {
      let t = 0;
      const g = new Game("TEST", config, seeded(seed), () => t);
      for (let i = 0; i < 5; i++) {
        g.join(`player-${i}`, `J${i}`);
        g.pickCharacter(`player-${i}`, config.characters[i].id);
      }
      g.setTurnSeconds("player-0", 60);
      g.start("player-0");
      const rnd = seeded(seed);
      for (let k = 0; k < 400 && g.phase !== "over"; k++) {
        try { g.act(g.current!.id, botAction(g, rnd)); } catch (e) { if (!(e instanceof GameError)) throw e; g.act(g.current!.id, { type: "endTurn" }); }
        if (g.phase === "cardTarget") {
          const cur = g.current!.id;
          t += 600_000;
          expect(g.tick()).toBe(true);
          expect(g.current!.id).not.toBe(cur);
          expect(g.phase).toBe("move");
          expect(g.pendingCard).toBeNull();
          return;
        }
      }
    }
    throw new Error("aucune carte à cible trouvée");
  });

  it("le chrono est gelé pendant une pause, avec 10 s minimum à la reprise", () => {
    const { g, clock } = timed(60);
    const cur = g.current!.id;
    clock.advance(PACE.yourTurn + 55_000);
    const other = g.players.find((p) => p.id !== cur)!.id;
    g.setConnected(other, false);
    g.tick();
    clock.advance(600_000);
    expect(g.tick()).toBe(false);
    expect(g.view(cur).turnRemainingMs).toBe(5_000);
    g.setConnected(other, true);
    expect(g.tick()).toBe(true);
    expect(g.current!.id).toBe(cur);
    expect(g.view(cur).turnRemainingMs).toBe(10_000);
    clock.advance(10_000);
    expect(g.tick()).toBe(true);
    expect(g.current!.id).not.toBe(cur);
  });
});

describe("secrets", () => {
  /** Vérifie, du point de vue d'un observateur, qu'aucun secret d'un autre joueur ne fuit. */
  function checkView(g: Game, observer: string) {
    const v = g.view(observer);
    const seen = new Set(v.log.map((l) => l.text));
    const over = g.phase === "over";
    const knows = (id: string) => g.players.find((p) => p.id === observer)?.knownCamps.has(id) ?? false;
    for (const p of g.players) {
      const pv = v.players.find((x) => x.id === p.id)!;
      if (p.id === observer || over) continue;
      if (!p.revealed && !knows(p.id)) expect(pv.camp, `camp de ${p.id} vu par ${observer}`).toBeNull();
      expect(pv.objectiveId).toBeNull();
    }
    if (!over) {
      expect(v.stats).toBeNull();
      expect(v.winners).toBeNull();
    }
    if (g.current?.id !== observer) expect(v.pendingCard).toBeNull();
    // Messages privés adressés à d'autres : jamais dans la vue.
    const log = (g as unknown as { log: { text: string; to?: string[] }[] }).log;
    const allowed = new Set(log.filter((l) => !l.to || l.to.includes(observer)).map((l) => l.text));
    for (const l of log.slice(-80))
      if (l.to && !allowed.has(l.text))
        expect(seen.has(l.text), `message privé vu par ${observer}`).toBe(false);
  }

  for (const n of [4, 7, 10]) {
    it(`aucun camp ni message privé ne fuit, à ${n} joueurs et pour un spectateur`, () => {
      for (let seed = 1; seed <= 6; seed++) {
        const g = setup(n, seed * 31 + n);
        g.spectate("spec", "Curieux");
        const rnd = seeded(seed * 17);
        for (let k = 0; k < 600 && g.phase !== "over"; k++) {
          const before = g.current!.id;
          try { g.act(before, botAction(g, rnd)); } catch (e) { if (!(e instanceof GameError)) throw e; g.act(before, { type: "endTurn" }); }
          if (rnd() < 0.05 && (g.phase as Phase) !== "over") {
            const spy = g.players.find((p) => p.id === g.current!.id)!;
            try { g.act(spy.id, { type: "power", power: 0, target: g.players.find((p) => p.id !== spy.id)!.id }); } catch (e) { if (!(e instanceof GameError)) throw e; }
          }
          for (const p of g.players) checkView(g, p.id);
          checkView(g, "spec");
        }
      }
    }, 30_000);
  }

  it("le hasard du serveur ne vient pas de Math.random", () => {
    const original = Math.random;
    Math.random = () => { throw new Error("Math.random utilisé"); };
    try {
      const g = new Game("TEST", config);
      for (let i = 0; i < 4; i++) {
        g.join(`player-${i}`, `J${i}`);
        g.pickCharacter(`player-${i}`, config.characters[i].id);
      }
      g.start("player-0");
      g.act(g.current!.id, { type: "roll" });
    } finally {
      Math.random = original;
    }
  });
});

describe("équilibre", () => {
  it("les méchants gagnent à 3 KO hors de leur camp, 4 à partir de 9 joueurs", () => {
    expect(setup(8).villainKoGoal).toBe(3);
    expect(setup(9).villainKoGoal).toBe(4);
    expect(setup(10).view("player-0").villainKoGoal).toBe(4);
    const custom = new Game("TEST", { ...config, villainKoGoal: { "5": 2 } }, seeded(1));
    for (let i = 0; i < 5; i++) custom.join(`p${i}`, `J${i}`);
    expect(custom.villainKoGoal).toBe(2);
  });

  it("un soin de pouvoir rend le montant prévu, une seule fois", () => {
    const g = setup(4, 5);
    const hero = g.players.find((p) => p.camp === "hero")!;
    hero.hp = hero.maxHp - 6;
    hero.revealed = true;
    g.order = [hero.id, ...g.order.filter((id) => id !== hero.id)];
    g.currentIdx = 0;
    const power = config.characters.find((c) => c.id === hero.characterId)!.powers.findIndex((p) => p.camp === "hero");
    g.act(hero.id, { type: "power", power });
    expect(hero.hp).toBe(hero.maxHp - 2);
    expect(g.view(hero.id).spent).toEqual([power]);
    expect(() => g.act(hero.id, { type: "power", power })).toThrow(GameError);
  });

  it("refuse un ancien pouvoir de camp, et un nombre de KO invalide", () => {
    const old = { ...config, camps: { ...config.camps, hero: { ...config.camps.hero, power: { name: "X", text: "", effect: "heal" } } } };
    expect(validateConfig(old).join()).toMatch(/pouvoirs de camp/);
    expect(validateConfig({ ...config, villainKoGoal: { "6": 0 } }).join()).toMatch(/villainKoGoal/);
  });
});

describe("pouvoirs passifs : défense et attaque", () => {
  const passive = (mods?: Mods): PowerConfig[] => (mods ? [{ name: "P", text: "", when: "passive", mods }] : []);
  function duel(attacker?: Mods, target?: Mods) {
    const cfg: GameConfig = JSON.parse(JSON.stringify(config));
    cfg.characters[0].powers = passive(attacker);
    cfg.characters[1].powers = passive(target);
    // d6 = 6, d4 = 4 à chaque lancer : 2 dégâts de base.
    const g = new Game("TEST", cfg, () => 0.99);
    for (let i = 0; i < 4; i++) {
      g.join(`player-${i}`, `J${i}`);
      g.pickCharacter(`player-${i}`, cfg.characters[i].id);
    }
    g.start("player-0");
    const a = g.players[0], t = g.players[1];
    a.room = t.room = g.wings[0][0];
    t.hasPlayed = a.hasPlayed = true;
    g.currentIdx = g.order.indexOf(a.id);
    g.phase = "attack";
    const before = t.hp;
    g.act(a.id, { type: "attack", target: t.id });
    return before - t.hp;
  }

  it("sont acceptés par la validation", () => {
    const cfg: GameConfig = JSON.parse(JSON.stringify(config));
    cfg.characters[0].powers = passive({ defense: 1 });
    cfg.characters[1].powers = passive({ attackBonus: 1 });
    expect(validateConfig(cfg)).toEqual([]);
    cfg.characters[1].powers = passive({ attackBonus: 0 });
    expect(validateConfig(cfg)).toHaveLength(1);
  });

  it("modifient les dégâts d'attaque", () => {
    expect(duel()).toBe(2);
    expect(duel({ attackBonus: 1 })).toBe(3);
    expect(duel(undefined, { defense: 1 })).toBe(1);
    expect(duel({ attackBonus: 1 }, { defense: 1 })).toBe(2);
  });
});
