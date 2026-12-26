'use strict';
/* LOOP D183 — persistence hardening, in real windows of one browser profile (one origin: one localStorage, one IndexedDB,
   one lock manager), driven over CDP in Microsoft Edge (Chromium). Each race boundary is forced in the page (a transaction
   whose abort handler is held until another window has committed, a head that refuses its write, a renderer held in a busy
   loop between two writes and then crashed), never left to timing. After each scenario: what is stored (localStorage and
   the IndexedDB head), what every window holds in memory, what its Log shows, and its XP agree.

   node qa/d183-persistence.js [--app DIR] [--old105 DIR] [--old106 DIR] [--only Z1,Z7] [--sizes 390|all|WxH,...]
                               [--reduce-motion] [--headed] [--json FILE]

   --app      the app folder served at / (default: the repo). Point it at a 10.106 checkout to see the defects happen.
   --old105   a LOOP 10.105 checkout, served at /old105/ on the same origin (git archive 4ce0db5): Z7 runs it beside --app.
   --old106   a LOOP 10.106 checkout, served at /old106/ (git archive b116c24).
   Service workers are not registered in these windows, so each path runs exactly the build it serves.
   Exit code: the number of failed checks. Chromium only: WebKit (iOS Safari) is not driven here. */
const path = require('path'), fs = require('fs'), http = require('http'), os = require('os');
const { launch, sleep } = require('./cdp');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i === -1 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const APP = path.resolve(opt('app', path.join(__dirname, '..')));
const OLD105 = opt('old105', null) ? path.resolve(opt('old105')) : null;
const OLD106 = opt('old106', null) ? path.resolve(opt('old106')) : null;
const ALL = [[320, 568], [375, 667], [390, 844], [430, 932], [768, 1024], [1024, 768], [1280, 800]];
const SIZES = (() => { const s = opt('sizes', '390'); if(s === 'all') return ALL; return String(s).split(',').map(x => x === '390' ? [390, 844] : x.split('x').map(Number)); })();
const ONLY = opt('only', null) ? String(opt('only')).split(',') : null;
const RM = !!opt('reduce-motion', false), HEADED = !!opt('headed', false);
const JSON_OUT = opt('json', null);

let pass = 0, fail = 0; const results = [];
function T(name, ok, detail){
  ok ? pass++ : fail++;
  results.push({ name, ok: !!ok, detail: ok ? undefined : detail });
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (ok || detail === undefined ? '' : ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600)));
}

/* ---- one origin, several builds ---- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
function serveAll(){
  return new Promise(r => {
    const srv = http.createServer((q, s) => {
      let u = decodeURIComponent(q.url.split('?')[0]);
      let root = APP;
      if(OLD105 && u.indexOf('/old105/') === 0){ root = OLD105; u = u.slice(7); }
      else if(OLD106 && u.indexOf('/old106/') === 0){ root = OLD106; u = u.slice(7); }
      if(u.endsWith('/')) u += 'index.html';
      const f = path.join(root, path.normalize(u).replace(/^([\\/])+/, ''));
      if(f.indexOf(root) !== 0 || !fs.existsSync(f) || fs.statSync(f).isDirectory()){ s.writeHead(404); s.end(); return; }
      s.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(f).pipe(s);
    });
    srv.listen(0, '127.0.0.1', () => r({ url: 'http://127.0.0.1:' + srv.address().port + '/', close: () => srv.close() }));
  });
}

const DAY = 864e5;
const iso = d => { const z = new Date(d); return z.getFullYear() + '-' + String(z.getMonth() + 1).padStart(2, '0') + '-' + String(z.getDate()).padStart(2, '0'); };
const W = (id, daysAgo, title, kg, extra) => Object.assign({ id: String(id), title, category: 'upper', date: iso(Date.now() - daysAgo * DAY), notes: '',
  exercises: [{ name: 'Bench Press', effort: '8', bodyweight: false, sets: [{ weight: String(kg), reps: '8', rir: '2', type: 'working', completed: true }, { weight: String(kg), reps: '8', rir: '2', type: 'working', completed: true }] }] }, extra || {});
const HIST = () => [W(1700000000001, 8, 'Upper A', 135), W(1700000000002, 6, 'Upper B', 140), W(1700000000003, 4, 'Upper A', 145)];
const BASE_IDS = ['1700000000001', '1700000000002', '1700000000003'];

/* ---- in the page ---- */
const NOSW = `try{ if(navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {}); }catch(e){}`;
const NOIDB = `try{ Object.defineProperty(window, 'indexedDB', { configurable: true, get(){ return undefined; } }); }catch(e){}`;
const NO_EVENTS = `window.addEventListener('storage', e => { e.stopImmediatePropagation(); }, true);`;
/* a head write that fails once, after localStorage took the text; and the abort's handler held until released */
const HOOKS = `(() => {
  if(window.__hooks) return true; window.__hooks = true;
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function(v){ if(window.__failPut && v && v.key === 'workoutLog'){ window.__failPut = false; throw new DOMException('refused by the rig', 'QuotaExceededError'); } return put.apply(this, arguments); };
  const d = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'onabort');
  window.__held = [];
  Object.defineProperty(IDBTransaction.prototype, 'onabort', { configurable: true, get(){ return d.get.call(this); },
    set(fn){ d.set.call(this, typeof fn !== 'function' ? fn : function(ev){ const go = () => fn.call(this, ev); if(window.__holdAbort) window.__held.push(go); else go(); }); } });
  window.__release = () => { window.__holdAbort = false; const h = window.__held.splice(0); h.forEach(f => f()); return h.length; };
  return true; })()`;
/* the renderer held between a write's two localStorage writes (whichever comes second in the build), so it can be crashed there */
/* D191 — the history is committed to the head alone and its marker follows: the only gap left is between those two, so the
   window is held as it comes to write the marker, its workout committed and nobody told */
const HOLD_BETWEEN = `(() => { const f = Storage.prototype.setItem; let seen = 0;
  if(typeof storeHomeKey === 'function'){ Storage.prototype.setItem = function(k, v){ if(k === 'loop_workoutLog@commit' && !seen++){ const t = Date.now(); while(Date.now() - t < 6000){} } f.call(this, k, v); }; return true; }
  Storage.prototype.setItem = function(k, v){ f.call(this, k, v); if(k === 'loop_workoutLog' || k === 'loop_workoutLog@commit'){ if(++seen === 2){ const t = Date.now(); while(Date.now() - t < 6000){} } } }; return true; })()`;
const READY = `typeof renderAll === 'function' && !!document.querySelector('.tabbar') && Array.isArray(workoutLog)`;
const STORED = `JSON.parse(localStorage.getItem('loop_workoutLog') || '[]').map(w => w.id)`;
const MEM = `workoutLog.map(w => w.id)`;
const HEAD = key => `(async () => { if(typeof STORE_COMMIT === 'undefined') return null; const db = await storeCommitDb(); if(!db) return null;
  return await new Promise(r => { const tx = db.transaction('heads', 'readonly'); const q = tx.objectStore('heads').get(${JSON.stringify(key || 'workoutLog')}); q.onsuccess = () => r(q.result ? { seq: q.result.seq, text: q.result.text === undefined ? null : q.result.text } : null); q.onerror = () => r(null); }); })()`;
const XP = `(() => { try{ return getCurrentProgression().lifetimeXP; }catch(e){ return null; } })()`;
const ADD = w => `(async () => { workoutLog.push(${JSON.stringify(w)}); try{ invalidateSortedLogCache(); }catch(e){} return await persistLog(); })()`;
const VERSION = `(() => { try{ return getLatestUpdateId(); }catch(e){ return null; } })()`;
/* what the Log shows for today, as drawn */
const LOG_TODAY = `(() => { try{ switchTab('history'); historySelectedDate = localDateStr(); renderSelectedDay(); }catch(e){} const el = document.getElementById('historySelectedDay'); return el ? el.innerText : ''; })()`;

async function open(b, url, size, init){
  const pg = await b.page(null, size, NOSW + (init || ''));
  if(RM) await pg.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await pg.go(url); await pg.waitFor(READY, 20000); await sleep(700);
  return pg;
}
async function seed(pg, url, log){
  await pg.ev(`(() => { localStorage.clear(); sessionStorage.clear();
    localStorage.setItem('loop_onboarding', JSON.stringify({ version:1, completedVersion:1, completedAt:'2026-09-01T00:00:00Z', skipped:false, hintsSeen:{ ranks:true, rir:true } }));
    localStorage.setItem('loop_lastSeenUpdateId', JSON.stringify('v10-999'));
    localStorage.setItem('loop_dataSchemaVersion', '1');
    localStorage.setItem('loop_selectedPlan', JSON.stringify('upperlower'));
    localStorage.setItem('loop_workoutLog', ${JSON.stringify(JSON.stringify(log || HIST()))});
    return true; })()`);
  await pg.go(url); await pg.waitFor(READY, 20000); await sleep(800);
}
async function setup(size, o){
  const opts = o || {};
  const b = await launch({ headed: HEADED });
  const url = SRV.url + 'index.html';
  const A = await open(b, url, size, opts.initA);
  await seed(A, url, opts.log);
  const B = await open(b, url, size, opts.initB);
  return { b, A, B, url, close: () => b.close() };
}
/* everything agrees: localStorage, the head, each window's memory, its Log for today, its XP — and a window opened now */
async function agree(label, b, url, size, pages, want){
  await sleep(600);
  for(const p of pages){ await p.ev(`(() => { try{ document.dispatchEvent(new Event('visibilitychange')); }catch(e){} return true; })()`).catch(() => {}); }
  await sleep(900);
  const C = await open(b, url, size);
  const stored = await C.ev(STORED), head = await C.ev(HEAD());
  const mark = await C.ev(`localStorage.getItem('loop_workoutLog@commit')`), named = /^H(\d+)\./.exec(mark || '');   // D191: the marker names the head's own write
  const headIds = head && head.text ? JSON.parse(head.text).map(w => w.id) : (head ? [] : null);
  const mems = [], logs = [], xps = [];
  for(const p of pages.concat([C])){ mems.push(await p.ev(MEM)); logs.push(await p.ev(LOG_TODAY)); xps.push(await p.ev(XP)); }
  const same = a => a.every(x => JSON.stringify(x) === JSON.stringify(a[0]));
  /* the Log for today shows each of today's stored workouts by its title, in every window (as drawn; case as CSS sets it) */
  const today = await C.ev(`workoutLog.filter(w => w.date === localDateStr()).map(w => String(w.title || '').toLowerCase())`);
  const shown = logs.every(l => today.every(t => l.toLowerCase().indexOf(t) !== -1));
  const ok = JSON.stringify(stored) === JSON.stringify(headIds) && same(mems.map(m => m.slice().sort())) && JSON.stringify(mems[0].slice().sort()) === JSON.stringify(stored.slice().sort())
    && shown && same(xps) && (!named || (!!head && +named[1] === head.seq)) && (!want || want(stored, logs[0]));
  T(label, ok, { mark, seq: head && head.seq, stored, headIds, mems: mems.map(m => m.length), xps, log: logs.map(l => l.replace(/\s+/g, ' ').slice(0, 80)) });
  return { stored, C };
}
/* a workout opened in a window as the athlete opens one, one set ticked by a real press, then its own Finish */
async function startWorkout(pg){
  await pg.ev(`(async () => { const t = (getTemplates('upper') || [])[0]; await startTemplateLog('upper', t.id); return true; })()`);
  await sleep(500);
  await pg.ev(`(() => { markWarmupStagePassed(); goToWorkoutStep(0); return true; })()`);
  await sleep(300);
  await pg.ev(`(() => { const b = document.querySelector('#logOverlay .set-row .set-complete-btn'); if(b) b.scrollIntoView({ block: 'center' }); return !!b; })()`);
  const t = await pg.tap('#logOverlay .set-row .set-complete-btn');
  await sleep(300);
  return t.ok;
}
async function finishWorkout(pg){
  await pg.ev(`(() => { goToWorkoutStep(STEP_FINISH); return true; })()`); await sleep(400);
  const t = await pg.tap('#logOverlay .ws-nav-fwd.is-finish');
  await sleep(1800);
  return t.ok;
}
const draftOf = pg => pg.ev(`localStorage.getItem('loop_activeWorkoutDraft')`);

const SCEN = {};
/* ================================================================== */
/* Z1 (brief 4) a write that aborts after localStorage took it, its abort heard only after another window committed */
SCEN.Z1 = async size => {
  /* B hears no storage events, so its own read cannot set A's uncommitted write aside first: its save decides with it there */
  const { b, A, B, url, close } = await setup(size, { initB: NO_EVENTS });
  try{
    await A.ev(HOOKS);
    await A.ev(`(() => { window.__failPut = true; window.__holdAbort = true; return true; })()`);
    const pa = A.ev(ADD(W(1800000000101, 0, 'Push (A, refused)', 185)));
    await sleep(600);
    const half = await B.ev(STORED);
    const rb = await B.ev(ADD(W(1800000000102, 0, 'Legs (B)', 225)));
    await sleep(300);
    const held = await A.ev('window.__release()');
    const ra = await pa;
    T(`Z1 ${size.join('x')} the boundary was reached: A's uncommitted write was nowhere B could see it (D191), and A's abort was heard only after B committed`, !half.includes('1800000000101') && held >= 1 && rb === true, { half, held, rb });
    T(`Z1 ${size.join('x')} A is told not saved, B is told saved`, ra === false && rb === true, { ra, rb });
    await agree(`Z1 ${size.join('x')} B's workout is stored (nothing written back blind over it), A's is not; localStorage, the head, both windows' memory, Log and XP agree`, b, url, size, [A, B],
      s => s.includes('1800000000102') && !s.includes('1800000000101') && BASE_IDS.every(x => s.includes(x)));
  } finally { await close(); }
};
/* Z2 (brief 2, 3) a window crashes before its write began, and after localStorage took it but before the head committed */
SCEN.Z2 = async size => {
  for(const where of ['before', 'between']){
    const { b, A, B, url, close } = await setup(size);
    try{
      const heads = ids => ids.includes('1800000000201');
      if(where === 'before') await A.ev(`(() => { const f = idListDecide; idListDecide = function(){ const t = Date.now(); while(Date.now() - t < 6000){} return f.apply(this, arguments); }; return true; })()`);
      else await A.ev(HOLD_BETWEEN);
      A.ev(ADD(W(1800000000201, 0, 'Push (A, crashed)', 185))).catch(() => {});
      await sleep(1200);
      const seen = where === 'between' ? await B.ev(STORED) : [];
      A.crash(); await sleep(1500);
      /* B heard A's writes (storage events) and read what is stored in the step: it does not show the workout that never committed */
      const shown = await B.ev(MEM);
      if(where === 'between') T(`Z2 ${size.join('x')} A crashed between its commit and its marker: its workout is in the head, and B, never told, still shows what it had`, heads(seen) && !shown.includes('1800000000201'), { seen, shown });
      const rb = await B.ev(ADD(W(1800000000202, 0, 'Legs (B)', 225)));
      T(`Z2 ${size.join('x')} crash ${where === 'before' ? 'before its write began' : 'between its commit and its marker'}: B is told saved`, rb === true, { rb });
      await agree(`Z2 ${size.join('x')} … ${where === 'before' ? 'the workout never committed is not stored anywhere' : 'the workout that was committed is kept'}; B's is stored; everything agrees`, b, url, size, [B],
        s => s.includes('1800000000202') && s.includes('1800000000201') === (where === 'between') && BASE_IDS.every(x => s.includes(x)));
    } finally { await close(); }
  }
};
/* Z3 (brief 5) two windows launch together after a crash left a committed write without its marker (D191) */
SCEN.Z3 = async size => {
  const { b, A, B, url, close } = await setup(size);
  try{
    await A.ev(HOLD_BETWEEN);
    A.ev(ADD(W(1800000000301, 0, 'Push (A, crashed)', 185))).catch(() => {});
    await sleep(1200); A.crash(); await sleep(1500);
    await B.ev(`(() => { location.reload(); return true; })()`).catch(() => {});
    const C = await b.page(null, size, NOSW); const pc = C.go(url);
    await sleep(100); await pc;
    await B.waitFor(READY, 20000); await C.waitFor(READY, 20000); await sleep(1500);
    await agree(`Z3 ${size.join('x')} two windows launching at once after the crash both show the workout that was committed, and the marker is set right`, b, url, size, [B, C],
      s => s.includes('1800000000301') && BASE_IDS.every(x => s.includes(x)) && s.length === 4);
  } finally { await close(); }
};
/* Z4 (brief 6) a full store at the head, and at localStorage, as the athlete finishes a workout */
SCEN.Z4 = async size => {
  for(const where of ['head', 'localStorage']){
    const { b, A, B, url, close } = await setup(size);
    try{
      await A.ev(HOOKS);
      const ticked = await startWorkout(A);
      if(where === 'head') await A.ev(`(() => { window.__failPut = true; return true; })()`);
      else await A.ev(`(() => { const f = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v){ if(window.__full && k === 'loop_workoutLog') throw new DOMException('full', 'QuotaExceededError'); return f.call(this, k, v); }; window.__full = true; return true; })()`);
      A.dialogs.length = 0;
      await finishWorkout(A);
      await A.ev(`(() => { window.__full = false; return true; })()`);
      const said = A.dialogs.slice(), draft = await draftOf(A);
      if(where === 'head') T(`Z4 ${size.join('x')} the head refuses the write at Finish: not saved, said ("Couldn't save this workout… still in progress"), the workout kept in progress`,
        ticked && said.some(m => /Couldn't save this workout/.test(m)) && !!draft && draft !== 'null', { said, draft });
      else T(`Z4 ${size.join('x')} a localStorage with no room for the history: Finish saves all the same (D191), nothing said, no workout left in progress`, ticked && !said.length && (!draft || draft === 'null'), { said, draft });
      await agree(`Z4 ${size.join('x')} … ${where === 'head' ? 'nothing of it is stored' : 'it is stored once'}, and everything agrees`, b, url, size, [A, B], s => s.length === (where === 'head' ? 3 : 4));
    } finally { await close(); }
  }
};
/* Z5 (brief 7) no IndexedDB in window A */
SCEN.Z5 = async size => {
  const { b, A, B, url, close } = await setup(size, { initA: NOIDB });
  try{
    const noIdb = await A.ev(`typeof indexedDB === 'undefined'`);
    await startWorkout(A); A.dialogs.length = 0;
    await finishWorkout(A);
    const said = A.dialogs.slice(), s1 = await A.ev(STORED), draft = await draftOf(A);
    T(`Z5 ${size.join('x')} no IndexedDB in this window, another LOOP window open: Finish saves nothing and says why, the workout kept in progress`,
      noIdb && said.some(m => /open in another window, and this browser can’t keep two windows’ saves apart/.test(m)) && s1.length === 3 && !!draft, { noIdb, said, n: s1.length, draft: !!draft });
    await B.send('Page.close').catch(() => {}); await sleep(1500);
    /* a closed page's Web Lock is released by the browser a moment later, longer under load: wait (up to 15 s) until window A
       no longer sees another LOOP window's lock — the condition LOOP itself checks — rather than a fixed pause (D184) */
    for(let t = 0; t < 30; t++){
      const others = await A.ev(`(async () => { const q = await navigator.locks.query(); return ((q && q.held) || []).filter(l => l && typeof l.name === 'string' && l.name.indexOf('loop-window:') === 0 && l.name !== STORE_COMMIT.presence).length; })()`).catch(() => 0);
      if(!others) break;
      await sleep(500);
    }
    await A.ev(`(async () => { await resumeActiveWorkout(); return true; })()`).catch(() => {}); await sleep(800);
    A.dialogs.length = 0;
    await finishWorkout(A);
    const s2 = await A.ev(STORED);
    T(`Z5 ${size.join('x')} … with the other window closed, it saves`, s2.length === 4, { s2, said: A.dialogs });
    await agree(`Z5 ${size.join('x')} … and a window with IndexedDB opened afterwards takes that save into the head; everything agrees`, b, url, size, [A], s => s.length === 4);
  } finally { await close(); }
};
/* Z6 (brief 8) a window that hears no storage events, in the background while another saves twice, then seen again */
SCEN.Z6 = async size => {
  const { b, A, B, url, close } = await setup(size, { initB: NO_EVENTS });
  try{
    await B.hidden(true);
    await A.ev(ADD(W(1800000000601, 0, 'Push (A)', 185)));
    await A.ev(ADD(W(1800000000602, 0, 'Pull (A)', 160)));
    const before = await B.ev(MEM);
    await B.hidden(false);
    await B.ev(`(() => { document.dispatchEvent(new Event('visibilitychange')); return true; })()`); await sleep(900);
    const after = await B.ev(MEM);
    T(`Z6 ${size.join('x')} a window that heard nothing of two saves shows both once it is seen again`, !before.includes('1800000000601') && after.includes('1800000000601') && after.includes('1800000000602'), { before: before.length, after: after.length });
    await agree(`Z6 ${size.join('x')} … everything agrees`, b, url, size, [A, B], s => s.length === 5);
  } finally { await close(); }
};
/* Z7 (brief 9) LOOP 10.105 and 10.106 open beside this build */
SCEN.Z7 = async size => {
  if(!OLD105 || !OLD106){ T('Z7 needs --old105 and --old106', false, 'not given'); return; }
  const { b, A, url, close } = await setup(size);
  try{
    const L = await open(b, SRV.url + 'old105/index.html', size);
    const O = await open(b, SRV.url + 'old106/index.html', size);
    const v = [await A.ev(VERSION), await L.ev(VERSION), await O.ev(VERSION)];
    await A.ev(ADD(W(1800000000701, 0, 'Push (this build)', 185)));
    await sleep(400);
    const rl = await L.ev(ADD(W(1800000000702, 0, 'Legs (10.105)', 225)));   // its whole, stale copy
    await sleep(900);
    const ro = await O.ev(ADD(W(1800000000703, 0, 'Pull (10.106)', 160)));
    await sleep(900);
    T(`Z7 ${size.join('x')} three builds open on one origin (this, 10.105, 10.106), each saves a workout and is told saved`, v[1] === 'v10-105' && v[2] === 'v10-106' && rl === true && ro === true, { v, rl, ro });
    await agree(`Z7 ${size.join('x')} … all three workouts are kept: the 10.105 tab's whole stale copy did not cost this build's save, and 10.106's save is kept beside both`, b, url, size, [A],
      s => ['1800000000701', '1800000000702', '1800000000703'].every(x => s.includes(x)) && BASE_IDS.every(x => s.includes(x)));
  } finally { await close(); }
};
/* Z8 (brief 11) Settings' reset in one window; another, still showing the old history, finishes a workout */
SCEN.Z8 = async size => {
  const { b, A, B, url, close } = await setup(size);
  try{
    A.answer = true;
    await A.ev(`(() => { resetAllData(); return true; })()`).catch(() => {});
    await sleep(2500); await A.waitFor(READY, 20000); await sleep(800);
    const bMem = await B.ev(MEM);
    await B.ev(`(() => { const t = Date.now(); return true; })()`);
    await startWorkout(B);
    await finishWorkout(B);
    const head = await A.ev(HEAD());
    await agree(`Z8 ${size.join('x')} after a reset, a window that still showed the old history finishes a workout: only that workout is stored; the reset history does not come back`, b, url, size, [A, B],
      s => s.length === 1 && !BASE_IDS.some(x => s.includes(x)));
    T(`Z8 ${size.join('x')} … the head holds no trace of the reset history`, !!head && !BASE_IDS.some(x => String(head.text || '').indexOf(x) !== -1), { head: head && String(head.text).slice(0, 80), bMem: bMem.length });
  } finally { await close(); }
};
/* Z9 (E140) the stored history cannot be read; the athlete's way on, with a real download */
SCEN.Z9 = async size => {
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'loop-d183-dl-'));
  const { b, A, B, url, close } = await setup(size);
  try{
    await B.send('Page.close').catch(() => {});
    await A.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dl }).catch(() => {});
    await A.ev(ADD(W(1800000000901, 1, 'Push (committed)', 185)));
    const good = await A.ev(`localStorage.getItem('loop_workoutLog')`);
    const bad = good.slice(0, Math.floor(good.length / 2));
    await A.ev(`(() => { localStorage.setItem('loop_workoutLog', ${JSON.stringify(bad)}); return true; })()`);
    A.dialogs.length = 0;
    await A.go(url); await A.waitFor(READY, 20000); await sleep(1500);
    const bootSaid = A.dialogs.slice();
    T(`Z9 ${size.join('x')} a history that cannot be read: said once at launch, and its bytes untouched`, bootSaid.filter(m => /couldn’t read your saved workout history/.test(m)).length === 1 && (await A.ev(`localStorage.getItem("loop_workoutLog")`)) === bad, bootSaid);
    await startWorkout(A);
    let asked = null; A.answer = m => { if(/can’t read your saved workout history/.test(m)){ asked = m; return false; } return true; };
    await finishWorkout(A);
    T(`Z9 ${size.join('x')} finishing over it: not saved, the athlete asked once (keep a copy and carry on with the last save on this device), "no" changes nothing`,
      !!asked && /from your last save on this device/.test(asked) && (await A.ev(`localStorage.getItem("loop_workoutLog")`)) === bad && !!(await draftOf(A)), asked);
    A.answer = true; A.dialogs.length = 0;
    await A.ev(`(async () => { await resumeActiveWorkout(); return true; })()`).catch(() => {}); await sleep(800);
    await finishWorkout(A);
    await sleep(1500);
    const files = fs.readdirSync(dl), kept = await A.ev(`localStorage.getItem('loop_backup_vunreadable_workoutLog')`);
    const rec = await A.ev(`(async () => { const db = await storeCommitDb(); return await new Promise(r => { const q = db.transaction('heads').objectStore('heads').getAll(); q.onsuccess = () => r(q.result.filter(x => x.key.indexOf('recovery:workoutLog') === 0).map(x => x.text)); }); })()`);
    const fileOk = files.length === 1 && fs.readFileSync(path.join(dl, files[0]), 'utf8') === bad;
    T(`Z9 ${size.join('x')} "yes": the exact unreadable bytes are kept two ways (beside the head on this device, and a downloaded file; D191: no longer a third time in localStorage, which a long history would not fit) and the history from the last save is back`,
      kept === null && rec.length === 1 && rec[0] === bad && fileOk && A.dialogs.some(m => /A copy of the unreadable workout history was kept and saved as/.test(m)),
      { files, kept: !!kept, rec: rec.length, said: A.dialogs });
    await A.ev(`(async () => { await resumeActiveWorkout(); return true; })()`).catch(() => {}); await sleep(800);
    await finishWorkout(A);
    await A.shot(path.join(os.tmpdir(), `loop-d183-Z9-${size.join('x')}.png`));
    await agree(`Z9 ${size.join('x')} … then the workout is saved on top of that history; everything agrees`, b, url, size, [A], s => s.includes('1800000000901') && s.length === 5);
  } finally { await close(); }
};
/* Z10 (E138) saved workouts and objectives in two windows */
SCEN.Z10 = async size => {
  const { b, A, B, url, close } = await setup(size);
  try{
    const made = await A.ev(`(async () => { planData.upper.push({ id: 'c-z10', name: 'Z10 workout', exercises: [{ name: 'Bench Press', sets: '3', reps: '8-12', effort: '7', recommended: '—' }] }); return await persistPlanData(); })()`);
    await sleep(800);
    const bHas = await B.ev(`planData.upper.some(t => t.id === 'c-z10')`);
    A.answer = true;
    await A.ev(`(() => { deleteTemplate('upper', 'c-z10'); return true; })()`); await sleep(800);
    await B.ev(`(() => { window.__drop = e => e.stopImmediatePropagation(); window.addEventListener('storage', window.__drop, true); return true; })()`);
    const stale = await B.ev(`(async () => { planData.lower.push({ id: 'c-z10b', name: 'Made in B', exercises: [{ name: 'Back Squat', sets: '3', reps: '5', effort: '8', recommended: '—' }] }); return await persistPlanData(); })()`);
    const now = await A.ev(`JSON.parse(localStorage.getItem('loop_planData:upperlower'))`);
    T(`Z10 ${size.join('x')} a saved workout made in A shows in B; deleted in A, it does not come back when B (still showing it) saves another`, made && bHas && stale && !now.upper.some(t => t.id === 'c-z10') && now.lower.some(t => t.id === 'c-z10b'), { made, bHas, stale });
    const inst = (id, kind, rw) => ({ id, kind, objectiveType: id.split(':')[2], periodKey: id.split(':')[1], rewardXP: rw, createdAt: new Date().toISOString(), completedAt: new Date().toISOString() });
    const xa = await A.ev(`(async () => { objectivesStore.instances.push(${JSON.stringify(inst('d:' + iso(Date.now()) + ':session_today', 'daily', 15))}); return await persistObjectives(); })()`);
    const xb = await B.ev(`(async () => { objectivesStore.instances.push(${JSON.stringify(inst('w:' + iso(Date.now() - 2 * DAY) + ':week_sessions', 'weekly', 40))}); return await persistObjectives(); })()`);
    await sleep(900);
    const st = await A.ev(`JSON.parse(localStorage.getItem('loop_objectives')).instances.filter(x => x.completedAt).length`);
    const xpA = await A.ev(`computeObjectiveXPTotal()`), xpB = await B.ev(`computeObjectiveXPTotal()`);
    T(`Z10 ${size.join('x')} an objective latched in each window at once: both stored, each paid once, both windows count 55 objective XP`, xa && xb && st === 2 && xpA === 55 && xpB === 55, { st, xpA, xpB });
  } finally { await close(); }
};

/* ================================================================== */
let SRV = null;
const ORDER = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5', 'Z6', 'Z7', 'Z8', 'Z9', 'Z10'];
const PER_SIZE = ['Z4', 'Z5', 'Z9'];
(async () => {
  SRV = await serveAll();
  console.log('LOOP D183 persistence rig — app ' + APP + (OLD105 ? ' — 10.105 ' + OLD105 : '') + (OLD106 ? ' — 10.106 ' + OLD106 : '') + (RM ? ' — Reduce Motion' : '') + ' — sizes ' + SIZES.map(s => s.join('x')).join(' '));
  try{
    for(const name of ORDER){
      if(ONLY && ONLY.indexOf(name) === -1) continue;
      const sizes = PER_SIZE.indexOf(name) !== -1 ? SIZES : [SIZES[0]];
      for(const size of sizes){ try{ await SCEN[name](size); }catch(e){ T(name + ' ' + size.join('x') + ' threw ' + (e && e.message), false); } }
    }
  } finally { SRV.close(); }
  console.log(`\n  passed ${pass} | failed ${fail}`);
  if(JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ app: APP, rm: RM, sizes: SIZES, pass, fail, results }, null, 1));
  process.exit(fail);
})().catch(e => { console.error(e); process.exit(99); });
