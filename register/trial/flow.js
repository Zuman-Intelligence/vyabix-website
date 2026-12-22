// The trial registration screens, in the order of "Vyabix trial API flow".
// Every call goes through window.VYABIX.api(action, body). sample.js answers with made-up data;
// the real page will send the same calls to /api/register/<action>.
(function(){
  'use strict';
  var WA_NUMBER = '919597639777';
  var V = window.VYABIX = {};
  var $ = function(id){ return document.getElementById(id); };
  var all = function(q, root){ return [].slice.call((root || document).querySelectorAll(q)); };
  var api = function(action, body){ return V.api(action, body || {}); };
  var STAGES = ['Your details','Your Google listing','Your approval','Set up'];
  var ORDER = ['number','code','google','business','checking','score','agree','manager','posts','daily','start'];
  // Where Back leads. Screens that finished something (code, sign-in, agreement) can't be undone by going back.
  var BACK = { code:'number', business:'google', score:'business', agree:'score', daily:'posts' };
  // Step names used by the server, and the screen for each.
  var STEP = { enter_number:'number', google_signin:'google', business:'business', check:'checking', agree:'agree', manager_access:'manager', profile_setup:'posts', baseline:'start', done:'done' };
  var CONSENTS = [
    ['terms_v1', 'I agree to the [Terms](https://vyabix.ai/terms/).'],
    ['privacy_v1', 'I have read the [Privacy Policy](https://vyabix.ai/privacy/).'],
    ['whatsapp_service_v1', 'Send me daily ideas, approvals and reports on WhatsApp.'],
    ['photo_use_v1', 'Vyabix may use the photos I send to make the posts I approve.']
  ];
  var S = V.state = {}, cur = '', timers = [];

  /* ---------- helpers ---------- */
  function el(tag, props, kids){ var e = Object.assign(document.createElement(tag), props || {}); (kids || []).forEach(function(k){ if(k) e.append(k); }); return e; }
  function fill(id, kids){ var b = $(id); b.replaceChildren.apply(b, kids); }
  function text(id, t){ $(id).textContent = t; }
  function hide(id, on){ $(id).hidden = on; }
  function alertBox(msg){ hide('alert', !msg); text('alert', msg || ''); if(msg) window.scrollTo(0,0); }
  function run(btn, work){ alertBox(''); btn.disabled = true; btn.setAttribute('aria-busy','true');
    return work().catch(function(e){ alertBox(e.message); }).then(function(){ btn.disabled = false; btn.removeAttribute('aria-busy'); }); }
  function onSubmit(id, work){ $(id).addEventListener('submit', function(e){ e.preventDefault(); run(e.target.querySelector('.foot .btn-p'), work); }); }
  function onClick(id, work){ $(id).addEventListener('click', function(){ var b = this; run(b, function(){ return Promise.resolve(work()); }); }); }
  function later(ms, fn){ timers.push(setTimeout(fn, ms)); }
  function digits(v){ return v.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, ''); }
  function pretty(p){ return '+91 ' + p.slice(0,5) + ' ' + p.slice(5); }
  function wa(a, msg){ a.href = 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(msg); }
  all('.wa').forEach(function(a){ if(a.dataset.msg) wa(a, a.dataset.msg); });
  function seg(id, options){ options.forEach(function(o){ $(id).append(el('button', { type:'button', textContent:o, onclick:function(){ pick(id, o); } })); }); pick(id, options[0]); }
  function pick(id, v){ all('button', $(id)).forEach(function(b){ b.setAttribute('aria-pressed', String(b.textContent === v)); }); }
  function picked(id){ return $(id).querySelector('[aria-pressed=true]').textContent; }
  function linked(t){ return el('span', {}, t.split(/(\[[^\]]+\]\([^)]+\))/).map(function(p){ var m = /^\[(.+)\]\((.+)\)$/.exec(p); return m ? el('a', { textContent:m[1], href:m[2], target:'_blank', rel:'noopener' }) : p; })); }
  function facts(list, cls, mark){ return list.map(function(f){ return el('div', { className:'fact' }, [el('span', { className:'ic ' + cls, textContent:mark }), el('span', { textContent:f })]); }); }
  function meter(name, value, max, me){ return el('div', { className:'meter' + (me ? ' me' : '') }, [el('span', { textContent:name }), el('span', { textContent: value === null ? 'Couldn\'t check' : max === 100 ? value : value + ' of ' + max }), el('i', {}, [el('b', { style:'width:' + (value || 0) / max * 100 + '%' })])]); }
  function gauge(id, n){ var s = document.querySelector('[data-id="' + id + '"]'), arc = s.querySelector('.arc');
    arc.setAttribute('stroke', n >= 70 ? '#3ddc84' : n >= 40 ? '#ffb648' : '#ff6b6b'); arc.setAttribute('stroke-dashoffset', 314 - 3.14 * n); s.querySelector('.val').textContent = n; }

  /* ---------- moving between screens ---------- */
  function show(id, push){
    timers.forEach(clearTimeout); timers = []; alertBox('');
    all('.scr').forEach(function(s){ s.classList.toggle('on', s.dataset.id === id); });
    cur = V.current = id;
    var i = ORDER.indexOf(id), stage = i < 0 ? -1 : +document.querySelector('.scr[data-id="' + id + '"]').dataset.stage;
    hide('progress', i < 0); $('back').hidden = !BACK[id];
    if(i >= 0){
      all('.stages b').forEach(function(b, k){ var list = ORDER.filter(function(s){ return +document.querySelector('.scr[data-id="' + s + '"]').dataset.stage === k; });
        b.style.width = k < stage ? '100%' : k > stage ? '0%' : (list.indexOf(id) + 1) / list.length * 100 + '%'; });
      text('stageName', STAGES[stage]); text('stageNum', 'Step ' + (stage + 1) + ' of 4');
    }
    if(enter[id]) enter[id]();
    if(push !== false) try { history.pushState({ id:id }, ''); } catch(e) { /* some frames refuse this */ }
    window.scrollTo(0,0);
    if(V.onShow) V.onShow(id);
  }
  V.show = show;
  function next(d){ show(STEP[d.next_step] || 'done'); }
  $('back').addEventListener('click', function(){ show(BACK[cur]); });
  // The phone's own Back button follows the same rule as the one on the page.
  window.addEventListener('popstate', function(){ if(BACK[cur]) show(BACK[cur], false); });

  var enter = {
    number: function(){
      text('numH', S.back ? 'Welcome back' : 'Welcome to Vyabix');
      text('numP', S.back ? 'Log in with your WhatsApp number and carry on where you stopped.' : 'We help your shop get more customers from Google. First, tell us who you are.');
      text('numSwap', S.back ? 'New here? Register' : 'Already registered? Log in');
      hide('nameField', S.back); hide('plan', S.back);
    },
    code: function(){ text('codeTo', pretty(S.number)); $('otp').value = ''; countdown(S.resend_after_s); },
    business: function(){
      var list = S.locations, one = list.length === 1 && list[0], note = '', help = '';
      text('bizH', !list.length ? 'We couldn\'t find your shop' : one ? 'Is this your shop?' : 'Which shop is this for?');
      text('bizP', !list.length ? 'No business is linked to ' + S.google_email + '. You may use a different Gmail for your listing.' : 'Found on ' + S.google_email + '.');
      if(one) S.location = one;
      if(S.location && list.indexOf(S.location) < 0) S.location = null;
      if(S.location && S.location.taken){ note = 'This shop is already registered with Vyabix by someone else. We\'ll check with you before we go on.'; help = ['Sort this out with us', 'Hi Vyabix, my shop is already registered by someone else. Please help.']; }
      else if(S.location && !S.location.verified) note = 'Google hasn\'t verified this shop yet. We can still check it, but we can\'t post until Google verifies it. We\'ll help you with that.';
      else if(!list.length) help = ['My business isn\'t on Google', 'Hi Vyabix, my business isn\'t on Google yet. Please help me add it.'];
      fill('bizList', list.map(function(l){
        var b = el('button', { type:'button', onclick:function(){ S.location = l; enter.business(); } }, [el('span', { className:'av', textContent:l.title.slice(0,2).toUpperCase(), style:'background:#ffe0e6;color:#8a2440' }), el('span', { style:'flex:1' }, [l.title, el('small', { textContent:l.address })]), el('span', { className:'chip' + (l.verified ? ' ok' : ' warn'), textContent:l.verified ? 'Verified' : 'Not verified' })]);
        b.setAttribute('aria-pressed', String(S.location === l)); return b; }));
      hide('bizNote', !note); text('bizNote', note);
      hide('bizGo', !!help); $('bizGo').disabled = !S.location; hide('bizHelp', !help);
      if(help){ $('bizHelp').lastElementChild.textContent = help[0]; wa($('bizHelp'), help[1]); }
    },
    checking: function(){
      text('chkName', S.location.title); hide('chkFoot', true); $('chkBar').style.width = 0; $('chkList').replaceChildren();
      api('check-start').then(poll).catch(function(e){ alertBox(e.message); });
    },
    score: function(){
      var r = S.result, n = r.score, d = r.nearby_average === null ? null : r.nearby_average - n;
      gauge('score', n);
      text('scH', n >= 70 ? 'Good' : n >= 40 ? 'Needs work' : 'Weak right now');
      text('scP', d === null ? 'Based on what customers see on Google today.' : d > 0 ? 'Shops near you are ' + d + ' points ahead.' : d < 0 ? 'You are ' + -d + ' points ahead of shops near you.' : 'You are level with shops near you.');
      var g = r.ranks, top = g && g.places.filter(function(x){ return x <= 3; }).length, have = r.listing.filter(function(x){ return x[1]; }).length;
      fill('tiles', [g && [top + ' of ' + g.places.length, 'nearby spots where you\'re in the top 3'], [r.fixes.length, 'things to fix'], [Math.round(have / r.listing.length * 100) + '%', 'of your profile is filled in']].filter(Boolean).map(function(t){ return el('div', {}, [el('b', { textContent:t[0] }), el('span', { textContent:t[1] })]); }));
      fill('fixes', r.fixes.map(function(f){ return el('div', { className:'issue' }, [el('b', { textContent:f.what }), el('span', { textContent:f.why }), el('span', { className:'do' }, [el('em', { textContent:'Vyabix: ' }), f.fix])]); }));
      hide('rankBox', !g); hide('rivalBox', !g);
      if(g){
        text('rankP', 'When people nearby search "' + g.search + '", you are in the top 3 from ' + top + ' of ' + g.places.length + ' spots.');
        fill('ranks', g.places.map(function(x, i){ return el('span', { className:(x <= 3 ? 'r1' : x <= 10 ? 'r2' : 'r3') + (i === 4 ? ' me' : ''), textContent:x }); }));
        $('ranks').setAttribute('aria-label', 'Your place at each spot: ' + g.places.join(', '));
        fill('rivals', r.rivals.concat([Object.assign({ me:true }, r.own)]).map(function(x){ return el('div', { className:x.me ? 'me' : '' }, [el('span', { textContent:x.name }), el('small', { textContent:x.rating + ' stars, ' + x.reviews + ' reviews' }), el('b', { textContent:x.place.toFixed(1) })]); }));
      }
      text('listH', 'Your profile: ' + have + ' of ' + r.listing.length + ' filled in');
      fill('listing', r.listing.map(function(x){ return el('li', { className:x[1] ? '' : 'miss' }, [el('span', { textContent:x[0] })]); }));
      hide('wordBox', !r.words.length);
      fill('words', r.words.map(function(t){ return el('div', { className:'term' }, [el('span', { textContent:t[0] }), el('span', { textContent:t[1] })]); }));
      fill('strengths', facts(r.strengths, 'good', '✓'));
      fill('comps', r.components.map(function(c){ return meter(c.name, c.points, c.of); }));
    },
    manager: function(){ managerState('ask'); },
    posts: function(){ if(!$('items').firstChild) [0,1,2].forEach(function(){ addItem(); }); },
    daily: function(){ text('tPhone', pretty(S.number)); },
    start: function(){
      var b = S.baseline; gauge('start', b.score); text('stDay', b.day);
      fill('stats', b.stats.map(function(s){ return el('div', { className:'stat' }, [el('b', { textContent:s[1].toLocaleString('en-IN') }), el('span', { textContent:s[0] })]); }));
      var top = Math.max.apply(null, b.months.map(function(m){ return m[1]; }));
      fill('months', b.months.map(function(m){ return el('div', {}, [el('span', { textContent:m[1].toLocaleString('en-IN') }), el('i', { style:'height:' + Math.round(m[1] / top * 90) + 'px' }), el('span', { textContent:m[0] })]); }));
      fill('terms', b.terms.map(function(t){ return el('div', { className:'term' }, [el('span', { textContent:t[0] }), el('span', { textContent:t[1] })]); }));
    },
    done: function(){
      text('doneH', (S.managed ? 'You\'re all set, ' : 'Almost done, ') + S.owner_name.split(' ')[0]); text('doneP', S.managed ? S.location.title + ' is registered with Vyabix.' : 'Your details are saved.');
      text('doneT', 'Tomorrow, ' + picked('time')); hide('doneMg', S.managed); hide('doneMgBtn', S.managed);
      $('doneWa').className = 'btn wa ' + (S.managed ? 'btn-p' : 'btn-s');
    }
  };

  /* ---------- step 2 and 3: name, number, code ---------- */
  // Everyone gets the same link, so nothing is known about the owner until they type it here.
  V.open = function(back){ S = V.state = { number:'', back:!!back }; show('number', false); };
  onClick('numSwap', function(){ S.back = !S.back; show('number', false); });
  function sendCode(){ return api('send-code', { owner_name:S.back ? '' : S.owner_name, whatsapp_number:S.number }).then(function(d){ S.attempt_id = d.attempt_id; S.resend_after_s = d.resend_after_s; }); }
  onSubmit('numberForm', function(){
    var n = digits($('wa').value), name = $('nm').value.trim().replace(/\s+/g, ' ');
    if(!S.back && !name) return Promise.reject(new Error('Please enter your name.'));
    if(!/^[6-9]\d{9}$/.test(n)) return Promise.reject(new Error('Please enter a 10-digit mobile number.'));
    S.number = n; S.resends = 0; S.owner_name = name;
    return sendCode().then(function(){ show('code'); }); });
  function countdown(s){
    var b = $('resend'), left = 2 - S.resends;
    b.disabled = s > 0 || !left;
    b.textContent = !left ? 'No more codes. Tap Help.' : s > 0 ? 'Send again in ' + s + ' s' : 'Send again';
    if(s > 0 && left) later(1000, function(){ countdown(s - 1); }); }
  onClick('resend', function(){ S.resends++; return sendCode().then(function(){ later(0, function(){ countdown(S.resend_after_s); }); }); });
  onClick('wrongNum', function(){ show('number'); });
  $('otp').addEventListener('input', function(){ this.value = this.value.replace(/\D/g, ''); });
  onSubmit('codeForm', function(){
    var c = $('otp').value;
    if(c.length !== 6) return Promise.reject(new Error('Please enter all 6 digits.'));
    return api('verify-code', { attempt_id:S.attempt_id, code:c }).then(function(d){
      if(d.status === 'ok'){ S.owner_name = d.owner_name || S.owner_name; return next(d); }
      $('otp').value = '';
      throw new Error(d.status === 'wrong_code' && d.tries_left ? 'That code isn\'t right. You have ' + d.tries_left + (d.tries_left === 1 ? ' try' : ' tries') + ' left.' : 'This code no longer works. Please send a new one.'); }); });

  /* ---------- step 4 to 6: Google, business, check ---------- */
  function google(){ return api('google-start').then(function(d){
    if(d.status !== 'ok') throw new Error(d.status === 'not_ready' ? 'Google sign-in isn\'t open for this Gmail yet. We\'ll message you on WhatsApp when it is.' : 'Google wasn\'t connected, so nothing changed. Please try again, and tick the box for your Business Profile.');
    S.google_email = d.google_email; S.locations = d.locations; S.location = null; show('business'); }); }
  onClick('gBtn', google); onClick('bizOther', function(){ show('google'); });
  $('bizGo').addEventListener('click', function(){ api('business', { location_id:S.location.id }).then(function(){ show('checking'); }).catch(function(e){ alertBox(e.message); }); });
  function poll(){
    return api('check-status').then(function(d){
      if(cur !== 'checking') return;
      fill('chkList', d.items.map(function(i){
        var st = i.state, li = el('li', { className: st === 'done' ? 'done' : st === 'failed' ? 'skip' : st === 'doing' ? 'doing' : '' }, [el('span', { className:'d', textContent: st === 'done' ? '✓' : st === 'failed' ? '!' : '' }), el('span', {}, [i.name, st === 'failed' ? el('small', { textContent:'Couldn\'t check. We\'ll try again and update your score.' }) : st === 'done' ? el('small', { textContent:i.found }) : null])]);
        return li; }));
      $('chkBar').style.width = d.items.filter(function(i){ return i.state === 'done' || i.state === 'failed'; }).length / d.items.length * 100 + '%';
      if(d.done){ S.result = d.result; hide('chkFoot', false); } else later(V.pollMs || 2000, poll);
    }); }
  onClick('toScore', function(){ show('score'); }); onClick('toAgree', function(){ show('agree'); });

  /* ---------- step 7 and 8: agree, manager access ---------- */
  function ticked(){ return all('#cons input:checked').map(function(c){ return c.value; }); }
  fill('cons', CONSENTS.map(function(c){ return el('label', { className:'cb' }, [el('input', { type:'checkbox', value:c[0], onchange:function(){ $('agreeBtn').disabled = ticked().length < CONSENTS.length; } }), linked(c[1])]); }));
  onSubmit('agreeForm', function(){ return api('agree', { consents:ticked(), language:picked('lang') }).then(next); });
  var MG = [['Google has our request'], ['We accept it'], ['Google confirms']];
  function managerState(st){
    var ask = st === 'ask' || st === 'refused', done = st === 'confirmed';
    S.managed = done;
    text('mgH', done ? 'Vyabix is now a manager' : st === 'pending' ? 'Setting it up with Google' : 'Make Vyabix a manager of your listing');
    text('mgP', done ? 'You are still the owner. Your 30 free days start now.' : st === 'pending' ? 'This usually takes a few seconds. Keep this page open.' : 'You stay the owner. One tap here, and we do the rest with Google.');
    hide('mgCan', !ask); hide('mgSteps', ask); hide('mgBtn', !ask); hide('mgNext', !done); hide('mgSkip', st !== 'refused'); hide('mgFine', st === 'pending');
    text('mgBtn', st === 'refused' ? 'Try again' : 'Make Vyabix a manager of my listing');
    hide('mgNote', st !== 'refused'); text('mgNote', 'Google didn\'t allow it. This Gmail may not be an owner of the listing, or Google may not have verified the shop yet. Try again, or tap Help and we\'ll sort it out with you.');
    fill('mgSteps', MG.map(function(m, i){ return el('li', { className: done || !i ? 'done' : i === 1 ? 'doing' : '' }, [el('span', { className:'d', textContent: done || !i ? '✓' : '' }), el('span', { textContent:m[0] })]); })); }
  V.managerState = managerState;
  onClick('mgBtn', function(){ return api('manager-access').then(function wait(d){
    if(d.status === 'pending'){ managerState('pending'); later(V.pollMs || 2000, function(){ api('manager-status').then(wait); }); }
    else { S.managed = d.status === 'confirmed'; managerState(S.managed ? 'confirmed' : 'refused'); } }); });
  onClick('mgNext', function(){ show(S.posts ? 'done' : 'posts'); }); onClick('mgSkip', function(){ show('posts'); });

  /* ---------- profile set-up and step 9 ---------- */
  function addItem(){
    var n = el('input', { placeholder:'Item' }), p = el('input', { placeholder:'Price', inputMode:'decimal' });
    n.setAttribute('aria-label', 'Item name'); p.setAttribute('aria-label', 'Price in rupees');
    var row = el('div', { className:'itemrow' }, [el('div', { className:'inp' }, [n]), el('div', { className:'inp' }, [el('span', { className:'pre', textContent:'₹' }), p])]);
    var x = el('button', { type:'button', textContent:'×', onclick:function(){ row.remove(); } }); x.setAttribute('aria-label', 'Remove item'); row.append(x);
    $('items').append(row); return n; }
  $('addItem').addEventListener('click', function(){ addItem().focus(); });
  $('logoFile').addEventListener('change', function(){ var f = this.files[0]; if(!f) return; fill('logoPh', [el('img', { src:URL.createObjectURL(f), alt:'Your logo' })]); text('logoLab', 'Change logo'); });
  onSubmit('postsForm', function(){
    var items = all('.itemrow').map(function(r){ var i = all('input', r); return { name:i[0].value.trim(), price:i[1].value.trim() }; }).filter(function(i){ return i.name; });
    return api('profile', { items:items, instagram:$('si').value, facebook:$('sf').value }).then(function(){ S.posts = true; show('daily'); }); });
  onSubmit('dailyForm', function(){
    var a = digits($('ta').value);
    if(a && !/^[6-9]\d{9}$/.test(a)) return Promise.reject(new Error('Please enter a 10-digit mobile number for the second person, or leave it empty.'));
    return api('daily', { idea_time:picked('time'), approver:a }).then(function(d){ S.baseline = d.baseline; show('start'); }); });
  onClick('toDone', function(){ show('done'); }); onClick('doneMgBtn', function(){ show('manager'); });

  seg('lang', ['Tamil + English','English','Tamil']); seg('time', ['7:30 AM','9:00 AM','12:00 PM']);
})();
