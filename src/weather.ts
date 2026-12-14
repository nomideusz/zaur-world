// Per-visitor weather. Independent of the shared archive — each visitor
// fetches their own location-derived conditions, sees a small ambient card
// that fades in and back out on its own, and the World reads `conditions()`
// each frame to tint the sky with clouds and precipitation.

import {
  buildHourlyForecast,
  buildMinutely15,
  dateAsLocationLocal,
  decimalHourInUtcOffset,
  deriveConditions,
  forecastConditionsAt,
  geoDistanceKm,
  isoInUtcOffset,
  refineWithMinutely,
  timezoneOffsetMismatch,
} from "./weather-logic.js";
import type {
  ForecastHour,
  MinutelySlot,
  OpenMeteoCurrent,
  OpenMeteoDaily,
  OpenMeteoHourly,
  OpenMeteoMinutely15,
} from "./weather-logic.js";

export type Cloudiness = 0 | 1 | 2; // none / scattered / overcast
export type Precipitation = "none" | "rain" | "snow";

export interface WeatherConditions {
  cloudiness: Cloudiness;
  precipitation: Precipitation;
  /** 0..1 — used to scale particle density / overlay strength. */
  intensity: number;
  thunder: boolean;
  fog: boolean;
  isDay: boolean;
  /** Wind speed in km/h — drives cloud drift, rain slant, gust amplitude. */
  windSpeed: number;
  /** Air temperature °C — drives frost caps and heat haze. */
  temperatureC: number;
  /** Today's real sunrise/sunset as local decimal hours, null if unknown.
   * Equal in polar night; 24 apart (0 and 24) under the midnight sun. */
  sunriseH: number | null;
  sunsetH: number | null;
  /** Approximate visitor latitude in degrees — drives hemisphere-aware
   *  seasons. Optional so hand-rolled weather sources stay valid. */
  latitude?: number | null;
  /** WMO weather code from the provider — feed to `describeWeather`. */
  weatherCode?: number | null;
  /** Relative humidity, %. */
  humidity?: number | null;
  /** Total cloud cover, % — smooths the three-bucket cloudiness. */
  cloudCover?: number | null;
  /** High (cirrus-level) cloud cover, % — its ice crystals draw halos. */
  cloudCoverHigh?: number | null;
  /** Mean sea-level pressure, hPa. */
  pressureMsl?: number | null;
  /** Direction the wind blows *from*, degrees (0 = north). */
  windDirection?: number | null;
  /** Wind gusts, km/h. */
  windGusts?: number | null;
  /** Chance of precipitation, % (forecast hours only). */
  precipProbability?: number | null;
  /** Eclipse state, if any is active right now. */
  eclipse?: { type: "solar" | "lunar"; progress: number } | null;
  /** Horizontal visibility, metres — drives haze and morning mist. */
  visibilityM?: number | null;
  /** Dew point °C — frost forms as air temperature closes on it. */
  dewPointC?: number | null;
  /** Snowfall amount of the preceding hour, cm — drives accumulation. */
  snowfallCm?: number | null;
  /** Settled snow in centimetres. Zero means bare ground, null means unknown. */
  snowDepthCm?: number | null;
  /** Estimated ground dampness from recent hourly rain and thaw, 0..1. */
  surfaceWetness?: number;
  /** 0..1 chance of lightning in the active 15-min nowcast slot. */
  lightningPotential?: number | null;
}

export interface GeoLocation {
  lat: number;
  lon: number;
  city?: string;
}

export type WeatherCardPosition = "top-right" | "top-left" | "bottom-right" | "bottom-left";

export interface WeatherCardOptions {
  parent: HTMLElement;
  position?: WeatherCardPosition;
}

interface Geo {
  lat: number;
  lon: number;
  city: string;
}

const REFRESH_MS = 15 * 60_000;
const MINUTELY_APPLY_MS = 60_000;
/** Data older than this refreshes on tab wake / reconnect. */
const STALE_MS = 5 * 60_000;
const FIRST_SHOW_DELAY_MS = 4_000;
const REPEAT_SHOW_INTERVAL_MS = 6 * 60_000;
const CARD_DURATION_MS = 9_000;
const WEATHER_FETCH_TIMEOUT_MS = 8_000;
const FALLBACK_GEO: Geo = { lat: 51.5074, lon: -0.1278, city: "London" };
const GEO_CACHE_KEY = "zaur-world-geo";

/**
 * How to resolve the visitor's coordinates when `geo` is not set.
 * - `false` / omitted — IP geolocation only (geojs), then cache / London.
 * - `true` / `"prefer"` — browser GPS first (real location under VPN), then IP.
 * - `"fallback"` — IP first; browser GPS only if IP fails.
 */
export type GeolocationMode = boolean | "prefer" | "fallback";

/** How the active coordinates were resolved. */
export type LocationSource = "gps" | "ip" | "fixed" | "cache" | "fallback";

export interface WeatherClientOptions {
  /** Small ambient weather card host and placement. */
  weatherCard?: WeatherCardOptions;
  /** Skip IP geolocation — use this fixed location instead. */
  geo?: GeoLocation;
  /** Persist geo in localStorage between visits. Default true. */
  cache?: boolean;
  /** Called when conditions change after a successful fetch. */
  onConditionsChange?: (conditions: WeatherConditions) => void;
  /**
   * Resolve coordinates via the browser Geolocation API.
   * `true` / `"prefer"` asks for GPS before IP (works under VPN).
   * `"fallback"` keeps the legacy IP-first behavior.
   * Default false.
   */
  geolocation?: GeolocationMode;
  /** Days of hourly forecast to fetch (1..16). Default 2. */
  forecastDays?: number;
}

export class WeatherClient {
  private state: WeatherConditions | null = null;
  private hourly: ForecastHour[] = [];
  /** 15-minute near-term series — refines `state` between full refreshes. */
  private minutely: MinutelySlot[] = [];
  private todayHighC: number | null = null;
  private todayLowC: number | null = null;
  /** Seconds east of UTC from the last Open-Meteo response (`timezone=auto`). */
  private utcOffsetSec: number | null = null;
  private timezoneName: string | null = null;
  private currentLine: string | null = null;
  private currentDetails = "";
  private lastFetchMs = 0;
  private fetching = false;
  /** Bumped per fetch — a response only applies if still the newest. */
  private fetchSeq = 0;
  private locationRequest = 0;
  private previewKey: string | null = null;
  private cachedGeo: Geo | null = null;
  private readonly card: WeatherCard | null;
  private readonly timers: number[] = [];
  private readonly cache: boolean;
  private readonly forecastDays: number;
  private readonly onChange: ((conditions: WeatherConditions) => void) | null;
  private readonly geoMode: "off" | "prefer" | "fallback";
  /** Fixed location from createWorld({ geo }) — cleared only by setGeo(null). */
  private seedGeo: Geo | null;
  /** Runtime override from setGeo() — wins over seed and auto-detect. */
  private manualGeo: Geo | null = null;
  private readonly located: Promise<{ lat: number; lon: number }>;
  private resolveLocated!: (g: { lat: number; lon: number }) => void;
  private locatedSettled = false;
  private geoSource: LocationSource | null = null;
  /** IP estimate kept for VPN/mismatch hints even when GPS wins. */
  private ipEstimate: Geo | null = null;

  constructor(opts: WeatherClientOptions = {}) {
    this.cache = opts.cache !== false;
    this.forecastDays = Math.min(16, Math.max(1, Math.round(opts.forecastDays ?? 2)));
    this.onChange = opts.onConditionsChange ?? null;
    this.geoMode = resolveGeoMode(opts.geolocation);
    const cardOpts = opts.weatherCard ?? null;
    this.card = cardOpts ? new WeatherCard(cardOpts) : null;
    this.located = new Promise((resolve) => {
      this.resolveLocated = resolve;
    });
    if (opts.geo) {
      this.seedGeo = {
        lat: opts.geo.lat,
        lon: opts.geo.lon,
        city: opts.geo.city ?? "your area",
      };
      this.cachedGeo = this.seedGeo;
      this.geoSource = "fixed";
      this.locatedSettled = true;
      this.resolveLocated({ lat: this.seedGeo.lat, lon: this.seedGeo.lon });
    } else {
      this.seedGeo = null;
      // Restore a pinned location from the previous visit — a visitor who
      // corrected their place expects it to stick across reloads. Plain
      // (auto-detected) cache entries still only serve as offline fallback.
      if (this.cache) {
        try {
          const saved = localStorage.getItem(GEO_CACHE_KEY);
          if (saved) {
            const g = JSON.parse(saved) as Partial<Geo> & { src?: string };
            if (
              g.src === "fixed" &&
              Number.isFinite(g.lat) &&
              Number.isFinite(g.lon) &&
              typeof g.city === "string"
            ) {
              this.manualGeo = { lat: g.lat as number, lon: g.lon as number, city: g.city };
            }
          }
        } catch {
          /* corrupt entry — ignore */
        }
      }
    }
    void this.refresh();
    this.timers.push(window.setInterval(() => void this.refresh(), REFRESH_MS));
    this.timers.push(window.setInterval(() => this.applyMinutely(), MINUTELY_APPLY_MS));
    if (this.card) {
      this.timers.push(
        window.setInterval(() => this.card?.show(CARD_DURATION_MS), REPEAT_SHOW_INTERVAL_MS)
      );
    }
    // Background tabs throttle timers and phones sleep mid-day — for a page
    // left open as an all-day sky, catch up the moment it is looked at again.
    document.addEventListener("visibilitychange", this.onWake);
    window.addEventListener("online", this.onWake);
  }

  /** Catch up after the tab was hidden, the device slept, or the network came back. */
  private readonly onWake = (): void => {
    if (document.visibilityState !== "visible") return;
    // Slots may have passed while timers were throttled — apply instantly…
    this.applyMinutely();
    // …and re-fetch when the data is stale enough to matter.
    if (Date.now() - this.lastFetchMs > STALE_MS) void this.refresh();
  };

  /** Stop polling and remove the card (if any). */
  destroy(): void {
    for (const t of this.timers) window.clearInterval(t);
    document.removeEventListener("visibilitychange", this.onWake);
    window.removeEventListener("online", this.onWake);
    this.card?.remove();
  }

  /** Read by the World each frame to drive cloud / rain rendering. */
  conditions(): WeatherConditions | null {
    return this.state;
  }

  /** Hourly forecast for the next ~48 h (empty until the first fetch). */
  forecast(): ForecastHour[] {
    return this.hourly;
  }

  /**
   * Forecast conditions at a local decimal hour (0..24) — the next
   * occurrence of that hour, so sweeping 24 h ahead rolls into tomorrow.
   * Null until the forecast has loaded.
   */
  conditionsAtHour(hour: number): WeatherConditions | null {
    return forecastConditionsAt(this.hourly, hour, this.nowISO(), this.state);
  }

  /**
   * Forecast conditions at an absolute moment — any day the forecast
   * covers (see `forecastDays`). Null until loaded or past its end.
   */
  conditionsAt(at: Date): WeatherConditions | null {
    const iso = this.nowISO(at);
    const hour = Number(iso.slice(11, 13)) + Number(iso.slice(14, 16)) / 60;
    // With "now" set to the moment itself, the next occurrence of its hour
    // is its own slot.
    return forecastConditionsAt(this.hourly, hour, iso, this.state);
  }

  /** Today's forecast high/low °C, or null until known. */
  todayRange(): { highC: number; lowC: number } | null {
    return this.todayHighC !== null && this.todayLowC !== null
      ? { highC: this.todayHighC, lowC: this.todayLowC }
      : null;
  }

  /** Resolved approximate location (null until the first geo lookup). */
  location(): { lat: number; lon: number } | null {
    return this.cachedGeo ? { lat: this.cachedGeo.lat, lon: this.cachedGeo.lon } : null;
  }

  /** City label from geo (null until known). */
  city(): string | null {
    return this.cachedGeo?.city ?? null;
  }

  /** How the active coordinates were resolved (null before first resolve). */
  locationSource(): LocationSource | null {
    return this.geoSource;
  }

  /**
   * Short UX hint when the sky likely follows a VPN/network IP rather than
   * the visitor's real place. Null when GPS/fixed geo is in use or offsets match.
   */
  locationHint(): string | null {
    if (this.geoSource === "gps" || this.geoSource === "fixed") return null;
    const browserOffsetSec = -new Date().getTimezoneOffset() * 60;
    const tzMismatch = timezoneOffsetMismatch(this.utcOffsetSec, browserOffsetSec);
    const ipFar =
      this.ipEstimate &&
      this.cachedGeo &&
      this.geoSource !== "ip" &&
      geoDistanceKm(this.ipEstimate, this.cachedGeo) > 150;
    // Classic VPN: IP city drives the sky while the device TZ disagrees.
    if (this.geoSource === "ip" && tzMismatch) {
      return "Sky may follow your VPN — use precise location for your real sky";
    }
    if (tzMismatch || ipFar) {
      return "Location looks off — use precise location for your real sky";
    }
    return null;
  }

  /**
   * UTC offset (seconds east of UTC) for the forecast location, or null
   * until the first successful weather fetch.
   */
  utcOffsetSeconds(): number | null {
    return this.utcOffsetSec;
  }

  /** IANA timezone from Open-Meteo when available (e.g. "Europe/Warsaw"). */
  timezone(): string | null {
    return this.timezoneName;
  }

  /**
   * Current decimal hour at the forecast location (falls back to the
   * browser clock before the first fetch).
   */
  localHour(date: Date = new Date()): number {
    if (this.utcOffsetSec != null) {
      return decimalHourInUtcOffset(date, this.utcOffsetSec);
    }
    return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
  }

  /**
   * A Date whose local getters match the forecast location's wall clock —
   * keeps sunrise/sunset and the day cycle aligned under a mismatched
   * browser timezone (VPN). Falls back to `date` before the first fetch.
   */
  locationDate(date: Date = new Date()): Date {
    if (this.utcOffsetSec == null) return date;
    return dateAsLocationLocal(date, this.utcOffsetSec);
  }

  /** Resolves once approximate location is known (IP, cache, seed, or fallback). */
  whenLocated(): Promise<{ lat: number; lon: number }> {
    return this.located;
  }

  /** Re-fetch weather (e.g. when the tab becomes visible again). */
  async refresh(): Promise<void> {
    if (this.fetching) return;
    this.fetching = true;
    try {
      await this.fetchWeather();
    } finally {
      this.fetching = false;
    }
  }

  /**
   * Ask the browser for a precise location, replace any IP/cached geo,
   * and refresh weather. Use when the visitor is on a VPN or moved.
   * Returns null if permission is denied or geolocation is unavailable.
   */
  async relocate(): Promise<{ lat: number; lon: number } | null> {
    // Keep the existing pin until GPS succeeds. A newer pin takes priority.
    const request = ++this.locationRequest;
    const browser = await this.browserGeo();
    if (!browser || request !== this.locationRequest) return null;
    const named = await this.withCityName(browser);
    if (request !== this.locationRequest) return null;
    this.manualGeo = null;
    this.commitGeo(named, "gps");
    await this.fetchWeather();
    return request === this.locationRequest ? { lat: named.lat, lon: named.lon } : null;
  }

  /**
   * Pin the sky to an explicit location (lat/lon, optional city), or pass
   * `null` to clear the pin and re-detect (GPS/IP). Refreshes weather.
   */
  async setGeo(geo: GeoLocation | null): Promise<{ lat: number; lon: number } | null> {
    const request = ++this.locationRequest;
    if (geo == null) {
      this.manualGeo = null;
      this.seedGeo = null;
      this.cachedGeo = null;
      this.geoSource = null;
      this.utcOffsetSec = null;
      this.timezoneName = null;
      // Drop the stored pin too, or the next visit would restore it.
      if (this.cache) {
        try {
          localStorage.removeItem(GEO_CACHE_KEY);
        } catch {
          /* private mode */
        }
      }
      await this.fetchWeather();
      const cleared = this.location();
      return cleared;
    }
    if (!Number.isFinite(geo.lat) || !Number.isFinite(geo.lon)) return null;
    const next: Geo = {
      lat: geo.lat,
      lon: geo.lon,
      city: geo.city?.trim() || "your area",
    };
    if (next.city === "your area") {
      const named = await this.withCityName(next);
      if (request !== this.locationRequest) return null;
      this.manualGeo = named;
      this.commitGeo(named, "fixed");
    } else {
      this.manualGeo = next;
      this.commitGeo(next, "fixed");
    }
    await this.fetchWeather();
    return this.location();
  }

  /** Show or hide the ambient weather card. */
  setCardVisible(visible: boolean): void {
    this.card?.setVisible(visible);
  }

  /**
   * Point the card at a forecast hour — it shows that hour's conditions
   * and stays visible until the preview ends. Called per frame by time
   * sweeps, so DOM writes only happen when the text actually changes.
   * Pass `null` to restore current conditions and normal card behavior.
   */
  previewHour(hour: number | null): void {
    if (!this.card) return;
    if (hour === null) {
      if (this.previewKey === null) return;
      this.previewKey = null;
      if (this.state && this.currentLine !== null) {
        this.card.update(this.currentLine, this.currentDetails, this.state);
      }
      this.card.endPreview();
      return;
    }
    const wx = this.conditionsAtHour(hour);
    if (!wx) return;
    const line = formatForecastLine(hour, wx);
    const details = formatForecastDetails(wx);
    const key = `${line}|${details}`;
    if (key !== this.previewKey) {
      this.previewKey = key;
      this.card.update(line, details, wx);
    }
    this.card.beginPreview();
  }

  /**
   * Advance current conditions along the 15-minute series between full
   * refreshes — precipitation onset/end shows in the sky within a minute
   * of its slot instead of waiting for the next 15-minute fetch.
   */
  private applyMinutely(): void {
    if (!this.state || this.minutely.length === 0) return;
    const next = refineWithMinutely(this.state, this.minutely, this.nowISO());
    if (next === this.state || conditionsEqual(this.state, next)) return;
    this.state = next;
    this.onChange?.(next);
  }

  private async fetchWeather(): Promise<void> {
    // The boot fetch can dwell in geo() for seconds (GPS permission prompt).
    // If a newer fetch starts meanwhile — setGeo pin, relocate — this one
    // must not apply its stale response over the newer location's weather.
    const seq = ++this.fetchSeq;
    try {
      const geo = await this.geo();
      const url = new URL("https://api.open-meteo.com/v1/forecast");
      url.searchParams.set("latitude", String(geo.lat));
      url.searchParams.set("longitude", String(geo.lon));
      url.searchParams.set(
        "current",
        "temperature_2m,apparent_temperature,weather_code,is_day,precipitation," +
          "wind_speed_10m,wind_direction_10m,wind_gusts_10m," +
          "relative_humidity_2m,cloud_cover,cloud_cover_high,pressure_msl,visibility,dew_point_2m,snowfall,snow_depth"
      );
      url.searchParams.set("daily", "sunrise,sunset,temperature_2m_max,temperature_2m_min");
      url.searchParams.set(
        "hourly",
        "temperature_2m,weather_code,precipitation,precipitation_probability," +
          "cloud_cover,cloud_cover_high,wind_speed_10m,wind_direction_10m,relative_humidity_2m,is_day," +
          "visibility,dew_point_2m,snowfall,snow_depth"
      );
      // Near-term 15-minute series (natively modelled in Europe/North
      // America, interpolated elsewhere) — 8 slots ≈ the next 2 hours.
      url.searchParams.set("minutely_15", "precipitation,weather_code,lightning_potential");
      url.searchParams.set("forecast_minutely_15", "8");
      url.searchParams.set("forecast_days", String(this.forecastDays));
      url.searchParams.set("timezone", "auto");
      const res = await fetchWithTimeout(url, { headers: { accept: "application/json" } });
      if (!res.ok) return;
      const data = (await res.json()) as {
        current?: OpenMeteoCurrent;
        daily?: OpenMeteoDaily;
        hourly?: OpenMeteoHourly;
        minutely_15?: OpenMeteoMinutely15;
        utc_offset_seconds?: number;
        timezone?: string;
      };
      const c = data.current;
      if (!c) return;
      if (seq !== this.fetchSeq) return; // superseded while in flight

      if (typeof data.utc_offset_seconds === "number" && Number.isFinite(data.utc_offset_seconds)) {
        this.utcOffsetSec = data.utc_offset_seconds;
      }
      if (typeof data.timezone === "string" && data.timezone.length > 0) {
        this.timezoneName = data.timezone;
      }

      this.lastFetchMs = Date.now();
      this.hourly = buildHourlyForecast(data.hourly);
      this.minutely = buildMinutely15(data.minutely_15);
      this.todayHighC = data.daily?.temperature_2m_max?.[0] ?? null;
      this.todayLowC = data.daily?.temperature_2m_min?.[0] ?? null;
      const key = (c.time ?? this.nowISO()).slice(0, 13) + ":00";
      const currentHour = this.hourly.find(slot => slot.timeISO === key);
      const derived = {
        ...deriveConditions(c, data.daily),
        latitude: geo.lat,
        surfaceWetness: currentHour?.surfaceWetness,
      };
      derived.snowDepthCm ??= currentHour?.snowDepthCm ?? null;
      const next = refineWithMinutely(derived, this.minutely, this.nowISO());
      const changed = !this.state || !conditionsEqual(this.state, next);
      this.state = next;
      if (changed) this.onChange?.(next);
      this.currentLine = formatLine(geo.city, c);
      this.currentDetails = formatDetails(c, this.todayRange());
      if (this.card && this.previewKey === null) {
        this.card.update(this.currentLine, this.currentDetails, this.state);
        window.setTimeout(() => this.card?.show(CARD_DURATION_MS), FIRST_SHOW_DELAY_MS);
      }
    } catch {
      // Network / CORS error — leave previous state intact, no card update.
    }
  }

  private async geo(): Promise<Geo> {
    if (this.manualGeo) {
      return this.commitGeo(this.manualGeo, "fixed");
    }
    if (this.cachedGeo) return this.cachedGeo;
    if (this.seedGeo) {
      return this.commitGeo(this.seedGeo, "fixed");
    }

    // Always learn the IP estimate (for VPN hints) even when GPS is preferred.
    const fromIp = await this.ipGeo();
    if (fromIp) this.ipEstimate = fromIp;
    // A manual pin set while detection was in flight wins over the result.
    if (this.manualGeo) return this.commitGeo(this.manualGeo, "fixed");

    if (this.geoMode === "prefer") {
      const browser = await this.browserGeo();
      if (this.manualGeo) return this.commitGeo(this.manualGeo, "fixed");
      if (browser) {
        const named = await this.withCityName(browser);
        if (this.manualGeo) return this.commitGeo(this.manualGeo, "fixed");
        return this.commitGeo(named, "gps");
      }
    }

    if (fromIp) return this.commitGeo(fromIp, "ip");

    if (this.geoMode === "fallback") {
      const browser = await this.browserGeo();
      if (this.manualGeo) return this.commitGeo(this.manualGeo, "fixed");
      if (browser) {
        const named = await this.withCityName(browser);
        if (this.manualGeo) return this.commitGeo(this.manualGeo, "fixed");
        return this.commitGeo(named, "gps");
      }
    }

    if (this.cache) {
      try {
        const saved = localStorage.getItem(GEO_CACHE_KEY);
        if (saved) {
          const g = JSON.parse(saved) as Partial<Geo>;
          if (Number.isFinite(g.lat) && Number.isFinite(g.lon) && typeof g.city === "string") {
            return this.commitGeo(
              { lat: g.lat as number, lon: g.lon as number, city: g.city },
              "cache"
            );
          }
        }
      } catch {
        /* fall through */
      }
    }
    return this.commitGeo(FALLBACK_GEO, "fallback");
  }

  private async ipGeo(): Promise<Geo | null> {
    try {
      const res = await fetchWithTimeout("https://get.geojs.io/v1/ip/geo.json");
      if (!res.ok) return null;
      const j = (await res.json()) as {
        latitude?: string | number;
        longitude?: string | number;
        city?: string;
      };
      const lat = Number(j.latitude);
      const lon = Number(j.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return {
        lat,
        lon,
        city: typeof j.city === "string" && j.city.length > 0 ? j.city : "your area",
      };
    } catch {
      return null;
    }
  }

  private commitGeo(geo: Geo, source: LocationSource): Geo {
    this.cachedGeo = geo;
    this.geoSource = source;
    if (this.cache) {
      try {
        // A manual pin is marked so the next visit restores it as a pin
        // instead of letting IP detection overwrite the visitor's choice.
        localStorage.setItem(
          GEO_CACHE_KEY,
          JSON.stringify(source === "fixed" ? { ...geo, src: "fixed" } : geo)
        );
      } catch {
        /* private mode */
      }
    }
    if (!this.locatedSettled) {
      this.locatedSettled = true;
      this.resolveLocated({ lat: geo.lat, lon: geo.lon });
    }
    return geo;
  }

  private browserGeo(): Promise<Geo | null> {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            city: "your area",
          }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 }
      );
    });
  }

  /** Fill in a real city name for GPS pins that only have "your area". */
  private async withCityName(geo: Geo): Promise<Geo> {
    if (geo.city && geo.city !== "your area") return geo;
    const city = await reverseGeocodeCity(geo.lat, geo.lon);
    return city ? { ...geo, city } : geo;
  }

  /** "Now" as a location-local ISO string comparable to Open-Meteo hours. */
  private nowISO(d: Date = new Date()): string {
    if (this.utcOffsetSec != null) return isoInUtcOffset(d, this.utcOffsetSec);
    return localIso(d);
  }
}

function resolveGeoMode(mode: GeolocationMode | undefined): "off" | "prefer" | "fallback" {
  if (mode === true || mode === "prefer") return "prefer";
  if (mode === "fallback") return "fallback";
  return "off";
}

function conditionsEqual(a: WeatherConditions, b: WeatherConditions): boolean {
  return (
    a.cloudiness === b.cloudiness &&
    a.precipitation === b.precipitation &&
    a.intensity === b.intensity &&
    a.thunder === b.thunder &&
    a.fog === b.fog &&
    a.isDay === b.isDay &&
    a.windSpeed === b.windSpeed &&
    a.temperatureC === b.temperatureC &&
    a.sunriseH === b.sunriseH &&
    a.sunsetH === b.sunsetH &&
    a.latitude === b.latitude &&
    a.weatherCode === b.weatherCode &&
    a.humidity === b.humidity &&
    a.cloudCover === b.cloudCover &&
    a.cloudCoverHigh === b.cloudCoverHigh &&
    a.pressureMsl === b.pressureMsl &&
    a.windDirection === b.windDirection &&
    a.windGusts === b.windGusts &&
    a.visibilityM === b.visibilityM &&
    a.dewPointC === b.dewPointC &&
    a.snowfallCm === b.snowfallCm &&
    a.snowDepthCm === b.snowDepthCm &&
    a.surfaceWetness === b.surfaceWetness &&
    a.lightningPotential === b.lightningPotential
  );
}

/** Local wall-clock "YYYY-MM-DDTHH:MM" — comparable to Open-Meteo strings. */
function localIso(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

/** Browser-friendly reverse geocode (no API key). */
async function reverseGeocodeCity(lat: number, lon: number): Promise<string | null> {
  try {
    const url = new URL("https://api.bigdatacloud.net/data/reverse-geocode-client");
    url.searchParams.set("latitude", String(lat));
    url.searchParams.set("longitude", String(lon));
    url.searchParams.set("localityLanguage", "en");
    const res = await fetchWithTimeout(url, { headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      city?: string;
      locality?: string;
      principalSubdivision?: string;
    };
    const city =
      (typeof j.city === "string" && j.city) ||
      (typeof j.locality === "string" && j.locality) ||
      (typeof j.principalSubdivision === "string" && j.principalSubdivision) ||
      "";
    return city.length > 0 ? city : null;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController();
  const timeout = window.setTimeout(() => ctrl.abort(), WEATHER_FETCH_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: ctrl.signal });
  } finally {
    window.clearTimeout(timeout);
  }
}

function formatLine(city: string, c: OpenMeteoCurrent): string {
  const desc = describeWeather(c.weather_code, c.is_day !== 0);
  const t = Math.round(c.temperature_2m);
  const feels =
    c.apparent_temperature !== undefined ? Math.round(c.apparent_temperature) : t;
  let line = `${city}: ${desc}, ${t}°C`;
  if (Math.abs(feels - t) >= 2) line += ` (feels ${feels}°)`;
  return line;
}

/** Compass point (8-wind) for a meteorological wind direction in degrees. */
export function compassDir(deg: number): string {
  const points = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return points[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

/** Second card line: wind, humidity, pressure, and today's high/low. */
function formatDetails(
  c: OpenMeteoCurrent,
  range: { highC: number; lowC: number } | null
): string {
  const parts: string[] = [];
  if (c.wind_speed_10m !== undefined) {
    let wind = `wind ${Math.round(c.wind_speed_10m)} km/h`;
    if (c.wind_direction_10m !== undefined) wind += ` ${compassDir(c.wind_direction_10m)}`;
    const gusts = c.wind_gusts_10m;
    if (gusts !== undefined && gusts >= 20 && gusts >= c.wind_speed_10m * 1.5) {
      wind += `, gusts ${Math.round(gusts)}`;
    }
    parts.push(wind);
  }
  if (c.relative_humidity_2m !== undefined) {
    parts.push(`humidity ${Math.round(c.relative_humidity_2m)}%`);
  }
  if (c.pressure_msl !== undefined) parts.push(`${Math.round(c.pressure_msl)} hPa`);
  if (range) parts.push(`↑${Math.round(range.highC)}° ↓${Math.round(range.lowC)}°`);
  return parts.join(" · ");
}

/** Card line for a forecast hour, e.g. "18:00 — raining, 24°C". */
export function formatForecastLine(hour: number, wx: WeatherConditions): string {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  const desc = wx.weatherCode != null ? describeWeather(wx.weatherCode, wx.isDay) : "forecast";
  return `${h}:00 — ${desc}, ${Math.round(wx.temperatureC)}°C`;
}

/** Card detail line for a forecast hour: precip chance, wind, humidity. */
export function formatForecastDetails(wx: WeatherConditions): string {
  const parts: string[] = [];
  if (wx.precipProbability != null && wx.precipProbability >= 5) {
    parts.push(`${Math.round(wx.precipProbability)}% precip`);
  }
  parts.push(`wind ${Math.round(wx.windSpeed)} km/h`);
  if (wx.humidity != null) parts.push(`humidity ${Math.round(wx.humidity)}%`);
  return parts.join(" · ");
}

/** Human-readable phrase for a WMO weather code. */
export function describeWeather(code: number, isDay: boolean): string {
  switch (code) {
    case 0:
      return isDay ? "clear skies" : "clear night";
    case 1:
    case 2:
      return isDay ? "mostly sunny" : "mostly clear";
    case 3:
      return "overcast";
    case 45:
    case 48:
      return "foggy";
    case 51:
    case 53:
    case 55:
      return "drizzling";
    case 56:
    case 57:
      return "freezing drizzle";
    case 61:
    case 63:
    case 65:
      return "raining";
    case 66:
    case 67:
      return "freezing rain";
    case 71:
    case 73:
    case 75:
      return "snowing";
    case 77:
      return "snow grains";
    case 80:
    case 81:
    case 82:
      return "rain showers";
    case 85:
    case 86:
      return "snow showers";
    case 95:
      return "thunderstorm";
    case 96:
    case 99:
      return "thunderstorm with hail";
    default:
      return "weathering";
  }
}

class WeatherCard {
  private readonly el: HTMLDivElement;
  private hideTimer: number | null = null;
  /** `pinned` = always visible; `ambient` = peek then fade; `hidden` = off. */
  private mode: "ambient" | "pinned" | "hidden" = "ambient";
  /** Forecast preview holds the card on screen regardless of fade timers. */
  private previewing = false;

  constructor(opts: WeatherCardOptions) {
    injectStylesOnce();
    this.el = document.createElement("div");
    this.el.className = "wx-card";
    if (opts.position) this.el.dataset.position = opts.position;
    this.el.setAttribute("role", "status");
    this.el.setAttribute("aria-live", "polite");
    this.el.innerHTML = `
      <span class="wx-card__icon" aria-hidden="true">☁</span>
      <span class="wx-card__body">
        <span class="wx-card__line"></span>
        <span class="wx-card__details" hidden></span>
      </span>
    `;
    opts.parent.appendChild(this.el);
  }

  update(line: string, details: string, conditions: WeatherConditions): void {
    const lineEl = this.el.querySelector<HTMLSpanElement>(".wx-card__line");
    const detailsEl = this.el.querySelector<HTMLSpanElement>(".wx-card__details");
    const iconEl = this.el.querySelector<HTMLSpanElement>(".wx-card__icon");
    if (lineEl) lineEl.textContent = line;
    if (detailsEl) {
      detailsEl.textContent = details;
      detailsEl.hidden = details.length === 0;
    }
    if (iconEl) iconEl.textContent = weatherIcon(conditions);
  }

  remove(): void {
    if (this.hideTimer !== null) window.clearTimeout(this.hideTimer);
    this.el.remove();
  }

  beginPreview(): void {
    if (this.previewing || this.mode === "hidden") return;
    this.previewing = true;
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    this.el.hidden = false;
    this.el.classList.add("wx-card--visible");
  }

  endPreview(): void {
    if (!this.previewing) return;
    this.previewing = false;
    // Pinned cards stay; ambient cards linger a beat, then fade as usual.
    if (this.mode === "ambient") this.show(4_000);
  }

  show(durationMs: number): void {
    if (this.mode === "hidden" || this.previewing) return;
    this.el.hidden = false;
    this.el.classList.add("wx-card--visible");
    if (this.mode === "pinned") {
      if (this.hideTimer !== null) window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
      return;
    }
    if (this.hideTimer !== null) window.clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      this.el.classList.remove("wx-card--visible");
      this.hideTimer = null;
    }, durationMs);
  }

  setVisible(visible: boolean): void {
    this.mode = visible ? "pinned" : "hidden";
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.mode === "hidden") {
      this.el.classList.remove("wx-card--visible");
      this.el.hidden = true;
      return;
    }
    this.el.hidden = false;
    this.el.classList.add("wx-card--visible");
  }
}

/** Single-glyph icon for conditions — the same one the card shows. */
export function weatherIcon(c: WeatherConditions): string {
  if (c.thunder) return "⚡";
  if (c.precipitation === "snow") return "❄";
  if (c.precipitation === "rain") return "☂";
  if (c.fog) return "≋";
  if (c.cloudiness === 2) return "☁";
  if (c.cloudiness === 1) return "⛅";
  return c.isDay ? "☀" : "☾";
}

let stylesInjected = false;
function injectStylesOnce(): void {
  if (stylesInjected) return;
  stylesInjected = true;
  const style = document.createElement("style");
  style.textContent = `
    .wx-card {
      position: fixed;
      top: 14px;
      right: 14px;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 10px;
      background: var(--paper, #1f1e26);
      color: var(--ink, #e8e4d8);
      border: 1px solid var(--ink-soft, #8a8678);
      border-radius: 2px;
      font: 500 11.5px/1.3 "Ioskeley Mono", ui-monospace, "JetBrains Mono", "SF Mono", Menlo, Consolas, monospace;
      letter-spacing: 0.04em;
      box-shadow: 0 4px 0 rgba(0, 0, 0, 0.22);
      pointer-events: none;
      opacity: 0;
      transform: translateY(-6px);
      transition: opacity 360ms ease, transform 360ms cubic-bezier(.2,.7,.2,1.4);
      z-index: 12;
      max-width: min(64vw, 320px);
    }
    .wx-card[data-position="top-left"] { top: 14px; right: auto; left: 14px; }
    .wx-card[data-position="bottom-right"] { top: auto; bottom: 14px; right: 14px; }
    .wx-card[data-position="bottom-left"] { top: auto; bottom: 14px; right: auto; left: 14px; }
    .wx-card--visible {
      opacity: 1;
      transform: translateY(0);
    }
    .wx-card__icon {
      font-size: 14px;
      line-height: 1;
      opacity: 0.85;
    }
    .wx-card__body {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .wx-card__details {
      font-size: 10px;
      letter-spacing: 0.03em;
      opacity: 0.72;
    }
    @media (max-width: 480px) {
      .wx-card,
      .wx-card[data-position="top-right"],
      .wx-card[data-position="top-left"] {
        top: auto;
        bottom: calc(14px + env(safe-area-inset-bottom, 0px));
        right: 12px;
        left: auto;
        max-width: min(92vw, 300px);
        font-size: 11px;
        padding: 7px 11px;
        z-index: 11;
      }
      .wx-card[data-position="bottom-left"] {
        left: 12px;
        right: auto;
      }
      .wx-card[data-position="top-left"] {
        /* Still bottom on phones so it clears the brand block. */
        left: 12px;
        right: auto;
      }
      .wx-card__line {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .wx-card { transition: opacity 200ms ease; transform: none; }
    }
  `;
  document.head.appendChild(style);
}

export {
  buildHourlyForecast,
  buildMinutely15,
  dateAsLocationLocal,
  decimalHourInUtcOffset,
  deriveConditions,
  forecastConditionsAt,
  geoDistanceKm,
  intensityFromPrecip,
  isoInUtcOffset,
  isoToHour,
  refineWithMinutely,
  timezoneOffsetMismatch,
  type ForecastHour,
  type MinutelySlot,
  type OpenMeteoCurrent,
  type OpenMeteoDaily,
  type OpenMeteoHourly,
  type OpenMeteoMinutely15,
} from "./weather-logic.js";
