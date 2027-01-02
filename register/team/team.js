(function(){
  'use strict';
  var $ = function(id){ return document.getElementById(id); }, data = null;
  var STEP = { agree:'Agree', google:'Connect Google', social:'Instagram and Facebook', details:'Logo and prices', team:'Approvers', baseline:'First score', finished:'Finished' };
  var GOOGLE = { connected:['Google connected','ok'], expired:['Google access ended','warn'], choose:['Must pick a business','warn'], none:['No business on that Gmail','warn'], waiting:['On the waiting list','warn'], ready:['Ready to connect',''] };
  function el(tag, props, kids){ var e = Object.assign(document.createElement(tag), props || {}); (kids || []).forEach(function(k){ if(k) e.append(k); }); return e; }
  function api(action, body){ return fetch('/api/register-team/' + action, body ? { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body) } : {}).then(function(r){ return r.json().then(function(d){ if(r.ok) return d; var e = new Error(d.error); e.status = r.status; throw e; }); }); }
  function msg(t, good){ $('msg').hidden = !t; $('msg').textContent = t || ''; $('msg').className = good ? 'good' : ''; }
  function day(t){ return t ? new Date(t).toLocaleDateString('en-IN', { day:'numeric', month:'short' }) : ''; }
  function small(t){ return t ? el('small', { textContent:t }) : null; }

  function card(r){
    var g = GOOGLE[r.google], same = data.registrations.filter(function(x){ return x.phone === r.phone; }).length > 1;
    var link = r.link, first = r.firstScore !== null && r.firstDay !== r.scoreDay ? 'Started at ' + r.firstScore + ' out of ' + r.firstOutOf + ' on ' + day(r.firstDay) : '';
    var check = el('button', { type:'button', textContent:'Check score now', disabled:r.google !== 'connected', onclick:function(){
      var b = this; b.disabled = true; msg('');
      api('check', { id:r.id }).then(function(d){ return load().then(function(){ msg(d.problem ? 'Checked, but Google refused part of it: ' + d.problem : 'Score updated.', !d.problem); }); }).catch(function(e){ msg(e.message); b.disabled = false; }); } });
    return el('div', { className:'card reg' }, [
      el('div', {}, [el('b', { textContent:r.businessName }), small(r.ownerName + ' · +91 ' + r.phone), small(r.area), small('Registered ' + day(r.createdAt)), r.closedAt ? el('span', { className:'tag warn', textContent:'Closed: tapped Stop on ' + day(r.closedAt) + (r.googleKept ? '. Remove Google access by ' + day(+new Date(r.closedAt) + 7 * 864e5) : '') }) : r.stopped ? el('span', { className:'tag warn', textContent:r.stopped === 'reply' ? 'Replied STOP: don\'t message' : 'Asked us to stop: don\'t message' }) : null, r.yesAt ? small('Said yes on WhatsApp ' + day(r.yesAt)) : r.needsYes ? el('span', { className:'tag warn', textContent:'Has not tapped Yes yet' }) : null, r.quietAt ? el('span', { className:'tag warn', textContent:'Quiet since ' + day(r.quietSince) + ': please call. Stopped at: ' + r.quietAt }) : null, same ? el('span', { className:'tag warn', textContent:'Same number registered twice' }) : null]),
      el('div', {}, [el('span', { className:'tag ' + g[1], textContent:g[0] }), small(r.googleBusiness), small(r.placeId ? 'Place ID: ' + r.placeId : ''), small(r.googleEmail || r.gmail),
        data.manager ? small(r.managed ? 'Vyabix is a manager' : r.google === 'connected' ? 'Vyabix is not a manager yet' : '') : null,
        r.googleVerified === false ? small('Google has not verified this business') : null,
        r.googleExpires && r.google === 'connected' && !r.managed ? small('Access ends ' + day(r.googleExpires)) : null,
        small(r.instagram ? 'Instagram: ' + r.instagram : ''), small(r.facebook ? 'Facebook: ' + r.facebook : ''), small(r.metaConnected ? 'Page connected' : '')]),
      el('div', {}, [r.score !== null ? el('span', { className:'score', textContent:r.score }) : null, small(r.score !== null ? 'Out of ' + r.scoreOutOf + ', on ' + day(r.scoreDay) : 'No score yet'), small(first), small(r.step === 'finished' ? 'Registration finished' : 'Stopped at: ' + STEP[r.step]), small(r.agreed ? (r.autoReplies ? 'Agreed, with automatic review replies' : 'Agreed, approves every review reply') : 'Has not accepted the current wording')]),
      r.items || r.language ? el('small', { style:'grid-column:1/-1', textContent:[r.language, 'idea at ' + r.ideaTime, r.items, r.website, r.approver ? 'also approves: ' + r.approver : ''].filter(Boolean).join(' · ') }) : null,
      el('div', { className:'act' }, [
        el('a', { className:'b', target:'_blank', rel:'noopener', href:'https://wa.me/91' + r.phone, textContent:'Open WhatsApp chat' }),
        el('button', { type:'button', textContent:'Copy personal link', onclick:function(){ navigator.clipboard.writeText(link).then(function(){ msg('Link for ' + r.businessName + ' copied. Send it only to them: it opens their registration for 30 days.', true); }, function(){ msg('Could not copy. Link: ' + link); }); } }),
        el('button', { type:'button', textContent:r.stopped ? 'They want messages again' : 'Stop messages', onclick:function(){ press(this, function(){ return api('stop', { id:r.id, stopped:!r.stopped }); }); } }),
        check, r.googleKept && (r.closedAt || r.stopped) ? remove(r) : null, data.testSite ? over(r) : null, r.hasLogo ? el('a', { className:'b', target:'_blank', href:'/api/register-team/logo?id=' + r.id, textContent:'Logo' }) : null])]); }

  // First name, business and Gmail, then what the team does next.
  function hello(r){ return 'Hi ' + r.ownerName + ', you\'re ready to join Vyabix. Please open your personal link and sign in with ' + r.gmail + ' to continue: ' + r.link + '\n\nSince we are still testing, you may see a Google warning. Tap Continue to proceed.'; }
  function again(r){ return 'Hi ' + r.ownerName + ', Google asks you to allow access again every 7 days during our trial. Please open your personal link and sign in with ' + (r.googleEmail || r.gmail) + '. It takes one minute: ' + r.link; }
  function renewRow(r){
    return el('div', { className:'wr' }, [
      el('div', {}, [el('b', { textContent:r.businessName }), small(r.ownerName + ' · +91 ' + r.phone + ' · ' + (r.googleEmail || r.gmail))]),
      el('div', { className:'act' }, [
        el('span', { className:'tag warn', textContent:r.google === 'expired' ? 'Access has ended' : 'Access ends ' + new Date(r.googleExpires).toLocaleString('en-IN', { day:'numeric', month:'short', hour:'numeric', minute:'2-digit' }) }),
        el('a', { className:'b p', target:'_blank', rel:'noopener', href:'https://wa.me/91' + r.phone + '?text=' + encodeURIComponent(again(r)), textContent:'Send renewal link' })])]); }
  function renewals(){
    var list = data.registrations.filter(function(r){ return r.renew; });
    $('renew').hidden = !list.length; $('renewH').textContent = 'Google sign-in to renew: ' + list.length;
    $('rl').replaceChildren.apply($('rl'), list.map(renewRow)); }
  // The first press only asks, because the owner would have to sign in again.
  function remove(r){ return el('button', { type:'button', textContent:'Remove Google access', onclick:function(){
    if(!this.dataset.sure){ this.dataset.sure = 1; this.textContent = 'Press again to remove it for good'; return; }
    press(this, function(){ return api('google-remove', { id:r.id }).then(function(){ setTimeout(function(){ msg('Google access for ' + r.businessName + ' is removed.', true); }); }); }); } }); }
  // Test sites only.
  function over(r){ return el('button', { type:'button', textContent:'Start this test over', onclick:function(){
    if(!this.dataset.sure){ this.dataset.sure = 1; this.textContent = 'Press again to clear +91 ' + r.phone; return; }
    press(this, function(){ return api('start-over', { id:r.id }).then(function(){ setTimeout(function(){ msg('+91 ' + r.phone + ' can join again from the beginning.', true); }); }); }); } }); }
  function ours(){
    var m = data.manager, n = data.registrations.filter(function(r){ return r.managed; }).length;
    $('ours').hidden = !data.googleReady; $('ours').classList.toggle('late', Boolean(m && m.renew));
    $('oText').textContent = !m ? 'Sign in once with the Google account that will manage customers\' listings. Its Gmail must be on Google\'s test list. Then friends can make it a manager, and only this account signs in every 7 days.'
      : m.email + ' manages ' + n + (n === 1 ? ' listing. ' : ' listings. ') + (m.ended ? 'Its sign-in has ended, so please renew it now.' : m.expiresAt ? 'Its sign-in ends ' + new Date(m.expiresAt).toLocaleString('en-IN', { weekday:'short', day:'numeric', month:'short', hour:'numeric', minute:'2-digit' }) + '.' : '');
    $('oBtn').textContent = m ? 'Renew our sign-in' : 'Sign in as Vyabix'; }
  var BACK = { ok:'Vyabix\'s own Google account is signed in.', other:'That is a different Google account. Please choose the one that manages the listings.', denied:'Google access was not allowed, so nothing changed.', scope:'Please try again and tick the box that lets Vyabix manage Business Profiles.', session:'That took too long, or opened in another browser. Please try again.', google:'Google did not answer properly. Please try again in a minute.' };
  function press(b, work){ b.disabled = true; msg(''); return work().then(load).catch(function(e){ msg(e.message); b.disabled = false; }); }
  function waitRow(r){
    var added = r.google !== 'waiting';
    return el('div', { className:'wr' }, [
      el('div', {}, [el('b', { textContent:r.gmail }), small(r.ownerName + ', ' + r.businessName + ' · +91 ' + r.phone + ' · joined ' + day(r.createdAt))]),
      el('div', { className:'act' }, r.stopped ? [el('span', { className:'tag warn', textContent:'Asked us to stop: don\'t message' })] : added ? [
        el('span', { className:'tag warn', textContent:r.needsYes ? 'Added. Their link goes out when they tap Yes' : 'Added, but not told yet' }),
        el('a', { className:'b', target:'_blank', rel:'noopener', href:'https://wa.me/91' + r.phone + '?text=' + encodeURIComponent(hello(r)), textContent:'Message them on WhatsApp' }),
        el('button', { type:'button', textContent:'Mark as sent', onclick:function(){ press(this, function(){ return api('told', { id:r.id }); }); } })
      ] : [
        el('button', { type:'button', textContent:'Copy Gmail', onclick:function(){ navigator.clipboard.writeText(r.gmail).then(function(){ msg('Copied ' + r.gmail, true); }, function(){ msg('Could not copy. Please select it instead.'); }); } }),
        el('button', { type:'button', className:'p', textContent:'I\'ve added it', onclick:function(){ press(this, function(){ return api('ready', { id:r.id }).then(function(d){ setTimeout(function(){ msg(d.sent ? r.ownerName + ' has been told on WhatsApp.' : d.needsYes ? 'Saved. ' + r.ownerName + ' gets the link after tapping Yes in our first WhatsApp message.' : 'Saved. Now message ' + r.ownerName + ' with the button below.', true); }); }); }); } })
      ])]); }
  function numRow(u){
    return el('div', { className:'wr' }, [
      el('div', {}, [el('b', { textContent:'+91 ' + u.phone }), small(new Date(u.at).toLocaleString('en-IN', { day:'numeric', month:'short', hour:'numeric', minute:'2-digit' }))]),
      el('div', { className:'act' }, [
        el('span', { className:'tag warn', textContent:u.proved ? 'Number confirmed, questions not answered' : 'Number not verified' }),
        el('a', { className:'b', target:'_blank', rel:'noopener', href:'https://wa.me/91' + u.phone, textContent:'Open WhatsApp chat' })
      ].concat(u.ready ? [] : el('button', { type:'button', textContent:'The number is right', onclick:function(){
          if(!this.dataset.sure){ this.dataset.sure = 1; this.textContent = 'Press again to let them go on'; return; }
          press(this, function(){ return api('number-ok', { id:u.id }).then(function(){ setTimeout(function(){ msg('Done. Ask them to open the registration page again in the same browser. It goes straight to the questions.', true); }); }); }); } })))]); }
  function numbers(){
    $('nums').hidden = !data.numbers.length; $('numH').textContent = 'Stopped at the start: ' + data.numbers.length;
    $('nl').replaceChildren.apply($('nl'), data.numbers.map(numRow)); }
  function holds(){
    var list = data.registrations.filter(function(r){ return data.testing && (r.google === 'waiting' || r.readyAt && !r.told && r.google === 'ready'); });
    $('gList').href = data.testUsersUrl;
    $('hold').hidden = !list.length; $('holdH').textContent = 'Waiting for Google access: ' + list.length;
    document.title = (list.length ? '(' + list.length + ') ' : '') + 'Vyabix registrations';
    $('hl').replaceChildren.apply($('hl'), list.map(waitRow)); }

  function render(){
    holds(); numbers(); renewals(); ours();
    var rs = data.registrations, done = rs.filter(function(r){ return r.google === 'connected'; }).length;
    $('count').textContent = rs.length + ' registered, ' + done + ' with Google connected';
    $('testers').hidden = !data.testing; $('tl').value = data.testers.join('\n');
    $('list').replaceChildren.apply($('list'), rs.map(card));
    $('wait').hidden = !data.waitlist.length;
    $('wl').replaceChildren.apply($('wl'), data.waitlist.map(function(w){ return el('p', { textContent:[w.name, '+91 ' + w.phone + (w.unproved ? ' (number not verified)' : ''), w.business, day(w.at)].filter(Boolean).join(' · ') }); }));
  }
  function codes(){
    if($('app').hidden || document.hidden) return Promise.resolve();
    return api('codes').then(function(d){
      $('codes').hidden = !d.here;
      $('cl').replaceChildren.apply($('cl'), d.codes.length ? d.codes.map(function(c){ return el('p', {}, c.code ? [el('b', { textContent:c.code }), ' for +91 ' + c.phone] : ['+91 ' + c.phone + ' asked for a code, but no registration here has that number.']); }) : [el('p', { textContent:'No code is waiting.' })]);
    }, function(){}); }
  setInterval(codes, 5000);
  // New people show up by themselves. A half-edited Gmail list is left alone.
  setInterval(function(){ if(!$('app').hidden && !document.hidden && $('tl').value === data.testers.join('\n')) api('list').then(function(d){ data = d; render(); }).catch(function(){}); }, 30000); document.addEventListener('visibilitychange', codes);
  function load(){ return api('list').then(function(d){ data = d; $('login').hidden = true; $('app').hidden = false; render(); return codes(); }, function(e){ if(e.status === 401){ $('login').hidden = false; $('app').hidden = true; } else msg(e.message); }); }

  $('login').addEventListener('submit', function(e){ e.preventDefault(); msg(''); api('login', { key:$('key').value }).then(function(){ $('key').value = ''; return load(); }).then(function(){ msg(''); }).catch(function(x){ msg(x.message); }); });
  $('reload').addEventListener('click', function(){ msg(''); load(); });
  $('testers').addEventListener('submit', function(e){ e.preventDefault(); api('testers', { list:$('tl').value }).then(load).then(function(){ msg('Gmail list saved.', true); }).catch(function(x){ msg(x.message); }); });
  $('csv').addEventListener('click', function(){
    var cols = ['createdAt','businessName','ownerName','phone','area','gmail','step','agreed','autoReplies','google','googleBusiness','googleExpires','instagram','facebook','language','ideaTime','approver','items','website','firstScore','firstOutOf','score','scoreOutOf','scoreDay'];
    // A leading quote stops spreadsheet apps from running a typed-in value as a formula.
    var cell = function(v){ v = String(v === null || v === undefined ? '' : v); if(/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    var text = [cols.join(',')].concat(data.registrations.map(function(r){ return cols.map(function(c){ return cell(r[c]); }).join(','); })).join('\r\n');
    var a = el('a', { href:URL.createObjectURL(new Blob(['\ufeff' + text], { type:'text/csv' })), download:'vyabix-registrations.csv' }); a.click(); });
  var back = new URLSearchParams(location.search).get('google');
  if(back) history.replaceState(null, '', location.pathname);
  load().then(function(){ if(Object.hasOwn(BACK, back || '')) msg(BACK[back], back === 'ok'); });
})();
