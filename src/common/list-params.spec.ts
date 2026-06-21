import { parsePage, parseLimit, parseSort } from "./list-params";

describe("list-params", () => {
  describe("parsePage", () => {
    it("accepts a valid page", () => expect(parsePage(3)).toBe(3));
    it("floors and clamps to >= 1", () => {
      expect(parsePage(0)).toBe(1);
      expect(parsePage(-5)).toBe(1);
      expect(parsePage(2.9)).toBe(2);
    });
    it("defaults garbage to 1", () => {
      expect(parsePage("abc" as unknown as number)).toBe(1);
      expect(parsePage(undefined)).toBe(1);
    });
  });

  describe("parseLimit", () => {
    it("accepts a value within range", () => expect(parseLimit(50)).toBe(50));
    it("caps at the max (DoS guard)", () => expect(parseLimit(1_000_000)).toBe(100));
    it("defaults garbage/non-positive", () => {
      expect(parseLimit("x" as unknown as number)).toBe(20);
      expect(parseLimit(0)).toBe(20);
      expect(parseLimit(-1)).toBe(20);
    });
    it("respects a custom max/fallback", () => expect(parseLimit(999, 10, 5)).toBe(10));
  });

  describe("parseSort", () => {
    it("honors a whitelisted column", () =>
      expect(parseSort("name", "asc", ["name"], { id: "desc" })).toEqual({ name: "asc" }));
    it("falls back for non-whitelisted columns (no injection)", () =>
      expect(parseSort("password; DROP", "asc", ["name"], { id: "desc" })).toEqual({ id: "desc" }));
    it("defaults dir to desc", () =>
      expect(parseSort("name", "weird", ["name"], { id: "desc" })).toEqual({ name: "desc" }));
  });
});
