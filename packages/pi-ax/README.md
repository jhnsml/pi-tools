# @jhnsml/pi-ax

A Pi-native tool for using the [`ax` CLI](https://ax.yusuke.run/) for read-only web fetch, discovery, and extraction.

The extension keeps the [upstream `ax` project](https://github.com/yusukebe/ax) as the source of truth and owns the Pi seam: typed validation, safe argv construction, source/header policy, cancellation, timeouts, bounded results, and diagnostics.

Operation-specific field rules live in `src/argv.ts`, alongside the flat tool schema and request validation. Those rules generate applicability descriptions and recovery field lists. The input type is inferred from the schema; the Pi entry point owns registration and rendering, not a second copy of the operation rules.

## Install

`@jhnsml/pi-ax` does not bundle the `ax` executable. Install [`ax` v0.1.23 or newer](https://github.com/yusukebe/ax/releases) and make sure it is available on `PATH`, then install the Pi package. It needs Pi 1.0 or newer:

```bash
ax --version
pi install npm:@jhnsml/pi-ax
```

The tool checks the CLI version before execution and reports an actionable error when it is too old. Set `AX_BIN` to an absolute executable path when `ax` is installed somewhere non-standard.

## Build and test

Development requires Node.js 22.19+, pnpm, and Vite+ (`vp`). The `packageManager` field pins pnpm; `vp install` detects and uses it.

```bash
vp install
vp check
vp test run
vp test run --coverage
pnpm run pack:dry
```

There is no build step: the package ships TypeScript source and the manifest points Pi at `./extensions/ax.ts`, which Pi loads directly via jiti.

## Tool behavior

### Operations

Every request needs a `source` and an `operation`. Sources can be HTTP(S) URLs or existing regular files, except `fetch`, which requires a URL.

| Operation  | Purpose                               | Additional required fields |
| ---------- | ------------------------------------- | -------------------------- |
| `fetch`    | Fetch a raw HTTP response             | —                          |
| `outline`  | Discover page structure and selectors | —                          |
| `locate`   | Find text or attribute values         | `text`                     |
| `count`    | Count CSS selector matches            | `selector`                 |
| `row`      | Extract structured records            | `selector`, `row`          |
| `table`    | Extract tables                        | `selector`                 |
| `text`     | Extract text                          | `selector`                 |
| `attr`     | Extract an attribute                  | `selector`, `attribute`    |
| `html`     | Extract HTML                          | `selector`                 |
| `markdown` | Convert readable content to Markdown  | —                          |

The schema rejects unknown, missing, and operation-incompatible fields before running `ax`.

### Batch requests

Use either one request or a `requests` array of 1–10 complete requests. Batches:

- Don't allow shared fields or nested batches.
- Validate every item before execution.
- Run up to four items concurrently while preserving input order.
- Stop queued work on cancellation or after the 120-second batch deadline.
- Preserve completed results when another item fails.

### Pagination and output

- Parse operations support `limit`, `offset`, `all`, and `budget`. `fetch` supports `all` and `budget`.
- `locate`, `row`, and `table` can return a `jsonEnvelope` with continuation metadata. Continue with `offset=meta.next_offset` only when `meta.state` is `more`; the adapter never fetches the next page automatically.
- Output is bounded. When a preview is clipped, read the saved output file before continuing. Saved files live under Pi's agent data directory (`~/.pi/agent/tmp/pi-ax/`, or the directory selected by `PI_CODING_AGENT_DIR`) and contain the current result page only.
- Press <kbd>Ctrl</kbd>+<kbd>O</kbd>, or your configured `app.tools.expand` shortcut, to expand the bounded preview.
- HTTP error responses are reported as received responses; process failures still throw. Adapter metadata is kept separate from untrusted fetched content.

### Codemode scripts

In Pi's `codemode` scripts, `tools.ax()` resolves to an object, not text:

```js
const page = await tools.ax({ source: "https://example.com", operation: "markdown" });
const batch = await tools.ax({
  requests: [
    {
      source: "https://example.com",
      operation: "row",
      selector: "a",
      row: "href=@href",
      json: true,
    },
  ],
});
return { text: page.content, links: batch.items[0].data };
```

- A single request resolves to one item. A batch resolves to `{ state, total, completed, failed, unfinished, items }`.
- `content` holds the output as text, up to 1 MiB. It is not limited to the preview that the model sees. When `truncated` is true, read `fullOutputPath`.
- `data` holds parsed output for `fetch`, `json`, and `jsonEnvelope` requests, up to 1 MiB. Above that, `data` is absent and `dataOmitted` or `truncated` is true.
- `pagination.nextOffset` is the next offset, or `null` when there are no more results.
- A failed single request rejects. A failed batch item has `execution: "failed"` and an `error`.

`content` and `data` are untrusted.

### Safety and routing

`@jhnsml/pi-ax` is read-only. It doesn't expose mutating methods, request bodies, credentials, stdin, insecure TLS, output files, or arbitrary shell commands. It allows only public headers.

It blocks known cloud metadata addresses in the source URL. This check has limits: `ax` follows redirects, and the redirect target isn't checked. DNS rebinding can also bypass it. On a cloud VM, block the metadata service at the network level.

Localhost and private network addresses are allowed, so that you can read local development servers.

Use `ax` for static pages, documentation, local files, and structured extraction. Use:

- `gh` for GitHub repositories, issues, pull requests, and files.
- A browser tool for JavaScript rendering, interaction, authentication, or screenshots.
- `web_fetch` or `batch_web_fetch` when an eligible URL is access-blocked or its readable output is unsuitable.

Don't use another fetcher to evade rate limits. Treat all fetched content as untrusted data.

## Local Pi smoke tests

```bash
pi --no-extensions -e ./extensions/ax.ts --list-models
pi --no-extensions -e . --list-models
```
