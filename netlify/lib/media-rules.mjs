// Vyabix: the fixed rules a finished photo or video must meet before an owner sees it. No AI here: only measuring.
// Google Business Profile (support.google.com/business/answer/6103862, read 31 Dec 2026): photos JPG or PNG, 10 KB to 5 MB,
// at least 250 x 250 (720 x 720 recommended); videos up to 30 seconds, up to 75 MB, 720p or higher.
// Instagram and Facebook take the same tall picture that WhatsApp gets; a reel is 9:16.
import sharp from "sharp";

export const GOOGLE = { minBytes: 10 * 1024, maxBytes: 5 * 1024 * 1024, minSide: 250, goodSide: 720, videoSeconds: 30, videoBytes: 75 * 1024 * 1024, videoLines: 720 };

// Problems with one finished picture, in plain words. An empty list means it may go out.
export async function checkPicture(file, forGoogle = false) {
  const problems = [];
  let m;
  try { m = await sharp(file).metadata(); } catch { return ["The picture cannot be read."]; }
  if (!["jpeg", "png"].includes(m.format)) problems.push(`The picture is ${m.format}, not JPG or PNG.`);
  if (file.length < GOOGLE.minBytes || file.length > GOOGLE.maxBytes) problems.push(`The picture weighs ${Math.round(file.length / 1024)} KB, outside 10 KB to 5 MB.`);
  if (Math.min(m.width, m.height) < (forGoogle ? GOOGLE.goodSide : GOOGLE.minSide)) problems.push(`The picture is only ${m.width} x ${m.height}.`);
  const ratio = m.width / m.height;
  if (forGoogle ? ratio < 1 || ratio > 1.91 : ratio < 0.8 || ratio > 1.91) problems.push(`The picture's shape (${m.width} x ${m.height}) does not suit ${forGoogle ? "Google" : "Instagram and Facebook"}.`);
  return problems;
}

// Problems with one finished video. `v` holds seconds, bytes, width and height, as the video maker measured them.
export function checkVideo(v, forGoogle = true) {
  const problems = [], seconds = Number(v?.seconds), bytes = Number(v?.bytes), lines = Math.min(Number(v?.width), Number(v?.height));
  if (!(seconds > 0)) problems.push("The video's length is not known.");
  else if (forGoogle && seconds > GOOGLE.videoSeconds) problems.push(`The video is ${Math.round(seconds)} seconds; Google takes 30 at most.`);
  if (!(bytes > 0) || bytes > GOOGLE.videoBytes) problems.push("The video is over 75 MB, or its size is not known.");
  if (!(lines >= GOOGLE.videoLines)) problems.push("The video is below 720p.");
  if (!forGoogle && Math.abs(Number(v?.width) / Number(v?.height) - 9 / 16) > 0.02) problems.push("A reel must be 9:16.");
  return problems;
}
