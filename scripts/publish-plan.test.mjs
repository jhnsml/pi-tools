import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseVersions,
  planPublication,
  requireProvenance,
  verifyPublished,
} from "./publish-plan.mjs";

const packages = [
  { name: "@scope/a", version: "0.1.1" },
  { name: "@scope/b", version: "0.1.1" },
];
const found = (...versions) => ({ status: 0, stdout: JSON.stringify(versions) });
const failed = (code) => ({
  status: 1,
  stdout: JSON.stringify({ error: { code, summary: code } }),
});
const pending = (lookup) => planPublication(packages, lookup).map(({ name }) => name);

test("skips versions the registry already has", () => {
  assert.deepEqual(
    pending(() => found("0.1.0", "0.1.1")),
    [],
  );
});

test("skips an existing version when a newer one is latest", () => {
  assert.deepEqual(
    pending(() => found("0.1.1", "0.1.2")),
    [],
  );
});

test("publishes only the absent version when a release is retried", () => {
  assert.deepEqual(
    pending((name) => (name === "@scope/a" ? found("0.1.0", "0.1.1") : found("0.1.0"))),
    ["@scope/b"],
  );
});

test("accepts npm's bare string for a single version", () => {
  assert.deepEqual(parseVersions("a", { status: 0, stdout: '"0.1.0"' }), ["0.1.0"]);
});

for (const code of ["E503", "E401", "ECONNREFUSED"]) {
  test(`stops on ${code}`, () => {
    assert.throws(() => pending(() => failed(code)), new RegExp(`@scope/a.*${code}`));
  });
}

test("stops when only the second lookup fails", () => {
  assert.throws(
    () => pending((name) => (name === "@scope/a" ? found("0.1.0") : failed("E503"))),
    /@scope\/b/,
  );
});

test("stops on a missing package with first-publication instructions", () => {
  assert.throws(() => pending(() => failed("E404")), /first version/);
});

for (const stdout of ["", "not json", "{}", "[]", "[1]", "null"]) {
  test(`stops on an unusable response: ${JSON.stringify(stdout)}`, () => {
    assert.throws(() => pending(() => ({ status: 0, stdout })), /unexpected response/);
  });
}

test("waits for a published version and its provenance to appear", async () => {
  const provenance = JSON.stringify({
    provenance: { predicateType: "https://slsa.dev/provenance/v1" },
  });
  const responses = [failed("E404"), { status: 0, stdout: "" }, { status: 0, stdout: provenance }];
  let waits = 0;
  await verifyPublished(packages[0], () => responses.shift(), { wait: async () => (waits += 1) });
  assert.equal(waits, 2);
});

test("fails when provenance never appears", async () => {
  await assert.rejects(
    verifyPublished(packages[0], () => ({ status: 0, stdout: "" }), {
      wait: async () => {},
      attempts: 3,
    }),
    /@scope\/a@0\.1\.1.*provenance/,
  );
});

test("requires provenance for every target version except listed legacy ones", () => {
  const targets = [...packages, { name: "@scope/a", version: "0.2.0" }];
  assert.deepEqual(requireProvenance(targets, new Set(["@scope/a@0.1.1"])), [
    { name: "@scope/b", version: "0.1.1" },
    { name: "@scope/a", version: "0.2.0" },
  ]);
});
