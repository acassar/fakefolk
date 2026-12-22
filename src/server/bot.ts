import { Game, GameError } from "./engine";
import { powersOf, type ActivePower, type PowerConfig } from "../shared/powers";
import type { Action, CampKind, DecisionView, PlayerView } from "../shared/types";
import { goalOf, progress } from "./brain/goals";
import { awake, cardConfig as configOfCard, character, hpOf, look, maxHpOf, targetsOf } from "./brain/sight";
import {
  attackValue, bestAttack, bestTarget, blindValue, cardValue, deckValue, effectsValue, heal, modsWorth, roomValue,
  type Mind, type Scene,
} from "./brain/worth";

/** Le caractère d'un bot : de futurs niveaux de difficulté n'auront qu'à changer ces nombres. */
export interface BotProfile {
  /** Part de hasard dans ses choix : il se trompe parfois, et ne joue pas deux fois pareil. */
  noise: number;
  /** Ce qu'il retient des gestes des autres, de 0 (rien) à 1. */
  deduce: number;
  /** La fréquence à laquelle il ment quand il le peut. */
  bluff: number;
}

export const DEFAULT_PROFILE: BotProfile = { noise: 0.08, deduce: 0.7, bluff: 0.6 };

/**
 * Cerveau des bots. Un bot ne voit que ce qu'un joueur humain verrait à sa place (`game.view`) : il devine le
 * reste d'après les gestes des autres. Il note ce que chaque action lui rapporte, d'après les conditions de
 * victoire et les effets du fichier, et prend la meilleure. Rien n'est propre à un personnage ou à un pouvoir.
 */
export function botAction(g: Game, id: string, rnd: () => number = Math.random, profile = DEFAULT_PROFILE): Action {
  const v = g.view(id);
  const sight = look(v, g.config, profile.deduce);
  const { me, others, config } = sight;
  const goal = goalOf(sight);
  const awakeNow = v.myPowers.filter((p) => awake(sight, me, p));
  const m: Mind = { ...sight, goal, drawPowers: awakeNow };
  const jitter = () => (rnd() - 0.5) * profile.noise;
  const best = <T,>(list: T[], score: (x: T) => number) =>
    list.map((x) => ({ x, value: score(x) + jitter() })).sort((a, b) => b.value - a.value)[0] as { x: T; value: number } | undefined;

  if (v.decision) return { type: "choose", option: decide(m, v.decision, best, rnd, profile) };

  if (v.designation?.targets.length) {
    const list = others.filter((p) => v.designation!.targets.includes(p.id));
    const falls = config.objectives.find((o) => o.id === me.objectiveId)?.all.some((c) => c.type === "pickedKo");
    // Une mise sur une chute vise le plus fragile ; sur une victoire, un solide du camp le mieux parti.
    const chosen = best(list, (p) => {
      const health = hpOf(m, p) / maxHpOf(m, p);
      if (falls) return -health;
      const o = m.odds[p.id];
      return o.hero * progress(m, "hero") + o.villain * progress(m, "villain") + 0.3 * health - o.neutral;
    })!;
    return { type: "designate", target: chosen.x.id };
  }

  const objective = config.objectives.find((o) => o.id === me.objectiveId);
  const hoards = !!objective?.all.some((c) => c.type === "count" && c.what === "kept");
  if (v.canDrink && !hoards) {
    // Une carte prise à un autre arrive sans nom : on ne peut juger que sa pioche.
    const card = best(v.kept.map((c, i) => ({ i, c })), ({ c }) => {
      const known = configOfCard(m, c);
      return known ? cardValue(m, known) : blindValue(m, c.deck);
    });
    if (card && card.value > 0.08) return { type: "drink", card: card.x.i };
  }

  /** Le meilleur bouton de pouvoir à presser maintenant, avec ce qu'il vaut. */
  const usePower = () => best(
    v.offers.map((o) => {
      const power = v.myPowers[o.index] as ActivePower;
      const targets = o.targets ? [me, ...others].filter((p) => o.targets!.includes(p.id)) : null;
      const found = targets ? bestTarget(m, power.do, targets) : null;
      let value = targets ? (found?.value ?? -1) : effectsValue(m, power.do);
      // Ce qui prend la place du déplacement ou de l'attaque doit faire mieux qu'eux.
      if (power.when === "insteadOfMove") value -= Math.max(0, sumRooms(m) / config.rooms.length);
      if (power.when === "insteadOfAttack")
        value -= Math.max(0, bestAttack(m, others.filter((p) => v.attackable.includes(p.id)))?.value ?? 0);
      // Une utilisation comptée se garde pour une bonne occasion.
      value -= power.uses === undefined ? 0.03 : 0.12;
      const action: Action = { type: "power", power: o.index, ...(found ? { target: found.target.id } : {}) };
      return { action, value };
    }),
    (x) => x.value,
  );

  switch (v.phase) {
    case "move": {
      const use = usePower();
      if (use && use.value > 0) return use.x.action;
      if (!me.revealed && !goal.secretive && wantsReveal(m, rnd)) return { type: "reveal" };
      return { type: "roll" };
    }
    case "chooseRoom": {
      const rooms = config.rooms.filter((r) => r.id !== me.room);
      return { type: "chooseRoom", room: best(rooms, (r) => roomValue(m, r))!.x.id };
    }
    case "room": {
      const room = config.rooms.find((r) => r.id === me.room)!;
      if (room.effect.type === "hurtOrHeal") {
        const effect = room.effect;
        const hit = best(others, (p) => effectsValue(m, [{ type: "damage", who: "target", amount: effect.damage }], { target: p }));
        const cure = heal(m, me, effect.heal);
        if (hit && hit.value > cure && hit.value > 0) return { type: "useRoom", mode: "hurt", target: hit.x.id };
        return { type: "useRoom", mode: "heal" };
      }
      if (room.effect.type === "draw" && deckValue(m, room.effect.deck) + jitter() < -0.08) return { type: "skipRoom" };
      return { type: "useRoom" };
    }
    case "attack": {
      const target = best(others.filter((p) => v.attackable.includes(p.id)), (p) => attackValue(m, p, v.attackBonus, v.attackFactor));
      const use = usePower();
      if (use && use.value > 0) return use.x.action;
      if (!me.revealed && !goal.secretive && wantsReveal(m, rnd)) return { type: "reveal" };
      if (!target || target.value <= 0) return { type: "endTurn" };
      return { type: "attack", target: target.x.id };
    }
  }
  return { type: "endTurn" };
}

const sumRooms = (m: Mind) => m.config.rooms.reduce((n, r) => n + roomValue(m, r), 0);

/** Se révéler vaut le coup quand ce que ça réveille rapporte plus que le secret perdu. */
function wantsReveal(m: Mind, rnd: () => number): boolean {
  const { me, v } = m;
  const dormant = powersOf(character(m, me), me.camp).filter((p) => !awake(m, me, p));
  if (!dormant.length) return false;
  // Ce que vaudrait le bot une fois ses pouvoirs réveillés.
  const woken: Mind = { ...m, drawPowers: [...m.drawPowers, ...dormant] };
  const low = hpOf(m, me) <= maxHpOf(m, me) / 2;
  const gain = (p: PowerConfig): number => {
    if (p.when === "passive") return modsWorth(m, p.mods) + 0.04;
    if (p.when === "drawing") return 0.06;
    if (p.when === "turn" || p.when === "insteadOfAttack" || p.when === "insteadOfMove") {
      if (p.when === "insteadOfAttack" && v.phase !== "attack") return 0.05;
      const targets = p.target ? targetsOf(woken, p.target) : null;
      const value = targets ? (bestTarget(woken, p.do, targets)?.value ?? 0) : effectsValue(woken, p.do);
      return Math.max(0, value);
    }
    if (p.when === "beforeHurt" && p.lethal) return low ? 0.5 : 0.05;
    return 0.1;
  };
  const total = dormant.reduce((n, p) => n + gain(p), 0);
  // Le secret protège moins à mesure que les coups pleuvent ; le hasard évite qu'on lise le bot à l'avance.
  const secret = 0.3 - 0.3 * (me.damage / maxHpOf(m, me));
  return total > secret ? rnd() < 0.25 + total : rnd() < 0.03;
}

type Best = <T>(list: T[], score: (x: T) => number) => { x: T; value: number } | undefined;

/** Répond à un choix : la cible d'une carte, un pouvoir proposé, une annonce… */
function decide(m: Mind, decision: DecisionView, best: Best, rnd: () => number, profile: BotProfile): string {
  const { me, v } = m;
  const { options } = decision;
  const player = (id: string | undefined): PlayerView | undefined => v.players.find((p) => p.id === id);
  const card = decision.card ? configOfCard(m, decision.card) : undefined;
  const power = v.myPowers.find((p) => p.name === decision.power);
  const effects = power && "do" in power ? power.do : card && !card.item ? card.do : [];
  const scene: Scene = { about: player(decision.about), card, hit: 2 };

  const camps = options.filter((o) => o.kind === "camp");
  if (camps.length) {
    const own = camps.find((o) => o.camp === me.camp) ?? camps[0];
    if (decision.question === "chooseCardCamp") {
      // Se faire passer pour le camp qui subit le moins (ou profite le plus) de la carte.
      const judged = (camp: CampKind) => effectsValue(
        { ...m, odds: { ...m.odds, [me.id]: { hero: 0, villain: 0, neutral: 0, [camp]: 1 } } }, effects, { ...scene, target: me });
      const mustLie = m.goal.wanted.some((c) => c.type === "count" && c.what === "lies");
      const chosen = best(camps, (o) => judged(o.camp!) + (o === own ? (mustLie ? -0.05 : 0.01) : 0))!;
      return chosen.x.id;
    }
    // Annoncer le camp de quelqu'un : un menteur retourne la table contre ses adversaires et couvre les siens.
    const about = player(decision.about);
    const real = about?.camp;
    if (rnd() >= profile.bluff) return (camps.find((o) => o.camp === real) ?? camps[Math.floor(rnd() * camps.length)]).id;
    const enemy = about && (m.goal.ko[about.id] ?? 0) > 0;
    const lie = camps.find((o) => o.camp !== real && o.camp !== "neutral" && (enemy ? o.camp !== me.camp : o.camp === me.camp));
    return (lie ?? camps[Math.floor(rnd() * camps.length)]).id;
  }

  const keep = options.find((o) => o.kind === "keep");
  if (keep) {
    const hoards = m.goal.wanted.some((c) => c.type === "count" && c.what === "kept");
    return hoards || !card || cardValue(m, card) <= 0.08 ? keep.id : options.find((o) => o.kind === "use")!.id;
  }

  const cards = options.filter((o) => o.kind === "card");
  if (cards.length) return best(cards, (o) => cardValue(m, configOfCard(m, o.card!)!))!.x.id;

  const players = options.flatMap((o) => {
    const p = player(o.player);
    return p ? [{ id: o.id, p }] : [];
  });
  const no = options.find((o) => o.kind === "no");
  if (players.length) {
    const offered = options.some((o) => o.kind === "destroy");
    const chosen = best(players, ({ p }) => {
      // Une carte qu'on donne agit chez son destinataire ; une carte à cible la désigne.
      if (offered && card) return cardValue(m, card, p);
      if (effects.length) return effectsValue(m, effects, { ...scene, target: p });
      return (decision.helps ? -1 : 1) * (m.goal.ko[p.id] ?? 0);
    })!;
    if (offered && chosen.value < 0) return "destroy";
    if (no && chosen.value < 0) return no.id;
    return chosen.x.id;
  }

  const yes = options.find((o) => o.kind === "yes");
  if (yes && no) return effectsValue(m, effects, scene) < 0 ? no.id : yes.id;
  return options[0].id;
}

/**
 * Fait jouer une action à celui qu'on attend (tour ou choix). Si le choix du bot est refusé par le moteur,
 * il se rabat sur une action sûre pour que la partie ne reste jamais bloquée.
 * Renvoie vrai si une action a été jouée.
 */
export function playBotStep(g: Game, rnd: () => number = Math.random, profile = DEFAULT_PROFILE): boolean {
  const id = g.actor?.id;
  if (!id) return false;
  const fallbacks: Action[] = [botAction(g, id, rnd, profile)];
  const options = g.view(id).decision?.options;
  if (options) fallbacks.push({ type: "choose", option: options[options.length - 1].id });
  else fallbacks.push({ type: "endTurn" }, { type: "roll" }, { type: "skipRoom" }, { type: "useRoom" });
  for (const a of fallbacks) {
    try {
      g.act(id, a);
      return true;
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
    }
  }
  // Dernier recours : on passe le tour plutôt que de bloquer la table.
  return g.skipTurn(g.current!.id);
}
