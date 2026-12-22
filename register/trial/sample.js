// Preview only: made-up answers for every call in flow.js, and a list for jumping between screens.
(function(){
  'use strict';
  var V = window.VYABIX, NUMBER = '9843012345', CODE = '123456';
  V.pollMs = 600;
  var shop = { id:'locations/1', title:'Ravi Bakery', address:'DB Road, RS Puram, Coimbatore', verified:true };
  var second = { id:'locations/2', title:'Ravi Bakery Express', address:'Gandhipuram, Coimbatore', verified:true };
  var LISTS = { one:[shop], several:[shop, second], none:[], unverified:[Object.assign({}, shop, { verified:false })], taken:[Object.assign({}, shop, { taken:true })] };
  var ITEMS = [
    ['Business details and hours', 'Services are missing'], ['Reviews', '4.6 stars from 212 reviews, 38 without a reply'], ['Photos', '14 photos, newest is 5 months old'],
    ['Posts and offers', 'No post in the last 90 days'], ['Calls, directions and views', '46 calls in the last 30 days'], ['What people search for', '"cake shop near me" brings the most views'],
    ['How you compare nearby', 'Compared with 5 bakeries near you'], ['Your website', 'Opens, but is slow on a phone']];
  var RESULT = { score:62, nearby_average:71,
    components:[{ name:'Profile details', points:20, of:27 }, { name:'Reviews', points:22, of:27 }, { name:'Posts and photos', points:4, of:16 }, { name:'Seen in local searches', points:9, of:19 }, { name:'Website', points:7, of:11 }],
    fixes:[
      { what:'38 reviews have no reply', why:'You have replied to 82% of 212 reviews. Google says helpful replies can help you stand out.', fix:'drafts a reply to each one. You approve it before it goes out.' },
      { what:'Only 1 new review a month', why:'You have 212 reviews. The shops ahead of you have 301 to 540, and Google counts how many you have and how good they are.', fix:'gives you a review link and a message to send your customers.' },
      { what:'"Birthday cake" isn\'t in your services', why:'120 people found you with those words last month, but your profile doesn\'t list it.', fix:'adds the services you really offer, after you check the list.' },
      { what:'Your newest photo is 5 months old', why:'Fresh photos show customers what you sell today.', fix:'asks you for one photo a day on WhatsApp and turns it into a post.' },
      { what:'Google shows you as closed on Sunday', why:'If that is right, there is nothing to do.', fix:'corrects your hours if you are open then.' }],
    ranks:{ search:'cake shop near me', places:[9,5,12,4,1,6,11,3,14] },
    rivals:[{ name:'Sample Bakery One', rating:4.8, reviews:540, place:2.4 }, { name:'Sample Cakes Two', rating:4.7, reviews:388, place:3.8 }, { name:'Sample Sweets Three', rating:4.7, reviews:301, place:5.1 }],
    own:{ name:'Ravi Bakery', rating:4.6, reviews:212, place:7.2 },
    listing:[['Name',1],['Main category',1],['More categories',1],['Services',0],['Description',1],['Address',1],['Phone',1],['Website',1],['Logo',1],['Photos',1],['Opening hours',1],['Order link',0]],
    words:[['cake shop near me','310 people'],['birthday cake rs puram','120 people'],['bakery coimbatore','95 people']],
    strengths:['4.6 stars from 212 reviews', 'Phone number and address are correct', 'Your category matches what you sell'] };
  var BASE = { score:62, day:new Date().toLocaleDateString('en-IN', { day:'numeric', month:'long' }),
    stats:[['Views on Google, last 30 days', 1840], ['Calls, last 30 days', 46], ['Direction requests, last 30 days', 118], ['Website visits, last 30 days', 29]],
    months:[['Jun',1420],['Jul',1510],['Aug',1390],['Sep',1620],['Oct',1980],['Nov',1760]],
    terms:[['cake shop near me','310 people'],['birthday cake rs puram','120 people'],['bakery coimbatore','95 people'],['eggless cake','Fewer than 15 people']] };
  var set = {}, tries, checked, asked;
  function reset(o){ set = Object.assign({ google:'ok', list:'one', check:'ok', manager:'ok' }, o); tries = 5; checked = 0; asked = 0; }

  var answers = {
    'send-code': function(){ tries = 5; return { attempt_id:'sample', resend_after_s:30 }; },
    'verify-code': function(b){ return tries > 0 && b.code === CODE ? V.state.back ? { status:'ok', owner_name:'Ravi', next_step:'google_signin' } : { status:'ok', next_step:'google_signin' } : (tries = Math.max(0, tries - 1), { status:'wrong_code', tries_left:tries }); },
    'google-start': function(){ return { status:set.google, google_email:'ravibakery@gmail.com', locations:LISTS[set.list] }; },
    business: function(){ return { status:'ok' }; },
    'check-start': function(){ checked = 0; return { status:'ok' }; },
    'check-status': function(){
      checked++;
      var bad = set.check === 'failed', done = checked > ITEMS.length;
      var items = ITEMS.map(function(x, i){ return { name:x[0], found:x[1], state: i >= checked ? 'waiting' : i === checked - 1 ? 'doing' : bad && i === 6 ? 'failed' : 'done' }; });
      // Without the nearby comparison the other parts are scored alone: 53 of 81 points.
      var partial = Object.assign({}, RESULT, { score:65, nearby_average:null, ranks:null, components:RESULT.components.map(function(c, i){ return i === 3 ? Object.assign({}, c, { points:null }) : c; }) });
      return { items:items, done:done, result:bad ? partial : RESULT }; },
    agree: function(){ return { status:'ok', next_step:'manager_access' }; },
    'manager-access': function(){ if(set.manager === 'refused') return { status:'refused' }; asked = 0; return { status:'pending' }; },
    'manager-status': function(){ return ++asked > 2 ? { status:'confirmed', next_step:'profile_setup' } : { status:'pending' }; },
    profile: function(){ return { status:'ok' }; },
    daily: function(){ return { status:'ok', baseline:Object.assign({}, BASE, set.check === 'failed' ? { score:65 } : {}) }; }
  };
  V.api = function(action, body){
    return new Promise(function(ok){ setTimeout(ok, 350); }).then(function(){ return action === 'google-start' ? askGoogle() : null; }).then(function(said){
      if(said === 'cancelled') return { status:'cancelled' };
      return answers[action](body); }); };

  /* ---------- preview controls ---------- */
  var css = document.createElement('style');
  css.textContent = '.pv{position:fixed;z-index:30;right:16px;bottom:16px;font-size:14px}.pv>button{min-height:44px;padding:0 16px;border-radius:22px;border:1px solid var(--line2);background:#fff;color:#1d1d1f;font-weight:600;cursor:pointer}' +
    '.pv-list{position:absolute;right:0;bottom:54px;width:290px;max-width:calc(100vw - 32px);max-height:min(70vh,620px);overflow:auto;background:#fff;color:#1d1d1f;border-radius:16px;padding:14px;box-shadow:0 20px 60px #000}' +
    '.pv-list p{margin:0 0 10px;color:#55505c;font-size:13.5px}.pv-list b{display:block;margin:12px 0 4px;font-size:13px;color:#6a2c91}.pv-list button{display:block;width:100%;min-height:36px;text-align:left;border:0;background:none;border-radius:8px;padding:6px 8px;cursor:pointer}.pv-list button:hover{background:#f3eef7}.pv-list button[aria-current=true]{background:#6a2c91;color:#fff}' +
    '@media (max-width:1079px){.pv{bottom:96px;right:12px}}@media (min-width:1080px){.pv{right:32px;top:32px;bottom:auto}.pv>button{display:none}.pv-list{position:static;display:block!important;max-height:calc(100vh - 64px)}}' +
    '.pv-ask{position:fixed;inset:0;z-index:40;background:rgba(0,0,0,.65);display:grid;place-items:center;padding:20px}.pv-ask div{background:#fff;color:#1d1d1f;border-radius:18px;padding:20px;max-width:340px;display:grid;gap:12px}.pv-ask p{margin:0}.pv-ask button{min-height:46px;border-radius:12px;border:1px solid #cfc8d6;background:#fff;font-weight:600;cursor:pointer}.pv-ask button:nth-of-type(1){background:#6a2c91;color:#fff;border:0}';
  document.head.append(css);
  function el(tag, props, kids){ var e = Object.assign(document.createElement(tag), props || {}); (kids || []).forEach(function(k){ e.append(k); }); return e; }
  function askGoogle(){
    if(set.google !== 'ok') return Promise.resolve(null);
    return new Promise(function(ok){
      var done = function(v){ return function(){ box.remove(); ok(v); }; };
      var box = el('div', { className:'pv-ask' }, [el('div', {}, [el('p', {}, [el('strong', { textContent:'Preview' })]), el('p', { textContent:'On the real page, Google\'s own sign-in opens here. What should the owner do?' }), el('button', { type:'button', textContent:'Allow access', onclick:done(null) }), el('button', { type:'button', textContent:'Cancel', onclick:done('cancelled') })])]);
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); document.body.append(box); box.querySelector('button').focus(); }); }

  // Puts the sample owner at a screen as if the earlier steps were done.
  function jump(id, o){
    o = o || {}; reset(o);
    if(id === 'open') return V.open(o.back);
    var L = LISTS[set.list];
    Object.assign(V.state, { owner_name:'Ravi', back:false, number:NUMBER, resends:0, resend_after_s:30, attempt_id:'sample', google_email:'ravibakery@gmail.com', locations:L, location:L.length === 1 ? L[0] : null, result:RESULT, baseline:BASE, managed:!o.waiting, posts:id === 'done' });
    V.show(id, false);
    if(o.state) V.managerState(o.state); }
  var LIST = [
    ['Your details', [['Link opens','open'],['Coming back later','open',{ back:true }],['Enter the code','code']]],
    ['Your Google listing', [['Sign in with Google','google'],['One shop found','business'],['Several shops found','business',{ list:'several' }],['No shop found','business',{ list:'none' }],['Shop not verified','business',{ list:'unverified' }],['Shop already registered','business',{ list:'taken' }],['Live check','checking'],['Live check, one part fails','checking',{ check:'failed' }],['Score','score']]],
    ['Your approval', [['I agree','agree'],['Manager access','manager'],['Manager access refused','manager',{ manager:'refused', state:'refused' }]]],
    ['Set up', [['Logo, prices, pages','posts'],['Daily idea and approvers','daily'],['Starting point','start'],['All done','done'],['Done, manager access waiting','done',{ waiting:true }]]]];
  var list = el('div', { className:'pv-list', hidden:true }, [el('p', { textContent:'Preview with sample data. Nothing is sent or saved. Type any name and 10-digit number, then use code 123456.' })]);
  var chosen = null;
  LIST.forEach(function(g){ list.append(el('b', { textContent:g[0] })); g[1].forEach(function(x){
    var b = el('button', { type:'button', textContent:x[0], onclick:function(){ jump(x[1], x[2]); mark(b); if(innerWidth < 1080) list.hidden = true; } }); b.dataset.go = x[1]; list.append(b); }); });
  function mark(b){ chosen = b; [].forEach.call(list.querySelectorAll('button'), function(x){ x.setAttribute('aria-current', String(x === b)); }); }
  V.onShow = function(id){ var key = id === 'number' ? 'open' : id; if(!(chosen && chosen.dataset.go === key)) mark(list.querySelector('[data-go="' + key + '"]')); };
  document.body.append(el('div', { className:'pv' }, [list, el('button', { type:'button', textContent:'All screens', onclick:function(){ list.hidden = !list.hidden; } })]));

  // Keeps the open screen when a new version of the preview loads.
  var hot = window.claude && window.claude.hot;
  function boot(d){ if(d && d.id && d.id !== 'number') jump(d.id); else jump('open'); }
  if(hot && hot.snapshot) hot.snapshot(function(){ return { id:V.current }; });
  if(hot && hot.ready) hot.ready(boot); else boot(hot && hot.data);
})();
