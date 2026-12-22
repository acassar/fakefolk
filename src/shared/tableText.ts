/*
 * Les textes d'un thème qui changent avec la taille de la table : « {4-5:une fois|6+:deux fois} ».
 * Seule la tranche de la partie en cours est montrée aux joueurs.
 */

import { MAX_PLAYERS, MIN_PLAYERS } from "./config";
import { inRange } from "./powers";

const BY_TABLE = /\{(\d+(?:-\d+|\+)?:[^{}]*)\}/g;

const choices = (body: string) => body.split("|").map((part) => {
  const colon = part.indexOf(":");
  return { range: part.slice(0, Math.max(colon, 0)), text: part.slice(colon + 1) };
});

/** Le texte tel qu'on le lit à une table de `players` joueurs (avant le minimum, comme au minimum). */
export function textAt(text: string, players: number): string {
  const n = Math.max(players, MIN_PLAYERS);
  return text.replace(BY_TABLE, (_, body: string) => choices(body).find((c) => inRange(c.range, n))?.text ?? "");
}

/** Une copie de `value` où chaque texte est passé par `change`. */
function mapStrings<T>(value: T, change: (s: string) => string): T {
  if (typeof value === "string") return change(value) as T;
  if (Array.isArray(value)) return value.map((x) => mapStrings(x, change)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, change)])) as T;
}

/** Le thème tel qu'on l'affiche à une table de `players` joueurs. */
export const atTable = <T>(config: T, players: number): T => mapStrings(config, (s) => textAt(s, players));

/** Passages « {…} » mal écrits : une taille de table n'y trouverait pas son texte. */
export function tableTextErrors(config: unknown): string[] {
  const errors: string[] = [];
  const sizes = Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, i) => MIN_PLAYERS + i);
  mapStrings(config, (s) => {
    for (const [passage, body] of s.matchAll(BY_TABLE))
      if (!sizes.every((n) => choices(body!).some((c) => inRange(c.range, n))))
        errors.push(`Texte « ${passage} » : il faut « {4-5:…|6+:…} », avec une tranche pour chaque taille de table.`);
    return s;
  });
  return errors;
}
