# weather
NOAA weather app

A personal weather app for the iPhone Home Screen. Plain HTML, CSS and JavaScript, with no build step: serve this folder over HTTPS and it runs.

- `data.js` fetches the weather and does the arithmetic.
- `app.js` draws the screen and handles taps and swipes.
- `art.js` holds the pop art pictures.
- `sw.js` keeps a copy so the app opens with no signal.

Favorites are stored only on the phone. Data: NOAA / National Weather Service, USGS map, Open-Meteo (non-commercial use, CC BY 4.0).
