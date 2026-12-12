import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveConditions, buildHourlyForecast, forecastConditionsAt } from "../dist/weather-logic.js";
import { buildAtmosphere } from "../dist/atmosphere.js";
import { applyWeatherPreview } from "../dist/weather-preview.js";
import { World } from "../dist/world.js";

const noon = new Date(2026, 11, 12, 12, 30);
const krakow = deriveConditions({
	temperature_2m: -0.2, weather_code: 2, is_day: 1, snowfall: 0, snow_depth: 0.03,
});
const worldFor = (weather) => new World({ width: 720, height: 500 }, {
	weather, time: () => noon, gridColor: null,
});

test("Kraków after morning snow has a blanket without falling flakes", () => {
	assert.equal(krakow.snowDepthCm, 3);
	assert.equal(krakow.snowfallCm, 0);
	assert.equal(krakow.precipitation, "none");
	const snapshot = buildAtmosphere({ date: noon, wx: krakow, wetness: 0, issActive: false });
	assert.equal(snapshot.snowCover, 1);
	assert.equal(snapshot.snow, 0);
	const world = worldFor(() => krakow);
	world.update(0);
	assert.equal(world.getSnowCover(), 1);
	assert.equal(world.drops.length, 0);
});

test("forecast snow, thaw and bare ground are reversible when scrubbing", () => {
	const slots = buildHourlyForecast({
		time: ["2026-12-12T12:00", "2026-12-12T13:00", "2026-12-12T14:00"],
		temperature_2m: [-1, 2, 4], weather_code: [2, 2, 2],
		snowfall: [0, 0, 0], snow_depth: [0.03, 0.01, 0],
	});
	const at = (h) => forecastConditionsAt(slots, h, slots[0].timeISO, krakow);
	assert.equal(at(12.5).snowDepthCm, 2);
	let wx = at(12);
	const world = worldFor(() => wx);
	for (const h of [12, 13, 14, 12]) {
		wx = at(h);
		world.update(16);
		assert.equal(world.getSnowCover(), Math.sqrt(wx.snowDepthCm / 3));
		assert.equal(world.getWetness() > 0, h > 12);
	}
});

test("no depth is different from an explicit zero and previews leave no snow behind", () => {
	const custom = { ...krakow, snowDepthCm: null };
	let wx = applyWeatherPreview(custom, "snow");
	const world = worldFor(() => wx);
	world.update(16);
	assert.equal(world.getSnowCover(), 1);
	wx = custom;
	world.update(16);
	assert.equal(world.getSnowCover(), 0);
	wx = { ...custom, precipitation: "snow", snowfallCm: 2, intensity: 0.6 };
	world.update(1000);
	assert.ok(world.getSnowCover() > 0);
	wx = { ...custom, snowDepthCm: 0 };
	world.update(16);
	assert.equal(world.getSnowCover(), 0);
	wx = custom;
	world.update(16);
	assert.equal(world.getSnowCover(), 0);
});

test("recent rain wets a dry hour, then sun and wind dry the ground", () => {
	const slots = buildHourlyForecast({
		time: ["2026-06-07T10:00", "2026-06-07T11:00", "2026-06-07T12:00"],
		temperature_2m: [15, 17, 26], weather_code: [63, 2, 0],
		precipitation: [3, 0, 0], wind_speed_10m: [5, 5, 20], is_day: [1, 1, 1],
		cloud_cover: [90, 60, 0],
	});
	assert.equal(slots[0].surfaceWetness, 1);
	assert.ok(slots[1].surfaceWetness > 0);
	assert.ok(slots[2].surfaceWetness < slots[1].surfaceWetness);
});

test("terrain occludes the cloud glow and lightning channel, but receives the flash", () => {
	const world = worldFor(() => krakow);
	const order = [];
	for (const method of ["drawSunBleed", "drawBolt", "drawHills", "drawLightning"]) {
		world[method] = () => order.push(method);
	}
	world.lightningIntensity = 1;
	const ctx = new Proxy({}, { get: (_, key) => key.toString().startsWith("create")
		? () => ({ addColorStop() {} }) : () => {} });
	world.draw(ctx);
	assert.deepEqual(order, ["drawSunBleed", "drawBolt", "drawHills", "drawLightning"]);
});
