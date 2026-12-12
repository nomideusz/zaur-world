// Zaur faces right. X = cream, S = shade, H = sunlight, B = belly,
// E = eye or mouth, C = cheek, R = warm dorsal scales, . = clear.
export const SPRITE_GRID_W = 20;
export const SPRITE_GRID_H = 18;
export const ZAUR_INK = "#e8e4d8";

const empty = "....................";
const head = [
	empty,
	empty,
	"............HHHHHH..",
	"...........HXXXXXXX.",
	"...........XXEXXXXX.",
	"...........XCXXXXSS.",
	"..........RXXXXBB...",
];
const torso = [
	".......R.HXXXXB.....",
	".....RHHXXXXXXB.....",
	"X..HHXXXXXXSXXBX....",
	"SHXXXXXXXSXXSSB.....",
	".SXXXXXXXXSBBBX.....",
	"...SSXXXXBBBB.......",
];
const feet = [
	".....SXXSSXXB.......",
	".....SXX..SXX.......",
	".....SX....XX.......",
	".....SXXX..SXXX.....",
	empty,
];
const idle = [...head, ...torso, ...feet];

export const SPRITE_FRAMES = {
	idle,
	walk_a: [
		...head, ...torso,
		".....SXXSSXXB.......",
		"....SXX....XX.......",
		"...SXX.....SXX......",
		"...SXXX.....SXXX....",
		empty,
	],
	walk_b: [
		...head, ...torso,
		"......XXSSXXB.......",
		"......XX.SXX........",
		"......XX..SXXX......",
		"......SXXX..........",
		empty,
	],
	look_up: [
		empty,
		"..............HHH...",
		"............HHXXXX..",
		"...........HXEXXXX..",
		"...........XCXXXSS..",
		"..........RXXXBB....",
		"..........HXXXB.....",
		...torso, ...feet,
	],
	happy: [
		...head.slice(0, 3),
		"...........HXXXXXXX.",
		"...........XXEXXXXX.",
		"...........XCXXEEEX.",
		"..........RXXXXBB...",
		...torso, ...feet,
	],
	sad: [
		empty, empty, empty,
		"...........HHHHHH...",
		"..........HXXXXXXX..",
		"..........XXEXXXXX..",
		".........RXCXXXEES..",
		".......R.HXXXXBB....",
		torso[1],
		"....HXXXXXXSXXB.....",
		"X.HHXXXXXSXXSSX.....",
		"SXXXXXXXXXSBBBX.....",
		".SSSSXXXXBBBB.......",
		...feet,
	],
	blink: [
		...head.slice(0, 4),
		"...........XXXXXXXB.",
		"...........XEEBXXSS.",
		head[6], ...torso, ...feet,
	],
	sleep: [
		...Array<string>(10).fill(empty),
		"......R.R...........",
		"....RHHHHH..HHHHHH..",
		"...HXXXXXXHHXXXXXXX.",
		"..HXXXXXXXXXXEEXXXX.",
		"X.XXXXXXXSSXCXXXXSS.",
		"SXXXXXXXSXXXBBSSS...",
		"..SSSSSSSSSSSSS.....",
		empty,
	],
	sit: [
		...Array<string>(5).fill(empty),
		"..........HHHHHH....",
		".........HXXXXXXX...",
		".........XXEXXXXX...",
		".........XCXXXXSS...",
		"........RXXXXBB.....",
		"........HXXXB.......",
		".......RXXXXBX......",
		".......HXXSSBX......",
		".....RHXXXXBB.......",
		"X...HXXXXXXBBB......",
		"SXXXXXXXXSSXXX......",
		"..SSSSSSSSSXXXXX....",
		empty,
	],
	surprise: [
		empty,
		"............HHHHHH..",
		"...........HXXXXXXX.",
		"...........XXEXEXXX.",
		"...........XCXXXXX..",
		"..........RXXXBEE...",
		"..........HXXXBB....",
		...torso, ...feet,
	],
};
export type FrameId = keyof typeof SPRITE_FRAMES;

// Each pose keeps the sweater on the torso, away from the face and tail.
const bands: Record<FrameId, [number, number, number]> = {
	idle: [8, 11, 6], walk_a: [8, 11, 6], walk_b: [8, 11, 6],
	happy: [8, 11, 6], blink: [8, 11, 6], look_up: [8, 11, 6],
	surprise: [8, 11, 6], sad: [9, 11, 6], sit: [11, 14, 8], sleep: [12, 15, 5],
};

const dry: Record<string, string> = {
	X: ZAUR_INK, S: "#a7adb3", B: "#ffedc5", H: "#fffaf0",
	E: "#202738", C: "#ef9b74", R: "#eb8552",
};
const rainy: Record<string, string> = {
	...dry, X: "#b6c3cb", S: "#818eaa", B: "#dccfb9", H: "#e1f4fa", R: "#c97350",
};

export function pixelColor(id: FrameId, x: number, y: number, sweater = false, wet = false): string | undefined {
	const cell = SPRITE_FRAMES[id][y][x];
	const [top, bottom, left] = bands[id];
	if (sweater && y >= top && y <= bottom && x >= left && x <= (id === "sleep" ? 9 : 13)) {
		if (cell === "S") return wet ? "#733744" : "#a6453c";
		if (cell === "X" || cell === "B" || cell === "H") {
			if (y === top || (y === bottom - 1 && x % 3 === 1)) return wet ? "#bc704e" : "#ffbc76";
			return wet ? "#8f4430" : "#c25b3f";
		}
	}
	return (wet ? rainy : dry)[cell];
}
