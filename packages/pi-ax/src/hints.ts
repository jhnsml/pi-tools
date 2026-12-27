import type { AxRequestParams } from "./types.js";

const LOCATE_HINT =
  'Hint: locate matches page text and attribute values (substring match), but this page has no such content. Run operation "outline" to discover headings, or "markdown" to read the page.';
const SELECTOR_HINT =
  'Hint: the top-level CSS selector is invalid. Use a standard CSS selector (for example "main", ".item", "table tr"); run "outline" to discover the page structure.';
const ROW_HINT =
  'Hint: row expressions use comma-separated name=selector or name=selector@attr pairs; bare name= selects the row element itself, name=@attr its attribute (example: "title=, href=a@href"). Do not use $ or jQuery-style syntax.';
const WHERE_HINT =
  "Hint: where filters use comparisons and regex matches such as price > 100 && name ~ /^foo/i, with `col name` for headers with spaces. Do not use CSS selectors or jQuery syntax in where.";

/** Recovery hints for the ax CLI failure modes most often hit by models. */
export function errorHint(stderr: string, params: AxRequestParams): string | undefined {
  if (/\btext not found:/.test(stderr)) return LOCATE_HINT;
  if (/\bselector matched nothing:/.test(stderr)) {
    return 'Hint: the element is absent, or the source is not HTML (JSON and plain-text responses have no DOM). Use "outline" to inspect page structure, or "fetch"/"markdown" for non-HTML sources.';
  }
  // `bad selector: <token>` is emitted for both the top-level CSS selector and
  // selectors inside row expressions; locate the offending token to target the hint.
  const badSelector = stderr.match(/\bbad selector: (\S+)/)?.[1];
  if (badSelector) {
    const inRow = params.row?.includes(badSelector) ?? false;
    const inSelector = params.selector?.includes(badSelector) ?? false;
    if (inRow && !inSelector) return ROW_HINT;
    if (inSelector && !inRow) return SELECTOR_HINT;
    return `${SELECTOR_HINT} If the token comes from the row expression: ${ROW_HINT}`;
  }
  // Expression-parser diagnostics come from malformed --where filters.
  if (
    /\bcannot parse expression\b|\btrailing tokens in expression\b|\bunexpected (?:token in|end of) expression\b|\binvalid regex:/.test(
      stderr,
    )
  ) {
    return WHERE_HINT;
  }
  if (/\bmissing selector\b/.test(stderr)) {
    return 'Hint: this source needs a selector or a display mode; use operation "outline" or "markdown", or provide a selector.';
  }
  return undefined;
}
