import type { JsonValue } from "@earendil-works/pi-ai";
import { Type, type Static } from "typebox";
import { redactSensitiveText, sanitizeUntrustedText } from "./policy.js";
import type {
  AxBatchDetails,
  AxBatchItem,
  AxDetails,
  AxPaginationDetails,
  AxRequestParams,
} from "./types.js";

/** Matches the amount of output Pi's own bash tool hands to codemode scripts. */
export const MAX_STRUCTURED_CONTENT_BYTES = 1024 * 1024;

const paginationSchema = Type.Object({
  state: Type.String({ description: "more, complete, or past_end." }),
  total: Type.Integer(),
  offset: Type.Integer(),
  returned: Type.Integer(),
  nextOffset: Type.Union([Type.Integer(), Type.Null()]),
});

const itemSchema = Type.Object({
  operation: Type.String(),
  source: Type.String(),
  execution: Type.String({ description: "completed, failed, cancelled, or not_started." }),
  outcome: Type.Optional(Type.String({ description: "For example the received HTTP status." })),
  attention: Type.Optional(
    Type.Boolean({ description: "True for HTTP errors and results with diagnostics." }),
  ),
  diagnostic: Type.Optional(Type.String()),
  content: Type.Optional(Type.String({ description: "Untrusted ax output as text." })),
  data: Type.Optional(
    Type.Unknown({
      description: "Untrusted parsed output of fetch, json, and jsonEnvelope requests.",
    }),
  ),
  dataOmitted: Type.Optional(
    Type.Boolean({ description: "True when data was left out because it is over 1 MiB." }),
  ),
  truncated: Type.Optional(
    Type.Boolean({ description: "True when content is incomplete; read fullOutputPath." }),
  ),
  fullOutputPath: Type.Optional(Type.String()),
  pagination: Type.Optional(paginationSchema),
  failureKind: Type.Optional(Type.String()),
  error: Type.Optional(Type.String()),
});

const batchSchema = Type.Object({
  state: Type.String({ description: "complete, cancelled, deadline_exceeded, or setup_failed." }),
  total: Type.Integer(),
  completed: Type.Integer(),
  failed: Type.Integer(),
  unfinished: Type.Integer(),
  error: Type.Optional(Type.String()),
  items: Type.Array(Type.Intersect([Type.Object({ index: Type.Integer() }), itemSchema])),
});

/** What codemode scripts receive: one item for a single request, a batch for `requests`. */
export const axOutputSchema = Type.Union([itemSchema, batchSchema]);

type StructuredOutput = {
  content: string;
  truncated: boolean;
  data?: JsonValue;
  dataOmitted?: true;
};

export type AxStructuredItem = {
  operation: string;
  source: string;
  execution: string;
  outcome?: string;
  attention?: boolean;
  diagnostic?: string;
  content?: string;
  data?: JsonValue;
  dataOmitted?: true;
  truncated?: boolean;
  fullOutputPath?: string;
  pagination?: AxPaginationDetails;
  failureKind?: string;
  error?: string;
};

export type AxStructuredBatch = Omit<Static<typeof batchSchema>, "items"> & {
  items: Array<AxStructuredItem & { index: number }>;
};

function sanitizeString(value: string): string {
  return sanitizeUntrustedText(redactSensitiveText(value));
}

/** Sanitize keys too, numbering keys that become equal so that no entry is lost. */
function sanitizeEntries(entries: Array<[string, JsonValue]>): Array<[string, JsonValue]> {
  const used = new Set<string>();
  const counts = new Map<string, number>();
  return entries.map(([key, value]) => {
    const base = sanitizeString(key);
    let count = counts.get(base) ?? 1;
    let unique = base;
    while (used.has(unique)) {
      count += 1;
      unique = `${base} (${count})`;
    }
    counts.set(base, count);
    used.add(unique);
    return [unique, sanitizeJson(value)];
  });
}

function sanitizeJson(value: JsonValue): JsonValue {
  if (typeof value === "string") return sanitizeString(value);
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(sanitizeJson);
  return Object.fromEntries(sanitizeEntries(Object.entries(value)));
}

/** Parse only output that ax itself formats as JSON, never page text that looks like JSON. */
function parseData(
  params: AxRequestParams,
  stdout: string,
): Pick<StructuredOutput, "data" | "dataOmitted"> {
  if (params.operation !== "fetch" && !params.json && !params.jsonEnvelope) return {};
  // Redaction can shorten the text, so its size says nothing about the size of the data.
  if (Buffer.byteLength(stdout, "utf8") > MAX_STRUCTURED_CONTENT_BYTES) {
    return { dataOmitted: true };
  }
  try {
    // Sanitize after parsing: redacting raw JSON text could break its syntax.
    const data = sanitizeJson(JSON.parse(stdout));
    // Escaping control characters can make the sanitized data larger than its source.
    return Buffer.byteLength(JSON.stringify(data), "utf8") > MAX_STRUCTURED_CONTENT_BYTES
      ? { dataOmitted: true }
      : { data };
  } catch {
    // Output that is not valid JSON is still available verbatim as content.
    return {};
  }
}

export function structureOutput(
  params: AxRequestParams,
  stdout: string,
  safeOutput: string,
): StructuredOutput {
  const bytes = Buffer.from(safeOutput, "utf8");
  if (bytes.length > MAX_STRUCTURED_CONTENT_BYTES) {
    let end = MAX_STRUCTURED_CONTENT_BYTES;
    // Step back over UTF-8 continuation bytes so no character is split.
    while ((bytes[end]! & 0xc0) === 0x80) end -= 1;
    return { content: bytes.toString("utf8", 0, end), truncated: true };
  }
  return { content: safeOutput, truncated: false, ...parseData(params, stdout) };
}

export function structureItem(
  details: AxDetails | AxBatchItem,
  output?: StructuredOutput,
): AxStructuredItem {
  const error = "error" in details ? details.error : undefined;
  return {
    operation: details.operation,
    source: details.source,
    execution: "execution" in details ? details.execution : "completed",
    ...(details.outcome
      ? { outcome: details.outcome.summary, attention: details.outcome.attention }
      : {}),
    ...(details.outcome?.notes ? { diagnostic: details.outcome.notes } : {}),
    ...output,
    ...(details.fullOutputPath ? { fullOutputPath: details.fullOutputPath } : {}),
    ...(details.pagination ? { pagination: details.pagination } : {}),
    ...(details.failure ? { failureKind: details.failure.kind } : {}),
    ...(error ? { error } : {}),
  };
}

export function structureBatch(
  details: AxBatchDetails,
  outputs: ReadonlyMap<number, StructuredOutput>,
): AxStructuredBatch {
  return {
    state: details.state,
    total: details.total,
    completed: details.completed,
    failed: details.failed,
    unfinished: details.unfinished,
    ...(details.error ? { error: details.error } : {}),
    items: details.items.map((item) => ({
      index: item.index,
      ...structureItem(item, outputs.get(item.index)),
    })),
  };
}
