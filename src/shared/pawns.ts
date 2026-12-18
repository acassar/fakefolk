import type { GameConfig, PawnConfig } from "./types";
import { MAX_PLAYERS } from "./config";

const svg = (inner: string) => `<svg viewBox="0 0 24 24" fill="black">${inner}</svg>`;

/**
 * Pions par défaut : 10 silhouettes pleines, faciles à distinguer même petites ou sans les couleurs.
 * Un thème peut fournir les siens (`theme.pawns`, au moins un par place autour de la table).
 */
export const DEFAULT_PAWNS: PawnConfig[] = [
  { id: "couronne", name: "Couronne", icon: svg('<path d="M3 8l4.5 3.5L12 4l4.5 7.5L21 8l-2 11H5z"/>') },
  { id: "etoile", name: "Étoile", icon: svg('<path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"/>') },
  { id: "lune", name: "Lune", icon: svg('<path d="M15 3a9 9 0 1 0 6 15.5A8 8 0 0 1 15 3z"/>') },
  { id: "eclair", name: "Éclair", icon: svg('<path d="M14 2L4 14h7l-2 8 11-13h-7z"/>') },
  { id: "flamme", name: "Flamme", icon: svg('<path d="M12 2c1 4 6 6.5 6 12a6 6 0 0 1-12 0c0-3 1.5-4.5 2.5-6 .5 2 1.5 3 2.5 3-.5-3 0-6 1-9z"/>') },
  { id: "coeur", name: "Cœur", icon: svg('<path d="M12 21S3 15.5 3 9a4.5 4.5 0 0 1 9-1.5A4.5 4.5 0 0 1 21 9c0 6.5-9 12-9 12z"/>') },
  {
    id: "trefle", name: "Trèfle",
    icon: svg('<circle cx="12" cy="7" r="4"/><circle cx="7" cy="13" r="4"/><circle cx="17" cy="13" r="4"/><path d="M11 13h2l1.5 8h-5z"/>'),
  },
  {
    id: "ancre", name: "Ancre",
    icon: svg('<path fill-rule="evenodd" d="M12 2a3 3 0 0 1 1.2 5.75V9H16v2h-2.8v8.4A6.5 6.5 0 0 0 18.4 14H16.5l3-3.5 3 3.5h-2.1A8.5 8.5 0 0 1 3.6 14H1.5l3-3.5 3 3.5H5.6a6.5 6.5 0 0 0 5.2 5.4V11H8V9h2.8V7.75A3 3 0 0 1 12 2zm0 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/>'),
  },
  {
    id: "champignon", name: "Champignon",
    icon: svg('<path d="M12 3C6.5 3 2.5 7 2.5 11.5c0 .8.7 1.5 1.5 1.5h16c.8 0 1.5-.7 1.5-1.5C21.5 7 17.5 3 12 3z"/><path d="M9 14h6l.8 6a1.5 1.5 0 0 1-1.5 1.7H9.7A1.5 1.5 0 0 1 8.2 20z"/>'),
  },
  { id: "diamant", name: "Diamant", icon: svg('<path d="M7 3h10l5 6-10 12L2 9z"/>') },
];

/** Les pions proposés pour ce fichier de configuration. */
export function pawnsOf(config: Pick<GameConfig, "theme">): PawnConfig[] {
  const own = config.theme?.pawns;
  return own && own.length >= MAX_PLAYERS ? own : DEFAULT_PAWNS;
}
