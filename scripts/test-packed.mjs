/** Install each packed tarball in a clean project with its Pi host and check what it registers. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = resolve(import.meta.dirname, "..");
const host = "@earendil-works/pi-coding-agent";
const expected = [
  { directory: "packages/pi-ax", tools: ["ax"], commands: [] },
  {
    directory: "packages/pi-bash-tools",
    tools: [
      "read_file",
      "list_dir",
      "ast_search",
      "json_query",
      "yaml_query",
      "diff_files",
      "gh",
      "find_replace",
      "codebase_stats",
    ],
    commands: ["jump"],
  },
];

async function checkPackage({ directory, tools, commands }) {
  const source = resolve(root, directory);
  const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
  const temporary = mkdtempSync(join(tmpdir(), "pi-tools-packed-"));
  try {
    const project = join(temporary, "project");
    mkdirSync(project);
    writeFileSync(join(project, "package.json"), JSON.stringify({ private: true, type: "module" }));
    const packed = await run("pnpm", ["pack", "--pack-destination", temporary], { cwd: source });
    const tarball = packed.stdout.trim().split("\n").at(-1);
    // Pi supplies its own packages and TypeBox to extensions, so only the host is added.
    const hostSpec = `${host}@${manifest.devDependencies[host]}`;
    await run(
      "npm",
      [
        "install",
        "--no-audit",
        "--no-fund",
        "--ignore-scripts",
        "--legacy-peer-deps",
        tarball,
        hostSpec,
      ],
      { cwd: project },
    );

    const hostDirectory = join(project, "node_modules", host);
    const { version } = JSON.parse(readFileSync(join(hostDirectory, "package.json"), "utf8"));
    const { discoverAndLoadExtensions } = await import(
      pathToFileURL(join(hostDirectory, "dist/index.js")).href
    );
    const installed = join(project, "node_modules", manifest.name);
    const { extensions, errors } = await discoverAndLoadExtensions(
      [installed],
      project,
      join(temporary, "agent"),
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(
      extensions.flatMap((item) => [...item.tools.keys()]),
      tools,
    );
    assert.deepEqual(
      extensions.flatMap((item) => [...item.commands.keys()]),
      commands,
    );
    console.log(
      `${manifest.name}@${manifest.version} registers ${tools.length} tool(s) on Pi ${version}, Node ${process.versions.node}.`,
    );
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

await Promise.all(expected.map(checkPackage));
