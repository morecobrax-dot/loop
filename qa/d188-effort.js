'use strict';
/* LOOP D188 — Effort logging made effortless, in real windows (Edge over CDP). An athlete starts today's Upper workout
   and ticks Bench Press set 1 with a real tap: the rest card that tick starts carries one row, "Reps left?" and the six
   values the set's own picker writes (0 · 1 · 2 · 3 · 4 · 5+), every value a full touch target that no dock or card
   covers, and the set being worked on next stays clear of the card. One tap on 2 is set 1's RIR — the set says "RIR 2"
   and the coach above the sets speaks from that reserve before set 2. Tapping 2 again clears it; tapping 2 once more
   keeps it. Sets 2 and 3 are ticked and left unanswered: set 2's card asks, set 3's asks, and after those two blanks the
   next exercise's first set is not asked (its "Add RIR" is still on the set). Nothing in the workout says "How'd it
   feel?". Finished through LOOP's own sheet, the stored Bench row carries 2, blank, blank. Checked at every size: no
   sideways scroll, every screenshot written to --shots.

   node qa/d188-effort.js [--app DIR] [--sizes 390|all|WxH,...] [--reduce-motion] [--headed] [--shots DIR] [--json FILE]

   Point --app at a 10.111 checkout to see what it showed instead ("How'd it feel?" chips on the rest card, which no
   coaching rule reads; its checks fail from E1). Chromium only: WebKit is not driven here. */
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
const HIST = () => [21, 14, 7].map((ago, i) => ({ id: String(1700000000300 + i), title: 'Upper', category: 'upper', date: iso(Date.now() - ago * DAY), notes: '',
  exercises: [L('Bench Press', 3, 185 + 5 * i, 8, 2, { sets: 3, reps: '6–10' }), L('Barbell Row', 3, 155, 10, 2, { sets: 3, reps: '8–12' })] }));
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
/* the first set not yet done on the exercise you are on: its tick, tapped for real */
const NEXT_TICK = `(() => { const r = ${CUR}; const s = r && [...r.querySelectorAll('.set-row')].find(x => !x.classList.contains('completed')); if(s) s.scrollIntoView({ block: 'center' }); return s && s.querySelector('.set-complete-btn'); })()`;
const CHIP = v => `(() => [...document.querySelectorAll('#logOverlay .ws-current .rest-panel .ef-row .ef-chip')].find(b => b.textContent.trim() === ${JSON.stringify(v)}))()`;
/* the row on the rest card: what it says, and whether each value is a whole touch target nothing covers */
const ROW = `(() => { const r = document.querySelector('#logOverlay .ws-current .rest-panel .ef-row'); if(!r) return null;
  const rb = r.getBoundingClientRect();
  const chips = [...r.querySelectorAll('.ef-chip')].map(b => { const q = b.getBoundingClientRect(); const x = q.left + q.width / 2, y = q.top + q.height / 2;
    const hit = document.elementFromPoint(x, y); return { v: b.textContent.trim(), w: Math.round(q.width), h: Math.round(q.height), on: b.classList.contains('on'), free: !!hit && (hit === b || b.contains(hit)), inView: q.top >= 0 && q.bottom <= window.innerHeight }; });
  return { text: r.innerText.replace(/\\s+/g, ' ').trim(), label: r.getAttribute('aria-label'), chips, top: Math.round(rb.top), bottom: Math.round(rb.bottom), vh: window.innerHeight }; })()`;
/* the set you are on next: its weight field is not under the rest card */
const NEXT_CLEAR = `(() => { const r = ${CUR}; const s = r && [...r.querySelectorAll('.set-row')].find(x => !x.classList.contains('completed')); if(!s) return null;
  const i = s.querySelector('.set-weight-in') || s.querySelector('.set-reps-in'); const q = i.getBoundingClientRect(); const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
  return { free: !!hit && (hit === i || i.contains(hit) || s.contains(hit)), top: Math.round(q.top), bottom: Math.round(q.bottom) }; })()`;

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
    const name = await pg.ev(`((${CUR} || {}).querySelector ? (${CUR}).querySelector('.ex-name-in').value : null)`);

    /* 1. set 1 ticked for real: the rest card asks */
    const t1 = await pg.tap(NEXT_TICK); await sleep(700);
    const r1 = await pg.ev(ROW);
    const clear1 = await pg.ev(NEXT_CLEAR);
    await shot(pg, `rest-effort-${size[0]}`);
    T(`E1 ${tag} ${name} set 1 ticked: the rest card asks “Reps left?” with the six values, none chosen`, t1.ok && !!r1 && /^Reps left\? 0 1 2 3 4 5\+$/.test(r1.text) && r1.label === 'Reps left after set 1' && r1.chips.every(c => !c.on), r1);
    T(`E2 ${tag} every value is a whole touch target (44 px tall, 36+ wide), on screen, nothing covering it`, !!r1 && r1.chips.length === 6 && r1.chips.every(c => c.h >= 44 && c.w >= 36 && c.free && c.inView), r1 && r1.chips);
    T(`E3 ${tag} the set worked on next stays clear of the card`, !!clear1 && clear1.free, clear1);
    T(`E4 ${tag} nothing in the workout asks “How’d it feel?”`, (await pg.ev(`!/How.d it feel/i.test(document.getElementById('logOverlay').innerText)`)) === true);

    /* 2. one tap on 2: set 1's RIR, and the coach speaks from it */
    const coach0 = await pg.ev(`((${CUR}).querySelector('.recommend-wrap') || {}).innerText || ''`);
    const t2 = await pg.tap(CHIP('2')); await sleep(500);
    const st = await pg.ev(`(() => { const s = (${CUR}).querySelectorAll('.set-row')[0]; return { rir: s.querySelector('.set-rir-in').value, meta: s.querySelector('.set-meta-rir').innerText }; })()`);
    const r2 = await pg.ev(ROW);
    const coach1 = await pg.ev(`((${CUR}).querySelector('.recommend-wrap') || {}).innerText || ''`);
    await shot(pg, `rest-effort-answered-${size[0]}`);
    T(`E5 ${tag} one tap on 2 is set 1’s RIR: the set says “RIR 2”, the card shows 2 chosen`, t2.ok && st.rir === '2' && /RIR 2/.test(st.meta) && !!r2 && r2.chips.filter(c => c.on).map(c => c.v).join() === '2', { st, r2: r2 && r2.chips.filter(c => c.on) });
    T(`E6 ${tag} the coach speaks from it before set 2 (“in reserve”)`, coach0 !== coach1 && /in reserve/i.test(coach1), { coach0: coach0.slice(0, 160), coach1: coach1.slice(0, 160) });
    await pg.tap(CHIP('2')); await sleep(350);
    const cleared = await pg.ev(`(${CUR}).querySelectorAll('.set-row')[0].querySelector('.set-rir-in').value`);
    await pg.tap(CHIP('2')); await sleep(350);
    const again = await pg.ev(`(${CUR}).querySelectorAll('.set-row')[0].querySelector('.set-rir-in').value`);
    T(`E7 ${tag} 2 tapped again clears it, and once more sets it`, cleared === '' && again === '2', { cleared, again });
    T(`E8 ${tag} the workout fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));

    /* 3. two prompts left blank, then LOOP stops asking for this workout */
    await pg.tap(NEXT_TICK); await sleep(600);
    const a2 = await pg.ev(ROW);
    await pg.tap(NEXT_TICK); await sleep(600);
    const a3 = await pg.ev(ROW);
    await pg.ev(`(() => { try{ skipRest(document.querySelector('#logOverlay .ex-log-row.ws-current .rest-skip-btn')); }catch(e){} goToWorkoutStep(1); return true; })()`); await sleep(700);
    const name2 = await pg.ev(`(${CUR}).querySelector('.ex-name-in').value`);
    await pg.tap(NEXT_TICK); await sleep(700);
    const a4 = await pg.ev(ROW);
    const addRir = await pg.ev(`(() => { const s = (${CUR}).querySelector('.set-row.completed .set-meta-rir'); return s ? getComputedStyle(s, '::before').content : null; })()`);
    await shot(pg, `rest-quiet-${size[0]}`);
    T(`E9 ${tag} sets 2 and 3 ticked and left blank: each card asks once (one row, its own set)`, !!a2 && a2.label === 'Reps left after set 2' && !!a3 && a3.label === 'Reps left after set 3'
      && (await pg.ev(`document.querySelectorAll('#logOverlay .ef-row').length`)) <= 1, { a2: a2 && a2.label, a3: a3 && a3.label });
    T(`E10 ${tag} after those two blanks, ${name2} set 1 is not asked — its “Add RIR” is still on the set`, a4 === null && /Add RIR/.test(String(addRir)), { a4, addRir });

    /* 4. finished through LOOP's own sheet: what was answered is saved, a blank is saved blank */
    await pg.ev(`(() => { goToWorkoutStep(STEP_FINISH); return true; })()`); await sleep(500);
    const fin = await pg.tap('#logOverlay .ws-nav-fwd.is-finish');
    await sleep(2200);
    const saved = await pg.ev(`JSON.parse(localStorage.getItem('loop_workoutLog')).slice(-1)[0]`);
    const bench = saved && saved.exercises.find(e => e.name === name);
    T(`E11 ${tag} finished: the stored ${name} row carries 2, blank, blank`, fin.ok && !!bench && JSON.stringify(bench.sets.map(s => s.rir)) === JSON.stringify(['2', '', '']), bench && bench.sets.map(s => s.rir));
    T(`E12 ${tag} the summary fits the screen`, (await pg.ev(SIDEWAYS)) <= 1, await pg.ev(SIDEWAYS));
  } finally { await b.close(); }
}

(async () => {
  const srv = await serve(APP);
  console.log('LOOP D188 effort rig — app ' + APP + (RM ? ' — Reduce Motion' : '') + ' — sizes ' + SIZES.map(s => s.join('x')).join(' '));
  try{ for(const size of SIZES){ try{ await run(srv, size); }catch(e){ T(size.join('x') + ' threw ' + (e && e.message), false); } } }
  finally { srv.close(); }
  console.log(`\n  passed ${pass} | failed ${fail}`);
  if(JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ app: APP, rm: RM, sizes: SIZES, pass, fail, results }, null, 1));
  process.exit(fail);
})().catch(e => { console.error(e); process.exit(99); });
