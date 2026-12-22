import type {
  Action, Award, AwardId, CampCondition, GameEvent, CampKind, CardConfig, CardView, CharacterConfig, GameConfig,
  GameSettings, GameStats, GameView, LogEntry, Phase, PlayerStats, PlayerView,
} from "../shared/types";
import { DEAL_MS, DEFAULT_DISTRIBUTION, DEFAULT_VILLAIN_KO_GOAL, MAX_PLAYERS, MIN_PLAYERS, TURN_SECONDS_OPTIONS } from "../shared/config";
import { makeT } from "../shared/texts";
import { amountFor, combineMods, type ActivePower, type PowerConfig, type PowerOffer, type ResolvedMods } from "../shared/powers";
import { runEffects, type EffectWorld, type Roles } from "./effects";
import { DEAL_SEQ, hasOk, paceOf } from "../shared/pace";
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
  effect: CardConfig["effect"];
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
  camp: CampKind | null;
  objectiveId: string | null;
  items: Card[];
  campPowerUsed: boolean;
  hasPlayed: boolean;
  /**
   * Mode révélation : le retardataire qui se révèle « arrive en retard » et ne peut pas être attaqué
   * avant son prochain tour (sinon son trait ne servirait jamais, puisqu'on se révèle pendant son tour).
   */
  lateShield: boolean;
  /** Déconnecté et mis de côté par l'hôte : ses tours sont passés. */
  away: boolean;
  koOnOwnTurn: boolean;
  /** Utilisations de chaque pouvoir personnel (même ordre que la liste du personnage). */
  uses: number[];
  /** Pouvoirs à bouton déjà utilisés pendant ce tour : une fois par tour chacun. */
  usedThisTurn: number[];
  knownCamps: Set<string>;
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
  pendingCard: Card | null = null;
  doubleAttack = false;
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
  private say(text: string, to?: string[], announce = true) {
    this.log.push({ t: Date.now(), text, to });
    if (this.log.length > 300) this.log.shift();
    if (announce && this.phase !== "lobby" && this.phase !== "over") this.emit({ kind: "say", text }, to);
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
    const before = this.turnStartsAt();
    if (seq === DEAL_SEQ) this.dealUntil = this.now();
    else {
      this.skipped.push(seq);
      if (this.skipped.length > 50) this.skipped.shift();
      for (const s of this.screens.values()) s.skip(seq, this.now());
    }
    // Le temps de lecture économisé avait été ajouté au chrono : on le reprend.
    if (this.turnDeadline !== null) this.turnDeadline -= before - this.turnStartsAt();
  }

  /** Instant à partir duquel le joueur actif peut agir : cartes distribuées et annonces lues. */
  private turnStartsAt() {
    return Math.max(this.now(), this.dealUntil, this.screenBusyUntil(this.current?.id));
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
      screen.push(event.seq, paceOf(event, viewer), this.now());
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

  /** Pouvoirs actifs du joueur. En mode révélation, ils dorment tant qu'il ne s'est pas révélé. */
  private powers(pl: Player): PowerConfig[] {
    if (this.settings.revealMode && !pl.revealed) return [];
    return this.char(pl)?.powers ?? [];
  }

  /** Mode révélation : le personnage reste secret tant que le joueur ne s'est pas révélé (ou n'est pas KO). */
  private hiddenCharacter(pl: Player) {
    return this.settings.revealMode && !pl.revealed && this.phase !== "over";
  }

  /** Retardataire pas encore arrivé : il ne peut pas être attaqué. */
  private notArrived(pl: Player) {
    return this.mods(pl).untargetableBeforeFirstTurn && (!pl.hasPlayed || pl.lateShield);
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
    const items = pl.items.flatMap((it) => (it.effect.type === "item" ? [it.effect.mods] : []));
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
      revealed: false, camp: null, objectiveId: null, items: [], campPowerUsed: false,
      hasPlayed: false, lateShield: false, away: false, koOnOwnTurn: false, uses: [], usedThisTurn: [], knownCamps: new Set(),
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
      this.pendingCard && this.discards[this.pendingCard.deck].push(this.pendingCard);
      this.pendingCard = null;
      this.endTurn();
    }
  }

  /** Passe le tour d'un bot coincé (aucune action possible). Renvoie vrai si le tour a été passé. */
  skipTurn(id: string): boolean {
    const cur = this.current;
    if (!cur || cur.id !== id || !cur.bot || this.waitingFor.length || this.dealRemainingMs > 0) return false;
    this.pendingCard && this.discards[this.pendingCard.deck].push(this.pendingCard);
    this.pendingCard = null;
    this.endTurn();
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
    const objectives = this.shuffle(this.config.objectives);
    let oi = 0;
    this.players.forEach((pl, i) => {
      const c = this.char(pl)!;
      pl.camp = dealt[i];
      pl.hp = pl.maxHp = c.hp;
      pl.stats = emptyStats();
      if (pl.camp === "neutral") pl.objectiveId = objectives[oi++ % objectives.length].id;
    });

    const rooms = this.shuffle(this.config.rooms.map((r) => r.id));
    this.wings = [rooms.slice(0, 2), rooms.slice(2, 4), rooms.slice(4, 6)];

    for (const deck of this.config.decks) {
      const cards: Card[] = [];
      for (const c of deck.cards)
        for (let k = 0; k < (c.copies ?? 1); k++)
          cards.push({ deck: deck.id, id: c.id, name: c.name, text: c.text, effect: c.effect });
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
    return Math.max(0, this.pausedLeft ?? this.turnDeadline - this.now());
  }

  /**
   * Appelé régulièrement par le serveur. Gèle le chrono pendant une pause et passe le tour
   * quand le temps est écoulé. Renvoie vrai si l'état a changé.
   */
  tick(): boolean {
    if (!this.running || this.turnDeadline === null) return false;
    const now = this.now();
    if (this.waitingFor.length) {
      if (this.pausedLeft === null) this.pausedLeft = Math.max(0, this.turnDeadline - now);
      return false;
    }
    if (this.pausedLeft !== null) {
      // Après une pause, on laisse au moins 10 s pour se remettre dans le bain.
      this.turnDeadline = now + Math.max(this.pausedLeft, 10_000);
      this.pausedLeft = null;
      return true;
    }
    if (now < this.turnDeadline) return false;
    const me = this.current!;
    this.say(this.t("logTimeout", { name: this.label(me) }));
    this.endTurn();
    return true;
  }

  // ----------------------------------------------------------------- actions

  act(id: string, a: Action) {
    if (this.phase === "lobby" || this.phase === "over") throw new GameError("Pas de partie en cours.");
    const me = this.p(id);
    if (this.current!.id !== id) throw new GameError("Ce n'est pas ton tour.");
    if (me.ko) throw new GameError("Tu es KO.");
    if (this.waitingFor.length) throw new GameError("Partie en pause : on attend un joueur.");
    if (this.dealRemainingMs > 0) throw new GameError("Les cartes sont encore en cours de distribution.");

    const turn = me.stats.turns;
    const shownAt = this.screenBusyUntil(id);
    this.dispatch(me, a);
    // Les actions sont bloquées pendant les annonces : ce temps de lecture n'est pas pris sur le chrono.
    if (this.turnDeadline !== null && this.current?.id === id && me.stats.turns === turn) {
      this.turnDeadline += this.screenBusyUntil(id) - shownAt;
    }
    // Si le joueur actif s'est mis KO tout seul, on passe au suivant.
    if ((this.phase as Phase) !== "over" && this.current?.ko) this.endTurn();
  }

  private dispatch(me: Player, a: Action) {
    switch (a.type) {
      case "reveal": return this.reveal(me);
      case "campPower": this.notWhileTargeting(); return this.campPower(me, a.target);
      case "power": this.notWhileTargeting(); return this.usePower(me, a.power, a.target);
      case "roll": this.need("move"); return this.roll(me);
      case "chooseRoom": {
        this.need("chooseRoom");
        if (a.room === me.room || !this.config.rooms.some((r) => r.id === a.room))
          throw new GameError("Pièce invalide.");
        return this.moveTo(me, a.room);
      }
      case "useRoom": this.need("room"); return this.useRoom(me, a.mode, a.target);
      case "skipRoom": this.need("room"); this.phase = "attack"; return;
      case "cardTarget": this.need("cardTarget"); return this.resolveTargeted(me, a.target);
      case "attack": this.need("attack"); return this.attack(me, a.target);
      case "endTurn":
        if (this.phase !== "attack" && this.phase !== "room")
          throw new GameError("Tu ne peux pas finir ton tour maintenant.");
        return this.endTurn();
    }
  }

  private notWhileTargeting() {
    if (this.phase === "cardTarget") throw new GameError("Choisis d'abord la cible de ta carte.");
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
    this.say(this.t(sum ? "logMove" : "logMoveNoRoll", { name: this.label(me), sum: sum ?? "", room: this.roomName(room) }));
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
        this.damage(t, eff.damage, me);
        return;
      }
      this.phase = "attack";
    } else {
      this.draw(me, eff.deck);
    }
  }

  private draw(me: Player, deckId: string) {
    let deck = this.decks[deckId];
    if (!deck.length) {
      deck = this.decks[deckId] = this.shuffle(this.discards[deckId]);
      this.discards[deckId] = [];
    }
    const card = deck.pop();
    const deckName = this.config.decks.find((d) => d.id === deckId)?.name ?? deckId;
    this.phase = "attack";
    if (!card) {
      this.say(this.t("logEmptyDeck", { deck: deckName }));
      return;
    }
    me.stats.cardsDrawn++;
    const e = card.effect;
    const view = { deck: card.deck, id: card.id, name: card.name, text: card.text };
    if (e.type === "ragot") {
      this.emit({ kind: "draw", player: me.id, deck: card.deck, card: view }, [me.id]);
      this.emit({ kind: "draw", player: me.id, deck: card.deck, card: null }, undefined, [me.id]);
      this.say(this.t("logDrawSecret", { name: this.label(me), deck: deckName }));
      this.say(this.t("logYourCard", { deck: deckName, card: card.name, text: card.text }), [me.id], false);
      this.pendingCard = card;
      this.phase = "cardTarget";
      return;
    }
    this.emit({ kind: "draw", player: me.id, deck: card.deck, card: view });
    this.say(this.t("logDraw", { name: this.label(me), card: card.name, text: card.text }), undefined, false);
    if (this.targetsFor(me, card).length && this.needsTarget(card)) {
      this.pendingCard = card;
      this.phase = "cardTarget";
      return;
    }
    if (this.needsTarget(card)) {
      this.say(this.t("logNoTarget"));
      this.discards[card.deck].push(card);
      return;
    }
    this.applyCard(me, card);
  }

  private needsTarget(card: Card) {
    return ["healTargetAndSelf", "damageTarget", "risky", "stealItem", "pullToMyRoom", "ragot"]
      .includes(card.effect.type);
  }

  targetsFor(me: Player, card: Card): string[] {
    const others = this.alive().filter((x) => x.id !== me.id);
    const e = card.effect;
    if (e.type === "damageTarget" && e.range === "wing")
      return others.filter((x) => this.wingOf(x.room) === this.wingOf(me.room) && x.room).map((x) => x.id);
    if (e.type === "stealItem") return others.filter((x) => x.items.length).map((x) => x.id);
    return others.map((x) => x.id);
  }

  private resolveTargeted(me: Player, targetId: string) {
    const card = this.pendingCard!;
    if (!this.targetsFor(me, card).includes(targetId)) throw new GameError("Cible invalide.");
    this.pendingCard = null;
    this.phase = "attack";
    this.applyCard(me, card, this.p(targetId));
  }

  private applyCard(me: Player, card: Card, t?: Player) {
    const e = card.effect;
    if (e.type !== "item") this.discards[card.deck].push(card);
    switch (e.type) {
      case "item": {
        this.giveItem(me, card);
        this.say(this.t("logKeepItem", { name: this.label(me), card: card.name }));
        break;
      }
      case "healSelf": this.heal(me, e.amount, true); break;
      case "damageSelf": this.damage(me, e.amount, null); break;
      case "healRoom":
        for (const x of this.alive().filter((x) => x.room === me.room)) this.heal(x, e.amount, true);
        break;
      case "healTargetAndSelf":
        this.heal(t!, e.target, true);
        this.heal(me, e.self, true);
        this.say(this.t("logHealed", { name: this.label(t!), amount: e.target }));
        break;
      case "damageWing": {
        const w = this.wingOf(me.room);
        for (const x of this.alive().filter((x) => x.id !== me.id && x.room && this.wingOf(x.room) === w))
          this.damage(x, e.amount, me);
        break;
      }
      case "damageTarget":
        this.say(this.t("logAim", { name: this.label(me), target: this.label(t!) }));
        this.damage(t!, e.amount, me);
        break;
      case "risky": {
        const roll = this.d(6);
        if (e.failOn.includes(roll)) {
          this.say(this.t("logRiskyFail", { roll }));
          this.damage(me, e.amount, null);
        } else {
          this.say(this.t("logRiskyOk", { roll, target: this.label(t!), amount: e.amount }));
          this.damage(t!, e.amount, me);
        }
        break;
      }
      case "gamble": {
        const roll = this.d(6);
        if (roll % 2 === 0) {
          this.say(this.t("logGambleOk", { roll }));
          this.heal(me, e.heal, true);
        } else {
          this.say(this.t("logGambleKo", { roll }));
          this.damage(me, e.damage, null);
        }
        break;
      }
      case "stealItem": this.steal(me, t!); break;
      case "pullToMyRoom":
        t!.room = me.room;
        this.emit({ kind: "move", player: t!.id, room: me.room! });
        this.say(this.t("logPulled", { name: this.label(t!), room: this.roomName(me.room) }));
        break;
      case "ragot": this.ragot(me, t!, card); break;
    }
  }

  private matches(camp: CampKind, cond: CampCondition) {
    return cond.startsWith("not-") ? camp !== cond.slice(4) : camp === cond;
  }

  private ragot(me: Player, t: Player, card: Card) {
    const e = card.effect as Extract<Card["effect"], { type: "ragot" }>;
    const deckName = this.config.decks.find((d) => d.id === card.deck)?.name ?? "";
    this.say(this.t("logRagotSent", { name: this.label(me), deck: deckName, target: this.label(t) }));
    this.say(this.t("logRagotReceived", { name: this.label(me), card: card.name, text: card.text }), [t.id]);
    if (!this.matches(t.camp!, e.condition)) {
      this.say(this.t("logRagotNothing", { name: this.label(t) }));
      return;
    }
    if (e.action === "heal") {
      this.heal(t, e.amount);
      this.say(this.t("logRagotHeal", { name: this.label(t), amount: e.amount }));
    } else if (e.action === "giveItemOrDamage" && t.items.length) {
      const it = this.takeItem(t, Math.floor(this.rng() * t.items.length));
      this.giveItem(me, it);
      this.say(this.t("logRagotGive", { target: this.label(t), card: it.name, name: this.label(me) }));
    } else {
      this.say(this.t("logRagotDamage", { name: this.label(t), amount: e.amount }));
      this.damage(t, e.amount, null);
    }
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
    return it.effect.type === "item" ? amountFor(it.effect.mods.maxHp, this.players.length) : 0;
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

  private steal(me: Player, t: Player) {
    if (!t.items.length) return;
    const it = this.takeItem(t, Math.floor(this.rng() * t.items.length));
    this.giveItem(me, it);
    this.say(this.t("logSteal", { name: this.label(me), card: it.name, target: this.label(t) }));
  }

  private attack(me: Player, targetId: string) {
    const t = this.p(targetId);
    if (t.ko || t.id === me.id) throw new GameError("Cible invalide.");
    if (!me.room || this.wingOf(t.room) !== this.wingOf(me.room))
      throw new GameError("Cette personne n'est pas dans ton aile.");
    if (this.notArrived(t))
      throw new GameError(`${this.label(t)} n'est pas encore arrivé(e) !`);

    let d6 = this.d(6), d4 = this.d(4);
    let base = attackBase(d6, d4);
    if (base === 0 && this.mods(me).rerollMiss) {
      this.say(this.t("logRerollMiss", { name: this.label(me) }));
      d6 = this.d(6); d4 = this.d(4); base = attackBase(d6, d4);
    }
    this.lastRoll = { d6, d4 };
    const quote = this.hiddenCharacter(me) ? undefined : this.char(me)?.quote;
    if (quote) this.say(this.t("logQuote", { name: this.label(me), quote }));
    const mm = this.mods(me);
    if (base === 0 && mm.missToOne) base = 1;
    me.stats.attacks++;
    if (base === 0) {
      me.stats.misses++;
      this.say(this.t("logMiss", { name: this.label(me), target: this.label(t), d6, d4 }), undefined, false);
      this.emit({ kind: "attack", player: me.id, target: t.id, amount: 0, d6, d4 });
      this.doubleAttack = false;
      return this.endTurn();
    }
    let dmg = base + mm.attackBonus;
    if (this.doubleAttack) dmg *= 2;
    this.doubleAttack = false;
    dmg = Math.max(0, dmg - this.mods(t).defense);
    this.emit({ kind: "attack", player: me.id, target: t.id, amount: dmg, d6, d4 });
    this.say(this.t("logAttack", { name: this.label(me), target: this.label(t), amount: dmg, d6, d4 }), undefined, false);
    this.damage(t, dmg, me);
    this.retaliate(t, me, dmg);
    if (this.phase !== "over") this.endTurn();
  }

  private reveal(me: Player) {
    if (me.revealed) throw new GameError("Déjà révélé.");
    me.revealed = true;
    this.emit({ kind: "reveal", player: me.id, camp: me.camp! });
    this.say(this.t("logReveal", { name: this.label(me), camp: this.config.camps[me.camp!].name }), undefined, false);
    if (!this.settings.revealMode) return;
    for (const power of this.char(me)?.powers ?? [])
      this.say(this.t("logTraitAwake", { name: this.label(me), trait: power.name }));
    // Celui qui devient intouchable en se révélant le reste jusqu'à son prochain tour ; s'il joue en
    // dernier, il passe en fin de tour de table au tour de table suivant.
    if (this.mods(me).untargetableBeforeFirstTurn) me.lateShield = true;
  }

  private campPower(me: Player, target?: string) {
    if (!me.revealed) throw new GameError("Révèle-toi d'abord.");
    if (me.campPowerUsed) throw new GameError("Pouvoir déjà utilisé.");
    const power = this.config.camps[me.camp!].power;
    if (power.effect === "stealItem") {
      const t = this.p(target ?? "");
      if (t.ko || t.id === me.id || !t.items.length) throw new GameError("Cible invalide.");
      me.campPowerUsed = true;
      this.say(this.t("logPower", { name: this.label(me), power: power.name }));
      this.steal(me, t);
    } else if (power.effect === "healFull" || power.effect === "heal") {
      me.campPowerUsed = true;
      this.heal(me, power.effect === "heal" ? power.amount ?? 0 : me.maxHp);
      this.say(this.t("logPowerHeal", { name: this.label(me), power: power.name, amount: me.hp }));
    } else {
      if (this.phase !== "move" && this.phase !== "room" && this.phase !== "attack")
        throw new GameError("Pas maintenant.");
      me.campPowerUsed = true;
      this.doubleAttack = true;
      this.say(this.t("logPowerDouble", { name: this.label(me), power: power.name }));
    }
  }

  // ------------------------------------------------------- pouvoirs personnels

  /** Les pouvoirs à bouton que le joueur actif peut utiliser maintenant, avec leurs cibles. */
  private offers(me: Player): PowerOffer[] {
    if (this.current?.id !== me.id || me.ko || this.phase === "cardTarget") return [];
    return this.powers(me).flatMap((p, index) => {
      if (p.when !== "turn" && p.when !== "insteadOfMove") return [];
      if (p.when === "insteadOfMove" && this.phase !== "move") return [];
      if (me.usedThisTurn.includes(index)) return [];
      if (p.uses !== undefined && (me.uses[index] ?? 0) >= amountFor(p.uses, this.players.length)) return [];
      const targets = p.target ? this.alive().filter((x) => x.id !== me.id).map((x) => x.id) : null;
      return [{ index, targets }];
    });
  }

  private usePower(me: Player, index: number, targetId?: string) {
    const offer = this.offers(me).find((o) => o.index === index);
    if (!offer) throw new GameError("Tu ne peux pas utiliser ce pouvoir maintenant.");
    if (offer.targets && !offer.targets.includes(targetId ?? "")) throw new GameError("Cible invalide.");
    const power = this.powers(me)[index] as ActivePower;
    me.uses[index] = (me.uses[index] ?? 0) + 1;
    me.usedThisTurn.push(index);
    const target = offer.targets ? this.p(targetId!) : undefined;
    this.say(this.powerLine(power, me, target) ?? this.t("logPower", { name: this.label(me), power: power.name }));
    runEffects(this.world(power), power.do, { self: me, target });
    // `act` passe déjà au joueur suivant si le pouvoir a mis son porteur KO.
    if (power.when === "insteadOfMove" && !me.ko) this.endTurn();
  }

  /** Pouvoirs qui répondent à une attaque encaissée. */
  private retaliate(victim: Player, attacker: Player, dmg: number) {
    for (const power of this.powers(victim)) {
      if (power.when !== "attacked" || victim.ko || attacker.ko || dmg <= 0 || this.phase === "over") continue;
      const line = this.powerLine(power, victim, attacker);
      if (line) this.say(line);
      runEffects(this.world(power), power.do, { self: victim, attacker } satisfies Roles<Player>);
    }
  }

  /** La phrase du thème pour ce pouvoir, s'il en a une. */
  private powerLine(power: PowerConfig, self: Player, other?: Player) {
    // Un seul passage, avec une fonction : un pseudo contenant « $& » ou « {target} » reste tel quel.
    return power.log?.replace(/\{(name|target)\}/g, (_, key) => (key === "name" ? this.label(self) : other ? this.label(other) : ""));
  }

  private world(power: PowerConfig): EffectWorld<Player> {
    const words = (pl: Player, amount: number) => ({ name: this.label(pl), amount, power: power.name });
    return {
      players: this.players.length,
      over: () => this.phase === "over",
      heal: (to, amount) => {
        if (to.ko) return;
        this.heal(to, amount);
        this.say(this.t("logPowerGain", words(to, amount)));
      },
      damage: (to, amount, by) => {
        if (to.ko) return;
        this.say(this.t("logPowerLoss", words(to, amount)));
        this.damage(to, amount, by);
      },
      peekCamp: (by, of) => {
        by.knownCamps.add(of.id);
        this.say(this.t("logSpy", { name: this.label(by), target: this.label(of) }));
        this.say(this.t("logSpyResult", { target: this.label(of), camp: this.config.camps[of.camp!].name }), [by.id]);
      },
    };
  }

  // --------------------------------------------------------------- HP & fin

  private heal(pl: Player, amount: number, fromCard = false) {
    if (pl.ko) return;
    if (fromCard) amount += this.mods(pl).cardHealBonus;
    const before = pl.hp;
    pl.hp = Math.min(pl.maxHp, pl.hp + amount);
    if (pl.hp > before) {
      pl.stats.healed += pl.hp - before;
      this.emit({ kind: "heal", player: pl.id, amount: pl.hp - before });
    }
  }

  private damage(pl: Player, amount: number, by: Player | null) {
    if (pl.ko || amount <= 0 || this.phase === "over") return;
    const dealt = Math.min(amount, pl.hp);
    this.emit({ kind: "damage", player: pl.id, amount: dealt });
    pl.stats.damageTaken += dealt;
    if (by && by.id !== pl.id) {
      by.stats.damageDealt += dealt;
      by.stats.biggestHit = Math.max(by.stats.biggestHit, dealt);
    }
    pl.hp -= amount;
    if (pl.hp > 0) return;
    pl.hp = 0;
    pl.ko = true;
    pl.revealed = true;
    this.emit({ kind: "ko", player: pl.id, camp: pl.camp! });
    this.say(this.t("logKo", { name: this.label(pl), camp: this.config.camps[pl.camp!].name }), undefined, false);
    if (by && by.id !== pl.id) by.stats.kos++;
    if (by && by.id !== pl.id && !by.ko) {
      if (this.current?.id === by.id) by.koOnOwnTurn = true;
      const n = Math.min(this.mods(by).lootCount || 1, pl.items.length);
      for (let i = 0; i < n; i++) {
        const it = this.takeItem(pl, Math.floor(this.rng() * pl.items.length));
        this.giveItem(by, it);
        this.say(this.t("logLoot", { name: this.label(by), card: it.name }));
      }
    }
    this.checkWin();
  }

  /** Nombre de KO hors méchants qui fait gagner les méchants, pour la partie en cours. */
  get villainKoGoal(): number {
    const n = String(this.players.length);
    return this.config.villainKoGoal?.[n] ?? DEFAULT_VILLAIN_KO_GOAL[n] ?? 3;
  }

  private checkWin() {
    const all = (k: CampKind) => this.players.filter((x) => x.camp === k);
    const heroes = all("hero");
    const villains = all("villain");
    const heroesDead = heroes.length > 0 && heroes.every((x) => x.ko);
    const villainsDead = villains.length > 0 && villains.every((x) => x.ko);
    // Les méchants gagnent aussi quand assez de personnages hors de leur camp sont KO.
    const koCount = this.players.filter((x) => x.ko && x.camp !== "villain").length;
    let camp: CampKind | null = null;
    if (villainsDead) camp = "hero";
    else if (heroesDead || koCount >= this.villainKoGoal) camp = "villain";
    if (!camp) return;

    const winners = all(camp).map((x) => x.id);
    for (const pl of all("neutral")) {
      const obj = this.config.objectives.find((o) => o.id === pl.objectiveId);
      if (!obj) continue;
      const ok =
        (obj.effect === "survive" && !pl.ko) ||
        (obj.effect === "collect" && pl.items.length >= (obj.count ?? 4)) ||
        (obj.effect === "koOnOwnTurn" && pl.koOnOwnTurn);
      if (ok) winners.push(pl.id);
    }
    this.phase = "over";
    this.pendingCard = null;
    this.winners = winners;
    this.stats = this.computeStats();
    this.emit({ kind: "win", camp, winners });
    this.winText = this.t("logWin", { camp: this.config.camps[camp].name });
    for (const pl of this.players) pl.revealed = true;
    this.say(`${this.winText} ${this.t("logWinners", { names: winners.map((id) => this.label(this.p(id))).join(", ") })}`);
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
    this.doubleAttack = false;
    this.pendingCard && this.discards[this.pendingCard.deck].push(this.pendingCard);
    this.pendingCard = null;
    const n = this.order.length;
    let wrapped = false;
    for (let k = 1; k <= n; k++) {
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
    this.current!.lateShield = false;
    this.phase = "move";
    this.lastRoll = null;
    this.current!.stats.turns++;
    this.emit({ kind: "turn", player: this.current!.id });
    this.startTurnClock();
    this.say(this.t("logTurn", { name: this.label(this.current!) }), undefined, false);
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
      damage: pl.maxHp - pl.hp, room: pl.room, ko: pl.ko,
      revealed: pl.revealed,
      camp: pl.revealed || pl.id === forId || over || me?.knownCamps.has(pl.id) ? pl.camp : null,
      objectiveId: pl.id === forId || over ? pl.objectiveId : null,
      items: pl.items.map(({ deck, id, name, text }) => ({ deck, id, name, text })),
      campPowerUsed: pl.campPowerUsed, hasPlayed: pl.hasPlayed, away: pl.away,
      notArrived: this.notArrived(pl),
    }));
    const cur = this.current;
    const pc = this.pendingCard;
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
      pendingCard: pc && cur?.id === forId
        ? { deck: pc.deck, id: pc.id, name: pc.name, text: pc.text, targets: this.targetsFor(cur, pc) }
        : null,
      doubleAttack: this.doubleAttack,
      offers: me ? this.offers(me) : [],
      winners: this.winners,
      winText: this.winText,
      stats: this.phase === "over" ? this.stats : null,
      settings: this.settings,
      villainKoGoal: this.villainKoGoal,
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
      deckCounts: Object.fromEntries(Object.entries(this.decks).map(([k, v]) => [k, v.length])),
    };
  }
}
