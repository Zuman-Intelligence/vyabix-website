// What the business does, spoken or typed, with pretend OpenAI answers.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { resetWorld, startBlobs, world } from './harness.mjs';

const { default: register } = await import('../netlify/functions/register.mjs');
const { CONSENTS, DESCRIBE, describing, itemsOf } = await import('../netlify/lib/registration.mjs');
const { reached } = await import('../netlify/lib/botminds.mjs');
const { db } = await import('../netlify/lib/store.mjs');

const ORIGIN = 'https://vyabix.ai', LIVE = { deploy: { context: 'production' } }, version = DESCRIBE.version;
let server, n = 0;
before(async () => { server = await startBlobs(); });
after(() => { server.stop(); delete process.env.OPENAI_API_KEY; });
beforeEach(() => { resetWorld(); process.env.OPENAI_API_KEY = 'key'; });

async function owner({ agreed = true } = {}) {
  let cookie = '';
  const go = async (action, body) => {
    const res = await register(new Request(`${ORIGIN}/api/register/${action}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { origin: ORIGIN, cookie } }), LIVE);
    cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
    return { status: res.status, ...(await res.json()) };
  };
  const phone = `98440 1${1000 + n++}`;
  await go('start', { invite: 'friends', ownerName: 'Siva', phone, businessName: 'Test Fit-outs', area: 'Tiruppur', category: 'Glass work', gmail: 'a@gmail.com' });
  if (agreed) await go('save', { step: 'agree', data: { agree: true, version: CONSENTS.version, autoReplies: false } });
  const stored = async () => (await db(LIVE).registrations()).find((r) => r.phone === phone.replace(' ', ''));
  return { go, stored };
}
const sound = (start) => Buffer.concat([Buffer.from(start, 'latin1'), Buffer.alloc(2000)]).toString('base64');
const WEBM = '\x1a\x45\xdf\xa3';

test('spoken: heard, made into a list, and used only once the owner confirms it', async () => {
  const { go, stored } = await owner();
  const { said } = await go('hear', { sound: sound(WEBM), version });
  assert.equal(said, world.said);
  const form = world.asked[0].body;
  assert.deepEqual([form.get('model'), form.get('file').name, form.getAll('languages[]')], ['gpt-transcribe', 'voice.webm', ['ta', 'en']]);
  const made = await go('describe', { said, version });
  assert.equal(made.kind, 'Interior and exterior fit-out company');
  assert.equal(made.items.length, 6);
  assert.deepEqual(made.items[2], { name: 'Glass partition', price: '450' });
  let r = await stored();
  assert.deepEqual([r.category, itemsOf(r)], ['Glass work', []], 'nothing is saved yet');
  assert.ok(!JSON.stringify(r).includes('Naanga'), 'what was said is not kept');
  assert.equal(r.consents.filter((c) => c.key === 'describe').length, 1, 'one consent for both calls');

  const saved = await go('save', { step: 'about', data: made });
  assert.deepEqual([saved.registration.about, saved.registration.category, saved.registration.next], [true, made.kind, 'hold']);
  await go('save', { step: 'details', data: { language: 'Tamil' } });
  r = await stored();
  assert.equal(itemsOf(r).length, 6, 'the next screen leaves the list alone');
  assert.equal(r.done.includes('about'), false);
  Object.assign(r, { google: { location: 'l', placeId: 'P1' }, team: { ideaTime: '7:30 AM' }, done: ['agree', 'google', 'details', 'team'] });
  const rows = Object.fromEntries(reached(r).map(([step, , d]) => [step, d]));
  assert.equal(rows.waitlist_joined.category, made.kind);
  assert.deepEqual(rows.profile_done.items[2], { name: 'Glass partition', price: '450' });
});

test('OpenAI gets only the words and our instructions, and is told not to keep them', async () => {
  const { go } = await owner();
  await go('describe', { said: 'Glass work', version });
  const { body } = world.asked[0];
  assert.equal(body.store, false);
  assert.equal(body.input[1].content, 'Glass work');
  assert.ok(!/Siva|Test Fit-outs|98440/.test(JSON.stringify(body)));
});

test('each kind of phone recording is recognised, and anything else is refused before OpenAI', async () => {
  const { go } = await owner();
  for (const [start, name] of [['\0\0\0\x1cftypM4A ', 'voice.m4a'], ['OggS', 'voice.ogg'], ['ID3', 'voice.mp3'], ['RIFF', 'voice.wav']]) {
    assert.equal((await go('hear', { sound: sound(start), version })).status, 200);
    assert.equal(world.asked.at(-1).body.get('file').name, name);
  }
  const asked = world.asked.length;
  for (const bad of ['', 'xx', sound('<html>'), Buffer.concat([Buffer.from('OggS'), Buffer.alloc(4_000_000)]).toString('base64')]) assert.equal((await go('hear', { sound: bad, version })).status, 400);
  assert.equal(world.asked.length, asked);
});

test('silence, a failure and refused language hints', async () => {
  const { go } = await owner();
  world.noHints = true;
  assert.equal((await go('hear', { sound: sound(WEBM), version })).status, 200);
  assert.equal(world.asked.length, 2);
  world.said = ' ';
  assert.match((await go('hear', { sound: sound(WEBM), version })).error, /couldn't hear/);
  world.describeFails = true;
  assert.match((await go('describe', { said: 'Glass work', version })).error, /add your services yourself/);
  world.describeFails = false; world.list = { kind: 'Shop', question: 'Which items do you sell most?', items: [{ name: 'Tea', price: 'ten' }, { name: 'TEA', price: '' }, { name: ' ', price: '' }] };
  assert.deepEqual((({ kind, items, question }) => ({ kind, items, question }))(await go('describe', { said: 'kadai', version })), { kind: 'Shop', items: [{ name: 'Tea', price: '' }], question: 'Which items do you sell most?' });
});

test('a kind of business that is too long ends at a whole word', async () => {
  const { go } = await owner();
  for (const [kind, want] of [['Commercial and residential interior and exterior fit-out company', 'Commercial and residential interior and exterior fit-out'], [`${'A'.repeat(50)} sales and servicing`, `${'A'.repeat(50)} sales`], ['B'.repeat(70), 'B'.repeat(60)]]) {
    world.list = { ...world.list, kind };
    assert.equal((await go('describe', { said: 'fit-out', version })).kind, want);
  }
});

test('not before "I agree", not with old wording, not without a key, and not without end', async () => {
  const early = await owner({ agreed: false });
  for (const step of ['hear', 'describe']) assert.match((await early.go(step, { said: 'Glass work', sound: sound(WEBM), version })).error, /agree first/);
  assert.match((await early.go('save', { step: 'about', data: { kind: 'Shop', items: [{ name: 'Tea' }] } })).error, /agree first/);
  const { go, stored } = await owner();
  assert.match((await go('describe', { said: 'Glass work', version: 'old' })).error, /wording has changed/);
  assert.equal(world.asked.length, 0);
  const r = await stored();
  for (let i = 0; i < 30; i++) describing(version)(r);
  assert.throws(() => describing(version)(r), /lot of tries/);
  describing(version, Date.now() + 864e5)(r);
  delete process.env.OPENAI_API_KEY;
  assert.equal((await go('state')).describe, null);
  assert.equal((await go('hear', { sound: sound(WEBM), version })).status, 400);
  assert.equal((await go('save', { step: 'about', data: { kind: 'Shop', items: [{ name: 'Tea', price: '10' }] } })).status, 200, 'by hand still works');
  for (const gap of [{ kind: '', items: [{ name: 'Tea' }] }, { kind: 'Shop', items: [{ name: ' ' }] }]) assert.equal((await go('save', { step: 'about', data: gap })).status, 400);
});

test('a page opened before this screen can still finish with the old form', async () => {
  const { go, stored } = await owner();
  await go('save', { step: 'details', data: { items: [{ name: 'Cake', price: '650' }, {}], language: 'Tamil' } });
  assert.deepEqual(itemsOf(await stored()), [{ name: 'Cake', price: '650' }]);
});
