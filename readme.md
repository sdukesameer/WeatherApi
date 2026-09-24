# Skyline — Weather Dashboard

A live weather dashboard and installable phone app built with vanilla HTML, CSS and JavaScript. Search any city (or use your current location) to see live conditions, a 24-hour strip, a 16-day forecast, and tappable detail tiles with charts — for today, any forecast day, or any past date back to 1940. The glassmorphic UI shifts its colour palette and ambient sky animation to match the weather on screen.

> Originally a simple college project (single API call, static card). Rebuilt in 2026 on Open-Meteo: no API key, true hourly data, 16-day forecasts and 85 years of history.

## Features

- **Install as an app (iOS & Android)** — a PWA with PNG icons, standalone display and safe-area padding for notches. Android/Chrome shows an *Install* button; on iOS the app explains *Share → Add to Home Screen*.
- **Any date, 1940 → +16 days** — ‹ › buttons or a native date picker. Forecast days come from the loaded data; the last ~90 days use the forecast API's recent past; older dates use the ERA5 reanalysis archive. The chosen date is kept in the URL.
- **Hero** — animated condition icon, temperature, feels-like, today's high/low (or the chosen day's summary).
- **Next 24 hours** — true hourly steps with a temperature sparkline and chance of rain.
- **16-day forecast** — iOS-style list with each day's low→high bar placed on the full 16-day range, and a "now" dot on today. Tap a day to switch the whole dashboard to it.
- **Detail tiles** — UV index, precipitation, wind, feels like, humidity & dew point, sunrise/sunset arc, air quality (US AQI + pollutants), pressure trend, visibility, cloud cover and moon phase. Tap any tile for a bottom sheet with an hourly chart (drag to scrub values), key facts, and ‹ › to step through days without closing it.
- **Customisable tiles** — *Edit tiles* to show/hide, drag or arrow-key reorder; saved per device.
- **City search with autocomplete** — Open-Meteo geocoding matches prefixes (`new yor` → New York); debounced, keyboard-navigable, with request sequencing.
- **"Use my location"** — geolocation with OpenStreetMap reverse geocoding for the place name.
- **Weather-reactive UI** — gradient, glass tint and canvas particles (rain, snow, stars, lightning) follow the condition and time of day; text contrast is computed from the live backdrop.
- **°C / °F toggle** — instant, no refetch: data is fetched once in metric and converted at render time (mph, miles, inHg too).
- **Saved places, recent searches, native share sheet** on phones (clipboard on desktop).
- **Offline-tolerant** — service worker caches the app shell; the last successful payload is replayed with a "cached" note.
- **Auto-refresh** every 10 minutes, on focus, and when the connection returns. Keyboard-accessible (`/` focuses search), respects `prefers-reduced-motion`.

## Data sources

All free and keyless — nothing secret ships in the client.

| What | API |
|---|---|
| Forecast (current, hourly, 16 daily) + recent past | [Open-Meteo Forecast](https://open-meteo.com/en/docs) |
| Dates older than ~90 days | [Open-Meteo Historical (ERA5)](https://open-meteo.com/en/docs/historical-weather-api) |
| Air quality (US AQI, PM2.5, PM10, O₃, NO₂, CO, SO₂), 5 days | [Open-Meteo Air Quality (CAMS)](https://open-meteo.com/en/docs/air-quality-api) |
| City search | [Open-Meteo Geocoding](https://open-meteo.com/en/docs/geocoding-api) |
| Reverse geocoding for "my location" | [Nominatim / OpenStreetMap](https://nominatim.org/) |

Open-Meteo is free for **non-commercial** use (data CC BY 4.0 — the footer carries the attribution). Commercial use needs their paid plan.

## Project structure

```text
WeatherApi/
├── index.html              # markup + dialogs (tile detail, tile editor)
├── style.css               # design tokens, surface themes, layout, charts, sheets
├── script.js               # API layer, data model, rendering, tiles, charts, canvas
├── sw.js                   # service worker (app-shell cache)
├── manifest.webmanifest    # installable PWA metadata
├── icon-192.png, icon-512.png, apple-touch-icon.png, icon.svg, favicon.svg
└── readme.md
```

## Running it locally

```bash
git clone https://github.com/sdukesameer/WeatherApi.git
cd WeatherApi
python3 -m http.server 8080
```

Visit `http://localhost:8080`. Serve over `http://` rather than `file://` — service workers and URL parameters need it. To install on a phone, open the deployed GitHub Pages URL (HTTPS) and add it to the home screen.

Console helpers: `Skyline.selfTest()` checks the pure helpers (moon phase, date maths, WMO mapping); `Skyline.reset()` clears saved state.

## How it works (talking points)

- **Columns → rows.** Open-Meteo returns parallel arrays per variable; one `rows()` pivot turns them into `{ t, key, temp, wind, … }` records, driven by a short-name → API-variable map. The same map serves the forecast and the archive — the archive simply returns null for what ERA5 doesn't record (UV, visibility, rain chance), and tiles say "Not recorded for this date".
- **One day context.** Every view renders from `dayCtx(date)`: the daily summary, its 24 hours, air quality if forecast, and live readings if it's today. Switching dates is just rendering a different context.
- **Cancellation over racing.** New searches and date changes abort the previous request instead of letting it land late.
- **One canonical unit**, **computed contrast** (WCAG luminance, flipping at 0.197), and **timezone handling** by shifting UTC by the city's offset and reading with `getUTC*` — unchanged from the previous version.
- **Charts without a library.** One ~70-line SVG function draws lines and bars on independent or shared scales, sized to the sheet's real pixel width, with a pointer-driven readout.
- **Moon phase** is computed from a reference new moon and the mean synodic month — no API.

## Known limitations

- Open-Meteo is free for non-commercial use only.
- Times use the city's UTC offset at fetch time, so hours after a DST switch inside the 16-day window read an hour off.
- Air quality has no archive and forecasts 5 days; pollen is Europe-only and not shown.
- iOS can't be prompted to install — users add it from the share sheet (the app tells them how).

## Author

Built by Sameer · 2026
