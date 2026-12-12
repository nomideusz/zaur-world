// Run after the TypeScript build. The app icon uses the same face and
// palette as the in-world dinosaur, framed by a dusk sky and a rising sun.
import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { pixelColor } from "../dist/sprite-frames.js";

function portrait(x, y) {
	const col = Math.floor(x) + 5;
	const row = Math.floor(y) - 3;
	if (row >= 2 && col < 20 && y < 14) {
		const color = pixelColor("idle", col, row, true);
		if (color) return color;
	}
	if (y >= 14 && x < 9) return y < 15 ? "#ffbc76" : "#d96241";
	if ((x - 5.3) ** 2 + (y - 6.4) ** 2 < 2.85 ** 2) return "#ffbb72";
	if (Math.abs(x - 11.6) + Math.abs(y - 2.75) < 0.9) return "#fff2ce";
	const t = Math.min(1, y / 16);
	return [25 + 87*t, 43 + 54*t, 79 + 69*t].map(Math.round);
}

function uint(n) {
	const b = Buffer.alloc(4);
	b.writeUInt32BE(n);
	return b;
}

function chunk(type, bytes) {
	const data = Buffer.concat([Buffer.from(type), bytes]);
	return Buffer.concat([uint(bytes.length), data, uint(crc32(data))]);
}

function png(size) {
	const pixels = Buffer.alloc((size * 3 + 1) * size);
	let pos = 0;
	for (let y = 0; y < size; y++) {
		pos++; // PNG filter 0
		for (let x = 0; x < size; x++) {
			const c = portrait((x + 0.5) * 16 / size, (y + 0.5) * 16 / size);
			if (typeof c === "string") pixels.write(c.slice(1), pos, 3, "hex");
			else pixels.set(c, pos);
			pos += 3;
		}
	}
	return Buffer.concat([
		Buffer.from("89504e470d0a1a0a", "hex"),
		chunk("IHDR", Buffer.concat([uint(size), uint(size), Buffer.from([8, 2, 0, 0, 0])])),
		chunk("IDAT", deflateSync(pixels)),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

for (const [name, size] of [["favicon-32", 32], ["apple-touch-icon", 180], ["icon-192", 192], ["icon-512", 512]]) {
	writeFileSync(new URL("../demo/public/icons/" + name + ".png", import.meta.url), png(size));
}
