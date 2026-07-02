import { describe, it, expect } from "vitest";
import { createDefaultMatcher } from "./matcher.js";

const m = createDefaultMatcher();

describe("createDefaultMatcher", () => {
  it("produces an order-independent, stopword-free signature", () => {
    expect(m.signature("How many open deals?")).toBe(m.signature("open deals — how many"));
    expect(m.signature("How many open deals?")).toBe("deals open");
  });

  it("scores paraphrases high and unrelated queries low", () => {
    expect(m.similarity("list open deals", "open deals list")).toBe(1);
    expect(m.similarity("how many open deals", "count of open deals")).toBeGreaterThanOrEqual(0.5);
    expect(m.similarity("open deals", "weather today")).toBe(0);
  });

  it("returns 0 when either query has no content tokens", () => {
    expect(m.similarity("the a of", "to is are")).toBe(0);
    expect(m.similarity("open deals", "the a of")).toBe(0);
  });
});
