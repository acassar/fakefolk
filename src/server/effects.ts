import { amountFor, type Effect, type Who } from "../shared/powers";

/** Ce qu'un effet peut faire dans la partie ; le moteur le fournit. */
export interface EffectWorld<P> {
  /** Nombre de joueurs à la table, pour les nombres par tranche. */
  players: number;
  /** La partie vient-elle d'être gagnée ? Les effets suivants sont alors sans objet. */
  over(): boolean;
  heal(to: P, amount: number | "full"): void;
  damage(to: P, amount: number, by: P | null): void;
  peekCamp(by: P, of: P): void;
  boostAttack(of: P, factor: number): void;
  stealItem(by: P, from: P): void;
}

/** Les joueurs qu'un effet peut désigner au moment où le pouvoir agit. */
export type Roles<P> = { self: P } & Partial<Record<Exclude<Who, "self">, P>>;

type Handlers = {
  [K in Effect["type"]]: <P>(w: EffectWorld<P>, e: Extract<Effect, { type: K }>, to: P, self: P) => void;
};

const HANDLERS: Handlers = {
  heal: (w, e, to) => w.heal(to, e.amount === "full" ? "full" : amountFor(e.amount, w.players)),
  damage: (w, e, to, self) => w.damage(to, amountFor(e.amount, w.players), to === self ? null : self),
  peekCamp: (w, _e, to, self) => w.peekCamp(self, to),
  boostAttack: (w, e, to) => w.boostAttack(to, amountFor(e.factor, w.players)),
  stealItem: (w, _e, to, self) => w.stealItem(self, to),
};

export function runEffects<P>(world: EffectWorld<P>, effects: Effect[], roles: Roles<P>) {
  for (const e of effects) {
    if (world.over()) return;
    const to = roles[e.who];
    if (to !== undefined) (HANDLERS[e.type] as (w: EffectWorld<P>, e: Effect, to: P, self: P) => void)(world, e, to, roles.self);
  }
}
