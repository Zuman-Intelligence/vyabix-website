import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import sharp from 'sharp';

const { make, sizeFor } = await import('../netlify/lib/image-maker.mjs');
const env = { WHATSAPP_TOKEN: 'wa', WHATSAPP_PHONE_ID: '99', OPENAI_API_KEY: ' sk-test ' };
const brief = { style: 'evening', headline: 'Fresh cuts', name: 'Highlights', city: '', address: '', phone: '98765 43210', colour: '#a12bc4', focus: 0.5, services: [{ name: 'Hair cut', icon: 'scissors' }, { name: 'Facial', icon: 'leaf' }] };
const photoJob = { id: 'p', kind: 'photo', look: 'natural', brief, trade: 'salon', photo: '12345', logo: '' };
const posterJob = { ...photoJob, kind: 'poster', photo: '' };
const fine = { shows: 'a chair', children: false, unsafe: false, private: false, useful: true, needs_work: true, faces: false };
// A picture with enough detail for the measuring to recognise it.
const picture = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="800" height="1000" fill="#dde"/>${Array.from({ length: 40 }, (_, i) => `<rect x="${(i * 197) % 700}" y="${(i * 331) % 900}" width="${40 + (i * 37) % 90}" height="${30 + (i * 53) % 110}" fill="hsl(${i * 47},60%,${25 + (i * 13) % 50}%)"/>`).join('')}</svg>`)).jpeg().toBuffer();

let calls, checks, verdicts, draw, sent, lost;
// The validator's own questions (frame, judge, banner) have their own answers; unset, they pass.
const PASS = { frame: { tilt: 0, left: 0, top: 0, right: 0, bottom: 0 }, judge: { better: 2, done: [], worse: [] }, banner: { name: true, phone: false, wrong: [] } };
const said = (value, extra = {}) => Response.json({ status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: typeof value === 'string' ? value : JSON.stringify(value) }] }], ...extra });
const drawn = () => Response.json({ data: [{ b64_json: picture.toString('base64') }] });
const refused = (status, code) => Response.json({ error: { code } }, { status });
beforeEach(() => {
  calls = []; checks = []; verdicts = {}; sent = []; lost = 0; draw = drawn;
  mock.method(console, 'error', () => {});
  mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = new URL(url), body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ path: u.pathname, auth: init.headers?.Authorization, body });
    if (u.hostname === 'api.openai.com') {
      const name = body?.text?.format?.name;
      if (PASS[name]) { const r = (verdicts[name] || []).shift() ?? PASS[name]; return r instanceof Response ? r : said(r); }
      const r = u.pathname === '/v1/responses' ? checks.shift() : draw(); return r instanceof Response ? r : said(r);
    }
    if (u.hostname === 'lookaside.fbsbx.com') return new Response(picture);
    if (u.pathname.endsWith('/media')) { sent.push(Buffer.from(await init.body.get('file').arrayBuffer())); return sent.length === lost ? refused(500, '') : Response.json({ id: String(555554 + sent.length) }); }
    return Response.json({ url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/jpeg', file_size: 1000 });
  });
});
afterEach(() => mock.restoreAll());
const to = (path) => calls.filter((c) => c.path === path);

test('a poster is drawn once, checked, and sent to WhatsApp', async () => {
  checks = [{ text: false, people: false, unsafe: false }];
  const r = await make(posterJob, env);
  assert.deepEqual([r.state, r.made, r.tries, r.media_id], ['READY', 'ai_poster', 1, '555555']);
  const [{ body, auth }] = to('/v1/images/generations');
  assert.equal(auth, 'Bearer sk-test');
  assert.deepEqual([body.model, body.quality, body.size, body.n], ['gpt-image-2.6-sunburst', 'high', '1024x1280', 1]);
  assert.ok(!body.prompt.includes('Highlights') && !body.prompt.includes('98765'), 'the name and phone never go to the model');
  assert.equal(to('/v1/responses')[0].body.store, false);
});
test('a poster picture with letters in it is drawn again, and after two tries the plain background is used', async () => {
  checks = [{ text: true, people: false, unsafe: false }, { text: false, people: false, unsafe: false }];
  assert.deepEqual([(await make(posterJob, env)).made, to('/v1/images/generations').length], ['ai_poster', 2]);
  checks = [{ text: true, people: false, unsafe: false }, { text: false, people: true, unsafe: false }];
  const r = await make(posterJob, env);
  assert.deepEqual([r.made, r.tries, r.state], ['plain_poster', 2, 'READY']);
});
test('no credit left: one call, then the plain background', async () => {
  draw = () => refused(429, 'insufficient_quota');
  const r = await make(posterJob, env);
  assert.deepEqual([r.made, r.tries, r.notes], ['plain_poster', 1, ['ai_not_set_up']]);
});
for (const why of ['children', 'unsafe', 'private']) test(`a photo with "${why}" is refused before any editing`, async () => {
  checks = [{ ...fine, [why]: true }];
  const r = await make(photoJob, env);
  assert.deepEqual([r.state, r.why, r.media_id], ['NOT_USABLE', why, undefined]);
  assert.equal(to('/v1/images/edits').length, 0);
  assert.ok(!calls.some((c) => c.path.endsWith('/media')));
});
test('when the check gives no clear answer the photo is not used', async () => {
  for (const bad of [said('sorry'), said(fine, { status: 'incomplete' }), refused(500), refused(401, 'invalid_api_key'), said({ ...fine, children: 'no' })]) {
    checks = [bad];
    await assert.rejects(make(photoJob, env), (e) => e.later === true && ['ai_unclear', 'ai_busy', 'ai_not_set_up'].includes(e.why));
  }
  assert.ok(!calls.some((c) => c.path.endsWith('/media')));
});
test('an edited photo is used only when nothing in it changed', async () => {
  checks = [fine, { changed: [] }];
  let r = await make(photoJob, env);
  assert.deepEqual([r.made, r.tries], ['ai_photo', 1]);
  const { body } = to('/v1/images/edits')[0];
  assert.match(body.images[0].image_url, /^data:image\/jpeg;base64,/);
  assert.deepEqual([body.size, body.complexity], ['1024x1280', 'low']);
  checks = [fine, { changed: ['sign'] }, { real: [1], minor: [] }, { changed: ['door'] }, { real: [1], minor: [] }];
  r = await make(photoJob, env);
  assert.deepEqual([r.made, r.tries], ['own_photo', 2]);
  draw = () => refused(400, 'moderation_blocked'); checks = [fine];
  r = await make(photoJob, env);
  assert.deepEqual([r.made, r.notes], ['own_photo', ['ai_no_picture', 'ai_no_picture']]);
});
test('without a key nothing goes to OpenAI and the answer says nobody looked', async () => {
  const r = await make(photoJob, { ...env, OPENAI_API_KEY: '' });
  assert.equal(r.made, 'own_photo'); assert.match(r.notes[0], /Nobody has looked/);
  assert.equal((await make(posterJob, { ...env, OPENAI_API_KEY: '' })).made, 'plain_poster');
  assert.ok(!calls.some((c) => c.path.startsWith('/v1/')));
});
test('every style suits WhatsApp, Instagram and Facebook, and comes with a wide one for Google', async () => {
  const { STYLES } = await import('../netlify/lib/poster.mjs');
  for (const style of STYLES) {
    checks = [{ text: false, people: false, unsafe: false }]; sent = []; calls = [];
    const r = await make({ ...posterJob, brief: { ...brief, style } }, env), all = await Promise.all(sent.map((f) => sharp(f).metadata()));
    assert.deepEqual([r.media_id, r.media_id_google, sent.length], style === 'strip' ? ['555555', '555555', 1] : ['555555', '555556', 2], style);
    assert.equal(to('/v1/images/generations').length, 1, 'one AI picture for both');
    for (const [i, m] of all.entries()) {
      assert.deepEqual([m.format, m.space, m.channels], ['jpeg', 'srgb', 3]);
      assert.ok(m.width / m.height >= 0.8 && m.width / m.height <= 1.91 && m.width >= 720 && m.width <= 1440 && m.height >= 720, 'shape for Instagram and Google');
      assert.ok(sent[i].length > 10240 && sent[i].length < 5e6, 'weight for WhatsApp and Google');
    }
    assert.deepEqual([all.at(-1).width, all.at(-1).height], [1200, 900]);
  }
});
test('the Google version never shows the phone or address, and losing it does not lose the post', async () => {
  const { poster } = await import('../netlify/lib/poster.mjs'), strip = { ...brief, style: 'strip' };
  assert.deepEqual(await poster({ ...strip, address: '1 Main Road' }, picture, null, ''), await poster({ ...strip, phone: '' }, picture, null, ''));
  checks = [{ text: false, people: false, unsafe: false }]; lost = 2;
  const r = await make(posterJob, env);
  assert.deepEqual([r.state, r.media_id, r.media_id_google], ['READY', '555555', undefined]);
  assert.match(r.notes.at(-1), /No Google version/);
});
test('sizes follow the photo within what OpenAI accepts', () => {
  for (const [w, h] of [[2048, 1536], [1080, 1920], [2048, 900], [500, 500]]) {
    const [a, b] = sizeFor(w, h).split('x').map(Number);
    assert.ok(a % 16 === 0 && b % 16 === 0 && a * b >= 655360 && a * b <= 8294400 && Math.abs(a / b / (w / h) - 1) < 0.02);
  }
  assert.equal(sizeFor(2048, 400), '');
});
test('on the Google version a long name never runs into the services', async () => {
  const { poster } = await import('../netlify/lib/poster.mjs'), grey = await sharp({ create: { width: 1200, height: 814, channels: 3, background: '#888' } }).png().toBuffer();
  const services = ['Front Elevation', 'ACP Cladding', 'Structural Glazing'].map((name) => ({ name, icon: 'tick' }));
  for (const name of ['UNIVERSAL ASSOCIATES', 'Sri Venkateswara Interior Works', 'Asha']) {
    const { data, info } = await sharp(await poster({ ...brief, style: 'strip', name, services }, grey, null, '')).extract({ left: 0, top: 822, width: 1200, height: 74 }).greyscale().raw().toBuffer({ resolveWithObject: true });
    let gap = 0, widest = 0, inside = false;
    for (let x = 0; x < 1200; x++) {
      const ink = Array.from({ length: info.height }, (_, y) => data[(y * 1200 + x) * info.channels]).some((v) => v > 120);
      if (ink) { if (inside) widest = Math.max(widest, gap); inside = true; gap = 0; } else gap++;
    }
    assert.ok(widest >= 30, `${name}: ${widest} px between the name and the services`);
  }
});
test('"look" only describes the photo: nothing is drawn or sent', async () => {
  checks = [{ ...fine, shows: 'ACP front with glass', signs: ['Highlights'] }];
  let r = await make({ id: 'l', kind: 'look', trade: 'interior', photo: '12345' }, env);
  assert.deepEqual([r.state, r.shows, r.signs, r.media_id], ['READY', 'ACP front with glass', ['Highlights'], undefined]);
  checks = [{ ...fine, signs: [], children: true }];
  r = await make({ id: 'l', kind: 'look', trade: 'interior', photo: '12345' }, env);
  assert.deepEqual([r.state, r.why], ['NOT_USABLE', 'children']);
  assert.ok(!calls.some((c) => /images|media$/.test(c.path)));
  await assert.rejects(make({ id: 'l', kind: 'look', trade: '', photo: '12345' }, { ...env, OPENAI_API_KEY: '' }), (e) => e.why === 'ai_not_set_up');
});
test('"Design concept" is written on both pictures when asked for, and an unknown label is refused', async () => {
  const { STYLES, cleanBrief, poster } = await import('../netlify/lib/poster.mjs');
  assert.equal(cleanBrief(brief).label, ''); assert.equal(cleanBrief({ ...brief, label: 'concept' }).label, 'concept');
  for (const label of ['finished', 'toString', 1, {}, ['concept', 'x']]) assert.equal(cleanBrief({ ...brief, label }), null);
  for (const style of STYLES) assert.notDeepEqual(await poster({ ...brief, style, label: 'concept' }, picture, null, ''), await poster({ ...brief, style }, picture, null, ''), style);
  checks = [fine];
  const r = await make({ ...photoJob, look: 'none', brief: cleanBrief({ ...brief, label: 'concept' }) }, env);
  assert.deepEqual([r.made, r.tries, sent.length], ['own_photo', 0, 2]);
  assert.deepEqual(sent[1], await poster({ ...cleanBrief({ ...brief, label: 'concept' }), style: 'strip' }, await sharp(picture).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 93 }).toBuffer(), null, ''));
});
test('the logo from sign-up is read from this website, and a missing one is not a problem', async () => {
  const asked = [], job = { ...posterJob, logo: 'site:reg-1' };
  checks = [{ text: false, people: false, unsafe: false }];
  let r = await make(job, env, async (id) => { asked.push(id); return picture; });
  assert.deepEqual([asked, r.state, r.notes], [['reg-1'], 'READY', []]);
  checks = [{ text: false, people: false, unsafe: false }];
  r = await make(job, env, async () => null);
  assert.equal(r.state, 'READY'); assert.match(r.notes[0], /logo could not/);
});
test('a claimed change is looked at twice: only a real one that matters refuses the edit', async () => {
  checks = [fine, { changed: ['A tooth graphic was added', 'The water tank is gone'] }, { real: [2], minor: [2] }];
  let r = await make(photoJob, env);
  assert.deepEqual([r.made, r.tries, r.notes], ['ai_photo', 1, []]);
  assert.equal(to('/v1/responses').filter((c) => c.body.text.format.name === 'answer').at(-1).body.input[0].content.length, 5, 'both halves of both pictures');
  checks = [fine, { changed: ['A person was added', 'A wire is gone'] }, { real: [1, 2], minor: [2] }, { changed: ['Sign differs'] }, { real: [1], minor: [] }];
  r = await make(photoJob, env);
  assert.deepEqual([r.made, r.tries], ['own_photo', 2]);
  assert.match(r.notes[0], /person/); assert.doesNotMatch(r.notes[0], /wire/);
  checks = [fine, { changed: ['Door differs'] }, said('hm'), { changed: ['Door differs'] }, { real: 'no', minor: [] }];
  r = await make(photoJob, env);
  assert.deepEqual([r.made, r.notes], ['own_photo', ['ai_unclear', 'ai_unclear']], 'no clear answer is never a yes');
});
test('every claimed change gets the second look, however many there are', async () => {
  const many = [...Array.from({ length: 7 }, (_, i) => `Wire ${i + 1} is gone`), 'A person was added'];
  checks = [fine, { changed: many }, { real: [1, 2, 3, 4, 5, 6, 7, 8], minor: [1, 2, 3, 4, 5, 6, 7] }, { changed: [] }];
  const r = await make(photoJob, env);
  assert.deepEqual([r.made, r.tries], ['ai_photo', 2]);
  assert.match(r.notes[0], /person/); assert.doesNotMatch(r.notes[0], /Wire/);
});
test('one service is enough, and no two services share a drawing', async () => {
  const { cleanBrief, poster } = await import('../netlify/lib/poster.mjs');
  const one = cleanBrief({ ...brief, services: [{ name: 'Front elevation', icon: 'facade' }] });
  assert.equal(one.services.length, 1); assert.equal(cleanBrief({ ...brief, services: [] }), null);
  for (const style of ['evening', 'gold', 'split', 'clean', 'card', 'bold']) assert.ok((await poster({ ...one, style }, picture, null, '')).length > 1000, style);
  const icons = cleanBrief({ ...brief, services: ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ name, icon: 'facade' })) }).services.map((s) => s.icon);
  assert.equal(icons[0], 'facade'); assert.equal(new Set(icons).size, 6);
});

// The validator (31 Dec 2026): what is asked is done or said, an edit nobody can see is not called AI, and nothing goes out unchecked.
test('D5\'s fixes reach the AI edit, and the AI is told to leave walls and every building surface alone', async () => {
  checks = [fine, { changed: [] }];
  const r = await make({ ...photoJob, fixes: ['brighten', 'remove clutter'] }, env), { prompt } = to('/v1/images/edits')[0].body;
  assert.match(prompt, /dark parts brighter/); assert.match(prompt, /clutter lying around/);
  assert.match(prompt, /Never repaint, patch, smooth or clean a wall/);
  assert.equal(r.made, 'ai_photo'); assert.ok(r.changed.some((c) => /clutter removed/.test(c)));
  assert.deepEqual(r.check.missed, ['brighten', 'remove clutter'], 'what the validator could not see is said, not claimed');
  assert.match(to('/v1/responses').find((c) => c.body.text.format.name === 'answer' && /first picture is a real photo/.test(c.body.input[0].content[0].text)).body.input[0].content[0].text, /patched, painted or smoothed/);
});
test('an edit that changed too little, or looks worse, is tried again, then our own light touch is used without the AI label', async () => {
  checks = [fine, { changed: [] }, { changed: [] }];
  verdicts = { judge: [{ better: 0, done: [], worse: [] }, { better: 2, done: [], worse: ['plastic-looking floor'] }] };
  const r = await make(photoJob, env);
  assert.deepEqual([r.made, r.tries, r.state], ['own_photo', 2, 'READY']);
  assert.match(r.refused[0], /too little/); assert.match(r.refused[1], /plastic-looking floor/);
  assert.match(to('/v1/images/edits')[1].body.prompt, /too little/, 'the second try hears why');
  assert.deepEqual(r.changed, ['light and colour touched up, without AI']);
});
test('only what was really done is listed as changed; a refused try is listed apart', async () => {
  checks = [fine, { changed: ['The wall patch was smoothed'] }, { real: [1], minor: [] }, { changed: [] }];
  const r = await make(photoJob, env);
  assert.equal(r.made, 'ai_photo');
  assert.ok(!r.changed.join(' ').includes('wall'), 'the refused try never reads as done');
  assert.match(r.refused[0], /Try 1 refused: These were changed: The wall patch was smoothed/);
});
test('crop and straighten are done by our program, within limits; a bigger ask is not done', async () => {
  checks = [fine, { changed: [] }];
  verdicts = { frame: [{ tilt: 2.5, left: 0.05, top: 0, right: 0.05, bottom: 0 }] };
  let r = await make({ ...photoJob, fixes: ['crop', 'straighten'] }, env);
  assert.deepEqual(r.changed.slice(0, 2), ['cropped the edges', 'straightened by 2.5 degrees']);
  const sizes = to('/v1/images/edits')[0].body.size.split('x').map(Number);
  assert.ok(sizes[0] / sizes[1] < 800 / 1000, 'the edited photo is the cropped one');
  checks = [fine, { changed: [] }];
  verdicts = { frame: [{ tilt: 15, left: 0.3, top: 0, right: 0, bottom: 0 }] };
  r = await make({ ...photoJob, fixes: ['crop', 'straighten'] }, env);
  assert.ok(!r.changed.some((c) => /cropped|straightened/.test(c)));
  const { inside } = await import('../netlify/lib/image-maker.mjs'), [w, h] = inside(800, 1000, (3 * Math.PI) / 180);
  assert.ok(w < 800 && h < 1000 && w > 700 && h > 900);
});
test('words on the Google picture that cannot be read, or a phone number there, stop the image: nothing is sent', async () => {
  checks = [fine, { changed: [] }];
  verdicts = { banner: [{ name: false, phone: true, wrong: ['Glas Partitons'] }] };
  const r = await make(photoJob, env);
  assert.deepEqual([r.state, r.why, r.check.passed, sent.length, r.media_id], ['NOT_PASSED', 'check_failed', false, 0, undefined]);
  assert.equal(r.check.problems.length, 3);
  checks = [fine, { changed: [] }];
  verdicts = { banner: [said('hm')] };
  const ok = await make(photoJob, env);
  assert.deepEqual([ok.state, ok.check.passed], ['READY', true], 'an unclear reading of our own words is noted, never a stop');
  assert.match(ok.check.unchecked, /ai_unclear/);
});
test('the Google picture is not checked for the headline, because it never carries one', async () => {
  checks = [fine, { changed: [] }];
  verdicts = { banner: [{ name: true, headline: false, phone: false, wrong: [] }] };
  const r = await make(photoJob, env);
  assert.deepEqual([r.state, r.check.passed], ['READY', true]);
});
test('with a logo, the Google picture still has the shop\'s name written next to it', async () => {
  const { cleanBrief, poster, tooLong } = await import('../netlify/lib/poster.mjs');
  const sign = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><circle cx="150" cy="150" r="140" fill="#c0392b"/></svg>')).png().toBuffer();
  const wordmark = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="300"><rect width="1200" height="300" fill="#0b3d91"/></svg>')).png().toBuffer();
  // White letters on the dark strip, between the logo and the services on the right.
  const white = async (name, logo) => {
    const { data } = await sharp(await poster(cleanBrief({ ...brief, style: 'strip', name }), picture, logo)).extract({ left: 190, top: 822, width: 420, height: 74 }).greyscale().raw().toBuffer({ resolveWithObject: true });
    return data.filter((v) => v > 200).length;
  };
  for (const logo of [sign, wordmark]) for (const name of ['Universal Associates', 'Sri Venkateswara Aluminium and Glass Interior Works Tiruppur']) assert.ok(await white(name, logo) > 1000, name);
  await assert.rejects(poster({ ...cleanBrief({ ...brief, style: 'strip' }), name: 'W'.repeat(60) }, picture, sign), tooLong, 'never a picture without the name');
});
const four = { ...photoJob, photo: '11111', photos: ['11111', '22222', '33333', '44444'] };
test('the shop\'s own logo is only made smaller: its colours stay, and nothing is invented when there is none', async () => {
  const { cleanBrief, poster } = await import('../netlify/lib/poster.mjs');
  const svg = (s) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300">${s}</svg>`)), strip = (logo, name = 'Universal Associates') => poster(cleanBrief({ ...brief, style: 'strip', name }), picture, logo);
  const colours = async (jpg, box) => { const { data, info } = await sharp(jpg).extract(box).raw().toBuffer({ resolveWithObject: true }); return (x, y) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)]; };
  const near = (got, want, what) => assert.ok(got.every((v, i) => Math.abs(v - want[i]) < 24), `${what}: ${got}`);
  // A green sign on a white background, as a JPG: the card is white as in the file, and the sign stays green.
  const white = await svg('<rect width="600" height="300" fill="#fff"/><rect x="200" y="50" width="200" height="200" fill="#118844"/>').jpeg().toBuffer();
  let at = await colours(await strip(white), { left: 36, top: 822, width: 70, height: 70 });
  near(at(4, 35), [255, 255, 255], 'its own white background'); near(at(35, 35), [17, 136, 68], 'the green sign');
  // Two colours from edge to edge: no card in a colour that the logo does not have there.
  const two = await svg('<rect width="300" height="300" fill="#ff8800"/><rect x="300" width="300" height="300" fill="#0088ff"/>').png().toBuffer();
  at = await colours(await strip(two), { left: 36, top: 822, width: 140, height: 70 });
  near(at(4, 35), [255, 136, 0], 'left edge'); near(at(135, 35), [0, 136, 255], 'right edge');
  // No logo: only the name, also a long one. Everything left of it is the plain strip.
  for (const name of ['Universal Associates', 'Sri Venkateswara Aluminium and Glass Interior Works Tiruppur']) { at = await colours(await strip(null, name), { left: 0, top: 822, width: 34, height: 70 }); near(at(20, 35), [11, 24, 41], 'plain strip'); }
});
test('photos sent together become one collage, without AI drawing, and both pictures are made', async () => {
  checks = [fine, fine, fine, fine];
  const r = await make(four, env);
  assert.deepEqual([r.state, r.made, r.photos, r.left_out, sent.length], ['READY', 'collage', four.photos, undefined, 2]);
  assert.equal(to('/v1/images/edits').length + to('/v1/images/generations').length, 0);
  assert.match(r.shows, /^4 photos in one picture\. 1\) a chair 2\)/);
});
test('a photo that may not be used is left out of the collage; one left is a normal picture, none left is refused', async () => {
  checks = [fine, { ...fine, children: true }, fine, fine];
  let r = await make(four, env);
  assert.deepEqual([r.made, r.photos.length, r.left_out.map((x) => x.why)], ['collage', 3, ['children']]);
  checks = [{ ...fine, private: true }, { ...fine, unsafe: true }, { ...fine, useful: false }, fine, fine];
  r = await make({ ...four, look: 'none' }, env);
  assert.deepEqual([r.state, r.made, r.left_out.length], ['READY', 'own_photo', 3]);
  const before = sent.length;
  checks = four.photos.map(() => ({ ...fine, children: true }));
  r = await make(four, env);
  assert.deepEqual([r.state, r.why, r.left_out.length, sent.length], ['NOT_USABLE', 'children', 4, before]);
  const many = Array.from({ length: 8 }, (_, i) => String(11111 + i)); checks = many.map(() => fine);
  r = await make({ ...four, photos: many }, env);
  assert.deepEqual([r.photos.length, r.left_out], [6, [{ id: many[6], why: 'too_many' }, { id: many[7], why: 'too_many' }]]);
});
test('every photo stands on the collage, in order, whole apart from a small trim', async () => {
  const { layout, collage } = await import('../netlify/lib/collage.mjs'), shapes = [9 / 16, 3 / 4, 1, 4 / 3, 16 / 9];
  for (const [w, h] of [[1200, 814], [984, 780]]) for (let n = 2; n <= 6; n++) for (let k = 0; k < 40; k++) {
    const mine = Array.from({ length: n }, (_, i) => shapes[(k * (i + 3) + i * i) % 5]), boxes = layout(mine, w, h);
    boxes.forEach((b, i) => {
      assert.ok(b.left >= 0 && b.top >= 0 && b.left + b.width <= w && b.top + b.height <= h, 'inside');
      const cut = b.width / b.height / mine[i]; assert.ok(Math.max(cut, 1 / cut) < 1.35, 'little is trimmed');
      boxes.slice(i + 1).forEach((c) => assert.ok(b.left + b.width <= c.left || c.left + c.width <= b.left || b.top + b.height <= c.top || c.top + c.height <= b.top, 'never over each other'));
    });
  }
  const colours = [[200, 0, 0], [0, 200, 0], [0, 0, 200], [200, 200, 0]], sizes = [[600, 800], [800, 600], [500, 500], [900, 500]];
  const photos = await Promise.all(sizes.map(([width, height], i) => sharp({ create: { width, height, channels: 3, background: { r: colours[i][0], g: colours[i][1], b: colours[i][2] } } }).png().toBuffer()));
  const out = await collage(photos, 1200, 814, '#0b1829'), boxes = layout(sizes.map(([a, b]) => a / b), 1200, 814);
  for (const [i, b] of boxes.entries()) {
    const px = await sharp(out).extract({ left: b.left + (b.width >> 1), top: b.top + (b.height >> 1), width: 1, height: 1 }).removeAlpha().raw().toBuffer();
    assert.deepEqual([...px], colours[i]);
  }
});
test('what Botminds may send for a collage', async () => {
  const { clean } = await import('../netlify/functions/image-out.mjs'), sent = { ...four, job_id: 'IMG-1' };
  assert.deepEqual(clean(sent).photos, four.photos);
  assert.deepEqual(clean({ ...sent, photos: ['22222', '11111'] }).photos, ['22222', '11111'], 'the photo that started the post may stand anywhere; the order stays');
  assert.equal(clean({ ...sent, photos: ['11111', '11111'] }).photos, undefined, 'the same photo twice is one photo');
  assert.equal(clean({ ...sent, photos: undefined }).photos, undefined);
  for (const photos of [[], 'x', ['22222', '33333'], ['11111', 'x'], Array.from({ length: 11 }, (_, i) => String(11111 + i))]) assert.equal(clean({ ...sent, photos }), null);
});
test('the fixed rules for Google and Meta pictures and videos', async () => {
  const { checkPicture, checkVideo } = await import('../netlify/lib/media-rules.mjs');
  assert.deepEqual(await checkPicture(picture), []);
  const tiny = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#888' } }).jpeg().toBuffer();
  assert.ok((await checkPicture(tiny)).some((p) => /200 x 200/.test(p)));
  assert.ok((await checkPicture(picture, true)).some((p) => /shape/.test(p)), 'Google gets the wide one');
  assert.deepEqual(checkVideo({ seconds: 12, bytes: 2e6, width: 1080, height: 1920 }), []);
  assert.equal(checkVideo({ seconds: 45, bytes: 9e7, width: 480, height: 854 }).length, 3);
  assert.deepEqual(checkVideo({ seconds: 12, bytes: 2e6, width: 1080, height: 1920 }, false), []);
  assert.equal(checkVideo({ seconds: 12, bytes: 2e6, width: 1080, height: 1080 }, false).length, 1);
});
test('only known fixes are passed on from Botminds', async () => {
  const { clean } = await import('../netlify/functions/image-out.mjs');
  const c = clean({ job_id: 'IMG-1', kind: 'photo', look: 'natural', photo: '12345', trade: 'salon', brief, fixes: ['Crop', 'straighten', 'add shop name and frame', 'repaint the wall', 'crop'] });
  assert.deepEqual(c.fixes, ['crop', 'straighten']);
  assert.equal(clean({ job_id: 'IMG-1', kind: 'photo', look: 'natural', photo: '12345', trade: 'salon', brief }).fixes, undefined, 'an old request stays the same');
});
// Phone numbers (Karthik, 31 Dec 2026): found and passed on, so Botminds asks the owner; never refused when the owner's photo has them.
test('phone numbers in the photo are found and passed on, and do not stop a picture that already had them', async () => {
  checks = [{ ...fine, phones: ['+91 98765-43210', '12'] }];
  let r = await make({ id: 'l', kind: 'look', trade: 'agency', photo: '12345' }, env);
  assert.deepEqual(r.phones, ['919876543210'], 'digits only, too-short numbers dropped');
  checks = [{ ...fine, phones: ['98765 43210'] }, { changed: [] }];
  verdicts = { banner: [{ name: true, phone: true, wrong: [] }] };
  r = await make(photoJob, env);
  assert.deepEqual([r.state, r.phones], ['READY', ['9876543210']]);
  checks = [fine, { changed: [] }];
  verdicts = { banner: [{ name: true, phone: true, wrong: [] }] };
  r = await make(photoJob, env);
  assert.equal(r.state, 'NOT_PASSED', 'a number the photo did not have was drawn by us');
});
