'use strict';
/* LOOP D190 — A long history, in real windows (Edge over CDP). An athlete with 300 workouts, a training focus and two
   programs opens LOOP, moves through the tabs, opens two lifts, trains today's workout to the summary, edits a workout,
   deletes one, restores a backup, changes focus, changes program and logs in a second window. After every one of those,
   each screen is read as it stands and again with everything LOOP keeps for speed thrown away: the two must be the same
   (nothing stale is ever shown). Tabs, ticks and Finish are real presses. No sideways scroll at any size.

   node qa/d190-performance.js [--app DIR] [--base DIR] [--sizes 390|all|WxH,...] [--reduce-motion] [--headed] [--shots DIR] [--json FILE]

   --base DIR   a 10.113 checkout: the same steps are run there too, and every screen must hold the same words in the same
                places (offset boxes) as in the app. Speed itself is not judged here: Contract 316 E counts the work, and the
                before / after timings are in TRAINER-CONTRACT §237. Chromium only: WebKit is not driven here. */
const path = require('path'), fs = require('fs'), crypto = require('crypto');
const { serve, launch, sleep } = require('./cdp');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i === -1 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const APP = path.resolve(opt('app', path.join(__dirname, '..')));
const BASE = opt('base', null) ? path.resolve(opt('base')) : null;
const ALL = [[320, 568], [390, 844], [430, 932], [768, 1024], [1280, 800]];
const SIZES = (() => { const s = opt('sizes', '390'); if(s === 'all') return ALL; return String(s).split(',').map(x => x === '390' ? [390, 844] : x.split('x').map(Number)); })();
const RM = !!opt('reduce-motion', false), HEADED = !!opt('headed', false);
const SHOTS = opt('shots', null) ? path.resolve(opt('shots')) : null;
const JSON_OUT = opt('json', null);
if(SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0; const results = [];
function T(name, ok, detail){
  ok ? pass++ : fail++;
  results.push({ name, ok: !!ok, detail: ok ? undefined : detail });
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (ok || detail === undefined ? '' : ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700)));
}
const J = JSON.stringify, DAY = 864e5;
const iso = d => { const z = new Date(d); return z.getFullYear() + '-' + String(z.getMonth() + 1).padStart(2, '0') + '-' + String(z.getDate()).padStart(2, '0'); };
const rng = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const T0 = Date.now();
const LIFTS = { upper: [['Bench Press', 135], ['Barbell Row', 125], ['Overhead Press', 85], ['Lat Pulldown', 110], ['Dumbbell Curl', 25], ['Plank', 0]], lower: [['Barbell Squat', 185], ['Romanian Deadlift', 165], ['Leg Press', 270], ['Leg Curl', 80], ['Standing Calf Raise', 120]] };
function history(n){ const r = rng(190), out = []; let ago = 2;
  for(let i = 0; i < n; i++){ const cat = i % 2 ? 'lower' : 'upper', up = Math.floor((n - i) / 9) * 5;
    out.push({ id: String(1500000000000 + (n - i) * 1000), title: cat === 'upper' ? 'Upper' : 'Lower', category: cat, date: iso(T0 - ago * DAY), notes: '', focus: ago < 45 ? 'growth' : undefined, light: r() < 0.03 || undefined,
      exercises: LIFTS[cat].filter(() => r() < 0.85).map(([name, w]) => ({ name, effort: '8', bodyweight: !w, measure: name === 'Plank' ? 'time' : undefined, rx: { sets: 3, reps: name === 'Plank' ? '30–45s' : '6–10', effort: 8 },
        sets: Array.from({ length: 3 }, () => ({ weight: w ? String(w + up) : 'BW', reps: String(name === 'Plank' ? 30 + Math.floor(r() * 15) : 6 + Math.floor(r() * 5)), rir: r() < 0.6 ? String(Math.floor(r() * 4)) : '', type: 'working', completed: true })) })) });
    ago += [1, 2, 2, 3][Math.floor(r() * 4)]; }
  return out.reverse().map(x => JSON.parse(J(x))); }
const LOG = history(300);
const REST = { type: 'rest' }, WK = (c, id) => ({ type: 'workout', planId: 'upperlower', category: c, templateId: id });
const PROG = (id, weeks) => ({ id, name: id === 'p1' ? 'Winter Growth' : 'Spring Strength', description: '', goal: 'hypertrophy', durationWeeks: 10, schedule: id === 'p1' ? { mon: WK('upper', 'ul-u1'), tue: WK('lower', 'ul-l1'), wed: REST, thu: WK('upper', 'ul-u2'), fri: WK('lower', 'ul-l2'), sat: REST, sun: REST } : { mon: WK('lower', 'ul-l1'), tue: REST, wed: WK('upper', 'ul-u1'), thu: REST, fri: WK('lower', 'ul-l2'), sat: REST, sun: REST },
  blocks: [{ id: 'b1', name: 'Phase 1', order: 1, phaseType: 'custom', startWeek: 1, endWeek: 10, description: '' }], startDate: iso(T0 - weeks * 7 * DAY), status: 'active', pausedOnDate: null, pausedDays: 0, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', completedAt: null });
/* today, whatever day this runs, is Upper in the first program */
const TODAY_KEY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(T0).getDay()];
const P1 = PROG('p1', 5); P1.schedule = Object.assign({}, P1.schedule, { [TODAY_KEY]: WK('upper', 'ul-u1') });
const STORE = { dataSchemaVersion: '1', lastSeenUpdateId: J('v10-999'), selectedPlan: J('upperlower'), workoutLog: J(LOG), onboarding: J({ version: 1, completedVersion: 1, completedAt: '2026-01-01T00:00:00Z', skipped: false, hintsSeen: { ranks: true, rir: true } }),
  programs: J({ version: 1, activeProgramId: 'p1', programs: [P1, PROG('q1', 2)] }), athleteProfile: J({ goal: 'hypertrophy', focus: { v: 1, kind: 'growth', since: iso(T0 - 45 * DAY), at: new Date(T0 - 45 * DAY).toISOString(), runs: [], deloads: [], declines: [] } }) };
const READY = `typeof renderAll === 'function' && !!document.querySelector('.tabbar') && Array.isArray(workoutLog) && workoutLog.length > 0 && document.getElementById('mainApp').style.display === 'block'`;
const NOSW = `try{ if(navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {}); }catch(e){}`;
const SIDEWAYS = `(() => document.documentElement.scrollWidth - window.innerWidth)()`;
const DROP = `invalidateHistoryCaches(); invalidateExerciseIdCache(); invalidateRepRangeCache(); invalidateProgramCache(); invalidateWorkoutGroups();`;
/* every screen as it stands: its markup, its words, and where each box sits (offsets: transforms and scroll left out) */
const SNAP = (prep, boxes) => `(() => { const out = {}; const back = activeTabName190(); ${prep}
  const read = (k, el) => { const h = el.innerHTML.replace(/\\b\\d{13}\\b/g, '#').replace(/ d158-enter\\b/g, ''); out[k] = { html: h, text: ${boxes ? 'el.innerText' : '""'}, boxes: ${boxes ? `[...el.querySelectorAll('*')].filter(e => e.offsetWidth).map(e => e.tagName + e.offsetLeft + ',' + e.offsetTop + ',' + e.offsetWidth + ',' + e.offsetHeight).join(' ')` : '""'} }; };
  for(const t of ['today', 'train', 'history']){ switchTab(t); renderAll(); read(t, document.querySelector('.view.active') || document.getElementById('mainApp')); }
  switchTab('progress'); for(const s of ['overview', 'strength', 'volume', 'muscles']){ switchProgTab(s); renderProgress(); read('progress ' + s, document.getElementById('ppanel-' + s)); }
  switchProgTab('overview'); switchTab(back);
  for(const n of ['Bench Press', 'Barbell Squat', 'Plank']){ openExDetail(n); read('lift ' + n, document.getElementById('exDetailOverlay')); closeExDetail(); }
  return out; })()`;
const TABNAME = `window.activeTabName190 = () => (document.querySelector('.tab-btn.active') || { dataset: { tab: 'today' } }).dataset.tab; true`;
const diff = (a, b, f) => Object.keys(a).filter(k => f.some(x => a[k][x] !== (b[k] || {})[x]));
const where = (a, b, k) => { let i = 0; while(i < a[k].html.length && a[k].html[i] === b[k].html[i]) i++; return [k, a[k].html.slice(Math.max(0, i - 60), i + 80), b[k].html.slice(Math.max(0, i - 60), i + 80)]; };
const CUR = `document.querySelector('#logOverlay .ex-log-row.ws-current')`;
const TICK = `(() => { const s = [...(${CUR}).querySelectorAll('.set-row')].find(x => !x.classList.contains('completed')); return s && s.querySelector('.set-complete-btn'); })()`;

async function run(url, size, tag, judge, shots){
  const b = await launch({ headed: HEADED }), seen = {};
  const ok = (name, v, d) => { if(judge || !v) T(name + (judge ? '' : ' (10.113)'), v, d); };
  try{
    const pg = await b.page(null, size, NOSW);
    if(RM) await pg.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await pg.go(url + 'manifest.webmanifest');
    await pg.ev(`(() => { localStorage.clear(); const p = ${J(STORE)}; for(const k in p) localStorage.setItem('loop_' + k, p[k]); return true; })()`);
    await pg.go(url + 'index.html'); await pg.waitFor(READY, 30000); await sleep(1500); await pg.ev(TABNAME);
    const shot = async n => { if(shots) await pg.shot(path.join(shots, n + '-' + size[0] + '.png')); };
    /* the reading: as it stands, then with everything kept for speed thrown away; and what it was before the step */
    let last = null;
    const check = async (label, p, moved) => { const q = p || pg; await q.ev(SNAP('', false));   /* drawn once first: the lift picker keeps the athlete's last choice only from its second draw (10.113 too) */
      const a = await q.ev(SNAP('', true)), f = await q.ev(SNAP(DROP, false)), d = diff(a, f, ['html']);
      const changed = last ? diff(a, last, ['html']).length : 1; if(!p) last = a; seen[label] = a;
      ok(`${tag} ${label}: Today, Train, Log, four Progress tabs and three lifts are what a fresh reading gives${moved ? ', and they moved' : ''}`, d.length === 0 && (!moved || changed > 0), { d: d.slice(0, 2).map(k => where(a, f, k)), changed }); };
    await shot('today'); await check('opened');

    for(const t of ['train', 'progress', 'history', 'today']){ const r = await pg.tap(`.tab-btn[data-tab="${t}"]`); const on = await pg.ev(`activeTabName190()`), sw = await pg.ev(SIDEWAYS); ok(`${tag} ${t} opens on a real press and fits the screen`, r.ok && on === t && sw <= 1, { r, on, sw }); if(t === 'progress' || t === 'train') await shot(t); }
    await pg.ev(`(() => { openExDetail('Bench Press'); return true; })()`); await sleep(700); await shot('lift');
    const x = await pg.ev(`(() => { const o = document.getElementById('exDetailOverlay'); return { open: o.classList.contains('open'), side: document.documentElement.scrollWidth - window.innerWidth, words: o.innerText.length }; })()`);
    ok(`${tag} Exercise Detail opens and fits`, x.open && x.side <= 1 && x.words > 150, x); await pg.ev(`(() => { closeExDetail(); return true; })()`); await sleep(400);

    /* today's workout, ticked and finished by hand */
    const n0 = await pg.ev('workoutLog.length');
    await pg.ev(`(async () => { await startTemplateLog('upper', 'ul-u1', localDateStr()); return true; })()`); await sleep(800);
    await pg.ev(`(() => { markWarmupStagePassed(); goToWorkoutStep(0); return true; })()`); await sleep(700);
    await pg.ev(`(() => { (${CUR}).querySelectorAll('.set-row').forEach(s => { const r = s.querySelector('.set-reps-in'), w = s.querySelector('.set-weight-in'); r.value = '9'; if(!w.value) w.value = '150'; [r, w].forEach(i => i.dispatchEvent(new Event('input', { bubbles: true }))); }); return true; })()`);
    const t1 = await pg.tap(TICK), t2 = await pg.tap(TICK); await shot('workout');
    const done = await pg.ev(`(${CUR}).querySelectorAll('.set-row.completed').length`);
    ok(`${tag} two sets ticked by real presses`, t1.ok && t2.ok && done === 2, { t1, t2, done });
    await pg.ev(`(() => { goToWorkoutStep(STEP_FINISH); return true; })()`); await sleep(500);
    const fin = await pg.tap('#logOverlay .ws-nav-fwd.is-finish'); await pg.waitFor(`workoutLog.length === ${n0 + 1}`, 8000); await sleep(1800); await shot('summary');
    ok(`${tag} Finish saves one workout and says so`, fin.ok && (await pg.ev('workoutLog.length')) === n0 + 1, fin);
    await pg.ev(`(() => { document.querySelectorAll('.overlay.open').forEach(o => o.classList.remove('open')); document.body.classList.remove('modal-open'); return true; })()`); await sleep(400);
    await check('a workout logged', null, true);
    const id = await pg.ev(`workoutLog[workoutLog.length - 1].id`);

    const edit = `(async () => { const i = workoutLog.findIndex(l => l.id === ${J(id)}), u = JSON.parse(JSON.stringify(workoutLog[i])); u.exercises[0].sets.forEach(s => { s.weight = '405'; }); workoutLog[i] = u; await persistLog(); try{ invalidateProgramCache(); }catch(e){} renderAll(); return true; })()`;
    const backup = await pg.ev(`(async () => { const d = {}; for(const k of await allDataKeys()){ const v = typeof storeHeldText === 'function' ? await storeHeldText(k) : ((await LOOPStore.get(k)) || {}).value; if(v != null) d[k] = v; }   /* D191: the history is read from its head */ return JSON.stringify({ app: 'LOOP', schemaVersion: DATA_SCHEMA_VERSION, exportedAt: new Date().toISOString(), data: d }); })()`);
    await pg.ev(edit); await check('edited to 405 lb', null, true);
    await pg.ev(`(async () => { deleteLog(${J(id)}, true); await new Promise(r => setTimeout(r, 500)); return true; })()`); await check('deleted', null, true);
    await pg.ev(`(() => { window.__old190 = 1; importAllData({ files: [new File([${J(backup)}], 'loop-backup.json', { type: 'application/json' })], value: '' }); return true; })()`);
    const back = await pg.waitFor(`!window.__old190 && ${READY}`, 20000);   // the import says so and reloads LOOP itself
    await pg.waitFor(READY, 30000); await sleep(1500); await pg.ev(TABNAME);
    ok(`${tag} the backup puts the deleted workout back`, back && (await pg.ev(`workoutLog.some(l => l.id === ${J(id)})`)), back); await check('restored', null, true);
    await pg.ev(`(async () => { await setTrainingFocus('strength'); await new Promise(r => setTimeout(r, 300)); return true; })()`); await check('focus: strength', null, true);
    await pg.ev(`(async () => { await setActiveProgram('q1'); renderAll(); return true; })()`); await check('another program', null, true);

    /* a second window logs; this one hears it */
    const w2 = await b.page(null, size, NOSW); await w2.go(url + 'index.html'); await w2.waitFor(READY, 30000); await sleep(1200); await w2.ev(TABNAME);
    const n1 = await pg.ev('workoutLog.length');
    await w2.ev(`(async () => { workoutLog.push({ id: '1999999999999', title: 'Upper', category: 'upper', date: localDateStr(), notes: '', exercises: [{ name: 'Bench Press', effort: '8', bodyweight: false, sets: [1, 2, 3].map(() => ({ weight: '315', reps: '10', rir: '2', type: 'working', completed: true })) }] }); return await persistLog(); })()`);
    const heard = await pg.waitFor(`workoutLog.length === ${n1 + 1}`, 10000); await sleep(500);
    ok(`${tag} a workout logged in another window reaches this one`, heard); await check('another window logged', null, true); await check('…and the window that logged it', w2);
    ok(`${tag} no error on the page, nothing sideways`, pg.errors.length === 0 && w2.errors.length === 0 && (await pg.ev(SIDEWAYS)) <= 1, pg.errors.concat(w2.errors).slice(0, 2));
  } finally { await b.close(); }
  return seen;
}

(async () => {
  const srv = await serve(APP), old = BASE ? await serve(BASE) : null;
  console.log('LOOP D190 long-history rig — app ' + APP + (BASE ? ' — against ' + BASE : '') + (RM ? ' — Reduce Motion' : '') + ' — sizes ' + SIZES.map(s => s.join('x')).join(' '));
  try{ for(const size of SIZES){ const tag = size.join('x') + (RM ? ' RM' : ''); try{
    const [now, was] = await Promise.all([run(srv.url, size, tag, true, SHOTS), old ? run(old.url, size, tag, false, null) : null]);
    if(was) for(const step of Object.keys(now)){ const d = diff(now[step], was[step] || {}, ['html', 'text', 'boxes']);
      T(`${tag} ${step}: every screen holds 10.113's words in 10.113's places`, d.length === 0, d.slice(0, 2).map(k => was[step] ? (now[step][k].html !== was[step][k].html ? where(now[step], was[step], k) : [k, 'boxes']) : 'missing')); }
  }catch(e){ T(tag + ' threw ' + (e && e.stack), false); } } }
  finally { srv.close(); if(old) old.close(); }
  console.log(`\n  passed ${pass} | failed ${fail}`);
  if(JSON_OUT) fs.writeFileSync(JSON_OUT, J({ app: APP, base: BASE, rm: RM, sizes: SIZES, pass, fail, results }, null, 1));
  process.exit(fail);
})().catch(e => { console.error(e); process.exit(99); });
