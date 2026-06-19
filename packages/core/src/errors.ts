/** A user-safe error from a tool: its message is shown to the end user verbatim. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}
