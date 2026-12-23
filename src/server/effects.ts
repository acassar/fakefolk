import { amountFor, type Amount, type CampCondition, type Effect, type Who } from "../shared/powers";
import type { CampKind } from "../shared/types";

/** Les joueurs qu'un effet peut désigner, et ce qui l'a déclenché. */
export interface EffectContext<P, C> {
  self: P;
  target?: P;
  attacker?: P;
  drawer?: P;
  victim?: P;
  /** Les dégâts auxquels on réagit, encore modifiables avant qu'ils tombent. */
  hit?: Hit<P>;
  /** L'effet répond à des dégâts : ceux qu'il cause ne déclenchent pas d'autres réactions. */
  echo?: boolean;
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
  /** Le camp que ce joueur dit avoir, pour ce que fait cette carte. */
  claim?: { player: P; camp: CampKind };
}

/** Des dégâts en route vers un joueur. */
export interface Hit<P> {
  victim: P;
  amount: number;
  by: P | null;
  /** Ils viennent d'une attaque ; `reroll` la rejoue et donne le nouveau montant. */
  attack?: { reroll(): number };
  echo?: boolean;
}

/** Ce qu'un effet peut faire dans la partie ; le moteur le fournit. */
export interface EffectWorld<P, C> {
  /** Nombre de joueurs à la table, pour les nombres par tranche. */
  players: number;
  die(): number;
  campOf(p: P): CampKind;
  /** L'auteur d'une carte secrète a vu comment elle a jugé `on` : son camp est l'un de `camps`. */
  probed(by: P, on: P, camps: CampKind[]): void;
  /** Les joueurs debout que désigne `who`. */
  recipients(who: Who, ctx: EffectContext<P, C>): P[];
  /** Écrit la phrase de l'effet, ou celle par défaut s'il vient d'un pouvoir. */
  say(e: Effect, ctx: EffectContext<P, C>, key: string | null, to: P, words?: Record<string, string | number>): void;
  heal(to: P, amount: number | "full", fromCard: boolean): number;
  damage(to: P, amount: number, by: P | null, echo?: boolean): void;
  hpOf(p: P): number;
  attack(by: P, target: P): void;
  setDamage(to: P, damage: number, by: P, echo?: boolean): void;
  chooseRoom(of: P): void;
  reach(of: P): void;
  extraTurn(of: P): void;
  /** `exposed` : c'est un autre qui le démasque. */
  reveal(of: P, exposed: boolean): void;
  shield(of: P): void;
  isWounded(p: P): boolean;
  isRevealed(p: P): boolean;
  mark(of: P, name: string): void;
  designate(by: P, target: P): void;
  announceCamp(by: P, of: P, lie: boolean): void;
  copyPowers(by: P, of: P): void;
  /** `quiet` : la table ne doit pas savoir qu'il a regardé. */
  peekCamp(by: P, of: P, quiet: boolean): void;
  /** Faux si ce n'est pas le tour du joueur : le bonus serait perdu. */
  boostAttack(of: P, factor: number, bonus: number): boolean;
  /** Le nom de l'objet pris, ou null s'il n'y en avait pas. */
  stealItem(by: P, from: P): string | null;
  pull(to: P, by: P): void;
  /** Exécute une sous-liste avant la suite de la liste en cours. */
  queue(effects: Effect[], ctx: EffectContext<P, C>): void;
  dealCard(from: P, to: P, deck: string, echo?: boolean): void;
  drawExtra(ctx: EffectContext<P, C>, offer: boolean): void;
  discardCard(card: C): void;
  giveCard(card: C, to: P, by: P): void;
}

type Handlers = {
  [K in Effect["type"]]: <P, C>(w: EffectWorld<P, C>, e: Extract<Effect, { type: K }>, ctx: EffectContext<P, C>) => void;
};

/** Un nombre du thème, `"same"` (les dégâts auxquels on réagit) ou `"roll"` (le dernier dé). */
const sized = <P, C>(w: EffectWorld<P, C>, amount: Amount | "same" | "roll", ctx: EffectContext<P, C>) =>
  amount === "same" ? (ctx.hit?.amount ?? 0) : amount === "roll" ? (ctx.roll ?? 0) : amountFor(amount, w.players);

export const matchesCamp = (camp: CampKind, cond: CampCondition) => (cond.startsWith("not-") ? camp !== cond.slice(4) : camp === cond);

const HANDLERS: Handlers = {
  heal: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) {
      const amount = e.amount === "full" ? "full" : sized(w, e.amount, ctx);
      const gained = w.heal(to, amount, ctx.fromCard && !ctx.secret);
      // Une carte annonce ce qu'elle dit faire ; un pouvoir, ce qui a vraiment été rendu.
      w.say(e, ctx, "logPowerGain", to, { amount: ctx.fromCard && amount !== "full" ? amount : gained });
    }
  },
  damage: (w, e, ctx) => {
    const amount = sized(w, e.amount, ctx);
    for (const to of w.recipients(e.who, ctx)) {
      w.say(e, ctx, "logPowerLoss", to, { amount });
      w.damage(to, amount, to === ctx.self || ctx.secret ? null : ctx.self, ctx.echo);
    }
  },
  takeOver: (w, e, ctx) => {
    const amount = Math.min(sized(w, e.amount, ctx), ctx.hit?.amount ?? 0);
    if (!amount) return;
    ctx.hit!.amount -= amount;
    w.say(e, ctx, "logTakeOver", ctx.hit!.victim, { amount });
    w.damage(ctx.self, amount, ctx.hit!.by, true);
  },
  endure: (w, e, ctx) => {
    if (!ctx.hit) return;
    const left = Math.min(amountFor(e.hp, w.players), w.hpOf(ctx.self));
    ctx.hit.amount = Math.min(ctx.hit.amount, w.hpOf(ctx.self) - left);
    w.say(e, ctx, "logEndure", ctx.self, { amount: left });
  },
  rerollAttack: (w, e, ctx) => {
    if (!ctx.hit?.attack) return;
    w.say(e, ctx, "logForceReroll", ctx.self);
    ctx.hit.amount = ctx.hit.attack.reroll();
  },
  counterAttack: (w, e, ctx) => {
    if (!ctx.attacker) return;
    w.say(e, ctx, "logCounter", ctx.attacker);
    w.attack(ctx.self, ctx.attacker);
  },
  setDamage: (w, e, ctx) => {
    const amount = sized(w, e.amount, ctx);
    for (const to of w.recipients(e.who, ctx)) {
      w.say(e, ctx, "logSetDamage", to, { amount });
      w.setDamage(to, amount, ctx.self, ctx.echo);
    }
  },
  chooseRoom: (w, _e, ctx) => w.chooseRoom(ctx.self),
  reach: (w, _e, ctx) => w.reach(ctx.self),
  extraTurn: (w, e, ctx) => {
    w.extraTurn(ctx.self);
    w.say(e, ctx, "logExtraTurn", ctx.self);
  },
  reveal: (w, e, ctx) => {
    for (const to of e.who ? w.recipients(e.who, ctx) : [ctx.self]) {
      w.say(e, ctx, null, to);
      w.reveal(to, to !== ctx.self);
    }
  },
  shield: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) {
      w.shield(to);
      w.say(e, ctx, "logShield", to);
    }
  },
  ifState: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) {
      const yes = e.is === "wounded" ? w.isWounded(to) : w.isRevealed(to);
      const next = yes ? e.then : e.else;
      if (next) w.queue(next, ctx);
    }
  },
  mark: (w, e, ctx) => w.mark(ctx.self, e.name),
  announceCamp: (w, e, ctx) => {
    for (const p of w.recipients(e.who, ctx)) w.announceCamp(ctx.self, p, !!e.lie);
  },
  copyPowers: (w, e, ctx) => {
    for (const p of w.recipients(e.who, ctx)) w.copyPowers(ctx.self, p);
  },
  designate: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) w.designate(ctx.self, to);
  },
  peekCamp: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) w.peekCamp(ctx.self, to, !!ctx.secret);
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
      const camp = ctx.claim?.player === to ? ctx.claim.camp : w.campOf(to);
      const next = matchesCamp(camp, e.camp) ? e.then : e.else;
      if (ctx.secret && to !== ctx.self) {
        const same = (c: CampKind) => matchesCamp(c, e.camp) === matchesCamp(camp, e.camp);
        w.probed(ctx.self, to, (["hero", "villain", "neutral"] as const).filter(same));
      }
      if (next) w.queue(next, ctx);
      else w.say(e, ctx, "logNotConcerned", to);
    }
  },
  dealCard: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) w.dealCard(ctx.self, to, e.deck, ctx.echo);
  },
  drawExtra: (w, e, ctx) => w.drawExtra(ctx, !!e.offer),
  discardCard: (w, _e, ctx) => w.discardCard(ctx.card!),
  giveCard: (w, e, ctx) => {
    for (const to of w.recipients(e.who, ctx)) w.giveCard(ctx.card!, to, ctx.self);
  },
};

export function applyEffect<P, C>(w: EffectWorld<P, C>, e: Effect, ctx: EffectContext<P, C>) {
  (HANDLERS[e.type] as (w: EffectWorld<P, C>, e: Effect, ctx: EffectContext<P, C>) => void)(w, e, ctx);
}
