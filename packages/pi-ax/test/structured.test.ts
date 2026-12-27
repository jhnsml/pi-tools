import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Value } from "typebox/value";
import { afterAll, describe, expect, it } from "vite-plus/test";
import extension from "../extensions/ax.js";
import { executeAx, type AxExec } from "../src/execute.js";
import { axOutputSchema, MAX_STRUCTURED_CONTENT_BYTES } from "../src/structured.js";
import { MIN_AX_VERSION } from "../src/types.js";

const outputDirectory = mkdtempSync(join(tmpdir(), "pi-ax-structured-test-"));
const context = { cwd: "/tmp", tempDir: outputDirectory };
afterAll(() => rmSync(outputDirectory, { recursive: true, force: true }));

const source = "https://example.com/page";

function execReturning(respond: (target: string) => { stdout: string; code?: number }): AxExec {
  return async (_command, args) => {
    if (args[0] === "--version") {
      return { stdout: MIN_AX_VERSION, stderr: "", code: 0, killed: false };
    }
    const { stdout, code = 0 } = respond(args[0]!);
    return {
      stdout: code === 0 ? stdout : "",
      stderr: code === 0 ? "" : stdout,
      code,
      killed: false,
    };
  };
}

describe("ax structured output", () => {
  it("declares the schema on the registered tool", () => {
    let tool: ToolDefinition | undefined;
    extension({
      registerTool(definition: ToolDefinition) {
        tool = definition;
      },
    } as ExtensionAPI);
    expect(tool?.outputSchema).toBe(axOutputSchema);
  });

  it("returns plain text without the model-facing records", async () => {
    const result = await executeAx(
      execReturning(() => ({ stdout: "# Title\n\nBody" })),
      { source, operation: "markdown" },
      context,
    );
    expect(result.structuredContent).toMatchObject({
      operation: "markdown",
      source,
      execution: "completed",
      content: "# Title\n\nBody",
      truncated: false,
    });
    expect(result.structuredContent).not.toHaveProperty("data");
    expect(Value.Check(axOutputSchema, result.structuredContent)).toBe(true);
  });

  it("parses JSON output and exposes pagination", async () => {
    const envelope = {
      data: [{ title: "One" }],
      meta: { state: "more", total: 2, offset: 0, returned: 1, next_offset: 1 },
    };
    const result = await executeAx(
      execReturning(() => ({ stdout: JSON.stringify(envelope) })),
      { source, operation: "row", selector: "a", row: "title=", jsonEnvelope: true },
      context,
    );
    expect(result.structuredContent).toMatchObject({
      data: envelope,
      pagination: { state: "more", nextOffset: 1 },
    });
  });

  it("does not parse page text that happens to be JSON", async () => {
    const result = await executeAx(
      execReturning(() => ({ stdout: '{"forged":true}' })),
      { source, operation: "text", selector: "pre" },
      context,
    );
    expect(result.structuredContent).not.toHaveProperty("data");
  });

  it("redacts and sanitizes strings inside parsed data", async () => {
    const report = {
      status: 200,
      ok: true,
      body: { link: "https://user:pass@example.com/?token=abc", text: "\u001b[31mred\u202E" },
    };
    const result = await executeAx(
      execReturning(() => ({ stdout: JSON.stringify(report) })),
      { source, operation: "fetch" },
      context,
    );
    expect(result.structuredContent).toMatchObject({
      data: {
        status: 200,
        body: {
          link: "https://[redacted]@example.com/?token=[redacted]",
          text: "<0x1B>[31mred<U+202E>",
        },
      },
    });
  });

  it("redacts credentials in object keys without dropping colliding entries", async () => {
    const rows = [
      { "/a?token=FAKE_ONE": 1, "/a?token=FAKE_TWO": 2, "/a?token=[redacted] (2)": 3, plain: 4 },
    ];
    const result = await executeAx(
      execReturning(() => ({ stdout: JSON.stringify(rows) })),
      { source, operation: "table", selector: "table", json: true },
      context,
    );
    expect(JSON.stringify(result.structuredContent)).not.toContain("FAKE_");
    const [row] = result.structuredContent.data as Array<Record<string, number>>;
    expect(Object.values(row!).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    expect(row).toMatchObject({ "/a?token=[redacted]": 1, "/a?token=[redacted] (2)": 2, plain: 4 });
  });

  it("omits parsed data over the limit even when redaction shortens the text", async () => {
    // Redacting this header removes the rest of the line from the text, but not from parsed data.
    const stdout = JSON.stringify({
      note: "authorization: x",
      body: "y".repeat(2 * MAX_STRUCTURED_CONTENT_BYTES),
    });
    const result = await executeAx(
      execReturning(() => ({ stdout })),
      { source, operation: "fetch", all: true },
      context,
    );
    expect(result.structuredContent).not.toHaveProperty("data");
    expect(result.structuredContent).toMatchObject({ truncated: false, dataOmitted: true });
  });

  it("omits parsed data that grows past the limit when sanitized", async () => {
    // Each 3-byte control becomes 8 bytes, so 450 KB of input passes 1 MiB only after sanitizing.
    const stdout = JSON.stringify({ note: "authorization: x", text: "\u202E".repeat(150_000) });
    expect(Buffer.byteLength(stdout)).toBeLessThan(MAX_STRUCTURED_CONTENT_BYTES);
    const result = await executeAx(
      execReturning(() => ({ stdout })),
      { source, operation: "fetch", all: true },
      context,
    );
    expect(result.structuredContent).not.toHaveProperty("data");
    expect(result.structuredContent).toMatchObject({ truncated: false, dataOmitted: true });
  });

  it("gives scripts the complete output when the model preview is clipped", async () => {
    const stdout = "line of text\n".repeat(5_000);
    const result = await executeAx(
      execReturning(() => ({ stdout })),
      { source, operation: "markdown", all: true },
      context,
    );
    expect(result.details.truncated).toBe(true);
    expect(result.structuredContent.content).toBe(stdout);
    expect(result.structuredContent.truncated).toBe(false);
    // Pi persists details with the session, so the full text must stay out of them.
    expect(JSON.stringify(result.details).length).toBeLessThan(40_000);
  });

  it("caps very large output on a character boundary and points to the saved copy", async () => {
    const stdout = "é".repeat(MAX_STRUCTURED_CONTENT_BYTES);
    const result = await executeAx(
      execReturning(() => ({ stdout })),
      { source, operation: "fetch", all: true },
      context,
    );
    const { content, truncated, fullOutputPath } = result.structuredContent;
    expect(truncated).toBe(true);
    expect(Buffer.byteLength(content!, "utf8")).toBeLessThanOrEqual(MAX_STRUCTURED_CONTENT_BYTES);
    expect(content).not.toContain("\uFFFD");
    expect(readFileSync(fullOutputPath!, "utf8")).toBe(stdout);
  });

  it("returns every batch item, including failures and unclipped content", async () => {
    const long = "x".repeat(10_000);
    const result = await executeAx(
      execReturning((target) =>
        target.endsWith("/bad")
          ? { stdout: "ax: error: fetch failed: 404 Not Found", code: 1 }
          : { stdout: long },
      ),
      {
        requests: [
          { source: "https://example.com/good", operation: "markdown" },
          { source: "https://example.com/bad", operation: "markdown" },
        ],
      },
      context,
    );
    expect(result.structuredContent).toMatchObject({
      state: "complete",
      total: 2,
      completed: 1,
      failed: 1,
      unfinished: 0,
      items: [
        { index: 0, execution: "completed", content: long, truncated: false },
        { index: 1, execution: "failed", failureKind: "process" },
      ],
    });
    expect(result.structuredContent.items[1]?.error).toContain("404 Not Found");
    expect(Value.Check(axOutputSchema, result.structuredContent)).toBe(true);
  });
});
