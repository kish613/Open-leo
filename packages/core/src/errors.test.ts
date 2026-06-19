import { describe, it, expect } from "vitest";
import { ToolError } from "./errors.js";

describe("ToolError", () => {
  it("is an Error with its message preserved", () => {
    const err = new ToolError("phone is required");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("ToolError");
    expect(err.message).toBe("phone is required");
  });
});
