import type { Effect, Mods, PowerConfig, PowerOffer, TargetKind } from "./powers";
import type { CampWin, Condition } from "./victory";
import type { TextKey } from "./texts";

// ---------------------------------------------------------------------------
// Fichier de configuration d'une partie (fourni à la création du salon).
// Le moteur est générique : tout ce qui est propre à un univers vient d'ici.
// ---------------------------------------------------------------------------

export type CampKind = "hero" | "villain" | "neutral";

export interface CampConfig {
  name: string;
  description?: string;
  /** Façons de gagner du camp (héros et méchants) ; une suffit. */
  win?: CampWin[];
}

export interface ObjectiveConfig {
  id: string;
  name: string;
  text: string;
  /** Toutes les conditions doivent être vraies à la fin de la partie. */
  all: Condition[];
}

export type RoomEffect =
  | { type: "draw"; deck: string }
  | { type: "heal"; amount: number }
  | { type: "hurtOrHeal"; damage: number; heal: number };

export interface RoomConfig {
  id: string;
  name: string;
  /** Totaux de dés (d6 + d4) qui mènent ici. Le 7 est toujours « au choix ». */
  dice: number[];
  text: string;
  effect: RoomEffect;
  /** Illustration de la pièce sur le plateau : image https ou data: (SVG en couleurs accepté). */
  image?: ImageRef;
}

export type CardConfig = {
  id: string;
  name: string;
  text: string;
  copies?: number;
  /** Étiquettes libres, que des pouvoirs peuvent viser (ex. "animal"). */
  tags?: string[];
} & (
  /** Un objet que l'on garde : ses modificateurs. */
  | { item: Mods; do?: never; target?: never; secret?: never }
  | {
      item?: never;
      /** Le porteur choisit un joueur, que les effets désignent par `target`. */
      target?: TargetKind;
      /** Carte donnée en secret à la cible : les autres ne voient pas ce qu'elle dit. */
      secret?: boolean;
      do: Effect[];
    }
);

export interface DeckConfig {
  id: string;
  name: string;
  /** Ce que représente la pioche, affiché au survol sur le plateau. */
  description?: string;
  /** Une carte piochée ici se joue tout de suite ou se garde pour plus tard. */
  keepable?: boolean;
  cards: CardConfig[];
}

export interface CharacterConfig {
  id: string;
  name: string;
  nickname?: string;
  /** PV de départ ; `die` : plus un dé de ce nombre de faces, tiré au lancement. */
  hp: number | { base: number; die: number };
  quote?: string;
  /** Emoji ou URL d'image. */
  avatar?: string;
  color?: string;
  /** L'objectif de ce personnage quand il est neutre (id d'un des `objectives`). */
  objective?: string;
  /** Pouvoirs personnels, faits de briques (voir powers.ts). */
  powers: PowerConfig[];
}

/** Une image : URL https, data:, ou balisage SVG en ligne (affiché comme masque, à la couleur du texte). */
export type ImageRef = string;

export interface ThemeColors {
  background: string;
  surface: string;
  surfaceHigh: string;
  border: string;
  text: string;
  textMuted: string;
  /** Texte posé sur une couleur vive (camps, pioches, pions…). */
  onColor: string;
  primary: string;
  onPrimary: string;
  /** Joueur actif, pièce actuelle, bouton « se révéler ». */
  accent: string;
  damage: string;
  heal: string;
  /** Cadre du plateau, fond des ailes, fond des pièces, noms des ailes. */
  board: string;
  boardWing: string;
  boardRoom: string;
  boardLabel: string;
  veil: string;
  pieceShadow: string;
  modalShadow: string;
}

export interface ThemeMode {
  id: string;
  name: string;
  colors?: Partial<ThemeColors>;
  camps?: Partial<Record<CampKind, string>>;
  /** Couleur par id de pioche. */
  decks?: Record<string, string>;
  /** Couleurs des pions, dans l'ordre de la liste des pions (10 max). */
  pawns?: string[];
}

export type SoundKey =
  | "roll" | "move" | "draw" | "attack" | "damage" | "heal" | "reveal" | "ko" | "turn" | "win" | "click";

/** Pion qu'un joueur choisit dans le salon pour se repérer sur le plateau. */
export interface PawnConfig {
  id: string;
  name: string;
  /**
   * Figurine entière, debout, de proportions 2:3 (pieds en bas) : SVG en ligne en couleurs, où `currentColor`
   * devient la couleur du pion, ou image https/data (PNG transparent par exemple).
   */
  figure?: ImageRef;
  /** La même en marche, tournée vers la gauche (SVG animé, GIF…). Sans elle, `figure` sautille. */
  walk?: ImageRef;
  /** Gestes joués une fois (SVG en ligne seulement), tournés vers la gauche. `DECK` y prend la couleur de la pioche. Sans eux, `figure`. */
  attack?: ImageRef;
  draw?: ImageRef;
  /** Sans `figure` : silhouette (SVG en ligne ou image https/data) portée par une figurine neutre. */
  icon?: ImageRef;
}

/** Haut du plateau : bandeau droit, toit, ou toit enneigé. */
export const BOARD_TOPS = ["flat", "roof", "snowyRoof"] as const;
/** Motif des murs d'une aile. */
export const BOARD_WALLS = ["plain", "planks", "stripes", "stone"] as const;
/** Sol des pièces, là où se tiennent les pions. */
export const BOARD_FLOORS = ["plain", "planks"] as const;
/** Ce que les pions empruntent pour changer d'aile (« none » : ils vont tout droit). */
export const BOARD_LINKS = ["none", "stairs", "ladder"] as const;

/** Décor du plateau. Tout est facultatif : sans réglage, le plateau est sobre et convient à n'importe quel univers. */
export interface BoardDecor {
  /** Par défaut "flat". */
  top?: (typeof BOARD_TOPS)[number];
  /** Illustration à la place du dessin du haut (étirée sur toute la largeur) : image https ou data:. */
  topImage?: ImageRef;
  /** Un motif par aile, du haut vers le bas. Par défaut "plain". */
  walls?: (typeof BOARD_WALLS)[number][];
  /** Par défaut "plain". */
  floor?: (typeof BOARD_FLOORS)[number];
  /** Par défaut "none". */
  links?: (typeof BOARD_LINKS)[number];
}

export interface ThemeConfig {
  fonts?: {
    /** Feuille de style à charger (ex. Google Fonts), en https. */
    stylesheet?: string;
    title?: string;
    text?: string;
  };
  /** Le premier mode est celui par défaut ; le joueur peut changer. */
  modes?: ThemeMode[];
  radius?: { s?: string; m?: string; l?: string };
  logo?: ImageRef;
  /** Pions à choisir dans le salon (au moins 10). Sans cette liste, le jeu fournit les siens. */
  pawns?: PawnConfig[];
  backgroundImage?: string;
  /** Décor du plateau (toit, murs, sol, escaliers). */
  board?: BoardDecor;
  icons?: {
    camps?: Partial<Record<CampKind, ImageRef>>;
    decks?: Record<string, ImageRef>;
    actions?: Partial<Record<"roll" | "attack" | "reveal" | "secret" | "hp" | "room", ImageRef>>;
  };
  /**
   * Sons (URL https ou data:audio). Sans fichier, le jeu joue un petit son synthétique.
   * Mettre "" pour couper un son précis.
   */
  sounds?: Partial<Record<SoundKey, string>>;
  /** Remplace n'importe quel texte de l'interface ou du journal (voir src/shared/texts.ts). */
  texts?: Record<string, string>;
}

export interface GameConfig {
  name: string;
  theme?: ThemeConfig;
  description?: string;
  camps: Record<CampKind, CampConfig>;
  objectives: ObjectiveConfig[];
  rooms: RoomConfig[];
  /** Noms des 3 ailes (les pièces y sont réparties au hasard à chaque partie). */
  wings?: string[];
  decks: DeckConfig[];
  characters: CharacterConfig[];
  /** Nombre de [héros, méchants, neutres] par nombre de joueurs. */
  distribution?: Record<string, [number, number, number]>;
  /** Secondes pour répondre à un choix hors de son tour (15 par défaut). */
  reactionSeconds?: number;
}

// ---------------------------------------------------------------------------
// État envoyé aux clients (déjà filtré : chacun ne voit que ce qu'il doit voir)
// ---------------------------------------------------------------------------

export type Phase =
  | "lobby"
  | "move"
  | "chooseRoom"
  | "room"
  | "attack"
  | "over";

export interface CardView {
  deck: string;
  id: string;
  name: string;
  text: string;
}

/** Un choix que le serveur attend d'un joueur (cible d'une carte, pouvoir proposé…). */
export interface DecisionView {
  /** Ce qu'on demande : la carte concernée ou le nom du pouvoir. */
  card: CardView | null;
  power: string | null;
  options: {
    id: string;
    kind: "player" | "yes" | "no" | "destroy" | "camp" | "card" | "ok" | "keep" | "use";
    /** Le joueur visé. */
    player?: string;
    camp?: CampKind;
    card?: CardView;
  }[];
  /** Choisir ce joueur lui fait du bien (pour les bots). */
  helps: boolean;
  /** La question posée (clé de texte), quand ni la carte ni le pouvoir ne la disent. */
  question?: TextKey;
  /** Le joueur dont il est question (celui qui subit, pioche ou attaque), si ce n'est pas un simple choix. */
  about?: string;
}

export interface PlayerView {
  id: string;
  name: string;
  /** null tant que le personnage est caché (mode révélation). */
  characterId: string | null;
  /** Pion choisi dans le salon (toujours visible). */
  pawnId: string;
  connected: boolean;
  bot: boolean;
  isHost: boolean;
  /** null si le personnage est caché (mode révélation) : ses PV le trahiraient. */
  hp: number | null;
  maxHp: number | null;
  /** La pioche de chaque carte gardée : ce qu'elles sont reste secret. */
  kept: string[];
  /** Dégâts encaissés (toujours visibles). */
  damage: number;
  room: string | null;
  ko: boolean;
  revealed: boolean;
  /** Visible si révélé, KO, soi-même, ou espionné. */
  camp: CampKind | null;
  objectiveId: string | null;
  items: CardView[];
  hasPlayed: boolean;
  away: boolean;
  /** Retardataire (trait actif) pas encore arrivé : on ne peut pas l'attaquer. */
  notArrived: boolean;
  /** À l'abri des attaques jusqu'à son prochain tour. */
  shielded: boolean;
}

/**
 * Un geste d'un joueur envers un autre, tel que la table a pu le voir : c'est de là que les bots déduisent
 * les camps. `probe` n'est connu que de l'auteur d'une carte secrète : les camps compatibles avec ce qu'il a vu.
 */
export type Deed = { by: string; on: string } & (
  | { act: "hurt" | "help" }
  | { act: "claim"; camp: CampKind }
  | { act: "probe"; camps: CampKind[] }
);

export interface LogEntry {
  t: number;
  text: string;
  private?: boolean;
}

export type GameEvent = { seq: number } & (
  | { kind: "roll"; player: string; d6: number; d4: number }
  | { kind: "move"; player: string; room: string }
  | { kind: "draw"; player: string; deck: string; card: CardView | null }
  | { kind: "damage"; player: string; amount: number }
  | { kind: "heal"; player: string; amount: number }
  | { kind: "attack"; player: string; target: string; amount: number; d6: number; d4: number }
  | { kind: "reveal"; player: string; camp: CampKind; interrupt?: boolean }
  | { kind: "ko"; player: string; camp: CampKind }
  | { kind: "turn"; player: string }
  | { kind: "win"; camp: CampKind; winners: string[] }
  /** Une ligne du journal à annoncer. `afterMove` : elle raconte un déplacement, on l'attend moins longtemps. */
  | { kind: "say"; text: string; afterMove?: boolean }
);

/** Compteurs d'un joueur pour l'écran de fin. */
export interface PlayerStats {
  turns: number;
  moves: number;
  sevens: number;
  cardsDrawn: number;
  attacks: number;
  misses: number;
  damageDealt: number;
  damageTaken: number;
  biggestHit: number;
  healed: number;
  kos: number;
  itemsGained: number;
}

export type AwardId =
  | "bruiser" | "punchingBag" | "bigHit" | "hunter" | "survivor"
  | "unlucky" | "tourist" | "reader" | "hoarder";

export interface Award {
  id: AwardId;
  /** Joueurs à égalité pour ce titre. */
  players: string[];
  value: number;
}

export interface GameStats {
  durationMs: number;
  turns: number;
  players: Record<string, PlayerStats>;
  awards: Award[];
}

export interface GameSettings {
  /** Secondes par tour, 0 = pas de limite (par défaut). */
  turnSeconds: number;
  /**
   * Mode révélation : les personnages sont tirés au hasard au lancement (paquet mélangé puis distribué),
   * et le trait de chacun ne s'active qu'une fois révélé.
   */
  revealMode: boolean;
}

export interface GameView {
  events: GameEvent[];
  code: string;
  config: GameConfig;
  phase: Phase;
  you: string;
  /** Vrai si on regarde la partie sans jouer. */
  spectator: boolean;
  spectators: string[];
  players: PlayerView[];
  order: string[];
  current: string | null;
  wings: string[][];
  lastRoll: { d6: number; d4: number } | null;
  /** Le choix qu'on attend de toi, ou null. */
  decision: DecisionView | null;
  /** Le joueur dont on attend un choix (tout le monde le sait). */
  deciding: string | null;
  /** Les pouvoirs de ton personnage, puis ceux que tu as copiés : les positions de `offers` et `spent`. */
  myPowers: PowerConfig[];
  /** Les cartes que tu gardes, et si tu peux en jouer une maintenant. */
  kept: CardView[];
  canDrink: boolean;
  /** Les joueurs que tu peux attaquer maintenant. */
  attackable: string[];
  /** Ta mise secrète : sur qui tu peux la poser, et sur qui elle est. */
  designation: { targets: string[]; picked: string | null } | null;
  /** Temps qui lui reste pour répondre, s'il n'est pas le joueur actif. */
  decisionRemainingMs: number | null;
  /** Multiplicateur et bonus de la prochaine attaque de ce tour (1 et 0 sans rien). */
  attackFactor: number;
  attackBonus: number;
  /** Tes pouvoirs utilisables maintenant (boutons). */
  offers: PowerOffer[];
  /** Tes pouvoirs qui n'ont plus d'utilisation (positions dans la liste du personnage). */
  spent: number[];
  winners: string[] | null;
  winText: string | null;
  settings: GameSettings;
  /** Mode révélation : temps restant de la distribution des cartes (ms), null une fois finie. */
  dealRemainingMs: number | null;
  /** Annonces que tous les joueurs concernés ont validées : les écrans passent à la suivante. */
  skipped: number[];
  /** Temps restant pour le tour en cours (ms), null sans limite ou hors partie. */
  turnRemainingMs: number | null;
  /** Statistiques de la partie, seulement une fois terminée (elles trahiraient les camps avant). */
  stats: GameStats | null;
  /** Joueurs déconnectés qu'on attend : la partie est en pause tant que la liste n'est pas vide. */
  waitingFor: string[];
  log: LogEntry[];
  /** Les gestes dont tu as connaissance, dans l'ordre (pour les bots). */
  deeds: Deed[];
  /** Pour chaque condition de ton objectif : est-elle vraie en ce moment ? (null sans objectif) */
  goalMet: boolean[] | null;
  deckCounts: Record<string, number>;
}

export type Action =
  | { type: "roll" }
  | { type: "chooseRoom"; room: string }
  | { type: "useRoom"; mode?: "hurt" | "heal"; target?: string }
  | { type: "skipRoom" }
  | { type: "choose"; option: string }
  /** Miser en secret sur un joueur (objectifs qui le demandent). */
  | { type: "designate"; target: string }
  /** Jouer une carte gardée (position dans ta réserve). */
  | { type: "drink"; card: number }
  | { type: "attack"; target: string }
  | { type: "endTurn" }
  | { type: "reveal" }
  /** Utiliser un pouvoir personnel (position dans la liste du personnage). */
  | { type: "power"; power: number; target?: string };
