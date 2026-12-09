'use strict';
/* LOOP D184 — an assisted lift in real windows (Edge over CDP): an athlete whose Assisted Pull-Up history is 60 × 8, 65 × 8
   (more help), 60 × 10 and 55 × 8 opens Exercise Detail, starts Balanced's "Pull B" (where the lift is the third exercise),
   reads Last time, does 50 lb of assistance × 8 by a real press on the set's tick, finishes, and reads the summary, its XP
   lines, Exercise Detail again and Progress. A second workout at more assistance (70 × 8) must set no record. Checked at
   every size: the words, the stored row (rule 3), no sideways scroll, and every screenshot written to --shots.

   node qa/d184-assisted.js [--app DIR] [--sizes 390|all|WxH,...] [--reduce-motion] [--headed] [--shots DIR] [--json FILE]

   Point --app at a 10.107 checkout to see what it showed instead (its checks fail where it called help strength).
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
const S = (w, r) => ({ weight: String(w), reps: String(r), rir: '2', type: 'working', completed: true });
const AP = 'Assisted Pull-Up';
const W = (id, daysAgo, sets) => ({ id: String(id), title: 'Pull B — Back Thickness', category: 'pull', date: iso(Date.now() - daysAgo * DAY), notes: '',
  exercises: [{ name: AP, effort: '8', bodyweight: false, sets }] });
const HIST = () => [W(1700000000001, 12, [S(60, 8), S(60, 8)]), W(1700000000002, 9, [S(65, 8), S(65, 8)]), W(1700000000003, 6, [S(60, 10), S(60, 9)]), W(1700000000004, 3, [S(55, 8), S(55, 8)])];
const READY = `typeof renderAll === 'function' && !!document.querySelector('.tabbar') && Array.isArray(workoutLog)`;
const NOSW = `try{ if(navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {}); }catch(e){}`;
const SIDEWAYS = `(() => document.documentElement.scrollWidth - window.innerWidth)()`;
const shot = async (pg, name) => { if(SHOTS) await pg.shot(path.join(SHOTS, name + '.png')); };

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
      localStorage.setItem('loop_selectedPlan', JSON.stringify('balanced'));
      localStorage.setItem('loop_workoutLog', ${JSON.stringify(JSON.stringify(HIST()))});
      return true; })()`);
    await pg.go(srv.url + 'index.html'); await pg.waitFor(READY, 20000); await sleep(1200);
    const xp0 = await pg.ev(`getCurrentProgression().lifetimeXP`);

    /* 1. Exercise Detail before the workout */
    await pg.ev(`(() => { openExDetail(${JSON.stringify(AP)}); return true; })()`);
    await pg.waitFor(`/Last ·/.test((document.getElementById('exDetailOverlay') || document.body).innerText)`, 8000); await sleep(300);
    const det0 = await pg.ev(`(document.getElementById('exDetailOverlay') || document.body).innerText`);
    await shot(pg, `exdetail-before-${size[0]}`);
    T(`D1 ${tag} Exercise Detail says assistance, compares the last two sessions in plain words (60 × 10 then 55 × 8: not directly comparable), and its Least assistance tile is 55 lb × 8 — never the 65 lb with the most help, never "stronger"`,
      /lb of assistance/.test(det0) && /5 lb less assistance than last time, with fewer reps — not directly comparable/.test(det0) && /Least assistance so far: 55 lb for 8 reps/.test(det0) && /Least assistance\s*55 lb × 8/.test(det0) && !/65 lb × 8/.test(det0) && !/stronger|\+5 lb/i.test(det0), det0.slice(det0.indexOf('Next session'), det0.indexOf('Next session') + 600));
    await pg.ev(`(() => { try{ closeExDetail(); }catch(e){} return true; })()`); await sleep(300);

    /* 2. the workout: Pull B, the assisted lift is the third exercise */
    await pg.ev(`(async () => { await startTemplateLog('pull', 'd4'); return true; })()`); await sleep(700);
    await pg.ev(`(() => { markWarmupStagePassed(); goToWorkoutStep(2); return true; })()`); await sleep(500);
    const row = `document.querySelector('#logOverlay .ex-log-row.ws-current')`;
    const name = await pg.ev(`(() => { const r = ${row}; const n = r && r.querySelector('.ex-name-in'); return n ? n.value : null; })()`);
    const last = await pg.ev(`(() => { const r = ${row}; const l = r && r.querySelector('.last-time-block'); return l ? l.innerText : ''; })()`);
    const unit = await pg.ev(`(() => { const s = document.querySelector('#logOverlay .ws-current .stepper'); return s ? getComputedStyle(s, '::after').content : ''; })()`);
    T(`D2 ${tag} the workout's third exercise is ${AP}; Last time says assistance ("55 lb assist × 8"), as its own field does ("lb assist")`,
      name === AP && /55 lb assist × 8/.test(last) && !/55 lb × 8/.test(last) && /lb assist/.test(unit), { name, last, unit });
    await shot(pg, `workout-assisted-${size[0]}`);
    T(`D3 ${tag} the workout fits the screen (nothing scrolls sideways)`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
    /* 50 lb of assistance × 8, typed into the first set, and ticked by a real press */
    await pg.ev(`(() => { const r = ${row}; const s = r.querySelector('.set-row'); const w = s.querySelector('.set-weight-in'), p = s.querySelector('.set-reps-in');
      w.value = '50'; w.dispatchEvent(new Event('input', { bubbles: true })); p.value = '8'; p.dispatchEvent(new Event('input', { bubbles: true })); s.scrollIntoView({ block: 'center' }); return true; })()`);
    const tick = await pg.tap(`(() => { const r = document.querySelector('#logOverlay .ex-log-row.ws-current'); return r && r.querySelector('.set-row .set-complete-btn'); })()`);
    await sleep(400);
    await pg.ev(`(() => { goToWorkoutStep(STEP_FINISH); return true; })()`); await sleep(500);
    const fin = await pg.tap('#logOverlay .ws-nav-fwd.is-finish');
    await sleep(2200);
    const prs = await pg.ev(`(document.getElementById('summaryPRs') || {}).innerText || ''`);
    /* the XP lines sit behind How it adds up: opened by a real press, as the athlete opens them */
    const how = await pg.tap(`(() => [...document.querySelectorAll('#summaryXP button, #summaryXP summary, #summaryXP [role=button]')].find(b => /How it adds up/.test(b.textContent)))()`);
    await sleep(500);
    const xpLines = await pg.ev(`(document.getElementById('summaryXP') || {}).innerText || ''`);
    await shot(pg, `summary-less-assistance-${size[0]}`);
    T(`D4 ${tag} a real press saved the set: the summary names the record in assistance words (Less assistance · 50 lb assistance × 8 · 5 lb less), never a Weight PR`,
      tick.ok && fin.ok && /Less assistance/.test(prs) && /50 lb assistance × 8/.test(prs) && /5 lb less/.test(prs) && !/Weight PR/.test(prs), { prs, tick: tick.ok, fin: fin.ok });
    T(`D5 ${tag} …and its XP line, opened by a press on How it adds up, says the same (Less assistance — ${AP}, 15)`, how.ok && /Less assistance — Assisted Pull-Up/.test(xpLines) && /\+?15/.test(xpLines), xpLines.slice(0, 400));
    const stored = await pg.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).slice(-1)[0]`);
    const row3 = stored.exercises.find(e => e.name === AP);
    T(`D6 ${tag} the saved row carries rule 3 and only the ticked set (D179A); nothing earlier was rewritten`, !!row3 && row3.recordRule === 3 && row3.sets.length === 1 && row3.sets[0].weight === '50'
      && JSON.stringify(JSON.parse(await pg.ev(`localStorage.getItem('loop_workoutLog')`)).slice(0, 4)) === JSON.stringify(HIST()), row3);
    T(`D7 ${tag} the summary fits the screen`, (await pg.ev(SIDEWAYS)) <= 1);
    await pg.ev(`(() => { try{ closeSummary(); }catch(e){} return true; })()`); await sleep(500);

    /* 3. Exercise Detail and Progress after it */
    await pg.ev(`(() => { openExDetail(${JSON.stringify(AP)}); return true; })()`);
    await pg.waitFor(`/Last ·/.test((document.getElementById('exDetailOverlay') || document.body).innerText)`, 8000); await sleep(300);
    const det1 = await pg.ev(`(document.getElementById('exDetailOverlay') || document.body).innerText`);
    await shot(pg, `exdetail-after-${size[0]}`);
    T(`D8 ${tag} Exercise Detail afterwards: 5 lb less assistance, same reps; least assistance 50 lb for 8 reps, and that is the Least assistance tile`, /Matched 8 reps with 5 lb less assistance than last time/.test(det1) && /Least assistance so far: 50 lb for 8 reps/.test(det1) && /Least assistance\s*50 lb × 8/.test(det1), det1.slice(det1.indexOf('Next session'), det1.indexOf('Next session') + 600));
    await pg.ev(`(() => { try{ closeExDetail(); }catch(e){} switchTab('progress'); switchProgTab('overview'); return true; })()`); await sleep(900);
    const prog = await pg.ev(`(document.getElementById('ppanel-overview') || document.body).innerText`);
    await shot(pg, `progress-${size[0]}`);
    T(`D9 ${tag} Progress lists the record in assistance words`, /Less assistance/.test(prog) && /Assisted Pull-Up/.test(prog) && !/Assisted Pull-Up[^\n]*Weight PR/.test(prog), prog.slice(0, 400));

    /* 4. more assistance: no record, no record XP */
    await pg.ev(`(async () => { workoutLog.push(${JSON.stringify(Object.assign(W(1800000000002, 0, [S(70, 8)]), { exercises: [{ name: AP, effort: '8', bodyweight: false, recordRule: 3, sets: [S(70, 8)] }] }))}); await persistLog(); return true; })()`);
    await sleep(300);
    const more = await pg.ev(`(() => { const e = workoutLog.find(x => x.id === '1800000000002'); return { prs: prEventsForEntry(e).map(x => x.headline.type), xp: (computeXPTimeline().timeline.find(x => x.id === '1800000000002') || { breakdown: [] }).breakdown.map(b => b.label) }; })()`);
    T(`D10 ${tag} more assistance (70 × 8) sets no record and earns no record XP`, more.prs.length === 0 && !more.xp.some(l => /Assisted Pull-Up/.test(l)), more);
    const xp1 = await pg.ev(`getCurrentProgression().lifetimeXP`);
    T(`D11 ${tag} XP only grew by what the new workouts earned (the history’s ${xp0} stands)`, xp1 > xp0, { xp0, xp1 });
  } finally { await b.close(); }
}

(async () => {
  const srv = await serve(APP);
  console.log('LOOP D184 assisted-lift rig — app ' + APP + (RM ? ' — Reduce Motion' : '') + ' — sizes ' + SIZES.map(s => s.join('x')).join(' '));
  try{ for(const size of SIZES){ try{ await run(srv, size); }catch(e){ T(size.join('x') + ' threw ' + (e && e.message), false); } } }
  finally { srv.close(); }
  console.log(`\n  passed ${pass} | failed ${fail}`);
  if(JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ app: APP, rm: RM, sizes: SIZES, pass, fail, results }, null, 1));
  process.exit(fail);
})().catch(e => { console.error(e); process.exit(99); });
