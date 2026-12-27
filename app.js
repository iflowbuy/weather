import { loadPlace, search, hourLabel, clock } from './data.js';
import { ART } from './art.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or off: the app still works */ } };

// What the app remembers on this phone.
let favs = read('favs', []);
let open = read('open', { hours: true });
const data = read('data', {});
let cur = favs[0]?.id;
const status = {}; // per place: 'loading' or an error message
const STALE = 10 * 60e3;
let shownAlert = null, frame = 6, moved = false;

/* Color: one temperature scale used everywhere. */
const SCALE = [[0, 183, 156, 240], [20, 143, 180, 255], [32, 124, 203, 255], [45, 127, 224, 208], [60, 181, 228, 140], [72, 255, 224, 102], [85, 255, 176, 74], [100, 255, 122, 92]];
function color(t) {
  if (t <= 0) return 'rgb(183,156,240)';
  for (let i = 1; i < SCALE.length; i++) if (t <= SCALE[i][0]) {
    const a = SCALE[i - 1], b = SCALE[i], k = (t - a[0]) / (b[0] - a[0]);
    return `rgb(${[1, 2, 3].map((n) => Math.round(a[n] + (b[n] - a[n]) * k))})`;
  }
  return 'rgb(255,122,92)';
}
const gradient = (lo, hi, dir) => `linear-gradient(${dir},${[0, .2, .4, .6, .8, 1].map((k) => color(lo + (hi - lo) * k))})`;

const RAIN = '<svg width="15" height="15" viewBox="0 0 16 16" role="img" aria-label="Rain"><path d="M8 1C13 7 13.500 15 8 15 2.500 15 3 7 8 1Z" fill="#1F6FB2"/></svg>';
const SNOW = '<svg width="15" height="15" viewBox="0 0 16 16" role="img" aria-label="Snow"><path d="M8 1V15M2 4.500 14 11.500M14 4.500 2 11.500" stroke="#5B4BC4" stroke-width="1.900" stroke-linecap="round"/></svg>';
const line = (d) => `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const TRIANGLE = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#14202B" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M12 3 22 20H2ZM12 10V14M12 17V17.200"/></svg>';

const inches = (v, kind) => v == null ? '–' : v < .005 ? '0' : kind === 'snow' ? (v < .1 ? '<0.1' : v.toFixed(1)) : v < .01 ? '<0.01' : v.toFixed(2);
const amount = (w) => {
  const r = `${inches(w.rain, 'rain')} in`, s = `${inches(w.snow, 'snow')} in`;
  if (w.pop === 0) return 'No rain or snow';
  if (w.kind === 'mix') return `${w.pop}%, ${w.snow == null ? '' : `snow ${s}, `}total water ${r}`;
  const v = w.kind === 'snow' ? w.snow : w.rain;
  return v == null ? `${w.pop}%` : `${w.pop}%, ${w.kind === 'snow' ? s : r}`;
};
const windText = (c) => c.wind === 0 ? 'Calm wind' : `Wind ${c.dir} ${c.wind}${c.gust > c.wind ? `, gusts ${c.gust}` : ''} mph`;

function alertsHTML(w) {
  if (!w.alerts) return '<p class="notice" role="status">Couldn\'t check for NOAA warnings. Try again, or see <a href="https://www.weather.gov/">weather.gov</a>.</p>';
  const rank = (e) => /warning/i.test(e) ? 0 : /watch/i.test(e) ? 1 : 2;
  const tint = ['#FF9A8A', '#FFB95E', '#FFD23F'];
  return w.alerts.filter((a) => !a.ends || Date.parse(a.ends) > Date.now()).sort((a, b) => rank(a.event) - rank(b.event)).map((a, i) => {
    const on = shownAlert === i, end = a.ends ? Date.parse(a.ends) : null;
    const day = (t) => new Intl.DateTimeFormat('en-US', { timeZone: w.tz, weekday: 'short' }).format(t);
    const at = (t) => `${day(t) === day(Date.now()) ? '' : day(t) + ' '}${hourLabel(t, w.tz)}`, begin = a.starts ? Date.parse(a.starts) : 0;
    const until = begin > Date.now() ? (end ? `, ${at(begin)} to ${at(end)}` : ` from ${at(begin)}`) : end ? ` until ${at(end)}` : '';
    return `<button class="warn" data-alert="${i}" aria-expanded="${on}" style="background:${tint[rank(a.event)]}">${TRIANGLE}<span><b>${esc(a.event + until)}</b>${on ? `<span class="full">${esc(a.text)}${a.todo ? '\n\n' + esc(a.todo) : ''}</span>` : 'Tap for the full notice.'}</span></button>`;
  }).join('');
}

function fold(key, title, note, body) {
  return `<section class="card fold"><h2><button data-fold="${key}" aria-expanded="${!!open[key]}"><span>${title}<small>${esc(note)}</small></span>${line('M4 7 10 13 16 7')}</button></h2>${open[key] ? `<div class="body">${body()}</div>` : ''}</section>`;
}

function hoursHTML(w) {
  const h = w.hours, tint = (k) => k === 'snow' ? '#C9C2F5' : '#A9D3F5';
  return `<div><div class="hour top"><span>Hour</span><span>Chance</span><span>Inches</span><span style="text-align:center">Temp</span><span class="w">Wind mph</span></div>${h.map((x, i) => {
    const a = i ? (h[i - 1].temp + x.temp) / 2 : x.temp, b = i < h.length - 1 ? (h[i + 1].temp + x.temp) / 2 : x.temp;
    return `<div class="hour"><span>${i ? hourLabel(x.t, w.tz) : 'Now'}</span><span class="bar"><i style="width:${+x.pop}%;background:${tint(x.kind)}"></i><b>${+x.pop}%</b></span><span>${inches(x.amt, x.kind)}</span><span class="t" style="background:linear-gradient(${color(a)},${color(x.temp)},${color(b)})">${+x.temp}°</span><span class="w">${esc(x.dir)} ${x.wind}${x.gust > x.wind ? `–${x.gust}` : ''}</span></div>`;
  }).join('')}</div><p class="small soft">Amounts are NOAA's totals, usually for six hours, shared evenly across each hour. Snow hours show inches of snow.</p>`;
}

/* Radar: NOAA's picture over a USGS map, for the past hour. */
const RADAR = 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity_time/ImageServer/exportImage';
const BASE = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/export';
let radarEnd = Date.now() - 12 * 60e3;
async function radarTime() { // the newest picture NOAA has; regions lag a few minutes, so step back seven
  try {
    const r = await (await fetch(RADAR.replace('/exportImage', '?f=json'))).json(), end = r.timeInfo.timeExtent[1] - 7 * 60e3;
    if (end - radarEnd > 60e3) { radarEnd = end; if (open.radar) draw(); }
  } catch { /* keep the estimate */ }
}
function radarHTML(p) {
  const R = 6378137, x = R * p.lon * Math.PI / 180, y = R * Math.log(Math.tan(Math.PI / 4 + p.lat * Math.PI / 360));
  const half = 120e3 / Math.cos(p.lat * Math.PI / 180); // about 75 miles each way
  const q = `bbox=${[x - half, y - half, x + half, y + half].map(Math.round)}&bboxSR=3857&imageSR=3857&size=640,640&f=image&transparent=true`;
  const imgs = [0, 1, 2, 3, 4, 5, 6].map((i) => `<img class="radar${i === frame ? ' on' : ''}" alt="" src="${RADAR}?${q}&format=png32&time=${radarEnd - (6 - i) * 600e3}">`).join('');
  return `<div class="map" role="img" aria-label="Radar map around ${esc(p.name)}"><img alt="" src="${BASE}?${q}&format=png32">${imgs}<span class="pin"></span></div><label><span id="when">${when()}</span><input id="time" type="range" min="0" max="6" step="1" value="${frame}" aria-label="Radar time"></label><p class="small soft">About 75 miles in each direction. NOAA's radar shows the past, not a forecast.</p>`;
}
const when = () => `${frame === 6 ? 'Latest' : `${(6 - frame) * 10} minutes earlier`}, ${clock(radarEnd - (6 - frame) * 600e3, data[cur].tz)}`;

function agreeHTML(w) {
  const c = w.compare;
  return (c ? `<div><div class="cmp"><span></span><span>NOAA</span><span>European model</span></div>${c.rows.map((r) => `<div class="cmp"><span>${esc(r[0])}</span><b>${esc(r[1])}</b><b>${esc(r[2])}</b></div>`).join('')}</div>` : '<p>The second forecast isn\'t available right now.</p>') + '<a class="link" href="https://www.google.com/search?q=weather" target="_blank" rel="noopener">Open Google Weather</a>';
}

function detailsHTML(w) {
  const d = w.details, or = (v, f) => v == null ? 'Not reported' : f(v);
  const rows = [['Feels like', or(d.feels, (v) => v + '°')], ['Humidity', or(d.humidity, (v) => Math.round(v) + '%')], ['Dew point', or(d.dew, (v) => v + '°')], ['Pressure', or(d.pressure, (v) => v.toFixed(2) + ' inHg')], ['Visibility', or(d.visibility, (v) => (v < 3 ? v.toFixed(1) : Math.round(v)) + ' mi')], ['UV index', or(d.uv, (v) => Math.round(v))], ['Sunrise', or(d.sunrise, (v) => clock(v, w.tz))], ['Sunset', or(d.sunset, (v) => clock(v, w.tz))]];
  return `<dl class="facts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>${w.cur.station ? `<p class="small soft">Station: ${esc(w.cur.station)}, read at ${clock(w.cur.seen, w.tz)}.</p>` : '<p class="small soft">No recent station reading, so "right now" is NOAA\'s forecast for this hour.</p>'}`;
}

function placeHTML() {
  const p = favs.find((f) => f.id === cur);
  if (!p) return '<h1>Add your first place</h1><p>Search for a city or ZIP code below. The first one you add is the one the app opens on.</p>';
  const w = data[p.id], st = status[p.id];
  if (!w) return `<div class="head"><h1>${esc(p.name)}</h1></div>` + (st && st !== 'loading' ? `<p class="notice" role="alert">Couldn't get the forecast. ${esc(st)}</p><button class="primary" data-retry>Try again</button>` : '<p class="notice" role="status">Getting the forecast from NOAA…</p>');
  const age = Math.round((Date.now() - w.now) / 60e3), old = age > 30;
  const stamp = st === 'loading' ? 'Updating…' : `Updated ${old && age > 60 * 20 ? new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(w.now) + ' ' : ''}${clock(w.now)}`;
  const lo = Math.min(...w.days.map((d) => d.lo)), hi = Math.max(...w.days.map((d) => d.hi)), pc = (t) => (t - lo) / (hi - lo || 1) * 100;
  const c = w.cur, top = w.hours.reduce((a, b) => b.pop > a.pop ? b : a), i = w.hours.indexOf(top);
  const icons = w.pop === 0 ? '' : (w.kind !== 'snow' ? RAIN : '') + (w.kind !== 'rain' ? SNOW : '');
  return `<div class="head"><h1>${esc(p.name)}</h1><span class="small soft">${esc(stamp)}</span></div>
${st && st !== 'loading' ? `<p class="notice" role="alert">Couldn't update. This forecast is ${age < 90 ? age + ' minutes' : Math.round(age / 60) + ' hours'} old, and warnings may have changed.</p>` : ''}
${alertsHTML(w)}
<section class="hero" style="background:${gradient(w.lo, w.hi, '100deg')}"><div class="big">${c.temp}°</div><div>${ART[w.art]}</div><ul><li>${esc(c.text)}</li><li>Low ${w.lo}°, high ${w.hi}°</li><li class="wet">${icons}<span>${amount(w)}</span></li><li>${esc(windText(c))}</li></ul></section>
<p class="line">${esc(w.line)}</p>
<section class="card pad" style="padding-bottom:6px"><div class="head"><h2>7 days</h2><span class="small soft">Chance, inches, low to high</span></div><div>${w.days.map((d) => `<div class="day"><b>${d.name}</b><span class="pop"><i>${d.pop > 0 ? (d.kind === 'snow' ? SNOW : RAIN) : ''}</i>${+d.pop}%</span><span class="amt">${d.pop === 0 && d.amt == null ? '0' : inches(d.amt, d.kind)}</span><span class="lo soft">${d.lo}°</span><span class="track"><span style="left:${pc(d.lo)}%;width:${pc(d.hi) - pc(d.lo)}%;background:${gradient(d.lo, d.hi, '90deg')}"></span></span><b class="hi">${d.hi}°</b></div>`).join('')}</div>${w.days.some((d) => d.amt == null && d.pop > 0) ? '<p class="small soft" style="padding-bottom:8px">A dash means NOAA hasn\'t forecast an amount that far ahead.</p>' : ''}</section>
${fold('hours', 'Next 24 hours', top.pop < 15 ? 'Little chance of rain or snow' : `${top.kind === 'snow' ? 'Snow' : 'Rain'} most likely ${i ? 'around ' + hourLabel(top.t, w.tz) : 'now'} (${top.pop}%)`, () => hoursHTML(w))}
${fold('radar', 'Radar', 'Past hour', () => radarHTML(p))}
${fold('agree', 'Do the forecasts agree?', w.compare?.note || 'Second forecast not available', () => agreeHTML(w))}
${fold('details', 'Details', [w.details.feels == null ? '' : `Feels like ${w.details.feels}°`, w.details.humidity == null ? '' : `humidity ${Math.round(w.details.humidity)}%`].filter(Boolean).join(', ') || 'Sun times and more', () => detailsHTML(w))}`;
}

function draw() {
  $('place').innerHTML = placeHTML();
  $('tabs').innerHTML = favs.map((f) => { const t = data[f.id]?.cur.temp; return `<button data-tab="${esc(f.id)}" ${f.id === cur ? 'aria-current="true"' : ''}><span class="chip" style="${t == null ? '' : `background:${color(t)}`}">${t ?? '–'}°</span>${esc(f.name)}</button>`; }).join('') + `<a href="#favorites" aria-label="Add a place">${line('M10 4V16M4 10H16')}</a>`;
  const on = $('tabs').querySelector('[aria-current]');
  if (on) $('tabs').scrollLeft = on.offsetLeft - 16;
  $('ranked').innerHTML = favs.map((f, i) => { const t = data[f.id]?.cur.temp; return `<div class="item"><span class="rank" style="${t == null ? '' : `background:${color(t)}`}">${i + 1}</span><span>${esc(f.name)}</span><button class="icon" data-up="${esc(f.id)}" ${i ? '' : 'disabled'} aria-label="Move ${esc(f.name)} up">${line('M10 16V4M5 9 10 4 15 9')}</button><button class="icon" data-remove="${esc(f.id)}" aria-label="Remove ${esc(f.name)}">${line('M5 5 15 15M15 5 5 15')}</button></div>`; }).join('');
}

async function refresh(id, force) {
  const p = favs.find((f) => f.id === id);
  if (!p || status[id] === 'loading' || (!force && data[id] && Date.now() - data[id].now < STALE)) return;
  status[id] = 'loading';
  if (id === cur) draw();
  try {
    const w = await loadPlace(p);
    if (!favs.some((f) => f.id === id)) return;
    data[id] = w; status[id] = null; save('data', data);
  } catch (e) {
    status[id] = /404/.test(e.message) ? 'NOAA only covers the United States.' : navigator.onLine === false ? 'The phone is offline.' : 'NOAA\'s service didn\'t answer.';
  }
  draw();
}

function show(id, from) {
  if (!id || id === cur) return;
  cur = id; shownAlert = null; frame = 6;
  draw();
  const el = $('place'); el.className = ''; void el.offsetWidth; el.className = from || '';
  refresh(id);
}

/* Taps */
document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || moved) return;
  const d = b.dataset;
  if (d.tab) show(d.tab);
  else if (d.fold) { open[d.fold] = !open[d.fold]; save('open', open); draw(); $('place').querySelector(`[data-fold=${d.fold}]`)?.focus({ preventScroll: true }); }
  else if (d.alert) { shownAlert = shownAlert === +d.alert ? null : +d.alert; draw(); }
  else if ('retry' in d) refresh(cur, true);
  else if (d.up) { const i = favs.findIndex((f) => f.id === d.up); [favs[i - 1], favs[i]] = [favs[i], favs[i - 1]]; save('favs', favs); draw(); }
  else if (d.remove) { favs = favs.filter((f) => f.id !== d.remove); delete data[d.remove]; save('favs', favs); save('data', data); if (cur === d.remove) { cur = favs[0]?.id; shownAlert = null; refresh(cur); } draw(); }
  else if (d.add) { const f = hits[+d.add]; if (!favs.some((x) => x.id === f.id)) { favs.push(f); save('favs', favs); } hits = []; $('found').textContent = ''; $('q').value = ''; cur = null; show(f.id); scrollTo(0, 0); }
});
$('place').addEventListener('input', (e) => {
  if (e.target.id !== 'time') return;
  frame = +e.target.value; $('when').textContent = when();
  document.querySelectorAll('.radar').forEach((r, i) => r.classList.toggle('on', i === frame));
});

/* Swipe left or right to change place */
let sx = null, sy = 0;
document.addEventListener('pointerdown', (e) => { moved = false; sx = null; if (e.isPrimary && !e.target.closest('input') && e.target.closest('#place')) { sx = e.clientX; sy = e.clientY; } });
document.addEventListener('pointercancel', () => { sx = null; });
document.addEventListener('pointerup', (e) => {
  if (sx == null) return;
  const dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
  if (Math.abs(dx) < 50 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
  moved = true; setTimeout(() => { moved = false; }, 50);
  const next = favs[favs.findIndex((f) => f.id === cur) + (dx < 0 ? 1 : -1)];
  if (next) show(next.id, dx < 0 ? 'fromRight' : 'fromLeft');
});

/* Search */
let hits = [];
$('find').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('q').value.trim(); if (q.length < 2) return;
  $('found').textContent = 'Searching…';
  try {
    hits = await search(q);
    $('found').innerHTML = hits.map((h, i) => `<div class="item"><span>${esc(h.name)}<small>${esc(h.county)}</small></span>${favs.some((f) => f.id === h.id) ? '<span class="soft" style="flex:none">Added</span>' : `<button class="primary" data-add="${i}" aria-label="Add ${esc(h.name)}">Add</button>`}</div>`).join('') || 'No US place found with that name.';
  } catch { $('found').textContent = 'Search didn\'t work. Check your connection and try again.'; }
});

/* Start, and refresh when the app is opened again */
const wake = () => { if (document.visibilityState === 'visible') { draw(); radarTime(); favs.forEach((f) => refresh(f.id)); } };
document.addEventListener('visibilitychange', wake);
addEventListener('online', wake);
setInterval(wake, STALE);
wake();
if (!favs.length) draw();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
