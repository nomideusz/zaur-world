// Three concentric elevation transects share one request and one cache entry.
export interface TerrainProfile {
  /** Elevation spread in meters across the sampled rings. */
  relief: number;
  /** Coast estimate from repeated zero-elevation samples. */
  coastal: boolean;
  /** Observer height and equator-facing elevation transects, east to west. */
  elevation?: number;
  near?: number[];
  far?: number[];
  peaks?: number[];
  latitude?: number;
  seed?: number;
}

const CACHE_KEY = "zaur-world-terrain-v2";
const SAMPLES = 32;

export function terrainSeed(lat: number, lon: number): number {
  const x = Math.round(lat * 10) + 900;
  const y = Math.round(lon * 10) + 1800;
  return ((x * 73856093 ^ y * 19349663) >>> 0) % 200000;
}

export async function fetchTerrain(
  lat: number,
  lon: number,
  opts: { cache?: boolean } = {}
): Promise<TerrainProfile | null> {
  const useCache = opts.cache !== false;
  const key = `${lat.toFixed(1)},${lon.toFixed(1)}`;
  if (useCache) {
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        const j = JSON.parse(cached) as { key?: string; profile?: TerrainProfile };
        if (j.key === key && j.profile) return j.profile;
      }
    } catch {
      /* ignore */
    }
  }

  // Bearings start at east and run toward the equator. The back half
  // contributes to relief and coast detection even when off screen.
  const lats = [lat], lons = [lon];
  const phi = lat * Math.PI / 180;
  for (const km of [4, 15, 39]) {
    const d = km / 6371;
    for (let i = 0; i < SAMPLES; i++) {
      const a = i * 2 * Math.PI / SAMPLES;
      const north = Math.sin(a) * (lat < 0 ? 1 : -1);
      const p = Math.asin(Math.sin(phi) * Math.cos(d) + Math.cos(phi) * Math.sin(d) * north);
      const delta = Math.atan2(Math.cos(a) * Math.sin(d) * Math.cos(phi),
        Math.cos(d) - Math.sin(phi) * Math.sin(p));
      lats.push(p * 180 / Math.PI);
      lons.push((lon + delta * 180 / Math.PI + 540) % 360 - 180);
    }
  }

  try {
    const url = new URL("https://api.open-meteo.com/v1/elevation");
    url.searchParams.set("latitude", lats.map((v) => v.toFixed(4)).join(","));
    url.searchParams.set("longitude", lons.map((v) => v.toFixed(4)).join(","));
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = (await res.json()) as { elevation?: number[] };
    const el = data.elevation;
    if (!Array.isArray(el) || el.length !== lats.length || !el.every(Number.isFinite)) return null;
    const ring = (n: number) => el.slice(1 + n * SAMPLES, 2 + n * SAMPLES + SAMPLES / 2);
    const profile: TerrainProfile = {
      relief: Math.max(...el) - Math.min(...el),
      coastal: el.slice(1).filter(v => v === 0).length >= 3,
      latitude: Number(lat.toFixed(1)), elevation: el[0], seed: terrainSeed(lat, lon),
      near: ring(0), far: ring(1), peaks: ring(2),
    };
    if (useCache) {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ key, profile }));
      } catch {
        /* private mode */
      }
    }
    return profile;
  } catch {
    return null;
  }
}
