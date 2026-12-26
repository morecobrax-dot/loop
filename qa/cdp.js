'use strict';
/* LOOP QA launcher (D181, kept in qa/ since D182): a static server for an app folder and Edge over the Chrome DevTools Protocol.
   serve(dir, port) -> { url, close }; launch({ headed, profile, init }) -> browser { page(url, size), close }. Every tab of one launch
   shares one profile (one origin: one localStorage, one IndexedDB, one lock manager), which is what two LOOP windows are.
   Dialogs (alert/confirm) are answered by pg.answer (true/false or a function of the message) and recorded in pg.dialogs.
   Profiles live in %TEMP%/loop-qa-edge-<pid>-<n> and are removed after the browser exits. */
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os'), cp = require('child_process');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.css': 'text/css', '.md': 'text/plain' };

function serve(dir, port){
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if(p.endsWith('/')) p += 'index.html';
    const f = path.join(dir, p);
    if(!f.startsWith(path.resolve(dir))){ res.writeHead(403); return res.end(); }
    fs.readFile(f, (e, b) => {
      if(e){ res.writeHead(404); return res.end('nf'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(b);
    });
  });
  return new Promise(r => srv.listen(port || 0, '127.0.0.1', () => r({ url: 'http://127.0.0.1:' + srv.address().port + '/', close: () => srv.close() })));
}

let _n = 0;
async function launch(opts){
  const o = opts || {};
  const prof = o.profile || path.join(os.tmpdir(), 'loop-qa-edge-' + process.pid + '-' + (++_n));
  const args = ['--remote-debugging-port=0', '--user-data-dir=' + prof, '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=Translate,msEdgeSidebarV2',
    o.headed ? '--window-size=520,1000' : '--headless=new', 'about:blank'];
  try{ fs.rmSync(path.join(prof, 'DevToolsActivePort'), { force: true }); }catch(e){}   /* a kept profile's last port would be read before Edge writes its new one */
  const proc = cp.spawn(EDGE, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let ws = null;
  const portFile = path.join(prof, 'DevToolsActivePort');
  let err = '';
  proc.stderr.on('data', d => { err += d; });
  for(let i = 0; i < 200 && !ws; i++){
    await sleep(100);
    const m = /ws:\/\/[^\s]+/.exec(err);
    if(m) ws = m[0];
    else if(fs.existsSync(portFile)){ const [port, p] = fs.readFileSync(portFile, 'utf8').split('\n'); if(port && p) ws = 'ws://127.0.0.1:' + port.trim() + p.trim(); }
  }
  if(!ws) throw new Error('Edge did not start: ' + err.slice(0, 300));
  const port = /:(\d+)\//.exec(ws)[1];
  const b = { proc, prof, port, sessions: [] };
  b.page = async (url, size, init) => {
    const t = await (await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' })).json();
    const pg = await connect(t.webSocketDebuggerUrl);
    pg.targetId = t.id;
    await pg.send('Page.enable'); await pg.send('Runtime.enable');
    if(init || o.init) await pg.send('Page.addScriptToEvaluateOnNewDocument', { source: (o.init || '') + ';' + (init || '') });
    if(size) await pg.size(size[0], size[1], size[2]);
    if(url) await pg.go(url);
    b.sessions.push(pg);
    return pg;
  };
  b.close = async () => {
    for(const s of b.sessions){ try{ s.ws.close(); }catch(e){} }
    /* Edge writes localStorage to disk lazily: a kept profile is closed with Browser.close and given time to exit, so
       what the pages wrote is on disk for the next launch. A throwaway profile is simply killed. */
    if(o.profile && proc.exitCode === null){
      const exited = new Promise(r => proc.once('exit', r));
      try{ const c = await connect(ws); c.send('Browser.close').catch(() => {}); }catch(e){}
      await Promise.race([exited, sleep(8000)]);
    }
    try{ proc.kill(); }catch(e){}
    if(!o.profile && !process.env.KEEP_PROFILE){
      for(let i = 0; i < 30; i++){ await sleep(200); try{ fs.rmSync(prof, { recursive: true, force: true }); if(!fs.existsSync(prof)) break; }catch(e){} }
    }
  };
  return b;
}

async function connect(url){
  const ws = new WebSocket(url);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const wait = new Map(), handlers = [];
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if(d.id && wait.has(d.id)){ const w = wait.get(d.id); wait.delete(d.id); d.error ? w.j(new Error(d.error.message + ' ' + (d.error.data || ''))) : w.r(d.result); }
    else if(d.method) handlers.forEach(h => h(d));
  };
  const pg = { ws };
  pg.send = (method, params) => new Promise((r, j) => { const i = ++id; wait.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  pg.on = h => handlers.push(h);
  pg.errors = [];
  pg.dialogs = []; pg.answer = true;
  pg.on(d => { if(d.method === 'Page.javascriptDialogOpening'){ const msg = d.params.message; pg.dialogs.push(msg); const a = typeof pg.answer === 'function' ? pg.answer(msg) : pg.answer; pg.send('Page.handleJavaScriptDialog', { accept: !!a }).catch(() => {}); } });
  pg.on(d => { if(d.method === 'Runtime.exceptionThrown') pg.errors.push(d.params.exceptionDetails.exception ? d.params.exceptionDetails.exception.description : d.params.exceptionDetails.text); });
  /* D191 — since LOOP 10.115 the history is in IndexedDB alone. A rig that asks localStorage for it is given what is stored:
     the head when the history has moved (or localStorage has none), localStorage's own text before that. */
  const STORED = `(async () => { const K = 'loop_workoutLog', t = localStorage.getItem(K), m = localStorage.getItem(K + '@commit') || '';
    window.__storedHistory = t;
    const db = await new Promise(r => { const q = indexedDB.open('loop-commit'); q.onupgradeneeded = () => q.transaction.abort(); q.onsuccess = () => r(q.result); q.onerror = () => r(null); });
    if(!db) return true; const h = await new Promise(r => { try{ const q = db.transaction('heads').objectStore('heads').get('workoutLog'); q.onsuccess = () => r(q.result || null); q.onerror = () => r(null); }catch(e){ r(null); } });
    db.close(); if(t !== null && m[0] !== 'H' && !(h && +(/^h?(\\d+)/.exec(m) || [0, 0])[1] < h.seq)) return true;   // localStorage's own copy is the newest
    if(h && typeof h.text === 'string') window.__storedHistory = h.text; else if(h) window.__storedHistory = null; return true; })()`;
  const ASKS = /localStorage\.getItem\('loop_workoutLog'\)/g;
  pg.ev = async (expr, awaitP) => {
    if(ASKS.test(expr)){ ASKS.lastIndex = 0; expr = expr.replace(ASKS, '(window.__storedHistory)'); await pg.send('Runtime.evaluate', { expression: STORED, awaitPromise: true }); }
    const r = await pg.send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP !== false, returnByValue: true });
    if(r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text) + '\n  in: ' + expr.slice(0, 200));
    return r.result.value;
  };
  pg.size = async (w, h, mobile) => {
    pg.W = w; pg.H = h;
    const touch = mobile !== undefined ? mobile : w < 1100;
    await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: touch ? 2 : 1, mobile: touch && w < 900 });
    await pg.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
    pg.touch = touch;
  };
  pg.crash = () => pg.send('Page.crash').catch(() => {});
  pg.go = async url => {
    const done = new Promise(r => { const h = d => { if(d.method === 'Page.loadEventFired') r(); }; pg.on(h); });
    await pg.send('Page.navigate', { url });
    await Promise.race([done, sleep(15000)]);
  };
  pg.waitFor = async (expr, ms) => { const end = Date.now() + (ms || 8000); while(Date.now() < end){ try{ if(await pg.ev(expr)) return true; }catch(e){} await sleep(60); } return false; };
  /* a real press at an element's centre (touch on touch sizes, mouse otherwise); sel is a CSS selector or JS expression returning an element */
  pg.center = async sel => pg.ev(`(() => { const e = ${sel.startsWith('(') || sel.startsWith('document') || sel.startsWith('[...') ? sel : 'document.querySelector(' + JSON.stringify(sel) + ')'}; if(!e) return null; e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); if(!r.width) return null; const x = r.left + r.width / 2, y = r.top + r.height / 2; const top = document.elementFromPoint(x, y); return { x, y, hit: !!top && (top === e || e.contains(top)) }; })()`);
  pg.tap = async sel => {
    await pg.send('Page.bringToFront').catch(() => {});   // a background tab paints no frames: its input would never be answered
    await sleep(120);
    const c = await pg.center(sel);
    if(!c) return { ok: false, why: 'missing' };
    if(!c.hit) return { ok: false, why: 'covered', c };
    if(pg.touch){
      await pg.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c.x, y: c.y }] });
      await sleep(40);
      await pg.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await pg.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
      await pg.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', buttons: 1, clickCount: 1 });
      await pg.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', buttons: 0, clickCount: 1 });
    }
    await sleep(520);   // past E129's double-tap window, so the next press is deliberate
    return { ok: true };
  };
  pg.key = async (key, code, text) => {
    await pg.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: code || key, text, windowsVirtualKeyCode: key === 'Enter' ? 13 : key === 'Escape' ? 27 : key === 'Tab' ? 9 : 0 });
    await pg.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: code || key, windowsVirtualKeyCode: key === 'Enter' ? 13 : key === 'Escape' ? 27 : key === 'Tab' ? 9 : 0 });
  };
  pg.shot = async (file, full) => {
    const r = await pg.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!full });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  };
  pg.hidden = async on => {
    await pg.send('Emulation.setFocusEmulationEnabled', { enabled: !on }).catch(() => {});
    await pg.ev(`(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => ${on ? "'hidden'" : "'visible'"} }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${on ? 'true' : 'false'} }); document.dispatchEvent(new Event('visibilitychange')); return true; })()`);
  };
  return pg;
}

module.exports = { serve, launch, sleep, EDGE };
