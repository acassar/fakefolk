import { describe, expect, it } from "vitest";
import { attackBase, moveTotal } from "../src/shared/dice";

describe("dés", () => {
  it("additionne pour se déplacer", () => {
    expect(moveTotal(6, 4)).toBe(10);
    expect(moveTotal(1, 1)).toBe(2);
  });
  it("prend l'écart pour attaquer, quel que soit le plus grand dé", () => {
    expect(attackBase(6, 4)).toBe(2);
    expect(attackBase(1, 4)).toBe(3);
    expect(attackBase(3, 3)).toBe(0);
  });
});
