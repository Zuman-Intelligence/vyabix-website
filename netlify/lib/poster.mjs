// Vyabix: lays the shop's name, logo, services, address and phone over a picture. The words are drawn exactly as given.
// Botminds chooses the style, headline, services and colour for each shop. This file only draws.
import { Resvg } from "@resvg/resvg-js";
import * as hb from "harfbuzzjs";
import sharp from "sharp";
import FONTS from "./poster-fonts.mjs";

export const STYLES = ["evening", "gold", "split", "clean", "card", "bold", "strip"];
const W = 1080;

// Line icons on a 64 x 64 grid, for many trades. An unknown name gives a tick.
const ICON = {
  facade: "M10 56V12l30-6v50M10 20l30-5M10 29l30-4M10 38l30-3M10 47l30-2M40 6l12 7v43M6 56h52", glazing: "M10 10h44v44H10zM32 10v44M10 32h44M15 27l10-11M38 49l10-11",
  partition: "M6 14l22-7v50H6zM28 7l30 6v44H28M43 10v47M36 32v6", office: "M8 34h48M12 34v22M52 34v22M22 34V16h22v18M33 16v-5M26 56l4-14h6l4 14", ceiling: "M6 12h52l-10 14H16zM22 26v6M42 26v6M32 26v12M18 38h8M38 38h8M28 44h8",
  canopy: "M6 26 32 10l26 16zM12 26v30M52 26v30M20 26l12-16 12 16M4 56h56", structure: "M4 28 32 10l28 18M8 26v30M56 26v30M8 36h48M20 36l12-26 12 26M20 36v20M44 36v20", gate: "M8 14v42M56 14v42M12 22h40v30H12zM32 22v30M18 22v30M25 22v30M39 22v30M46 22v30",
  sofa: "M10 30v-8a8 8 0 0 1 8-8h28a8 8 0 0 1 8 8v8M4 34a6 6 0 0 1 12 0v6h32v-6a6 6 0 0 1 12 0v14H4zM12 48v6M52 48v6", home: "M8 30 32 10l24 20M14 26v30h36V26M26 56V38h12v18", cake: "M10 34h44v22H10zM10 44c6 5 9-5 15 0s9-5 15 0 8-3 14 0M32 34V20M32 14c4 4 2 6 0 6s-4-2 0-6",
  bread: "M10 30c-6-12 6-18 22-18s28 6 22 18v24H10zM24 22l-4 8M36 20l-4 8M48 22l-4 8", cup: "M12 20h34v18a12 12 0 0 1-12 12H24a12 12 0 0 1-12-12zM46 24h6a7 7 0 0 1 0 14h-6M8 56h42M22 14c0-4 4-4 4-8M34 14c0-4 4-4 4-8", food: "M8 34h48a24 20 0 0 1-48 0zM22 56h20M20 26c0-5 4-5 4-10M32 26c0-5 4-5 4-10M44 26c0-5 4-5 4-10",
  scissors: "M14 14a6 6 0 1 0 .1 0zM14 38a6 6 0 1 0 .1 0zM19 23l37 22M19 41l37-22", dress: "M24 8l8 8 8-8M24 8l-4 16 6 6-14 26h40L38 30l6-6-4-16", shirt: "M22 10 8 18l5 12 7-3v29h24V27l7 3 5-12-14-8c-2 7-18 7-20 0z", needle: "M10 54 50 14M50 14a5 5 0 1 1 4 4M22 42c-14-6-10-24 6-20s22-4 18-14",
  tooth: "M20 10c6 0 8 4 12 4s6-4 12-4c10 0 12 12 8 22s-4 24-10 24c-5 0-4-16-10-16s-5 16-10 16c-6 0-6-14-10-24S10 10 20 10z", health: "M24 8h16v16h16v16H40v16H24V40H8V24h16z", leaf: "M10 54C8 24 28 10 56 10c0 28-16 44-40 38M10 54 38 26", tools: "M12 10l10 10-6 6L6 16a14 14 0 0 0 18 18l22 22 8-8-22-22A14 14 0 0 0 14 8",
  car: "M8 40v-8l8-4 6-12h22l8 12 6 4v8zM18 40a6 6 0 1 0 .1 0M46 40a6 6 0 1 0 .1 0M24 28h24", book: "M32 16C24 10 14 10 6 12v40c8-2 18-2 26 4 8-6 18-6 26-4V12c-8-2-18-2-26 4zM32 16v40", heart: "M32 54C10 38 6 26 12 16s18-6 20 4c2-10 14-14 20-4s2 22-20 38z", star: "M32 8l7 16 17 2-13 12 4 18-15-9-15 9 4-18L8 26l17-2z",
  phone: "M20 6h24v52H20zM28 50h8", camera: "M8 20h12l4-8h16l4 8h12v32H8zM32 26a9 9 0 1 0 .1 0", bag: "M12 22h40l4 34H8zM22 28v-8a10 10 0 0 1 20 0v8", clock: "M32 8a24 24 0 1 0 .1 0M32 18v14l10 6", truck: "M4 16h34v28H4zM38 26h12l10 10v8H38M16 44a5 5 0 1 0 .1 0M48 44a5 5 0 1 0 .1 0", light: "M22 40a16 16 0 1 1 20 0v6H22zM24 52h16M28 58h8", paint: "M10 10h38v14H10zM48 16h8v16H32v8M28 40h8v18h-8z", jewel: "M16 12h32l10 14-26 30L6 26zM6 26h52M24 26l8 30 8-30", gym: "M6 24v16M14 18v28M14 32h36M50 18v28M58 24v16",
  tick: "M10 34l14 14 30-32",
};
export const ICONS = Object.keys(ICON);
const PHONE = "M6.6 10.8a15 15 0 0 0 6.600 6.600l2.200-2.200a1 1 0 0 1 1-.25 11.400 11.400 0 0 0 3.600.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.500a1 1 0 0 1 1 1c0 1.250.2 2.450.57 3.570a1 1 0 0 1-.25 1z";

// Every letter is shaped by HarfBuzz, the library phones and browsers use, and drawn as an outline. Tamil needs this: simpler tools overlap its letters.
const NAMES = ["VX Sans 500", "VX Sans 700", "VX Serif 500", "VX Serif 700", "VX Tamil 500", "VX Tamil 700"], loaded = {};
const font = (face, weight) => {
  const i = NAMES.indexOf(`${face} ${weight >= 600 ? 700 : 500}`);
  if (!loaded[i]) { const f = new hb.Face(new hb.Blob(Uint8Array.from(Buffer.from(FONTS[i], "base64")).buffer)); loaded[i] = { font: new hb.Font(f), em: f.upem, paths: new Map() }; }
  return loaded[i];
};
// Tamil and English letters come from different fonts, so a line is cut where the letters change.
const runs = (s, face) => (String(s).match(/[\u0b80-\u0bff\u200c\u200d]+(?:[ ,.-]+[\u0b80-\u0bff\u200c\u200d]+)*|[^\u0b80-\u0bff\u200c\u200d]+/g) || []).map((r) => [r, /[\u0b80-\u0bff]/.test(r) ? "VX Tamil" : face]);
const shaped = new Map();
class Unfit extends Error {}
function shape(s, face, weight) { // the outlines of one line, and its width, for a letter height of 1
  const key = `${face}|${weight}|${s}`;
  if (shaped.has(key)) return shaped.get(key);
  const out = { width: 0, glyphs: [] };
  for (const [part, f] of runs(s, face)) {
    const { font: hf, em, paths } = font(f, weight), buffer = new hb.Buffer();
    buffer.addText(part); buffer.guessSegmentProperties(); hb.shape(hf, buffer);
    const at = buffer.getGlyphPositions();
    for (const [i, g] of buffer.getGlyphInfos().entries()) {
      // A letter our fonts do not have would come out as an empty box on a customer's post.
      if (g.codepoint === 0) throw new Unfit("A letter that cannot be drawn");
      if (!paths.has(g.codepoint)) paths.set(g.codepoint, hf.glyphToPath(g.codepoint));
      out.glyphs.push({ d: paths.get(g.codepoint), x: out.width + (at[i].xOffset || 0) / em, y: (at[i].yOffset || 0) / em, em, latin: f !== "VX Tamil" });
      out.width += at[i].xAdvance / em;
    }
  }
  if (shaped.size > 2000) shaped.clear();
  shaped.set(key, out);
  return out;
}
const wide = (s, size, weight = 700, face = "VX Sans", space = 0) => { const r = shape(s, face, weight); return r.width * size + (space && r.glyphs.every((g) => g.latin) ? space * r.glyphs.length : 0); };
function text(s, x, y, size, o = {}) {
  const r = shape(s, o.f || "VX Sans", o.w || 700), space = o.sp && r.glyphs.every((g) => g.latin) ? o.sp : 0, w = r.width * size + space * r.glyphs.length;
  const left = o.a === "middle" ? x - w / 2 : o.a === "end" ? x - w : x, n = (v) => Math.round(v * 1000) / 1000;
  return `<g fill="${o.c || "#fff"}"${o.sh ? ' filter="url(#sh)"' : ""}>${r.glyphs.map((g, i) => (g.d ? `<path transform="matrix(${n(size / g.em * 1000) / 1000} 0 0 ${-n(size / g.em * 1000) / 1000} ${n(left + g.x * size + i * space)} ${n(y - g.y * size)})" d="${g.d}"/>` : "")).join("")}</g>`;
}
// Breaks a text into lines and makes it smaller until it fits.
function fit(s, width, lines, size, min, weight, face) {
  const f = squeeze(s, width, lines, size, min, weight, face);
  // Lines of about the same length look better than one long line and a lonely word.
  if (f && f.lines.length > 1) for (let w = width * 0.96; w > width * 0.4; w *= 0.96) { const t = squeeze(s, w, f.lines.length, f.size, f.size, weight, face); if (!t) break; f.lines = t.lines; }
  return f;
}
function squeeze(s, width, lines, size, min, weight, face) {
  for (let z = size; z >= min; z -= 1) {
    const out = [""];
    for (const word of String(s).split(/\s+/)) { const next = (out.at(-1) + " " + word).trim(); if (!out.at(-1) || wide(next, z, weight, face) <= width) out[out.length - 1] = next; else out.push(word); }
    if (out.length <= lines && out.every((l) => wide(l, z, weight, face) <= width)) return { size: z, lines: out };
  }
  return null;
}
const must = (f, what) => { if (!f) throw new Unfit(what + " is too long for this style"); return f; };
const icon = (n, x, y, size, c, sw = 2.2) => `<g transform="translate(${x} ${y}) scale(${size / 64})"><path d="${ICON[n] || ICON.tick}" fill="none" stroke="${c}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></g>`;
const mix = (hex, to, k) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k) + parseInt(to.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("");
const light = (hex) => [0.3, 0.59, 0.11].reduce((s, k, i) => s + k * parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16), 0);

// A row or two of services, each with its icon.
function grid(b, x, y, w, cols, rowH, o) {
  const cw = w / cols;
  return b.services.map((s, i) => {
    const row = Math.floor(i / cols), left = b.services.length % cols && row === Math.floor((b.services.length - 1) / cols) ? (cols - (b.services.length % cols)) * cw / 2 : 0, cx = x + left + (i % cols) * cw, cy = y + row * rowH;
    if (o.side) { const f = must(fit(s.name, cw - o.icon - 62, 2, o.size, 17, 700), s.name), h = f.size * 1.25; return icon(s.icon, cx + 14, cy + (rowH - o.icon) / 2, o.icon, o.line) + f.lines.map((l, k) => text(l, cx + 14 + o.icon + 20, cy + rowH / 2 + f.size * 0.36 + (k - (f.lines.length - 1) / 2) * h, f.size, { c: o.c })).join(""); }
    const f = must(fit(s.name, cw - 22, 2, o.size, 15, 700), s.name);
    return (o.box ? `<rect x="${cx + 7}" y="${cy}" width="${cw - 14}" height="${rowH - 14}" rx="18" fill="${o.box}" stroke="${o.edge}" stroke-width="1.500"/>` : i % cols ? `<path d="M${cx} ${cy + 2}v${rowH - 34}" stroke="${o.edge}" stroke-width="1.500"/>` : "") + icon(s.icon, cx + cw / 2 - o.icon / 2, cy + (o.box ? 15 : 0), o.icon, o.line) + f.lines.map((l, k) => text(l, cx + cw / 2, cy + (o.box ? 15 : 0) + o.icon + 28 + k * f.size * 1.25, f.size, { c: o.c, a: "middle" })).join("");
  }).join("");
}
const cols = (n) => (n <= 4 ? n : 3);
function pill(phone, right, y, accent, c = "#fff", fill = "none") {
  const w = wide(phone, 37) + 112, x = right - w;
  return `<rect x="${x}" y="${y}" width="${w}" height="72" rx="36" fill="${fill}" stroke="${accent}" stroke-width="3"/><rect x="${x + 7}" y="${y + 8}" width="66" height="56" rx="28" fill="${accent}"/><g transform="translate(${x + 24} ${y + 20}) scale(1.350)"><path d="${PHONE}" fill="${light(accent) > 165 ? "#111827" : "#fff"}"/></g>${text(phone, x + 88, y + 49, 37, { c })}`;
}
function place(address, x, y, width, c, line) {
  const f = must(fit(address, width - 50, 2, 21, 15, 500), "The address");
  return `<g transform="translate(${x} ${y - 20}) scale(1.500)"><path d="M12 22s7-7.200 7-12.500A7 7 0 0 0 5 9.500C5 14.800 12 22 12 22zM12 7a2.600 2.600 0 1 0 .01 0z" fill="none" stroke="${line}" stroke-width="2"/></g>` + f.lines.map((l, i) => text(l, x + 50, y + 5 + (i - (f.lines.length - 1) / 2) * f.size * 1.4 + 1, f.size, { w: 500, c })).join("");
}
// Without a phone and an address, the shop's name and town fill the bottom line.
const signature = (b, y, c) => { const s = b.city ? `${b.name}  |  ${b.city}` : b.name, f = fit(s, W - 108, 1, 30, 16, 700); return f ? text(f.lines[0], W / 2, y + f.size * 0.36, f.size, { a: "middle", c }) : ""; };
const foot = (b, y, accent, c, line, o = {}) => !b.phone && !b.address ? signature(b, y, c) : (b.phone ? pill(b.phone, W - 54, y - 36, accent, o.pc || c, o.fill) : "") + (b.address ? place(b.address, 54, y, (b.phone ? W - 108 - wide(b.phone, 37) - 150 : W - 108), c, line) : "");
const fade = (id, c, stops, dir = "x1='0' y1='0' x2='0' y2='1'") => `<linearGradient id="${id}" ${dir}>${stops.map(([p, a]) => `<stop offset="${p}" stop-color="${c}" stop-opacity="${a}"/>`).join("")}</linearGradient>`;
const SH = '<filter id="sh" x="-10%" y="-30%" width="120%" height="170%"><feDropShadow dx="0" dy="3" stdDeviation="9" flood-color="#000" flood-opacity=".75"/></filter>';

// Each style: where the picture goes, and what is drawn over it. `logo` says where the logo or name goes and on what kind of background.
const DRAW = {
  evening(b) {
    const h = must(fit(b.headline, 800, 2, 72, 40, 700, "VX Serif"), "The headline"), rows = Math.ceil(b.services.length / cols(b.services.length)), top = 1172 - rows * 132, base = top - 46;
    return { size: [W, 1350], picture: [0, 0, W, 1090], back: "#080e1e", logo: [54, 46, 400, 92, "start", "dark"],
      svg: `<defs>${fade("t", "#070d20", [[0, 0.92], [1, 0]])}${fade("b", "#080e1e", [[0, 0], [0.42, 0.86], [0.7, 1]])}</defs><rect width="${W}" height="300" fill="url(#t)"/><rect y="${base - 330}" width="${W}" height="${1350 - base + 330}" fill="url(#b)"/>${b.city ? text(b.city.toUpperCase(), W - 54, 98, 19, { a: "end", sp: 4, c: mix(b.colour, "#ffffff", 0.7) }) : ""}${h.lines.map((l, i) => text(l, 54, base - 26 - (h.lines.length - 1 - i) * h.size * 1.1, h.size, { f: "VX Serif", w: i === h.lines.length - 1 ? 700 : 500, sh: 1 })).join("")}${grid(b, 40, top, W - 80, cols(b.services.length), 132, { icon: 60, size: 21, line: "#fff", c: "#fff", edge: "#ffffff40" })}<path d="M54 1206H${W - 54}" stroke="#ffffff35" stroke-width="1.500"/>${foot(b, 1268, b.colour, "#e6e9f2", mix(b.colour, "#ffffff", 0.25), { pc: "#fff" })}` };
  },
  gold(b) {
    const G = "#e3bd76", h = must(fit(b.headline, 760, 2, 66, 38, 700), "The headline"), rows = Math.ceil(b.services.length / 2), top = 1236 - rows * 84, dark = mix(b.colour, "#080d22", 0.72);
    return { size: [W, 1350], picture: [0, 60, W, top - 40], back: "#0a1028", logo: [W / 2, 40, 420, 88, "middle", "dark"],
      svg: `<defs>${fade("t", "#0a1028", [[0, 1], [0.32, 0.93], [1, 0]])}${fade("b", "#0c1230", [[0, 0], [1, 1]])}<linearGradient id="p" x1="0" y1="0" x2="1" y2=".4"><stop offset="0" stop-color="#0a1028"/><stop offset="1" stop-color="${dark}"/></linearGradient><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f8dfa6"/><stop offset="1" stop-color="#cb9743"/></linearGradient></defs><rect width="${W}" height="410" fill="url(#t)"/><path d="M0 0H215L0 200z" fill="#0f1640"/><path d="M${W} 0H${W - 215}L${W} 200z" fill="${dark}"/><path d="M0 218 234 0M${W} 218 ${W - 234} 0" stroke="${G}" stroke-width="2.500"/>${h.lines.map((l, i) => text(l, W / 2, 206 + i * h.size * 1.24, h.size, { a: "middle", c: i ? "#fff" : "url(#g)" })).join("")}<rect y="${top - 130}" width="${W}" height="132" fill="url(#b)"/><rect y="${top}" width="${W}" height="${1350 - top}" fill="url(#p)"/>${grid(b, 90, top + 6, W - 180, 2, 80, { side: 1, icon: 48, size: 26, line: G, c: "#fff" })}${Array.from({ length: rows + 1 }, (_, i) => `<path d="M90 ${top + 6 + i * 80}H${W - 90}" stroke="${G}" stroke-opacity=".5"/>`).join("")}<path d="M${W / 2} ${top + 6}v${Math.floor(b.services.length / 2) * 80}" stroke="${G}" stroke-opacity=".5"/>${foot(b, 1285, G, "#fff", G)}` };
  },
  split(b) {
    const h = must(fit(b.headline, 330, 4, 68, 32, 700, "VX Serif"), "The headline"), rows = Math.ceil(b.services.length / cols(b.services.length)), top = 1212 - rows * 152, cut = Math.min(top - 10, 960);
    return { size: [W, 1350], picture: [330, 0, 750, cut], back: "#080e1e", logo: [54, 54, 330, 86, "start", "dark"],
      svg: `<defs>${fade("b", "#080e1e", [[0, 0], [1, 1]])}<radialGradient id="r" cx="0" cy="1" r="1"><stop offset="0" stop-color="${mix(b.colour, "#080e1e", 0.65)}"/><stop offset="1" stop-color="#080e1e" stop-opacity="0"/></radialGradient></defs><rect x="330" y="${cut - 200}" width="750" height="202" fill="url(#b)"/><path d="M0 0H560L390 ${cut + 4}H0z" fill="#080e1e"/><path d="M548 0h12L390 ${cut}h-10z" fill="${b.colour}"/><rect y="600" width="${W}" height="750" fill="url(#r)"/>${b.city ? text(b.city.toUpperCase(), 56, 250, 19, { sp: 4, c: mix(b.colour, "#ffffff", 0.7) }) : ""}${h.lines.map((l, i) => text(l, 54, 345 + i * h.size * 1.12, h.size, { f: "VX Serif", w: i === h.lines.length - 1 ? 700 : 500 })).join("")}${grid(b, 44, top, W - 88, cols(b.services.length), 152, { icon: 50, size: 20, line: "#fff", c: "#fff", box: "#141c34", edge: "#ffffff22" })}${foot(b, 1276, b.colour, "#e6e9f2", mix(b.colour, "#ffffff", 0.25), { pc: "#fff" })}` };
  },
  clean(b) {
    const h = must(fit(b.headline, W - 120, 2, 58, 34, 700), "The headline"), ink = "#152033", ac = light(b.colour) > 175 ? mix(b.colour, "#000000", 0.45) : b.colour, rows = Math.ceil(b.services.length / cols(b.services.length)), top = 1190 - rows * 128, cut = top - 60 - h.lines.length * h.size * 1.2;
    return { size: [W, 1350], picture: [0, 0, W, cut], back: "#ffffff", logo: [54, 44, 360, 84, "start", "chip"],
      svg: `<rect y="${cut}" width="${W}" height="${1350 - cut}" fill="#fff"/><rect y="${cut}" width="${W}" height="8" fill="${ac}"/>${h.lines.map((l, i) => text(l, 54, cut + 26 + (i + 1) * h.size * 1.12, h.size, { c: ink })).join("")}${grid(b, 40, top + 8, W - 80, cols(b.services.length), 128, { icon: 54, size: 21, line: ac, c: ink, edge: "#15203326" })}<rect y="1210" width="${W}" height="140" fill="${mix(ac, "#ffffff", 0.9)}"/>${foot(b, 1280, ac, ink, ac, { fill: "#fff" })}` };
  },
  card(b) {
    const h = must(fit(b.headline, W - 130, 2, 56, 34, 700), "The headline"), dark = mix(b.colour, "#0b0b14", 0.62), rows = Math.ceil(b.services.length / cols(b.services.length)), top = 1206 - rows * 150, cut = top - 26;
    return { size: [W, 1350], picture: [48, 176 + h.lines.length * h.size * 1.22, W - 96, cut - 176 - h.lines.length * h.size * 1.22], round: 34, back: dark, logo: [54, 42, 420, 86, "start", "dark"],
      svg: `${b.city ? text(b.city.toUpperCase(), W - 54, 96, 19, { a: "end", sp: 4, c: mix(b.colour, "#ffffff", 0.75) }) : ""}${h.lines.map((l, i) => text(l, 54, 160 + (i + 0.85) * h.size * 1.2, h.size)).join("")}${grid(b, 41, top, W - 82, cols(b.services.length), 150, { icon: 50, size: 20, line: "#fff", c: "#fff", box: mix(dark, "#ffffff", 0.09), edge: mix(dark, "#ffffff", 0.2) })}${foot(b, 1272, mix(b.colour, "#ffffff", 0.15), "#fff", "#ffffff")}` };
  },
  bold(b) {
    const ac = light(b.colour) > 150 ? mix(b.colour, "#000000", 0.4) : b.colour, h = must(fit(b.headline, 620, 3, 76, 40, 700), "The headline"), rows = Math.ceil(b.services.length / cols(b.services.length)), top = 1186 - rows * 128, base = top - 64;
    return { size: [W, 1350], picture: [0, 0, W, base + 20], back: ac, logo: [54, 44, 360, 84, "start", "chip"],
      svg: `<defs>${fade("b", ac, [[0, 0], [1, 1]])}</defs><path d="M0 ${base - h.lines.length * h.size * 1.12 - 128}L${W} ${base - 40}V1350H0z" fill="${ac}"/><path d="M0 ${base - h.lines.length * h.size * 1.12 - 142}L${W} ${base - 54}" stroke="#fff" stroke-opacity=".85" stroke-width="5"/>${h.lines.map((l, i) => text(l, 54, base - (h.lines.length - 1 - i) * h.size * 1.12, h.size)).join("")}${grid(b, 40, top - 14, W - 80, cols(b.services.length), 128, { icon: 54, size: 21, line: "#fff", c: "#fff", edge: "#ffffff55" })}<rect y="1206" width="${W}" height="144" fill="${mix(ac, "#000000", 0.35)}"/>${foot(b, 1278, "#ffffff", "#fff", "#fff")}` };
  },
  // The light version for Google: everything on one edge, under a tenth of the picture.
  strip(b, logo) {
    // A logo may be only a sign, or too small to read here. So it stands small, and the name is always written next to it.
    const beside = logo ? must(fit(b.name, 380, 1, 40, 26, 700) || fit(b.name, 380, 2, 28, 18, 700), "The name") : null;
    // The services get only the room that the name leaves, and fewer of them are shown when all three do not fit.
    const n = fit(b.name, 532, 1, 44, 22, 700), room = 1092 - Math.max(380, beside ? 236 + Math.max(...beside.lines.map((l) => wide(l, beside.size))) : n ? wide(b.name, n.size) : 532);
    let f = null;
    for (let k = Math.min(3, b.services.length); k && !f; k--) f = fit(b.services.slice(0, k).map((x) => x.name).join("  |  "), room, 1, 23, 15, 700);
    return { size: [1200, 900], picture: [0, 0, 1200, 814], back: "#0b1829", logo: [36, 822, logo ? 220 : 380, 70, "start", "dark"], beside,
      svg: `<rect y="812" width="1200" height="88" fill="#0b1829"/><rect y="812" width="1200" height="4" fill="${b.colour}"/>${f ? text(f.lines[0], 1164, 866, f.size, { a: "end" }) : ""}` };
  },
};

// Says on the picture itself that it is a design and not finished work. It sits at the top right of the picture, clear of the logo, town and headline.
const LABELS = { concept: "Design concept" }, LABEL_Y = { evening: 140, gold: 330, split: 44, clean: 44, bold: 44, card: 24, strip: 28 };
function badge(b, [x, y, w]) {
  if (!b.label) return "";
  const s = LABELS[b.label], bw = wide(s, 25) + 48, left = x + w - (b.style === "card" ? 24 : b.style === "strip" ? 28 : 54) - bw, top = LABEL_Y[b.style] + (b.style === "card" ? y : 0);
  return `<rect x="${left}" y="${top}" width="${bw}" height="52" rx="26" fill="#0b1829" fill-opacity=".9"/>${text(s, left + 24, top + 35, 25)}`;
}

// The shop's own logo, exactly as given: only made smaller. Empty edges are trimmed so that it stays readable, and given back as a card in the
// logo's own background colour. A see-through logo that would not show up gets a white or dark card behind it. Without a logo, only the name is written.
async function logoLayer(logo, [x, y, w, h, at, on], name) {
  const left = (width) => Math.round(at === "middle" ? x - width / 2 : x);
  if (!logo) {
    const one = fit(name, w * 1.4, 1, 44, 22, 700), two = one || on === "chip" || at === "middle" ? null : fit(name, w * 1.4, 2, 28, 18, 700);
    if (two) return { svg: two.lines.map((s, i) => text(s, x, y + h / 2 + two.size * 0.36 + (i - (two.lines.length - 1) / 2) * two.size * 1.2, two.size)).join("") }; // a long name takes two lines
    const f = must(one, "The name"), tw = wide(name, f.size);
    return on === "chip" ? { svg: `<rect x="${left(tw + 48)}" y="${y}" width="${tw + 48}" height="${h}" rx="18" fill="#fff"/>${text(name, left(tw + 48) + 24, y + h / 2 + f.size * 0.35, f.size, { c: "#152033" })}` } : { svg: text(name, at === "middle" ? x : x, y + h / 2 + f.size * 0.35, f.size, { a: at, sh: 0 }) };
  }
  const whole = await sharp(logo).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true }), { width: lw, height: lh } = whole.info;
  const corners = [0, lw - 1, (lh - 1) * lw, lh * lw - 1].map((i) => [...whole.data.subarray(i * 4, i * 4 + 4)]);
  // One plain colour in all four corners is the logo's background.
  const ground = corners.every((c) => c[3] > 250 && c.every((v, i) => Math.abs(v - corners[0][i]) < 14)) ? "#" + corners[0].slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("") : "";
  // Only a plain or see-through edge all round is empty. Without one, trimming would cut a piece of the logo itself.
  const empty = Boolean(ground) || corners.every((c) => c[3] < 5), own = sharp(logo).rotate().ensureAlpha();
  const img = await (empty ? own.trim() : own).png().toBuffer().catch(() => sharp(logo).ensureAlpha().png().toBuffer());
  const { data, info } = await sharp(img).resize(120, 120, { fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  let solid = 0, lum = 0, dark = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128) { const l = 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]; solid++; lum += l; if (l < 95) dark++; }
  const filled = Boolean(ground) || solid > info.width * info.height * 0.93;
  const pale = lum / Math.max(1, solid) > 165 && dark < solid * 0.1 && !filled;
  const chip = filled ? Boolean(ground) : on === "chip" || lum / Math.max(1, solid) < 120 || dark > solid * 0.35, pad = !chip ? 0 : h > 70 ? 14 : 8;
  const fitted = await sharp(img).resize(Math.round(w - pad * 2), Math.round(h - pad * 2), { fit: "inside" }).png().toBuffer({ resolveWithObject: true });
  const cw = fitted.info.width + pad * 2, cx = left(cw), cy = Math.round(y + (h - fitted.info.height) / 2);
  return { right: cx + cw, svg: chip ? `<rect x="${cx}" y="${cy - pad}" width="${cw}" height="${fitted.info.height + pad * 2}" rx="16" fill="${filled ? ground : pale ? "#0f172a" : "#fff"}"/>` : "", image: { input: fitted.data, left: cx + pad, top: cy } };
}

// Two services never get the same drawing: the second one takes the nearest other icon.
const NEAR = { facade: ["structure", "partition"], structure: ["facade", "tools"], glazing: ["partition", "clean"], partition: ["glazing", "office"], office: ["structure", "partition"], ceiling: ["light", "home"], gate: ["structure", "tools"], canopy: ["home", "structure"] };
function ownIcons(services) {
  const used = new Set();
  return services.map((s) => {
    const icon = [s.icon, ...(NEAR[s.icon] || []), "tools", "star"].find((i) => ICONS.includes(i) && !used.has(i)) || "tick";
    used.add(icon);
    return { ...s, icon };
  });
}

// What Botminds may ask for. Anything else is refused, so a wrong brief never becomes a strange picture.
export function cleanBrief(b) {
  const s = (v, n) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n + 1);
  const out = { style: b?.style, headline: s(b?.headline, 70), name: s(b?.name, 60), city: s(b?.city, 24), address: s(b?.address, 120), phone: s(b?.phone, 16), colour: String(b?.colour || "").toLowerCase(), focus: Math.min(1, Math.max(0, Number(b?.focus ?? 0.5) || 0)), label: b?.label ?? "",
    services: (Array.isArray(b?.services) ? b.services : []).slice(0, 6).map((x) => ({ name: s(x?.name, 34), icon: ICONS.includes(x?.icon) ? x.icon : "tick" })).filter((x) => x.name) };
  out.services = ownIcons(out.services);
  if (out.label !== "" && !Object.hasOwn(LABELS, out.label)) return null; // never left out silently
  if (!STYLES.includes(out.style) || !out.name || !out.headline || !/^#[0-9a-f]{6}$/.test(out.colour)) return null;
  if (out.headline.length > 70 || out.name.length > 60 || out.address.length > 120 || !out.services.length || out.services.some((x) => x.name.length > 34)) return null;
  if (out.phone && !/^[+\d][\d ]{7,15}$/.test(out.phone)) return null;
  return out;
}

export async function poster(brief, picture, logo, note = "") {
  const d = DRAW[brief.style](brief, Boolean(logo)), [w, h] = d.size, [x, y, pw, ph] = d.picture.map(Math.round);
  // A collage is made to measure, so that no photo on it is cut by this style.
  if (typeof picture === "function") picture = await picture(pw, ph, d.back);
  const src = sharp(picture).rotate(), m = await sharp(await src.toBuffer()).metadata(), k = Math.max(pw / m.width, ph / m.height), rw = Math.max(pw, Math.round(m.width * k)), rh = Math.max(ph, Math.round(m.height * k));
  let photo = await sharp(await src.toBuffer()).resize(rw, rh, { fit: "fill" }).extract({ left: Math.round((rw - pw) / 2), top: Math.round((rh - ph) * brief.focus), width: pw, height: ph }).png().toBuffer();
  if (d.round) photo = await sharp(photo).composite([{ input: Buffer.from(`<svg width="${pw}" height="${ph}"><rect width="${pw}" height="${ph}" rx="${d.round}"/></svg>`), blend: "dest-in" }]).png().toBuffer();
  const l = await logoLayer(logo, d.logo, brief.name);
  if (d.beside) { const { lines, size } = d.beside; l.svg += lines.map((s, i) => text(s, l.right + 16, 857 + size * 0.36 + (i - (lines.length - 1) / 2) * size * 1.2, size)).join(""); }
  const over = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs>${SH}</defs>${d.svg}${l.svg}${badge(brief, d.picture)}${note ? text(note, w - 14, brief.style === "strip" ? 804 : h - 10, 13, { w: 500, a: "end", c: brief.style === "clean" ? "#5b6472" : "#ffffffb0" }) : ""}</svg>`).render().asPng();
  return sharp({ create: { width: w, height: h, channels: 3, background: d.back } }).composite([{ input: photo, left: x, top: y }, { input: over }, ...(l.image ? [l.image] : [])]).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}
export const tooLong = (e) => e instanceof Unfit;
