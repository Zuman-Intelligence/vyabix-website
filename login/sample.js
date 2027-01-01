// Made-up numbers for /login/?sample=1, in the same shape as /api/customer/dashboard.
const DAY = 864e5;
const today = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
const back = (n, from = today) => new Date(Date.parse(from) - n * DAY).toISOString().slice(0, 10);
const weekday = (d) => new Date(d).getUTCDay();
// Repeatable, so the numbers don't jump when the period changes.
const noise = (d, seed) => { const x = Math.sin(Date.parse(d) / DAY * 12.9898 + seed * 78.233) * 43758.5453; return x - Math.floor(x); };
const WEEK = [1.5, 0.7, 0.8, 0.9, 1, 1.2, 1.6];

const CAPTIONS = ['Fresh plum cakes are out of the oven. Order for Christmas today.', 'Our new ragi cookies, baked this morning.', 'Birthday cakes ready in 4 hours. Message us on WhatsApp.', 'Thank you for 200 reviews!', 'Weekend special: egg puffs and hot coffee.'];
const growth = (d) => 1 + 0.5 * (1 - (Date.parse(today) - Date.parse(d)) / (170 * DAY));
const daily = (size, seed) => (d) => Math.round(size * WEEK[weekday(d)] * growth(d) * (0.7 + 0.6 * noise(d, seed)));
const posted = (seed, often) => (d) => (Date.parse(today) - Date.parse(d) < 60 * DAY && noise(d, seed) < often ? 1 : 0);

function metric(key, label, of, days, to, extra) {
  const line = (end) => Array.from({ length: days }, (_, i) => back(days - 1 - i, end)).map((d) => [d, of(d)]);
  const total = (l) => l.reduce((a, d) => a + d[1], 0), series = line(to);
  return { key, label, series, value: total(series), previous: total(line(back(days, to))), ...extra };
}
const posts = (of, days) => Array.from({ length: days }, (_, i) => back(i)).filter(of).map((day, i) => ({ day, text: CAPTIONS[i % CAPTIONS.length], url: '' }));

const add = (...of) => (d) => of.reduce((n, f) => n + f(d), 0);

export function sample(days) {
  const g = posted(1, 0.5), ig = posted(2, 0.4), fb = posted(3, 0.3), upTo = back(3);
  return {
    days, today, finished: true, scores: [], businesses: [], business: { id: 'sample', name: 'Sample Bakery', area: 'RS Puram, Coimbatore' },
    insights: { at: back(2), list: [
      { saw: '120 people searched "birthday cakes rs puram" last month, and 4 reviews praise your birthday cakes.', means: 'Customers want them, but they are not in your Google services.', do: 'Add "Birthday cakes" to your services' },
      { saw: 'Your website offers eggless cakes. Your Google profile does not mention them.', means: 'People who search for eggless cakes may not know you make them.', do: 'Post a photo of an eggless cake this week' },
    ] },
    apps: [
      { key: 'google', name: 'Google Business Profile', account: 'Sample Bakery', status: 'connected', upTo, missing: [], posts: posts(g, days), metrics: [
        metric('posts', 'Posts', g, days, today), metric('views', 'Views on Google', daily(60, 4), days, upTo), metric('actions', 'Interactions', add(daily(4, 5), daily(6, 6), daily(3, 7)), days, upTo), metric('calls', 'Calls', daily(4, 5), days, upTo),
        metric('directions', 'Asked for directions', daily(6, 6), days, upTo), metric('websiteClicks', 'Website visits', daily(3, 7), days, upTo),
        metric('reviews', 'New reviews', (d) => (noise(d, 8) < 0.2 ? 1 : 0), days, today, { facts: { total: 212, average: 4.6, read: 50, waiting: 3, low: 1 } })] },
      { key: 'instagram', name: 'Instagram', account: 'samplebakery', followers: 830, status: 'connected', missing: [], posts: posts(ig, days), metrics: [
        metric('posts', 'Posts', ig, days, today), metric('reach', 'Daily reach', daily(35, 9), days, back(1)), metric('reactions', 'Likes and comments', (d) => (ig(d) ? 8 + Math.round(20 * noise(d, 10)) : 0), days, today)] },
      { key: 'facebook', name: 'Facebook Page', account: 'Sample Bakery', followers: 410, status: 'connected', missing: [], posts: posts(fb, days), metrics: [metric('posts', 'Posts', fb, days, today)] },
    ],
  };
}

export const sampleSettings = () => ({
  business: { id: 'sample', name: 'Sample Bakery' }, phone: '9876543210',
  autoReplies: { on: false, text: 'Vyabix may post replies to my 3, 4 and 5 star Google reviews automatically, without asking me each time. I can switch this off at any time.' },
  posts: { language: 'Tamil + English', ideaTime: '9:00 AM', languages: ['Tamil + English', 'English', 'Tamil'], ideaTimes: ['7:30 AM', '9:00 AM', '12:00 PM'] },
});
