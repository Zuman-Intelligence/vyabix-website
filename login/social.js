// Facebook and Instagram on the dashboard: connecting, and writing, changing and deleting a post.
let t, social = null, draft = null, photo = '';
const PROBLEM = {
  session: 'Please log in and connect once more.', denied: 'Facebook wasn\'t connected, because the permission was cancelled.',
  nopage: 'Facebook showed us no Page. Connect again, and choose your Page in Facebook\'s window.', meta: 'Facebook didn\'t answer as expected. Please try again in a few minutes.',
};
const newDraft = () => { draft = { id: crypto.randomUUID(), for: '' }; };

export async function openSocial() {
  social = await t.api('social');
  draw(); t.show('social');
  const q = new URLSearchParams(location.search), problem = q.get('problem');
  if (problem) { t.alertBox(PROBLEM[problem] || PROBLEM.meta); history.replaceState(null, '', `${location.pathname}#social`); }
}

function draw() {
  const { $, el } = t, { page, pages, posts, consent, ready } = social, on = Boolean(page);
  $('soLead').textContent = on ? [page.name, page.instagram ? `@${page.instagram.username}` : 'no Instagram linked'].join(' · ')
    : pages.length ? 'Which Page is this business?' : ready ? 'Connect your Page to post from here and see your numbers.' : 'We\'ll message you on WhatsApp when you can connect them.';
  $('soAsk').hidden = on || pages.length || !ready; $('soPick').hidden = on || !pages.length;
  $('soForm').hidden = $('soMade').hidden = !on; $('soOff').hidden = !on && !pages.length;
  $('soAskLead').textContent = consent.lead; $('soEnd').textContent = consent.end;
  $('soPoints').replaceChildren(...consent.points.map((p) => el('li', { textContent: p })));
  $('soPages').replaceChildren(...pages.map((p) => {
    const box = el('input', { type: 'radio', name: 'page' }), row = el('label', { className: 'row' }, [el('span', { textContent: `${p.name}${p.instagram ? ` (@${p.instagram.username})` : ''}` }), box]);
    box.addEventListener('change', () => t.run(row, () => update('meta-page', { page: p.id }))); return row;
  }));
  $('soIgRow').hidden = !page?.instagram; if (!page?.instagram) $('soIg').checked = false;
  $('soMade').hidden = !posts.length || !on;
  $('soList').replaceChildren(...posts.map(line));
}
async function update(action, body) { social = await t.api(action, body); draw(); await t.changed(); }

function line(p) {
  const { el } = t, fb = p.to === 'facebook', words = el('p', { textContent: p.text }), li = el('li');
  const button = (textContent, work) => el('button', { type: 'button', className: 'link', textContent, onclick: (e) => work(e.currentTarget) });
  const acts = el('div', { className: 'acts' }, [
    /^https:/.test(p.link) ? el('a', { href: p.link, target: '_blank', rel: 'noopener', textContent: fb ? 'Open on Facebook' : 'Open on Instagram' }) : null,
    fb ? button('Edit', () => {
      const box = el('textarea', { value: p.text, rows: 4, maxLength: 2200, ariaLabel: 'Words of this post' });
      words.replaceWith(box); box.focus();
      acts.replaceChildren(button('Save', (b) => t.run(b, () => update('meta-change', { id: p.id, text: box.value }))), button('Cancel', draw));
    }) : null,
    // A second press confirms, because a deleted post can't come back.
    fb ? button('Delete', (first) => first.replaceWith(button('Delete for good?', (b) => t.run(b, () => update('meta-delete', { id: p.id }))))) : null,
  ]);
  li.append(el('small', { textContent: `${fb ? 'Facebook' : 'Instagram'} · ${t.dayText(new Date(Date.parse(p.at) + 5.5 * 36e5).toISOString().slice(0, 10))}` }), words, acts);
  return li;
}

/** A smaller JPEG, so a phone's photo uploads quickly. */
async function shrink(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('We couldn\'t read that photo. Please choose a JPG or PNG.'); });
  const k = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height)), c = document.createElement('canvas');
  c.width = Math.round(bitmap.width * k); c.height = Math.round(bitmap.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bitmap, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.9);
}

async function publish() {
  const { $ } = t, text = $('soText').value, places = [['facebook', 'soFb', 'Facebook'], ['instagram', 'soIg', 'Instagram']].filter(([, id]) => $(id).checked);
  if (!places.length) throw new Error('Please choose Facebook, Instagram or both.');
  // The same words and photo keep the same number, so pressing the button again can't post twice.
  if (draft.for !== text + photo) { newDraft(); draft.for = text + photo; }
  const said = (words) => { $('soSaid').hidden = !words; $('soSaid').textContent = words; };
  try {
    for (const [to, , name] of places) {
      said(`Publishing on ${name}…`);
      for (let i = 0; ; i++) {
        const { state } = await t.api('meta-post', { id: draft.id, to, text, photo: photo.split(',')[1] || '' });
        if (state === 'published') break;
        if (i === 5) throw new Error(`${name} is still preparing your photo. Please press Publish again in a minute. It won't post twice.`);
        await new Promise((done) => setTimeout(done, 4000));
      }
    }
  } catch (e) { said(''); social = await t.api('social').catch(() => social); draw(); throw e; }
  $('soForm').reset(); photo = ''; $('soSeen').hidden = true; newDraft();
  social = await t.api('social'); draw();
  said(`Published on ${places.map((p) => p[2]).join(' and ')}.`);
  await t.changed();
}

export function startSocial(tools) {
  t = tools; newDraft();
  const { $, run } = t;
  $('fromSocial').addEventListener('click', () => { location.hash = ''; });
  $('soGo').addEventListener('click', (e) => run(e.currentTarget, async () => { location.href = (await t.api('meta-start', { version: social.consent.version })).url; }));
  $('soPhoto').addEventListener('change', (e) => run($('soForm'), async () => {
    const file = e.target.files[0]; photo = '';
    $('soSeen').hidden = true;
    if (!file) return;
    photo = await shrink(file); $('soSeen').src = photo; $('soSeen').hidden = false;
    if (social.page.instagram) $('soIg').checked = true;
  }));
  $('soForm').addEventListener('submit', (e) => { e.preventDefault(); run($('soForm'), publish); });
  $('soOff').addEventListener('click', (e) => run(e.currentTarget, () => update('meta-disconnect', {})));
}
