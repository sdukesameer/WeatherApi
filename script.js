// =========================================================
// Skyline — Weather Dashboard
// Vanilla JS · Open-Meteo (Forecast, Historical archive, Air Quality, Geocoding)
// No API key: every endpoint used here is free and keyless.
//
// Organised top-to-bottom: config → storage → state → DOM refs → icons & codes →
// units/format → sky theme → canvas → API layer → data model → render → tiles →
// charts & sheets → events → install → init
// =========================================================

const CONFIG = {
  forecastUrl: "https://api.open-meteo.com/v1/forecast",
  archiveUrl: "https://archive-api.open-meteo.com/v1/archive",
  airUrl: "https://air-quality-api.open-meteo.com/v1/air-quality",
  geocodeUrl: "https://geocoding-api.open-meteo.com/v1/search",
  reverseUrl: "https://nominatim.openstreetmap.org/reverse",
  forecastDays: 16,
  // The forecast endpoint also serves the recent past (up to 92 days back, with
  // UV/visibility/rain chance); anything older comes from the ERA5 archive.
  recentPastDays: 90,
  historyStart: "1940-01-01",
  airDays: 5,
  recentLimit: 6,
  favoriteLimit: 8,
  // Auto-refresh cadence, and the age at which cached data counts as stale.
  refreshMs: 10 * 60 * 1000,
  requestTimeoutMs: 15000,
  suggestDebounceMs: 250,
};

const KEYS = {
  unit: "skyline:unit",
  recent: "skyline:recent",
  favorites: "skyline:favorites",
  cache: "skyline:cache:v2",
  tiles: "skyline:tiles",
  installDismissed: "skyline:installDismissed",
};

// ---------- Storage (never let bad localStorage break the app) ----------
const store = {
  get(key, fallback) {
    let raw;
    try {
      raw = localStorage.getItem(key);
    } catch {
      return fallback; // private mode / storage disabled
    }
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return raw; // tolerate values written before they were JSON-encoded
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* quota or disabled storage — persistence is a nicety, not a requirement */
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};

const asArray = (value) => (Array.isArray(value) ? value : []);

// ---------- State ----------
const state = {
  unit: "metric",
  recent: [],
  favorites: [],
  place: null, // { lat, lon, name, country }
  raw: null, // { forecast, air } — API JSON as received, kept for the offline cache
  data: null, // normalised: { tz, current, hourly, daily, air, airNow, fetchedAt, stale }
  selectedDate: null, // YYYY-MM-DD in the city's zone; null means today
  history: new Map(), // date key → { tz, day, hours, source } for dates outside the forecast
  tiles: [], // [{ id, on }] in display order
  openTile: null,
  suggestions: [],
  activeSuggestion: -1,
  suggestSeq: 0,
  weatherAbort: null,
  dayAbort: null,
  refreshTimer: null,
  tickTimer: null,
};

// ---------- DOM refs ----------
const $ = (id) => document.getElementById(id);
const el = {
  form: $("search-form"),
  input: $("search-input"),
  suggestions: $("suggestions"),
  locateBtn: $("locate-btn"),
  unitToggle: $("unit-toggle"),
  placesBar: $("places-bar"),

  statusBanner: $("status-banner"),
  statusText: $("status-text"),
  statusRetry: $("status-retry"),
  statusDismiss: $("status-dismiss"),
  installBanner: $("install-banner"),
  installText: $("install-text"),
  installBtn: $("install-btn"),
  installDismiss: $("install-dismiss"),

  dashboard: $("dashboard"),
  skeleton: $("skeleton"),

  cityName: $("city-name"),
  cityMeta: $("city-meta"),
  favBtn: $("fav-btn"),
  shareBtn: $("share-btn"),
  refreshBtn: $("refresh-btn"),
  heroArt: $("hero-art"),
  temp: $("temp"),
  conditionLabel: $("condition-label"),
  feelsLike: $("feels-like"),
  hiLo: $("hi-lo"),

  datePrev: $("date-prev"),
  dateNext: $("date-next"),
  dateInput: $("date-input"),
  dateToday: $("date-today"),

  hourlyTitle: $("hourly-title"),
  hourlyStrip: $("hourly-strip"),
  hourlyScroll: $("hourly-scroll"),
  hourlySpark: $("hourly-spark"),
  dailyList: $("daily-list"),
  tiles: $("tiles"),
  editTiles: $("edit-tiles"),

  detailSheet: $("detail-sheet"),
  detailTitle: $("detail-title"),
  detailDay: $("detail-day"),
  detailPrev: $("detail-prev"),
  detailNext: $("detail-next"),
  detailBody: $("detail-body"),
  tilesSheet: $("tiles-sheet"),
  tilesEditor: $("tiles-editor"),
  tilesReset: $("tiles-reset"),
};

// ---------- Icon set (inline SVG, currentColor) ----------
// Class hooks (rays / drops / bolt) let CSS animate the large hero icon.
const ICONS = {
  sun: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="4.5" stroke="currentColor" stroke-width="1.6"/><g class="rays" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 2v2.4M12 19.6V22M4.2 4.2l1.7 1.7M18.1 18.1l1.7 1.7M2 12h2.4M19.6 12H22M4.2 19.8l1.7-1.7M18.1 5.9l1.7-1.7"/></g></svg>`,
  moon: `<svg viewBox="0 0 24 24" fill="none"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  cloud: `<svg viewBox="0 0 24 24" fill="none"><path d="M6.5 18a4 4 0 1 1 .74-7.94 5.5 5.5 0 0 1 10.68 1.6A3.8 3.8 0 0 1 17 18H6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  cloudSun: `<svg viewBox="0 0 24 24" fill="none"><circle cx="8" cy="8" r="3" stroke="currentColor" stroke-width="1.6"/><g stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 2.5v1.6M3.5 8H2M4.6 4.6l1.1 1.1"/></g><path d="M8.2 18h9.3A3.8 3.8 0 0 0 18 10.4a5.5 5.5 0 0 0-8-4.3" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  rain: `<svg viewBox="0 0 24 24" fill="none"><path d="M6.5 14.5a4 4 0 1 1 .74-7.94 5.5 5.5 0 0 1 10.68 1.6A3.8 3.8 0 0 1 17 14.5H6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><g class="drops" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 17.5l-1 2.5M12.5 17.5l-1 2.5M17 17.5l-1 2.5"/></g></svg>`,
  thunder: `<svg viewBox="0 0 24 24" fill="none"><path d="M6.5 13.5a4 4 0 1 1 .74-7.94 5.5 5.5 0 0 1 10.68 1.6A3.8 3.8 0 0 1 17 13.5H6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path class="bolt" d="M13 14l-3 5h3l-2 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  snow: `<svg viewBox="0 0 24 24" fill="none"><path d="M6.5 13.5a4 4 0 1 1 .74-7.94 5.5 5.5 0 0 1 10.68 1.6A3.8 3.8 0 0 1 17 13.5H6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><g class="drops" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M9 17v4M9 17.8l-1.6 1M9 17.8l1.6 1M15 17v4M15 17.8l-1.6 1M15 17.8l1.6 1"/></g></svg>`,
  mist: `<svg viewBox="0 0 24 24" fill="none"><g stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 9h13M4 13h16M4 17h11"/></g></svg>`,
};

// WMO weather interpretation codes → [description, kind].
const WMO = {
  0: ["Clear sky", "clear"], 1: ["Mainly clear", "clear"], 2: ["Partly cloudy", "partly"], 3: ["Overcast", "cloudy"],
  45: ["Fog", "fog"], 48: ["Freezing fog", "fog"],
  51: ["Light drizzle", "rain"], 53: ["Drizzle", "rain"], 55: ["Heavy drizzle", "rain"],
  56: ["Freezing drizzle", "rain"], 57: ["Heavy freezing drizzle", "rain"],
  61: ["Light rain", "rain"], 63: ["Rain", "rain"], 65: ["Heavy rain", "rain"],
  66: ["Freezing rain", "rain"], 67: ["Heavy freezing rain", "rain"],
  71: ["Light snow", "snow"], 73: ["Snow", "snow"], 75: ["Heavy snow", "snow"], 77: ["Snow grains", "snow"],
  80: ["Light showers", "rain"], 81: ["Showers", "rain"], 82: ["Violent showers", "rain"],
  85: ["Snow showers", "snow"], 86: ["Heavy snow showers", "snow"],
  95: ["Thunderstorm", "thunder"], 96: ["Thunderstorm with hail", "thunder"], 99: ["Severe thunderstorm with hail", "thunder"],
};
const wmo = (code) => WMO[code] || ["—", "cloudy"];

function iconFor(code, isDay = true) {
  switch (wmo(code)[1]) {
    case "clear": return isDay ? ICONS.sun : ICONS.moon;
    case "partly": return isDay ? ICONS.cloudSun : ICONS.cloud;
    case "cloudy": return ICONS.cloud;
    case "rain": return ICONS.rain;
    case "thunder": return ICONS.thunder;
    case "snow": return ICONS.snow;
    default: return ICONS.mist;
  }
}

// Maps onto the sky theme / particle modes.
function conditionKey(code, isDay = true) {
  switch (wmo(code)[1]) {
    case "clear": return isDay ? "clear-day" : "clear-night";
    case "partly":
    case "cloudy": return "clouds";
    case "rain": return "rain";
    case "thunder": return "thunderstorm";
    case "snow": return "snow";
    default: return "mist";
  }
}

// ---------- Units & formatting ----------
// Requested in °C, m/s, metres, hPa and mm. Everything below converts from
// those canonical values so no re-fetch is needed on a unit switch.
const UNITS = {
  metric: {
    temp: (c) => c,
    tempSuffix: "°C",
    speed: (ms) => ms * 3.6,
    speedLabel: "km/h",
    distance: (m) => m / 1000,
    distanceLabel: "km",
    pressure: (hpa) => hpa,
    pressureLabel: "hPa",
    pressureDigits: 0,
    depth: (mm) => mm,
    depthLabel: "mm",
  },
  imperial: {
    temp: (c) => (c * 9) / 5 + 32,
    tempSuffix: "°F",
    speed: (ms) => ms * 2.236936,
    speedLabel: "mph",
    distance: (m) => m / 1609.344,
    distanceLabel: "mi",
    pressure: (hpa) => hpa * 0.02953,
    pressureLabel: "inHg",
    pressureDigits: 2,
    depth: (mm) => mm / 25.4,
    depthLabel: "in",
  },
};

const unitSet = () => UNITS[state.unit] || UNITS.metric;

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

function temp(celsius, { withUnit = false } = {}) {
  if (!isNum(celsius)) return "--°";
  const u = unitSet();
  return `${Math.round(u.temp(celsius))}°${withUnit ? u.tempSuffix.slice(1) : ""}`;
}

function speed(ms) {
  const u = unitSet();
  return isNum(ms) ? `${Math.round(u.speed(ms))} ${u.speedLabel}` : "--";
}

function distance(metres) {
  const u = unitSet();
  if (!isNum(metres)) return "--";
  const value = u.distance(metres);
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${u.distanceLabel}`;
}

function pressure(hpa) {
  const u = unitSet();
  return isNum(hpa) ? `${u.pressure(hpa).toFixed(u.pressureDigits)} ${u.pressureLabel}` : "--";
}

function depth(mm) {
  const u = unitSet();
  return isNum(mm) ? `${u.depth(mm).toFixed(u.depthLabel === "in" ? 2 : 1)} ${u.depthLabel}` : "--";
}

const pct = (v) => (isNum(v) ? `${Math.round(v)}%` : "--");

// A city's local wall clock = its UTC instant shifted by the city's offset,
// then read back with the getUTC* family so the browser's own zone never leaks in.
// ponytail: one offset per response — hours across a DST switch inside the
// 16-day window read an hour off. Use `timezone` + Intl if that ever matters.
const shiftToCity = (unixSeconds, tzOffsetSeconds) =>
  new Date((unixSeconds + (tzOffsetSeconds || 0)) * 1000);

function formatCityTime(unixSeconds, tzOffsetSeconds) {
  if (!isNum(unixSeconds)) return "--:--";
  const d = shiftToCity(unixSeconds, tzOffsetSeconds);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

// Calendar day in the *city's* zone, as YYYY-MM-DD.
const cityDateKey = (unixSeconds, tzOffsetSeconds) =>
  shiftToCity(unixSeconds, tzOffsetSeconds).toISOString().slice(0, 10);

const shiftKey = (key, days) => new Date(Date.parse(key) + days * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// Format a YYYY-MM-DD key without letting the browser's timezone shift the day.
function formatDayKey(key, options) {
  const d = new Date(`${key}T00:00:00Z`);
  return d.toLocaleDateString(undefined, { timeZone: "UTC", ...options });
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function relativeTime(timestampMs) {
  const diff = Math.round((Date.now() - timestampMs) / 1000);
  if (diff < 45) return "just now";
  if (diff < 90) return "1 min ago";
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 7200) return "1 hour ago";
  return `${Math.round(diff / 3600)} hours ago`;
}

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
const compassPoint = (deg) => (isNum(deg) ? COMPASS[Math.round(deg / 22.5) % 16] : "");

// US EPA AQI bands.
function aqiLabel(aqi) {
  if (!isNum(aqi)) return "--";
  if (aqi <= 50) return "Good";
  if (aqi <= 100) return "Moderate";
  if (aqi <= 150) return "Unhealthy for sensitive groups";
  if (aqi <= 200) return "Unhealthy";
  if (aqi <= 300) return "Very unhealthy";
  return "Hazardous";
}

const uvLabel = (uv) => (uv < 3 ? "Low" : uv < 6 ? "Moderate" : uv < 8 ? "High" : uv < 11 ? "Very high" : "Extreme");

const BEAUFORT = [[0.5, "Calm"], [1.6, "Light air"], [3.4, "Light breeze"], [5.5, "Gentle breeze"], [8, "Moderate breeze"],
  [10.8, "Fresh breeze"], [13.9, "Strong breeze"], [17.2, "Near gale"], [20.8, "Gale"], [24.5, "Strong gale"],
  [28.5, "Storm"], [32.7, "Violent storm"]];
const beaufort = (ms) => (isNum(ms) ? (BEAUFORT.find(([limit]) => ms < limit) || [0, "Hurricane force"])[1] : "");

const dewComfort = (dew) => (dew >= 24 ? "Oppressive" : dew >= 20 ? "Muggy" : dew >= 16 ? "Sticky" : dew >= 10 ? "Comfortable" : "Dry air");
const visibilityLabel = (m) => (m >= 10000 ? "Clear" : m >= 4000 ? "Moderate" : m >= 1000 ? "Poor" : "Fog");
const cloudLabel = (c) => (c <= 10 ? "Clear sky" : c <= 50 ? "Partly cloudy" : c <= 85 ? "Mostly cloudy" : "Overcast");

// Moon phase from a reference new moon (2000-01-06 18:14 UTC) — no API needed.
const SYNODIC = 29.530588853;
const MOON_NAMES = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
const MOON_EMOJI = ["🌑", "🌒", "🌓", "🌔", "🌕", "🌖", "🌗", "🌘"];
function moonPhase(unix) {
  const age = ((((unix - 947182440) / 86400) % SYNODIC) + SYNODIC) % SYNODIC;
  const index = Math.floor((age / SYNODIC) * 8 + 0.5) % 8;
  return {
    age,
    name: MOON_NAMES[index],
    emoji: MOON_EMOJI[index],
    illumination: (1 - Math.cos((2 * Math.PI * age) / SYNODIC)) / 2,
    nextFull: unix + (((SYNODIC / 2 - age) % SYNODIC + SYNODIC) % SYNODIC) * 86400,
    nextNew: unix + (SYNODIC - age) * 86400,
  };
}

function debounce(fn, wait) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

// ---------- Sky theme (time of day + condition tint) ----------
const SKY_PHASES = {
  // Accents double as UI affordances (sparkline, sun dot, focus rings), so each
  // one has to clear ~3:1 against its own phase's backdrop.
  night: { bg: ["#050912", "#131c30"], accent: "#9db4ff" },
  dawn: { bg: ["#2b2a55", "#f7a072"], accent: "#ffd27a" },
  morning: { bg: ["#2f8fe0", "#bfe3ff"], accent: "#ffe29a" },
  midday: { bg: ["#1f7bd6", "#57c2ff"], accent: "#ffe29a" },
  afternoon: { bg: ["#1f6fc4", "#f6b352"], accent: "#ffcf7d" },
  dusk: { bg: ["#33235c", "#ff8a5c"], accent: "#ffb37b" },
};

const CONDITION_TINTS = {
  clouds: { toward: "#8a97a8", amount: 0.35 },
  rain: { toward: "#3b4a5a", amount: 0.5 },
  thunderstorm: { toward: "#241c38", amount: 0.6 },
  snow: { toward: "#e4ecf5", amount: 0.5 },
  mist: { toward: "#9aa3ac", amount: 0.45 },
};

function getSkyPhase(now, sunrise, sunset) {
  const twilight = 45 * 60;
  const dayLength = sunset - sunrise;
  // Polar night has no usable sunrise/sunset, which would make the progress NaN.
  if (!isNum(dayLength) || dayLength <= 0) return "night";
  if (now < sunrise - twilight || now > sunset + twilight) return "night";
  if (now < sunrise + twilight) return "dawn";
  if (now > sunset - twilight) return "dusk";
  const progress = (now - sunrise) / dayLength;
  if (progress < 0.35) return "morning";
  if (progress < 0.65) return "midday";
  return "afternoon";
}

function hexToRgb(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixRgb(hexA, hexB, t) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return a.map((c, i) => Math.round(c + (b[i] - c) * t));
}

const rgbCss = (rgb) => `rgb(${rgb.join(",")})`;

// WCAG relative luminance — used to decide whether the page needs dark or
// light text, instead of hardcoding it per weather condition.
function luminance([r, g, b]) {
  const [rs, gs, bs] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function applySkyTheme(condKey, sunrise, sunset, now) {
  const phase = getSkyPhase(now, sunrise, sunset);
  const { bg: [bg1Base, bg2Base], accent } = SKY_PHASES[phase];
  const tint = CONDITION_TINTS[condKey];
  const bg1 = tint ? mixRgb(bg1Base, tint.toward, tint.amount) : hexToRgb(bg1Base);
  const bg2 = tint ? mixRgb(bg2Base, tint.toward, tint.amount) : hexToRgb(bg2Base);

  const body = document.body;
  body.style.setProperty("--bg-1", rgbCss(bg1));
  body.style.setProperty("--bg-2", rgbCss(bg2));
  body.style.setProperty("--accent", accent);

  // Light backdrops (snow, bright midday) need dark ink to stay readable.
  // 0.197 is where white and dark ink give equal contrast against a backdrop —
  // above it, dark ink wins. Guessing higher leaves white text on bright skies.
  const light = (luminance(bg1) + luminance(bg2)) / 2 > 0.197;
  body.setAttribute("data-surface", light ? "light" : "dark");
  body.dataset.phase = phase;

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute("content", rgbCss(bg1));
}

// ---------- Sky canvas (ambient particles) ----------
const canvas = document.getElementById("sky-canvas");
const ctx2d = canvas ? canvas.getContext("2d") : null;
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const sky = {
  mode: "clear-day",
  particles: [],
  width: 0,
  height: 0,
  frame: null,
  flash: 0,
  nextFlashAt: 0,
  elapsed: 0,
};

function resizeCanvas() {
  if (!canvas || !ctx2d) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  sky.width = window.innerWidth;
  sky.height = window.innerHeight;
  // Back the canvas with device pixels so particles aren't blurry on retina.
  canvas.width = Math.round(sky.width * dpr);
  canvas.height = Math.round(sky.height * dpr);
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  seedParticles(sky.mode); // re-seed so nothing is stranded off-screen
}

function seedParticles(mode) {
  sky.mode = mode;
  sky.particles = [];
  if (!canvas) return;
  const { width: w, height: h } = sky;
  if (!w || !h) return;

  // Scale the particle count to the viewport so phones don't do desktop work.
  const density = Math.min(1.6, Math.max(0.45, (w * h) / (1440 * 900)));

  if (mode === "rain" || mode === "thunderstorm") {
    const n = Math.round(110 * density);
    for (let i = 0; i < n; i++) {
      sky.particles.push({ x: Math.random() * w, y: Math.random() * h, len: 10 + Math.random() * 14, speed: 6 + Math.random() * 6 });
    }
  } else if (mode === "snow") {
    const n = Math.round(90 * density);
    for (let i = 0; i < n; i++) {
      sky.particles.push({ x: Math.random() * w, y: Math.random() * h, r: 1.5 + Math.random() * 2.5, speed: 0.6 + Math.random() * 1.2, drift: Math.random() - 0.5 });
    }
  } else if (mode === "clear-night") {
    const n = Math.round(70 * density);
    for (let i = 0; i < n; i++) {
      sky.particles.push({ x: Math.random() * w, y: Math.random() * h * 0.7, r: Math.random() * 1.4, tw: Math.random() * Math.PI * 2 });
    }
  }

  startSky();
}

function drawSky(animate) {
  const { width: w, height: h } = sky;
  ctx2d.clearRect(0, 0, w, h);

  if (sky.mode === "rain" || sky.mode === "thunderstorm") {
    ctx2d.strokeStyle = "rgba(180, 220, 255, 0.35)";
    ctx2d.lineWidth = 1.4;
    ctx2d.beginPath();
    sky.particles.forEach((p) => {
      ctx2d.moveTo(p.x, p.y);
      ctx2d.lineTo(p.x - 2, p.y + p.len);
      if (!animate) return;
      p.y += p.speed;
      if (p.y > h) {
        p.y = -p.len;
        p.x = Math.random() * w;
      }
    });
    ctx2d.stroke();

    // Occasional lightning wash, so thunderstorms read differently from rain.
    if (sky.mode === "thunderstorm" && animate) {
      sky.elapsed += 1;
      if (sky.elapsed > sky.nextFlashAt) {
        sky.flash = 1;
        sky.elapsed = 0;
        sky.nextFlashAt = 180 + Math.floor(Math.random() * 420);
      }
      if (sky.flash > 0) {
        ctx2d.fillStyle = `rgba(214, 226, 255, ${sky.flash * 0.16})`;
        ctx2d.fillRect(0, 0, w, h);
        sky.flash = Math.max(0, sky.flash - 0.08);
      }
    }
  } else if (sky.mode === "snow") {
    ctx2d.fillStyle = "rgba(255,255,255,0.85)";
    sky.particles.forEach((p) => {
      ctx2d.beginPath();
      ctx2d.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx2d.fill();
      if (!animate) return;
      p.y += p.speed;
      p.x += p.drift;
      if (p.y > h) {
        p.y = -4;
        p.x = Math.random() * w;
      }
      if (p.x < -4) p.x = w + 4;
      if (p.x > w + 4) p.x = -4;
    });
  } else if (sky.mode === "clear-night") {
    sky.particles.forEach((p) => {
      if (animate) p.tw += 0.02;
      const alpha = 0.4 + Math.sin(p.tw) * 0.4;
      ctx2d.fillStyle = `rgba(255,255,255,${Math.max(0, alpha)})`;
      ctx2d.beginPath();
      ctx2d.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx2d.fill();
    });
  }
}

function skyLoop() {
  drawSky(true);
  sky.frame = requestAnimationFrame(skyLoop);
}

function stopSky() {
  if (sky.frame !== null) {
    cancelAnimationFrame(sky.frame);
    sky.frame = null;
  }
}

// Only loop when there is something to animate, motion is allowed and the tab is visible.
function startSky() {
  stopSky();
  if (!ctx2d) return;
  if (!sky.particles.length) {
    ctx2d.clearRect(0, 0, sky.width, sky.height);
    return;
  }
  if (reduceMotion.matches) {
    drawSky(false); // one static frame
    return;
  }
  if (document.hidden) return;
  sky.frame = requestAnimationFrame(skyLoop);
}

// ---------- Status banner ----------
let retryAction = null;

function showBanner(message, { tone = "error", retry = null } = {}) {
  el.statusText.textContent = message;
  el.statusBanner.dataset.tone = tone;
  el.statusBanner.hidden = false;
  retryAction = retry;
  el.statusRetry.hidden = !retry;
}

function hideBanner() {
  el.statusBanner.hidden = true;
  el.statusRetry.hidden = true;
  retryAction = null;
}

function setLoading(isLoading) {
  el.skeleton.classList.toggle("active", isLoading);
  el.dashboard.classList.toggle("hidden", isLoading);
}

// ---------- API layer ----------
class ApiError extends Error {}

async function apiGet(base, params, parentSignal) {
  const url = new URL(base);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), CONFIG.requestTimeoutMs);
  const relay = () => controller.abort(parentSignal.reason);
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort(parentSignal.reason);
    else parentSignal.addEventListener("abort", relay, { once: true });
  }

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (res.status === 429) throw new ApiError("Too many requests — try again in a minute.");
    if (!res.ok) {
      // Open-Meteo explains 400s in a JSON `reason` field.
      const reason = await res.json().then((j) => j?.reason, () => "");
      throw new ApiError(reason ? `The weather service said: ${reason}` : `The weather service returned an error (${res.status}).`);
    }
    return await res.json();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.name === "AbortError") throw err; // superseded by a newer request
    if (err.name === "TimeoutError") throw new ApiError("The weather service took too long to respond.");
    // fetch() rejects with a TypeError for DNS/offline/CORS failures.
    throw new ApiError(navigator.onLine ? "Couldn't reach the weather service." : "You appear to be offline.");
  } finally {
    clearTimeout(timer);
    if (parentSignal) parentSignal.removeEventListener("abort", relay);
  }
}

async function geocode(query, signal) {
  const lang = (navigator.language || "en").slice(0, 2);
  const data = await apiGet(CONFIG.geocodeUrl, { name: query, count: 6, language: lang, format: "json" }, signal);
  return asArray(data?.results).map((r) => ({
    name: r.name,
    state: r.admin1 || "",
    country: r.country_code || "",
    countryName: r.country || "",
    lat: r.latitude,
    lon: r.longitude,
  }));
}

// Open-Meteo has no reverse geocoder; OpenStreetMap's Nominatim is free for
// occasional, user-triggered lookups like "use my location".
async function reverseGeocode(lat, lon, signal) {
  const data = await apiGet(CONFIG.reverseUrl, { lat, lon, format: "jsonv2", zoom: 10 }, signal);
  const a = data?.address || {};
  return {
    name: data?.name || a.city || a.town || a.village || a.county || "",
    country: (a.country_code || "").toUpperCase(),
  };
}

// ---------- Data model ----------
// Short field names → Open-Meteo variables. The same lists serve the forecast
// and the archive; the archive answers null for what it doesn't record
// (UV, visibility, rain chance), which the tiles report honestly.
const HOURLY = {
  temp: "temperature_2m", rh: "relative_humidity_2m", dew: "dew_point_2m", feels: "apparent_temperature",
  pop: "precipitation_probability", precip: "precipitation", rain: "rain", snow: "snowfall", code: "weather_code",
  pressure: "pressure_msl", cloud: "cloud_cover", vis: "visibility",
  wind: "wind_speed_10m", dir: "wind_direction_10m", gust: "wind_gusts_10m", uv: "uv_index",
};
const DAILY = {
  code: "weather_code", max: "temperature_2m_max", min: "temperature_2m_min",
  feelsMax: "apparent_temperature_max", feelsMin: "apparent_temperature_min",
  sunrise: "sunrise", sunset: "sunset", daylight: "daylight_duration", sunshine: "sunshine_duration",
  uv: "uv_index_max", precip: "precipitation_sum", rain: "rain_sum", snow: "snowfall_sum",
  precipHours: "precipitation_hours", pop: "precipitation_probability_max",
  wind: "wind_speed_10m_max", gust: "wind_gusts_10m_max", dir: "wind_direction_10m_dominant",
};
const CURRENT = {
  temp: "temperature_2m", rh: "relative_humidity_2m", dew: "dew_point_2m", feels: "apparent_temperature",
  precip: "precipitation", code: "weather_code", pressure: "pressure_msl", cloud: "cloud_cover", vis: "visibility",
  wind: "wind_speed_10m", dir: "wind_direction_10m", gust: "wind_gusts_10m", uv: "uv_index", isDay: "is_day",
};
const AIR_NOW = {
  aqi: "us_aqi", pm25: "pm2_5", pm10: "pm10", o3: "ozone", no2: "nitrogen_dioxide", co: "carbon_monoxide", so2: "sulphur_dioxide",
};
const AIR_HOURLY = { aqi: "us_aqi", pm25: "pm2_5" };

const vars = (map) => Object.values(map).join(",");

function pick(source, map, i) {
  const out = {};
  for (const [k, api] of Object.entries(map)) {
    const v = i === undefined ? source?.[api] : source?.[api]?.[i];
    out[k] = isNum(v) ? v : null;
  }
  return out;
}

// Open-Meteo returns columns ({ time: [...], temperature_2m: [...] }); the UI wants rows.
const rows = (block, map, tz) =>
  asArray(block?.time).map((t, i) => ({ t, key: cityDateKey(t, tz), ...pick(block, map, i) }));

function normalise(forecast, air) {
  const tz = forecast.utc_offset_seconds || 0;
  return {
    tz,
    current: forecast.current ? { t: forecast.current.time, ...pick(forecast.current, CURRENT) } : null,
    hourly: rows(forecast.hourly, HOURLY, tz),
    daily: rows(forecast.daily, DAILY, tz),
    airNow: air?.current ? pick(air.current, AIR_NOW) : null,
    air: air ? rows(air.hourly, AIR_HOURLY, air.utc_offset_seconds ?? tz) : [],
  };
}

const weatherParams = (place) => ({
  latitude: place.lat,
  longitude: place.lon,
  timezone: "auto",
  timeformat: "unixtime",
  wind_speed_unit: "ms",
  hourly: vars(HOURLY),
  daily: vars(DAILY),
});

async function fetchDay(place, key, signal) {
  const recent = daysBetween(key, todayKey()) <= CONFIG.recentPastDays;
  const json = await apiGet(recent ? CONFIG.forecastUrl : CONFIG.archiveUrl, { ...weatherParams(place), start_date: key, end_date: key }, signal);
  const tz = json.utc_offset_seconds || 0;
  const day = rows(json.daily, DAILY, tz)[0];
  if (!day) throw new ApiError("No weather data for that date.");
  return { tz, day, hours: rows(json.hourly, HOURLY, tz), source: recent ? "recent" : "archive" };
}

const todayKey = () => cityDateKey(Date.now() / 1000, state.data?.tz);
const activeKey = () => state.selectedDate || todayKey();
const lastForecastKey = () => state.data?.daily.at(-1)?.key || todayKey();

// Everything one date's views need: the daily summary, its 24 hours, air
// quality when forecast, and live "now" readings when it is today.
function dayCtx(key) {
  const d = state.data;
  if (!d) return null;
  const day = d.daily.find((x) => x.key === key);
  if (day) {
    return {
      key,
      tz: d.tz,
      day,
      hours: d.hourly.filter((h) => h.key === key),
      air: d.air.filter((a) => a.key === key),
      now: key === todayKey() ? d.current : null,
      source: "forecast",
    };
  }
  const h = state.history.get(key);
  return h ? { key, tz: h.tz, day: h.day, hours: h.hours, air: [], now: null, source: h.source } : null;
}

const activeCtx = () => dayCtx(activeKey()) || dayCtx(todayKey()) || dayCtx(state.data?.daily[0]?.key);

// ---------- Places (favorites + recents) ----------
// Two cities can share a name inside one country, so identity is the rounded
// coordinate pair rather than the label.
const placeId = (p) => `${Number(p.lat).toFixed(2)},${Number(p.lon).toFixed(2)}`;
const samePlace = (a, b) => a && b && placeId(a) === placeId(b);
const placeLabel = (p) => `${p.name}${p.country ? ", " + p.country : ""}`;

function normalisePlace(p) {
  return {
    name: p.name,
    country: p.country || "",
    lat: Number(Number(p.lat).toFixed(4)),
    lon: Number(Number(p.lon).toFixed(4)),
  };
}

function saveRecent(place) {
  const entry = normalisePlace(place);
  state.recent = [entry, ...state.recent.filter((r) => !samePlace(r, entry))].slice(0, CONFIG.recentLimit);
  store.set(KEYS.recent, state.recent);
  renderPlaces();
}

function isFavorite(place) {
  return place ? state.favorites.some((f) => samePlace(f, place)) : false;
}

function toggleFavorite(place) {
  if (!place) return;
  const entry = normalisePlace(place);
  if (isFavorite(entry)) {
    state.favorites = state.favorites.filter((f) => !samePlace(f, entry));
  } else {
    if (state.favorites.length >= CONFIG.favoriteLimit) {
      showBanner(`You can save up to ${CONFIG.favoriteLimit} places. Remove one first.`, { tone: "info" });
      return;
    }
    state.favorites = [...state.favorites, entry];
  }
  store.set(KEYS.favorites, state.favorites);
  renderPlaces();
  renderFavButton();
}

function removePlace(place, list) {
  if (list === "favorites") {
    state.favorites = state.favorites.filter((f) => !samePlace(f, place));
    store.set(KEYS.favorites, state.favorites);
    renderFavButton();
  } else {
    state.recent = state.recent.filter((r) => !samePlace(r, place));
    store.set(KEYS.recent, state.recent);
  }
  renderPlaces();
}

function renderPlaces() {
  el.placesBar.textContent = "";

  const entries = [
    ...state.favorites.map((p) => ({ place: p, list: "favorites" })),
    ...state.recent.filter((p) => !isFavorite(p)).map((p) => ({ place: p, list: "recent" })),
  ];

  entries.forEach(({ place, list }) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    if (list === "favorites") chip.classList.add("chip-fav");
    if (samePlace(place, state.place)) chip.classList.add("chip-active");

    const open = document.createElement("button");
    open.type = "button";
    open.className = "chip-open";
    open.textContent = `${list === "favorites" ? "★ " : ""}${placeLabel(place)}`;
    open.addEventListener("click", () => loadWeather(place));

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "chip-remove";
    remove.innerHTML = "&times;";
    remove.title = `Remove ${placeLabel(place)}`;
    remove.setAttribute("aria-label", `Remove ${placeLabel(place)}`);
    remove.addEventListener("click", () => removePlace(place, list));

    chip.append(open, remove);
    el.placesBar.appendChild(chip);
  });
}

// ---------- Geocoding autocomplete ----------
async function fetchSuggestions(query) {
  if (!query || query.length < 2) {
    hideSuggestions();
    return [];
  }
  const seq = ++state.suggestSeq;
  try {
    const results = await geocode(query);
    // Ignore a slow response that a newer keystroke has already superseded.
    if (seq !== state.suggestSeq) return state.suggestions;
    state.suggestions = results;
    if (results.length) renderSuggestions();
    else showSuggestionNote(`No place matches “${query}”.`);
    return results;
  } catch (err) {
    if (seq !== state.suggestSeq) return state.suggestions;
    state.suggestions = [];
    hideSuggestions();
    if (err instanceof ApiError) showBanner(err.message);
    return [];
  }
}

function showSuggestionNote(text) {
  state.suggestions = [];
  state.activeSuggestion = -1;
  el.suggestions.textContent = "";
  const li = document.createElement("li");
  li.className = "suggest-note";
  li.textContent = text;
  el.suggestions.appendChild(li);
  el.suggestions.hidden = false;
  el.input.setAttribute("aria-expanded", "true");
  el.input.removeAttribute("aria-activedescendant");
}

function renderSuggestions() {
  state.activeSuggestion = -1;
  el.suggestions.textContent = "";

  state.suggestions.forEach((s, i) => {
    const li = document.createElement("li");
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", "false");
    li.id = `suggestion-${i}`;

    // textContent, not innerHTML — place names come from the network and are
    // not ours to trust as markup.
    const primary = document.createElement("span");
    primary.textContent = s.name;
    const secondary = document.createElement("span");
    secondary.className = "sub";
    secondary.textContent = [s.state, s.countryName || s.country].filter(Boolean).join(", ");

    li.append(primary, secondary);
    li.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the input
    li.addEventListener("click", () => selectSuggestion(s));
    el.suggestions.appendChild(li);
  });

  el.suggestions.hidden = false;
  el.input.setAttribute("aria-expanded", "true");
}

function hideSuggestions() {
  el.suggestions.hidden = true;
  el.suggestions.textContent = "";
  el.input.setAttribute("aria-expanded", "false");
  el.input.removeAttribute("aria-activedescendant");
  state.suggestions = [];
  state.activeSuggestion = -1;
}

function highlightSuggestion() {
  const items = [...el.suggestions.children];
  items.forEach((li, i) => li.setAttribute("aria-selected", i === state.activeSuggestion ? "true" : "false"));
  const active = items[state.activeSuggestion];
  if (active) {
    // Screen readers follow aria-activedescendant; sighted users need the row scrolled in.
    el.input.setAttribute("aria-activedescendant", active.id);
    active.scrollIntoView({ block: "nearest" });
  } else {
    el.input.removeAttribute("aria-activedescendant");
  }
}

function selectSuggestion(s) {
  // Cancel the pending debounce, otherwise the last keystroke re-opens the
  // dropdown after the user has already picked something.
  debouncedSuggest.cancel();
  state.suggestSeq++;
  el.input.value = "";
  el.input.blur(); // drops the on-screen keyboard on phones
  hideSuggestions();
  loadWeather({ lat: s.lat, lon: s.lon, name: s.name, country: s.country });
}

const debouncedSuggest = debounce((value) => fetchSuggestions(value), CONFIG.suggestDebounceMs);

// ---------- Core data fetch ----------
function cacheData(place, raw) {
  store.set(KEYS.cache, { place, raw, fetchedAt: Date.now() });
}

function readCache(place) {
  const cached = store.get(KEYS.cache, null);
  if (!cached?.raw?.forecast || !cached.place) return null;
  if (place && !samePlace(cached.place, place)) return null;
  return cached;
}

function setData(raw, fetchedAt, stale) {
  state.raw = raw;
  state.data = { ...normalise(raw.forecast, raw.air), fetchedAt, stale };
}

async function loadWeather(rawPlace, { silent = false, pushUrl = true } = {}) {
  const place = normalisePlace(rawPlace);
  if (!isNum(place.lat) || !isNum(place.lon)) {
    showBanner("That place has no usable coordinates.");
    return;
  }

  // A newer request always wins — the old one is cancelled rather than left to
  // land late and overwrite fresher data.
  if (state.weatherAbort) state.weatherAbort.abort(new DOMException("Superseded", "AbortError"));
  const controller = new AbortController();
  state.weatherAbort = controller;

  hideBanner();
  // A new place starts on today; a refresh of the same place keeps the chosen date.
  if (state.place && !samePlace(place, state.place)) {
    state.selectedDate = null;
    state.history.clear();
  }
  state.place = place;
  renderPlaces();
  if (!silent) setLoading(true);
  el.refreshBtn.classList.add("loading");

  const coords = { latitude: place.lat, longitude: place.lon };

  try {
    // Air quality is an enhancement: its failure shouldn't sink the forecast.
    const [forecastResult, airResult] = await Promise.allSettled([
      apiGet(CONFIG.forecastUrl, { ...weatherParams(place), current: vars(CURRENT), forecast_days: CONFIG.forecastDays }, controller.signal),
      apiGet(CONFIG.airUrl, {
        ...coords, timezone: "auto", timeformat: "unixtime", forecast_days: CONFIG.airDays,
        current: vars(AIR_NOW), hourly: vars(AIR_HOURLY),
      }, controller.signal),
    ]);

    if (controller.signal.aborted) return;
    if (forecastResult.status === "rejected") throw forecastResult.reason;

    const raw = { forecast: forecastResult.value, air: airResult.status === "fulfilled" ? airResult.value : null };
    if (!raw.forecast?.current || !asArray(raw.forecast?.daily?.time).length) {
      throw new ApiError("The weather service returned an unexpected response.");
    }

    setData(raw, Date.now(), false);
    render();
    saveRecent(state.place);
    cacheData(state.place, raw);
    if (pushUrl) syncUrl();
    scheduleRefresh();

    if (!raw.air) showBanner("Air quality is unavailable right now — the forecast is still live.", { tone: "info" });
    // A date from the URL (or chosen before this refresh) may need its own fetch.
    if (state.selectedDate && !dayCtx(state.selectedDate)) selectDate(state.selectedDate);
  } catch (err) {
    if (err?.name === "AbortError") return; // superseded, not a failure
    const message = err instanceof ApiError ? err.message : "Something went wrong fetching the weather.";

    // Falling back to the last good payload beats showing an empty dashboard.
    const cached = readCache(place);
    if (cached) {
      state.place = normalisePlace(cached.place);
      setData(cached.raw, cached.fetchedAt, true);
      render();
      showBanner(`${message} Showing the last data from ${relativeTime(cached.fetchedAt)}.`, {
        tone: "info",
        retry: () => loadWeather(place),
      });
    } else {
      showBanner(message, { retry: () => loadWeather(place) });
    }
  } finally {
    // If a newer request has taken over, it owns the loading state now —
    // clearing it here would hide its skeleton while it is still in flight.
    if (state.weatherAbort === controller) {
      state.weatherAbort = null;
      el.refreshBtn.classList.remove("loading");
      if (!silent) setLoading(false);
    }
  }
}

// Pick any date: forecast days are already loaded, other dates are fetched once
// and kept for this place.
async function selectDate(key) {
  if (!state.data) return;
  if (state.dayAbort) state.dayAbort.abort(new DOMException("Superseded", "AbortError"));
  if (!key || key === todayKey()) key = null;

  if (key && (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key < CONFIG.historyStart || key > lastForecastKey())) {
    showBanner(`Pick a date between ${formatDayKey(CONFIG.historyStart, { dateStyle: "medium" })} and ${formatDayKey(lastForecastKey(), { dateStyle: "medium" })}.`, { tone: "info" });
    renderDateNav();
    return;
  }

  state.selectedDate = key;
  syncUrl();

  if (key && !dayCtx(key)) {
    const controller = new AbortController();
    state.dayAbort = controller;
    el.dashboard.classList.add("busy");
    renderDateNav();
    try {
      state.history.set(key, await fetchDay(state.place, key, controller.signal));
    } catch (err) {
      if (err?.name === "AbortError") return;
      if (state.selectedDate === key) state.selectedDate = null;
      showBanner(err instanceof ApiError ? err.message : "Couldn't load that date.", { retry: () => selectDate(key) });
    } finally {
      if (state.dayAbort === controller) {
        state.dayAbort = null;
        el.dashboard.classList.remove("busy");
      }
    }
  }
  render();
}

function scheduleRefresh() {
  clearInterval(state.refreshTimer);
  state.refreshTimer = setInterval(() => {
    if (document.hidden || !state.place) return;
    loadWeather(state.place, { silent: true, pushUrl: false });
  }, CONFIG.refreshMs);
}

// ---------- URL sync (shareable / bookmarkable places and dates) ----------
function syncUrl() {
  const place = state.place;
  if (!place) return;
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("lat", place.lat);
    url.searchParams.set("lon", place.lon);
    url.searchParams.set("name", place.name);
    if (place.country) url.searchParams.set("country", place.country);
    else url.searchParams.delete("country");
    if (state.selectedDate) url.searchParams.set("date", state.selectedDate);
    else url.searchParams.delete("date");
    history.replaceState(null, "", url);
  } catch {
    /* file:// URLs can't take search params — harmless */
  }
}

function placeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const rawLat = params.get("lat");
  const rawLon = params.get("lon");
  // Guard the empty case explicitly: Number(null) and Number("") are both 0,
  // which would silently resolve to the Atlantic at 0°N 0°E.
  if (!rawLat || !rawLon) return null;
  const lat = Number(rawLat);
  const lon = Number(rawLon);
  if (!isNum(lat) || !isNum(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, name: params.get("name") || "Selected location", country: params.get("country") || "" };
}

// ---------- Render ----------
function render() {
  const ctx = activeCtx();
  if (!ctx) return;

  // The backdrop follows what's on screen: the live sky today, that day's
  // weather (at midday) for any other date.
  const code = ctx.now ? ctx.now.code : ctx.day.code;
  const isDay = ctx.now ? ctx.now.isDay !== 0 : true;
  const key = conditionKey(code, isDay);
  document.body.setAttribute("data-condition", key);
  if (sky.mode !== key) seedParticles(key);
  const skyTime = ctx.now ? Date.now() / 1000 : (ctx.day.sunrise + ctx.day.sunset) / 2;
  applySkyTheme(key, ctx.day.sunrise, ctx.day.sunset, skyTime);

  renderHero(ctx);
  renderDateNav();
  renderHourly(ctx);
  renderDaily();
  renderTiles(ctx);
  renderFavButton();

  el.shareBtn.disabled = false;
  el.refreshBtn.disabled = false;
  // Keep an open detail sheet in step with date / unit changes.
  if (state.openTile && el.detailSheet.open) openDetail(state.openTile);
}

function dayTitle(key, { long = false } = {}) {
  if (key === todayKey()) return "Today";
  const sameYear = key.slice(0, 4) === todayKey().slice(0, 4);
  return formatDayKey(key, {
    weekday: long ? "long" : "short",
    day: "numeric",
    month: long ? "long" : "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

function renderHero(ctx) {
  el.cityName.textContent = state.place?.name || "—";
  updateMeta(ctx);

  const { now, day } = ctx;
  const code = now ? now.code : day.code;
  el.heroArt.innerHTML = iconFor(code, now ? now.isDay !== 0 : true);
  el.heroArt.dataset.kind = wmo(code)[1];

  if (now) {
    el.temp.textContent = temp(now.temp);
    el.conditionLabel.textContent = wmo(now.code)[0];
    el.feelsLike.textContent = `Feels like ${temp(now.feels)}`;
    el.hiLo.textContent = `H ${temp(day.max)} · L ${temp(day.min)}`;
  } else {
    el.temp.textContent = temp(day.max);
    el.conditionLabel.textContent = wmo(day.code)[0];
    el.feelsLike.textContent = `Low ${temp(day.min)} · feels up to ${temp(day.feelsMax)}`;
    el.hiLo.textContent = {
      forecast: "Forecast high",
      recent: "Recorded high",
      archive: "Recorded high · ERA5 reanalysis",
    }[ctx.source];
  }
}

// Local wall clock + data age, refreshed on a ticker so "5 min ago" stays true.
function updateMeta(ctx = activeCtx()) {
  if (!ctx || !state.data) return;
  const parts = [];
  if (ctx.now) {
    const local = shiftToCity(Date.now() / 1000, state.data.tz);
    parts.push(`${local.toLocaleTimeString(undefined, { timeZone: "UTC", hour: "2-digit", minute: "2-digit" })} local`);
  } else {
    parts.push(dayTitle(ctx.key, { long: true }));
  }
  if (state.place?.country) parts.push(state.place.country);
  if (state.data.fetchedAt) parts.push(`updated ${relativeTime(state.data.fetchedAt)}`);
  if (state.data.stale) parts.push("cached");
  el.cityMeta.textContent = parts.join(" · ");
}

function renderDateNav() {
  const key = activeKey();
  const last = lastForecastKey();
  el.dateInput.min = CONFIG.historyStart;
  el.dateInput.max = last;
  el.dateInput.value = key;
  el.datePrev.disabled = key <= CONFIG.historyStart;
  el.dateNext.disabled = key >= last;
  el.dateToday.hidden = !state.selectedDate;
}

// Night hours get moon icons; derived from that day's sunrise/sunset.
function isDayAt(t, day) {
  if (!day || !isNum(day.sunrise) || !isNum(day.sunset)) return true;
  const mid = t + 1800;
  return mid >= day.sunrise && mid < day.sunset;
}

function renderHourly(ctx) {
  el.hourlyStrip.textContent = "";
  el.hourlySpark.textContent = "";

  const daysByKey = new Map(state.data.daily.map((d) => [d.key, d]));
  const items = ctx.now
    ? state.data.hourly.filter((h) => h.t > ctx.now.t - 3600).slice(0, 24)
    : ctx.hours;
  el.hourlyTitle.textContent = ctx.now ? "Next 24 hours" : `Hourly · ${dayTitle(ctx.key)}`;

  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "empty-note";
    empty.textContent = "No hourly data available.";
    el.hourlyStrip.appendChild(empty);
    return;
  }

  let previousDay = null;
  items.forEach((item, i) => {
    const local = shiftToCity(item.t, ctx.tz);
    const cell = document.createElement("div");
    cell.className = "hourly-item";
    cell.setAttribute("role", "listitem");

    const label = document.createElement("span");
    label.className = "hour-label";
    const clock = `${String(local.getUTCHours()).padStart(2, "0")}:00`;
    // Mark where the strip rolls over into the next day.
    label.textContent = ctx.now && i === 0
      ? "Now"
      : previousDay && previousDay !== item.key ? `${formatDayKey(item.key, { weekday: "short" })} ${clock}` : clock;
    previousDay = item.key;

    const icon = document.createElement("span");
    icon.className = "hour-icon";
    icon.innerHTML = iconFor(item.code, isDayAt(item.t, daysByKey.get(item.key) || ctx.day));

    const t = document.createElement("span");
    t.className = "hour-temp";
    t.textContent = temp(item.temp);

    // Chance of rain where the model gives one; measured amount otherwise (history).
    const pop = document.createElement("span");
    pop.className = "hour-pop";
    if (isNum(item.pop) && item.pop >= 10) {
      pop.textContent = `${item.pop}%`;
      pop.dataset.level = item.pop >= 70 ? "high" : item.pop >= 40 ? "mid" : "low";
    } else if (!isNum(item.pop) && item.precip >= 0.1) {
      pop.textContent = depth(item.precip);
      pop.dataset.level = "mid";
    } else {
      pop.innerHTML = "&nbsp;";
    }

    cell.title = `${clock} · ${wmo(item.code)[0]} · ${temp(item.temp, { withUnit: true })}${isNum(item.pop) ? ` · ${item.pop}% chance of precipitation` : ""}`;
    cell.append(label, icon, t, pop);
    el.hourlyStrip.appendChild(cell);
  });

  drawSparkline(items);
}

// Measure the rendered cells rather than assuming a fixed width, so the
// sparkline stays aligned at any font size or zoom level.
function drawSparkline(items) {
  const temps = items.map((i) => i.temp).filter(isNum);
  if (temps.length < 2) return;

  requestAnimationFrame(() => {
    const cells = [...el.hourlyStrip.children];
    if (cells.length !== items.length) return;

    const width = el.hourlyStrip.scrollWidth;
    const height = 30; // must match .hourly-spark in style.css
    if (!width) return;

    const min = Math.min(...temps);
    const max = Math.max(...temps);
    const span = max - min || 1;
    const pad = 5;

    const points = cells.map((cell, i) => {
      const x = cell.offsetLeft + cell.offsetWidth / 2;
      const value = items[i].temp;
      const y = isNum(value) ? height - pad - ((value - min) / span) * (height - pad * 2) : height / 2;
      return [x, y];
    });

    el.hourlySpark.setAttribute("viewBox", `0 0 ${width} ${height}`);
    el.hourlySpark.style.width = `${width}px`;

    const line = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const area = `${points[0][0].toFixed(1)},${height} ${line} ${points[points.length - 1][0].toFixed(1)},${height}`;
    el.hourlySpark.innerHTML = `<polygon class="spark-area" points="${area}"/><polyline class="spark-line" points="${line}"/>`;
  });
}

// iOS-style list: each day's low→high bar placed on the 16-day temperature range.
function renderDaily() {
  const days = state.data.daily;
  const today = todayKey();
  const current = activeKey();
  const all = days.flatMap((d) => [d.min, d.max]).filter(isNum);
  const lo = Math.min(...all);
  const span = Math.max(...all) - lo || 1;
  const at = (v) => `${(((v - lo) / span) * 100).toFixed(1)}%`;

  el.dailyList.textContent = "";
  days.forEach((d) => {
    const li = document.createElement("li");
    const row = document.createElement("button");
    row.type = "button";
    row.className = "day-row";
    row.setAttribute("aria-pressed", String(d.key === current));
    row.title = `${formatDayKey(d.key, { weekday: "long", day: "numeric", month: "long" })} · ${wmo(d.code)[0]}`;

    const nowDot = d.key === today && isNum(state.data.current?.temp)
      ? `<i class="range-now" style="left:${at(state.data.current.temp)}"></i>` : "";
    const bar = isNum(d.min) && isNum(d.max)
      ? `<span class="range-fill" style="left:${at(d.min)};right:calc(100% - ${at(d.max)})"></span>${nowDot}` : "";

    // Values below are numbers and our own labels, never network strings.
    row.innerHTML = `
      <span class="day-name">${d.key === today ? "Today" : formatDayKey(d.key, { weekday: "short" })}
        <small>${formatDayKey(d.key, { day: "numeric", month: "short" })}</small></span>
      <span class="day-icon">${iconFor(d.code)}</span>
      <span class="day-pop">${isNum(d.pop) && d.pop >= 10 ? `${d.pop}%` : ""}</span>
      <span class="day-lo">${temp(d.min)}</span>
      <span class="range" aria-hidden="true">${bar}</span>
      <span class="day-hi">${temp(d.max)}</span>`;
    row.addEventListener("click", () => {
      selectDate(d.key);
      window.scrollTo({ top: 0, behavior: reduceMotion.matches ? "auto" : "smooth" });
    });
    li.appendChild(row);
    el.dailyList.appendChild(li);
  });
}

function renderFavButton() {
  const saved = isFavorite(state.place);
  el.favBtn.disabled = !state.place;
  el.favBtn.setAttribute("aria-pressed", String(saved));
  el.favBtn.classList.toggle("active", saved);
  el.favBtn.title = saved ? "Remove from saved places" : "Save this place";
  el.favBtn.setAttribute("aria-label", el.favBtn.title);
}

function renderUnitToggle() {
  [...el.unitToggle.querySelectorAll(".unit-option")].forEach((btn) => {
    const on = btn.dataset.unit === state.unit;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", String(on));
  });
}

// ---------- Tiles ----------
const values = (items, f) => items.map((i) => i[f]).filter(isNum);
const maxOf = (items, f) => { const v = values(items, f); return v.length ? Math.max(...v) : null; };
const minOf = (items, f) => { const v = values(items, f); return v.length ? Math.min(...v) : null; };
const avgOf = (items, f) => { const v = values(items, f); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const nowOr = (ctx, f, fallback) => (ctx.now && isNum(ctx.now[f]) ? ctx.now[f] : fallback);
const hourAt = (ctx, t) => formatCityTime(t, ctx.tz);
const nowIndex = (ctx) => (ctx.now ? ctx.hours.findIndex((h) => h.t > ctx.now.t - 3600) : -1);
const NOT_RECORDED = { value: "--", sub: "Not recorded for this date" };

// Hourly chart for the day: one entry per series ({ name, field, fmt, ...opts }).
const hourlyChart = (ctx, series) => ({
  labels: ctx.hours.map((h) => hourAt(ctx, h.t)),
  marker: nowIndex(ctx),
  series: series.map((s) => ({ ...s, values: ctx.hours.map((h) => h[s.field]) })),
});

// Each tile: tile(ctx) → { value, sub, meter?, arrow?, html?, wide? } for the grid,
// detail(ctx) → { chart?, facts, note? } for the sheet it opens.
const TILES = {
  uv: {
    label: "UV index",
    tile(ctx) {
      const uv = nowOr(ctx, "uv", ctx.day.uv ?? maxOf(ctx.hours, "uv"));
      if (!isNum(uv)) return NOT_RECORDED;
      return {
        value: `${Math.round(uv)} · ${uvLabel(uv)}`,
        sub: ctx.now ? `Today's max ${Math.round(ctx.day.uv ?? uv)}` : "Daily max",
        meter: Math.min(1, uv / 11),
      };
    },
    detail(ctx) {
      const peak = ctx.hours.reduce((best, h) => (isNum(h.uv) && h.uv > (best?.uv ?? -1) ? h : best), null);
      const burn = ctx.hours.filter((h) => h.uv >= 3);
      return {
        chart: peak && hourlyChart(ctx, [{ name: "UV", field: "uv", type: "bar", min: 0, max: Math.max(8, Math.ceil(peak.uv)), fmt: (v) => v.toFixed(1) }]),
        facts: [
          ["Max UV", peak ? `${peak.uv.toFixed(1)} (${uvLabel(peak.uv)})` : "--"],
          ["Peak at", peak ? hourAt(ctx, peak.t) : "--"],
          ["Sun protection", burn.length ? `${hourAt(ctx, burn[0].t)} – ${hourAt(ctx, burn.at(-1).t + 3600)}` : "Not needed"],
        ],
        note: "UV 3 or higher: use sunscreen, a hat and shade around midday.",
      };
    },
  },

  precip: {
    label: "Precipitation",
    tile(ctx) {
      const d = ctx.day;
      const total = d.precip ?? values(ctx.hours, "precip").reduce((a, b) => a + b, 0);
      // Today: when is it next likely to rain?
      const next = ctx.now && state.data.hourly.find((h) => h.t > ctx.now.t && (h.pop >= 50 || h.precip >= 0.5));
      const parts = [isNum(d.pop) ? `${d.pop}% chance` : null, d.precipHours > 0 ? `${d.precipHours} h` : null];
      return {
        value: depth(total),
        sub: next ? `Likely around ${hourAt(ctx, next.t)}${next.key === ctx.key ? "" : ` ${formatDayKey(next.key, { weekday: "short" })}`}`
          : parts.filter(Boolean).join(" · ") || (ctx.source === "forecast" ? "None expected" : "None recorded"),
      };
    },
    detail(ctx) {
      const d = ctx.day;
      const series = [{ name: "Amount", field: "precip", type: "bar", min: 0, max: Math.max(1, maxOf(ctx.hours, "precip") || 0), fmt: depth }];
      if (values(ctx.hours, "pop").length) series.push({ name: "Chance", field: "pop", min: 0, max: 100, fmt: pct });
      return {
        chart: hourlyChart(ctx, series),
        facts: [
          ["Total", depth(d.precip)],
          ["Rain", depth(d.rain)],
          ["Snowfall", depth(isNum(d.snow) ? d.snow * 10 : null)], // cm → mm
          ["Hours with precipitation", isNum(d.precipHours) ? `${d.precipHours} h` : "--"],
          ["Max chance", pct(d.pop)],
        ],
      };
    },
  },

  wind: {
    label: "Wind",
    tile(ctx) {
      const w = nowOr(ctx, "wind", ctx.day.wind);
      const g = nowOr(ctx, "gust", ctx.day.gust);
      return {
        value: speed(w),
        arrow: nowOr(ctx, "dir", ctx.day.dir),
        sub: [beaufort(w), isNum(g) ? `gusts ${speed(g)}` : null].filter(Boolean).join(" · "),
      };
    },
    detail(ctx) {
      const top = Math.max(1, maxOf(ctx.hours, "gust") ?? 0, maxOf(ctx.hours, "wind") ?? 0);
      return {
        chart: hourlyChart(ctx, [
          { name: "Wind", field: "wind", min: 0, max: top, fmt: speed },
          { name: "Gusts", field: "gust", min: 0, max: top, fmt: speed, dashed: true },
        ]),
        facts: [
          ["Max wind", `${speed(ctx.day.wind)} · ${beaufort(ctx.day.wind)}`],
          ["Max gusts", speed(ctx.day.gust)],
          ["Dominant direction", isNum(ctx.day.dir) ? `from ${compassPoint(ctx.day.dir)} (${Math.round(ctx.day.dir)}°)` : "--"],
          ...(ctx.now ? [["Now", `${speed(ctx.now.wind)} from ${compassPoint(ctx.now.dir)}`]] : []),
        ],
      };
    },
  },

  feels: {
    label: "Feels like",
    tile(ctx) {
      if (!ctx.now) return { value: temp(ctx.day.feelsMax), sub: `Range ${temp(ctx.day.feelsMin)} – ${temp(ctx.day.feelsMax)}` };
      const diff = ctx.now.feels - ctx.now.temp;
      return {
        value: temp(ctx.now.feels),
        sub: `Actual ${temp(ctx.now.temp)} · ${diff > 2 ? "humidity makes it warmer" : diff < -2 ? "wind makes it cooler" : "similar to actual"}`,
      };
    },
    detail(ctx) {
      const lo = Math.min(minOf(ctx.hours, "temp"), minOf(ctx.hours, "feels"));
      const hi = Math.max(maxOf(ctx.hours, "temp"), maxOf(ctx.hours, "feels"));
      return {
        chart: hourlyChart(ctx, [
          { name: "Feels like", field: "feels", min: lo, max: hi, fmt: temp },
          { name: "Actual", field: "temp", min: lo, max: hi, fmt: temp, dashed: true },
        ]),
        facts: [
          ["Feels like", `${temp(ctx.day.feelsMin)} – ${temp(ctx.day.feelsMax)}`],
          ["Actual", `${temp(ctx.day.min)} – ${temp(ctx.day.max)}`],
        ],
        note: "Apparent temperature combines air temperature, humidity, wind and sunshine.",
      };
    },
  },

  humidity: {
    label: "Humidity",
    tile(ctx) {
      const rh = nowOr(ctx, "rh", avgOf(ctx.hours, "rh"));
      const dew = nowOr(ctx, "dew", avgOf(ctx.hours, "dew"));
      if (!isNum(rh)) return NOT_RECORDED;
      return { value: pct(rh), sub: `Dew point ${temp(dew)} · ${isNum(dew) ? dewComfort(dew) : ""}`, meter: rh / 100 };
    },
    detail(ctx) {
      return {
        chart: hourlyChart(ctx, [
          { name: "Humidity", field: "rh", min: 0, max: 100, fmt: pct },
          { name: "Dew point", field: "dew", fmt: temp, dashed: true },
        ]),
        facts: [
          ["Average", pct(avgOf(ctx.hours, "rh"))],
          ["Range", `${pct(minOf(ctx.hours, "rh"))} – ${pct(maxOf(ctx.hours, "rh"))}`],
          ["Dew point", `${temp(minOf(ctx.hours, "dew"))} – ${temp(maxOf(ctx.hours, "dew"))}`],
        ],
        note: "Dew point is the better comfort guide: above 20° feels muggy, below 10° feels dry.",
      };
    },
  },

  sun: {
    label: "Sunrise & sunset",
    tile(ctx) {
      const { sunrise, sunset, daylight } = ctx.day;
      const now = Date.now() / 1000;
      let caption = `${formatDuration(daylight || 0)} of daylight`;
      if (!isNum(sunrise) || !isNum(sunset) || !daylight) caption = daylight >= 86000 ? "Sun up all day" : "Polar night";
      else if (ctx.now && now < sunrise) caption = `Sunrise in ${formatDuration(sunrise - now)}`;
      else if (ctx.now && now < sunset) caption = `${formatDuration(sunset - now)} of daylight left`;

      // Dot on a semicircle: angle π at sunrise → 0 at sunset (analytic, no DOM measuring).
      let dot = "";
      if (ctx.now && isNum(sunrise) && sunset > sunrise) {
        const f = Math.min(1, Math.max(0, (now - sunrise) / (sunset - sunrise)));
        const a = Math.PI * (1 - f);
        dot = `<circle class="sun-dot" cx="${(120 + 110 * Math.cos(a)).toFixed(1)}" cy="${(120 - 110 * Math.sin(a)).toFixed(1)}" r="6"/>`;
      }
      return {
        wide: true,
        value: caption,
        sub: `↑ ${formatCityTime(sunrise, ctx.tz)}   ↓ ${formatCityTime(sunset, ctx.tz)}`,
        html: `<svg class="sun-arc" viewBox="0 0 240 126" aria-hidden="true"><path d="M10 120 A110 110 0 0 1 230 120" fill="none" stroke="currentColor" stroke-opacity="0.3" stroke-width="2" stroke-dasharray="4 6"/>${dot}</svg>`,
      };
    },
    detail(ctx) {
      const d = ctx.day;
      const days = state.data.daily;
      const i = days.findIndex((x) => x.key === ctx.key);
      const prev = i > 0 ? days[i - 1] : null;
      const change = prev && isNum(d.daylight) && isNum(prev.daylight) ? d.daylight - prev.daylight : null;
      const hours = (v) => (isNum(v) ? `${(v / 3600).toFixed(1)} h` : "--");
      return {
        chart: i >= 0 && {
          labels: days.map((x) => formatDayKey(x.key, { weekday: "short" })),
          marker: i,
          series: [
            { name: "Daylight", values: days.map((x) => x.daylight), min: 0, max: Math.max(...values(days, "daylight"), 1), fmt: hours },
            { name: "Sunshine", values: days.map((x) => x.sunshine), type: "bar", min: 0, max: Math.max(...values(days, "daylight"), 1), fmt: hours },
          ],
        },
        facts: [
          ["Sunrise", formatCityTime(d.sunrise, ctx.tz)],
          ["Sunset", formatCityTime(d.sunset, ctx.tz)],
          ["Solar noon", isNum(d.sunrise) && isNum(d.sunset) ? formatCityTime((d.sunrise + d.sunset) / 2, ctx.tz) : "--"],
          ["Daylight", isNum(d.daylight) ? formatDuration(d.daylight) : "--"],
          ["Sunshine", isNum(d.sunshine) ? formatDuration(d.sunshine) : "--"],
          ...(isNum(change) ? [["Change vs day before", `${change >= 0 ? "+" : "−"}${Math.floor(Math.abs(change) / 60)}m ${Math.round(Math.abs(change) % 60)}s`]] : []),
        ],
      };
    },
  },

  aqi: {
    label: "Air quality",
    tile(ctx) {
      const aqi = ctx.now ? state.data.airNow?.aqi : maxOf(ctx.air, "aqi");
      if (!isNum(aqi)) return { value: "--", sub: ctx.now ? "Unavailable" : `Forecast covers the next ${CONFIG.airDays} days` };
      const pm = ctx.now ? state.data.airNow?.pm25 : maxOf(ctx.air, "pm25");
      return { value: `${Math.round(aqi)} · ${aqiLabel(aqi)}`, sub: isNum(pm) ? `PM2.5 ${pm.toFixed(1)} µg/m³` : "US AQI", meter: Math.min(1, aqi / 300) };
    },
    detail(ctx) {
      const a = state.data.airNow;
      const ug = (v) => (isNum(v) ? `${v.toFixed(1)} µg/m³` : "--");
      return {
        chart: ctx.air.length > 1 && {
          labels: ctx.air.map((h) => hourAt(ctx, h.t)),
          marker: ctx.now ? ctx.air.findIndex((h) => h.t > ctx.now.t - 3600) : -1,
          series: [
            { name: "US AQI", values: ctx.air.map((h) => h.aqi), min: 0, fmt: (v) => String(Math.round(v)) },
            { name: "PM2.5", values: ctx.air.map((h) => h.pm25), min: 0, fmt: ug, dashed: true },
          ],
        },
        facts: ctx.now && a
          ? [["US AQI", `${a.aqi ?? "--"} · ${aqiLabel(a.aqi)}`], ["PM2.5", ug(a.pm25)], ["PM10", ug(a.pm10)],
            ["Ozone (O₃)", ug(a.o3)], ["Nitrogen dioxide (NO₂)", ug(a.no2)], ["Carbon monoxide (CO)", ug(a.co)], ["Sulphur dioxide (SO₂)", ug(a.so2)]]
          : [["Max US AQI", isNum(maxOf(ctx.air, "aqi")) ? `${maxOf(ctx.air, "aqi")} · ${aqiLabel(maxOf(ctx.air, "aqi"))}` : "--"], ["Max PM2.5", ug(maxOf(ctx.air, "pm25"))]],
        note: `Modelled by CAMS. The air-quality forecast covers ${CONFIG.airDays} days; there is no archive for past dates.`,
      };
    },
  },

  pressure: {
    label: "Pressure",
    tile(ctx) {
      const p = nowOr(ctx, "pressure", avgOf(ctx.hours, "pressure"));
      if (!isNum(p)) return NOT_RECORDED;
      // Trend over the next 3 hours today, across the whole day otherwise.
      const hours = ctx.now ? state.data.hourly.filter((h) => h.t > ctx.now.t - 3600).slice(0, 4) : ctx.hours;
      const delta = (hours.at(-1)?.pressure ?? p) - (hours[0]?.pressure ?? p);
      return { value: pressure(p), sub: delta > 1 ? "Rising" : delta < -1 ? "Falling" : "Steady" };
    },
    detail(ctx) {
      return {
        chart: hourlyChart(ctx, [{ name: "Pressure", field: "pressure", fmt: pressure }]),
        facts: [["Lowest", pressure(minOf(ctx.hours, "pressure"))], ["Highest", pressure(maxOf(ctx.hours, "pressure"))]],
        note: "Falling pressure often brings cloud and rain; rising pressure, settled weather. Sea-level adjusted.",
      };
    },
  },

  visibility: {
    label: "Visibility",
    tile(ctx) {
      const v = nowOr(ctx, "vis", minOf(ctx.hours, "vis"));
      if (!isNum(v)) return NOT_RECORDED;
      return { value: distance(v), sub: `${visibilityLabel(v)}${ctx.now ? "" : " · lowest"}` };
    },
    detail(ctx) {
      return {
        chart: values(ctx.hours, "vis").length && hourlyChart(ctx, [{ name: "Visibility", field: "vis", min: 0, fmt: distance }]),
        facts: [["Lowest", distance(minOf(ctx.hours, "vis"))], ["Highest", distance(maxOf(ctx.hours, "vis"))]],
      };
    },
  },

  clouds: {
    label: "Cloud cover",
    tile(ctx) {
      const c = nowOr(ctx, "cloud", avgOf(ctx.hours, "cloud"));
      if (!isNum(c)) return NOT_RECORDED;
      return { value: pct(c), sub: `${cloudLabel(c)}${isNum(ctx.day.sunshine) ? ` · ${formatDuration(ctx.day.sunshine)} sun` : ""}`, meter: c / 100 };
    },
    detail(ctx) {
      return {
        chart: hourlyChart(ctx, [{ name: "Cloud cover", field: "cloud", type: "bar", min: 0, max: 100, fmt: pct }]),
        facts: [["Average", pct(avgOf(ctx.hours, "cloud"))], ["Sunshine", isNum(ctx.day.sunshine) ? formatDuration(ctx.day.sunshine) : "--"]],
      };
    },
  },

  moon: {
    label: "Moon",
    tile(ctx) {
      const m = moonPhase(ctx.now ? Date.now() / 1000 : ctx.day.t + 43200);
      return { value: m.name, sub: `${Math.round(m.illumination * 100)}% illuminated`, html: `<span class="moon-glyph" aria-hidden="true">${m.emoji}</span>` };
    },
    detail(ctx) {
      const m = moonPhase(ctx.now ? Date.now() / 1000 : ctx.day.t + 43200);
      const date = (unix) => formatDayKey(cityDateKey(unix, ctx.tz), { weekday: "short", day: "numeric", month: "short" });
      return {
        facts: [
          ["Phase", `${m.emoji} ${m.name}`],
          ["Illumination", `${Math.round(m.illumination * 100)}%`],
          ["Moon age", `${m.age.toFixed(1)} days`],
          ["Next full moon", date(m.nextFull)],
          ["Next new moon", date(m.nextNew)],
        ],
        note: "Calculated from the mean lunar cycle — accurate to within about a day.",
      };
    },
  },
};

function loadTiles() {
  const saved = asArray(store.get(KEYS.tiles, [])).filter((t) => TILES[t?.id]);
  const seen = new Set(saved.map((t) => t.id));
  // Tiles added in a later version append to the saved order, switched on.
  state.tiles = [
    ...saved.map((t) => ({ id: t.id, on: t.on !== false })),
    ...Object.keys(TILES).filter((id) => !seen.has(id)).map((id) => ({ id, on: true })),
  ];
}

function saveTiles() {
  store.set(KEYS.tiles, state.tiles);
  if (state.data) renderTiles(activeCtx());
}

const ARROW = `<svg class="wind-arrow" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 20V5M12 4l-5 5M12 4l5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function renderTiles(ctx) {
  if (!ctx) return;
  el.tiles.textContent = "";
  state.tiles.filter((t) => t.on).forEach(({ id }) => {
    const def = TILES[id];
    const out = def.tile(ctx);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `tile glass${out.wide ? " tile-wide" : ""}`;
    btn.setAttribute("aria-haspopup", "dialog");
    // The wind API reports where wind comes *from*; the arrow shows where it goes.
    const arrow = isNum(out.arrow) ? ARROW.replace("<svg", `<svg style="transform:rotate(${(out.arrow + 180) % 360}deg)"`) : "";
    const meter = isNum(out.meter) ? `<span class="meter" style="--p:${out.meter.toFixed(3)}"></span>` : "";
    btn.innerHTML = `<span class="tile-label">${def.label}</span>${out.html || ""}
      <span class="tile-value">${out.value}${arrow}</span>${meter}
      <span class="tile-sub">${out.sub}</span>`;
    btn.addEventListener("click", () => openDetail(id));
    el.tiles.appendChild(btn);
  });
}

// ---------- Charts & sheets ----------
// One hand-rolled SVG chart covers every detail sheet: lines and bars over a
// shared x axis, each series on its own y scale unless min/max are given, plus
// a scrubbable readout (drag on touch, hover with a mouse).
function drawChart(root, { labels, series, marker = -1 }) {
  const host = root.querySelector(".chart-host");
  const readout = root.querySelector(".chart-readout");
  const legend = root.querySelector(".chart-legend");
  const n = labels.length;
  if (!n) {
    host.textContent = "No data for this date.";
    return;
  }

  const W = Math.max(260, host.clientWidth);
  const H = 180;
  const top = 18;
  const plotH = H - top - 24;
  const band = W / n;
  const x = (i) => band * (i + 0.5);

  const scaled = series.map((s) => {
    const v = s.values.filter(isNum);
    let lo = s.min ?? (v.length ? Math.min(...v) : 0);
    let hi = s.max ?? (v.length ? Math.max(...v) : 1);
    if (hi - lo < 1e-9) { hi += 1; if (s.min === undefined) lo -= 1; }
    return { ...s, lo, hi, y: (val) => top + (1 - (val - lo) / (hi - lo)) * plotH };
  });

  let svg = [0, 0.5, 1].map((f) => `<line class="grid" x1="0" x2="${W}" y1="${top + f * plotH}" y2="${top + f * plotH}"/>`).join("");
  const s0 = scaled[0];
  svg += `<text class="axis" x="2" y="${top - 5}">${s0.fmt(s0.hi)}</text>`;
  const step = Math.ceil(n / Math.max(2, Math.floor(W / 60)));
  labels.forEach((l, i) => {
    // Pin the first label to the left edge so it isn't clipped.
    if (i % step === 0) svg += `<text class="axis" x="${i === 0 ? 0 : x(i)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : "middle"}">${l}</text>`;
  });
  if (marker >= 0) svg += `<line class="marker" x1="${x(marker)}" x2="${x(marker)}" y1="${top}" y2="${top + plotH}"/>`;

  scaled.forEach((s, si) => {
    if (s.type === "bar") {
      const bw = Math.max(2, band * 0.6);
      s.values.forEach((v, i) => {
        if (!isNum(v) || v <= s.lo) return;
        const y = s.y(Math.min(v, s.hi));
        svg += `<rect class="bar s${si}" x="${(x(i) - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${(top + plotH - y).toFixed(1)}" rx="2"/>`;
      });
      return;
    }
    let d = "";
    let pen = false;
    s.values.forEach((v, i) => {
      if (!isNum(v)) { pen = false; return; }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${s.y(v).toFixed(1)}`;
      pen = true;
    });
    svg += `<path class="line s${si}${s.dashed ? " dashed" : ""}" d="${d}"/>`;
  });
  svg += `<line class="guide" x1="-9" x2="-9" y1="${top}" y2="${top + plotH}"/>`;

  host.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${series.map((s) => s.name).join(" and ")} chart">${svg}</svg>`;
  legend.innerHTML = scaled.map((s, si) => `<span class="legend-item"><i class="swatch s${si}${s.type === "bar" ? " bar" : ""}"></i>${s.name}</span>`).join("");

  const chart = host.firstElementChild;
  const guide = chart.querySelector(".guide");
  const show = (i) => {
    readout.textContent = `${labels[i]} · ${scaled.map((s) => `${s.name} ${isNum(s.values[i]) ? s.fmt(s.values[i]) : "--"}`).join(" · ")}`;
    guide.setAttribute("x1", x(i));
    guide.setAttribute("x2", x(i));
  };
  const scrub = (e) => {
    const r = chart.getBoundingClientRect();
    show(Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n))));
  };
  chart.addEventListener("pointerdown", scrub);
  chart.addEventListener("pointermove", scrub);

  // Start on "now", else on the series' peak.
  const firstVals = scaled[0].values;
  show(marker >= 0 ? marker : Math.max(0, firstVals.indexOf(Math.max(...firstVals.filter(isNum)))));
}

function openDetail(id) {
  const ctx = activeCtx();
  const def = TILES[id];
  if (!ctx || !def) return;
  const tile = def.tile(ctx);
  const out = def.detail(ctx);
  state.openTile = id;

  el.detailTitle.textContent = def.label;
  el.detailDay.textContent = dayTitle(ctx.key);
  el.detailPrev.disabled = el.datePrev.disabled;
  el.detailNext.disabled = el.dateNext.disabled;

  const facts = out.facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  el.detailBody.innerHTML = `
    <div class="detail-hero"><span class="detail-value">${tile.value}</span><span class="detail-sub">${tile.sub}</span></div>
    ${out.chart ? `<p class="chart-readout" aria-live="polite"></p><div class="chart-host"></div><div class="chart-legend"></div>` : ""}
    <dl class="facts">${facts}</dl>
    ${out.note ? `<p class="detail-note">${out.note}</p>` : ""}`;

  if (!el.detailSheet.open) el.detailSheet.showModal();
  // After showModal, so the chart can measure the sheet's width.
  if (out.chart) drawChart(el.detailBody, out.chart);
}

// Tile editor: checkbox to show/hide, arrows or drag handle to reorder.
function renderTilesEditor(focus) {
  el.tilesEditor.textContent = "";
  state.tiles.forEach((t, i) => {
    const li = document.createElement("li");
    li.className = "editor-row";
    li.dataset.id = t.id;

    const handle = document.createElement("span");
    handle.className = "drag-handle";
    handle.textContent = "⋮⋮";
    handle.setAttribute("aria-hidden", "true");
    handle.addEventListener("pointerdown", (e) => startDrag(e, li));

    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = t.on;
    box.addEventListener("change", () => {
      t.on = box.checked;
      saveTiles();
    });
    label.append(box, ` ${TILES[t.id].label}`);

    const move = (dir, text) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "icon-btn";
      b.textContent = text;
      b.dataset.dir = dir;
      b.setAttribute("aria-label", `Move ${TILES[t.id].label} ${dir < 0 ? "up" : "down"}`);
      b.disabled = i + dir < 0 || i + dir >= state.tiles.length;
      b.addEventListener("click", () => {
        const j = i + dir;
        [state.tiles[i], state.tiles[j]] = [state.tiles[j], state.tiles[i]];
        saveTiles();
        renderTilesEditor({ id: t.id, dir });
      });
      return b;
    };

    li.append(handle, label, move(-1, "↑"), move(1, "↓"));
    el.tilesEditor.appendChild(li);
  });
  // Keep keyboard focus on the arrow that was pressed, now in the tile's new row.
  if (focus) el.tilesEditor.querySelector(`[data-id="${focus.id}"] [data-dir="${focus.dir}"]:not(:disabled)`)?.focus();
}

function startDrag(e, li) {
  e.preventDefault();
  const handle = e.currentTarget;
  handle.setPointerCapture(e.pointerId);
  li.classList.add("dragging");
  const move = (ev) => {
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".editor-row");
    if (!over || over === li || over.parentNode !== el.tilesEditor) return;
    const rowsNow = [...el.tilesEditor.children];
    el.tilesEditor.insertBefore(li, rowsNow.indexOf(li) < rowsNow.indexOf(over) ? over.nextSibling : over);
  };
  const end = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", end);
    handle.removeEventListener("pointercancel", end);
    const order = [...el.tilesEditor.children].map((r) => r.dataset.id);
    state.tiles.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    saveTiles();
    renderTilesEditor();
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}

// ---------- Events ----------
el.input.addEventListener("input", (e) => debouncedSuggest(e.target.value.trim()));

el.input.addEventListener("keydown", (e) => {
  if (el.suggestions.hidden) return;
  // The dropdown may be showing a "no match" note with nothing selectable.
  if (!state.suggestions.length) {
    if (e.key === "Escape") hideSuggestions();
    return;
  }
  const max = state.suggestions.length - 1;

  if (e.key === "ArrowDown") {
    e.preventDefault();
    state.activeSuggestion = state.activeSuggestion >= max ? 0 : state.activeSuggestion + 1;
    highlightSuggestion();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    state.activeSuggestion = state.activeSuggestion <= 0 ? max : state.activeSuggestion - 1;
    highlightSuggestion();
  } else if (e.key === "Enter") {
    if (state.activeSuggestion >= 0) {
      e.preventDefault();
      selectSuggestion(state.suggestions[state.activeSuggestion]);
    }
  } else if (e.key === "Escape") {
    hideSuggestions();
  }
});

document.addEventListener("click", (e) => {
  if (!el.form.contains(e.target) && !el.suggestions.contains(e.target)) hideSuggestions();
});

el.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const query = el.input.value.trim();
  if (state.suggestions.length) {
    selectSuggestion(state.suggestions[state.activeSuggestion >= 0 ? state.activeSuggestion : 0]);
    return;
  }
  if (!query) return;
  debouncedSuggest.cancel();
  const results = await fetchSuggestions(query);
  if (results.length) selectSuggestion(results[0]);
  else if (el.statusBanner.hidden) showBanner("No matching city found. Try a different spelling.");
});

// Press "/" anywhere to jump to the search box.
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName) && !document.querySelector("dialog[open]")) {
    e.preventDefault();
    el.input.focus();
    el.input.select();
  }
});

el.locateBtn.addEventListener("click", () => {
  if (!navigator.geolocation) {
    showBanner("Geolocation isn't supported in this browser.");
    return;
  }
  el.locateBtn.classList.add("loading");
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const { latitude, longitude } = pos.coords;
      try {
        // A failed reverse geocode shouldn't block the weather.
        let name = "Your location";
        let country = "";
        try {
          const place = await reverseGeocode(latitude, longitude);
          if (place.name) ({ name, country } = place);
        } catch {
          /* keep the generic label */
        }
        await loadWeather({ lat: latitude, lon: longitude, name, country });
      } finally {
        el.locateBtn.classList.remove("loading");
      }
    },
    (err) => {
      el.locateBtn.classList.remove("loading");
      const reason = err.code === err.PERMISSION_DENIED
        ? "Location permission was denied."
        : err.code === err.TIMEOUT
          ? "Locating you took too long."
          : "Couldn't determine your location.";
      showBanner(`${reason} Search for a city instead.`);
    },
    { timeout: 10000, maximumAge: 5 * 60 * 1000 }
  );
});

el.unitToggle.addEventListener("click", (e) => {
  const button = e.target.closest(".unit-option");
  if (!button || button.dataset.unit === state.unit) return;
  state.unit = button.dataset.unit;
  store.set(KEYS.unit, state.unit);
  renderUnitToggle();
  // Everything is stored in metric, so this is a pure re-render — no re-fetch.
  if (state.data) render();
});

el.favBtn.addEventListener("click", () => toggleFavorite(state.place));

el.shareBtn.addEventListener("click", async () => {
  if (!state.place) return;
  syncUrl();
  const link = window.location.href;
  // Native share sheet on phones; clipboard on desktop.
  if (navigator.share) {
    try {
      await navigator.share({ title: `Weather in ${placeLabel(state.place)}`, url: link });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return; // user closed the sheet
    }
  }
  try {
    await navigator.clipboard.writeText(link);
    showBanner(`Link to ${placeLabel(state.place)} copied to your clipboard.`, { tone: "success" });
  } catch {
    showBanner(`Share this link: ${link}`, { tone: "info" });
  }
});

el.refreshBtn.addEventListener("click", () => {
  if (state.place) loadWeather(state.place, { silent: true, pushUrl: false });
});

const stepDate = (days) => selectDate(shiftKey(activeKey(), days));
el.datePrev.addEventListener("click", () => stepDate(-1));
el.dateNext.addEventListener("click", () => stepDate(1));
el.detailPrev.addEventListener("click", () => stepDate(-1));
el.detailNext.addEventListener("click", () => stepDate(1));
el.dateToday.addEventListener("click", () => selectDate(null));
el.dateInput.addEventListener("change", () => {
  if (el.dateInput.value) selectDate(el.dateInput.value);
});

el.editTiles.addEventListener("click", () => {
  renderTilesEditor();
  el.tilesSheet.showModal();
});
el.tilesReset.addEventListener("click", () => {
  store.remove(KEYS.tiles);
  loadTiles();
  saveTiles();
  renderTilesEditor();
});

// Close buttons, plus a tap on the dimmed backdrop (the dialog element itself —
// its content lives in .sheet-inner).
document.querySelectorAll("dialog.sheet").forEach((dialog) => {
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog || e.target.closest("[data-close]")) dialog.close();
  });
});
el.detailSheet.addEventListener("close", () => {
  state.openTile = null;
});

el.statusRetry.addEventListener("click", () => {
  const action = retryAction;
  hideBanner();
  if (action) action();
});

el.statusDismiss.addEventListener("click", hideBanner);

window.addEventListener("resize", debounce(() => {
  resizeCanvas();
  if (state.data) renderHourly(activeCtx()); // re-measure the sparkline
}, 150));
reduceMotion.addEventListener("change", startSky);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopSky();
    return;
  }
  startSky();
  // Catch up after the tab (or the home-screen app) has been in the background.
  if (state.place && state.data && Date.now() - state.data.fetchedAt > CONFIG.refreshMs) {
    loadWeather(state.place, { silent: true, pushUrl: false });
  }
});

window.addEventListener("online", () => {
  if (state.place && state.data?.stale) loadWeather(state.place, { silent: true, pushUrl: false });
});

window.addEventListener("offline", () => {
  showBanner("You're offline — showing the last data Skyline loaded.", { tone: "info" });
});

// ---------- Install as an app (Android prompt / iOS hint) ----------
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
let installPrompt = null;

function showInstall(text, canPrompt) {
  if (isStandalone() || store.get(KEYS.installDismissed, false)) return;
  el.installText.textContent = text;
  el.installBtn.hidden = !canPrompt;
  el.installBanner.hidden = false;
}

// Chrome / Edge / Samsung Internet (Android and desktop) fire this when installable.
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  showInstall("Install Skyline as an app on this device.", true);
});

el.installBtn.addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => null);
  installPrompt = null;
  el.installBanner.hidden = true;
});

el.installDismiss.addEventListener("click", () => {
  el.installBanner.hidden = true;
  store.set(KEYS.installDismissed, true);
});

// iOS Safari has no install prompt — it has to be added from the share sheet.
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
if (isIos) showInstall("Install Skyline: tap the Share button, then “Add to Home Screen”.", false);

// ---------- Public helpers ----------
window.Skyline = {
  reset() {
    Object.values(KEYS).forEach(store.remove);
    location.reload();
  },
  // Sanity checks for the pure helpers — run Skyline.selfTest() in the console.
  selfTest() {
    const assert = (ok, msg) => { if (!ok) throw new Error(`selfTest: ${msg}`); };
    assert(moonPhase(Date.UTC(2024, 0, 25, 17, 54) / 1000).name === "Full moon", "full moon 2024-01-25");
    assert(moonPhase(Date.UTC(2024, 0, 11, 11, 57) / 1000).name === "New moon", "new moon 2024-01-11");
    assert(shiftKey("2024-02-28", 1) === "2024-02-29" && shiftKey("2024-03-01", -1) === "2024-02-29", "leap-day shifts");
    assert(daysBetween("2024-01-01", "2024-03-01") === 60, "daysBetween");
    assert(cityDateKey(Date.UTC(2024, 0, 1, 20) / 1000, 5 * 3600) === "2024-01-02", "city date rolls over by offset");
    assert(conditionKey(0, false) === "clear-night" && conditionKey(95) === "thunderstorm" && conditionKey(12345) === "clouds", "WMO mapping");
    assert(beaufort(0.2) === "Calm" && beaufort(40) === "Hurricane force", "Beaufort ends");
    const r = rows({ time: [0, 3600], temperature_2m: [1, null] }, { temp: "temperature_2m" }, 0);
    assert(r.length === 2 && r[0].temp === 1 && r[1].temp === null && r[0].key === "1970-01-01", "column → row pivot");
    return "all passed";
  },
};

// ---------- Init ----------
(function init() {
  // Leftovers from the OpenWeather version.
  store.remove("skyline:cache");
  store.remove("skyline:apiKey");

  const storedUnit = store.get(KEYS.unit, "metric");
  state.unit = UNITS[storedUnit] ? storedUnit : "metric";
  state.recent = asArray(store.get(KEYS.recent, [])).filter((r) => isNum(Number(r?.lat)) && isNum(Number(r?.lon)) && r?.name);
  state.favorites = asArray(store.get(KEYS.favorites, [])).filter((f) => isNum(Number(f?.lat)) && isNum(Number(f?.lon)) && f?.name);
  loadTiles();

  renderUnitToggle();
  renderPlaces();
  resizeCanvas();

  const urlDate = new URLSearchParams(window.location.search).get("date");
  if (urlDate && /^\d{4}-\d{2}-\d{2}$/.test(urlDate)) state.selectedDate = urlDate;

  // Show cached data immediately, then refresh — the dashboard is never blank.
  const target = placeFromUrl() || state.favorites[0] || state.recent[0] || { lat: 22.5726, lon: 88.3639, name: "Kolkata", country: "IN" };
  const cached = readCache(target);
  if (cached) {
    state.place = normalisePlace(cached.place);
    setData(cached.raw, cached.fetchedAt, true);
    render();
    loadWeather(target, { silent: true });
  } else {
    loadWeather(target);
  }

  // Keep "updated 4 min ago", the local clock and the sun dot honest.
  clearInterval(state.tickTimer);
  state.tickTimer = setInterval(() => {
    if (document.hidden || !state.data) return;
    updateMeta();
    if (!state.selectedDate) renderTiles(activeCtx());
  }, 30000);

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        /* offline support is optional; the app works without it */
      });
    });
  }
})();
