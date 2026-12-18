import type { GameEvent } from "./types";

// Rythme des annonces : chaque action s'affiche au centre de l'écran, l'une après l'autre, assez longtemps
// pour être lue. Le serveur s'en sert pour faire attendre les bots, le client pour enchaîner les effets.

/** Durée de l'animation de révélation, réglée sur les étapes du CSS (chute, tremblement, retournement, éclat). */
export const REVEAL_MS = 4800;
export const KO_REVEAL_MS = 4200;

export const PACE = {
  roll: 1000,
  /** « A attaque B », puis les dégâts. */
  attack: 2800,
  /** Moment où les dégâts apparaissent dans l'annonce d'attaque. */
  attackHit: 1000,
  /** Une phrase du journal (déplacement, carte, soin…). */
  text: 2200,
  turn: 1400,
  yourTurn: 1700,
  drawCard: 2400,
  drawBack: 1300,
  reveal: REVEAL_MS + 400,
  ko: KO_REVEAL_MS + 400,
} as const;

/** Au-delà de ce retard, l'écran accélère pour rattraper la partie (reconnexion, onglet en arrière-plan…). */
export const MAX_BACKLOG_MS = 12000;

/** Temps qu'un événement occupe à l'écran avant le suivant. */
export function paceOf(e: GameEvent, you?: string): number {
  switch (e.kind) {
    case "roll": return PACE.roll;
    case "attack": return PACE.attack;
    case "say": return PACE.text;
    case "turn": return e.player === you ? PACE.yourTurn : PACE.turn;
    case "draw": return e.card ? PACE.drawCard : PACE.drawBack;
    case "reveal": return PACE.reveal;
    case "ko": return PACE.ko;
    default: return 0;
  }
}
