// Fetches the weather and turns it into the numbers the screen shows.
const NWS = 'https://api.weather.gov';
const f0 = (c) => c * 9 / 5 + 32;
const mph = (kmh) => kmh * 0.621371;
const HOUR = 3600e3;

async function getJSON(url, ms = 15000) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const r = await fetch(url, { signal: stop.signal });
    if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
    return await r.json();
  } finally { clearTimeout(timer); }
}
// NOAA's servers sometimes fail once and work on the second try.
const getTwice = (url) => getJSON(url).catch(() => getJSON(url));

export function durationHours(iso) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(iso) || [];
  return (+m[1] || 0) * 24 + (+m[2] || 0) + (+m[3] || 0) / 60;
}

// NOAA's grid lists values over spans of hours. Returns a map of hour (ms) to value.
// Amounts (total = true) are shared evenly over their span.
export function byHour(layer, total) {
  const out = new Map();
  for (const { validTime, value } of layer?.values || []) {
    if (value == null) continue;
    const [start, span] = validTime.split('/');
    const n = Math.max(1, Math.round(durationHours(span)));
    const t0 = Date.parse(start);
    for (let i = 0; i < n; i++) out.set(t0 + i * HOUR, total ? value / n : value);
  }
  return out;
}

const localParts = (ms, tz) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
};
export const hourLabel = (ms, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric' }).format(ms).replace(/\s/g, ' ');
export const clock = (ms, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(ms).replace(/\s/g, ' ');
const compass = (deg) => deg == null ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];

export function artFor(text, isDay) {
  const t = (text || '').toLowerCase();
  if (/thunder/.test(t)) return 'storm';
  if (/snow|flurr|blizzard|sleet|ice|wintry|freezing/.test(t)) return 'snow';
  if (/rain|shower|drizzle/.test(t)) return 'rain';
  if (/fog|haze|smoke|dust|mist/.test(t)) return 'fog';
  if (/partly|mostly (sunny|clear)|few|scattered/.test(t)) return isDay ? 'partly' : 'partlyNight';
  if (/cloud|overcast/.test(t)) return 'cloud';
  return isDay ? 'sun' : 'moon';
}

export function sentence(hours, tz, now) {
  const name = (list) => {
    const snow = list.some((h) => h.kind === 'snow'), rain = list.some((h) => h.kind === 'rain');
    if (list.some((h) => /thunder/i.test(h.text))) return 'Thunderstorms';
    return snow && rain ? 'Rain and snow' : snow ? 'Snow' : 'Rain';
  };
  const first = hours.findIndex((h) => h.pop >= 50);
  if (first >= 0) {
    let last = first;
    while (last + 1 < hours.length && hours[last + 1].pop >= 50) last++;
    const span = hours.slice(first, last + 1), end = hours[last].t + HOUR;
    const what = name(span), again = hours.slice(last + 1).some((h) => h.pop >= 50) ? ', then again later' : '';
    if (span.length === hours.length) return `${what} likely through this time tomorrow.`;
    const until = last === hours.length - 1 ? 'on into tomorrow' : `to ${hourLabel(end, tz)}`;
    return first === 0 ? `${what} likely ${last === hours.length - 1 ? 'on into tomorrow' : `until about ${hourLabel(end, tz)}`}${again}.` : `${what} likely from about ${hourLabel(hours[first].t, tz)} ${until}${again}.`;
  }
  const top = hours.reduce((a, b) => b.pop > a.pop ? b : a, hours[0]);
  if (top.pop >= 20) return `${top.pop < 30 ? 'A slight' : 'Some'} chance of ${name([top]).toLowerCase()} around ${hourLabel(top.t, tz)} (${top.pop}%).`;
  return `${top.pop > 0 ? 'Little or no' : 'No'} rain or snow expected in the next 24 hours.`;
}

// Builds everything one place's screen needs. Pure: no network, so it can be tested.
export function build({ point, hourly, daily, grid, obs, station, now }) {
  const tz = point.properties.timeZone;
  const g = grid?.properties || {};
  const qpf = byHour(g.quantitativePrecipitation, true), snow = byHour(g.snowfallAmount, true);
  const gust = byHour(g.windGust), wind = byHour(g.windSpeed), dir = byHour(g.windDirection), feels = byHour(g.apparentTemperature);
  const start = Math.floor(now / HOUR) * HOUR;
  const kindOf = (text, snowMm) => snowMm > 0 || (/snow|flurr|blizzard/i.test(text) && !/rain/i.test(text)) ? 'snow' : 'rain';
  const all = hourly.properties.periods.map((p) => {
    const t = Date.parse(p.startTime), mm = qpf.get(t), sn = snow.get(t);
    const kind = kindOf(p.shortForecast, sn);
    const raw = kind === 'snow' ? sn : mm;
    const speed = wind.has(t) ? Math.round(mph(wind.get(t))) : parseInt(p.windSpeed) || 0;
    return { t, temp: p.temperature, pop: p.probabilityOfPrecipitation?.value ?? 0, kind, amt: raw == null ? null : raw / 25.4, text: p.shortForecast, isDay: p.isDaytime,
      wind: speed, gust: gust.has(t) ? Math.max(speed, Math.round(mph(gust.get(t)))) : null, dir: dir.has(t) ? compass(dir.get(t)) : p.windDirection };
  }).filter((h) => h.t >= start);
  const hours = all.slice(0, 24);
  if (!hours.length) throw new Error('NOAA sent no hourly forecast');

  // One row per local calendar day.
  const dayMap = new Map();
  const row = (k) => dayMap.get(k) || dayMap.set(k, { day: k, pop: 0, text: '' }).get(k);
  for (const p of daily.properties.periods) {
    const k = localParts(Date.parse(p.startTime), tz), d = row(k.hour < 6 && !p.isDaytime ? localParts(Date.parse(p.startTime) - 7 * HOUR, tz).day : k.day);
    if (p.isDaytime) d.hi = p.temperature; else d.lo = p.temperature;
    d.pop = Math.max(d.pop, p.probabilityOfPrecipitation?.value ?? 0);
    d.text += ' ' + p.shortForecast;
  }
  const today = localParts(now, tz).day;
  // A NOAA "day" plus its night runs 6 AM to 6 AM, so chance, low and amount all cover the same hours.
  // An amount is given only when NOAA covers all of those hours.
  const dayOf = (t) => localParts(t - 6 * HOUR, tz).day;
  const sum = (map, day) => {
    const need = all.filter((h) => dayOf(h.t) === day).map((h) => h.t);
    return need.length && need.every((t) => map.has(t)) ? need.reduce((a, t) => a + map.get(t), 0) / 25.4 : null;
  };
  const days = [...dayMap.values()].filter((d) => d.day >= today).slice(0, 7).map((d) => {
    const temps = all.filter((h) => localParts(h.t, tz).day === d.day).map((h) => h.temp);
    const hi = d.hi ?? Math.max(...temps), lo = d.lo ?? Math.min(...temps);
    const sn = sum(snow, d.day), wet = sum(qpf, d.day), kind = kindOf(d.text, sn);
    const name = d.day === today ? 'Today' : new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(Date.parse(d.day + 'T12:00Z'));
    return { ...d, name, hi, lo: Math.min(lo, hi), kind, amt: kind === 'snow' ? sn : wet };
  }).filter((d) => Number.isFinite(d.hi) && Number.isFinite(d.lo));

  // The station's reading, unless it is missing or more than two hours old.
  const o = obs?.properties, seen = o && Date.parse(o.timestamp);
  const fresh = o && o.temperature?.value != null && now - seen < 2 * HOUR;
  const h0 = hours[0], val = (x) => x?.value ?? null;
  const cur = fresh ? { temp: Math.round(f0(o.temperature.value)), wind: val(o.windSpeed) == null ? h0.wind : Math.round(mph(o.windSpeed.value)), dir: val(o.windSpeed) == null ? h0.dir : compass(val(o.windDirection)),
      gust: val(o.windGust) == null ? (val(o.windSpeed) == null ? h0.gust : null) : Math.round(mph(o.windGust.value)), text: o.textDescription || h0.text, seen, station: station || '' }
    : { temp: h0.temp, wind: h0.wind, dir: h0.dir, gust: h0.gust, text: h0.text, seen: null, station: '' };
  const fl = fresh ? (val(o.windChill) ?? val(o.heatIndex) ?? o.temperature.value) : feels.get(start) ?? null;
  const temps = [cur.temp, ...hours.map((h) => h.temp)];
  const any = (m) => hours.some((h) => m.has(h.t));
  const kind = hours.some((h) => h.kind === 'snow' && h.pop > 0) && !hours.some((h) => h.kind === 'rain' && h.pop >= 20) ? 'snow' : hours.some((h) => h.kind === 'snow' && h.pop > 0) ? 'mix' : 'rain';
  const add = (m) => any(m) ? hours.reduce((a, h) => a + (m.get(h.t) || 0), 0) / 25.4 : null;
  return { tz, now, cur, art: artFor(cur.text, h0.isDay), lo: Math.min(...temps), hi: Math.max(...temps), pop: Math.max(...hours.map((h) => h.pop)), kind,
    rain: add(qpf), snow: add(snow), hours, days, line: sentence(hours, tz, now),
    details: { feels: fl == null ? null : Math.round(f0(fl)), humidity: fresh ? val(o.relativeHumidity) : null, dew: fresh && val(o.dewpoint) != null ? Math.round(f0(o.dewpoint.value)) : null,
      pressure: fresh && (val(o.barometricPressure) ?? val(o.seaLevelPressure)) != null ? (val(o.barometricPressure) ?? val(o.seaLevelPressure)) / 3386.389 : null, visibility: fresh && val(o.visibility) != null ? o.visibility.value / 1609.34 : null } };
}

// Sunrise and sunset by the standard solar formulas, good to about a minute or two.
export function sunTimes(lat, lon, now, tz) {
  const rad = Math.PI / 180, day = localParts(now, tz).day;
  const n = Math.round(Date.parse(day + 'T12:00Z') / 864e5 - 10957.5) + 0.0008 - lon / 360;
  const M = (357.5291 + 0.98560028 * n) % 360, C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const L = (M + C + 180 + 102.9372) % 360, noon = n + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * L * rad);
  const dec = Math.asin(Math.sin(L * rad) * Math.sin(23.44 * rad));
  const c = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(dec)) / (Math.cos(lat * rad) * Math.cos(dec));
  if (c < -1 || c > 1) return { sunrise: null, sunset: null }; // polar day or night
  const w = Math.acos(c) / rad / 360, ms = (d) => (d + 10957.5) * 864e5;
  return { sunrise: ms(noon - w), sunset: ms(noon + w) };
}

export function compare(w, om) {
  // Tomorrow, NOAA beside the second forecast.
  const d = w.days[1], i = om?.daily?.time?.indexOf(d?.day) ?? -1;
  if (!d || i < 0) return null;
  const x = om.daily, mine = w.hours.concat(w.later || []).filter((h) => localParts(h.t, w.tz).day === d.day);
  const pk = mine.length >= 12 ? Math.max(...mine.map((h) => h.wind)) : null;
  const other = { hi: x.temperature_2m_max[i], lo: x.temperature_2m_min[i], pop: x.precipitation_probability_max?.[i], wind: x.wind_speed_10m_max[i] };
  const r = (v, u) => v == null ? 'Not given' : Math.round(v) + u;
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }).format(Date.parse(d.day + 'T12:00Z'));
  const tOk = Math.abs(d.hi - other.hi) <= 4 && Math.abs(d.lo - other.lo) <= 4, wet = other.pop, pOk = wet == null || Math.abs(d.pop - wet) <= 20;
  const word = d.kind === 'snow' ? 'snow' : 'rain';
  return { day: name, note: `${name}: ` + (tOk && pOk ? 'the forecasts agree' : tOk ? `temperatures agree, ${word} is uncertain` : pOk ? `${word} agrees, temperature is uncertain` : 'the forecasts differ, so expect changes'),
    rows: [['High', d.hi + '°', r(other.hi, '°')], ['Low', d.lo + '°', r(other.lo, '°')], [word === 'snow' ? 'Snow chance' : 'Rain chance', d.pop + '%', r(wet, '%')], ['Peak wind', r(pk, ' mph'), r(other.wind, ' mph')]] };
}

export async function loadPlace(place) {
  const at = `${+place.lat.toFixed(4)},${+place.lon.toFixed(4)}`;
  const now = Date.now();
  const alertsP = getTwice(`${NWS}/alerts/active?point=${at}`).then((a) => a.features.map((f) => f.properties)).catch(() => null);
  const omP = getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&models=ecmwf_ifs025&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto&forecast_days=3`).catch(() => null);
  const uvP = getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=uv_index&forecast_days=1`).catch(() => null);
  const point = await getTwice(`${NWS}/points/${at}`), u = point.properties;
  const stationP = (async () => {
    const list = (await getTwice(u.observationStations)).features.slice(0, 8);
    for (const s of list) {
      const o = await getJSON(`${NWS}/stations/${s.properties.stationIdentifier}/observations/latest`).catch(() => null);
      if (o?.properties?.temperature?.value != null && now - Date.parse(o.properties.timestamp) < 2 * HOUR) return { obs: o, station: s.properties.name };
    }
    return {};
  })().catch(() => ({}));
  const [hourly, daily, grid, st, alerts, om, uv] = await Promise.all([getTwice(u.forecastHourly), getTwice(u.forecast), getTwice(u.forecastGridData).catch(() => null), stationP, alertsP, omP, uvP]);
  const w = build({ point, hourly, daily, grid, ...st, now });
  w.later = [];
  const t24 = w.hours.at(-1).t;
  const more = build({ point, hourly: { properties: { periods: hourly.properties.periods.filter((p) => Date.parse(p.startTime) > t24) } }, daily, grid, now: t24 + HOUR });
  w.later = more.hours;
  w.compare = compare(w, om);
  delete w.later;
  w.details.uv = uv?.current?.uv_index ?? null;
  Object.assign(w.details, sunTimes(place.lat, place.lon, now, w.tz));
  w.alerts = alerts && alerts.map((a) => ({ event: a.event, headline: a.headline, text: a.description || '', todo: a.instruction || '', starts: a.onset, ends: a.ends || a.expires, severity: a.severity }));
  return w;
}

const STATES = 'AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming'.split(',').map((s) => [s.slice(0, 2), s.slice(3)]);
export async function search(q) {
  // "Boise, ID" and "Boise ID" both work: the state is matched here.
  const m = /^(.*?)[,\s]+([A-Za-z]{2})$/.exec(q.trim()), st = m && STATES.find(([a]) => a === m[2].toUpperCase());
  const [name, state] = st ? [m[1], st[1]] : q.includes(',') ? q.split(',').map((s) => s.trim()) : [q.trim(), ''];
  const r = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=${state ? 50 : 8}&countryCode=US&language=en&format=json`);
  return (r.results || []).filter((x) => !state || (x.admin1 || '').toLowerCase().startsWith(state.toLowerCase())).slice(0, 8)
    .map((x) => ({ id: String(x.id), name: x.name + (STATES.find(([, n]) => n === x.admin1) ? ', ' + STATES.find(([, n]) => n === x.admin1)[0] : ''), county: x.admin2 || '', lat: x.latitude, lon: x.longitude }));
}
