# LOOP browser QA rigs

Real-browser checks that the `node loop-tests.js` suite (a Node vm with a stubbed DOM) cannot make: several windows of
LOOP sharing one origin's storage, real touch and mouse input, crashes, storage that refuses a write. They drive Microsoft
Edge (Chromium) over the DevTools protocol; nothing here is served to or read by the app.

| file | what it is |
| --- | --- |
| `cdp.js` | Launches Edge with a throwaway profile (every tab of one launch shares it: one localStorage, one IndexedDB, one lock manager, which is what two LOOP windows on one device are), a static server for an app folder, and a small page API (`ev`, `tap`, `go`, `size`, `hidden`, `crash`; `dialogs` / `answer` for `alert` and `confirm`). |
| `d182-windows.js` | D182 (LOOP 10.106): two windows writing the history at once, edit/edit and edit/delete conflicts through the editor, a restore beside a save, a double Finish, one workout finished in two windows, a window crashing mid-write, a full store, an unreadable history, the open workout's one-window rule, lost storage events, background/resume, either side of midnight, a program change beside a save, 1,500 workouts. |
| `d183-persistence.js` | D183 (LOOP 10.107): every race boundary forced in the page — a write that aborts after localStorage took it, its abort heard only after another window committed; a window crashed between its two localStorage writes; two windows launching after a crash; a full store at the head and at localStorage at Finish; no IndexedDB beside another window; storage events never heard; a real LOOP 10.105 and 10.106 open beside the build on one origin; Reset beside a stale window; an unreadable history and its recovery (with a real download); saved workouts and objectives in two windows. After each: localStorage, the IndexedDB head, every window's memory, its Log and its XP agree. |
| `d191-history.js` | D191 (LOOP 10.115): the history moved out of localStorage. Real 10.114 histories of 0, 1, 300 and 3,000 workouts moved, rolled back to 10.114 and moved again, every answer compared; the browser process killed during the move and during saves; three windows, one of them 10.114; a localStorage full to the last character; IndexedDB refused, unanswered, lost and emptied; the browser's own quota; a backup past the old ceiling; a reset; the service worker's update and offline. |

```
node qa/d182-windows.js                         # storage scenarios + touch scenarios at 390×844
node qa/d182-windows.js --sizes all             # touch/mouse scenarios at 320×568 … 1280×800
node qa/d182-windows.js --reduce-motion         # with prefers-reduced-motion: reduce
node qa/d182-windows.js --app ../loop-10.105    # an older build (git archive) — shows what it got wrong
node qa/d182-windows.js --only X1,X7b --json out.json
node qa/d183-persistence.js --old105 ../loop-10.105 --old106 ../loop-10.106   # 10.105 and 10.106 served beside the build (git archive 4ce0db5, b116c24)
node qa/d183-persistence.js --app ../loop-10.106 --old105 ../loop-10.105 --old106 ../loop-10.106   # what 10.106 got wrong
node qa/d191-history.js --old114 ../loop-10.114               # 10.114 served beside the build (git archive cea82b4); parts A to F, --part A,C
```

The exit code is the number of failed checks. Don't run these beside `npm run verify`: both are CPU-heavy, and the rigs
deliberately hold one window busy to make two writes overlap.

**What these do not prove.** Edge is Chromium. WebKit (iOS Safari, the installed iPhone app) is not driven here, so nothing
in this folder is evidence of behaviour on a physical iPhone.
