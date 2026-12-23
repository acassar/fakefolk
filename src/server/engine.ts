import type {
  Action, Award, AwardId, Deed, GameEvent, CampKind, CardConfig, CardView, CharacterConfig, GameConfig,
  DecisionView, GameSettings, GameStats, GameView, LogEntry, Phase, PlayerStats, PlayerView,
} from "../shared/types";
import { DEAL_MS, DEFAULT_DISTRIBUTION, MAX_PLAYERS, MIN_PLAYERS, REACTION_SECONDS, TURN_SECONDS_OPTIONS } from "../shared/config";
import { textAt } from "../shared/tableText";
import { makeT, type TextKey } from "../shared/texts";
import {
  allEffects, amountFor, combineMods, helpsTarget, powersOf, type ActivePower, type Effect, type PowerConfig, type PowerOffer,
  type CampCondition, type ResolvedMods, type TargetKind, type TriggeredPower, type When,
} from "../shared/powers";
import { allConditions, campWins, meets, type CardFilter, type Counter } from "../shared/victory";
import { Agenda } from "./agenda";
import { applyEffect, matchesCamp, type EffectContext, type EffectWorld, type Hit } from "./effects";
import { DEAL_SEQ, hasOk, paceOf, rankOf } from "../shared/pace";
import { Screen } from "./screens";
import { pawnsOf } from "../shared/pawns";
import { attackBase, moveTotal } from "../shared/dice";
import { randomBytes } from "node:crypto";

export type Rng = () => number;

/**
 * Hasard du serveur, tiré par la crypto du système. Math.random suffirait pour des dés, mais son état
 * interne peut se deviner à partir d'assez de résultats publics (les dés), et avec lui le tirage des camps.
 */
export const secureRandom: Rng = () => randomBytes(6).readUIntBE(0, 6) / 2 ** 48;

interface Card extends CardView {
  config: CardConfig;
  /** Prise à un autre : son porteur ne saura ce qu'elle est qu'en la jouant. */
  sealed?: boolean;
}

/** Une carte en train d'agir : ce qu'on en a fait, et qui ne peut plus réagir dessus. */
interface LiveCard {
  card: Card;
  /** Détruite ou passée à quelqu'un : elle n'agit plus pour celui qui l'avait. */
  gone: boolean;
  /** Pouvoirs qui ont déjà réagi à cette carte, pour ne pas tourner en rond. */
  seen: Set<PowerConfig>;
  /** Donnée par une réaction à des dégâts : les siens n'en déclenchent pas d'autres. */
  echo?: boolean;
}

type Context = EffectContext<Player, LiveCard>;

/** Une carte piochée en plus : à offrir ou non, avec les pouvoirs qui ont déjà réagi à la première. */
type DrawExtra = { seen: Set<PowerConfig>; offer: boolean; echo?: boolean };

/** Un choix attendu d'un joueur. `resolve(null)` : il renonce (temps écoulé, absent…). */
interface Decision {
  player: string;
  card: Card | null;
  power: string | null;
  options: DecisionView["options"];
  helps: boolean;
  about?: string;
  /** La question, quand ni la carte ni le pouvoir ne la disent. */
  question?: TextKey;
  resolve(option: string | null): void;
}

/** Une décision en cours ; `clock` n'existe que hors du tour de son joueur. */
interface Pending extends Decision {
  clock?: {
    /** Passé cet instant, c'est « non ». */
    deadline: number;
    /** Depuis quand le chrono du tour est arrêté. */
    since: number;
  };
}

interface Player {
  id: string;
  name: string;
  characterId: string | null;
  /** Pion choisi dans le salon (un par joueur, unique). */
  pawnId: string;
  connected: boolean;
  /** Joueur tenu par l'ordinateur (toujours « connecté », jamais hôte). */
  bot: boolean;
  hp: number;
  maxHp: number;
  room: string | null;
  ko: boolean;
  revealed: boolean;
  /** Vrai s'il n'était pas révélé quand il est tombé. */
  hidden?: boolean;
  camp: CampKind | null;
  objectiveId: string | null;
  items: Card[];
  hasPlayed: boolean;
  /**
   * Mode révélation : le retardataire qui se révèle « arrive en retard » et ne peut pas être attaqué
   * avant son prochain tour (sinon son trait ne servirait jamais, puisqu'on se révèle pendant son tour).
   */
  lateShield: boolean;
  /** Intouchable aux attaques jusqu'à son prochain tour (effet `shield`). */
  shielded?: boolean;
  /** Révélé hors de son tour : la protection du retardataire ne commence qu'à son prochain tour. */
  shieldPending?: boolean;
  /** Déconnecté et mis de côté par l'hôte : ses tours sont passés. */
  away: boolean;
  kosOnOwnTurn: number;
  /** Nombre de soins qui lui ont rendu au moins 1 PV. */
  heals: number;
  /** Cartes qu'il a subies ou gardées, et cartes qu'il a données, pour les objectifs. */
  played: Card[];
  given: Card[];
  /** Utilisations de chaque pouvoir personnel (même ordre que la liste du personnage). */
  uses: number[];
  /** Pouvoirs à bouton déjà utilisés pendant ce tour : une fois par tour chacun. */
  usedThisTurn: number[];
  /** Utilisations de chaque pouvoir depuis le début de son dernier tour. */
  roundUses: number[];
  /** Ce tour : peut attaquer dans une aile voisine. */
  reach: boolean;
  extraTurns: number;
  marks: Record<string, number>;
  /** Sa mise secrète. */
  picked: string | null;
  knownCamps: Set<string>;
  /** Cartes gardées pour plus tard, pouvoirs copiés et mensonges sur son camp. */
  kept: Card[];
  copied: PowerConfig[];
  lies: number;
  stats: PlayerStats;
}

const emptyStats = (): PlayerStats => ({
  turns: 0, moves: 0, sevens: 0, cardsDrawn: 0, attacks: 0, misses: 0,
  damageDealt: 0, damageTaken: 0, biggestHit: 0, healed: 0, kos: 0, itemsGained: 0,
});

/** Titres de fin de partie : la statistique qui départage chacun. */
const AWARDS: [AwardId, keyof PlayerStats][] = [
  ["bruiser", "damageDealt"],
  ["bigHit", "biggestHit"],
  ["hunter", "kos"],
  ["punchingBag", "damageTaken"],
  ["survivor", "healed"],
  ["unlucky", "misses"],
  ["tourist", "moves"],
  ["reader", "cardsDrawn"],
  ["hoarder", "itemsGained"],
];

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

const MAX_SPECTATORS = 20;

export class GameError extends Error {}

export class Game {
  readonly code: string;
  readonly config: GameConfig;
  private rng: Rng;
  hostId: string | null = null;
  phase: Phase = "lobby";
  players: Player[] = [];
  order: string[] = [];
  currentIdx = 0;
  wings: string[][] = [];
  decks: Record<string, Card[]> = {};
  discards: Record<string, Card[]> = {};
  lastRoll: { d6: number; d4: number } | null = null;
  /** Le choix en attente : rien d'autre n'avance tant qu'il n'est pas fait. */
  decision: Pending | null = null;
  private firstKo: string | null = null;
  private agenda = new Agenda();
  private attackBoost = 0;
  attackFactor = 1;
  winners: string[] | null = null;
  winText: string | null = null;
  private startedAt = 0;
  settings: GameSettings = { turnSeconds: 0, revealMode: true };
  /** Mode révélation : fin de la distribution des cartes (horloge `now`). */
  private dealUntil = 0;
  /** Fin du tour en cours (horloge `now`), et temps restant gelé pendant une pause. */
  private turnDeadline: number | null = null;
  private pausedLeft: number | null = null;
  private now: () => number;
  private stats: GameStats | null = null;
  private log: (LogEntry & { to?: string[] })[] = [];
  private deeds: (Deed & { to?: string[] })[] = [];
  private events: (GameEvent & { to?: string[]; except?: string[] })[] = [];
  /** File d'affichage de chaque écran humain, plus celui des spectateurs ("*"). */
  private screens = new Map<string, Screen>();
  /** « OK » déjà reçus par annonce, et annonces terminées parce que tout le monde a cliqué. */
  private oks = new Map<number, Set<string>>();
  private skipped: number[] = [];
  private seq = 0;

  constructor(code: string, config: GameConfig, rng: Rng = secureRandom, now: () => number = Date.now) {
    this.now = now;
    this.code = code;
    this.config = config;
    this.rng = rng;
    this.t = makeT(config.theme?.texts);
  }

  private t: ReturnType<typeof makeT>;

  // ------------------------------------------------------------------ helpers

  private d(n: number) {
    return 1 + Math.floor(this.rng() * n);
  }

  private shuffle<T>(a: T[]): T[] {
    const arr = [...a];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /**
   * Écrit une ligne du journal et, en cours de partie, l'annonce aussi au centre de l'écran.
   * `announce` à faux quand une autre animation montre déjà l'action (attaque, révélation, KO, tour).
   */
  private say(raw: string, to?: string[], announce = true, afterMove?: boolean) {
    // Journal et annonces reprennent des textes du thème : on n'y garde que la version de cette table.
    const text = textAt(raw, this.players.length);
    this.log.push({ t: Date.now(), text, to });
    if (this.log.length > 300) this.log.shift();
    if (announce && this.phase !== "lobby" && this.phase !== "over") this.emit({ kind: "say", text, afterMove }, to);
  }

  /**
   * Instant où les annonces déjà envoyées auront fini de s'afficher chez les joueurs (ou chez `forId`) :
   * les bots attendent jusque-là avant de jouer, pour qu'on ait le temps de lire ce qu'il se passe.
   */
  screenBusyUntil(forId?: string): number {
    const now = this.now();
    const screen = forId === undefined ? undefined : this.screens.get(forId);
    if (screen) return screen.busyUntil(now);
    return Math.max(now, ...[...this.screens.values()].map((s) => s.busyUntil(now)));
  }

  /**
   * Un joueur a cliqué « OK » sur une annonce. Quand tous les humains connectés qui la voient l'ont fait,
   * elle se termine sur tous les écrans. Les bots et les spectateurs ne comptent pas.
   */
  acknowledge(id: string, seq: number) {
    const deal = seq === DEAL_SEQ;
    const ev = deal ? undefined : this.events.find((e) => e.seq === seq);
    if (deal ? this.dealRemainingMs <= 0 : !ev || !hasOk(ev) || this.skipped.includes(seq)) return;
    if (!this.readers(seq).includes(id)) return;
    const oks = this.oks.get(seq) ?? new Set<string>();
    this.oks.set(seq, oks.add(id));
    // Une carte piochée se referme chez celui qui a cliqué, sans attendre les autres.
    if (ev?.kind === "draw") this.shorten(() => this.screens.get(id)?.skip(seq, this.now()));
    this.settle(seq);
  }

  /** Les humains connectés qui voient cette annonce. */
  private readers(seq: number) {
    const ev = seq === DEAL_SEQ ? undefined : this.events.find((e) => e.seq === seq);
    return this.players.filter((p) => !p.bot && p.connected && (!ev || this.sees(p.id, ev))).map((p) => p.id);
  }

  /** Termine l'annonce si tous ceux qu'on attend ont cliqué. */
  private settle(seq: number) {
    const oks = this.oks.get(seq);
    const readers = this.readers(seq);
    if (!oks || !readers.length || !readers.every((p) => oks.has(p))) return;
    this.oks.delete(seq);
    this.shorten(() => {
      if (seq === DEAL_SEQ) return void (this.dealUntil = this.now());
      this.skipped.push(seq);
      if (this.skipped.length > 50) this.skipped.shift();
      for (const s of this.screens.values()) s.skip(seq, this.now());
    });
  }

  /** Écourte une attente. Le temps de lecture économisé avait été ajouté au chrono : on le reprend. */
  private shorten(skip: () => void) {
    const before = this.turnStartsAt();
    skip();
    this.shiftTurn(this.turnStartsAt() - before, this.decision?.clock);
  }

  /**
   * Décale le chrono du joueur actif. Pendant le choix d'un autre, le moment à partir duquel ce choix lui est
   * rendu (`since`) suit : sinon la même lecture serait comptée deux fois, ou pas du tout.
   */
  private shiftTurn(ms: number, clock?: { since: number }) {
    if (this.turnDeadline === null) return;
    this.turnDeadline += ms;
    if (clock) clock.since += ms;
  }

  /** Instant à partir duquel le joueur actif peut agir : cartes distribuées et annonces lues. */
  private turnStartsAt() {
    return Math.max(this.now(), this.dealUntil, this.screenBusyUntil(this.current?.id));
  }

  private deed(deed: Deed, to?: string[]) {
    this.deeds.push({ ...deed, to });
    if (this.deeds.length > 400) this.deeds.shift();
  }

  /** Le porteur a choisi `target` : ce que les effets lui font dit ce qu'il pense de lui. */
  private intent(by: Player, target: Player | undefined, effects: Effect[]) {
    if (!target || target === by) return;
    const aimed = allEffects(effects).filter((e) => "who" in e && (e.who === "target" || e.who === "targetRoom"));
    // Fixer des blessures blesse ou soigne, selon ce que la cible a déjà encaissé.
    const hurts = aimed.some((e) => e.type === "damage" || e.type === "stealItem" ||
      (e.type === "setDamage" && amountFor(e.amount === "roll" ? undefined : e.amount, this.players.length) > target.maxHp - target.hp));
    if (hurts) this.deed({ by: by.id, on: target.id, act: "hurt" });
    else if (aimed.some((e) => e.type === "heal" || e.type === "setDamage")) this.deed({ by: by.id, on: target.id, act: "help" });
  }

  private sees(id: string, e: { to?: string[]; except?: string[] }) {
    return e.to ? e.to.includes(id) : !e.except?.includes(id);
  }

  private emit(ev: DistributiveOmit<GameEvent, "seq">, to?: string[], except?: string[]) {
    const event = { ...(ev as GameEvent), seq: ++this.seq, to, except };
    this.events.push(event);
    if (this.events.length > 150) this.events.shift();
    for (const viewer of [...this.players.filter((p) => !p.bot).map((p) => p.id), "*"]) {
      if (!this.sees(viewer, event)) continue;
      const screen = this.screens.get(viewer) ?? new Screen();
      this.screens.set(viewer, screen);
      screen.push(event.seq, paceOf(event, viewer), this.now(), rankOf(event));
    }
  }

  private p(id: string): Player {
    const pl = this.players.find((x) => x.id === id);
    if (!pl) throw new GameError("Joueur inconnu.");
    return pl;
  }

  private char(pl: Player): CharacterConfig | undefined {
    return this.config.characters.find((c) => c.id === pl.characterId);
  }

  /** Ce pouvoir du personnage agit-il ? Il faut le bon camp et, en mode révélation, s'être révélé. */
  private awake(pl: Player, power: PowerConfig) {
    // Un pouvoir de camp trahit le camp : il faut toujours s'être révélé pour s'en servir.
    if ((this.settings.revealMode || power.camp) && !pl.revealed && !power.hidden) return false;
    return !power.camp || power.camp === pl.camp;
  }

  /** Ceux de son personnage, puis les pouvoirs copiés : leur position sert à compter les utilisations. */
  private allPowers(pl: Player): PowerConfig[] {
    const own = this.char(pl)?.powers ?? [];
    return pl.copied.length ? [...own, ...pl.copied] : own;
  }

  private powers(pl: Player): PowerConfig[] {
    return this.allPowers(pl).filter((p) => this.awake(pl, p));
  }

  /** Mode révélation : le personnage reste secret tant que le joueur ne s'est pas révélé (ou n'est pas KO). */
  private hiddenCharacter(pl: Player) {
    return this.settings.revealMode && !pl.revealed && this.phase !== "over";
  }

  /** Retardataire pas encore arrivé : il ne peut pas être attaqué. */
  private notArrived(pl: Player) {
    return this.mods(pl).untargetableBeforeFirstTurn && !pl.shieldPending && (!pl.hasPlayed || pl.lateShield);
  }

  /** Ceux qui jouent en dernier passent en fin de tour de table ; l'ordre des autres ne bouge pas. */
  private lateLast(ids: string[]) {
    const late = ids.filter((id) => this.mods(this.p(id)).playsLast);
    return [...ids.filter((id) => !late.includes(id)), ...late];
  }

  private label(pl: Player) {
    const c = this.hiddenCharacter(pl) ? undefined : this.char(pl);
    return c ? `${c.name} (${pl.name})` : pl.name;
  }

  private roomName(id: string | null) {
    return this.config.rooms.find((r) => r.id === id)?.name ?? "nulle part";
  }

  private wingOf(roomId: string | null) {
    if (!roomId) return -1;
    return this.wings.findIndex((w) => w.includes(roomId));
  }

  get current(): Player | null {
    if (this.phase === "lobby" || this.phase === "over") return null;
    return this.p(this.order[this.currentIdx]);
  }

  private alive() {
    return this.players.filter((x) => !x.ko);
  }

  /** Ce qui change les règles pour ce joueur : ses objets et ses pouvoirs passifs actifs. */
  private mods(pl: Player): ResolvedMods {
    const passive = this.powers(pl).flatMap((p) => (p.when === "passive" ? [p.mods] : []));
    const items = pl.items.flatMap((it) => it.config.item ?? []);
    return combineMods([...items, ...passive], this.players.length);
  }

  // ------------------------------------------------------------------- lobby

  join(id: string, name: string) {
    const existing = this.players.find((x) => x.id === id);
    if (existing) {
      this.setConnected(id, true);
      return;
    }
    if (this.phase !== "lobby") throw new GameError("La partie a déjà commencé.");
    if (this.players.length >= MAX_PLAYERS) throw new GameError("Le salon est plein.");
    name = name.trim().slice(0, 20) || "Anonyme";
    this.players.push({
      id, name, characterId: null, pawnId: this.freePawns()[0], connected: true, bot: false, hp: 0, maxHp: 0, room: null, ko: false,
      revealed: false, camp: null, objectiveId: null, items: [],
      hasPlayed: false, lateShield: false, away: false, kosOnOwnTurn: 0, heals: 0, played: [], given: [], uses: [], usedThisTurn: [], roundUses: [], reach: false, extraTurns: 0, marks: {}, picked: null, knownCamps: new Set(), kept: [], copied: [], lies: 0,
      stats: emptyStats(),
    });
    if (!this.hostId) this.hostId = id;
    this.say(this.t("logJoin", { name }));
  }

  private get running() {
    return this.phase !== "lobby" && this.phase !== "over";
  }

  /** Joueurs encore en jeu dont on attend le retour (la partie est en pause tant qu'il y en a). */
  get waitingFor(): string[] {
    if (!this.running) return [];
    return this.players.filter((x) => !x.ko && !x.connected && !x.away).map((x) => x.id);
  }

  /** Spectateurs : voient la partie comme un joueur qui ne connaît aucun secret. */
  spectators: { id: string; name: string; connected: boolean }[] = [];

  spectate(id: string, name: string) {
    if (this.players.some((x) => x.id === id)) throw new GameError("Tu joues déjà dans ce salon.");
    const existing = this.spectators.find((x) => x.id === id);
    if (existing) {
      existing.connected = true;
      return;
    }
    // Les spectateurs partis libèrent leur place.
    this.spectators = this.spectators.filter((x) => x.connected);
    if (this.spectators.length >= MAX_SPECTATORS) throw new GameError("Trop de spectateurs.");
    this.spectators.push({ id, name: name.trim().slice(0, 20) || "Anonyme", connected: true });
  }

  /** Dans le salon, un spectateur peut devenir joueur (et inversement). */
  setRole(id: string, name: string, spectate: boolean) {
    if (this.phase !== "lobby") throw new GameError("La partie a déjà commencé.");
    if (spectate) {
      if (this.isSpectator(id)) return this.spectate(id, name);
      this.leave(id);
      return this.spectate(id, name);
    }
    this.spectators = this.spectators.filter((x) => x.id !== id);
    this.join(id, name);
  }

  isSpectator(id: string) {
    return this.spectators.some((x) => x.id === id);
  }

  setConnected(id: string, connected: boolean) {
    const sp = this.spectators.find((x) => x.id === id);
    if (sp) {
      sp.connected = connected;
      return;
    }
    const pl = this.players.find((x) => x.id === id);
    if (!pl || pl.connected === connected) return;
    const wasPaused = this.waitingFor.length > 0;
    pl.connected = connected;
    if (connected) pl.away = false;
    else {
      // Un écran parti n'a plus rien à lire (au rechargement, il repart du présent) et on n'attend plus son « OK ».
      this.screens.delete(id);
      for (const seq of [...this.oks.keys()]) this.settle(seq);
    }
    if (!this.running || pl.ko) return;
    if (!connected) {
      if (!pl.away) this.say(this.t("logPaused", { name: this.label(pl) }));
    } else if (wasPaused && this.waitingFor.length === 0) {
      this.say(this.t("logResumed"));
    }
  }

  /** L'hôte (ou un joueur présent si l'hôte est absent) décide de continuer sans un joueur déconnecté. */
  continueWithout(byId: string, targetId: string) {
    if (!this.running) throw new GameError("Pas de partie en cours.");
    const by = this.p(byId);
    const host = this.players.find((x) => x.id === this.hostId);
    if (byId !== this.hostId && host?.connected) throw new GameError("Seul l'hôte peut décider ça.");
    if (!by.connected) throw new GameError("Tu n'es pas connecté.");
    const t = this.p(targetId);
    if (t.connected || t.ko || t.away) throw new GameError("Ce joueur n'est pas absent.");
    if (!this.alive().some((x) => x.connected && x.id !== t.id))
      throw new GameError("Il faut au moins un joueur encore en jeu et présent.");
    t.away = true;
    this.say(this.t("logAway", { name: this.label(t) }));
    if (this.waitingFor.length === 0) this.say(this.t("logResumed"));
    if (this.current?.id === t.id) {
      this.abandonTurn();
    } else if (this.decision?.player === t.id) this.settleDecision(null);
  }

  /** Passe le tour d'un bot coincé (aucune action possible). Renvoie vrai si le tour a été passé. */
  skipTurn(id: string): boolean {
    const cur = this.current;
    if (!cur || cur.id !== id || !cur.bot || this.waitingFor.length || this.dealRemainingMs > 0) return false;
    this.abandonTurn();
    return true;
  }

  /** L'hôte ajoute un bot au salon : il prend au hasard un personnage libre. */
  addBot(byId: string): string {
    if (byId !== this.hostId) throw new GameError("Seul l'hôte peut ajouter des bots.");
    if (this.phase !== "lobby") throw new GameError("La partie a déjà commencé.");
    if (this.players.length >= MAX_PLAYERS) throw new GameError("Le salon est plein.");
    const free = this.freeCharacters();
    // En mode révélation, les personnages sont tirés au lancement : il en faut juste assez pour tout le monde.
    const full = this.settings.revealMode ? this.players.length >= this.config.characters.length : !free.length;
    if (full) throw new GameError("Plus de personnage libre pour un bot.");
    let n = 1;
    while (this.players.some((x) => x.id === `bot-${n}`)) n++;
    const id = `bot-${n}`;
    const name = this.t("botName", { n });
    this.join(id, name);
    const pl = this.p(id);
    pl.bot = true;
    // Les bots prennent les derniers pions : les premiers restent aux humains qui arrivent.
    const pawns = this.freePawns();
    if (pawns.length) pl.pawnId = pawns[pawns.length - 1];
    if (!this.settings.revealMode) pl.characterId = free[Math.floor(this.rng() * free.length)];
    return id;
  }

  removeBot(byId: string, botId: string) {
    if (byId !== this.hostId) throw new GameError("Seul l'hôte peut retirer des bots.");
    if (this.phase !== "lobby") throw new GameError("La partie a déjà commencé.");
    if (!this.players.find((x) => x.id === botId)?.bot) throw new GameError("Ce joueur n'est pas un bot.");
    this.players = this.players.filter((x) => x.id !== botId);
  }

  /** Pions encore libres, dans l'ordre de la liste. */
  freePawns() {
    return pawnsOf(this.config).map((x) => x.id).filter((id) => !this.players.some((x) => x.pawnId === id));
  }

  /** Dans le salon, un joueur prend un pion libre (le sien reste libre pour les autres). */
  choosePawn(id: string, pawnId: string) {
    if (this.phase !== "lobby") throw new GameError("La partie a déjà commencé.");
    const pl = this.p(id);
    if (pl.pawnId === pawnId) return;
    if (!pawnsOf(this.config).some((x) => x.id === pawnId)) throw new GameError("Pion inconnu.");
    if (!this.freePawns().includes(pawnId)) throw new GameError("Ce pion est déjà pris.");
    pl.pawnId = pawnId;
  }

  private freeCharacters() {
    return this.config.characters.map((c) => c.id).filter((c) => !this.players.some((x) => x.characterId === c));
  }

  /** Départ volontaire : dans le salon, la place est libérée ; en partie, le joueur reste (déconnecté). */
  leave(id: string) {
    if (this.isSpectator(id)) {
      this.spectators = this.spectators.filter((x) => x.id !== id);
      return;
    }
    if (this.phase !== "lobby") return this.setConnected(id, false);
    this.players = this.players.filter((x) => x.id !== id);
    // Sans humain, les bots n'ont rien à faire dans le salon.
    if (!this.players.some((x) => !x.bot)) this.players = [];
    if (this.hostId === id) this.hostId = this.players.find((x) => !x.bot)?.id ?? null;
  }

  pickCharacter(id: string, characterId: string) {
    if (this.phase !== "lobby") throw new GameError("Trop tard pour changer de personnage.");
    if (this.settings.revealMode) throw new GameError("En mode révélation, les personnages sont tirés au hasard.");
    if (!this.config.characters.some((c) => c.id === characterId))
      throw new GameError("Personnage inconnu.");
    const holder = this.players.find((x) => x.characterId === characterId && x.id !== id);
    if (holder && !holder.bot) throw new GameError("Ce personnage est déjà pris.");
    if (holder) {
      // Un humain passe avant un bot : le bot prend un autre personnage libre (ou l'ancien de l'humain).
      const free = this.freeCharacters().filter((c) => c !== characterId);
      const previous = this.p(id).characterId;
      holder.characterId = previous ?? free[Math.floor(this.rng() * free.length)] ?? null;
      if (!holder.characterId) this.players = this.players.filter((x) => x.id !== holder.id);
    }
    this.p(id).characterId = characterId;
  }

  start(byId: string) {
    if (byId !== this.hostId) throw new GameError("Seul l'hôte peut lancer la partie.");
    if (this.phase !== "lobby") throw new GameError("La partie a déjà commencé.");
    const n = this.players.length;
    if (n < MIN_PLAYERS) throw new GameError(`Il faut au moins ${MIN_PLAYERS} joueurs.`);
    if (this.settings.revealMode) {
      if (n > this.config.characters.length) throw new GameError("Pas assez de personnages pour tout le monde.");
      // Le paquet de personnages est mélangé, puis une carte est distribuée à chacun.
      const deck = this.shuffle(this.config.characters.map((c) => c.id));
      this.players.forEach((pl, i) => (pl.characterId = deck[i]));
    }
    if (this.players.some((x) => !x.characterId))
      throw new GameError("Tout le monde doit choisir un personnage.");

    const dist = (this.config.distribution ?? DEFAULT_DISTRIBUTION)[String(n)] ??
      DEFAULT_DISTRIBUTION[String(n)];
    const camps: CampKind[] = [
      ...Array(dist[0]).fill("hero"),
      ...Array(dist[1]).fill("villain"),
      ...Array(dist[2]).fill("neutral"),
    ];
    while (camps.length < n) camps.push("neutral");
    const dealt = this.shuffle(camps);
    this.players.forEach((pl, i) => {
      const c = this.char(pl)!;
      pl.camp = dealt[i];
      pl.hp = pl.maxHp = typeof c.hp === "number" ? c.hp : c.hp.base + this.d(c.hp.die);
      pl.stats = emptyStats();
      if (pl.camp === "neutral") pl.objectiveId = c.objective ?? null;
    });

    const rooms = this.shuffle(this.config.rooms.map((r) => r.id));
    this.wings = [rooms.slice(0, 2), rooms.slice(2, 4), rooms.slice(4, 6)];

    for (const deck of this.config.decks) {
      const cards: Card[] = [];
      for (const c of deck.cards)
        for (let k = 0; k < (c.copies ?? 1); k++)
          cards.push({ deck: deck.id, id: c.id, name: c.name, text: textAt(c.text, this.players.length), config: c });
      this.decks[deck.id] = this.shuffle(cards);
      this.discards[deck.id] = [];
    }

    const shuffled = this.shuffle(this.players.map((x) => x.id));
    this.order = this.lateLast(shuffled);
    this.currentIdx = 0;
    this.phase = "move";
    this.startedAt = this.now();
    if (this.settings.revealMode) this.dealUntil = this.now() + DEAL_MS;
    this.current!.stats.turns++;
    this.emit({ kind: "turn", player: this.current!.id });
    this.startTurnClock();
    this.say(`${this.t("logStart")} ${this.config.description ?? ""}`.trim(), undefined, false);
    if (this.settings.revealMode) this.say(this.t("logRevealMode"), undefined, false);
    if (this.settings.turnSeconds) {
      const n = this.settings.turnSeconds;
      const time = n % 60 === 0 ? this.t("timerMinutes", { n: n / 60 }) : this.t("timerSeconds", { n });
      this.say(this.t("logTimer", { time }), undefined, false);
    }
    for (const pl of this.players) {
      const obj = this.config.objectives.find((o) => o.id === pl.objectiveId);
      this.say(
        (this.settings.revealMode ? this.t("logYourCharacter", { name: this.char(pl)!.name }) + " " : "") +
          this.t("logYourCamp", { camp: this.config.camps[pl.camp!].name }) +
          (obj ? " " + this.t("logYourObjective", { name: obj.name, text: obj.text }) : ""),
        [pl.id],
        false,
      );
    }
    this.say(this.t("logTurn", { name: this.label(this.current!) }), undefined, false);
  }

  // ------------------------------------------------------- temps par tour

  setTurnSeconds(byId: string, seconds: number) {
    if (byId !== this.hostId) throw new GameError("Seul l'hôte peut changer les réglages.");
    if (this.phase !== "lobby") throw new GameError("La partie a déjà commencé.");
    if (!TURN_SECONDS_OPTIONS.includes(seconds)) throw new GameError("Durée invalide.");
    this.settings = { ...this.settings, turnSeconds: seconds };
  }

  /**
   * Le mode révélation est le seul mode proposé aux joueurs (décision d'Adrien). Le choix libre des
   * personnages ne sert plus qu'aux tests et au simulateur, qui ont besoin de personnages précis.
   */
  setRevealMode(byId: string, on: boolean) {
    if (byId !== this.hostId) throw new GameError("Seul l'hôte peut changer les réglages.");
    if (this.phase !== "lobby") throw new GameError("La partie a déjà commencé.");
    if (this.settings.revealMode === on) return;
    this.settings = { ...this.settings, revealMode: on };
    if (on) {
      for (const pl of this.players) pl.characterId = null;
      return;
    }
    // Retour au choix libre : chaque bot reprend un personnage libre, les humains choisissent.
    for (const pl of this.players.filter((x) => x.bot)) {
      const free = this.freeCharacters();
      if (free.length) pl.characterId = free[Math.floor(this.rng() * free.length)];
      else this.players = this.players.filter((x) => x.id !== pl.id);
    }
  }

  /** Mode révélation : temps restant de la distribution des cartes, 0 une fois finie. */
  get dealRemainingMs(): number {
    if (!this.running || !this.dealUntil) return 0;
    return Math.max(0, this.dealUntil - this.now());
  }

  private startTurnClock() {
    this.pausedLeft = null;
    // Le chrono du premier tour ne part qu'après la distribution des cartes.
    // Ni avant que le joueur ait fini de voir les annonces de l'action précédente.
    const from = this.turnStartsAt();
    this.turnDeadline = this.settings.turnSeconds ? from + this.settings.turnSeconds * 1000 : null;
  }

  private get turnRemainingMs(): number | null {
    if (!this.running || this.turnDeadline === null) return null;
    return Math.max(0, this.pausedLeft ?? this.turnDeadline - (this.decision?.clock?.since ?? this.now()));
  }

  /**
   * Appelé régulièrement par le serveur. Gèle le chrono pendant une pause et passe le tour
   * quand le temps est écoulé. Renvoie vrai si l'état a changé.
   */
  tick(): boolean {
    if (!this.running) return false;
    const now = this.now();
    const clock = this.decision?.clock;
    if (this.waitingFor.length) {
      // En pause : le délai de réponse repart de zéro au retour.
      if (clock) clock.deadline = this.reactionDeadline(this.decision!.player);
      if (this.turnDeadline !== null && this.pausedLeft === null) this.pausedLeft = Math.max(0, this.turnDeadline - (clock?.since ?? now));
      return false;
    }
    if (this.pausedLeft !== null) {
      // Après une pause, on laisse au moins 10 s pour se remettre dans le bain.
      this.turnDeadline = now + Math.max(this.pausedLeft, 10_000);
      this.pausedLeft = null;
      if (clock) clock.since = now;
      return true;
    }
    if (clock) {
      if (now < clock.deadline) return false;
      this.crediting(() => this.settleDecision(null));
      return true;
    }
    if (this.turnDeadline === null || now < this.turnDeadline) return false;
    const me = this.current!;
    this.say(this.t("logTimeout", { name: this.label(me) }));
    this.abandonTurn();
    return true;
  }

  // ----------------------------------------------------------------- actions

  /** Celui qu'on attend : le joueur qui doit choisir, sinon le joueur actif. */
  get actor(): Player | null {
    if (!this.running) return null;
    return this.decision ? this.p(this.decision.player) : this.current;
  }

  /** Se révéler se fait à tout moment ; tout le reste, à son tour ou quand on attend son choix. */
  act(id: string, a: Action) {
    if (this.phase === "lobby" || this.phase === "over") throw new GameError("Pas de partie en cours.");
    const me = this.p(id);
    if (a.type === "choose") {
      if (this.decision?.player !== id) throw new GameError("On n'attend pas de choix de ta part.");
    } else if (a.type !== "reveal") {
      if (this.current!.id !== id) throw new GameError("Ce n'est pas ton tour.");
      if (this.decision) throw new GameError("Il y a d'abord un choix à faire.");
    }
    if (me.ko) throw new GameError("Tu es KO.");
    if (this.waitingFor.length) throw new GameError("Partie en pause : on attend un joueur.");
    if (this.dealRemainingMs > 0) throw new GameError("Les cartes sont encore en cours de distribution.");

    if (a.type === "reveal") return this.interrupt(me);
    this.crediting(() => {
      this.dispatch(me, a);
      this.pump();
    });
  }

  /** Révélation volontaire : elle passe devant l'action en cours, qui reprend ensuite où elle en était. */
  private interrupt(me: Player) {
    const chooser = this.decision?.clock && this.decision.player;
    const shownAt = chooser ? this.screenBusyUntil(chooser) : 0;
    this.crediting(() => this.reveal(me, true));
    // Celui qui doit choisir hors de son tour a aussi la révélation à lire.
    if (chooser) this.decision!.clock!.deadline += this.screenBusyUntil(chooser) - shownAt;
  }

  /** Les actions sont bloquées pendant les annonces : ce temps de lecture n'est pas pris sur le chrono. */
  private crediting(run: () => void) {
    const turn = this.current!.stats.turns;
    const current = this.current!.id;
    const clock = this.decision?.clock;
    // Ce que le choix en cours a déjà pris est rendu tout de suite, avant de décaler son point de départ.
    if (clock && clock.since < this.now()) {
      this.shiftTurn(this.now() - clock.since);
      clock.since = this.now();
    }
    const shownAt = this.screenBusyUntil(current);
    run();
    if (this.current?.id === current && this.current.stats.turns === turn) {
      this.shiftTurn(this.screenBusyUntil(current) - shownAt, this.decision?.clock === clock ? clock : undefined);
    }
  }

  /** Avance tant que personne n'a de choix à faire. */
  private pump() {
    this.agenda.run(() => !!this.decision || this.phase === "over");
    // Si le joueur actif s'est mis KO tout seul, on passe au suivant.
    if (!this.decision && this.agenda.empty && this.phase !== "over" && this.current?.ko) this.endTurn();
  }

  private settleDecision(option: string | null) {
    const d = this.decision!;
    this.decision = null;
    // Le temps pris par un autre n'est pas compté au joueur actif.
    if (d.clock && this.turnDeadline !== null) this.turnDeadline += Math.max(0, this.now() - d.clock.since);
    d.resolve(option);
    this.pump();
  }

  /** Le joueur actif ne finira pas son tour (temps écoulé, absent, bot coincé) : on renonce à ses choix. */
  private abandonTurn() {
    const turn = () => `${this.current?.id}/${this.current?.stats.turns}`;
    const before = turn();
    while (this.decision) this.settleDecision(null);
    if (this.phase !== "over" && turn() === before) this.endTurn();
  }

  private dispatch(me: Player, a: Exclude<Action, { type: "reveal" }>) {
    switch (a.type) {
      case "designate": {
        if (!this.designation(me)?.targets.includes(a.target)) throw new GameError("Cible invalide.");
        return this.designate(me, this.p(a.target));
      }
      case "power": return this.usePower(me, a.power, a.target);
      case "drink": return this.drink(me, a.card);
      case "roll": this.need("move"); this.betFirst(me); return this.roll(me);
      case "chooseRoom": {
        this.need("chooseRoom");
        if (a.room === me.room || !this.config.rooms.some((r) => r.id === a.room))
          throw new GameError("Pièce invalide.");
        return this.moveTo(me, a.room);
      }
      case "useRoom": this.need("room"); return this.useRoom(me, a.mode, a.target);
      case "skipRoom": this.need("room"); this.phase = "attack"; return;
      case "choose": {
        if (!this.decision!.options.some((o) => o.id === a.option)) throw new GameError("Choix invalide.");
        return this.settleDecision(a.option);
      }
      case "attack": this.need("attack"); return this.attack(me, a.target);
      case "endTurn":
        if (this.phase !== "attack" && this.phase !== "room")
          throw new GameError("Tu ne peux pas finir ton tour maintenant.");
        return this.endTurn();
    }
  }

  private need(phase: Phase) {
    if (this.phase !== phase) throw new GameError("Action impossible à ce moment du tour.");
  }

  private roll(me: Player) {
    let d6: number, d4: number, sum: number;
    let guard = 0;
    do {
      d6 = this.d(6); d4 = this.d(4); sum = moveTotal(d6, d4);
      const r = this.config.rooms.find((x) => x.dice.includes(sum));
      if (sum === 7 || !r || r.id !== me.room) break;
    } while (++guard < 50);
    this.lastRoll = { d6, d4 };
    this.emit({ kind: "roll", player: me.id, d6, d4 });
    if (sum === 7) {
      me.stats.sevens++;
      if (this.mods(me).randomOnSeven) {
        const options = this.config.rooms.filter((r) => r.id !== me.room);
        const r = options[Math.floor(this.rng() * options.length)];
        this.say(this.t("logSevenLost", { name: this.label(me) }));
        return this.moveTo(me, r.id);
      }
      this.say(this.t("logSevenChoose", { name: this.label(me) }));
      this.phase = "chooseRoom";
      return;
    }
    const room = this.config.rooms.find((x) => x.dice.includes(sum))!;
    this.moveTo(me, room.id, sum);
  }

  private moveTo(me: Player, room: string, sum?: number) {
    if (me.room !== room) me.stats.moves++;
    me.room = room;
    this.emit({ kind: "move", player: me.id, room });
    this.say(this.t(sum ? "logMove" : "logMoveNoRoll", { name: this.label(me), sum: sum ?? "", room: this.roomName(room) }), undefined, true, true);
    this.phase = "room";
  }

  private useRoom(me: Player, mode?: "hurt" | "heal", target?: string) {
    const room = this.config.rooms.find((r) => r.id === me.room)!;
    const eff = room.effect;
    if (eff.type === "heal") {
      this.heal(me, eff.amount);
      this.say(this.t("logRoomHeal", { name: this.label(me), room: room.name, amount: eff.amount }));
      this.phase = "attack";
    } else if (eff.type === "hurtOrHeal") {
      if (mode === "heal") {
        this.heal(me, eff.heal);
        this.say(this.t("logRoomHeal", { name: this.label(me), room: room.name, amount: eff.heal }));
      } else {
        const t = this.p(target ?? "");
        if (t.ko) throw new GameError("Cible invalide.");
        this.say(this.t("logRoomHurt", { name: this.label(me), target: this.label(t), room: room.name, amount: eff.damage }));
        this.phase = "attack";
        if (t !== me) this.deed({ by: me.id, on: t.id, act: "hurt" });
        this.damage(t, eff.damage, me);
        return;
      }
      this.phase = "attack";
    } else {
      this.phase = "attack";
      this.draw(me, eff.deck);
    }
  }

  private popCard(deckId: string): Card | undefined {
    if (!this.decks[deckId].length) {
      this.decks[deckId] = this.shuffle(this.discards[deckId]);
      this.discards[deckId] = [];
    }
    return this.decks[deckId].pop();
  }

  private discard(card: Card) {
    this.discards[card.deck].push(card);
  }

  private deckName(id: string) {
    return this.config.decks.find((d) => d.id === id)?.name ?? id;
  }

  private cardView({ deck, id, name, text }: Card): CardView {
    return { deck, id, name, text };
  }

  private keepable(deckId: string) {
    return !!this.config.decks.find((d) => d.id === deckId)?.keepable;
  }

  /** Montre la carte à l'écran : à toute la table, ou au seul piocheur (les autres ne voient que son dos). */
  private showDraw(holder: Player, card: Card, hidden: boolean) {
    const ev = { kind: "draw" as const, player: holder.id, deck: card.deck };
    if (!hidden) return this.emit({ ...ev, card: this.cardView(card) });
    this.emit({ ...ev, card: this.cardView(card) }, [holder.id]);
    this.emit({ ...ev, card: null }, undefined, [holder.id]);
  }

  /** Une carte scellée, telle que la voit son porteur : sa pioche et rien d'autre. */
  private sealedView({ deck }: Card): CardView {
    return { deck, id: "", name: this.deckName(deck), text: this.t("sealedCard") };
  }

  /** `holder` pioche : la carte est montrée, puis les réactions et la carte elle-même. */
  private draw(holder: Player, deckId: string, extra?: DrawExtra) {
    const power = extra ? undefined : this.powers(holder).find((p) => p.when === "drawing" && (!p.deck || p.deck === deckId));
    const look = power?.when === "drawing" ? amountFor(power.look, this.players.length) : 1;
    const cards: Card[] = [];
    // Les cartes mises de côté ne reviennent pas par la défausse pendant qu'on regarde.
    while (cards.length < Math.max(1, look)) {
      const card = this.popCard(deckId);
      if (!card) break;
      cards.push(card);
    }
    if (!cards.length) return void this.say(this.t("logEmptyDeck", { deck: this.deckName(deckId) }));
    if (cards.length === 1 || power?.when !== "drawing") return this.deliver(holder, cards[0], extra);
    this.say(this.t("logPicked", { name: this.label(holder), count: cards.length }));
    this.chooseCard(holder, cards, "card", (card, rest) => {
      const done = () => this.deliver(holder, card);
      if (power.rest === "discard") {
        rest.forEach((c) => this.discard(c));
        return done();
      }
      // On replace du dessous vers le dessus : la dernière posée sera la prochaine piochée.
      const back = (first: Card, others: Card[]) => {
        this.decks[deckId].push(...others, first);
        done();
      };
      if (rest.length < 2) return back(rest[0], []);
      this.chooseCard(holder, rest, "top", back);
    });
  }

  /** `holder` retient une des cartes ; sans réponse, la première. */
  private chooseCard(holder: Player, cards: Card[], ask: "card" | "top", then: (card: Card, rest: Card[]) => void) {
    this.ask({
      player: holder.id, card: null, power: null, helps: false, question: ask === "card" ? "chooseCard" : "chooseTop",
      options: cards.map((c, i) => ({ id: String(i), kind: "card", card: this.cardView(c) })),
      resolve: (id) => {
        const i = id ? Number(id) : 0;
        then(cards[i], cards.filter((_, k) => k !== i));
      },
    });
  }

  private deliver(holder: Player, card: Card, extra?: DrawExtra) {
    const deck = this.deckName(card.deck);
    holder.stats.cardsDrawn++;
    // Une carte qu'on peut garder reste cachée aux autres tant qu'elle n'est pas jouée.
    const keepable = !extra?.offer && this.keepable(card.deck);
    const hidden = !!card.config.secret || keepable;
    this.showDraw(holder, card, hidden);
    if (hidden) {
      this.say(this.t("logDrawSecret", { name: this.label(holder), deck }));
      this.say(this.t("logYourCard", { deck, card: card.name, text: card.text }), [holder.id], false);
    } else {
      this.say(this.t("logDraw", { name: this.label(holder), card: card.name, text: card.text }), undefined, false);
    }
    const live: LiveCard = { card, gone: false, seen: new Set(extra?.seen), echo: extra?.echo };
    if (extra?.offer) this.offerCard(holder, live);
    else this.receiveCard(holder, live, keepable);
  }

  /** Après les réactions à la pioche : la jouer tout de suite, ou la garder. */
  private offerKeep(holder: Player, live: LiveCard) {
    this.ask({
      player: holder.id, card: live.card, power: null, helps: false, question: "chooseKeepCard",
      options: [{ id: "use", kind: "use" }, { id: "keep", kind: "keep" }],
      resolve: (id) => {
        if (id !== "keep") {
          const { name, text } = live.card;
          this.say(this.t("logPlayDrawn", { name: this.label(holder), card: name, text }));
          return this.playCard(holder, live.card, live.echo);
        }
        holder.kept.push(live.card);
        this.say(this.t("logKept", { name: this.label(holder), deck: this.deckName(live.card.deck) }));
      },
    });
  }

  private canDrink(me: Player) {
    return this.current?.id === me.id && !me.ko && !this.decision && me.kept.length > 0 &&
      (this.phase === "move" || this.phase === "room" || this.phase === "attack");
  }

  private drink(me: Player, index: number) {
    if (!this.canDrink(me) || !me.kept[index]) throw new GameError("Tu ne peux pas jouer cette carte maintenant.");
    const [card] = me.kept.splice(index, 1);
    card.sealed = false;
    this.say(this.t("logDrinkKept", { name: this.label(me), card: card.name }));
    // Les réactions à la pioche ont déjà eu lieu quand elle a été piochée.
    this.playCard(me, card);
  }

  /** La carte arrive chez `holder` : ses pouvoirs de pioche, ceux de ses voisins, puis son effet. */
  private receiveCard(holder: Player, live: LiveCard, keepable = false) {
    const { config, deck } = live.card;
    const fits = (p: Extract<TriggeredPower, { when: "draw" }>) =>
      (!p.deck || p.deck === deck) && (!p.tag || !!config.tags?.includes(p.tag)) && !live.seen.has(p);
    // Une carte que seul le piocheur voit (secrète ou gardable) : les voisins ne peuvent pas y réagir.
    const reactions = this.reactions("draw", holder, (power) =>
      ((config.secret || keepable) && power.whose === "roomOthers") || !fits(power) ? null : { drawer: holder, card: live, power, echo: live.echo });
    this.agenda.next(...reactions, () => {
      if (live.gone) return;
      if (holder.ko) this.discard(live.card);
      else if (keepable) this.offerKeep(holder, live);
      else this.playCard(holder, live.card, live.echo);
    });
  }

  private playCard(holder: Player, card: Card, echo?: boolean) {
    const { config } = card;
    if (config.item) {
      holder.played.push(card);
      this.giveItem(holder, card);
      this.say(this.t("logKeepItem", { name: this.label(holder), card: card.name }));
      return;
    }
    if (!config.target) return this.resolveCard(holder, card, undefined, echo);
    const targets = this.targets(holder, config.target);
    if (!targets.length) {
      this.say(this.t("logNoTarget"));
      return this.discard(card);
    }
    this.ask({
      player: holder.id, card, power: null, helps: helpsTarget(config.do),
      options: targets.map((id) => ({ id, kind: "player", player: id })),
      resolve: (id) => (id ? this.resolveCard(holder, card, this.p(id), echo) : this.discard(card)),
    });
  }

  private resolveCard(holder: Player, card: Card, target?: Player, echo?: boolean) {
    const { config } = card;
    this.discard(card);
    // Celui qui subit la carte : le destinataire d'une carte secrète, sinon le piocheur.
    ((config.secret && target) || holder).played.push(card);
    if (config.secret && target) {
      holder.given.push(card);
      this.say(this.t("logSecretSent", { name: this.label(holder), deck: this.deckName(card.deck), target: this.label(target) }));
      this.say(this.t("logSecretReceived", { name: this.label(holder), card: card.name, text: card.text }), [target.id]);
    }
    // Une carte secrète ne montre que son destinataire : ses effets ne sont pas devinables par la table.
    if (!config.secret) this.intent(holder, target, config.do!);
    const go = (claim?: CampKind) => this.run(config.do!, {
      self: holder, target, fromCard: true, secret: config.secret, source: card.name, echo,
      claim: claim && target ? { player: target, camp: claim } : undefined,
    });
    // Si quelqu'un à la table peut mentir, tout destinataire confirme : une hésitation ne trahit personne.
    // Toutes les cartes secrètes, même celles qui ne jugent pas : une carte sans question se reconnaîtrait.
    const judged = config.secret && target;
    if (!judged || !this.players.some((p) => this.allPowers(p).some((x) => x.when === "passive" && x.mods.chooseCamp))) return go();
    // À la suite : une carte donnée à plusieurs ne pose qu'une question à la fois.
    this.agenda.next(() => this.confirmJudged(card, target, go));
  }

  private confirmJudged(card: Card, target: Player, go: (claim: CampKind) => void) {
    const liar = this.mods(target).chooseCamp && allEffects(card.config.do).some((e) => e.type === "ifCamp");
    this.ask({
      player: target.id, card, power: null, helps: false, question: liar ? "chooseCardCamp" : undefined,
      options: liar
        ? (["hero", "villain", "neutral"] as const).map((camp) => ({ id: camp, kind: "camp", camp }))
        : [{ id: "ok", kind: "ok" }],
      resolve: (id) => {
        const claim = liar && id ? (id as CampKind) : target.camp!;
        if (claim !== target.camp) target.lies++;
        go(claim);
      },
    });
  }

  /** Une carte piochée en plus : la donner à quelqu'un, ou la détruire. */
  private offerCard(owner: Player, live: LiveCard) {
    const others = this.alive().filter((x) => x !== owner).map((x) => x.id);
    const destroy = () => {
      this.discard(live.card);
      this.sayDestroyed(live.card);
    };
    const { item, do: effects } = live.card.config;
    this.ask({
      player: owner.id, card: live.card, power: null,
      helps: !!item || !!effects?.every((e) => e.type === "heal"),
      options: [...others.map((id) => ({ id, kind: "player" as const, player: id })), { id: "destroy", kind: "destroy" }],
      resolve: (id) => {
        if (!id || id === "destroy") return destroy();
        owner.given.push(live.card);
        this.receiveCard(this.p(id), live);
      },
    });
  }

  /** Attend le choix d'un joueur ; s'il ne peut plus en faire (KO, parti), il renonce tout de suite. */
  private ask(decision: Decision) {
    const player = this.p(decision.player);
    if (player.ko || player.away) return decision.resolve(null);
    this.decision = decision;
    if (player !== this.current)
      this.decision.clock = { deadline: this.reactionDeadline(player.id), since: Math.max(this.now(), this.screenBusyUntil(this.current!.id)) };
  }

  /** Le délai court une fois les annonces vues. */
  private reactionDeadline(playerId: string) {
    return Math.max(this.now(), this.screenBusyUntil(playerId)) + (this.config.reactionSeconds ?? REACTION_SECONDS) * 1000;
  }

  private sayDestroyed(card: Card) {
    this.say(card.config.secret ? this.t("logDestroyedSecret", { deck: this.deckName(card.deck) }) : this.t("logDestroyed", { card: card.name }));
  }

  private targets(me: Player, kind: TargetKind): string[] {
    const ok: Record<TargetKind, (x: Player) => boolean> = {
      other: () => true,
      anyone: () => true,
      near: (x) => !!me.room && !!x.room && Math.abs(this.wingOf(x.room) - this.wingOf(me.room)) <= 1,
      otherWithItems: (x) => x.items.length + x.kept.length > 0,
      room: (x) => !!me.room && x.room === me.room,
      roomAndSelf: (x) => x === me || (!!me.room && x.room === me.room),
      wing: (x) => !!me.room && this.wingOf(x.room) === this.wingOf(me.room),
      revealed: (x) => x.revealed,
    };
    return this.alive().filter((x) => (x !== me || kind === "roomAndSelf" || kind === "anyone") && ok[kind](x)).map((x) => x.id);
  }

  private giveItem(to: Player, it: Card) {
    to.items.push(it);
    to.stats.itemsGained++;
    // Les PV montent avec les PV max : la piste affiche « PV max − PV », recevoir un objet ne blesse pas.
    const bonus = this.itemMaxHp(it);
    to.maxHp += bonus;
    to.hp += bonus;
  }

  private itemMaxHp(it: Card) {
    return amountFor(it.config.item?.maxHp, this.players.length);
  }

  private takeItem(from: Player, idx: number) {
    const it = from.items.splice(idx, 1)[0];
    const bonus = this.itemMaxHp(it);
    if (bonus) {
      from.maxHp -= bonus;
      from.hp = Math.min(from.hp, from.maxHp);
    }
    return it;
  }

  /**
   * Prend au hasard un objet ou une carte gardée à `from`. Rend ce que la table en voit (le nom de l'objet,
   * ou seulement la pioche d'une carte), ou null s'il n'avait rien.
   */
  private steal(me: Player, from: Player): string | null {
    const count = from.items.length + from.kept.length;
    if (!count) return null;
    const i = Math.floor(this.rng() * count);
    if (i < from.items.length) {
      const it = this.takeItem(from, i);
      this.giveItem(me, it);
      return it.name;
    }
    const [card] = from.kept.splice(i - from.items.length, 1);
    card.sealed = true;
    me.kept.push(card);
    return this.deckName(card.deck);
  }

  /** Dans son aile, ou une aile voisine s'il a ce tour-ci le bras long. */
  private inReach(me: Player, t: Player) {
    if (!me.room || !t.room) return false;
    return Math.abs(this.wingOf(t.room) - this.wingOf(me.room)) <= (me.reach || this.mods(me).longReach ? 1 : 0);
  }

  private attack(me: Player, targetId: string) {
    const t = this.p(targetId);
    if (t.ko || t.id === me.id) throw new GameError("Cible invalide.");
    if (!this.inReach(me, t)) throw new GameError("Cette personne n'est pas dans ton aile.");
    if (t.shielded) throw new GameError(`${this.label(t)} est à l'abri jusqu'à son prochain tour.`);
    if (this.notArrived(t))
      throw new GameError(`${this.label(t)} n'est pas encore arrivé(e) !`);

    const bonus = this.attackBoost, factor = this.attackFactor;
    this.resetBoost();
    this.strike(me, t, bonus, factor);
    this.agenda.last(() => this.endTurn());
  }

  /** Les dés d'une attaque : on les montre, et on rend les dégâts à infliger. */
  private rollAttack(me: Player, t: Player, bonus: number, factor: number, quote?: string): number | null {
    const mm = this.mods(me);
    // Au d4 seul, le d6 compte pour zéro : l'écart entre les deux est alors le d4.
    let d6 = mm.d4Attack ? 0 : this.d(6), d4 = this.d(4);
    let base = attackBase(d6, d4);
    if (base === 0 && mm.rerollMiss) {
      this.say(this.t("logRerollMiss", { name: this.label(me) }));
      d6 = this.d(6); d4 = this.d(4); base = attackBase(d6, d4);
    }
    this.lastRoll = { d6, d4 };
    if (quote) this.say(this.t("logQuote", { name: this.label(me), quote }));
    if (base === 0 && mm.missToOne) base = 1;
    if (base === 0) {
      this.say(this.t("logMiss", { name: this.label(me), target: this.label(t), d6, d4 }), undefined, false);
      this.emit({ kind: "attack", player: me.id, target: t.id, amount: 0, d6, d4 });
      return null;
    }
    const dmg = Math.max(0, (base + mm.attackBonus + bonus) * factor - this.mods(t).defense);
    this.emit({ kind: "attack", player: me.id, target: t.id, amount: dmg, d6, d4 });
    this.say(this.t(d6 ? "logAttack" : "logAttackD4", { name: this.label(me), target: this.label(t), amount: dmg, d6, d4 }), undefined, false);
    return dmg;
  }

  /** `me` attaque `t`. `echo` : une contre-attaque, qui ne déclenche pas d'autres réactions. */
  private strike(me: Player, t: Player, bonus = 0, factor = 1, echo = false) {
    const quote = this.hiddenCharacter(me) ? undefined : this.char(me)?.quote;
    me.stats.attacks++;
    // Une contre-attaque n'est pas un choix : elle ne dit rien de ce que pense son auteur.
    if (!echo) this.deed({ by: me.id, on: t.id, act: "hurt" });
    const amount = this.rollAttack(me, t, bonus, factor, quote);
    if (amount === null) {
      me.stats.misses++;
      return;
    }
    this.hurt({ victim: t, amount, by: me, echo, attack: { reroll: () => this.rollAttack(me, t, bonus, factor) ?? 0 } });
  }

  private resetBoost() {
    this.attackFactor = 1;
    this.attackBoost = 0;
  }

  private reveal(me: Player, voluntary = false, exposed = false) {
    if (me.revealed) throw new GameError("Déjà révélé.");
    me.revealed = true;
    this.emit({ kind: "reveal", player: me.id, camp: me.camp!, ...(voluntary && { interrupt: true }) });
    this.say(this.t("logReveal", { name: this.label(me), camp: this.config.camps[me.camp!].name }), undefined, false);
    if (!this.settings.revealMode) return;
    // La carte de révélation montre déjà les traits : au journal seulement.
    for (const power of powersOf(this.char(me), me.camp))
      this.say(this.t("logTraitAwake", { name: this.label(me), trait: power.name }), undefined, false);
    // Celui qui devient intouchable en se révélant le reste jusqu'à son prochain tour ; s'il joue en
    // dernier, il passe en fin de tour de table au tour de table suivant.
    // Révélé volontairement pendant le tour d'un autre, il ne l'est qu'à partir de son prochain tour :
    // sinon il lui suffirait de se révéler pour esquiver une attaque.
    if (!this.mods(me).untargetableBeforeFirstTurn || (exposed && this.current !== me)) return;
    if (voluntary && this.current !== me) me.shieldPending = true;
    else me.lateShield = true;
  }

  // ------------------------------------------------------- pouvoirs personnels

  private spent(pl: Player, p: PowerConfig, index: number) {
    if (p.when === "passive" || p.when === "drawing" || p.uses === undefined) return false;
    const used = "per" in p && p.per === "round" ? pl.roundUses : pl.uses;
    return (used[index] ?? 0) >= amountFor(p.uses, this.players.length);
  }

  /** Les pouvoirs à bouton que le joueur actif peut utiliser maintenant, avec leurs cibles. */
  private offers(me: Player): PowerOffer[] {
    if (this.current?.id !== me.id || me.ko || this.decision) return [];
    return this.allPowers(me).flatMap((p, index) => {
      if (!this.awake(me, p)) return [];
      if (p.when !== "turn" && p.when !== "insteadOfMove" && p.when !== "insteadOfAttack") return [];
      if (p.when === "insteadOfMove" && this.phase !== "move") return [];
      if (p.when === "insteadOfAttack" && this.phase !== "attack") return [];
      // Choisir sa pièce remplace le lancer ; allonger le bras ne sert qu'avant d'attaquer.
      const does = (type: Effect["type"]) => allEffects(p.do).some((e) => e.type === type);
      if (does("chooseRoom") && this.phase !== "move") return [];
      if (me.usedThisTurn.includes(index)) return [];
      if (this.spent(me, p, index)) return [];
      const targets = p.target ? this.targets(me, p.target) : null;
      return [{ index, targets }];
    });
  }

  private usePower(me: Player, index: number, targetId?: string) {
    const offer = this.offers(me).find((o) => o.index === index);
    if (!offer) throw new GameError("Tu ne peux pas utiliser ce pouvoir maintenant.");
    if (offer.targets && !offer.targets.includes(targetId ?? "")) throw new GameError("Cible invalide.");
    const power = this.allPowers(me)[index] as ActivePower;
    if (power.when === "insteadOfMove" || allEffects(power.do).some((e) => e.type === "chooseRoom")) this.betFirst(me);
    me.usedThisTurn.push(index);
    // `pump` passe au joueur suivant si le pouvoir a mis son porteur KO.
    if (power.when !== "turn") this.agenda.last(() => me.ko || this.endTurn());
    this.fire(me, power, { target: offer.targets ? this.p(targetId!) : undefined }, "logPower");
  }

  /** Le pouvoir agit : une utilisation de plus, sa phrase, ses effets. */
  private fire(owner: Player, power: ActivePower | TriggeredPower, roles: Partial<Context>, line?: "logPower") {
    const index = this.allPowers(owner).indexOf(power);
    owner.uses[index] = (owner.uses[index] ?? 0) + 1;
    owner.roundUses[index] = (owner.roundUses[index] ?? 0) + 1;
    this.intent(owner, roles.target, power.do);
    const custom = this.powerLine(power, owner, roles.target ?? roles.attacker ?? roles.drawer ?? roles.victim);
    const text = custom ?? (line ? this.t(line, { name: this.label(owner), power: power.name }) : null);
    if (text) this.say(text);
    this.run(power.do, { ...roles, self: owner, fromCard: false, source: power.name });
  }

  /** Un pouvoir de réaction : il agit seul, ou on demande à son porteur (et la cible s'il en faut une). */
  private trigger(owner: Player, power: TriggeredPower, roles: Partial<Context> & { power?: PowerConfig }) {
    const index = this.allPowers(owner).indexOf(power);
    const live = roles.card;
    if (owner.ko || this.spent(owner, power, index) || live?.gone || live?.seen.has(power)) return;
    // Un attaquant à l'abri ne subit pas de riposte : elle n'est pas dépensée.
    if (roles.attacker?.shielded && allEffects(power.do).some((e) => e.type === "counterAttack")) return;
    if (roles.attacker?.ko && allEffects(power.do).some((e) => e.type === "counterAttack" || ("who" in e && e.who === "attacker"))) return;
    // Une réaction avant les dégâts n'a plus d'objet s'il n'en reste pas.
    if (power.when === "beforeHurt" && !(roles.hit!.amount > 0 && (!power.lethal || roles.hit!.amount >= roles.hit!.victim.hp))) return;
    const targets = power.target ? this.targets(owner, power.target) : null;
    if (targets && !targets.length) return;
    const go = (target?: Player) => {
      live?.seen.add(power);
      this.fire(owner, power, { ...roles, target }, "logPower");
    };
    const ask = power.choice === "ask";
    if (!ask && !targets) return go();
    const options: Decision["options"] = targets
      ? targets.map((id) => ({ id, kind: "player", player: id }))
      : [{ id: "yes", kind: "yes" }];
    if (ask) options.push({ id: "no", kind: "no" });
    this.ask({
      player: owner.id, card: live?.card ?? null, power: power.name, options, helps: helpsTarget(power.do),
      about: (roles.victim ?? roles.drawer ?? roles.attacker)?.id,
      resolve: (id) => {
        if (id && id !== "no") go(targets ? this.p(id) : undefined);
        else live?.seen.add(power);
      },
    });
  }

  private run(effects: Effect[], ctx: Context) {
    const world = this.world();
    this.agenda.next(...effects.map((e) => () => applyEffect(world, e, ctx)));
  }

  /** La phrase du thème pour ce pouvoir, s'il en a une. */
  private powerLine(power: PowerConfig, self: Player, other?: Player) {
    return power.log && this.t.fill(power.log, { name: this.label(self), target: other ? this.label(other) : "" });
  }

  private world(): EffectWorld<Player, LiveCard> {
    return {
      players: this.players.length,
      die: () => this.d(6),
      campOf: (pl) => pl.camp!,
      probed: (by, on, camps) => this.deed({ by: by.id, on: on.id, act: "probe", camps }, [by.id]),
      recipients: (who, ctx) => {
        const here = () => this.alive().filter((x) => ctx.self.room && x.room === ctx.self.room);
        const list =
          who === "room" ? here()
          : who === "roomOthers" ? here().filter((x) => x !== ctx.self)
          : who === "others" ? this.alive().filter((x) => x !== ctx.self)
          : who === "targetRoom" ? this.alive().filter((x) => x === ctx.target || (!!ctx.target?.room && x.room === ctx.target.room))
          : who === "wingOthers" ? this.alive().filter((x) => x !== ctx.self && ctx.self.room && x.room && this.wingOf(x.room) === this.wingOf(ctx.self.room))
          : [ctx[who]];
        return list.filter((x): x is Player => !!x && !x.ko);
      },
      say: (e, ctx, key, to, words = {}) => {
        const all: Record<string, string | number> = {
          name: this.label(to), self: this.label(ctx.self), target: this.label(to), power: ctx.source,
          roll: ctx.roll ?? "", card: ctx.card?.card.name ?? "", ...words,
        };
        if (e.log) this.say(this.t.fill(e.log, all));
        else if (key === "logSteal") this.say(this.t(key, { ...all, name: all.self }));
        else if (key === null && e.type === "pull") this.say(this.t("logPulled", { ...all, room: this.roomName(to.room) }));
        else if (key === "logNotConcerned" || key === "logShield") this.say(this.t(key, all));
        else if (key && !ctx.fromCard) this.say(this.t(key as "logPowerGain", all));
      },
      heal: (to, amount, fromCard) => {
        const before = to.hp;
        this.heal(to, amount === "full" ? to.maxHp : amount, fromCard);
        return to.hp - before;
      },
      damage: (to, amount, by, echo) => this.damage(to, amount, by, echo),
      hpOf: (pl) => pl.hp,
      attack: (by, target) => this.strike(by, target, 0, 1, true),
      setDamage: (to, damage, by, echo) => {
        const hp = Math.max(0, to.maxHp - damage);
        if (hp < to.hp) this.damage(to, to.hp - hp, to === by ? null : by, echo);
        else this.heal(to, hp - to.hp, false, true);
      },
      chooseRoom: (of) => {
        if (of === this.current) this.phase = "chooseRoom";
      },
      reach: (of) => {
        of.reach = true;
      },
      extraTurn: (of) => {
        // Un seul tour en réserve : plusieurs KO ne s'additionnent pas.
        of.extraTurns = 1;
      },
      reveal: (of, exposed) => {
        if (!of.revealed) this.reveal(of, false, exposed);
      },
      shield: (of) => {
        of.shielded = true;
      },
      isWounded: (pl) => pl.hp < pl.maxHp,
      isRevealed: (pl) => pl.revealed,
      mark: (of, name) => {
        of.marks[name] = (of.marks[name] ?? 0) + 1;
      },
      designate: (by, target) => this.designate(by, target),
      announceCamp: (by, of, lie) => {
        // Le personnage est nommé même caché : on sait qui parle, pas s'il dit vrai.
        const say = (camp: CampKind) => {
          this.deed({ by: by.id, on: of.id, act: "claim", camp });
          this.say(this.t("logAnnounce", {
            name: `${this.char(by)!.name} (${by.name})`, target: this.label(of), camp: this.config.camps[camp].name,
          }));
        };
        // Vraie ou fausse, l'annonce se confirme : une attente ne dit pas si l'on peut mentir.
        this.ask({
          player: by.id, card: null, power: null, helps: false, question: lie ? "chooseClaim" : "confirmClaim", about: of.id,
          options: lie
            ? (["hero", "villain", "neutral"] as const).map((camp) => ({ id: camp, kind: "camp", camp }))
            : [{ id: "ok", kind: "ok" }],
          resolve: (id) => say(lie && id ? (id as CampKind) : of.camp!),
        });
      },
      copyPowers: (by, of) => {
        // Ceux que la cible a dans son camp, sauf l'imitation elle-même.
        const own = this.char(by)!.powers.length;
        by.copied = powersOf(this.char(of), of.camp!)
          .filter((p) => !("do" in p) || !allEffects(p.do).some((e) => e.type === "copyPowers"))
          .map((p) => ({ ...p, camp: undefined, hidden: undefined }));
        by.uses.length = Math.min(by.uses.length, own);
        by.roundUses.length = Math.min(by.roundUses.length, own);
        this.say(this.t("logCopied", { name: this.label(by), target: this.label(of) }));
      },
      peekCamp: (by, of, quiet) => {
        by.knownCamps.add(of.id);
        if (!quiet) this.say(this.t("logSpy", { name: this.label(by), target: this.label(of) }));
        this.say(this.t("logSpyResult", { target: this.label(of), camp: this.config.camps[of.camp!].name }), [by.id]);
      },
      boostAttack: (of, factor, bonus) => {
        if (of !== this.current) return false;
        this.attackFactor *= factor;
        this.attackBoost += bonus;
        return true;
      },
      stealItem: (by, from) => this.steal(by, from),
      pull: (to, by) => {
        to.room = by.room;
        if (to.room) this.emit({ kind: "move", player: to.id, room: to.room });
      },
      queue: (effects, ctx) => this.run(effects, ctx),
      dealCard: (from, to, deckId, echo) => {
        const card = this.popCard(deckId);
        if (!card) return void this.say(this.t("logEmptyDeck", { deck: this.deckName(deckId) }));
        this.showDraw(to, card, !!card.config.secret);
        // La carte secrète est envoyée telle quelle à son destinataire.
        if (card.config.secret) return this.resolveCard(from, card, to, echo);
        this.say(this.t("logDraw", { name: this.label(to), card: card.name, text: card.text }), undefined, false);
        this.receiveCard(to, { card, gone: false, seen: new Set(), echo });
      },
      drawExtra: (ctx, offer) => {
        if (ctx.card) this.draw(ctx.self, ctx.card.card.deck, { seen: ctx.card.seen, offer, echo: ctx.echo });
      },
      discardCard: (live) => {
        if (live.gone) return;
        live.gone = true;
        this.discard(live.card);
        this.sayDestroyed(live.card);
      },
      giveCard: (live, to, by) => {
        if (live.gone) return;
        if (to !== by) by.given.push(live.card);
        live.gone = true;
        // Personne ne l'a vue si sa pioche est gardable : son destinataire la subit, on dit ce que c'est.
        const { deck, name, text } = live.card;
        if (this.keepable(deck)) this.say(this.t("logDraw", { name: this.label(to), card: name, text }), undefined, false);
        this.receiveCard(to, { card: live.card, gone: false, seen: live.seen, echo: live.echo });
      },
    };
  }

  // --------------------------------------------------------------- HP & fin

  /** `exact` : ni bonus ni malus, pour les effets qui visent un total précis. */
  private heal(pl: Player, amount: number, fromCard = false, exact = false) {
    if (pl.ko) return;
    const mods = this.mods(pl);
    if (amount > 0 && !exact) amount += mods.healBonus + (fromCard ? mods.cardHealBonus : 0);
    const before = pl.hp;
    pl.hp = Math.min(pl.maxHp, pl.hp + amount);
    if (pl.hp > before) {
      pl.stats.healed += pl.hp - before;
      pl.heals++;
      this.emit({ kind: "heal", player: pl.id, amount: pl.hp - before });
    }
  }

  private damage(pl: Player, amount: number, by: Player | null, echo = false) {
    this.hurt({ victim: pl, amount, by, echo });
  }

  /** Des dégâts arrivent : les réactions qui peuvent les changer passent d'abord. */
  private hurt(hit: Hit<Player>) {
    if (hit.victim.ko || hit.amount <= 0 || this.phase === "over") return;
    if (hit.echo) return this.applyHit(hit);
    // Les relances d'abord : les autres réactions jugent le montant définitif.
    const rerolls = this.beforeHurt(hit, true);
    const rest = () => {
      const others = hit.amount > 0 ? this.beforeHurt(hit, false) : [];
      if (!others.length) return this.applyHit(hit);
      this.agenda.next(...others, () => this.applyHit(hit));
    };
    if (!rerolls.length) return rest();
    this.agenda.next(...rerolls, rest);
  }

  private beforeHurt(hit: Hit<Player>, rerolls: boolean) {
    return this.reactions("beforeHurt", hit.victim, (power) => {
      const reroll = allEffects(power.do).some((e) => e.type === "rerollAttack");
      if (reroll !== rerolls || (reroll && !hit.attack) || (power.lethal && hit.amount < hit.victim.hp)) return null;
      return { victim: hit.victim, attacker: hit.by ?? undefined, hit, echo: true };
    });
  }

  private applyHit(hit: Hit<Player>) {
    const { victim: pl, amount, by } = hit;
    if (pl.ko || amount <= 0 || this.phase === "over") return;
    const dealt = Math.min(amount, pl.hp);
    this.emit({ kind: "damage", player: pl.id, amount: dealt });
    pl.stats.damageTaken += dealt;
    if (by && by.id !== pl.id) {
      by.stats.damageDealt += dealt;
      by.stats.biggestHit = Math.max(by.stats.biggestHit, dealt);
    }
    pl.hp -= amount;
    // Les réactions « autant » comptent ce qui a vraiment été perdu.
    hit.amount = dealt;
    if (pl.hp <= 0) this.knockOut(pl, by);
    if (!hit.echo && this.running) this.afterHit(hit);
    // Les objets agissent sur tout coup d'attaque, contre-attaques comprises.
    if (hit.attack && by && this.running) {
      this.splash(by, pl);
      this.answerHit(by, pl);
    }
  }

  private afterHit(hit: Hit<Player>) {
    const { victim, by } = hit;
    const roles = { victim, hit, echo: true };
    if (hit.attack && by) {
      this.agenda.next(
        ...this.reactions("attackHit", by, () => roles),
        ...this.reactions("attacked", victim, () => ({ ...roles, attacker: by })),
      );
    }
    this.agenda.next(...this.reactions("hurt", victim, () => roles));
  }

  /** Les éclats d'une attaque : les autres joueurs de la pièce de la cible encaissent aussi. */
  private splash(by: Player, victim: Player) {
    const amount = this.mods(by).splash;
    if (!amount || !victim.room) return;
    for (const pl of this.alive()) {
      if (pl === by || pl === victim || pl.room !== victim.room || pl.shielded || this.notArrived(pl)) continue;
      this.say(this.t("logSplash", { name: this.label(pl), amount }));
      this.damage(pl, amount, by);
    }
  }

  /** Ce que les objets rendent d'une attaque qui touche : des PV à l'attaquant, des dégâts en retour. */
  private answerHit(by: Player, victim: Player) {
    const leech = this.mods(by).leech;
    if (leech && !by.ko) this.heal(by, leech);
    const thorns = victim.ko ? 0 : this.mods(victim).thorns;
    if (!thorns || by.ko || this.phase === "over") return;
    this.say(this.t("logThorns", { name: this.label(by), amount: thorns }));
    this.damage(by, thorns, victim);
  }

  /**
   * Les réactions `when` de ceux que `about` concerne : lui-même, ou les autres qui surveillent leur pièce
   * (`roomOthers`) ou la table (`others`). `roles` rend null pour une réaction qui ne s'applique pas.
   */
  private reactions<W extends When>(
    when: W,
    about: Player,
    roles: (power: Extract<TriggeredPower, { when: W }>) => Partial<Context> | null,
  ): (() => void)[] {
    // Celui que ça concerne réagit avant les autres.
    return this.alive().sort((a, b) => Number(b === about) - Number(a === about)).flatMap((owner) => {
      const near = !!about.room && owner.room === about.room;
      return this.powers(owner).flatMap((power) => {
        if (power.when !== when) return [];
        const whose = ("whose" in power && power.whose) || (when === "ko" ? "others" : "self");
        const concerned = owner === about ? whose === "self" : whose === "others" || (whose === "roomOthers" && near);
        const found = concerned ? roles(power as Extract<TriggeredPower, { when: W }>) : null;
        return found ? [() => this.trigger(owner, power as TriggeredPower, found)] : [];
      });
    });
  }

  private knockOut(pl: Player, by: Player | null) {
    pl.hp = 0;
    pl.ko = true;
    this.firstKo ??= pl.id;
    this.agenda.next(...this.reactions("ko", pl, (power) =>
      power.first && this.firstKo !== pl.id ? null : { victim: pl, echo: true }));
    // « Jamais révélé » se juge avant que le KO ne montre tout.
    pl.hidden = !pl.revealed;
    pl.revealed = true;
    this.emit({ kind: "ko", player: pl.id, camp: pl.camp! });
    this.say(this.t("logKo", { name: this.label(pl), camp: this.config.camps[pl.camp!].name }), undefined, false);
    if (by && by.id !== pl.id) by.stats.kos++;
    if (by && by.id !== pl.id && !by.ko) {
      if (this.current?.id === by.id) by.kosOnOwnTurn++;
      const n = Math.min(this.mods(by).lootCount || 1, pl.items.length + pl.kept.length);
      for (let i = 0; i < n; i++) this.say(this.t("logLoot", { name: this.label(by), card: this.steal(by, pl)! }));
    }
    this.checkWin();
  }

  private checkWin() {
    const n = this.players.length;
    const isKo = (cond: CampCondition) => this.players.filter((x) => matchesCamp(x.camp!, cond)).map((x) => x.ko);
    // Si les deux camps remplissent une condition en même temps, les héros l'emportent.
    const camp = (["hero", "villain"] as const).find((k) => campWins(this.config.camps[k].win ?? [], isKo, n));
    if (!camp) return;

    const campWinners = this.players.filter((x) => x.camp === camp).map((x) => x.id);
    const winners = [...campWinners];
    // Ceux à qui un neutre prend la place.
    const replaced = new Set<string>();
    for (const pl of this.players.filter((x) => x.camp === "neutral")) {
      const goal = this.config.objectives.find((o) => o.id === pl.objectiveId);
      if (!goal?.all.every((c) => meets(c, this.facts(pl, campWinners), n))) continue;
      winners.push(pl.id);
      if (pl.picked && allConditions(goal.all).some((c) => c.type === "pickedWins" && c.instead)) replaced.add(pl.picked);
    }
    this.phase = "over";
    this.agenda.clear();
    this.decision = null;
    this.winners = winners.filter((id) => !replaced.has(id));
    this.stats = this.computeStats();
    this.emit({ kind: "win", camp, winners: this.winners });
    this.winText = this.t("logWin", { camp: this.config.camps[camp].name });
    for (const pl of this.players) pl.revealed = true;
    this.say(`${this.winText} ${this.t("logWinners", { names: this.winners.map((id) => this.label(this.p(id))).join(", ") })}`);
  }

  private designate(by: Player, target: Player) {
    by.picked = target.id;
    this.say(this.t("logDesignated", { target: this.label(target) }), [by.id]);
  }

  /** La mise se fait en début de partie : pas de déplacement tant qu'elle n'est pas faite. */
  private betFirst(me: Player) {
    if (this.designation(me)?.targets.length) throw new GameError(this.t("designateFirst"));
  }

  /** La mise secrète de ce joueur : offerte à son tour tant que son objectif en attend une et qu'il n'en a pas. */
  private designation(me: Player): GameView["designation"] {
    const goal = this.config.objectives.find((o) => o.id === me.objectiveId);
    if (!goal || !allConditions(goal.all).some((c) => c.type === "pickedWins" || c.type === "pickedKo")) return null;
    const open = !me.picked && !me.ko && this.running && this.current === me && !this.decision;
    return { picked: me.picked, targets: open ? this.alive().filter((x) => x !== me).map((x) => x.id) : [] };
  }

  /** Ce que les objectifs peuvent savoir d'un joueur. */
  private facts(pl: Player, campWinners: string[]) {
    const cards = (list: Card[], { decks, tag }: CardFilter) =>
      list.filter((c) => (!decks || decks.includes(c.deck)) && (!tag || c.config.tags?.includes(tag))).length;
    const counts: Record<Counter, (filter: CardFilter) => number> = {
      items: () => pl.items.length,
      kos: () => pl.stats.kos,
      kosOnOwnTurn: () => pl.kosOnOwnTurn,
      cardsPlayed: (filter) => cards(pl.played, filter),
      cardsGiven: (filter) => cards(pl.given, filter),
      marks: ({ mark }) => pl.marks[mark ?? ""] ?? 0,
      kept: (filter) => cards(pl.kept, filter),
      lies: () => pl.lies,
      heals: () => pl.heals,
    };
    const picked = this.players.find((x) => x.id === pl.picked);
    return {
      alive: !pl.ko,
      firstKo: this.firstKo === pl.id,
      hidden: pl.ko ? !!pl.hidden : !pl.revealed,
      hp: pl.hp,
      picked: picked ? { won: campWinners.includes(picked.id), ko: picked.ko } : null,
      count: (what: Counter, filter: CardFilter) => counts[what](filter),
    };
  }

  private goalMet(pl: Player): boolean[] | null {
    const goal = this.config.objectives.find((o) => o.id === pl.objectiveId);
    if (!goal || this.phase === "lobby") return null;
    const facts = this.facts(pl, []);
    return goal.all.map((c) => meets(c, facts, this.players.length));
  }

  private computeStats(): GameStats {
    const players = Object.fromEntries(this.players.map((pl) => [pl.id, { ...pl.stats }]));
    const awards: Award[] = [];
    for (const [id, key] of AWARDS) {
      const value = Math.max(0, ...this.players.map((pl) => pl.stats[key]));
      if (value <= 0) continue;
      awards.push({ id, value, players: this.players.filter((pl) => pl.stats[key] === value).map((pl) => pl.id) });
    }
    return {
      durationMs: this.now() - this.startedAt,
      turns: this.players.reduce((n, pl) => n + pl.stats.turns, 0),
      players,
      awards,
    };
  }

  private endTurn() {
    if (this.phase === "over") return;
    const me = this.current!;
    me.hasPlayed = true;
    me.usedThisTurn = [];
    me.reach = false;
    this.resetBoost();
    this.agenda.clear();
    this.decision = null;
    const n = this.order.length;
    let wrapped = false;
    // Un tour en plus : le même joueur recommence.
    const again = me.extraTurns > 0 && !me.ko && !(me.away && !me.connected);
    if (again) me.extraTurns--;
    for (let k = 1; !again && k <= n; k++) {
      const idx = (this.currentIdx + k) % n;
      if (idx <= this.currentIdx) wrapped = true;
      const next = this.p(this.order[idx]);
      // Tour passé (absent) : il compte comme joué, et le retardataire est considéré comme arrivé.
      if (next.away && !next.connected) next.hasPlayed = true, next.lateShield = false;
      if (!next.ko && !(next.away && !next.connected)) {
        this.currentIdx = idx;
        break;
      }
    }
    // Nouveau tour de table : un retardataire révélé entre-temps passe en dernier. Fait seulement ici
    // pour que personne ne saute ni ne rejoue de tour pendant le tour de table en cours.
    if (wrapped) {
      const nextId = this.order[this.currentIdx];
      this.order = this.lateLast(this.order);
      this.currentIdx = this.order.indexOf(nextId);
    }
    // Le retardataire révélé est « arrivé » dès que son tour suivant commence.
    this.current!.lateShield = !!this.current!.shieldPending;
    this.current!.shieldPending = false;
    this.current!.shielded = false;
    // Nouveau tour de ce joueur : ses réactions « par tour de table » sont de nouveau disponibles.
    this.current!.roundUses = [];
    this.phase = "move";
    this.lastRoll = null;
    this.current!.stats.turns++;
    this.emit({ kind: "turn", player: this.current!.id });
    this.startTurnClock();
    this.say(this.t("logTurn", { name: this.label(this.current!) }), undefined, false);
    const regen = this.mods(this.current!).regen;
    if (regen) this.heal(this.current!, regen);
  }

  // ------------------------------------------------------------------- vues

  view(forId: string): GameView {
    const me = this.players.find((x) => x.id === forId);
    const over = this.phase === "over";
    // Personnage caché : ni son nom ni ses PV (qui le trahiraient), seulement les dégâts encaissés.
    const hidden = (pl: Player) => pl.id !== forId && this.hiddenCharacter(pl);
    const players: PlayerView[] = this.players.map((pl) => ({
      id: pl.id, name: pl.name, characterId: hidden(pl) ? null : pl.characterId, pawnId: pl.pawnId, connected: pl.connected, bot: pl.bot,
      isHost: pl.id === this.hostId, hp: hidden(pl) ? null : pl.hp, maxHp: hidden(pl) ? null : pl.maxHp,
      damage: pl.maxHp - pl.hp, room: pl.room, ko: pl.ko, kept: pl.kept.map((c) => c.deck),
      revealed: pl.revealed,
      camp: pl.revealed || pl.id === forId || over || me?.knownCamps.has(pl.id) ? pl.camp : null,
      objectiveId: pl.revealed || pl.id === forId || over ? pl.objectiveId : null,
      items: pl.items.map((it) => this.cardView(it)),
      hasPlayed: pl.hasPlayed, away: pl.away,
      notArrived: this.notArrived(pl),
      shielded: !!pl.shielded && !pl.ko,
    }));
    const cur = this.current;
    const d = this.decision;
    return {
      code: this.code,
      config: this.config,
      phase: this.phase,
      you: forId,
      spectator: !me,
      spectators: this.spectators.filter((x) => x.connected).map((x) => x.name),
      players,
      order: this.order,
      current: cur?.id ?? null,
      wings: this.wings,
      lastRoll: this.lastRoll,
      decision: d?.player === forId
        ? { card: d.card ? this.cardView(d.card) : null, power: d.power, options: d.options, helps: d.helps, about: d.about, question: d.question }
        : null,
      deciding: d?.player ?? null,
      decisionRemainingMs: d?.clock ? Math.max(0, d.clock.deadline - this.now()) : null,
      attackFactor: this.attackFactor,
      attackBonus: this.attackBoost,
      offers: me ? this.offers(me) : [],
      myPowers: me ? this.allPowers(me) : [],
      kept: me ? me.kept.map((c) => (c.sealed ? this.sealedView(c) : this.cardView(c))) : [],
      canDrink: !!me && this.canDrink(me),
      attackable: me && this.running
        ? this.alive().filter((x) => x !== me && this.inReach(me, x) && !this.notArrived(x) && !x.shielded).map((x) => x.id)
        : [],
      designation: me ? this.designation(me) : null,
      spent: me ? this.allPowers(me).flatMap((p, i) =>
        // Un pouvoir à zéro utilisation à cette table n'a pas « déjà servi ».
        (this.spent(me, p, i) && (me.uses[i] ?? 0) > 0 ? [i] : [])) : [],
      winners: this.winners,
      winText: this.winText,
      stats: this.phase === "over" ? this.stats : null,
      settings: this.settings,
      turnRemainingMs: this.turnRemainingMs,
      dealRemainingMs: this.dealRemainingMs || null,
      skipped: [...this.skipped],
      events: this.events
        .filter((e) => (!e.to || e.to.includes(forId)) && !e.except?.includes(forId))
        .map(({ to, except, ...e }) => e as GameEvent),
      log: this.log
        .filter((l) => !l.to || l.to.includes(forId))
        .slice(-80)
        .map(({ t, text, to }) => ({ t, text, private: !!to })),
      waitingFor: this.waitingFor,
      deeds: this.deeds.filter((d) => !d.to || d.to.includes(forId)).map(({ to, ...d }) => d as Deed),
      goalMet: me ? this.goalMet(me) : null,
      deckCounts: Object.fromEntries(Object.entries(this.decks).map(([k, v]) => [k, v.length])),
    };
  }
}
