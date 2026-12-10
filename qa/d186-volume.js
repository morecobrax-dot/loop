'use strict';
/* LOOP D186 — Adaptive training volume in real windows (Edge over CDP). An athlete in Muscle growth whose week trains upper
   body once (today) has two completed growth sessions with reps to spare. Today's card says, in one line, which sets LOOP
   moved (Bench Press +1 · Overhead Press +1) and has no new button. A press on View workout shows each moved row beside the
   plan's count, with its reason. Starting the workout, the Bench row has 5 sets and says why under Sets; ticked and
   finished through LOOP's own sheet, the stored row records 5 asked and the plan's 4. The Focus sheet shows Sets: what LOOP
   does for the focus and this week per muscle; a press on "Keep my plan's sets" puts every count back (Today's line goes),
   a second press lets LOOP adjust again. Last, a light session chosen on Today is the deload of the plan's 4 (3), with no
   adjusted-sets line. Checked at every size: no sideways scroll, every screenshot written to --shots.

   node qa/d186-volume.js [--app DIR] [--sizes 390|all|WxH,...] [--reduce-motion] [--headed] [--shots DIR] [--json FILE]

   Point --app at a 10.109 checkout to see what it showed instead (the plan's counts, no line: its checks fail from V1).
   Chromium only: WebKit (iOS Safari) is not driven here. */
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
const L = (name, n, w, r, rir, reps) => ({ name, effort: '8', bodyweight: false, sets: Array.from({ length: n }, () => S(w, r, rir)), rx: { sets: n, reps } });
const W = (id, daysAgo) => ({ id: String(id), title: 'Upper B — Hypertrophy Emphasis', category: 'upper', date: iso(Date.now() - daysAgo * DAY), notes: '', focus: 'growth',
  exercises: [L('Bench Press', 4, 185, 8, 2, '6–10'), L('Barbell Row', 4, 155, 10, 2, '8–12'), L('Overhead Press', 3, 95, 10, 2, '8–12'), L('Cable Lateral Raise', 3, 20, 13, 3, '10–15')] });
const HIST = () => [W(1700000000001, 14), W(1700000000002, 7)];
const FOCUS = () => ({ v: 1, kind: 'growth', since: iso(Date.now() - 21 * DAY), at: new Date(Date.now() - 21 * DAY).toISOString(), runs: [], deloads: [], declines: [] });
const READY = `typeof renderAll === 'function' && !!document.querySelector('.tabbar') && Array.isArray(workoutLog)`;
const NOSW = `try{ if(navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {}); }catch(e){} window.alert = () => {}; window.confirm = () => true;`;
const SIDEWAYS = `(() => document.documentElement.scrollWidth - window.innerWidth)()`;
const shot = async (pg, name) => { if(SHOTS) await pg.shot(path.join(SHOTS, name + '.png')); };
const text = id => `((document.getElementById(${JSON.stringify(id)}) || {}).innerText || '')`;
/* this week trains upper body once, today (in memory only): chest 7 and shoulders 9.5 planned, both under Muscle growth's 10 */
const UPPER_ONLY_TODAY = `(() => { DAY_ORDER.forEach(k => { schedule[k] = 'rest'; }); schedule[todayKey()] = 'upper'; try{ invalidateProgramCache(); }catch(e){} renderAll(); return true; })()`;
const row = `document.querySelector('#logOverlay .ex-log-row.ws-current')`;

async function run(srv, size){
  const tag = size.join('x') + (RM ? ' RM' : '');
  const b = await launch({ headed: HEADED });
  try{
    const pg = await b.page(null, size, NOSW);
    if(RM) await pg.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await pg.go(srv.url + 'index.html');
    await pg.ev(`(() => { localStorage.clear();
      localStorage.setItem('loop_onboarding', JSON.stringify({ version:1, completedVersion:1, completedAt:'2026-09-01T00:00:00Z', skipped:false, hintsSeen:{ ranks:true, rir:true } }));
      localStorage.setItem('loop_lastSeenUpdateId', JSON.stringify('v10-999'));
      localStorage.setItem('loop_dataSchemaVersion', '1');
      localStorage.setItem('loop_selectedPlan', JSON.stringify('upperlower'));
      localStorage.setItem('loop_athleteProfile', JSON.stringify({ version: 1, goal: 'hypertrophy', focus: ${JSON.stringify(FOCUS())} }));
      localStorage.setItem('loop_workoutLog', ${JSON.stringify(JSON.stringify(HIST()))});
      return true; })()`);
    await pg.go(srv.url + 'index.html'); await pg.waitFor(READY, 20000); await sleep(1200);
    await pg.ev(UPPER_ONLY_TODAY); await sleep(500);

    /* 1. Today's card: one line, no new button */
    await pg.ev(`(() => { const r = document.querySelector('#todayWorkout'); if(r) r.scrollIntoView({ block: 'start' }); return true; })()`); await sleep(300);
    const hero = await pg.ev(text('todayWorkout'));
    const btns = await pg.ev(`document.querySelectorAll('#todayWorkout button').length`);
    await shot(pg, `today-sets-${size[0]}`);
    T(`V1 ${tag} Today's card says which sets LOOP moved, in one line: Bench Press +1 · Overhead Press +1`, /Sets for muscle growth\.\s*Bench Press \+1 · Overhead Press \+1/.test(hero), hero.slice(0, 400));
    T(`V2 ${tag} …with the same buttons it had (Start, View, Time, Light, Change workout — no new one)`, btns === (await pg.ev(`(() => { const t = document.getElementById('todayWorkout').cloneNode(true); t.querySelectorAll('.tw-vol-note').forEach(n => n.remove()); return t.querySelectorAll('button').length; })()`)) && btns <= 6, btns);
    T(`V3 ${tag} Today fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));

    /* 2. View workout: each moved row beside the plan's count, with its reason */
    const view = await pg.tap(`(() => [...document.querySelectorAll('#todayWorkout .tw-actions .tw-change')].find(b => /View/.test(b.textContent)))()`);
    await sleep(700);
    const td = await pg.ev(text('trainDetailBody'));
    await pg.ev(`(() => { const l = document.querySelector('#trainDetailBody .td-vol-list'); if(l) l.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    await shot(pg, `view-workout-sets-${size[0]}`);
    T(`V4 ${tag} a press on View workout: Bench 5 × 6–10 beside "plan 4", and why ("5 working sets · 1 added for muscle growth")`,
      view.ok && /5 × 6–10\s*· plan 4/.test(td) && /Bench Press\s*5 working sets · 1 added for muscle growth/.test(td) && /Overhead Press\s*4 working sets · 1 added for muscle growth/.test(td), td.slice(0, 600));
    T(`V5 ${tag} the detail fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
    await pg.ev(`(() => { closeTrainDetail(); return true; })()`); await sleep(400);

    /* 3. Start: the Bench row has 5 sets and says why under Sets; finished through LOOP's own sheet */
    await pg.ev(`(async () => { await startTemplateLog('upper', 'ul-u1', localDateStr()); return true; })()`); await sleep(800);
    await pg.ev(`(() => { markWarmupStagePassed(); goToWorkoutStep(0); return true; })()`); await sleep(600);
    const r0 = await pg.ev(`(() => { const r = ${row}; if(!r) return null; const w = r.querySelector('.ex-sets-why'); if(w) w.scrollIntoView({ block: 'center' });
      return { name: (r.querySelector('.ex-name-in') || {}).value, sets: r.querySelectorAll('.set-row').length, why: w ? w.innerText : null,
        visible: !!w && w.getBoundingClientRect().height > 0, lines: w ? Math.round(w.getBoundingClientRect().height / parseFloat(getComputedStyle(w).lineHeight)) : 0 }; })()`);
    await sleep(300);
    await shot(pg, `workout-sets-${size[0]}`);
    T(`V6 ${tag} the Bench row starts with 5 sets and says why under Sets, visibly`, !!r0 && r0.name === 'Bench Press' && r0.sets === 5 && r0.why === '5 working sets · 1 added for muscle growth' && r0.visible, r0);
    T(`V7 ${tag} the workout fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
    for(let k = 0; k < 5; k++){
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
    T(`V8 ${tag} finished: the stored Bench row records what LOOP asked (5) and the plan's count (4), in Muscle growth`,
      fin.ok && !!bench && bench.rx.sets === 5 && bench.rx.planSets === 4 && bench.sets.filter(s => s.completed !== false).length === 5 && saved.focus === 'growth', bench && { rx: bench.rx, n: bench.sets.length, focus: saved.focus });
    await pg.ev(`(() => { try{ closeSummary(); }catch(e){} return true; })()`); await sleep(500);
    /* the finished workout leaves today's planned upper done; the checks below read a new day's session against the same week */
    await pg.ev(`(() => { workoutLog = workoutLog.filter(w => w.date !== localDateStr()); invalidateSortedLogCache(); return true; })()`);
    await pg.ev(UPPER_ONLY_TODAY); await sleep(500);

    /* 4. the Focus sheet: Sets, this week per muscle; "Keep my plan's sets" and back */
    await pg.ev(`(() => { const r = document.querySelector('#todayFoundation .fd-focus'); if(r) r.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    await pg.tap('#todayFoundation .fd-focus'); await sleep(600);
    await pg.ev(`(() => { const s = document.querySelector('#focusBody .fdd-vol'); if(s) s.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    const fs0 = await pg.ev(text('focusBody'));
    await shot(pg, `focus-sets-${size[0]}`);
    T(`V9 ${tag} the Focus sheet: Sets — what LOOP does for Muscle growth — and this week per muscle with its band`,
      /Keep my plan’s sets/.test(fs0) && /short of 10 sets/.test(fs0) && /This week · sets per muscle/.test(fs0) && /Chest\s*8/.test(fs0) && /aims for 10–20 a muscle/.test(fs0), fs0.slice(-700));
    T(`V10 ${tag} the sheet fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
    const keep = await pg.tap(`(() => [...document.querySelectorAll('#focusBody .fdd-move')].find(b => /Keep my plan’s sets/.test(b.textContent)))()`);
    await sleep(800);
    const st1 = await pg.ev(`JSON.parse(localStorage.getItem('loop_athleteProfile')).focus.sets`);
    const t1 = await pg.ev(`dayTemplateFor('upper', localDateStr()).exercises.slice(0, 3).map(e => e.sets)`);
    const fs1 = await pg.ev(text('focusBody'));
    await shot(pg, `focus-keep-plan-${size[0]}`);
    T(`V11 ${tag} a press on "Keep my plan's sets": stored, said (· on), and every count is the plan's again (4, 4, 3)`, keep.ok && st1 === 'plan' && /Keep my plan’s sets · on/.test(fs1) && JSON.stringify(t1) === '[4,4,3]', { st1, t1 });
    await pg.tap(`(() => [...document.querySelectorAll('#focusBody .fdd-move')].find(b => /Keep my plan’s sets/.test(b.textContent)))()`); await sleep(800);
    const st2 = await pg.ev(`JSON.parse(localStorage.getItem('loop_athleteProfile')).focus.sets === undefined`);
    T(`V12 ${tag} a second press lets LOOP adjust again`, st2 === true && (await pg.ev(`dayTemplateFor('upper', localDateStr()).exercises[0].sets`)) === 5, st2);
    await pg.tap(`(() => [...document.querySelectorAll('#focusActions button')].find(b => /Done/.test(b.textContent)))()`); await sleep(500);

    /* 5. a light session: the deload of the plan's count, and no adjusted-sets line */
    await pg.ev(`(() => { const b = document.querySelector('#todayWorkout .tw-change-light'); if(b) b.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    const light = await pg.tap('#todayWorkout .tw-change-light');
    await sleep(600);
    const hero2 = await pg.ev(text('todayWorkout'));
    const lt = await pg.ev(`dayTemplateFor('upper', localDateStr()).exercises[0].sets`);
    await shot(pg, `today-light-${size[0]}`);
    T(`V13 ${tag} a light session chosen on Today: Bench is the deload of the plan's 4 (3), and the adjusted-sets line is gone`, light.ok && lt === 3 && /Light session\./.test(hero2) && !/Sets for muscle growth/.test(hero2), { lt, hero: hero2.slice(0, 300) });
    T(`V14 ${tag} Today fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
  } finally { await b.close(); }
}

(async () => {
  const srv = await serve(APP);
  console.log('LOOP D186 adaptive-volume rig — app ' + APP + (RM ? ' — Reduce Motion' : '') + ' — sizes ' + SIZES.map(s => s.join('x')).join(' '));
  try{ for(const size of SIZES){ try{ await run(srv, size); }catch(e){ T(size.join('x') + ' threw ' + (e && e.message), false); } } }
  finally { srv.close(); }
  console.log(`\n  passed ${pass} | failed ${fail}`);
  if(JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ app: APP, rm: RM, sizes: SIZES, pass, fail, results }, null, 1));
  process.exit(fail);
})().catch(e => { console.error(e); process.exit(99); });
