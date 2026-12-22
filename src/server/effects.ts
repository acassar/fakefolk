import { amountFor, type CampCondition, type Effect, type Who } from "../shared/powers";
import type { CampKind } from "../shared/types";

/** Les joueurs qu'un effet peut désigner, et ce qui l'a déclenché. */
export interface EffectContext<P, C> {
  self: P;
  target?: P;
  attacker?: P;
  drawer?: P;
  /** La carte qui vient d'être piochée (ou qui agit), avec ce qu'on en a fait. */
  card?: C;
  /** L'effet vient d'une carte : ses soins comptent comme tels et il n'écrit que les phrases demandées. */
  fromCard: boolean;
  /**
   * L'effet vient d'une carte secrète : ses dégâts ne sont imputés à personne (ni KO, ni statistiques) et
   * ses soins ne profitent pas du bonus aux cartes de soin.
   */
  secret?: boolean;
  /** Nom du pouvoir ou de la carte, pour le journal. */
  source: string;
  /** Dernier dé lancé par un effet `roll`. */
  roll?: number;
}

/** Ce qu'un effet peut faire dans la partie ; le moteur le fournit. */
export interface EffectWorld<P, C> {
  /** Nombre de joueurs à la table, pour les nombres par tranche. */
  players: number;
  die(): number;
  campOf(p: P): CampKind;
  /** Les joueurs debout que désigne `who`. */
  recipients(who: Who, ctx: EffectContext<P, C>): P[];
  /** Écrit la phrase de l'effet, ou celle par défaut s'il vient d'un pouvoir. */
  say(e: Effect, ctx: EffectContext<P, C>, key: string | null, to: P, words?: Record<string, string | number>): void;
  heal(to: P, amount: number | "full", fromCard: boolean): number;
  damage(to: P, amount: number, by: P | null): void;
  peekCamp(by: P, of: P): void;
  /** Faux si ce n'est pas le tour du joueur : le bonus serait perdu. */
  boostAttack(of: P, factor: number, bonus: number): boolean;
  /** Le nom de l'objet pris, ou null s'il n'y en avait pas. */
  stealItem(by: P, from: P): string | null;
  pull(to: P, by: P): void;
  /** Exécute une sous-liste avant la suite de la liste en cours. */
  queue(effects: Effect[], ctx: EffectContext<P, C>): void;
  dealCard(from: P, to: P, deck: string): void;
  drawExtra(ctx: EffectContext<P, C>, offer: boolean): void;
  discardCard(card: C): void;
  giveCard(card: C, to: P): void;
}

type Handlers = {
  [K in Effect["type"]]: <P, C>(w: EffectWorld<P, C>, e: Extract<Effect, { type: K }>, ctx: EffectContext<P, C>) => void;
};

const matches = (camp: CampKind, cond: CampCondition) => (cond.startsWith("not-") ? camp !== cond.slice(4) : camp === cond);

const HANDLERS: Handlers = {
  heal: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) {
      const amount = e.amount === "full" ? "full" : amountFor(e.amount, w.players);
      const gained = w.heal(to, amount, ctx.fromCard && !ctx.secret);
      // Une carte annonce ce qu'elle dit faire ; un pouvoir, ce qui a vraiment été rendu.
      w.say(e, ctx, "logPowerGain", to, { amount: ctx.fromCard && amount !== "full" ? amount : gained });
    }
  },
  damage: (w, e, ctx) => {
    const amount = amountFor(e.amount, w.players);
    for (const to of w.recipients(e.who, ctx)) {
      w.say(e, ctx, "logPowerLoss", to, { amount });
      w.damage(to, amount, to === ctx.self || ctx.secret ? null : ctx.self);
    }
  },
  peekCamp: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) w.peekCamp(ctx.self, to);
  },
  boostAttack: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) {
      const factor = amountFor(e.factor, w.players) || 1;
      const bonus = amountFor(e.bonus, w.players);
      if (w.boostAttack(to, factor, bonus)) w.say(e, ctx, factor > 1 ? "logBoost" : "logBonus", to, { factor, amount: bonus });
    }
  },
  stealItem: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) {
      const card = w.stealItem(ctx.self, to);
      if (card === null) {
        if (e.else) w.queue(e.else, ctx);
      } else w.say(e, ctx, "logSteal", to, { card });
    }
  },
  pull: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) {
      w.pull(to, ctx.self);
      w.say(e, ctx, null, to);
    }
  },
  roll: (w, e, ctx) => {
    const roll = w.die();
    const next = e.on.includes(roll) ? e.then : e.else;
    if (next) w.queue(next, { ...ctx, roll });
  },
  ifCamp: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) {
      const next = matches(w.campOf(to), e.camp) ? e.then : e.else;
      if (next) w.queue(next, ctx);
      else w.say(e, ctx, "logNotConcerned", to);
    }
  },
  dealCard: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) w.dealCard(ctx.self, to, e.deck);
  },
  drawExtra: (w, e, ctx) => w.drawExtra(ctx, !!e.offer),
  discardCard: (w, _e, ctx) => w.discardCard(ctx.card!),
  giveCard: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) w.giveCard(ctx.card!, to);
  },
};

export function applyEffect<P, C>(w: EffectWorld<P, C>, e: Effect, ctx: EffectContext<P, C>) {
  (HANDLERS[e.type] as (w: EffectWorld<P, C>, e: Effect, ctx: EffectContext<P, C>) => void)(w, e, ctx);
}
