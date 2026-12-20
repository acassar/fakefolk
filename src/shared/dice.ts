/** Les deux usages des dés, partagés par le serveur (calcul réel) et l'écran (affichage). */

/** Déplacement : on additionne le d6 et le d4. */
export const moveTotal = (d6: number, d4: number) => d6 + d4;

/** Attaque : les dégâts de base sont l'écart entre le d6 et le d4 (0 = raté). */
export const attackBase = (d6: number, d4: number) => Math.abs(d6 - d4);
