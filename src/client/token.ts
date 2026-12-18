/**
 * Jeton aléatoire de 32 caractères hexadécimaux (128 bits).
 * `crypto.randomUUID` n'existe qu'en contexte sécurisé (HTTPS ou localhost) ;
 * `crypto.getRandomValues` est disponible partout, y compris sur un site servi en HTTP.
 */
export function newToken(c: Pick<Crypto, "getRandomValues"> = globalThis.crypto): string {
  const bytes = c.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
