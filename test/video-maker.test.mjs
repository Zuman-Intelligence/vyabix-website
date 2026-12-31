import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, mock, test } from 'node:test';
import ffmpeg from 'ffmpeg-static';
import sharp from 'sharp';

const { calmest, facts, makeVideo, speedFor } = await import('../netlify/lib/video-maker.mjs');
const { music, moods } = await import('../netlify/lib/music.mjs');
const { clean } = await import('../netlify/functions/image-out.mjs');
const env = { WHATSAPP_TOKEN: 'wa', WHATSAPP_PHONE_ID: '99', OPENAI_API_KEY: 'sk-test' }, dir = mkdtempSync(join(tmpdir(), 'vt-'));
const film = (name, size, rate, seconds, voice = true) => {
  const f = join(dir, name + '.mp4');
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate}`, ...(voice ? ['-f', 'lavfi', '-i', 'sine=f=300'] : []), '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', f]);
  return readFileSync(f);
};
const plan = { speed: 'auto', sound: 'music', mood: 'calm', shape: 'wide' }, job = { id: 'v', kind: 'video', trade: 'gates', video: '12345', plan };
const fine = { shows: 'a steel gate', signs: [], children: false, unsafe: false, private: false, useful: true, needs_work: false, faces: false };
let source, type, seen, sent, asked;
beforeEach(() => {
  type = 'video/mp4'; seen = [fine]; sent = []; asked = [];
  mock.method(console, 'error', () => {});
  mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === 'api.openai.com') { asked.push(JSON.parse(init.body)); return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(seen.length > 1 ? seen.shift() : seen[0]) }] }] }); }
    if (u.hostname === 'lookaside.fbsbx.com') return new Response(source);
    if (u.pathname.endsWith('/media')) { const file = init.body.get('file'); sent.push({ type: file.type, data: Buffer.from(await file.arrayBuffer()) }); return Response.json({ id: '555555' }); }
    return Response.json({ url: 'https://lookaside.fbsbx.com/x', mime_type: type, file_size: 1000 });
  });
});
afterEach(() => mock.restoreAll());
const out = async () => { const f = join(dir, 'got.mp4'); writeFileSync(f, sent.at(-1).data); return facts(f); };

test('a small, short video filmed at 60 comes back in 720p, at half speed, with music', async () => {
  source = film('a', '832x464', 60, 5);
  const r = await makeVideo(job, env), got = await out();
  assert.deepEqual([r.state, r.made, r.media_id, r.slow, r.seconds, r.was], ['READY', 'own_video', '555555', 2, 10, '5 s, 464p']);
  assert.deepEqual([Math.min(got.width, got.height), Math.round(got.seconds), got.fps, got.sound], [720, 10, 30, true]);
  assert.equal(sent[0].type, 'video/mp4');
  assert.ok(sent[0].data.length < 15e6);
  assert.equal(r.bytes, sent[0].data.length);
  assert.match(asked[0].input[0].content[0].text, /video, shown here/);
});
test('no slow motion when people are seen, when the owner wants normal speed, or with the own voice', async () => {
  source = film('b', '720x1280', 60, 4);
  seen = [{ ...fine, faces: true }];
  assert.equal((await makeVideo(job, env)).slow, 1);
  seen = [fine];
  assert.equal((await makeVideo({ ...job, plan: { ...plan, speed: 'normal' } }, env)).slow, 1);
  assert.equal((await makeVideo({ ...job, plan: { ...plan, sound: 'keep' } }, env)).slow, 1);
  assert.equal((await out()).sound, true);
  await makeVideo({ ...job, plan: { ...plan, sound: 'none' } }, env);
  assert.equal((await out()).sound, false);
});
test('a video of up to 2 minutes is cut to its calmest 15 seconds; a longer or too small one is sent back', async () => {
  source = film('c', '1280x720', 24, 24, false);
  const r = await makeVideo(job, env);
  assert.deepEqual([r.seconds, r.slow, Math.round((await out()).seconds)], [15, 1, 15]);
  source = film('d', '854x480', 5, 63, false);
  const long = await makeVideo(job, env), got = await out();
  assert.deepEqual([long.state, long.seconds, long.was, Math.round(got.seconds), Math.min(got.width, got.height), sent.length], ['READY', 15, '63 s, 480p', 15, 720, 2]);
  source = film('f2', '480x270', 2, 125, false);
  assert.deepEqual([(await makeVideo(job, env)).why, sent.length], ['video_long', 2]);
  source = film('e', '480x270', 10, 4, false);
  assert.deepEqual([(await makeVideo(job, env)).why, sent.length], ['video_small', 2]);
});
test('a video with a child, or one that nobody could check, is never sent', async () => {
  source = film('f', '1280x720', 24, 3);
  seen = [{ ...fine, children: true }];
  assert.deepEqual([(await makeVideo(job, env)).why, sent.length], ['children', 0]);
  seen = [{ ...fine, children: 'no' }];
  await assert.rejects(makeVideo(job, env), (e) => e.why === 'ai_unclear');
  await assert.rejects(makeVideo(job, { ...env, OPENAI_API_KEY: '' }), (e) => e.why === 'ai_not_set_up' && e.later);
  source = Buffer.from('not a video');
  await assert.rejects(makeVideo(job, env), (e) => e.why === 'video_not_readable');
  assert.equal(sent.length, 0);
});
test('looking at a video makes nothing', async () => {
  source = film('g', '1280x720', 24, 3);
  const r = await makeVideo({ id: 'l', kind: 'look_video', trade: 'gates', video: '12345' }, env);
  assert.deepEqual([r.state, r.made, r.shows, r.was, sent.length], ['READY', 'looked', 'a steel gate', '3 s, 720p', 0]);
});
test('photos become a video, wide or tall, and one bad photo stops it', async () => {
  type = 'image/jpeg'; source = await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#a64' } }).jpeg().toBuffer();
  const slides = { id: 's', kind: 'slides', trade: 'gates', photos: ['11111', '22222', '33333'], plan };
  let r = await makeVideo(slides, env), got = await out();
  assert.deepEqual([r.made, r.seconds, got.width, got.height, got.sound], ['from_photos', 8, 1280, 720, true]);
  r = await makeVideo({ ...slides, photos: ['11111'], plan: { ...plan, shape: 'tall' } }, env); got = await out();
  assert.deepEqual([r.seconds, got.width, got.height], [6, 1080, 1920]);
  assert.ok((await makeVideo({ ...slides, photos: ['1', '2', '3', '4', '5'] }, env)).seconds <= 15);
  seen = [fine, { ...fine, private: true }]; const before = sent.length;
  assert.equal((await makeVideo(slides, env)).why, 'private');
  assert.equal(sent.length, before);
});
test('the calmest part is found, and dark parts are avoided', () => {
  const moves = [...Array(40).fill(20), ...Array(60).fill(2), ...Array(20).fill(20)];
  assert.equal(calmest(moves, [], 30), 10);
  assert.equal(calmest(Array(120).fill(5), [...Array(20).fill(10), ...Array(100).fill(120)], 30), 5);
  assert.deepEqual([speedFor('auto', { seconds: 5, fps: 30 }).slow, speedFor('auto', { seconds: 5, fps: 24 }).slow, speedFor('auto', { seconds: 9, fps: 60 }).slow], [1.25, 1, 1]);
});
test('music: the same seed is the same piece, another seed another one, and nothing clips', () => {
  for (const m of moods) {
    const a = music(m, 6, 'x'), b = music(m, 6, 'y'); let top = 0;
    assert.ok(a.equals(music(m, 6, 'x')) && !a.equals(b));
    for (let i = 44; i < a.length; i += 2) top = Math.max(top, Math.abs(a.readInt16LE(i)));
    assert.ok(top > 20000 && top < 23500, String(top));
  }
});
test('only clear requests are taken', () => {
  assert.ok(clean({ job_id: 'a', kind: 'video', video: '12345' }) && clean({ job_id: 'a', kind: 'slides', photos: ['12345'] }) && clean({ job_id: 'a', kind: 'look_video', video: '12345' }));
  for (const bad of [{ kind: 'video', video: 'x' }, { kind: 'video', video: '12345', plan: { speed: 'fast' } }, { kind: 'slides', photos: [] }, { kind: 'slides', photos: Array(6).fill('12345') }, { kind: 'video', video: '12345', plan: { mood: 'film song' } }]) assert.equal(clean({ job_id: 'a', ...bad }), null);
});
