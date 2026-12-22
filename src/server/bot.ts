import { Game, GameError } from "./engine";
import type { Action } from "../shared/types";
import { allEffects, amountFor, powersOf, type ActivePower, type Effect, type PowerConfig, type Who } from "../shared/powers";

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
  const character = config.characters.find((c) => c.id === me.characterId);
  const inWing = others.filter((p) => v.attackable.includes(p.id));
  // PV d'un personnage caché : estimés d'après ses dégâts encaissés.
  const hpOf = (p: typeof me) => p.hp ?? 11 - p.damage;
  const lowHp = hpOf(me) <= Math.max(3, (me.maxHp ?? 11) / 3);
  const hostileTarget = (list: typeof others) => {
    const e = list.filter(enemy);
    if (e.length) return pick(e);
    const unknown = list.filter((p) => !ally(p));
    return unknown.length ? pick(unknown) : null;
  };
  // Hors mode révélation, seuls les pouvoirs de camp attendent la révélation.
  const dormant = me.revealed ? [] : powersOf(character, myCamp).filter((p) => v.settings.revealMode || p.camp);
  const sleepingPower = dormant.length > 0;
  const has = (p: PowerConfig, type: Effect["type"]) => "do" in p && allEffects(p.do).some((e) => e.type === type);
  /** Un pouvoir de ce genre m'attend-il derrière ma révélation ? */
  const sleeping = (type: Effect["type"]) => dormant.some((p) => has(p, type));

  /** Le premier bouton de pouvoir qui vaut le coup maintenant, d'après ce qu'il fait. */
  const usePower = (): Action | null => {
    for (const o of v.offers) {
      const power = v.myPowers[o.index] as ActivePower;
      // Au pire : toutes les branches comptent.
      // Un dégât au dé coûte au pire sa plus haute face.
      const cost = allEffects(power.do).reduce((n, e) => n + (e.type !== "damage" || e.who !== "self" ? 0
        : e.amount === "roll" ? 6 : e.amount === "same" ? 0 : amountFor(e.amount, v.players.length)), 0);
      if (cost >= hpOf(me)) continue;
      let targets = o.targets ? others.filter((p) => o.targets!.includes(p.id)) : null;
      if (o.targets && !targets!.length) continue;
      // Ce qui compte, c'est qui reçoit quoi : on ne soigne pas un ennemi et on ne se blesse pas pour rien.
      const does = (type: Effect["type"], who: Who) => allEffects(power.do).some((e) => e.type === type && "who" in e && e.who === who);
      let wanted: boolean;
      let aim = hostileTarget;
      const self = (type: Effect["type"]) => allEffects(power.do).some((e) => e.type === type);
      if (does("heal", "self") && !does("damage", "target")) wanted = lowHp;
      else if (self("chooseRoom")) wanted = lowHp || rnd() < 0.2;
      else if (self("reach")) wanted = v.phase === "attack" && !v.attackable.some((x) => hostileTarget(others.filter((p) => p.id === x)));
      else if (self("designate")) wanted = false;
      else if (self("copyPowers") || self("announceCamp")) {
        aim = (list) => (list.length ? pick(list) : null);
        wanted = self("copyPowers") || (v.phase === "move" && rnd() < 0.3);
      }
      else if (power.when === "insteadOfAttack") wanted = !!targets?.some((p) => !ally(p)) && rnd() < 0.5;
      else if (self("setDamage")) {
        // Fixer les blessures d'un ennemi très blessé risquerait de le soigner.
        targets = targets?.filter((p) => p.damage <= 3) ?? null;
        wanted = !!targets?.length && rnd() < 0.5;
      }
      else if (does("boostAttack", "self")) wanted = v.phase === "attack" && v.attackFactor === 1;
      else if (does("stealItem", "target")) wanted = v.phase === "attack";
      else if (does("damage", "target")) wanted = v.phase === "move" && rnd() < 0.5;
      else if (does("heal", "target")) {
        targets = targets?.filter(ally) ?? null;
        aim = (list) => (list.length ? pick(list) : null);
        wanted = v.phase === "move" && rnd() < 0.5;
      } else if (does("peekCamp", "target")) {
        targets = targets?.filter((p) => p.camp === null) ?? null;
        aim = (list) => (list.length ? pick(list) : null);
        wanted = v.phase === "move" && rnd() < 0.3 && !!targets?.length;
      } else wanted = false;
      if (!wanted) continue;
      if (!targets) return { type: "power", power: o.index };
      const target = aim(targets);
      if (target) return { type: "power", power: o.index, target: target.id };
    }
    return null;
  };
  const objective = config.objectives.find((o) => o.id === me.objectiveId);
  /** Mon objectif demande-t-il encore des cartes en réserve ? */
  const hoarding = myCamp === "neutral" && !!objective?.all.some((c) => c.type === "count" && c.what === "kept" &&
    me.kept < amountFor(c.min, v.players.length));
  /** Mon objectif demande de rester caché : je ne me révèle pas de moi-même. */
  const secretive = myCamp === "neutral" && !!objective?.all.some((c) => c.type === "hidden");
  if (v.decision) {
    const { options, helps } = v.decision;
    // Devant une carte, un menteur dit vrai une fois sur deux ; une annonce se fait au hasard.
    const camps = options.filter((o) => o.kind === "camp");
    if (camps.length) {
      const own = camps.find((o) => o.camp === myCamp);
      return { type: "choose", option: (v.decision.question === "chooseCardCamp" && own && rnd() < 0.5 ? own : pick(camps)).id };
    }
    if (options.some((o) => o.kind === "keep")) return { type: "choose", option: hoarding ? "keep" : "use" };
    const players = others.filter((p) => options.some((o) => o.player === p.id));
    if (players.length) {
      const allies = players.filter(ally);
      // Un cadeau sans ami à qui le faire : on le détruit plutôt que d'aider un adversaire.
      if (helps && !allies.length && options.some((o) => o.kind === "destroy")) return { type: "choose", option: "destroy" };
      const t = helps ? pick(allies.length ? allies : players) : hostileTarget(players) ?? pick(players);
      return { type: "choose", option: t.id };
    }
    // Un pouvoir proposé sans cible : le bot accepte, sauf si ça le met KO ou protège quelqu'un d'autre qu'un ami.
    const offered = v.myPowers.find((p) => p.name === v.decision!.power);
    const effects = offered && "do" in offered ? allEffects(offered.do) : [];
    const cost = effects.reduce((n, e) => {
      const hurtsMe = e.type === "takeOver" || (e.type === "damage" && e.who === "self");
      return n + (hurtsMe && typeof e.amount !== "string" ? amountFor(e.amount, v.players.length) : 0);
    }, 0);
    const stranger = effects.some((e) => e.type === "takeOver") && !others.some((p) => p.id === v.decision!.about && ally(p));
    const no = options.find((o) => o.kind === "no");
    if (no && (stranger || (cost > 0 && cost >= hpOf(me)))) return { type: "choose", option: no.id };
    return { type: "choose", option: (options.find((o) => o.kind === "yes") ?? options[0]).id };
  }
  // Une mise se fait dès qu'elle est proposée, au hasard : le bot ne sait rien de plus.
  if (v.designation?.targets.length) return { type: "designate", target: pick(v.designation.targets) };
  // Une carte gardée se joue quand elle ne sert plus l'objectif.
  if (v.canDrink && !hoarding && !(myCamp === "neutral" && objective?.all.some((c) => c.type === "count" && c.what === "kept")) && rnd() < 0.2)
    return { type: "drink", card: 0 };
  switch (v.phase) {
    case "move": {
      const use = usePower();
      if (use) return use;
      // Besoin d'un soin que seul un pouvoir encore endormi peut donner : on se révèle.
      if (!secretive && lowHp && sleeping("heal")) return { type: "reveal" };
      // Mode révélation : se révéler réveille son trait. Le bot finit par sauter le pas, plus vite s'il est en danger.
      if (!secretive && sleepingPower && rnd() < (lowHp ? 0.35 : 0.08)) return { type: "reveal" };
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
    case "attack": {
      const t = hostileTarget(inWing);
      // Personne à portée : un pouvoir peut encore servir (allonger le bras, agir à la place de l'attaque).
      if (!t) return usePower() ?? { type: "endTurn" };
      if (myCamp === "neutral") {
        // Les neutres attaquent surtout pour leur objectif.
        const obj = config.objectives.find((o) => o.id === me.objectiveId);
        const careful = obj?.all.some((c) => c.type === "alive");
        if (obj?.all.some((c) => c.type === "count" && c.what === "kosOnOwnTurn" && c.min !== undefined)) {
          if (hpOf(t) > 4 && rnd() < 0.3) return { type: "endTurn" };
        } else if (careful && rnd() < 0.6) return { type: "endTurn" };
      }
      if (!secretive && sleeping("boostAttack") && hpOf(t) <= 6 && rnd() < 0.5) return { type: "reveal" };
      if (!secretive && sleeping("stealItem") && others.some((p) => p.items.length) && rnd() < 0.05) return { type: "reveal" };
      const use = usePower();
      if (use) return use;
      return { type: "attack", target: t.id };
    }
  }
  return { type: "endTurn" };
}

/**
 * Fait jouer une action à celui qu'on attend (tour ou choix). Si le choix du bot est refusé par le moteur,
 * il se rabat sur une action sûre pour que la partie ne reste jamais bloquée.
 * Renvoie vrai si une action a été jouée.
 */
export function playBotStep(g: Game, rnd: () => number = Math.random): boolean {
  const id = g.actor?.id;
  if (!id) return false;
  const fallbacks: Action[] = [botAction(g, id, rnd)];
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
