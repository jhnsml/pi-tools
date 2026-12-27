import { setTimeout as delay } from "node:timers/promises";

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Read `npm view <name> versions --json`. Anything but a clear version list is an error. */
export function parseVersions(name, { status, stdout }) {
  const response = parseJson(stdout);
  if (status !== 0) {
    const code = response?.error?.code ?? `exit ${status}`;
    if (code === "E404") {
      throw new Error(
        `${name} is not in the registry, or this account cannot see it. Trusted publishing needs an existing package: publish the first version manually, then rerun.`,
      );
    }
    throw new Error(`Registry lookup for ${name} failed: ${code}. Nothing was published.`);
  }
  // npm prints a bare string when there is exactly one version.
  const versions = typeof response === "string" ? [response] : response;
  if (
    !Array.isArray(versions) ||
    versions.length === 0 ||
    versions.some((version) => typeof version !== "string")
  ) {
    throw new Error(`Registry lookup for ${name} returned an unexpected response.`);
  }
  return versions;
}

/** Return the packages whose exact version is absent. Every lookup finishes before any publish. */
export function planPublication(packages, lookup) {
  const checked = packages.map((item) => ({
    item,
    versions: parseVersions(item.name, lookup(item.name)),
  }));
  return checked
    .filter(({ item, versions }) => !versions.includes(item.version))
    .map(({ item }) => item);
}

/** Targets whose provenance must be checked, whether this run or an earlier one published them. */
export function requireProvenance(packages, legacyVersions) {
  return packages.filter(({ name, version }) => !legacyVersions.has(`${name}@${version}`));
}

/** Wait until the registry serves the exact version with provenance; new versions can lag. */
export async function verifyPublished(
  { name, version },
  lookupAttestations,
  { attempts = 12, wait = () => delay(5_000) } = {},
) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const { status, stdout } = lookupAttestations(`${name}@${version}`);
    if (status === 0 && parseJson(stdout)?.provenance) return;
    if (attempt < attempts) await wait();
  }
  throw new Error(
    `${name}@${version} is not visible in the registry with provenance. Check npm before you retry.`,
  );
}
