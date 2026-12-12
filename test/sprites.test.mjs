import { test } from "node:test";
import assert from "node:assert/strict";
import { SPRITE_FRAMES, SPRITE_GRID_H, SPRITE_GRID_W, pixelColor } from "../dist/sprite-frames.js";

test("Zaur's poses fit the same grid and keep their silhouette through weather changes", () => {
	for (const [id, rows] of Object.entries(SPRITE_FRAMES)) {
		assert.equal(rows.length, SPRITE_GRID_H, id);
		assert.match(rows[SPRITE_GRID_H - 2], /[^.]/, id);
		for (const [y, row] of rows.entries()) {
			assert.equal(row.length, SPRITE_GRID_W, id);
			for (const [x, cell] of [...row].entries()) {
				for (const wet of [false, true]) {
					for (const sweater of [false, true]) {
						const color = pixelColor(id, x, y, sweater, wet);
						if (cell === ".") assert.equal(color, undefined);
						else assert.match(color, /^#[0-9a-f]{6}$/i, id);
						if (cell === "E") assert.equal(color, pixelColor(id, x, y));
					}
				}
			}
		}
	}
});
