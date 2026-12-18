'use strict';
/* LOOP D189 — Coaching clarity and effort feedback, in real windows (Edge over CDP). An Upper / Lower athlete whose last
   Bench Press reached the top of its range (8 of 5–8, every set done) with no reps left logged, and whose Barbell Row was
   logged with 2 in reserve, starts today's Upper workout. Before the first set, Bench's brief carries one line under “Last time”:
   the blank reserve held the weight ("can't tell if 190 lb is ready to go up") and how to answer it (“Reps left?”); Row's
   brief has none, and nothing else in the workout says it. Set 1 ticked at 6 reps with no answer: the coach holds and says
   nothing about effort (6 is mid-range; the reserve would not have changed the call). Set 2 ticked at 8, the top, with no
   answer: the coach says a reserve is what adding weight needs. "3" tapped on the rest card: the coach adds weight. After
   every tick, the set being worked on next sits above the rest card (320 × 568 included, with motion on and with Reduce
   Motion). Exercise Detail says Bench's line under its reason and none for Row; on a light day it says nothing. No
   sideways scroll at any size; every screenshot written to --shots.

   node qa/d189-coaching.js [--app DIR] [--sizes 390|all|WxH,...] [--reduce-motion] [--headed] [--shots DIR] [--json FILE]

   Point --app at a 10.112 checkout to see what it showed instead (no line; "No effort logged for that set" after every
   unanswered set; at 320 × 568 the rest card over the set's foot). Chromium only: WebKit is not driven here. */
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
const S = (w, r, rir) => ({ weight: String(w), reps: String(r), rir: rir == null ? '' : String(rir), type: 'working', completed: true });
const L = (name, n, w, r, rir, rx) => ({ name, effort: '8', bodyweight: false, sets: Array.from({ length: n }, () => S(w, r, rir)), rx });
/* Bench climbs 180 → 185 → 190 and reaches 8 (the top of 5–8) last time, all four sets, nothing in reserve logged; Row is
   logged with 2 in reserve every time */
const HIST = () => [21, 14, 7].map((ago, i) => ({ id: String(1700000000900 + i), title: 'Upper', category: 'upper', date: iso(Date.now() - ago * DAY), notes: '',
  exercises: [L('Bench Press', 4, 180 + 5 * i, i === 2 ? 8 : 6, i === 2 ? null : 2, { sets: 4, reps: '5–8' }), L('Barbell Row', 4, 155 + 5 * i, 7, 2, { sets: 4, reps: '6–8' })] }));
const READY = `typeof renderAll === 'function' && !!document.querySelector('.tabbar') && Array.isArray(workoutLog)`;
const NOSW = `try{ if(navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {}); }catch(e){} window.alert = () => {}; window.confirm = () => true;`;
const SIDEWAYS = `(() => document.documentElement.scrollWidth - window.innerWidth)()`;
const shot = async (pg, name) => { if(SHOTS) await pg.shot(path.join(SHOTS, name + '.png')); };
const UPPER_ONLY_TODAY = `(() => { DAY_ORDER.forEach(k => { schedule[k] = 'rest'; }); schedule[todayKey()] = 'upper'; try{ invalidateProgramCache(); }catch(e){} renderAll(); return true; })()`;
const CUR = `document.querySelector('#logOverlay .ex-log-row.ws-current')`;
const seed = log => `(() => { localStorage.clear();
  localStorage.setItem('loop_onboarding', JSON.stringify({ version:1, completedVersion:1, completedAt:'2026-09-01T00:00:00Z', skipped:false, hintsSeen:{ ranks:true, rir:true } }));
  localStorage.setItem('loop_lastSeenUpdateId', JSON.stringify('v10-999'));
  localStorage.setItem('loop_dataSchemaVersion', '1');
  localStorage.setItem('loop_selectedPlan', JSON.stringify('upperlower'));
  localStorage.setItem('loop_workoutLog', ${JSON.stringify(JSON.stringify(log))});
  return true; })()`;
const NEXT_SET = `[...(${CUR}).querySelectorAll('.set-row')].find(x => !x.classList.contains('completed'))`;
/* the next set's reps typed as the athlete would, then its tick tapped for real */
const SET_REPS = n => `(() => { const s = ${NEXT_SET}; const i = s.querySelector('.set-reps-in'); i.value = '${n}'; i.dispatchEvent(new Event('input', { bubbles: true })); s.scrollIntoView({ block: 'center' }); return true; })()`;
const NEXT_TICK = `(() => { const s = ${NEXT_SET}; return s && s.querySelector('.set-complete-btn'); })()`;
const CHIP = v => `(() => [...document.querySelectorAll('#logOverlay .ws-current .rest-panel .ef-row .ef-chip')].find(b => b.textContent.trim() === ${JSON.stringify(v)}))()`;
const COACH = `(() => { const c = (${CUR}).querySelector('.recommend-wrap .coach'); const n = (${CUR}).querySelector('.ex-brief .ex-effort-note'); const w = c && c.querySelector('.coach-why');
  const r = n && n.getBoundingClientRect(); const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
  return { cls: c ? c.className : null, why: w ? w.textContent : null, note: n ? n.textContent : null, under: !!n && !!n.previousElementSibling && n.previousElementSibling.classList.contains('ex-context'),
  free: !!hit && (hit === n || n.contains(hit)), clipped: n ? n.scrollWidth > n.clientWidth + 1 : false, left: r ? Math.round(r.left) : null, right: r ? Math.round(r.right) : null, vw: window.innerWidth }; })()`;
const NOTES = `[...document.querySelectorAll('#logOverlay .ex-effort-note')].map(n => (n.closest('.ex-log-row').querySelector('.ex-name-in') || {}).value)`;
/* the set worked on next against the rest card: its foot above the card's top */
const CLEAR = `(() => { const r = ${CUR}; const s = ${NEXT_SET}; const p = r.querySelector('.rest-panel'); if(!s || !p || p.style.display === 'none') return null;
  const a = s.getBoundingClientRect(), b = p.getBoundingClientRect(); return { setBottom: Math.round(a.bottom), cardTop: Math.round(b.top), gap: Math.round(b.top - a.bottom) }; })()`;

async function run(srv, size){
  const tag = size.join('x') + (RM ? ' RM' : '');
  const b = await launch({ headed: HEADED });
  try{
    const pg = await b.page(null, size, NOSW);
    if(RM) await pg.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await pg.go(srv.url + 'index.html');
    await pg.ev(seed(HIST()));
    await pg.go(srv.url + 'index.html'); await pg.waitFor(READY, 20000); await sleep(1200);
    await pg.ev(UPPER_ONLY_TODAY); await sleep(500);
    await pg.ev(`(async () => { await startTemplateLog('upper', 'ul-u1', localDateStr()); return true; })()`); await sleep(800);
    await pg.ev(`(() => { markWarmupStagePassed(); goToWorkoutStep(0); return true; })()`); await sleep(700);
    const name = await pg.ev(`(${CUR}).querySelector('.ex-name-in').value`);

    /* 1. before the first set: one line, on Bench's card only */
    /* as it opens, before anything is scrolled: set 1's Done is on screen above the dock */
    const open0 = await pg.ev(`(() => { const s = ${NEXT_SET}; const k = s.querySelector('.set-complete-btn').getBoundingClientRect(), w = s.querySelector('.set-weight-in').getBoundingClientRect(); const on = (q, el) => { const h = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !!h && (h === el || el.contains(h) || s.contains(h)); };
      return { done: on(k, s), load: on(w, s), bottom: Math.round(w.bottom) }; })()`);
    T(`C0 ${tag} as ${name} opens, the line does not push set 1 away: its weight and Done are on screen, uncovered`, !!open0 && open0.done && open0.load, open0);
    await shot(pg, `open-${size[0]}`);
    await pg.ev(`(() => { const n = (${CUR}).querySelector('.ex-brief'); if(n) n.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300);
    const c0 = await pg.ev(COACH), notes = await pg.ev(NOTES);
    await shot(pg, `coach-note-${size[0]}`);
    T(`C1 ${tag} ${name}: before the first set, under “Last time”, one line says why 190 lb held — the reserve was not logged — and how to answer it`, !!c0 && c0.under && c0.note === 'Reps left weren’t logged last time, so LOOP can’t tell if 190 lb is ready to go up. Answer “Reps left?” after your sets.', c0);
    T(`C2 ${tag} one line in the whole workout: Bench Press has it, Barbell Row (logged 2 in reserve) and the lifts with no history do not`, JSON.stringify(notes) === JSON.stringify(['Bench Press']), notes);
    T(`C3 ${tag} the line is on screen, uncovered and never clipped`, !!c0 && c0.free && !c0.clipped && c0.left >= 0 && c0.right <= c0.vw, c0);

    /* 2. set 1 at 6 (mid-range), unanswered: the hold says nothing about effort */
    await pg.ev(SET_REPS(6)); await sleep(250);
    const t1 = await pg.tap(NEXT_TICK); await sleep(900);
    const c1 = await pg.ev(COACH), g1 = await pg.ev(CLEAR);
    await shot(pg, `after-mid-${size[0]}`);
    T(`C4 ${tag} set 1 ticked at 6 reps, no answer: the coach holds and does not mention effort (the reserve would not have changed it); the brief's line has gone (the coach speaks now)`, t1.ok && !!c1 && c1.why === 'Hold 190 lb and stay inside 5–8.' && !c1.note, c1);
    T(`C5 ${tag} the set worked on next sits above the rest card`, !!g1 && g1.gap >= 0, g1);

    /* 3. set 2 at 8 (the top), unanswered: the reserve is what adding weight needs */
    await pg.ev(SET_REPS(8)); await sleep(250);
    const t2 = await pg.tap(NEXT_TICK); await sleep(900);
    const c2 = await pg.ev(COACH), g2 = await pg.ev(CLEAR);
    await shot(pg, `after-top-${size[0]}`);
    T(`C6 ${tag} set 2 ticked at 8, the top of 5–8, no answer: the coach says the reserve decides adding weight, and holds`, t2.ok && !!c2 && c2.why === 'Log reps left for that set and LOOP can tell if it’s time to add weight. Until then, stay inside 5–8.' && /coach-hold/.test(c2.cls), c2);
    T(`C7 ${tag} again, the set worked on next sits above the rest card`, !!g2 && g2.gap >= 0, g2);

    /* 4. "3" on the rest card: answered, the coach moves */
    const t3 = await pg.tap(CHIP('3')); await sleep(600);
    const c3 = await pg.ev(COACH);
    await shot(pg, `answered-${size[0]}`);
    T(`C8 ${tag} “3” tapped: the coach reads it and adds weight for set 3`, t3.ok && !!c3 && /coach-increase/.test(c3.cls) && /3 reps in reserve/.test(c3.why || ''), c3);
    T(`C9 ${tag} the workout fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));

    /* 5. Exercise Detail: Bench's line under its reason, none for Row; a light day says nothing */
    await pg.ev(`(async () => { try{ closeLogSheet(); }catch(e){} await clearActiveDraft(); return true; })()`); await sleep(600);
    await pg.ev(`(() => { openExDetail('Bench Press'); return true; })()`); await sleep(900);
    const exd = await pg.ev(`(() => { const p = document.querySelector('#exDetailOverlay .exd-effort'); if(p) p.scrollIntoView({ block: 'center' }); const r = p && p.getBoundingClientRect();
      return { text: p ? p.textContent : null, why: (document.querySelector('#exDetailOverlay .exd-why') || {}).textContent || null, inView: !!r && r.top >= 0 && r.bottom <= window.innerHeight, sideways: document.documentElement.scrollWidth - window.innerWidth }; })()`);
    await sleep(300); await shot(pg, `exd-effort-${size[0]}`);
    T(`C10 ${tag} Exercise Detail, Bench Press: under D49's reason, the same line`, !!exd && exd.text === 'Reps left weren’t logged last time, so LOOP can’t tell if 190 lb is ready to go up. Answer “Reps left?” after your sets.' && exd.inView && exd.sideways <= 1, exd);
    await pg.ev(`(() => { closeExDetail(); openExDetail('Barbell Row'); return true; })()`); await sleep(900);
    const row = await pg.ev(`!!document.querySelector('#exDetailOverlay .exd-effort')`);
    T(`C11 ${tag} Exercise Detail, Barbell Row (logged 2 in reserve): no line`, row === false, row);
    await pg.ev(`(() => { closeExDetail(); lightSessionDay = localDateStr(); try{ invalidateProgramCache(); }catch(e){} openExDetail('Bench Press'); return true; })()`); await sleep(900);
    const light = await pg.ev(`!!document.querySelector('#exDetailOverlay .exd-effort')`);
    T(`C12 ${tag} on a light day, nothing: a lighter day is not where weight goes up`, light === false, light);
  } finally { await b.close(); }
}

(async () => {
  const srv = await serve(APP);
  console.log('LOOP D189 coaching rig — app ' + APP + (RM ? ' — Reduce Motion' : '') + ' — sizes ' + SIZES.map(s => s.join('x')).join(' '));
  try{ for(const size of SIZES){ try{ await run(srv, size); }catch(e){ T(size.join('x') + ' threw ' + (e && e.message), false); } } }
  finally { srv.close(); }
  console.log(`\n  passed ${pass} | failed ${fail}`);
  if(JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ app: APP, rm: RM, sizes: SIZES, pass, fail, results }, null, 1));
  process.exit(fail);
})().catch(e => { console.error(e); process.exit(99); });
