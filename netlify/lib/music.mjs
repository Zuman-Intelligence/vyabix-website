// Vyabix: our own background music, written by this program from plain sound waves. No recordings, no samples, no existing tune,
// so nobody can claim it. The seed changes the key, the chords and the pattern: another seed is another piece in the same mood.
const RATE = 44100, TAU = 2 * Math.PI;
const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const MOODS = {
  calm: { bpm: [68, 80], beats: 2, chords: [[[50, 57, 62, 66, 69], [47, 54, 59, 62, 69], [43, 55, 59, 62, 66], [45, 52, 57, 61, 64]], [[50, 57, 62, 66, 69], [43, 55, 59, 62, 66], [47, 54, 59, 62, 66], [45, 52, 57, 61, 64]]], patterns: [[1, 2, 4, 3], [1, 3, 2, 4], [2, 1, 3, 4]], beat: "" },
  lively: { bpm: [106, 118], beats: 4, chords: [[[48, 55, 60, 64, 67], [43, 55, 59, 62, 67], [45, 57, 60, 64, 69], [41, 53, 57, 60, 65]], [[48, 55, 60, 64, 67], [45, 57, 60, 64, 69], [41, 53, 57, 60, 65], [43, 55, 59, 62, 67]]], patterns: [[1, 3, 2, 4, 3, 2, 4, 3], [1, 2, 3, 4, 2, 3, 4, 3], [4, 3, 2, 3, 1, 2, 3, 4]], beat: "pop" },
  festive: { bpm: [120, 132], beats: 4, chords: [[[50, 57, 62, 64, 69], [50, 57, 62, 66, 69], [43, 55, 59, 62, 67], [45, 57, 62, 64, 69]], [[50, 57, 62, 66, 69], [43, 55, 59, 62, 67], [50, 57, 62, 64, 69], [45, 57, 61, 64, 69]]], patterns: [[4, 3, 4, 2, 3, 4, 3, 1], [1, 2, 4, 4, 3, 2, 3, 4], [4, 4, 3, 2, 4, 3, 2, 1]], beat: "drum" },
};
export const moods = Object.keys(MOODS);

// The same seed always gives the same numbers.
function dice(text) {
  let a = 2166136261;
  for (const c of String(text)) a = Math.imul(a ^ c.codePointAt(0), 16777619);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A WAV file in stereo, `seconds` long, that fades out at the end. */
export function music(mood, seconds, seed = "") {
  const m = MOODS[mood] || MOODS.calm, roll = dice(mood + seed), pick = (list) => list[Math.floor(roll() * list.length)];
  const bpm = m.bpm[0] + roll() * (m.bpm[1] - m.bpm[0]), up = Math.floor(roll() * 6) - 3, chords = pick(m.chords), pattern = pick(m.patterns);
  const total = Math.floor(seconds * RATE), left = new Float32Array(total), right = new Float32Array(total), beat = 60 / bpm, bar = m.beats * beat;
  const play = (at, length, side, wave) => {
    const from = Math.floor(at * RATE), l = Math.sqrt(1 - side), r = Math.sqrt(1 + side);
    for (let i = 0, n = Math.min(Math.floor(length * RATE), total - from); i < n; i++) { const v = wave(i / RATE); left[from + i] += v * l; right[from + i] += v * r; }
  };
  const edge = (t, length, a, z) => Math.min(1, t / a, Math.max(0, (length - t) / z)); // no clicks at the start and end of a note
  const pad = (at, note, length, side) => { const f = hz(note); play(at, length, side, (t) => 0.05 * edge(t, length, 0.5, 0.7) * [1, 2, 3].reduce((s, k) => s + (Math.sin(TAU * f * k * 0.998 * t) + Math.sin(TAU * f * k * 1.002 * t)) / k ** 2.2, 0)); };
  const pluck = (at, note, side, loud) => { const f = hz(note); play(at, 1.2, side, (t) => loud * edge(t, 1.2, 0.004, 0.08) * [1, 2, 3, 4, 5].reduce((s, k) => s + (Math.sin(TAU * f * k * t) * Math.exp(-t * (3 + 2.2 * k))) / k ** 1.4, 0)); };
  const bass = (at, note, length) => { const f = hz(note); play(at, length, 0, (t) => 0.2 * edge(t, length, 0.008, 0.1) * Math.exp(-t * 1.6) * (Math.sin(TAU * f * t) + 0.25 * Math.sin(2 * TAU * f * t))); };
  const thump = (at, f, loud) => play(at, 0.24, 0, (t) => loud * Math.exp(-t * 16) * Math.sin(TAU * (f * t + 9 * (1 - Math.exp(-t * 32)))));
  const shake = (at, loud) => { let was = 0; play(at, 0.06, 0.3, (t) => { const n = roll() * 2 - 1, v = n - was; was = n; return loud * v * Math.exp(-t * 70); }); };
  for (let i = 0; i * bar < seconds; i++) {
    const c = chords[i % chords.length].map((n) => n + up), at = i * bar, step = bar / pattern.length;
    c.slice(1, 4).forEach((n, k) => pad(at, n, bar + 0.6, (k - 1) * 0.35));
    bass(at, c[0] - (chords[i % chords.length][0] < 48 ? 0 : 12), bar * 0.9);
    pattern.forEach((n, k) => pluck(at + k * step, c[n] + 12, k % 2 ? -0.35 : 0.35, m.beat ? 0.12 : 0.13));
    if (m.beat === "pop") for (let k = 0; k < 8; k++) { if (k % 2 === 0) thump(at + (k * beat) / 2, 48, 0.42); shake(at + (k * beat) / 2, k % 2 ? 0.05 : 0.03); }
    if (m.beat === "drum") for (const [k, f, loud] of [[0, 62, 0.4], [1.5, 110, 0.2], [2, 82, 0.3], [2.5, 110, 0.2], [3, 62, 0.34], [3.5, 124, 0.18]]) thump(at + k * beat, f, loud);
  }
  // A little room around it, a soft start, a slow end, and never too loud.
  const l = left.slice(), r = right.slice(), end = Math.min(1.2, seconds / 3) * RATE;
  for (const [delay, part] of [[0.19, 0.22], [0.31, 0.15], [0.47, 0.09]]) { const d = Math.floor(delay * RATE); for (let i = d; i < total; i++) { left[i] += r[i - d] * part; right[i] += l[i - d] * part; } }
  let top = 0;
  for (const side of [left, right]) for (let i = 0; i < total; i++) { side[i] = Math.tanh(side[i] * 1.1) * Math.min(1, i / 2200) * Math.min(1, (total - i) / end) ** 1.3; top = Math.max(top, Math.abs(side[i])); }
  const wav = Buffer.alloc(44 + total * 4), k = (0.7 * 32767) / (top || 1);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + total * 4, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(total * 4, 40);
  for (let i = 0; i < total; i++) { wav.writeInt16LE(Math.round(left[i] * k), 44 + i * 4); wav.writeInt16LE(Math.round(right[i] * k), 46 + i * 4); }
  return wav;
}
