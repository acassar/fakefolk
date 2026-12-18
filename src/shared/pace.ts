import type { GameEvent } from "./types";

// Rythme des annonces : chaque action s'affiche au centre de l'écran, l'une après l'autre, assez longtemps
// pour être lue. Le serveur s'en sert pour faire attendre les bots, le client pour enchaîner les effets.

/** Durée de l'animation de révélation, réglée sur les étapes du CSS (chute, tremblement, retournement, éclat). */
export const REVEAL_MS = 4800;
export const KO_REVEAL_MS = 4200;

export const PACE = {
  roll: 1000,
  /** « A attaque B », puis les dégâts. */
  attack: 4200,
  /** Moment où les dégâts apparaissent dans l'annonce d'attaque. */
  attackHit: 1400,
  /** Une phrase du journal (déplacement, carte, soin…) : au moins ça, plus selon sa longueur. */
  text: 3200,
  /** Temps de lecture ajouté par caractère, et plafond d'une phrase. */
  perChar: 55,
  textMax: 7000,
  turn: 2000,
  yourTurn: 2000,
  drawCard: 3500,
  drawBack: 1800,
  reveal: REVEAL_MS + 400,
  ko: KO_REVEAL_MS + 400,
} as const;

/** Au-delà de ce retard, l'écran accélère pour rattraper la partie (reconnexion, onglet en arrière-plan…). */
export const MAX_BACKLOG_MS = 20000;

/** Temps d'affichage d'une phrase : les longues restent plus longtemps. */
export const textPace = (text: string) => Math.min(PACE.textMax, Math.max(PACE.text, 1200 + text.length * PACE.perChar));

/** Temps qu'un événement occupe à l'écran avant le suivant. */
export function paceOf(e: GameEvent, you?: string): number {
  switch (e.kind) {
    case "roll": return PACE.roll;
    case "attack": return PACE.attack;
    case "say": return textPace(e.text);
    case "turn": return e.player === you ? PACE.yourTurn : PACE.turn;
    case "draw": return e.card ? PACE.drawCard : PACE.drawBack;
    case "reveal": return PACE.reveal;
    case "ko": return PACE.ko;
    default: return 0;
  }
}
