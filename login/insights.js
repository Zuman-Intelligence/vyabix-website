// Turns a metric's days into the bars, the comparison and the plain-words insights. No page code here, so the tests can use it.
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

export const num = (n) => n.toLocaleString('en-IN');
export const dayText = (d) => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}`;
export const weekday = (d) => DAYS[new Date(`${d}T00:00:00Z`).getUTCDay()];
export const span = (days) => (days === 7 ? '7 days' : `${days / 7} weeks`);
const sum = (list) => list.reduce((a, b) => a + b, 0);

/** One bar per day, or one per week when there are 12 weeks. */
export function bars(series) {
  if (series.length <= 28) return series.map(([d, n]) => ({ from: d, to: d, n, label: dayText(d) }));
  return Array.from({ length: series.length / 7 }, (_, i) => series.slice(i * 7, i * 7 + 7))
    .map((w) => ({ from: w[0][0], to: w[6][0], n: sum(w.map((d) => d[1])), label: `${dayText(w[0][0])} to ${dayText(w[6][0])}` }));
}

/** A percentage means little on small numbers, so those show the difference itself. */
export function change(m, days) {
  if (m.previous === null || m.previous === undefined) return '';
  const diff = m.value - m.previous, before = `the ${span(days)} before`;
  if (!diff) return `Same as ${before}`;
  const word = diff > 0 ? 'Up' : 'Down';
  return m.previous < 20 ? `${word} ${num(Math.abs(diff))} from ${before}` : `${word} ${Math.round((Math.abs(diff) / m.previous) * 100)}% from ${before}`;
}

export function insights(m, days, postDays = []) {
  const out = [], add = (title, text) => out.push({ title, text });
  const { series, value, previous } = m, f = m.facts;
  if (previous !== null && previous !== undefined) {
    add(change(m, days), `${num(value)} now, ${num(previous)} in the ${span(days)} before.`);
  }
  if (f) {
    if (f.average) add(`${f.average.toFixed(1)} stars from ${num(f.total)} ${f.total === 1 ? 'review' : 'reviews'}`, 'This is your rating on Google today.');
    if (f.waiting) add(`${num(f.waiting)} without a reply`, `Out of your latest ${num(f.read)}.${f.low ? ` ${num(f.low)} of them ${f.low === 1 ? 'has' : 'have'} 3 stars or fewer.` : ''}`);
    else if (f.read) add('Every review has a reply', `We looked at your latest ${num(f.read)}.`);
  }
  if (!value) { if (!f) add('Nothing in this period', 'Try a longer period to see what happened before.'); return out; }

  if (m.key === 'posts') {
    const last = series.findLast((d) => d[1]);
    add(`Last post on ${dayText(last[0])}`, `Posts went out on ${num(series.filter((d) => d[1]).length)} of ${series.length} days.`);
    let gap = 0, run = 0;
    for (const [, n] of series) { run = n ? 0 : run + 1; gap = Math.max(gap, run); }
    if (gap >= 5) add(`${gap} days without a post`, 'That was the longest quiet stretch in this period.');
    return out;
  }
  const best = series.reduce((a, b) => (b[1] > a[1] ? b : a));
  if (best[1] >= 3) add(`Best day: ${weekday(best[0])}, ${dayText(best[0])}`, `${num(best[1])} on that day.${postDays.includes(best[0]) ? ' You had a post that day too.' : ''}`);
  // A weekday pattern needs a few weeks and enough numbers, or it is only chance.
  if (series.length >= 28 && value >= 50) {
    const by = DAYS.map((name) => { const l = series.filter((d) => weekday(d[0]) === name); return { name, avg: sum(l.map((d) => d[1])) / l.length }; }).sort((a, b) => b.avg - a.avg);
    if (by[0].avg >= by[6].avg * 1.25) add(`${by[0].name}s are your busiest`, `About ${num(Math.round(by[0].avg))} on a ${by[0].name}, and ${num(Math.round(by[6].avg))} on a ${by[6].name}, your quietest day.`);
    else add('Steady through the week', 'No day of the week stands out.');
  } else if (value < 50) add('Too few to show a pattern', 'With small numbers, one day more or less means little.');
  return out;
}
