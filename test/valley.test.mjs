import { test } from "node:test";
import assert from "node:assert/strict";
import { World } from "../dist/world.js";

test("enchanted terrain is stable across frames and rebuilt on resize or palette change", (t) => {
  class Path {
    points = [];
    moveTo(x, y) { this.points.push([x, y]); }
    lineTo(x, y) { this.points.push([x, y]); }
    closePath() {}
  }
  const original = globalThis.Path2D;
  t.after(() => {
    if (original === undefined) delete globalThis.Path2D;
    else globalThis.Path2D = original;
  });
  globalThis.Path2D = Path;
  const size = { width: 390, height: 844 };
  const world = new World(size, { gridColor: null });
  const first = world.valleyPaths;
  assert.ok(first.forest.points.length > 0);
  assert.ok(first.forest.points.flat().every(Number.isFinite));
  world.update(16);
  world.resize(size);
  assert.equal(world.valleyPaths, first);
  world.setRealistic(true);
  assert.equal(world.valleyPaths, undefined);
  world.setRealistic(false);
  assert.deepEqual(world.valleyPaths, first);
  world.resize({ width: 1200, height: 600 });
  assert.notDeepEqual(world.valleyPaths, first);
  assert.equal(new World(size, { landscape: false, gridColor: null }).valleyPaths, undefined);
});
