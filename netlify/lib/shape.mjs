// Vyabix: is the thing in the finished picture still the same shape as in the owner's photo?
// Finds the middle of the photo inside the result, trying many widths and heights, and tells how far one was stretched against the other.
import sharp from "sharp";

const N = 256;

function fft(re, im, inverse) { // in place, length N
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
function fft2(re, im, inverse) {
  const r = new Float64Array(N), m = new Float64Array(N);
  for (let y = 0; y < N; y++) fft(re.subarray(y * N, y * N + N), im.subarray(y * N, y * N + N), inverse);
  for (let x = 0; x < N; x++) {
    for (let y = 0; y < N; y++) { r[y] = re[y * N + x]; m[y] = im[y * N + x]; }
    fft(r, m, inverse);
    for (let y = 0; y < N; y++) { re[y * N + x] = r[y]; im[y * N + x] = m[y]; }
  }
}

// Outlines only, evened out, so that day against evening does not matter.
async function outlines(picture, w, h, crop) {
  let s = sharp(picture).rotate().greyscale();
  if (crop) s = s.extract(crop);
  const d = await s.resize(w, h, { fit: "fill" }).raw().toBuffer(), o = new Float64Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    o[i] = Math.sqrt(Math.hypot(d[i + 1] - d[i - 1], d[i + w] - d[i - w]));
  }
  return o;
}

export async function stretch(before, after) {
  const a = await sharp(before).rotate().toBuffer({ resolveWithObject: true }), b = await sharp(after).rotate().metadata();
  const aw = a.info.width, ah = a.info.height, crop = { left: Math.round(aw * 0.17), top: Math.round(ah * 0.2), width: Math.round(aw * 0.66), height: Math.round(ah * 0.5) };
  const scale = N / Math.max(b.width, b.height), W = Math.round(b.width * scale), H = Math.round(b.height * scale);
  const big = await outlines(after, W, H), re = new Float64Array(N * N), im = new Float64Array(N * N);
  const mean = big.reduce((x, y) => x + y, 0) / big.length;
  const sum = new Float64Array((W + 1) * (H + 1)), sq = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = big[y * W + x] - mean, i = (y + 1) * (W + 1) + x + 1;
    re[y * N + x] = v;
    sum[i] = v + sum[i - 1] + sum[i - W - 1] - sum[i - W - 2]; sq[i] = v * v + sq[i - 1] + sq[i - W - 1] - sq[i - W - 2];
  }
  fft2(re, im, false);
  const box = (t, x, y, w, h) => t[(y + h) * (W + 1) + x + w] - t[y * (W + 1) + x + w] - t[(y + h) * (W + 1) + x] + t[y * (W + 1) + x];
  const fine = await outlines(a.data, crop.width > 700 ? 700 : crop.width, Math.round(crop.height * Math.min(1, 700 / crop.width)), crop).then(() => sharp(a.data).extract(crop).greyscale().png().toBuffer());
  async function score(w, h) {
    if (w > W || h > H || w < 24 || h < 24) return -1;
    const t = await outlines(fine, w, h), m = t.reduce((x, y) => x + y, 0) / t.length, tr = new Float64Array(N * N), ti = new Float64Array(N * N);
    let n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = t[y * w + x] - m; tr[y * N + x] = v; n += v * v; }
    fft2(tr, ti, false);
    for (let i = 0; i < N * N; i++) { const r = re[i] * tr[i] + im[i] * ti[i], q = im[i] * tr[i] - re[i] * ti[i]; tr[i] = r; ti[i] = q; }
    fft2(tr, ti, true);
    let best = -1;
    for (let y = 0; y + h <= H; y++) for (let x = 0; x + w <= W; x++) {
      const s = box(sum, x, y, w, h), v = box(sq, x, y, w, h) - (s * s) / (w * h);
      if (v > 1) best = Math.max(best, tr[y * N + x] / (N * N) / Math.sqrt(v * n));
    }
    return best;
  }
  // First roughly, then closer around the best.
  let best = { s: -1 };
  const base = Math.min(W / aw, H / ah);
  const tryOne = async (z, k) => { const s = await score(Math.round(crop.width * base * z * Math.sqrt(k)), Math.round((crop.height * base * z) / Math.sqrt(k))); if (s > best.s) best = { s, z, k }; };
  for (let z = 0.72; z <= 1.5; z *= 1.06) for (const k of [0.75, 0.82, 0.9, 1, 1.1, 1.2, 1.32]) await tryOne(z, k);
  for (const step of [0.03, 0.012]) { const { z, k } = best; for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (i || j) await tryOne(z * (1 + i * step), k * (1 + j * step)); }
  // How sure we are: 1 is a perfect match.
  return { percent: Math.round((best.k - 1) * 1000) / 10, sure: Math.round(best.s * 100) / 100 };
}
