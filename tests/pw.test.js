// Ekte nettlesere: WebKit (samme motor som iPhone) for dra/slipp og ekte SDK,
// Chromium for service worker. Ingen trafikk når produksjons-Supabase: alt fanges opp.
const { webkit, chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = process.env.APP_ROOT || path.resolve(__dirname, '..');
const { team, KEYS } = require('./h');
const only = process.argv[2];
const tests = [];
const test = (n, f) => tests.push([n, f]);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const SUPA = 'https://nueguoxkynwgmynccaro.supabase.co';
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };

function serve(opts) {
  opts = opts || {};
  const ctl = { hang: false, fail: false, log: [] };
  const srv = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    ctl.log.push(req.method + ' ' + p);
    if (ctl.hang) return;
    if (ctl.fail) { res.writeHead(503, { 'content-type': 'text/html' }); res.end('<h1>Netlify nede</h1>'); return; }
    if (ctl.override && ctl.override[p] !== undefined) { res.writeHead(200, { 'content-type': MIME[path.extname(p)] }); res.end(ctl.override[p]); return; }
    let file = path.join(ROOT, p === '/' ? 'index.html' : p);
    if (opts.mockSdk && /supabase/.test(p)) { res.writeHead(200, { 'content-type': MIME['.js'] }); res.end(opts.mockSdk); return; }
    fs.readFile(file, (e, buf) => {
      if (e) { res.writeHead(404); res.end('nope'); return; }
      const hdr = { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', etag: '"v1"' };
      if (opts.headers) Object.assign(hdr, opts.headers);
      res.writeHead(200, hdr);
      res.end(req.method === 'HEAD' ? undefined : buf);
    });
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => { ctl.url = 'http://127.0.0.1:' + srv.address().port + '/'; ctl.close = () => srv.close(); r(ctl); }));
}

// Mock-SDK som bare fanger opp realtime-tilbakekallet, for dra-testene.
const MOCK_SDK = `window.supabase = { createClient: function(){
  var thenable = function(v){ var b = { select:function(){return b}, update:function(){return b}, insert:function(){return b}, eq:function(){return b}, lte:function(){return b}, lt:function(){return b}, maybeSingle:function(){return b}, order:function(){return b},
    then:function(a,c){ return Promise.resolve(v).then(a,c) }, catch:function(c){ return Promise.resolve(v).catch(c) } }; return b; };
  return { from:function(){ return thenable({data:window.__row||null,error:null}); }, rpc:function(){ return thenable({data:null,error:{code:'PGRST202'},status:404}); },
    channel:function(){ var ch={on:function(t,c,cb){ window.__rt=cb; return ch; }, subscribe:function(s){ setTimeout(function(){s('SUBSCRIBED')},0); return ch; }}; return ch; },
    removeChannel:function(){}, auth:{ onAuthStateChange:function(){ return {data:{subscription:{unsubscribe:function(){}}}}; } } };
}};`;

async function bootMatch(browser, srv, st, extraInit) {
  const ctx = await browser.newContext({ viewport: { width: 440, height: 956 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(([k, s, c]) => {
    if (!localStorage.getItem(k)) { localStorage.setItem(k, JSON.stringify(s)); if (c) localStorage.setItem('spillerbytte_session_code_v1', c); localStorage.setItem('spillerbytte_device_id_v1', 'devA'); localStorage.setItem('spillerbytte_tips_seen_v1', '{"swap":1,"goal":1,"due":1}'); }
    document.addEventListener('pointerdown', e => { window.__pid = e.pointerId; }, true);
    if (c) window.__row = { code: c, data: s, origin: 'seed' };
  }, [KEYS.state, st, extraInit && extraInit.code]);
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.includes('cdn.jsdelivr.net')) return route.fulfill({ contentType: 'application/javascript', body: MOCK_SDK });
    return route.continue();
  });
  await page.goto(srv.url);
  await page.waitForSelector('#launcherTile');
  await page.click('#launcherResumeBtn');
  await sleep(700);
  return { ctx, page, errors };
}
const center = async (page, sel) => { const b = await page.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

test('D1 WebKit: fjernoppdatering midt i dra gir ingen fastlåst figur, og oppdateringen kommer etterpå', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const b = await webkit.launch();
  const st = team({ sessionOwnerDeviceId: 'devA', participants: [{ deviceId: 'devA', joinedAt: 1 }] });
  const { page, errors } = await bootMatch(b, srv, st, { code: '123' });
  const from = await center(page, '#field [data-id="p1"]');
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 40, { steps: 4 });
  assert.strictEqual(await page.locator('.ghost-token').count(), 1, 'dra startet');
  await page.evaluate((st) => { window.__rt({ new: { origin: 'annen', data: Object.assign({}, st, { rev: 50, opponentName: 'Brann', opponentAbbr: 'BRA' }) } }); }, st);
  await sleep(50);
  assert.strictEqual(await page.locator('.ghost-token').count(), 1, 'figuren følger fingeren');
  await page.mouse.move(from.x + 60, from.y + 60, { steps: 2 });
  await page.mouse.up();
  await sleep(50);
  assert.strictEqual(await page.locator('.ghost-token').count(), 0, 'ingen fastlåst figur');
  assert.strictEqual(await page.locator('#awayTeamLabel').textContent(), 'BRA', 'oppdateringen ble tatt inn');
  assert.deepStrictEqual(errors, []);
  await b.close(); srv.close();
});
test('D2 WebKit: pointercancel over en innbytter utfører ikke bytte', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const b = await webkit.launch();
  const { page } = await bootMatch(b, srv, team());
  const from = await center(page, '#field [data-id="p1"]'); const to = await center(page, '#bench [data-id="p4"]');
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.evaluate(({ x, y }) => {
    document.querySelector('#field [data-id="p1"]').dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.__pid, bubbles: true, clientX: x, clientY: y }));
  }, to);
  await sleep(30);
  assert.strictEqual(await page.locator('#field [data-id="p1"]').count(), 1, 'p1 skal fortsatt være på banen');
  assert.strictEqual(await page.locator('.ghost-token').count(), 0);
  await b.close(); srv.close();
});
test('D3 WebKit: en ny finger starter ikke et dra nummer to', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const b = await webkit.launch();
  const { page } = await bootMatch(b, srv, team());
  const from = await center(page, '#field [data-id="p1"]');
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 30, { steps: 3 });
  await page.evaluate(() => {
    const t = document.querySelector('#field [data-id="p2"]');
    t.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 77, isPrimary: false, bubbles: true, clientX: 10, clientY: 10 }));
    t.dispatchEvent(new PointerEvent('pointermove', { pointerId: 77, isPrimary: false, bubbles: true, clientX: 90, clientY: 90 }));
  });
  await sleep(20);
  assert.strictEqual(await page.locator('.ghost-token').count(), 1);
  await page.mouse.up();
  await b.close(); srv.close();
});
test('R1 WebKit: vanlig flyt virker - dra-bytte, trykk-bytte, start, mål, angre', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const b = await webkit.launch();
  const { page, errors } = await bootMatch(b, srv, team());
  // dra innbytter inn på banen
  let from = await center(page, '#bench [data-id="p4"]'); let to = await center(page, '#field [data-id="p1"]');
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.waitForSelector('#dropHint.visible');
  await page.mouse.up(); await sleep(40);
  assert.strictEqual(await page.locator('#field [data-id="p4"]').count(), 1, 'dra-bytte');
  // trykk-bytte
  await page.click('#field [data-id="p2"]'); await page.click('#bench [data-id="p5"]'); await sleep(40);
  assert.strictEqual(await page.locator('#field [data-id="p5"]').count(), 1, 'trykk-bytte');
  // start
  await page.click('#playPauseBtn');
  assert.strictEqual(await page.locator('#playPauseBtn.running').count(), 1);
  // mål
  await page.click('#homeScoreBtn'); await sleep(400);
  await page.click('#goalPlayerList [data-id="p4"]'); await sleep(50);
  assert.strictEqual(await page.locator('#homeScoreBtn').textContent(), '1');
  // angre målet
  await page.click('#undoBtn'); await sleep(400);
  await page.click('#undoActionBtn'); await sleep(50);
  assert.strictEqual(await page.locator('#homeScoreBtn').textContent(), '0', 'angre mål');
  assert.deepStrictEqual(errors, []);
  await b.close(); srv.close();
});

// ---------- Ekte SDK (vendor-filen) mot avlyttet nett ----------
async function realSdkPage(browserType, srv, st, code, rowFn, search) {
  const b = await browserType.launch();
  const ctx = await b.newContext({ viewport: { width: 440, height: 956 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const net = { rest: [], wsJoins: 0, ws: null, topic: null, joinRef: null, arr: true };
  net.push = async (event, payload) => { net.ws.send(JSON.stringify(net.arr ? [null, null, net.topic, event, payload] : { topic: net.topic, event, payload, ref: null })); };
  await page.addInitScript(([k, s, c]) => {
    if (!localStorage.getItem(k)) { localStorage.setItem(k, JSON.stringify(s)); if (c) localStorage.setItem('spillerbytte_session_code_v1', c); localStorage.setItem('spillerbytte_device_id_v1', 'devA'); localStorage.setItem('spillerbytte_tips_seen_v1', '{"swap":1,"goal":1,"due":1}'); }
  }, [KEYS.state, st, code]);
  await page.routeWebSocket(/supabase\.co/, ws => {
    net.ws = ws;
    ws.onMessage(m => {
      let msg; try { msg = JSON.parse(m); } catch (e) { return; }
      const arr = Array.isArray(msg);
      const ev = arr ? msg[3] : msg.event, topic = arr ? msg[2] : msg.topic, ref = arr ? msg[1] : msg.ref, joinRef = arr ? msg[0] : msg.join_ref;
      const reply = (payload) => ws.send(JSON.stringify(arr ? [joinRef, ref, topic, 'phx_reply', payload] : { ref, topic, event: 'phx_reply', payload }));
      if (ev === 'phx_join') {
        net.wsJoins++; net.topic = topic; net.arr = arr;
        const pc = msg[4] && msg[4].config && msg[4].config.postgres_changes || (msg.payload && msg.payload.config && msg.payload.config.postgres_changes) || [];
        reply({ status: 'ok', response: { postgres_changes: pc.map((c, i) => Object.assign({ id: i + 1 }, c)) } });
      } else if (ev === 'heartbeat') {
        reply({ status: 'ok', response: {} });
      }
    });
  });
  await page.route(SUPA + '/**', async (route) => {
    const r = route.request();
    net.rest.push({ method: r.method(), url: decodeURIComponent(r.url()), prefer: r.headers().prefer || '' });
    const res = rowFn(r);
    await route.fulfill({ status: res.status || 200, contentType: 'application/json', body: JSON.stringify(res.body) });
  });
  await page.goto(srv.url + (search || ''));
  await page.waitForSelector('#launcherTile', { state: 'attached' });
  return { b, page, net, errors };
}
test('V1 ekte SDK med databasefunksjoner: riktige kall, ping henter, avvist skriving fletter, gjentilkobling henter', async () => {
  const srv = await serve();
  const st = team({ sessionOwnerDeviceId: 'devA', participants: [{ deviceId: 'devA', joinedAt: 1 }], rev: 7, globalRunning: false });
  let serverData = JSON.parse(JSON.stringify(st));
  let reject = false;
  const { b, page, net, errors } = await realSdkPage(webkit, srv, st, 'K7M2QX', (r) => {
    const u = r.url();
    if (u.includes('/rpc/get_session')) return { body: [{ code: 'K7M2QX', data: serverData, origin: 'x', view_code: 'VIEWCODE', server_now: new Date().toISOString() }] };
    if (u.includes('/rpc/update_session')) {
      if (reject) return { body: [{ updated: false, row_found: true, current_rev: serverData.rev, server_now: new Date().toISOString() }] };
      const p = JSON.parse(r.postData()); serverData = p.p_data;
      return { body: [{ updated: true, row_found: true, current_rev: p.p_data.rev, server_now: new Date().toISOString() }] };
    }
    return { status: 404, body: { code: 'PGRST202' } };
  });
  await page.click('#launcherResumeBtn'); await sleep(800);
  assert.ok(net.wsJoins >= 1, 'kanalen koblet til');
  const rpcNames = () => net.rest.map(x => (x.url.match(/rpc\/(\w+)/) || [])[1]).filter(Boolean);
  assert.ok(rpcNames().includes('get_session'), 'hentet via funksjon: ' + rpcNames());
  assert.ok(!net.rest.some(x => /rest\/v1\/sessions/.test(x.url)), 'ingen direkte tabelltilgang');
  await page.click('#playPauseBtn'); await sleep(150);
  assert.ok(rpcNames().includes('update_session'));
  assert.strictEqual(serverData.globalRunning, true, 'skrevet');
  // ping uten navn fra serveren => henter raden
  const g0 = rpcNames().filter(n => n === 'get_session').length;
  serverData = Object.assign({}, serverData, { rev: serverData.rev + 1, opponentName: 'Brann', opponentAbbr: 'BRA' });
  await net.push('broadcast', { type: 'broadcast', event: 'changed', payload: { rev: serverData.rev, origin: 'annen' } });
  await sleep(250);
  assert.ok(rpcNames().filter(n => n === 'get_session').length > g0, 'ping utløste henting');
  assert.strictEqual(await page.locator('#awayTeamLabel').textContent(), 'BRA');
  // avvist skriving: flettes
  reject = true;
  serverData = Object.assign({}, serverData, { rev: serverData.rev + 5, swapCount: 42 });
  await page.click('#playPauseBtn'); await sleep(150);
  reject = false;
  await sleep(400);
  assert.strictEqual(serverData.swapCount, 42, 'den andres endring er med');
  assert.strictEqual(serverData.globalRunning, false, 'min pause er med');
  // gjentilkobling
  const j0 = net.wsJoins, g1 = rpcNames().filter(n => n === 'get_session').length;
  await net.ws.close();
  for (let i = 0; i < 80 && net.wsJoins === j0; i++) await sleep(250);
  assert.ok(net.wsJoins > j0, 'SDK koblet til igjen');
  await sleep(300);
  assert.ok(rpcNames().filter(n => n === 'get_session').length > g1, 'hentet etter gjentilkobling');
  assert.deepStrictEqual(errors, []);
  await b.close(); srv.close();
});
test('V2 ekte SDK uten funksjonene (før steg 1): samme flyt mot tabellen', async () => {
  const srv = await serve();
  const st = team({ sessionOwnerDeviceId: 'devA', participants: [{ deviceId: 'devA', joinedAt: 1 }], rev: 7 });
  let serverData = JSON.parse(JSON.stringify(st));
  const { b, page, net, errors } = await realSdkPage(webkit, srv, st, '123', (r) => {
    if (r.url().includes('/rpc/')) return { status: 404, body: { code: 'PGRST202', message: 'not found' } };
    if (r.method() === 'GET') return { body: { code: '123', data: serverData, origin: 'x' } };
    return { body: [{ code: '123' }] };
  });
  await page.click('#launcherResumeBtn'); await sleep(800);
  await page.click('#playPauseBtn'); await sleep(200);
  const patch = net.rest.filter(x => x.method === 'PATCH').pop();
  assert.ok(patch, 'skrev mot tabellen');
  assert.ok(/data->rev=lt\.8/.test(patch.url), 'rev-betingelse: ' + patch.url);
  assert.deepStrictEqual(errors, []);
  await b.close(); srv.close();
});
test('V3 ekte SDK: foreldrelenke bruker bare lesefunksjonen, skriver aldri', async () => {
  const srv = await serve();
  const st = team({ opponentName: 'Brann', opponentAbbr: 'BRA', homeTeamName: 'Nøtterøy', homeTeamAbbr: 'NØT' });
  const { b, page, net, errors } = await realSdkPage(webkit, srv, team({ opponentName: 'MinKamp' }), null, (r) => {
    if (r.url().includes('/rpc/get_session_view')) return { body: [{ data: st, updated_at: new Date().toISOString(), server_now: new Date().toISOString() }] };
    return { status: 500, body: { message: 'skulle ikke vært kalt: ' + r.url() } };
  }, '?se=VIEWCODE');
  await sleep(700);
  assert.strictEqual(await page.locator('#awayTeamLabel').textContent(), 'BRA', 'viser kampen');
  assert.strictEqual(await page.locator('#launcherScreen.hidden').count(), 1, 'rett inn');
  assert.strictEqual(await page.locator('header').isVisible(), false, 'ingen knapper');
  await page.click('#field [data-id="p1"]');
  await page.waitForSelector('#selectionInfo.visible');
  assert.ok(net.rest.every(x => /get_session_view/.test(x.url)), 'bare lesefunksjonen: ' + JSON.stringify(net.rest.map(x => x.url)));
  const stored = await page.evaluate((k) => localStorage.getItem(k), KEYS.state);
  assert.ok(/MinKamp/.test(stored), 'egen kamp urørt');
  assert.deepStrictEqual(errors, []);
  await b.close(); srv.close();
});
for (const design of ['a', 'b', 'c']) {
  test('D-' + design + ' WebKit, design ' + design + ': dra-bytte, trykk, Bytt-knapp, mål og Angre virker', async () => {
    const srv = await serve({ mockSdk: MOCK_SDK });
    const br = await webkit.launch();
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(([k, s, d]) => { if (!localStorage.getItem(k)) { localStorage.setItem(k, JSON.stringify(s)); localStorage.setItem('spillerbytte_design_v1', d); localStorage.setItem('spillerbytte_tips_seen_v1', '{"swap":1,"goal":1,"due":1}'); } }, [KEYS.state, team({ matchDurationMs: 900000, defaultDurationMs: 60000 }), design]);
    await page.goto(srv.url);
    await page.click('#launcherResumeBtn'); await sleep(700);
    assert.strictEqual(await page.evaluate(() => document.documentElement.getAttribute('data-design')), design);
    let from = await center(page, '#bench [data-id="p4"]'), to = await center(page, '#field [data-id="p1"]');
    await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 8 }); await page.mouse.up(); await sleep(60);
    assert.strictEqual(await page.locator('#field [data-id="p4"]').count(), 1, 'dra-bytte');
    assert.ok(await page.locator('#undoToast.show').count(), 'Angre vises');
    await page.click('#undoToastBtn'); await sleep(60);
    assert.strictEqual(await page.locator('#field [data-id="p1"]').count(), 1, 'Angre virker');
    await page.click('#field [data-id="p2"]'); await page.click('#bench [data-id="p5"]'); await sleep(60);
    assert.strictEqual(await page.locator('#field [data-id="p5"]').count(), 1, 'trykk-bytte');
    await page.click('#playPauseBtn');
    await page.click('#homeScoreBtn'); await sleep(420);
    await page.click('#goalPlayerList [data-id="p3"]'); await sleep(60);
    assert.strictEqual(await page.locator('#homeScoreBtn').textContent(), '1', 'mål');
    await page.click('#nextSwapBtn'); await sleep(60);
    assert.ok(/⇄/.test(await page.locator('#undoToastText').textContent()), 'Bytt-knappen');
    await page.click('#planBtn'); await sleep(400);
    await page.click('#planCloseBtn'); await sleep(300);
    await page.click('#endBtn'); await sleep(400);
    await page.click('#endPeriodBtn'); await sleep(200);
    assert.strictEqual(await page.locator('.modal.open').count(), 0, 'ingen flere spørsmål');
    assert.strictEqual(await page.locator('#homeScoreBtn').textContent(), '0', 'ny kamp');
    assert.deepStrictEqual(errors, []);
    await br.close(); srv.close();
  });
}
test('NB1 WebKit, design A: «Neste bytte» er dempet (ikke mørkeblå) og blir grønn når det er tid for bytte', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const br = await webkit.launch();
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(([k, s]) => { if (!localStorage.getItem(k)) { localStorage.setItem(k, JSON.stringify(s)); localStorage.setItem('spillerbytte_design_v1', 'a'); localStorage.setItem('spillerbytte_tips_seen_v1', '{"swap":1,"goal":1,"due":1}'); } }, [KEYS.state, team({ matchDurationMs: 900000, defaultDurationMs: 60000 })]);
  await page.goto(srv.url);
  await page.click('#launcherResumeBtn'); await sleep(700);
  await page.waitForSelector('#nextSwapBar:not([hidden])');
  const look = () => page.evaluate(() => {
    const bar = document.getElementById('nextSwapBar'), btn = document.getElementById('nextSwapBtn'), lab = document.getElementById('nextSwapLabel');
    return { bg: getComputedStyle(bar).backgroundColor, btn: getComputedStyle(btn).backgroundColor, upper: getComputedStyle(lab).textTransform };
  });
  const calm = await look();
  assert.ok(/rgba\(15, 31, 54, 0\.05/.test(calm.bg), 'svak tone, ikke mørkeblå: ' + calm.bg);
  assert.strictEqual(calm.btn, 'rgb(15, 31, 54)', 'liten mørk knapp');
  assert.strictEqual(calm.upper, 'uppercase');
  await page.evaluate(() => document.getElementById('nextSwapBar').classList.add('ready'));
  await sleep(300);
  const ready = await look();
  assert.ok(/rgba\(47, 191, 99, 0\.14/.test(ready.bg), 'grønt skjær: ' + ready.bg);
  assert.strictEqual(ready.btn, 'rgb(47, 191, 99)', 'grønn knapp');
  assert.deepStrictEqual(errors, []);
  await br.close(); srv.close();
});
for (const design of ['a', 'b', 'c']) {
  test('T-' + design + ' statuslinjen: alt interaktivt ligger minst 10 px nedenfor den, design ' + design, async () => {
    const srv = await serve({ mockSdk: MOCK_SDK });
    const br = await webkit.launch();
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await page.addInitScript(([k, s, d]) => { if (!localStorage.getItem(k)) { localStorage.setItem(k, JSON.stringify(s)); localStorage.setItem('spillerbytte_design_v1', d); localStorage.setItem('spillerbytte_tips_seen_v1', '{"swap":1,"goal":1,"due":1}'); } }, [KEYS.state, team(), design]);
    await page.goto(srv.url);
    await page.waitForSelector('#launcherTile');
    const statusBar = 20; // max(env(safe-area-inset-top), 20px) uten notch
    const topOf = (sel) => page.locator(sel).evaluate(el => el.getBoundingClientRect().top);
    assert.ok(await topOf('#accountBtn') >= statusBar + 10, 'Mitt lag');
    await page.click('#launcherResumeBtn'); await sleep(700);
    for (const sel of ['#undoBtn', '#settingsBtn', '#matchClock', '#homeScoreBtn']) {
      const t = await topOf(sel);
      assert.ok(t >= statusBar + 10, sel + ' ligger på ' + t);
    }
    await page.click('#field [data-id="p1"]');
    await page.waitForSelector('#selectionInfo.visible'); await sleep(250);
    const info = await topOf('#selectionInfo');
    assert.ok(info >= statusBar + 10, 'spillerinfo ligger på ' + info);
    const clockBottom = await page.locator('#matchCountdown').evaluate(el => el.getBoundingClientRect().bottom);
    const firstToken = await page.locator('#field .token').first().evaluate(el => el.getBoundingClientRect().top);
    assert.ok(firstToken >= clockBottom - 2, 'første spiller under klokka: ' + firstToken + ' / ' + clockBottom);
    await br.close(); srv.close();
  });
}
// Rotert telefon: touch-sjekken i updateFrameFit må si ja, ellers blir det forhåndsvisning på Mac.
async function openMatch(srv, br, design, viewport, touch) {
  const ctx = await br.newContext({ viewport, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.addInitScript(([k, s, d, t]) => {
    if (t) { const mm = window.matchMedia.bind(window); window.matchMedia = (q) => /hover: none/.test(q) ? { matches: true, addEventListener() {}, removeEventListener() {} } : mm(q); }
    if (!localStorage.getItem(k)) { localStorage.setItem(k, JSON.stringify(s)); localStorage.setItem('spillerbytte_design_v1', d); localStorage.setItem('spillerbytte_tips_seen_v1', '{"swap":1,"goal":1,"due":1}'); }
  }, [KEYS.state, team(), design, touch]);
  await page.goto(srv.url);
  await page.waitForSelector('#launcherTile');
  await page.click('#launcherResumeBtn'); await sleep(700);
  return page;
}
for (const design of ['a', 'b', 'c']) {
  test('T-' + design + '2 rotert telefon: ingen luft mot langsiden, design ' + design, async () => {
    const srv = await serve({ mockSdk: MOCK_SDK });
    const br = await webkit.launch();
    const page = await openMatch(srv, br, design, { width: 844, height: 390 }, true);
    assert.strictEqual(await page.locator('#viewport-frame.desktop-preview').count(), 0, 'ekte telefon, ikke forhåndsvisning');
    const topOf = (sel) => page.locator(sel).evaluate(el => el.getBoundingClientRect().top);
    const sel = (design === 'a' || design === 'b') ? '#undoBtn' : '#matchClock'; // C: klokka er høyest i båndet, resten er midtstilt mot den
    const t = await topOf(sel);
    assert.ok(t <= 8, sel + ' ligger på ' + t);
    const clockBottom = await page.locator('#matchCountdown').evaluate(el => el.getBoundingClientRect().bottom);
    const firstToken = await page.locator('#field .token').first().evaluate(el => el.getBoundingClientRect().top);
    assert.ok(firstToken >= clockBottom - 2, 'første spiller under klokka: ' + firstToken + ' / ' + clockBottom);
    await br.close(); srv.close();
  });
}
test('T3 stående avstand, og forhåndsvisning på Mac i et lavt vindu beholder den', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const br = await webkit.launch();
  const upright = await openMatch(srv, br, 'a', { width: 390, height: 844 }, true);
  assert.strictEqual(await upright.locator('#undoBtn').evaluate(el => el.getBoundingClientRect().top), 52, 'stående: 20 + 32');
  const preview = await openMatch(srv, br, 'a', { width: 1100, height: 450 }, false);
  assert.strictEqual(await preview.locator('#viewport-frame.desktop-preview').count(), 1, 'forhåndsvisning');
  const offset = await preview.evaluate(() => document.getElementById('undoBtn').getBoundingClientRect().top - document.getElementById('app').getBoundingClientRect().top);
  assert.ok(offset > 40, 'forhåndsvisningen har stående avstand: ' + offset);
  await br.close(); srv.close();
});
// Hjemskjermen med pågående kamp. Admin ser også historikkruta, som gjør innholdet høyere.
async function openHome(br, srv, design, viewport, admin) {
  const ctx = await br.newContext({ viewport, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.addInitScript(([k, s, d]) => {
    const mm = window.matchMedia.bind(window); window.matchMedia = (q) => /hover: none/.test(q) ? { matches: true, addEventListener() {}, removeEventListener() {} } : mm(q);
    if (!localStorage.getItem(k)) { localStorage.setItem(k, JSON.stringify(s)); localStorage.setItem('spillerbytte_design_v1', d); }
  }, [KEYS.state, team(), design]);
  await page.goto(srv.url);
  await page.waitForSelector('#launcherResumeBtn:not([hidden])');
  if (admin) await page.evaluate(() => { document.getElementById('historyTile').hidden = false; });
  await sleep(100);
  return page;
}
const rectOf = (page, sel) => page.locator(sel).evaluate(el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; });
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
for (const design of ['a', 'b', 'c']) {
  test('H-' + design + ' hjemskjermen på rotert telefon: alt synlig uten scrolling, design ' + design, async () => {
    const srv = await serve({ mockSdk: MOCK_SDK });
    const br = await webkit.launch();
    for (const viewport of [{ width: 844, height: 390 }, { width: 667, height: 375 }, { width: 568, height: 320 }]) {
      const page = await openHome(br, srv, design, viewport, true);
      const ids = ['#accountBtn', '#launcherResumeBtn', '#launcherTile', '#coinTile', '#settingsTile', '#rulesTile', '#historyTile', '#launcherManualBtn', '#launcherVersionBtn'];
      const rects = {};
      for (const sel of ids) {
        const r = rects[sel] = await rectOf(page, sel);
        assert.ok(r.top >= 0 && r.bottom <= viewport.height && r.left >= 0 && r.right <= viewport.width, sel + ' utenfor ' + viewport.width + ': ' + JSON.stringify(r));
      }
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) assert.ok(!overlaps(rects[ids[i]], rects[ids[j]]), ids[i] + ' overlapper ' + ids[j]);
      await page.click('#launcherTile'); await page.waitForSelector('#launcherChoiceOverlay.open');
      await sleep(350);
      await page.locator('#launcherChoiceCancelBtn').scrollIntoViewIfNeeded();
      const cancel = await rectOf(page, '#launcherChoiceCancelBtn'), card = await rectOf(page, '.launcher-choice-card');
      assert.ok(cancel.bottom <= card.bottom && cancel.bottom <= viewport.height, 'Avbryt er klippet på ' + viewport.width + ': ' + cancel.bottom + ' / ' + card.bottom);
      await page.close();
    }
    await br.close(); srv.close();
  });
}
test('H2 hjemskjermen på små telefoner: «Mitt lag» ligger ikke oppå noe, og alt kan nås', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const br = await webkit.launch();
  for (const viewport of [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 390, height: 844 }]) {
    for (const admin of [false, true]) {
      const page = await openHome(br, srv, 'a', viewport, admin);
      const account = await rectOf(page, '#accountBtn'), resume = await rectOf(page, '#launcherResumeBtn');
      assert.ok(!overlaps(account, resume), 'overlapp ' + viewport.width + ' admin=' + admin);
      await page.locator('#launcherVersionBtn').scrollIntoViewIfNeeded();
      const version = await rectOf(page, '#launcherVersionBtn');
      assert.ok(version.bottom <= viewport.height, 'versjonsknappen kan nås ' + viewport.width + ' admin=' + admin);
      await page.close();
    }
  }
  await br.close(); srv.close();
});
test('H3 hjemskjermen: alt får plass uten scrolling, og valget bak «Spill kamp» ligger over hele skjermen', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const br = await webkit.launch();
  const ids = ['.launcher-brand', '#settingsTile', '#accountBtn', '#launcherResumeBtn', '#launcherTile', '#rulesTile', '#coinTile', '#historyTile', '#launcherManualBtn', '#launcherVersionBtn'];
  for (const design of ['a', 'b', 'c']) {
    for (const viewport of [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 390, height: 844 }, { width: 820, height: 1180 }]) {
      const tag = design + ' ' + viewport.width + 'x' + viewport.height;
      const page = await openHome(br, srv, design, viewport, true);
      assert.ok(await page.locator('#launcherScreen').evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth), 'ingen scrolling ' + tag);
      const rects = {};
      for (const sel of ids) rects[sel] = await rectOf(page, sel);
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) assert.ok(!overlaps(rects[ids[i]], rects[ids[j]]), ids[i] + ' overlapper ' + ids[j] + ' ' + tag);
      assert.ok(rects['#launcherTile'].bottom - rects['#launcherTile'].top >= 150, 'flisen er stor nok ' + tag);
      await page.click('#launcherTile'); await page.waitForSelector('#launcherChoiceOverlay.open'); await sleep(300);
      const card = await rectOf(page, '.launcher-choice-card');
      assert.ok(card.top >= 0 && card.bottom <= viewport.height, 'kortet får plass ' + tag);
      await page.click('#joinSessionChoiceBtn');
      const input = await rectOf(page, '#launcherJoinInput');
      assert.ok(input.bottom < viewport.height * 0.5, 'kodefeltet står over tastaturet ' + tag);
      await page.mouse.click(viewport.width / 2, viewport.height - 6); // utenfor kortet
      assert.strictEqual(await page.locator('#launcherChoiceOverlay.open').count(), 0, 'trykk utenfor lukker ' + tag);
      await page.close();
    }
  }
  await br.close(); srv.close();
});
test('RG6 Regler: merkelappene dekker ikke hverandre, siden får plass, og regelen synes, i alle design og størrelser', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const br = await webkit.launch();
  const runs = [['a', { width: 390, height: 844 }], ['b', { width: 390, height: 844 }], ['c', { width: 390, height: 844 }], ['a', { width: 360, height: 740 }], ['a', { width: 375, height: 667 }], ['a', { width: 320, height: 568 }], ['c', { width: 844, height: 390 }], ['a', { width: 568, height: 320 }]];
  for (const [design, viewport] of runs) {
    const ctx = await br.newContext({ viewport, serviceWorkers: 'block', hasTouch: true, isMobile: true });
    const page = await ctx.newPage(), errors = [], tag = design + ' ' + viewport.width + 'x' + viewport.height;
    page.on('pageerror', e => errors.push(String(e)));
    await page.addInitScript((d) => { localStorage.setItem('spillerbytte_design_v1', d); localStorage.setItem('spillerbytte_rules_v1', JSON.stringify({ scope: 'all', show11: true })); }, design);
    await page.goto(srv.url); await sleep(300);
    await page.locator('#rulesTile').tap(); await page.waitForSelector('#rulesScreen.open'); await sleep(350);
    for (const f of ['3', '5', '7', '9', '11']) {
      await page.locator('[data-rules-format="' + f + '"]').tap();
      const bad = await page.evaluate(() => {
        const pins = [...document.querySelectorAll('.rules-pin')].map(e => [e.textContent, e.getBoundingClientRect()]), out = [];
        pins.forEach(([t, r], i) => {
          if (r.left < 0 || r.right > innerWidth) out.push(t + ' utenfor skjermen');
          pins.slice(i + 1).forEach(([t2, q]) => { if (Math.min(r.right, q.right) - Math.max(r.left, q.left) > 1 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 1) out.push(t + ' over ' + t2); });
        });
        const b = document.getElementById('rulesBody');
        if (b.scrollWidth > b.clientWidth + 1) out.push('sidelengs rulling');
        return out;
      });
      assert.deepStrictEqual(bad, [], tag + ' ' + f + 'v' + f);
    }
    // Tittelen på regelen er synlig over fanene uten å rulle, og lesbar på flaten.
    const head = await page.evaluate(() => {
      const h = document.querySelector('.rules-card h3'), r = h.getBoundingClientRect(), c = getComputedStyle(h).color.match(/\d+/g).map(Number);
      return { room: document.getElementById('rulesTabs').getBoundingClientRect().top - r.bottom, lum: (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255 };
    });
    assert.ok(head.room >= 0, tag + ': regelen ligger under fanene ' + head.room);
    assert.ok(head.lum > 0.8, tag + ': lys tekst ' + head.lum);
    await page.locator('[data-rules-tab="alle"]').tap();
    await page.locator('[data-rules-fold="cmp"]').tap(); await sleep(300);
    assert.ok(await page.evaluate(() => { const b = document.getElementById('rulesBody'); return b.scrollWidth <= b.clientWidth + 1; }), tag + ': sammenligningen får plass i bredden');
    await page.locator('#rulesCloseBtn').tap(); await sleep(350);
    assert.ok(!(await page.locator('#rulesScreen').evaluate(e => e.classList.contains('open'))));
    assert.deepStrictEqual(errors, [], tag);
    await ctx.close();
  }
  await br.close(); srv.close();
});
test('S1 _headers: CSP blokkerer ikke noe appen selv gjør, og stopper innsprøytet kode', async () => {
  const lines = fs.readFileSync(path.join(ROOT, '_headers'), 'utf8').split('\n').filter(l => /^\s+\S+:/.test(l));
  const headers = {}; lines.forEach(l => { const i = l.indexOf(':'); headers[l.slice(0, i).trim()] = l.slice(i + 1).trim(); });
  assert.ok(headers['Content-Security-Policy']);
  const srv = await serve({ headers });
  const br = await webkit.launch();
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const violations = []; const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(SUPA + '/**', route => route.fulfill({ status: 404, contentType: 'application/json', body: '{"code":"PGRST202"}' }));
  await page.routeWebSocket(/supabase\.co/, ws => {});
  await page.addInitScript(([k, s]) => {
    document.addEventListener('securitypolicyviolation', e => { (window.__csp = window.__csp || []).push(e.violatedDirective + ' ' + e.blockedURI); });
    if (!localStorage.getItem(k)) { localStorage.setItem(k, JSON.stringify(s)); localStorage.setItem('spillerbytte_session_code_v1', 'K7M2QX'); localStorage.setItem('spillerbytte_design_v1', 'c'); localStorage.setItem('spillerbytte_tips_seen_v1', '{"swap":1,"goal":1,"due":1}'); }
  }, [KEYS.state, team({ sessionOwnerDeviceId: 'devA' })]);
  await page.goto(srv.url);
  await page.click('#launcherResumeBtn'); await sleep(600);
  await page.click('#planBtn'); await sleep(300); await page.click('#planCloseBtn'); await sleep(200);
  await page.evaluate(() => { const i = new Image(); document.body.insertAdjacentHTML('beforeend', '<img src="x" onerror="window.__pwned=1" style="display:none">'); });
  await sleep(150);
  const csp = await page.evaluate(() => window.__csp || []);
  const pwned = await page.evaluate(() => window.__pwned);
  assert.strictEqual(pwned, undefined, 'innsprøytet kode skal ikke kjøre');
  const own = csp.filter(v => !/script-src|inline/.test(v));
  assert.deepStrictEqual(own, [], 'ingen blokkeringer av appens egne ting');
  assert.deepStrictEqual(errors, []);
  await br.close(); srv.close();
});

// ---------- Service worker (Chromium, ekte SW mot lokal server) ----------
// Service workeren er av på localhost/lokalt nett (så endrede filer vises straks), ?sw=on slår den på.
const SW_ON = '?sw=on';
async function swPage(storage) {
  const srv = await serve({});
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 440, height: 956 } });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.route(/supabase\.co/, r => r.abort());
  await page.routeWebSocket(/supabase\.co/, ws => ws.close());
  if (storage) await page.addInitScript((st) => { if (!localStorage.getItem('__seed')) { localStorage.setItem('__seed', '1'); Object.keys(st).forEach(k => localStorage.setItem(k, st[k])); } }, storage);
  await page.goto(srv.url + SW_ON);
  await page.evaluate(() => navigator.serviceWorker.ready);
  for (let i = 0; i < 40 && !(await page.evaluate(() => !!navigator.serviceWorker.controller)); i++) await sleep(100);
  return { srv, b, ctx, page, errors };
}
// Som å legge ut en ny versjon på Netlify.
function publish(srv, version) {
  const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').replace(/APP_VERSION = '[^']+'/, "APP_VERSION = '" + version + "'").replace(/CACHE_NAME = '[^']+'/, "CACHE_NAME = 'trenerapp-app-v" + version + "'");
  const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8').replace(/APP_VERSION = '[^']+'/, "APP_VERSION = '" + version + "'");
  srv.override = { '/sw.js': swSrc, '/app.js': appSrc };
}
const appVersionShown = (page) => page.locator('#launcherVersionBtn').textContent();
const askForUpdate = (page) => page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
test('W1 service worker: helt uten nett starter appen, med Supabase-klient', async () => {
  const { srv, b, ctx, page } = await swPage();
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('#launcherTile');
  assert.strictEqual(await page.evaluate(() => typeof window.supabase), 'object', 'SDK fra cachen');
  await page.click('#launcherTile');
  await page.waitForSelector('#launcherChoiceOverlay.open');
  await b.close(); srv.close();
});
test('W2 service worker: nett som aldri svarer holder ikke appen igjen', async () => {
  const { srv, b, page } = await swPage();
  srv.hang = true;
  const t0 = Date.now();
  await page.reload({ waitUntil: 'load', timeout: 20000 });
  const ms = Date.now() - t0;
  await page.waitForSelector('#launcherTile');
  assert.ok(ms < 2000, 'åpnet på ' + ms + ' ms');
  console.log('         (åpnet på ' + ms + ' ms med hengende nett)');
  await b.close(); srv.close();
});
test('W3 service worker: feilside fra serveren når aldri appen', async () => {
  const { srv, b, ctx, page } = await swPage();
  srv.fail = true;
  await page.reload();
  await page.waitForSelector('#launcherTile');
  srv.fail = false;
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('#launcherTile');
  await b.close(); srv.close();
});
test('O1 oppdatering: finner ny versjon, spør, og bytter ikke før brukeren svarer', async () => {
  const { srv, b, page, errors } = await swPage();
  const before = await appVersionShown(page);
  assert.strictEqual(await page.locator('#updateBanner').isVisible(), false, 'ingen banner uten ny versjon');
  publish(srv, '9.9.9');
  await page.reload();                 // oppstart med en ny versjon ute
  await page.waitForSelector('#updateBanner:not([hidden])', { timeout: 15000 });
  await page.waitForFunction(() => /9\.9\.9/.test(document.getElementById('updateBannerTitle').textContent), null, { timeout: 5000 });
  assert.strictEqual(await page.locator('#updateNowBtn').textContent(), 'Oppdater nå');
  assert.strictEqual(await appVersionShown(page), before, 'kjører fortsatt gammel versjon');
  await page.reload();                 // ny oppstart uten å ha svart: fortsatt ikke byttet, og spør igjen
  await page.waitForSelector('#updateBanner:not([hidden])', { timeout: 15000 });
  assert.strictEqual(await appVersionShown(page), before, 'fortsatt gammel etter omlasting');
  assert.deepStrictEqual(errors, []);
  await b.close(); srv.close();
});
test('O2 oppdatering: «Oppdater nå» tar i bruk ny versjon, og kampen er urørt', async () => {
  const st = team({ opponentName: 'Brann', opponentAbbr: 'BRA', globalRunning: true });
  const { srv, b, page, errors } = await swPage({ [KEYS.state]: JSON.stringify(st) });
  publish(srv, '9.9.9');
  await page.reload();
  await page.waitForSelector('#updateBanner:not([hidden])', { timeout: 15000 });
  assert.ok(/Kampen og klokkene/.test(await page.locator('#updateBannerSub').textContent()), 'beroliger når en kamp pågår');
  await Promise.all([page.waitForEvent('load', { timeout: 15000 }), page.click('#updateNowBtn')]);
  await page.waitForSelector('#launcherTile');
  assert.strictEqual(await appVersionShown(page), 'v9.9', 'ny versjon');
  assert.strictEqual(await page.locator('#updateBanner').isVisible(), false, 'ikke spurt igjen');
  const kept = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEYS.state);
  assert.strictEqual(kept.opponentName, 'Brann', 'kampen er der');
  assert.strictEqual(kept.globalRunning, true, 'klokka går');
  assert.deepStrictEqual(errors, []);
  await b.close(); srv.close();
});
test('O2b oppdatering midt i kampen: etter «Oppdater nå» står treneren i kampen, ikke på hjemskjermen', async () => {
  const st = team({ opponentName: 'Brann', opponentAbbr: 'BRA', globalRunning: false, matchClock: { baseElapsedMs: 300000, sinceTs: Date.now() } });
  const { srv, b, page, errors } = await swPage({ [KEYS.state]: JSON.stringify(st) });
  publish(srv, '9.9.9');
  await page.reload();
  await page.waitForSelector('#updateBanner:not([hidden])', { timeout: 15000 });
  await page.click('#launcherResumeBtn'); await sleep(800);
  await Promise.all([page.waitForEvent('load', { timeout: 15000 }), page.click('#updateNowBtn')]);
  await page.waitForSelector('#launcherTile', { state: 'attached' });
  await sleep(300);
  assert.ok(await page.evaluate(() => document.getElementById('launcherScreen').classList.contains('hidden')), 'rett inn i kampen');
  assert.strictEqual(await page.locator('#field [data-id="p1"]').isVisible(), true);
  assert.deepStrictEqual(errors, []);
  await b.close(); srv.close();
});
test('O2c oppdatering: banneret dekker ikke benken mens klokka går, og kommer når klokka stoppes', async () => {
  const st = team({ opponentName: 'Brann', opponentAbbr: 'BRA', globalRunning: true });
  const { srv, b, page, errors } = await swPage({ [KEYS.state]: JSON.stringify(st) });
  publish(srv, '9.9.9');
  await page.reload();
  await page.waitForSelector('#updateBanner:not([hidden])', { timeout: 15000 }); // på hjemskjermen vises det
  await page.click('#launcherResumeBtn'); await sleep(800);
  assert.strictEqual(await page.locator('#updateBanner').isVisible(), false, 'skjult mens klokka går');
  await page.click('#playPauseBtn'); await sleep(300);
  assert.strictEqual(await page.locator('#updateBanner').isVisible(), true, 'vises i pausen');
  await page.click('#playPauseBtn'); await sleep(300);
  assert.strictEqual(await page.locator('#updateBanner').isVisible(), false, 'skjult igjen når klokka starter');
  assert.deepStrictEqual(errors, []);
  await b.close(); srv.close();
});
test('L1 små iPhoner: benken har plass til en hel rad i alle design, og Angre-stripen slipper trykk gjennom', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const b = await webkit.launch();
  for (const d of ['a', 'b', 'c']) {
    const ctx = await b.newContext({ viewport: { width: 375, height: 667 }, serviceWorkers: 'block', hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const ids = ['p1','p2','p3','p4','p5','p6','p7','p8','p9'];
    const st = team({ players: ids.map(i => ({ id: i, name: 'Spiller ' + i })), onField: ids.slice(0, 5), onBench: ids.slice(5), fieldSize: 5, hasKeeper: true,
      fieldTimers: Object.fromEntries(ids.slice(0, 5).map(i => [i, { baseElapsedMs: 0, sinceTs: Date.now() }])), benchTimers: Object.fromEntries(ids.slice(5).map(i => [i, { baseElapsedMs: 0, sinceTs: Date.now() }])) });
    await page.addInitScript(([k, s, dd]) => { if (!localStorage.getItem(k)) { localStorage.setItem(k, JSON.stringify(s)); localStorage.setItem('spillerbytte_design_v1', dd); localStorage.setItem('spillerbytte_tips_seen_v1', '{"swap":1,"goal":1,"due":1}'); } }, [KEYS.state, st, d]);
    await page.route('**/*', (route) => route.request().url().includes('cdn.jsdelivr.net') ? route.fulfill({ contentType: 'application/javascript', body: MOCK_SDK }) : route.continue());
    await page.goto(srv.url); await page.click('#launcherResumeBtn'); await sleep(800);
    const m = await page.evaluate(() => ({ bench: document.getElementById('bench').getBoundingClientRect().height, tok: document.querySelector('#bench .bench-token').getBoundingClientRect().height }));
    assert.ok(m.bench >= m.tok, d + ': benken (' + Math.round(m.bench) + ') rommer en innbytter (' + Math.round(m.tok) + ')');
    // Angre-stripen: bare knappen fanger trykk
    await page.evaluate(() => { document.getElementById('undoToast').classList.add('show'); });
    const pe = await page.evaluate(() => [getComputedStyle(document.getElementById('undoToast')).pointerEvents, getComputedStyle(document.getElementById('undoToastBtn')).pointerEvents]);
    assert.deepStrictEqual(pe, ['none', 'auto'], d + ': stripen slipper trykk gjennom, knappen fanger');
    await ctx.close();
  }
  await b.close(); srv.close();
});
test('L2 ventetid: innbytterens byttemerke synes i alle design, og bryteren står under Byttetid', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const b = await webkit.launch();
  const shots = process.env.SHOTS;
  for (const d of ['a', 'b', 'c']) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const ids = ['p1','p2','p3','p4'];
    const st = team({ players: ids.map(i => ({ id: i, name: 'Spiller ' + i })), onField: ids.slice(0, 3), onBench: ['p4'], fieldSize: 3,
      swapTimeBasis: 'bench', defaultDurationMs: 60000,
      fieldTimers: Object.fromEntries(ids.slice(0, 3).map(i => [i, { baseElapsedMs: 200000, sinceTs: Date.now() }])), benchTimers: { p4: { baseElapsedMs: 70000, sinceTs: Date.now() } } });
    await page.addInitScript(([k, s, dd]) => { if (!localStorage.getItem(k)) { localStorage.setItem(k, JSON.stringify(s)); localStorage.setItem('spillerbytte_design_v1', dd); localStorage.setItem('spillerbytte_tips_seen_v1', '{"swap":1,"goal":1,"due":1}'); } }, [KEYS.state, st, d]);
    await page.goto(srv.url); await page.click('#launcherResumeBtn'); await sleep(800);
    const m = await page.evaluate(() => {
      const tok = document.querySelector('#bench [data-id="p4"]');
      const badge = tok.querySelector('.badge-warning');
      return { level: tok.dataset.level, badge: badge ? getComputedStyle(badge).display : 'none', ring: getComputedStyle(tok.querySelector('.avatar')).boxShadow,
        sw: getComputedStyle(tok.querySelector('.stopwatch')).color, swPlain: getComputedStyle(document.querySelector('#bench .label')).color,
        fieldBadges: Array.from(document.querySelectorAll('#field .badge-warning')).length, fieldLevels: Array.from(document.querySelectorAll('#field .field-token')).map(e => e.dataset.level).join('') };
    });
    assert.strictEqual(m.level, 'due', d);
    assert.ok(m.badge !== 'none' || /rgb/.test(m.ring), d + ': merket eller ringen synes (' + m.badge + ', ' + m.ring + ')');
    assert.strictEqual(m.fieldBadges + m.fieldLevels.length, 0, d + ': utespillerne er umerket');
    if (shots) await page.screenshot({ path: path.join(shots, 'benk-' + d + '.png') });
    await page.click('#settingsBtn'); await sleep(400);
    const seg = await page.evaluate(() => { const r = document.getElementById('swapBasisSeg').getBoundingClientRect(); return { w: r.width, h: r.height, note: document.getElementById('swapBasisNote').textContent }; });
    assert.ok(seg.w > 150 && seg.h > 20 && /3:00/.test(seg.note), d + ': ' + JSON.stringify(seg));
    if (shots) { await page.locator('#swapBasisSeg').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(shots, 'innst-' + d + '.png') }); }
    await page.click('#settingsModal .info-btn[data-info="swapBasis"]'); await sleep(300);
    const pop = await page.evaluate(() => { const m = document.getElementById('infoPopupModal'); const r = document.getElementById('infoPopupText').getBoundingClientRect(); return { open: m.classList.contains('open'), h: r.height, title: document.getElementById('infoPopupTitle').textContent }; });
    assert.ok(pop.open && pop.h > 100 && /Ventetid/.test(pop.title), d + ': ' + JSON.stringify(pop));
    if (shots) await page.screenshot({ path: path.join(shots, 'info-' + d + '.png') });
    await ctx.close();
  }
  await b.close(); srv.close();
});
test('L3 lagets standarder: byttetid måler ventetid eller tid på banen, med forklaring bak i-knappen', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const b = await webkit.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(srv.url); await sleep(500);
  await page.click('#settingsTile'); await sleep(400);
  // Ny enhet er i enkel modus: målet er skjult til avansert er slått på.
  assert.strictEqual(await page.locator('#settingsSwapBasisSeg').isVisible(), false, 'skjult i enkel modus');
  await page.click('#uiModeSeg [data-mode-pick="advanced"]'); await sleep(100);
  await page.locator('#settingsSwapBasisSeg').scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => ({ active: document.querySelector('#settingsSwapBasisSeg .active').dataset.basis, note: document.getElementById('settingsSwapBasisNote').textContent }));
  assert.strictEqual(before.active, 'bench');
  assert.ok(/1:30/.test(before.note), before.note);
  await page.click('#settingsSwapBasisSeg [data-basis="field"]');
  assert.ok(/5 min/.test(await page.locator('#settingsSwapBasisNote').textContent()));
  assert.strictEqual(await page.evaluate(() => document.querySelector('#settingsSwapBasisSeg .active').dataset.basis), 'field');
  await sleep(400);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'lag-standard.png') });
  await page.click('#settingsScreen .info-btn[data-info="swapBasis"]'); await sleep(300);
  assert.ok(await page.locator('#infoPopupText').isVisible(), 'forklaringen vises over innstillingene');
  await b.close(); srv.close();
});
test('L4 enkel modus og bruksanvisning: riktige deler skjules, og bruksanvisningen ser riktig ut i alle design', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const b = await webkit.launch();
  const shots = process.env.SHOTS;
  for (const d of ['a', 'b', 'c']) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.addInitScript((dd) => { if (!localStorage.getItem('__seed')) { localStorage.setItem('__seed', '1'); localStorage.setItem('spillerbytte_design_v1', dd); } }, d);
    await page.goto(srv.url); await sleep(500);
    // Hjemskjermen: «Bruksanvisning · v2.5» og boblen for nye.
    assert.ok(await page.locator('#launcherManualBtn').isVisible());
    assert.ok(await page.locator('#manualHint').isVisible(), 'boblen vises på ny enhet');
    const mb = await page.locator('#launcherManualBtn').boundingBox(), vb = await page.locator('#launcherVersionBtn').boundingBox();
    assert.ok(Math.abs(mb.y - vb.y) < 4, 'på samme linje som versjonen');
    if (shots) await page.screenshot({ path: path.join(shots, 'hjem-' + d + '.png') });
    // Innstillinger i enkel modus.
    await page.click('#settingsTile'); await sleep(400);
    for (const sel of ['#settingsKeeperSeg', '#settingsDefaultRankCumulative', '#settingsPrewarnToggle']) {
      assert.strictEqual(await page.locator(sel).evaluate(el => !!el.closest('.adv-only') && getComputedStyle(el.closest('.adv-only')).display === 'none'), true, sel + ' skjult');
    }
    assert.ok(await page.locator('#settingsScreen .adv-hint').isVisible(), 'hint-linjen vises');
    assert.ok(await page.locator('#settingsHalvesSeg').isVisible());
    if (shots) await page.screenshot({ path: path.join(shots, 'innst-enkel-' + d + '.png') });
    // Bruksanvisningen fra Innstillinger, oppå skjermen.
    await page.locator('#settingsLegendBtn').scrollIntoViewIfNeeded();
    await page.click('#settingsLegendBtn'); await sleep(450);
    assert.ok(await page.locator('#manualStep').isVisible());
    const covered = await page.evaluate(() => { const r = document.getElementById('manualStep').getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + 10); return !!el.closest('#manualScreen'); });
    assert.ok(covered, 'bruksanvisningen ligger oppå Innstillinger');
    const noScrollX = await page.evaluate(() => { const b = document.getElementById('manualBody'); return b.scrollWidth <= b.clientWidth + 1; });
    assert.ok(noScrollX, 'ingen sidelengs scrolling');
    // Kontrast: tekst i steget er lys på mørk flate i alle design.
    const lum = await page.evaluate(() => { const c = getComputedStyle(document.querySelector('.manual-step-x')).color.match(/\d+/g).map(Number); return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255; });
    assert.ok(lum > 0.6, 'stegteksten er lys: ' + lum);
    await page.click('#manualStep [data-manual-step="1"]'); await sleep(100);
    await page.click('#manualSections .fold-h'); await sleep(350);
    assert.ok(await page.locator('#manualSections .manual-item').first().isVisible());
    if (shots) await page.screenshot({ path: path.join(shots, 'bruksanvisning-' + d + '.png') });
    await page.click('#manualSymbols .fold-h'); await sleep(350);
    await page.locator('#manualSymbols .legend-row').last().scrollIntoViewIfNeeded();
    if (shots) await page.screenshot({ path: path.join(shots, 'symboler-' + d + '.png') });
    await ctx.close();
  }
  // Rotert, ny enhet: boblen og lenken får plass uten scrolling.
  for (const viewport of [{ width: 844, height: 390 }, { width: 568, height: 320 }]) {
    const ctx = await b.newContext({ viewport, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await page.addInitScript(() => { const mm = window.matchMedia.bind(window); window.matchMedia = (q) => /hover: none/.test(q) ? { matches: true, addEventListener() {}, removeEventListener() {} } : mm(q); });
    await page.goto(srv.url); await sleep(500);
    if (shots) await page.screenshot({ path: path.join(shots, 'hjem-rotert-' + viewport.width + '.png') });
    for (const sel of ['#launcherManualBtn', '#manualHint', '#launcherVersionBtn', '#settingsTile']) {
      const r = await page.locator(sel).evaluate(el => { const q = el.getBoundingClientRect(); return { top: q.top, bottom: q.bottom, left: q.left, right: q.right }; });
      assert.ok(r.top >= 0 && r.bottom <= viewport.height && r.left >= 0 && r.right <= viewport.width, sel + ' utenfor ' + viewport.width + ': ' + JSON.stringify(r));
    }
    await ctx.close();
  }
  await b.close(); srv.close();
});
test('L5 forlat og slett delt økt: eieren ser begge, medtreneren bare Forlat, og alt får plass i alle design', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const b = await webkit.launch();
  for (const eier of ['devA', 'devB']) {
    const st = team({ sessionOwnerDeviceId: eier, participants: [{ deviceId: 'devA', joinedAt: 1 }, { deviceId: 'devB', joinedAt: 2 }] });
    const { ctx, page, errors } = await bootMatch(b, srv, st, { code: '123' });
    for (const design of ['a', 'b', 'c']) for (const vp of [{ width: 320, height: 568 }, { width: 440, height: 956 }]) {
      await page.setViewportSize(vp);
      await page.evaluate((d) => { document.documentElement.dataset.design = d; document.getElementById('closeSessionBtn').click(); }, design);
      await sleep(250);
      const hvor = eier + ' design ' + design + ' ' + vp.width;
      assert.strictEqual(await page.locator('#deleteSessionBtn').isVisible(), eier === 'devA', hvor);
      const kort = await page.locator('#closeSessionConfirmModal .modal-card').boundingBox();
      for (const id of ['closeSessionConfirmBtn', 'closeSessionCancelBtn'].concat(eier === 'devA' ? ['deleteSessionBtn'] : [])) {
        const r = await page.locator('#' + id).boundingBox();
        assert.ok(r.height >= 42 && r.x >= kort.x && r.x + r.width <= kort.x + kort.width + 1 && r.y + r.height <= vp.height, hvor + ' ' + id + ' ' + JSON.stringify(r));
      }
      if (eier === 'devA') {
        if (process.env.BILDER) await page.screenshot({ path: process.env.BILDER + '/slett-' + design + '-' + vp.width + '.png' });
        await page.click('#deleteSessionBtn');
        assert.strictEqual(await page.locator('#deleteSessionBtn').textContent(), 'Trykk igjen for å slette', hvor);
        await sleep(250);
        const farge = await page.locator('#deleteSessionBtn').evaluate(e => getComputedStyle(e).backgroundColor.match(/[\d.]+/g).map(Number));
        assert.ok(farge[0] > 200 && farge[1] < 130 && farge[2] < 130 && (farge[3] === undefined || farge[3] === 1), hvor + ': andre trykk skal være tydelig rødt, er ' + farge);
        if (process.env.BILDER) await page.screenshot({ path: process.env.BILDER + '/slett2-' + design + '-' + vp.width + '.png' });
      }
      await page.click('#closeSessionCancelBtn');
    }
    assert.deepStrictEqual(errors, []);
    await ctx.close();
  }
  await b.close(); srv.close();
});
test('O3 oppdatering: × skjuler til neste oppstart, og versjonen i vinduet ser etter på nytt', async () => {
  const { srv, b, page } = await swPage();
  const before = await appVersionShown(page);
  await page.click('#launcherVersionBtn'); await sleep(300);
  await page.click('#checkUpdateBtn'); await sleep(400);
  assert.ok(/nyeste versjon/.test(await page.locator('#checkUpdateNote').textContent()), await page.locator('#checkUpdateNote').textContent());
  publish(srv, '9.9.9');
  await page.click('#checkUpdateBtn');
  await page.waitForSelector('#updateBanner:not([hidden])', { timeout: 15000 });
  await page.click('#updateLaterBtn');
  assert.strictEqual(await page.locator('#updateBanner').isVisible(), false, 'skjult');
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(500);
  assert.strictEqual(await page.locator('#updateBanner').isVisible(), false, 'maser ikke når appen hentes frem');
  assert.strictEqual(await appVersionShown(page), before);
  await page.reload();
  await page.waitForSelector('#updateBanner:not([hidden])', { timeout: 15000 });
  await b.close(); srv.close();
});
test('O4 oppdatering: finner ny versjon når appen hentes frem, uten omstart', async () => {
  const { srv, b, page } = await swPage();
  await askForUpdate(page); // oppstartssjekken må være ferdig, ellers slår nettleseren de to sammen og finner den gamle
  publish(srv, '9.9.9');
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForSelector('#updateBanner:not([hidden])', { timeout: 15000 });
  await b.close(); srv.close();
});
test('O5 oppgradering fra 2.3.x: går rett over uten å spørre, og uten omstart', async () => {
  // Det vesentlige fra service workeren i 2.3.x: gammelt cachenavn, nett først, tok over med en gang.
  const oldSw = `var CACHE_NAME = 'trenerapp-shell-v2.3.4';
    self.addEventListener('install', function(e){ self.skipWaiting(); e.waitUntil(caches.open(CACHE_NAME).then(function(c){ return c.addAll(['/index.html']); })); });
    self.addEventListener('activate', function(e){ e.waitUntil(self.clients.claim()); });
    self.addEventListener('fetch', function(e){ if (e.request.method === 'GET') e.respondWith(fetch(e.request)); });`;
  const srv = await serve({});
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 440, height: 956 } });
  const page = await ctx.newPage();
  await page.route(/supabase\.co/, r => r.abort());
  await page.routeWebSocket(/supabase\.co/, ws => ws.close());
  srv.override = { '/sw.js': oldSw };
  await page.goto(srv.url + SW_ON);
  await page.evaluate(() => navigator.serviceWorker.ready);
  for (let i = 0; i < 40 && !(await page.evaluate(() => !!navigator.serviceWorker.controller)); i++) await sleep(100);
  assert.ok((await page.evaluate(() => caches.keys())).some(n => n.startsWith('trenerapp-shell-')), 'gammel cache finnes');
  srv.override = null;
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
  await page.waitForFunction(() => caches.keys().then(k => k.every(n => !n.startsWith('trenerapp-shell-')) && k.some(n => n.startsWith('trenerapp-app-'))), null, { timeout: 15000 });
  assert.strictEqual(await page.locator('#updateBanner').isVisible(), false, 'ingen spørsmål');
  await b.close(); srv.close();
});
test('O6 lokalt: uten ?sw=on er service workeren av, og en gammel fjernes', async () => {
  const { srv, b, page } = await swPage();
  assert.strictEqual(await page.evaluate(() => navigator.serviceWorker.getRegistrations().then(r => r.length)), 1);
  await page.goto(srv.url);
  await page.waitForFunction(() => navigator.serviceWorker.getRegistrations().then(r => r.length === 0), null, { timeout: 8000 });
  await page.waitForFunction(() => caches.keys().then(k => k.length === 0), null, { timeout: 8000 });
  await page.click('#launcherVersionBtn'); await sleep(300);
  await page.click('#checkUpdateBtn');
  assert.ok(/lokalt/.test(await page.locator('#checkUpdateNote').textContent()));
  await b.close(); srv.close();
});

// ---------- Myntkast ----------
// Chromium med programvaretegning, så WebGL finnes også uten skjermkort.
const GL_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const RESULT_RE = /^(Hjemmelaget \(rød\)|Bortelaget \(blå\)) starter med ballen!$/;
async function openCoin(br, srv, design, viewport, init) {
  const page = await openHome(br, srv, design, viewport, false);
  const warnings = [];
  page.on('console', m => { if (/Myntkast 3D/.test(m.text())) warnings.push(m.text()); });
  page.on('pageerror', e => warnings.push(String(e.message)));
  if (init) await page.evaluate(init);
  await page.click('#coinTile');
  await sleep(600);
  return { page, warnings };
}
for (const design of ['a', 'b', 'c']) {
  test('M-' + design + ' myntkast i 3D: mynten og panelet får plass, stående, liten og liggende telefon, design ' + design, async () => {
    const srv = await serve({ mockSdk: MOCK_SDK });
    const br = await chromium.launch({ args: GL_ARGS });
    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      const { page, warnings } = await openCoin(br, srv, design, viewport);
      const tag = design + ' ' + viewport.width + 'x' + viewport.height;
      assert.ok(await page.locator('#coinFlipScreen.coin-3d').count(), '3D er i bruk ' + tag);
      assert.deepStrictEqual(warnings, [], 'shaderen kompilerer ' + tag);
      assert.ok(await page.locator('#coinGlCanvas').isVisible(), 'lerretet vises ' + tag);
      assert.ok(await page.locator('#coinPanelFlip').isHidden(), 'CSS-mynten er skjult ' + tag);
      const size = await page.locator('#coinGlCanvas').evaluate(c => [c.width, c.height]);
      assert.ok(size[0] >= viewport.width && size[1] >= viewport.height, 'lerretet har skjermens oppløsning ' + tag);
      await page.locator('#coinFlipStartBtn').scrollIntoViewIfNeeded();
      const btn = await rectOf(page, '#coinFlipStartBtn'), panel = await rectOf(page, '#coinPanelPick'), close = await rectOf(page, '#coinFlipCloseBtn');
      assert.ok(btn.bottom <= viewport.height + 1 && btn.right <= viewport.width + 1, '«Kast mynt» kan nås ' + tag);
      // Fritt felt til mynten: over panelet på høykant, til venstre for det på langs.
      const free = viewport.width > viewport.height ? panel.left : panel.top + 30 - close.bottom;
      assert.ok(free >= 100, 'mynten har plass (' + Math.round(free) + ' px) ' + tag);
      const sw = await rectOf(page, '#coinHomeColorGrid .coin-swatch[data-color="green"]');
      assert.ok(sw.right - sw.left >= 28, 'fargeknappene er store nok til en finger ' + tag);
      assert.strictEqual(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'ingen sidelengs scrolling ' + tag);
      if (process.env.SHOTS) { await sleep(500); await page.screenshot({ path: path.join(process.env.SHOTS, 'mynt-' + design + '-' + viewport.width + '.png') }); }
      await page.close();
    }
    await br.close(); srv.close();
  });
}
test('M1 myntkast i 3D: fargevalg, kast, resultat, kast på nytt og Ferdig', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const br = await chromium.launch({ args: GL_ARGS });
  // Liten skjerm: programvaretegningen i testen er treg, og kastet går på klokketid.
  const { page, warnings } = await openCoin(br, srv, 'a', { width: 320, height: 568 });
  // Like farger stopper kastet med en feilmelding, som før.
  await page.click('#coinAwayColorGrid .coin-swatch[data-color="red"]');
  await page.click('#coinFlipStartBtn');
  assert.ok(await page.locator('#coinColorError').isVisible(), 'feilmelding ved like farger');
  assert.ok(await page.locator('#coinPanelPick').isVisible());
  await page.click('#coinAwayColorGrid .coin-swatch[data-color="blue"]');
  assert.ok(await page.locator('#coinColorError').isHidden());
  await page.click('#coinFlipStartBtn');
  await sleep(300);
  assert.ok(await page.locator('#coinPanelPick').isHidden() && await page.locator('#coinPanelResult').isHidden(), 'bare mynten vises i lufta');
  if (process.env.SHOTS) { await sleep(900); await page.screenshot({ path: path.join(process.env.SHOTS, 'mynt-kast.png') }); }
  await page.waitForSelector('#coinPanelResult:not([hidden])', { timeout: 12000 });
  const first = await page.locator('#coinResultText').textContent();
  assert.ok(RESULT_RE.test(first), 'resultatsetningen er som før: ' + first);
  assert.ok(await page.locator('#coinResultBadge').isHidden(), 'gullmerket er erstattet av mynten');
  assert.ok(await page.locator('.coin-result-who').isVisible() && await page.locator('.coin-result-paren').first().isHidden());
  if (process.env.SHOTS) { await sleep(400); await page.screenshot({ path: path.join(process.env.SHOTS, 'mynt-resultat.png') }); }
  await page.click('#coinFlipAgainBtn');
  await sleep(200);
  assert.ok(await page.locator('#coinPanelResult').isHidden(), 'nytt kast skjuler resultatet');
  await page.waitForSelector('#coinPanelResult:not([hidden])', { timeout: 12000 });
  assert.ok(RESULT_RE.test(await page.locator('#coinResultText').textContent()));
  await page.click('#coinFlipDoneBtn');
  assert.strictEqual(await page.locator('#coinFlipScreen.open').count(), 0, 'Ferdig lukker myntkastet');
  assert.deepStrictEqual(warnings, []);
  await br.close(); srv.close();
});
test('M3 myntkast i 3D: lukket midt i et kast låser ingenting, og åpner på fargevalget igjen', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const br = await chromium.launch({ args: GL_ARGS });
  const { page, warnings } = await openCoin(br, srv, 'a', { width: 320, height: 568 });
  await page.click('#coinFlipStartBtn'); await sleep(300);
  await page.click('#coinFlipCloseBtn'); await sleep(200);
  assert.strictEqual(await page.locator('#coinFlipScreen.open').count(), 0);
  await page.click('#coinTile'); await sleep(400);
  assert.ok(await page.locator('#coinPanelPick').isVisible(), 'tilbake på fargevalget');
  assert.ok(await page.locator('#coinPanelResult').isHidden(), 'det avbrutte kastet ga ikke noe resultat');
  await page.click('#coinFlipStartBtn');
  await page.waitForSelector('#coinPanelResult:not([hidden])', { timeout: 12000 });
  assert.ok(RESULT_RE.test(await page.locator('#coinResultText').textContent()));
  assert.deepStrictEqual(warnings, []);
  await br.close(); srv.close();
});
test('M2 myntkast uten WebGL, og når grafikken ryker midt i kastet: CSS-mynten tar over', async () => {
  const srv = await serve({ mockSdk: MOCK_SDK });
  const wk = await webkit.launch();
  const a = await openCoin(wk, srv, 'a', { width: 390, height: 844 }, () => { delete window.WebGLRenderingContext; });
  assert.strictEqual(await a.page.locator('#coinFlipScreen.coin-3d').count(), 0, 'ingen 3D uten WebGL');
  assert.ok(await a.page.locator('#coinGlCanvas').isHidden());
  await a.page.click('#coinFlipStartBtn'); await sleep(300);
  assert.ok(await a.page.locator('#coinPanelFlip').isVisible(), 'CSS-mynten snurrer');
  await a.page.waitForSelector('#coinPanelResult:not([hidden])', { timeout: 8000 });
  assert.ok(RESULT_RE.test(await a.page.locator('#coinResultText').textContent()));
  assert.ok(await a.page.locator('#coinResultBadge').isVisible(), 'gullmerket vises som før');
  assert.deepStrictEqual(a.warnings, []);
  await wk.close();
  const br = await chromium.launch({ args: GL_ARGS });
  const b = await openCoin(br, srv, 'a', { width: 390, height: 844 });
  assert.ok(await b.page.locator('#coinFlipScreen.coin-3d').count());
  await b.page.click('#coinFlipStartBtn'); await sleep(400);
  await b.page.locator('#coinGlCanvas').evaluate(c => c.dispatchEvent(new Event('webglcontextlost')));
  await b.page.waitForSelector('#coinPanelResult:not([hidden])', { timeout: 2000 });
  assert.ok(RESULT_RE.test(await b.page.locator('#coinResultText').textContent()), 'kastet som var i gang får et resultat');
  assert.strictEqual(await b.page.locator('#coinFlipScreen.coin-3d').count(), 0);
  await b.page.click('#coinFlipAgainBtn'); await sleep(300);
  assert.ok(await b.page.locator('#coinPanelFlip').isVisible(), 'neste kast bruker CSS-mynten');
  await b.page.waitForSelector('#coinPanelResult:not([hidden])', { timeout: 8000 });
  await br.close(); srv.close();
});

(async () => {
  let pass = 0, fail = 0;
  for (const [n, f] of tests) {
    if (only && !n.startsWith(only)) continue;
    try { await Promise.race([f(), sleep(45000).then(() => { throw new Error('timeout 45s'); })]); pass++; console.log('  ok   ' + n); }
    catch (e) { fail++; console.log('  FEIL ' + n + '\n         ' + String(e.message).split('\n').slice(0, 2).join(' | ')); }
  }
  console.log(`\n${pass} ok, ${fail} feil av ${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
