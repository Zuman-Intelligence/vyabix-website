// Vyabix: puts 2 to 6 of an owner's photos into one picture. No AI: the photos are only scaled, trimmed at the edges and set side by side.
import sharp from "sharp";

export const MOST = 6; // more than this and each photo gets too small on Google's picture
const TRIM = 1.3, GAP = 10; // at most about a quarter of a photo is trimmed; rather an edge in the background colour than a bigger cut

// Every way to split the photos, in their order, into 1 to n groups.
const groupings = (n) => Array.from({ length: 2 ** (n - 1) }, (_, bits) => {
  const out = [[0]];
  for (let i = 1; i < n; i++) if (bits & (1 << (i - 1))) out.push([i]); else out.at(-1).push(i);
  return out;
});

/** Where each photo goes on a w x h picture: [{ left, top, width, height }]. `shapes` are the photos' width divided by height. */
export function layout(shapes, w, h) {
  let best = null;
  for (const across of [true, false]) { // rows from top to bottom, or columns from left to right
    const [long, deep] = across ? [w, h] : [h, w], shape = (i) => (across ? shapes[i] : 1 / shapes[i]);
    for (const groups of groupings(shapes.length)) {
      const room = deep - GAP * (groups.length - 1), sums = groups.map((g) => g.reduce((s, i) => s + shape(i), 0));
      const natural = groups.map((g, k) => (long - GAP * (g.length - 1)) / sums[k]), total = natural.reduce((s, v) => s + v, 0);
      // Without trimming, the groups would be `total` deep. Stretching or squeezing that to the room is what gets trimmed.
      const ratio = Math.min(TRIM, Math.max(1 / TRIM, room / total)), k = Math.min(1, room / (total * ratio)), used = total * ratio * k;
      const size = groups.map((g, j) => ({ deep: natural[j] * ratio * k, long: (long - GAP * (g.length - 1)) * k }));
      const areas = groups.flatMap((g, j) => g.map((i) => (size[j].long * shape(i) / sums[j]) * size[j].deep));
      // Little trimming, little empty room, and no photo much smaller than the others.
      const cost = Math.abs(Math.log(ratio)) + 1.5 * (1 - areas.reduce((s, a) => s + a, 0) / (w * h)) + 0.35 * Math.log(Math.max(...areas) / Math.min(...areas));
      if (!best || cost < best.cost - 1e-9) best = { cost, across, groups, size, sums, shape, long, deep, used };
    }
  }
  const { across, groups, size, sums, shape, long, deep, used } = best, out = [];
  let at = (deep - used - GAP * (groups.length - 1)) / 2;
  groups.forEach((g, j) => {
    let along = (long - size[j].long - GAP * (g.length - 1)) / 2;
    for (const i of g) {
      const len = (size[j].long * shape(i)) / sums[j], box = across ? [along, at, len, size[j].deep] : [at, along, size[j].deep, len];
      const [left, top] = [Math.max(0, Math.round(box[0])), Math.max(0, Math.round(box[1]))];
      out[i] = { left, top, width: Math.min(w, Math.round(box[0] + box[2])) - left, height: Math.min(h, Math.round(box[1] + box[3])) - top };
      along += len + GAP;
    }
    at += size[j].deep + GAP;
  });
  return out;
}

/** One picture of exactly w x h with every photo on it, in the owner's order. */
export async function collage(photos, w, h, back) {
  const sizes = await Promise.all(photos.map((p) => sharp(p).metadata())), boxes = layout(sizes.map((m) => m.width / m.height), w, h);
  const tiles = await Promise.all(photos.map(async (p, i) => ({ input: await sharp(p).resize(boxes[i].width, boxes[i].height, { fit: "cover" }).toBuffer(), left: boxes[i].left, top: boxes[i].top })));
  return sharp({ create: { width: w, height: h, channels: 3, background: back } }).composite(tiles).png().toBuffer();
}
