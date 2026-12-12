import { lerpRGB, rgbToCss, type RGB } from "./color.js";
import type { TerrainProfile } from "./terrain.js";
import { hillPath } from "./hills.js";

type Ridge = Array<[number, number]>;

// Vary the tree line in stands, leaving open saddles between them.
// Geometry stays fixed while forecast scrubbing changes the light.
function treeLine(ridge: Ridge, size: number, seed: number): Path2D {
  const path = new Path2D();
  const phase = seed % 7;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const width = ridge[ridge.length - 1][0];
  const step = Math.max(2, size * 0.19, width / 440);
  let i = 1;
  for (let x = 0; x < width; x += step * (0.65 + rand())) {
    while (ridge[i][0] < x) i++;
    const [a, b] = ridge[i - 1];
    const [c, d] = ridge[i];
    const y = b + (d - b) * (x - a) / (c - a) + 1;
    const stand = 0.45 + 0.38 * Math.cos(x / width * 19 + phase) + 0.22 * Math.sin(x / width * 47);
    const h = size * stand * (0.35 + rand() * 0.72);
    if (h < 2) continue;
    const r = h * (0.13 + rand() * 0.1);
    path.moveTo(x, y - h);
    for (const side of [1, -1]) {
      if (side < 0) path.moveTo(x, y - h);
      for (let j = 1; j <= 3; j++) {
        const dx = side * r * j / 3;
        const base = y - h * (3 - j) * 0.27;
        path.lineTo(x + dx, base);
        path.lineTo(x + dx * 0.45, base - h * 0.06);
      }
      path.lineTo(x, y);
      path.closePath();
    }
  }
  return path;
}

export function valley(width: number, height: number, near: Ridge, seed = 0, terrain?: TerrainProfile | null) {
  const scale = Math.min(height, width * 1.25);
  const front = hillPath(174 + seed, height * 0.91, height * 0.052, 15, width);
  // Follow the near ridge so the meadow cannot float above steep terrain.
  const meadow = new Path2D();
  meadow.moveTo(0, height);
  for (const [x, y] of near) {
    const u = x / width;
    const rise = 0.074 + 0.036 * Math.sin(6 * u - 1) + 0.012 * Math.cos(13 * u);
    meadow.lineTo(x, y + height * rise);
  }
  meadow.lineTo(width, height);
  meadow.closePath();
  const slope = new Path2D();
  slope.moveTo(0, height);
  for (const [x, y] of front) slope.lineTo(x, y);
  slope.lineTo(width, height);
  slope.closePath();
  const caps = new Path2D();
  const bare = Math.abs(terrain?.latitude ?? 0) >= 68 || (terrain?.elevation ?? 0) >= 2800;
  const forest = bare ? new Path2D() : treeLine(front, scale * 0.135, 47 + seed);
  if (terrain && !bare && scale > 0) {
    const latitude = Math.abs(terrain.latitude ?? 50);
    grove(forest, caps, front, scale, seed, latitude > 54 || terrain.relief > 550);
  }
  return {
    meadow,
    distant: bare ? new Path2D() : treeLine(near, scale * 0.042, 891 + seed),
    forest,
    caps,
    slope,
  };
}

export function paintValley(
  ctx: CanvasRenderingContext2D, paths: ReturnType<typeof valley>,
  height: number, near: RGB, day: number, snow: number
): void {
  const shade = lerpRGB(near, [5, 12, 32], 0.38 + 0.2 * snow);
  const grass = ctx.createLinearGradient(0, height * 0.76, 0, height * 0.94);
  grass.addColorStop(0, rgbToCss(lerpRGB(near, [191, 207, 108], day * 0.19 * (1 - snow))));
  grass.addColorStop(1, rgbToCss(lerpRGB(near, shade, 0.63 - snow * 0.36)));
  ctx.fillStyle = grass;
  ctx.fill(paths.meadow);
  const trees = ctx.createLinearGradient(0, height * 0.78, 0, height * 0.96);
  trees.addColorStop(0, rgbToCss(shade));
  trees.addColorStop(1, rgbToCss(lerpRGB(shade, near, 0.32)));
  ctx.fillStyle = trees;
  ctx.fill(paths.forest);
  if (snow > 0) {
    ctx.save();
    ctx.globalAlpha *= snow;
    ctx.fillStyle = rgbToCss(near);
    ctx.fill(paths.caps);
    ctx.restore();
  }
  const ground = ctx.createLinearGradient(0, height * 0.86, 0, height);
  ground.addColorStop(0, rgbToCss(lerpRGB(shade, near, 0.12 + snow * 0.78)));
  const earth = lerpRGB(shade, [4, 8, 24], 0.55 - day * 0.18);
  const blueShadow = lerpRGB(near, [25, 52, 104], 0.18);
  ground.addColorStop(1, rgbToCss(lerpRGB(earth, blueShadow, snow)));
  ctx.fillStyle = ground;
  ctx.fill(paths.slope);
}

export function shapeRidge(
  ridge: Ridge, samples: number[] | undefined, observer: number | undefined,
  width: number, height: number, depth: number
): void {
  if (!samples || samples.length < 2 || observer == null) return;
  for (const point of ridge) {
    const u = Math.min(1, point[0] / width) * (samples.length - 1);
    const i = Math.min(samples.length - 2, Math.floor(u));
    const elevation = samples[i] + (samples[i + 1] - samples[i]) * (u - i);
    // Compress high relief so the sky remains visible from a valley floor.
    point[1] -= height * depth * Math.tanh((elevation - observer) / (depth * 4600));
  }
}

// A few older trees stand above the canopy. Bake their branching silhouettes
// into the same path as the distant trees, never into the animation loop.
function grove(path: Path2D, caps: Path2D, ridge: Ridge, scale: number, seed: number, conifer: boolean) {
  let state = seed + 301;
  const rand = () => (state = state * 16807 % 2147483647) / 2147483647;
  const width = ridge[ridge.length - 1][0];
  const count = Math.min(28, Math.ceil(width / scale * 9));
  for (let n = 0; n < count; n++) {
    const side = rand() > 0.5;
    const u = rand() ** 2 * 0.43;
    const [x, y] = ridge[Math.floor((side ? u : 1 - u) * (ridge.length - 1))];
    const h = scale * (0.055 + rand() * 0.18) * (1 - u * 1.7);
    path.moveTo(x - h * 0.021, y + 2);
    path.lineTo(x, y - h);
    path.lineTo(x + h * 0.021, y + 2);
    path.closePath();
    if (conifer) {
      for (let j = 1; j <= 32; j++) {
        const f = j / 40;
        const cy = y - h * (1 - f);
        const w = h * (0.025 + f * 0.19) * (0.45 + rand() * 0.65);
        path.moveTo(x - w, cy);
        path.lineTo(x, cy - h * 0.13);
        const right = x + w * (0.55 + rand() * 0.6);
        path.lineTo(right, cy + h * 0.02);
        // Snow rests on the tops of the boughs, leaving shadow underneath.
        if (j % 5 === 1) {
          caps.moveTo(x - w, cy);
          caps.lineTo(x, cy - h * 0.13);
          caps.lineTo(right, cy + h * 0.02);
          caps.lineTo(x, cy - h * 0.074);
          caps.closePath();
        }
        path.lineTo(x, cy - h * 0.023);
        path.closePath();
      }
    } else {
      for (let j = 0; j < 20; j++) {
        const a = j * 2.4;
        const r = Math.sqrt(j / 20) * h * 0.26;
        const cx = x + Math.cos(a) * r;
        const cy = y - h * 0.77 + Math.sin(a) * r * 0.9;
        const size = h * (0.072 + rand() * 0.09);
        path.moveTo(cx + size, cy);
        path.arc(cx, cy, size, 0, Math.PI * 2);
        if (cy < y - h * 0.81) {
          caps.moveTo(cx - size, cy);
          caps.arc(cx, cy, size, Math.PI, 2 * Math.PI);
          caps.quadraticCurveTo(cx + size * 0.4, cy - size * 0.38, cx, cy);
          caps.quadraticCurveTo(cx - size * 0.5, cy + size * 0.32, cx - size, cy);
          caps.closePath();
        }
      }
    }
  }
}

// Trace spurs downhill from the crest. Each facet follows the exact top
// contour, then narrows through a series of smaller bends toward the foot.
export function rockFaces(ridge: Ridge, height: number, seed: number) {
  const east = new Path2D(), west = new Path2D(), snow = new Path2D();
  let state = seed + 1701;
  const rand = () => (state = state * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < ridge.length - 1;) {
    const end = Math.min(ridge.length - 1, i + 1 + Math.floor(rand() * 6));
    const [x, y] = ridge[i];
    const [right, bottom] = ridge[end];
    const side = bottom > y ? 1 : -1;
    const face = side > 0 ? west : east;
    for (const p of [face, snow]) {
      p.moveTo(x, y);
      for (let j = i + 1; j <= end; j++) p.lineTo(...ridge[j]);
      const depth = height * (p === snow ? 0.022 + rand() * 0.09 : 0.055 + rand() * 0.18);
      const toe = (x + right) / 2 + side * depth * (0.18 + rand() * 0.45);
      const foot = Math.max(y, bottom) + depth;
      for (let j = 1; j <= 10; j++) {
        const f = j / 10;
        p.lineTo(right + (toe - right) * f + rand() * 4, bottom + (foot - bottom) * f);
      }
      for (let j = 9; j > 0; j--) {
        const f = j / 10;
        p.lineTo(x + (toe - x) * f - rand() * 3, y + (foot - y) * f);
      }
      p.closePath();
    }
    i = end;
  }
  return { east, west, snow };
}

export function paintRock(
  ctx: CanvasRenderingContext2D, faces: ReturnType<typeof rockFaces>, height: number,
  hour: number, day: number, transmission: number, temperature: number, warmth: number
): void {
  // The range's current fill path clips spurs where they cross a saddle.
  ctx.save();
  ctx.clip();
  const line = height * (0.53 - Math.max(0, temperature) * 0.015);
  const cap = ctx.createLinearGradient(0, line - height * 0.08, 0, line + height * 0.06);
  cap.addColorStop(0, "#eef6ff");
  cap.addColorStop(1, "rgba(224,238,255,0)");
  ctx.globalAlpha = 0.12 + day * 0.78;
  ctx.fillStyle = cap;
  ctx.fill(faces.snow);
  const sun = Math.cos((hour - 6) * Math.PI / 12);
  for (const side of [-1, 1]) {
    const lit = sun * side;
    const wash = ctx.createLinearGradient(0, height * 0.29, 0, height * 0.61);
    const tint = lit > 0 ? lerpRGB([253,244,218], [255,163,105], warmth) : [25,41,95] as RGB;
    wash.addColorStop(0, rgbToCss(tint));
    wash.addColorStop(1, "transparent");
    ctx.fillStyle = wash;
    ctx.globalAlpha = (0.09 + 0.43 * Math.abs(lit)) * (0.2 + day * 0.8) * (0.3 + transmission * 0.7);
    ctx.fill(side > 0 ? faces.east : faces.west);
  }
  ctx.restore();
}
