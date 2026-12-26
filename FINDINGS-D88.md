# D88 — findings carried forward

Everything below was found during the D88 stabilization audit of LOOP 8.9,
reproduced, and then **deliberately not fixed in 9.0**. Each one is either a
product decision, a change to semantics D88 was told to protect, or a refactor
whose blast radius is wider than a stabilization pass should be.

Anything D88 *did* fix is in the 9.0 commit and held by Contract 189; it is not
repeated here.

Confidence is stated the way the audit stated it: **PROVEN** means the exact
inputs and the wrong output were both produced; **HIGH** means the code path is
certain but the end-to-end trigger was reasoned rather than executed.

---

## E1 — Program weeks are numbered from two different anchors · P1 · **CLOSED in D89 (LOOP 9.1)**

> **Closed.** One origin (`programWeekMonday`), two named quantities:
> `programCalendarWeek` for WHERE a date sits in the layout, and
> `getCurrentProgramWeek` for HOW FAR the athlete has got. Identical whenever
> nothing has been banked by a pause. The fulfilment matcher, the progress
> ratio, the planned-slot set and the end date all count from that one origin
> now. See TRAINER-CONTRACT.md §111 and Contract 190. The original analysis is
> kept below because it is what the fix was measured against.


`getCurrentProgramWeek` (`index.html`, "week counted from the START DATE")
counts weeks from the program's start date. `programDateFor` /
`programPlannedSlots` lay the slot grid out from the **Monday of** that start
date. `assignWorkoutsToPlannedSlots` then compares one against the other
(`weekOf(w.date) === slot.week`), and `getProgramProgress` puts both on the same
card: `completedSessions` from the Monday-anchored grid, `plannedSessions` from
the start-anchored count.

For a program started on a Monday the two agree. For any other start day they do
not.

**Reproducer A.** Build a program with *Start today* on a Wednesday
(start `2026-03-04`, 8 weeks, Mon/Wed/Fri). Train the three week-1 sessions and
the following Monday. The program card renders **"4 of 3 planned sessions
logged"**. The identical program started on a Monday reads "4 of 6".

**Reproducer B.** Same program. The Monday session is trained one day late on
Tuesday — inside `PLAN_SHIFT_DAYS = 2`. The planned session is reported
unfulfilled and the training counted as *additional*, purely because of the
start weekday. `programEndDate` is also two days past the last planned slot.

**Why it was not fixed here.** Choosing an anchor changes what "week 2" means
for programs athletes are training right now, and D88 was told Program history
semantics are a protected baseline. Adherence, the progress card and the block
layer all read these numbers. This needs a decision about which anchor is
canonical and, if it is the Monday grid, a migration story for in-flight
programs — a phase of its own, not a stabilization fix.

---

## E2 — Every program mutation reports success before its write can land · P1 · **CLOSED in D89 (LOOP 9.1)**

> **Closed.** `commitProgramChange` snapshots the store, applies the change,
> AWAITS the write, and restores the snapshot whole if the store refused it. All
> eight mutators are async and every caller — app and suites — awaits them. See
> TRAINER-CONTRACT.md §111 and Contract 190. Original analysis below.


`createProgram`, `updateProgram`, `setActiveProgram`, `pauseProgram`,
`resumeProgram`, `completeProgram`, the draft save/clear pair and the block
rebuild are all **synchronous** functions that call an **async**
`persistPrograms()` without awaiting it, then `return { ok:true, … }` in the
same tick. The returned `ok` is structurally incapable of describing the write.

**Symptom.** Finish the program builder on a device whose store refuses the
write: the builder reports success, switches you onto the new program, and Today
starts prescribing from it. On the next launch the program does not exist and
Today silently reverts to the plan schedule. The same applies to pausing,
completing and deleting.

**Why it was not fixed here.** The honest fix makes all eight mutators async and
updates every caller, including the builder's step machine and the block-action
sheet. That is a signature change across the program layer. D88 fixed the same
class of bug where it was one line (`persistLog`, `deleteLog`, `backupAllData`);
this one is a refactor.

---

## E3 — The service worker is network-first with no timeout · P1 · HIGH · **CLOSED in D92 (LOOP 9.4)**

> **Closed, and it was worse than recorded here.** Real lie-fi stalls every
> host, not only LOOP's. The web fonts were `@import`ed inside LOOP's own
> stylesheet, so the page waited on fonts.googleapis.com before it painted or
> ran a line of script: with the shell served from cache on time, LOOP still sat
> at `readyState: 'loading'` for as long as that host stayed silent.
>
> The app shell is still network-first — a good connection still delivers a
> fresh deploy — but with a **2.5-second deadline over the whole body** (`fetch`
> resolves at headers, and the shell is 2.7 MB, 732 KB gzipped). Measured on
> the real worker path, the shell arrives whole in 1.5 s at 4 Mbps and 2.0 s at
> 3 Mbps, so a connection an athlete would call working beats the deadline.
> Past it, the copy this version keeps opens, and a network copy that arrives
> whole later refreshes it. Only a complete 2xx is ever kept: 9.3 kept a single
> 503 as its offline copy and then opened offline as "failure 503". Every other
> same-origin file comes from this version's cache first. The fonts load beside
> the app and switch themselves on when they arrive. On 9.3 a stalled
> connection never opened LOOP within 20 s; 9.4 opens it at the deadline with
> every host stalled. See TRAINER-CONTRACT.md §114 and Contract 193. Original
> analysis below.


`sw.js` answers every same-origin GET, including the navigation for
`index.html`, with a bare `fetch(req)`. There is no `AbortController`, no race
against `caches.match`, and no navigation preload. The cache is consulted only
once `fetch` **rejects**.

On a dead network `fetch` rejects immediately and this is fine. On *lie-fi* — a
connected-but-useless signal, which is exactly what the file header names as its
reason to exist — `fetch` does not reject; it hangs until the browser's own
timeout. The launch overlay's 6-second failsafe then lifts onto an app that has
not received its HTML.

**Why it was not fixed here.** Cache-first-then-revalidate, or a ~2s race, fixes
it — but both change the update story, which is the reason network-first was
chosen. That is a deliberate trade to make with the owner, not to flip during a
stabilization pass. D88 fixed the two SW defects that had no trade-off: a failed
install no longer activates, and the app-shell fallback no longer answers
non-navigation requests.

---

## E4 — There is no service-worker update detection at all · P2 · PROVEN · **CLOSED in D92 (LOOP 9.4)**

> **Closed.** Reproduced on 9.3 first: a deploy while LOOP was open installed,
> skipped waiting, claimed the running page and deleted its cache, and nothing
> told the athlete — the page stayed on the old build until a relaunch. Now a
> new version installs and WAITS. The page learns of it from the lifecycle
> itself (`registration.waiting` and `.installing`, `updatefound` then
> `installed`, and `registration.update()` on a return to the foreground at
> most every 15 minutes and hourly while open) and shows "LOOP update ready" as
> a row of the tab bar — never on a first install, never over a sheet, so never
> over a workout. Update is the athlete's tap: the waiting worker is told to
> take over and the page reloads exactly once, on `controllerchange`, with the
> workout draft written first. A waiting worker that is already this page's own
> build is adopted quietly. See TRAINER-CONTRACT.md §114 and Contract 193.
> Original analysis below.


The entire page-side service-worker code is a `register('sw.js')` call. Count of
`registration.waiting`, `registration.installing`, `updatefound`,
`controllerchange`, `serviceWorker.controller`, `getRegistration` and `.update()`
across `index.html`: **zero**.

With `skipWaiting()` on install and `clients.claim()` on activate, a version
deployed while the app is open activates and claims the running page, but the
page keeps executing the **old** `index.html` until the user fully closes and
relaunches. On an installed iOS PWA that can be days. The What's New dot is baked
into that same old HTML, so it stays silent for the same period.

The upside, and the reason this is P2 rather than P1: there is correspondingly
no reload loop, because there is no reload.

---

## E5 — Date-dependent caches are not keyed by day and never roll over · P2 · HIGH · **CLOSED in D93 (LOOP 9.5)**

> **Closed, and there were ten caches, not five.** Reproduced on 9.4 in eight
> zones with LOOP left open from Sunday 23:58 to Monday 00:02 and nothing
> written: 8 of 11 day-sensitive readings were still Sunday's. Beyond the five
> named below, Muscle Mastery (summed from exercise points that include
> capability confidence), the shadow trainer, the swap ranking, the cardio XP
> streak — and the plan-fulfilment memo, which this entry wrongly lists as
> already keyed by today: an unended pause runs to today, so a paused program's
> slots moved every midnight under a key that never did. Every one now keeps the
> local civil day it was worked out on and checks it at each read
> (`currentDayKey`, or `trainerDayKey` where the engine reads the backtest-aware
> clock), so a new day, a moved clock or a new timezone simply misses. And LOOP
> notices the day itself: on returning to the foreground, and at the next local
> midnight while it stays on screen, it redraws the tabs — never an open sheet.
> Same-day renders are unchanged. See TRAINER-CONTRACT.md §115 and Contract 194.
> Original analysis below.


`_programProgressCache` and the plan-fulfilment cache deliberately put `today`
in their key. Five siblings that are just as date-dependent do not:
`_consistencyCache`, `_recoveryCache`, `_capabilityCache`, `_contextCache` and
`_cardioCache`. The mastery caches inherit it through `getExerciseCapability`.
There is no midnight, rollover or resume handler anywhere — the only
`visibilitychange` listeners flush the draft and the cardio watcher.

**Symptom.** Leave LOOP open (the normal state for an installed PWA) from Sunday
23:50 to Monday 00:10 and open Progress. `computeWeeklyVolume` is uncached and
rolls over to the new week; `computeConsistencyData` still returns Sunday's
`thisMonday`. Two panels on the same tab disagree, and today's square still reads
as `future`. Same shape for "last trained N days ago".

Nothing is persisted — every value is derived — so this reads to the athlete as
"it didn't update".

---

## E6 — `computePRs` latches a loaded lift to bodyweight, permanently · P2 · **CLOSED in D91 (LOOP 9.3)**

> **Closed, and it was wider than recorded here.** LOOP answered "is this lift
> loaded or bodyweight?" in four places, each its own way: `computePRs` (the
> first stored SET, blank ⇒ bodyweight), `computeExercisePREvents` and
> `computeXPTimeline` (the earliest session's box), `renderExDetail` (the
> latest session's). The root cause is a sentinel collision: `saveLog` writes
> `'BW'` for a bodyweight row and `''` for a blank loaded row, and both parse
> to `NaN`.
>
> One rule now, `deriveExercisePRMode`, computed once per log for every lift
> (`prModesByLift`) and read by all four through `prModeOf`. A lift is what its
> EARLIEST DECLARING session said — the rule the event and XP engines already
> used — where a tick (or `'BW'`) declares bodyweight, a load above zero on an
> unticked row declares loaded, and blank, zero or unreadable weights declare
> nothing. With no declaration anywhere: the registry's bodyweight flag, then
> zeros keep a lift loaded as they always did, then UNKNOWN, with no PR invented.
>
> Measured against 9.2 on 400 generated histories in which every lift's first
> session declares its kind: records, the timeline, Mastery's record count, XP
> and levels are byte-identical. Every change elsewhere traces to 9.2 taking a
> lift's kind from a session that declared nothing, or from storage order
> between same-day sessions. `computePRs` named a different record from the
> event engine in 860 of 2,000 lifts on 9.2 — ties credited by storage order
> among them — and in 0 now. See TRAINER-CONTRACT.md §113 and Contract 192.
> What D91 found and deliberately left is E11–E16 below. Original analysis below.


```js
const isBW = ex.bodyweight || isNaN(w);
if(!map[key]){ map[key] = { …, isBW, … }; return; }
if(map[key].isBW !== isBW) return;
```

`isNaN(w)` is used to **reclassify** rather than to reject. The logger stores a
set when *either* field is filled, so a set with reps and a blank weight is real
data. If that is the earliest set seen for a loaded lift, the map is seeded
`isBW: true` and every weighted set afterwards is discarded forever.

**Reproducer.** Log Bench Press (bodyweight unchecked) with set 1 = reps 10,
weight blank; set 2 = 135×8. Then 145×8 and 155×6 in later sessions.
`computePRs` returns `{isBW:true, weight:null, reps:10}`; the control returns
`{isBW:false, weight:155}`. `computeExercisePREvents` — the *other* PR engine —
reads `ex.bodyweight` directly and disagrees permanently.

**Why it was not fixed here.** The PR definition is a protected baseline, and
the correct repair is a judgement about what a blank weight *means* (a
bodyweight set? an unrecorded load? a typo?), which changes which PRs exist.
Blast radius today is narrow — the only caller is
`buildProgressionRecommendation`, so the visible effect is a coach line that
never appears rather than a wrong number — but the return value is objectively
wrong and a second consumer would inherit it.

---

## E7 — Four sites still divide milliseconds by 86400000 · P3 · PROVEN · **CLOSED in D93 (LOOP 9.5)**

> **Closed, and there were nine.** All four below, plus the XP history's
> TODAY / YESTERDAY label, the weekly volume comparison's day of the week, the
> cardio streak's week gap (whole only because rounding absorbed the spans its
> UTC week keys made), and two that no athlete reaches — the Recent PR card and
> the plan-phase carousel, whose renderers are never called. Reproduced wrong on
> 9.4 at both clock changes in every DST zone of the matrix, Lord Howe's
> 30-minute ones included. Every calendar count now goes through
> `daysBetweenDates`, which counts civil date boundaries (`civilDayNumber`)
> instead of rounding elapsed time; cardio weeks are local civil Mondays, proven
> to keep every session in the same week and every streak identical. Recovery's
> decay stays elapsed time on purpose, as this entry judged. The symptom quoted
> below happens only across a clock change (the span must contain one), not all
> winter. See TRAINER-CONTRACT.md §115 and Contract 194. Original analysis below.


`daysBetweenDates` is the corrected helper — both ends at local midnight,
`Math.round`. These four take a time-of-day-bearing `now` and `Math.floor`:

| site | what it feeds |
|---|---|
| Train card `daysAgo` | "Last done Nd ago" |
| `computeExerciseCapability.daysSinceLast` | the `stale` capability state |
| `_contextCache` per-muscle `lastTrained` | muscle freshness |
| `progressCoverage.weeksTracked` | how long Progress says it has tracked |

In America/New_York: a session done 3 days ago reads **"Last done 4d ago"** to
anyone opening the app after 23:00 between November and March, and a two-day-old
session reads "yesterday" just after midnight between March and November.
`daysSinceLast` crosses `CAPABILITY_CONFIG.staleDays` a day early or late by the
same mechanism.

The recovery decay site has the same one-hour skew but is unfloored and feeds an
exponential, so it stays below display precision — not a defect.

---

## E8 — Import accepts an older schema and never migrates it · P2 · PROVEN by inspection · **CLOSED in D94 (LOOP 9.6)**

> **Closed, and it was wider.** Reproduced on 9.5 by running it, not only by
> reading: schema 0, a missing `schemaVersion`, `null`, `"1"`, `"NaN"`, -1,
> 0.5 and `true` were all imported as current, with "Import complete". Beside
> it on the same build: a write the store refused was ignored, so a full phone
> took part of a backup and LOOP said "Import complete"; a failed import's undo
> left behind keys the import had created while saying nothing was lost; values
> were written without checking their type; and workouts whose id was
> `__proto__` or `constructor` were dropped by the merge. No LOOP ever wrote
> a backup older than schema 1, so there was no migration to add and none was
> invented: the file's own version now decides the path, a missing or
> unrecognised one is refused, a pure migration chain stands ready (empty) for
> the first real step, and the import is all or nothing — a verified safety
> copy, every write checked and read back, and an undo judged by reading the
> store. See TRAINER-CONTRACT.md §116 and Contract 195. Original analysis below.

`importAllData` handles `payload.schemaVersion > DATA_SCHEMA_VERSION` and
returns. An *older* schema is written straight into storage; the reload then runs
`runMigrations`, which reads `SCHEMA_KEY` — already current on this device, and
deliberately excluded from the gap-fill loop. Migrations never run on the
imported data.

Entirely latent while `DATA_SCHEMA_VERSION === 1` and `MIGRATIONS` is empty. It
arms itself the moment the first migration is added, which is exactly when
nobody will be looking at the importer.

---

## E9 — Supabase policy notes · P2 · **CLOSED in D95 (production migration 0005, applied 2026-09-20)**

> **Closed: the database itself now says no.** The owner applied
> `supabase/migrations/0005_e9_security_closure.sql` as committed on 2026-09-20,
> and it was verified live the same day. From outside, with nothing but the
> publishable key: `invite_code_misses` answers 401 `42501` where it answered
> 404 `PGRST205` before, so the migration is live and PostgREST has re-read the
> schema; all nine tables and all twenty functions the client calls still answer
> an anonymous caller `42501`. From inside, the four catalog queries returned
> the marker `csprng-v1`, `profiles_select` as `(user_id = auth.uid())`, exactly
> five tables holding anything for `authenticated` (profiles SELECT;
> social_stats and social_weekly INSERT,SELECT,UPDATE; friend_requests and
> friendships DELETE,SELECT — no TRUNCATE, REFERENCES or TRIGGER anywhere), and
> `loop_request_between`, `loop_touch_updated_at` and `loop_profiles_guard` all
> non-executable. Those four answers were checked against the committed
> migration statement by statement, and reproduced exactly on a real PostgreSQL
> carrying the same chain; the pre-0005 chain produces different answers (the
> wide policy, and TRUNCATE still held), so they are distinctive of 0005.
> Behaviour behind the door — every attack run as the athlete who would make it
> — is proven by `supabase/tests/e9-security.js` (168 checks: invite-code
> capability 17, privileges 41, codes 22, oracles 16, definer safety 10, invite
> links 15, friendships 11, weekly 10, shared workouts 14, anonymous 10) and by
> LOOP 10.0's own client driven against the same chain (528 checks). No client
> release was needed. **Known limitation:** 0005's new `rate_limited` status is
> unknown to the 10.0 client, which shows its generic "That did not send." A
> signed-in probe was not run against the live project, because that would mean
> creating a production account; the authenticated boundary is evidenced by
> production's own catalog state plus the real-PostgreSQL replica above.
> D95 also found the notes were slightly short: a friend could
> read `invite_code` because `profiles_select` allowed it, `authenticated` also
> held `TRUNCATE` (which bypasses row level security) on four tables, an athlete
> could insert a profile with a chosen `invite_code` (a code-existence oracle),
> and `loop_are_friends` / `loop_request_between` answered for any two UUIDs.
> Contract 198 and `supabase/tests/e9-security.js` hold the result.

All 8 tables have RLS enabled, no policy uses `USING (true)` or
`WITH CHECK (true)` on user data, no `SECURITY DEFINER` function is executable
by `anon`, and all 18 pin `search_path` and gate on `auth.uid()`. The three
policy-less tables are intentionally function-only with grants revoked. Invite
*link* tokens are sound: 244 bits, SHA-256 at rest, expiry and use caps.

Four things worth a later pass, none exploitable as shipped:

1. `profiles_select` grants the whole row, so `invite_code` is readable by any
   friend **and by anyone you have sent a request to**.
2. Migration `0001` revokes from `anon` but not from `authenticated` / `public`,
   leaving Supabase's default `GRANT ALL` latent. Later migrations use the
   correct pattern.
3. 8-character invite codes come from non-CSPRNG `random()` over a **31**-character
   alphabet — about 2^39.6, not the 2^40 the comment claims.
4. `loop_are_friends` and `loop_request_between` are unscoped two-UUID oracles.

These are server-side and owner-applied; a client release cannot change them.

---

## E10 — A pause is banked in days, but the grid is pinned to weekdays · P2 · **CLOSED in D90 (LOOP 9.2), forward only**

> **Closed for pauses recorded from D90 on.** A pause is now a SPAN of civil
> dates on the program record, and a planned opportunity inside one did not
> exist: not due, not missed, not fulfillable, not in any denominator. The grid
> keeps its weekdays and simply runs longer, until the number of opportunities
> the program originally asked for has existed.
>
> **The historical boundary is real and is not papered over.** Before D90 a
> resume nulled `pausedOnDate` and only added to a running `pausedDays` total,
> so for any pause already resumed the start is destroyed, the end was never
> written, and the total cannot be decomposed. Those programs are NOT repaired
> and NOT guessed at — a program with no `pauses` array behaves exactly as it
> did before, including the old end-date rule.
>
> Also fixed while auditing: completing a paused program used to leave
> `pausedOnDate` set for ever and bank none of its days, and three Program
> Detail handlers never awaited the async mutators despite §111 claiming every
> caller did. See TRAINER-CONTRACT.md §112 and Contract 191. Original analysis
> below.


Found while closing E1, and deliberately left alone rather than folded into it.

`pausedDays` is an integer count of days. It is subtracted by the athlete's week
counter and added to the program's end date, and **ignored by the slot grid** —
`programDateFor` has no `pausedDays` term and cannot sensibly have one, because
shifting a weekday-pinned schedule by an arbitrary number of days lands Monday's
session on a Thursday.

So a program paused for two weeks keeps its slots on their original calendar
dates. Those two weeks of opportunities sit in the past, unfulfilled, while the
athlete's counter correctly says they are still in the week they left. Adherence
is charged for sessions that were never trainable.

D89 made both sides of the *matcher* pause-blind, which fixed the separate and
worse defect where the shift window stopped working entirely from the third week
of any paused program. It did not change what a pause means, and the contracted
rule that paused time is not training time is untouched.

Fixing this properly is a schedule-model decision, not a chronology one — either
pauses are banked in whole weeks, or the grid gains a notion of suspended spans.
Both change what a program *is*, which is why it is written down here instead.

---

## E11 — Within a lift's kind, the XP engine and the records count different sessions · P3 · **CLOSED in D96C-1 (LOOP 10.11)**

Found in D91. The event engine — records, the timeline, the summary's New
Records — counts reps from EVERY session of a bodyweight lift, including a
weighted one and a row saved unticked with no weight (the history editor adds
rows that way, with no bodyweight toggle). The XP engine counts only sessions
whose box matches the lift's kind. So such a session can show a record on the
workout summary with no XP line beside it.

Pre-existing: 259 of 2,000 lifts across 400 ordinary generated histories on both
9.2 and 9.3. In histories where 9.2 took a lift's kind from a session that
declared nothing, 342 → 451 on 9.3, because those lifts now have records at all.

**Why it was not fixed in D91.** D91 made the XP engine take the lift's KIND from
the shared rule; which sessions count within it is untouched. Aligning the two
was tried and measured: it moved lifetime XP in 83 of 400 ordinary histories and
levels in 3. XP is Rank's input, which D91 was told not to touch. It needs a
decision on which rule is right — most likely "a session that declares nothing
counts toward the lift's own kind in both" — and then its own phase.

The same phase should give the XP engine's `prTrackers` a null prototype, as D91
gave the PR engines' maps: keyed by what athletes type, a lift named
"constructor" or "__proto__" finds an inherited value there and never earns PR
XP. (On 9.2 `computePRs` dropped those names too; it no longer does.)

**Closed in D96C-1 (LOOP 10.11, §133, Contract 211).** The decision phase D96C-DECISION
settled which rule is right, and D96C-1 implemented it: the lift's canonical PR
mode decides the XP record walk, and the row's own checkbox no longer vetoes a
session. Reproduced first on shipped 10.10 by IDENTITY (date + lift) rather than
by count — CASE A and CASE B each produced 4 records and 4 PR-XP lines with ONE of
them a week apart, which is how equal totals hid this. Over 32 histories the two
streams now agree as SETS, including both real owner backups, which drift by
nothing at all. No level and no rank moved in any history.

The null-prototype half closed with it, and removing the row gate is what made it
urgent rather than tidy: the gate used to return early on the inherited value, so
a lift called "constructor" merely earned nothing; without it the walk reads
`t.bestRepsAtWeight` off `Object` itself and THROWS, taking every XP read in the
app with it. `prTrackers` is `Object.create(null)`.

The same phase fixed the record-validity defect D96C measured beside it: a stored
315 lb × 0 reps became a weight record AND raised the bar every later session was
judged against, so the next real 230 × 5 was reported as an estimated-1RM record.
A loaded candidate now needs a positive finite load and positive finite reps,
through D96A's own boundary, in both walks. Zero is not globally converted to
missing: it stays distinct from blank, `BW` and malformed everywhere else.

## E12 — The Log's PR marks judge each session inside its own box · P3 · **CLOSED in D96C-2 (LOOP 10.12)**

Found in D91. `getSessionPRs` / `wasSessionPR` — the Log calendar's PR dot, a
day's "N new records", the Recent list's chip, the Day Detail callout and the
consistency view's `'pr'` day — compare a session's heaviest weight (most reps if
ticked) only with earlier sessions with the SAME box, and know nothing of
reps-at-weight, 1RM or volume records. For a lift that changes kind (bodyweight
dips, then weighted) they mark sessions the records never call PRs; for a rep PR
at an unchanged load they mark nothing. They never read a blank weight as
bodyweight and do not depend on storage order, so E6 itself does not occur here.

**Why it was not fixed in D91.** Their count feeds `computeWorkoutQuality`
(Session Score) and the D44 consistency view, both protected in D91. Moving them
onto the shared mode and the event engine is a Session Score / D44 decision.

**Closed in D96C-2 (LOOP 10.12, §134, Contract 212).** D96C-DECISION took that
decision: what LOOP labels PR means "this workout created a canonical personal
record", and a separate idea such as "session best" would need different words.
Measured first on shipped 10.11, per WORKOUT rather than per date, over 39
histories: the marker disagreed with the canonical stream on 29 of them. Both
engines now read one derived index of the canonical events, keyed by the workout
that produced each record, built once per change to the log and cleared by the
same `invalidatePRCaches()` every history mutation already reaches.

It was also the fear that kept it open, measured rather than assumed. **Session
Score changed in 0 of 631 workouts** (it has no PR input at all). The legacy day
score changed in 186, every one because the record COUNT it is handed changed;
its weighting is byte-identical. D44's own function is byte-identical, and so are
XP, level, rank, Mastery, PBT and the Friends snapshot in all 39 histories.
**Both real owner backups drift by nothing.**

It is also much faster, because five separate walks of the log became one: on a
two-year history, every workout's marker went 16.4 → 0.20 ms and a warm D44 pass
7.77 → 1.67 ms.

## E13 — Case variants of one name are counted twice by `computeAllPREvents` · P3 · **CLOSED in D96B (LOOP 10.6)**

Found by the D91 mapping. Every PR engine groups by the trimmed, lower-cased
name, but `getAllLoggedExerciseNames` lists raw spellings. So "Bench Press" and
"bench press" both call `computeExercisePREvents`, and each returns the SAME
events: counts double on the Records card, All records, Volume's Records cell and
Mastery's record count, and the lift appears twice among Personal Best Timeline
candidates. Separately, one canonical exercise spelled two ways in LOOP's own
plans ("Barbell Bench Press" / "Bench Press") splits PR history — that one is
contracted (Contract 172, §95: records are read by the name logged).

**Why it was not fixed in D91.** De-duplicating changes Mastery scoring, which
D91 was told not to touch, and the name-versus-identity question is the
exercise-identity phase D91 was told not to open.

**Closed in D96B (LOOP 10.6, Contract 206, §127).** Reproduced on 10.5 with three
real records logged as "Bench Press", "bench press" and " Bench Press ":
`computeAllPREvents` returned **9**, the Personal Best Timeline offered the lift
**three times**, Mastery counted **9** records, and the History and All-records
dropdowns listed it three times — while Profile, which groups by key, said 3.

The defect was one function. `getAllLoggedExerciseNames` returned a Set of RAW
spellings, and every caller then invoked an engine that already grouped by
`name.trim().toLowerCase()`. It now returns one entry per key: `loggedExerciseKey`
is exactly the engines' expression and deliberately NOT `normalizeExerciseName`,
which also strips punctuation and would have merged "Row (machine)" with "Row
machine". No aliases, no registry ids, no fuzzy matching. "Bench Press" and
"Barbell Bench Press" stay two exercises (Contract 172, §95). The spelling shown is
one the athlete really logged: no stray space, then the most-used, then
code-point order — deterministic and independent of storage order.

`computeAllPREvents` and `computePBTCandidates` are hash-pinned and were NOT edited:
only their input changed. Read-time only; nothing stored was renamed, merged or
migrated. Ordinary histories are byte-identical; XP, level, rank and Profile
Records do not move. Mastery points for an athlete who had duplicate spellings
readjust DOWN to the records they really set, which is expected and not
grandfathered.

**Found while closing it, and NOT fixed here — see E17.**

## E14 — "1e999" or "Infinity" typed as a weight is read as an infinite load outside the PR engines · P3 · **CLOSED in D96A (LOOP 10.5)**

The weight field is text, and `parseFloat` turns both into `Infinity`. On 9.2 that
produced "Weight PR: Infinity lb", +15 XP, an "Infinity lb" timeline hero and a
broken Exercise Detail chart; D91 made every PR engine, the timeline and
Exercise Detail refuse it. The Training Load card still reads it through weekly
volume and prints "+Infinity% vs the first half of this window", and other
volume and trainer code reads the same value.

**Why it was not fixed in D91.** The root repair is validating the field when a
set is saved — a logging change, not a PR one.

**Closed in D96A (LOOP 10.5, Contract 205, §126).** Measured on 10.4 first: one
"1e999" set between two ordinary ones gave session volume Infinity; capability
`bestWeight`, `bestSet` ("Infinity lb × 5"), `estimated1RM`, `recentBestWeight`,
`recentBest1RM` and `typicalWeight` all Infinity; and D49 telling the athlete to
"aim for 9 reps at Infinity lb". The same defect wearing the other field —
`"225 lb × 1e999"` — was found during the phase and closed with it.

One rule, in one place, beside D91's `loadEvidenceOf` and agreeing with it by
construction: `normalizePerformedWeight` at the WRITE boundary (`saveLog`,
`saveWorkoutEdits`, and `importSafeWorkouts` at the import boundary) and
`performedLoad` / `performedReps` at the READ boundary (14 call sites: session
volume, the weekly volume series, the month summary, `estimate1RM`,
`computeExerciseCapability` ×3, `summarizeCapabilitySession`,
`exerciseSessionHistory`, `detectPlateau`, `resolveTrainerNumbers`,
`actualPerformance`, `perfSessionObservation`, `computeMuscleRecovery`,
`setLoadFactor`). A malformed value is the absence it always was — never zero,
never bodyweight — and the valid sets beside it are still ordinary evidence.

**No history was rewritten.** Existing records keep whatever they hold; the
derivations simply refuse to read them as loads. Legitimate histories are
byte-identical to 10.4 across XP, level, rank, PRs, PR events, PR modes,
Mastery, Session Score, volume, capability, 1RM trend, history, progression and
recovery — verified over six clean fixtures. `"abc"` and `"NaN"` were already
rejected by the old `!isNaN` guards, so only genuinely non-finite values moved.

## E15 — Two value details still differ between PR surfaces · P4 · **(a) CLOSED in D96C-3 (LOOP 10.15)** · **(b) CLOSED in D96A (LOOP 10.5)**

Found by the D91 mapping; D91 changed WHICH kind applies, not these values.
(a) Every PR engine reads only the FIRST row of a name in a workout, so a lift
typed twice in one workout never counts its second row toward a record. On 9.2
`computePRs` alone read both and could name a record the rest ignored; D91
aligned it for agreement. Whether a mid-exercise split can produce this in the
UI was not reproduced. (b) Exercise Detail's "Best ever" counts a heaviest set
logged with no reps, carrying the reps shown from another set; the event engine
needs reps beside a load before it is a record.

**Why it was not fixed in D91.** Both change what a session's best IS — PR
definitions D91 was told not to recalibrate.

**(b) closed in D96A (LOOP 10.5, Contract 205, §126).** Reproduced through the
real renderer on 10.4: sets `[315 lb × (blank), 225 lb × 5]` printed
**"315 lb × 0"**, and in the other order **"315 lb × 5"** — the 5 borrowed from
the 225 lb set by `best.r = r || best.r`. A loaded candidate now needs a finite
load AND finite positive reps ON THE SAME SET, and the winning pair is written
together. **WHICH set wins is unchanged** — heaviest, then most reps at that
weight — so no real record moved; `haveBest` separates "nothing valid" from a
genuine zero, so an unknown is an em dash rather than "0 lb × 0". The bodyweight
branch is D91's and is untouched.

**(a) remains OPEN.** Every PR engine still reads only the first row of a name
in a workout. It is a PR definition, not a validity defect, and changing it
moves what a session's best IS.

**(a) closed in D96C-3 (LOOP 10.15, Contract 215, §137).** D96C-DECISION chose
model C: every row of one logical lift inside ONE workout is one performance.
Reproduced first on shipped 10.14: 135 × 8 in row 1 and 175 × 5 in row 2
recorded a *volume* PR off row 1 (5 XP) and never the 175 (a weight record,
15 XP); `computePRs` and Exercise Detail's Best ever kept the old 150; D49 said
"only one set logged"; a row with no sets hid a real 160 × 5 after it entirely;
and the SAME six sets split into rows differently moved up to 30 derived truths,
lifetime XP among them. The mapping found the opposite defect too: the 1RM trend,
plateau detection and the program-performance trend added one point per ROW, so a
lift logged twice counted as two sessions; Day Detail badged each row's own best
set; Mastery's per-session set cap (6) was applied per row.

One primitive now (`workoutGroupsOf`, grouped once per workout, keyed by
`loggedExerciseKey`, verified on every read and cleared with the log's other
derived caches) is asked by every engine that answers "what did I do for this
exercise in this workout?" — 17 functions, from the canonical record stream,
PR XP, `computePRs` and D91's mode map to the capability history, D49's evidence,
"Last time", the trends, Day Detail's badges and Mastery's cap. D91 stays
historical: within a workout the FIRST DECLARING row decides, across workouts
the earliest declaring workout still does. E16 is held: capability reads the
newest workout's execution (its first row that says anything), never
`prModeOf`, and takes only that execution's rows as evidence.

Identical physical work now produces identical progression truth in every row
layout — 8 layouts of one fixture and 13 generated repeated-row histories against
their one-row equivalents. Histories without repeated rows drift by nothing in 7
of 7 generated histories and in both real owner backups. XP moved only where a
record was corrected (−80 to +70 per history), and no level or rank moved.
Read-time only: nothing stored was renamed, merged or migrated.

Deliberately still per row, and why: Session Score judges each prescribed row
against its own prescription; the live logger's rows each carry their own shadow
recommendation; and the offline evaluation replay (`runHistoricalReplay`, not
user-facing) replays per logged row — shadow logic this phase was told to leave.
Found while closing it and NOT fixed here: E20, E21 and E22 below.

## E16 — The trainer's capability model still reads the latest session's box · P4 · HIGH · **HELD — intentional current policy**

`computeExerciseCapability` classifies a lift from `sessions[0].bodyweight`, the
newest session. It names no record and is not a PR surface, but it is a fifth
answer to the same question. The trainer is 0.1.1-shadow and was protected in
D91; a later trainer phase should read `prModeOf`.

**Held, deliberately, through D96C-3 (LOOP 10.15).** Capability answers a
different question from D91 — what the athlete can do NOW, not what kind of
lift the history is — and D96C decided to keep them apart. D96C-3 extended the
newest-execution rule to a workout that logs a lift in several rows without
changing it: the workout executes as its FIRST row that says anything (a tick
says bodyweight, a load on an unticked row says loaded), a lone row answers
exactly as its tick always did, and only rows that agree with that execution
(or say nothing) are its evidence, so bodyweight reps are never blended into a
loaded session's numbers. `computeExerciseCapability` is byte-identical;
Contract 215 kills a `prModeOf` mutant to hold it.

## E17 — Strength → All exercises still lists case variants of one lift as separate rows · P4 · **CLOSED in D96B.1 (LOOP 10.7)**

`getLoggedExerciseNames` has the same raw-`Set` shape as the helper D96B fixed, and
feeds `computeExerciseTrends`, so "Bench Press" and "bench press" appear as two
rows on Strength → All exercises. It was left alone on purpose: the trends list is
looked up BY EXACT NAME in two places — `computeExerciseCapability`
(`legacyTrend`, which becomes the capability's `trend` and `trendPct`, and so the
trainer's input) and Exercise Detail — so de-duplicating the list would make a
lookup by a non-displayed spelling return nothing, a silent capability change in
a system D96B was told not to touch. The right fix reads the trend by KEY at those
two sites, which is E16-adjacent capability work.

**Closed in D96B.1 (LOOP 10.7, Contract 207, §128).** Reproduced on 10.6 with four
spellings of one lift: **five rows for two lifts**, and because `compute1RMTrend`
already groups by key, every one of those rows printed the SAME merged history and
the same percentage.

The second half was worse than recorded, and already live. `computeExerciseCapability`
caches by `trim+lowercase` but looked its trend up by the EXACT name, so the same
lift with the same history answered **"up +22%" or "unknown" depending on which
spelling asked first that day** — and that answer is the shadow trainer's input.
Asking for a program's spelling of a lift logged in lower case lost the trend
entirely, while the history beside it was complete.

`getLoggedExerciseNames` now calls the same `oneNamePerLoggedExercise` helper as
`getAllLoggedExerciseNames` (extracted from D96B's code, not a second copy), and the
trend is read through `exerciseTrendFor`, which matches by `loggedExerciseKey` at
both call sites. Which ROWS are eligible is unchanged: loaded rows only. The
capability MODE rule is untouched — still the newest session's execution, which is
E16 and stays open. Aliases, punctuation, inner spaces and custom names stay apart.

Ordinary, alias and custom histories are identical to 10.6 across 20 derived truths.
The shadow trainer's only movement on variant histories is the `exerciseName` it
echoes back; no state, weight, rep or confidence changes. Read-time only.

---

## E18 — A workout summary only shows a record that is still the lift's LATEST one · P4 · **CLOSED in D96C-2 (LOOP 10.12)**

Found by D96C-DECISION, recorded here by D96C-1 so the register matches the
reports that cite it. `prEventsForEntry(entry)` — the "New records" list on the
workout summary — asks the record engine for a lift's whole history and then keeps
`events[0]`, which is the MOST RECENT record, only when its date equals the
entry's:

```
if(events.length && events[0].date === entry.date) out.push(events[0]);
```

So editing or re-saving an older workout that genuinely set a record shows no
record for it, because a later session has since taken the lead. It also reports
at most one record per lift per session, which matches the headline-only rule XP
uses and is not itself a defect.

**Closed in D96C-2 (LOOP 10.12).** It was the same question as E12 — what is the
indexed, canonical answer to "did this session set a record" — and it is answered
by the same index rather than by a second walk written beside it. Measured on
10.11: **38 of 39 histories** had at least one workout that set a record and
reported none, including the owner's own 2026-08-29 backup, where three older
sessions' summaries came back. `saveLog` held a second copy of the newest-only
rule; it reads `prEventsForEntry` now. Proven through the REAL editor, in the
browser: open an older workout, change its set, press Save, and the record, the
marker and the summary go together.

Reading the whole log per lift was also what made the old shape slow: over a
two-year history, asking every workout for its records went **262.9 ms → 0.21 ms**.

## E19 — `computePRs` still reads a loaded set with no reps as a lift's best · P4 · **CLOSED in D96C-2 (LOOP 10.12)**

Found in D96C-1, measured and deliberately not fixed there. D96C-1 removed
`315 lb × 0 reps` from the canonical record stream, from PR XP, from Mastery's
record count and from the Personal Best Timeline. `computePRs()` — a separate
all-time-best walk with its own `seenIn` rule — still returns it:

```
log:      225 × 5  |  315 × 0  |  230 × 5
records:  2026-08-31 weight 225,  2026-09-14 weight 230      (correct after D96C-1)
computePRs:  { weight: 315, reps: 0, date: '2026-09-07' }    (unchanged)
```

**User-visible effect, traced rather than assumed.** `computePRs()` has exactly one
consumer: `buildProgressionRecommendation`'s `prPeak`, used for one optional note
("— this would match or beat your best"). With an inflated peak the note simply
does not appear when it should. Exercise Detail's "Best ever" (230 lb × 5) and the
capability model already read real sets after D96A closed E15(b), and neither is
affected.

**Closed in D96C-2 (LOOP 10.12).** Both branches now ask the question D96C-1 gave
the record engines: `loadedPRPerformance` for a loaded set, `performedReps` for a
bodyweight one. What `computePRs` SELECTS is unchanged — the heaviest set with its
OWN reps, the most reps for a bodyweight lift, the first set to reach a value, one
row per name per workout (E15(a) untouched) — and `buildProgressionRecommendation`
is byte-identical by hash, with its output identical on **39 of 39** histories.
Seen on screen before the fix: "Best ever 320 lb", and Day Detail announcing
"2 new records: Barbell Squat, Overhead Press" for a session that set one.

## E20 — Recovery's warm-up heuristic judges a set against its own ROW's top weight · P4 · PROVEN · **CLOSED in D111 (LOOP 10.26)**

Found by D96C-3's reader map. For a set with no recorded type (all history before
set types), `computeMuscleRecovery` asks `setLoadFactor` whether it was a warm-up
by comparing its load with the top weight of the ROW it sits in. So the same
squat sets change the recovery model when split across rows — measured on 10.15:
135 / 225 / 315 × 5 in one row gives quads load **1.8**, the 135 in its own row
and the rest in a second gives **2.4** (the 135 is now "the heaviest set of its
row", so it counts as working).

**Why it was not fixed in D96C-3.** Recovery was explicitly protected, and it is
not a record, XP, or progression surface; the right unit is almost certainly the
workout's performance of the lift (the same primitive), but that is a recovery
change with its own drift to measure. Typed sets (anything logged since D5) are
unaffected: a declared type always wins over the heuristic.

> **Closed.** For every lift in a workout, the load an untyped set is judged against is now the
> heaviest load of that lift across all of its loaded rows — D96C-3's one performance per workout, by
> the same trim + lowercase identity — not the row the set happens to sit in. Nothing else about
> recovery moved: which sets count toward the reference is exactly what one row always admitted, and
> the 55% line, the 0.25 discount, a declared type always winning, decay, weights, saturation, the
> window, thresholds, bands and the body map are byte-identical. One-row histories read exactly as
> before — every one-row layout of 240 generated lifts and a generated two-year history, proven against
> 10.25's own function. In real Edge on live 10.25 a split squat day read quads 69% "Recovering" where
> the same sets in one row read 79% "Ready"; it now reads 79% either way. Neither owner backup holds a
> repeated row at all (zero drift). E22 is untouched: work logged twice still counts twice. Found while
> auditing this: E35. See TRAINER-CONTRACT.md §148 and Contract 226.

## E21 — D49's session evidence pairs the heaviest load with reps from another set · P4 · PROVEN · **CLOSED in D109 (LOOP 10.24)**

Found while measuring D96C-3's mixed-mode fixtures, and PRE-EXISTING on a single
row: `exerciseSessionHistory` reports a session's `weight` as its heaviest load
and `topReps` as its most reps, taken independently. A row of
`[blank × 10, blank × 10, 175 × 5]` — reps logged with no load, then a loaded
set — reads as "175 lb × 10" and D49 recommends 180, on shipped 10.14 as on
10.15. D96C-3 only made a later row reachable by the same rule; it reproduces
the single-row reading exactly. The mirror of E15(b), which fixed the same
pairing in Exercise Detail's Best ever.

**Why it was not fixed in D96C-3.** D49 must not be tuned in that phase, and
which set's reps belong with which load is a progression-evidence definition.

> **Closed.** A performance is one set. The session is still represented by its
> heaviest working load — D49's existing rule — and its reps are now the most reps
> logged AT that load, the rule Best ever (E15(b)) and `objectiveBestSetOn` already
> read a session by. Which sets count, and every D49 threshold, are unchanged.
> Wider than recorded, measured on 10.23: the invented pair reached the weight a
> started workout is pre-filled with, the next-time notes, Today's insights,
> Progress → Strength and new Objectives — a "Match your last" target that
> repeating the session could never complete — and the owner's own backup, where
> ordinary ramping sets made 10.23 suggest adding weight on three lifts. No history
> is rewritten. See TRAINER-CONTRACT.md §146 and Contract 224.

## E22 — Duplicated physical work still counts twice · P4 · PROVEN · OPEN (a separate question, by design)

D96C-3 made SPLITTING the same work across rows earn nothing extra. It
deliberately did not detect work logged twice. On 10.15, a row of 135 × 8 and
145 × 8 duplicated into a second identical row raises that workout from 66 XP to
87 — workout completion +10, set XP +6 (4 working sets instead of 2) and a Volume
PR (+5) from the doubled session volume — and counts the sets twice in D100's
muscle volume and in Mastery's set points (still capped at 6 per lift per
workout). Records other than volume cannot be farmed this way: duplicate sets
never exceed a maximum.

**Why it was not fixed in D96C-3.** The brief named it a non-goal: telling an
accidental duplicate from genuinely repeated sets is a product decision (an
athlete really can do 135 × 8 twice), not a grouping defect.

## E23 — A custom program day's id collides with any other day sharing its category · P4 · PROVEN · **CLOSED in D103 (LOOP 10.17)**

> **Closed.** The id was never the identity, so D103 did not mint a new one.
> Within the running program the civil DATE is the occurrence — it fixes the
> weekday entry, the revision in force, the week and its phase — and every day
> card now names its date. One resolver, `resolveStartWorkout(cat, id, date)`,
> answers "which workout does this start mean" for Start AND for a dated View,
> so the two cannot resolve different sessions; a library start (a Train row, a
> picker card) names no date and keeps D35's reading of today unchanged. See
> TRAINER-CONTRACT.md §139 and Contract 217.
>
> **Wider than recorded, measured on 10.16 before the fix:** Thursday's card
> showed Pull B and Start trained Monday's Pull A; from a rest day the same tap
> started nothing at all; a session edited in Program Studio keeps its LIBRARY
> id (`d3`, not `own_pull`), so it collided just the same and, from a rest day,
> started the plain library workout — date-scoping `own_<category>` would never
> have reached it; three Pull days all started the first; a recipe (a lead) on
> Thursday was dropped; the View sheet's own Start dropped its date; and the
> program's own custom session was saved `origin: 'freeform'`, outside its
> program, because `programPrescribesTemplate` asks about library template ids
> it can never carry. All closed. Nothing is persisted, nothing migrated,
> DATA_KEYS 16, schema 1. The original record follows.

Found by D102's pre-implementation probe while mapping the future-day card's
read path, and reproduced on both read and write. `composeProgramSession`'s
custom-session branch (a day whose schedule entry carries its own
`entry.exercises` array rather than a base template id) builds
`id: 'own_' + entry.category` — not date-scoped. Two different weekdays that
both schedule, say, `push` with different custom exercise lists produce the
same session id. `trainDetailTemplateOf`/`openTrainDetail` take a `date` now
(D102) and resolve correctly for VIEWING, because they build the session fresh
from the requested date's program day. `startTemplateLog(cat, tplId)` does
not: its provenance lookup is `getProgramWorkoutForDate(localDateStr())` —
always TODAY — so starting a FUTURE custom day whose category matches today's
schedule silently starts TODAY's session content instead, keyed by the
colliding id.

**Why it was not fixed in D102.** `startTemplateLog`'s provenance logic is
training-engine write-path code, out of scope for a card/summary phase. The
brief's Part 1 fix only touches the VIEW path (`View workout`), which D102
made date-aware and is not affected by the collision. The real fix belongs
with whatever phase next touches `composeProgramSession`'s id generation
(date-scope the custom-session id) or `startTemplateLog`'s provenance
resolution (accept a date instead of assuming today) — a training-engine
change, deliberately deferred.

## E24 — The first paint ignored the running Program · P2 · PROVEN · **CLOSED in D103 (LOOP 10.17)**

Found by D103's real-browser QA, not by the suite: the first tap on Today's
card was refused by D103's new stale-card guard, because the card had been
drawn from the PLAN. `boot()` calls `showMainApp()` — which draws every tab —
before `loadTrainerData()` runs `loadPrograms()`, and no tab is drawn again when
it is shown (`switchTab` only toggles visibility). Measured on 10.16 with a
running Program whose Monday is a custom Pull A: the app opened to "Push A —
Chest Focus · 8 exercises", and Start trained `push/d1` — the plan's workout,
freeform — until something else happened to redraw Today. D99 and D99A had
already fixed this exact shape for the Objectives and readiness cards, one card
at a time.

> **Closed.** `boot()` draws every screen once more after every store is read,
> before the launch intro lifts (`markAppReady`). Contract 217 boots a fresh app
> with the Program already in storage and requires Today's card to start the
> Program's session; on 10.16 it fails.

## E25 — A program day's Details sheet edits and shares the library workout, not the session it shows · P4 · PROVEN · OPEN

Found by D103's audit of the View sheet's actions. D103 made a dated Details
sheet show exactly the occurrence Start trains (title and exercises), but its
other two actions still address the LIBRARY by id. Measured on 10.17: Edit on a
Thursday session edited in Program Studio ("Pull B (edited)", two exercises)
opens the plan's library editor for "Pull A — Back Width" — saving there would
change the shared library workout and not the Program's Thursday at all; Edit on
a custom session (`own_pull`) opens nothing. Share (`shareSourceForDetail`)
shares the library's eight exercises, or nothing for a custom session.

**Why it was not fixed in D103.** Neither is the start path. Editing a program
session belongs to Program Studio for that day, which is a product decision
about where that action should lead, and Share is Friends' surface (protected).

## E26 — Train tags a library workout with a day whose session was edited away from it · P4 · PROVEN · OPEN

Found alongside E25. `trainSessionOn` tags a Train row by the day's composed
template id, and a session edited in Program Studio keeps its library id. So
the library row "Pull A — Back Width" (8 exercises) is tagged "Next · THU"
while Thursday's session is the athlete's own two-exercise edit. The row and its
Start agree with each other — both are the library workout, a library start —
but the tag claims it is Thursday's session.

**Why it was not fixed in D103.** Train rows are library starts by design (D65)
and D103 left them unchanged; whether a tag should follow the occurrence or be
dropped when the day owns its exercises is a Train-tab presentation decision.

## E27 — "Change day" on a running Program moves nothing this week · P3 · PROVEN · **CLOSED in D143 (LOOP 10.66)**

> **D143 — closed.** Reproduced on 10.65 through the athlete's own Change day (`moveDayTo` → `swapScheduledDays`):
> every move under a running program became a D51 revision effective next Monday, so this week's session never moved.
> Today's header (the plan layer, changed at once) named a different session from the card beneath it (the program).
> The Program screen's "next" also read the plan layer. A paused program was not written at all, so resuming brought the
> old days back. Root cause: `programRevisionDate` could express only tomorrow and next Monday, and Change day always
> asked for next Monday.
> 10.66: a move takes effect TODAY when every session it moves is still ahead this week. Its old and new days must both
> be today or later. No workout may be under way today if today is one of the days. D43's matcher must pair the same
> logged workouts with the same dates with and without the move. Otherwise it takes effect next Monday as before.
> Completed and missed sessions never move. Nothing in the log is rewritten. Program week, phase, status and completion
> are unchanged. A paused program is written and stays paused. The header, the rest-day "Next" and the Program screen's
> next session read the program. The Program screen's week map reads the plan in force on each date. The week drag's
> Undo restores the revisions exactly. Occupied days keep the existing explicit swap. TRAINER-CONTRACT §189,
> Contract 267.

Found by D103's audit of the move path, which the brief asked to be followed on
the scheduler's own terms. `swapScheduledDays` writes BOTH layers, but they do
not take effect together: the plan layer (`schedule`, which Today's header reads)
changes at once, while the Program's change goes through `updateProgram`, which
on a program that has begun records a forward-only revision effective NEXT
MONDAY (D51). Measured on 10.17 through the athlete's own actions — activate a
Program with custom Pull on Monday and Thursday, then Change day Thursday →
Friday: on Thursday the header reads "Rest" while the card still offers Pull B,
and Friday this week holds nothing. Card, View and Start agree with each other
(D103 follows the plan in force for each date, so the moved session appears on
Friday from next week, once, never copied), but the athlete asked to move THIS
week's workout.

**Why it was not fixed in D103.** Whether a move of a single day should reach
the current week is a product decision about D51's forward-only rule (which
exists to protect weeks already trained); D103 was told not to redesign
Programs or reschedule semantics.

## E28 — Renumbering relabelled a warm-up set as a working set · P4 · PROVEN · **CLOSED in D104 (LOOP 10.18)**

Found by D104's audit of the set label, which three functions wrote by hand.
`renumberSets` — run when a set is removed, when a swap part-way through splits
an exercise, and when that swap is undone — wrote `'Set ' + n` over every row's
label, warm-ups included. Measured on 10.17 in real Edge: mark Bench Press's
first set a warm-up (it reads "Warm-up") and remove the second set, and the
first reads "Set 1" while its type is still `warmup`; complete that warm-up and
swap the exercise, and the finished row left behind reads "Set 1" the same way.
The logged type was never wrong — only what the athlete was shown.

> **Closed.** One writer, `setIdxHtml(n, warm)`, for building a set, renumbering
> and changing a set's type. Contract 218 renumbers a warm-up followed by two
> working sets and requires it to keep its label; the real-browser claims check
> reproduced both paths on 10.17 and neither on 10.18.

## E29 — A discarded template start leaves its planned minutes on the next blank workout · P4 · PROVEN · **CLOSED in D105.1 (LOOP 10.20)**

Found by D105's audit of where the summary's "Planned" figure comes from.
`startTemplateLog` sets `pendingPlannedMinutes` to the started template's
`computeWorkoutDuration`; `saveLog` writes it onto the entry and only then
clears it. Nothing else clears it: `discardActiveWorkout` → `clearActiveDraft`
does not, and `openFreeformLog` does not. Measured on 10.18 in real Edge:
start Push A — Chest Focus (~40 min), discard it, then log "Bench only" from
Log Workout. It is saved `origin: 'freeform'` with `plannedMinutes: 40`, and
its Workout Summary says "Planned ~40 min" for a workout that had no plan.
The value lives in memory only: a reload clears it, and a draft does not
store it (so a template workout restored after a reload loses its plan).

**Why it was not fixed in D105.** The defect is on the save path; D105 was a
read-time, UI-only phase told not to change what workouts store. The fix is
one reset where a workout that is not a template start begins (and on
discard), with a contract that a freeform save after a discarded start carries
no plan.

> **Closed.** The plan belongs to its session like the rest of the provenance:
> a template start sets it, a blank start (`openFreeformLog`) and the end of
> every session (`clearActiveDraft`) clear it, and the draft carries it, so a
> resumed workout restores its own and never a leftover. A second path was
> found while closing it: a template left open (sheet closed, not discarded)
> and replaced by a blank workout leaked the same way. Measured on 10.19 in
> real Edge before the fix and on 10.20 after: both leaks saved no plan, a
> template kept its own, and a template resumed after reopening the app kept
> its plan (it used to lose it). Contract 220.

## E30 — The second workout on a date opens the first one from Log · P3 · PROVEN · **CLOSED in D107 (LOOP 10.22)**

Found by D105.1's same-date audit. The Log's selected-day card
(`renderSelectedDay`), the Full workout sheet (`openDayDetail(dateStr)`) and
every Recent row (`openDayDetail('${l.date}')`) find a workout by its DATE —
`workoutLog.find(l => l.date === dateStr)` — so a date with two workouts only
ever shows the first. Measured on 10.19 and 10.20 in real Edge: with "Morning
Pull" and "Evening Legs" logged on September 18, pressing Evening Legs' own row
in Recent opens Morning Pull's Full workout sheet, its sets and its time. The
Workout Summary is not affected (it is opened by id, D102), and each surface
shows the time of the workout it displays (Contract 220), so no workout ever
shows another's time — but the second workout's Full workout sheet cannot be
reached from Log at all.

**Why it was not fixed in D105.1.** It is navigation, not time: the fix is to
open the Full workout sheet by id (as the summary is) and to list every
workout of a selected day, which changes D102's Log architecture.

> **Closed.** The date still groups a day's sessions (`workoutsOnDate`); a
> session's own id is what a card, a Summary or a Full workout sheet is
> actually about. One card component, `sdCardHtml`, draws every session of a
> day — one when there is one, several when there are more, each independently
> openable. Recent, the edited-entry reopen, the summary's own Full-workout
> cross-link, and Today's two single-slot cards (the "other day" card and the
> "Workout complete" hero) were all the same shape and are all fixed the same
> way. Contract 222.

## E31 — On a 320px phone the workout's rest panel squeezes out its label · P4 · PROVEN · **CLOSED in D107 (LOOP 10.22)**

Found by D106's comparison of the tour's rest example with the real rest panel.
At 320px wide the running rest panel (`.rest-panel` in `addLogExerciseRow`)
gives its label column what is left after the 72px dial and the three 44px
controls (+15s, pause, Skip): about 14px. "Resting" and the exercise name are
clipped to "REST" and "B…" (measured in real Edge at 320×568, D104's own
capture). Nothing is lost — the dial and the controls say what is happening —
but the words are unreadable there. The tour's copy shows the same.

**Why it was not fixed in D106.** It is the live workout's rest panel (D104's
card), outside a presentation-and-onboarding phase told not to change the
workout UI; the fix is a one-line decision about what the panel drops first on
the narrowest phones.

> **Closed.** The dial and the three controls keep their exact size — the
> countdown and the 44px targets were never the thing asked to give. Only the
> row does: at LOOP's own existing ≤359px tier, the controls wrap onto a line
> of their own, so the label and the exercise name get the row's full width
> instead of what a third sibling left over. "Resting" stays "Resting."
> Contract 222.

## E32 — The Log calendar's PR dot and category colour reflect only the first-saved workout of a multi-workout day · P4 · PROVEN · **CLOSED in D108 (LOOP 10.23)**

Found by D107's audit of every date-keyed lookup, alongside E30. The
calendar's own day map (`renderHistoryCalendar`) builds `dayMap[l.date] = l`
only when the slot is still empty — `workoutLog.forEach(l => { if(!dayMap[l.date])
dayMap[l.date] = l; });` — so a date with two sessions is decorated from
whichever was SAVED first, in array order, never from all of them. Two
observable consequences: the day's outline colour (`cal-cat-${entry.category}`)
can name only one of two different categories trained that day, and the PR
dot (`getSessionPRs(entry).length`) can read zero and hide the dot even when
the OTHER session set a real record.

**Why it was not fixed in D107.** The brief scoped E30 to the Log's
selected-day card, the Full workout sheet, Recent and the two Today-tab
cards — all of which are fixed. The calendar cell is decorative only (it
never opens the wrong workout; `renderSelectedDay`, fixed by D107, is what
answers a tap on the day), and aggregating two sessions' categories and PRs
into one cell's mark is a small presentation decision on its own, not an
identity bug — recorded here rather than folded into a phase that was asked
to stay small and contained.

> **Closed.** The day map now groups every session under its date
> (`dayMap[l.date] = [...]`, one `forEach`, still once per render) instead of
> keeping the first; a new pure `calendarDayState(dayEntries)` reads that
> group and answers three things about the WHOLE day: one shared category
> keeps its colour, several different ones fall back to the existing neutral
> `cal-has-log` treatment rather than naming one at random, and the PR dot
> reads the canonical `byDate` index D96C-2 already built for exactly this
> question — a record from ANY session that date, not one entry's own. A
> multi-workout day also says so in words ("2 workouts", "personal record"),
> never colour or a 5px dot alone. Order of `workoutLog` cannot change any of
> it — proven by a permutation sweep placing a record on none, one, several
> or every session of a three-workout day. Contract 223.

## E33 — The shadow trainer's own evidence pairs a heavy load with reps from another set · P4 · PROVEN · OPEN

Found by D109's map of every consumer of a load/reps pair, alongside E21. The
trainer never read `exerciseSessionHistory`, so closing E21 did not reach it,
but it has the same shape in its own code. `actualPerformance` — what the
historical replay (`runHistoricalReplay`) compares a prediction against —
returns `topWeight` and `topReps` as two independent maxima, so `225 × 8`,
`245 × 3` is graded as if 245 lb met a 6–8 target ("load matched and reps
met"). And the live shadow proposal splits the same question across two
functions: `extractPerformanceSignal` decides "hit the top of the range" from
the most reps of ANY working set, while `resolveTrainerNumbers` steps from the
session's heaviest load.

**Why it was not fixed in D109.** The trainer is 0.1.1-shadow and protected:
its recommendation is a data attribute on the row and a `trainerLog` entry,
never an input value, and `runHistoricalReplay` has no caller outside the test
suite — so nothing the athlete sees depends on it today. Correcting it changes
the trainer's own evidence definition, which D109 was told not to touch.

## E34 — D49 still reads a non-finite rep count as a performance · P4 · PROVEN · **CLOSED in D110 (LOOP 10.25)**

Found by D109's boundary probes. D96A (§126) lists `exerciseSessionHistory`
among the read sites of `performedLoad` / `performedReps`, and its loads do read
through `performedLoad` — but its reps are still a bare `parseFloat(...) > 0`,
which `Infinity` passes. On 10.23 a session of `245 × 1e999` beside `225 × 8`
read "245 × Infinity" and D49 said "You hit Infinity reps last session". Reps
are stored as the raw text typed (there is no write boundary for them), and an
import can carry anything.

After D109 the reach is narrower: a malformed count on a LIGHTER set can no
longer attach to the top load, because the pair now comes from the heaviest set
itself. A malformed count ON the heaviest set still reaches D49.

**Why it was not fixed in D109.** Refusing a non-finite rep count changes which
sets are eligible D49 evidence — `workingSets`, and with it whether a
prescription was completed — which is an eligibility decision, not the pairing
D109 was scoped to.

> **Closed.** `exerciseSessionHistory`'s eligibility test and its top-load reps selection now both call
> `performedReps` — D96A's own finite-and-positive boundary, already used at Best ever and PR
> eligibility, reused rather than re-invented. A malformed rep count means the set contributes nothing,
> the same way a malformed load already did; a session made of nothing else contributes no evidence at
> all, and D49 falls back to its own existing "no history" answer, never a manufactured number. E33 (the
> trainer's own independent-maxima shape) is proven untouched by source and by pin. See
> TRAINER-CONTRACT.md §147 and Contract 225.

## E35 — Recovery's own set eligibility never learned D96A's rep boundary · P4 · PROVEN · **CLOSED in D112 (LOOP 10.27)**

Found by D111's audit; pre-existing on a single row and independent of layout. `setLoadFactor` reads a
set's reps with a bare `parseFloat` and refuses only `NaN` and non-positive counts, so "1e999" or
"Infinity" is a full set of stress: two 225 × 8 sets of squats read 1.2 on quads a day and a half later,
and a third 225 × 1e999 set makes it 1.8 and three sets. And the warm-up reference admits every set that
carries a load, performed or not: a 500 × (no reps) left beside the same two real 225 × 8 sets makes
them warm-ups — 0.3 instead of 1.2. On one row both readings are exactly what they were on 10.25. D111
made the reference span a lift's rows, so since 10.26 an unperformed heavier set in ANOTHER row of the
same lift does what it always did inside one row — the layout invariance E20 asked for, carrying this
reading with it (Contract 226 pins both halves as they stand, so the fix will restate them on purpose).

**Why it was not fixed in D111.** Which sets count as recovery evidence is an eligibility decision —
the question E34 answered for D49 — and D111 was scoped to the reference alone, with every one-row
reading required to stay identical. The reuse is obvious (`performedReps`, D96A's own boundary, for the
factor and for which sets may set the reference), but it changes recovery on any history that holds
such a set, which is its own drift to measure. Neither owner backup contains either shape: no
non-finite rep count, and no unperformed set heavier than the performed work of its lift.

> **Closed.** `setLoadFactor` and `recoveryReferenceLoads` both now read a set's reps through `performedReps`
> — D96A's own finite-and-positive boundary, already used at Best ever, PR eligibility and D110's D49
> reuse of it — instead of a bare `parseFloat`, or no reps check at all. A non-finite rep count ("1e999",
> "Infinity") contributes no recovery work, exactly as blank, zero, negative and text already did not; an
> unperformed set — a load with no valid reps — can no longer set the lift's reference and turn real,
> completed sets into warm-ups. Which sets a VALID reference admits, the 55% line, the 0.25 discount, a
> declared type still winning, decay, weights, saturation, thresholds and bands are unchanged; D111's
> per-workout reference and row-layout invariance hold with E35 shapes mixed in. Measured on 10.26: two
> real 225 × 8 sets read 1.2 (2 set-equivalents); an unperformed 500 beside them read 0.3 (the real sets
> discounted to warm-ups); a third 225 × "1e999" set read 1.8 (3, the non-finite rep count a full set of
> stress). All three now read 1.2. Neither owner backup carried either shape (zero drift there); 11
> generated E35 histories moved only in load / score / state / sessions, only for the muscles the
> E35-carrying lift trains, only while that lift's own workout was in the 14-day window or (for the
> unwindowed `recentSets` field) logged by that instant. E22 (duplicated real work) is untouched — a set
> logged twice is still evidence twice; D112 excludes only evidence that was never performed. The trainer
> reads the corrected recovery as its input; its own code, E33's independent-maxima shape and raw
> `parseFloat` reps are proven untouched by source and by pin. See TRAINER-CONTRACT.md §149 and Contract
> 227.

## E36 — D44's weekly counts keep only the first workout of each date · P3 · PROVEN · **CLOSED in D116 (LOOP 10.33)**

Found by D115 (Weekly Review), on the owner's real 2026-08-30 backup. That
backup has two workouts on one Sunday, and D44 read the week as 1 workout,
26 sets and 8 records. The truth is 2 workouts, 27 sets and 9 records
(D44 counts every logged set; on that backup the 27 are also its working
sets): the second workout's work is invisible to D44's counts.

**What is wrong.** `computeConsistencyData` builds its day map with
`workoutLog.forEach(l => { if(!byDate[l.date]) byDate[l.date] = l; })`, so
first wins. Each day's `entry`, `prs`, `score`, `sets` and `volume`, and each
week's `workouts`, `sets`, `volume`, `prs` and `avgScore`, are summed from
that one entry per date. This is E30/E32's shape inside the consistency
engine itself. Its plan MATCHING is not affected: `assignWorkoutsToPlannedSlots`
is given every in-window workout, so `fulfilled` and `consistency` already see
both sessions.

**What the athlete sees.** Progress → Overview's Consistency card ("Sessions
per week, last 12 weeks" and its "N sessions" total) undercounts any week
containing a multi-workout day. Since D115 the Weekly Review sits just above
it with the true count, so the two can disagree on one screen. The review
counts with D107's `workoutsOnDate` and D100's `deriveMuscleSetsBetween`, and
reads D44 only for planned/fulfilled and day states.

**Why it was not fixed in D115.** D44 was on that phase's protected list.
Fixing it changes the consistency card, the weekly Session Score line
(`avgScore`) and `computeTrainingContext.workoutsLast12Weeks`. That deserves
its own phase, with an attributed drift measurement.

**Closed in D116 (LOOP 10.33).** D44 groups every workout on a date in its one
pass, in the D43 matcher's own order (date, then id). It sums sets, volume and
the legacy score across all of them, and takes a day's records from the
canonical `byDate` index. The day keeps its single state, and plan matching,
targets, missed and pause rules are untouched. The owner's Aug 24–30 week now
reads 2 workouts, 27 sets, 9 records, 41,000 lb and score 92, and
single-workout histories are byte-identical. Progress → Consistency also now
colours a week by plans fulfilled (D45B's rule), not by workouts.
Contract 233, §155.

## E37 — D44 is memoised at first paint, before the running program and its pause load · P2 · PROVEN · **CLOSED in D117 (LOOP 10.34)**

Found by D116's browser QA. A paused-week fixture read the pause correctly in
the harness and ignored it in the real app.

**What is wrong.**
- `computeConsistencyData` keeps its answer for the civil day
  (`_consistencyDay`).
- Boot draws every tab in `showMainApp()`, which computes D44, BEFORE
  `loadTrainerData()` runs `loadPrograms()`.
- `loadPrograms()` clears only the program caches (`invalidateProgramCache`),
  never D44's.
- So for the rest of that day, D44 is the answer computed with no program
  loaded. A planned day inside a pause is planned and missed, and D103's
  post-load `renderAll()` redraws every tab from that same stale answer.

**Measured, identical on 10.32 and 10.33.** A paused week (Monday to Thursday
paused, Friday trained):
- as launched: 4 planned, 3 missed, 25%;
- recomputed: 1 planned, 0 missed, 100%.

In real headless Edge, Progress's cell read "3 sessions, 2 of 4 planned" as
launched and "3 sessions, 1 of 1 planned" after a recompute.

**What the athlete sees.** With a paused program, after every launch these
count suspended days as missed:
- Progress → Consistency (bar colours, "% of planned");
- the Log strip;
- This Week's missed marks;
- the Weekly Review's day states.

Meanwhile the Log calendar asks `planDayIsSuspended` live and shows the same
days as paused, so two screens disagree. It corrects itself at the first
workout save (`persistLog` clears D44) or at midnight.

**Why it was not fixed in D116.** D116's brief: record newly discovered
unrelated findings only. The likely fix is small: clear the consistency
cache when programs load, before D103's redraw. It still deserves its own
phase, with a measured before/after on the surfaces above.

**Closed in D117 (LOOP 10.34).** `invalidateProgramCache()`, which
`loadPrograms()` and every accepted or rolled-back `commitProgramChange` already
call, now also drops D44's cache and then the training-context cache, before any
redraw. D44's semantics are untouched; only when it is derived moved. A paused
week launched with no forced recompute now reads 1 planned / 0 missed / 100%
(10.33: 4 / 3 / 25%), in real headless Edge at seven phone widths. Cost: one
extra derivation per launch, after first paint. Contract 234, §156.

## E38 — Day Detail and Log → Browse by exercise print a stored non-finite weight as a load · P4 · PROVEN · OPEN

Found by D118 while proving that the new Exercise Detail never prints Infinity.

**What is wrong.** `setChipHtml` prints a set's stored weight text as it is:
`escapeHtml(set.weight || '—')` + ` lb × ` + the reps. D96A's rule is that a
performed load is a finite number or it is nothing. Saves since D96A normalise
the weight on the way in, so this only shows in legacy or imported history.
There, a set stored as "Infinity" or "1e999" reads as a load.

**Measured.** One workout with sets 135 × 8, "Infinity" × 6 and "1e999" × 5:
- Day Detail (Full workout): "135 lb × 8 · Infinity lb × 6 · 1e999 lb × 5";
- Log → Browse by exercise: the same;
- Exercise Detail (D118): "135 × 8 · — × 6 · — × 5".

**Why it was not fixed in D118.** These are other surfaces, and `setChipHtml`
is shared with the logger's own chips. D118 renders its own rows through
`performedLoad` and `performedReps` and leaves `setChipHtml` alone. The likely
fix is the same boundary inside `setChipHtml`, in its own phase.

## E39 — A custom timed hold the hold rule does not recognise is read as reps · P4 · PROVEN · OPEN

Found by D119 while deciding which bodyweight lifts get a rep target.

**What is wrong.** LOOP stores a hold's seconds in the set's reps field, and it
knows a lift is a hold in one place: `substitutionIsHold`. That reads the
registry's `timed` flag (Plank, Side Plank, Hollow Body Hold, Wall Sit) and,
for a name the registry does not list, `classifyExerciseType`'s name rule
(plank, hold, carry, farmer, dead hang, isometric). A custom hold named any
other way (L-Sit, Front Lever) is not recognised, so its seconds are read as
reps wherever LOOP reads reps.

**Measured.** An L-Sit logged ticked, 20 and 25 "reps" (seconds):
- Exercise Detail before D119: "Best ever 25 reps";
- Exercise Detail in 10.36: also "Last 25 reps → Next 26 reps, +1 rep";
- a Plank logged the same way gets no target and says why.

**Why it was not fixed in D119.** The fix is the hold rule itself, which
substitution and the swap list share. D119 reuses the one rule and adds no list
of its own. The likely fix is a `timed` flag the athlete can set on a custom
lift, read by `substitutionIsHold`, in its own phase.

## E40 — A bodyweight warm-up set can be the lift's record and its trend point · P4 · PROVEN · **CLOSED in D120 (LOOP 10.37)**

Found by D119 while lining up its rep target with Best ever, the personal
bests and the trend.

**What is wrong.** For a bodyweight lift, LOOP's record figures count every
performed set, a warm-up included: the PR events (`computeExercisePREvents`),
Best ever (`exerciseBestSet`), the trend's per-workout points
(`exerciseRepPoints`) and the bold best set in each history row. D49, and now
D119, read working sets only, because a warm-up is preparation, not a
performance. When a warm-up out-reps every working set of its workout, the two
disagree.

**Measured.** Pull-Up, 10 · 9 · 8, then a 15-rep warm-up before 11 · 10 · 9:
- Best ever 15 reps; a rep PR of 15; trend latest 15; the history row bolds the
  warm-up;
- Next session: Last 11 reps → Next 12 reps.

With no warm-up, or a warm-up with fewer reps than the working sets (the usual
case), every figure agrees (Contract 236 §8: trend 12, best 12, last 12, next 13).

**Why it was not fixed in D119.** Record semantics are protected, and D119 must
not redefine a record. For loaded lifts a warm-up is lighter, so it almost
never decides a record; for bodyweight lifts it can. The likely fix is the
working-set predicate in the PR and best-ever readers, with its PR XP and
history drift measured, in its own phase.

**Closed in D120 (LOOP 10.37).** One rule now decides what may stand as a
bodyweight performance: `bodyweightPerformanceReps` for a set and
`bodyweightPerformanceOf` for a workout. A set counts when it is a performed
working set (`isWorkingSet`, not marked uncompleted) with real reps
(`performedReps`). Every reader asks it:
- the canonical record walk and the XP walk;
- the Records card;
- Best ever, and the set it names;
- the trend;
- the PR badge;
- D119's evidence.

A warm-up stays in the history, dimmed. It is never the record, the best, a
trend point, the bold set or the badge.

Measured on frozen 10.36 vs 10.37:
- **Loaded histories:** 90 generated and both owner backups, 0 moved.
- **Bodyweight, no warm-up above the work:** 90 histories. No record, best,
  trend or XP moved. The only change: the bold left a warm-up that tied the
  best.
- **Bodyweight, a warm-up out-reps the work:** 90 histories, all moved, only in
  their records. Record counts went up in 54 and down in 26. Lifetime XP moved
  −105 to +125. Four levels and one rank changed, each from the corrected
  record XP alone.

Contract 237, §159.

## E41 — A typed loaded warm-up can set a record and earn its PR XP · P4 · PROVEN · **CLOSED in D121 (LOOP 10.38)**

Found by D120 while asking whether E40 was a bodyweight-only defect. It is not.

**What is wrong.** The loaded record walks never ask a set's type, so a typed
warm-up is weighed like a working set. The walks are `computeExercisePREvents`,
the XP walk and `computePRs`, all through `loadedPRPerformance`. Load is a loaded
record's main axis and a warm-up is lighter, so it rarely takes the weight
record. It can still take the others.

**Measured on 10.36, unchanged in 10.37.** Bench Press, with working sets of
185 × 5 every time:
- a 95 lb warm-up done for 8, then for 10: "Rep PR 95 × 10", +10 XP;
- a 155 × 12 warm-up: an estimated-1RM record (217 > 216), +10 XP;
- two warm-ups adding 1,625 lb: a volume record, +5 XP.

**Why it was not fixed in D120.** D120 was told to keep loaded records at
zero drift unless the root audit proved the same defect. It did prove it, but
the loaded fix needs its own decision:
- **Volume.** LOOP's session volume counts warm-up tonnage everywhere
  (`sessionVolume`, the Volume tab, Weekly Review). A volume record that counts
  it is consistent with that metric.
- **Estimated 1RM and reps at a weight.** Taken from a warm-up, these are false
  claims.

The likely fix:
- `loadedPRPerformance` refuses a typed warm-up for the weight, 1RM and
  reps-at-weight records;
- volume is decided explicitly;
- loaded PR XP drift is measured;
- in its own phase.

**Closed in D121 (LOOP 10.38).** The volume question was decided from
repository truth. A volume record is "most total volume in a session" and
LOOP's training volume counts warm-up work everywhere, so the volume record
keeps every real set: it is training volume, not a performance claim.

The strength records are performance claims, so they read one predicate,
`isPerformanceSet` (a performed working set): the heaviest weight, reps at a
weight and the estimated 1RM. `loadedStrengthPerformance` is that predicate
on top of `loadedPRPerformance`. The readers:
- both record walks, after the volume line;
- the record D49's "your best" reads;
- Best ever, its date and the bold set;
- the trend;
- the badge.

D120's bodyweight rule now reads the same predicate. A warm-up stays in the
history, dimmed, and in every training-volume figure.

Measured on frozen 10.37 vs 10.38:
- **Loaded, no warm-up above the work:** 80 histories, 0 moved.
- **Warm-ups that out-perform the work:** 160 histories.
  - Each one's strength side equals frozen 10.37 with its warm-ups removed:
    1,280 of 1,280 lifts.
  - Its volume records equal 10.37's.
  - Gone: 3,609 hits a warm-up had set. Revealed: 1,863 real records a
    warm-up's false record had hidden.
  - Lifetime XP moved −445 to +180; 12 levels and 3 ranks changed, each from
    the corrected PR XP alone.
- **Bodyweight and both owner backups:** 0 moved.

Contract 238, §160.

## E42 — D49's plateau check reads a typed warm-up's load · P4 · PROVEN · **CLOSED in D122 (LOOP 10.39)**

Found by D121 while proving D49 has zero drift. D49 is unchanged and still
has this.

**What is wrong.** `detectPlateau` takes each workout's heaviest
`performedLoad` from every set, warm-ups included. It then calls a lift stalled
when the last four workouts never beat the first of them. Three readers use it:
- D49's first tier, ahead of D49's own working-set evidence;
- the workout card's plateau mark (`findPlateauedExercises`);
- the capability model's plateau field.

So a warm-up single heavier than the work can invent a stall, or hide a real
one.

**Measured, identical on 10.37 and 10.38.** Bench Press, working sets of 3 × 8:
- 185 → 190 → 195 → 200 lb, with a 205 lb warm-up single in the first of the
  four. `detectPlateau` answers {weight: 205, sessions: 4}, and D49 says
  "Performance has stalled for 4 sessions — hold the weight, or switch to a
  similar exercise." The athlete added 15 lb.
- 185 lb four times, with a 195 lb warm-up single in the third. No plateau is
  reported, so a real stall is hidden.

**Why it was not fixed in D121.** D121 was told D49 must not drift.
`detectPlateau` is D49's input, not a record. The likely fix is
`isPerformanceSet` inside `detectPlateau`, with D49's drift measured, in its own
phase.

**Closed in D122 (LOOP 10.39).** `detectPlateau` now reads each workout's load
exactly as D49's own evidence does: the heaviest set that is a performed working
set (`isPerformanceSet`), with performed reps (`performedReps`) and a real load
(`performedLoad`). A typed warm-up, a set marked not completed and a load with no
performed reps can no longer invent a stall, hide one, or name the weight a lift
is "stuck at".

The plateau policy is word for word as it was: one occurrence per workout, four
needed, the last four, stalled when none beats the first.

Measured on frozen 10.38 vs 10.39:
- **No change:** 320 generated no-E42 histories, warm-ups at the working load,
  insufficient histories, bodyweight and both owner backups.
- **E42 histories:** 469 lifts moved, only on the plateau side. Each equals
  10.38 with its non-performance sets removed.
- **Never moved:** records, XP, levels, ranks, Session Score, Mastery,
  Recovery and volume.

Contract 239, §161.

## E43 — The XP line labelled "N working sets" counts warm-ups too · P4 · PROVEN · OPEN

Found by D121 while checking which figures still count warm-ups. Unrelated
to the records; recorded, not fixed.

**What is wrong.** `computeXPTimeline` counts a workout's "meaningful" sets as
every set with reps above zero, warm-ups included. It pays both of these from
that count:
- workout completion, `calculateWorkoutXP`;
- set XP, `calculateSetXP`.

It then labels the set line "N working sets". The Workout Summary shows that
label. D120 (§159) and D121 (§160) kept the count on purpose, because XP
amounts are not retuned in a record phase. The label is still untrue whenever
a workout has warm-ups.

**Measured, identical on 10.37 and 10.38.** Bench Press, warm-ups 95 × 10 and
135 × 5, then 185 × 5 three times:
- the Summary's XP block reads "5 working sets +15 XP" and "Workout completion
  +75 XP";
- counting the three working sets would give +9 and +65.

So the two warm-ups earn 16 XP under a "working sets" label.

**Why it was not fixed in D121.** Either fix is a product decision for its own
phase:
- make the label true ("5 sets"): copy only, XP unchanged;
- count working sets only: an XP-economy change with level and rank drift.

## E44 — The plateau window counts a deload week as an ordinary workout · P4 · PROVEN · **CLOSED in D123 (LOOP 10.40)**

Found by D122 while proving the plateau policy unchanged. It is window policy,
which D122 protected, so it is recorded, not fixed.

**What is wrong.** D85 sets a deload-phase workout aside from D49's evidence:
it was prescribed to be easy, so it says nothing about what the lift can carry.
`detectPlateau`'s window does not. Its last four workouts include a deload, and
a deload is lighter than the first of the four, so it always counts as "no
increase".

**Measured, identical on 10.38 and 10.39.** Bench Press 3 × 8, no warm-ups
anywhere:
- 180 → 185 → 185, a programmed deload at 165, then 185: "Performance has
  stalled for 4 sessions — hold the weight, or switch to a similar exercise."
- The same training with no deload week reads "Beat last session — aim for 9
  reps at 185 lb."
- D49's own sessions for the deload history are 185, 185, 185, 180. It already
  set the deload aside.

So the week after a planned deload, the moment progression is meant to resume,
can be the week LOOP calls the lift stalled.

**Why it was not fixed in D122.** D122 fixed what counts as plateau evidence
and was told the plateau window is protected. The likely fix is the window
setting deload-phase workouts aside as D85's history does, with D49's drift
measured, in its own phase.

**Closed in D123 (LOOP 10.40).** D85's rule is now one helper,
`isDeloadWorkout`: a workout is a deload when its stored phase says so. D49's
history and `detectPlateau` both ask it. `detectPlateau` skips a deload before
it can take one of the four places, so the window is the last four ordinary
workouts. An older one fills the slot.

The phase written when the program's own session was saved decides. The
calendar and today's program never do. So a pause, a deload written in later,
a moved day, a schedule revision, or a completed or deleted program
reclassify nothing. A freeform workout in a deload week stays ordinary
training, as D49's history has always counted it.

The plateau policy is word for word as it was:
- one occurrence per workout;
- four needed;
- the last four;
- stalled when none beats the first.

Measured on frozen 10.39 vs 10.40:
- **No change:** 400 generated no-E44 histories, bodyweight and both owner
  backups. The no-E44 set includes a deload over today with none in the
  history, and programs without a deload. The backups hold no deload.
- **E44 histories:** 315 lifts moved, only on the plateau side:
  - 105 false stalls removed;
  - 142 hidden stalls found;
  - 68 stall weights moved.

  Each equals 10.39 run on the same log with its deload workouts removed.
- **Never moved:** records, XP, levels, ranks, Session Score, Mastery,
  Recovery and volume. A deload still sets records and its tonnage counts.

Contract 240, §162.

## E45 — The Personal Best carousel's dots are 30 px targets, not the 44 px their own CSS claims · P4 · PROVEN · **CLOSED in D124 (LOOP 10.41)**

Found by D122's browser QA, in the one fixture with two lifts. It is unrelated
to plateau detection and was not caused by D122. It is recorded, not fixed.

**What is wrong.** The `.pbt-dot` page indicators under Progress → Strength's
Personal Best carousel (D83, LOOP 8.5, 804dfd6) carry this comment: "A 44px
tap target lives in the button's own padding; only the small visible mark is
drawn." The padding is 12 px around a 6 px mark, so the button is 30 × 30 px.
LOOP's own QA bar elsewhere is 44 px.

**Measured.** Real headless Edge, 10.39, at all seven phone sizes from
320 × 568 to 430 × 932: every dot measures 30 × 30. The CSS is unchanged since
8.5. Swiping and the "N of M" text still work, so the dots are a secondary
control. It is still a tap target 14 px short of the size the code says it is.

**Why it was not fixed in D122.** It is a styling change to another feature.
The likely fix is padding 19 px (or a 44 px min-width/min-height), with the
D83 contract checking the measured size, in its own phase.

**Closed in D124 (LOOP 10.41).** The page buttons are now real 44 × 44 boxes:
`width`, `height` and `flex-basis` on the button itself, with the padding
gone. The button is transparent and borderless, and its neighbours touch
without overlapping, so every tap belongs to exactly one page. The 6 px mark
(9 px for the current page) is untouched and centred inside. CSS only: no
markup, no JavaScript, no data.

Keyboard focus is now a small ring (20 px) drawn round the mark, not the
global outline, which would have been a 48 px square around a 6 px dot.

The row's top margin went from 14 px to 7 px, so the marks sit exactly where
they sat. The dots are 12 px further apart (44 px pitch, was 32 px). That is
the minimum for non-overlapping 44 px targets.

Measured on frozen 10.40 vs 10.41, in real headless Edge:
- **E45 on 10.40:** every button measures 30 x 30 with a 2 px gap, at all ten
  viewports checked (seven phones, 768, 1024, 1280), for two pages and for five.
- **10.41:** every button measures 44 x 44, touching and never overlapping,
  with the same 6 px mark centred in it and the marks in the same place. Real
  taps at the centre, left edge and right edge of every button choose exactly
  that page. Swipe, keyboard (Tab, Enter, Space), focus ring, accessible names,
  Reduce Motion and the 0, 1, 2 and 5 page states all pass: 389/389 browser
  checks. On 10.40 the same rig fails only the geometry, ring and position
  checks.
- **Never moved:** the markup, page order and page data (a frozen digest),
  records, XP, D49 and every other function.

Contract 241, §163.

## E46 — The coach writes its load into an untouched warm-up row · P4 · PROVEN · **CLOSED in D127 (LOOP 10.44)**

Found by D125 while making warm-up rows local. Recorded, not fixed.

**What is wrong.** After a working set is done, D50B's writer
(`applyCoachToFutureSets`) puts the coach's load into every set still to do
that the athlete has not set themselves. It does not ask a set's type, so an
untouched warm-up row gets the working load too. D125 stopped the coach
running when a warm-up is ticked, and stopped every edit reaching or leaving a
warm-up, but this writer is D50B's and D125 was told not to change D50B.

**Measured.** Bench Press, plan 205 × 9 / 6 / 5. Add Set, mark it a warm-up and
leave it (W 205 × 5). Do Set 1 at 205 × 4 with 0 in reserve. D50B takes the
next sets to 200 as it should, and the untouched warm-up also becomes 200 × 5.
A warm-up the athlete has typed into keeps its own values, as does every set
they own.

**Why it was not fixed in D125.** D50B is protected and unchanged. The likely
fix is one condition in `applyCoachToFutureSets` (skip a warm-up), in a phase
that may touch D50B.

**Closed in D127 (LOOP 10.44).** It was wider than recorded: the writer runs
after every working set is ticked or re-opened, and after a swap, and it wrote
whatever load the coach held, so an untouched warm-up moved on a hold and an
increase too, wherever it sat.

Which sets the coach may write is now one named rule, `coachMayWriteSet`:
- a set still to do (not ticked);
- whose load the athlete has not set, and which can be set;
- whose ROLE is work.

"Work" is the `isWorkingSet` line the coach's own evidence (`liveSetEvidence`)
already drew, so drop, failure, AMRAP and untyped sets are written exactly as
before, and a typed warm-up never is. The coach's policy, constants, evidence,
card and timing are byte-identical.

A warm-up turned back into a working set after work has begun used to "keep"
the load E46 had written into it. It now asks the coach at the change
(`coachLoadNow`: the same reading of the rows, nothing painted or written), so
it still joins the work at the work's load, now without the write.

Measured on frozen 10.43 vs 10.44:
- **10.43, real headless Edge, untouched W 135 × 5:**
  - after a reduce it became 200;
  - after a hold, or Set 1 ticked off again, it became 205;
  - after an increase, 210;
  - after a swap, the replacement's 60.
  - It moved the same before, between and after the working sets. Typed,
    stepped and ticked warm-ups were already safe.
- **10.44:** the same taps leave every warm-up as it was. The working sets take
  the same loads with the same reps, and the strip, the coach's card and its
  announcement are unchanged.
- **Drift** (354 generated workouts on the real logger, both builds):
  - the 258 in which 10.43 never moved a warm-up are identical end to end
    (rows, coach, draft, resume, save, and everything read from history);
  - the 96 in which it did differ only in those warm-ups (186 rows, plus 10
    where the old write was still showing), in the 77 saved workouts that held
    one, and in what volume reads from them, including 10 volume records that
    existed only because of the write;
  - 0 unexplained.

Contract 244, §166.

## E47 — Reps rising at a held load read as "Performance has stalled" · P3 · PROVEN · **CLOSED in D126 (LOOP 10.43)**

Found by D125's replay study, where D49 answered "plateau" for most sessions.
Recorded, not fixed.

**What is wrong.** `detectPlateau` reads only each workout's top load. Four
workouts with no load increase are a plateau, whatever happened to the reps.
D49 then says "Performance has stalled for 4 sessions — hold the weight, or
switch to a similar exercise." An athlete adding reps at the same load, the
way BUILD asks them to, is told they have stalled and offered a swap.

**Measured, 10.42.** Bench Press at 205 for four sessions, top set 6, 7, 8 and
9 reps: `detectPlateau` returns a 4-session plateau and D49's tag is
`plateau`. In D125's study, 85% of generated sessions were tagged plateau.

**Effect on D125.** Under a plateau tag the set plan repeats the last session
and adds no rep (only BUILD adds one). That is the conservative reading, so the
workout is never pushed harder by this. It does mean that BUILD's one rep is
rarer than D49's own BUILD rule would make it.

**Why it was not fixed in D125.** The plateau rule is D49's (D122 and D123
already restated it), and changing it moves D49's answers, Progress and the
workout cards. That is its own phase, measured with the same drift study D122
and D123 used.

**Closed in D126 (LOOP 10.43).** The plateau policy is still "stalled when
none beats the first" over the last four ordinary workouts (§161, §162). What
counts as beating the first changed:
- each workout's observation now carries the reps it was lifted for: the most
  performed reps AT its heaviest performed load (D109's pairing, never one
  set's load with another's reps);
- a workout beats the first with a heavier load, or with the same load for
  more reps.

Loads that differ compare exactly as before: a heavier load always beats the
first, a lighter one never does. Reps are compared only at the same load, so
there is no conversion and no score. The change can only lift a plateau, never
add one. Nothing else moved: the window, the four workouts, D122's evidence,
D123's deload skip, D49's tiers, D47 and the phase policy.

Measured on frozen 10.42 vs 10.43, Bench Press 205 for 6, 7, 8 and 9 reps
(three working sets each):
- **10.42:** a four-session plateau. D49, Exercise Detail and the Summary said
  "Performance has stalled for 4 sessions"; Progress said Stalled; Today
  listed it; Weekly Review said Hold; the card said "stuck at 205lb"; the
  Profile counted it as stalling; D125 added no rep.
- **10.43:** BUILD, "Beat last session — aim for 10 reps at 205 lb.", on every
  one of those surfaces; no flag; D125's plan is 10 / 8 / 7.
- **Zero drift:** 300 generated histories with no E47 window (910 lifts) moved
  nothing anywhere. A digest of every plateau surface, record, XP, volume,
  score, Mastery and Recovery is 10.42's exactly.
- **Attribution:** of 156 lifts in the brief's classes, 106 moved. Every one
  was a plateau lifted where a workout matched the first's load with more
  reps. 94 became BUILD; 12, under an active deload, became the phase policy's
  "Deload week — keep 205 lb". Where a gain was followed by grinding, D47's
  "drop to 200" now reaches the athlete.

Contract 243, §165.

## E48 — After D126, D125 falls back to its program seed far more often · P4 · PROVEN · **CLOSED in D137 (LOOP 10.56)**

> **Closed in D137 (LOOP 10.56).** When D49 raises the load and nothing has been lifted at the new load in D125's window,
> D125 no longer falls back to the seed. It plans the new load from the athlete's latest ordinary session at the load D49
> judged (`newLoadProjection`):
> - Each set is one rep under what was done at the lighter load.
> - A set that reached the program's floor stays on it; a set already under the floor goes one lower, never below 1.
> - No set goes above the range's top.
>
> A session at the new load in the window still wins. With no usable session at the old load (two working sets there, or
> one when the program asks for one), or only a deload, the plan is still the seed. Nothing is written to history.
>
> The rule was chosen on D126's generated athletes, with LOOP's own D49 choosing every load:
> - **Standard cohort:** new-load error fell from 2.09 to 0.73 reps, and severe overshoot from 38.4% to 3.9%.
> - **Faster-gaining cohort:** error fell from 2.17 to 0.77 reps, and severe overshoot from 18.5% to 1.1%.
> - **Rejected:** copying the old reps (overshoots more), stepping down two, moving halfway to the floor, and every
>   variant clamped up to the program floor (as bad as the seed, because later sets at a new load fall under it).
>
> See TRAINER-CONTRACT §178 and Contract 256. The original analysis is kept below.

Found by D126's calibration replay (the D125 study re-run unchanged against
the corrected D49). Recorded, not fixed.

**What happens.** With E47 closed, D49 says INCREASE where it used to say
plateau. D125 deliberately reads no evidence at a load the athlete has not
trained in the last five sessions, so every such session starts from the
program's seed (the range's first number in every set). That seed is the least
accurate part of D125's plan.

**Measured** (120 generated athletes x 26 sessions per cohort, D49 choosing
every load; D125's rule unchanged):

| Cohort | Sessions on the seed | D125 error (reps) | Severe overshoot |
|---|---|---|---|
| standard | 4.2% → 6.2% | 0.70 → 0.76 | 2.4% → 3.6% |
| faster-gaining | 4.2% → 18.0% | 0.51 → 0.82 | 1.7% → 4.4% |

- INCREASE sessions alone: error 2.1 reps.
- Safety held: the plan never asked for more reps after a 0-in-reserve or
  failure set (0 both before and after).

**Why it was not fixed in D126.** D125's new-load fallback is its own policy
("INCREASE must not copy lower-load reps"); D126 was told not to retune D125.
A better first plan at a new load needs its own rule and its own study.

## E49 — D49 reads one set per workout, so back-off and reserve gains read as a stall · P4 · PROVEN · **CLOSED in D137 (LOOP 10.56)**

> **Closed in D137 (LOOP 10.56).** The plateau test ("stalled when none beats the first") now compares whole workouts
> through one ordered comparison (`workoutProgressionEvidence`, `compareProgressionEvidence`):
> 1. The top set first: a heavier load beats, and at the same load more reps beat. Nothing below can undo this.
> 2. Then the reserve at that top set, only when both workouts recorded it. A missing RIR orders nothing.
> 3. Then the other working sets, set for set at the same loads, only when both workouts did the same number at the same
>    loads.
>
> There is no score, no tonnage and no estimated 1RM.
> - 205: 8/6/4 → 8/8/7, and 205 × 8 at 0 → 3 RIR, now read "Beat last session".
> - A worse top set, a missing RIR, back-offs at other loads, a workout stopped short and a junk extra set all still read
>   as a stall.
>
> D49's tiers and thresholds are unchanged. Where the plateau no longer masks them, D49's own increase, reduce and
> "insufficient" answers now apply: 59 of 3,000 generated histories moved load (58 up, 1 down), all by D49's existing
> tiers. See TRAINER-CONTRACT §178 and Contract 256. The original analysis is kept below.

Found by D126's matrix. Recorded, not fixed.

**What happens.** A workout's performance in D49, for plateau, BUILD's "aim for
one more" and decline alike, is its top set: the heaviest load and the most
reps at it. Progress that leaves that set unchanged is invisible.

**Measured, 10.43.** Both read a four-session plateau, "Performance has stalled
for 4 sessions":
- the same top set with better back-offs, 205: 8/6/4, 8/7/5, 8/8/6, 8/8/7;
- the same reps with more in reserve, 205 x 8 at 0, 1, 2 and 3 RIR.

**Why it was not fixed in D126.** E47 was the top set's reps. Reading back-off
sets or RIR would change what a "session's performance" means for every D49
tier, not just plateau. That is a decision for its own phase.

## E50 — A decline from the window's first workout still reads as a stall, ahead of D47 · P4 · PROVEN · **CLOSED in D137 (LOOP 10.56)**

> **Closed in D137 (LOOP 10.56).** A plateau whose last three workouts at one load each fell short of the one before (two
> falls in a row, by E49's comparison) is a decline, not a stall. It is named "declining" on Today and on the workout
> cards, and its reason reads "Performance has declined two sessions running". It still holds the load (tag plateau,
> trend declining): the trend describes the evidence, and moving the load is D49's job.
> - The one exception is D47's own case. A decline that has also ground two sessions under the range with nothing in
>   reserve now reaches D47's unchanged reduce (`grindingBelowRange`). The finding's 8/7/6 → 5/5/4 at 0 RIR reads
>   "drop to 200 lb".
> - One bad workout, a fall then a rebound, and a fall then a match stay flat.
> - A flat plateau holds as before, even when it grinds.
> - Same four-workout window.
>
> See TRAINER-CONTRACT §178 and Contract 256. The original analysis is kept below.

Found by D126 while proving D47 works again. Recorded, not fixed.

**What happens.** Plateau is D49's first tier, and its rule is "stalled when
none beats the first". A run at one load that only falls (9, 8, 7, 6 reps)
never beats its first workout, so it is a plateau ("hold the weight, or switch
to a similar exercise"). That pre-empts D47 even when the athlete is grinding
under the range with nothing in reserve, where D47 would say "drop the load
and rebuild". It was the same in 10.42 for every same-load window.

**Measured, 10.43.**
- 205: 8/7/6, 7/6/5, 6/5/5, 5/5/4, all at 0 in reserve, range 8–12: plateau.
- D47 fires once any workout in the window beat the first: 5 → 9@1 → 7@0 →
  6@0 reads "drop to 200", where 10.42 said "stalled".

**Why it was not fixed in D126.** "Stalled when none beats the first" is the
documented policy (§161, §162), and falling loads have always read the same
way. Letting a decline pass to D47 changes what plateau means and moves
falling-load histories too. It is a product decision for its own phase.

## E51 — A warm-up row's opening load is never a warm-up load · P4 · PROVEN · CLOSED in D130 (LOOP 10.47)

Found by D127 while closing E46. Recorded, not fixed.

**What happens.** Since D127 the coach never writes into a warm-up, which is
right. Nothing else gives a warm-up row a warm-up load either. It keeps
whatever it opened with until the athlete changes it:
- **A set added and then tapped to a warm-up** opens at the working load. Add
  Set fills a new set from the last working set (D125), and turning a set into
  a warm-up changes no value (D125).
- **After a swap, a warm-up row opens blank.** The swap clears every load still
  to do (Phase B), and the coach no longer fills a warm-up. Until 10.43 it wrote
  the replacement's full working load there, which was E46.

A row left as it opened is saved as it shows, and warm-up volume counts.

**Measured, 10.44, real headless Edge.**
- After a reduce to 200, Add Set then tap: W 200 × 5.
- Swapped to Dumbbell Bench Press through `swapLogExercise`, the primitive the
  Swap sheet calls: W — × 5, with the Suggested Warm-up showing 25 / 35 / 50.

**Why it was not fixed in D127.** Add Set and the type change are D125's,
which D127 had to leave alone, and the swap's reset is Phase B's. Proposing a
warm-up load, for example from the Suggested Warm-up ramp, is a design decision
for its own phase.

**Closed in D130 (LOOP 10.47).** The Suggested Warm-up strip is now the one plan
a warm-up row comes from (`suggestedWarmupSteps` reads back what `warmupBoxHtml`
drew from `computeWarmupRamp`; no second formula). A warm-up the athlete has set
neither number of takes the strip's step for its place among the exercise's
warm-ups (`seedWarmupTargets`): Add Set tapped to Warm-up is W 80 × 5 under
80 / 125 / 165, three are 80 × 5 / 125 × 3 / 165 × 2 in any order of taps, a
swap leaves 25 × 5 under the replacement's 25 / 35 / 50. Past the plan a
warm-up repeats the last step; with no loads on the strip (a lift LOOP gives no
Suggested Warm-up, or no working load yet) it holds no load rather than the
working one. A warm-up the athlete set either number of is theirs; resuming a
workout never refills; the coach still never writes a warm-up. Contract 247;
TRAINER-CONTRACT §169.

## E52 — Common spellings of lifts the registry does not know have no drawing · P4 · PROVEN · OPEN (narrowed in D129: one spelling drawn, three held)

Found by D128's audit of the owner's backups. Recorded, not fixed.

**What happens.** Exercise Mastery's leader cards (and every other surface that
shows an exercise picture) can only show a drawing LOOP makes for the name. A
name that is neither one of the 97 catalogued exercises nor one of the 80
uncatalogued names LOOP draws has none, and LOOP's rule is to show nothing
rather than a figure for a movement it is not. On the Mastery podium such a
card keeps its tier badge in the picture's place.

**Measured, 10.45, the owner's backups (read-only).**
- 2026-08-29: of 5 ranked exercises 3 have a drawing. Chest Press (the #1) and
  Shoulder Press have none: the registry's names are Machine Chest Press and
  Dumbbell Shoulder Press, so they resolve to no exercise at all.
- 2026-08-30: 9 of 9 have a drawing.
- The brief's own long-name examples, Single-Arm Cable Lateral Raise and Rear
  Delt Cable Fly, have none either.

**Why it was not fixed in D128.** Reaching a drawing for a spelling is exercise
identity (aliases, fuzzy matching), which D91 / D96B own and D128 was told not
to touch. It is the same gap in the workout, the picker and Exercise Detail.

**D129's audit, spelling by spelling (LOOP 10.46).** Each was checked against
the registry, the art table and the drawings themselves, not against the English.
- **Single-Arm Cable Lateral Raise: DRAWN (two exact spellings).** The registry's
  Cable Lateral Raise is a Cable exercise, and its drawing is the one-arm raise
  (a single handle on one wrist, the pulley low on the opposite side: its own
  cue). Same movement, same equipment, same one arm. The art table already holds
  the pattern (single-arm db row, wide-grip lat pulldown): a name that reaches a
  drawing and nothing else. The hyphenated and the unhyphenated spelling were
  added, each by name. It is NOT an identity alias: that would merge two Mastery
  entries and put the exercise's muscles into Muscle Mastery while records stay
  per name.
- **Chest Press: HELD.** The registry's movements named "chest press" span
  Dumbbell (Dumbbell Bench Press, by "dumbbell chest press") and Machine (Machine
  Chest Press, Incline Machine Press), and the art table has a band one: a family,
  not an exercise. The equipment catalog names the MACHINE "Chest Press", but it
  also names a machine "Lateral Raise", which is the DUMBBELL exercise in the
  registry: equipment names are not exercise identity.
- **Shoulder Press: HELD.** Barbell (Overhead Press, by "shoulder press barbell"),
  Dumbbell, Machine and Smith share the name: a family.
- **Rear Delt Cable Fly (and Cable Rear Delt Fly): HELD.** The registry's rear-delt
  movements are Dumbbell (Rear Delt Fly) and Machine (Reverse Pec Deck), and no
  rear-delt drawing has a cable in it. Either drawing would show equipment the
  athlete did not use. A cable drawing is new art, which D129 may not make.

**Still open: the three held spellings.** The owner's own data cannot decide
them (the 2026-08-29 backup has Chest Press at #1 and Shoulder Press). If Chest
Press always means the machine in this gym, a one-line drawing-only name is the
safe way to say so; an exercise alias would merge Mastery with Machine Chest
Press and is a separate decision.

## E53 — A Mastery card for a merged spelling is drawn as the canonical exercise but opens the page under the spelling first logged · P4 · PROVEN · CLOSED in D129 (LOOP 10.46)

Found by D128's audit of the exercise-art lookup. Closed by D129.

**What happens.** Four exercises are logged under a spelling that shares a
canonical id with another exercise yet has its own drawing: Pendlay Row (Barbell
Row), T-Bar Row (Machine Row), Walking Lunge (Lunge) and Kettlebell Goblet Squat
(Goblet Squat). Mastery counts them as the canonical exercise, so the card is
named, and now drawn, as that exercise. A tap opens Exercise Detail by the
spelling first logged (D86's rule), so the page is titled, and drawn, as the
spelling.

**Measured, 10.45.** Six Pendlay Rows and no Barbell Row: the card reads
"Barbell Row" with the Barbell Row drawing; its page reads "Pendlay Row" with the
Pendlay Row drawing. The title disagreement is 10.44's; the drawings now agree
with the card's name, not with the page's.

**Why it was not fixed in D128.** Which name an exercise should carry when two
spellings share one id is an identity decision, and navigation was not to
change.

**It was wider than recorded, and the record's "first logged" was wrong.** The
whole class is any spelling that is not the card's own name: DB Shoulder Press
(the Balanced plan's own name for Dumbbell Shoulder Press) opened a page titled
DB Shoulder Press under a card named Dumbbell Shoulder Press; a T-Bar Row opened
under a card named Machine Row. And loggedName is the spelling met FIRST in
newest-first order, i.e. the one logged most RECENTLY, however little of the
movement it was: Barbell Bench Press 10 sessions and Bench Press 2 newer opened
Bench Press with 2 of the movement's 12.

**What D129 did.** A card is a movement; Exercise Detail is a lift (records,
trends and D49 are read by the name logged, Contract 172 section 95), and no
phase may merge those. So the tap now goes through openMasteryExercise: it opens
the lift the athlete logged MOST under the movement (a tie: the movement's own
name, then the lift logged most recently), and the page wears the card's title
and drawing, with "Logged as <name>" under the title when the lift is another
name. Nothing is renamed, merged, recomputed or stored. A lift opened from
Strength, Weekly Review or Log is exactly what it was.

## E54 — A movement logged under two names has two Exercise Detail pages · P4 · PROVEN · OPEN

Found by D129's navigation audit. Recorded, not fixed.

**What happens.** LOOP's registry merges the spellings it knows into one movement
for Mastery (and for muscles); records, Strength, the trend, D49 and Exercise
Detail read a lift by the name logged (D96B, Contract 172 section 95). An athlete
who has logged Bench Press and Barbell Bench Press has one Mastery card and two
lifts. After D129 the card opens the larger lift, titled as the card is; the other
lift's page is reachable only from Strength or Log, and the page's own "Mastery
counts 14 sessions" note is the only sign of it.

**Why it was not fixed.** Showing one page for both means merging records, D49 and
the trend across spellings: a change to PR identity, which D129 was told not to
make. It is a product decision.

## E55 — An unmapped movement's Mastery card is titled with the spelling logged most recently · P4 · PROVEN · OPEN

Found by D129's navigation audit. Recorded, not fixed.

**What happens.** For a name the registry does not know, getExerciseMastery's
displayName is the first spelling met in newest-first order. An athlete who logged
Chest Press 8 times and, most recently, "chest press." 6 times sees a card titled
"chest press."; the page opened from it (the larger lift, Chest Press) wears that
title and says "Logged as Chest Press". Choosing the most-used spelling instead
would change displayName, which is the ranking's tie-break, so it is Mastery's
own phase.

## E56 — Resuming a workout redraws a shortened Suggested Warm-up as the full ramp · P4 · PROVEN · CLOSED in D131B (LOOP 10.51)

Found by D130 while mapping where the Suggested Warm-up is drawn. Recorded, not
fixed.

**What happens.** D47 shortens the strip to its one acclimation step ("Warm-up ·
already prepared") when the session has already worked up to the load on the
same movement pattern: a Close-Grip Bench Press after Bench Press done at 205
shows 110 × 2 alone. `restoreDraftToSheet` rebuilds every exercise, and draws its
strip, before it puts back which sets were done, so `sessionPreparation()` sees
nothing done yet and the resumed strip is the full 55 / 80 / 110. The rows keep
what they held (resuming never refills, D130), so after a resume the strip and
the warm-ups LOOP filled from it disagree until the next warm-up change.

**Measured, 10.46 and 10.47, the vm logger.** Before the resume: "Warm-up · already
prepared", 110 × 2, warm-ups W 110 × 2 twice. After: "Suggested warm-up", 55 / 80 /
110, the same warm-ups.

**Why it was not fixed in D130.** The order of the restore is D88's and the
strip's rule D47's; D130 was told to restore active-session truth exactly and
add no reseeding on resume.

**What D131 measured (stopped before implementation).** The strip is drawn only at
events — when the row is created (detached from the logger, so D47 can never
shorten it there), when the first working load of a row LOOP did not prescribe
is typed or stepped, and when the exercise is swapped — and is never redrawn when
a set is done. So the live strip is D47's answer at its last draw, not the
session's: two drafts with the same facts were shown "already prepared" and the
full ramp (a Close-Grip Bench Press typed after vs before the bench work; an
Incline Bench Press swapped away and back after the bench work vs never
swapped). A resume cannot re-derive what was shown without recording when it
was drawn. D131A also measured a Bodyweight switch leaving a load ramp on screen
(toggleBW redraws nothing) that a resume draws from the row as it now is; 10.47
and 10.48 alike. Held for D131 (Option C: derive the strip everywhere).

**Fixed in D131B (LOOP 10.51), with E58.** The strip is derived, never remembered:
- `refreshSuggestedWarmups` asks D47's own `warmupBoxHtml` again for every exercise, at the anchor the row was first drawn
  with (`suggestedWarmupAnchor`: the prescription, else the first working set's load).
- It runs whenever a fact D47 reads changes, and once at the end of a resume, after the sets are back.
- The resume refresh writes the strips only. No row is filled (`{ reconcile: false }`), and nothing is added to the draft.
- Measured: the brief's Close-Grip resumes as "Warm-up · already prepared" 110 × 2, with rows, owners and rxLoad exactly as
  captured and no `progressionFor` call.
- Live and resumed agree in all 17 D131 classes and in 14 generated workouts, after one resume and after two
  (Contract 251, 4, 32 and 36).
- The fact-identical pairs that differed (Close-Grip typed after or before the bench work; Incline swapped away and back or
  never swapped) now read alike (Contract 251, 35).
- **Limit:** a draft written by 10.50 or earlier may hold warm-up rows LOOP filled from the stale strip. They resume as they
  were, under the current strip, until the next warm-up change refills them (Contract 251, 32).

## E57 — Resuming a workout gives an exercise added by hand a prescription, and re-plans a prescribed one · P3 · PROVEN · CLOSED in D131A (LOOP 10.48)

Found by D131 while mapping the restore; closed by D131A.

**What happened.** `restoreDraftToSheet` asked `progressionFor` again for every
row. The draft carried every other prescription fact — the plan's targets and
starting weight, the slot, D125's rep plan, the effort — but not the working
load, so the resume decided it afresh:

- an exercise added by hand came back prescribed. A Dumbbell Bench Press added
  from the picker (history at 60, 50 typed) resumed with rxLoad 60, its
  Suggested Warm-up re-anchored from the athlete's 50 to 60, and the save wrote
  `rx: { load: 60 }` — against `capturedPrescription`'s own rule that an
  exercise typed in by hand gets no rx — so the execution analysis read 2
  prescribed exercises and 6 sets instead of 1 and 3;
- a freeform Bench Press likewise (none → 205, then judged);
- a prescribed lift was re-planned by the world rather than restored from the
  session: an increase to 190 came back as 185 when the resume fell inside a
  deload (`deloadActiveToday` reads today, not the session's own phase) and as
  195 after new history, with the working sets left at 190;
- a prescribed lift switched to Bodyweight lost its load (`toggleBW` keeps
  rxLoad live; the restore asked nothing for a bodyweight row).

**Measured, 10.47.** The vm logger and real Edge (a page reload, a tap on
Resume, the app's own save; frozen and live): saved `rx: null` straight against
`rx: { load: 60 }` resumed; the execution analysis 1 / 3 / 3 against 2 / 3 / 6.

**Fixed in D131A (LOOP 10.48).** The draft records the working load each row was
prescribed, or that it had none (`meta.rxLoad`, beside D125's `meta.rxPlan`:
the value or null, written for every row). A resumed row takes that record back
exactly — Bodyweight or not — and the restore asks `progressionFor` nothing.
A draft written before 10.48 has no record: a row the plan wrote (only those
carry the plan's rep target or effort) is asked as 10.47 asked it; any other
row gets no prescription, since none is proven.

**Limit (drafts written before 10.48 only).** In such a draft a row added by hand
and then swapped to a lift with history — which the swap prescribed — reads
byte for byte like one never swapped, so it resumes without the swap's load;
and a plan row there is still re-asked, so a deload or new history since the
capture can still move it, as in 10.47. Drafts written by 10.48 are exact.

## E58 — D47's "already prepared" never reaches an exercise LOOP prescribed, live · P4 · PROVEN · CLOSED in D131B (LOOP 10.51)

Found by D131.

**What happens.** A prescribed row's Suggested Warm-up is drawn once, when the
workout starts, before the row is in the logger and before anything is done;
since D125 (10.42, 9914ca5) no live path redraws a prescribed strip except a
swap. So after Bench Press done at 205 a prescribed Incline Bench Press at 135
still shows the full 55 / 80 / 110 although D47 says the session prepared it,
while the same Incline swapped away and back is shortened to 110 × 2. D47 was
built to stop repeating the whole ramp on the third lift of a session; for a
program's own exercises it has not done so since 10.42.

**Why it was not fixed.** Held for D131 (Option C), with E56.

**Fixed in D131B (LOOP 10.51).** Every strip is asked again whenever a fact D47 reads changes:
- a set done or undone, or a done set's load edited;
- a first working set's type or load, or Bodyweight;
- a rename, a removal, a swap or an undo.
D47 itself is byte-identical: the ramp, the pattern rule, the different-exercise rule, the threshold, the copy.
- After Bench Press done at 205, the prescribed Incline at 135 shows "Warm-up · already prepared" 110 × 2 at the tap that
  completes Bench Set 1.
- It returns to the full ramp when that work is undone, or its load is edited below 135.
- The warm-ups LOOP fills follow the new strip by D130's rule, but only while the exercise has no working set done. Once it
  has, no row is ever rewritten automatically. An explicit warm-up action still fills from the current strip.
- A warm-up the athlete set, a working set and the prescription are never written.
- Contract 251 (5, 14–34) and the browser QA at ten sizes measure it.

## E59 — A swap part-way through an exercise added by hand gives it, and its replacement, a plan · P3 · PROVEN · **CLOSED in D135 (LOOP 10.54)**

> **Closed in D135 (LOOP 10.54).** `splitRowForSwap` now divides only a plan the row already has. A row with a planned set
> count (`targetSets`) splits exactly as before: finished part re-scoped to the sets done, replacement given the sets still to
> do and the original's slot. A row without one (added by hand, freeform, or a manual full swap) gets no set count on either
> part. `addLogExerciseRow` derives a slot only from a set count, so no slot follows: no slotName, no "Instead of … · Undo",
> no `rx.sets`, no `planned`.
> - Measured on 10.53: freeform Close-Grip Bench Press, Set 1 done, swapped to Dumbbell Bench Press, analysed as
>   2 prescribed exercises and 4 prescribed sets (Session Score 100). Now: 0 prescribed sets, not scored. That is the same
>   analysis as a freeform workout where Close-Grip was fully swapped.
> - The replacement keeps the load a manual swap already gives it (`rxLoad`, saved as `rx.load`). That is exactly what a
>   manual full swap does, so a manual swap now means one thing whether it happens before Set 1 or after it.
> - A manual split offers no plan Undo, as a manual full swap offers none. A program split and its Undo are byte-for-byte
>   10.53.
> - No new field, no stored workout rewritten. 16 DATA_KEYS, schema 1, trainer 0.1.1-shadow.
>
> See TRAINER-CONTRACT §176 and Contract 254. The original analysis is kept below.

Found by D131A while mapping where an exercise's prescription comes from.

**What happens.** A mid-exercise swap splits the row (`splitRowForSwap`): the
finished row is re-scoped to what it did (`targetSets` = the sets done) and the
replacement is created with `targetSets` = the sets still to do, which also
gives it a slot named after the original. For a row the plan wrote that is
Phase B's design. For an exercise the athlete added by hand there was no plan:
measured on 10.47, a freeform Incline Dumbbell Press with Set 1 done and then
swapped to Dumbbell Bench Press saves the finished row with `rx: { sets: 1 }`
and the replacement with `rx: { sets: 2, load: 60 }` and
`planned: { name: 'Incline Dumbbell Press' }`, so a workout with no
prescription at all is analysed as 2 prescribed exercises and 3 prescribed sets.

**Not the resume.** This is the live split; D131A restores it exactly as it was
captured (10.47 and 10.48 alike).

**Why it was not fixed.** D131A was scoped to resume provenance; the split is
Phase B's swap rule.

## E60 — Five dense controls are narrower than 44px on small phones · P4 · PROVEN · OPEN

Found by D132's browser QA, which measures every visible control at ten sizes.
It measured all five identically on frozen 10.48, so D132 did not cause any of
them.

**What happens.** Each is a row of equal columns that has to fit the width:
- **Workout progress dots.** One dot per exercise, plus warm-up. They are
  34–40 px wide with 8 exercises on any phone.
- **Weekly volume chart.** Its tappable week bars are 27 px wide at 390 px.
- **Calendar day cells.** About 37 px at 320 px and 43 px at 360 px.
- **Today's week strip.** The seven day tiles are 36, 42 and 43.x px wide at
  320, 360 and 375 px (65 px tall).
- **Rank's rail.** Its eight segments are 36, 41 and 43 px wide at 320, 360 and
  375 px (44 px tall). Rank is D113 and protected.

Every one of them has a full-size way to the same place:
- the workout dock's Previous / Next;
- the week list;
- the Recent list and the month arrows;
- the day card's own actions;
- Rank's swipe.

**Why it was not fixed.** D132 changes no layout geometry that other contracts
pin (the D97/D113 width budgets, the D80A-era day-strip gestures). A 44px column
needs either fewer columns or a hit area that overlaps its neighbour. Both are
interaction decisions, not visual ones.

## E61 — What's New lists every release's full notes in one scroll · P4 · PROVEN · OPEN

Found by D132's density audit: about 81 screens at 390 × 844, every entry
expanded.

**What happens.** The newest entry is the one an athlete opens the page for. The
other 108 sit fully open beneath it.

**Why it was not fixed.** Collapsing older entries changes the page's renderer
(`renderUpdatesList`). D132 is a visual release with zero renderer drift
(Contract 249, 2–3).

## E62 — Live, D47's preparation ignores the order work was done in, and an exercise's own heavier work removes its own shortening · P4 · PROVEN · **CLOSED in D136 (LOOP 10.55)**

> **Closed in D136 (LOOP 10.55), through applicability, not recalibration.** The Suggested Warm-up answers a question asked
> before an exercise's work: what preparation is still to do. It is now shown only while that is still the question: until
> the exercise's first working set is done (`exerciseWorkBegun`, D131B's one boundary). From that set on the strip is
> retired: hidden, out of the accessibility tree, with nothing in its place. Untick that work, or turn it into a warm-up,
> and the strip returns with D47's answer as it is at that moment.
> - Later work can no longer change what an exercise under way shows. Measured on 10.54: Bench, under way, read "Warm-up ·
>   already prepared 165 × 2" once Incline was worked later at 225. Now Bench shows nothing from its first set on.
> - An exercise's own heavier work can no longer flip its advice. Measured on 10.54: Close-Grip went from "already prepared"
>   110 × 2 to the full 90 / 135 / 180 after its own set at 225. Now the strip retires at that set.
> - Exercises not yet begun stay fully live. Work done before an exercise begins is the only work that can shorten what it
>   shows, so the order is right without LOOP recording one.
> - D47's formula, patterns, threshold, ramp and different-exercise rule are unchanged. The strip is still derived while
>   hidden, because D130's explicit warm-up actions read their steps from it. No timestamp, snapshot or flag is stored.
>
> See TRAINER-CONTRACT §177 and Contract 255. The original analysis is kept below.

Found by D131B. D47 is unchanged; what is new is that its answer is now shown as it stands, instead of as it stood when a
row was drawn.

**What happens.**
- `sessionPreparation` takes, per movement pattern, the heaviest completed set of the session, whenever it was done.
- `generalPrepSatisfiedBy` refuses that evidence when it is the exercise's own.

So, live:
- an exercise finished FIRST reads "Warm-up · already prepared" once a later exercise of its pattern works heavier;
- an exercise that was shortened goes back to its full ramp as soon as its own work becomes the session's heaviest.

**Measured (vm, Contract 251, 20; D131 class L).**
- Bench Press 205 × 3 done, then Close-Grip Bench Press typed 135: Close-Grip shows "already prepared" 110 × 2.
- Close-Grip then completes a set at 225:
  - its own strip is the full ramp of its new anchor (90 / 135 / 180);
  - Bench Press, finished before Close-Grip began, reads "Warm-up · already prepared" 165 × 2, "you already worked up to
    225 lb on Close-Grip Bench Press".
- No row changes in either: both exercises' work had begun. History is untouched.

**Why it was not fixed.** The evidence D47 selects, and that order does not matter to it, is D47's policy, and D131B was
told not to retune D47. For the owner: should preparation count only work done before an exercise starts, and should an
exercise already under way keep the strip it started with?

## E63 — An active workout's time is the wall clock since it was opened, so one left open reads "492 min" and saves those hours as training time · P3 · PROVEN · **CLOSED in D134 (LOOP 10.53)**

> **Closed in D134 (LOOP 10.53).** A workout's start → finish span is shown as its time only while it is at most four
> hours, or three times its plan when that is longer (`workoutSpanLimitSec`, inside D105's `workoutElapsedSeconds`). Past
> that, a finished workout reads as D105.1's estimate on every surface. A workout in progress says when it was started
> ("Started 8h ago", "Started yesterday", "Started Aug 28"), on Today and Train alike.
> - Nothing is stored and no timestamp is rewritten.
> - Every span of four hours or less reads as before.
> - The 492-minute workout now reads "Started 8h ago" while open, and "~N Est. minutes" once finished.
>
> Options A and B, as recommended. C and D (active time, a workout pause) are not built. See TRAINER-CONTRACT §175 and
> Contract 253. The original analysis is kept below.

Found by D133, from the owner's iPhone view of the Resume card ("492 min").

**What happens.**
- `startTemplateLog` and `openFreeformLog` stamp `pendingDraftStartedAt` once, when the workout is opened.
- `captureActiveDraft` keeps it as `startedAt`. `restoreDraftToSheet` puts it back: a resume never restarts it.
- `renderResumeBanner` draws `max(1, round((now − startedAt) / 60 000))` minutes on Today's "Workout in progress" card and on
  the Train tab's resume row. Nothing is subtracted for a backgrounded app, a locked phone, a closed PWA or sleep.
- There is no pause for the workout. Only the rest timer pauses.
- `saveLog` writes `startedAt` and `endedAt = now`. `workoutElapsedSeconds` returns that span whenever `startedAt` falls
  on the workout's own date, and `workoutTimeOf` calls it an ACTUAL duration (D105 / D105.1). It is the Summary's main stat.
  A span is refused only when its start date is not the workout's date. That date is stamped when the workout is opened and restored from the draft, so a workout left overnight keeps its start date and passes the check.

**Measured (Contract 252, 31–34).** Opened at 09:00, resumed at 17:12:
- the card reads "492 min · …";
- the restored workout still carries the 09:00 start;
- finishing it the same day saves 29 520 s, read back as an actual duration.

**Why it matters.** "492 min" is arithmetically what the code says, but a person reads it as how long they trained. A workout
left open over lunch, or all day, is then a wrong number on the card and a wrong Duration in history.

**Why it was not fixed.** Every fix needs a rule the repository does not have, and D133 was told not to invent one: which time
counts as training time, and what an old unfinished workout should say.

**Options.**
- A. Presentation only. Past a threshold the card says when it was started ("Started 8 h ago", "Started yesterday") instead of
  "N min". Needs a threshold and wording. No data changes; the saved duration is untouched.
- B. Saved duration only. `workoutElapsedSeconds` treats a span above a ceiling as unknown, so the Summary falls back to its
  estimate, the way it already does when the start date is not the workout's date. Needs a ceiling.
- C. Active time. Sum the foreground intervals, or cap each gap between logged sets. Needs a per-set timestamp or a visibility
  log: new stored fields.
- D. A workout pause. An explicit control and a saved paused total. New draft fields, new UI.
- E. Do nothing.

**Recommendation.** A and B together, as one small phase: say plainly that an old workout was started hours ago, and stop
presenting an implausible span as measured. Both need no new storage, and neither invents pausing. Leave C and D until the
owner decides what "workout time" means.

## E64 — On a physical iPhone the workout's Previous / Skip row stood well above the bottom edge, which the headless geometry tests could not see · P3 · PROVEN (by the owner's screenshot) · **CLOSED in D142C (LOOP 10.65) — accepted on the owner's physical iPhone (10.64's low dock); the temporary diagnostics removed**

> **D142C — CLOSED on the owner's physical iPhone.** The owner reviewed LOOP 10.64 on the installed Home Screen iPhone and
> reported it good: the workout's navigation sits where it should, Previous / Skip / Next are whole and usable, and the large
> empty band inside the workout is no longer the problem. That review is the closure authority. The acceptance was visual; no
> diagnostics readout was sent with it, and none was asked for again. Headless QA never reproduced the phone and proves only
> that 10.65 draws the workout exactly as 10.64 does.
> The evidence chain: headless geometry (D133, D138) measured the dock at the bottom of a viewport that was not the phone's;
> the hidden readout (D138.1) measured the short standalone viewport on the phone (screen 912, layout and visual viewport 844);
> the full-canvas attempt (D138.2) was cut off at 844 and withdrawn (D138.3); the Paint test showed the page cannot paint below
> about 844 there; D142B's low dock keeps the buttons inside that boundary, and the owner accepted it.
> ROOT BOUNDARY: on the affected installed iPhone the usable web viewport is shorter than screen.height, and LOOP cannot paint
> its workout controls below it. PRODUCT FIX: D142B places the workout dock at the lowest position LOOP can safely own in that
> state (8px above the viewport's bottom), and pays the safe-area inset everywhere else. The upstream cause is not proven here:
> WebKit bug 301108 is context, not proof. LOOP did not fix iOS, and the strip below the viewport is still not paintable.
> 10.65 removes the temporary Viewport Diagnostics (the seven-tap trigger, the panel and readout, Capture / Copy / Move / Hide /
> Paint, the probes, the event log and its session flag). D142B stays as it shipped (TRAINER-CONTRACT §188).

> **D142B — open; the paint boundary is classified, and a workaround awaits the owner's check.** The owner ran the Paint test on
> the installed app (screen 912; innerHeight, html.clientHeight and the visual viewport 844, offsetTop 0; 100vh = 100lvh = 912;
> 100svh = 100dvh = a fixed 100% = 844; safe area top 68, bottom 34). The three 830 bars (<html>, <body>, the workout) were visible
> and none of the 850, 875 or 900 bars were. So the page cannot paint below about 844 on that phone: the 68px from there to the
> glass is not LOOP's to draw in. That is why 10.58's dock, laid out to 912, showed only its top edge. The upstream cause is not
> proven here. 10.64 stops paying the 34px home-indicator inset inside the paintable area in exactly that state (the app
> standalone, in portrait, nothing being typed, the visual viewport the layout viewport, and the screen reaching past it by the
> top safe-area inset): the dock and the empty-workout Finish bar keep their own 8px, so the buttons end at about 836 instead of
> 810. Nothing is placed below 844, no size is hard-coded, and every other device keeps the inset (TRAINER-CONTRACT §187). It
> closes only when the owner's screenshot shows Previous / Skip low and whole, with the keyboard, after rotation, Rest, the last
> set, Finish, exit and re-entry, and a Resume. The 68px below stays the platform's.

> **D138.3 — open; the 10.58 candidate withdrawn.** On the owner's iPhone, 10.58 moved Previous and Skip down to the
> bottom, but only their top edge was visible: the rest was cut off. The layout put the buttons at 828–878 inside an
> overlay 912px high, and the visible area ended at 844, so about 16px of each 50px button showed. The clip chain was
> measured in the page (TRAINER-CONTRACT §182). The dock's containing blocks are the sheet, the overlay, then the viewport.
> The pinned body is position: fixed with overflow hidden, but it holds no fixed boxes (no transform, filter, containment
> or will-change), so it is not on that chain and cannot clip the overlay. <html>'s overflow belongs to the viewport.
> The only box ending at 844 is the viewport itself. Other installed web apps report the same iOS 26 behaviour (WebKit bug
> 301108, black-translucent status bar with viewport-fit=cover): the web view is one status-bar height short of the screen,
> and no CSS paints the strip below it. 10.59 therefore withdraws the full-screen layout. The workout is again the 844px
> viewport, as in 10.57, where the owner saw both buttons whole, and the 68px band below returns. The readout gains a
> measured clip chain and a paint test (bars drawn by <html>, <body> and the workout at 830/850/875/900) so the phone can
> confirm the clip owner. Remaining routes, each the owner's call: an opaque status bar (iOS reads it only at install, so
> the Home Screen app must be backed up, removed, re-added and restored), or waiting for an iOS fix.

> **D138.2 — fix candidate, NOT closed.** D138.1's readout, run on the owner's installed iPhone app (display-mode standalone,
> navigator.standalone true, DPR 3, safe area top 68 / bottom 34), measured the cause. The screen is 912px tall and so is the
> large viewport (100lvh and 100vh = 912), but the settled layout viewport is 844: innerHeight, html.clientHeight, the visual
> viewport (offsetTop 0), a fixed 100%, 100dvh, 100svh and -webkit-fill-available are all 844. The overlay, the sheet and the
> dock all ended at 844, so screen.height − dock.bottom = 68 while visual-viewport bottom − dock.bottom = 0. The workout opened
> at 912 for a moment and then settled to 844, and did so again after each rotation. The keyboard was not the cause: the gap was
> there before any field was touched, and after the keyboard closed the viewport was back to 844 with offsetTop 0.
> 10.58 sizes the installed workout from the large viewport at rest (height 100lvh, 100vh where lvh is unknown) and returns to
> inset: 0 only while a field that types has focus (TRAINER-CONTRACT §181). No length is added. It closes only when the owner's
> phone shows the band gone: screen − dock ≈ 0 at rest, the safe bottom ≈ 34, the keyboard usable, and the full canvas back
> after the keyboard closes and after rotation.

> **D138.1 — still open.** A new screenshot from the owner's iPhone, taken on 10.57, still shows Previous / Skip well above the
> physical bottom with a large dark band beneath. D138's change did not fix it on the phone; its CSS stays (it moved nothing in any browser
> that could be measured), and no second fix was attempted. Instead 10.57 now carries a temporary, hidden instrument (TRAINER-CONTRACT §180):
> seven taps on the version line in Settings open Viewport Diagnostics, which measures, on the installed PWA itself, the screen, the layout
> viewport, the visual viewport, the safe-area insets, every workout box and the gaps between them, before, during and after the keyboard.
> No cause is inferred here. The next phase (D138.2) starts from the phone's own numbers.

Found by the owner on a real iPhone, after D133. In the active workout (Core, Ab Crunch Machine) the Previous / Skip row stood well above
the physical bottom, with a band of empty dark ground beneath it. That screenshot was not available to the session that took this on.

**What D133 measured, and why it passed.** The dock's bottom edge against `innerHeight`, in headless Edge with a CDP safe-area override. Both
are the layout viewport, so the dock was at the bottom whatever the phone's real screen did. That is a true measurement of a different
question. It cannot see a layout viewport that is not the screen, a pinned page that is taller than it, or a height that resolves to
something else on WebKit.

**What was found in the shell (measured, headless).**
- The sheet's height was `100%` of the fixed overlay, under a `max-height: 100%` that three other rules had capped before (D60, D100).
  Correct only if that percentage resolved to the whole screen.
- While any page or sheet is open the app pins `<body>` (`position: fixed`), but the pinned body kept the page's own clearance under the
  tab bar (84px + the inset) and its page height: 1,087px on an 852px screen, 979–1,402px in the cases measured. Slack the workout
  covers and never needed.
- Neither was reproduced as a gap: in headless Edge the dock was at the bottom in 10.56 and is in 10.57.

**What D138 did.** The sheet is now the overlay's own box (absolute, all four insets 0, no height cap), and the pinned page is the screen
and reserves nothing while the workout is open. CSS only; see TRAINER-CONTRACT §179 and Contract 257. The real-browser rig now measures
the dock against the VISUAL viewport and asserts the structure.

**Why it is HELD, not closed.** No WebKit, no iPhone and no screenshot were available to the session, so the cause on the phone is not
proven and the fix is not either. It closes when the owner confirms on the phone that the row sits at the bottom with only the
home-indicator space beneath it, with the keyboard, in landscape, after exit and re-entry, and after a Resume.

**If the gap is still there.** Do not widen the CSS. Get the facts that decide it: the iOS version; whether the app is launched from the
Home Screen or a Safari tab; whether the keyboard was used before the screenshot; and a screenshot of Today and of the workout in the same
state. A `visualViewport.offsetTop` left over after the keyboard closes, or an iOS 26 viewport change, are the candidates the CSS cannot reach.

## E65 — Setting what a day holds on a running program reaches the program only from next Monday, and a paused program not at all · P3 · PROVEN · **CLOSED in D144 (LOOP 10.67)**

> **D144 — closed.** Reproduced on 10.66 through the athlete's own day sheet (`setDayValue` → `setScheduledCategory`).
> A day set to another session, to rest or from rest, on a running program became a D51 revision effective next Monday,
> so this week's day kept what it held while the sheet already showed the new choice. A paused program was not written at
> all, so resuming brought the old session back. Because the plan layer changes at once, three readers also restated a
> day already over:
> - This Week dropped a missed day's mark once the day was set to rest, and marked a rest day already over as missed once
>   it was set to a workout. A Change day that waits (D143) dropped the mark the same way.
> - The missed-yesterday banner forgot a skipped session set to rest, and invented one for a rest day set to a workout.
> - The rest-day "Next" named the category's first workout, not the program's own session (Push A over a program's
>   Push B).
>
> 10.67: the same rule as Change day. The change takes effect TODAY when this week's occurrence of the day is still
> ahead:
> - its date is today or later, and not inside a pause;
> - no logged workout fulfils that occurrence;
> - nothing is under way on it today;
> - D43's matcher pairs every logged workout with the same date with and without the change.
>
> Otherwise it takes effect next Monday, as before. The session a day is given is chosen exactly as before. Completed,
> missed and rested days already over never change, and nothing in the log is rewritten. A paused program is written and
> stays paused. A change already waiting for next Monday takes the new day too, so it cannot bring the old session back.
> This Week's mark for a day already over, the missed-yesterday banner and the rest-day "Next" read the program. A day
> whose change waits shows "From next week: …" on its card. TRAINER-CONTRACT §190, Contract 268.

Found by D143's trace of the day-edit sheet, which E27 did not cover. The sheet has two actions:
- **Move this day** (Change day), which D143 fixed.
- **Set what the day holds**: the category buttons, `setDayValue` → `setScheduledCategory`.

The second still writes the plan layer at once. It writes an active program only as a D51 revision effective next
Monday, and does not write a paused program at all. Since D143 every program surface reads the program, so all of them
agree. But a day set to Legs today still holds its old session this week. Resuming a paused program brings back the old
category, while the plan layer and D44 keep the new one.

**Why it was not fixed in D143.** The brief targeted E27 (moves) alone. Whether a change of session (rather than of
day) should reach the current week is its own decision. A new category can collide with sessions already trained this
week, which a swap never introduces.

## E66 — A Studio change set to start tomorrow is undone next Monday when another change is already waiting for next Monday · P3 · PROVEN · OPEN

Found by D144's audit of pending revisions. Program Studio offers "From next week" and "From tomorrow" (§77). A change
"From tomorrow" is recorded as a revision dated tomorrow, built from the program's latest plan. A revision already dated
next Monday is left as it was, without the new change. On that Monday it takes over, and the Studio change disappears.

Measured on 10.66 and 10.67 (the same in both). On Wednesday 23 Sep, Monday is set to Core; that change is already over
this week, so it waits for 28 Sep. Then Studio sets Friday Legs → Push "From tomorrow". Friday 25 Sep holds Push, but
Friday 2 Oct holds Legs again. The revisions are 09-14, 09-24 and 09-28.

**Why it was not fixed in D144.** The day sheet's own changes cannot meet it:
- a change applied today carries itself into a waiting revision (`setProgramDayFrom`);
- a waiting change replaces the one revision next Monday already has.

The Studio path (`reviseProgramPlan` → `addProgramRevision`) is its own explicit effective-date choice, which the brief
kept as it is. The fix belongs there, as the same carry-forward rule.

## E67 — The Log calendar and D44 consistency judge every past week by today's plan, so a day's change rewrites past weeks · P3 · PROVEN · **CLOSED in D145 (LOOP 10.68)**

> **D145 — closed.** Reproduced on 10.67 through the athlete's own edits (the day sheet, Change day, Studio). On
> Wednesday 23 Sep, setting Tuesday to Push turned every past Tuesday of D44's twelve weeks into a missed day in D44, the
> Log calendar, its day line and the Weekly Review. That included the program's own rest Tuesdays (1, 8, 15 Sep), and
> D44's planned total rose 34 → 46. Setting Tuesday to Rest erased the program's missed Tuesdays. A program whose
> Tuesdays had been Push, then Pull, then Rest was judged by today's plan even with no edit at all. A finished program's
> weeks were restated the same way. Root cause: computeConsistencyData, renderHistoryCalendar and renderSelectedDay
> read `schedule[weekday]` for every date, and planDayIsSuspended asked the program active now.
>
> 10.68: a past date a program covered is judged by that program's plan in force on that date (D51 revisions,
> programPlanOn) and by its own pauses (D90). This holds whatever the program's status now: running, paused, finished, or
> left for a later program. A program covers its own grid, from its start date to programEndDate (D89, D90).
> - One resolver, planTargetOn, answers D44, the calendar, the day line and planDayIsSuspended, so the Weekly Review
>   inherits it.
> - Dates no program covers keep the plan layer exactly as before (E70). So do dates two programs both cover (E69).
> - Nothing is stored. The revision writers, D43, D44's formula and window, and the calendar's completed state are
>   unchanged.
>
> TRAINER-CONTRACT §191, Contract 269.

Found by D144. D44 consistency and the Log calendar (D27, D99.3, D108) read the plan layer (`schedule`) as the plan for
every past date. D44 says so: it is a target, not a historical record. Any day edit therefore restates every past week
for that weekday, whether the edit is a Change day or a category change, and whether it took effect today or waits.

Measured on 10.66 and 10.67 (the same in both): setting Tuesday to Push on Wednesday 23 Sep turns September's four past
Tuesdays from rest days into missed days in the Log calendar, and D44's planned total rises from 34 to 46. A running
program knows better: its D51 revisions date every plan. In D144, This Week's marks and the missed-yesterday banner read
the program for exactly this reason. Progress's consistency and the Log calendar still read the plan layer.

**Why it was not fixed in D144.** D44 and D108 are protected policies. Judging past weeks by a running program's dated
plan, or by a recorded history of the plan layer, changes what consistency means. That is an owner decision.

## E68 — The day sheet's category choices are not buttons and show the selected one by colour alone · P4 · PROVEN · OPEN

Found by D144's mobile QA of the day sheet. The eight category choices and Rest Day are `<div class="cat-opt">` with an
`onclick`:
- no `role="button"`, no `tabindex`, no `aria-pressed`;
- a keyboard cannot reach them, and a screen reader is not told which one the day holds;
- the selected choice differs only in border, background and text colour (`.cat-opt.sel-*.on`).

Their size is fine (at least 44 px tall at every size measured).

**Why it was not fixed in D144.** The brief kept the sheet's design as it is, and no state D144 introduced needs it. A
fix is a markup and style change to the sheet: real buttons with `aria-pressed`, and a selected mark that is not colour
alone.


## E69 — A date two programs both cover has no recorded owner, so it is still judged by today's plan · P3 · PROVEN · OPEN

Found by D145.

**How an overlap arises.** A program covers its own grid, from its start date to programEndDate. Building a new program
while one is still running makes the new one active, but the old one keeps its status and its grid. Its remaining weeks
and the new program's first weeks then cover the same dates.

**What D145 does with them.** LOOP does not record when one program took over from another, and the active program can
be switched back later. So D145 (planTargetOn) does not choose an owner for those dates. It keeps them on the plan layer,
exactly as 10.67 judged every date. Their past can still be restated by a day edit made today (E67's old behaviour, on
those dates only).

**Measured on 10.68** (Contract 269, check 16): program A runs 31 Aug for 8 weeks; program B starts 21 Sep and is
active. 22 Sep is covered by both and answers from the plan layer. A's own earlier dates answer to A.

**Why it was not fixed in D145.** The brief asked for no invented precedence. Settling it means either:
- recording when a program becomes or stops being the athlete's program, which is a new stored fact; or
- an owner decision on precedence (for example, the program that started most recently).

## E70 — Dates no program covered are still judged by today's weekly plan, so a day's change restates them · P3 · PROVEN · OPEN

> **D147:** the days after a program's end, until it is completed, are now that program's own, with nothing scheduled (E71,
> §193). E70 remains for the weeks before a program began, the days after it was completed, and every date with no program.

Found by D145. For dates no program covers, the plan layer (`schedule`, the athlete's weekday plan) remains the only
target:
- the weeks before a program began;
- the weeks after it ended;
- every date for an athlete with no program.

LOOP stores no history of the plan layer, so those dates are judged by today's plan, as D44 and the calendar always
judged them (D44 calls it a target, not a historical record). A day edit made today therefore still restates them.

**Measured on 10.68** (Contract 269, checks 1, 13, 17): on Wednesday 23 Sep, with a program begun 31 Aug, setting Tuesday
to Push leaves the program's past Tuesdays as they were. It still turns the eight Tuesdays before 31 Aug inside D44's
twelve weeks into missed days. With no program, all twelve turn.

**Why it was not fixed in D145.** E67 was about a program's dated plan being ignored. Plan-layer history does not exist,
so these dates cannot be told apart from today without recording it. That is a new stored fact (a DATA_KEY or a dated
record of schedule changes), or a policy decision about what such dates are judged against. Both are the owner's call.

## E71 — After a program's last day, while it is still the active program, Today's readers disagree about the days that follow · P3 · PROVEN · **CLOSED in D147 (LOOP 10.70)**

> **D147 — closed.** Reproduced on 10.69 through LOOP's own readers.
> - **The case.** A program from Mon 31 Aug for four weeks, whose grid ends Sun 27 Sep, still the active program.
> - **The week and day cards agreed nothing was scheduled.** On Tue 29 Sep, This Week, Today's card and each day's card
>   read rest.
> - **Four other readers named the weekly plan's Wednesday Pull A:** Today's rest-day Next, the Program screen's next
>   session, the Weekly Review's next session, and (on the final Saturday and Sunday) This Week's Up next.
> - **D44 and the Log calendar called each weekly-plan day after the end missed.** By 21 Oct that was eighteen days.
> - **On the last Sunday the rest card said "No training days set yet".**
> - **A library Push A started after the end was recorded as the finished program's workout.**
>
> 10.70 follows D38 (§61) everywhere. After its last day a program schedules nothing, and the weekly plan is not its
> continuation until the athlete completes it (or chooses another program). Changes:
> - The rest-day Next and the next-session reader stop at the program's end.
> - The rest card says "Your program’s scheduled weeks are finished", or "No sessions left in your program" on its last
>   days.
> - planTargetOn treats the days after the end as the program's own, with nothing scheduled: open-ended while it is still
>   the active program, and up to the day before `completedAt` once completed.
> - A library workout is the program's only while the program is still running (getRunningProgram).
>
> Nothing is stored, and no status changes on its own. Mark complete is unchanged. Ordinary training stays open and
> stays ordinary.
>
> TRAINER-CONTRACT §193, Contract 271.


Found by D146 (This Week 2.0), on 10.68 and unchanged by it.

**What happens.** A program whose weeks are over stays the active program until the athlete completes it. For the dates
after its end, the program's date reader (getProgramWorkoutForDate) answers `ended`, with a rest entry. Readers split on
what that means:
- **Rest:** This Week (weekOverview), Today's own card (renderTodayWorkout's category) and each day's card
  (renderOtherDayCard). They read the entry as given.
- **The weekly plan:** Today's rest-day "Next" line, the Program screen's next session (myTrainingNextSession), and D44 /
  the Log calendar. D145 has dates no program covers keep the plan layer.

**Measured** (a generated program, no owner data): a program from Mon 31 Aug for six weeks ends Sun 11 Oct. On Wed 21 Oct:
- every day of the week reads rest in This Week, and Friday's card says "Rest Day — Nothing scheduled for Friday";
- Today's rest-day card says "Next: Friday · Legs A" from the weekly plan;
- D44 calls Monday 19 Oct, a weekly-plan training day, missed.

A related facet: Today's rest-day "Next" walks the schedule only, so it names a day whose workout is already logged (Friday
logged early; This Week names Saturday).

**What D146 does.** This Week shows only what its own week shows. Up next is the first planned day the week shows, else
next week's first session; it is never a day the week reads as rest. In the case above it reads "Nothing scheduled".
Contract 270 (14b) and the D146 study (63 generated weeks; the only differences from the hero's "Next" are these cases).

**Why it was not fixed in D146.** This needs a decision on what an ended-but-not-completed program's days hold: rest
until it is completed, or the weekly plan. The fix lies in the program's readers (D143/D144's, protected in this phase),
not in This Week. Owner's decision.

## E72 — This Week's count counts trained days, not planned workouts done · P4 · PROVEN · **CLOSED in D168 (LOOP 10.90)**

Found by D146's audit of the "1 of 4" metric. Unchanged since D11 (weekOverview).

**What the count is.**
- The total (Y) is the planned training days of this week's plan: the program's week when one is running, else the
  weekly plan.
- The count (X) is the days this week with any logged workout: any category, on any day.

**What follows.**
- A rest day trained counts: a week trained beyond its plan reads "5 of 4 workouts".
- Two workouts on one day count once.
- A planned day inside a pause stays in the total and can never be done.

D44's consistency counts something else: planned sessions fulfilled, matched by D43.

**What D146 does.** It shows the same count and total. The percentage is the share of the bar the count fills, as 10.68's
bar did, so a week trained past its plan reads 100%. The brief asked that no new completion formula be invented and that
D44 not be recalibrated. Changing what This Week counts is a policy decision for the owner.

**D168.** Closed at the owner's direction in the D168 brief (show completed program sessions; a moved session must not
read as completed). This Week's count is now the week's planned workouts done as D44 pairs them — the reading the Log
calendar, the Weekly Review and adherence already gave — against the same total. A workout no planned day claims is said
beside the count as extra and never counted, so the week never reads past its plan. Two workouts on one day count once
toward the plan; the second is extra. The third point above (a planned day inside a pause stays in the total) is
unchanged and carried as E90 (Contract 292 W).

## E73 — While a program is paused, the missed-yesterday banner names a paused day as skipped · P3 · PROVEN · OPEN

Found by D147's reproduction, on 10.69 and unchanged by it.

**What happens.** While a program is paused, `hasActiveProgram()` is false, so the missed-yesterday banner
(checkMissedWorkout) reads the weekly plan for yesterday. The other readers treat that day as paused:
- This Week marks it paused (two bars);
- D44 and the Log calendar leave it out (D90).

**Measured.** A program paused since Thu 24 Sep, read on Tue 29 Sep:
- the banner says "Looks like Push got skipped yesterday";
- This Week marks Monday paused;
- D44 does not count it.

**Why it was not fixed in D147.** It is a pause question, not an end-state one, and it touches the banner's reading of
paused programs (D90). It needs a decision on what a paused program's days are for the forward-looking readers: the
weekly plan, or nothing.

**D181 note (2026-12-01):** fixed since D170 (E98): the banner no longer asks about a day inside a pause (`checkMissedWorkout` returns nothing for it; measured by D181 on 10.104 and 10.105). The heading above is kept as it was recorded.

## E74 — A program set to start on a later date already schedules its sessions before its start · P3 · PROVEN · **CLOSED in D160 (LOOP 10.82)**

Found by D147's reproduction, on 10.69 and unchanged by it.

**What happens.** The program's date reader (getProgramWorkoutForDate) does not check the program's start date. A
program made today to start tomorrow therefore answers for today with its own week-1 session. Today and This Week offer
that session, and a workout started from it is recorded as the program's. Meanwhile:
- the Training Foundation says "Starts Tue, Sep 29";
- D44 judges the date by the weekly plan (D145: a date no program covers).

**Measured.** A program starting Tue 29 Sep, read Mon 28 Sep:
- Today shows "Today's Workout · Push A — Chest Focus", and the Program screen says "Week 1 of 4 · Active";
- a library Push A started then records `program:p1`;
- the Foundation says the program starts tomorrow.

**Why it was not fixed in D147.** E71 is the end of a schedule; this is its beginning. The not-yet-started state is
deliberately left exactly as 10.69 had it (Contract 271) and needs its own phase.

**D160.** getProgramWorkoutForDate answers nothing before the program's start date, so Today, This Week and the
next session follow the weekly plan until then, as D44 and the calendar already did; a workout started before the start
is not recorded as the program's. The program's own first week can be rearranged from Edit week before it begins
(Contract 284 C).

## E75 — A program another has replaced gives the days after its end back to the weekly plan · P3 · PROVEN · OPEN

Found by D147, on the rule it set (§193), and left as 10.69 had it.

**What happens.** Choosing another program (setActiveProgram) leaves the old one's status `active`. While the old program
was the active one, the days after its end read as nothing scheduled (§193). Once another program replaces it, those same
days are read by the weekly plan again, as in 10.69: D44 and the Log calendar can then mark them missed. LOOP keeps no date
for the switch, so it cannot tell the days the old program still owned from the days after the athlete moved on.

**Measured.** p1 ended Sun 27 Sep and was never completed; p2, begun Mon 12 Oct, replaced it. Read on Wed 14 Oct, the
14 days from 28 Sep to 11 Oct read by the weekly plan, the untrained training days missed: exactly as in 10.69
(Contract 271, check 16c).

**Why it was not fixed in D147.** Closing it needs the date the athlete chose another program, which LOOP does not store.
D147 adds nothing to storage and does not guess that date.

## E76 — An assisted lift's counterweight is read as load, so needing more help reads as getting stronger · P3 · PROVEN · **CLOSED (D184, LOOP 10.108) — RECOMMENDATIONS GUARDED (D152); RECORDS, XP, MASTERY AND VOLUME READ HELP AS HELP; RECOVERY AND THE SHADOW CAPABILITY HELD AS E145, E146**

Found by D151 while checking Exercise Detail's bodyweight states, and left as 10.73 has it. §95 (D64) held it when the
movement library was built; it had never been recorded as a finding.

**What happens.** Assisted Pull-Up (and Assisted Dip) is logged with the machine's counterweight in the weight field, and
LOOP reads that number as load: D91 calls the lift loaded, D49 progresses it, and records and the estimated 1RM rank it.
On an assisted machine more weight is more help, so every one of those readers points the wrong way.

**Measured.** Assisted Pull-Up, 60 lb of assistance, 3 × 8 then 3 × 10 at ~2 RIR against the plan's 6–10: D49 answers
increase, "65 lb × 6–10" — five more pounds of help. Worth Knowing shows it as READY "+5 lb next session", and Exercise
Detail (10.73 and 10.74 alike) shows LAST 60 → NEXT 65, "+5 lb". §95 recorded the other half: going from 80 to 40 of
assistance gave no records, a falling trend and "stalled".

**Why it was not fixed in D151.** Reading a counterweight as negative load is progression and identity policy (D49, D91,
the record walks), and D151 is presentation only. Exercise Detail draws D49's answer exactly as Worth Knowing and the
workout do, so the three never disagree while the policy stands.

**D152 (LOOP 10.75) — the recommendations are guarded; assisted progression is not solved.** The rule is §198 and the
proof is Contract 276.
- **Which lifts.** `exerciseLoadMeaning` reads the name in constant time.
  - **counterweight:** a name reaching LOOP's assisted pull-up drawing, the kneeling counterweight machine. LOOP's own
    Assisted Pull-Up is its only confirmed one.
  - **assistance (unconfirmed):** any other assisted name. Assisted Dip is not an exercise LOOP has, so its help is not
    claimed to be a counterweight.
  - **ordinary:** everything else, Weighted Pull-Up, Pull-Up and Dip included.
- **What is guarded.** `progressionFor` and `progressionRecommendationFor` answer an assisted lift "recorded, nothing
  suggested": tag `unsupported`, no load. Every start path, Worth Knowing, Progress, Weekly Review, Objectives, the
  summary and Build for me read those two entries.
  - D50B never moves the assistance.
  - `compute1RMTrend` and `detectPlateau` judge nothing from it.
  - Exercise Detail shows "Assistance tracked" over the sets as logged, with no target.
  - Measured on 10.74's readers, pinned and replayed:
    - the E76 case: 80 lb at the top of the range went "Ready, 85 lb";
    - a grinder on 60 lb went "Reduce, 55 lb";
    - 70 → 80 → 90 lb of help drew a rising strength line and "Heavier";
    - an easy set made the coach write 85 into the sets to come.
  - On 10.75 none of those happen. Every ordinary, weighted and bodyweight lift in the same histories gets exactly
    10.74's answer.
- **What is held (why this stays OPEN).** Records, PR XP, Rank, Mastery's PR points and volume still read the assistance
  number as load. All of these count more help as more weight:
  - Exercise Detail's "Best ever 90 lb × 8" and its workouts' PR marks;
  - the Log calendar's record dots;
  - Progress's Personal Best Timeline;
  - the Volume tab and the coach's volume trend.
  The hidden shadow trainer's capability does the same.
  Changing them is record-and-XP policy (D91/D96/D120/D121): what an assisted record is, and what happens to XP and
  records already earned (history is never rewritten). D152 does not take that decision.
- **To close.** Two things, each approved by the owner and proven by independent evidence:
  - an assisted progression rule: reps at a held assistance, then less help when the reps allow, in the machine's steps;
  - an assisted record and XP policy.

**D184 (LOOP 10.108) — closed.** The rule is §231 and the proof is Contract 310 (beside 10.107’s own readers) and `qa/d184-assisted.js`.
- **Records.** A counterweight lift’s records are *Less assistance* (a help level not used before, less than any earlier set managed for at least as many reps — or than every earlier set, when none managed as many; the first session is the baseline) and *Rep PR* (more reps at a help level already used); an unconfirmed assisted name gets only the Rep PR. No heavier-is-better record, no estimated 1RM, no volume record. Measured: 60 × 8 → 65 × 8 gave 10.107 a Weight PR, an Est. 1RM PR and a Volume PR and nothing on 10.108; 60 × 8 → 55 × 8 gave nothing on 10.107 and *Less assistance* on 10.108.
- **What is shown** reads these rules for the whole history: summaries, Progress, the Log’s record dots, Mastery’s record points, Exercise Detail (“Least assistance 50 lb × 8” where 10.107 said “Best ever 65 lb × 8”), Last time and All exercises (“55 lb assist × 8”). Display volume leaves assisted sets out.
- **XP is forward-only.** Rows saved from 10.108 on carry `recordRule: 3` and are paid by these rules; every earlier row is paid exactly as 10.107 paid it, so lifetime XP, level, rank and milestones are unchanged (its line reads “Record (earlier rule)”). The quality score keeps 10.107’s count and volume; the coach, starting loads and the D157 Session Score are 10.107’s.
- **Not estimated.** No workout records the day’s bodyweight, so no effective load (bodyweight − help) is computed.
- **Held.** Recovery’s warm-up guess (E145) and the hidden capability estimate (E146) still read the number as 10.107 did.

## E77 — Training load compared the week still under way as a whole week, so every unfinished week read as a drop · P3 · PROVEN · **CLOSED in D154 (LOOP 10.77)**

Found by D154's audit of Progress → Strength, on 10.76.

**What happened.** Strength's Training load card prints "±N% vs the first half of this window". It averaged the later
half of the window's weeks against the earlier half, and the later half included the current week while it was still
under way. D25's own rule — partial is not complete — was already kept by Volume's "This week so far" comparison, but not
by this card.

**Measured.** Ten weeks of identical training (27,412 lb a week), opened on a Thursday with the current week four days in
(13,895 lb so far): 10.76 printed "−10% vs the first half of this window". Every completed week was the same, so the
whole fall was the unfinished week. The weekly volume chart beside it drew that week as a finished, shorter bar.

**D154 (LOOP 10.77).** The comparison reads completed weeks only, and says so ("vs the first half of these completed
weeks"). The weekly volume chart draws the week under way as an outline, named "so far" under the axis. The volume
engine (computeWeeklyVolume) is untouched. Once the week's seventh day arrives it counts as a whole week, as Volume's
comparison already counts it. Contract 278 replays 10.76's card (−10%) beside the release (0%).

## E78 — The Summary compared a saved workout with itself, so "matched or beat last time" was always true · P2 · PROVEN · **CLOSED for the Summary in D156; OPEN for Session Score**

Found by D156's data-truth audit, on 10.78.

**What happened.** The Summary's line "N of M sets matched or beat last time" asked `getPreviousSets(name)` for each
exercise. `getPreviousSets` answers for the NEXT workout — the newest in the log with that lift — so for a workout just
saved, it returned that very workout. Every set was compared with itself.

**Measured (10.78, the harness).** A first workout of two lifts (Bench 135×8, 135×8; Overhead Press 85×10) — nothing
logged before it — read "3 of 3 sets matched or beat last time". A second session (Bench 145×8, 145×7 after 135×8,
135×8; Lateral Raise 15×15, new that day) read "2 of 3": the Lateral Raise set, which had no last time, matched itself.
D156 reads "First time logging these movements — these sets are your baselines" and "1 of 2 sets matched or beat last
time · 1 first-time set".

**D156.** The Summary reads the newest EARLIER workout with the lift (`previousSetsBefore`, skipping the entry itself and
anything dated after it) and counts only sets that had a last time (`summaryComparison`): the second session now reads
"1 of 2 sets matched or beat last time · 1 first-time set"; a first workout reads "First time logging these movements —
these sets are your baselines". `getPreviousSets` is unchanged — it is right for the logger, which asks it for the next
workout. Contract 280 E5.

**Still open.** `computeWorkoutQuality` (Session Score's "matched last time" factor) asks `getPreviousSets` the same way
for a saved workout. Fixing it moves Session Score, which is an engine and part of XP context, so it waits for the
owner's decision.

**D157 (on the 10.79 RC).** Traced to its source. Session Score — the number the Summary and the Weekly Review show —
reads no other workout: every workout of a ten-week history scores the same alone, in its history and beside a later
copy of itself (the Summary's 98 is 98 on 10.78, D156 and D157). The self-comparison is in computeWorkoutQuality, the
legacy quality score, which no screen draws (perfLineSvg has no caller; avgSessionScore no reader). Its one visible
output, the Summary's volume line, compared a workout logged for a past day with a LATER one (measured: −45% where the
truth was +10%); it now reads the workout before it. The legacy formula is unchanged — fixing it would move 25 of 30
hidden historical values in the measured history; that, or retiring the score, is the owner's decision. **CLOSED for
every surface; the hidden legacy score is recorded, not changed.**

## E79 — A workout opened weeks ago read as "in progress" and took Today's hero · P2 · PROVEN · **CLOSED in D156**

Found by D156's audit, on 10.78.

**What happened.** Every surface asked one thing — does a draft exist (`hasActiveDraftNow`). A workout opened on 6 Sep
and never finished still held Today's hero on 18 Nov as "Workout in progress · Started Sep 6 · 0/16 sets", replaced
today's plan, marked today "In progress" on This Week, silenced Train's next session and froze Change day for today.
D134 had made its time honest ("Started Sep 6"); the claim that it was in progress was still there.

**D156.** A draft started on an earlier civil day AND past the span any workout can take (`workoutSpanLimitSec`) is
unfinished (`draftIsStale`); every surface asks `activeDraftIsCurrent()`. The draft is kept byte for byte and offered
back on its own card above today's plan — when it began, what was done, Resume, Discard (which asks first). A workout
under way today, including one opened at 01:00 or across midnight, is exactly what it was. Contract 280 A–D.

## E80 — A program with nothing done read "Finished" · P3 · PROVEN · **CLOSED in D156**

Found by D156's audit, on 10.78.

**What happened.** When a program's scheduled weeks ran out, the Foundation read "· finished", the completion panel
"Program finished" and its headline "8 weeks finished.", whatever was done — the owner's own program read "Finished"
with 0 of 21 sessions — while its
portfolio card still said CURRENT and Today said "Rest Day".

**D156.** "finished" only when the planned sessions were done or the athlete marked it complete; otherwise "ended" (the
same counts `deriveProgramCompletion` already returns). Today says "Nothing scheduled" with why and What's next; the
current program's card says CURRENT and Ended. Program completion itself is unchanged: nothing is completed
automatically. Contract 280 G.

## E81 — A lift's first session was presented as a personal record · P3 · PROVEN · **presentation CLOSED in D156; the XP rule is the owner's**

Found by D156's audit, on 10.78.

**What happened.** The record engine logs a lift's first session against 0 (D96C-2), so a first workout of five lifts
showed five "New Records", each "Previous 0 lb · +135 lb", Strength counted them as records, and the XP breakdown said
"Weight PR — Bench Press".

**D156.** Presentation only: "First-time baselines" apart from records, no "Previous 0", XP rows labelled "First-time
baseline — <lift>" with the same amounts, Strength's card counting records only, a single milestone called "Baseline".
D155's highlights already excluded first sessions (headline.prev > 0).

**Still the owner's.** Whether a baseline should earn record XP (+15 XP per lift in the measured first workout), and
the "First Record" achievement (+25 XP) that the same first workout unlocks. The XP engine is unchanged.

**D157 (on the 10.79 RC).** Owner decision: keep every XP quantity, level and historical award. Presentation only:
"First-time baseline — <lift>" in the XP history as on the Summary; the first PR milestone is "First Baseline" (id m_pr_1,
25 XP unchanged) and the others say first-time baselines count; the two counts of the PR total read "Records &
baselines"; the Log's badge, the calendar's record dot and the Weekly Review count records only, the Weekly Review
listing first-time baselines apart. Measured unchanged on three histories: lifetime XP (3,937 · 179 · 221), level, the
PR count, each workout's XP and every milestone. **CLOSED.**

## E82 — Editing a workout erased the prescription it was logged against · P2 · PROVEN · **CLOSED in D157 for every later edit; earlier edits cannot be restored**

Found by D157's Session Score audit, on 10.78 (and D156).

**What happened.** The workout editor's draft is a full copy of the workout, prescription included, but
`saveWorkoutEdits` rebuilt each exercise as name, effort, bodyweight and sets. Correcting a single set removed every
exercise's prescription (`rx`) from the stored workout: its Session Score disappeared, and the Summary said "No session
score — this workout was not logged against a prescribed plan", which was untrue.

**D157.** The edit keeps the prescription (a copy, never a shared object); the corrected sets are scored against it, the
same alone as in the workout's history (Contract 281 A5). Workouts edited before D157 lost theirs; LOOP keeps no other
copy, so nothing is restored and nothing is invented — they keep reading "No session score".

## E83 — This Week answered a day already over from the active program even before the program existed, and called unknown days Rest · P3 · PROVEN · **CLOSED in D159 (LOOP 10.81)**

Noted in D158 ("This Week marks pre-history days missed while the Log calendar shows them unknown"); that wording did not
reproduce when D159 re-tested it on 10.80 (for the athlete D158 saw, This Week and the calendar agreed). Two real
disagreements did (scratch probe-missed.js, Friday 20 Nov 2026):

- **A program begun mid-week on other weekdays.** The weekly plan had Push on Monday, the program (Tue / Thu / Sat) began on
  Wednesday. D44 and the Log calendar answer Monday from the plan in force that day (D145's `planTargetOn`: the weekly
  plan) and say *missed*; This Week asked the active program, which did not exist yet, and said *Rest*.
- **A planned day before the tracking start (D27).** The calendar says *unknown*; This Week said *Rest*.

**D159.** `weekOverview` answers a day already over from before the active program began from `planTargetOn`, as D44 and
the calendar do, and a planned day before the tracking start is "Not tracked" (status `unknown`). No unknown day became
missed, and D44, the calendar and the day line are unchanged (Contract 283 F).

## E84 — A drop that could not be one week's wrote the every-week change at once · P3 · PROVEN · **CLOSED in D160 (LOOP 10.82)**

Found by D160 on 10.81. This Week's drop asked `weekEditProgram()` for a program whose week could change; for a paused
program, or one set to start later, there was none, so `commitWeekMoveScoped` made D12's recurring swap straight away
(its toast said "every week", with Undo). The athlete had not chosen every week.

**D160.** `weekScopeOf` decides first: one week, an offer, or nothing. Paused, not-yet-begun and weekly-plan drops write
nothing and offer **Change every week** with the reason; ended and completed programs lift nothing and say why
(Contract 284 B, C).

## E85 — A week suggestion said no change could separate two back-to-back sessions when one could · P3 · PROVEN · **CLOSED in D160 (LOOP 10.82)**

Found by D160 on 10.81. `weekClusterFix` only tried moving the later session. With a workout under way today (Thursday),
Legs moved to Saturday next to Sunday's Legs, and Friday free, it found nothing — moving Sunday's to Friday keeps them
together — and the sheet said "No change this week's rules allow would separate them", although moving Saturday's to
Friday would.

**D160.** Either session may move (the later first); the words and the preview name the one that moves (Contract 284 H4).

## E86 — Choosing training days with a paused program creates and activates a new program · P2 · PROVEN · **CLOSED in D167 (LOOP 10.89)**

Found by D164's premortem on 10.85, confirmed in code. `applyTrainingSetup` keeps a program in step with the weekly plan:
with an active program it revises that program's every week (`updateProgram(schedule)`); with none it creates one. A
paused program is not "active" (`hasActiveProgram` reads `status === 'active'`), so with the current program paused it
creates a new 8-week program, and `createProgram` makes every new program the current one. The paused program is kept
(nothing is deleted), but it is no longer the program Today follows.

**D164.** The Program page no longer offers "Change training days" while a program is current (Contract 288 D8). The path
remains through Ready-made plans › choosing a plan (`choosePlan` → `openTrainingSetup`). Not changed: the fix (ask first,
or revise the paused program) is a decision about the Programs flow, left to the owner.

**D167.** Closed. `applyTrainingSetup` now changes the current program — running or paused (`trainingSetupCurrentProgram`:
the program at `activeProgramId`, never a completed one) — through `updateProgram`, the writer a running program already
used: a dated revision from this week once it has begun, so past weeks and logged workouts keep what they were, and a
paused program stays paused with its pause dates unchanged. A program is created only when there is no current one. The
training-days sheet says which before Use this week ("These days change <name>, your current program, from this week on.
It stays paused until you resume it."). 10.88's behaviour is reproduced and fails in Contract 291 E1; E2–E9 hold the fix,
a running program's identical result, the no-program case and backup/restore.

## E87 — Time Mode outlived its day when LOOP stayed open past midnight · P3 · PROVEN · **CLOSED in D166 (LOOP 10.88)**

Recorded by D163. Time Mode is today's choice by its own definition ("tomorrow the workout is back to full length"; a saved
workout clears it), held in memory only. Nothing cleared it when the civil day turned, so with LOOP left open (or resumed
from the background) past midnight, yesterday's 30 minutes still shortened today's card, the Program page's preview,
coaching and Start.

**D166.** The choice records its day (`timeModeDay`); the day boundary (`noticeNewDay`, at midnight and on return to the
foreground) ends a choice from an earlier day before the tabs are redrawn (`timeModeNewDay`). Only the choice: a workout
already under way keeps its draft's sets and its planned time. A choice made on the new day stays (Contract 290 T).

## E88 — A past week's program week and phase moved after a later pause · P3 · PROVEN · **CLOSED in D166 (LOOP 10.88)** (limitation below)

Recorded by D163 (§208). `getCurrentProgramWeek` subtracted every banked paused day from any date, including pauses that
came after it, and while a program was paused it answered the pause day's week for every date. So a later pause moved a
past week back: the week of Oct 5 read "Foundation · week 2" instead of "Build · week 3" in its sheet and wherever its
phase was read. Logged workouts were never changed (they keep the phase they were saved with).

**D166.** A date is less only the paused days that had happened by then, from D90's dated spans
(`programPausedDaysBefore`), and a date before a current pause is answered as itself. Today and every date after the last
pause read exactly as before (Contract 290 P). **Limitation:** pauses from before D90 began recording when they happened
are banked days with no dates; for those programs a past date keeps 10.87's reading — when the pause happened cannot be
known, so nothing is invented and nothing is migrated.

## E89 — A paused program's page showed an older finished program instead · P3 · PROVEN · **CLOSED in D167 (LOOP 10.89)**

Found by D167's audit of the program entry points. The Program home's subject (`pgxSubject`, and `renderMyTraining`) gave
way to the last finished program whenever no program was running — a paused one included. So with the current program
paused and an older program finished behind it, Today's card named the paused program but the Program page showed the
finished one, and Resume could not be reached there.

**D167.** The current program, running or paused, comes first; only with none is the last finished program shown
(Contract 291 P5).

## E90 — While a program is paused, This Week's total still includes the paused days · P4 · PROVEN · **CLOSED in D169 (LOOP 10.91)**

Carried from E72's third point when D168 closed the rest of E72. A planned day the athlete paused stays in This Week's
total (`weekOverview().planned`) though nothing is owed on it (D90): D44 and the Log calendar leave it out, and the day's
cell already reads paused. The count itself (D44's pairing) is right. Not changed in D168, which kept the total as it was.

**D169.** The brief asked for exactly this: an athlete is not penalized for workouts not expected while paused, and work
done before the pause is kept. This Week's total is now the planned days owed: the days ahead, and the days already due
that D44 measures. A paused day, today inside a pause included, is left out and said beside the count ("2 sessions
paused", or "Nothing due" for a week paused throughout). The Program page's week count (`deriveWeekView`) does the same.
Measured in the headless rig, every case in the brief reads the same as D44, the Log calendar, the Weekly Review and the
Program review: paused before the week, partway through, resumed partway, paused twice, a workout during the pause
(extra), resumed with this week's move, across Sunday into Monday, and across the November clock change. A pause from
before D90 stays as §112 has it (E96) (Contract 293 W).

## E91 — D167's hold on the viewport could outlast the finger · P3 · PROVEN · **CLOSED in D168 (LOOP 10.90)**

Found by D168's audit of D167's gesture rule. Each of three cases left `--ws-shell-h` and the bottom mode frozen, so after a
rotation the dock sat below the screen until the next touch (headless rig D8, D8b and D9, all failing on 10.89):
- the settle was timed with `Date.now()`, so the wall clock set back after a lift held the reading for as long as it went back;
- a touch that began on an element redrawn under the finger ended on the detached element, which the document's listener
  never hears;
- a touch still down when the app went to the background may never end.

**D168.** The settle runs on `performance.now()`, a detached element's end is heard on the element itself, and hidden /
pagehide let go of every touch (Contract 292 D).

## E92 — A set chosen to edit stayed chosen after leaving its exercise · P4 · PROVEN · **CLOSED in D168 (LOOP 10.90)**

Found by D168's audit of D167's set selection. Choosing set 3, stepping to the next exercise and back found set 3 still
open in the editor, with the set you are on folded, though the coach, the rest timer and Next follow the set you are on.
**D168.** Leaving an exercise hands its choice back (`setFocusLeave`; Contract 292 S, rig S1).

## E93 — A planned session trained another day of its week read plainly missed · P4 · PROVEN · **CLOSED in D169 (LOOP 10.91)**

Raised in D168's report and investigated in D169. Friday's Legs trained on Sunday counted toward the week (D43 and D44 pair
the slot with Sunday's workout, "3 of 3"), but Friday read plainly Missed on This Week and the Weekly Review strip. The
Log's day line said "Legs was planned — nothing logged." The adherence rules were correct and are unchanged: the day did
pass untrained, and its session was done. **D169.** D44 records which day the session was trained (`doneOn`, one added
pass, no count changed). This Week and the Weekly Review draw the day as done another day ("trained Sunday instead"). The
Log keeps the day's own missed mark and says when the session was trained. An early session reads the same way (Contract
293 L).

## E94 — This Week counted a day from before tracking in its total · P4 · PROVEN · **CLOSED in D169 (LOOP 10.91)**

Found with E90. A planned day from before LOOP had the athlete's schedule reads "Not tracked" (D159, after D27), but it was
still in This Week's total, so a plan begun on Wednesday read "1 of 3" with D44 at 1 of 1. **D169.** It is not owed, as
D27 has always said (Contract 293 W16).

## E95 — 10.90 dropped the logged count for a week with nothing planned · P4 · PROVEN · **CLOSED in D169 (LOOP 10.91)**

A regression of D168. A week with no planned days read "No workouts planned · 2 logged" until 10.89. D168 made the count
the planned workouts done, which is 0 with nothing planned, so the logged count disappeared. **D169.** The head says the
week's workouts logged (D44's own count) again (Contract 293 W17).

## E96 — A program still paused from before D90 reads its paused days as missed · P4 · PROVEN · **CLOSED in D170 (LOOP 10.92)**

Found by D169's case 9. A program paused before D90 began recording spans, and still paused today, carries its start
(`pausedOnDate`) but no `pauses`. §112 asserts that a program without `pauses` is "not treated as ever having been paused",
so the planned days since that start read missed on every surface (This Week, D44, the Log, the Program review), exactly as
they did in 10.90. The open pause's start is a stored fact, not a guess, so a span `[pausedOnDate, today)` could be read
while it stays paused. On resume it could be recorded. Doing so changes the D90 slot grid for that program and reverses an
asserted contract boundary, so it is left for the owner. Not changed in D169 (Contract 293 W13 holds the boundary).

**D170.** The owner's brief asked for a narrow fix if the current pause could be read reliably without reconstruction. It
can: `pausedOnDate` is the stored start of the pause the program is in now. `openPauseOf` returns D90's open span, or
`[pausedOnDate, open)` when no span is open, and `dateIsSuspended` judges dates by it. Such a program now reads exactly as
a D90 pause opened the same day: This Week, D44, the Log, the week view and Today. Nothing is written. `pauseSpansOf`, the
slot grid, the end date, the program week and the banked days are 10.91's. Pauses whose dates were never stored keep
§112's reading and are not invented: a pause that ended before D90, and a legacy pause once it is resumed (resume nulls
`pausedOnDate`, as it always has) (Contract 294 E).

## E97 — While a program was paused, Today offered the weekly plan's day and named a next session · P3 · PROVEN · **CLOSED in D170 (LOOP 10.92)**

Found by D170's probe of 10.91 in a real browser. A paused program is not `hasActiveProgram()`, so Today fell back to the
weekly plan (D90). On a plan rest day it read "Rest Day · Next · Wednesday · Pull A"; on a plan training day it read
"Today's Workout" with Start. Meanwhile This Week (D169) marked today Paused and still owed the days ahead ("0 of 2", "Up
next: Pull A, Tomorrow"), and the week sheet and the Program page read "0 of 2 done". Together they said the program would
resume by itself. **D170.** Today says "Program paused", that nothing is due, the week it waits at, and that training is
optional (Train anyway kept). The days still ahead this week read Paused on This Week, the week sheet and the Program page,
and Up next names nothing. Later weeks are the program's plan and read as before (Contract 294 P).

## E98 — The missed-session prompt asked about a paused day, and about a session trained another day · P4 · PROVEN · **CLOSED in D170 (LOOP 10.92)**

`checkMissedWorkout` read the weekly plan while a program was paused and never asked D90 or D44. "Looks like Push got
skipped yesterday" appeared for a day inside the pause. It also appeared for Friday's Legs trained on Saturday, which D44
pairs with Friday. **D170.** It skips both (`planDayIsSuspended`, `planDayDoneOn`). With no program, a missed day is asked
about as before (Contract 294 P10, P15, S9).

## E99 — The Train tab invited "Follow a program" while one was paused · P4 · PROVEN · **CLOSED in D170 (LOOP 10.92)**

`trainProgramRowHtml` read the active program only while it was running, so its own "Program paused" branch could never
be reached. **D170.** It reads the active program running or paused (Contract 294 P11).

## E100 — A planned day trained another day offered its session to Start as though still owed · P4 · PROVEN · **CLOSED in D170 (LOOP 10.92)**

D169 drew Friday's Legs trained on Sunday as "Done another day" on This Week. Friday's own card on Today still read "Legs
· Start Workout" for 16 October, and the Log calendar still drew the day with the missed mark. **D170.** The card reads
"Done another day · trained Sunday", with View workout (Sunday's workout) and Train again (the picker: a new, independent
workout). The Log draws the day with the done colour as a ring and its own key item, in the Weekly Review's words, and the
day line opens Sunday's workout. No date, workout or count changes (Contract 294 S).

## E101 — While paused, the week sheet's week number is the calendar week, not the week the program waits at · P5 · OBSERVED · **CLOSED in D171 (LOOP 10.93)**

Paused on Saturday 10 October (week 3), read the next Tuesday: Today, the Program page and the Training Foundation say
"Week 3 of 8" (the progress week, frozen at the pause, D166). The week sheet's head says "This week · Week 4 of 8" (the
calendar week of the dated grid, D89). Both are correct by their own definitions (D89: calendar week vs progress week), but
read side by side during a pause they disagree. Choosing which week a paused program's sheet names is a product decision,
so it is recorded and not changed in D170.

**D171.** From the pause's week on, while the program is paused, the week sheet's head says "Paused at Week 3 of 8" and
"Viewing Oct 19–25". It names the week the progress waits at (getCurrentProgramWeek, frozen at the pause, D166), which is
also the week whose phase and sessions the sheet shows. Weeks before the pause, and every week of a running program, read as
before. No week number is recalculated (Contract 295 P). The roadmap's calendar numbering is recorded as E109.

## E102 — While paused, Today's Objectives can still ask for this week's remaining session · P5 · OBSERVED · **CLOSED in D171 (LOOP 10.93)**

Seen in D170's before/after captures. A program paused since Saturday 10 October, read the next Tuesday: Today and This
Week say "Program paused · Nothing due", while the Objectives card still offers "Complete your remaining Legs work this
week — 1 Legs session remains in this week's plan" (+40 XP). Weekly objectives are generated from the weekly plan and
carry XP rewards with a one-way completion latch (D99), so changing what they offer during a pause touches the XP system.
It is recorded for the owner, not changed in D170.

**D171.** While the program is paused, an unfinished objective says "Optional while your program is paused." on Today and in
the Profile. Its title is quieter, and its target, progress and XP are unchanged: it still counts if the athlete trains. No
objective is generated, withdrawn, completed or re-rewarded by the pause, and earned objectives and their XP are untouched
(Contract 295 O).

## E103 — Five movements LOOP's own plans prescribe and its art draws were not in the exercise registry · P3 · PROVEN · **CLOSED in D171 (LOOP 10.93)**

Raised by D170's catalog audit and confirmed against the source in D171. Farmer's Carry (6 plan rows), Kettlebell Swing (3),
Trap Bar Deadlift (2), Single-Leg RDL (2) and Pallof Press (1) each had a drawing and three cues keyed under an id, but no
CANONICAL_EXERCISES entry. They resolved as `unmapped:` names, with muscles, pattern and equipment guessed from words:
- Farmer's Carry had no primary muscle and no equipment, so no muscle or equipment filter could find it.
- Pallof Press was read as a barbell compound (its name contains "press").
- Swap offered none of them and never offered them for anything.

**D171.** All five are registered under their drawings' ids, with equipment requirements and the plan prescriptions
untouched. Their muscles are the ones LOOP already derived; the trap bar adds quads as secondary, and Farmer's Carry gains abs
(bracing) as its primary, with back as secondary. Back as its primary was tried first and dropped: it drew the full-body day's
suggestions toward back work and lost their chest pressing. No alias or id is shared with another lift, so no history, record
or progression is merged. Every derived change was classified before release (Contract 295):
- Swap lists for 17 existing lifts (the five added where they belong).
- Three of 42 "Build for me" sessions:
  - Athletic, lower body, 60 minutes: Romanian Deadlift replaces Trap Bar Deadlift, because Single-Leg RDL now has its
    real equipment.
  - The strength and athletic core sessions add Farmer's Carry, as those plans' own core days prescribe it.
- The picker's suggestions: after two rows on a Pull day, the Trap Bar Deadlift leads, as LOOP's own Pull days prescribe it.
  A Core day lists Farmer's Carry.
- Time Mode: unchanged. Generated programs: unchanged. Warm-ups: unchanged.

## E104 — A Pallof Press was given an estimated one-rep max · P4 · PROVEN · **CLOSED in D171 (LOOP 10.93)**

`classifyExerciseType` read "press" in the name as a barbell compound, so e1RM capability and comparisons treated a core
exercise as a strength lift. **D171.** "pallof" reads as cable work, which has no e1RM (Contract 295).

## E105 — A loaded timed lift's next-session answer counted its time as reps · P4 · PROVEN · **CLOSED in D171 (LOOP 10.93)**

Exercise Detail's Next session for a Farmer's Carry logged at 60 lb for 40 seconds said "Keep 60 lb and match your previous 40
reps". Only bodyweight holds were answered as timed (D119). **D171.** A loaded timed lift (a carry, a weighted hold) gets the
same answer a bodyweight hold gets: timed, with no rep target. D49's load, which a workout starts at, is unchanged
(Contract 295).

## E106 — Five Farmer's Carry prescriptions are in metres, and LOOP records no distance for a lift · P3 · PROVEN · **CLOSED in D173 (LOOP 10.95)**

Of the six built-in Farmer's Carry rows, one prescribes time ("30–40s", Pull B) and five prescribe distance ("30–40m",
"40m"). A strength set records a load and a count. D171 registers the carry as timed, as LOOP's name reading always treated
it. So the count is time, and a carry done for time logs correctly. A carry done for distance has no field to hold metres:
whatever number is entered is stored as entered and is never converted. Displays show it as a bare count ("60 lb × 40").
The prescriptions are kept as written. Adding distance to strength sets is a new measurement model, so it is left for the
owner. The two other options are prescribing those carries in seconds, or recording a carry's distance.

**D172 (LOOP 10.94) narrows this; it stays open.** A carry prescribed in metres (five built-in rows, and the sled push and
pull's "20m") is now logged in metres:
- **On the card.** The live card labels the count Metres (the field's aria-label, the column head "M", "m" beside the
  stepper).
- **In storage.** The saved row records `measure: 'distance'`, with the count stored exactly as typed. A row prescribed in
  seconds records `'time'`.
- **Everywhere else.** Last time, the day's detail, the history list and Exercise Detail show "m" or "s".

Still not supported:
- A carry added outside a prescription logs in seconds (the registry's `timed`), and the card offers no unit choice.
- Carries logged before D172 with a metres prescription, or none, have no recorded unit. They read as unknown: the number as
  typed, with no unit and no estimate, never converted or rewritten.
- A loaded carry or hold gets no progression chart, only its records at the same load.
- D49 still compares counts across units (E111). The PR engine and its XP still read them as reps (E110).

**Closed in D173 (LOOP 10.95).** A carry whose prescription states no unit offers Seconds | Metres beside Sets.
- Changing the unit clears a count already typed; it never converts one.
- A row with a set done keeps its unit.
- The choice survives leaving and resuming the workout.
- The row is saved as `measure` (with recordRule 2), and history, the summary, the editor, a reload and a backup read it back.

A prescription that states a unit decides it. Minutes, yards, kilometres and calories remain unsupported for strength sets,
because no plan prescribes them. Carries logged before D172 keep an unknown unit.

## E107 — "Single-Leg Deadlift" and "Single-Leg RDL" are two identities for one drawing · P5 · OBSERVED · OPEN

The home plans prescribe "Single-Leg Deadlift" as bodyweight work (3 rows); the athletic plans prescribe "Single-Leg RDL"
loaded. The art draws both with one drawing, and the picker lists both. D171 registers only Single-Leg RDL. Making "single-leg
deadlift" its alias would merge the two in Mastery and Swap and change the home rows' derived equipment, so it is left for the
owner.

## E108 — D49's own load lines still word a timed lift's count as reps · P5 · OBSERVED · **CLOSED in D172 (LOOP 10.94)**

When D49 raises or lowers the load of a loaded timed lift, the workout card's coaching line uses the words it uses for every lift,
which count reps. The numbers are compared correctly; only the unit word is a lift's. D171 corrected the next-session
answer (E105) and left D49's own text, which every lift shares.

**D172.** D49's sentences reach the live card, Today and Train's guide, Next time and every other reader through progressionFor.
measureWordsOf now says them in the row's unit:
- A weighted plank: "You hit 60 s last session", "work inside 30–45 s", "Less time than last time".
- A lift whose history holds no one unit (a carry logged before D172): the number as typed, "You hit 40 last session".
- A stray "reps" after a unit is dropped from the no-history headline ("40m reps" becomes "40m").

Load, tag, target and every decision are D49's (Contract 296 E4, W1–W6). A lift counted in reps gets the same answer object
as before. Next time gives no line to a lift whose unit is unknown. That D49 compares counts across units is recorded as E111.

## E109 — While paused, the Program roadmap numbers weeks by the calendar · P5 · OBSERVED · OPEN

My plan lists the dated grid's weeks: "Week 5 · This week · Paused · nothing due", with weeks 9–10 added because D90 runs the
grid on while paused. The week sheet now names the week the program waits at (E101). The roadmap is the calendar of the plan
and was kept as it is, as the brief asked.

## E110 — The PR engine and its XP read a timed or distance count as reps · P3 · PROVEN · **CLOSED in D173 (LOOP 10.95)**

Found in D172. The PR event engine (computeAllPREvents) treats a set as a load and a rep count. On Contract 296's log, the
19 Oct session gives:
- Farmer's Carry: weight 55 → 60, `1rm` 128 → 140, `volume` 4600 → 4680.
- Weighted Plank: reps_at_weight 45 → 60, `1rm` 63 → 75, `volume` 2125 → 2875.
- Plank: reps 45 → 60.

XP awards one record per lift per workout, by its top hit (PR_PRIORITY: weight, reps_at_weight, 1rm, volume, reps; PR_XP
15 / 10 / 10 / 5 / 10). On that log the timed lifts earned 90 of 697 XP: "Weight PR — Farmer's Carry" 15 × 3, "Weight PR —
Weighted Plank" 15, "Rep PR — Weighted Plank" 10 and "Rep PR — Plank" 10 × 2.
- **Valid:** a heavier load is a weight record.
- **Valid, wrong word:** a longer hold at the same load is a real record, but it is labelled "Rep PR".
- **Not valid:** an estimated 1RM or pounds × seconds is not a record for a timed or distance row. Such a hit earns XP when
  it is the session's only hit for the lift: "Est. 1RM PR" 10, "Volume PR" 5. None did on that log.

**What D172 changed:** display only. A record headline (formatPREventHeadline) never shows an estimated-1RM or volume record
for such a lift. It shows the session's own record in the lift's unit ("Time PR 25 lb × 60 s"), or none. XP amounts, XP
labels, Level and Rank are unchanged (Contract 296 V3, V4), as the brief required.

**Safe resolution, for the owner:** XP is recomputed from the whole log, so any change to the engine also rewrites past XP.
1. A forward-only rule: from a stated release date, a row whose measure is not reps earns no `1rm` or `volume` hit, and its
   reps_at_weight / reps hits are labelled "Time PR" or "Distance PR".
2. Rows before that date keep today's result.
3. Removing points already shown would need the owner's decision.

**Closed in D173 (LOOP 10.95).** The rule is versioned on the row. A row saved from 10.95 on, counted in seconds or metres,
stores `recordRule: 2` beside its `measure`. Under rule 2:
- A heavier load is a weight record.
- More seconds or metres at a load is a Time or Distance PR. It is measured only against counts in the same unit and pays what
  a rep record at a load always paid.
- There is no estimated-1RM record and no volume record.

Every other row keeps the rules it was rewarded under: every row logged before 10.95, 10.94's measured rows and every row
counted in reps. No XP amount is new.

Contract 297 R1 shows lifetime XP, every workout's breakdown, every record event and the level byte for byte as 10.94 for four
histories with no rule-2 row. R2 to R7 show rule 2 at work: the lighter, farther carry earns no Est. 1RM PR (738 → 728 XP), and
50 m is measured against 45 m, not 47 s.

Limitation: a row 10.94 stored with a measure and no rule stays rule 1, as it was rewarded.

## E111 — D49 compares a lift's counts across sessions whatever their unit · P4 · PROVEN · **CLOSED in D173 (LOOP 10.95)**

Found in D172. D49 reads a lift's last five sessions as counts and compares them, and nothing tells it which counts were
seconds and which were metres. The owner's carry shows the problem:
- 5 Oct: 50 × 47, prescribed 30–40s, so seconds.
- 12 and 19 Oct: 55 × 40 and 60 × 40, prescribed 40m, so their unit is unknown.

Today D49 answers "65 lb", having compared 40 with the 40m range. Add rows logged from D172 on (metres, then seconds) and it
answers "Performance has stalled", comparing 47, 40, 35 m and 30 s.

D172 changed only the words: they now carry no unit for such a lift ("You hit 40 last session"). Next time gives the carry no
line. The load and the decision are D49's.

**Safe resolution, for the owner:** a change to D49 itself. A lift's evidence would be only rows of the prescription's measure,
excluding rows whose unit is unknown.

**Closed in D173 (LOOP 10.95).** A count is compared only with a count in the same unit, and UNKNOWN is compared with
nothing.

D49 reads the rows in its target's unit (`progressionMeasureScope`):
- A lift whose history is all in that unit is read exactly as before (Contract 297 M3–M5).
- With nothing comparable, or a target with no unit for a lift counted in seconds or metres, D49 keeps the last load and
  derives no target. The owner's carry starts at 60 lb (10.94: an increase to 65).

The plateau flag, This Week and Program Review read the newest workout's unit, and say "not compared" when that unit is
unknown. Objectives and repProgressToward are for lifts counted in reps.

## E112 — Progress → All exercises lists only lifts with an estimated-strength line · P5 · OBSERVED · **CLOSED in D173 (LOOP 10.95)**

The list is drawn from compute1RMTrend. 10.93 already left out bodyweight lifts such as a Plank, and listed the carry at
"+9%" and the weighted plank at "+19%". 10.94 gives those two no estimate, so they leave the list too. They still open from
Mastery, a workout's rows and the records.

**Possible resolution:** a row for a timed or distance lift showing its best hold or carry, with no percentage.

**Closed in D173 (LOOP 10.95).** All exercises lists every lift with logged history. A lift with a strength trend keeps its
row. Any other lift follows with its own facts and no percentage or chart:
- a hold or carry: its best in its unit;
- a bodyweight lift: its best reps;
- a lift logged once: its best set;
- a lift with no recorded unit: only its load.

## E113 — A Friends record carries no unit · P5 · OBSERVED · OPEN

A shared record is one of three kinds: weight, reps_at_weight or reps. None of them has a unit. 10.94 shows a hold's count in
seconds and a carry's as the number alone, by the rule for a row with no recorded unit (socialRecordValue, display only). What
is shared, and what an older app shows for it, is unchanged. Adding a unit to the shared record is a schema change, which is
out of scope.

**D173 (LOOP 10.95): held, still open.** The server's `loop_profile_records_valid` requires each record's exact key set
(`reps_at_weight`: date, exercise, kind, load, reps), so it would reject a `unit` key. Sending one needs two changes:
- migration 0007, which widens the key set to allow an optional `unit` in ('s', 'm') and validates it;
- a client that sends the unit only for rule-2 records.

The display reads a unit from the exercise only where that is unambiguous (a hold is seconds); a carry's record shows its
number alone. What is shared is 10.94's (Contract 297 F1). No migration was applied.

## E114 — D49's one-more step is a rep step, applied to seconds and metres · P5 · **CLOSED in D174 (LOOP 10.96)**

Found in D173. D49's "build" tier aims for one more than last time (`last.topReps + 1`, capped at the range's top). For a lift
counted in seconds or metres, D173 now reads only counts in that unit, so the comparison is sound. The step is still D49's rep
step: a carry of 35 m prescribed "40m" is told "aim for 36 m at 50 lb", and a hold is told one more second. D49's decisions
within a unit were kept as they were, as the brief required (keep repetition-based D49 decisions; give no unsupported
progression). A step in the unit (5 s, 5 m, or straight to the prescription's top) is a coaching decision for the owner.

**Closed in D174 (LOOP 10.96)** with the restrained answer the D174 brief asked for: keep the prescribed target. A count in seconds or metres
now takes no rep step anywhere LOOP took one:
- D49's "one more" and "two short";
- D125's "one more" on the working-set plan;
- D119's bodyweight targets;
- the live coach's "two under with no effort logged". That rule took 5 lb off a 40 m carry after 38 m.

Its target is the prescription, in its unit, at the load D49 holds: "You reached 35 m last session — keep 50 lb and work
toward 40 m." Loads still move only on recorded evidence (the top with reserve, or grinding under it). Reps are 10.95's to the
byte (Contract 298 P1–P3, C7). See TRAINER-CONTRACT §219.

## E115 — The coach's effort words are reps for holds and carries · P5 · **CLOSED in D175 (LOOP 10.97)**

Found in D174. The coach's target line and reasons say the prescribed effort in reps: "40 m · 1.5 reps in reserve" for a
carry, "4 reps in reserve" for a hold. The set row's own field is labelled "RIR". The effort scale is the program's
(`effortToRir`), and the coach reads it only as effort, never as a count. D174 therefore moved no decision on it, and its
words are unchanged. Wording effort for a timed or distance set (for example "about 1–2 more in the tank") is a product-copy
decision for the visual redesign.

**Closed in D175 (LOOP 10.97).** The coach's effort for a hold or a carry is said as a number in reserve, without "reps":
"40 m · 1.5 in reserve", "Target: 30–45 s at 2 in reserve", "Last set: 50 lb × 38 m at 1 in reserve", and the easy-set
reason "That set was 4 in reserve against a target of 1.5". One wording helper, `fmtReserveOf(r, measure)`, returns
`fmtRir`'s text for a count in reps (no measure, or reps) and the number alone otherwise; it is read by
`deriveNextSetCoach` (prescribed and easy reasons), `setCoachHtml` and `coachDetailHtml`. What is recorded (the RIR field)
and every decision the coach makes are unchanged; every coach answer for a lift counted in reps is 10.96's to the byte
(Contract 299 E-checks). Exercise Detail's "× N reps" for a timed lift is a separate reader (E117).

## E116 — A finished set's values run under "Add RIR" on a 320px phone · P4 · **CLOSED in D175 (LOOP 10.97)**

Found in D174, present since 10.49 (D132's one-line set row): at 320px the completed set's weight and count steppers (about
134px together) are wider than the row's value column (about 113px), so the count's unit ("reps", "m", "sec") runs under
the "Add RIR" control. It happens for every lift, reps included, and not from 360px up. The set row and the dock are
protected in D174, so it is left for the active-workout pass of the visual redesign (D175).

**Closed in D175 (LOOP 10.97), wider than recorded.** Measured in Edge at 320, 360, 375, 390 and 430 px for a set in reps, a
bodyweight set, a timed hold, a carry in metres and a 1045.5 lb × 115 set:
- a bodyweight finished set kept an empty 46 px weight field before its "bodyweight" label at EVERY phone width (D156's
  "width: 0" lost to an older `min-width: 46px`), so its count ran under "Add RIR" at 390 and 430 too;
- below 380 px the one-line row had 112–146 px for values that need about 150.
Fix (CSS only, the D175 layer): the bodyweight field is width 0 again at every width; below 380 px each finished field is as
wide as its value (4ch weight, 3ch count; 16 px, so editing never zooms on iOS), units 11 px (bodyweight says "BW", as Last
time does), gaps tighter. No overlap at any of the 25 cases; every target ≥ 44 px; the set being logged is untouched.

## E117 — Exercise Detail says "reps" for a timed or distance lift · P5 · **CLOSED in D176 (LOOP 10.98)**

Found in D175 while closing E115. Exercise Detail's Last/Next tiles and their spoken summary (`exDetailNextHtml`'s
`'× ' + topReps + ' reps'`, "pounds for N reps", "reps in reserve not logged") say reps for a carry or hold counted in
seconds or metres. The numbers are right (D173/D174 compare and target only in the unit); the words are a rep's. It is a
presentation reader of its own, outside D175's Today/Train scope, and is left for a measurement-words pass.

**Closed in D176 (LOOP 10.98).** Exercise Detail reads the unit D49 read (`progressionMeasureScope`, kept as `countUnit`)
and says every count in it: the LAST and NEXT tiles ("× 20 m"), their spoken sentence ("120 pounds for 20 metres", "about 2
in reserve" / "reserve not logged"), the range caption, the four workouts behind the answer (cells, steps "+5 m", spoken
"more distance at the same load") and D49's reason ("~2 in reserve"). A lift counted in reps reads exactly as in 10.97. A
narrow defect found with it: for a lift whose history holds more than one unit, the LAST session and the evidence window were
read across units — 10.97 set "100 lb × 20" in metres beside "100 lb × 25" with no recorded unit and called it "−5 reps". Both
now take only workouts in that unit (`exerciseSessionHistory(…, filter)`, `exerciseEvidenceOf(…, unit)`, detectPlateau's rule).

## E118 — A first session called a "new record" on Log's selected day and in the workout view · P4 · **CLOSED in D176 (LOOP 10.98)**

Found in D176's capture of a day with two workouts: an evening core session whose two lifts were logged for the first time
showed "2 new records" on the calendar's selected-day card, while Recent (D157's `sessionRecordCount`) and the Weekly Review
counted none. `sdCardHtml` and `openDayDetail` still counted `getSessionPRs` (every PR event, baselines included). Both now
count records only and name baselines apart ("1 first-time baseline"; "First time logged: …"). The set-level Record marks in
the workout view are D96C-2's and were not changed.

## E119 — All exercises printed an assisted lift's easiest set as its figure · P5 · **CLOSED in D176 (LOOP 10.98)**

Found in D176's audit. `allExerciseFactOf` printed a lift's heaviest load × count; for an assisted lift that is the set with
the most help (D152: LOOP singles out no "top" set for one). All exercises showed "Assisted Pull-Up — 90 lb × 8 reps". An
assisted lift is now listed with its sessions and the word "assisted", and no figure; By exercise reads the same fact.

## E120 — A quick double tap on a set's tick completed it and undid it · P4 · **CLOSED in D177 (LOOP 10.99)**

Found in D177's audit. The tick toggles (`toggleSetComplete`), so a double tap — a tremor, a sweaty finger, a press the screen
read twice — completed the set and then undid it, with the rest timer started and stopped. A press on the same tick within
450 ms of it completing the set — or a press anywhere else on that row, which would have reopened it — is now let go before
any handler (a window capture listener, `d177TickPressed`); after that the tick is the athlete's undo and the row a choice to
correct it, exactly as before. `toggleSetComplete` is unchanged.

## E121 — Returning to an exercise whose rest ran left the set you are on under the rest card · P4 · **CLOSED in D177 (LOOP 10.99)**

Found in D177's capture: finish a set (the rest card pins to the foot of the scroll, D59), move to the next exercise and back.
A step starts at its top, and with the coach and Last time above it the set you are on sat under the pinned card — its
steppers covered. D59's reveal (`revealSetRow`) ran only after a tick. A step opening now runs the same reveal for the
set you are on (or the set chosen to edit): only when it runs under the rest card or the dock, only as far as needed, never
past its top; a scroll only. Found with it at 320×568: a tall coach left the set wholly below the dock.

## E122 — Exercise Detail called a timed interval's figure its "longest hold" · P5 · **CLOSED in D177 (LOOP 10.99)**

Noted in D176's report: Mountain Climbers is counted in seconds but is not a hold (the registry gives it no timed kind), yet
its chart said "Longest hold, each workout", under "Long-term strength", and its personal bests were headed "longest hold".
A timed lift is now a hold only when `substitutionIsHold` says so ("Longest hold"); otherwise its figure is its "Longest
set", on the chart and over the bests. A lift counted in seconds or metres
is headed "Long-term progress". The numbers are unchanged.

## E123 — Finish saved an exercise's untouched planned sets as performed · P3 · **CLOSED in D179A (LOOP 10.101)**

Found in D178's audit, by its capture of the real flow: start a workout from a template, tick two sets, jump to the review
step and press Finish Workout. The review said "0 of 7 exercises logged", and the workout was saved with twenty sets —
every prefilled set of every exercise not skipped — and the summary then counted them, named records from them and said
"Completed all prescribed work". This is `saveLog`'s long-standing rule (D21): in an exercise the athlete did not skip,
every set with a value is recorded, ticked or not, because typed-but-unticked logging predates the stepper; a bodyweight
set always has a value. Only a skipped exercise drops its unticked sets.

Changing what is saved is a change to workout storage, set completion, records and XP — protected systems — and it is a
product decision (an athlete who types values and never ticks would lose them). D178 does not change it. What D178 does:
the review step now says, counted exactly as `saveLog` counts (`d178UntickedSets`), "N sets you have not ticked will be
saved with the values shown. Skip an exercise to leave its unticked sets out." The owner's options: (A) keep the rule and
the warning; (B) save only ticked sets from a stepper workout, keeping typed-but-unticked for the plain logger; (C) ask
at Finish when unticked prefilled sets would be saved.

**Closed in D179A (LOOP 10.101) — the owner chose option B: save only what was done.** `saveLog` now records only the sets
ticked done, in every exercise. An exercise with sets and none of them done is recorded as a skip, with its prescription, so
the Session Score counts it as not done instead of losing it. With nothing done, nothing is saved (no workout, no records, no
XP): the review step offers no Finish, only the way back and Discard. The review step says what Finish records — "N sets done
will be saved; M not done are left out" — counted exactly as `saveLog` keeps them (`d179DoneSets`). Reproduced on 10.100:
two of twenty sets ticked saved twenty (XP 260, score 99); none ticked saved a full workout of twenty. On 10.101: two saved
(XP 76, score 8); none, nothing.

History is untouched: a workout saved before 10.101 carries no record of which sets were ticked, so its intent cannot be
known now; it keeps every set it holds, and every engine reads it exactly as before (Contract 303 H1). No storage key, no new
field, no migration — the record's shape is unchanged, so a backup from 10.100 restores as it did. Editing a saved workout
is its own path and unchanged: what the athlete enters there is the record.

## E126 — A quick double tap on a set's Done also completed the next set · P3 · **CLOSED in D179A (LOOP 10.101)**

Found in D179A's audit, by rig178's double-tap scenario once untouched sets were no longer saved (they had hidden it): the
first press completes the set; the set compacts and the next one rises (D177's glide, D59's reveal), so the next set's Done
arrives under the finger, and the second press of the same double tap completed it too — identical on 10.100. D177's E120
guard covered only the row just done. A press on any other set's tick in the same exercise within 450 ms of a set being
completed is now let go (`d179RecentTickNear`, a window capture listener); after that the next tick is the athlete's.
Measured at 320, 390 and 430 with real touch: the double tap completes one set, the next deliberate tick the next.

## E124 — "How'd it feel?" sat under the rest card · P4 · **CLOSED in D178 (LOOP 10.100)**

Reported in D177 and reproduced in D178: the feedback strip is revealed after the sets (`revealFeedbackStrip`), exactly
where the rest card pins. At 390×844 the card's top covered the top of the strip; at 320×568 it covered all of it and none
of the three chips could be pressed. While a rest runs, its card now carries the same three chips (`d178RestFeedback`; the
same `setExerciseFeedback`, which already sets every chip of the exercise), and the strip below steps aside until the rest
ends. Measured at 320, 360, 390 and 430: every chip hit-tests on the card, and on the strip once the rest ends.

## E125 — The summary reported "0 Volume (lb)" for a workout of holds and carries · P5 · **CLOSED in D178 (LOOP 10.100)**

`sessionVolume` counts load × reps, so a workout of timed holds and carries in metres is 0, and the summary drew it as a
stat beside the sets and the time. The summary's stage now shows volume only when there is some; the exercises and sets
are always shown. `sessionVolume` is unchanged.

## E127 — A week change could be written to a program other than the one whose week it was · P2 · CLOSED (10.103)

Recorded in 10.102 (D179B) as P4: a week's name, note or dismissal saved from another program's week sheet landed on the
active program. D180 traced every week writer and found it wider, reproduced on 10.102 in the test harness (Contract 305 B,
two programs over the same weeks) and in a real browser (rig180):
- **Words and dismissals** went through `weekCommit(…, { meta: true })`, which took `getActiveProgram()`, never the sheet's
  `weekSheetState.programId`: another program's week name landed on the active program (and titled its week of the same
  Monday); a completed program's own week, named on My plan with no program active, was not saved at all — and the words
  box closed as if it had been.
- **Moves, a session customised for a week, reset, copy and starting loads** were written to `weekEditProgram()` — whichever
  program was being trained at the moment of the save. A move begun in one program's week and finished after another
  program was made active (another tab) wrote a swap into the other program and said "Pull A → Thursday, this week only"
  with Undo; a session customised in one program and applied after the switch replaced the other program's Friday.
- **Words saved after their program was deleted** (another tab) went to whichever program was active by then.
- **Coaching**: a suggestion card drawn for one program could be applied to another whose same day held the same lift
  (the fingerprint did not name the program).

Fixed in D180: one function, `weekOwnerProgram(programId, meta)`, finds the program a week change is written to, by id —
for days (moves, sessions, reset, copy, loads) only while that program is the one being trained, for words and dismissals
the program whose week it is, whatever its state; never another program. Every editor passes its own program
(`weekSheetState.programId`, the customise sheet's `programId`, the coaching card's `programId`, the review's program);
This Week's own moves pass none and mean the program being trained, as before. A program that is gone writes nothing and
the sheet says so ("This program is no longer on this device, so nothing was saved."); words that did not save stay as
typed. The coaching fingerprint names its program. Nothing stored changes shape: weekPlans stay on each program, so
reload, Undo (a snapshot names its program), backup and restore keep each change where it was made (Contract 305
B10–B13). Stray names already written to an active program by 10.102 are left as they are: nothing records which program
they were meant for, so none is moved (no migration).

## E128 — A double tap on a set's Done could switch the exercise to Bodyweight on a tablet, clearing its loads · P2 · CLOSED (10.102)

Found by rig178's U1 (D178's browser rig, restated for D179A/E126) at 768×1024 while verifying D179B; reproduced on 10.101
(the live release) and the 10.102 candidate alike, every run. The first press of a double tap completes the set; the card
settles so that, at 768 wide, the exercise's **Bodyweight** switch (`.bw-toggle`) lies where the finger is (measured:
`elementFromPoint` 120 ms after the first press is the switch's label; at 390 it is the next set's Done, which E126 already
lets go). The second press ticked the switch, and `toggleBW` cleared every load of the exercise, done sets too: the saved
workout held Bench Press 150 × 9, 150 × 8 as BW × 9, BW × 8, and lost its Rep PR (76 XP → 66). E126's guard covered only the
set ticks. Fixed in D179B: a press on an exercise's Bodyweight switch within 450 ms of one of its sets completing is let go
(`d179bRecentTickIn`, its own window capture listener, beside D179A's); after the window the switch works as before.
Proof: rig178 U1 fails on 10.101 at 768×1024 and passes on 10.102; Contract 304 E4. Workouts already saved are not changed
(a stored BW set cannot be told from a deliberate one).

## E129 — A double tap that opened a sheet also pressed it, closing what it had just opened · P3 · CLOSED (10.104)

Found by D180.5's stress rig (seeded random sequences over the Edit workout paths) and reproduced every time on 10.103 in a
real browser (rig1805, real touch, two presses ~110 ms apart on one spot): the first press opens a sheet and the second
lands on whatever the new sheet put under the finger. On a phone a calendar day's Full workout → **Edit** sits exactly
where the workout editor's **Cancel** appears (320×568 and 390×844 measured), so the editor flashed open and closed; the
same on a summary's **Full workout** (the workout's details closed), on Train's **Edit workout** (the planned-workout
editor closed), and on **Add exercises**. E126, E128 and D179A had each let go of one such press in the workout itself.
Fixed in D180.5 once for every sheet: a sheet opened by a real press remembers that press (the sheet observer, D33), and
a second real press on a control inside it within 450 ms and 48 px of the first — the double tap — is let go
(`sheetPressGuard`, one window capture listener, the page's monotonic clock). A sheet opened by script, a press elsewhere,
a script click and any press after the window are untouched; a deliberate Cancel or Back after the window works at once,
and a deliberate tap on a script-opened summary works at once (rig1805, 7 sizes). Contract 306 C.

## E130 — Closing a workout's summary after cancelling an edit left the page lock on · P5 · CLOSED (10.104)

Found by D180.5's lock audit and reproduced on 10.103 (rig1805 section 2, Contract 306 B1): seven sheets set
`body.page-locked` (overflow: hidden) by hand, and only some of their closers take it off. Finishing a workout → its
summary → **Edit** → **Cancel** brought the summary back with the lock still on (correct while it is open), and the
summary's **Done** (`closeSummary`) never took it off, so the page kept `page-locked` with nothing open. In Chromium (and by the CSS overflow rules, WebKit) the
page still scrolled, because the document scrolls on `html` (`overflow-x: hidden` there), so no frozen page was observed; it
was stray state on the Edit path. Fixed in D180.5 in the one lock (`syncBackgroundScrollLock`, D12): whatever set it,
`page-locked` goes with the last open sheet. Nothing else about the lock changed.

## E131 — A second window of LOOP wrote its stale programs over the newer ones · P2 · PROVEN · CLOSED (10.105)

Found by D181's two-window probe on 10.104 (two tabs of one profile, real Edge). The programs are held in memory and written
back whole; neither window read the other's writes. With My plan open in window 1 and a change made in window 2, window 1 kept
showing the old state, and its next week move wrote its old copy over window 2's:
- window 2 paused A → window 1's move: A active again, its pause record (`pauses`) gone;
- window 2 finished A → A active and the active program again;
- window 2 deleted A → A back; window 2 made B active → A active again.
Fixed in D181 (§228): the stored programs are the authority; a window takes another's writes (storage event, return to view)
and redraws, and a change made on programs no longer stored is refused with words, in `commitProgramChange` and `weekCommit`.
Contract 307 B; rig181 X.

## E132 — Program details and a week sheet left open kept yesterday · P4 · PROVEN · CLOSED (10.105)

On 10.104, a new day (D93's `noticeNewDay`) redrew every tab and an open Program page but not Program details or a week sheet
open over it: the week sheet still marked the day just past as Today (1 missed instead of 2), Program details' missed list
stopped a day early. They are redrawn at a new day now, and say so when their program was deleted in another window. Contract
307 C1–C3; rig181 N.

## E133 — A week chosen in one program's My plan opened in another's · P4 · PROVEN · CLOSED (10.105)

On 10.104, choosing A's Week 7 and then making B active left My plan on B's Week 5 of 6 (the same dates), marked as chosen. A
chosen week is now remembered with its program; B opens at this week. Contract 307 C4; rig181 M11.

## E134 — Mark complete and Delete program reported a refused save as done · P4 · PROVEN · CLOSED (10.105)

On 10.104 with the store refusing the write: Mark complete showed "Program complete — Strength Block A · 8 weeks · 0 workouts"
over a program still active; Delete program closed Program details as though deleted, the program still there. Both now say
they did not save and leave the program as it is. Contract 307 C6.

## E135 — A paused week's planned time counted its paused sessions · P5 · PROVEN · CLOSED (10.105)

On 10.104 the week editor read "0 of 1 done · 3 paused · ~3 h 10 min planned" — four sessions' time beside one session owed.
`deriveWeekView` now counts only sessions still planned (~55 min); an unpaused week is unchanged. Contract 307 C5.

## E136 — The other stores are still written whole from each window's memory · P2 · PROVEN · CLOSED (10.106) for the history, cardio and programs

D181 made the programs one store in every window (E131). The other stores keep 10.104's behaviour: each window holds its own
copy and writes it back whole, so with LOOP open in two windows a workout saved in one can be overwritten by a workout saved
in the other (`persistLog` writes the whole `workoutLog`), and the same holds for the weekly plan, objectives, notes, the
active-workout draft, cardio and the profile. Not changed in D181: the workout save paths are protected (D179A) and the fix
for them is a merge, not a refusal. Recommended for D182 (see the D181 report). Not reachable on the installed iPhone app,
which runs one window.

**D182 (10.106):** reproduced on 10.105 in two real windows (both saves reported, one workout gone; the same for cardio and for a restore beside a save). The history, cardio and programs are now written one at a time across windows (an IndexedDB transaction on each store's head, localStorage written in it) and a window applies only its own changes by id; two changes to one workout are never decided silently, a workout finished in two windows is saved once, and the workout in progress is open in one window at a time (Web Locks). TRAINER-CONTRACT §229, Contract 308, `qa/d182-windows.js`. The remaining stores are E138.

## E137 — My plan's list of programs kept marking the previous program CURRENT · P4 · PROVEN · CLOSED (10.105)

Found by D181's rig on 10.104: on My plan, opening another program's Program details, pressing Make active (or pausing or
finishing the current one) and coming back left the list of the athlete's programs marking the old program CURRENT, beside a
page drawn for the new one. The redraw an open Program page gets with every screen (D164, `paintPlanChip`) drew the page but
not the list (`renderTrainingProgramTab` draws the list, then the page); it now draws both. Contract 307 C9; rig181 (every
step on My plan checks the list).

## E138 — The other stores are still written whole from each window's memory · P3 · CLOSED (10.107) for objectives and saved workouts · OPEN for the P4/P5 stores

D182 made the history, cardio and programs one write at a time across windows (E136). Every other store is still held per
window and written back whole, so with LOOP open in two windows one window's write can replace the other's. Read for data
loss, by what each holds (none reproduced in D182; the installed iPhone app runs one window):
- P3 `objectives` — the one XP that cannot be recomputed (D99): two windows syncing objectives can each write their own copy,
  so a latch made in one can be replaced by the other's (reward lost until re-latched, or the instance gone).
- P3 `planData:<plan>` — the athlete's saved workouts (templates): one made or edited in one window can be lost to another
  window's template save.
- P4 `exerciseNotes`, `exercisePrefs` (favourites and "never"), `athleteProfile`, `gymProfile`, `dailyReadiness`,
  `schedule:<plan>`, `cardioDraft` — a note, a preference, a profile or readiness answer, a schedule edit, an unfinished cardio
  session, lost to the other window's next write of the same store.
- P5 `dismissedMissed`, `trainerLog`, `onboarding`, `lastSeenUpdateId`, `selectedPlan`, `planStart:<plan>` — a dismissal,
  the shadow trainer's log or app state, shown again or re-derived.
The mechanism D182 built (`storeCommit` and a per-store decision) applies to each; objectives and saved workouts first.

**D183 (10.107):** objectives and every plan’s saved workouts are now written through the step (storeCommit): objectives merged by instance, a reward latched in either window kept and paid once, a completed instance already read by a window and removed elsewhere (a reset, a D162 withdrawal) not brought back, D99’s per-period limit held after a merge; saved workouts merged by kind and id, the same one changed in two windows or changed here and deleted there asked about, a deleted one never brought back by an older copy, and a change that does not land put back and said (it was silent). Still written whole per window: the P4 and P5 stores above (exerciseNotes, exercisePrefs, athleteProfile, gymProfile, dailyReadiness, schedule, cardioDraft; dismissedMissed, trainerLog, onboarding, lastSeenUpdateId, selectedPlan, planStart). Contract 309 O/P/W16/W17/W23, `qa/d183-persistence.js` Z10.

## E139 — The program builder's finish could write its draft back · P4 · CLOSED (10.106)

Found by D182's suite. `pbCommit` ended a draft with `pbEndDraft()` without waiting for it, then closed the builder, whose
close writes the draft (D51C). The clear finished first only because the program write took a single tick; once the write
became one step across windows (`storeCommit`) the close wrote the finished draft straight back, and the next edit opened
it over the live program. `pbCommit` now waits for the draft's end (`await pbEndDraft()`). Contract 152's "cancelling writes
nothing at all" (D51C) caught it.

## E140 — A stored history that cannot be read is written over by the next save · P4 · CLOSED (10.107)

Unchanged since D88, recorded by D182: at launch a history that does not parse to a list is treated as absent (`boot`), so the
athlete sees none, and the next workout saved in that window writes a new history over the unreadable text. D182 refuses to
write over an unreadable history written by another window (`unreadable`), but keeps the launch rule, which is a product
decision (show nothing and keep the text for recovery, or offer a repair) outside D182's scope.

**D183 (10.107):** a stored list that cannot be read is never written over, on any path (it was written over on the fast path: the window that read it so). At launch the history is held as unreadable, not as empty, and said once. A save refused for it offers one way on: keep a copy of the exact bytes (a verified backup_v* key on this device and a copy beside the head in IndexedDB — either is enough — and a file), then carry on with the last readable history LOOP committed on this device, or with an empty one, written only over exactly those bytes. The same for activities, objectives and saved workouts (the defaults are shown, not written over unreadable ones). The programs keep D181’s rule (an unreadable stored copy is written over). Contract 309 B1–B6, W15; `qa/d183-persistence.js` Z9.

## E141 — A window still running an older LOOP writes the history whole · P4 · MITIGATED (10.107)

D182's protection needs every open window on 10.106 or later. A tab left open on 10.105 or earlier (a browser tab not yet
reloaded after the update) still writes its whole copy, outside the step; a 10.106 window decides on that write when it is
newer (its localStorage copy at the head's count), but cannot stop the older tab writing over it. Closes as old tabs reload.

**D183 (10.107):** measured with a real 10.105 and 10.106 beside 10.107 on one origin. An older tab still writes its whole copy (its code cannot be changed), but 10.107 now merges such a write into the head instead of taking it whole: nothing 10.107 committed is lost to it, its new records are added, its edits are kept unless 10.107 changed that record since, and a record 10.107 removed does not come back. A removal made in the older tab is not followed (the merge only adds). 10.106 tabs never take a 10.107 write that did not commit (the marker does not read as a number to them). It closes as old tabs reload. Contract 309 W10, W11, W16, W17, W22; `qa/d183-persistence.js` Z7.

## E142 — Without IndexedDB, a window wrote with no step across windows · P3 · PROVEN · CLOSED (10.107)

Recorded by D182's report, proven by D183: where IndexedDB could not be opened (missing, an open error, or an open that
did not answer in 4 s), 10.106 decided on a read of this window's own localStorage copy and wrote, unlocked. Beside a
window that had just committed, that copy could still be behind, and the write replaced the other window's workout for
good (10.106 then took the newer-looking localStorage as the truth). No reliable coordination exists without IndexedDB:
Web Locks can make two windows take turns, but cannot tell a window whether its localStorage copy has caught up. So
10.107 writes without IndexedDB only while this is the one LOOP window open (each 10.107 window holds a Web Lock of its
own; the write takes an exclusive lock and asks), and otherwise refuses and says why ("LOOP is open in another window, and
this browser can’t keep two windows’ saves apart…"), the workout kept in progress. With neither IndexedDB nor Web Locks it
writes and says once that LOOP should be used in one window. A write made without IndexedDB leaves the marker as it is, so
when IndexedDB is back it is merged in, never set aside. Contract 309 W8, W8b, W8c, B7; `qa/d183-persistence.js` Z5.

## E143 — The D182 step could erase another window's save, lose a third window's, or commit a write never acknowledged · P2 · PROVEN · CLOSED (10.107)

Found by D183's audit of 10.106's storeCommit and reproduced deterministically on 10.106's own code (a model origin: one
IndexedDB whose read-write transactions run one at a time, each window with its own localStorage copy):
- an aborted write's handler put the old localStorage back blind, after the lock was free: a window that committed in
  between had its saved workout erased from localStorage (every reader and backup), and the aborted workout — reported
  NOT saved — was committed by that window;
- that undo reused the write count, so a window whose copy still showed the aborted write took it for the newest and a
  third window's saved workout was lost from both copies;
- a reset deleted the heads, so a window that had not yet heard of it decided on its cached old history and wrote it back;
- a window that crashed after its localStorage write had its never-acknowledged workout committed by the next window.
10.107 makes the head the only truth: localStorage is written in the step under a marker naming the write
(`h<seq>.<token>.<hash>`), marker first; nothing is ever written back blind (the aborting window runs the step again,
which copies the head); what localStorage holds is read against the head by its content (a write that never committed is
set aside, an older copy is behind, anything else was written outside the step and is merged in); a reset leaves heads
that hold nothing. Contract 309 W1–W9, W19–W22; `qa/d183-persistence.js` Z1–Z3, Z8.

## E144 — D183's open edges · P4 · OPEN (the first edge CLOSED in 10.108)

- At launch, objectives are evaluated before the history is read against the head (syncObjectives runs in boot,
  reconcileStoreMirrors after first paint): after a crash in the middle of a save, a workout that was never saved can
  complete an objective. The workout itself is set aside; the objective stays (it was earned by the session in progress).
- While IndexedDB's open does not answer, each write waits up to 4 s before it is made without IndexedDB.
- A saved workout changed in another window: the template sheet closes before the athlete is asked whether to replace it.
- A window without IndexedDB cannot see a 10.105 or 10.106 tab (they hold no Web Lock), so its "only window" check passes
  beside one.
- The pre-import safety copy reads localStorage, which for a moment after an abort, or until the next launch after a
  crash, can hold a write that never committed (every LOOP decision, and the export, read the head).

**D184 (10.108) — the first edge is closed.** `syncObjectives` judges nothing until this window’s history has been read against the head: the launch adopts the head’s history before objectives are judged (and a write through the step that commits confirms it too); on the artifact and cloud stores, which have no head, the history is confirmed from the start. A workout that never committed can no longer complete an objective (Contract 310 E0–E3, beside 10.107’s behaviour). The other four edges are unchanged.

## E145 — Recovery's warm-up guess reads an assisted lift's help as load · P4 · OPEN

Found by D184's reader trace, on 10.107, and left as it is.

**What happens.** An untyped set well below the workout's top load for that lift counts as a warm-up (a fraction of a
set) in the muscle recovery model (`setLoadFactor`, D111's reference). On an assisted lift the "top load" is the most
help, so after sets at 90 lb of help, working sets at 40 lb (under 0.55 of 90) read as warm-ups and the hardest sets count least.
Typed sets (warm-up, working, drop…) are not affected, and nor is any lift whose number is load.

**Why it was not changed in D184.** Recovery feeds readiness and Build for me (D139). The brief kept D184 off anything
that writes the athlete's next workout; moving recovery's numbers would change what Build for me composes. To close: an
assisted lift's untyped sets judged against its least help (or counted in full), with Build for me's output pinned
before and after.

## E146 — The hidden shadow capability estimates an assisted lift's 1RM from its help · P5 · OPEN

Found by D184's reader trace, on 10.107. `computeExerciseCapability` (the shadow trainer, never shown as a number) still
estimates a 1RM from the counterweight. Nothing the athlete sees prints that estimate. Mastery reads its confidence level
(sessions, recency, and how much the estimates vary — which, on an assisted lift, is how much the help varied), so an
assisted lift whose help changes a lot can score a step lower in Mastery than its sessions alone would give. As 10.107. Recorded so a future reader of the estimate does not inherit the defect. To close:
the capability engine returns no estimate for `exerciseLoadMeaning` lifts.

## E147 — A LOOP window opened before a focus was chosen can write the profile without it · P4 · OPEN

Found by D185's premortem. The training focus lives on `athleteProfile`, which is still written with a plain store write
(E138 named it among the stores outside the step). 10.109's `persistAthleteProfile` reads the stored profile first and
keeps a newer focus, so two 10.109 windows cannot lose it. A 10.108 tab that loaded before the focus was chosen and then
writes its profile (a goal or equipment change) writes its own copy without the focus, and the athlete is back on "Your
plan" — nothing logged is lost and the next choice restores it. To close: the profile through the step (storeCommit),
merged by field.

## E148 — A program week set by hand took the focus's rep ranges on Today, in objectives and at Start · P3 · PROVEN · **CLOSED (D186, LOOP 10.110)**

Found by D186's audit and proven on 10.109. Under a focus other than "Your plan", a program week the athlete set by
hand (D159, `weekEdit`) kept its numbers at `getProgramWorkoutForDate` (resolver: Bench 3 × 8–10). But `sessionOnDate`
then applied the focus again, because the template carried no `focusApplied` mark. So `dayTemplateFor`, Today,
`objectiveTodaySession` and Start showed 3 × 3–6 / 6–8 / 8–12. Nothing stored was changed: a workout trained from it
recorded the ranges it was started with. Closed: the hand-set template is marked decided
(`focusApplied: { kind: 'plan', week: true }`), and D186's set layer also skips it (Contract 312 G4–G5, mutant V20).

## E149 — Set counts are read from logged effort, so an athlete who never logs RIR is never given an added set · P5 · BY DESIGN · OPEN

D186 adds a Muscle-growth set only when the lift's last two sessions logged reps in reserve averaging 2 or more. LOOP
cannot tell a set finished with reps to spare from a grind without it, and it never guesses. An athlete who doesn't log
RIR keeps the plan's count (caps, reductions and the weekly ceiling still apply). Recorded so D187's growth-stall
progression reads the same evidence. To revisit: a one-tap "how hard was that?" at the end of a lift.

## E150 — A focus switch to a new rep range read as lifts declining, and a deload was suggested · P2 · PROVEN · **CLOSED (D187, LOOP 10.111)**

Found by D187's audit and proven on 10.110. Bench and Row improved in every session: under Strength (225 × 5 → 240 × 5),
then after a switch to Muscle growth (185 × 10 → 200 × 10). D39's trend (`perfTrendFor`) compared estimated 1RMs across
the switch: Epley at 5 reps against Epley at 10 reps. So `deloadTiming` read two lifts declining and said "due", and
`personalDeloadSuggestion` showed "A few lifts have started to slip" after 5 weeks. Program review rows could also read
"Trending down" across the switch. Plateau already compared like with like (D185); the trend did not. Nothing stored
was changed. Closed: a lift's trend is read in the focus of its newest session (Contract 313 E1–E4, mutant S23).

## E151 — A recorded stall with reps to spare got the same answer in every focus · P3 · DESIGN · **CLOSED (D187, LOOP 10.111)**

D49's plateau said "hold the weight, or switch to a similar exercise" whatever the athlete trained for. The owner's
2026-12-10 decision is that sets follow the goal: Strength fewer sets and heavier, Muscle growth one more set, still
progressing keeps the sets. Closed by `liftStallResponse` (§234), only on the evidence listed there (Contract 313 C–D).

## E152 — A set added with + Add Set copied the last set's reps in reserve, and was saved with an effort the athlete never gave · P3 · PROVEN · **CLOSED (D188, LOOP 10.112)**

Found by D188's audit and proven on 10.111. `addSetRow` filled a new set from the last working set: its load, its reps,
and its RIR. Load and reps are the plan, and they show on the set before it is ticked. RIR is only visible behind the
set's chip, so a set ticked as it stood was saved with the previous set's reserve as its own. That reserve then fed the
next-set coach, D49, the stall (§234), D186's added sets and the Session Score as evidence. Nothing stored before this
is changed: a workout's sets cannot say now which RIR was typed. Closed: a new set's RIR starts blank (Contract 314 W15,
W17 by reversal).

## E153 — "How'd it feel?" asked for effort that no coaching rule read · P4 · DESIGN · **CLOSED (D188, LOOP 10.112)**

The rest card's Too easy / Right / Too hard (D178) wrote only to the hidden shadow trainer's log. Every coaching rule
reads a set's RIR, which sat two taps deep. The athlete was asked twice and heard once, and the vague answer cannot
become a number of reps without inventing one. Closed: the rest card asks "Reps left?" and writes the set's RIR
(§235). The old strip is no longer drawn. Answers already in the shadow log are kept.

## E154 — On a 320 px phone the rest card sat over the foot of the next set · P3 · PROVEN · **CLOSED (D189, LOOP 10.113)**

Measured on 10.112 at 320 × 568: after a tick, the next set's foot was at 305 and the rest card's top at 299. LOOP does
scroll the next set clear (`revealSetRow`), but it measured the set while D177's glide was still moving it, 12 px or so
above where it would rest, so the set looked clear and nothing scrolled. With Reduce Motion there is no glide, and 10.112
was right. Closed: the glide's own offset is taken out of the measurement (Contract 315 R; `qa/d189-coaching.js` C5, C7).

## E155 — A blank reserve decided a lift's answer and nothing said so · P3 · DESIGN · **CLOSED (D189, LOOP 10.113)**

A lift at the top of its range with every set done, but no reps left logged, was told only "Keep 190 lb and match your
previous 8 reps." A stall, an added set or a lighter weight could be held back the same way, in silence. Between sets the
opposite was true: "No effort logged for that set" followed every blank, including the many where the answer would have
changed nothing. Closed: one line, only where the blank decided (§236).

## E156 — Contract 234's check 21 failed from 2026-12-14, on the release it had passed · TEST ONLY · **CLOSED (D189, LOOP 10.113)**

The check looked up a fixed September week on the machine's own clock, then read it on the pinned one. D44 keeps about 12
weeks, so once the real date was 12 weeks past that Monday, the lookup found nothing. The app was right. Proven by running
the check alone on unmodified 10.112: it fails there too. Closed: the lookup is pinned, as the rest of the check is.

## E157 — LOOP slowed with every workout logged · P2 · PROVEN · **CLOSED (D190, LOOP 10.114)**

Readers of one lift walked the whole log, and one lift's trend was found by working out every lift's. Mastery asked that
question once per lift, so its cost grew with lifts × lifts × workouts. A block's state kept one date at a time and Today
asks about several. Closed: §237 has the changes and the measured times. Contract 316 E counts the work, so it cannot
creep back unnoticed.

## E158 — The shadow trainer can read a lift's rep range from before a change of plan · P4 · PROVEN · OPEN

`getExerciseCapability` keeps `typicalRepRange` until the log changes or the day ends. A new focus, program, schedule,
pause or deload does not drop it. Only `computeShadowRecommendation` reads that field, and only for the internal shadow
log: nothing on screen, no weight and no record comes from it. 10.113 does the same. Left alone, because D190 changes no
stored value.

## E159 — A lift named "constructor" has no Mastery page · P4 · PROVEN · OPEN

`getExerciseMasteryByName('constructor')` throws: the exercise-id cache is a plain object, so the name finds a built-in.
10.113 does the same. No real lift has such a name.

## E160 — A program week can miss a swap of workouts made with no redraw between · P4 · PROVEN · OPEN

`_planFulfillCache` is kept by program and by the number of workouts. Take one workout out and put another in without
drawing anything between, and the week still names the old one. No screen can do it: LOOP redraws after every delete, and
the editor, a restore and another window's change all drop the cache. Found by Contract 316's change sequence; 10.113's own
functions do the same.

## E161 — A very long history reaches the browser's limit, and then no workout can be saved · P2 · PROVEN · **CLOSED (D191, LOOP 10.115)**

The whole history is written as one value, and Edge refuses a value past about 5.2 million characters. A detailed athlete
gets there near 2,200 workouts (about 2,400 characters each). LOOP then refuses the save, says so and loses nothing already
stored, but nothing new can be kept. 10.113 does the same. Safari's limit was not measured. The committed copy in
IndexedDB (D182) has far more room: letting it be the only full copy is the likely fix, and needs its own phase. Closed: it is (§238).

## E162 — A completely full localStorage opened LOOP as a new, empty app · P2 · PROVEN · **CLOSED (D191, LOOP 10.115)**

LOOP tests localStorage by writing one small key. With no room left that write fails, LOOP took it for "no storage" and
opened in memory: no workouts, and the welcome screen. The data was untouched, but anything logged then was lost at close.
Closed: storage that already holds something is storage. §238; Contract 317 C13; rig part D.

## E163 — A change taken in from outside is dropped if the write that takes it in aborts · P3 · PROVEN · CLOSED for the history, OPEN for the rest

A window that cannot reach IndexedDB saves straight to localStorage, and the next step takes that text in. From 10.107 the
step named its write in localStorage before committing it. If that commit then aborted, the next step read the text as a
write that never happened and put the head back over it. It takes two faults in a row. Closed for the workout and cardio
history (the marker follows the commit; Contract 317 U3). The programs, objectives and saved workouts still write in the
old order: `storeCommitIdb`, the branch without `home`.

## E164 — A finished workout could be offered again after LOOP was closed mid-save · P3 · PROVEN · **CLOSED (D191, LOOP 10.115)**

Finish saves the workout, then lets its draft go. Closed between the two, LOOP offered the draft again, and finishing it
again logged the session twice. Launch now drops a draft whose session is already in the history. Contract 317 C11.

## Not findings — checked and clean

Recorded so a later pass does not re-litigate them.

- **Secrets.** All 61 tracked files swept. Zero JWTs, zero private keys, zero
  bearer literals. One key literal exists and it is the browser-safe publishable
  key. Every `service_role` hit is prose in docs or an assertion guarding against
  exactly this.
- **Dangerous sinks.** Zero `eval`, `new Function`, `document.write`, `outerHTML =`,
  `srcdoc`, and zero string-argument `setTimeout`/`setInterval` in `index.html`
  and `sw.js`. Three `insertAdjacentHTML` calls, all on registry-canonical ids.
- **URL handling.** The address bar is read in exactly one place, for `?invite`.
  It is stripped via `history.replaceState` immediately and gated by anchored
  allowlists. No `location.hash` read anywhere.
- **Network.** Exactly one `fetch` in the app, to the hardcoded Supabase host.
  No user data reaches any third party.
- **Storage key coverage.** All 36 `LOOPStore.set` sites enumerated; all 22
  distinct keys accounted for. No user-data key is missed by export.
- **Unguarded `JSON.parse`.** All 45 sites checked. Every parse of stored or
  imported data is inside a try/catch. The gap was shape validation, which 9.0
  fixed — not missing try/catch.
- **Double-tap on save.** `saveLog` disables its button and tears down rows
  synchronously; `saveWorkoutEdits` and `saveActivity` use busy flags.
- **Event listener leaks.** 38 `addEventListener` sites; every attach on a
  repeated path is idempotent behind a dataset or module flag.
- **Scoring maths.** `deriveSessionExecution` executed against zero working sets,
  an `rx` with no sets, an unparseable rep string, no RIR anywhere, a skipped
  exercise and bodyweight-at-0. No `NaN`, `Infinity` or `-0` reaches a score.
- **Comparators.** All end in a deterministic tie-break; no in-place sort on a
  shared cached reference.
- **Cache invalidation on mutation.** Every `workoutLog` write reaches
  `invalidateSortedLogCache` and its cascade; all eight program mutators call
  `invalidateProgramCache`. The only gap is the *time* dimension — E5.
- **Version gate.** `hasUnreadUpdate` is strict id equality and updates sort by
  real `Date`. No string-version comparison, so `loop-v9 > loop-v166` cannot
  occur.
- **Boot is network-independent.** Boot completes with no `fetch` global at all.
  *D92 correction: true of the script, not of the page. The harness never
  parses CSS, and in a real browser the web fonts, imported inside LOOP's own
  stylesheet, held the first paint and every script until fonts.googleapis.com
  answered. Fixed in 9.4 (E3); Contract 193 holds it.*
- **Layout.** 80 views at 320/375/390/430 across every tab and every overlay with
  a zero-argument opener: no page-level horizontal overflow, no duplicate runtime
  element ids, no console errors, no sub-32px tap targets.
