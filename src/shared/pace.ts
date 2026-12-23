import type { GameEvent } from "./types";

// Rythme des annonces : chaque action s'affiche l'une après l'autre, assez longtemps pour être lue.
// Les durées sont des maximums : l'annonce se termine plus tôt quand tous les joueurs concernés ont
// cliqué « OK » (une carte piochée se ferme dès son propre clic). Le serveur s'en sert pour faire attendre les bots, l'écran pour enchaîner les effets.

export const PACE = {
  /** Coups d'œil, sans rien à lire : pas de bouton OK. */
  roll: 1000,
  turn: 2000,
  yourTurn: 2000,
  drawBack: 1800,
  /** « A attaque B », puis les dégâts. */
  attack: 8000,
  /** Moment où les dégâts apparaissent dans l'annonce d'attaque. */
  attackHit: 1400,
  /** Une phrase du journal (déplacement, soin…) : au moins ça, plus selon sa longueur. */
  text: 4000,
  /** Temps de lecture ajouté par caractère, et plafond d'une phrase. */
  perChar: 70,
  textMax: 10000,
  /** Ce qu'on attend en moins après un déplacement : le pion qui marche le montre déjà. */
  moveTrim: 2000,
  drawCard: 10000,
  reveal: 9000,
  ko: 9000,
} as const;

/** Temps d'affichage d'une phrase : les longues restent plus longtemps. */
export const textPace = (text: string) => Math.min(PACE.textMax, Math.max(PACE.text, 1200 + text.length * PACE.perChar));

/** Temps maximal qu'un événement occupe à l'écran avant le suivant. */
export function paceOf(e: GameEvent, you?: string): number {
  switch (e.kind) {
    case "roll": return PACE.roll;
    case "attack": return PACE.attack;
    case "say": return textPace(e.text) - (e.afterMove ? PACE.moveTrim : 0);
    case "turn": return e.player === you ? PACE.yourTurn : PACE.turn;
    case "draw": return e.card ? PACE.drawCard : PACE.drawBack;
    case "reveal": return PACE.reveal;
    case "ko": return PACE.ko;
    default: return 0;
  }
}

/**
 * La place d'une annonce dans la file. `full` : une carte plein écran (révélation, KO), qu'on n'interrompt pas.
 * `urgent` : une révélation volontaire, qui passe devant tout le reste, sauf une autre carte plein écran.
 */
export interface Rank { full?: boolean; urgent?: boolean }
export const rankOf = (e: GameEvent): Rank => ({
  full: e.kind === "reveal" || e.kind === "ko",
  urgent: e.kind === "reveal" && !!e.interrupt,
});

/** Les annonces qu'il y a quelque chose à lire : elles ont un bouton « OK ». */
export const hasOk = (e: GameEvent) =>
  e.kind === "say" || e.kind === "attack" || e.kind === "reveal" || e.kind === "ko" || (e.kind === "draw" && !!e.card);

/** Numéro qui désigne la distribution des personnages pour le bouton « OK » (les événements commencent à 1). */
export const DEAL_SEQ = 0;
