import { describe, expect, it } from "vitest";
import { newToken } from "../src/client/token";

describe("jeton du navigateur", () => {
  it("n'a besoin que de getRandomValues (site servi en HTTP)", () => {
    const httpCrypto = { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) };
    const t = newToken(httpCrypto);
    // Même format que celui accepté par le serveur.
    expect(t).toMatch(/^[\w-]{16,64}$/);
    expect(t).toHaveLength(32);
    expect(newToken(httpCrypto)).not.toBe(t);
  });
});
