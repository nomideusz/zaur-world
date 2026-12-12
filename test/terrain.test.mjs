import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchTerrain, terrainSeed } from "../dist/terrain.js";
import { shapeRidge } from "../dist/valley.js";
import { solarLift } from "../dist/sky-math.js";

test("one terrain request preserves bearing and distance at the dateline", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async url => {
    calls++;
    const lat = url.searchParams.get("latitude").split(",").map(Number);
    const lon = url.searchParams.get("longitude").split(",").map(Number);
    assert.equal(lat.length, 97);
    assert.ok(lon.every(x => Math.abs(x) <= 180));
    assert.ok(lat[9] < lat[0]);
    return { ok: true, json: async () => ({ elevation: lat.map((_, i) => i) }) };
  });
  const site = await fetchTerrain(67, 179.99, { cache: false });
  assert.equal(calls, 1);
  assert.equal(site.near.length, 17);
  assert.equal(site.far[0], 33);
  assert.equal(site.peaks[16], 81);
  assert.equal(site.coastal, false);
  assert.equal(site.seed, terrainSeed(67, 179.99));
});

test("incomplete samples fall back to procedural terrain", async t => {
  t.mock.method(globalThis, "fetch", async () => ({ ok: true, json: async () => ({ elevation: [null] }) }));
  assert.equal(await fetchTerrain(0, 0, { cache: false }), null);
});

test("the higher side of a transect rises above the observer", () => {
  const ridge = [[0, 100], [50, 100], [100, 100]];
  shapeRidge(ridge, [0, 200], 100, 100, 200, 0.2);
  assert.ok(ridge[0][1] > 100 && ridge[2][1] < 100);
  assert.equal(ridge[1][1], 100);
});

test("the sun takes a lower winter arc in each hemisphere", () => {
  const june = new Date(2026, 5, 21), december = new Date(2026, 11, 21);
  assert.ok(solarLift(june, 52) > solarLift(december, 52));
  assert.ok(solarLift(june, -52) < solarLift(december, -52));
  assert.equal(solarLift(june), 0.59);
});
