import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { warpHour, polarMargin, sceneHour, auroraLatFactor, meteorRate, venusState, jupiterState, lunarPhase, moonPhaseName } from "../dist/solar.js";
import { daylight } from "../dist/sky-math.js";

describe("warpHour", () => {
	it("maps real sunrise and sunset onto the canonical window", () => {
		assert.equal(warpHour(6, 6, 20), 5.8);
		assert.equal(warpHour(20, 6, 20), 18.2);
	});

	it("returns the input hour when sun times are unknown", () => {
		assert.equal(warpHour(12, null, null), 12);
	});

	it("keeps polar night dark all day, lightest at noon", () => {
		const december = new Date(2026, 11, 14);
		for (const lat of [69.65, 78.22, -85]) {
			const date = lat > 0 ? december : new Date(2026, 5, 21);
			const m = polarMargin(date, lat);
			for (let h = 0; h < 24; h += 0.25) {
				const day = daylight(warpHour(h, 0, 0, m));
				assert.ok(day <= 0.5 && day <= daylight(warpHour(12, 0, 0, m)) + 1e-9, `${lat} at ${h}`);
			}
			assert.equal(daylight(warpHour(0, 0, 0, m)), 0);
		}
		// Tromsø still gets a noon twilight; Longyearbyen does not.
		assert.ok(daylight(warpHour(11.9, 0, 0, polarMargin(december, 69.65))) > 0.1);
		assert.equal(daylight(warpHour(11.9, 0, 0, polarMargin(december, 78.22))), 0);
	});

	it("keeps the midnight sun up all day, lowest at midnight", () => {
		const m = polarMargin(new Date(2026, 5, 21), 78.22);
		for (let h = 0; h < 24; h += 0.25) assert.equal(daylight(warpHour(h, 0, 24, m)), 1);
		assert.ok(Math.abs(warpHour(12, 0, 24, m) - 12) < 1e-9);
	});

	it("follows a sunset after midnight", () => {
		// Reykjavík in June: up at 02:55, down at 00:04.
		assert.ok(Math.abs(warpHour(2.92, 2.92, 0.07) - 5.8) < 1e-9);
		assert.ok(daylight(warpHour(13.5, 2.92, 0.07)) === 1);
		assert.ok(warpHour(23.9, 2.92, 0.07) < 18.2 && warpHour(1, 2.92, 0.07) > 18.2);
	});

	it("names a twilight scene where nothing rises", () => {
		assert.equal(sceneHour("dawn", 0, 0), 11.75);
		assert.equal(sceneHour("dusk", 0, 0), 12.6);
	});

	it("needs no margin where the sun rises", () => {
		assert.equal(polarMargin(new Date(2026, 5, 21), 50), 0);
		assert.equal(polarMargin(new Date(), null), 0);
	});
});

describe("auroraLatFactor", () => {
	it("is strongest at high latitudes", () => {
		assert.equal(auroraLatFactor(69.6), 1); // Tromsø
		assert.equal(auroraLatFactor(-70), 1);
		assert.equal(auroraLatFactor(20), 0);
	});

	it("stays dark at mid-latitudes and when the latitude is unknown", () => {
		assert.equal(auroraLatFactor(52), 0); // Poland
		assert.equal(auroraLatFactor(null), 0);
	});

	it("ramps between 60° and 67°", () => {
		const reykjavik = auroraLatFactor(64.1);
		assert.ok(reykjavik > 0.4 && reykjavik < 1);
	});
});

describe("meteorRate", () => {
	it("spikes near the Perseids peak", () => {
		const perseids = new Date("2026-08-12T12:00:00Z");
		assert.equal(meteorRate(perseids), 9);
	});
});

describe("venusState", () => {
	it("returns elongation and evening flag", () => {
		const v = venusState(new Date("2026-07-12T20:00:00Z"));
		assert.ok(v.elong >= 0);
		assert.equal(typeof v.evening, "boolean");
	});
});

describe("jupiterState", () => {
	it("opposes the sun at the 2026 and 2027 oppositions, joins it at conjunction", () => {
		assert.ok(jupiterState(new Date("2026-01-10T12:00:00Z")).elong > 175);
		assert.ok(jupiterState(new Date("2027-02-11T12:00:00Z")).elong > 175);
		assert.ok(jupiterState(new Date("2026-07-29T12:00:00Z")).elong < 5);
	});
});

describe("lunarPhase", () => {
	it("returns a fraction between 0 and 1", () => {
		const p = lunarPhase(new Date());
		assert.ok(p >= 0 && p < 1);
	});
});

describe("moonPhaseName", () => {
	const DAY = 86_400_000;
	const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
	const at = (days) => moonPhaseName(new Date(NEW_MOON + days * DAY));

	it("names the four principal phases", () => {
		assert.equal(at(0), "new");
		assert.equal(at(7.38), "first quarter");
		assert.equal(moonPhaseName(new Date(Date.UTC(2000, 0, 21, 4, 40))), "full"); // total lunar eclipse
		assert.equal(at(22.15), "last quarter");
	});

	it("names the phases in between, and wraps back to new", () => {
		assert.equal(at(3.7), "waxing crescent");
		assert.equal(at(11), "waxing gibbous");
		assert.equal(at(18.5), "waning gibbous");
		assert.equal(at(25.8), "waning crescent");
		assert.equal(at(29), "new");
	});
});
