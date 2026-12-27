import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { planPublication, requireProvenance, verifyPublished } from "./publish-plan.mjs";

// Published before trusted publishing worked. Never add a version here to get past a failure.
const versionsWithoutProvenance = new Set(["@jhnsml/pi-ax@0.1.1", "@jhnsml/pi-bash-tools@0.1.1"]);

const dryRun = process.argv.includes("--dry-run");
if (!dryRun && process.env.CI !== "true") {
  throw new Error("Package publishing is restricted to CI; pass --dry-run for a local check.");
}

const root = resolve(import.meta.dirname, "..");
const artifactDirectory = resolve(root, ".artifacts/packages");
const packages = ["packages/pi-ax", "packages/pi-bash-tools"].map((relativeDirectory) => {
  const directory = resolve(root, relativeDirectory);
  const manifest = JSON.parse(readFileSync(resolve(directory, "package.json"), "utf8"));
  return {
    directory,
    name: manifest.name,
    version: manifest.version,
    registry: manifest.publishConfig.registry,
  };
});

function npmView(spec, field) {
  const { registry } = packages.find(({ name }) => spec === name || spec.startsWith(`${name}@`));
  const result = spawnSync("npm", ["view", spec, field, "--json", "--registry", registry], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.error) throw result.error;
  return result;
}

const pending = planPublication(packages, (name) => npmView(name, "versions"));
for (const item of packages) {
  if (!pending.includes(item)) {
    console.log(`${item.name}@${item.version} is already published; skipping.`);
  } else if (dryRun) {
    console.log(`Would publish ${item.name}@${item.version}.`);
  }
}

if (!dryRun) {
  mkdirSync(artifactDirectory, { recursive: true });
  for (const { directory, name } of pending) {
    const packOutput = execFileSync("pnpm", ["pack", "--pack-destination", artifactDirectory], {
      cwd: directory,
      encoding: "utf8",
    }).trim();
    const tarball = packOutput.split("\n").at(-1);
    if (!tarball) throw new Error(`pnpm pack did not return a tarball for ${name}`);

    execFileSync("npm", ["publish", tarball, "--access", "public"], {
      cwd: root,
      stdio: "inherit",
    });
  }
  // Include versions from earlier runs: a retry must not hide a failed verification.
  for (const item of requireProvenance(packages, versionsWithoutProvenance)) {
    await verifyPublished(item, (spec) => npmView(spec, "dist.attestations"));
    console.log(`Verified ${item.name}@${item.version} with provenance.`);
  }
}
