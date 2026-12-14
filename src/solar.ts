/** Canonical sun window (decimal hours) used for sky keyframes and arcs. */
export const SUN_RISE = 5.8;
export const SUN_SET = 18.2;

const MOON_REF_MS = Date.UTC(2000, 0, 6, 18, 14);
const MOON_SYNODIC_MS = 29.530588 * 86_400_000;

/** The sun's declination in degrees, from the date alone (within about a degree). */
export function solarDeclination(date: Date): number {
	const year = date.getFullYear();
	const day = (Date.UTC(year, date.getMonth(), date.getDate()) - Date.UTC(year, 0, 0)) / 86_400_000;
	return 23.44 * Math.sin((2 * Math.PI * (day - 81)) / 365.25);
}

/**
 * How far the sun stays from the horizon on a day it never crosses it, in
 * canonical hours (6° of altitude, civil twilight, is one). 0 at the polar
 * circles: noon there is a sunrise that doesn't come, in Svalbard's December
 * it is simply dark. 0 as well wherever the sun rises and sets.
 */
export function polarMargin(date: Date, latitude: number | null | undefined): number {
	if (latitude == null || !Number.isFinite(latitude)) return 0;
	const decl = solarDeclination(date);
	return Math.max(0, Math.abs(latitude - decl) - 90, Math.abs(latitude + decl) - 90) / 6;
}

/**
 * Piecewise-linear time warp: real sunrise → SUN_RISE, real sunset →
 * SUN_SET, night stretched/compressed to fill the rest.
 *
 * `rise === set` is polar night: no day at all, the sky lightest at noon.
 * `set - rise === 24` is the midnight sun, lowest at midnight. `margin`
 * (see polarMargin) keeps both that far from the horizon's colours.
 */
export function warpHour(h: number, rise: number | null, set: number | null, margin = 0): number {
	if (rise == null || set == null) return h;
	if (rise === set) {
		const night = 24 - SUN_SET + SUN_RISE - 2 * margin;
		return (SUN_SET + margin + (((h + 12) % 24) / 24) * night) % 24;
	}
	if (set - rise === 24) {
		const day = SUN_SET - SUN_RISE - 2 * margin;
		return SUN_RISE + margin + (((h - rise + 24) % 24) / 24) * day;
	}
	// Near the circles in summer the sun sets after midnight: 00:20 is 24:20.
	const dayLen = (set - rise + 24) % 24;
	const sinceRise = (h - rise + 24) % 24;
	if (sinceRise <= dayLen) {
		return SUN_RISE + (sinceRise / dayLen) * (SUN_SET - SUN_RISE);
	}
	const nightLen = 24 - dayLen;
	const sinceSet = sinceRise - dayLen;
	return (SUN_SET + (sinceSet / nightLen) * (24 - SUN_SET + SUN_RISE)) % 24;
}

/**
 * Aurora strength by latitude: a nightly sight only under the auroral oval
 * (~67°+), gone by ~60° — and absent when the latitude is unknown.
 * ponytail: geographic latitude and no storm data, so Canada (geomagnetically
 * further north than Europe) is short-changed and rare mid-latitude storms
 * never show. Upgrade: geomagnetic latitude (needs longitude) × live Kp.
 */
export function auroraLatFactor(lat: number | null | undefined): number {
	if (lat == null) return 0;
	return Math.max(0, Math.min(1, (Math.abs(lat) - 60) / 7));
}

/**
 * Shooting-star frequency multiplier around major meteor-shower peaks
 * (day-of-year ±5). Peak nights (Perseids, Geminids) get much busier skies.
 */
export function meteorRate(date: Date): number {
	const start = Date.UTC(date.getUTCFullYear(), 0, 0);
	const doy = Math.floor((date.getTime() - start) / 86_400_000);
	const peaks: Array<[number, number]> = [
		[3, 5], // Quadrantids
		[112, 3], // Lyrids
		[126, 3], // Eta Aquariids
		[224, 9], // Perseids
		[294, 3], // Orionids
		[348, 10], // Geminids
	];
	for (const [p, rate] of peaks) {
		const dist = Math.abs(doy - p);
		if (dist <= 2) return rate;
		if (dist <= 5) return Math.max(2, Math.round(rate * 0.45));
	}
	return 1;
}

/**
 * A planet's elongation from the sun as seen from Earth: circular orbits
 * from mean longitudes (J2000), plus the equation of centre `ec` (radians)
 * about perihelion `peri` where the orbit is eccentric enough to matter.
 */
function elongation(
	date: Date,
	L0: number,
	rate: number,
	a: number,
	ec = 0,
	peri = 0
): { elong: number; evening: boolean } {
	const d = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
	const LE = ((100.46 + 0.9856474 * d) * Math.PI) / 180;
	let LP = ((L0 + rate * d) * Math.PI) / 180;
	LP += ec * Math.sin(LP - peri);
	const ex = Math.cos(LE);
	const ey = Math.sin(LE);
	const gx = a * Math.cos(LP) - ex;
	const gy = a * Math.sin(LP) - ey;
	const sunLon = Math.atan2(-ey, -ex);
	let diff = Math.atan2(gy, gx) - sunLon;
	while (diff > Math.PI) diff -= Math.PI * 2;
	while (diff < -Math.PI) diff += Math.PI * 2;
	return { elong: Math.abs((diff * 180) / Math.PI), evening: diff > 0 };
}

export function venusState(date: Date): { elong: number; evening: boolean } {
	return elongation(date, 181.98, 1.6021302, 0.723);
}

export function jupiterState(date: Date): { elong: number; evening: boolean } {
	return elongation(date, 34.4, 0.0830853, 5.203, 0.0968, 0.25);
}

/** Lunar phase fraction in [0, 1): 0 = new, 0.5 = full. */
export function lunarPhase(date: Date): number {
	const elapsed = date.getTime() - MOON_REF_MS;
	return (((elapsed % MOON_SYNODIC_MS) + MOON_SYNODIC_MS) % MOON_SYNODIC_MS) / MOON_SYNODIC_MS;
}

/** The eight named phases, in the order the moon passes through them. */
export type MoonPhaseName =
	| "new"
	| "waxing crescent"
	| "first quarter"
	| "waxing gibbous"
	| "full"
	| "waning gibbous"
	| "last quarter"
	| "waning crescent";

const MOON_PHASE_NAMES: readonly MoonPhaseName[] = [
	"new",
	"waxing crescent",
	"first quarter",
	"waxing gibbous",
	"full",
	"waning gibbous",
	"last quarter",
	"waning crescent",
];

/**
 * The moon the sky is drawing, in words — for a caption beside it. Eight
 * equal slices of the cycle, each centred on its phase, so "full" covers
 * about 1.8 days either side of the exact moment.
 */
export function moonPhaseName(date: Date): MoonPhaseName {
	return MOON_PHASE_NAMES[Math.round(lunarPhase(date) * 8) % 8];
}

/**
 * Subtle golden warmth on summer-afternoon skies within ~15 days of solstice.
 * Hemisphere-aware via latitude sign.
 */
export function solsticeWarmth(date: Date, latitude = 50): number {
	const start = Date.UTC(date.getUTCFullYear(), 0, 0);
	const doy = Math.floor((date.getTime() - start) / 86_400_000);
	const peak = latitude >= 0 ? 172 : 355;
	let dist = Math.abs(doy - peak);
	if (dist > 182) dist = 365 - dist;
	if (dist > 15) return 0;
	const h = date.getHours() + date.getMinutes() / 60;
	if (h < 10 || h > 18) return 0;
	return 0.08 * (1 - dist / 15);
}

/** Named scene for `WorldHandle.preview()` — a time of day worth showing off. */
export type ScenePreset = "dawn" | "noon" | "golden" | "dusk" | "night";

/**
 * Decimal hour for a named scene, anchored to the day's real sun times.
 * `sunriseH` / `sunsetH` may be null while weather is still loading.
 */
export function sceneHour(
	scene: ScenePreset,
	sunriseH: number | null,
	sunsetH: number | null
): number {
	const polarNight = sunriseH != null && sunriseH === sunsetH;
	// With no sunrise or sunset, the half hours around noon stand in for them.
	const rise = polarNight ? 11.5 : (sunriseH ?? 6.5);
	const set = polarNight ? 12 : (sunsetH ?? 19);
	switch (scene) {
		case "dawn":
			return rise + 0.25;
		case "noon":
			return 13;
		case "golden":
			return Math.max(0, set - 0.35);
		case "dusk":
			return (set + 0.6) % 24;
		case "night":
			return 23.5;
	}
}
