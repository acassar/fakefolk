// ---------------------------------------------------------------------------
// Fichier de configuration d'une partie (fourni à la création du salon).
// Le moteur est générique : tout ce qui est propre à un univers vient d'ici.
// ---------------------------------------------------------------------------

export type CampKind = "hero" | "villain" | "neutral";

export type CampPowerEffect = "healFull" | "heal" | "doubleAttack" | "stealItem";

export interface CampConfig {
  name: string;
  description?: string;
  /** "heal" soigne `amount` PV ; "healFull" remet aux PV max. */
  power: { name: string; text: string; effect: CampPowerEffect; amount?: number };
}

export type ObjectiveEffect = "survive" | "collect" | "koOnOwnTurn";

export interface ObjectiveConfig {
  id: string;
  name: string;
  text: string;
  effect: ObjectiveEffect;
  /** Pour "collect" : nombre d'objets à posséder à la fin. */
  count?: number;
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

export interface ItemMods {
  /** Dégâts en plus par attaque. */
  attackBonus?: number;
  /** Dégâts en moins par attaque subie. */
  defense?: number;
  /** PV max en plus (et soin immédiat du même montant). */
  maxHp?: number;
  /** Une attaque à 0 inflige quand même 1. */
  missToOne?: boolean;
}

export type CampCondition = CampKind | `not-${CampKind}`;

export type CardEffect =
  | { type: "healSelf"; amount: number }
  | { type: "damageSelf"; amount: number }
  | { type: "healRoom"; amount: number }
  | { type: "healTargetAndSelf"; target: number; self: number }
  | { type: "damageWing"; amount: number }
  | { type: "damageTarget"; amount: number; range: "any" | "wing" }
  | { type: "risky"; amount: number; failOn: number[] }
  | { type: "gamble"; heal: number; damage: number }
  | { type: "stealItem" }
  | { type: "pullToMyRoom" }
  | { type: "item"; mods: ItemMods }
  | {
      type: "ragot";
      condition: CampCondition;
      action: "damage" | "heal" | "giveItemOrDamage";
      amount: number;
    };

export interface CardConfig {
  id: string;
  name: string;
  text: string;
  copies?: number;
  effect: CardEffect;
}

export interface DeckConfig {
  id: string;
  name: string;
  /** Ce que représente la pioche, affiché au survol sur le plateau. */
  description?: string;
  cards: CardConfig[];
}

export type TraitEffect =
  | { type: "none" }
  | { type: "lateStarter" }
  | { type: "bigEater"; bonus: number }
  | { type: "rerollMiss" }
  | { type: "nap"; amount: number }
  | { type: "looter"; count: number }
  | { type: "lostOn7" }
  | { type: "vengeful"; amount: number }
  | { type: "spy" }
  /** Subit `amount` dégât(s) de moins à chaque attaque. */
  | { type: "tough"; amount: number }
  /** Inflige `bonus` dégât(s) de plus quand son attaque touche. */
  | { type: "strong"; bonus: number };

export interface CharacterConfig {
  id: string;
  name: string;
  nickname?: string;
  hp: number;
  quote?: string;
  /** Emoji ou URL d'image. */
  avatar?: string;
  color?: string;
  trait: { name: string; text: string; effect: TraitEffect };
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
  /** Nombre de personnages hors des méchants à mettre KO pour leur victoire, par nombre de joueurs. */
  villainKoGoal?: Record<string, number>;
}

// ---------------------------------------------------------------------------
// État envoyé aux clients (déjà filtré : chacun ne voit que ce qu'il doit voir)
// ---------------------------------------------------------------------------

export type Phase =
  | "lobby"
  | "move"
  | "chooseRoom"
  | "room"
  | "cardTarget"
  | "attack"
  | "over";

export interface CardView {
  deck: string;
  id: string;
  name: string;
  text: string;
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
  /** Dégâts encaissés (toujours visibles). */
  damage: number;
  room: string | null;
  ko: boolean;
  revealed: boolean;
  /** Visible si révélé, KO, soi-même, ou espionné. */
  camp: CampKind | null;
  objectiveId: string | null;
  items: CardView[];
  campPowerUsed: boolean;
  hasPlayed: boolean;
  away: boolean;
  /** Retardataire (trait actif) pas encore arrivé : on ne peut pas l'attaquer. */
  notArrived: boolean;
}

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
  | { kind: "reveal"; player: string; camp: CampKind }
  | { kind: "ko"; player: string; camp: CampKind }
  | { kind: "turn"; player: string }
  | { kind: "win"; camp: CampKind; winners: string[] }
  /** Une ligne du journal à annoncer au centre de l'écran. */
  | { kind: "say"; text: string }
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
  pendingCard: (CardView & { targets: string[] }) | null;
  doubleAttack: boolean;
  spyUsed: boolean;
  winners: string[] | null;
  winText: string | null;
  settings: GameSettings;
  /** KO hors méchants qui font gagner les méchants (dépend du nombre de joueurs). */
  villainKoGoal: number;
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
  deckCounts: Record<string, number>;
}

export type Action =
  | { type: "roll" }
  | { type: "nap" }
  | { type: "chooseRoom"; room: string }
  | { type: "useRoom"; mode?: "hurt" | "heal"; target?: string }
  | { type: "skipRoom" }
  | { type: "cardTarget"; target: string }
  | { type: "attack"; target: string }
  | { type: "endTurn" }
  | { type: "reveal" }
  | { type: "campPower"; target?: string }
  | { type: "spy"; target: string };
