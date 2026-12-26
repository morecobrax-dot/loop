'use strict';
/* LOOP D191 — the workout history kept in IndexedDB alone, in real windows (Edge over CDP).

   node qa/d191-history.js --old114 DIR [--app DIR] [--part A,B,C,D,E,F] [--sizes WxH,...] [--reduce-motion] [--shots DIR]

   --old114   a LOOP 10.114 checkout (git archive cea82b4), served at /old114/ on the same origin: one localStorage, one
              IndexedDB, as an athlete's own browser holds when LOOP updates.
   A  moving: histories of 0, 1, 300 and 3,000 workouts made by 10.114, opened in the app; every answer the same; what is left in
      localStorage; 10.114 opened again over it (a rollback), a save there, and forward again.
   B  crashes: the whole browser is ended (its process killed) in the middle of the move and in the middle of saves, again and
      again on one profile; every save the page had reported is there afterwards.
   C  two windows, and a 10.114 window left open through the move.
   D  what goes wrong: a localStorage full to the last character, IndexedDB refused at launch and lost while LOOP is open,
      IndexedDB emptied, a backup out and in past the old ceiling, a reset.
   E  the service worker: updated from 10.114's, the second copy of the history is not one of the caches it clears.
   F  an open that never answers, a device with no room, a finished workout's draft, and a browser that will not promise to keep the storage.
   Refused opens and lost connections are simulated in the page; crashes, storage and quota are the browser's own. Chromium
   only: WebKit (iOS Safari) is not driven here. Exit code: the number of failed checks. */
const path = require('path'), fs = require('fs'), http = require('http'), os = require('os'), cp = require('child_process');
const { launch, sleep } = require(fs.existsSync(path.join(__dirname, 'cdp.js')) ? './cdp' : './base10114/qa/cdp.js');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i === -1 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const APP = path.resolve(opt('app', path.join(__dirname, '..'))), OLD = path.resolve(String(opt('old114', 'base10114')));
const PARTS = String(opt('part', 'A,B,C,D,E,F')).split(','), RM = !!opt('reduce-motion', false);
const SIZES = String(opt('sizes', '390x844')).split(',').map(x => x.split('x').map(Number)), SIZE = SIZES[0];
const SHOTS = opt('shots', null) ? path.resolve(opt('shots')) : null; if(SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const J = JSON.stringify, DAY = 864e5, T0 = Date.now();
function T(name, ok, detail){ ok ? pass++ : fail++; console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (ok || detail === undefined ? '' : ' — ' + J(detail).slice(0, 700))); }
const note = s => console.log('        ' + s);

/* one origin, two builds; `swap` is what / serves (part E) */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
let swap = null; const acks = [];
const serveAll = () => new Promise(r => { const srv = http.createServer((q, s) => {
  let u = decodeURIComponent(q.url.split('?')[0]), root = swap || APP;
  if(u === '/ack'){ acks.push(q.url.split('?')[1]); s.writeHead(204); return s.end(); }
  if(u.indexOf('/old114/') === 0){ root = OLD; u = u.slice(7); }
  if(u.endsWith('/')) u += 'index.html';
  const f = path.join(root, path.normalize(u).replace(/^([\\/])+/, ''));
  if(f.indexOf(root) !== 0 || !fs.existsSync(f)){ s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); fs.createReadStream(f).pipe(s);
}); srv.listen(0, '127.0.0.1', () => r({ url: 'http://127.0.0.1:' + srv.address().port + '/', close: () => srv.close() })); });

/* the athlete: `lifts` per workout sets how much each one weighs */
const iso = d => { const z = new Date(d); return z.getFullYear() + '-' + String(z.getMonth() + 1).padStart(2, '0') + '-' + String(z.getDate()).padStart(2, '0'); };
const rng = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const LIFTS = { upper: [['Bench Press', 135], ['Barbell Row', 125], ['Overhead Press', 85], ['Lat Pulldown', 110], ['Dumbbell Curl', 25], ['Plank', 0]], lower: [['Barbell Squat', 185], ['Romanian Deadlift', 165], ['Leg Press', 270], ['Leg Curl', 80], ['Standing Calf Raise', 95]] };
function history(n, lifts){ const r = rng(191), out = []; let ago = 2;
  for(let i = 0; i < n; i++){ const cat = i % 2 ? 'lower' : 'upper', up = Math.floor((n - i) / 40) * 5;
    out.push({ id: String(1500000000000 + (n - i) * 1000), title: cat === 'upper' ? 'Upper' : 'Lower', category: cat, date: iso(T0 - ago * DAY), notes: '',
      exercises: LIFTS[cat].slice(0, lifts || 6).map(([name, w]) => ({ name, effort: '8', bodyweight: !w, sets: Array.from({ length: 3 }, () => ({ weight: w ? String(w + up) : 'BW', reps: String(name === 'Plank' ? 30 + Math.floor(r() * 15) : 6 + Math.floor(r() * 5)), rir: r() < 0.6 ? String(Math.floor(r() * 4)) : '', type: 'working', completed: true })) })) });
    ago += lifts ? 1 : [1, 2, 2, 3][Math.floor(r() * 4)]; }
  return out.reverse(); }
const CARDIO = [{ id: 'cardio_1', activity: 'run', activityName: 'Run', date: iso(T0 - 9 * DAY), duration: 25, distance: 3, createdAt: '2026-01-01T07:00:00.000Z', updatedAt: '2026-01-01T07:00:00.000Z' }];
const STORE = log => Object.assign({ dataSchemaVersion: '1', lastSeenUpdateId: J('v10-999'), selectedPlan: J('upperlower'), onboarding: J({ version: 1, completedVersion: 1, completedAt: '2026-01-01T00:00:00Z', skipped: false, hintsSeen: { ranks: true, rir: true } }) }, log ? { workoutLog: J(log), cardioLog: J(CARDIO) } : {});
const NOSW = `try{ if(navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {}); }catch(e){}`;
const READY = `typeof renderAll === 'function' && typeof markAppReady === 'function' && introAppReady && !document.getElementById('historyGate') && document.getElementById('mainApp').style.display === 'block'`;
const ANSWERS = `(() => { const o = {}, S = (k, f) => { try{ o[k] = JSON.stringify(f()); }catch(e){ o[k] = 'THREW ' + e.message; } };
  S('log', () => workoutLog); S('cardio', () => cardioLog); S('xp', () => [computeXPEvents().lifetimeXP, getCurrentProgression()]); S('records', () => computeAllPREvents()); S('mastery', () => getMasteryProgress()); S('streak', () => computeWeekStreak());
  S('scores', () => sortedLog().slice(0, 40).map(l => deriveSessionExecution(l))); S('week', () => volumeWeekPlan(localDateStr()));
  S('lifts', () => getAllLoggedExerciseNames().map(n => [n, progressionFor(n, repRangeForExercise(n), null), detectPlateau(n), exerciseTrendFor(n), deriveExerciseDetail(n)])); return o; })()`;
const differ = (a, b) => Object.keys(a).filter(k => a[k] !== b[k]);
/* what is stored, read apart from LOOP's own step */
const STATE = `(async () => { const db = await new Promise((r, j) => { const q = indexedDB.open('loop-commit'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
  const get = k => new Promise(r => { if(!db.objectStoreNames.contains('heads')) return r(null); const q = db.transaction('heads').objectStore('heads').get(k); q.onsuccess = () => r(q.result || null); });
  const h = await get('workoutLog'), n = t => t === null || t === undefined ? null : JSON.parse(t).length; db.close();
  let copy = null; try{ const m = await (await caches.open('loop-history-copy')).match('./loop-history-copy/workoutLog'); copy = m ? n(await m.text()) : null; }catch(e){}
  const ls = localStorage.getItem("loop_workoutLog");
  return { head: h ? n(h.text) : null, seq: h ? h.seq : null, chars: h && h.text ? h.text.length : 0, ls: ls === null ? null : n(ls), mark: localStorage.getItem('loop_workoutLog@commit'), waiting: localStorage.getItem('loop_workoutLog@waiting'), copy,
    total: Object.keys(localStorage).reduce((a, k) => a + k.length + localStorage.getItem(k).length, 0) }; })()`;
const ADD = (id, extra) => `(async () => { const e = JSON.parse(JSON.stringify(workoutLog[workoutLog.length - 1] || { title: 'Upper', category: 'upper', date: localDateStr(), exercises: [] })); e.id = ${J(id)}; ${extra || ''} workoutLog.push(e); const ok = await persistLog(); if(!ok) workoutLog = workoutLog.filter(l => l !== e); return ok; })()`;
let url;
const GRANT = pg => pg.send('Browser.grantPermissions', { origin: new URL(url).origin, permissions: ['durableStorage'] });   // the browser agrees to keep LOOP's storage, as an installed app's
async function browser(o){ const b = await launch(o || {}); b.tab = async (p, init, size) => { const pg = await b.page(null, size || SIZE, NOSW + ';' + (init || '')); if(!(o && o.refuse)) await GRANT(pg); if(RM) await pg.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); if(p !== null) await pg.go(url + p); return pg; }; return b; }
const seed = async (pg, store) => { await pg.go(url + 'manifest.webmanifest'); await pg.ev(`(() => { localStorage.clear(); const p = ${J(store)}; for(const k in p) localStorage.setItem('loop_' + k, p[k]); return true; })()`); };
const open = async (pg, p) => { await pg.go(url + p + 'index.html?r=' + Math.random()); const ok = await pg.waitFor(READY.replace(/introAppReady/, p ? 'true' : 'introAppReady'), 40000); return ok; };
const headed = pg => pg.waitFor(`(async () => { const s = await ${STATE}; return s.head !== null; })()`, 15000);
const settled = pg => pg.waitFor(`localStorage.getItem("loop_workoutLog") === null`, 12000);
const kill = b => { try{ cp.execFileSync('taskkill', ['/F', '/T', '/PID', String(b.proc.pid)], { stdio: 'ignore' }); }catch(e){} };

async function partA(){
  console.log('\nA  moving');
  for(const [n, lifts] of [[0, 0], [1, 0], [300, 0], [3000, 4]]){
    const b = await browser(); try{
      const pg = await b.tab(null), log = history(n, lifts); await seed(pg, STORE(n ? log : null));
      await open(pg, 'old114/'); if(n) await headed(pg); await sleep(1200); const was = await pg.ev(ANSWERS), s0 = await pg.ev(STATE);
      const t0 = Date.now(); const ok = await open(pg, ''), ms = Date.now() - t0, now = await pg.ev(ANSWERS);
      T(`A ${n} workouts: opened after 10.114 (which held ${s0.total.toLocaleString('en')} characters in localStorage), every answer is the same — history, cardio, XP, level, records, mastery, scores, coaching`, ok && differ(was, now).length === 0 && !Object.values(now).some(x => /^THREW/.test(x)), { ok, d: differ(was, now) });
      if(n){ const gone = await settled(pg), s = await pg.ev(STATE);
        T(`A ${n} … the history leaves localStorage by itself, a second copy is kept, and the stored head was not rewritten`, gone && s.head === n && s.copy === n && s.seq === s0.seq && s.total < 20000, s); note(`${n} workouts: ${s0.total} → ${s.total} characters in localStorage; launch ${ms} ms`); }
      await open(pg, ''); const again = await pg.ev(ANSWERS); T(`A ${n} … opened again: the same`, differ(was, again).length === 0, differ(was, again));
      await open(pg, 'old114/'); await pg.waitFor(`workoutLog.length === ${n}`, 10000); await sleep(1800); const back = await pg.ev(ANSWERS);
      T(`A ${n} … 10.114 opened over it (a rollback) reads the whole history and gives the same answers`, differ(was, back).length === 0, differ(was, back));
      const so = await pg.ev(ADD('old-1')); await open(pg, ''); await settled(pg); const s2 = await pg.ev(STATE), has = await pg.ev(`workoutLog.some(l => l.id === 'old-1')`);
      T(`A ${n} … a workout saved there is here when LOOP is updated again`, so === true && has && s2.head === n + 1 && s2.ls === null, { so, has, s2 });
      if(n === 3000){
        /* growing past the old ceiling, one save at a time and then a year at once */
        const r = await pg.ev(`(async () => { const base = JSON.stringify(workoutLog[5]); const t = []; const more = n => { for(let i = 0; i < n; i++){ const e = JSON.parse(base); e.id = 'g' + workoutLog.length; e.notes = 'x'.repeat(900); workoutLog.push(e); } }; more(1000); const a = await persistLog(); for(let i = 0; i < 7; i++){ more(1); const t0 = performance.now(); const ok = await persistLog(); t.push(Math.round(performance.now() - t0)); if(!ok) return { failed: i }; } return { a, t: t.sort((x, y) => x - y), n: workoutLog.length }; })()`);
        await sleep(3500); await open(pg, ''); const s3 = await pg.ev(STATE);
        T(`A 3,000 grown to ${r.n}: every save lands and is there after a reload (${s3.chars.toLocaleString('en')} characters; the old ceiling was 5.2 million for everything)`, r.a === true && s3.head === r.n && s3.chars > 5242880 && s3.copy === r.n && (await pg.ev('workoutLog.length')) === r.n, { r, s3 });
        note(`a save at ${r.n} workouts: ${r.t[3]} ms (median of 7, ${r.t[0]}–${r.t[6]})`);
        await open(pg, 'old114/'); await pg.waitFor(`workoutLog.length === ${r.n}`, 10000); await sleep(1500); const m = await pg.ev(`workoutLog.length`), refused = await pg.ev(ADD('old-2')); await open(pg, ''); const s4 = await pg.ev(STATE);
        T('A … 10.114 opened over a history past its ceiling still reads all of it, refuses its own save, and loses nothing', m === r.n && refused === false && s4.head === r.n && (await pg.ev('workoutLog.length')) === r.n, { m, refused, s4 });
      }
      T(`A ${n} … no errors, no dialogs`, pg.errors.length === 0 && pg.dialogs.length === 0, [pg.errors.slice(0, 3), pg.dialogs]);
    } finally { await b.close(); }
  }
}
async function partB(){
  console.log('\nB  the browser ended in the middle');
  const prof = path.join(os.tmpdir(), 'loop-qa-edge-d191b-' + process.pid), n = 1500, log = history(n, 5), want = J(log);
  const dead = async b => { kill(b); for(let i = 0; i < 60 && b.proc.exitCode === null; i++) await sleep(100); await sleep(500); };
  try{
    let b = await browser({ profile: prof }), pg = await b.tab(null); await seed(pg, STORE(log)); await open(pg, 'old114/'); await sleep(2500); await b.close();
    let states = [], bad = null;
    for(const ms of [30, 120, 250, 400, 700, 1100, 1600]){
      b = await browser({ profile: prof }); pg = await b.tab('manifest.webmanifest');
      pg.send('Page.navigate', { url: url + 'index.html' }).catch(() => {}); await sleep(250 + ms); await dead(b);
      b = await browser({ profile: prof }); pg = await b.tab('manifest.webmanifest'); const s = await pg.ev(STATE); states.push((s.ls === null ? 'moved' : 'both') + (s.copy === null ? '' : '+copy'));
      await pg.go(url + 'index.html'); await pg.waitFor(READY, 30000); const got = await pg.ev(`JSON.stringify(workoutLog)`); if(got !== want) bad = { ms, s, n: JSON.parse(got).length }; await dead(b); if(bad) break;
    }
    T(`B the move, with the browser killed at seven moments, twice each: every workout is there every time, byte for byte (${states.join(', ')})`, !bad, bad);
    b = await browser({ profile: prof }); pg = await b.tab(null); await open(pg, ''); await settled(pg); await sleep(1500); const s = await pg.ev(STATE); await b.close();
    T('B … and the move then finishes by itself', s.ls === null && s.head === n && s.copy === n, s);
    let rounds = 0, lost = [], total = 0, extra = 0;
    for(const ms of [300, 700, 1100, 1700, 2300]){
      acks.length = 0; b = await browser({ profile: prof }); pg = await b.tab(null); await open(pg, '');
      pg.ev(`(async () => { for(let i = 0; ; i++){ const id = 'k${rounds}-' + i, e = JSON.parse(JSON.stringify(workoutLog[3])); e.id = id; workoutLog.push(e); if(await persistLog()) await fetch('/ack?' + id); } })()`).catch(() => {}); await sleep(ms); await dead(b);
      const told = acks.slice(); total += told.length;
      b = await browser({ profile: prof }); pg = await b.tab(null); await open(pg, ''); const ids = new Set(await pg.ev(`workoutLog.map(l => l.id)`)); const len = await pg.ev('workoutLog.length'); if(len !== ids.size) lost.push('twice');
      lost.push(...told.filter(x => !ids.has(x))); extra += [...ids].filter(x => x.startsWith('k' + rounds + '-')).length - told.length; await dead(b); rounds++; }
    T(`B saving without a pause, with the browser killed five times: all ${total} saves LOOP had reported are there, none twice (${extra} more landed before they could be reported)`, lost.length === 0 && total > 10, lost.slice(0, 5));
  } finally { await sleep(500); try{ fs.rmSync(prof, { recursive: true, force: true }); }catch(e){} }
}
async function partC(){
  console.log('\nC  windows at once');
  const b = await browser(); try{
    const log = history(1200, 5), old = await b.tab(null); await seed(old, STORE(log)); await open(old, 'old114/'); await sleep(1500);
    const a = await b.tab(null), c = await b.tab(null); await open(a, ''); await settled(a); await open(c, ''); await sleep(1500);
    { const s = await a.ev(STATE); await sleep(2500); const t = await a.ev(STATE); T('C moved while a 10.114 window is open beside it: that window still holds all 1,200, whether or not it puts its own copy back; the two never answer each other back and forth; the stored history is whole', s.head === 1200 && t.head === 1200 && (t.ls === null || t.ls === 1200) && t.seq === s.seq && s.seq <= 4 && (await old.ev('workoutLog.length')) === 1200, { s, t }); }
    const r = await Promise.all([a.ev(ADD('a1')), c.ev(ADD('c1')), old.ev(ADD('o1'))]); await sleep(1500);
    const st = await a.ev(STATE); T('C three windows save at once, one of them 10.114: all three told saved, all three stored', r.every(x => x === true) && st.head === 1203, { r, st });
    const mem = await Promise.all([a, c].map(p => p.waitFor(`['a1','c1','o1'].every(i => workoutLog.some(l => l.id === i))`, 6000))); T('C … and both of today’s windows show all three without being touched', mem.every(Boolean), mem);
    let sent = 0; const loop = (p, k) => p.ev(`(async () => { let n = 0; for(let i = 0; i < 25; i++){ const e = JSON.parse(JSON.stringify(workoutLog[3])); e.id = '${k}' + i; workoutLog.push(e); if(await persistLog()) n++; } return n; })()`);
    const k = await Promise.all([loop(a, 'xa'), loop(c, 'xc'), loop(old, 'xo')]); await sleep(1500); sent = k.reduce((x, y) => x + y, 0);
    const all = await a.ev(`(async () => { const t = await storeReadNow('workoutLog'), l = JSON.parse(t); return { n: l.length, u: new Set(l.map(x => x.id)).size }; })()`);
    T(`C 75 saves from three windows, each as fast as it can: ${sent} told saved, ${sent} stored, none twice`, sent === 75 && all.n === 1278 && all.u === 1278, { k, all });
    await a.ev(`(async () => { const id = 'a1'; await new Promise(r => { deleteLog(id, true); setTimeout(r, 1500); }); return true; })()`); await sleep(1200);
    T('C a workout deleted in one is gone in the other', await c.waitFor(`!workoutLog.some(l => l.id === 'a1')`, 5000));
    await old.go('about:blank'); await a.go('about:blank'); await sleep(500); await open(c, ''); const gone = await settled(c), last = await c.ev(STATE);
    T('C … and once the 10.114 window is closed, the next launch lets the copy go for good', gone && last.ls === null && last.head === 1277 && last.copy === 1277, last);
    T('C no errors', a.errors.length + c.errors.length === 0, [a.errors, c.errors]);
  } finally { await b.close(); }
}
const DOWN = `(() => { const real = IDBFactory.prototype.open; IDBFactory.prototype.open = function(){ if(window.__down === undefined ? localStorage.getItem('__down') : window.__down){ const q = { error: new DOMException('Connection to Indexed Database server lost. Refresh the page to try again', 'UnknownError') }; setTimeout(() => q.onerror && q.onerror({}), 5); return q; } return real.apply(this, arguments); }; })();`;
async function partD(){
  console.log('\nD  what goes wrong');
  let b = await browser(); try{
    /* full to the last character */
    const log = history(300), pg = await b.tab(null); await seed(pg, STORE(log)); await open(pg, 'old114/'); await headed(pg); await sleep(800); await pg.go(url + 'manifest.webmanifest');
    const room = await pg.ev(`(() => { let n = 1 << 20, i = 0; while(n >= 1){ try{ localStorage.setItem('zz' + (i++), 'x'.repeat(n)); }catch(e){ n = n >> 1; } } return Object.keys(localStorage).reduce((a, k) => a + k.length + localStorage[k].length, 0); })()`);
    await pg.go(url + 'old114/index.html'); await sleep(3500); const o = await pg.ev(`({ backend: LOOPStore.backend(), n: workoutLog.length })`); note(`localStorage full at ${room} characters: 10.114 opens with ${o.n} workouts (${o.backend})`);
    const ok = await open(pg, ''); await settled(pg); const s = await pg.ev(STATE), saved = await pg.ev(ADD('full-1'));
    T('D a localStorage full to the last character: LOOP opens with the whole history (10.114 opened as a new, empty app), makes room, and saves', ok && s.head === 300 && s.ls === null && saved === true && o.n === 0, { ok, s, saved, o });
    /* IndexedDB refused at launch, the second copy there: LOOP opens from it */
    await sleep(2500); const c = await b.tab(null, DOWN); await c.go(url + 'manifest.webmanifest'); await pg.go('about:blank'); await c.ev(`localStorage.setItem('__down', '1')`); const t0 = Date.now(); const oc = await open(c, ''), cms = Date.now() - t0; await sleep(1500);
    T(`D IndexedDB refused at launch (simulated), the second copy up to date: LOOP opens from it with every workout (${cms} ms), and says so once`, oc && (await c.ev('workoutLog.length')) === 301 && c.dialogs.length === 1 && /second copy/.test(c.dialogs[0]), { oc, d: c.dialogs, n: await c.ev('workoutLog.length') });
    const cs = await c.ev(ADD('copy-1')); await open(c, ''); const c2 = await c.ev(`workoutLog.some(l => l.id === 'copy-1')`); await c.ev(`localStorage.removeItem('__down'); true`); await open(c, ''); await sleep(2500); const c3 = await c.ev(STATE);
    T('D … a workout saved then is there at the next launch without IndexedDB, and in the history once it answers', cs === true && c2 && c3.head === 302 && c3.waiting === null && c3.copy === 302, { cs, c2, c3 });
    await c.ev(`(async () => { workoutLog = workoutLog.filter(l => l.id !== 'copy-1'); return persistLog(); })()`); await sleep(2000); await c.go('about:blank');
    /* and with no copy to open from */
    const g = await b.tab(null, DOWN); await g.go(url + 'manifest.webmanifest'); await g.ev(`caches.delete('loop-history-copy')`); await g.ev(`localStorage.setItem('__down', '1')`); await g.go(url + 'index.html'); const up = await g.waitFor(`!!document.getElementById('historyGate')`, 15000); await sleep(7000);
    const see = await g.ev(`(() => { const x = document.getElementById('historyGate'); return { text: x && x.innerText, app: document.getElementById('mainApp').style.display, onboard: document.getElementById('planOnboard').style.display, n: workoutLog.length, side: document.documentElement.scrollWidth - innerWidth, top: !!document.elementFromPoint(innerWidth / 2, innerHeight / 2).closest('#historyGate') }; })()`);
    T('D IndexedDB refused at launch and no copy: LOOP says so over everything, draws no app and no welcome, and writes nothing', up && /can’t open your history yet/.test(see.text) && /Nothing has been deleted/.test(see.text) && see.app === 'none' && see.onboard === 'none' && see.top && see.side <= 0, see);
    for(const z of SIZES){ await g.size(z[0], z[1]); await sleep(250); const f = await g.ev(`(() => { const c = document.querySelector('.hg-card').getBoundingClientRect(), r = document.getElementById('historyGateRetry').getBoundingClientRect(); return { l: c.left, r: innerWidth - c.right, t: c.top, h: r.height, side: document.documentElement.scrollWidth - innerWidth }; })()`); T(`D … at ${z.join('×')} it fits and its button is a full-size target`, f.l >= 16 && f.r >= 16 && f.t >= 0 && f.h >= 44 && f.side <= 0, f); if(SHOTS) await g.shot(path.join(SHOTS, 'gate-' + z[0] + '.png')); }
    await g.ev(`localStorage.removeItem('__down'); true`); const back = await g.waitFor(READY + ` && workoutLog.length === 301`, 12000); T('D … and opens by itself, with every workout, once the browser answers', back, await g.ev('workoutLog.length'));
    /* lost while LOOP is open: a workout finished by hand */
    await pg.go('about:blank'); await sleep(1500);
    await g.ev(`(() => { window.__down = true; STORE_COMMIT.db.close(); return true; })()`);
    await g.ev(`(async () => { await startTemplateLog('upper', 'ul-u1', localDateStr()); markWarmupStagePassed(); goToWorkoutStep(0); return true; })()`); await sleep(900);
    await g.ev(`(() => { const c = document.querySelector('#logOverlay .ex-log-row.ws-current'); c.querySelectorAll('.set-row').forEach(s => { const r = s.querySelector('.set-reps-in'), w = s.querySelector('.set-weight-in'); r.value = '9'; w.value = '150'; [r, w].forEach(i => i.dispatchEvent(new Event('input', { bubbles: true }))); }); return true; })()`);
    const tick = await g.tap(`(() => { const s = document.querySelector('#logOverlay .ex-log-row.ws-current .set-row'); return s.querySelector('.set-complete-btn'); })()`);
    await g.ev(`(() => { goToWorkoutStep(STEP_FINISH); return true; })()`); await sleep(600); const fin = await g.tap('#logOverlay .ws-nav-fwd.is-finish'); await g.waitFor(`workoutLog.length === 302`, 8000); await sleep(1500);
    const kept = await g.ev(`(() => { const w = JSON.parse(localStorage.getItem('loop_workoutLog@waiting')); return { waiting: w && Object.keys(w.now).length, n: workoutLog.length, draft: localStorage.getItem('loop_activeWorkoutDraft'), size: w && JSON.stringify(w).length, summary: !!document.querySelector('#summaryOverlay.open, #workoutSummaryOverlay.open') }; })()`);
    T('D the connection to IndexedDB lost while LOOP is open (simulated, as iOS does in the background): the workout finished by hand is kept, and small', tick.ok && fin.ok && kept.waiting === 1 && kept.n === 302 && kept.size < 9000 && (kept.draft === null || kept.draft === 'null'), { tick, fin, kept, d: g.dialogs });
    if(SHOTS) await g.shot(path.join(SHOTS, 'finish-without-idb.png'));
    { const f = J({ app: 'LOOP', schemaVersion: 1, exportedAt: new Date().toISOString(), data: { workoutLog: J(history(40).map(x => Object.assign({}, x, { id: 'i' + x.id }))) } }); g.dialogs.length = 0; const n = await g.ev('workoutLog.length');
      await g.ev(`(async () => { const i = document.createElement('input'); i.type = 'file'; const dt = new DataTransfer(); dt.items.add(new File([${J(f)}], 'b.json')); i.files = dt.files; await importAllData(i); return true; })()`).catch(() => {}); await sleep(4500); await g.waitFor(READY.replace('introAppReady', 'true'), 15000).catch(() => {}); const m = await g.ev('workoutLog.length'), said = g.dialogs.some(x => /Import complete/.test(x)); note('a backup imported while IndexedDB is away: ' + J(g.dialogs.slice(-1)));
      T('D … a backup imported then either lands whole or is said not to have', said ? m === n + 40 : m === n && g.dialogs.length > 1, { n, m, d: g.dialogs }); global.imported = said ? 40 : 0; }
    const del = await g.ev(`(async () => { workoutLog = workoutLog.filter(l => l.id !== 'full-1'); return persistLog(); })()`);
    await open(g, ''); await sleep(1500); const s2 = await g.ev(STATE); T('D … opened again: it is in the history, once, with the deletion made after it, and nothing is waiting', del === true && s2.head === 301 + global.imported && s2.waiting === null && (await g.ev(`workoutLog.length === ${301 + global.imported} && !workoutLog.some(l => l.id === 'full-1')`)), { del, s2 });
    /* IndexedDB emptied between launches */
    await sleep(1500); await g.go(url + 'manifest.webmanifest'); const wipe = `new Promise(r => { const q = indexedDB.deleteDatabase('loop-commit'); q.onsuccess = () => r('gone'); q.onerror = () => r('error'); q.onblocked = () => r('blocked'); })`;
    const w1 = await g.ev(wipe); g.dialogs.length = 0; const ok3 = await open(g, ''); await sleep(1500); const s3 = await g.ev(STATE);
    T('D IndexedDB emptied between launches: the history is put back whole from the second copy, without a word', w1 === 'gone' && ok3 && s3.head === 301 + global.imported && g.dialogs.length === 0 && (await g.ev('workoutLog.length')) === 301 + global.imported, { w1, s3, d: g.dialogs });
    await g.go(url + 'manifest.webmanifest'); await g.ev(wipe); await g.ev(`caches.delete('loop-history-copy')`); await g.go(url + 'index.html'); const lost = await g.waitFor(`!!document.getElementById('historyGateEmpty')`, 15000); if(SHOTS) await g.shot(path.join(SHOTS, 'gate-lost.png'));
    T('D … and with no copy anywhere, LOOP says the history is not there instead of opening empty', lost && /isn’t on this device any more/.test(await g.ev(`document.getElementById('historyGate').innerText`)) && (await g.ev(`document.getElementById('mainApp').style.display`)) === 'none');
    g.answer = true; await g.tap('#historyGateEmpty'); const e = await g.waitFor(READY, 12000); T('D … opening without it is the athlete’s choice, and saves then land', e && (await g.ev('workoutLog.length')) === 0 && (await g.ev(ADD('new-1'))) === true);
  } finally { await b.close(); }
  b = await browser(); try{
    /* a backup past the old ceiling, in and out, and a device with no room */
    const pg = await b.tab(null), big = history(3200); await seed(pg, STORE(history(5))); await open(pg, 'old114/'); await sleep(1000); await open(pg, ''); await settled(pg);
    const file = { app: 'LOOP', schemaVersion: 1, exportedAt: new Date().toISOString(), data: { workoutLog: J(big.map(x => Object.assign({}, x, { id: 'b' + x.id }))) } }, f = path.join(os.tmpdir(), 'd191-big-' + process.pid + '.json'); fs.writeFileSync(f, J(file));
    await pg.ev(`(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'rigfile'; document.body.appendChild(i); return true; })()`);
    const doc = await pg.send('DOM.getDocument'), nd = await pg.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#rigfile' }); await pg.send('DOM.setFileInputFiles', { files: [f], nodeId: nd.nodeId });
    await pg.ev(`window.__loaded = true; importAllData(document.getElementById('rigfile')); true`); const re = await pg.waitFor(`window.__loaded === undefined && ` + READY + ` && workoutLog.length === 3205`, 40000); fs.rmSync(f, { force: true }); await sleep(3500); const s = await pg.ev(STATE);
    T(`D a backup of 3,200 detailed workouts (${s.chars.toLocaleString('en')} characters) restores onto a device; 10.114 had no room for it`, re && s.head === 3205 && s.copy === 3205 && s.chars > 5242880 && pg.dialogs.some(m => /3200 new workouts added/.test(m)), { re, s, d: pg.dialogs });
    const left = await pg.ev(`(async () => { const db = await storeCommitDb(); const r = await storeSideTx(db, 'readonly', os => os.getAllKeys()); return r.value; })()`); T('D … and its safety copy is not left behind', !left.some(k => /^recovery:/.test(k)), left);
    const out = await pg.ev(`(async () => { let t = null; const B = Blob; window.Blob = class extends B { constructor(p, o){ super(p, o); t = p[0]; } }; const c = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = () => {}; await exportAllData(); window.Blob = B; HTMLAnchorElement.prototype.click = c; const r = readBackupFile(t); return { ok: r.ok, n: JSON.parse(JSON.parse(t).data.workoutLog).length }; })()`); T('D … and goes out again whole', out.ok && out.n === 3205, out);
    pg.dialogs.length = 0; const none = await pg.ev(`(async () => { let t = null; const B = Blob; window.Blob = class extends B { constructor(p, o){ super(p, o); t = p[0]; } }; const real = storeCommitDb; storeCommitDb = async () => null; try{ await exportAllData(); }finally{ storeCommitDb = real; window.Blob = B; } return t; })()`); T('D a backup asked for while the history cannot be read is not made without it, and that is said', none === null && pg.dialogs.some(m => /hasn’t made a backup without it/.test(m)), pg.dialogs);
    pg.answer = true; await sleep(2500); await pg.ev(`window.__loaded = true; resetAllData(); true`); await pg.waitFor(`window.__loaded === undefined && typeof renderAll === 'function' && document.getElementById('planOnboard').style.display === 'flex'`, 15000); await sleep(1500); const z = await pg.ev(STATE);
    T('D a reset leaves nothing: no head, no second copy, nothing in localStorage', z.head === null && z.copy === null && z.ls === null && z.waiting === null, z);
    T('D no errors', pg.errors.length === 0, pg.errors.slice(0, 3));
  } finally { await b.close(); }
}
async function partF(){
  console.log('\nF  slow, refused, finished');
  let b = await browser(); try{
    const HANG = `(() => { const real = IDBFactory.prototype.open; IDBFactory.prototype.open = function(){ if(localStorage.getItem('__hang')) return {}; return real.apply(this, arguments); }; })();`;
    const pg = await b.tab(null, HANG); await seed(pg, STORE(history(60))); await open(pg, 'old114/'); await headed(pg); await open(pg, ''); await settled(pg); await sleep(2000);
    await pg.ev(`caches.delete('loop-history-copy')`); await pg.ev(`localStorage.setItem('__hang', '1')`); const t0 = Date.now(); await pg.go(url + 'index.html'); const seen = []; let gate = null;
    while(Date.now() - t0 < 25000 && !gate){ const s = await pg.ev(`(() => { const i = document.getElementById('introSplash') || document.querySelector('.intro-splash, #intro'), v = i && getComputedStyle(i).display !== 'none' && getComputedStyle(i).visibility !== 'hidden' && +getComputedStyle(i).opacity > 0.05; return { intro: !!v, gate: !!document.getElementById('historyGate'), id: (document.elementFromPoint(innerWidth / 2, innerHeight / 2) || {}).id }; })()`); seen.push([Date.now() - t0, s.intro, s.gate, s.id]); if(s.gate) gate = Date.now() - t0; await sleep(400); }
    note('an open that never answers: ' + J(seen.filter((x, i) => !i || J(x.slice(1)) !== J(seen[i - 1].slice(1)))));
    T(`F an IndexedDB open the browser never answers (simulated): LOOP says so after ${gate} ms`, gate !== null && gate < 5800, seen.slice(-3));
    await pg.ev(`localStorage.removeItem('__hang'); true`); T('F … and opens once it answers', await pg.waitFor(READY + ` && workoutLog.length === 60`, 20000)); await sleep(1500);
    /* the save landed, LOOP was closed before the workout in progress was let go */
    await pg.ev(`(async () => { await startTemplateLog('upper', 'ul-u1', localDateStr()); markWarmupStagePassed(); goToWorkoutStep(0); return true; })()`); await sleep(900);
    await pg.ev(`(() => { const c = document.querySelector('#logOverlay .ex-log-row.ws-current'); c.querySelectorAll('.set-row').forEach(s => { const r = s.querySelector('.set-reps-in'), w = s.querySelector('.set-weight-in'); r.value = '9'; w.value = '150'; [r, w].forEach(i => i.dispatchEvent(new Event('input', { bubbles: true }))); }); return true; })()`); await sleep(500);
    const d = await pg.ev(`(async () => { await persistDraftNow(); return JSON.parse(localStorage.getItem('loop_' + DRAFT_KEY)).startedAt; })()`); await pg.go(url + 'manifest.webmanifest'); await open(pg, ''); await sleep(800); const kept = await pg.ev(`(async () => { const x = await loadActiveDraft(); return x && x.startedAt; })()`);
    await pg.ev(ADD('landed', `e.startedAt = ${J(d)};`)); await open(pg, ''); await sleep(800); const after = await pg.ev(`loadActiveDraft()`);
    T('F a workout still in progress is offered again; one whose save landed before LOOP was closed is not', !!d && kept === d && after === null, { d, kept, after });
    /* a device with no room: the browser's own quota (it remembers how much room there was for half a minute) */
    const origin = new URL(url).origin, n0 = await pg.ev('workoutLog.length'); await pg.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1000 }); await sleep(33000); const no = await pg.ev(ADD('q1', `e.notes = Array.from({ length: 200000 }, () => Math.random().toString(36).slice(2, 12)).join('');`)), why = await pg.ev('_logRefusal'); await pg.send('Storage.overrideQuotaForOrigin', { origin }); const s5 = await pg.ev(STATE);
    T('F a device with no room (the browser’s own quota): the save is reported as not made, for that reason, nothing is left half done and what was stored stands', no === false && why === 'full' && s5.head === n0 && s5.waiting === null && (await pg.ev('workoutLog.length')) === n0, { no, why, s5 });
    await sleep(1000); T('F … and with room again the next one lands', (await pg.ev(ADD('q2'))) === true && (await pg.ev(STATE)).head === n0 + 1);
    T('F no errors', pg.errors.length === 0, pg.errors.slice(0, 3));
  } finally { await b.close(); }
  b = await browser({ refuse: true }); try{
    const pg = await b.tab(null); await seed(pg, STORE(history(300))); await open(pg, 'old114/'); await headed(pg); await sleep(800); await open(pg, ''); await sleep(3000); await open(pg, ''); await sleep(3000); const p = await pg.ev('navigator.storage.persisted()'), s = await pg.ev(STATE), ok = await pg.ev(ADD('r1')); await sleep(2500); const s1 = await pg.ev(STATE); await open(pg, ''); const n = await pg.ev('workoutLog.length');
    T('F a browser that will not promise to keep the storage: the older copy is left where it is while there is room; saves go to the head, and the older copy is never read for the newer', p === false && s.ls === 300 && s.copy === 300 && ok === true && s1.ls === 300 && s1.head === 301 && s1.copy === 301 && n === 301, { p, s, s1, n });
    await pg.go(url + 'manifest.webmanifest'); await pg.ev(`new Promise(r => { const q = indexedDB.deleteDatabase('loop-commit'); q.onsuccess = q.onerror = () => r(1); })`); await pg.ev(`caches.delete('loop-history-copy')`); pg.dialogs.length = 0; await open(pg, ''); await sleep(1200); const m = await pg.ev('workoutLog.length');
    T('F … that browser clears IndexedDB and Cache Storage together: the older copy is put back, and LOOP says the latest may be missing', m === 300 && pg.dialogs.length === 1 && /latest change may be missing/.test(pg.dialogs[0]), { m, d: pg.dialogs });
  } finally { await b.close(); }
}
async function partE(){
  console.log('\nE  the service worker');
  const b = await launch({}); try{
    swap = OLD; const pg = await b.page(null, SIZE), log = history(400); await GRANT(pg); await seed(pg, STORE(log)); await pg.go(url + 'index.html'); await sleep(3500);
    const c0 = await pg.ev('caches.keys()'); swap = APP; await pg.go(url + 'index.html'); await sleep(2000);
    for(let i = 0; i < 8; i++){ await pg.ev(`(async () => { const r = await navigator.serviceWorker.getRegistration(); if(r) await r.update(); return 1; })()`).catch(() => {}); await sleep(1200); await pg.ev(`(() => { try{ applyAppUpdate(); }catch(e){} return 1; })()`).catch(() => {}); await sleep(1500); await pg.go(url + 'index.html'); await pg.waitFor(READY, 20000); await sleep(2500); const k = await pg.ev('caches.keys()'); if(k.includes('loop-history-copy') && !c0.some(x => k.includes(x))) break; }
    const want = (/CACHE_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(APP, 'sw.js'), 'utf8')) || [])[1], keys = await pg.ev('caches.keys()'), s = await pg.ev(STATE);
    T(`E updated from 10.114’s worker (${c0.join()}): its cache is cleared, the history’s second copy is not (${keys.join(', ')})`, keys.includes('loop-history-copy') && keys.includes(want) && s.copy === 400 && s.head === 400 && s.ls === null, { c0, keys, want, s });
    await pg.send('Network.enable'); await pg.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 }); swap = path.join(os.tmpdir(), 'nowhere'); await pg.go(url + 'index.html'); const off = await pg.waitFor(READY + ` && workoutLog.length === 400`, 20000), sv = off && await pg.ev(ADD('off-1')); await pg.go(url + 'index.html'); await pg.waitFor(READY, 20000);
    T('E offline: LOOP opens with the whole history, saves, and has it the next time', off && sv === true && (await pg.ev(`workoutLog.length`)) === 401, { off, sv });
  } finally { swap = null; await b.close(); }
}
(async () => { const s = await serveAll(); url = s.url; const t0 = Date.now();
  for(const [k, f] of [['A', partA], ['B', partB], ['C', partC], ['D', partD], ['E', partE], ['F', partF]]) if(PARTS.includes(k)){ try{ await f(); }catch(e){ T(k + ' threw: ' + (e && e.stack || e), false); } }
  s.close(); console.log(`\n${pass} passed, ${fail} failed (${Math.round((Date.now() - t0) / 1000)} s)`); process.exit(fail); })();
