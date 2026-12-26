# LOOP — Development Testing Protocol

Permanent safety net for LOOP. Run these after **any** change, before considering an update complete.

---

## Quick start

```bash
cd loop-app
npm run verify                # EVERYTHING — run before any deploy (~4s)

npm test                      # quick contracts (~0.3s)
npm run test:contract         # + trainer protection contracts (~3s)
npm run test:full             # + update-safety + performance
npm run test:trainer          # + simulation, monotonicity, sweep
```

See **TRAINER-CONTRACT.md** for what is protected and which tier to run.

Exit code `0` = pass, `1` = failure. Failures are listed at the end.

### Evaluation (Phase 5E-C)

```bash
node loop-evaluate.js synthetic                    # 16,800 seeded evaluations
node loop-evaluate.js real ./loop-backup.json      # real shadow evidence
node loop-evaluate.js both ./loop-backup.json      # both, reported separately
node loop-evaluate.js compare old.html new.html    # engine A vs engine B
LOOP_ATHLETES=250 node loop-evaluate.js synthetic  # larger sweep
```

To collect real evidence: **LOOP → Settings → Backup & Data → Export Backup**, then point
`loop-evaluate.js real` at the file. The evaluator only ever *reads* it.

Files:
- `loop-test-harness.js` — DOM stub, app loader, snapshot/diff engine
- `loop-tests.js` — regression suite
- `loop-evaluate.js` — trainer evaluation & evidence engine

**These files are development tooling. They are never deployed** — only `index.html`, `sw.js`, `manifest.webmanifest`, and the icons go to GitHub Pages.

---

## Which tier to run

| You changed… | Run |
|---|---|
| CSS, copy, layout, icons | `quick` |
| UI logic, navigation, a screen | `quick` |
| Storage, persistence, migrations, boot | `full` |
| XP, PRs, levels, achievements | `full` |
| Recovery, capability, readiness, context | `trainer` |
| The adaptive engine, replay, calibration | `trainer` |
| Anything before a deploy | `full` minimum |

When in doubt, run `trainer` — it takes about a second.

---

## The stability contract

These are the invariants the suite enforces. If a change breaks one, the change is wrong until proven otherwise.

**Core data**
- `workoutLog` is the single source of truth for training history
- Raw workout data never changes unless a workout is created, edited, or deleted
- Set types are optional; missing type means UNKNOWN, never a fabricated value

**Progression**
- XP, levels, ranks, PRs, achievements are **pure derivations** of `workoutLog` — never stored accumulators
- Recomputing any of them any number of times yields identical results
- Deleting a workout returns every derived value to its exact prior state

**Intelligence isolation**
- Readiness changes must not alter capability or recovery
- Adding training must not rewrite readiness history
- Recovery derives from training data; capability derives from exercise performance
- The shadow engine consumes all three and mutates none

**UI separation**
- Recovery, Capability, Shadow Engine, and Replay contain **zero** `document.`, `querySelector`, `getElementById`, or input assignment
- All trainer logic is callable and testable without rendering

**Shadow non-enforcement**
- A recommendation is never written into any input
- Re-opening a workout never duplicates a recommendation record

**Persistence**
- Schema changes require a migration; migrations are non-destructive, idempotent, rerunnable
- An app update preserves 100% of user data including an unfinished workout

---

## What each tier covers

### `quick` — 78 assertions
System presence, data-integrity contracts (readiness-only change touches only readiness; 25 read cycles change nothing), workout lifecycle (create/edit/delete with exact restoration), XP/PR duplication safety, intelligence isolation, cache invalidation (cold vs warm), UI/data separation, migration idempotency, shadow non-enforcement.

### `full` — adds 20
Simulated app update against a store containing 100 workouts, XP, PRs, plans, readiness history, athlete profile, and an active draft — verifying every value survives. Plus performance thresholds at 300 workouts / 1,800 sets.

### `trainer` — adds 23
Ground-truth decision scenarios, monotonicity (improving performance never yields a more conservative decision; lower readiness never strengthens progression), no-lookahead enforcement, sensitivity (one variable at a time), and a 384-evaluation combinatorial sweep across 8 seeded synthetic athletes × 8 training patterns × 3 history lengths × readiness on/off.

---

## Update workflow

1. Make the change.
2. `node --check` the extracted script (the suite does this implicitly by loading it).
3. Run the tier from the table above.
4. If anything fails: **fix the cause, not the test** — unless the test encodes a wrong expectation, in which case fix the test *and say so*.
5. Re-run.
6. Bump `CACHE_VERSION` in `sw.js`.
7. Deploy.
8. Review `PROJECT-STATUS.json` at the milestone (see *Mission Control status* below). A release changes its `version`; `npm run verify` fails until it does.

---

## Release policy — BUILD → VERIFY → DEPLOY → CONFIRM

Adopted by the owner on 2026-11-19 (first used for LOOP 10.79). A completed,
verified development phase ships to the live app without another approval
and without a routine manual device pass.

**BUILD.** Implement the approved phase completely, within its scope.

**VERIFY.** Run every relevant automated gate, and fix the cause of any failure:
`npm run verify` (it runs the PROJECT-STATUS gate first), `npm run audit`,
`audit:dates`, `audit:gps`, `audit:cardio`, `audit:program`; the database
suites (`npm run test:db`: `e9-security.js`, `e9-mutations.js`,
`d155-profiles.js`, `d155-mutations.js`; they run the migrations on PGlite, a
pinned devDependency — `npm ci` on a fresh checkout installs exactly it, and
the app itself still has no dependencies); a headless-browser check of the
affected screens at phone widths, with reduced motion where motion changed;
and the data-integrity protections (XP, levels, history, programs, Friends
data and exercise artwork unchanged unless the phase is about them).

**DEPLOY.** Pre-authorized when every gate passes:
1. Add the `LOOP_UPDATES` entry in `index.html`, dated the deploy day in
   America/New_York (Node `Intl`, never the shell's `TZ`), every line true
   against the previous release; its `swVersion` is the new `sw.js`
   `CACHE_VERSION`, which is never reused.
2. `PROJECT-STATUS.json`: the new `version`, `status` `release_ready`.
3. Commit, fast-forward `main` (`git merge --ff-only`; never force-push,
   never rewrite history) and `git push origin main`. GitHub Pages
   ("pages build and deployment") publishes `main`.

**CONFIRM.** A push is not a release. Watch the Pages run to success, then
compare cache-busted sha256 of the live `index.html`, `sw.js`,
`manifest.webmanifest` and every changed file with the committed blobs, and
check the live app reports the new version. Only then set `PROJECT-STATUS.json`
to `stable` with the live version, commit and push it. Report the released
version, deployment commit, test results, live status, the user-visible
changes and any limitation.

**Stop and ask the owner only when** a destructive or irreversible migration
is required (database migrations are always applied by the owner), user data
could be lost or corrupted, a serious security issue or critical test failure
is unresolved, a major product decision falls outside the approved scope, or
the deployment cannot be completed or verified safely. Never bypass a gate.

---

## Mission Control status

`PROJECT-STATUS.json` at the repository root is this project's public status.
Mission Control reads it from `main` on GitHub (raw.githubusercontent.com) and
shows it on its hub. Only pushed commits reach it: work that is not committed
and pushed does not appear there, whatever the file says locally.

**What `version` means.** It is this repository's release version on the same
commit — the number in the newest `LOOP_UPDATES` entry in `index.html` (the last entry, the one whose `swVersion` is `sw.js`'s `CACHE_VERSION`: `LOOP 10.27` means `10.27`) — and nothing more. It changes in the commit that
changes the release version, and only then. An equal version never means the
release is deployed, that QA passed or that the project is stable: production
verification stays part of the release workflow, and the other fields say
what you declare.

**Reviewing it is part of completing work.** At each milestone — implementation
completed, QA required, a decision or a blocker identified or cleared, a
release cut, a release verified (only after production has been checked, never
on a push alone) — review every field: `status`, `needsQa`, `needsDecision`,
`currentTask`, `nextAction`, `blocker`, `version` and `phase`. Change what is
no longer true, set `updatedAt` to the time you reviewed it, and commit it with
the work. Leave a fact `null` when it is not known; never infer a status from
commit counts, tests or a version number. A commit that reaches no milestone
needs no status edit.

**Report it.** Every paste-back report for a phase or a release says
"Mission Control status reviewed and published" with the commit that
published it — or which milestone was reached and why no field changed.

**The gate.** `npm run verify` runs `scripts/project-status.js` first. It fails,
with the reason and what to do, when the file breaks Mission Control's status
contract (schema 1: every key, the types and limits, an ISO 8601 time with a
zone), names another project, carries a key beyond the contract or anything
private (a conversation or session link, a credential, a local path), or when
`version` is not the release version. It only reads: it never edits the file,
clears a flag or picks a status. It cannot tell whether the words are still
true or whether unpublished work exists — that review is yours. It runs on
this machine only; nothing enforces it on GitHub. `npm run status` runs it
alone. The checker is Mission Control's, identical in every publishing
repository: never edit it here — change it in Mission Control, then copy it
unchanged.

The file is public. Write short, plain summaries only: never a conversation or
session link, a credential, a local path, private details or anything from a
private repository.

Schema 1, every key present: `schemaVersion` 1; `appId` `"loop"`;
`version` and `phase` (text or null); `status`, one of `planning`, `building`,
`release_ready`, `stable`, `paused`; `needsQa` and `needsDecision` (true or
false); `currentTask`, `nextAction` and `blocker` (text or null — a blocker
means the project is blocked); `updatedAt` (ISO 8601 UTC, when you reviewed
it). Limits: version 24 characters, phase 48, currentTask 280, nextAction 200,
blocker 200. Mission Control refuses a file that breaks any rule and keeps
showing the last valid one.

---

## Adding tests

When you fix a bug, add an assertion that would have caught it. That's how this suite stays valuable rather than becoming decoration.

Snapshot fields live in `SNAPSHOT_FIELDS` (harness). Add a field there and every integrity test picks it up automatically.

`diffSnapshot(before, after, allowedToChange)` is the core primitive: it distinguishes **expected** changes from **violations**, so tests express intent rather than freezing every value forever.

### Browser rigs (`qa/`)

The suite runs LOOP in a Node vm with a stubbed DOM and one in-memory store, so it cannot open two windows on one origin.
`qa/` holds real-browser rigs (Edge over the DevTools protocol) for what only a browser shows: since D182,
`qa/d182-windows.js` drives two LOOP windows writing the history at once, conflicts through the editor, a restore beside a
save, crashes mid-write, a full store, the open workout's one-window rule and more, at every size. See `qa/README.md`.
Since D183, `qa/d183-persistence.js` forces every storage race boundary in real windows (an abort heard after another
window committed, a crash between two writes, no IndexedDB, real 10.105 and 10.106 builds open beside the build) and checks that
localStorage, the IndexedDB head, each window's memory, Log and XP agree. Contract 309 runs LOOP's own storage engine, today's
and 10.106's, through the same boundaries in a deterministic model of one origin, inside the suite. Since D191 the history lives in
IndexedDB alone (TRAINER-CONTRACT §238): Contract 309 holds 10.114's engine, Contract 317 runs today's beside it in the same
model, and `qa/d191-history.js` moves real 10.114 histories, kills the browser in the middle and takes storage away.
A rig that reads the history reads the head (`storeReadNow`), never `localStorage`.
They are Chromium only: nothing there is evidence about WebKit or a physical iPhone. Don't run them beside a full verify.

---

## Determinism

Synthetic athletes are generated from a seeded PRNG (`mulberry32`). The same seed always produces the same athlete, history, and readiness pattern — so a simulation failure is always reproducible.

Current seeds: `1, 7, 13, 42, 99, 123, 777, 2024`.

Simulation results are stamped with the engine version so runs stay comparable across engine changes.


---

## Evaluation rules (Phase 5E-C)

Two rules are enforced structurally, not by convention:

1. **Synthetic and real evidence are never combined.** They answer different
   questions — "is the engine logical?" vs "how does it behave with this
   athlete?" — and are reported in separate sections with separate totals.

2. **No percentage prints without n.** The `pct()` helper cannot format a
   number without a denominator, so an unsourced statistic is impossible to
   produce by accident.

**Evidence tiers** accompany every conclusion:

| Tier | Observations | Use for |
|---|---|---|
| 0 | 0 | nothing |
| 1 | 1–4 | logical contradictions only |
| 2 | 5–9 | hypotheses |
| 3 | 10–24 | weak trends |
| 4 | 25–49 | provisional conclusions |
| 5 | 50+ | tuning decisions |

**Never make a tuning decision from Tier 1–2 evidence.**

**Red flags** come in two kinds. *Contradictions* (inverted rep range,
progression at unknown confidence, a positive readiness/recovery signal) are
valid from a single observation because they are logically impossible.
*Patterns* (repeated overrides, repeated too-hard feedback) require Tier 2+
before they are reported at all.
