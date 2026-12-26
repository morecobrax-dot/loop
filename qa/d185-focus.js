'use strict';
/* LOOP D185 — Training focus in real windows (Edge over CDP). An athlete on Upper / Lower whose Bench Press history is sets
   of 10 opens Today: the Foundation card names their focus ("Your plan"). A real press on it opens the Focus sheet; a press
   on Strength reviews the switch; a press on "Switch to Strength" makes it. Today's session is then the strength session
   (Bench 3–6), and starting it, the Bench row asks for the new rep range at an estimated weight with the coach saying why.
   Then a light session, chosen on Today with a real press, starts lighter, is ticked and finished, and the summary says it
   was a light session; the stored workout is light. Last, a deload asked for early is reviewed ("still improving" or "usually
   pays off after 4–6"), offered anyway, and taken: the Foundation card says Deload week. Checked at every size: no sideways
   scroll, every screenshot written to --shots.

   node qa/d185-focus.js [--app DIR] [--sizes 390|all|WxH,...] [--reduce-motion] [--headed] [--shots DIR] [--json FILE]

   Point --app at a 10.108 checkout to see what it showed instead (no Focus row: its checks fail from D1).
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
const S = (w, r, rir) => ({ weight: String(w), reps: String(r), rir: String(rir == null ? 2 : rir), type: 'working', completed: true });
const BP = 'Bench Press';
const W = (id, daysAgo, sets) => ({ id: String(id), title: 'Upper B — Hypertrophy Emphasis', category: 'upper', date: iso(Date.now() - daysAgo * DAY), notes: '',
  exercises: [{ name: BP, effort: '8', bodyweight: false, sets }] });
const HIST = () => [W(1700000000001, 16, [S(185, 10), S(185, 10), S(185, 9, 1)]), W(1700000000002, 9, [S(185, 10), S(185, 10), S(185, 10, 1)])];
const READY = `typeof renderAll === 'function' && !!document.querySelector('.tabbar') && Array.isArray(workoutLog)`;
const NOSW = `try{ if(navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {}); }catch(e){} window.alert = () => {}; window.confirm = () => true;`;
const SIDEWAYS = `(() => document.documentElement.scrollWidth - window.innerWidth)()`;
const shot = async (pg, name) => { if(SHOTS) await pg.shot(path.join(SHOTS, name + '.png')); };
const text = id => `((document.getElementById(${JSON.stringify(id)}) || {}).innerText || '')`;
/* today is an Upper day in this window (in memory only), so Today's hero is the session the checks read */
const UPPER_TODAY = `(() => { schedule[todayKey()] = 'upper'; try{ invalidateProgramCache(); }catch(e){} renderAll(); return true; })()`;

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
      localStorage.setItem('loop_athleteProfile', JSON.stringify({ version: 1, goal: 'strength' }));
      localStorage.setItem('loop_workoutLog', ${JSON.stringify(JSON.stringify(HIST()))});
      return true; })()`);
    await pg.go(srv.url + 'index.html'); await pg.waitFor(READY, 20000); await sleep(1200);
    await pg.ev(UPPER_TODAY); await sleep(500);

    /* 1. the Foundation card names the focus, and a press opens the sheet */
    const fd0 = await pg.ev(text('todayFoundation'));
    await pg.ev(`(() => { const r = document.querySelector('#todayFoundation .fd-focus'); if(r) r.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    await shot(pg, `today-focus-row-${size[0]}`);
    T(`D1 ${tag} Today's Foundation card names the focus: Your plan, sessions as written`, /focus/i.test(fd0) && /Your plan/.test(fd0) && /Sessions as written/.test(fd0), fd0.slice(0, 300));
    const open = await pg.tap('#todayFoundation .fd-focus');
    await sleep(600);
    const sheet0 = await pg.ev(text('focusBody'));
    await shot(pg, `focus-sheet-${size[0]}`);
    T(`D2 ${tag} a press opens the Focus sheet: the focus now, four choices with their rep ranges, Strength marked as the profile goal, and lighter training`,
      open.ok && /Training focus/.test(sheet0) && /Muscle growth/.test(sheet0) && /Endurance/.test(sheet0) && /Main lift 3–6/.test(sheet0) && /Your goal/.test(sheet0) && /Take a deload week/.test(sheet0) && /Light session today/.test(sheet0),
      { ok: open.ok, sheet0: sheet0.slice(0, 500) });
    T(`D3 ${tag} the sheet fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));

    /* 2. switch to Strength, reviewed first */
    const pick = await pg.tap(`(() => [...document.querySelectorAll('#focusBody .fo-kind')].find(b => /^\\s*Strength/.test(b.textContent)))()`);
    await sleep(500);
    const review = await pg.ev(text('focusBody')), acts = await pg.ev(text('focusActions'));
    await shot(pg, `focus-switch-review-${size[0]}`);
    T(`D4 ${tag} a press on Strength reviews it: what changes (main lift 3–6, other compounds 6–8, isolation 8–12; sets from the plan, changed only as D186 says), the weights, how long`,
      pick.ok && /Switch to Strength/.test(review) && /main lift 3–6 · other compounds 6–8 · isolation 8–12 reps/.test(review) && /Sets start as your plan writes them and change only/.test(review) && /LOOP recommends 3–6 weeks/.test(review) && /Switch to Strength/.test(acts),
      { review: review.slice(0, 500), acts });
    const go = await pg.tap(`(() => [...document.querySelectorAll('#focusActions button')].find(b => /Switch to Strength/.test(b.textContent)))()`);
    await sleep(900);
    const stored = await pg.ev(`JSON.parse(localStorage.getItem('loop_athleteProfile')).focus`);
    const sheet1 = await pg.ev(text('focusBody'));
    T(`D5 ${tag} switched: stored on the profile from today, and the sheet says Strength now`, go.ok && !!stored && stored.kind === 'strength' && stored.since === iso(Date.now()) && /now\s*strength/i.test(sheet1), { stored, sheet1: sheet1.slice(0, 200) });
    await pg.tap(`(() => [...document.querySelectorAll('#focusActions button')].find(b => /Done/.test(b.textContent)))()`); await sleep(500);

    /* 3. Today's session is the strength session, and Start asks Bench for 3–6 at an estimate */
    const fd1 = await pg.ev(text('todayFoundation'));
    T(`D6 ${tag} the Foundation card says Strength, just started, 3–6 weeks recommended`, /Strength/.test(fd1) && /3–6 recommended/.test(fd1), fd1.slice(0, 300));
    const tpl = await pg.ev(`dayTemplateFor('upper', localDateStr()).exercises.slice(0, 3).map(e => e.name + ' ' + e.sets + '×' + e.reps)`);
    T(`D7 ${tag} Today's session in Strength: Bench 3–6 (main lift), the other compounds 6–8`, tpl[0] === 'Bench Press 4×3–6' && /×6–8$/.test(tpl[1]), tpl);
    await pg.ev(`(async () => { await startTemplateLog('upper', 'ul-u1', localDateStr()); return true; })()`); await sleep(800);
    await pg.ev(`(() => { markWarmupStagePassed(); goToWorkoutStep(0); return true; })()`); await sleep(600);
    const row = `document.querySelector('#logOverlay .ex-log-row.ws-current')`;
    const r0 = await pg.ev(`(() => { const r = ${row}; if(!r) return null; const sets = r.querySelectorAll('.set-row'); return { name: (r.querySelector('.ex-name-in') || {}).value, sets: sets.length,
      w: (sets[0] && sets[0].querySelector('.set-weight-in') || {}).value, reps: (sets[0] && sets[0].querySelector('.set-reps-in') || {}).value, text: r.innerText }; })()`);
    await shot(pg, `workout-strength-${size[0]}`);
    /* the top set is the first 185 × 10 (2 in reserve): e1 = 185 × (1 + 12/30) = 259; the session asks 6 reps (the zone's top, D137),
       so 6 with 2 in reserve: 204.5 → 200 (Contract 311 F1) */
    T(`D8 ${tag} the Bench row asks for the new range at an estimated weight (200 lb × 6 from 185 × 10), 4 sets as written`,
      !!r0 && r0.name === BP && r0.sets === 4 && r0.w === '200' && String(r0.reps) === '6', r0 && { name: r0.name, sets: r0.sets, w: r0.w, reps: r0.reps });
    T(`D9 ${tag} the workout fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
    /* before the first set the reason lives where LOOP explains the next session: Exercise Detail */
    await pg.ev(`(() => { openExDetail('Bench Press'); return true; })()`); await sleep(700);
    const exd = await pg.ev(text('exDetailOverlay'));
    await shot(pg, `exdetail-strength-${size[0]}`);
    T(`D8b ${tag} Exercise Detail says where the new weight came from: 200 lb next, a new rep range for Strength, estimated from 185 × 10`, /200/.test(exd) && /New rep range for Strength/.test(exd) && /185 lb × 10/.test(exd), exd.slice(0, 600));
    await pg.ev(`(() => { closeExDetail(); return true; })()`); await sleep(300);
    await pg.ev(`(async () => { window.confirm = () => true; window.alert = () => {}; try{ await discardActiveWorkout(); }catch(e){} try{ await clearActiveDraft(); }catch(e){} renderAll(); return true; })()`); await sleep(800);
    await pg.ev(UPPER_TODAY); await sleep(400);

    /* 4. a light session, chosen on Today by a press, trained and finished */
    await pg.ev(`(() => { const b = document.querySelector('#todayWorkout .tw-change-light'); if(b) b.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    const light = await pg.tap('#todayWorkout .tw-change-light');
    await sleep(600);
    const hero = await pg.ev(text('todayWorkout'));
    await shot(pg, `today-light-on-${size[0]}`);
    T(`D10 ${tag} a press on Light marks today a light session, and the card says what that means`, light.ok && /Light session\./.test(hero) && /LOOP won’t read it as lost strength/.test(hero)
      && (await pg.ev(`document.querySelector('#todayWorkout .tw-change-light').getAttribute('aria-pressed')`)) === 'true', hero.slice(0, 400));
    const geo = await pg.ev(`(() => { const ls = [...document.querySelectorAll('#todayWorkout .tw-actions > .tw-change')].slice(1).map(b => { const r = b.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), txt: b.textContent.trim() }; });
      const lit = document.querySelector('#todayWorkout .tw-change-light'); const ticked = !!lit.querySelector('svg'); const warn = getComputedStyle(document.documentElement).getPropertyValue('--warning').trim();
      return { ls, ticked, color: getComputedStyle(lit).color, warn, probe: (() => { const d = document.createElement('i'); d.style.color = warn; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })() }; })()`);
    const rowsOf = {}; geo.ls.forEach(x => { (rowsOf[x.t] = rowsOf[x.t] || []).push(x.l); });
    const starts = Object.keys(rowsOf).map(k => Math.min(...rowsOf[k]));
    T(`D11b ${tag} the line of changes: every line starts flush (no wrapped link indented), and Light, when on, says so (a drawn tick, the warning colour)`,
      starts.every(x => Math.abs(x - starts[0]) <= 1) && geo.ticked && geo.color === geo.probe, geo);
    T(`D11 ${tag} Today's card fits the screen with the extra action`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
    await pg.ev(`(async () => { await startTemplateLog('upper', 'ul-u1', localDateStr()); return true; })()`); await sleep(800);
    await pg.ev(`(() => { markWarmupStagePassed(); goToWorkoutStep(0); return true; })()`); await sleep(600);
    const lsets = await pg.ev(`(() => { const r = ${row}; return r ? r.querySelectorAll('.set-row').length : -1; })()`);
    T(`D12 ${tag} the light session starts lighter: Bench 4 sets → 3`, lsets === 3, lsets);
    await pg.ev(`(() => { const r = ${row}; const s = r.querySelector('.set-row'); s.scrollIntoView({ block: 'center' }); return true; })()`);
    const tick = await pg.tap(`(() => { const r = document.querySelector('#logOverlay .ex-log-row.ws-current'); return r && r.querySelector('.set-row .set-complete-btn'); })()`);
    await sleep(400);
    await pg.ev(`(() => { goToWorkoutStep(STEP_FINISH); return true; })()`); await sleep(500);
    const fin = await pg.tap('#logOverlay .ws-nav-fwd.is-finish');
    await sleep(2200);
    await pg.ev(`(() => { const l = document.getElementById('summaryLight'); if(l) l.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(400);
    const sum = await pg.ev(text('summaryLight'));
    await shot(pg, `summary-light-${size[0]}`);
    const saved = await pg.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).slice(-1)[0]`);
    T(`D13 ${tag} finished: the summary says it was a light session, and the stored workout is light, in Strength, with no phase`,
      tick.ok && fin.ok && /Light session\./.test(sum) && /Count it normally/.test(sum) && saved.light === true && saved.focus === 'strength' && saved.phase === undefined,
      { sum, light: saved.light, focus: saved.focus, phase: saved.phase, tick: tick.ok, fin: fin.ok });
    T(`D14 ${tag} the summary fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
    await pg.ev(`(() => { try{ closeSummary(); }catch(e){} lightSessionDay = null; renderAll(); return true; })()`); await sleep(600);

    /* 5. a deload asked for early: said, offered anyway, taken */
    await pg.ev(`(() => { const r = document.querySelector('#todayFoundation .fd-focus'); if(r) r.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    await pg.tap('#todayFoundation .fd-focus'); await sleep(600);
    const dl = await pg.tap(`(() => [...document.querySelectorAll('#focusBody .fdd-move')].find(b => /Take a deload week/.test(b.textContent)))()`);
    await sleep(600);
    const dtext = await pg.ev(text('focusBody')), dacts = await pg.ev(text('focusActions'));
    await shot(pg, `deload-early-${size[0]}`);
    T(`D15 ${tag} an early deload is reviewed: why it isn't needed yet, that it is fine anyway, a light session instead — and it can still be taken`,
      dl.ok && /isn’t needed yet|usually pays off after 4–6/.test(dtext) && /Taking one now is fine/.test(dtext) && /Deload anyway/.test(dacts) && /Keep training/.test(dacts), { dtext: dtext.slice(0, 400), dacts });
    T(`D16 ${tag} the review fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
    const take = await pg.tap(`(() => [...document.querySelectorAll('#focusActions button')].find(b => /Deload anyway/.test(b.textContent)))()`);
    await sleep(900);
    await pg.tap(`(() => [...document.querySelectorAll('#focusActions button')].find(b => /Done/.test(b.textContent)))()`); await sleep(500);
    const fd2 = await pg.ev(text('todayFoundation'));
    const prof = await pg.ev(`JSON.parse(localStorage.getItem('loop_athleteProfile')).focus`);
    await pg.ev(`(() => { const r = document.querySelector('#todayFoundation .fd-focus'); if(r) r.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    await shot(pg, `today-deload-${size[0]}`);
    T(`D17 ${tag} taken anyway: stored (marked early), and Today's card says Deload week`, take.ok && prof.deloads.length === 1 && prof.deloads[0].early === true && /Deload week/.test(fd2), { prof, fd2: fd2.slice(0, 300) });
    const dtpl = await pg.ev(`dayTemplateFor('upper', localDateStr()).exercises[0]`);
    T(`D18 ${tag} the deload's session: Bench 3 sets at effort 6, in the strength range`, dtpl.sets === 3 && String(dtpl.effort) === '6' && dtpl.reps === '3–6', dtpl);
  } finally { await b.close(); }
}

(async () => {
  const srv = await serve(APP);
  console.log('LOOP D185 training-focus rig — app ' + APP + (RM ? ' — Reduce Motion' : '') + ' — sizes ' + SIZES.map(s => s.join('x')).join(' '));
  try{ for(const size of SIZES){ try{ await run(srv, size); }catch(e){ T(size.join('x') + ' threw ' + (e && e.message), false); } } }
  finally { srv.close(); }
  console.log(`\n  passed ${pass} | failed ${fail}`);
  if(JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ app: APP, rm: RM, sizes: SIZES, pass, fail, results }, null, 1));
  process.exit(fail);
})().catch(e => { console.error(e); process.exit(99); });
