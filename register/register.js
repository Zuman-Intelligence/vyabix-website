(function(){
  'use strict';
  var WA_NUMBER = '919597639777';
  var params = new URLSearchParams(location.search);
  if(params.get('team') === '1'){ location.replace('/register/demo/' + location.search); return; }
  // Some approved WhatsApp templates have a button to /register?t=<personal link>, and Meta fixes that address.
  if(params.get('t')){ location.replace('/api/register/open?t=' + encodeURIComponent(params.get('t'))); return; }

  var $ = function(id){ return document.getElementById(id); };
  var all = function(q, root){ return [].slice.call((root || document).querySelectorAll(q)); };
  var IN_APP = /FBAN|FBAV|Instagram|; wv\)/.test(navigator.userAgent);
  var ORDER = ['basics','agree','google','social','about','details','team','study','baseline','done'];
  var STAGES = ['About you','What you get','Connect your pages','Set up your posts'];
  var PROBLEMS = {
    link: 'This link has expired. Please ask us for a new one on WhatsApp.',
    session: 'That took a little too long, or it opened in a different browser. Please try again.',
    denied: 'Access wasn\'t allowed, so nothing was connected. Please try again and tap Allow.',
    scope: 'One permission was left off. Please try again and tick the box that lets Vyabix manage your Business Profile.',
    nobusiness: 'We couldn\'t find a business on that Google account. Try the Gmail that manages your listing.',
    google: 'Google didn\'t answer properly. Please try again in a minute.',
    nopage: 'We couldn\'t find a Facebook Page on that login. Try the login that manages your Page.',
    meta: 'Facebook didn\'t answer properly. Please try again, or skip this for now.'
  };
  var invite = params.get('invite') || '';
  // Opened from the dashboard only to change the services: nothing else, such as an ended Google sign-in, comes in between.
  var onlyAbout = false;
  var seen = {}, S = null, reg = null, mine = null, cur = 'loading';

  all('.wa').forEach(function(a){ a.href = 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(a.dataset.msg); });

  /* ---------- helpers ---------- */
  function el(tag, props, kids){ var e = Object.assign(document.createElement(tag), props || {}); (kids || []).forEach(function(k){ e.append(k); }); return e; }
  function api(action, body){
    return fetch('/api/register/' + action, body ? { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(body) } : {})
      .catch(function(){ throw new Error('No internet connection. Please check and try again.'); })
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(d){
        if(!r.ok) throw Object.assign(new Error(r.status === 429 ? 'Too many tries. Please wait a minute.' : d.error || 'Something went wrong. Please try again.'), { code:d.code });
        if(d.registration) reg = d.registration;
        return d; }); });
  }
  // Logging in has its own service. See docs/login.md.
  function customer(action, body){
    return fetch('/api/customer/' + action, body ? { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(body) } : {})
      .catch(function(){ throw new Error('No internet connection. Please check and try again.'); })
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(d){
        if(!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { code:d.code });
        return d; }); }); }
  function note(msg){ $('pwNote').textContent = msg || '8 characters or more'; $('pwNote').classList.toggle('bad', Boolean(msg)); }
  function alertBox(msg, code){
    $('alert').hidden = !msg; $('alert').textContent = msg || '';
    if(code === 'registered') $('alert').append(el('a', { className:'btn btn-p', href:'/login/', textContent:'Log in' }));
    if(msg) window.scrollTo(0,0); }
  function busy(btn, on){ btn.setAttribute('aria-busy', on ? 'true' : 'false'); btn.disabled = on; }
  function run(btn, work){ alertBox(''); busy(btn, true); return work().catch(function(e){ alertBox(e.message, e.code); }).then(function(){ busy(btn, false); }); }
  function onSubmit(id, work){ $(id).addEventListener('submit', function(e){ e.preventDefault(); run(e.target.querySelector('.foot .btn-p'), work); }); }
  function pretty(p){ return '+91 ' + p.slice(0,5) + ' ' + p.slice(5); }
  function seg(id, options){
    var box = $(id); options.forEach(function(o, i){ box.append(el('button', { type:'button', textContent:o, onclick:function(){ pick(id, o); } })); }); pick(id, options[0]); }
  function pick(id, value){ all('button', $(id)).forEach(function(b){ b.setAttribute('aria-pressed', b.textContent === value ? 'true' : 'false'); }); }
  function picked(id){ return $(id).querySelector('[aria-pressed=true]').textContent; }
  function choices(box, list, onPick){
    box.replaceChildren.apply(box, list.map(function(c){
      return el('button', { type:'button', onclick:function(){ run(this, function(){ return onPick(c); }); } }, [
        el('span', { className:'av', textContent:c.title.slice(0,2).toUpperCase(), style:'background:#ffe0e6;color:#8a2440' }),
        el('span', {}, [c.title, el('small', { textContent:c.sub })]) ]); })); }

  /* ---------- screens ---------- */
  function show(id, push){
    closeSheets(); alertBox('');
    all('.scr').forEach(function(s){ s.classList.toggle('on', s.dataset.id === id); });
    cur = id;
    var i = ORDER.indexOf(id), scr = document.querySelector('.scr[data-id="'+id+'"]');
    $('progress').hidden = i < 0;
    if(i >= 0){
      var st = +scr.dataset.stage;
      all('.stages b').forEach(function(b, k){
        var inStage = ORDER.filter(function(s){ return +document.querySelector('.scr[data-id="'+s+'"]').dataset.stage === k; });
        b.style.width = k < st ? '100%' : k > st ? '0%' : Math.round((inStage.indexOf(id)+1)/inStage.length*100) + '%'; });
      $('stageName').textContent = STAGES[st]; $('stageNum').textContent = 'Step ' + (st+1) + ' of 4';
    }
    $('mine').hidden = !mine || ['phone','basics','waitlist'].indexOf(id) < 0;
    $('back').hidden = i < 0 || ['agree','google','social','about','details','team'].indexOf(id) < 0;
    all('[data-find]').forEach(function(p){ p.hidden = Boolean(reg) || !S || S.delivery === 'off'; });
    if(enter[id]) enter[id]();
    // Tells our team which screen is open, once each. Nothing typed is sent, and a failure changes nothing here.
    if(reg && !seen[reg.phone + id]){ seen[reg.phone + id] = 1; api('seen', { screen:id }).catch(function(){}); }
    if(push !== false) history.pushState({ id:id }, '', '/register/');
    window.scrollTo(0,0);
  }
  $('back').addEventListener('click', function(){ show(ORDER[ORDER.indexOf(cur)-1]); });
  window.addEventListener('popstate', function(e){ var id = e.state && e.state.id; if(id === 'social' && S && !S.socialStep && reg) id = home(); if(id === 'number' && !(S && S.number && !S.number.ready)) id = reg ? home() : S ? first() : '';
    if(!reg && S && ['basics','waitlist'].indexOf(id) >= 0) id = first();
    if(id && id !== 'study' && (reg || ORDER.indexOf(id) < 1)) show(id, false); });
  function after(id){ return function(){ show(id); }; }

  var enter = {
    code: function(){
      $('cLead').textContent = 'To keep your details safe, we\'ll send a code to your WhatsApp number ending in ' + S.link.ending + '.';
      var off = S.link.delivery === 'off';
      $('cGo').hidden = off; $('cHelp').hidden = !off; $('cOff').textContent = off ? 'We can\'t send codes right now.' : 'Didn\'t get it?';
      if(off) $('cLead').textContent = 'We need to confirm it\'s you before showing your details.';
      $('cField').hidden = true; $('cc').value = ''; $('cGo').textContent = 'Send my code'; $('cAgain').hidden = true; },
    find: function(){
      var sent = pending(); $('fp').value = sent || ''; $('fc').value = ''; asked(Boolean(sent)); },
    number: function(){
      $('nPhone').textContent = pretty(S.number.phone); $('nc').value = '';
      $('nLead').textContent = S.number.delivery === 'team' ? 'Test site: your code is on the team page.' : 'We sent a code to this number. Type it here, so we know our messages will reach you.'; },
    phone: function(){
      $('pLead').textContent = (S.invited ? 'You\'re one of our first businesses, so it\'s free.' : 'We\'re opening in small groups.') + ' Start with your WhatsApp number.' + (S.delivery === 'off' ? '' : ' We\'ll send it a code.');
      $('pGo').textContent = S.delivery === 'off' ? 'Continue' : 'Send my code'; $('pInvite').hidden = S.invited;
      if(S.number && S.number.kind === 'join') $('wp').value = S.number.phone; },
    waitlist: function(){ numCard('wCard'); },
    basics: function(){
      var from = reg && S.number && S.number.kind === 'change' ? S.number.form : reg;
      $('bCard').hidden = Boolean(reg); $('bpField').hidden = !reg; if(!reg) numCard('bCard');
      $('bLead').textContent = 'You\'re one of our first businesses, so it\'s free. ' + (S.waitingList ? 'Join the waiting list first. It takes a minute.' : 'This takes about 5 minutes.');
      $('bGo').textContent = reg ? 'Save' : S.waitingList ? 'Join the waiting list' : 'Continue'; $('bJoin').textContent = reg ? '' : S.joining;
      // Before they join, what they typed stays when they go back to change the number.
      if(from) all('#basicsForm input').forEach(function(i){ i.value = from[i.name] || ''; }); },
    hold: function(){ $('hFacts').replaceChildren.apply($('hFacts'), Array.from($('facts').cloneNode(true).children)); $('hYes').hidden = !reg.needsYes; $('hPhone').textContent = pretty(reg.phone); $('hGmail').textContent = reg.gmail; },
    agree: function(){
      // Back from the waiting list: a welcome with their details, and one button that goes straight to Google.
      var w = straight();
      $('aHead').textContent = w ? 'Welcome, ' + reg.ownerName + '!' : 'What you get with Vyabix';
      ['aLead','aMine','aHow'].forEach(function(id){ $(id).hidden = !w; }); $('facts').hidden = $('aPart').hidden = w;
      $('aName').textContent = reg.ownerName; $('aPhone').textContent = pretty(reg.phone); $('aBiz').textContent = reg.businessName; $('aGmail').textContent = reg.gmail;
      $('aHow').textContent = googleSteps();
      $('agreeBtn').textContent = w ? 'I agree, continue with Google' : 'I agree';
      $('newWords').hidden = reg.agreed || reg.next === 'agree' && !reg.agreedBefore;
      // Nothing is chosen for them. Someone who already answered sees their own answer.
      all('#ask input').forEach(function(i){ i.checked = reg.agreed && (i.value === 'yes') === reg.autoReplies; }); $('askErr').hidden = true; },
    google: function(){
      var g = reg.google, b = g.business, note = '', st = g.status;
      var ok = st === 'connected', renew = ok && g.renew, unavailable = !S.googleReady;
      $('gName').textContent = b ? b.title : 'Google Business Profile';
      $('gSub').textContent = b ? [b.area, g.email].filter(Boolean).join(' · ') : g.email || 'Not connected';
      $('gChip').textContent = renew ? 'Renew' : ok ? 'Connected' : st === 'expired' ? 'Reconnect' : 'Required'; $('gChip').className = 'chip' + (renew ? ' warn' : ok ? ' ok' : st === 'expired' ? ' warn' : '');
      $('gList').hidden = st !== 'choose';
      choices($('gBiz'), g.businesses.map(function(x){ return { title:x.title, sub:[x.area, x.category].filter(Boolean).join(' · '), id:x.location }; }), function(c){ return api('google-pick', { location:c.id }).then(function(){ show(offer() ? 'google' : afterGoogle()); }); });
      if(unavailable) note = 'Google sign-in isn\'t switched on yet. Please finish the other steps. We\'ll message you on WhatsApp when you can connect.';
      else if(st === 'waiting') note = 'We\'re getting Google access ready for ' + reg.gmail + '. Please finish the other steps. We\'ll message you on WhatsApp when you can connect.';
      else if(st === 'expired' || renew) note = 'Google asks you to allow access again every 7 days during our trial. It takes one minute.';
      else if(ok && !b.verified) note = 'Google hasn\'t verified this business yet, so posts may not show. We\'ll help you with that on WhatsApp.';
      else if(st === 'ready') note = googleSteps();
      if((!ok || renew) && !unavailable && st !== 'waiting' && IN_APP) note = 'Google sign-in doesn\'t work inside this app. Open the menu at the top and choose "Open in browser", then continue.';
      $('gNote').hidden = !note; $('gNote').textContent = note;
      var later = unavailable || st === 'waiting';
      $('gBtn').hidden = ok && !renew || later || st === 'choose'; $('gBtn').lastElementChild.textContent = st === 'expired' || renew ? 'Allow access again' : 'Continue with Google';
      $('gNext').hidden = !(ok || later); $('gNext').textContent = ok ? 'Continue' : 'Finish the other steps';
      // One tap instead of a sign-in every week. Offered once our own account is signed in.
      var ask = offer();
      $('gMan').hidden = !ask && !g.managed; $('gMan').textContent = g.managed ? 'Vyabix is a manager of this listing, so you don\'t need to sign in again every week.' : S.manager;
      $('gMake').hidden = !ask; $('gNext').className = ask ? 'link' : 'btn btn-p'; if(ask) $('gNext').textContent = 'Not now';
      $('gGmail').hidden = st !== 'waiting';
      $('gOther').hidden = later || st === 'ready'; $('gClaim').hidden = ok; $('gTrust').hidden = st === 'choose';
    },
    social: function(){
      $('metaBox').hidden = !S.metaReady;
      $('sLead').textContent = S.metaReady ? 'Connect once so your posts go out there too. You can skip this and do it later.' : 'Tell us your pages. We\'ll help you connect them on WhatsApp.';
      var p = reg.meta.page, s = reg.social || {};
      $('mName').textContent = p ? p.name : 'Facebook Page and Instagram';
      $('mSub').textContent = p ? (p.instagram ? '@' + p.instagram.username : 'No Instagram Business account linked to this Page') : 'Not connected';
      $('mChip').textContent = p ? 'Connected' : 'Optional'; $('mChip').className = 'chip' + (p ? ' ok' : '');
      $('mList').hidden = !reg.meta.pages.length; $('mBtn').hidden = !!p; $('mBack').hidden = true;
      choices($('mPages'), reg.meta.pages.map(function(x){ return { title:x.name, sub:x.instagram ? '@' + x.instagram.username : 'No Instagram linked', id:x.id }; }), function(c){ return api('meta-pick', { page:c.id }).then(function(){ enter.social(); }); });
      $('si').value = s.instagram || (p && p.instagram && p.instagram.username) || ''; $('sf').value = s.facebook || (p && p.name) || '';
    },
    about: function(){
      var items = reg.items, can = Boolean(S.describe);
      $('abTell').hidden = !can; $('abWords').textContent = can ? S.describe.text : '';
      $('abLead').textContent = can ? 'Speak or type in Tamil, English or both. We\'ll make a clear list, and you check it.' : 'List your products and services, so that your posts cover all of them.';
      $('abRec').hidden = !canRecord(); heard('');
      fillList({ kind:reg.category, items:items, question:'' }, !can || items.length > 0);
      $('abGo').textContent = reg.about ? 'Save' : 'Yes, this is right'; },
    details: function(){
      var d = reg.details, b = reg.google.business;
      if(d) pick('lang', d.language);
      $('web').value = d ? d.website : (b && b.website) || '';
      if(reg.hasLogo && !$('logoPh').firstElementChild){ $('logoPh').textContent = '✓'; $('logoLab').textContent = 'Change logo'; }
    },
    team: function(){ $('tPhone').textContent = pretty(reg.phone); if(reg.team){ $('ta').value = reg.team.approver; pick('time', reg.team.ideaTime); } },
    study: function(){
      $('studyName').textContent = reg.google.business ? reg.google.business.title : reg.businessName;
      api('baseline', {}).then(function(){ show(reg.score && reg.score.score !== null ? 'baseline' : 'done'); })
        .catch(function(e){ show('team'); alertBox(e.message); });
    },
    baseline: function(){
      var r = reg.score, n = r.score, share = r.outOf ? 100 * n / r.outOf : 0, t = r.stats, rep = r.report || {}, fixes = rep.fixes || [], list = rep.listing || [];
      var urgent = fixes.filter(function(f){ return f.level !== 'low'; }).length, have = list.filter(function(x){ return x[1]; }).length, many = function(k){ return k.toLocaleString('en-IN'); };
      // Fills a part of the report, and hides the whole part when Google gave nothing for it.
      var put = function(id, kids){ var b = $(id); b.replaceChildren.apply(b, kids); (b.closest('.sec') || b).hidden = !kids.length; };
      $('repPill').textContent = urgent ? urgent + (urgent === 1 ? ' thing to fix' : ' things to fix') : 'Looking good'; $('repPill').className = 'pill' + (urgent ? '' : ' ok');
      $('repH').textContent = rep.headline || 'Your starting point';
      $('repP').textContent = 'Your Google report for ' + (reg.google.business && reg.google.business.title || reg.businessName) + '.';
      put('tiles', (rep.tiles || []).map(function(x){ return el('div', { className:x[2] }, [el('b', { textContent:x[0] }), el('span', { textContent:x[1] })]); }));
      put('fixes', fixes.map(function(f){ return el('li', { className:f.level || '' }, [el('div', {}, [el('b', { textContent:f.what }), el('p', { textContent:f.why }), el('p', { className:'do' }, [el('em', { textContent:'Vyabix ' }), f.fix])])]); }));
      var found = rep.words || [], most = Math.max.apply(null, found.map(function(w){ return w[2] || 0; }).concat(1));
      put('words', found.map(function(w){ return el('div', { className:'how' + (w[3] ? '' : ' new') }, [el('span', { textContent:w[0] }), el('b', { textContent:w[1] }), el('i', {}, [el('u', { style:'width:' + (w[2] || 0) / most * 100 + '%' })])]); }));
      $('wordsP').textContent = rep.moreWords ? 'And ' + many(rep.moreWords) + ' smaller ' + (rep.moreWords === 1 ? 'search.' : 'searches.') : '';
      var stats = [['views','Profile views'],['calls','Calls'],['directions','Direction requests'],['websiteClicks','Website visits']];
      put('stats', stats.filter(function(x){ return t[x[0]] !== null && t[x[0]] !== undefined; }).map(function(x){ return el('div', { className:'stat' }, [el('b', { textContent:many(t[x[0]]) }), el('span', { textContent:x[1] })]); }));
      $('listH').textContent = 'Your profile: ' + have + ' of ' + list.length + ' filled in';
      put('listing', list.map(function(x){ var li = el('li', { className:x[1] ? '' : 'miss' }, [el('span', { textContent:x[0] })]); li.setAttribute('aria-label', x[0] + (x[1] ? ': filled in' : ': missing')); return li; }));
      // Green only near the top, so a score with urgent fixes never looks finished.
      $('scoreNum').textContent = n; $('scoreOf').textContent = 'out of ' + r.outOf; $('gaugeArc').setAttribute('stroke', share >= 85 ? '#3ddc84' : share >= 50 ? '#ffb648' : '#ff6b6b'); $('gaugeArc').setAttribute('stroke-dashoffset', 314 - 3.14*share);
      $('unmeasured').replaceChildren.apply($('unmeasured'), r.unmeasured.map(function(u){ return el('li', {}, [el('span', { textContent:u.name + ' (' + u.points + ' points)' }), el('b', { textContent:'Not measured yet' })]); }));
      $('scoreText').textContent = (share >= 85 ? 'Strong.' : share >= 50 ? 'Room to grow.' : 'Weak right now.') + ' This is where you start. We\'ll check it again as your posts go out.';
      $('scoreDay').textContent = new Date(r.at).toLocaleDateString('en-IN', { day:'numeric', month:'short', year:'numeric' });
      var fact = function(cls, mark){ return function(f){ return el('div', { className:'fact' }, [el('span', { className:'ic ' + cls, textContent:mark }), el('span', { textContent:f })]); }; };
      put('goodFacts', (fixes.length ? [] : r.gaps.map(fact('bad','!'))).concat(r.good.map(fact('good','✓'))));
    },
    done: function(){
      var ok = reg.google.status === 'connected', can = S.googleReady && reg.google.status !== 'waiting';
      $('doneH').textContent = ok ? 'You\'re all set, ' + reg.businessName + '!' : 'Your details are saved';
      $('doneP').textContent = ok ? 'Your registration is complete.' : 'Thank you, ' + reg.ownerName + '.';
      $('doneReport').hidden = !(reg.score && reg.score.score !== null);
      $('doneGoogle').hidden = ok; $('doneConnect').hidden = ok || !can; $('doneNew').hidden = !ok;
      var waClass = function(main){ $('doneWa').className = 'btn wa ' + (main ? 'btn-p' : 'btn-s'); }, main = ok || !can, who = reg;
      waClass(main); $('pwForm').hidden = true; $('pwDone').hidden = true;
      customer('start').then(function(d){ if(d.needsPassword && cur === 'done' && reg === who){ $('pwUser').value = who.phone; $('pw').value = ''; note(''); $('pwForm').hidden = false; waClass(false); } }).catch(function(){});
      $('doneGoogleT').textContent = can ? 'We need this before we can post for you.' : 'We\'ll message you on WhatsApp when you can connect.';
    }
  };

  /* ---------- actions ---------- */
  // A number that can't be right is caught as they type it, before anything is sent.
  function numberOk(id){
    var inp = $(id), d = inp.value.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, ''), box = inp.parentNode, note = box.parentNode.querySelector('.numbad');
    var why = /^[6-9]\d{9}$/.test(d) ? '' : !d ? 'Please enter your WhatsApp number.' : d.length !== 10 ? 'This number has ' + d.length + (d.length === 1 ? ' digit' : ' digits') + '. It should have 10.' : 'This doesn\'t look like an Indian mobile number. Please check it.';
    if(!note){ note = el('span', { className:'numbad', id:id + 'Bad' }); note.setAttribute('role', 'alert'); box.after(note); }
    note.textContent = why; note.hidden = !why; box.classList.toggle('bad', Boolean(why)); inp.setAttribute('aria-invalid', why ? 'true' : 'false');
    return !why; }
  ['wp','bp'].forEach(function(id){
    $(id).addEventListener('blur', function(){ if(this.value.trim()) numberOk(id); });
    $(id).addEventListener('input', function(){ if(this.parentNode.classList.contains('bad')) numberOk(id); }); });
  // The first thing we ask is the number. The questions open after its code.
  function first(){ return !S.number || S.number.kind !== 'join' ? 'phone' : !S.number.ready ? 'number' : S.invited ? 'basics' : 'waitlist'; }
  function numCard(id){ var n = S.number; $(id).hidden = !n; if(!n) return;
    $(id).querySelector('small').textContent = n.proved ? 'Number confirmed \u2713' : 'WhatsApp number'; $(id).querySelector('b').textContent = pretty(n.phone); }
  function editNumber(){ show('phone'); $('wp').focus(); $('wp').select(); }
  ['wCard','bCard'].forEach(function(id){ $(id).querySelector('button').addEventListener('click', editNumber); });
  function badNumber(id){ if(numberOk(id)) return false; $(id).scrollIntoView({ block:'center' }); $(id).focus({ preventScroll:true }); return true; }
  // Our server keeps the number. Next comes the code we sent to their WhatsApp.
  function sent(d){
    if(!d.number){ S.number = null; if(d.registration) mine = null; return show(reg ? home() : 'waitdone'); }
    S.number = d.number; if(d.number.ready) return show(first());
    toNumber(); if(d.problem) alertBox(d.problem); else $('nc').focus({ preventScroll:true }); }
  function numberAddress(){ return '/register/?at=number' + (invite ? '&invite=' + encodeURIComponent(invite) : ''); }
  function toNumber(){ show('number'); history.replaceState({ id:'number' }, '', numberAddress()); }
  onSubmit('phoneForm', function(){ return badNumber('wp') ? Promise.resolve() : api('number-start', { phone:$('wp').value, invite:invite, words:S.words }).then(sent); });
  onSubmit('waitForm', function(){ return api('waitlist', { name:$('wn').value, phone:S.number.phone, business:$('wb').value, category:$('wc').value, area:$('wa').value, gmail:$('wg').value, words:S.words }).then(sent); });
  onSubmit('basicsForm', function(){
    if(reg && badNumber('bp')) return Promise.resolve();
    var d = {}; all('#basicsForm input').forEach(function(i){ d[i.name] = i.value; }); if(!reg) d.phone = S.number.phone;
    return (reg ? api('save', { step:'basics', data:d }) : api('start', Object.assign({ invite:invite, words:S.words }, d))).then(sent); });
  onSubmit('numberForm', function(){ return api('number-verify', { code:$('nc').value.replace(/\s/g, '') }).then(sent); });
  $('nAgain').addEventListener('click', function(){ run(this, function(){ return api('number-code', {}).then(function(){
    var b = $('nAgain'); $('nc').value = ''; $('nc').focus(); b.textContent = 'New code sent'; setTimeout(function(){ b.textContent = 'Send a new code'; }, 8000); }); }); });
  $('nEdit').addEventListener('click', function(){ if(!reg) return editNumber(); show('basics'); $('bp').focus(); $('bp').select(); });
  onSubmit('agreeForm', function(){
    var w = straight(), answer = document.querySelector('#ask input:checked');
    if(!answer){ $('askErr').hidden = false; $('ask').scrollIntoView({ block:'center' }); $('ask').querySelector('input').focus({ preventScroll:true }); return Promise.resolve(); }
    return api('save', { step:'agree', data:{ agree:true, version:S.consents.version, autoReplies:answer.value === 'yes' } }).then(function(){ if(w) location.href = '/api/register/google-start'; else show(onlyAbout ? 'about' : home()); }); });
  $('ask').addEventListener('change', function(){ $('askErr').hidden = true; });
  $('aEdit').addEventListener('click', function(){ show('basics'); });
  function googleLater(){ return api('save', { step:'google', data:{} }).then(function(){ show(afterGoogle()); }); }
  function afterGoogle(){ return S.socialStep ? 'social' : 'about'; }
  $('gMake').addEventListener('click', function(){ run(this, function(){ return api('manager', {}).then(function(){ show('google', false); }); }); });
  $('gNext').addEventListener('click', function(){ run(this, googleLater); });
  $('gLater').addEventListener('click', function(){ run(this, googleLater); });
  $('gGmail').addEventListener('click', after('basics')); $('hEdit').addEventListener('click', after('basics'));
  // Someone who left the page open sees the next step as soon as they come back to it.
  document.addEventListener('visibilitychange', function(){ if(!document.hidden && cur === 'hold') api('state').then(function(){ if(cur !== 'hold' || !reg) return; if(reg.next !== 'hold') show(home()); else enter.hold(); }).catch(function(){}); });
  // After its own login, Facebook sometimes shows its home page instead of coming back. In a new tab, this page stays open.
  // A second try works, because they are logged in by then. Apps' own browsers have no tabs.
  if(!IN_APP){ $('mBtn').target = '_blank'; $('mBtn').addEventListener('click', function(){ $('mBack').hidden = false; }); }
  document.addEventListener('visibilitychange', function(){ if(!document.hidden && cur === 'social' && !$('mBack').hidden) api('state').then(function(){ if(cur === 'social' && reg && (reg.meta.page || reg.meta.pages.length)) enter.social(); }).catch(function(){}); });
  onSubmit('socialForm', function(){ return api('save', { step:'social', data:{ instagram:$('si').value, facebook:$('sf').value } }).then(function(){ show(S.socialStep ? 'about' : home()); }); });
  onSubmit('detailsForm', function(){
    return api('save', { step:'details', data:{ language:picked('lang'), website:$('web').value } }).then(after('team')); });
  onSubmit('teamForm', function(){ return api('save', { step:'team', data:{ approver:$('ta').value, ideaTime:picked('time') } }).then(function(){ show('study'); }); });
  $('pwShow').addEventListener('click', function(){ var hide = $('pw').type === 'text'; $('pw').type = hide ? 'password' : 'text'; this.textContent = hide ? 'Show' : 'Hide'; });
  $('pwForm').addEventListener('submit', function(e){
    e.preventDefault(); var btn = this.querySelector('.btn-p'); note(''); busy(btn, true);
    customer('first-password', { password:$('pw').value }).then(function(){ $('pw').value = ''; $('pwForm').hidden = true; $('pwDone').hidden = false; })
      .catch(function(err){ if(err.code === 'exists'){ $('pwForm').hidden = true; alertBox(err.message, 'registered'); } else note(err.message); })
      .then(function(){ busy(btn, false); }); });
  $('toDone').addEventListener('click', after('done')); $('doneReport').addEventListener('click', function(){ show('baseline'); });
  $('doneConnect').addEventListener('click', after('google'));
  $('retry').addEventListener('click', start);

  function addItem(item){
    var n = el('textarea', { value:item.name || '', placeholder:'Item', rows:1, maxLength:80 }), p = el('input', { value:item.price || '', placeholder:'Price', inputMode:'decimal' });
    n.setAttribute('aria-label', 'Item name'); p.setAttribute('aria-label', 'Price in rupees');
    var row = el('div', { className:'itemrow' }, [el('div', { className:'inp' }, [n]), el('div', { className:'inp' }, [el('span', { className:'pre', textContent:'₹' }), p])]);
    var x = el('button', { type:'button', textContent:'×', onclick:function(){ row.remove(); } }); x.setAttribute('aria-label', 'Remove item');
    row.append(x); $('items').append(row);
    // A long name takes a second line, so that the owner can read all of it.
    var grow = function(){ n.style.height = 'auto'; n.style.height = n.scrollHeight + 'px'; };
    n.addEventListener('input', grow); grow(); return n; }
  $('addItem').addEventListener('click', function(){ addItem({}).focus(); });

  /* ---------- what the business does: spoken or typed, made into a list, checked by the owner ---------- */
  var rec = null, LONGEST = 120;
  function canRecord(){ return Boolean(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }
  function heard(msg){ $('abNote').textContent = msg; $('abNote').hidden = !msg; }
  function fillList(d, open){
    $('abList').hidden = $('abGo').hidden = !open;
    $('abMake').className = 'btn ' + (open ? 'btn-s' : 'btn-p'); // one main button at a time
    $('abKind').value = d.kind || ''; $('abAsk').textContent = d.question; $('abAsk').hidden = !d.question;
    $('items').replaceChildren(); (d.items.length ? d.items : [{},{},{}]).forEach(addItem); }
  function makeList(){
    heard('Making your list…');
    return api('describe', { said:$('abSay').value, version:S.describe.version }).then(function(d){
      heard(''); fillList({ kind:d.kind || reg.category, items:d.items, question:d.question }, true); $('abList').scrollIntoView({ behavior:'smooth', block:'start' }); }); }
  // When it fails, what they said or typed stays, and the list opens so that they can fill it in themselves.
  function working(btn, work){ return run(btn, function(){ return work().catch(function(e){ heard(''); if($('abList').hidden) fillList({ kind:reg.category, items:[], question:'' }, true); throw e; }); }); }
  function listen(sound){
    return working($('abMake'), function(){
      heard('Writing down what you said…'); $('abRec').disabled = true;
      return new Promise(function(ok, no){ var f = new FileReader(); f.onload = function(){ ok(f.result.split(',')[1] || ''); }; f.onerror = function(){ no(new Error('We couldn\'t open that recording. Please try again, or type it.')); }; f.readAsDataURL(sound); })
        .then(function(data){ return api('hear', { sound:data, version:S.describe.version }); })
        // Added to what is there already, so a second recording can name what the first one left out.
        .then(function(d){ $('abSay').value = ($('abSay').value.trim() + '\n' + d.said).trim().slice(0, 3000); return makeList(); }); })
      .then(function(){ $('abRec').disabled = false; }); }
  function recording(on){ $('abRec').textContent = on ? '■ Stop' : '🎤 Record'; $('abRec').classList.toggle('on', on); $('abMake').disabled = on; }
  function record(){
    if(rec){ rec.stop(); return; }
    alertBox(''); $('abRec').disabled = true;
    navigator.mediaDevices.getUserMedia({ audio:true }).then(function(mic){
      var parts = [], began = Date.now(), r = rec = new MediaRecorder(mic, { audioBitsPerSecond:32000 });
      var tick = function(){ var s = Math.floor((Date.now() - began) / 1000); heard('Listening… ' + Math.floor(s/60) + ':' + ('0' + s%60).slice(-2) + '. Tap Stop when you\'re done, 2 minutes at most.'); if(s >= LONGEST || cur !== 'about') r.stop(); };
      var timer = setInterval(tick, 500);
      r.ondataavailable = function(e){ if(e.data.size) parts.push(e.data); };
      r.onstop = function(){
        clearInterval(timer); rec = null; recording(false); heard(''); mic.getTracks().forEach(function(t){ t.stop(); });
        // Leaving the screen throws the recording away.
        if(cur === 'about') listen(new Blob(parts, { type:r.mimeType })); };
      r.start(); recording(true); tick();
    }).catch(function(){ alertBox('We couldn\'t use the microphone. Please allow it for this page, or type it instead.'); }).then(function(){ $('abRec').disabled = false; }); }
  $('abRec').addEventListener('click', record);
  $('abMake').addEventListener('click', function(){ working(this, makeList); });
  onSubmit('aboutForm', function(){
    var items = all('#items .itemrow').map(function(r){ var i = all('input,textarea', r); return { name:i[0].value, price:i[1].value }; }), before = reg.next;
    return api('save', { step:'about', data:{ kind:$('abKind').value, items:items } }).then(function(){ show(onlyAbout ? 'done' : before === 'details' ? 'details' : home()); onlyAbout = false; }); });
  $('logoLab').addEventListener('keydown', function(e){ if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); $('logoFile').click(); } });
  $('logoFile').addEventListener('change', function(){
    var f = this.files[0]; if(!f) return; var url = URL.createObjectURL(f), img = new Image(); this.value = '';
    img.onerror = function(){ alertBox('We couldn\'t open that picture. Please try a PNG or JPG.'); };
    img.onload = function(){
      // Always a PNG, smaller if need be: a JPG would turn a see-through logo's background black.
      var type = 'image/png', data, sizes = [800, 600, 400];
      do { var k = Math.min(1, sizes.shift()/Math.max(img.width, img.height)), c = el('canvas', { width:Math.max(1, Math.round(img.width*k)), height:Math.max(1, Math.round(img.height*k)) });
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); data = c.toDataURL(type); } while(data.length > 1.5e6 && sizes.length);
      $('logoLab').textContent = 'Saving…';
      api('logo', { type:type, data:data.split(',')[1] }).then(function(){ $('logoPh').replaceChildren(el('img', { src:url, alt:'Your logo' })); })
        .catch(function(e){ alertBox(e.message); }).then(function(){ $('logoLab').textContent = reg.hasLogo ? 'Change logo' : 'Add logo'; }); };
    img.src = url; });

  /* sheets */
  function closeSheets(){ $('veil').classList.remove('open'); all('.sheet.open').forEach(function(s){ s.classList.remove('open'); }); }
  document.addEventListener('click', function(e){
    var o = e.target.closest('[data-sheet]'); if(o){ $('veil').classList.add('open'); $('sh-' + o.dataset.sheet).classList.add('open'); return; }
    if(e.target.id === 'veil' || e.target.closest('[data-close]')) closeSheets(); });
  document.addEventListener('keydown', function(e){ if(e.key === 'Escape') closeSheets(); });

  /* ---------- start ---------- */
  seg('lang', ['Tamil + English','English','Tamil']); seg('time', ['7:30 AM','9:00 AM','12:00 PM']);
  function consents(){
    var a = S.consents.agreement, end = el('p');
    a.end.split(/(\[[^\]]+\]\([^)]+\))/).forEach(function(t){ var m = /^\[(.+)\]\((.+)\)$/.exec(t); end.append(m ? el('a', { textContent:m[1], href:m[2], target:'_blank' }) : t); });
    $('cons').replaceChildren(el('b', { textContent:a.lead }), el('ul', {}, a.points.map(function(p){ return el('li', { textContent:p }); })), end);
    $('autoText').textContent = S.consents.autoReplies; }
  // Where an owner's own registration opens. New wording comes first.
  // Google refuses sign-in inside Facebook's and Instagram's own browsers, so those see the Google screen's advice first.
  function straight(){ return reg.next === 'agree' && !reg.agreedBefore && S.googleReady && reg.google.status === 'ready' && !IN_APP; }
  function googleSteps(){ return 'On Google\'s page, choose ' + reg.gmail + '. ' + (S.waitingList ? 'Since we are still testing, you may see a Google warning. Tap Continue to proceed.' : 'If Google says it hasn\'t verified the app, tap Continue.') + ' Then tick every box and tap Continue again.'; }
  function offer(){ var g = reg.google; return Boolean(S.manager) && g.status === 'connected' && !g.managed && !g.renew; }
  function home(){ return reg.next === 'hold' ? 'hold' : !reg.agreed ? 'agree' : reg.next === 'baseline' ? 'study' : reg.next === 'details' && !reg.about ? 'about' : reg.next; }
  // A finished registration is put aside, so the next business gets an empty page.
  function fresh(){ mine = reg; reg = null; $('mineName').textContent = mine.businessName; $('logoPh').replaceChildren(); $('logoLab').textContent = 'Add logo'; }
  function askCode(){ return api('link-code', {}).then(function(){
    $('cField').hidden = false; $('cAgain').hidden = false; $('cHelp').hidden = false; $('cGo').textContent = 'Continue'; $('cc').focus();
    $('cLead').textContent = S.link.delivery === 'team' ? 'Test site: your code is on the team page.' : 'We sent a code to your WhatsApp number ending in ' + S.link.ending + '.'; }); }
  onSubmit('codeForm', function(){ return $('cField').hidden ? askCode() : api('link-verify', { code:$('cc').value.replace(/\s/g, '') }).then(function(){ show(home()); }); });
  $('cAgain').addEventListener('click', function(){ run(this, askCode); });
  // The way back for someone who joined on another browser, or closed a private window. The page says the same for every number.
  // The number is kept for 10 minutes in this tab, because phones often reload the page after a look at WhatsApp for the code.
  function pending(){ try { var p = JSON.parse(sessionStorage.getItem('vyabixFind')); return p && Date.now() - p.at < 6e5 ? p.phone : ''; } catch(e){ return ''; } }
  function asked(sent){
    $('fField').hidden = $('fAgain').hidden = $('fHelp').hidden = !sent; $('fGo').textContent = sent ? 'Continue' : 'Send my code';
    $('fLead').textContent = !sent ? 'Type the WhatsApp number you joined with. We\'ll send it a code, and you carry on where you stopped.'
      : S.delivery === 'team' ? 'Test site: if this number has joined, its code is on the team page.' : 'If this number has joined, a code is on its way to its WhatsApp.'; }
  function findCode(){ var n = $('fp').value; return api('find-code', { phone:n }).then(function(){
    try { sessionStorage.setItem('vyabixFind', JSON.stringify({ phone:n, at:Date.now() })); } catch(e){}
    asked(true); $('fc').focus(); }); }
  function findAddress(){ return '/register/?at=find' + (invite ? '&invite=' + encodeURIComponent(invite) : ''); }
  onSubmit('findForm', function(){ return $('fField').hidden ? findCode() : api('find-verify', { phone:$('fp').value, code:$('fc').value.replace(/\s/g, '') }).then(function(){
    try { sessionStorage.removeItem('vyabixFind'); } catch(e){}
    mine = null; show(home()); }); });
  $('fAgain').addEventListener('click', function(){ run(this, findCode); });
  // Another number needs its own code.
  $('fp').addEventListener('input', function(){ if(!$('fField').hidden) asked(false); });
  $('fJoin').addEventListener('click', function(){ show(first()); });
  all('[data-find] .link').forEach(function(b){ b.addEventListener('click', function(){ show('find'); history.replaceState({ id:'find' }, '', findAddress()); }); });
  $('mineOpen').addEventListener('click', function(){ reg = mine; mine = null; show(home()); });
  $('doneNew').addEventListener('click', function(){ fresh(); ['phoneForm','basicsForm','waitForm'].forEach(function(f){ $(f).reset(); }); show(first()); });
  function start(){
    show('loading', false);
    api('state' + (invite ? '?invite=' + encodeURIComponent(invite) : '')).then(function(d){
      S = d; reg = d.registration;
      // Without its own step, the Instagram and Facebook screen opens only from the dashboard, once connecting works.
      if(!S.socialStep){ ORDER = ORDER.filter(function(s){ return s !== 'social'; }); STAGES[2] = 'Connect Google'; } consents(); $('wJoin').textContent = $('pJoin').textContent = S.joining;
      var at = params.get('at'), problem = PROBLEMS[params.get('problem')];
      if(!at && reg && reg.next === 'done' && reg.google.status === 'connected') fresh();
      onlyAbout = at === 'about' && Boolean(reg) && reg.next !== 'hold';
      var to = reg && at === 'number' && S.number && S.number.kind === 'change' ? 'number' : at === 'code' && S.link ? 'code' : at === 'find' && !reg && S.delivery !== 'off' ? 'find' : !reg ? first() : (at === 'google' || at === 'social' && (S.socialStep || S.metaReady)) && reg.agreed && reg.next !== 'hold' ? at : onlyAbout && reg.agreed ? at : home();
      // Back from Google with everything in place: go straight on.
      if(at === 'google' && !problem && reg && reg.google.status === 'connected' && !offer()) to = home();
      show(to, false); // The code screen keeps its address: phones often reload the page after a look at WhatsApp for the code.
      history.replaceState({ id:to }, '', to === 'find' ? findAddress() : to === 'number' ? numberAddress() : '/register/' + (to === 'code' ? '?at=code' : !reg && invite ? '?invite=' + encodeURIComponent(invite) : ''));
      params = new URLSearchParams();
      if(problem) alertBox(problem);
    }).catch(function(e){ show('offline', false); alertBox(e.message); });
  }
  start();
})();
