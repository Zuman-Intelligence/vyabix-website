// Reads the shop's own website once, for the starting report: does it open, does it work on phones, and does it say the same as Google.
// Only public pages: the first page and up to two about contact. Nothing is typed, sent or signed in to.
// What we could not find out is left open (null) and never told to the owner as a problem.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const TIME = 7000, MAX = 1_500_000;
const AGENT = 'VyabixBot/1.0 (+https://vyabix.ai)';
// Pages on someone else's site: a link there is fine, but there is no website of their own to read.
const NOT_OWN = ['facebook.com', 'instagram.com', 'wa.me', 'whatsapp.com', 'youtube.com', 'youtu.be', 'google.com', 'goo.gl', 'business.site', 'g.page', 'justdial.com', 'indiamart.com', 'linktr.ee', 'linkedin.com', 'x.com', 'twitter.com', 'zomato.com', 'swiggy.com'];
const BAD_CERTIFICATE = ['CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'DEPTH_ZERO_SELF_SIGNED_CERT'];

const inside = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) inside.addSubnet(a, n, 'ipv4');
/** A website field must never lead us to an internal machine. IPv6 only from the public range, and not when it wraps an IPv4 address. */
export const isPublic = (ip) => (net.isIPv4(ip) ? !inside.check(ip, 'ipv4') : /^[23][0-9a-f]{3}:/i.test(ip) && !/^(2002|2001:0{0,4}):/i.test(ip));

function lookup(host, options, done) {
  dns.lookup(host, { ...options, all: true }, (e, list) => {
    if (e) return done(e);
    if (!list.length || !list.every((a) => isPublic(a.address))) return done(Object.assign(new Error('not a public address'), { code: 'ENOTPUBLIC' }));
    return options.all ? done(null, list) : done(null, list[0].address, list[0].family);
  });
}

function get(url, signal) {
  return new Promise((ok, fail) => {
    const req = (url.protocol === 'https:' ? https : http).get(url, { lookup, signal, headers: { 'user-agent': AGENT, accept: 'text/html', 'accept-encoding': 'identity' } }, (res) => {
      const parts = []; let size = 0;
      const end = () => ok({ status: res.statusCode, to: res.headers.location || '', type: res.headers['content-type'] || '', html: Buffer.concat(parts).toString('utf8') });
      res.on('data', (c) => { parts.push(c); size += c.length; if (size > MAX) { end(); req.destroy(); } });
      res.on('end', end); res.on('error', fail);
    });
    req.on('error', fail);
  });
}
/** Tests put their own answers here. */
export const web = { get };

const bare = (h) => h.toLowerCase().replace(/^www\./, '');
const isAt = (host, list) => list.some((d) => bare(host) === d || bare(host).endsWith(`.${d}`));
const plain = (html) => html.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr|\/address)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#(\d+);/g, (_, n) => (n < 0x10ffff ? String.fromCodePoint(n) : ' ')).replace(/[ \t\r]+/g, ' ');
const links = (html) => [...html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']?([^"'\s>]+)/gi)].map((m) => m[1].replace(/&amp;/g, '&'));

/** The last ten digits of an Indian mobile or landline number, or nothing. */
export const ten = (v) => { const d = String(v || '').replace(/\D/g, '').replace(/^0+/, '').replace(/^91(?=\d{10}$)/, ''); return d.length === 10 ? d : ''; };
const phonesIn = (html, text) => [...links(html).filter((l) => /^tel:/i.test(l)).map((l) => ten(decodeURIComponentSafe(l.slice(4)))), ...[...text.matchAll(/(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g)].map((m) => ten(m[0]))].filter(Boolean);
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

const COMMON = new Set('no the and road street st rd main near opp opposite india tamil nadu tamilnadu district dist floor building shop door'.split(' '));
const placeWords = (t, town) => new Set((String(t).toLowerCase().match(/[a-z0-9]{2,}/g) || []).filter((w) => !COMMON.has(w) && w !== town && !/^\d{3}$|^\d{6}$/.test(w)));
/** How much two addresses share, from 0 to 1, without the town, the state and the small words. */
export function samePlace(a, b, town = '') {
  const x = placeWords(a, town.toLowerCase()), y = placeWords(b, town.toLowerCase());
  return !x.size || !y.size ? 1 : [...x].filter((w) => y.has(w)).length / Math.min(x.size, y.size);
}
/** Pieces of text that end in an Indian PIN code. */
const addressesIn = (text) => [...text.matchAll(/([^\n]*(?:\n[^\n]*){0,2}?)\b[1-9]\d{2} ?\d{3}\b(?! ?\d)/g)].map((m) => m[0].replace(/\s+/g, ' ').trim().slice(-170).replace(/^[^\d,]{1,60}(?=\d)/, (t) => (/\b(no|door|plot|flat|shop|old|new)\b[^a-z]*$/i.test(t) ? t.match(/\b(no|door|plot|flat|shop|old|new)\b[^a-z]*$/i)[0] : ''))).filter((t) => t.length > 25 && t.includes(','));

const SOCIAL = { Instagram: ['instagram.com'], Facebook: ['facebook.com', 'fb.com'] };

async function open(url, home, signal) {
  for (let i = 0; i < 4; i++) {
    if (!/^https?:$/.test(url.protocol) || (url.port && !['80', '443'].includes(url.port)) || net.isIP(url.hostname.replace(/^\[|\]$/g, '')) || bare(url.hostname) !== home) return { left: true, url };
    const r = await web.get(url, signal);
    if ([301, 302, 303, 307, 308].includes(r.status) && r.to) { url = new URL(r.to, url); continue; }
    return { ...r, url };
  }
  return { left: true, url };
}

/** What we saw on the website. `state`: none (no link), other (someone else's site), ok, down, or unknown (we could not tell). */
export async function readWebsite(address) {
  if (!address) return { state: 'none' };
  let url;
  try { url = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`); } catch { return { state: 'unknown' }; }
  const at = { address: url.href.slice(0, 300) };
  if (isAt(url.hostname, NOT_OWN)) return { ...at, state: 'other' };
  const signal = AbortSignal.timeout(TIME), home = bare(url.hostname);
  let first;
  try {
    try { first = await open(url, home, signal); } catch (e) { if (signal.aborted || BAD_CERTIFICATE.includes(e.code)) throw e; first = await open(url, home, signal); }
  } catch (e) {
    // Slow, or our side: nobody is told that their website is broken because of that.
    if (BAD_CERTIFICATE.includes(e.code)) return { ...at, state: 'ok', opens: true, secure: false, mobile: null, phones: [], places: [], hours: null, social: null };
    return { ...at, state: ['ENOTFOUND', 'ECONNREFUSED'].includes(e.code) ? 'down' : 'unknown' };
  }
  if (first.left) return { ...at, state: 'unknown' };
  if ([404, 410].includes(first.status) || first.status >= 500) return { ...at, state: 'down' };
  if (first.status !== 200 || !/html/i.test(first.type || 'html')) return { ...at, state: 'unknown' };

  const more = [...new Set(links(first.html).flatMap((l) => { try { const u = new URL(l, first.url); u.hash = ''; return bare(u.hostname) === home && /contact|about|reach/i.test(u.pathname) ? [u.href] : []; } catch { return []; } }))]
    .filter((l) => l !== first.url.href).sort((a, b) => /contact|reach/i.test(b) - /contact|reach/i.test(a)).slice(0, 2);
  const rest = await Promise.allSettled(more.map((l) => open(new URL(l), home, signal)));
  const pages = [first.html, ...rest.filter((r) => r.value?.status === 200).map((r) => r.value.html)];
  const texts = pages.map(plain), text = texts.join('\n'), all = pages.flatMap(links);
  const social = {};
  for (const l of all) {
    let u; try { u = new URL(l, first.url); } catch { continue; }
    for (const [name, hosts] of Object.entries(SOCIAL)) {
      if (!isAt(u.hostname, hosts) || /\/(sharer|share|dialog|plugins)\b/i.test(u.pathname)) continue;
      // An icon that only opens instagram.com itself is not a link to their page.
      const page = u.pathname.replace(/\/+$/, '') ? `${bare(u.hostname)}${u.pathname.replace(/\/+$/, '')}${u.pathname.includes('profile.php') ? u.search : ''}`.slice(0, 120) : '';
      social[name] = social[name] || page;
    }
  }
  const enough = text.replace(/\s+/g, ' ').trim().split(' ').length >= 40; // Less than that: the page is built by a script and we cannot see it.
  return {
    ...at, state: 'ok', opens: true, secure: first.url.protocol === 'https:',
    mobile: /<meta\b[^>]*name\s*=\s*["']?viewport/i.test(first.html), pages: pages.length,
    phones: [...new Set(pages.flatMap((h, i) => phonesIn(h, texts[i])))].slice(0, 5), places: [...new Set(addressesIn(text))].slice(0, 5),
    hours: enough ? /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b[^\n]{0,60}?\d{1,2}([:.]\d\d)?\s*[ap]\.?m\b/i.test(text) : null,
    social: enough || Object.keys(social).length ? social : null, readable: enough,
  };
}

/** Google and the website side by side. `state`: same, different, missing (not found on the website) or good. Only what was really seen. */
export function crossCheck(info, site, typed = {}) {
  const rows = [], a = info?.storefrontAddress, seen = site?.state === 'ok' && site.readable;
  const row = (name, state, google, website) => rows.push({ name, state, google, website });
  const pretty = (p) => p.replace(/^(\d{5})(\d{5})$/, '$1 $2');
  const phone = info?.phoneNumbers?.primaryPhone;
  if (phone && ten(phone) && site?.state === 'ok') {
    if (site.phones.includes(ten(phone))) row('Phone number', 'same', phone, pretty(ten(phone)));
    else if (site.phones.length) row('Phone number', 'different', phone, site.phones.slice(0, 2).map(pretty).join(', '));
    else if (seen) row('Phone number', 'missing', phone, '');
  }
  if (a && seen) {
    const google = [...(a.addressLines || []), a.sublocality, a.locality, a.postalCode].filter(Boolean).join(', ');
    const near = site.places.find((p) => samePlace(google, p, a.locality) >= 0.5);
    if (near) row('Address', 'same', google, near);
    else if (site.places.length) row('Address', 'different', google, site.places[0]);
    else row('Address', 'missing', google, '');
  }
  if (info?.regularHours?.periods?.length && seen && site.hours !== null) row('Opening hours', site.hours ? 'good' : 'missing', 'Filled in', site.hours ? 'Shown' : '');
  for (const name of Object.keys(SOCIAL)) {
    const own = String(typed[name.toLowerCase()] || '').trim(), link = site?.social?.[name];
    if (!site?.social || (!own && link === undefined)) continue;
    const handle = (v) => v.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[?#]/)[0].split('/').filter(Boolean).at(-1)?.replace(/^@/, '') || '';
    if (link === '') row(name, 'broken', own, '');
    else if (link === undefined) row(name, 'missing', own, '');
    // Facebook pages have a name and an address that can differ, so only Instagram names are compared.
    else row(name, name === 'Instagram' && own && handle(own) !== handle(link) ? 'different' : 'good', own, link);
  }
  return rows;
}

const FIX = {
  'Phone number': { different: ['The phone number on your website is different from Google', 'Customers may call the wrong number.', 'Tell us which number is right. We correct Google, and you change the website.'], missing: ['We didn\'t find your phone number on your website', 'Visitors have no quick way to call you.', 'Add your number at the top of the page, so one tap starts a call.'] },
  Address: { different: ['The address on your website is different from Google', 'Customers may go to the wrong place.', 'Tell us which address is right. If you have two branches, show both on the website.'], missing: ['We didn\'t find your full address on your website', 'Customers want to know where you are before they come.', 'Add the same address as on Google, with the PIN code.'] },
  'Opening hours': { missing: ['Your opening hours are not on your website', 'They are on Google, but website visitors don\'t see them.', 'Add the same hours to your contact page.'] },
  Instagram: { broken: ['The Instagram icon on your website doesn\'t open your page', 'People who want to follow you end up on Instagram\'s home page.', 'Link the icon to your own page.'], missing: ['Your website doesn\'t link to your Instagram', 'Visitors can\'t find your photos and reels.', 'Add an Instagram icon that opens your page.'], different: ['Your website links to a different Instagram page', 'Customers may follow the wrong page.', 'Check which page is right and change the link.'] },
  Facebook: { broken: ['The Facebook icon on your website doesn\'t open your page', 'People who want to follow you end up on Facebook\'s home page.', 'Link the icon to your own page.'], missing: ['Your website doesn\'t link to your Facebook page', 'Visitors can\'t find your page.', 'Add a Facebook icon that opens your page.'] },
};
const WEIGHT = { 'Phone number': { different: 9, missing: 5 }, Address: { different: 7, missing: 4 }, 'Opening hours': { missing: 2 }, Instagram: { broken: 4, missing: 3, different: 5 }, Facebook: { broken: 4, missing: 3 } };

/** What is wrong with the website and what the owner can do about it. `you`: the owner does this, not Vyabix. */
export function websiteFixes(site, rows) {
  const out = [], add = (weight, what, why, fix) => out.push({ weight, what, why, fix, you: true });
  if (site?.state === 'down') add(10, 'Your website didn\'t open when we checked', 'Customers who tap the link on Google see an error.', 'Ask the person who made your website to look at it today.');
  if (site?.state === 'ok') {
    if (!site.secure) add(7, 'Your website isn\'t secure', 'Phones can show a warning before opening it.', 'Ask your website provider to switch on or renew the security certificate (https).');
    if (site.mobile === false) add(6, 'Your website isn\'t made for phones', 'Most people open it from a phone, where the text will be very small.', 'Ask your website provider for a version that fits phones.');
  }
  for (const r of rows) { const f = FIX[r.name]?.[r.state]; if (f) add(WEIGHT[r.name][r.state], ...f); }
  return out;
}
