/*
 * Ce qu'un bot sait de la table : sa vue de joueur, rien d'autre, et les estimations qu'un humain en tirerait.
 */
import { attackBase } from "../../shared/dice";
import { amountFor, combineMods, powersOf, type Mods, type PowerConfig, type ResolvedMods, type TargetKind } from "../../shared/powers";
import type { CardView, GameConfig, GameView, PlayerView } from "../../shared/types";
import { suspicions, type Suspicion } from "./beliefs";

export interface Sight {
  v: GameView;
  config: GameConfig;
  me: PlayerView;
  /** Les autres joueurs debout. */
  others: PlayerView[];
  /** Pour chaque joueur, la probabilité de chaque camp. */
  odds: Record<string, Suspicion>;
  n: number;
}

/** `deduce` : de 0 (ne retient que les camps connus) à 1 (tient compte de tous les gestes vus). */
export function look(v: GameView, config: GameConfig, deduce: number): Sight {
  const me = v.players.find((p) => p.id === v.you)!;
  return {
    v, config, me,
    others: v.players.filter((p) => !p.ko && p.id !== v.you),
    odds: suspicions(v, config, deduce),
    n: v.players.length,
  };
}

export const character = (s: Sight, p: PlayerView) => s.config.characters.find((c) => c.id === p.characterId);

export function cardConfig(s: Sight, card: Pick<CardView, "deck" | "id">) {
  return s.config.decks.find((d) => d.id === card.deck)?.cards.find((c) => c.id === card.id);
}

/** PV max : connus, sinon la moyenne des personnages du thème. */
export function maxHpOf(s: Sight, p: PlayerView) {
  if (p.maxHp !== null) return p.maxHp;
  const all = s.config.characters.map((c) => (typeof c.hp === "number" ? c.hp : c.hp.base + (c.hp.die + 1) / 2));
  return all.reduce((a, b) => a + b, 0) / all.length;
}

export const hpOf = (s: Sight, p: PlayerView) => p.hp ?? Math.max(1, maxHpOf(s, p) - p.damage);

/** Ce pouvoir agit-il déjà ? Les conditions du moteur, vues par le joueur. */
export const awake = (s: Pick<Sight, "v">, p: PlayerView, power: PowerConfig) =>
  (!power.camp || power.camp === p.camp) && (p.revealed || !!power.hidden || (!s.v.settings.revealMode && !power.camp));

/** Les pouvoirs que la table connaît à ce joueur : ceux d'un personnage caché restent inconnus. */
export function knownPowers(s: Sight, p: PlayerView): PowerConfig[] {
  const mine = p.id === s.me.id ? s.v.myPowers : powersOf(character(s, p), p.camp);
  return mine.filter((x) => (p.id === s.me.id || !x.hidden || p.revealed) && awake(s, p, x));
}

export function modsOf(s: Sight, p: PlayerView): ResolvedMods {
  const items: Mods[] = p.items.flatMap((i) => cardConfig(s, i)?.item ?? []);
  const passive = knownPowers(s, p).flatMap((x) => (x.when === "passive" ? [x.mods] : []));
  return combineMods([...items, ...passive], s.n);
}

/** Les dégâts possibles d'une attaque de `by` sur `t`, un par lancer. */
export function attackRolls(s: Sight, by: PlayerView, t: PlayerView, bonus = 0, factor = 1, mods = modsOf(s, by)): number[] {
  const defense = modsOf(s, t).defense;
  const rolls: number[] = [];
  for (let d6 = mods.d4Attack ? 0 : 1; d6 <= (mods.d4Attack ? 0 : 6); d6++)
    for (let d4 = 1; d4 <= 4; d4++) {
      let base = attackBase(d6, d4);
      if (base === 0 && mods.missToOne) base = 1;
      rolls.push(base ? Math.max(0, (base + mods.attackBonus + bonus) * factor - defense) : 0);
    }
  return rolls;
}

export function wingOf(s: Sight, room: string | null) {
  return room ? s.v.wings.findIndex((w) => w.includes(room)) : -1;
}

/** Les joueurs que désigne ce genre de cible, du point de vue du bot. */
export function targetsOf(s: Sight, kind: TargetKind): PlayerView[] {
  const { me } = s;
  const ok: Record<TargetKind, (x: PlayerView) => boolean> = {
    other: () => true,
    anyone: () => true,
    near: (x) => !!me.room && !!x.room && Math.abs(wingOf(s, x.room) - wingOf(s, me.room)) <= 1,
    otherWithItems: (x) => x.items.length + x.kept.length > 0,
    room: (x) => !!me.room && x.room === me.room,
    roomAndSelf: (x) => x.id === me.id || (!!me.room && x.room === me.room),
    wing: (x) => !!me.room && wingOf(s, x.room) === wingOf(s, me.room),
    revealed: (x) => x.revealed,
  };
  const list = kind === "roomAndSelf" || kind === "anyone" ? [me, ...s.others] : s.others;
  return list.filter(ok[kind]);
}
