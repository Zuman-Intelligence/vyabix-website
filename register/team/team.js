(function(){
  'use strict';
  var $ = function(id){ return document.getElementById(id); }, data = null;
  var STEP = { agree:'Agree', google:'Connect Google', social:'Instagram and Facebook', details:'Logo and prices', team:'Approvers', baseline:'First score', finished:'Finished' };
  var GOOGLE = { connected:['Google connected','ok'], expired:['Google access ended','warn'], choose:['Must pick a business','warn'], none:['No business on that Gmail','warn'], waiting:['Gmail not added yet','warn'], ready:['Ready to connect',''] };
  function el(tag, props, kids){ var e = Object.assign(document.createElement(tag), props || {}); (kids || []).forEach(function(k){ if(k) e.append(k); }); return e; }
  function api(action, body){ return fetch('/api/register-team/' + action, body ? { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body) } : {}).then(function(r){ return r.json().then(function(d){ if(r.ok) return d; var e = new Error(d.error); e.status = r.status; throw e; }); }); }
  function msg(t, good){ $('msg').hidden = !t; $('msg').textContent = t || ''; $('msg').className = good ? 'good' : ''; }
  function day(t){ return t ? new Date(t).toLocaleDateString('en-IN', { day:'numeric', month:'short' }) : ''; }
  function small(t){ return t ? el('small', { textContent:t }) : null; }

  function card(r){
    var g = GOOGLE[r.google], same = data.registrations.filter(function(x){ return x.phone === r.phone; }).length > 1;
    var link = r.link, first = r.firstScore !== null && r.firstDay !== r.scoreDay ? 'Started at ' + r.firstScore + ' on ' + day(r.firstDay) : '';
    var check = el('button', { type:'button', textContent:'Check score now', disabled:r.google !== 'connected', onclick:function(){
      var b = this; b.disabled = true; msg('');
      api('check', { id:r.id }).then(function(d){ return load().then(function(){ msg(d.problem ? 'Checked, but Google refused part of it: ' + d.problem : 'Score updated.', !d.problem); }); }).catch(function(e){ msg(e.message); b.disabled = false; }); } });
    return el('div', { className:'card reg' }, [
      el('div', {}, [el('b', { textContent:r.businessName }), small(r.ownerName + ' · +91 ' + r.phone), small(r.area), small('Registered ' + day(r.createdAt)), same ? el('span', { className:'tag warn', textContent:'Same number registered twice' }) : null]),
      el('div', {}, [el('span', { className:'tag ' + g[1], textContent:g[0] }), small(r.googleBusiness), small(r.googleEmail || r.gmail),
        r.googleVerified === false ? small('Google has not verified this business') : null,
        r.googleExpires && r.google === 'connected' ? small('Access ends ' + day(r.googleExpires)) : null,
        small(r.instagram ? 'Instagram: ' + r.instagram : ''), small(r.facebook ? 'Facebook: ' + r.facebook : ''), small(r.metaConnected ? 'Page connected' : '')]),
      el('div', {}, [r.score !== null ? el('span', { className:'score', textContent:r.score }) : null, small(r.score !== null ? 'Score on ' + day(r.scoreDay) : 'No score yet'), small(first), small(r.step === 'finished' ? 'Registration finished' : 'Stopped at: ' + STEP[r.step]), small(r.agreed ? (r.autoReplies ? 'Agreed, with automatic review replies' : 'Agreed, approves every review reply') : 'Has not accepted the current wording')]),
      r.items || r.language ? el('small', { style:'grid-column:1/-1', textContent:[r.language, 'idea at ' + r.ideaTime, r.items, r.website, r.approver ? 'also approves: ' + r.approver : ''].filter(Boolean).join(' · ') }) : null,
      el('div', { className:'act' }, [
        el('a', { className:'b', target:'_blank', rel:'noopener', href:'https://wa.me/91' + r.phone, textContent:'Open WhatsApp chat' }),
        el('button', { type:'button', textContent:'Copy personal link', onclick:function(){ navigator.clipboard.writeText(link).then(function(){ msg('Link for ' + r.businessName + ' copied. Send it only to them: it opens their registration for 30 days.', true); }, function(){ msg('Could not copy. Link: ' + link); }); } }),
        check, r.hasLogo ? el('a', { className:'b', target:'_blank', href:'/api/register-team/logo?id=' + r.id, textContent:'Logo' }) : null])]); }

  function render(){
    var rs = data.registrations, done = rs.filter(function(r){ return r.google === 'connected'; }).length;
    $('count').textContent = rs.length + ' registered, ' + done + ' with Google connected';
    $('testers').hidden = !data.testing; $('tl').value = data.testers.join('\n');
    var need = rs.filter(function(r){ return r.google === 'waiting'; }).map(function(r){ return r.gmail; });
    $('missing').textContent = need.length ? 'Waiting for you to add: ' + need.join(', ') : '';
    $('list').replaceChildren.apply($('list'), rs.map(card));
    $('wait').hidden = !data.waitlist.length;
    $('wl').replaceChildren.apply($('wl'), data.waitlist.map(function(w){ return el('p', { textContent:[w.name, '+91 ' + w.phone, w.business, day(w.at)].filter(Boolean).join(' · ') }); }));
  }
  function codes(){
    if($('app').hidden || document.hidden) return Promise.resolve();
    return api('codes').then(function(d){
      $('codes').hidden = !d.here;
      $('cl').replaceChildren.apply($('cl'), d.codes.length ? d.codes.map(function(c){ return el('p', {}, c.code ? [el('b', { textContent:c.code }), ' for +91 ' + c.phone] : ['+91 ' + c.phone + ' asked for a code, but no registration here has that number.']); }) : [el('p', { textContent:'No code is waiting.' })]);
    }, function(){}); }
  setInterval(codes, 5000); document.addEventListener('visibilitychange', codes);
  function load(){ return api('list').then(function(d){ data = d; $('login').hidden = true; $('app').hidden = false; render(); return codes(); }, function(e){ if(e.status === 401){ $('login').hidden = false; $('app').hidden = true; } else msg(e.message); }); }

  $('login').addEventListener('submit', function(e){ e.preventDefault(); msg(''); api('login', { key:$('key').value }).then(function(){ $('key').value = ''; return load(); }).then(function(){ msg(''); }).catch(function(x){ msg(x.message); }); });
  $('reload').addEventListener('click', function(){ msg(''); load(); });
  $('testers').addEventListener('submit', function(e){ e.preventDefault(); api('testers', { list:$('tl').value }).then(load).then(function(){ msg('Gmail list saved.', true); }).catch(function(x){ msg(x.message); }); });
  $('csv').addEventListener('click', function(){
    var cols = ['createdAt','businessName','ownerName','phone','area','gmail','step','agreed','autoReplies','google','googleBusiness','googleExpires','instagram','facebook','language','ideaTime','approver','items','website','firstScore','score','scoreDay'];
    // A leading quote stops spreadsheet apps from running a typed-in value as a formula.
    var cell = function(v){ v = String(v === null || v === undefined ? '' : v); if(/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    var text = [cols.join(',')].concat(data.registrations.map(function(r){ return cols.map(function(c){ return cell(r[c]); }).join(','); })).join('\r\n');
    var a = el('a', { href:URL.createObjectURL(new Blob(['\ufeff' + text], { type:'text/csv' })), download:'vyabix-registrations.csv' }); a.click(); });
  load();
})();
