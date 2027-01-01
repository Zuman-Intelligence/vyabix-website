// Vyabix: improves an owner's video, or makes a short video from their photos. Used by video-work.mjs.
// No AI draws or changes anything here: only size, light, speed, length and sound. What customers see is what the owner filmed.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import { Stop, fromWhatsApp, look, metaFile, toWhatsApp } from "./image-maker.mjs";
import { moods, music } from "./music.mjs";
import { checkVideo } from "./media-rules.mjs";

export const LONGEST = 15; // seconds of a finished video
// Karthik, 31 Dec: a video of up to 2 minutes is cut to its best 15 seconds. Only a longer one goes back to the owner.
export const TOO_LONG = 121;
const SHORT = 8, SMALLEST = 400, HD = 720, PHOTO = 3, FADE = 0.5;

async function run(args, seconds = 240) {
  return new Promise((yes, no) => {
    const p = spawn(ffmpeg, ["-hide_banner", "-nostdin", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let said = "";
    const clock = setTimeout(() => p.kill("SIGKILL"), seconds * 1000);
    p.stderr.on("data", (d) => { said = (said + d).slice(-400000); });
    p.on("error", (e) => { clearTimeout(clock); no(e); });
    p.on("close", (code) => { clearTimeout(clock); yes({ code, said }); });
  });
}
const must = async (args) => { const r = await run(args); if (r.code !== 0) { console.error("The video program stopped:", r.said.split("\n").filter(Boolean).slice(-2).join(" | ").slice(0, 300)); throw new Stop("video_not_readable"); } return r; };

/** Length, size as it is shown, pictures a second, and whether it has sound. */
export async function facts(file) {
  const { said } = await run(["-i", file], 30), time = /Duration: (\d+):(\d+):([\d.]+)/.exec(said), line = said.split("\n").find((l) => /Stream .*Video:/.test(l)) || "", size = /, (\d{2,5})x(\d{2,5})/.exec(line);
  if (!time || !size) throw new Stop("video_not_readable");
  const turned = /rotation of -?(90|270)/.test(said), [w, h] = [Number(size[1]), Number(size[2])];
  return { seconds: time[1] * 3600 + time[2] * 60 + Number(time[3]), width: turned ? h : w, height: turned ? w : h, fps: Number((/([\d.]+) fps/.exec(line) || [])[1]) || 30, sound: /Stream .*Audio:/.test(said) };
}

// How much the picture moves and how bright it is, four times a second. The calmest part of a long video is the one to keep.
async function measure(file) {
  const { said } = await must(["-i", file, "-an", "-vf", "fps=4,scale=160:-2,signalstats,metadata=print", "-f", "null", "-"]);
  const all = (name) => [...said.matchAll(new RegExp(`signalstats\\.${name}=([\\d.]+)`, "g"))].map((m) => Number(m[1]));
  return { light: all("YAVG"), moves: all("YDIF") };
}
export function calmest(moves, light, seconds, keep = LONGEST) {
  const n = keep * 4, last = Math.min(moves.length, Math.floor(seconds * 4)) - n;
  let best = 0, least = Infinity;
  for (let i = 0; i <= last; i += 2) {
    // Dark parts count as restless, so a hand over the lens is not kept.
    const cost = moves.slice(i, i + n).reduce((s, v, k) => s + Math.min(v, 40) + ((light[i + k] ?? 128) < 35 ? 40 : 0), 0);
    if (cost < least - 0.01) { least = cost; best = i; }
  }
  return best / 4;
}

/** What to do with this video: "auto" slows only a short one, and only as far as real pictures last. */
export function speedFor(wish, about) {
  if (wish === "normal" || about.seconds >= SHORT) return { slow: 1, fps: Math.min(30, about.fps) };
  if (about.fps >= 48) return { slow: 2, fps: Math.min(30, about.fps / 2) };
  if (about.fps >= 28) return { slow: 1.25, fps: about.fps / 1.25 };
  return { slow: 1, fps: about.fps };
}

async function sound(plan, seconds, dir, seed) {
  if (plan.sound === "none") return null;
  const file = join(dir, "music.wav");
  await writeFile(file, music(moods.includes(plan.mood) ? plan.mood : "calm", seconds, seed));
  return file;
}
// Small enough for WhatsApp (16 MB) with room to spare, and playable on every phone.
const OUT = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-maxrate", "6M", "-bufsize", "9M", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-map_metadata", "-1"], AAC = ["-c:a", "aac", "-b:a", "160k", "-ar", "48000"];
const EVEN = "loudnorm=I=-16:TP=-1.5:LRA=11";

export async function improve(file, plan, dir, seed = "") {
  const about = await facts(file), side = Math.min(about.width, about.height);
  if (about.seconds > TOO_LONG) throw new Stop("video_long");
  if (side < SMALLEST) throw new Stop("video_small");
  if (about.seconds < 1.5) throw new Stop("video_short");
  const { moves, light } = await measure(file), start = about.seconds > LONGEST + 0.5 ? calmest(moves, light, about.seconds) : 0;
  const keepVoice = plan.sound === "keep" && about.sound, { slow, fps } = speedFor(keepVoice ? "normal" : plan.speed, about);
  const seconds = Math.min(LONGEST, (about.seconds - start) * slow), mean = light.reduce((s, v) => s + v, 0) / (light.length || 1);
  // At least 720 on the short side, never more than 1080. Only a dull video is made brighter.
  const k = Math.min(1080, Math.max(HD, side)) / side, even = (v) => 2 * Math.round((v * k) / 2), lift = Math.max(0, Math.min(0.09, (120 - mean) / 500));
  const steps = [`setpts=${slow}*(PTS-STARTPTS)`, `fps=${fps}`, ...(k > 1.05 ? ["hqdn3d=1.5:1.5:4:4"] : []), `scale=${even(about.width)}:${even(about.height)}:flags=lanczos`, "setsar=1", ...(k > 1.05 ? ["unsharp=5:5:0.8:5:5:0"] : []), `eq=brightness=${lift.toFixed(3)}:contrast=${lift ? "1.05" : "1.02"}`];
  const track = await sound(plan, seconds, dir, seed), out = join(dir, "out.mp4");
  const hear = !track ? (keepVoice ? ["-map", "0:a:0", ...AAC] : ["-an"]) : ["-map", "[a]", ...AAC];
  // The owner's voice stays in front, with the music low under it.
  const mix = !track ? "" : keepVoice ? `;[0:a:0]${EVEN}[v];[1:a]volume=0.16[m];[v][m]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.9[a]` : `;[1:a]${EVEN}[a]`;
  await must([...(start ? ["-ss", String(start)] : []), "-i", file, ...(track ? ["-i", track] : []), "-filter_complex", `[0:v:0]${steps.join(",")}[o]${mix}`, "-map", "[o]", ...hear, "-t", seconds.toFixed(3), ...OUT, out]);
  return { file: out, done: { seconds: Math.round(seconds), side: Math.min(even(about.width), even(about.height)), slow, from: start, was: `${Math.round(about.seconds)} s, ${side}p` } };
}

/** One to five photos become a short film: each photo is shown whole and moves slowly closer. */
export async function slides(photos, plan, dir, seed = "") {
  const [W, H] = plan.shape === "tall" ? [1080, 1920] : [1280, 720], each = photos.length === 1 ? 6 : Math.min(PHOTO, (LONGEST + FADE * (photos.length - 1)) / photos.length), seconds = each * photos.length - FADE * (photos.length - 1);
  const args = [], graph = [], frames = Math.round(each * 30);
  for (const [i, p] of photos.entries()) {
    const f = join(dir, `p${i}.jpg`);
    await writeFile(f, p);
    args.push("-i", f);
    // Drawn at twice the size first: the slow movement stays smooth.
    graph.push(`[${i}:v]split[a${i}][b${i}];[a${i}]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=30,eq=brightness=-0.18,scale=${W * 2}:${H * 2}[g${i}];[b${i}]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=decrease:flags=lanczos[f${i}];[g${i}][f${i}]overlay=(W-w)/2:(H-h)/2,zoompan=z='${i % 2 ? `1.07-0.07*on/${frames}` : `1+0.07*on/${frames}`}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=30,setsar=1,format=yuv420p[s${i}]`);
  }
  let last = "s0";
  for (let i = 1; i < photos.length; i++) { graph.push(`[${last}][s${i}]xfade=transition=fade:duration=${FADE}:offset=${((each - FADE) * i).toFixed(3)}[x${i}]`); last = `x${i}`; }
  const track = await sound(plan, seconds, dir, seed), out = join(dir, "out.mp4");
  if (track) { args.push("-i", track); graph.push(`[${photos.length}:a]${EVEN}[a]`); }
  await must([...args, "-filter_complex", graph.join(";"), "-map", `[${last}]`, ...(track ? ["-map", "[a]", ...AAC] : ["-an"]), "-t", seconds.toFixed(3), ...OUT, out]);
  return { file: out, done: { seconds: Math.round(seconds), side: Math.min(W, H), slow: 1, from: 0, was: `${photos.length} photo${photos.length > 1 ? "s" : ""}` } };
}

/** Six moments of the video on one picture, for the check of what it shows. */
export async function moments(file, dir) {
  const { seconds } = await facts(file), out = join(dir, "look.jpg");
  await must(["-i", file, "-an", "-vf", `fps=${(6 / Math.max(1, seconds)).toFixed(4)}:round=up,scale=640:640:force_original_aspect_ratio=decrease,pad=640:640:(ow-iw)/2:(oh-ih)/2,tile=3x2`, "-frames:v", "1", "-q:v", "3", out]);
  return readFile(out);
}

export async function makeVideo(job, env) {
  const dir = await mkdtemp(join(tmpdir(), "vyabix-")), ai = Boolean(String(env.OPENAI_API_KEY || "").trim());
  try {
    // Nothing goes out unseen: without the check of what it shows, no video is made.
    if (!ai) throw new Stop("ai_not_set_up", true);
    let source, photos, seen, was;
    if (job.kind === "slides") {
      photos = await Promise.all(job.photos.map((id) => fromWhatsApp(id, env)));
      for (const p of photos) { const one = await look(p, job.trade, env); seen = { ...one, shows: [seen?.shows, one.shows].filter(Boolean).join(" ").slice(0, 400), signs: [...(seen?.signs || []), ...one.signs].slice(0, 6) }; if (one.why) break; }
    } else {
      source = join(dir, "in.mp4");
      await writeFile(source, await metaFile(job.video, env, "video/"));
      const about = await facts(source), side = Math.min(about.width, about.height);
      was = `${Math.round(about.seconds)} s, ${side}p`;
      if (about.seconds > TOO_LONG || side < SMALLEST) return { state: "NOT_USABLE", why: about.seconds > TOO_LONG ? "video_long" : "video_small", was, shows: "", signs: [] };
      seen = await look(await moments(source, dir), job.trade, env, true);
    }
    // Phone numbers seen in the video go back too: the owner confirms one that is not their own (Karthik, 31 Dec).
    const said = { shows: seen.shows, signs: seen.signs, phones: seen.phones || [], people: seen.faces, ...(was ? { was } : {}) };
    if (seen.why) return { ...said, state: "NOT_USABLE", why: seen.why };
    if (job.kind === "look_video") return { ...said, state: "READY", made: "looked" };
    const { file, done } = photos ? await slides(photos, job.plan, dir, job.id) : await improve(source, seen.faces && job.plan.speed === "auto" ? { ...job.plan, speed: "normal" } : job.plan, dir, job.id);
    // The validator's video rule (media-rules.mjs) on the finished video: what breaks Google's rules never reaches the owner (Siva, 31 Dec).
    const data = await readFile(file), made = await facts(file), problems = checkVideo({ ...made, bytes: data.length });
    if (problems.length) return { ...said, ...done, bytes: data.length, state: "NOT_PASSED", check: { problems } };
    return { ...said, ...done, bytes: data.length, state: "READY", made: photos ? "from_photos" : "own_video", media_id: await toWhatsApp(data, env, "video/mp4", "post.mp4") };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
