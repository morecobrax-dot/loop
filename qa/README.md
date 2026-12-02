# LOOP browser QA rigs

Real-browser checks that the `node loop-tests.js` suite (a Node vm with a stubbed DOM) cannot make: several windows of
LOOP sharing one origin's storage, real touch and mouse input, crashes, storage that refuses a write. They drive Microsoft
Edge (Chromium) over the DevTools protocol; nothing here is served to or read by the app.

| file | what it is |
| --- | --- |
| `cdp.js` | Launches Edge with a throwaway profile (every tab of one launch shares it: one localStorage, one IndexedDB, one lock manager, which is what two LOOP windows on one device are), a static server for an app folder, and a small page API (`ev`, `tap`, `go`, `size`, `hidden`, `crash`; `dialogs` / `answer` for `alert` and `confirm`). |
| `d182-windows.js` | D182 (LOOP 10.106): two windows writing the history at once, edit/edit and edit/delete conflicts through the editor, a restore beside a save, a double Finish, one workout finished in two windows, a window crashing mid-write, a full store, an unreadable history, the open workout's one-window rule, lost storage events, background/resume, either side of midnight, a program change beside a save, 1,500 workouts. |

```
node qa/d182-windows.js                         # storage scenarios + touch scenarios at 390×844
node qa/d182-windows.js --sizes all             # touch/mouse scenarios at 320×568 … 1280×800
node qa/d182-windows.js --reduce-motion         # with prefers-reduced-motion: reduce
node qa/d182-windows.js --app ../loop-10.105    # an older build (git archive) — shows what it got wrong
node qa/d182-windows.js --only X1,X7b --json out.json
```

The exit code is the number of failed checks. Don't run these beside `npm run verify`: both are CPU-heavy, and the rigs
deliberately hold one window busy to make two writes overlap.

**What these do not prove.** Edge is Chromium. WebKit (iOS Safari, the installed iPhone app) is not driven here, so nothing
in this folder is evidence of behaviour on a physical iPhone.
