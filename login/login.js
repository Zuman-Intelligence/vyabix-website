import { openSocial, startSocial } from './social.js';
import { bars, change, dayText, insights, num, span, weekday } from './insights.js';
import { sample, sampleSettings } from './sample.js';

const WA_NUMBER = '919597639777';
const SAMPLE = new URLSearchParams(location.search).has('sample');
const $ = (id) => document.getElementById(id);
const all = (q, root = document) => [...root.querySelectorAll(q)];
let start = { delivery: 'off' }, phone = '', data = null, days = 28, business = '', asked = 0;

/* ---------- helpers ---------- */
function el(tag, props, kids) { const e = Object.assign(document.createElement(tag), props || {}); e.append(...(kids || []).filter(Boolean)); return e; }
const icon = (id) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#${id}`); s.append(u); return s; };
async function api(action, body) {
  let res;
  try { res = await fetch(`/api/customer/${action}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); } catch { throw new Error('No internet connection. Please check and try again.'); }
  const d = await res.json().catch(() => ({}));
  if (res.ok) return d;
  throw Object.assign(new Error(res.status === 429 ? 'Too many tries. Please wait a minute.' : d.error || 'Something went wrong. Please try again.'), { code: d.code });
}
function alertBox(text) { $('alert').hidden = !text; $('alert').textContent = text || ''; if (text) window.scrollTo(0, 0); }
async function run(button, work) {
  alertBox(''); button.setAttribute('aria-busy', 'true');
  try { await work(); } catch (e) { if (e.code === 'session') show('login'); alertBox(e.message); }
  button.setAttribute('aria-busy', 'false');
}
const onSubmit = (id, work) => $(id).addEventListener('submit', (e) => { e.preventDefault(); run(e.target.querySelector('.btn-p'), work); });
function show(view) {
  alertBox(''); $('tip').hidden = true;
  all('.view').forEach((v) => v.classList.toggle('on', v.dataset.view === view));
  const inside = view === 'dash' || view === 'metric' || view === 'social' || view.startsWith('setting');
  $('logout').hidden = !inside || SAMPLE; $('toSettings').hidden = !inside || view.startsWith('setting');
  document.title = `${view.startsWith('setting') ? 'Settings' : inside ? 'Dashboard' : 'Log in'} | Vyabix`;
  const first = document.querySelector('.view.on input:not([hidden])'); if (first && matchMedia('(pointer:fine)').matches) first.focus();
}

/* ---------- logging in ---------- */
onSubmit('loginForm', async () => {
  phone = $('phone').value;
  try { await api('login', { phone, password: $('password').value }); } catch (e) {
    $('password').value = '';
    // A wrong password never logs anyone in. It only offers the WhatsApp code.
    if (start.delivery !== 'off') { $('offer').hidden = false; $('codeLink').hidden = true; }
    throw e;
  }
  $('password').value = ''; await openDash();
});
async function sendCode() {
  phone = (await api('code', { phone })).phone;
  show('code'); $('code').value = '';
  const number = `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`;
  $('codeLead').textContent = start.delivery === 'team'
    ? `Test site: codes don't go to WhatsApp yet. If ${number} is registered here, its code is on the team page, /register/team/.`
    : `If ${number} is registered with Vyabix, a code is on its way to that WhatsApp. It works for 10 minutes.`;
}
// Without a full number there is nothing to send to, so ask for the number alone, away from the password box.
all('[data-code]').forEach((b) => b.addEventListener('click', () => {
  phone = $('phone').value;
  if (phone.replace(/\D/g, '').length >= 10) { run(b, sendCode); return; }
  show('number'); $('codePhone').value = phone; $('codePhone').focus();
}));
onSubmit('numberForm', async () => {
  phone = $('codePhone').value; $('phone').value = phone;
  try { await sendCode(); } catch (e) { $('codePhone').focus(); throw e; }
});
$('again').addEventListener('click', (e) => run(e.target, sendCode));
onSubmit('codeForm', async () => {
  const { hasPassword } = await api('verify', { phone, code: $('code').value.replace(/\D/g, '') });
  $('setH').textContent = hasPassword ? 'Set a new password' : 'Create your password'; $('setUser').value = phone; $('newpass').value = '';
  show('setpass');
});
onSubmit('setForm', async () => { await api('password', { password: $('newpass').value }); $('newpass').value = ''; await openDash(); });
$('skip').addEventListener('click', (e) => run(e.target, openDash));
// From "Change my password", Back returns to Settings.
all('[data-go]').forEach((b) => b.addEventListener('click', () => { if (data) run(b, route); else show(b.dataset.go); }));
all('[data-eye]').forEach((b) => b.addEventListener('click', () => { const i = $(b.dataset.eye), hide = i.type === 'text'; i.type = hide ? 'password' : 'text'; b.textContent = hide ? 'Show' : 'Hide'; }));
$('logout').addEventListener('click', (e) => run(e.target, async () => { await api('logout', {}); data = null; set = null; business = ''; history.replaceState(null, '', location.pathname); show('login'); }));

/* ---------- dashboard ---------- */
const LOGO = { google: 'g-color', instagram: 'i-ig', facebook: 'i-fb' };
const STATUS = {
  connected: ['Connected', 'ok'], reconnect: ['Reconnect', 'warn'], problem: ['Not answering', 'warn'],
  connect: ['Not connected', ''], soon: ['Coming soon', ''], nolink: ['Not linked', ''],
};
const WHY = {
  reconnect: (a) => `${a.key === 'google' ? 'Google' : 'Facebook'} needs you to allow access again before we can show your numbers.`,
  problem: (a) => `We couldn't read your ${a.name} numbers just now. Please try again in a few minutes.`,
  connect: (a) => `Connect ${a.name} to see your posts and numbers here.`,
  soon: (a) => `We'll message you on WhatsApp when you can connect ${a.name}.`,
  nolink: () => 'Your Facebook Page has no Instagram business account linked to it. Link it in Instagram, then connect again.',
};
const connect = (app) => app === 'instagram' || app === 'facebook' ? '#social' : `/api/customer/connect?app=${app}${business ? `&business=${encodeURIComponent(business)}` : ''}`;

async function load() {
  const mine = ++asked; $('apps').classList.add('wait'); $('chart').classList.add('wait');
  try {
    const d = SAMPLE ? sample(days) : await api(`dashboard?days=${days}${business ? `&business=${encodeURIComponent(business)}` : ''}`);
    if (mine === asked) data = d;
  } finally { if (mine === asked) { $('apps').classList.remove('wait'); $('chart').classList.remove('wait'); } }
  return mine === asked;
}
async function openDash() { if (await load()) await route(); }

function tile(app, m) {
  const b = bars(m.series), top = Math.max(1, ...b.map((x) => x.n));
  return el('button', { type: 'button', className: 'tile', onclick: () => { location.hash = `${app.key}/${m.key}`; } }, [
    el('span', { className: 'n', textContent: num(m.value) + (m.atLeast ? '+' : '') }), el('span', { className: 'l', textContent: m.label }), el('span', { className: 'd', textContent: change(m, days) }),
    el('span', { className: 'spark', ariaHidden: 'true' }, b.map((x) => { const i = el('i', { className: x.n ? '' : 'z' }); i.style.height = `${(x.n / top) * 100}%`; return i; })),
  ]);
}
function card(a) {
  const [text, tone] = STATUS[a.status], logo = el('span', { className: 'logo' }, [icon(LOGO[a.key])]);
  const who = [a.account && a.key === 'instagram' ? `@${a.account}` : a.account, a.followers != null ? `${num(a.followers)} followers` : ''].filter(Boolean).join(' · ');
  const box = el('section', { className: 'app' }, [
    el('div', { className: 'ah' }, [logo, el('div', {}, [el('b', { textContent: a.name }), el('small', { textContent: who })]), el('span', { className: `chip ${tone}`, textContent: text })]),
    WHY[a.status] ? el('p', { className: 'why', textContent: WHY[a.status](a) }) : null,
    ['connect', 'reconnect'].includes(a.status) ? el('a', { className: 'btn btn-p', href: connect(a.key), textContent: a.status === 'connect' ? 'Connect' : 'Allow access again' }) : null,
    a.status === 'connected' && a.key !== 'google' && !SAMPLE ? el('a', { className: 'btn btn-s', href: '#social', textContent: 'Write a post' }) : null,
    a.metrics.length ? el('div', { className: 'tiles' }, a.metrics.map((m) => tile(a, m))) : null,
    a.missing?.length ? el('p', { className: 'why', textContent: `We couldn't read your ${a.missing.join(' and ')} just now.` }) : null,
  ]);
  box.dataset.app = a.key; return box;
}
const press = () => all('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.days === days)));

function dash() {
  show('dash'); press();
  $('bizName').textContent = data.business.name;
  const on = data.apps.filter((a) => a.status === 'connected' && a.metrics.some((m) => m.key === 'posts'));
  const count = on.reduce((n, a) => n + a.metrics.find((m) => m.key === 'posts').value, 0);
  $('bizLead').textContent = on.length ? `${num(count)} ${count === 1 ? 'post' : 'posts'} went out in the last ${span(days)}. Tap any number to see what happened.` : 'Connect your apps to see your numbers here.';
  const last = data.scores.at(-1), first = data.scores[0];
  const moved = !last || first.day === last.day || first.outOf !== last.outOf || first.rules !== last.rules ? '' : last.score === first.score ? `, the same as on ${dayText(first.day)}` : `, ${last.score > first.score ? 'up' : 'down'} from ${first.score} on ${dayText(first.day)}`;
  const score = last ? `Your Vyabix score was ${last.score} out of ${last.outOf} on ${dayText(last.day)}${moved}. ` : '';
  const google = data.apps.find((a) => a.upTo);
  $('stamp').textContent = score + (google ? `Google's figures run a few days behind. These go up to ${dayText(google.upTo)}.` : '');
  $('finish').hidden = data.finished;
  $('biz').hidden = data.businesses.length < 2;
  $('biz').replaceChildren(...data.businesses.map((b) => el('option', { value: b.id, textContent: b.name, selected: b.id === data.business.id })));
  const told = data.insights?.list || [];
  $('means').hidden = !told.length;
  $('meansList').replaceChildren(...told.map((x) => el('li', {}, [el('b', { textContent: x.do }), el('span', { textContent: `${x.saw} ${x.means}` })])));
  $('meansAt').textContent = told.length ? `Checked on ${dayText(data.insights.at.slice(0, 10))}. To do one of these, message Vyabix on WhatsApp. Nothing changes until you approve it.` : '';
  $('apps').replaceChildren(...data.apps.map(card));
}

/* ---------- settings: a list of rows, each opening its own page at #settings/<name> ---------- */
let set = null, opening = 0;
const of = () => `?business=${encodeURIComponent(data.business.id)}`;
async function settings() {
  const mine = ++opening;
  if (set?.business.id !== data.business.id) {
    const got = SAMPLE ? sampleSettings() : await api(`settings${of()}`);
    if (mine !== opening || !location.hash.startsWith('#settings')) return;
    set = got;
  }
  const one = SETTING[location.hash.split('/')[1]];
  if (one?.shown()) { drawOne(one); show('setting'); } else { drawList(); show('settings'); }
}
/** Saves one change. The sample page only shows it. */
const save = (action, body) => (SAMPLE ? null : api(`${action}${of()}`, body));
const toList = () => { location.hash = 'settings'; };
/** Language and time are saved together, so the other one is sent as it is. */
const posts = (key, list) => ({
  why: () => 'We\'ll use this when your daily ideas start.', shown: () => set.posts,
  choices: () => set.posts[list], now: () => set.posts[key],
  async pick(v) { const { language, ideaTime } = set.posts, next = { language, ideaTime, [key]: v }; await save('posts', next); Object.assign(set.posts, next); },
});
const SETTING = {
  replies: {
    name: 'Automatic review replies', shown: () => set.autoReplies,
    // Turning this on is a consent, so its exact wording is shown above the button.
    why: () => (set.autoReplies.on ? 'On. Vyabix may reply to your 3, 4 and 5 star Google reviews without asking you. Replies to 1 and 2 star reviews always wait for your approval.'
      : `Off. Every reply waits for your approval. If you turn this on, you agree: "${set.autoReplies.text}"`),
    button: () => (set.autoReplies.on ? ['Turn off automatic replies', 'btn-s'] : ['I agree, turn on', 'btn-p']),
    async press() { const r = set.autoReplies, on = !r.on; await save('auto-replies', { on, version: r.version }); r.on = on; toList(); },
  },
  language: { name: 'Post language', ...posts('language', 'languages') },
  time: { name: 'Daily idea time', ...posts('ideaTime', 'ideaTimes') },
  password: {
    name: 'Password', shown: () => SAMPLE || start.delivery !== 'off',
    why: () => 'We\'ll send a code to your WhatsApp first, to check it\'s you. A new password logs out your other phones and computers.',
    button: () => ['Send me a code', 'btn-p'],
    async press() {
      if (SAMPLE) return;
      phone = set.phone; await sendCode();
      history.replaceState(null, '', '#settings'); // Back, and a saved password, lead to the list
    },
  },
};
function drawList() {
  $('setFor').textContent = set.business.name; $('stopped').hidden = !set.stopped;
  const { autoReplies: r, posts: p } = set;
  $('rowReplies').hidden = !r; $('valReplies').textContent = r?.on ? 'On' : 'Off';
  $('rowLanguage').hidden = $('rowTime').hidden = !p; $('valLanguage').textContent = p?.language || ''; $('valTime').textContent = p?.ideaTime || '';
  $('rowAbout').hidden = !p; $('rowAbout').href = SAMPLE ? '#settings' : connect('about');
  $('setPosts').hidden = !r && !p; $('setLogin').hidden = !SETTING.password.shown();
}
function drawOne(one) {
  $('oneName').textContent = one.name; $('oneWhy').textContent = one.why();
  $('oneChoices').hidden = !one.choices; $('oneBtn').hidden = !one.button;
  if (one.choices) {
    $('oneChoices').replaceChildren(...one.choices().map((v) => {
      const box = el('input', { type: 'radio', name: 'choice', checked: v === one.now() }), row = el('label', { className: 'row' }, [el('span', { textContent: v }), box]);
      box.addEventListener('change', () => run(row, async () => { try { await one.pick(v); } catch (e) { drawOne(one); throw e; } toList(); }));
      return row;
    }));
  }
  if (one.button) { const [text, tone] = one.button(); $('oneBtn').textContent = text; $('oneBtn').className = `btn ${tone}`; $('oneBtn').onclick = (e) => run(e.currentTarget, one.press); }
}
$('toSettings').addEventListener('click', toList);
$('toList').addEventListener('click', toList);
$('fromSettings').addEventListener('click', () => { location.hash = ''; });

/* ---------- one number in detail ---------- */
/** A round number for the top of the chart that halves cleanly. */
function roof(n) { if (n <= 2) return 2; const p = 10 ** Math.floor(Math.log10(n)); return [1, 2, 4, 6, 8, 10].map((k) => k * p).find((t) => t >= n && t % 2 === 0) || 10 * p; }

function chart(m, list, postDays) {
  const top = roof(Math.max(...list.map((b) => b.n)));
  const tip = $('tip'), hide = () => { tip.hidden = true; all('.bar.on').forEach((b) => b.classList.remove('on')); };
  const cols = list.map((b) => {
    const i = el('i'); i.style.height = `${(b.n / top) * 100}%`;
    const c = el('div', { className: 'bar' }, [i]);
    const over = () => {
      hide(); c.classList.add('on'); tip.replaceChildren(el('b', { textContent: num(b.n) }), b.from === b.to ? `${weekday(b.from).slice(0, 3)}, ${b.label}` : b.label); tip.hidden = false;
      const r = i.getBoundingClientRect(), half = tip.offsetWidth / 2 + 8;
      tip.style.left = `${Math.min(innerWidth - half, Math.max(half, r.left + r.width / 2))}px`; tip.style.top = `${r.top}px`;
    };
    c.addEventListener('pointerenter', over); c.addEventListener('pointerdown', over); return c;
  });
  const box = el('div', { className: 'bars', onpointerleave: (e) => { if (e.pointerType === 'mouse') hide(); } }, cols);
  box.setAttribute('role', 'img'); box.setAttribute('aria-label', `${m.label}, ${list[0].label} to ${list.at(-1).label}. All numbers are in the table below.`);
  const marks = postDays.length ? el('div', { className: 'marks', ariaHidden: 'true' }, list.map((b) => el('span', {}, [postDays.some((d) => d >= b.from && d <= b.to) ? el('i') : null]))) : null;
  return el('div', { className: 'plot' }, [
    el('div', { className: 'ys', ariaHidden: 'true' }, [top, top / 2, 0].map((n) => el('span', { textContent: num(n) }))), box, marks,
    el('div', { className: 'xs', ariaHidden: 'true' }, [dayText(list[0].from), dayText(list[Math.floor(list.length / 2)].from), dayText(list.at(-1).to)].map((t) => el('span', { textContent: t }))),
  ]);
}
function metric(app, m) {
  show('metric'); press();
  const isPosts = m.key === 'posts', shown = new Set(m.series.map((d) => d[0]));
  const postDays = isPosts || m.key === 'reactions' ? [] : [...new Set(app.posts.map((p) => p.day))].filter((d) => shown.has(d));
  const list = bars(m.series);
  $('mApp').textContent = app.name; $('mName').textContent = m.label;
  $('mValue').textContent = num(m.value) + (m.atLeast ? '+' : ''); $('mDelta').textContent = `in ${span(days)}, ${dayText(m.series[0][0])} to ${dayText(m.series.at(-1)[0])}`;
  $('chart').replaceChildren(chart(m, list, postDays));
  const notes = {
    reach: 'Reach counts each account once a day, so someone who saw you on three days is counted three times here.',
    reactions: 'Counted on the day the post went out.', views: 'How often your profile was shown on Google Search and Maps.',
    calls: 'Taps on the call button on Google.', directions: 'People who asked Google for the way to you.', websiteClicks: 'Taps on your website link on Google.',
  };
  $('mNote').replaceChildren(...(postDays.length ? [el('span', { className: 'dot' }), `${days === 84 ? 'Weeks' : 'Days'} with a post. `] : []), notes[m.key] || '');
  $('ins').replaceChildren(...insights(m, days, postDays).map((x) => el('li', {}, [el('b', { textContent: x.title }), x.text])));
  $('postsCard').hidden = !isPosts || !app.posts.length;
  $('posts').replaceChildren(...app.posts.map((p) => el('li', {}, [el('time', { dateTime: p.day, textContent: dayText(p.day) }), el('span', { textContent: p.text || 'Photo or video without text' }), /^https:/.test(p.url) ? el('a', { href: p.url, target: '_blank', rel: 'noopener', textContent: 'Open' }) : null])));
  const weekly = list.length < m.series.length;
  $('tableSum').textContent = weekly ? 'All numbers, week by week' : 'All numbers, day by day'; $('tDay').textContent = weekly ? 'Week' : 'Day'; $('tNum').textContent = m.label;
  $('rows').replaceChildren(...list.toReversed().map((b) => el('tr', {}, [el('td', { textContent: weekly ? b.label : `${weekday(b.from)}, ${b.label}` }), el('td', { textContent: num(b.n) })])));
}

function route() {
  if (!data) return undefined;
  if (location.hash.startsWith('#settings')) return settings();
  if (location.hash === '#social' && !SAMPLE) return openSocial();
  const [a, k] = location.hash.slice(1).split('/'), app = data.apps.find((x) => x.key === a), m = app?.metrics.find((x) => x.key === k);
  if (m) metric(app, m); else dash();
  return undefined;
}
window.addEventListener('hashchange', () => { run($('toSettings'), async () => { await route(); window.scrollTo(0, 0); }); });
window.addEventListener('scroll', () => { $('tip').hidden = true; }, { passive: true });
$('toDash').addEventListener('click', () => { location.hash = ''; });
all('.seg button').forEach((b) => b.addEventListener('click', () => run(b, async () => { const old = days; days = +b.dataset.days; press(); try { if (await load()) route(); } catch (e) { days = old; press(); throw e; } })));
$('biz').addEventListener('change', (e) => run(e.target, async () => { business = e.target.value; await openDash(); }));

startSocial({ $, el, run, show, alertBox, dayText, api: (action, body) => api(`${action}${of()}`, body), changed: load });

/* ---------- start ---------- */
all('.wa').forEach((a) => { a.href = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(a.dataset.msg)}`; });
// On customer.vyabix.ai the rest of the website is on the main address.
if (location.hostname === 'customer.vyabix.ai') { $('home').href = 'https://vyabix.ai/'; $('toRegister').href = 'https://vyabix.ai/register/'; }
$('finish').querySelector('a').addEventListener('click', (e) => { e.currentTarget.href = connect('register'); });
(async () => {
  business = new URLSearchParams(location.search).get('business') || '';
  if (SAMPLE) { $('sample').hidden = false; await openDash(); return; }
  try {
    start = await api('start');
    $('codeLink').hidden = start.delivery === 'off'; $('noCode').hidden = start.delivery !== 'off';
    if (start.signedIn) await openDash(); else show('login');
  } catch (e) { show('login'); if (e.code !== 'session') alertBox(e.message); }
})();
