/*
 * Ce que vaut une liste d'effets pour le bot, en « points de partie » : mettre KO un joueur à abattre vaut
 * environ 1. Sert pour les cartes, les pièces, les attaques et les pouvoirs, quels qu'ils soient.
 */
import { allEffects, amountFor, type Amount, type Effect, type Mods, type PowerConfig, type TriggeredPower, type Who } from "../../shared/powers";
import type { CardConfig, CampKind, DeckConfig, PlayerView, RoomConfig } from "../../shared/types";
import { matchesCamp } from "../effects";
import type { Goal } from "./goals";
import { attackRolls, hpOf, knownPowers, maxHpOf, modsOf, targetsOf, wingOf, type Sight } from "./sight";

export interface Mind extends Sight {
  goal: Goal;
  /** Mes pouvoirs qui réagissent aux cartes : ils changent ce que vaut une pioche. */
  drawPowers: PowerConfig[];
}

/** Qui subit et ce qui a déclenché les effets qu'on évalue. */
export interface Scene {
  target?: PlayerView;
  /** Celui qui attaque, pioche ou subit, selon la réaction. */
  about?: PlayerView;
  /** Les dégâts auxquels on réagit. */
  hit?: number;
  /** La face de dé qu'on suppose. */
  roll?: number;
  card?: CardConfig;
  /** Les pioches déjà en cours d'évaluation : une carte peut en redistribuer, même de la sienne. */
  dealt?: string[];
}

/** Ce que me coûte (négatif) ou me rapporte d'infliger `amount` dégâts à `p`. */
export function hurt(m: Mind, p: PlayerView, amount: number): number {
  const hp = hpOf(m, p);
  const dealt = Math.min(amount, hp);
  if (dealt <= 0) return 0;
  const lethal = amount >= hp;
  // Au-dessus des PV que demande mon objectif, une blessure sans danger m'en rapproche.
  if (p.id === m.me.id && !lethal && hp > m.goal.maxHp) return (0.5 * dealt) / maxHpOf(m, p);
  if (p.id === m.me.id) return -m.goal.self * (dealt / maxHpOf(m, p) + (dealt / hp) * 0.5 + (lethal ? 2 : 0));
  return (m.goal.ko[p.id] ?? 0) * (dealt / hp + (lethal ? 0.9 : 0));
}

export function heal(m: Mind, p: PlayerView, amount: number): number {
  const gained = Math.min(amount, p.damage);
  if (gained <= 0) return 0;
  const share = gained / maxHpOf(m, p);
  if (p.id !== m.me.id) return -(m.goal.ko[p.id] ?? 0) * share;
  // Un objectif qui me veut mal en point : repasser au-dessus du seuil le ferait manquer.
  if (hpOf(m, p) + gained > m.goal.maxHp) return -share;
  // Un objectif qui compte les soins : chacun vaut le coup, même petit.
  const counts = m.goal.wanted.some((c) => c.type === "count" && c.what === "heals") ? 0.3 : 0;
  return counts + m.goal.self * share * (hpOf(m, p) <= maxHpOf(m, p) / 2 ? 1.5 : 0.8);
}

/** Les joueurs que désigne `who` dans cette scène. */
function who(m: Mind, w: Who, scene: Scene): PlayerView[] {
  const here = m.others.filter((p) => m.me.room && p.room === m.me.room);
  switch (w) {
    case "self": return [m.me];
    case "room": return [m.me, ...here];
    case "roomOthers": return here;
    case "wingOthers": return m.others.filter((p) => m.me.room && wingOf(m, p.room) === wingOf(m, m.me.room));
    case "target": return scene.target ? [scene.target] : [];
    case "others": return m.others;
    case "targetRoom": return [m.me, ...m.others].filter((p) => p.id === scene.target?.id || (!!scene.target?.room && p.room === scene.target.room));
    default: return scene.about ? [scene.about] : [];
  }
}

const sized = (m: Mind, amount: Amount | "same" | "roll" | "full", scene: Scene) =>
  amount === "same" ? (scene.hit ?? 0) : amount === "roll" ? (scene.roll ?? 3.5) : amount === "full" ? 99 : amountFor(amount, m.n);

/** Ce que vaut d'avoir cet objet (ou ce pouvoir passif) en plus. */
export function modsWorth(m: Mind, mods: Mods): number {
  const n = (v: Amount | undefined) => amountFor(v, m.n);
  return 0.15 * n(mods.attackBonus) + 0.18 * n(mods.defense) + 0.06 * n(mods.maxHp) + 0.08 * (n(mods.healBonus) + n(mods.cardHealBonus)) +
    (mods.missToOne || mods.rerollMiss ? 0.08 : 0) + (mods.longReach ? 0.2 : 0) + 0.08 * n(mods.splash) + 0.2 * n(mods.regen) + 0.1 * n(mods.leech) + 0.1 * n(mods.thorns) +
    (mods.lootCount ? 0.04 : 0);
}

/** Le meilleur coup qu'une attaque peut donner maintenant, et sur qui. */
export function attackValue(m: Mind, t: PlayerView, bonus = 0, factor = 1): number {
  const rolls = attackRolls(m, m.me, t, bonus, factor);
  let value = rolls.reduce((sum, dmg) => sum + hurt(m, t, dmg), 0) / rolls.length;
  // Frapper quelqu'un qui riposte coûte : on le sait quand ses pouvoirs sont connus.
  const survives = rolls.filter((d) => d > 0 && d < hpOf(m, t)).length / rolls.length;
  for (const p of knownPowers(m, t)) {
    if (p.when !== "attacked") continue;
    const back = allEffects(p.do).some((e) => e.type === "counterAttack") ? 3 : 1;
    value += survives * hurt(m, m.me, back);
  }
  return value;
}

export function bestAttack(m: Mind, among: PlayerView[], bonus = m.v.attackBonus, factor = m.v.attackFactor) {
  let best: { target: PlayerView; value: number } | null = null;
  for (const t of among) {
    const value = attackValue(m, t, bonus, factor);
    if (!best || value > best.value) best = { target: t, value };
  }
  return best;
}

type Valuers = { [K in Effect["type"]]: (m: Mind, e: Extract<Effect, { type: K }>, scene: Scene) => number };

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
/** Ce qu'on peut apprendre sur ce joueur : rien si son camp est certain. */
const doubt = (m: Mind, p: PlayerView) => 1 - Math.max(...Object.values(m.odds[p.id]));

/** Oublier un effet ici est une erreur de compilation : un bot sait évaluer toutes les briques. */
const VALUE: Valuers = {
  heal: (m, e, s) => sum(who(m, e.who, s).map((p) => heal(m, p, sized(m, e.amount, s)))),
  damage: (m, e, s) => sum(who(m, e.who, s).map((p) => hurt(m, p, sized(m, e.amount, s)))),
  setDamage: (m, e, s) => sum(who(m, e.who, s).map((p) => {
    const change = sized(m, e.amount, s) - p.damage;
    return change > 0 ? hurt(m, p, change) : heal(m, p, -change);
  })),
  takeOver: (m, e, s) => {
    const amount = Math.min(sized(m, e.amount, s), s.hit ?? 99);
    return (s.about ? heal(m, { ...s.about, damage: s.about.damage + amount }, amount) : 0) + hurt(m, m.me, amount);
  },
  endure: (m) => m.goal.self * 2,
  rerollAttack: () => 0.05,
  counterAttack: (m, _e, s) => (s.about ? attackValue(m, s.about) : 0),
  chooseRoom: (m) => {
    const values = m.config.rooms.map((r) => roomValue(m, r));
    return Math.max(...values) - sum(values) / values.length;
  },
  reach: (m) => {
    // Avant de se déplacer, l'aile d'où l'on attaquera n'est pas connue.
    if (m.v.phase !== "attack") return 0;
    const near = m.others.filter((p) => m.v.attackable.includes(p.id));
    const far = m.others.filter((p) => m.me.room && p.room && Math.abs(wingOf(m, p.room) - wingOf(m, m.me.room)) === 1);
    return Math.max(0, bestAttack(m, far)?.value ?? 0) - Math.max(0, bestAttack(m, near)?.value ?? 0);
  },
  extraTurn: () => 0.4,
  // Révéler un autre m'apprend son camp ; se révéler soi-même est jugé ailleurs.
  reveal: (m, e, s) => (e.who ? sum(who(m, e.who, s).map((p) => (p.id === m.me.id || p.revealed ? 0 : 0.3 * doubt(m, p)))) : 0),
  shield: (m, e, s) => sum(who(m, e.who, s).map((p) =>
    p.id === m.me.id ? 0.1 + 0.4 * m.goal.self * (p.damage / maxHpOf(m, p)) : -0.2 * (m.goal.ko[p.id] ?? 0))),
  ifState: (m, e, s) => sum(who(m, e.who, s).map((p) => {
    const list = (e.is === "wounded" ? p.damage > 0 : p.revealed) ? e.then : e.else;
    return list ? effectsValue(m, list, s) : 0;
  })),
  mark: (m, e) => (m.goal.wanted.some((c) => c.type === "count" && c.what === "marks" && c.mark === e.name && c.max !== undefined) ? -1 : 0),
  designate: () => 0,
  announceCamp: (m, e, s) => sum(who(m, e.who, s).map((p) => 0.05 + 0.3 * doubt(m, p))),
  peekCamp: (m, e, s) => sum(who(m, e.who, s).map((p) => 0.3 * doubt(m, p))),
  copyPowers: (m, e, s) => sum(who(m, e.who, s).map((p) => 0.1 + 0.05 * knownPowers(m, p).length)),
  boostAttack: (m, e) => {
    const factor = amountFor(e.factor, m.n) || 1;
    const bonus = amountFor(e.bonus, m.n);
    if (m.v.phase !== "attack") return 0;
    const near = m.others.filter((p) => m.v.attackable.includes(p.id));
    const boosted = bestAttack(m, near, m.v.attackBonus + bonus, m.v.attackFactor * factor)?.value ?? 0;
    return Math.max(0, boosted) - Math.max(0, bestAttack(m, near)?.value ?? 0);
  },
  stealItem: (m, e, s) => sum(who(m, e.who, s).map((p) => {
    if (!p.items.length && !p.kept.length) return e.else ? effectsValue(m, e.else, s) : 0;
    return 0.2 + 0.1 * (m.goal.ko[p.id] ?? 0);
  })),
  pull: (m, e, s) => sum(who(m, e.who, s).map((p) => {
    // Amener à portée quelqu'un qu'on veut frapper.
    const reachable = wingOf(m, p.room) === wingOf(m, m.me.room);
    return reachable ? 0 : 0.15 * (m.goal.ko[p.id] ?? 0);
  })),
  roll: (m, e, s) => sum([1, 2, 3, 4, 5, 6].map((roll) => {
    const list = e.on.includes(roll) ? e.then : e.else;
    return list ? effectsValue(m, list, { ...s, roll }) : 0;
  })) / 6,
  ifCamp: (m, e, s) => sum(who(m, e.who, s).map((p) => sum((["hero", "villain", "neutral"] as CampKind[]).map((camp) => {
    const list = matchesCamp(camp, e.camp) ? e.then : e.else;
    return m.odds[p.id][camp] * (list ? effectsValue(m, list, s) : 0);
  })) + (p.id === m.me.id ? 0 : 0.1 * doubt(m, p)))),
  dealCard: (m, e, s) => sum(who(m, e.who, s).map((p) => {
    if (s.dealt?.includes(e.deck)) return 0;
    const deck = m.config.decks.find((d) => d.id === e.deck)!;
    const dealt = [...(s.dealt ?? []), e.deck];
    return sum(deck.cards.map((c) => cardValue(m, c, p, dealt) * (c.copies ?? 1))) / sum(deck.cards.map((c) => c.copies ?? 1));
  })),
  drawExtra: (_m, _e, s) => (s.card ? 0.05 : 0.1),
  discardCard: (m, _e, s) => (s.card ? -cardValue(m, s.card) : 0),
  giveCard: (m, e, s) => sum(who(m, e.who, s).map((p) => (s.card ? cardValue(m, s.card, p) : 0))),
};

export function effectsValue(m: Mind, effects: Effect[], scene: Scene = {}): number {
  return sum(effects.map((e) => (VALUE[e.type] as (m: Mind, e: Effect, s: Scene) => number)(m, e, scene)));
}

/** Les cibles possibles d'une carte ou d'un pouvoir, chacune avec ce qu'elle vaut. */
export function bestTarget(m: Mind, effects: Effect[], among: PlayerView[], scene: Scene = {}) {
  let best: { target: PlayerView; value: number } | null = null;
  for (const target of among) {
    const value = effectsValue(m, effects, { ...scene, target });
    if (!best || value > best.value) best = { target, value };
  }
  return best;
}

/** Ce que vaut une carte quand c'est `holder` qui la reçoit (moi par défaut). */
export function cardValue(m: Mind, card: CardConfig, holder: PlayerView = m.me, dealt?: string[]): number {
  return (holder.id === m.me.id ? goalDraw(m, card) : 0) + effectWorth(m, card, holder, dealt);
}

/** Les mêmes effets, ceux sur soi désignant la cible : pour juger une carte qui agit chez un autre. */
function onHolder(effects: Effect[]): Effect[] {
  return effects.flatMap((e): Effect[] => {
    if (e.type === "roll" || e.type === "ifCamp" || e.type === "ifState") {
      const branches = { then: onHolder(e.then), else: e.else && onHolder(e.else) };
      if (e.type === "roll") return [{ ...e, ...branches }];
      return e.who === "self" ? [{ ...e, ...branches, who: "target" }] : [];
    }
    return "who" in e && e.who === "self" ? [{ ...e, who: "target" }] : [];
  });
}

function effectWorth(m: Mind, card: CardConfig, holder: PlayerView, dealt?: string[]): number {
  if (card.item !== undefined) {
    const worth = modsWorth(m, card.item);
    return holder.id === m.me.id ? worth : -(m.goal.ko[holder.id] ?? 0) * worth;
  }
  if (holder.id !== m.me.id) {
    // La carte agit chez un autre : seuls ses effets sur lui comptent.
    return effectsValue(m, onHolder(card.do), { target: holder, card, dealt });
  }
  // Une carte à cible se joue même quand aucune cible ne plaît.
  if (card.target) return bestTarget(m, card.do, targetsOf(m, card.target), { card, dealt })?.value ?? 0;
  return effectsValue(m, card.do, { card, dealt });
}

/** Les compteurs de cartes de mon objectif : ce que piocher ici m'apporte ou me coûte. */
function goalDraw(m: Mind, card: CardConfig): number {
  const deck = m.config.decks.find((d) => d.cards.includes(card))!;
  let value = 0;
  for (const c of m.goal.wanted) {
    if (c.type !== "count") continue;
    if ((c.decks && !c.decks.includes(deck.id)) || (c.tag && !card.tags?.includes(c.tag))) continue;
    if (c.what === "cardsPlayed") value += c.min !== undefined ? 0.5 : c.max !== undefined ? -1 : 0;
    if ((c.what === "cardsGiven" || c.what === "kept") && c.min !== undefined && (c.decks || c.tag)) value += 0.5;
  }
  return value;
}

/** Une carte piochée par moi, avec ce que mes pouvoirs en font. */
function drawValue(m: Mind, deck: DeckConfig, card: CardConfig): number {
  const reactions = m.drawPowers.filter((p): p is Extract<TriggeredPower, { when: "draw" }> =>
    p.when === "draw" && p.whose !== "roomOthers" && (!p.deck || p.deck === deck.id) && (!p.tag || !!card.tags?.includes(p.tag)));
  let value = cardValue(m, card);
  for (const p of reactions) {
    const about = bestTarget(m, p.do, p.target ? targetsOf(m, p.target) : [m.me], { card, about: m.me });
    const gain = about?.value ?? effectsValue(m, p.do, { card, about: m.me });
    value = p.choice === "ask" ? Math.max(value, value + gain) : value + gain;
  }
  return value;
}

/** Une carte gardée dont on ignore ce qu'elle est : la moyenne de sa pioche, qu'on subit quoi qu'il sorte. */
export function blindValue(m: Mind, id: string): number {
  const deck = m.config.decks.find((d) => d.id === id)!;
  return sum(deck.cards.map((c) => cardValue(m, c) * (c.copies ?? 1))) / sum(deck.cards.map((c) => c.copies ?? 1));
}

export function deckValue(m: Mind, id: string): number {
  const deck = m.config.decks.find((d) => d.id === id)!;
  const copies = sum(deck.cards.map((c) => c.copies ?? 1));
  // Une carte qu'on peut garder ne force à rien : elle ne vaut jamais moins que zéro.
  return sum(deck.cards.map((c) => (deck.keepable ? Math.max(0, drawValue(m, deck, c)) : drawValue(m, deck, c)) * (c.copies ?? 1))) / copies;
}

export function roomValue(m: Mind, room: RoomConfig): number {
  const eff = room.effect;
  if (eff.type === "draw") return deckValue(m, eff.deck);
  if (eff.type === "heal") return heal(m, m.me, eff.amount + modsOf(m, m.me).healBonus);
  return Math.max(heal(m, m.me, eff.heal), ...m.others.map((p) => hurt(m, p, eff.damage)));
}

