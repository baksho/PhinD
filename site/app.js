"use strict";

const LAYERS = {
  programme:  { label: "Doctoral Programs", color: "#5ec8ff", on: true },
  position:   { label: "University Positions", color: "#6fdc8c", on: true },
  lab:        { label: "Research Labs", color: "#c68cff", on: true },
  conference: { label: "Conferences", color: "#ffb454", on: true },
};
const HOME = { europe: { center: [8, 50], zoom: 4.2 }, mena: { center: [42, 29], zoom: 3.6 }, na: { center: [-96, 44], zoom: 2.6 }, apac: { center: [120, 12], zoom: 2 }, all: { center: [0, 20], zoom: 1 } };
const GLOW_MAX = 12;
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
// Push each colour away from grey so it still reads as its own colour under the glow.
const vivid = (rgb) => { const m = (rgb[0] + rgb[1] + rgb[2]) / 3; return rgb.map((c) => Math.max(0, Math.min(255, Math.round(m + (c - m) * 1.4)))); };
const LIGHT = Object.fromEntries(Object.entries(LAYERS).map(([k, l]) => [k, vivid(rgbOf(l.color)).join(",")]));
// the bright centre of each light: the layer colour mixed toward white
const CORE = Object.fromEntries(Object.entries(LAYERS).map(([k, l]) => [k, `rgb(${vivid(rgbOf(l.color)).map((c) => Math.round(c + (255 - c) * .12)).join(",")})`]));
const spot = new Map(); // entry -> its place (the middle of nearby entries) and group
const CC = { Argentina: "AR", Australia: "AU", Austria: "AT", Bahrain: "BH", Brazil: "BR", Canada: "CA", Denmark: "DK", Estonia: "EE", Finland: "FI", France: "FR", Germany: "DE", Greece: "GR", "Hong Kong": "HK", Iceland: "IS", Ireland: "IE", Israel: "IL", Italy: "IT", Japan: "JP", Macao: "MO", Netherlands: "NL", "New Zealand": "NZ", Portugal: "PT", Qatar: "QA", "Saudi Arabia": "SA", Singapore: "SG", "South Africa": "ZA", "South Korea": "KR", Sweden: "SE", Switzerland: "CH", Tunisia: "TN", Turkey: "TR", "United Arab Emirates": "AE", "United Kingdom": "GB", "United States of America": "US", Vietnam: "VN", Zambia: "ZM" };
const REGION_ORDER = { de: 0, eu: 1, mena: 2, na: 3, apac: 4, other: 5 };

const state = { region: "all", country: null, query: "", scope: "all", view: "3d", sats: true, status: "all", source: "all", tab: "programmes", items: [], selected: null, sortKey: "default", sortDesc: false };
const canvas = document.getElementById("map");
const ctx = canvas.getContext("2d");
const tip = document.getElementById("tip");
const $ = (id) => document.getElementById(id);

let width = 0, height = 0, zoom = 1, center = [...HOME.all.center], frame = 0;
let land = null, borders = null, coarse = null, coarseBorders = null, dots = [];
let countries = [], hover = null; // country shapes, and the one under the pointer
let movingUntil = 0, settle = 0;
// Motion: the globe turns slowly when left alone, and every light sends out ripples.
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
const motion = { spin: !REDUCED, ripples: !REDUCED, t: 0, last: 0, idleAt: 0, hovering: false };
const SPIN_DEG_PER_S = 3.2, RIPPLE_S = 3.6;
const phaseOf = (() => { const m = new Map(); return (id) => { let v = m.get(id); if (v == null) { let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 9973; v = (h % 997) / 997; m.set(id, v); } return v; }; })();

const projection = () => {
  if (state.view === "3d") {
    const top = $("mapctl").offsetHeight + 8; // keep the globe clear of the toggles
    // The globe leaves room all round for the satellite orbits that float above it.
    return d3.geoOrthographic().scale((Math.min(width, height - top) / 2 - 26) / (1 + (state.sats ? ORBIT_ROOM : 0)) * zoom)
      .rotate([-center[0], -center[1]]).translate([width / 2, (height + top) / 2 - 10]).clipAngle(90);
  }
  const base = d3.geoNaturalEarth1().fitExtent([[8, 8], [width - 8, height - 8]], { type: "Sphere" });
  const scale = base.scale() * zoom;
  // Longitude is a rotation so the flat map wraps; latitude is a vertical pan.
  const p = d3.geoNaturalEarth1().scale(scale).rotate([-center[0], 0]).translate([width / 2, height / 2]);
  const y = p([center[0], center[1]])[1];
  return p.translate([width / 2, height - y]);
};

// ---------- day and night ----------
// Same as in the world-monitor map: one disc around the point opposite the sun, darkened evenly with a hard edge.
// Low-precision solar position, good to about 1 degree.
function antisolar(date) {
  const day = date.getTime() / 86400000 + 2440587.5 - 2451545, rad = Math.PI / 180;
  const gm = (357.529 + 0.98560028 * day) * rad, q = 280.459 + 0.98564736 * day;
  const l = (q + 1.915 * Math.sin(gm) + 0.02 * Math.sin(2 * gm)) * rad, e = 23.439 * rad;
  const dec = Math.asin(Math.sin(e) * Math.sin(l)) / rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) / rad;
  const gmst = (280.46061837 + 360.98564736629 * day) % 360;
  const sunLon = ((ra - gmst) % 360 + 540) % 360 - 180;
  return [((sunLon + 360) % 360) - 180, -dec];
}
function drawNight(g, path) {
  g.beginPath(); path(d3.geoCircle().center(antisolar(new Date())).radius(90)());
  g.fillStyle = "rgba(0,0,0,.35)"; g.fill();
}

let baseCv = null, baseKey = "";
function drawBase(g, proj, turning) {
  const path = d3.geoPath(proj, g);
  const fill = (shape, color) => { g.beginPath(); path(shape); g.fillStyle = color; g.fill(); };
  const stroke = (shape, color, w) => { g.beginPath(); path(shape); g.strokeStyle = color; g.lineWidth = w; g.stroke(); };

  const globe3d = state.view === "3d", R = proj.scale(), [gcx, gcy] = proj.translate();
  if (globe3d) {
    // A few faint stars in the sky behind the globe.
    let seed = 12345;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 170; i++) {
      const sx = rnd() * width, sy = rnd() * height, sr = .3 + rnd() * .7, sa = .12 + rnd() * .45;
      g.fillStyle = `rgba(200,225,255,${sa})`;
      g.beginPath(); g.arc(sx, sy, sr, 0, 2 * Math.PI); g.fill();
    }
  }
  if (globe3d) {
    // Atmosphere: a soft halo just outside the edge, drawn first so the globe sits in front of it.
    const w = Math.min(R * .12, 26), halo = g.createRadialGradient(gcx, gcy, R, gcx, gcy, R + w);
    halo.addColorStop(0, "rgba(94,200,255,.55)");
    halo.addColorStop(.3, "rgba(56,150,255,.2)");
    halo.addColorStop(1, "rgba(56,150,255,0)");
    g.fillStyle = halo;
    g.beginPath(); g.arc(gcx, gcy, R + w, 0, 2 * Math.PI); g.fill();
  }
  fill({ type: "Sphere" }, "#0f1a27");
  stroke(d3.geoGraticule10(), "#1a2838", 0.5);
  const moving = (performance.now() < movingUntil || turning) && coarse;
  if (moving) { fill(coarse, "#25364a"); if (coarseBorders) stroke(coarseBorders, "#3b5069", 0.6); }
  else if (land) { fill(land, "#25364a"); stroke(borders, "#3b5069", 0.6); }
  if (!moving) {
    for (const c of countries) {
      const picked = c.properties.name === state.country;
      if (!picked && c !== hover) continue;
      fill(c, picked ? "#3a6688" : "#31485f");
      stroke(c, picked ? "#5ec8ff" : "#4d6785", picked ? 1.2 : 0.8);
    }
  }
  drawNight(g, path);
  if (globe3d) {
    // Light grazing the limb, and a bright rim with a glow.
    const rim = g.createRadialGradient(gcx, gcy, R * .78, gcx, gcy, R);
    rim.addColorStop(0, "rgba(94,200,255,0)");
    rim.addColorStop(1, "rgba(94,200,255,.2)");
    g.fillStyle = rim;
    g.beginPath(); g.arc(gcx, gcy, R, 0, 2 * Math.PI); g.fill();
    g.save();
    g.shadowColor = "rgba(94,200,255,.9)"; g.shadowBlur = 14;
    g.strokeStyle = "rgba(150,220,255,.85)"; g.lineWidth = 1.4;
    g.beginPath(); g.arc(gcx, gcy, R, 0, 2 * Math.PI); g.stroke();
    g.restore();
  } else stroke({ type: "Sphere" }, "#35495f", 1);

}

function draw() {
  frame = 0;
  if (!width || !height) return;
  const proj = projection();
  const ratio = window.devicePixelRatio || 1;
  const turning = spinning();
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  // The sky, globe, land and rim change only when the view does, so they are drawn once and reused
  // while only the lights and their ripples move. While the globe turns they are redrawn each frame, from the light outline.
  const key = [state.view, center[0], center[1], zoom, width, height, ratio, state.country, hover && hover.properties.name, !!land, turning, performance.now() < movingUntil, Math.floor(Date.now() / 60000)].join("|");
  if (key !== baseKey || !baseCv) {
    if (!baseCv) baseCv = document.createElement("canvas");
    if (baseCv.width !== canvas.width || baseCv.height !== canvas.height) { baseCv.width = canvas.width; baseCv.height = canvas.height; }
    const g = baseCv.getContext("2d");
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, height);
    drawBase(g, proj, turning);
    baseKey = key;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(baseCv, 0, 0);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

  dots = [];
  const facing = (lonlat) => state.view === "2d" || d3.geoDistance(lonlat, center) < Math.PI / 2;
  const seen = new Map();
  const lit = [];
  for (const item of shown()) {
    const s = spot.get(item);
    if (!s || !facing([s.lon, s.lat])) continue;
    let [x, y] = proj([s.lon, s.lat]);
    // Entries at one place are spread round it in a spiral, so they never form a line.
    const n = seen.get(s.g) || 0;
    seen.set(s.g, n + 1);
    if (n) { const a = n * 2.39996, r = 8.5 * Math.sqrt(n); x += r * Math.cos(a); y += r * Math.sin(a); }
    if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue;
    lit.push([x, y, item.type, item.id]);
    dots.push({ x, y, r: 4.5, item });
  }
  // Night-time city lights: a soft glow that adds up where lights overlap, with a bright core.
  // Zoomed out the lights are small and faint, so each one can still be told apart; zooming in lets them bloom.
  const bloom = Math.max(0, Math.min(1, (zoom - 1) / 3)), GLOW_R = 9 + (GLOW_MAX - 9) * bloom, strength = .85 + .15 * bloom;
  ctx.globalCompositeOperation = "lighter";
  for (const [x, y, type] of lit) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, GLOW_R);
    g.addColorStop(0, `rgba(${LIGHT[type]},${.62 * strength})`);
    g.addColorStop(.35, `rgba(${LIGHT[type]},${.2 * strength})`);
    g.addColorStop(1, `rgba(${LIGHT[type]},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - GLOW_R, y - GLOW_R, GLOW_R * 2, GLOW_R * 2);
  }
  if (motion.ripples) {
    // Two rings per light, each starting at its own moment, spreading and fading.
    ctx.lineWidth = 1;
    const reach = 11 + 12 * bloom;
    for (const [x, y, type, id] of lit) {
      const base = motion.t / 1000 / RIPPLE_S + phaseOf(id);
      for (let k = 0; k < 2; k++) {
        const ph = (base + k / 2) % 1, e = 1 - Math.pow(1 - ph, 2);
        ctx.strokeStyle = `rgba(${LIGHT[type]},${.55 * (1 - ph) * (1 - ph) * strength})`;
        ctx.beginPath(); ctx.arc(x, y, 2.5 + reach * e, 0, 2 * Math.PI); ctx.stroke();
      }
    }
  }
  ctx.globalCompositeOperation = "source-over";
  for (const [x, y, type, id] of lit) {
    const pulse = motion.ripples ? 1 + .14 * Math.sin(motion.t / 1000 * 2 * Math.PI / RIPPLE_S * 2 + phaseOf(id) * 6.283) : 1;
    ctx.beginPath();
    ctx.arc(x, y, 2.3 * pulse, 0, 2 * Math.PI);
    ctx.fillStyle = CORE[type];
    ctx.fill();
  }
  if (state.view === "3d" && motion.ripples && state.sats) drawSatellites(proj);
  const sel = state.selected && dots.find((d) => d.item === state.selected);
  if (sel) {
    ctx.beginPath();
    ctx.arc(sel.x, sel.y, sel.r + 4, 0, 2 * Math.PI);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

// ---------- satellites ----------
// Schematic, not a live track. Each orbit has the real inclination and a period worked out from a real height
// (Kepler's third law), and the node turns the way the real ones do, but every start position is arbitrary, and
// the heights drawn are exaggerated so that every orbit floats clear of the globe. It shows what these orbits
// look like, not where any satellite is.
const RAD = Math.PI / 180, MU = 398600.4418, RE_KM = 6371;
const ORBIT_ROOM = .18; // the globe is drawn smaller by this much, so the low orbits fit in the view
const ring = (nodes, per, shift = 0) => nodes.map((n, i) => ({ node: n * RAD, u0: (i * shift) * RAD, n: per }));
const SATS = [
  { label: "ISS", kind: "iss", alt: 420, inc: 51.64, h: .14, rgb: "190,230,255", planes: [{ node: 40 * RAD, u0: 0, n: 1 }] },
  { label: "Tiangong", kind: "tiangong", alt: 390, inc: 41.5, h: .10, rgb: "255,214,150", planes: [{ node: 200 * RAD, u0: 1.1, n: 1 }] },
  { label: "Hubble", kind: "hubble", alt: 535, inc: 28.47, h: .16, rgb: "190,255,210", planes: [{ node: 290 * RAD, u0: 3, n: 1 }] },
  { label: "Sun-synchronous", kind: "sat", alt: 700, inc: "sso", h: .18, rgb: "255,190,205", planes: [{ node: 120 * RAD, u0: 2.2, n: 1 }] },
  { label: "Starlink-type", kind: "dot", alt: 550, inc: 53, h: .12, rgb: "205,215,255", planes: ring([20, 110, 200, 290], 6, 40), faint: true, line: .2 },
  { label: "GPS-type", kind: "sat", alt: 20200, inc: 55, h: .3, rgb: "255,235,160", planes: ring([0, 60, 120, 180, 240, 300], 4, 25), faint: true, line: .13 },
  { label: "Geostationary belt", kind: "dot", alt: 35786, inc: 0, h: .4, rgb: "230,190,255", planes: [{ node: 0, u0: .4, n: 14 }], faint: true, line: .3 },
];
for (const sat of SATS) {
  const a = RE_KM + sat.alt;
  sat.period = 2 * Math.PI * Math.sqrt(a ** 3 / MU); // seconds
  // A sun-synchronous orbit leans just far enough past the poles that its node follows the sun.
  if (sat.inc === "sso") { sat.incRad = Math.acos(-((a / 12352) ** 3.5)); sat.drift = .9856 * RAD / 86400; }
  else { sat.incRad = sat.inc * RAD; sat.drift = -9.964 * RAD / 86400 * (6378 / a) ** 3.5 * Math.cos(sat.incRad); }
}
const SAT_EPOCH = Date.UTC(2026, 11, 19);
function orbitFn(sat, plane, ms) {
  const s = (ms - SAT_EPOCH) / 1000;
  const node = plane.node + sat.drift * s;
  const gmst = (280.46061837 + 360.98564736629 * (ms / 86400000 + 2440587.5 - 2451545)) * RAD;
  const inc = sat.incRad, ci = Math.cos(inc), si = Math.sin(inc);
  const at = (u) => [node + Math.atan2(ci * Math.sin(u), Math.cos(u)) - gmst, Math.asin(si * Math.sin(u))];
  return { at, u: plane.u0 + 2 * Math.PI * s / sat.period };
}
function drawSprite(kind, ang, rgb) {
  ctx.rotate(ang);
  if (kind === "iss") {            // a body along the direction of travel, a truss across it, two pairs of solar wings
    ctx.fillStyle = "#e8eef5"; ctx.fillRect(-5, -1.2, 10, 2.4);
    ctx.fillStyle = "#b8c4d2"; ctx.fillRect(-1.2, -8, 2.4, 16);
    ctx.fillStyle = "#4a90d9"; ctx.strokeStyle = "#cfe3f7"; ctx.lineWidth = .4;
    for (const sx of [-3.4, 2.2]) for (const sy of [-1, 1]) {
      const y0 = sy > 0 ? 2.2 : -8;
      ctx.fillRect(sx, y0, 1.2, 5.8); ctx.strokeRect(sx, y0, 1.2, 5.8);
    }
  } else if (kind === "tiangong") { // a T of modules with large gold wings
    ctx.fillStyle = "#f2e6d0"; ctx.fillRect(-5, -1.1, 10, 2.2); ctx.fillRect(-1, -3, 2, 6);
    ctx.fillStyle = "#d9a441"; ctx.strokeStyle = "#ffe2a8"; ctx.lineWidth = .4;
    for (const sx of [-4.6, 3.2]) for (const sy of [-1, 1]) {
      const y0 = sy > 0 ? 1.4 : -7.4;
      ctx.fillRect(sx, y0, 1.4, 6); ctx.strokeRect(sx, y0, 1.4, 6);
    }
  } else if (kind === "hubble") {  // a tube with two wings
    ctx.fillStyle = "#cfd8e2"; ctx.fillRect(-4.5, -1.8, 9, 3.6);
    ctx.fillStyle = "#58606a"; ctx.fillRect(3.4, -1.8, 1.1, 3.6);
    ctx.fillStyle = "#4a90d9"; ctx.strokeStyle = "#cfe3f7"; ctx.lineWidth = .4;
    for (const sy of [-1, 1]) { const y0 = sy > 0 ? 1.8 : -6.4; ctx.fillRect(-2, y0, 1.8, 4.6); ctx.strokeRect(-2, y0, 1.8, 4.6); }
  } else if (kind === "sat") {     // a box with two panels
    ctx.fillStyle = "#d5dbe3"; ctx.fillRect(-1.6, -1.6, 3.2, 3.2);
    ctx.fillStyle = "#4a90d9";
    ctx.fillRect(-1, -6, 2, 4); ctx.fillRect(-1, 2, 2, 4);
  } else {                          // a speck with a panel
    ctx.fillStyle = `rgb(${rgb})`; ctx.fillRect(-1.1, -.7, 2.2, 1.4);
    ctx.fillStyle = "rgba(120,170,255,.9)"; ctx.fillRect(-.4, -2.6, .8, 5.2);
  }
}
const SAT_SPRITE_SCALE = { iss: 1, tiangong: .95, hubble: .95, sat: .8, dot: 1 };
function drawSatellites(proj) {
  const R = proj.scale(), [cx, cy] = proj.translate(), l0 = center[0] * RAD, p0 = center[1] * RAD;
  const sp0 = Math.sin(p0), cp0 = Math.cos(p0), ms = Date.now();
  const screen = (lon, lat, k) => {
    const dl = lon - l0, cl = Math.cos(lat), sl = Math.sin(lat);
    const x = cl * Math.sin(dl), y = cp0 * sl - sp0 * cl * Math.cos(dl), z = sp0 * sl + cp0 * cl * Math.cos(dl);
    // Hidden only while it is behind the globe's disc.
    return { x: cx + R * k * x, y: cy - R * k * y, front: z > 0, seen: z > 0 || Math.hypot(x, y) * k > 1 };
  };
  ctx.save();
  ctx.lineWidth = .8; ctx.lineCap = "round";
  const sprites = [];
  for (const sat of SATS) {
    const k = 1 + sat.h, a = sat.line ?? (sat.faint ? .22 : .5);
    sat.planes.forEach((plane, pi) => {
      const o = orbitFn(sat, plane, ms);
      const pts = [];
      for (let i = 0; i <= 160; i++) pts.push(screen(...o.at(i / 160 * 2 * Math.PI), k));
      // The part of an orbit in front of the globe is brighter than the part behind it.
      for (const front of [false, true]) {
        ctx.strokeStyle = `rgba(${sat.rgb},${front ? a : a * .4})`;
        ctx.beginPath();
        let pen = false;
        for (const s of pts) {
          if (!s.seen || s.front !== front) { pen = false; continue; }
          if (pen) ctx.lineTo(s.x, s.y); else { ctx.moveTo(s.x, s.y); pen = true; }
        }
        ctx.stroke();
      }
      for (let j = 0; j < plane.n; j++) {
        const u = o.u + j * 2 * Math.PI / plane.n;
        const p = screen(...o.at(u), k), q = screen(...o.at(u + .02), k);
        if (p.seen) sprites.push({ sat, p, ang: Math.atan2(q.y - p.y, q.x - p.x), name: pi === 0 && j === 0 });
      }
    });
  }
  ctx.font = "9px ui-monospace, Menlo, Consolas, monospace";
  for (const { sat, p, ang, name } of sprites) {
    const named = !sat.faint, r = named ? 16 : 8;
    const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    glow.addColorStop(0, `rgba(${sat.rgb},${named ? .35 : .3})`); glow.addColorStop(1, `rgba(${sat.rgb},0)`);
    ctx.fillStyle = glow; ctx.fillRect(p.x - r, p.y - r, 2 * r, 2 * r);
    ctx.save(); ctx.translate(p.x, p.y); ctx.scale(SAT_SPRITE_SCALE[sat.kind], SAT_SPRITE_SCALE[sat.kind]);
    drawSprite(sat.kind, ang, sat.rgb);
    ctx.restore();
    if (name) {
      // The label flips to the other side of the sprite near the right edge.
      const w = ctx.measureText(sat.label).width, flip = p.x + 11 + w > width - 6;
      ctx.fillStyle = `rgba(${sat.rgb},${named ? .85 : .6})`; ctx.fillText(sat.label, Math.max(6, flip ? p.x - 11 - w : p.x + 11), p.y - 9);
    }
  }
  ctx.restore();
}

const redraw = () => { if (!frame) frame = requestAnimationFrame(draw); };

// One steady loop: turns the globe when it is left alone and keeps the ripples going.
const spinning = () => motion.spin && state.view === "3d" && state.region === "all" && zoom <= 2.2 && !state.selected && !state.country
  && !motion.hovering && performance.now() > motion.idleAt && !pointers.size;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(now - (motion.last || now), 100);
  motion.last = now;
  if (document.hidden || !width) return;
  const turn = spinning();
  if (!turn && !motion.ripples) return;
  motion.t = now;
  if (turn) center = [((center[0] - SPIN_DEG_PER_S * dt / 1000 / Math.max(1, zoom) + 540) % 360) - 180, center[1]];
  // At rest only the ripples change, so 30 frames a second is plenty.
  if (turn || now - (loop.drawn || 0) > 32) { loop.drawn = now; if (!frame) draw(); }
}
requestAnimationFrame(loop);

// Draw a lighter outline during drag and zoom, then the detailed one once still.
function interact() {
  motion.idleAt = performance.now() + 2500;
  movingUntil = performance.now() + 180;
  clearTimeout(settle);
  settle = setTimeout(redraw, 220);
  redraw();
}

// ---------- interaction ----------

function shift(dx, dy) {
  const k = 180 / (Math.PI * projection().scale());
  const lon = ((center[0] - dx * k + 540) % 360) - 180;
  const lat = Math.max(-85, Math.min(85, center[1] + dy * k));
  center = [lon, lat];
}
function move(dx, dy) { shift(dx, dy); interact(); }

// Zoom about a screen point: the place under the cursor stays under it while the globe turns.
// With no point, or a point off the globe, it zooms about the middle of the view.
function setZoom(z, at) {
  const next = Math.max(0.7, Math.min(30, z));
  let anchor = null;
  if (at && next !== zoom) {
    const g = projection().invert(at);
    const back = g && isFinite(g[0]) && isFinite(g[1]) ? projection()(g) : null;
    if (back && Math.hypot(back[0] - at[0], back[1] - at[1]) < 1.5) anchor = g;
  }
  zoom = next;
  if (anchor) {
    // Solve for the view centre that puts the anchor back under the cursor (Newton, numerical Jacobian).
    const at0 = () => { const p = projection()(anchor); return p && isFinite(p[0]) && isFinite(p[1]) ? p : null; };
    for (let i = 0; i < 12; i++) {
      const p = at0();
      if (!p) break;
      const rx = at[0] - p[0], ry = at[1] - p[1];
      if (Math.hypot(rx, ry) < 0.05) break;
      const keep = center, h = 0.05;
      center = [keep[0] + h, keep[1]]; const pa = at0();
      center = [keep[0], keep[1] + h]; const pb = at0();
      center = keep;
      if (!pa || !pb) break;
      const a11 = (pa[0] - p[0]) / h, a21 = (pa[1] - p[1]) / h, a12 = (pb[0] - p[0]) / h, a22 = (pb[1] - p[1]) / h;
      const det = a11 * a22 - a12 * a21;
      if (Math.abs(det) < 1e-9) break;
      const dl = (rx * a22 - ry * a12) / det, dp = (a11 * ry - a21 * rx) / det;
      center = [((keep[0] + dl + 540) % 360) - 180, Math.max(-85, Math.min(85, keep[1] + dp))];
    }
  }
  interact();
}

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
  syncFilters();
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
  hideCard();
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
    motion.hovering = !!dot;
    if (dot) { tip.hidden = true; return showDotCard(dot); }
    hideCardSoon();
    if (under) {
      const n = state.items.filter((i) => LAYERS[i.type].on && inSearch(i) && i.country === under.properties.name).length;
      return showTip(`${under.properties.name}: ${n} ${n === 1 ? "entry" : "entries"}`, now);
    }
    return showTip(null, now);
  }
  pointers.set(e.pointerId, now);
  tip.hidden = true;
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch) setZoom(zoom * d / pinch, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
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
  if (found) showDotCard(found); else tip.hidden = true;
  // Clicking a marker only highlights it (in the list and the calendar); a country filter is applied only by clicking the country itself.
  if (found) state.tab = found.item.type === "conference" ? "conferences" : found.item.type === "lab" ? "labs" : found.item.type === "position" ? "positions" : "programmes";
  setSelected(found ? found.item : null, true);
  renderFeed();
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("pointerleave", () => { tip.hidden = true; hideCardSoon(); if (!dotcard.matches(":hover")) motion.hovering = false; if (hover) { hover = null; redraw(); } });
canvas.addEventListener("wheel", (e) => { e.preventDefault(); setZoom(zoom * Math.exp(-e.deltaY * 0.0015), local(e)); }, { passive: false });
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
const SCOPES = { calls: ["programme"], positions: ["position"], labs: ["lab"], conferences: ["conference"] };
// Search: every word must appear in the name, city, country or note, within the chosen kind.
function inSearch(i) {
  const words = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  if (state.scope !== "all" && !SCOPES[state.scope].includes(i.type)) return false;
  const text = [i.name, i.city, i.country, i.area, i.note].join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
}
const inFacets = (i) => (state.status === "all" || statusOf(i, Date.now()) === state.status) && (state.source === "all" || i.via === state.source);
const visible = (i) => inScope(i) && inSearch(i) && inFacets(i);
const shown = () => state.items.filter((i) => LAYERS[i.type].on && visible(i));

const day = (date, monthOnly) => new Date(date + "T00:00:00Z").toLocaleDateString("en-GB",
  { day: monthOnly ? undefined : "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dmy = (date) => { const [y, m, d] = date.split("-"); return `${d} ${MON[+m - 1]}, ${y}`; };
const tzText = (d) => (d.tz ? ` (${d.tz})` : "");

function renderLayers() {
  $("layers").replaceChildren(...Object.entries(LAYERS).map(([key, layer]) => {
    const label = el("label", null, { class: "layer" });
    const input = el("input", null, { type: "checkbox", id: "layer-" + key });
    input.checked = layer.on;
    input.addEventListener("change", () => { layer.on = input.checked; syncFilters(); renderFeed(); redraw(); });
    const dot = el("span", null, { class: "dot" });
    dot.style.background = layer.color;
    const count = state.items.filter((i) => i.type === key && visible(i)).length;
    label.append(input, dot, el("span", layer.label), el("span", String(count), { class: "n" }));
    return label;
  }));
  const all = Object.values(LAYERS).every((l) => l.on);
  $("allbtn").textContent = all ? "Deselect all" : "Select all";
  syncFilters();
  renderViz();
}
// The dropdowns in the left panel show the same state as the toggles, the layer boxes and the country on the map.
function syncFilters() {
  const country = $("f-country");
  const names = [...new Set(state.items.map((i) => i.country))].sort((a, b) => a.localeCompare(b, "en"));
  if (country.options.length !== names.length + 1) country.replaceChildren(el("option", "All countries", { value: "" }), ...names.map((n) => el("option", n, { value: n })));
  country.value = state.country || "";
  $("f-region").value = state.country ? "all" : state.region;
  const on = Object.entries(LAYERS).filter(([, l]) => l.on).map(([k]) => k);
  $("f-type").value = on.length === Object.keys(LAYERS).length ? "all" : on.length === 1 ? on[0] : "mixed";
  $("f-status").value = state.status; $("f-source").value = state.source;
  $("f-apply").classList.remove("dirty");
  for (const [id, off] of [["f-region", $("f-region").value === "all"], ["f-country", !state.country], ["f-type", $("f-type").value === "all"], ["f-status", state.status === "all"], ["f-source", state.source === "all"]]) $(id).classList.toggle("on", !off);
}
// The dropdowns only take effect when Apply is pressed; Reset clears every filter at once.
for (const id of ["f-region", "f-country", "f-type", "f-status", "f-source"]) $(id).addEventListener("change", () => $("f-apply").classList.add("dirty"));
function applyFilters() {
  const type = $("f-type").value, country = $("f-country").value, region = $("f-region").value;
  if (type !== "mixed") for (const [k, l] of Object.entries(LAYERS)) l.on = type === "all" || type === k;
  state.status = $("f-status").value; state.source = $("f-source").value;
  if (country) { if (country !== state.country) selectCountry(country); }
  else if (state.country || region !== state.region) document.querySelector(`[data-region="${region}"]`).click();
  state.selected = state.selected && visible(state.selected) ? state.selected : null;
  $("f-apply").classList.remove("dirty");
  renderLayers(); renderFeed(); redraw();
}
$("f-apply").addEventListener("click", applyFilters);
$("f-reset").addEventListener("click", () => {
  $("f-region").value = "all"; $("f-country").value = ""; $("f-type").value = "all"; $("f-status").value = "all"; $("f-source").value = "all";
  applyFilters();
});
$("f-sats").addEventListener("change", (e) => { state.sats = e.target.checked; redraw(); });
$("allbtn").addEventListener("click", () => {
  const on = !Object.values(LAYERS).every((l) => l.on);
  for (const l of Object.values(LAYERS)) l.on = on;
  renderLayers(); renderFeed(); redraw();
});

const nextDate = (item) => deadlinesOf(item).filter((d) => d.kind !== "extra" && !isPast(d.date, Date.now())).map((d) => d.date).sort()[0] || "9999";

// Name or start date, ascending or descending; ties fall back to the name. Entries without dates go last either way.
function confCompare(a, b) {
  const dir = state.sortDesc ? -1 : 1, byName = a.name.localeCompare(b.name, "en", { numeric: true });
  if (state.sortKey === "name") return dir * byName;
  if (!a.start !== !b.start) return a.start ? -1 : 1;
  return dir * (a.start || "").localeCompare(b.start || "") || byName;
}

// Sorting for the Deadlines and PhD Positions lists; rows without a date always come last.
const SORTS = {
  conferences: [["default", "Default"], ["name", "Name"], ["date", "Date"]],
  positions: [["default", "Default"], ["name", "Name"], ["date", "Deadline"], ["place", "Location"]],
  deadlines: [["default", "Default"], ["name", "Name"], ["date", "Date"], ["place", "Location"]],
};
function rowCompare(a, b) {
  const dir = state.sortDesc ? -1 : 1, byName = a.item.name.localeCompare(b.item.name, "en", { numeric: true });
  if (state.sortKey === "name") return dir * byName;
  if (state.sortKey === "place") return dir * (a.item.city.localeCompare(b.item.city, "en") || a.item.country.localeCompare(b.item.country, "en")) || byName;
  const da = a.date || a.item.deadline || "", db = b.date || b.item.deadline || "";
  if (!da !== !db) return da ? -1 : 1;
  return dir * da.localeCompare(db) || byName;
}
const sortRows = (rows) => (state.sortKey === "default" ? rows : rows.sort(rowCompare));

function feedRows() {
  const items = shown().sort((a, b) => REGION_ORDER[a.region] - REGION_ORDER[b.region]);
  if (state.tab === "deadlines") return sortRows(upcoming(items, Date.now()));
  const types = { programmes: ["programme"], positions: ["position"], labs: ["lab"], conferences: ["conference"] }[state.tab];
  const rank = { open: 0, unknown: 1, closed: 2 };
  const rows = items.filter((i) => types.includes(i.type))
    .sort((a, b) => state.tab === "conferences" && state.sortKey !== "default" ? confCompare(a, b)
      : REGION_ORDER[a.region] - REGION_ORDER[b.region] || rank[statusOf(a, Date.now())] - rank[statusOf(b, Date.now())]
      || (a.type === "conference" ? nextDate(a).localeCompare(nextDate(b)) || (a.start || "9999").localeCompare(b.start || "9999")
        : (a.deadline || "9999").localeCompare(b.deadline || "9999")))
    .map((item) => ({ item }));
  return state.tab === "positions" ? sortRows(rows) : rows;
}

const STATUS_TEXT = { open: "open", closed: "closed", unknown: "not stated" };

// ---------- selecting an entry: the globe and the calendar both show it ----------

// The dates to ring in the calendar: its deadlines, or its start when it has none.
const pickDates = (item) => { const ds = deadlinesOf(item).map((d) => d.date); return ds.length ? ds : item.start ? [item.start] : []; };

function setSelected(item, jump) {
  state.selected = item;
  if (item && jump) {
    const ds = pickDates(item).sort(), target = ds.find((d) => !isPast(d, Date.now())) || ds[ds.length - 1];
    if (target) { const [y, m] = target.split("-"); cal.y = +y; cal.m = +m - 1; }
  }
  renderCalendar();
  redraw();
}
function showOn(item) {
  if (item.lon != null) { center = [item.lon, item.lat]; zoom = Math.max(zoom, 6); }
  setSelected(item, true);
  renderFeed();
}

// ---------- conference lines, shared by the list card and the hover card ----------

const venueText = (item) => (item.lon != null && CC[item.country] ? `${item.city}, ${CC[item.country]}` : item.city);
const DEFAULT_LINE = { abstract: "Abstract deadline", paper: "Full paper deadline" };
function deadlineLine(item, kind) {
  const d = deadlinesOf(item).find((x) => x.kind === kind);
  return d ? `${d.label}: ${dmy(d.date)}${tzText(d)}` : `${DEFAULT_LINE[kind]}: N/A`;
}
function statusRow(item) {
  const s = statusOf(item, Date.now()), row = el("div", null, { class: "srow" });
  if (s !== "closed") row.append(el("span", null, { class: "lamp " + s }));
  const words = item.type !== "conference"
    ? { open: "Application open", unknown: "Status not confirmed", closed: "Application closed" }
    : { open: "Submission open", unknown: "Submission not started", closed: "Submission closed" };
  row.append(el("span", words[s], { class: "sbox " + s }));
  return row;
}
const linkTo = (item, text, cls) => el("a", text, { href: item.source, target: "_blank", rel: "noopener noreferrer", ...(cls ? { class: cls } : {}) });

function conferenceLines(item, extras) {
  const lines = [
    el("div", venueText(item), { class: "venue" }),
    el("div", item.start ? `${dmy(item.start)} - ${dmy(item.end)}` : "Dates not announced"),
    el("div", item.area, { class: "area" }),
    el("div", deadlineLine(item, "abstract")),
    el("div", deadlineLine(item, "paper")),
  ];
  if (extras) {
    for (const d of deadlinesOf(item).filter((x) => x.kind === "extra")) {
      lines.push(el("div", `${d.label}: ${dmy(d.date)}${isPast(d.date, Date.now()) ? " (closed)" : ""}`, { class: "extra" }));
    }
  }
  lines.push(statusRow(item));
  return lines;
}

// PhD Positions: same layout as a conference, with a supervisor, a summary and one application deadline.
function positionLines(item, full) {
  const lines = [
    el("div", venueText(item), { class: "venue" }),
    el("div", `Supervisor: ${item.supervisor || "N/A"}`),
    el("div", item.note, { class: "psum" }),
    el("div", `Application deadline: ${item.deadline ? dmy(item.deadline) : item.deadline_text || "N/A"}`),
  ];
  if (full) for (const text of item.details || []) lines.splice(lines.length - 1, 0, el("div", text, { class: "pdetail" }));
  lines.push(statusRow(item));
  return lines;
}

function conferenceCard(item, due) {
  const isPos = item.type === "position";
  const li = el("li", null, { class: "conf" });
  // In the Deadlines tab a card shows one dated line instead of the full set.
  const lines = due ? [el("div", venueText(item), { class: "venue" }), el("div", `${due.what}: ${day(due.date, item.month_only)}`), statusRow(item)]
    : isPos ? positionLines(item, false) : conferenceLines(item, false);
  li.append(linkTo(item, item.name, "confname"), ...lines);
  const meta = el("div", null, { class: "meta" });
  meta.append(el("span", `Checked ${day(item.checked)}, ${item.via === "page" ? "Official" : "Unconfirmed"}`));
  const button = el("button", "Show", { "aria-label": "Show on map and calendar: " + item.name });
  button.addEventListener("click", () => showOn(item));
  meta.append(button);
  li.append(meta);
  li.addEventListener("click", (e) => { if (!e.target.closest("a, button")) showOn(item); });
  return li;
}

let sortFor = "";
function setSortBar() {
  const options = SORTS[state.tab];
  $("sortbar").hidden = !options;
  if (!options || sortFor === state.tab) return;
  sortFor = state.tab;
  if (!options.some(([k]) => k === state.sortKey)) state.sortKey = "default";
  $("sortkey").replaceChildren(...options.map(([k, label]) => el("option", label, { value: k })));
  $("sortkey").value = state.sortKey;
}

function renderFeed() {
  for (const b of document.querySelectorAll("[data-tab]")) b.setAttribute("aria-pressed", b.dataset.tab === state.tab);
  setSortBar();
  let selectedNode = null;
  const nodes = feedRows().map(({ item, date, what }) => {
    if (item.type === "conference" || item.type === "position" || date) {
      const card = conferenceCard(item, date ? { date, what } : null);
      if (item === state.selected) { card.classList.add("sel"); selectedNode = card; }
      return card;
    }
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
      button.addEventListener("click", () => showOn(item));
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

// ---------- the card that opens when the pointer rests on a dot ----------

const dotcard = el("div", null, { id: "dotcard", hidden: "" });
$("mapwrap").append(dotcard);
let cardTimer = 0;
function hideCard() { clearTimeout(cardTimer); motion.hovering = false; dotcard.hidden = true; dotcard.dataset.id = ""; }
function hideCardSoon() { clearTimeout(cardTimer); cardTimer = setTimeout(hideCard, 350); }
dotcard.addEventListener("pointerenter", () => clearTimeout(cardTimer));
dotcard.addEventListener("pointerleave", hideCardSoon);

function showDotCard(dot) {
  clearTimeout(cardTimer);
  motion.hovering = true;
  const item = dot.item;
  if (dotcard.dataset.id !== item.id) {
    dotcard.dataset.id = item.id;
    const nodes = [];
    const swatch = el("span", null, { class: "dot" });
    swatch.style.background = LAYERS[item.type].color;
    dotcard.classList.toggle("pos", item.type === "position");
    if (item.type === "conference") {
      nodes.push(linkTo(item, item.name, "confname"), ...conferenceLines(item, true));
    } else if (item.type === "position") {
      nodes.push(linkTo(item, item.name, "confname"), ...positionLines(item, true));
    } else {
      nodes.push(el("div", null, { class: "ctitle" }), el("div", `${item.city}${CC[item.country] ? ", " + CC[item.country] : ""}`, { class: "venue" }));
      nodes[0].append(swatch, el("b", item.name));
      for (const d of deadlinesOf(item)) nodes.push(el("div", `${d.label}: ${dmy(d.date)}`));
      const status = statusOf(item, Date.now());
      nodes.push(el("div", item.note.length > 170 ? item.note.slice(0, 167) + "…" : item.note, { class: "note" }),
        el("div", null, { class: "srow" }));
      nodes[nodes.length - 1].append(el("span", STATUS_TEXT[status], { class: "badge " + status }));
    }
    nodes.push(linkTo(item, item.via === "page" ? "Official website ↗" : "Source page ↗", "golink"));
    dotcard.replaceChildren(...nodes);
  }
  dotcard.hidden = false;
  const w = dotcard.offsetWidth, h = dotcard.offsetHeight;
  dotcard.style.left = Math.max(4, dot.x + 14 + w > width - 4 ? dot.x - 14 - w : dot.x + 14) + "px";
  dotcard.style.top = Math.max(4, Math.min(dot.y - 12, height - h - 4)) + "px";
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

// ---------- charts and calendar ----------

const SVGNS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}) => {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
const pad2 = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const DAY_MS = 864e5, utc = (s) => Date.parse(s + "T00:00:00Z");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const cal = { y: new Date().getFullYear(), m: new Date().getMonth() };
let calMap = new Map(); // date -> entries with a deadline that day, under the current filters

// date -> [{ item, d }] for every dated deadline of the given entries
function groupByDeadline(items) {
  const map = new Map();
  for (const item of items) for (const d of deadlinesOf(item)) (map.get(d.date) || map.set(d.date, []).get(d.date)).push({ item, d });
  return map;
}
const countText = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const mapPoint = (e) => { const b = $("mapwrap").getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };

// The three corner charts are floating widgets: drag by the title, resize from the corner,
// double-click the title to put one back. Each one draws itself to fit its current size.
const WIDGETS = { timeline: [150, 58], bars: [110, 54], donut: [130, 62] };
const wbody = (id) => $(id).querySelector(".vb");
const wtitle = (id) => $(id).querySelector(".vt");
const boxOf = (id) => { const n = $(id); return { x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight }; };
function place(id, b) {
  const n = $(id), W = $("mapwrap").clientWidth, H = $("mapwrap").clientHeight, [minW, minH] = WIDGETS[id];
  const w = Math.max(minW, Math.min(b.w, W - 4)), h = Math.max(minH, Math.min(b.h, H - 4));
  Object.assign(n.style, { left: Math.max(2, Math.min(b.x, W - w - 2)) + "px", top: Math.max(2, Math.min(b.y, H - h - 2)) + "px", width: w + "px", height: h + "px", right: "auto", bottom: "auto" });
}
const saved = (() => { try { return JSON.parse(localStorage.getItem("phind-widgets")) || {}; } catch { return {}; } })();
const keep = () => { try { localStorage.setItem("phind-widgets", JSON.stringify(saved)); } catch {} };

for (const id of Object.keys(WIDGETS)) {
  const n = $(id), title = el("div", null, { class: "vt", title: "Drag to move. Double-click to reset." });
  n.replaceChildren(title, el("div", null, { class: "vb" }), el("div", null, { class: "grip", title: "Drag to resize" }));
  const drag = (el0, onMove) => el0.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    el0.setPointerCapture(e.pointerId);
    const start = boxOf(id), x0 = e.clientX, y0 = e.clientY;
    const move = (m) => { place(id, onMove(start, m.clientX - x0, m.clientY - y0)); };
    const end = () => { el0.removeEventListener("pointermove", move); el0.removeEventListener("pointerup", end); el0.removeEventListener("pointercancel", end); saved[id] = boxOf(id); keep(); };
    el0.addEventListener("pointermove", move); el0.addEventListener("pointerup", end); el0.addEventListener("pointercancel", end);
  });
  drag(title, (b, dx, dy) => ({ ...b, x: b.x + dx, y: b.y + dy }));
  drag(n.querySelector(".grip"), (b, dx, dy) => ({ ...b, w: b.w + dx, h: b.h + dy }));
  title.addEventListener("dblclick", () => { n.removeAttribute("style"); delete saved[id]; keep(); });
  if (saved[id]) place(id, saved[id]);
}
// Keep moved widgets inside the map when it changes size.
new ResizeObserver(() => { for (const id of Object.keys(WIDGETS)) if ($(id).style.left) place(id, boxOf(id)); }).observe($("mapwrap"));

// Top left: the coming 90 days, one mark per day with a deadline.
function renderTimeline() {
  const box = wbody("timeline"), W = box.clientWidth, H = box.clientHeight;
  if (W < 20 || H < 20) return;
  const now = Date.now(), t0 = utc(ymd(new Date())), X0 = 4, X1 = W - 4, AX = H - 12;
  const x = (off) => X0 + Math.max(0, off) / 90 * (X1 - X0);
  const days = [...calMap].filter(([date]) => !isPast(date, now) && (utc(date) - t0) / DAY_MS <= 90);
  const total = days.reduce((n, [, list]) => n + list.length, 0);
  const s = svg("svg", { width: W, height: H, role: "img", "aria-label": `${countText(total, "deadline", "deadlines")} in the next 90 days` });
  s.append(svg("line", { x1: X0, x2: X1, y1: AX, y2: AX, stroke: "#35495f" }));
  for (let d = 0; d <= 90; d++) {
    const date = new Date(t0 + d * DAY_MS);
    if (date.getUTCDate() !== 1 && d !== 0) continue;
    if (d && x(d) - x(0) < 34) continue; // would sit on top of "today"
    const label = svg("text", { x: x(d), y: H - 3, "text-anchor": d === 0 ? "start" : "middle" });
    label.textContent = d === 0 ? "today" : MONTHS[date.getUTCMonth()];
    s.append(svg("line", { x1: x(d), x2: x(d), y1: AX, y2: AX + 4, stroke: "#5b7189" }), label);
  }
  const room = Math.max(6, AX - 3), base = Math.max(6, room * 0.35), step = base * 0.6;
  for (const [date, list] of days) {
    const px = x((utc(date) - t0) / DAY_MS), len = Math.min(room, base + step * (list.length - 1));
    s.append(svg("line", { x1: px, x2: px, y1: AX, y2: AX - len, stroke: LAYERS[list[0].item.type].color, "stroke-width": 2.5, "stroke-linecap": "round" }));
    const hit = svg("rect", { x: px - 5, width: 10, y: 0, height: AX + 4, class: "hit" });
    hit.addEventListener("pointermove", (e) => showTip(`${day(date)}\n` + list.map(({ item }) => "• " + item.name).join("\n"), mapPoint(e)));
    hit.addEventListener("pointerleave", () => { tip.hidden = true; });
    hit.addEventListener("click", () => {
      const d = new Date(utc(date));
      cal.y = d.getUTCFullYear(); cal.m = d.getUTCMonth();
      renderCalendar();
      document.querySelector(`#cal [data-date="${date}"]`)?.click();
    });
    s.append(hit);
  }
  wtitle("timeline").textContent = `Next 90 days · ${countText(total, "deadline", "deadlines")}`;
  box.replaceChildren(s);
}

// Bottom left: entries per country under the current filters; a click picks the country.
function renderBars() {
  const box = wbody("bars"), H = box.clientHeight;
  if (H < 10) return;
  const counts = new Map();
  for (const i of state.items) {
    if (i.country && LAYERS[i.type].on && inRegion(i, state.region) && inSearch(i)) counts.set(i.country, (counts.get(i.country) || 0) + 1);
  }
  const rowsFit = Math.max(1, Math.min(14, Math.floor(H / 17)));
  const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, rowsFit);
  if (state.country && counts.has(state.country) && !top.some(([c]) => c === state.country)) top[top.length - 1] = [state.country, counts.get(state.country)];
  const max = Math.max(1, ...top.map(([, n]) => n)), rowH = Math.min(26, H / Math.max(1, top.length));
  box.style.setProperty("--rh", Math.max(15, rowH) + "px");
  box.style.fontSize = Math.max(10, Math.min(13, rowH - 6)) + "px";
  wtitle("bars").textContent = "Entries by country";
  box.replaceChildren(...top.map(([country, n]) => {
    const b = el("button", null, { type: "button", "aria-pressed": country === state.country, "aria-label": `${country}: ${countText(n, "entry", "entries")}. Show only this country.`, title: country });
    b.style.setProperty("--w", Math.round(n / max * 100) + "%");
    b.append(el("span", country), el("span", String(n), { class: "n" }));
    b.addEventListener("click", () => selectCountry(country === state.country ? null : country));
    return b;
  }));
}

// Top right: how the PhD calls under the current filters stand; the legend sits beside the ring.
function renderDonut() {
  const box = wbody("donut"), W = box.clientWidth, H = box.clientHeight;
  if (W < 20 || H < 20) return;
  const now = Date.now(), calls = shown().filter((i) => i.type === "programme" || i.type === "position");
  wtitle("donut").textContent = "PhD calls";
  const parts = [["open", "#6fdc8c", "open"], ["closed", "#5a6b7d", "closed"], ["unknown", "#ffb454", "not stated"]]
    .map(([key, color, label]) => [color, label, calls.filter((i) => statusOf(i, now) === key).length]);
  if (!calls.length) return box.replaceChildren(el("div", "No calls for this selection."));
  const size = Math.max(30, Math.min(H, W * 0.42)), R = 19, C = 2 * Math.PI * R;
  const s = svg("svg", { viewBox: "0 0 54 54", width: size, height: size, role: "img", "aria-label": parts.map(([, l, n]) => `${n} ${l}`).join(", ") });
  let at = 0;
  for (const [color, , n] of parts) {
    if (!n) continue;
    const len = n / calls.length * C;
    s.append(svg("circle", { cx: 27, cy: 27, r: R, fill: "none", stroke: color, "stroke-width": 8, "stroke-dasharray": `${len} ${C - len}`, "stroke-dashoffset": -at, transform: "rotate(-90 27 27)" }));
    at += len;
  }
  const mid = svg("text", { x: 27, y: 31, "text-anchor": "middle", fill: "#dbe4ee", "font-size": 12, "font-weight": 700 });
  mid.textContent = calls.length;
  s.append(mid);
  const legend = el("div", null, { class: "lg" });
  legend.style.fontSize = Math.max(8, Math.min(14, size / 5.2, (W - size - 14) / 11)) + "px";
  for (const [color, label, n] of parts) {
    const row = el("div", `${n} ${label}`), dot = el("i");
    dot.style.background = color; row.prepend(dot);
    legend.append(row);
  }
  box.replaceChildren(s, legend);
}
// Redraw a chart when its box is resized.
for (const [id, draw] of [["timeline", renderTimeline], ["bars", renderBars], ["donut", renderDonut]]) {
  new ResizeObserver(() => draw()).observe(wbody(id));
}

// Left panel: a month grid; a day with a deadline is circled, lit while it is ahead and dark once over.
const pop = el("div", null, { id: "daypop", hidden: "", role: "dialog", "aria-label": "Deadlines on this day" });
document.body.append(pop);
let popTimer = 0, popPinned = false;
function hidePop(force) { if (force || !popPinned) { pop.hidden = true; popPinned = false; } }
function showDay(btn, pin) {
  clearTimeout(popTimer);
  const date = btn.dataset.date, list = calMap.get(date) || [], over = isPast(date, Date.now());
  const rows = list.map(({ item: i, d }) => {
    const li = el("li"), dot = el("span", null, { class: "dot" });
    dot.style.background = LAYERS[i.type].color;
    li.append(dot, el("a", i.name, { href: i.source, target: "_blank", rel: "noopener noreferrer" }),
      el("div", `${d.label}${tzText(d)} · ${i.city}${over ? " · passed" : ""}`, { class: "sub" }));
    return li;
  });
  pop.replaceChildren(el("h3", `${day(date)} · ${countText(list.length, "deadline", "deadlines")}`), el("ul", null), ...[]);
  pop.querySelector("ul").append(...rows);
  pop.hidden = false;
  if (pin) popPinned = true;
  const r = btn.getBoundingClientRect();
  const left = r.right + 10 + pop.offsetWidth > innerWidth ? Math.max(4, r.left - 10 - pop.offsetWidth) : r.right + 10;
  pop.style.left = left + "px";
  pop.style.top = Math.max(4, Math.min(r.top - 10, innerHeight - pop.offsetHeight - 8)) + "px";
}
pop.addEventListener("pointerenter", () => clearTimeout(popTimer));
pop.addEventListener("pointerleave", () => { popTimer = setTimeout(hidePop, 200); });
document.addEventListener("click", (e) => { if (!e.target.closest("#daypop, #cal .d, #timeline .hit")) hidePop(true); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hidePop(true); });

function renderCalendar() {
  const todayStr = ymd(new Date()), now = Date.now();
  const pick = new Set(state.selected ? pickDates(state.selected) : []);
  const first = new Date(cal.y, cal.m, 1), lead = (first.getDay() + 6) % 7, count = new Date(cal.y, cal.m + 1, 0).getDate();
  const shift = (n) => { const d = new Date(cal.y, cal.m + n, 1); cal.y = d.getFullYear(); cal.m = d.getMonth(); hidePop(true); renderCalendar(); };
  const prev = el("button", "‹", { type: "button", "aria-label": "Previous month" });
  const next = el("button", "›", { type: "button", "aria-label": "Next month" });
  const title = el("button", `${MONTHS[cal.m]} ${cal.y}`, { type: "button", class: "title", title: "Back to this month" });
  prev.addEventListener("click", () => shift(-1));
  next.addEventListener("click", () => shift(1));
  title.addEventListener("click", () => { const d = new Date(); cal.y = d.getFullYear(); cal.m = d.getMonth(); hidePop(true); renderCalendar(); });
  const head = el("div", null, { class: "calhead" });
  head.append(prev, title, next);
  const grid = el("div", null, { class: "calgrid" });
  for (const w of ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]) grid.append(el("span", w, { class: "wd" }));
  for (let c = 0; c < 42; c++) {
    const n = c - lead + 1;
    if (n < 1 || n > count) { grid.append(el("span", null, { class: "d" })); continue; }
    const date = `${cal.y}-${pad2(cal.m + 1)}-${pad2(n)}`, list = calMap.get(date);
    const cls = "d" + (date === todayStr ? " today" : "") + (list ? (isPast(date, now) ? " dl past" : " dl up") : "") + (pick.has(date) && list ? " pick" : "");
    if (!list) { grid.append(el("span", String(n), { class: cls + (pick.has(date) ? " pick start" : "") })); continue; }
    const b = el("button", String(n), { type: "button", class: cls, "data-date": date,
      "aria-label": `${countText(list.length, "deadline", "deadlines")} on ${day(date)}` });
    b.addEventListener("pointerenter", () => showDay(b));
    b.addEventListener("pointerleave", () => { popTimer = setTimeout(hidePop, 200); });
    b.addEventListener("focus", () => showDay(b));
    b.addEventListener("click", () => showDay(b, true));
    grid.append(b);
  }
  $("cal").replaceChildren(head, grid);
}

function renderViz() {
  calMap = groupByDeadline(shown());
  renderTimeline(); renderBars(); renderDonut(); renderCalendar();
}
// A new day moves "today", the 90 days and the lit dates.
setInterval(() => { if (ymd(new Date()) !== renderViz.day) { renderViz.day = ymd(new Date()); renderViz(); } }, 60000);
renderViz.day = ymd(new Date());

// ---------- search ----------

const searchBox = $("search"), qInput = $("q"), qScope = $("qscope");
const TAB_OF = { calls: "programmes", positions: "positions", labs: "labs", conferences: "conferences" };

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
  // A vertical list slides the pill up and down; a row slides it sideways.
  const v = seg.dataset.axis === "y", pos = v ? "top" : "left", size = v ? "height" : "width";
  const at = (el) => v ? el.offsetTop : el.offsetLeft, len = (el) => v ? el.offsetHeight : el.offsetWidth;
  // Read the position before cancelling, so a tap during a glide continues from there.
  const from = { l: at(pill), r: at(pill) + len(pill) };
  const to = { l: at(on), r: at(on) + len(on) };
  pill.getAnimations().forEach((a) => a.cancel());
  pill.style[pos] = to.l + "px";
  pill.style[size] = len(on) + "px";
  if (!animate || hidden || calm.matches) return;
  const forward = to.l + to.r > from.l + from.r;
  const edge = (a, b, p) => p <= 1 ? a + (b - a) * p : b + Math.sign(b - a) * Math.min(Math.abs(b - a) * (p - 1), MAX_OVERSHOOT);
  const frames = LEAD.map((lead, i) => {
    const l = edge(from.l, to.l, forward ? TRAIL[i] : lead);
    const r = edge(from.r, to.r, forward ? lead : TRAIL[i]);
    return { [pos]: l + "px", [size]: r - l + "px" };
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

getJSON("vendor/countries-110m.json").then((t) => { coarse = topojson.merge(t, t.objects.countries.geometries); coarseBorders = topojson.mesh(t, t.objects.countries, (x, y) => x !== y); }).catch(() => {});

getJSON("vendor/countries-50m.json").then((topology) => {
  const shapes = topology.objects.countries;
  land = topojson.merge(topology, shapes.geometries);
  borders = topojson.mesh(topology, shapes, (a, b) => a !== b);
  countries = topojson.feature(topology, shapes).features;
  redraw();
}).catch(() => { $("status").textContent = "The map outline could not be loaded."; });

// Entries less than about 0.35 degrees apart share one place.
function groupPlaces(items) {
  const pts = items.filter((i) => i.lon != null), root = pts.map((_, i) => i);
  const find = (i) => (root[i] === i ? i : (root[i] = find(root[i])));
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    if (Math.abs(pts[i].lon - pts[j].lon) < .35 && Math.abs(pts[i].lat - pts[j].lat) < .35) root[find(j)] = find(i);
  }
  const groups = new Map();
  pts.forEach((p, i) => { const g = find(i); (groups.get(g) || groups.set(g, []).get(g)).push(p); });
  for (const [g, list] of groups) {
    const lon = list.reduce((s, p) => s + p.lon, 0) / list.length, lat = list.reduce((s, p) => s + p.lat, 0) / list.length;
    for (const p of list) spot.set(p, { lon, lat, g });
  }
}

getJSON("data/entries.json").then((items) => {
  state.items = items;
  groupPlaces(items);
  const latest = items.map((i) => i.checked).sort().pop();
  $("status").textContent = `${items.length} entries · last checked ${day(latest)}`;
  renderLayers(); renderFeed(); redraw();
}).catch(() => { $("status").textContent = "The entries could not be loaded."; });

$("sortkey").addEventListener("change", (e) => { state.sortKey = e.target.value; renderFeed(); });
$("sortdir").addEventListener("click", () => {
  state.sortDesc = !state.sortDesc;
  const b = $("sortdir"), word = state.sortDesc ? "descending" : "ascending";
  b.textContent = state.sortDesc ? "\u2193" : "\u2191";
  b.title = word[0].toUpperCase() + word.slice(1);
  b.setAttribute("aria-label", "Sort direction: " + word);
  renderFeed();
});

$("spin").addEventListener("click", () => {
  motion.spin = !motion.spin;
  $("spin").setAttribute("aria-pressed", String(motion.spin));
});
$("spin").setAttribute("aria-pressed", String(motion.spin));
