"use strict";

const LAYERS = {
  programme:  { label: "Doctoral Programs", color: "#5ec8ff", on: true },
  position:   { label: "University Positions", color: "#6fdc8c", on: true },
  lab:        { label: "Research Labs", color: "#c68cff", on: true },
  conference: { label: "Conferences", color: "#ffb454", on: true },
};
const HOME = { europe: { center: [8, 50], zoom: 4.2 }, mena: { center: [42, 29], zoom: 3.6 }, na: { center: [-96, 44], zoom: 2.6 }, apac: { center: [120, 12], zoom: 2 }, all: { center: [0, 20], zoom: 1 } };
const REGION_ORDER = { de: 0, eu: 1, mena: 2, na: 3, apac: 4, other: 5 };

const state = { region: "all", country: null, query: "", scope: "all", view: "3d", tab: "programmes", items: [], selected: null };
const canvas = document.getElementById("map");
const ctx = canvas.getContext("2d");
const tip = document.getElementById("tip");
const $ = (id) => document.getElementById(id);

let width = 0, height = 0, zoom = 1, center = [...HOME.all.center], frame = 0;
let land = null, borders = null, coarse = null, dots = [];
let countries = [], hover = null; // country shapes, and the one under the pointer
let movingUntil = 0, settle = 0;

const projection = () => {
  if (state.view === "3d") {
    const top = $("mapctl").offsetHeight + 8; // keep the globe clear of the toggles
    return d3.geoOrthographic().scale((Math.min(width, height - top) / 2 - 12) * zoom)
      .rotate([-center[0], -center[1]]).translate([width / 2, (height + top) / 2]).clipAngle(90);
  }
  const base = d3.geoNaturalEarth1().fitExtent([[8, 8], [width - 8, height - 8]], { type: "Sphere" });
  const scale = base.scale() * zoom;
  // Longitude is a rotation so the flat map wraps; latitude is a vertical pan.
  const p = d3.geoNaturalEarth1().scale(scale).rotate([-center[0], 0]).translate([width / 2, height / 2]);
  const y = p([center[0], center[1]])[1];
  return p.translate([width / 2, height - y]);
};

function draw() {
  frame = 0;
  if (!width || !height) return;
  const proj = projection();
  const path = d3.geoPath(proj, ctx);
  const ratio = window.devicePixelRatio || 1;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const fill = (shape, color) => { ctx.beginPath(); path(shape); ctx.fillStyle = color; ctx.fill(); };
  const stroke = (shape, color, w) => { ctx.beginPath(); path(shape); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke(); };

  fill({ type: "Sphere" }, "#0f1a27");
  stroke(d3.geoGraticule10(), "#1a2838", 0.5);
  const moving = performance.now() < movingUntil && coarse;
  if (moving) fill(coarse, "#25364a");
  else if (land) { fill(land, "#25364a"); stroke(borders, "#3b5069", 0.6); }
  if (!moving) {
    for (const c of countries) {
      const picked = c.properties.name === state.country;
      if (!picked && c !== hover) continue;
      fill(c, picked ? "#3a6688" : "#31485f");
      stroke(c, picked ? "#5ec8ff" : "#4d6785", picked ? 1.2 : 0.8);
    }
  }
  stroke({ type: "Sphere" }, "#35495f", 1);

  dots = [];
  const facing = (lonlat) => state.view === "2d" || d3.geoDistance(lonlat, center) < Math.PI / 2;
  const seen = new Map();
  for (const item of shown()) {
    if (item.lon == null || !facing([item.lon, item.lat])) continue;
    let [x, y] = proj([item.lon, item.lat]);
    // Entries in the same city are fanned out so each stays clickable.
    const n = seen.get(item.city) || 0;
    seen.set(item.city, n + 1);
    x += n * 7;
    if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue;
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, 2 * Math.PI);
    ctx.fillStyle = LAYERS[item.type].color + "d9";
    ctx.fill();
    dots.push({ x, y, r: 4.5, item });
  }
  const sel = state.selected && dots.find((d) => d.item === state.selected);
  if (sel) {
    ctx.beginPath();
    ctx.arc(sel.x, sel.y, sel.r + 4, 0, 2 * Math.PI);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

const redraw = () => { if (!frame) frame = requestAnimationFrame(draw); };

// Draw a lighter outline during drag and zoom, then the detailed one once still.
function interact() {
  movingUntil = performance.now() + 180;
  clearTimeout(settle);
  settle = setTimeout(redraw, 220);
  redraw();
}

// ---------- interaction ----------

function move(dx, dy) {
  const k = 180 / (Math.PI * projection().scale());
  const lon = ((center[0] - dx * k + 540) % 360) - 180;
  const lat = Math.max(-85, Math.min(85, center[1] + dy * k));
  center = [lon, lat];
  interact();
}

function setZoom(z) { zoom = Math.max(0.7, Math.min(30, z)); interact(); }

const pointers = new Map();
let pinch = 0, travelled = 0;
const local = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
function countryAt([x, y]) {
  const proj = projection();
  // Outside the 3D globe there is no country; invert would still return a point.
  if (state.view === "3d" && Math.hypot(x - proj.translate()[0], y - proj.translate()[1]) > proj.scale()) return null;
  const lonlat = proj.invert([x, y]);
  if (!lonlat || Math.abs(lonlat[0]) > 180) return null;
  return countries.find((c) => d3.geoContains(c, lonlat)) || null;
}

// Keeps the region toggles and the country label in step with the filter.
function syncFilter() {
  for (const b of document.querySelectorAll("[data-region]")) {
    b.setAttribute("aria-pressed", !state.country && b.dataset.region === state.region);
  }
  glide(document.querySelector("[data-region]").parentElement, true);
  $("picked").hidden = !state.country;
  $("picked").textContent = state.country ? state.country + "  ✕" : "";
  $("picked").setAttribute("aria-label", state.country ? "Clear country: " + state.country : "");
}

function selectCountry(name) {
  state.country = name;
  state.region = "all"; // what the toggles return to, and what reset shows
  state.selected = null;
  syncFilter(); renderLayers(); renderFeed(); redraw();
}

const hit = ([x, y]) => {
  for (let i = dots.length - 1; i >= 0; i--) {
    if (Math.hypot(dots[i].x - x, dots[i].y - y) <= Math.max(8, dots[i].r + 2)) return dots[i];
  }
  return null;
};

canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, local(e));
  travelled = 0;
  pinch = 0;
});
canvas.addEventListener("pointermove", (e) => {
  const now = local(e);
  const before = pointers.get(e.pointerId);
  if (!before) {
    const dot = hit(now);
    const under = dot ? null : countryAt(now);
    if (under !== hover) { hover = under; redraw(); }
    canvas.style.cursor = dot || under ? "pointer" : "";
    if (under) {
      const n = state.items.filter((i) => LAYERS[i.type].on && inSearch(i) && i.country === under.properties.name).length;
      return showTip(`${under.properties.name}: ${n} ${n === 1 ? "entry" : "entries"}`, now);
    }
    return showTip(dot && dot.item.name, now);
  }
  pointers.set(e.pointerId, now);
  tip.hidden = true;
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch) setZoom(zoom * d / pinch);
    pinch = d;
    travelled += 10;
  } else {
    travelled += Math.abs(now[0] - before[0]) + Math.abs(now[1] - before[1]);
    move(now[0] - before[0], now[1] - before[1]);
  }
});
function release(e) {
  const had = pointers.delete(e.pointerId);
  pinch = 0;
  if (!had || e.type === "pointercancel" || travelled > 6) return;
  const found = hit(local(e));
  if (!found) {
    const country = countryAt(local(e));
    if (country) return selectCountry(country.properties.name);
  }
  showTip(found && found.item.name, local(e));
  // Clicking a marker only highlights it; a country filter is applied only by clicking the country itself.
  state.selected = found ? found.item : null;
  if (found) { state.tab = found.item.type === "conference" ? "conferences" : found.item.type === "lab" ? "labs" : "programmes"; renderFeed(); }
  redraw();
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("pointerleave", () => { tip.hidden = true; if (hover) { hover = null; redraw(); } });
canvas.addEventListener("wheel", (e) => { e.preventDefault(); setZoom(zoom * Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
canvas.addEventListener("keydown", (e) => {
  const step = 40;
  const actions = {
    ArrowLeft: () => move(step, 0), ArrowRight: () => move(-step, 0),
    ArrowUp: () => move(0, step), ArrowDown: () => move(0, -step),
    "+": () => setZoom(zoom * 1.3), "=": () => setZoom(zoom * 1.3), "-": () => setZoom(zoom / 1.3),
  };
  if (actions[e.key]) { e.preventDefault(); actions[e.key](); }
});

function showTip(text, [x, y]) {
  if (!text) { tip.hidden = true; return; }
  tip.textContent = text;
  tip.hidden = false;
  tip.style.left = Math.max(0, Math.min(x + 12, width - tip.offsetWidth - 4)) + "px";
  tip.style.top = Math.max(0, Math.min(y + 12, height - tip.offsetHeight - 4)) + "px";
}

// ---------- panels ----------

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

// A country picked on the map takes the place of the region filter.
const inScope = (i) => state.country ? i.country === state.country : inRegion(i, state.region);
const SCOPES = { calls: ["programme", "position"], labs: ["lab"], conferences: ["conference"] };
// Search: every word must appear in the name, city, country or note, within the chosen kind.
function inSearch(i) {
  const words = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  if (state.scope !== "all" && !SCOPES[state.scope].includes(i.type)) return false;
  const text = [i.name, i.city, i.country, i.note].join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
}
const visible = (i) => inScope(i) && inSearch(i);
const shown = () => state.items.filter((i) => LAYERS[i.type].on && visible(i));

const day = (date, monthOnly) => new Date(date + "T00:00:00Z").toLocaleDateString("en-GB",
  { day: monthOnly ? undefined : "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function renderLayers() {
  $("layers").replaceChildren(...Object.entries(LAYERS).map(([key, layer]) => {
    const label = el("label", null, { class: "layer" });
    const input = el("input", null, { type: "checkbox", id: "layer-" + key });
    input.checked = layer.on;
    input.addEventListener("change", () => { layer.on = input.checked; renderFeed(); redraw(); });
    const dot = el("span", null, { class: "dot" });
    dot.style.background = layer.color;
    const count = state.items.filter((i) => i.type === key && visible(i)).length;
    label.append(input, dot, el("span", layer.label), el("span", String(count), { class: "n" }));
    return label;
  }));
}

function feedRows() {
  const items = shown().sort((a, b) => REGION_ORDER[a.region] - REGION_ORDER[b.region]);
  if (state.tab === "deadlines") return upcoming(items, Date.now());
  const types = { programmes: ["programme", "position"], labs: ["lab"], conferences: ["conference"] }[state.tab];
  const rank = { open: 0, unknown: 1, closed: 2 };
  return items.filter((i) => types.includes(i.type))
    .sort((a, b) => REGION_ORDER[a.region] - REGION_ORDER[b.region] || rank[statusOf(a, Date.now())] - rank[statusOf(b, Date.now())]
      || (a.deadline || "9999").localeCompare(b.deadline || "9999"))
    .map((item) => ({ item }));
}

const STATUS_TEXT = { open: "open", closed: "closed", unknown: "not stated" };

function renderFeed() {
  for (const b of document.querySelectorAll("[data-tab]")) b.setAttribute("aria-pressed", b.dataset.tab === state.tab);
  let selectedNode = null;
  const nodes = feedRows().map(({ item, date, what }) => {
    const li = el("li");
    li.append(el("a", item.name, { href: item.source, target: "_blank", rel: "noopener noreferrer" }));
    if (date) li.append(el("p", `${what}: ${day(date, item.month_only)}`));
    else {
      if (item.start) li.append(el("p", `${day(item.start)} to ${day(item.end)}`));
      if (item.deadline) li.append(el("p", `${item.deadline_label}: ${day(item.deadline)}`));
      li.append(el("p", item.note));
    }
    const status = statusOf(item, Date.now());
    const meta = el("div", null, { class: "meta" });
    const label = item.type === "conference" ? "submissions " + STATUS_TEXT[status] : STATUS_TEXT[status];
    meta.append(el("span", label, { class: "badge " + status }), el("span", item.city),
      el("span", `checked ${day(item.checked)}, ${item.via === "page" ? "Official" : "Unconfirmed"}`));
    if (item.lon != null) {
      const button = el("button", "Show", { "aria-label": "Show on map: " + item.name });
      button.addEventListener("click", () => {
        state.selected = item;
        center = [item.lon, item.lat];
        zoom = Math.max(zoom, 6);
        renderFeed();
        redraw();
      });
      meta.append(button);
    }
    li.append(meta);
    if (item === state.selected) { li.className = "sel"; selectedNode = li; }
    return li;
  });
  if (!nodes.length) nodes.push(el("li", state.query.trim() ? `No matches for "${state.query.trim()}".` : state.country ? `Nothing in this list for ${state.country}.` : "Nothing to show for this selection."));
  $("feed").replaceChildren(...nodes);
  selectedNode?.scrollIntoView({ block: "nearest" });
}

// ---------- start ----------

function goHome() {
  ({ zoom } = HOME[state.region]);
  center = [...HOME[state.region].center];
  if (state.view === "3d") zoom = Math.max(1, zoom / 2);
  state.selected = null;
  renderLayers(); renderFeed(); redraw();
}
for (const [attr, key] of [["region", "region"], ["view", "view"]]) {
  for (const b of document.querySelectorAll(`[data-${attr}]`)) {
    b.addEventListener("click", () => {
      state[key] = b.dataset[attr];
      if (key === "region") { state.country = null; syncFilter(); }
      else {
        for (const o of document.querySelectorAll("[data-view]")) o.setAttribute("aria-pressed", o === b);
        glide(b.parentElement, true);
      }
      // Switching 2D/3D with a country picked only needs a redraw.
      if (key === "view" && state.country) { center = [...center]; zoom = Math.max(1, zoom); redraw(); } else goHome();
    });
  }
}

// ---------- search ----------

const searchBox = $("search"), qInput = $("q"), qScope = $("qscope");
const TAB_OF = { calls: "programmes", labs: "labs", conferences: "conferences" };

// After a change, show the list the matches are in.
function applySearch() {
  state.query = qInput.value;
  state.scope = qScope.value;
  if (state.query.trim()) {
    if (state.scope !== "all") state.tab = TAB_OF[state.scope];
    else if (state.tab !== "deadlines" && !feedRows().length) {
      const hold = state.tab;
      state.tab = Object.values(TAB_OF).find((t) => { state.tab = t; return feedRows().length; }) || hold;
    }
  }
  state.selected = state.selected && visible(state.selected) ? state.selected : null;
  renderLayers(); renderFeed(); redraw();
}

// The round button sits in the header, over the "All" button; opened, the bar spans the region buttons and grows to the left.
function placeSearch() {
  const hr = searchBox.parentElement.getBoundingClientRect();
  const seg = document.querySelector("[data-region]").parentElement.getBoundingClientRect();
  const all = document.querySelector('[data-region="all"]').getBoundingClientRect();
  const title = document.querySelector("h1").getBoundingClientRect();
  const set = (k, v) => searchBox.style.setProperty(k, v + "px");
  set("--cl", all.left + all.width / 2 - hr.left - 17);
  // Never cover the PhinD name when the bar opens on a narrow screen.
  const name = document.createRange(); name.selectNodeContents(document.querySelector("h1").firstChild);
  const left = Math.max(seg.left, name.getBoundingClientRect().right + 10);
  set("--ol", left - hr.left);
  set("--ow", seg.right - left);
  set("--top", title.top - hr.top + 11.5 - 17);
  searchBox.classList.add("placed");
}
function openSearch() {
  placeSearch();
  searchBox.classList.add("open");
  $("sbtn").setAttribute("aria-expanded", "true");
  qInput.tabIndex = qScope.tabIndex = 0;
  setTimeout(() => qInput.focus({ preventScroll: true }), calm.matches ? 0 : 120);
}
function closeSearch(clear) {
  if (clear && (qInput.value || qScope.value !== "all")) { qInput.value = ""; applySearch(); }
  searchBox.classList.remove("open");
  $("sbtn").setAttribute("aria-expanded", "false");
  qInput.tabIndex = qScope.tabIndex = -1;
}
$("sbtn").addEventListener("click", () => searchBox.classList.contains("open") ? closeSearch(true) : openSearch());
qInput.addEventListener("input", applySearch);
qScope.addEventListener("change", applySearch);
searchBox.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeSearch(true); $("sbtn").focus(); } });
// Leaving the bar with nothing typed folds it back into the round button.
window.addEventListener("resize", placeSearch);
new ResizeObserver(placeSearch).observe(document.querySelector("header"));
document.fonts.ready.then(placeSearch);
placeSearch();
requestAnimationFrame(() => requestAnimationFrame(() => searchBox.classList.add("ready")));
searchBox.addEventListener("focusout", (e) => {
  if (!searchBox.contains(e.relatedTarget) && !qInput.value.trim()) closeSearch(false);
});

// "Tap pill glide": the edge facing the target runs ahead, the other one follows, so the
// pill stretches, overshoots a little and settles. Progress of each edge per 1/30 s.
const LEAD  = [0, .1, .31, .54, .75, .92, 1.03, 1.08, 1.09, 1.1, 1.09, 1.08, 1.06, 1.03, 1.01, 1, .99, .99, .99, 1, 1, 1, 1, 1, 1, 1, 1];
const TRAIL = [0, .06, .15, .3, .43, .57, .7, .81, .86, .91, .97, 1.03, 1.05, 1.07, 1.08, 1.08, 1.07, 1.06, 1.055, 1.05, 1.04, 1.03, 1.02, 1.01, 1.005, 1, 1];
const MAX_OVERSHOOT = 10; // px, so a long jump does not fly out of the track
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

function glide(seg, animate) {
  const on = seg.querySelector('[aria-pressed="true"]');
  const pill = seg.querySelector(".pill");
  const hidden = pill.style.opacity === "0";
  pill.style.opacity = on ? "1" : "0";
  if (!on) return pill.getAnimations().forEach((a) => a.cancel());
  // Read the position before cancelling, so a tap during a glide continues from there.
  const from = { l: pill.offsetLeft, r: pill.offsetLeft + pill.offsetWidth };
  const to = { l: on.offsetLeft, r: on.offsetLeft + on.offsetWidth };
  pill.getAnimations().forEach((a) => a.cancel());
  pill.style.left = to.l + "px";
  pill.style.width = on.offsetWidth + "px";
  if (!animate || hidden || calm.matches) return;
  const right = to.l + to.r > from.l + from.r;
  const edge = (a, b, p) => p <= 1 ? a + (b - a) * p : b + Math.sign(b - a) * Math.min(Math.abs(b - a) * (p - 1), MAX_OVERSHOOT);
  const frames = LEAD.map((lead, i) => {
    const l = edge(from.l, to.l, right ? TRAIL[i] : lead);
    const r = edge(from.r, to.r, right ? lead : TRAIL[i]);
    return { left: l + "px", width: r - l + "px" };
  });
  pill.animate(frames, { duration: (LEAD.length - 1) * 1000 / 30, easing: "linear" });
}
for (const seg of document.querySelectorAll(".seg")) new ResizeObserver(() => glide(seg, false)).observe(seg);
for (const b of document.querySelectorAll("[data-tab]")) {
  b.addEventListener("click", () => { state.tab = b.dataset.tab; renderFeed(); });
}
$("picked").addEventListener("click", () => { state.country = null; syncFilter(); goHome(); });
$("zin").addEventListener("click", () => setZoom(zoom * 1.4));
$("zout").addEventListener("click", () => setZoom(zoom / 1.4));
$("reset").addEventListener("click", goHome);

async function getJSON(url) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.json();
}

new ResizeObserver(([entry]) => {
  const ratio = window.devicePixelRatio || 1;
  width = entry.contentRect.width;
  height = entry.contentRect.height;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  redraw();
}).observe($("mapwrap"));

getJSON("vendor/countries-110m.json").then((t) => { coarse = topojson.merge(t, t.objects.countries.geometries); }).catch(() => {});

getJSON("vendor/countries-50m.json").then((topology) => {
  const shapes = topology.objects.countries;
  land = topojson.merge(topology, shapes.geometries);
  borders = topojson.mesh(topology, shapes, (a, b) => a !== b);
  countries = topojson.feature(topology, shapes).features;
  redraw();
}).catch(() => { $("status").textContent = "The map outline could not be loaded."; });

getJSON("data/entries.json").then((items) => {
  state.items = items;
  const latest = items.map((i) => i.checked).sort().pop();
  $("status").textContent = `${items.length} entries · last checked ${day(latest)}`;
  renderLayers(); renderFeed(); redraw();
}).catch(() => { $("status").textContent = "The entries could not be loaded."; });
