import test from "node:test";
import assert from "node:assert/strict";

const { compareSemver, needsUpdate } = await import("../src/update-check.js");

test("compareSemver compare segment par segment", () => {
  assert.equal(compareSemver("2.3.20", "2.3.20"), 0);
  assert.equal(compareSemver("2.4.0", "2.3.20"), 1);
  assert.equal(compareSemver("2.3.20", "2.4.0"), -1);
  assert.equal(compareSemver("2.3.9", "2.3.10"), -1);
  assert.equal(compareSemver("10.0.0", "9.9.9"), 1);
  assert.equal(compareSemver("2.3", "2.3.0"), 0);
  assert.equal(compareSemver("v2.3.21", "2.3.20"), 1);
});

test("norme 10 > 9 (comparaison numerique, pas lexicale)", () => {
  assert.ok(compareSemver("2.3.10", "2.3.9") > 0);
  assert.ok(compareSemver("2.10.0", "2.9.0") > 0);
});

test("needsUpdate : strictement plus recente uniquement", () => {
  assert.equal(needsUpdate("2.4.0", "2.3.20"), true);
  assert.equal(needsUpdate("2.3.21", "2.3.20"), true);
  assert.equal(needsUpdate("2.3.20", "2.3.20"), false);
  assert.equal(needsUpdate("2.3.19", "2.3.20"), false);
});

test("needsUpdate : versions invalides ou inconnues -> false", () => {
  assert.equal(needsUpdate(undefined, "2.3.20"), false);
  assert.equal(needsUpdate("2.3.21", "unknown"), false);
  assert.equal(needsUpdate("latest", "2.3.20"), false);
  assert.equal(needsUpdate("2.x.0", "2.3.20"), false);
  assert.equal(needsUpdate("", ""), false);
});
