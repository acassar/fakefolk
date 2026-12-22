import { Game, GameError } from "./engine";
import type { Action } from "../shared/types";
import { amountFor, type ActivePower } from "../shared/powers";

/**
 * Cerveau des bots. Un bot ne voit que ce qu'un joueur humain verrait à sa place (`game.view`) :
 * son propre camp, les camps révélés ou espionnés, rien d'autre.
 * Stratégie simple : attaquer les ennemis connus, sinon quelqu'un au hasard de son aile qui n'est pas un allié connu.
 */
export function botAction(g: Game, id: string, rnd: () => number = Math.random): Action {
  const config = g.config;
  const v = g.view(id);
  const me = v.players.find((p) => p.id === v.you)!;
  const myCamp = me.camp!;
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const others = v.players.filter((p) => !p.ko && p.id !== v.you);
  const enemy = (p: typeof me) => p.camp !== null && p.camp !== myCamp && myCamp !== "neutral";
  const ally = (p: typeof me) => p.camp === myCamp && myCamp !== "neutral";
  const wingOf = (room: string | null) => v.wings.findIndex((w) => room && w.includes(room));
  const myPowers = config.characters.find((c) => c.id === me.characterId)?.powers ?? [];
  // Mêmes règles que le moteur : même aile, et pas un retardataire qui n'a pas encore joué.
  const inWing = others.filter((p) => p.room && wingOf(p.room) === wingOf(me.room) && !p.notArrived);
  // Le pouvoir dépend du fichier de configuration, pas du camp.
  const power = config.camps[myCamp].power.effect;
  const rich = others.filter((p) => p.items.length);
  // PV d'un personnage caché : estimés d'après ses dégâts encaissés.
  const hpOf = (p: typeof me) => p.hp ?? 11 - p.damage;
  const lowHp = hpOf(me) <= Math.max(3, (me.maxHp ?? 11) / 3);
  const hostileTarget = (list: typeof others) => {
    const e = list.filter(enemy);
    if (e.length) return pick(e);
    const unknown = list.filter((p) => !ally(p));
    return unknown.length ? pick(unknown) : null;
  };
  const sleepingPower = v.settings.revealMode && !me.revealed && myPowers.length > 0;
  /** Un pouvoir à bouton qui contient l'effet voulu. */
  const offered = (wanted: (p: ActivePower) => boolean) => v.offers.find((o) => wanted(myPowers[o.index] as ActivePower));
  switch (v.phase) {
    case "move": {
      const spy = offered((p) => p.do.some((e) => e.type === "peekCamp"));
      if (spy && rnd() < 0.3) {
        const unknown = others.filter((p) => p.camp === null && spy.targets?.includes(p.id));
        if (unknown.length) return { type: "power", power: spy.index, target: pick(unknown).id };
      }
      // Les autres pouvoirs à bouton, d'après leurs effets : se soigner quand ça presse, blesser un ennemi.
      for (const o of v.offers) {
        const effects = (myPowers[o.index] as ActivePower).do;
        const cost = effects.reduce((n, e) => n + (e.type === "damage" && e.who === "self" ? amountFor(e.amount, v.players.length) : 0), 0);
        if (cost >= hpOf(me)) continue;
        const heals = effects.some((e) => e.type === "heal" && e.who === "self");
        const hurts = effects.some((e) => e.type === "damage" && e.who === "target");
        if (!(heals && lowHp) && !(hurts && rnd() < 0.5)) continue;
        if (!o.targets) return { type: "power", power: o.index };
        const t = hostileTarget(others.filter((p) => o.targets!.includes(p.id)));
        if (t) return { type: "power", power: o.index, target: t.id };
      }
      if ((power === "heal" || power === "healFull") && lowHp && !me.campPowerUsed)
        return me.revealed ? { type: "campPower" } : { type: "reveal" };
      // Mode révélation : se révéler réveille son trait. Le bot finit par sauter le pas, plus vite s'il est en danger.
      if (sleepingPower && rnd() < (lowHp ? 0.35 : 0.08)) return { type: "reveal" };
      return { type: "roll" };
    }
    case "chooseRoom": {
      const rooms = config.rooms.filter((r) => r.id !== me.room);
      const heal = rooms.find((r) => r.effect.type === "heal");
      return { type: "chooseRoom", room: (lowHp && heal ? heal : pick(rooms)).id };
    }
    case "room": {
      const room = config.rooms.find((r) => r.id === me.room)!;
      if (room.effect.type === "hurtOrHeal") {
        const t = hostileTarget(others);
        if (lowHp || !t) return { type: "useRoom", mode: "heal" };
        return { type: "useRoom", mode: "hurt", target: t.id };
      }
      return { type: "useRoom" };
    }
    case "cardTarget": {
      const pc = v.pendingCard!;
      const ts = v.players.filter((p) => pc.targets.includes(p.id));
      const card = config.decks.flatMap((d) => d.cards).find((c) => c.id === pc.id)!;
      if (card.effect.type === "healTargetAndSelf") {
        const a = ts.filter(ally);
        return { type: "cardTarget", target: (a.length ? pick(a) : pick(ts)).id };
      }
      const t = hostileTarget(ts) ?? pick(ts);
      return { type: "cardTarget", target: t.id };
    }
    case "attack": {
      const t = hostileTarget(inWing);
      if (!t) return { type: "endTurn" };
      if (myCamp === "neutral") {
        // Les neutres attaquent surtout pour leur objectif.
        const obj = config.objectives.find((o) => o.id === me.objectiveId);
        if (obj?.effect === "survive" && rnd() < 0.6) return { type: "endTurn" };
        if (obj?.effect === "koOnOwnTurn" && hpOf(t) > 4 && rnd() < 0.3) return { type: "endTurn" };
      }
      if (power === "doubleAttack" && !me.campPowerUsed) {
        if (!me.revealed && hpOf(t) <= 6 && rnd() < 0.5) return { type: "reveal" };
        if (me.revealed && !v.doubleAttack) return { type: "campPower" };
      }
      if (power === "stealItem" && !me.campPowerUsed && rich.length) {
        if (!me.revealed && rnd() < 0.05) return { type: "reveal" };
        if (me.revealed) return { type: "campPower", target: (rich.find(enemy) ?? rich[0]).id };
      }
      return { type: "attack", target: t.id };
    }
  }
  return { type: "endTurn" };
}

/**
 * Fait jouer une action au joueur dont c'est le tour. Si le choix du bot est refusé par le moteur,
 * il se rabat sur une action sûre pour que la partie ne reste jamais bloquée.
 * Renvoie vrai si une action a été jouée.
 */
export function playBotStep(g: Game, rnd: () => number = Math.random): boolean {
  const id = g.current?.id;
  if (!id) return false;
  const fallbacks: Action[] = [botAction(g, id, rnd), { type: "endTurn" }, { type: "roll" }, { type: "skipRoom" }, { type: "useRoom" }];
  if (g.pendingCard) {
    const v = g.view(id);
    if (v.pendingCard?.targets.length) fallbacks.push({ type: "cardTarget", target: v.pendingCard.targets[0] });
  }
  for (const a of fallbacks) {
    try {
      g.act(id, a);
      return true;
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
    }
  }
  // Dernier recours : on passe le tour plutôt que de bloquer la table.
  return g.skipTurn(id);
}
