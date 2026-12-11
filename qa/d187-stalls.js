'use strict';
/* LOOP D187 — Intelligent stalls, fatigue & recovery in real windows (Edge over CDP). An athlete in Strength has benched
   225 × 5 with 2 reps in reserve for four workouts, each prescribed by LOOP and completed: a stall the focus answers.
   Today's card says, in one line, that Bench Press drops a set (−1) and has no new button. View workout gives the reason
   ("1 fewer, heavier, to get a stalled lift moving"). Exercise Detail names the lift Stalled with the next weight one
   increment heavier. Starting the workout, the Bench row has 3 sets seeded at that weight and says why under Sets;
   finished through LOOP's own sheet, the stored row records 3 asked and the plan's 4. A Low check-in made on Today's
   readiness card puts one line on the workout card pointing at the Light session it already has; choosing it replaces
   the line. A second athlete (no focus, no program) whose Bench and Row each fell two workouts running at one load sees
   the deload suggestion on the Training Foundation card ("A few lifts have started to slip", Review deload / Not now).
   Checked at every size: no sideways scroll, every screenshot written to --shots.

   node qa/d187-stalls.js [--app DIR] [--sizes 390|all|WxH,...] [--reduce-motion] [--headed] [--shots DIR] [--json FILE]

   Point --app at a 10.110 checkout to see what it showed instead (Bench held at 4 sets and 225, "hold the weight, or
   switch", no readiness line, no deload suggested: its checks fail from S1). Chromium only: WebKit is not driven here. */
const path = require('path'), fs = require('fs');
const { serve, launch, sleep } = require('./cdp');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i === -1 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const APP = path.resolve(opt('app', path.join(__dirname, '..')));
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
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (ok || detail === undefined ? '' : ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500)));
}
const DAY = 864e5;
const iso = d => { const z = new Date(d); return z.getFullYear() + '-' + String(z.getMonth() + 1).padStart(2, '0') + '-' + String(z.getDate()).padStart(2, '0'); };
const S = (w, r, rir) => ({ weight: String(w), reps: String(r), rir: String(rir), type: 'working', completed: true });
const L = (name, n, w, r, rir, rx) => Object.assign({ name, effort: '8', bodyweight: false, sets: Array.from({ length: n }, () => S(w, r, rir)) }, rx ? { rx } : {});
/* four Strength workouts, a week apart: Bench 225 × 5 with 2 in reserve, 4 sets asked and done */
const STALL = () => [28, 21, 14, 7].map((ago, i) => ({ id: String(1700000000100 + i), title: 'Upper A — Strength Emphasis', category: 'upper', date: iso(Date.now() - ago * DAY), notes: '', focus: 'strength',
  exercises: [L('Bench Press', 4, 225, 5, 2, { sets: 4, reps: '3–6' })] }));
const FOCUS = () => ({ v: 1, kind: 'strength', since: iso(Date.now() - 35 * DAY), at: new Date(Date.now() - 35 * DAY).toISOString(), runs: [], deloads: [], declines: [] });
/* seven workouts over three weeks: Bench 7,7,7,8,8,7,6 and Row 9,9,9,10,10,9,8 at one load — each lift falling twice running */
const FALLING = () => [23, 21, 19, 16, 14, 9, 7].map((ago, i) => ({ id: String(1700000000200 + i), title: 'Upper', category: 'upper', date: iso(Date.now() - ago * DAY), notes: '',
  exercises: [L('Bench Press', 3, 185, [7, 7, 7, 8, 8, 7, 6][i], 2), L('Barbell Row', 3, 155, [9, 9, 9, 10, 10, 9, 8][i], 2)] }));
const READY = `typeof renderAll === 'function' && !!document.querySelector('.tabbar') && Array.isArray(workoutLog)`;
const NOSW = `try{ if(navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {}); }catch(e){} window.alert = () => {}; window.confirm = () => true;`;
const SIDEWAYS = `(() => document.documentElement.scrollWidth - window.innerWidth)()`;
const shot = async (pg, name) => { if(SHOTS) await pg.shot(path.join(SHOTS, name + '.png')); };
const text = id => `((document.getElementById(${JSON.stringify(id)}) || {}).innerText || '')`;
const UPPER_ONLY_TODAY = `(() => { DAY_ORDER.forEach(k => { schedule[k] = 'rest'; }); schedule[todayKey()] = 'upper'; try{ invalidateProgramCache(); }catch(e){} renderAll(); return true; })()`;
const row = `document.querySelector('#logOverlay .ex-log-row.ws-current')`;
const seed = (log, profile) => `(() => { localStorage.clear();
  localStorage.setItem('loop_onboarding', JSON.stringify({ version:1, completedVersion:1, completedAt:'2026-09-01T00:00:00Z', skipped:false, hintsSeen:{ ranks:true, rir:true } }));
  localStorage.setItem('loop_lastSeenUpdateId', JSON.stringify('v10-999'));
  localStorage.setItem('loop_dataSchemaVersion', '1');
  localStorage.setItem('loop_selectedPlan', JSON.stringify('upperlower'));
  localStorage.setItem('loop_athleteProfile', JSON.stringify(${JSON.stringify(profile)}));
  localStorage.setItem('loop_workoutLog', ${JSON.stringify(JSON.stringify(log))});
  return true; })()`;

async function run(srv, size){
  const tag = size.join('x') + (RM ? ' RM' : '');
  const b = await launch({ headed: HEADED });
  try{
    const pg = await b.page(null, size, NOSW);
    if(RM) await pg.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await pg.go(srv.url + 'index.html');
    await pg.ev(seed(STALL(), { version: 1, goal: 'strength', focus: FOCUS() }));
    await pg.go(srv.url + 'index.html'); await pg.waitFor(READY, 20000); await sleep(1200);
    await pg.ev(UPPER_ONLY_TODAY); await sleep(500);
    const want = await pg.ev(`225 + progressionIncrement('Bench Press', 225)`);

    /* 1. Today's card: one line, no new button */
    await pg.ev(`(() => { const r = document.querySelector('#todayWorkout'); if(r) r.scrollIntoView({ block: 'start' }); return true; })()`); await sleep(300);
    const hero = await pg.ev(text('todayWorkout'));
    const btns = await pg.ev(`document.querySelectorAll('#todayWorkout button').length`);
    await shot(pg, `today-stall-${size[0]}`);
    T(`S1 ${tag} Today's card says the stalled lift drops a set, in one line: Bench Press −1`, /Sets for strength\.\s*Bench Press −1/.test(hero), hero.slice(0, 400));
    T(`S2 ${tag} …with the buttons it already had (no new one)`, btns === (await pg.ev(`(() => { const t = document.getElementById('todayWorkout').cloneNode(true); t.querySelectorAll('.tw-vol-note').forEach(n => n.remove()); return t.querySelectorAll('button').length; })()`)) && btns <= 6, btns);
    T(`S3 ${tag} Today fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));

    /* 2. View workout: the reason */
    const view = await pg.tap(`(() => [...document.querySelectorAll('#todayWorkout .tw-actions .tw-change')].find(b => /View/.test(b.textContent)))()`);
    await sleep(700);
    const td = await pg.ev(text('trainDetailBody'));
    await pg.ev(`(() => { const l = document.querySelector('#trainDetailBody .td-vol-list'); if(l) l.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    await shot(pg, `view-workout-stall-${size[0]}`);
    T(`S4 ${tag} a press on View workout: Bench 3 beside "plan 4", and why ("1 fewer, heavier, to get a stalled lift moving")`,
      view.ok && /3 × 3–6\s*· plan 4/.test(td) && /Bench Press\s*3 working sets · 1 fewer, heavier, to get a stalled lift moving/.test(td), td.slice(0, 600));
    T(`S5 ${tag} the detail fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
    await pg.ev(`(() => { closeTrainDetail(); return true; })()`); await sleep(400);

    /* 3. Exercise Detail: Stalled, next one increment heavier */
    await pg.ev(`(() => { openExDetail('Bench Press'); return true; })()`); await sleep(900);
    const ed = await pg.ev(`((document.getElementById('exDetailOverlay') || {}).innerText || '')`);
    await shot(pg, `exercise-detail-stall-${size[0]}`);
    T(`S6 ${tag} Exercise Detail: Stalled, the next weight ${want} lb, and why`, /Stalled/.test(ed) && new RegExp(String(want)).test(ed) && /Stalled at 225 lb with reps to spare/.test(ed), ed.slice(0, 700));
    T(`S7 ${tag} Exercise Detail fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
    await pg.ev(`(() => { closeExDetail(); return true; })()`); await sleep(400);

    /* 4. Start: 3 sets at the heavier weight, the reason under Sets; finished through LOOP's own sheet */
    await pg.ev(`(async () => { await startTemplateLog('upper', 'ul-u1', localDateStr()); return true; })()`); await sleep(800);
    await pg.ev(`(() => { markWarmupStagePassed(); goToWorkoutStep(0); return true; })()`); await sleep(600);
    const r0 = await pg.ev(`(() => { const r = ${row}; if(!r) return null; const w = r.querySelector('.ex-sets-why'); if(w) w.scrollIntoView({ block: 'center' });
      return { name: (r.querySelector('.ex-name-in') || {}).value, sets: r.querySelectorAll('.set-row').length, why: w ? w.innerText : null,
        loads: [...r.querySelectorAll('.set-weight-in')].map(i => i.value), visible: !!w && w.getBoundingClientRect().height > 0 }; })()`);
    await sleep(300);
    await shot(pg, `workout-stall-${size[0]}`);
    T(`S8 ${tag} the Bench row starts with 3 sets at ${want} lb and says why under Sets, visibly`, !!r0 && r0.name === 'Bench Press' && r0.sets === 3 && r0.loads.every(v => Number(v) === want)
      && r0.why === '3 working sets · 1 fewer, heavier, to get a stalled lift moving' && r0.visible, r0);
    T(`S9 ${tag} the workout fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
    for(let k = 0; k < 3; k++){
      const ok = await pg.tap(`(() => { const r = document.querySelector('#logOverlay .ex-log-row.ws-current'); const s = r && [...r.querySelectorAll('.set-row')].find(x => !x.classList.contains('completed')); if(s) s.scrollIntoView({ block: 'center' }); return s && s.querySelector('.set-complete-btn'); })()`);
      if(!ok.ok) break;
      await sleep(350);
      await pg.ev(`(() => { try{ skipRest(document.querySelector('#logOverlay .ex-log-row.ws-current .rest-skip-btn')); }catch(e){} return true; })()`);
    }
    await pg.ev(`(() => { goToWorkoutStep(STEP_FINISH); return true; })()`); await sleep(500);
    const fin = await pg.tap('#logOverlay .ws-nav-fwd.is-finish');
    await sleep(2200);
    const saved = await pg.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).slice(-1)[0]`);
    const bench = saved && saved.exercises.find(e => e.name === 'Bench Press');
    T(`S10 ${tag} finished: the stored Bench row records 3 asked beside the plan's 4, done at ${want} lb, in Strength`,
      fin.ok && !!bench && bench.rx.sets === 3 && bench.rx.planSets === 4 && bench.sets.filter(s => s.completed !== false).length === 3 && bench.sets.every(s => Number(s.weight) === want) && saved.focus === 'strength',
      bench && { rx: bench.rx, w: bench.sets.map(s => s.weight), focus: saved.focus });
    await pg.ev(`(() => { try{ closeSummary(); }catch(e){} return true; })()`); await sleep(500);
    await pg.ev(`(() => { workoutLog = workoutLog.filter(w => w.date !== localDateStr()); invalidateSortedLogCache(); return true; })()`);
    await pg.ev(UPPER_ONLY_TODAY); await sleep(500);

    /* 5. a Low check-in on Today's readiness card: one line on the workout card, pointing at its Light session */
    await pg.ev(`(() => { const r = document.querySelector('#readinessCard'); if(r) r.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    await pg.tap('#readinessCard .ready-prompt'); await sleep(500);
    for(const [f, k] of [['energy', 'low'], ['soreness', 'high'], ['sleep', 'poor'], ['stress', 'high'], ['trainingFeel', 'easy']]){
      await pg.tap(`#readinessCard button[onclick="setReadinessField('${f}','${k}')"]`); await sleep(250);
    }
    await pg.tap('#readinessCard .ready-done'); await sleep(500);
    await pg.ev(`(() => { const r = document.querySelector('#todayWorkout .tw-light-note'); if(r) r.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    const hero2 = await pg.ev(text('todayWorkout'));
    await shot(pg, `today-readiness-${size[0]}`);
    T(`S11 ${tag} a Low check-in: the workout card says so in one line, beside its Light session button`, /Low readiness today\.\s*A light session keeps you training with easier effort/.test(hero2)
      && (await pg.ev(`!!document.querySelector('#todayWorkout .tw-change-light')`)), hero2.slice(0, 500));
    T(`S12 ${tag} …and nothing is changed for the athlete: today's session is as planned until they choose`, (await pg.ev(`!lightSessionOn()`)) === true);
    const light = await pg.tap('#todayWorkout .tw-change-light'); await sleep(600);
    const hero3 = await pg.ev(text('todayWorkout'));
    await shot(pg, `today-readiness-light-${size[0]}`);
    T(`S13 ${tag} a press on Light session: the light session's own line replaces it`, light.ok && /Light session\./.test(hero3) && !/readiness today/.test(hero3), hero3.slice(0, 400));
    T(`S14 ${tag} Today fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));

  } finally { await b.close(); }
  /* 6. another athlete, in a fresh browser (the first one's history lives on in its IndexedDB): two lifts falling workout
     over workout — the deload suggestion on the card they already have */
  const b2 = await launch({ headed: HEADED });
  try{
    const pg = await b2.page(null, size, NOSW);
    if(RM) await pg.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await pg.go(srv.url + 'index.html');
    await pg.ev(seed(FALLING(), { version: 1, goal: 'hypertrophy' }));
    await pg.go(srv.url + 'index.html'); await pg.waitFor(READY, 20000); await sleep(1200);
    await pg.ev(`(() => { const r = document.querySelector('#todayFoundation .fd-foot'); if(r) r.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(400);
    const fd = await pg.ev(text('todayFoundation'));
    await shot(pg, `today-deload-suggest-${size[0]}`);
    T(`S15 ${tag} two lifts falling: the Training Foundation card suggests a deload ("A few lifts have started to slip"), with Review deload and Not now`,
      /A few lifts have started to slip/.test(fd) && /Review deload/.test(fd) && /Not now/.test(fd), fd.slice(0, 500));
    T(`S16 ${tag} Today fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
  } finally { await b2.close(); }
}

(async () => {
  const srv = await serve(APP);
  console.log('LOOP D187 stalls rig — app ' + APP + (RM ? ' — Reduce Motion' : '') + ' — sizes ' + SIZES.map(s => s.join('x')).join(' '));
  try{ for(const size of SIZES){ try{ await run(srv, size); }catch(e){ T(size.join('x') + ' threw ' + (e && e.message), false); } } }
  finally { srv.close(); }
  console.log(`\n  passed ${pass} | failed ${fail}`);
  if(JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ app: APP, rm: RM, sizes: SIZES, pass, fail, results }, null, 1));
  process.exit(fail);
})().catch(e => { console.error(e); process.exit(99); });
