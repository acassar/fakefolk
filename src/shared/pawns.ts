import type { GameConfig, PawnConfig } from "./types";
import { MAX_PLAYERS } from "./config";
import { FIGURES } from "./figures";

const NAMES: Record<keyof typeof FIGURES, string> = {
  reine: "Reine", magicien: "Magicien", pirate: "Pirate", astronaute: "Astronaute", robot: "Robot",
  chevalier: "Chevalier", viking: "Viking", ninja: "Ninja", chat: "Chat", cuistot: "Cuistot",
};

/**
 * Pions par défaut : 10 petits personnages à la silhouette bien distincte, même petits ou sans les couleurs.
 * Ils n'ont aucun lien avec les personnages secrets du jeu.
 * Un thème peut fournir les siens (`theme.pawns`, au moins un par place autour de la table).
 */
export const DEFAULT_PAWNS: PawnConfig[] = (Object.keys(NAMES) as (keyof typeof FIGURES)[]).map((id) => ({
  id, name: NAMES[id], ...FIGURES[id],
}));

/** Les pions proposés pour ce fichier de configuration. */
export function pawnsOf(config: Pick<GameConfig, "theme">): PawnConfig[] {
  const own = config.theme?.pawns;
  return own && own.length >= MAX_PLAYERS ? own : DEFAULT_PAWNS;
}
