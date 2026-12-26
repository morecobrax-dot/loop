'use strict';
/* LOOP D182 — two real windows of LOOP in one browser profile (one origin: one localStorage, one IndexedDB, one lock
   manager), driven over CDP in Microsoft Edge (Chromium). Every check reads what is stored and what each window holds.

   node qa/d182-windows.js [--app DIR] [--sizes 390|all|WxH,...] [--only X1,X3] [--reduce-motion] [--headed] [--json FILE]

   --app      the app folder to serve (default: the repo). Point it at a 10.105 checkout to see E136 happen.
   --sizes    sizes for the scenarios driven by touch / mouse (storage scenarios run once, at the first size).
   Exit code: the number of failed checks. Chromium only: WebKit (iOS Safari) is not driven here. */
const path = require('path'), fs = require('fs');
const { serve, launch, sleep } = require('./cdp');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i === -1 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const APP = path.resolve(opt('app', path.join(__dirname, '..')));
const ALL = [[320, 568], [375, 667], [390, 844], [430, 932], [768, 1024], [1024, 768], [1280, 800]];
const SIZES = (() => { const s = opt('sizes', '390'); if(s === 'all') return ALL; return String(s).split(',').map(x => x === '390' ? [390, 844] : x.split('x').map(Number)); })();
const ONLY = opt('only', null) ? String(opt('only')).split(',') : null;
const RM = !!opt('reduce-motion', false), HEADED = !!opt('headed', false);
const JSON_OUT = opt('json', null);

let pass = 0, fail = 0; const results = [];
function T(name, ok, detail){
  ok ? pass++ : fail++;
  results.push({ name, ok: !!ok, detail: ok ? undefined : detail });
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (ok || detail === undefined ? '' : ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500)));
}
const DAY = 864e5;
const iso = d => { const z = new Date(d); return z.getFullYear() + '-' + String(z.getMonth() + 1).padStart(2, '0') + '-' + String(z.getDate()).padStart(2, '0'); };
const W = (id, daysAgo, title, kg, extra) => Object.assign({ id: String(id), title, category: 'upper', date: iso(Date.now() - daysAgo * DAY), notes: '',
  exercises: [{ name: 'Bench Press', effort: '8', bodyweight: false, sets: [{ weight: String(kg), reps: '8', rir: '2', type: 'working', completed: true }, { weight: String(kg), reps: '8', rir: '2', type: 'working', completed: true }] }] }, extra || {});
const HIST = n => { const out = []; for(let i = 0; i < (n || 5); i++) out.push(W(1700000000001 + i, (n || 5) * 2 - i * 2, i % 2 ? 'Upper B' : 'Upper A', 135 + i * 5)); return out; };

/* ---- in-page helpers (read in both versions: 10.105 has no storeCommit) ---- */
const READY = `typeof renderAll === 'function' && !!document.querySelector('.tabbar') && Array.isArray(workoutLog)`;
const STORED = `JSON.parse(localStorage.getItem('loop_workoutLog') || '[]').map(w => w.id)`;
const MEM = `workoutLog.map(w => w.id)`;
const HEAD = `(async () => { if(typeof STORE_COMMIT === 'undefined') return null; const db = await storeCommitDb(); if(!db) return null;
  return await new Promise(r => { const tx = db.transaction('heads', 'readonly'); const q = tx.objectStore('heads').get('workoutLog'); q.onsuccess = () => r(q.result ? { seq: q.result.seq, ids: JSON.parse(q.result.text || '[]').map(w => w.id) } : null); q.onerror = () => r(null); }); })()`;
const ADD = (w) => `(async () => { workoutLog.push(${JSON.stringify(w)}); try{ invalidateSortedLogCache(); }catch(e){} const ok = await persistLog(); return ok; })()`;
/* the decision step made slow in one window, so another window's write is attempted while it is held (the overlap) */
const SLOW = ms => `(() => { if(typeof idListDecide !== 'function'){ window.__slow = false; return false; } const f = idListDecide; window.__marks = window.__marks || [];
  idListDecide = function(){ window.__marks.push(['decide-in', Date.now()]); const t = Date.now(); while(Date.now() - t < ${ms}){} window.__marks.push(['decide-out', Date.now()]); return f.apply(this, arguments); }; window.__slow = true; return true; })()`;
const MARK_PERSIST = `(() => { window.__marks = window.__marks || []; const f = persistLog; persistLog = function(){ window.__marks.push(['persist', Date.now()]); return f.apply(this, arguments); };
  if(typeof idListDecide === 'function' && !window.__slow){ const g = idListDecide; idListDecide = function(){ window.__marks.push(['decide-in', Date.now()]); return g.apply(this, arguments); }; } return true; })()`;
const NO_LOCKS = `try{ Object.defineProperty(Navigator.prototype, 'locks', { configurable: true, get(){ return undefined; } }); }catch(e){}`;
const NO_EVENTS = `window.addEventListener('storage', e => { e.stopImmediatePropagation(); }, true);`;

async function seed(pg, url, opts){
  const o = opts || {};
  await pg.go(url + 'index.html');
  await pg.ev(`(() => { localStorage.clear(); sessionStorage.clear();
    localStorage.setItem('loop_onboarding', JSON.stringify({ version:1, completedVersion:1, completedAt:'2026-09-01T00:00:00Z', skipped:false, hintsSeen:{ ranks:true, rir:true } }));
    localStorage.setItem('loop_lastSeenUpdateId', JSON.stringify('v10-999'));
    localStorage.setItem('loop_dataSchemaVersion', '1');
    localStorage.setItem('loop_selectedPlan', JSON.stringify('upperlower'));
    localStorage.setItem('loop_workoutLog', ${JSON.stringify(JSON.stringify(o.log || HIST(o.n)))});
    return true; })()`);
  await pg.go(url + 'index.html');
  await pg.waitFor(READY, 20000);
  await sleep(700);
}
async function windowsOf(srv, size, opts){
  const o = opts || {};
  const b = await launch({ headed: HEADED });
  const A = await b.page(null, size, o.initA || '');
  if(RM) await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await seed(A, srv.url, o);
  const B = await b.page(null, size, o.initB || '');
  if(RM) await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await B.go(srv.url + 'index.html');
  await B.waitFor(READY, 20000);
  await sleep(700);
  return { b, A, B, close: () => b.close() };
}
const isNew = async pg => pg.ev(`typeof storeCommit === 'function'`);
/* a workout opened in a window as the athlete opens one (the plan's first upper template), one set ticked by a real press */
async function startWorkout(pg){
  await pg.ev(`(async () => { const t = (getTemplates('upper') || [])[0]; await startTemplateLog('upper', t.id); return true; })()`);
  await sleep(500);
  await pg.ev(`(() => { markWarmupStagePassed(); goToWorkoutStep(0); return true; })()`);   /* past the warm-up, on the first exercise */
  await sleep(300);
  await pg.ev(`(() => { const b = document.querySelector('#logOverlay .set-row .set-complete-btn'); if(b) b.scrollIntoView({ block: 'center' }); return !!b; })()`);
  const t = await pg.tap('#logOverlay .set-row .set-complete-btn');
  await sleep(300);
  return t.ok;
}
const REVIEW = `(() => { goToWorkoutStep(STEP_FINISH); return true; })()`;
const FINISH = `(() => { const b = document.querySelector('#logOverlay .ws-nav-fwd.is-finish'); if(b){ saveLog(b); return true; } saveLog(null); return false; })()`;
const OPEN = id => `!!document.getElementById(${JSON.stringify(id)}) && document.getElementById(${JSON.stringify(id)}).classList.contains('open')`;
async function typeInto(pg, sel, text){
  const t = await pg.tap(sel);
  if(!t.ok) return t;
  await pg.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if(e && e.select) e.select(); return true; })()`);
  await pg.send('Input.insertText', { text });
  await sleep(150);
  return { ok: true };
}

/* ================================================================== */
const SCEN = {};

/* X1 two new workouts, written at the same time from two windows */
SCEN.X1 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    const fresh = await isNew(A);
    await A.ev(SLOW(600)); await A.ev(MARK_PERSIST); await B.ev(MARK_PERSIST);
    const pa = A.ev(ADD(W(1800000000001, 0, 'Push (window A)', 185)));
    await sleep(120);
    const pb = B.ev(ADD(W(1800000000002, 0, 'Legs (window B)', 225)));
    const [ra, rb] = await Promise.all([pa, pb]);
    await sleep(500);
    const sa = await A.ev(STORED), sb = await B.ev(STORED), ma = await A.ev(MEM), mb = await B.ev(MEM);
    const ma0 = await A.ev(`window.__marks`), mb0 = await B.ev(`window.__marks`);
    const aOut = (ma0.find(m => m[0] === 'decide-out') || [])[1], bPersist = (mb0.find(m => m[0] === 'persist') || [])[1], bDecide = (mb0.find(m => m[0] === 'decide-in') || [])[1];
    if(fresh) T(`X1 ${size.join('x')} the writes overlapped: B began its write while A was still deciding, and B decided only after A had written (one at a time)`, bPersist < aOut && bDecide >= aOut, { aOut, bPersist, bDecide });
    T(`X1 ${size.join('x')} two windows each save a workout at once: both report saved, and both workouts are stored`, ra === true && rb === true && sa.includes('1800000000001') && sa.includes('1800000000002') && sa.length === 7, { ra, rb, stored: sa });
    T(`X1 ${size.join('x')} each window holds both`, ma.includes('1800000000001') && ma.includes('1800000000002') && mb.includes('1800000000001') && mb.includes('1800000000002'), { ma, mb });
    await A.go(srv.url + 'index.html'); await A.waitFor(READY, 20000); await sleep(500);
    await B.go(srv.url + 'index.html'); await B.waitFor(READY, 20000); await sleep(500);
    const ra2 = await A.ev(MEM), rb2 = await B.ev(MEM);
    const head = await A.ev(HEAD);
    T(`X1 ${size.join('x')} after both windows reload: both workouts, and the head (IndexedDB) holds what localStorage holds`, ra2.length === 7 && rb2.length === 7 && ra2.includes('1800000000002') && rb2.includes('1800000000001') && (!fresh || (head && JSON.stringify(head.ids) === JSON.stringify(sb.length === 7 ? sb : sa))), { ra2, head });
  } finally { await close(); }
};

/* X2 an edit in one window, a new workout in the other, at once */
SCEN.X2 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    await A.ev(SLOW(500));
    const pa = A.ev(`(async () => { const w = workoutLog.find(x => x.id === '1700000000002'); w.exercises[0].sets.forEach(s => { s.weight = '150'; }); return await persistLog(); })()`);
    await sleep(100);
    const pb = B.ev(ADD(W(1800000000003, 0, 'Legs (window B)', 225)));
    const [ra, rb] = await Promise.all([pa, pb]);
    await sleep(400);
    const s = await A.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).map(w => w.id + ':' + w.exercises[0].sets[0].weight)`);
    T(`X2 ${size.join('x')} A edits Upper B while B saves Legs, at once: both changes stored`, ra && rb && s.includes('1700000000002:150') && s.some(x => x.startsWith('1800000000003')), s);
  } finally { await close(); }
};

/* X3 the same workout edited in two windows (B with the editor open from an older copy), through the editor's own Save */
SCEN.X3 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    if(!(await isNew(A))){ T(`X3 ${size.join('x')} (needs 10.106)`, true); return; }
    await B.ev(`(() => { openDayDetail('1700000000003'); return true; })()`); await sleep(400);
    const e1 = await B.tap('#dayDetailEditBtn'); await sleep(500);
    const ed = await typeInto(B, '#ew-w-0-0', '160');
    /* meanwhile window A saves 155 for the same workout */
    await A.ev(`(async () => { const w = workoutLog.find(x => x.id === '1700000000003'); w.exercises[0].sets.forEach(s => { s.weight = '155'; }); return await persistLog(); })()`);
    await sleep(400);
    B.dialogs = []; B.answer = false;
    const s1 = await B.tap('#ewSaveBtn'); await sleep(900);
    const st1 = await B.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).find(w => w.id === '1700000000003').exercises[0].sets[0].weight`);
    T(`X3 ${size.join('x')} B saves 160 over A's 155 from an older copy: B is asked (changed since you opened it), "keep" leaves 155 stored and B's edits still in its editor`,
      e1.ok && ed.ok && s1.ok && B.dialogs.length === 1 && /changed since you opened it/.test(B.dialogs[0]) && st1 === '155' && await B.ev(OPEN('editWorkoutOverlay')) !== false, { dialogs: B.dialogs, st1, e1, ed, s1 });
    B.dialogs = []; B.answer = true;
    await B.tap('#ewSaveBtn'); await sleep(1100);
    const st2 = await B.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).find(w => w.id === '1700000000003').exercises[0].sets[0].weight`);
    await sleep(300);
    const inA = await A.ev(`workoutLog.find(w => w.id === '1700000000003').exercises[0].sets[0].weight`);
    T(`X3 ${size.join('x')} "replace it with my edits" stores 160 — only after the athlete chose — and window A shows 160`, B.dialogs.length === 1 && st2 === '160' && inA === '160', { st2, inA, d: B.dialogs });
  } finally { await close(); }
};

/* X3r the same, with the other window's write landing inside this window's save (the decision races) */
SCEN.X3r = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size, { initB: NO_EVENTS });
  try{
    if(!(await isNew(A))){ T(`X3r ${size.join('x')} (needs 10.106)`, true); return; }
    await B.ev(`(() => { openDayDetail('1700000000003'); return true; })()`); await sleep(400);
    await B.tap('#dayDetailEditBtn'); await sleep(500);
    await typeInto(B, '#ew-w-0-0', '160');
    await A.ev(SLOW(700));
    const pa = A.ev(`(async () => { const w = workoutLog.find(x => x.id === '1700000000003'); w.exercises[0].sets.forEach(s => { s.weight = '155'; }); return await persistLog(); })()`);
    await sleep(150);
    B.dialogs = []; B.answer = false;
    await B.tap('#ewSaveBtn');
    await pa; await sleep(1200);
    const st = await B.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).find(w => w.id === '1700000000003').exercises[0].sets[0].weight`);
    T(`X3r ${size.join('x')} B's Save lands while A is writing 155 (B never heard A): the write refuses, B is asked, nothing chosen for B`, st === '155' && B.dialogs.length === 1 && /changed since you opened it/.test(B.dialogs[0]), { st, d: B.dialogs });
  } finally { await close(); }
};

/* X4 a workout deleted in one window, saved from the other's open editor */
SCEN.X4 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size, { initB: NO_EVENTS });
  try{
    if(!(await isNew(A))){ T(`X4 ${size.join('x')} (needs 10.106)`, true); return; }
    await B.ev(`(() => { openDayDetail('1700000000004'); return true; })()`); await sleep(400);
    await B.tap('#dayDetailEditBtn'); await sleep(500);
    await typeInto(B, '#ew-w-0-0', '170');
    A.answer = true;
    await A.ev(`(() => { deleteLog('1700000000004'); return true; })()`); await sleep(500);
    B.dialogs = [];
    await B.tap('#ewSaveBtn'); await sleep(1000);
    const s = await B.ev(STORED);
    T(`X4 ${size.join('x')} deleted in A, saved from B's editor: not brought back, and B is told why`, !s.includes('1700000000004') && s.length === 4 && B.dialogs.some(d => /deleted in another LOOP window|no longer in your history/.test(d)), { s, d: B.dialogs });
  } finally { await close(); }
};

/* X5 deleted in this window while the other window was changing it */
SCEN.X5 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size, { initB: NO_EVENTS });
  try{
    if(!(await isNew(A))){ T(`X5 ${size.join('x')} (needs 10.106)`, true); return; }
    await B.ev(`(() => { openDayDetail('1700000000002'); return true; })()`); await sleep(400);
    await A.ev(SLOW(700));
    const pa = A.ev(`(async () => { workoutLog.find(x => x.id === '1700000000002').title = 'Upper B (renamed in A)'; return await persistLog(); })()`);
    await sleep(150);
    B.dialogs = []; B.answer = m => /Delete this workout from your history/.test(m);
    await B.tap('#dayDetailDeleteBtn');
    await pa; await sleep(1000);
    const s = await B.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).map(w => w.id + ':' + w.title)`);
    T(`X5 ${size.join('x')} B deletes Upper B while A renames it: refused at the write, B asked again with A's change shown; "no" keeps it, as A renamed it`,
      s.includes('1700000000002:Upper B (renamed in A)') && B.dialogs.length === 2 && /changed in another LOOP window/.test(B.dialogs[1]), { s, d: B.dialogs });
  } finally { await close(); }
};

/* X6 a backup restored in one window while the other saves a workout (the backup LOOP itself exported) */
SCEN.X6 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    const fresh = await isNew(A);
    const text = await B.ev(`(async () => { let blob = null; const o = URL.createObjectURL; URL.createObjectURL = b => { blob = b; return 'blob:qa'; };
      try{ await exportAllData(); } finally { URL.createObjectURL = o; } const t = JSON.parse(await blob.text()); const log = JSON.parse(t.data.workoutLog);
      log.push(${JSON.stringify(W(1600000000001, 30, 'Imported', 95))}); t.data.workoutLog = JSON.stringify(log); return JSON.stringify(t); })()`);
    /* B's import holds between reading the device and writing; A saves in that gap */
    await B.ev(`(() => { const f = backupAllData; backupAllData = async function(){ const r = await f.apply(this, arguments); await new Promise(z => setTimeout(z, 900)); return r; }; return true; })()`);
    B.dialogs = []; B.answer = true;
    const pb = B.ev(`(async () => { const read = readBackupFile(${JSON.stringify(text)}); const r = await restoreBackupData(read.entries); window.__imp = r; return r; })()`);
    await sleep(300);
    const ra = await A.ev(ADD(W(1800000000004, 0, 'Push (window A)', 185)));
    const rb = await pb; await sleep(400);
    const s = await A.ev(STORED);
    T(`X6 ${size.join('x')} a restore in B while A saves a workout: A's workout is kept${fresh ? ', and the restore writes nothing over it and says so' : ''}`,
      ra === true && s.includes('1800000000004') && (!fresh || (rb.ok === false && rb.error === 'restore-failed' && rb.reason === 'elsewhere' && rb.restored === true && !s.includes('1600000000001'))), { rb, s });
    if(fresh){
      const r2 = await B.ev(`(async () => { const read = readBackupFile(${JSON.stringify(text)}); return await restoreBackupData(read.entries); })()`);
      const s2 = await A.ev(STORED);
      T(`X6 ${size.join('x')} the restore tried again: merged by id (the imported workout added, A's kept), and the restored file round-trips`, r2.ok === true && s2.includes('1600000000001') && s2.includes('1800000000004') && s2.length === 7, { r2, s2 });
    }
  } finally { await close(); }
};

/* X7 a double press on Finish; then one workout finished in two windows (a browser without Web Locks) */
SCEN.X7 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    const ok = await startWorkout(A);
    await A.ev(REVIEW); await sleep(400);
    const c = await A.center('#logOverlay .ws-nav-fwd.is-finish');
    let pressed = false;
    if(c && c.hit){
      await A.send('Page.bringToFront');
      for(let i = 0; i < 2; i++){
        if(A.touch){ await A.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c.x, y: c.y }] }); await A.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
        else { await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', buttons: 1, clickCount: 1 }); await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', buttons: 0, clickCount: 1 }); }
        await sleep(60);
      }
      pressed = true;
    } else { await A.ev(FINISH); }
    await sleep(1200);
    const s = await A.ev(STORED);
    const xpw = await A.ev(`computeXPEvents().events.filter(e => e.type === 'workout').length`);
    T(`X7 ${size.join('x')} two presses on Finish (${pressed ? 'real' : 'scripted'}): one workout saved, XP counts it once`, ok && pressed && s.length === 6 && xpw === 6, { s, xpw, ok, pressed });
  } finally { await close(); }
};
SCEN.X7b = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size, { initA: NO_LOCKS, initB: NO_LOCKS });
  try{
    await startWorkout(A);
    await A.ev(`persistDraftNow()`); await sleep(300);
    await B.ev(`(async () => { await resumeActiveWorkout(); return true; })()`); await sleep(800);
    const bOpen = await B.ev(OPEN('logOverlay'));
    if(await isNew(A)) await A.ev(SLOW(500));
    A.dialogs = []; B.dialogs = [];
    const pa = A.ev(FINISH);
    await sleep(100);
    const pb = B.ev(FINISH);
    await Promise.all([pa, pb]); await sleep(1500);
    const s = await A.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).filter(w => w.startedAt).map(w => w.startedAt)`);
    const uniq = new Set(s).size;
    T(`X7b ${size.join('x')} a browser without Web Locks: one workout open in both windows and finished in both at once — saved once, the second told it was already finished`,
      bOpen && s.length === 1 && uniq === 1 && (A.dialogs.concat(B.dialogs)).some(d => /already finished in another LOOP window/.test(d)), { bOpen, s, a: A.dialogs, b: B.dialogs });
  } finally { await close(); }
};

/* X8 a window that crashes in the middle of a write */
SCEN.X8 = async (srv, size) => {
  for(const where of ['deciding', 'written-before-commit']){
    const { b, A, B, close } = await windowsOf(srv, size);
    try{
      if(!(await isNew(A))){ T(`X8 ${size.join('x')} (needs 10.106)`, true); return; }
      if(where === 'deciding') await A.ev(SLOW(4000));
      else await A.ev(`(() => { const f = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v){ f.call(this, k, v); if(k === 'loop_workoutLog@commit'){ const t = Date.now(); while(Date.now() - t < 4000){} } }; return true; })()`);
      A.ev(ADD(W(1800000000005, 0, 'Push (window A, crashed)', 185))).catch(() => {});
      await sleep(900);
      A.crash(); await sleep(1500);   /* the renderer dies: its answer never comes */
      const rb = await B.ev(ADD(W(1800000000006, 0, 'Legs (window B)', 225)));
      await sleep(400);
      const s = await B.ev(STORED);
      const A2 = await b.page(srv.url + 'index.html', size); await A2.waitFor(READY, 20000); await sleep(900);
      const m2 = await A2.ev(MEM);
      const head = await A2.ev(HEAD);
      const whole = s.slice(0, 5).join() === '1700000000001,1700000000002,1700000000003,1700000000004,1700000000005';
      T(`X8 ${size.join('x')} window A crashes ${where === 'deciding' ? 'while deciding its write' : 'after writing localStorage, before its head committed'}: the history is whole (nothing earlier lost, A's workout all there or not at all), B saves after it, and a reopened window agrees with the head`,
        rb === true && whole && s.includes('1800000000006') && JSON.stringify(m2) === JSON.stringify(s) && head && JSON.stringify(head.ids) === JSON.stringify(s)
        && (where === 'deciding' ? !s.includes('1800000000005') : true), { where, s, m2, head });
    } finally { await close(); }
  }
};

/* X9 a store that refuses the write (full): Finish says so, keeps the workout, and a retry saves it once */
SCEN.X9 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    await startWorkout(A);
    const before = await A.ev(`localStorage.getItem('loop_workoutLog')`), head0 = await A.ev(HEAD);
    /* D191: the history's store is the head, so that is what is full */
    await A.ev(`(() => { const f = IDBObjectStore.prototype.put; window.__realPut = f; IDBObjectStore.prototype.put = function(v){ if(v && v.key === 'workoutLog') throw new DOMException('full', 'QuotaExceededError'); return f.apply(this, arguments); }; return true; })()`);
    A.dialogs = [];
    await A.ev(REVIEW); await sleep(400);
    const f1 = await A.tap('#logOverlay .ws-nav-fwd.is-finish'); if(!f1.ok) await A.ev(FINISH);
    await sleep(1200);
    const after = await A.ev(`localStorage.getItem('loop_workoutLog')`), head1 = await A.ev(HEAD), summary = await A.ev(OPEN('summaryOverlay')), draft = await A.ev(`!!JSON.parse(localStorage.getItem('loop_activeWorkoutDraft') || 'null')`);
    T(`X9 ${size.join('x')} the store refuses (full): no summary, nothing stored (localStorage and the head as they were), the failure said, the workout kept`,
      after === before && JSON.stringify(head1) === JSON.stringify(head0) && !summary && draft && A.dialogs.some(d => /Couldn't save this workout/.test(d)), { summary, draft, d: A.dialogs, same: after === before });
    await A.ev(`(() => { IDBObjectStore.prototype.put = window.__realPut; return true; })()`);
    await A.ev(`(async () => { await resumeActiveWorkout(); return true; })()`); await sleep(800);
    await A.ev(FINISH); await sleep(1200);
    const s = await A.ev(STORED);
    T(`X9 ${size.join('x')} room again: finished once more, saved once`, s.length === 6, s);
  } finally { await close(); }
};

/* X10 a history written unreadable elsewhere is never written over */
SCEN.X10 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    if(!(await isNew(A))){ T(`X10 ${size.join('x')} (needs 10.106)`, true); return; }
    await B.ev(`(() => { localStorage.setItem('loop_workoutLog', '{"broken":'); return true; })()`);
    await sleep(300);
    A.dialogs = [];
    const r = await A.ev(ADD(W(1800000000007, 0, 'Push', 185)));
    const raw = await A.ev(`localStorage.getItem("loop_workoutLog")`);
    T(`X10 ${size.join('x')} the stored history cannot be read: A's write is refused (not reported as saved) and the unreadable text is left as it is`, r === false && raw === '{"broken":' && await A.ev(`_logRefusal`) === 'unreadable', { r, raw });
  } finally { await close(); }
};

/* X11 one window has the workout open; the other continues it only when the athlete says so */
SCEN.X11 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    if(!(await isNew(A))){ T(`X11 ${size.join('x')} (needs 10.106)`, true); return; }
    await startWorkout(A);
    await sleep(500);
    const draft0 = await A.ev(`localStorage.getItem('loop_activeWorkoutDraft')`);
    await B.ev(`renderResumeBanner()`); await sleep(400);
    B.dialogs = []; B.answer = false;
    await B.ev(`(async () => { await resumeActiveWorkout(); return true; })()`); await sleep(500);
    const b1 = await B.ev(OPEN('logOverlay')), a1 = await A.ev(OPEN('logOverlay'));
    T(`X11 ${size.join('x')} B asked to resume what A has open: told where it is and asked; "no" opens nothing, A keeps it`, !b1 && a1 && B.dialogs.length === 1 && /open in another LOOP window/.test(B.dialogs[0]), { b1, a1, d: B.dialogs });
    await A.ev(`(() => { window.__draftWrites = 0; const f = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v){ if(k === 'loop_activeWorkoutDraft') window.__draftWrites++; return f.call(this, k, v); }; return true; })()`);
    B.dialogs = []; B.answer = true;
    await B.ev(`(async () => { await resumeActiveWorkout(); return true; })()`); await sleep(900);
    const b2 = await B.ev(OPEN('logOverlay')), a2 = await A.ev(OPEN('logOverlay'));
    const done = await B.ev(`document.querySelectorAll('#logOverlay .set-row.completed').length`);
    const aWrites = await A.ev(`window.__draftWrites`);
    T(`X11 ${size.join('x')} "continue it here": B opens it with A's ticked set, A's workout closes, and A has written nothing since`, b2 && !a2 && done >= 1 && aWrites === 0 && !!draft0, { b2, a2, done, aWrites });
    await A.send('Page.bringToFront'); await A.hidden(false); await sleep(600);
    T(`X11 ${size.join('x')} A is told, when it is next seen`, A.dialogs.some(d => /continued in another LOOP window/.test(d)), A.dialogs);
    await B.send('Page.bringToFront');
    const t2 = await B.tap('#logOverlay .set-row:not(.completed) .set-complete-btn');
    await B.ev(FINISH); await sleep(1400);
    const s = await B.ev(`JSON.parse(localStorage.getItem('loop_workoutLog'))`);
    const last = s[s.length - 1];
    const aResume = await A.ev(`typeof activeDraftInfo === 'undefined' ? null : activeDraftInfo`);
    T(`X11 ${size.join('x')} B finishes it: one workout, with the sets ticked in both windows; A shows no workout in progress`, s.length === 6 && last.exercises.reduce((n, e) => n + e.sets.length, 0) >= 2 && !aResume, { n: s.length, t2, aResume: !!aResume });
  } finally { await close(); }
};

/* X12 while one window has the workout open, the other can neither start another over it nor discard it */
SCEN.X12 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    if(!(await isNew(A))){ T(`X12 ${size.join('x')} (needs 10.106)`, true); return; }
    await startWorkout(A); await sleep(400);
    B.dialogs = [];
    await B.ev(`(async () => { const t = (getTemplates('lower') || [])[0]; await startTemplateLog('lower', t.id); return true; })()`); await sleep(500);
    const bOpen = await B.ev(OPEN('logOverlay'));
    await B.ev(`(async () => { await discardActiveWorkout(); return true; })()`); await sleep(300);
    const draft = await B.ev(`!!JSON.parse(localStorage.getItem('loop_activeWorkoutDraft') || 'null')`);
    T(`X12 ${size.join('x')} A has the workout open: B cannot start another over it, nor discard it — each refused with a word, the draft kept`,
      !bOpen && draft && B.dialogs.length === 2 && /open in another LOOP window/.test(B.dialogs[0]) && /Discard it there/.test(B.dialogs[1]), { bOpen, draft, d: B.dialogs });
  } finally { await close(); }
};

/* X13 a window that never hears the other's writes (its storage events lost) still writes nothing over them */
SCEN.X13 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size, { initB: NO_EVENTS });
  try{
    const ra = await A.ev(ADD(W(1800000000008, 0, 'Push (window A)', 185)));
    await sleep(400);
    const bMem = await B.ev(MEM);
    const rb = await B.ev(ADD(W(1800000000009, 0, 'Legs (window B)', 225)));
    await sleep(300);
    const s = await A.ev(STORED);
    T(`X13 ${size.join('x')} B never heard A's save (no storage event) and saves its own from its old copy: both stored`, ra && rb && !bMem.includes('1800000000008') && s.includes('1800000000008') && s.includes('1800000000009'), { s, bMem });
  } finally { await close(); }
};

/* X14 a window in the background takes the history when it is seen again */
SCEN.X14 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size, { initB: NO_EVENTS });
  try{
    await B.hidden(true);
    await A.ev(ADD(W(1800000000010, 0, 'Push (window A)', 185)));
    await sleep(300);
    const hid = await B.ev(MEM);
    await B.hidden(false); await sleep(500);
    const seen = await B.ev(MEM);
    T(`X14 ${size.join('x')} B in the background while A saves; when B is seen again it shows A's workout`, !hid.includes('1800000000010') && seen.includes('1800000000010'), { hid: hid.length, seen: seen.length });
  } finally { await close(); }
};

/* X15 workouts dated either side of midnight, saved at once from two windows: both kept, each on its own date */
SCEN.X15 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    await A.ev(SLOW(400));
    const pa = A.ev(ADD(W(1800000000011, 1, 'Late (yesterday)', 185)));
    await sleep(80);
    const pb = B.ev(ADD(W(1800000000012, 0, 'Early (today)', 225)));
    await Promise.all([pa, pb]); await sleep(300);
    const s = await A.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).filter(w => w.id >= '1800000000011').map(w => w.id + '@' + w.date)`);
    T(`X15 ${size.join('x')} two workouts either side of midnight, saved at once: both kept with their own dates`, s.length === 2 && s.includes('1800000000011@' + iso(Date.now() - DAY)) && s.includes('1800000000012@' + iso(Date.now())), s);
  } finally { await close(); }
};

/* X16 a program changed in one window while the other saves the program's workout */
SCEN.X16 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    const ids = await A.ev(`(async () => {
      const sched = { mon:{ type:'workout', category:'upper', planId:'upperlower', templateId:(DEFAULT_PLANS.upperlower.templates.upper[0] || {}).id }, tue:{ type:'rest' } };
      const b = await createProgram({ name:'Hypertrophy B', nameByAthlete:true, durationWeeks:6, startDate:${JSON.stringify(iso(Date.now() - 14 * DAY))}, schedule: JSON.parse(JSON.stringify(sched)) });
      const a = await createProgram({ name:'Strength Block A', nameByAthlete:true, durationWeeks:8, startDate:${JSON.stringify(iso(Date.now() - 28 * DAY))}, schedule: JSON.parse(JSON.stringify(sched)) });
      return { A: a.program.id, B: b.program.id }; })()`);
    await sleep(500);
    const pa = A.ev(`(async () => await pauseProgram(${JSON.stringify(ids.A)}))()`);
    const pb = B.ev(ADD(W(1800000000013, 0, 'Upper (program)', 185, { origin: 'program', programId: ids.A })));
    const [ra, rb] = await Promise.all([pa, pb]); await sleep(600);
    const s = await A.ev(STORED);
    const st = await B.ev(`(() => { const p = programsStore.programs.find(p => p.id === ${JSON.stringify(ids.A)}); return p && p.status; })()`);
    const w = await A.ev(`(JSON.parse(localStorage.getItem('loop_workoutLog')).find(w => w.id === '1800000000013') || {}).programId`);
    T(`X16 ${size.join('x')} A pauses its program while B saves the program's workout: both stand — the workout stored with its program, B shows the program paused`, ra === true && rb === true && s.includes('1800000000013') && w === ids.A && st === 'paused', { ra, rb, st, w });
  } finally { await close(); }
};

/* X17 a long history (1,500 workouts): saves at once still keep both, and a single save's time is measured */
SCEN.X17 = async (srv, size) => {
  const big = []; for(let i = 0; i < 1500; i++) big.push(W(1600000000000 + i, 1500 - i, 'W' + i, 100 + (i % 50)));
  const { A, B, close } = await windowsOf(srv, size, { log: big });
  try{
    const t = await A.ev(`(async () => { const t0 = performance.now(); workoutLog.push(${JSON.stringify(W(1800000000014, 0, 'Solo', 185))}); await persistLog(); return Math.round(performance.now() - t0); })()`);
    await sleep(300);
    const pa = A.ev(ADD(W(1800000000015, 0, 'A', 185)));
    const pb = B.ev(ADD(W(1800000000016, 0, 'B', 185)));
    await Promise.all([pa, pb]); await sleep(500);
    const s = await A.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).length`);
    T(`X17 ${size.join('x')} 1,500 workouts: two saves at once keep both (1,503 stored); one save takes ${t} ms`, s === 1503 && t < 1500, { s, t });
  } finally { await close(); }
};

/* X18 Settings' reset deletes the history everywhere it is kept, the heads included */
SCEN.X18 = async (srv, size) => {
  const { A, B, close } = await windowsOf(srv, size);
  try{
    if(!(await isNew(A))){ T(`X18 ${size.join('x')} (needs 10.106)`, true); return; }
    await A.ev(ADD(W(1800000000017, 0, 'Push', 185)));
    const head0 = await A.ev(HEAD);
    A.answer = true;
    await A.ev(`(() => { resetAllData(); return true; })()`).catch(() => {});
    await sleep(2500);
    await A.waitFor(READY, 20000); await sleep(800);
    const head1 = await A.ev(HEAD), mark = await A.ev(`localStorage.getItem('loop_workoutLog@commit')`), mem = await A.ev(MEM);
    /* D183 restated: the head is kept, holding nothing (so a window that has not heard of the reset cannot write the old
       history back), and its marker names that empty head; 10.106 deleted both */
    const emptied = head1 === null ? mark === null : (head1.ids.length === 0 && (mark === null || /^h/.test(mark)));
    T(`X18 ${size.join('x')} reset deletes everything it says it does: the history, and its head in IndexedDB (gone, or holding nothing); nothing comes back after the reload`,
      !!head0 && emptied && mem.length === 0, { head0: !!head0, head1, mark, n: mem.length });
  } finally { await close(); }
};

/* ================================================================== */
const STORAGE_ONLY = ['X1', 'X2', 'X6', 'X8', 'X10', 'X13', 'X14', 'X15', 'X16', 'X17', 'X7b', 'X18'];
const UI = ['X3', 'X3r', 'X4', 'X5', 'X7', 'X9', 'X11', 'X12'];
(async () => {
  const srv = await serve(APP);
  console.log('LOOP D182 two-window rig — app ' + APP + (RM ? ' — Reduce Motion' : '') + ' — sizes ' + SIZES.map(s => s.join('x')).join(' '));
  try{
    for(const name of STORAGE_ONLY){ if(ONLY && ONLY.indexOf(name) === -1) continue; try{ await SCEN[name](srv, SIZES[0]); }catch(e){ T(name + ' threw ' + (e && e.message), false); } }
    for(const size of SIZES){
      for(const name of UI){ if(ONLY && ONLY.indexOf(name) === -1) continue; try{ await SCEN[name](srv, size); }catch(e){ T(name + ' ' + size + ' threw ' + (e && e.message), false); } }
    }
  } finally { srv.close(); }
  console.log(`\n  passed ${pass} | failed ${fail}`);
  if(JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ app: APP, rm: RM, sizes: SIZES, pass, fail, results }, null, 1));
  process.exit(fail);
})().catch(e => { console.error(e); process.exit(99); });
