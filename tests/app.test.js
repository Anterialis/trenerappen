const { makeBackend, loadApp, team, KEYS, sleep } = require('./h');
const assert = require('assert');
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const only = process.argv.slice(2).find(x => !x.startsWith('--')); // navnestart, kjører bare de testene
const MIN = 60000;

function sharedPair(extra, ownerExtra) {
  const be = makeBackend();
  const base = team(Object.assign({ sessionOwnerDeviceId: 'devA', participants: [{ deviceId: 'devA', joinedAt: 1 }, { deviceId: 'devB', joinedAt: 2 }] }, extra));
  be.insertSession('123', base);
  const st = (id) => ({ [KEYS.state]: base, [KEYS.code]: '123', [KEYS.dev]: id });
  const A = loadApp(be, { storage: st('devA') });
  const B = loadApp(be, { storage: st('devB') });
  return { be, A, B, base };
}
const row = (be) => be.tables.sessions['123'];
const clickAs = (d, id) => d.w.document.getElementById(id).click();

// ---------- TID / ANGRE ----------
test('T1a angre etter pause: klokka står og hopper ikke', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  A.t.togglePlayPause();
  A.adv(2 * MIN);
  A.t.performSwap('p1', 'p4'); A.t.saveState(); A.t.renderAll();
  A.adv(1 * MIN);
  A.t.togglePlayPause();            // pause, f.eks. i pausen
  const clockAtPause = A.t.matchClockElapsed(A.clock.t);
  A.adv(10 * MIN);
  A.t.undoLastAction();
  assert.strictEqual(A.t.state.globalRunning, false, 'skal fortsatt stå på pause');
  assert.strictEqual(A.t.matchClockElapsed(A.clock.t), clockAtPause, 'klokka skal ikke hoppe');
  assert.deepStrictEqual(Array.from(A.t.state.onField).sort(), ['p1', 'p2', 'p3']);
  A.close();
});
test('T1b angre etter start: klokka går og tiden beholdes', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  A.t.performSwap('p1', 'p4'); A.t.saveState(); A.t.renderAll();   // bytte mens pauset
  A.t.togglePlayPause();
  A.adv(5 * MIN);
  A.t.undoLastAction();
  assert.strictEqual(A.t.state.globalRunning, true, 'klokka skal gå');
  assert.strictEqual(A.t.matchClockElapsed(A.clock.t), 5 * MIN, 'spilletiden skal være der');
  A.close();
});
test('T2 fjern dødtid: pause i 10 min fjerner ikke spilt tid', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  A.t.togglePlayPause(); A.adv(8 * MIN);
  A.t.togglePlayPause(); A.adv(10 * MIN);
  A.t.openSettings(false);
  assert.strictEqual(A.els().removeDeadTimeBtn.hidden, true, 'knappen skal skjules når klokka står');
  const before = A.t.matchClockElapsed(A.clock.t);
  A.click('removeDeadTimeBtn'); A.click('removeDeadTimeConfirmBtn');
  assert.strictEqual(A.t.matchClockElapsed(A.clock.t), before, 'ingen spilletid skal forsvinne');
  A.close();
});
test('T2b fjern dødtid mens klokka går: bare tiden siden siste handling', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  A.t.togglePlayPause(); A.adv(8 * MIN);
  A.t.performSwap('p1', 'p4'); A.t.saveState(); A.t.renderAll();
  A.adv(4 * MIN);
  A.t.openSettings(false);
  assert.strictEqual(A.els().removeDeadTimeBtn.hidden, false);
  A.click('removeDeadTimeBtn'); A.click('removeDeadTimeConfirmBtn');
  assert.strictEqual(A.t.matchClockElapsed(A.clock.t), 8 * MIN);
  A.close();
});
test('T3 sinceTs i fremtiden (klokkeavvik) gir ikke negativ tid', async () => {
  const be = makeBackend();
  const s = team({ globalRunning: true }); s.fieldTimers.p1.sinceTs = 1800000000000 + 5000; s.matchClock.sinceTs = 1800000000000 + 5000;
  const A = loadApp(be, { storage: { [KEYS.state]: s } });
  await sleep(5);
  assert.ok(A.t.fieldElapsed('p1', A.clock.t) >= 0);
  assert.ok(A.t.matchClockElapsed(A.clock.t) >= 0);
  A.close();
});
test('U1 angre ruller ikke tilbake eierskap, kamptid eller motstander', async () => {
  const { A, B } = sharedPair();
  await sleep(10);
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  await sleep(5);
  A.t.state.matchDurationMs = 20 * MIN;
  A.t.state.opponentName = 'Brann';
  A.t.state.sessionOwnerDeviceId = 'devB';
  A.t.saveState();
  await sleep(5);
  // B adopterer og A beholder sin angrestabel (A sin egen endring)
  A.t.undoLastAction();
  assert.strictEqual(A.t.state.sessionOwnerDeviceId, 'devB', 'eierskap skal ikke rulles tilbake');
  assert.strictEqual(A.t.state.matchDurationMs, 20 * MIN, 'kamptid skal ikke rulles tilbake');
  assert.strictEqual(A.t.state.opponentName, 'Brann', 'motstander skal ikke rulles tilbake');
  assert.deepStrictEqual(Array.from(A.t.state.onField).sort(), ['p1', 'p2', 'p3'], 'selve byttet skal angres');
  A.close(); B.close();
});
test('U2 angre gjenoppretter continueCount', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team({ continueCount: 2 }) } });
  await sleep(5);
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  A.t.state.continueCount = 0;
  A.t.undoLastAction();
  assert.strictEqual(A.t.state.continueCount, 2);
  A.close();
});

// ---------- SYNK ----------
test('S1 gammel enhet overskriver ikke serveren ved gjentilkobling, og henter ny state', async () => {
  const { be, A, B } = sharedPair();
  await sleep(15);
  B.client.offline = true;
  for (let i = 0; i < 5; i++) { const f = A.t.state.onField[0], b = A.t.state.onBench[0]; A.t.performSwap(f, b); A.t.saveState(); await sleep(2); }
  const good = A.t.state.swapCount;
  assert.strictEqual(good, 5);
  assert.strictEqual(row(be).data.swapCount, 5);
  B.client.offline = false;
  B.client.rejoin();
  await sleep(30);
  assert.strictEqual(row(be).data.swapCount, 5, 'serveren skal beholde A sine 5 bytter');
  assert.strictEqual(B.t.state.swapCount, 5, 'B skal ha hentet A sine bytter');
  A.close(); B.close();
});
test('S1b utdatert skriving som kommer sent blir avvist av serveren', async () => {
  const { be, A, B } = sharedPair();
  await sleep(15);
  B.client.offline = true;
  for (let i = 0; i < 3; i++) { const f = A.t.state.onField[0], b = A.t.state.onBench[0]; A.t.performSwap(f, b); A.t.saveState(); await sleep(2); }
  B.client.offline = false; B.client.realtimeDown = true;
  B.t.state.opponentName = 'Gammel'; B.t.pushRemoteState();    // B tror den er oppdatert
  await sleep(30);
  assert.strictEqual(row(be).data.swapCount, 3, 'serveren skal ikke rulles tilbake');
  A.close(); B.close();
});
test('S1c skjermlås uten endringer skriver ikke til serveren', async () => {
  const { be, A, B } = sharedPair();
  await sleep(20);
  const w = be.writes, rev = row(be).data.rev;
  B.setHidden(true);
  await sleep(10);
  assert.strictEqual(be.writes, w, 'ingen skriving');
  assert.strictEqual(row(be).data.rev, rev, 'rev uendret');
  A.close(); B.close();
});
test('S1d skjermlås hos B tømmer ikke A sin angrehistorikk', async () => {
  const { A, B } = sharedPair();
  await sleep(20);
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  await sleep(10);
  assert.strictEqual(A.t.undoLen, 1);
  B.setHidden(true);
  await sleep(10);
  assert.strictEqual(A.t.undoLen, 1, 'angre skal overleve at B låser skjermen');
  A.close(); B.close();
});
test('S1e lokale endringer gjort uten nett sendes når nettet er tilbake', async () => {
  const { be, A, B } = sharedPair();
  await sleep(15);
  A.client.offline = true;
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  await sleep(10);
  A.client.offline = false;
  A.w.dispatchEvent(new A.w.Event('online'));
  await sleep(30);
  assert.strictEqual(row(be).data.swapCount, 1, 'serveren skal ha byttet');
  assert.strictEqual(B.t.state.swapCount, 1, 'B skal ha byttet');
  A.close(); B.close();
});
test('S2 leser får ny state etter skjermlås (ingen push, men henter)', async () => {
  const { be, A, B } = sharedPair({ shareEditable: false });
  await sleep(20);
  assert.strictEqual(B.t.canEdit(), false);
  B.client.realtimeDown = true;
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  await sleep(10);
  assert.strictEqual(B.t.state.swapCount, 0, 'B har gått glipp av oppdateringen');
  B.client.realtimeDown = false;
  const w = be.writes;
  B.setHidden(true); B.setHidden(false);
  await sleep(30);
  assert.strictEqual(B.t.state.swapCount, 1, 'B skal ha hentet');
  assert.strictEqual(be.writes, w, 'leseren skal ikke skrive');
  A.close(); B.close();
});
test('S3 gjenbrukt kode: gammel enhet overskriver ikke en annen sin økt', async () => {
  const be = makeBackend();
  const other = team({ players: [{ id: 'x1', name: 'Fremmed' }], onField: ['x1'], onBench: [], fieldTimers: {}, benchTimers: {}, rev: 3, sessionUid: 'ny-okt', sessionOwnerDeviceId: 'fremmed' });
  be.insertSession('123', other, 'fremmed');
  const mine = team({ rev: 500, sessionUid: 'gammel-okt', sessionOwnerDeviceId: 'devA' });
  const A = loadApp(be, { storage: { [KEYS.state]: mine, [KEYS.code]: '123', [KEYS.dev]: 'devA' } });
  await sleep(30);
  assert.strictEqual(row(be).data.players[0].name, 'Fremmed', 'fremmed økt skal være urørt');
  assert.strictEqual(A.t.sessionCode, null, 'enheten skal ha koblet fra');
  assert.strictEqual(A.t.state.players.length, 5, 'egen kamp beholdes lokalt');
  A.close();
});
test('S4 hentet nyere state før auto-pause-sjekk ved oppvåkning', async () => {
  const { be, A, B } = sharedPair({ globalRunning: true });
  await sleep(20);
  B.client.realtimeDown = true;
  // A er aktiv i 2 timer; B sover (og går glipp av alt)
  A.adv(120 * MIN); B.adv(120 * MIN);
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  await sleep(10);
  B.client.realtimeDown = false;
  B.setHidden(true); B.setHidden(false);
  await sleep(30);
  assert.strictEqual(row(be).data.globalRunning, true, 'serveren skal ikke fryses av B');
  assert.strictEqual(B.t.state.globalRunning, true, 'B skal ha fulgt A');
  A.close(); B.close();
});

test('S5 rad uten rev (finnes i produksjon): skriving kommer likevel fram, uten løkke', async () => {
  const be = makeBackend();
  const base = team({ sessionOwnerDeviceId: 'devA', participants: [{ deviceId: 'devA', joinedAt: 1 }] });
  be.insertSession('123', Object.assign({}, base, { rev: undefined }));
  delete be.tables.sessions['123'].data.rev;
  const A = loadApp(be, { storage: { [KEYS.state]: base, [KEYS.code]: '123', [KEYS.dev]: 'devA' } });
  await sleep(20);
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  await sleep(40);
  assert.strictEqual(row(be).data.swapCount, 1, 'byttet skal være lagret');
  assert.ok(typeof row(be).data.rev === 'number', 'raden har rev nå');
  const w = be.writes; await sleep(60);
  assert.strictEqual(be.writes, w, 'ingen skriveløkke');
  A.close();
});
test('S6 hengende første henting blokkerer ikke synk for godt', async () => {
  const be = makeBackend();
  const base = team({ sessionOwnerDeviceId: 'devA', participants: [{ deviceId: 'devA', joinedAt: 1 }] });
  be.insertSession('123', base);
  const A = loadApp(be, { prepare: c => { c.hang = true; }, storage: { [KEYS.state]: base, [KEYS.code]: '123', [KEYS.dev]: 'devA' } });
  await sleep(20);
  A.t.performSwap('p1', 'p4'); A.t.saveState();           // kan ikke sendes ennå
  await sleep(8100);                                      // tidsgrensen på hentingen
  A.client.hang = false;
  A.client.rejoin();
  await sleep(40);
  assert.strictEqual(row(be).data.swapCount, 1, 'det lokale byttet skal ha nådd serveren');
  A.close();
});
test('S7 sent svar fra en oppgitt henting ruller ikke leseren tilbake', async () => {
  const be = makeBackend();
  const base = team({ sessionOwnerDeviceId: 'devA', shareEditable: false, participants: [{ deviceId: 'devA', joinedAt: 1 }, { deviceId: 'devB', joinedAt: 2 }], rev: 5 });
  be.insertSession('123', base);
  const B = loadApp(be, { prepare: c => { c.slowNextGet = 8600; }, storage: { [KEYS.state]: base, [KEYS.code]: '123', [KEYS.dev]: 'devB' } });
  await sleep(20);
  row(be).data = Object.assign({}, row(be).data, { rev: 9, swapCount: 7 });  // kampen går videre
  await sleep(8100);
  B.client.rejoin();                                       // ny henting finner rev 9
  await sleep(40);
  assert.strictEqual(B.t.state.rev, 9);
  await sleep(600);                                        // det gamle svaret (rev 5) kommer nå
  assert.strictEqual(B.t.state.rev, 9, 'skal ikke rulles tilbake');
  assert.strictEqual(B.t.state.swapCount, 7);
  B.close();
});

test('F1 to trenere bytter samtidig: begge byttene overlever', async () => {
  const { be, A, B } = sharedPair({ onField: ['p1', 'p2', 'p3'], onBench: ['p4', 'p5'] });
  await sleep(20);
  // Begge handler før noen av dem har hørt om den andre
  A.client.realtimeDown = true; B.client.realtimeDown = true;
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  B.t.performSwap('p2', 'p5'); B.t.saveState();
  await sleep(40);
  A.client.realtimeDown = false; B.client.realtimeDown = false;
  A.client.rejoin(); B.client.rejoin();
  await sleep(50);
  const f = Array.from(row(be).data.onField).sort();
  assert.deepStrictEqual(f, ['p3', 'p4', 'p5'], 'begge byttene: ' + JSON.stringify(f));
  assert.deepStrictEqual(Array.from(A.t.state.onField).sort(), f, 'A er enig');
  assert.deepStrictEqual(Array.from(B.t.state.onField).sort(), f, 'B er enig');
  assert.strictEqual(row(be).data.swapCount, 2);
  assert.strictEqual(A.t.pendingOpsLen + B.t.pendingOpsLen, 0, 'ingenting venter');
  A.close(); B.close();
});
test('F2 mål registrert uten nett blandes inn når en annen har byttet imens', async () => {
  const { be, A, B } = sharedPair();
  await sleep(20);
  A.client.offline = true;
  const gid = 'home';
  A.t.state.goalLog = A.t.state.goalLog;
  A.t.recordOp({ t: 'goal', goal: { id: 'g-1', team: 'home', playerId: 'p1', at: A.t.nowTs(), matchMs: 0 } }); A.t.saveState();
  for (let i = 0; i < 3; i++) { const f = B.t.state.onField[0], b = B.t.state.onBench[0]; B.t.performSwap(f, b); B.t.saveState(); await sleep(3); }
  await sleep(10);
  A.client.offline = false;
  A.w.dispatchEvent(new A.w.Event('online'));
  await sleep(50);
  assert.strictEqual(row(be).data.swapCount, 3, 'B sine bytter er med');
  assert.strictEqual(row(be).data.goalLog.length, 1, 'A sitt mål er med');
  assert.strictEqual(B.t.state.goalLog.length, 1, 'B har fått målet');
  A.close(); B.close();
});
test('F3 samme handling spilles ikke av to ganger', async () => {
  const { be, A, B } = sharedPair();
  await sleep(20);
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  await sleep(15);
  const saved = row(be).data.swapCount;
  // Svaret forsvant: appen tror fortsatt at handlingen venter
  A.t.recordOp({ t: 'trim', ms: 1000 }); A.t.saveState();
  await sleep(15);
  assert.strictEqual(saved, 1);
  assert.strictEqual(A.t.pendingOpsLen, 0);
  A.close(); B.close();
});
test('F4 angre som kolliderer: serveren vinner og treneren får beskjed', async () => {
  const { be, A, B } = sharedPair();
  await sleep(20);
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  await sleep(15);
  A.client.realtimeDown = true; B.client.realtimeDown = true;
  B.t.performSwap('p2', 'p5'); B.t.saveState();
  await sleep(10);
  A.t.undoLastAction();
  await sleep(40);
  assert.strictEqual(row(be).data.swapCount, 2, 'B sitt bytte er ikke borte');
  assert.ok(A.els().autoPauseNotice.classList.contains('show'), 'beskjed vist');
  A.close(); B.close();
});
test('C1 to telefoner med 30 s avvik viser samme spillertid', async () => {
  const be = makeBackend();
  if (!be.hasRpc) return; // serverklokka kommer fra funksjonene
  const base = team({ sessionOwnerDeviceId: 'devA', participants: [{ deviceId: 'devA', joinedAt: 1 }, { deviceId: 'devB', joinedAt: 2 }] });
  be.insertSession('123', base);
  const A = loadApp(be, { skewMs: 30000, storage: { [KEYS.state]: base, [KEYS.code]: '123', [KEYS.dev]: 'devA' } });
  const B = loadApp(be, { skewMs: -30000, storage: { [KEYS.state]: base, [KEYS.code]: '123', [KEYS.dev]: 'devB' } });
  await sleep(30);
  A.t.togglePlayPause();
  await sleep(20);
  A.adv(60000); B.adv(60000);
  const ta = A.t.matchClockElapsed(A.t.nowTs()), tb = B.t.matchClockElapsed(B.t.nowTs());
  assert.ok(Math.abs(ta - 60000) < 2000, 'A viser ' + ta);
  assert.ok(Math.abs(tb - 60000) < 2000, 'B viser ' + tb);
  A.close(); B.close();
});
test('R1 ny delt økt får kode fra serveren når funksjonene finnes, gammel vei ellers', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team(), [KEYS.dev]: 'devA' } });
  await sleep(5);
  let code; A.t.createNewSession(c => { code = c; });
  await sleep(25);
  assert.ok(code);
  if (be.hasRpc) assert.ok(/^[A-Z]/.test(code) && code.length === 6, code); else assert.ok(/^[0-9]{3}$/.test(code), code);
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  await sleep(15);
  assert.strictEqual(be.tables.sessions[code].data.swapCount, 1, 'skriving virker');
  A.close();
});

// ---------- BEDRE LØSNINGER ----------
test('B1 Kampslutt på ett ark: to valg og én knapp, ingen flere spørsmål', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team({ opponentName: 'Brann', opponentAbbr: 'BRA', goalLog: [{ id: 'g', team: 'home', playerId: 'p1', at: 1, matchMs: 1000 }] }) } });
  await sleep(5);
  A.t.togglePlayPause(); A.adv(5 * MIN);
  A.click('endBtn');
  assert.ok(A.open('endMatchModal'));
  assert.ok(/2?1 – 0 BRA/.test(A.els().endSheetScore.textContent), A.els().endSheetScore.textContent);
  A.els().endSaveToggle.checked = true; A.els().endReorgToggle.checked = false;
  A.els().endNextOpponent.value = 'Sandefjord BK';
  A.click('endPeriodBtn');
  await sleep(10);
  assert.strictEqual(A.open('endMatchModal'), false);
  assert.strictEqual(A.q('.modal.open'), null, 'ingen flere vinduer');
  assert.strictEqual(A.t.state.goalLog.length, 0);
  assert.strictEqual(A.t.state.opponentName, 'Sandefjord BK');
  assert.strictEqual(A.t.state.opponentAbbr, 'SB');
  assert.strictEqual(Object.keys(be.tables.match_history).length, 1, 'lagret');
  assert.ok(A.els().undoToast.classList.contains('show'));
  A.click('undoToastBtn');
  assert.ok(A.open('matchSummaryModal'), 'rapporten åpnes');
  A.close();
});
test('B2 Angre-stripe etter bytte, og mål krever ikke bekreftelse etter 8 s', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5); A.t.renderAll();
  A.t.handleTap('p1', 'field'); A.t.handleTap('p4', 'bench');
  assert.ok(A.els().undoToast.classList.contains('show'));
  assert.ok(/Ola ⇄ Liv/.test(A.els().undoToastText.textContent), A.els().undoToastText.textContent);
  A.click('undoToastBtn');
  assert.deepStrictEqual(Array.from(A.t.state.onField).sort(), ['p1', 'p2', 'p3']);
  assert.strictEqual(A.els().undoToast.classList.contains('show'), false);
  A.close();
});
test('B3 lang angre: 20 steg', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  for (let i = 0; i < 12; i++) { const f = A.t.state.onField[0], b = A.t.state.onBench[0]; A.t.performSwap(f, b); A.t.saveState(); }
  assert.strictEqual(A.t.undoLen, 12);
  for (let i = 0; i < 12; i++) A.t.undoLastAction();
  assert.strictEqual(A.t.state.swapCount, 0);
  A.close();
});
test('B4 Neste bytte vises alltid og utføres med ett trykk', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5); A.t.renderAll();
  A.t.togglePlayPause(); A.adv(1 * MIN); A.t.renderMatchPanels(A.clock.t);
  assert.strictEqual(A.els().nextSwapBar.hidden, false);
  assert.ok(/om 2:00/.test(A.els().nextSwapLabel.textContent), A.els().nextSwapLabel.textContent);
  A.adv(3 * MIN); A.t.renderMatchPanels(A.clock.t);
  assert.ok(/ut ⇄ .* inn/.test(A.els().nextSwapNames.textContent));
  assert.strictEqual(A.els().nextSwapLabel.textContent, 'Neste bytte');
  A.click('nextSwapBtn');
  assert.strictEqual(A.t.state.swapCount, 1);
  A.close();
});
test('B5 lag på banen fra start', async () => {
  const be = makeBackend();
  const A = loadApp(be, {});
  await sleep(5);
  A.t.openSettings(true);
  const inputs = A.qa('#nameRows input');
  ['Ola', 'Kari', 'Per', 'Liv', 'Nils'].forEach((n, i) => { inputs[i].value = n; });
  A.t.saveSettings();
  assert.strictEqual(A.t.state.onField.length, 3);
  assert.strictEqual(A.t.state.onBench.length, 2);
  A.close();
});
test('B6 leser kan trykke på spiller og se info, men ikke flytte', async () => {
  const { A, B } = sharedPair({ shareEditable: false });
  await sleep(20); B.t.renderAll();
  const tok = B.q('#field [data-id="p1"]');
  const ev = new B.w.MouseEvent('pointerdown', { bubbles: true, cancelable: true });
  tok.dispatchEvent(ev);
  assert.ok(B.t.selected && B.t.selected.id === 'p1');
  assert.strictEqual(B.t.state.swapCount, 0);
  A.close(); B.close();
});
test('B7 lagnavn følger økten, og Nøtterøy er ikke standard for nye', async () => {
  const be = makeBackend();
  const N = loadApp(be, {});
  await sleep(5);
  assert.strictEqual(N.t.loadCoachDefaults().homeTeamName, 'Hjemmelag');
  N.close();
  const G = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  assert.strictEqual(G.t.loadCoachDefaults().homeTeamName, 'Nøtterøy', 'gammel enhet beholder laget');
  G.close();
  const base = team({ homeTeamName: 'Brann', homeTeamAbbr: 'BRA', sessionOwnerDeviceId: 'x' });
  be.insertSession('123', base);
  const C = loadApp(be, { storage: { [KEYS.state]: base, [KEYS.code]: '123', [KEYS.dev]: 'y' } });
  await sleep(15); C.t.renderAll();
  assert.strictEqual(C.els().homeTeamLabel.textContent, 'BRA');
  C.close();
});
test('B8 navn kan rettes på spiller på banen, men hen kan ikke fjernes', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  A.t.openSettings(false);
  const row = A.q('#nameRows .name-row[data-id="p1"]');
  const input = row.querySelector('input');
  assert.strictEqual(input.disabled, false);
  assert.strictEqual(row.querySelector('.name-row-clear-btn'), null);
  input.value = 'Ola Rettet';
  A.t.saveSettings();
  assert.strictEqual(A.t.state.players.find(p => p.id === 'p1').name, 'Ola Rettet');
  assert.ok(A.t.state.onField.includes('p1'));
  A.close();
});
test('B9 kodeformat: gammel tresifret og ny, ikke forvekslbare tegn', async () => {
  const be = makeBackend();
  const A = loadApp(be, {});
  await sleep(5);
  ['123', 'K7M2QX'].forEach(c => assert.ok(A.t.isValidSessionCode(c), c));
  ['12', '12A', 'K7M2Q', '7KM2QX', 'K7M2Q0', 'K7M2QO1', 'k7m2qx'].forEach(c => assert.ok(!A.t.isValidSessionCode(c), c));
  A.close();
});

test('B10 nytt lag: knappene som krever et lag er skjult, og det som er skrevet inn forsvinner ikke', async () => {
  const be = makeBackend();
  const A = loadApp(be, {});
  await sleep(5);
  A.t.openSettings(true);
  ['openPlanBtn', 'openCupBtn', 'exportBtn'].forEach(id => assert.strictEqual(A.q('#' + id).hidden, true, id + ' skjult'));
  assert.strictEqual(A.q('#legendBtn').hidden, false);
  assert.strictEqual(A.q('#joinExistingBtn').hidden, false);
  A.close();
});
test('B11 lag i gang: Bytteplan og Cup legger seg oppå, innstillingene og endringene består', async () => {
  const be = makeBackend();
  for (const [btn, close] of [['openPlanBtn', 'planCloseBtn'], ['openCupBtn', 'cupCloseBtn']]) {
    const A = loadApp(be, { storage: { [KEYS.state]: team() } });
    await sleep(5);
    A.t.openSettings(false);
    assert.strictEqual(A.q('#' + btn).hidden, false, btn + ' synlig');
    const input = A.q('#nameRows .name-row[data-id="p4"] input');
    input.value = 'Endret Navn';
    A.click(btn);
    assert.ok(A.open('settingsModal'), 'innstillingene er åpne under');
    A.click(close);
    assert.ok(A.open('settingsModal'), 'tilbake i innstillingene');
    assert.strictEqual(A.q('#nameRows .name-row[data-id="p4"] input').value, 'Endret Navn');
    A.close();
  }
});

test('B12 Neste bytte: ved likt velges én som blir stående, også når byttetiden nås, og den er lik på alle telefoner', async () => {
  const picks = new Set();
  for (let round = 0; round < 4; round++) {
    const be = makeBackend();
    const A = loadApp(be, { storage: { [KEYS.state]: team() } });
    await sleep(2); A.t.renderAll();
    A.t.togglePlayPause();
    const first = A.t.computeNextSwap(A.clock.t);
    picks.add(first.fieldId + '|' + first.benchId);
    for (let i = 0; i < 300; i++) { // ti minutter, før og etter byttetiden på 3 min
      A.adv(2000);
      const n = A.t.computeNextSwap(A.clock.t);
      assert.strictEqual(n.fieldId + n.benchId, first.fieldId + first.benchId, 'samme spillere');
    }
    A.close();
  }
  // To trenere med samme kamp får samme forslag (ellers kunne de bytte hver sin og gjøre to bytter).
  assert.strictEqual(picks.size, 1, 'samme valg hver gang for samme kamp');
});
test('B13 Neste bytte: bytter spiller når noen faktisk ikke lenger står likt, og knappen bytter den som vises', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(2); A.t.renderAll();
  A.t.togglePlayPause(); A.adv(4 * MIN);
  const n = A.t.computeNextSwap(A.clock.t);
  A.t.renderMatchPanels(A.clock.t);
  A.click('nextSwapBtn');
  assert.ok(A.t.state.onBench.includes(n.fieldId) && A.t.state.onField.includes(n.benchId), 'det som ble vist');
  A.adv(1000);
  const m = A.t.computeNextSwap(A.clock.t);
  assert.notStrictEqual(m.fieldId, n.benchId, 'den som nettopp kom inn er ikke neste ut');
  assert.notStrictEqual(m.benchId, n.fieldId, 'den som nettopp gikk ut er ikke neste inn');
  A.close();
});

// ---------- NYE FUNKSJONER ----------
test('N-plan alle får omtrent like mye, keeper utenfor rotasjonen', async () => {
  const be = makeBackend();
  const ids = ['a','b','c','d','e','f','g','h','i','j'];
  const s = team({ players: ids.map(i => ({ id: i, name: i.toUpperCase() })), onField: ids.slice(0, 7), onBench: ids.slice(7), fieldSize: 7, hasKeeper: true, matchDurationMs: 25 * MIN, defaultDurationMs: 5 * MIN,
    fieldTimers: Object.fromEntries(ids.slice(0, 7).map(i => [i, { baseElapsedMs: 0, sinceTs: 0 }])), benchTimers: Object.fromEntries(ids.slice(7).map(i => [i, { baseElapsedMs: 0, sinceTs: 0 }])) });
  const A = loadApp(be, { storage: { [KEYS.state]: s } });
  await sleep(5); A.t.renderAll();
  const plan = A.t.computeRotationPlan(A.clock.t);
  assert.ok(plan.changes.length >= 3, 'har bytter: ' + plan.changes.length);
  assert.strictEqual(plan.keeper, 'a');
  assert.ok(plan.changes.every(c => c.pairs.every(p => p.out !== 'a')), 'keeper byttes ikke');
  assert.ok(plan.spread <= 6 * MIN, 'jevn fordeling, forskjell ' + plan.spread / MIN);
  assert.ok(plan.projected.a === 25 * MIN, 'keeper spiller hele');
  // Justerer seg: etter et bytte endres planen
  A.t.setHistoryCache && 0;
  A.t.togglePlayPause(); A.adv(5 * MIN); A.t.performSwap('b', 'h'); A.t.saveState();
  const plan2 = A.t.computeRotationPlan(A.clock.t);
  assert.ok(plan2.changes.every(c => c.atMs >= 5 * MIN), 'ingen bytter bakover i tid');
  assert.ok(plan2.changes.length > 0 && plan2.changes[0].atMs - 5 * MIN < 30000, 'de som har nådd byttetiden står for tur nå, ikke om et halvt minutt');
  A.close();
});
test('N-omgang klokka stopper nøyaktig på halvtid, full tid varsles, glemt kampslutt lar seg ikke lure', async () => {
  const be = makeBackend();
  const A = loadApp(be, { audioState: 'running', storage: { [KEYS.state]: team({ halves: 2, matchDurationMs: 20 * MIN }) } });
  await sleep(5); A.t.renderAll();
  A.w.document.body.dispatchEvent(new A.w.Event('click', { bubbles: true }));
  A.t.togglePlayPause();
  A.adv(10 * MIN + 2000);
  const tones0 = A.w.__audio.tones;
  A.t.checkMatchAlarms(A.clock.t);
  assert.strictEqual(A.t.state.globalRunning, false, 'stoppet');
  assert.strictEqual(A.t.matchClockElapsed(A.clock.t), 10 * MIN, 'nøyaktig halvtid');
  assert.strictEqual(A.t.state.halfStage, 2);
  assert.ok(A.w.__audio.tones > tones0, 'fløyte');
  assert.strictEqual(A.open('forgottenModal'), false);
  A.t.togglePlayPause(); A.adv(10 * MIN);
  const t1 = A.w.__audio.tones;
  A.t.checkMatchAlarms(A.clock.t);
  assert.ok(A.w.__audio.tones > t1, 'fløyte ved full tid');
  const t2 = A.w.__audio.tones;
  A.t.checkMatchAlarms(A.clock.t);
  assert.strictEqual(A.w.__audio.tones, t2, 'bare én gang');
  A.close();
});
test('N-keeper 3v3 uten, 5v5 og 7v7 med; gamle økter beholder formasjonen', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  assert.strictEqual(A.t.state.hasKeeper, undefined, 'gammel økt uten flagg');
  assert.strictEqual(A.t.fieldFormationRows(5).hasKeeper, false, 'gammel 5v5 uendret');
  assert.strictEqual(A.t.fieldFormationRows(7).hasKeeper, true);
  A.t.resetMatch();
  A.t.openSettings(true);
  const fmt = (n) => A.q('#fieldFormatSeg [data-size="' + n + '"]').click();
  const on = () => A.q('#keeperSeg .active').dataset.keeper;
  fmt(3); assert.strictEqual(on(), 'off', '3v3 uten');
  fmt(5); assert.strictEqual(on(), 'on', '5v5 med');
  fmt(7); assert.strictEqual(on(), 'on', '7v7 med');
  A.t.state.hasKeeper = true;
  assert.deepStrictEqual(Array.from(A.t.fieldFormationRows(5).rows), [1, 2, 2]);
  A.t.state.hasKeeper = false;
  assert.strictEqual(A.t.fieldFormationRows(7).hasKeeper, false);
  assert.strictEqual(A.t.fieldFormationRows(3).hasKeeper, false);
  A.close();
});
test('N-keeperrotasjon foreslår den som har stått minst, også over kamper', async () => {
  const be = makeBackend();
  const ids = ['a','b','c','d','e','f'];
  const s = team({ players: ids.map(i => ({ id: i, name: i.toUpperCase() })), onField: ids.slice(0, 5), onBench: ['f'], fieldSize: 5, hasKeeper: true,
    fieldTimers: Object.fromEntries(ids.slice(0, 5).map(i => [i, { baseElapsedMs: 0, sinceTs: 0 }])), benchTimers: { f: { baseElapsedMs: 0, sinceTs: 0 } } });
  const A = loadApp(be, { storage: { [KEYS.state]: s, spillerbytte_keeper_history_v1: JSON.stringify({ B: 600000, C: 300000, D: 300000, E: 300000, F: 300000 }) } });
  await sleep(5); A.t.renderAll();
  assert.strictEqual(A.t.keeperIdNow(), 'a');
  assert.strictEqual(A.t.suggestNextKeeper(A.clock.t).id, 'c', 'minst tid, alfabetisk ved likt');
  A.close();
});
test('N-stall stallen krysses av og fyller feltene', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { spillerbytte_roster_v1: JSON.stringify(['Emil', 'Noah', 'Jakob']) } });
  await sleep(5);
  A.t.openSettings(true);
  assert.strictEqual(A.els().settingsModal.querySelector('#attendanceWrap').hidden, false);
  const chips = A.qa('#attendanceChips .att-chip');
  assert.strictEqual(chips.length, 3);
  chips[0].click();
  assert.strictEqual(A.q('#nameRows input').value, 'Emil');
  assert.ok(A.q('#attendanceChips .att-chip').classList.contains('on'));
  A.q('#attendanceChips .att-chip').click();
  assert.strictEqual(A.q('#nameRows input').value, '');
  A.close();
});
test('N-rettferdighet linje med største forskjell', async () => {
  const be = makeBackend();
  const s = team({ cumulative: { p4: { fieldMs: 0, benchMs: 0 } } });
  const A = loadApp(be, { storage: { [KEYS.state]: s } });
  await sleep(5); A.t.renderAll();
  A.t.togglePlayPause(); A.adv(3 * MIN + 20000); A.t.renderMatchPanels(A.clock.t);
  assert.strictEqual(A.els().fairnessLine.hidden, false);
  assert.ok(/Størst forskjell 3:20/.test(A.els().fairnessLine.textContent), A.els().fairnessLine.textContent);
  A.close();
});
test('N-rapport tekst med resultat og scorere, tidslinje uten markup', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team({ opponentName: 'Brann' }) } });
  await sleep(5);
  const text = A.t.buildReportText({ opponentName: 'Brann', homeScore: 2, awayScore: 1, endedAt: 1, players: [{ name: 'Ola N', ms: 60000 }], goals: [{ team: 'home', scorerName: 'Ola N', matchMs: 200000 }] });
  assert.ok(/2–1 Brann/.test(text) && /Mål: Ola \(3:20\)/.test(text), text);
  const html = A.t.buildTimelineHtml({ players: [{ id: 'x', name: '<img id=pwn9>' }], events: [{ k: 'goal', team: 'home', a: 'x', ms: 1000 }] });
  assert.ok(!/<img/.test(html), html);
  A.close();
});
test('N-foreldre: egen lesekode, skriver aldri, rører ikke kampen på telefonen', async () => {
  const be = makeBackend();
  if (!be.hasRpc) return;
  const base = team({ sessionOwnerDeviceId: 'devA', opponentName: 'Brann', participants: [{ deviceId: 'devA', joinedAt: 1 }] });
  be.insertSession('K7M2QX', base); be.tables.sessions.K7M2QX.view_code = 'VIEWCODE';
  const mine = team({ opponentName: 'MinEgenKamp' });
  const P = loadApp(be, { storage: { [KEYS.state]: mine } });
  await sleep(5);
  const w0 = be.writes;
  P.t.startSpectator('VIEWCODE');
  await sleep(20);
  assert.strictEqual(P.t.state.opponentName, 'Brann', 'ser kampen');
  assert.strictEqual(P.t.canEdit(), false);
  assert.strictEqual(P.t.isMaster(), false);
  assert.strictEqual(P.t.state.participants.length, 0, 'ingen enhets-id-er');
  P.t.saveState(); P.t.pushRemoteState();
  P.setHidden(true); P.setHidden(false);
  await sleep(20);
  assert.strictEqual(be.writes, w0, 'ingen skriving');
  assert.ok(/MinEgenKamp/.test(P.w.localStorage.getItem(KEYS.state)), 'egen kamp urørt');
  const tok = P.q('#field [data-id="p1"]');
  tok.dispatchEvent(new P.w.MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  assert.ok(P.t.selected && P.t.selected.id === 'p1', 'kan trykke for å se tid');
  P.close();
});
test('N-cup neste kamp og forslag til motstander ved kampslutt', async () => {
  const be = makeBackend();
  const now = new Date(1800000000000);
  const pad = (n) => String(n).padStart(2, '0');
  const later = new Date(now.getTime() + 40 * MIN);
  const time = pad(later.getHours()) + ':' + pad(later.getMinutes());
  const A = loadApp(be, { storage: { [KEYS.state]: team({ cup: { name: 'Cup', matches: [{ id: 'm', time, opponent: 'Tønsberg' }] } }) } });
  await sleep(5); A.t.renderAll();
  assert.strictEqual(A.t.cupNextMatch(A.clock.t).opponent, 'Tønsberg');
  A.t.renderMatchPanels(A.clock.t);
  assert.ok(/Neste kamp .* mot Tønsberg \(om 40 min\)/.test(A.els().fairnessLine.textContent), A.els().fairnessLine.textContent);
  A.click('endBtn');
  assert.strictEqual(A.els().endNextOpponent.value, 'Tønsberg');
  A.close();
});
test('N-statistikk summerer spillere over kamper', async () => {
  const be = makeBackend();
  const A = loadApp(be, {});
  await sleep(5);
  const st = A.t.computeSeasonStats([
    { homeScore: 2, awayScore: 1, players: [{ name: 'Ola', ms: 600000, goals: 2 }, { name: 'Kari', ms: 0, goals: 0 }] },
    { homeScore: 0, awayScore: 0, players: [{ name: 'ola', ms: 300000, goals: 0 }, { name: 'Kari', ms: 300000, goals: 0 }] },
  ]);
  assert.strictEqual(st.matches, 2); assert.strictEqual(st.wins, 1); assert.strictEqual(st.draws, 1);
  const ola = st.players.find(p => p.name.toLowerCase() === 'ola');
  assert.strictEqual(ola.matches, 2); assert.strictEqual(ola.ms, 900000); assert.strictEqual(ola.goals, 2);
  assert.strictEqual(st.players.find(p => p.name === 'Kari').matches, 1, 'teller ikke kamp uten spilletid');
  A.close();
});
test('N-konto glemt passord og slett konto', async () => {
  const be = makeBackend();
  const A = loadApp(be, { client: { initialSession: { user: { id: 'u1' } } } });
  await sleep(10);
  A.els().accountLoginEmail.value = 'a@b.no';
  A.click('accountForgotLink');
  await sleep(5);
  assert.strictEqual(A.client.resetFor, 'a@b.no');
  assert.ok(/e-post/.test(A.els().accountLoginNote.textContent));
  A.client.authCb('PASSWORD_RECOVERY', { user: { id: 'u1' } });
  assert.ok(A.open('newPasswordModal'));
  A.q('#newPasswordInput').value = 'hemmelig123';
  A.click('newPasswordSaveBtn');
  await sleep(5);
  assert.strictEqual(A.client.newPassword, 'hemmelig123');
  assert.strictEqual(A.open('newPasswordModal'), false);
  A.click('deleteAccountBtn');
  assert.strictEqual(be.deleted, undefined, 'første trykk sletter ikke');
  A.click('deleteAccountBtn');
  await sleep(10);
  if (be.hasRpc) assert.strictEqual(be.deleted, true);
  else assert.ok(/ikke tilgjengelig/.test(A.q('#deleteAccountNote').textContent), 'forklarer');
  A.close();
});
test('N-design velges og huskes per enhet', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  assert.strictEqual(A.t.currentDesign(), 'a');
  assert.strictEqual(A.qa('#designPicker .design-card').length, 3);
  assert.deepStrictEqual(A.qa('#designPicker .design-name').map(e => e.textContent), ['Klassisk', 'Moderne', 'Stadion']);
  A.q('#designPicker [data-design-id="c"]').click();
  assert.strictEqual(A.w.document.documentElement.getAttribute('data-design'), 'c');
  assert.strictEqual(A.w.localStorage.getItem('spillerbytte_design_v1'), 'c');
  assert.ok(A.q('#designPicker .design-card.on').dataset.designId === 'c');
  A.close();
});
test('N-design2 telefon som hadde et fjernet design (Natt, Oversikt) får Klassisk, også før appen er lastet', async () => {
  const fs = require('fs'), path = require('path');
  const init = fs.readFileSync(path.resolve(__dirname, '..', 'design-init.js'), 'utf8');
  for (const [stored, want] of [['d', 'a'], ['e', 'a'], ['tull', 'a'], ['b', 'b'], ['c', 'c']]) {
    const A = loadApp(makeBackend(), { storage: { spillerbytte_design_v1: stored } });
    await sleep(5);
    assert.strictEqual(A.t.currentDesign(), want, stored);
    A.w.eval(init);
    assert.strictEqual(A.w.document.documentElement.getAttribute('data-design'), want, 'design-init: ' + stored);
    A.close();
  }
  const css = fs.readFileSync(path.resolve(__dirname, '..', 'designs.css'), 'utf8');
  assert.ok(!/data-design="[de]"/.test(css), 'ingen rester i designs.css');
});

// ---------- SIKKERHET ----------
test('X1 historikk: skadelig team-verdi blir ikke HTML', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  A.t.setHistoryCache([{ id: 'h1', endedAt: 1, opponentName: 'x', opponentAbbr: '', homeScore: 1, awayScore: 0,
    players: [{ name: 'a', ms: 1, goals: 0 }], goals: [{ team: '"><img src=x id=pwn1>', scorerName: 's', matchMs: 1 }] }]);
  A.t.renderHistoryList();
  A.q('.history-row-main').click();
  assert.strictEqual(A.q('#pwn1'), null, 'ingen injisert element');
  A.close();
});
test('X2 delt state: skadelig spiller-id og poeng blir ikke HTML', async () => {
  const { A, B, be } = sharedPair();
  await sleep(15);
  const evil = JSON.parse(JSON.stringify(row(be).data));
  evil.rev = 99;
  evil.players[0].id = '"><img src=x id=pwn2>';
  evil.onField[0] = evil.players[0].id;
  evil.players[1].name = '<img src=x id=pwn3>';
  evil.matchHistory = [{ id: 'm', opponentName: 'x', homeScore: '<img src=x id=pwn4>', awayScore: 0, endedAt: 1, playerMs: {}, goals: [] }];
  evil.goalLog = [{ id: 'g', team: 'home', playerId: evil.players[0].id, at: 1, matchMs: 1 }];
  row(be).data = evil; row(be).origin = 'angriper'; be.broadcast(row(be));
  await sleep(20);
  A.t.openGoalPlayerModal('add');
  A.t.renderEndMatchSummary();
  A.t.renderCupModal();
  ['pwn2', 'pwn3', 'pwn4'].forEach(id => assert.strictEqual(A.q('#' + id), null, id));
  assert.strictEqual(A.errors.length, 0, 'ingen krasj: ' + A.errors[0]);
  A.close(); B.close();
});
test('N1 normalizeState tåler søppel uten å krasje tegning', async () => {
  const be = makeBackend();
  const s = team();
  s.players.push(null, { id: 5, name: 7 }, { id: 'p1', name: 'Duplikat' }, { name: 'uten id' });
  s.onField = ['p1', 'p1', 'finnes-ikke'];
  s.onBench = ['p2', 'p1'];                                     // p3-p5 ligger ingen steder
  s.fieldTimers = { p1: { baseElapsedMs: 'x', sinceTs: null } };
  s.matchClock = { baseElapsedMs: NaN };
  s.goalLog = [null, { team: 'home', playerId: 'p1', at: 1 }];
  const A = loadApp(be, { storage: { [KEYS.state]: s } });
  await sleep(5);
  const st = A.t.state;
  assert.ok(st.players.every(p => p && typeof p.id === 'string' && typeof p.name === 'string'), 'bare gyldige spillere');
  assert.strictEqual(new Set(st.players.map(p => p.id)).size, st.players.length, 'unike id-er');
  const zones = st.onField.concat(st.onBench);
  assert.strictEqual(new Set(zones).size, zones.length, 'ingen i to soner');
  st.players.forEach(p => assert.ok(zones.includes(p.id), p.id + ' skal ha en sone'));
  assert.ok(Number.isFinite(A.t.matchClockElapsed(A.clock.t)), 'klokke er tall');
  assert.ok(Number.isFinite(A.t.fieldElapsed('p1', A.clock.t)), 'timer er tall');
  assert.ok(st.goalLog.every(g => g && (g.team === 'home' || g.team === 'away')), 'goalLog ryddet');
  assert.strictEqual(A.errors.length, 0, 'ingen krasj: ' + A.errors[0]);
  A.close();
});

// ---------- OPPSTART ----------
test('O1 uten supabase-klient: kodefeltet sier ikke synkronisert', async () => {
  const be = makeBackend();
  const A = loadApp(be, { noSupabase: true, storage: { [KEYS.state]: team(), [KEYS.code]: '123' } });
  await sleep(5);
  const bar = A.els().sessionCodeBar;
  assert.notStrictEqual(bar.style.display, 'none', 'kodefelt synlig');
  assert.ok(bar.classList.contains('offline'), 'markert usynkronisert');
  A.close();
});
test('O3 oppstart med kode tegner lokal kamp straks selv om nettet henger', async () => {
  const be = makeBackend();
  be.insertSession('123', team());
  const A = loadApp(be, { prepare: c => { c.hang = true; }, storage: { [KEYS.state]: team(), [KEYS.code]: '123' } });
  await sleep(20);
  assert.strictEqual(A.qa('#field .token').length, 3, 'banen skal være tegnet');
  assert.strictEqual(A.qa('#bench .token').length, 2, 'benken skal være tegnet');
  A.close();
});

// ---------- HISTORIKK ----------
test('H1 lagring uten nett legges i kø og sendes senere, uten duplikat', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  A.client.offline = true;
  A.t.archiveInProgressMatch(true);
  await sleep(10);
  assert.strictEqual(Object.keys(be.tables.match_history).length, 0);
  A.client.offline = false;
  A.w.dispatchEvent(new A.w.Event('online'));
  await sleep(30);
  assert.strictEqual(Object.keys(be.tables.match_history).length, 1, 'kampen skal være lagret');
  A.w.dispatchEvent(new A.w.Event('online'));
  await sleep(30);
  assert.strictEqual(Object.keys(be.tables.match_history).length, 1, 'ikke duplikat');
  A.close();
});
test('H1b køen overlever omstart av appen', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  A.client.offline = true;
  A.t.archiveInProgressMatch(true);
  await sleep(10);
  const saved = {}; for (let i = 0; i < A.w.localStorage.length; i++) { const k = A.w.localStorage.key(i); saved[k] = A.w.localStorage.getItem(k); }
  A.close();
  const B = loadApp(be, { storage: saved });
  await sleep(30);
  assert.strictEqual(Object.keys(be.tables.match_history).length, 1);
  B.close();
});
test('H2 nettfeil i historikk vises ikke som tom liste', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  A.client.offline = true;
  A.t.fetchAndRenderHistoryList();
  await sleep(10);
  assert.ok(!/Ingen kamper/.test(A.els().historyEmpty.textContent), 'skal ikke påstå at det ikke finnes kamper: ' + A.els().historyEmpty.textContent);
  A.close();
});

// ---------- BLI MED ----------
test('J1 bli med: egen kamp overskrives ikke uten bekreftelse', async () => {
  const be = makeBackend();
  be.insertSession('777', team({ players: [{ id: 'x', name: 'Fremmed' }], onField: ['x'], onBench: [], fieldTimers: {}, benchTimers: {} }));
  const A = loadApp(be, { storage: { [KEYS.state]: team({ matchClock: { baseElapsedMs: 5 * MIN, sinceTs: 0 } }) } });
  await sleep(5);
  const input = A.els().launcherJoinInput;
  input.value = '777'; input.dispatchEvent(new A.w.Event('input', { bubbles: true }));
  await sleep(10);
  assert.strictEqual(A.t.state.players.length, 5, 'egen kamp skal fortsatt være der');
  assert.strictEqual(A.t.sessionCode, null);
  assert.ok(A.open('joinConfirmModal'), 'skal spørre');
  A.click('joinConfirmCancelBtn');
  assert.strictEqual(A.t.state.players.length, 5);
  input.value = '777'; input.dispatchEvent(new A.w.Event('input', { bubbles: true }));
  await sleep(10);
  A.click('joinConfirmYesBtn');
  await sleep(10);
  assert.strictEqual(A.t.state.players[0].name, 'Fremmed');
  assert.strictEqual(A.t.sessionCode, '777');
  A.close();
});
test('J1b tom enhet blir med uten spørsmål', async () => {
  const be = makeBackend();
  be.insertSession('777', team());
  const A = loadApp(be, {});
  await sleep(5);
  const input = A.els().launcherJoinInput;
  input.value = '777'; input.dispatchEvent(new A.w.Event('input', { bubbles: true }));
  await sleep(10);
  assert.strictEqual(A.t.sessionCode, '777');
  A.close();
});
test('J2 nettfeil ved bli med sier ikke "fant ingen økt"', async () => {
  const be = makeBackend();
  const A = loadApp(be, {});
  await sleep(5);
  A.client.offline = true;
  const input = A.els().launcherJoinInput;
  input.value = '777'; input.dispatchEvent(new A.w.Event('input', { bubbles: true }));
  await sleep(10);
  assert.ok(!/Fant ingen/.test(A.els().launcherJoinError.textContent), A.els().launcherJoinError.textContent);
  A.close();
});

// ---------- FORLAT / EIER ----------
test('L1 første trykk på Ny økt kobler ikke deltaker fra', async () => {
  const { A, B } = sharedPair({ matchClock: { baseElapsedMs: MIN, sinceTs: 0 } });
  await sleep(15);
  assert.strictEqual(B.t.isMaster(), false);
  B.click('newSessionChoiceBtn');
  assert.strictEqual(B.t.sessionCode, '123', 'skal fortsatt være i økten etter første trykk');
  A.close(); B.close();
});
test('L2 ny lokal økt arver ikke fremmed eier/deltakere', async () => {
  const { A, B } = sharedPair({ matchClock: { baseElapsedMs: MIN, sinceTs: 0 } });
  await sleep(15);
  B.t.leaveSession();
  B.t.resetMatch();
  assert.strictEqual(B.t.state.sessionOwnerDeviceId, null);
  assert.strictEqual(B.t.state.participants.length, 0);
  A.close(); B.close();
});
test('L2b ny delt økt beholder ikke gamle deltakere', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team({ participants: [{ deviceId: 'gammel', joinedAt: 1 }] }), [KEYS.dev]: 'devA' } });
  await sleep(5);
  let code; A.t.createNewSession(c => { code = c; });
  await sleep(15);
  assert.ok(code);
  assert.deepStrictEqual(Array.from(A.t.state.participants).map(p => p.deviceId), ['devA']);
  A.close();
});
test('L3 eier som slår av deling overfører eierskap', async () => {
  const { be, A, B } = sharedPair();
  await sleep(15);
  A.t.openSettings(false);
  const tog = A.els().shareSessionToggle; tog.checked = false; tog.dispatchEvent(new A.w.Event('change'));
  await sleep(15);
  assert.strictEqual(A.t.sessionCode, null);
  assert.strictEqual(row(be).data.sessionOwnerDeviceId, 'devB', 'B skal bli eier');
  A.close(); B.close();
});

// ---------- KONTO ----------
test('A1b kontologin: ubekreftet e-post og nettfeil gir riktig melding, knappen slippes', async () => {
  const be = makeBackend();
  const A = loadApp(be, { client: { signIn: () => ({ data: {}, error: { code: 'email_not_confirmed', status: 400, message: 'x' } }) } });
  await sleep(5);
  A.els().accountLoginEmail.value = 'a@b.no'; A.els().accountLoginPassword.value = 'x';
  A.click('accountLoginBtn');
  await sleep(5);
  assert.ok(/bekreft/i.test(A.els().accountLoginNote.textContent), A.els().accountLoginNote.textContent);
  A.close();
  const C = loadApp(be, { client: { signIn: () => new Error('boom') } });
  await sleep(5);
  C.els().accountLoginEmail.value = 'a@b.no'; C.els().accountLoginPassword.value = 'x';
  C.click('accountLoginBtn');
  await sleep(5);
  assert.strictEqual(C.els().accountLoginBtn.disabled, false, 'knappen skal slippes');
  C.close();
});
test('A2 registrering: lagnavn og forkortelse overskrives ikke av kappløp', async () => {
  const be = makeBackend();
  const A = loadApp(be, { client: { latency: 2 } });
  await sleep(5);
  A.els().registerTeamName.value = 'Sandefjord BK';
  A.els().registerEmail.value = 'a@b.no'; A.els().registerPassword.value = 'pw'; A.els().registerPasswordRepeat.value = 'pw';
  A.click('registerSubmitBtn');
  await sleep(40);
  assert.strictEqual(be.tables.team_settings.u2.home_team_name, 'Sandefjord BK');
  assert.strictEqual(A.t.loadCoachDefaults().homeTeamName, 'Sandefjord BK');
  assert.strictEqual(A.t.loadCoachDefaults().homeTeamAbbr, 'SB', 'forkortelse skal følge lagnavnet');
  const ex = be.tables.team_settings.u2.extras || {};
  assert.strictEqual(ex.swapTimeBasis, 'bench', 'ny konto: hva byttetiden måler, ligger på kontoen');
  assert.strictEqual(ex.swapDurationMs, 180000);
  A.close();
});
test('A2b innlogging henter hva byttetiden måler; en konto uten valget beholder tid på banen', async () => {
  for (const [extras, basis, ms] of [[{ swapTimeBasis: 'bench', swapDurationMs: 90000 }, 'bench', 90000], [{}, 'field', 120000]]) {
    const be = makeBackend();
    be.tables.team_settings.u1 = { user_id: 'u1', home_team_name: 'Brann', home_team_abbr: 'BRA', match_duration_ms: 900000, default_duration_ms: 120000, field_size: 3, extras };
    const A = loadApp(be, {});
    await sleep(5);
    A.els().accountLoginEmail.value = 'a@b.no'; A.els().accountLoginPassword.value = 'x';
    A.click('accountLoginBtn');
    await sleep(30);
    assert.strictEqual(A.t.loadCoachDefaults().homeTeamName, 'Brann', 'raden er hentet');
    assert.strictEqual(A.t.loadCoachDefaults().swapTimeBasis, basis);
    assert.strictEqual(A.t.loadCoachDefaults().defaultDurationMs, ms);
    A.close();
  }
});
test('A3 utlogging midt i henting krasjer ikke', async () => {
  const be = makeBackend();
  let rejection = null;
  const A = loadApp(be, { client: { latency: 5, initialSession: { user: { id: 'u1' } } } });
  A.w.addEventListener('unhandledrejection', e => { rejection = e; });
  const onRej = (e) => { rejection = e; };
  process.on('unhandledRejection', onRej);
  await sleep(2);
  A.client.sb.auth.signOut();
  await sleep(30);
  process.off('unhandledRejection', onRej);
  assert.strictEqual(rejection, null, 'ingen uhåndtert feil: ' + (rejection && rejection.message));
  A.close();
});

// ---------- DIVERSE ----------
test('M1 lyd låses opp på touchend/click, og igjen etter skjermlås', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  A.w.document.body.dispatchEvent(new A.w.Event('touchend', { bubbles: true }));
  assert.strictEqual(A.w.__audio.created, 1, 'opprettet på touchend');
  assert.strictEqual(A.w.__audio.resumed, 1);
  A.w.document.body.dispatchEvent(new A.w.Event('click', { bubbles: true }));
  assert.strictEqual(A.w.__audio.resumed, 1, 'ikke på nytt når den går');
  A.close();
});
test('M2 lagret-melding viser ikke gammel feiltekst', async () => {
  const be = makeBackend();
  const A = loadApp(be, {});
  await sleep(5);
  A.els().settingsSavedNote.textContent = 'Lagret lokalt, men kontoen kunne ikke oppdateres akkurat nå.';
  A.click('settingsSaveBtn');
  assert.ok(/Lagret ✓/.test(A.els().settingsSavedNote.textContent), A.els().settingsSavedNote.textContent);
  A.close();
});
test('M3 valgt spiller nullstilles når en fjernoppdatering flytter hen', async () => {
  const { A, B, be } = sharedPair();
  await sleep(15);
  A.t.selected = { id: 'p1', zone: 'field' };
  B.t.performSwap('p1', 'p4'); B.t.saveState();
  await sleep(10);
  assert.strictEqual(A.t.selected, null);
  A.close(); B.close();
});
test('M4 trykk-bytte gir samme grønne blink som dra', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5); A.t.renderAll();
  A.t.handleTap('p1', 'field'); A.t.handleTap('p4', 'bench');
  assert.ok(A.q('#field [data-id="p4"]').classList.contains('swap-flash'));
  assert.ok(A.q('#bench [data-id="p1"]').classList.contains('swap-flash'));
  A.close();
});
test('M5 inngangsanimasjon bare på spillere som faktisk er flyttet', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5); A.t.renderAll();
  A.t.renderAll();
  assert.strictEqual(A.qa('.token-enter').length, 0, 'ingen blink ved ny tegning uten endring');
  A.t.performSwap('p1', 'p4'); A.t.renderAll();
  assert.strictEqual(A.qa('.token-enter').length, 2, 'bare de to som ble byttet');
  A.close();
});
// ---------- KLOKKE: funn fra testrunden 5. november 2026 ----------
async function bootK(extra) {
  const be = makeBackend();
  const A = loadApp(be, { audioState: 'running', storage: { [KEYS.state]: team(extra) } });
  await sleep(5);
  const rb = A.w.document.getElementById('launcherResumeBtn'); if (rb) rb.click();
  A.t.renderAll();
  A.w.document.body.dispatchEvent(new A.w.Event('click', { bubbles: true }));
  A.K = (id) => A.t.currentPeriodFieldMs(id, A.clock.t);
  return A;
}
test('K1 angre over halvtid: kampen blir i 2. omgang, og Start starter klokka', async () => {
  const A = await bootK({ halves: 2, matchDurationMs: 20 * MIN });
  A.t.togglePlayPause(); A.adv(4 * MIN);
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  A.adv(6 * MIN + 1000); A.t.checkMatchAlarms(A.clock.t);
  assert.strictEqual(A.t.state.halfStage, 2);
  A.adv(5 * MIN);
  A.t.undoLastAction();
  assert.strictEqual(A.t.state.halfStage, 2, 'fortsatt 2. omgang etter angre');
  assert.strictEqual(A.t.matchClockElapsed(A.clock.t), 10 * MIN, 'klokka står på halvtid');
  A.t.togglePlayPause(); A.adv(1000); A.t.checkMatchAlarms(A.clock.t);
  assert.strictEqual(A.t.state.globalRunning, true, 'ett trykk på Start holder');
  A.close();
});
test('K2 auto-pause: hjerteslaget før visibilitychange visker ikke ut fraværet', async () => {
  const A = await bootK({ matchDurationMs: 120 * MIN });
  A.t.togglePlayPause(); A.adv(10 * MIN);
  A.setHidden(true);                         // låst: «sist i live» stemples her
  A.adv(70 * MIN);
  A.w.__hidden = false;                      // iOS kjører det forfalte intervallet før hendelsen
  await sleep(8300);
  assert.strictEqual(A.t.state.globalRunning, false, 'klokka er pauset');
  assert.strictEqual(A.t.matchClockElapsed(A.clock.t), 10 * MIN, 'fryst der appen ble lagt bort');
  A.close();
});
test('K3 lengre byttetid underveis: byttelyden kommer på den nye tiden', async () => {
  const A = await bootK({ defaultDurationMs: 2 * MIN, matchDurationMs: 30 * MIN });
  A.t.togglePlayPause();
  A.adv(2 * MIN + 1000); A.t.renderAll();
  A.click('settingsBtn');
  const plus = A.q('#swapDurationStep button[data-d="1"]'); for (let i = 0; i < 3; i++) plus.click(); // 2:30, 3:00, 4:00
  A.click('settingsOkBtn');
  assert.strictEqual(A.t.state.defaultDurationMs, 4 * MIN);
  A.adv(2 * MIN - 30000); A.t.renderAll();
  const before = A.w.__audio.tones;
  A.adv(31000); A.t.renderAll();
  assert.strictEqual(A.w.__audio.tones - before, 2, 'byttelyd ved 4:00: ett dobbeltpip, selv om tre spillere når byttetiden samtidig');
  A.close();
});
test('K4 30 t-spørsmålet kommer selv om 1 t-spørsmålet er besvart i samme innlasting', async () => {
  const A = await bootK({ matchDurationMs: 60 * MIN });
  A.t.togglePlayPause(); A.adv(5 * MIN); A.t.togglePlayPause();
  A.setHidden(true); A.adv(70 * MIN); A.setHidden(false); await sleep(20);
  assert.ok(A.open('idleSuggestModal'), '1 t-spørsmålet');
  A.click('idleSuggestCancelBtn');
  A.setHidden(true); A.adv(31 * 60 * MIN); A.setHidden(false); await sleep(20);
  assert.ok(A.open('idleSuggestModal') && /30 timer/.test(A.q('#idleSuggestText').textContent), '30 t-spørsmålet');
  A.close();
});
test('K5 «Sett klokka til» kan ikke gå forbi siste bytte', async () => {
  const A = await bootK({ matchDurationMs: 20 * MIN });
  A.t.togglePlayPause(); A.adv(5 * MIN);
  A.t.performSwap('p1', 'p4'); A.t.saveState(); A.t.renderAll();
  A.adv(1 * MIN);
  A.click('settingsBtn'); A.click('openCorrectTimeBtn');
  A.q('#manualClockTabs [data-tab="set"]').click();
  const minus = A.q('#manualMinStep button[data-d="-1"]');
  for (let i = 0; i < 4; i++) minus.click();
  assert.ok(/siste bytte/.test(A.q('#manualClockPreview').textContent), 'forklarer grensen');
  A.click('manualClockApplyBtn');
  const clock = A.t.matchClockElapsed(A.clock.t);
  assert.strictEqual(clock, 5 * MIN, 'stoppet ved byttet');
  const sumK = ['p1', 'p2', 'p3', 'p4', 'p5'].reduce((a, id) => a + A.K(id), 0);
  assert.strictEqual(sumK, 3 * clock, 'spilletid = 3 × klokka');
  A.close();
});
test('K6 halvtid: senket kamptid hopper ikke tilbake, men låst telefon stopper nøyaktig på halvtid', async () => {
  const A = await bootK({ halves: 2, matchDurationMs: 20 * MIN });
  A.t.togglePlayPause(); A.adv(6 * MIN);
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  A.adv(1 * MIN);
  A.click('matchClock'); A.qa('#durationPresets button').find(x => x.textContent === '10').click(); A.click('durationPickerSaveBtn');
  A.t.checkMatchAlarms(A.clock.t);
  assert.strictEqual(A.t.state.halfStage, 2);
  assert.strictEqual(A.t.matchClockElapsed(A.clock.t), 7 * MIN, 'klokka står der den var');
  A.close();
  const B = await bootK({ halves: 2, matchDurationMs: 10 * MIN });
  B.t.togglePlayPause(); B.adv(3 * MIN);
  B.setHidden(true); B.adv(5 * MIN); B.setHidden(false); await sleep(20);
  B.t.checkMatchAlarms(B.clock.t);
  assert.strictEqual(B.t.state.halfStage, 2);
  assert.strictEqual(B.t.matchClockElapsed(B.clock.t), 5 * MIN, 'nøyaktig på halvtid');
  B.close();
});

// ---------- DELT ØKT OG ANNET: funn fra testrunden 5. november 2026 ----------
test('Y1 telefon som var uten nett og gjorde flest endringer, skriver ikke over den andre treneren', async () => {
  const { be, A, B } = sharedPair();
  await sleep(20);
  B.client.offline = true;
  A.t.recordOp({ t: 'goal', goal: { id: 'gA', team: 'home', playerId: 'p1', at: A.t.nowTs(), matchMs: 0 } }); A.t.saveState();
  await sleep(10);
  for (let i = 0; i < 3; i++) { B.t.performSwap(B.t.state.onField[0], B.t.state.onBench[0]); B.t.saveState(); await sleep(2); }
  B.client.offline = false; B.w.dispatchEvent(new B.w.Event('online'));
  await sleep(100);
  const r = row(be).data;
  assert.strictEqual(r.goalLog.length, 1, 'A sitt mål er med');
  assert.strictEqual(r.swapCount, 3, 'B sine bytter er med');
  assert.strictEqual(A.t.state.goalLog.length, 1); assert.strictEqual(B.t.state.goalLog.length, 1);
  A.close(); B.close();
});
test('Y2 én trener uten nett: bytte, angre og bytte kommer fram uten tap og uten melding', async () => {
  const be = makeBackend();
  be.insertSession('123', team({ sessionOwnerDeviceId: 'devA', participants: [{ deviceId: 'devA', joinedAt: 1 }] }));
  const A = loadApp(be, { storage: { [KEYS.state]: be.tables.sessions['123'].data, [KEYS.code]: '123', [KEYS.dev]: 'devA' } });
  await sleep(20);
  A.client.offline = true;
  A.t.performSwap('p1', 'p4'); A.t.saveState();
  A.t.undoLastAction();
  A.t.performSwap('p2', 'p5'); A.t.saveState();
  A.t.performSwap('p3', 'p4'); A.t.saveState();
  A.client.offline = false; A.w.dispatchEvent(new A.w.Event('online'));
  await sleep(100);
  const r = row(be).data;
  assert.deepStrictEqual(r.onField.slice().sort(), ['p1', 'p4', 'p5'], 'serveren har det som er på telefonen');
  assert.deepStrictEqual(A.t.state.onField.slice().sort(), ['p1', 'p4', 'p5']);
  assert.ok(!A.q('#autoPauseNotice').classList.contains('show'), 'ingen melding');
  A.close();
});
test('Y3 handlinger fra en avsluttet kamp havner ikke i neste kamp, og treneren får beskjed', async () => {
  const { be, A, B } = sharedPair();
  await sleep(20);
  A.t.togglePlayPause(); await sleep(10); A.adv(2 * MIN); B.adv(2 * MIN);
  B.client.offline = true;
  B.t.performSwap('p1', 'p4'); B.t.saveState();
  B.t.recordOp({ t: 'clock', run: false }); B.t.saveState();
  A.adv(1000); B.adv(1000);
  A.t.recordOp({ t: 'endMatch', reorganize: false, nextOpponentName: 'Neste', nextOpponentAbbr: 'NES' }); A.t.saveState();
  A.t.togglePlayPause(); A.adv(MIN); B.adv(MIN);
  await sleep(10);
  B.client.offline = false; B.w.dispatchEvent(new B.w.Event('online'));
  await sleep(100);
  const r = row(be).data;
  assert.strictEqual(r.swapCount, 0, 'ingen gamle bytter i kamp 2');
  assert.strictEqual(r.globalRunning, true, 'kamp 2 er ikke stoppet av en gammel pause');
  assert.strictEqual(r.matchHistory.length, 1);
  assert.ok(/uten nett/.test(B.q('#autoPauseNotice').textContent), 'B får beskjed');
  A.close(); B.close();
});
test('Y4 Kampslutt-arket åpent på begge: den andre trenerens bekreftelse lager ikke en ekstra kamp', async () => {
  const { be, A, B } = sharedPair();
  await sleep(20);
  A.t.togglePlayPause(); await sleep(10); A.adv(2 * MIN); B.adv(2 * MIN);
  await sleep(20);
  A.click('endBtn'); B.click('endBtn');
  A.els().endSaveToggle.checked = false; B.els().endSaveToggle.checked = false;
  A.click('endPeriodBtn');
  await sleep(60);
  B.click('endPeriodBtn');
  await sleep(80);
  assert.strictEqual(row(be).data.matchHistory.length, 1);
  assert.strictEqual(B.open('endMatchModal'), false, 'arket lukkes');
  A.close(); B.close();
});
test('Y5 Avslutt økten i en Kun les-økt gir ikke leseren redigering', async () => {
  const { be, A, B } = sharedPair({ shareEditable: false });
  await sleep(20);
  A.t.resetMatch();
  await sleep(50);
  assert.strictEqual(B.t.canEdit(), false);
  assert.strictEqual(row(be).data.shareEditable, false);
  A.close(); B.close();
});
test('Y6 multiBytte: hver innbytter tar plassen til den hen byttes med, også i mål', async () => {
  const be = makeBackend();
  const ids = ['p1','p2','p3','p4','p5','p6','p7','p8','p9'];
  const st = team({ players: ids.map(i => ({ id: i, name: 'N' + i })), onField: ids.slice(0, 7), onBench: ids.slice(7), fieldSize: 7, hasKeeper: true,
    fieldSlotAssignment: ids.slice(0, 7), fieldTimers: Object.fromEntries(ids.slice(0, 7).map(i => [i, { baseElapsedMs: 0, sinceTs: 0 }])), benchTimers: Object.fromEntries(ids.slice(7).map(i => [i, { baseElapsedMs: 0, sinceTs: 0 }])) });
  const A = loadApp(be, { storage: { [KEYS.state]: st } });
  await sleep(5); A.t.renderAll();
  A.t.recordOp({ t: 'swap', out: 'p7', in: 'p8' });
  A.t.recordOp({ t: 'swap', out: 'p1', in: 'p9' });
  A.t.renderAll();
  const slots = A.t.state.fieldSlotAssignment;
  assert.strictEqual(slots[0], 'p9', 'p9 i mål (byttet med keeper)');
  assert.strictEqual(slots[6], 'p8', 'p8 på spissplassen');
  assert.strictEqual(A.t.keeperIdNow(), 'p9');
  A.close();
});
test('Y7 tomt navn på en spiller på banen fjerner ikke spilleren', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team({ cumulative: { p1: { fieldMs: 5 * MIN, benchMs: 0 } } }) } });
  await sleep(5); A.t.renderAll();
  A.t.openSettings(false);
  const row1 = A.qa('#nameRows .name-row').find(r => r.dataset.id === 'p1');
  row1.querySelector('input').value = '';
  A.click('settingsOkBtn');
  assert.ok(A.t.state.players.some(p => p.id === 'p1'), 'p1 er fortsatt med');
  assert.strictEqual(A.t.state.cumulative.p1.fieldMs, 5 * MIN, 'tiden er urørt');
  assert.ok(A.open('settingsModal'), 'vinduet står åpent med markering');
  A.close();
});
test('Y8 Angre-stripen forsvinner når handlingen er angret via ↩, og angrer ikke noe annet', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5); A.t.renderAll();
  A.t.handleTap('p1', 'field'); A.t.handleTap('p4', 'bench');
  await sleep(700);
  assert.ok(A.els().undoToast.classList.contains('show'), 'stripen vises etter byttet');
  A.t.undoLastAction();
  assert.ok(!A.els().undoToast.classList.contains('show'), 'stripen er borte');
  A.close();
});
test('Y9 cup: neste kamp er den første i programmet som ikke er spilt, selv om tidene skrider', async () => {
  const be = makeBackend();
  const t0 = new Date(2026, 10, 7, 9, 18).getTime();
  const A = loadApp(be, { now: t0, storage: { [KEYS.state]: team({ opponentName: 'Alfa', matchClock: { baseElapsedMs: 13 * MIN, sinceTs: t0 },
    cup: { name: 'Cup', matches: [{ id: 'c3', time: '09:30', opponent: 'Cesar' }, { id: 'c1', time: '09:00', opponent: 'Alfa' }, { id: 'c2', time: '09:15', opponent: 'Beta' }] } }) } });
  await sleep(5); A.t.renderAll();
  assert.strictEqual(A.t.cupNextMatch(A.clock.t).opponent, 'Beta', 'Beta, ikke Cesar');
  A.close();
  // Første kamp uten motstander (vinduet kom før cupen var lagt inn), eller med annen skrivemåte
  for (const first of ['', 'alfa il']) {
    const B = loadApp(makeBackend(), { now: t0, storage: { [KEYS.state]: team({ opponentName: first, matchClock: { baseElapsedMs: 13 * MIN, sinceTs: t0 },
      cup: { name: 'Cup', matches: [{ id: 'c1', time: '09:00', opponent: 'Alfa' }, { id: 'c2', time: '09:15', opponent: 'Beta' }, { id: 'c3', time: '09:30', opponent: 'Cesar' }] } }) } });
    await sleep(5);
    assert.strictEqual(B.t.cupNextMatch(B.clock.t).opponent, 'Beta', 'Beta etter kamp 1 med motstander «' + first + '»');
    B.close();
  }
});
test('Y13 en motstander endret uten nett i en kamp som er avsluttet siden, endrer ikke neste kamp', async () => {
  const { be, A, B } = sharedPair();
  await sleep(20);
  A.t.togglePlayPause(); await sleep(10); A.adv(2 * MIN); B.adv(2 * MIN);
  B.client.offline = true;
  B.t.recordOp({ t: 'set', fields: { opponentName: 'Gammel', opponentAbbr: 'GAM' } }); B.t.saveState();
  A.t.recordOp({ t: 'endMatch', reorganize: false, nextOpponentName: 'Neste', nextOpponentAbbr: 'NES' }); A.t.saveState();
  await sleep(10);
  B.client.offline = false; B.w.dispatchEvent(new B.w.Event('online'));
  await sleep(100);
  assert.strictEqual(row(be).data.opponentName, 'Neste', 'kamp 2 har riktig motstander');
  assert.strictEqual(B.t.state.opponentName, 'Neste');
  A.close(); B.close();
});
test('Y10 Lagre i Historikk mens nettet henger: raden ligger i køen med en gang', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5); A.t.renderAll();
  A.client.hang = true;
  A.t.saveMatchToHistory({ id: '11111111-2222-4333-8444-555555555555', endedAt: Date.now(), opponentName: 'X', homeScore: 1, awayScore: 0, players: [{ id: 'p1', name: 'Ola', ms: 1, totalMs: 2, goals: 0 }], goals: [] });
  const q = JSON.parse(A.w.localStorage.getItem('spillerbytte_history_queue_v1') || '[]');
  assert.strictEqual(q.length, 1, 'i køen');
  assert.strictEqual(q[0].players[0].totalMs, undefined, 'T sendes ikke til databasen');
  A.close();
});
test('Y11 forbokstaver: emoji gir ikke ødelagte tegn', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team({ players: [{ id: 'p1', name: 'Mikkel 😀 Smil' }, { id: 'p2', name: 'Kari Li' }, { id: 'p3', name: 'Per Berg' }, { id: 'p4', name: 'Liv Dal' }, { id: 'p5', name: 'Nils Fjord' }] }) } });
  await sleep(5); A.t.renderAll();
  const txt = A.q('#field [data-id="p1"]').textContent;
  assert.ok(!/[\uD800-\uDFFF]/.test(txt.replace(/😀/g, '')), 'ingen halve tegn: ' + JSON.stringify(txt));
  A.close();
});
test('Y12 Neste bytte oppdateres straks etter et bytte, også når klokka står', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team({ defaultDurationMs: MIN }) } });
  await sleep(5); A.t.renderAll();
  A.t.togglePlayPause(); A.adv(2 * MIN); A.t.togglePlayPause(); A.t.renderAll();
  const before = A.els().nextSwapNames.textContent;
  A.click('nextSwapBtn');
  assert.notStrictEqual(A.els().nextSwapNames.textContent, before, 'viser ikke det byttet som nettopp ble gjort');
  A.close();
});

// ---------- BYTTETID: BANE ELLER BENK (1C 2B 3B 4A 5A) ----------
// 3v3 med én innbytter, som i cupen.
function cup3v3(extra) {
  const t0 = 1800000000000, ids = ['p1', 'p2', 'p3', 'p4'];
  return Object.assign({
    players: ids.map((id, i) => ({ id, name: ['Ola', 'Kari', 'Per', 'Liv'][i] })),
    onField: ['p1', 'p2', 'p3'], onBench: ['p4'],
    fieldTimers: { p1: { baseElapsedMs: 0, sinceTs: t0 }, p2: { baseElapsedMs: 0, sinceTs: t0 }, p3: { baseElapsedMs: 0, sinceTs: t0 } },
    benchTimers: { p4: { baseElapsedMs: 0, sinceTs: t0 } }
  }, extra);
}
test('W1 tid på banen: den som nettopp gikk ut, foreslås ikke straks inn igjen', async () => {
  const A = await bootK(cup3v3({ defaultDurationMs: 2 * MIN }));
  assert.strictEqual(A.t.state.swapTimeBasis, 'field', 'økt uten valget måler tid på banen, som før');
  A.t.togglePlayPause(); A.adv(2 * MIN + 1000); A.t.renderAll();
  const first = A.t.computeNextSwap(A.clock.t);
  assert.strictEqual(first.inMs, 0, 'første bytte er klart');
  A.click('nextSwapBtn'); A.t.renderAll();
  const next = A.t.computeNextSwap(A.clock.t);
  assert.ok(next.inMs > 30000, 'neste bytte venter til innbytteren har sittet sin del (2:00 × 1/3), ikke straks: ' + next.inMs);
  assert.ok(!A.els().nextSwapBar.classList.contains('ready'), 'banneren er ikke grønn rett etter byttet');
  A.adv(41000); A.t.renderAll();
  assert.strictEqual(A.t.computeNextSwap(A.clock.t).inMs, 0, 'klart etter 40 s');
  A.close();
});
test('W2 ventetid: byttet er klart når innbytteren har ventet byttetiden, og merket står på benken', async () => {
  const A = await bootK(cup3v3({ swapTimeBasis: 'bench', defaultDurationMs: 90000, matchDurationMs: 15 * MIN }));
  assert.strictEqual(A.t.swapLimits().fieldMs, 270000, '1:30 på benken = 4:30 på banen i 3v3 med én innbytter');
  A.t.togglePlayPause(); A.adv(89000); A.t.renderAll();
  assert.ok(A.t.computeNextSwap(A.clock.t).inMs > 0, 'ikke klart før 1:30');
  A.adv(2000); A.t.renderAll();
  const n = A.t.computeNextSwap(A.clock.t);
  assert.strictEqual(n.inMs, 0); assert.strictEqual(n.benchId, 'p4');
  const benchEl = A.q('#bench [data-id="p4"]');
  assert.strictEqual(benchEl.dataset.level, 'due', 'innbytteren er merket');
  assert.ok(benchEl.querySelector('.stopwatch').classList.contains('due'));
  assert.ok(benchEl.querySelector('.badge-warning'), '⇅ på innbytteren');
  assert.strictEqual(A.qa('#field .badge-warning').length, 0, 'ingen merker på utespillerne');
  const out = n.fieldId;
  A.click('nextSwapBtn'); A.t.renderAll();
  const m = A.t.computeNextSwap(A.clock.t);
  assert.ok(m.inMs > 85000, 'neste bytte om ca. 1:30');
  assert.strictEqual(m.benchId, out);
  assert.notStrictEqual(m.fieldId, 'p4', 'den som nettopp kom inn, går ikke ut igjen');
  const plan = A.t.computeRotationPlan(A.clock.t);
  assert.ok(plan.changes.length >= 2 && plan.changes[1].atMs - plan.changes[0].atMs >= 85000, 'bytteplanen følger samme rytme');
  A.close();
});
test('W3 ventetid: byttelyd når innbytteren når tiden, ikke når utespillerne passerer den', async () => {
  const A = await bootK(cup3v3({ swapTimeBasis: 'bench', defaultDurationMs: 2 * MIN, matchDurationMs: 15 * MIN }));
  A.t.togglePlayPause(); A.adv(2 * MIN - 1000); A.t.renderAll();
  const before = A.w.__audio.tones;
  A.adv(2000); A.t.renderAll();
  assert.strictEqual(A.w.__audio.tones - before, 2, 'ett dobbeltpip ved 2:00 på benken');
  A.t.performSwap('p1', 'p4'); A.t.saveState(); A.t.renderAll();
  const after = A.w.__audio.tones;
  A.adv(10000); A.t.renderAll();
  assert.strictEqual(A.w.__audio.tones - after, 0, 'ingen lyd for utespillerne som står over 2:00');
  A.close();
});
test('W4 bryteren regner om tallet og huskes som lagets standard', async () => {
  const A = await bootK(cup3v3({ swapTimeBasis: 'bench', defaultDurationMs: 90000 }));
  A.click('settingsBtn');
  assert.strictEqual(A.q('#swapDurationStep b').textContent, '1:30');
  assert.ok(/4:30/.test(A.q('#swapBasisNote').textContent), A.q('#swapBasisNote').textContent);
  A.q('#swapBasisSeg [data-basis="field"]').click();
  assert.strictEqual(A.q('#swapDurationStep b').textContent, '4:00', 'samme rytme målt på banen (4:30), på nærmeste valg');
  A.click('settingsOkBtn');
  assert.strictEqual(A.t.state.swapTimeBasis, 'field');
  assert.strictEqual(A.t.state.defaultDurationMs, 240000);
  assert.strictEqual(A.t.loadCoachDefaults().swapTimeBasis, 'field');
  assert.strictEqual(A.t.loadCoachDefaults().defaultDurationMs, 240000);
  A.click('settingsBtn');
  A.q('#swapDurationStep button[data-d="-1"]').click();
  assert.strictEqual(A.q('#swapDurationStep b').textContent, '3:00');
  A.q('#swapDurationStep button[data-d="-1"]').click();
  assert.strictEqual(A.q('#swapDurationStep b').textContent, '2:30', 'halve minutter under 3');
  A.close();
});
test('W5 nye enheter måler ventetid, lagrede lag og økter beholder tid på banen', async () => {
  const be = makeBackend();
  const N = loadApp(be, {});
  await sleep(5);
  assert.strictEqual(N.t.loadCoachDefaults().swapTimeBasis, 'bench');
  assert.strictEqual(N.t.loadCoachDefaults().defaultDurationMs, 180000);
  N.close();
  const G = loadApp(be, { storage: { [KEYS.defaults]: JSON.stringify({ defaultDurationMs: 120000 }) } });
  await sleep(5);
  assert.strictEqual(G.t.loadCoachDefaults().swapTimeBasis, 'field', '2 min lagret før 2.6.0 betyr fortsatt 2 min på banen');
  assert.strictEqual(G.t.normalizeState(team()).swapTimeBasis, 'field');
  assert.strictEqual(G.t.normalizeState(team({ swapTimeBasis: 'bench' })).swapTimeBasis, 'bench');
  G.close();
});

test('W6 byttetiden: halve minutter til 3, hele til 10, så hvert andre minutt', async () => {
  const A = await bootK(cup3v3({ swapTimeBasis: 'bench', defaultDurationMs: 30000 }));
  A.click('settingsBtn');
  const plus = A.q('#swapDurationStep button[data-d="1"]'), minus = A.q('#swapDurationStep button[data-d="-1"]');
  const seen = [A.q('#swapDurationStep b').textContent];
  for (let i = 0; i < 18; i++) { plus.click(); seen.push(A.q('#swapDurationStep b').textContent); }
  assert.deepStrictEqual(seen, ['0:30','1:00','1:30','2:00','2:30','3:00','4:00','5:00','6:00','7:00','8:00','9:00','10:00','12:00','14:00','16:00','18:00','20:00','22:00']);
  for (let i = 0; i < 6; i++) minus.click();
  assert.strictEqual(A.q('#swapDurationStep b').textContent, '10:00');
  minus.click();
  assert.strictEqual(A.q('#swapDurationStep b').textContent, '9:00', 'ned fra 10 går til 9');
  A.close();
});
test('W7 ny økt foreslår byttetid ut fra kamptid, mål og antall innbyttere, til treneren endrer den', async () => {
  const be = makeBackend();
  const A = loadApp(be, {});
  await sleep(5);
  A.t.openSettings(true);
  const val = () => A.q('#swapDurationStep b').textContent;
  const setMatch = (min) => { while (A.t.state && +A.q('#matchDurationStep b').textContent > min) A.q('#matchDurationStep button[data-d="-1"]').click(); while (+A.q('#matchDurationStep b').textContent < min) A.q('#matchDurationStep button[data-d="1"]').click(); };
  const typeNames = (names) => { const inputs = A.qa('#nameRows input'); names.forEach((n, i) => { inputs[i].value = n; inputs[i].dispatchEvent(new A.w.Event('input', { bubbles: true })); }); };
  setMatch(10);
  typeNames(['Ola', 'Kari', 'Per', 'Liv']);
  assert.strictEqual(val(), '1:00', '3v3, én innbytter, 10 min');
  setMatch(15);
  assert.strictEqual(val(), '1:30', '3v3, én innbytter, 15 min');
  typeNames(['Ola', 'Kari', 'Per', 'Liv', 'Nils']);
  assert.strictEqual(val(), '3:00', 'to innbyttere, over 10 min');
  setMatch(10);
  assert.strictEqual(val(), '2:00', 'to innbyttere, 10 min');
  A.q('#swapBasisSeg [data-basis="field"]').click();
  assert.strictEqual(val(), '3:00', 'tid på banen, 10 min');
  setMatch(20); assert.strictEqual(val(), '4:00');
  setMatch(25); assert.strictEqual(val(), '5:00');
  A.q('#swapDurationStep button[data-d="1"]').click();
  assert.strictEqual(val(), '6:00');
  setMatch(10);
  assert.strictEqual(val(), '6:00', 'forslaget overstyrer ikke det treneren har valgt');
  A.t.saveSettings();
  assert.strictEqual(A.t.state.defaultDurationMs, 360000);
  assert.strictEqual(A.t.state.swapTimeBasis, 'field');
  A.close();
});

test('W8 stor benk (flere innbyttere enn på banen): første bytte kommer på byttetiden, ikke senere', async () => {
  for (const basis of ['field', 'bench']) {
    const ids = ['p1','p2','p3','p4','p5','p6','p7'], t0 = 1800000000000;
    const A = await bootK({ players: ids.map(id => ({ id, name: 'Spiller ' + id })), onField: ids.slice(0, 3), onBench: ids.slice(3),
      fieldTimers: Object.fromEntries(ids.slice(0, 3).map(i => [i, { baseElapsedMs: 0, sinceTs: t0 }])), benchTimers: Object.fromEntries(ids.slice(3).map(i => [i, { baseElapsedMs: 0, sinceTs: t0 }])),
      defaultDurationMs: 2 * MIN, matchDurationMs: 20 * MIN, swapTimeBasis: basis });
    A.t.togglePlayPause(); A.adv(2 * MIN - 2000); A.t.renderAll();
    assert.ok(A.t.computeNextSwap(A.clock.t).inMs > 0, basis + ': ikke før tiden');
    A.adv(3000); A.t.renderAll();
    assert.strictEqual(A.t.computeNextSwap(A.clock.t).inMs, 0, basis + ': klart ved 2:00');
    const plan = A.t.computeRotationPlan(A.clock.t);
    assert.ok(plan.changes.length > 0 && plan.changes[0].atMs - A.t.matchClockElapsed(A.clock.t) < 1000, basis + ': bytteplanen bytter nå');
    A.close();
  }
});

// ---------- VALG FØR CUPEN (1A 2A 3B 4A 5A 7A 8A) ----------
test('Z1 glemt kampslutt: arket spør «Har kampen sluttet?» (klokka går videre)', async () => {
  const A = await bootK({ matchDurationMs: 10 * MIN });
  A.t.togglePlayPause(); A.adv(12 * MIN + 1000);
  await sleep(1100);
  assert.ok(A.open('forgottenModal'), 'arket er åpent');
  assert.strictEqual(A.q('#forgottenTitle').textContent, 'Har kampen sluttet?');
  assert.strictEqual(A.t.state.globalRunning, true, 'klokka går');
  A.close();
});
test('Z2 keeperen får ingen byttemerker, byttelyd eller trekanter', async () => {
  const ids = ['p1','p2','p3','p4','p5','p6','p7'];
  const A = await bootK({ players: ids.map(i => ({ id: i, name: 'Spiller ' + i })), onField: ids.slice(0, 5), onBench: ids.slice(5), fieldSize: 5, hasKeeper: true, fieldSlotAssignment: ids.slice(0, 5),
    fieldTimers: Object.fromEntries(ids.slice(0, 5).map(i => [i, { baseElapsedMs: 0, sinceTs: 1800000000000 }])), benchTimers: Object.fromEntries(ids.slice(5).map(i => [i, { baseElapsedMs: 0, sinceTs: 1800000000000 }])),
    defaultDurationMs: 3 * MIN, matchDurationMs: 30 * MIN });
  A.t.togglePlayPause();
  A.t.performSwap('p2', 'p6'); A.t.performSwap('p3', 'p7'); A.t.saveState(); A.t.renderAll(); // utespillerne får ferske tider
  A.adv(10 * MIN); A.t.renderAll();
  const keeperEl = A.q('#field [data-id="p1"]');
  assert.strictEqual(A.t.keeperIdNow(), 'p1');
  assert.strictEqual(keeperEl.querySelector('.badge-warning'), null, 'ingen ⇅ på keeperen');
  assert.ok(!keeperEl.querySelector('.avatar').classList.contains('time-up'));
  assert.strictEqual(keeperEl.dataset.level, '', 'ingen BYTT-nivå');
  assert.strictEqual(keeperEl.querySelector('.badge-rank'), null, 'ingen trekant');
  A.close();
});
test('Z3 byttelyd kan slås av per enhet', async () => {
  const be = makeBackend();
  const A = loadApp(be, { audioState: 'running', storage: { [KEYS.state]: team({ defaultDurationMs: MIN }), spillerbytte_sound_swap_v1: '0', spillerbytte_sound_prewarn_v1: '0' } });
  await sleep(5); A.click('launcherResumeBtn'); A.t.renderAll();
  A.w.document.body.dispatchEvent(new A.w.Event('click', { bubbles: true }));
  A.t.togglePlayPause();
  const before = A.w.__audio.tones;
  A.adv(MIN + 1000); A.t.renderAll();
  assert.strictEqual(A.w.__audio.tones - before, 0, 'ingen byttelyd');
  A.t.openSettings && 0;
  A.close();
});
test('Z4 «spilte minst først» setter den foreslåtte neste keeperen i mål', async () => {
  const ids = ['p1','p2','p3','p4','p5','p6','p7'];
  const A = await bootK({ players: ids.map(i => ({ id: i, name: 'Spiller ' + i })), onField: ids.slice(0, 5), onBench: ids.slice(5), fieldSize: 5, hasKeeper: true, fieldSlotAssignment: ids.slice(0, 5),
    fieldTimers: Object.fromEntries(ids.slice(0, 5).map(i => [i, { baseElapsedMs: 0, sinceTs: 1800000000000 }])), benchTimers: Object.fromEntries(ids.slice(5).map(i => [i, { baseElapsedMs: 0, sinceTs: 1800000000000 }])),
    matchDurationMs: 20 * MIN });
  A.t.togglePlayPause(); A.adv(20 * MIN);
  const next = A.t.suggestNextKeeper(A.clock.t);
  assert.ok(next && next.id !== 'p1');
  A.click('endBtn');
  A.els().endReorgToggle.checked = true; A.els().endSaveToggle.checked = false;
  A.click('endPeriodBtn');
  await sleep(900);
  assert.strictEqual(A.t.keeperIdNow(), next.id, 'foreslått keeper står i mål');
  assert.strictEqual(A.t.state.onField.length, 5);
  assert.ok(A.t.state.onField.includes('p6') && A.t.state.onField.includes('p7'), 'de som satt på benken starter');
  A.close();
});

test('Y14 ny deling starter som Kun les: medtreneren kan ikke endre før eieren velger Redigering', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team(), [KEYS.dev]: 'devA' } });
  await sleep(5);
  let code; A.t.createNewSession(c => { code = c; });
  // Vent på raden i stedet for fast tid: under full last tok det av og til mer enn 25 ms.
  for (let i = 0; i < 100 && !(code && be.tables.sessions[code]); i++) await sleep(5);
  assert.strictEqual(be.tables.sessions[code].data.shareEditable, false, 'raden er Kun les fra start');
  assert.strictEqual(A.t.canEdit(), true, 'eieren kan alltid endre');
  const B = loadApp(be, { storage: { [KEYS.dev]: 'devB' } });
  await sleep(5);
  let joined = false; B.t.joinSession(code, () => { joined = true; }, () => {}, () => {});
  await sleep(40);
  assert.ok(joined);
  assert.strictEqual(B.t.canEdit(), false, 'medtreneren leser bare');
  A.t.openSettings(false);
  A.q('#shareModeSegmented [data-mode="edit"]').click();
  await sleep(40);
  assert.strictEqual(B.t.canEdit(), true, 'etter Redigering kan medtreneren endre');
  A.close(); B.close();
});

test('EA1 modus: ny enhet starter i enkel med boble, brukt enhet i avansert, og valget huskes', async () => {
  const be = makeBackend();
  const N = loadApp(be);
  await sleep(5);
  assert.strictEqual(N.w.document.documentElement.getAttribute('data-ui-mode'), 'simple');
  assert.strictEqual(N.w.localStorage.getItem('spillerbytte_ui_mode_v1'), 'simple');
  assert.strictEqual(N.q('#manualHint').hidden, false, 'boblen «Ny her?» vises på ny enhet');
  N.close();
  // Alt som viser at enheten er brukt før, gir avansert, og boblen vises ikke.
  for (const storage of [{ [KEYS.state]: team() }, { spillerbytte_roster_v1: '["Ola"]' }, { [KEYS.defaults]: '{}' }, { [KEYS.code]: 'K7M2QX' }]) {
    const U = loadApp(be, { storage });
    await sleep(5);
    assert.strictEqual(U.w.document.documentElement.getAttribute('data-ui-mode'), 'advanced', Object.keys(storage)[0]);
    assert.strictEqual(U.q('#manualHint').hidden, true);
    U.close();
  }
  // Et lagret valg vinner over gjetningen.
  const S = loadApp(be, { storage: { [KEYS.state]: team(), spillerbytte_ui_mode_v1: 'simple' } });
  await sleep(5);
  assert.strictEqual(S.w.document.documentElement.getAttribute('data-ui-mode'), 'simple');
  S.close();
});

test('EA2 modus: avanserte valg er merket, bryteren bytter, og hint-linjen teller skjulte valg som er endret', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.defaults]: JSON.stringify({ rankByCumulative: true, reorgUsesLastMatch: true, swapTimeBasis: 'field' }), spillerbytte_ui_mode_v1: 'simple' } });
  await sleep(5);
  const adv = ['#keeperRow', '#choiceGroup', '#openPlanBtn', '#openCupBtn', '#exportBtn', '#shareModeRow', '#transferOwnerRow', '.swap-basis-col'];
  adv.forEach(sel => assert.ok(A.q(sel).classList.contains('adv-only'), sel + ' er avansert'));
  ['#settingsSwapBasisSeg', '#settingsKeeperSeg', '#settingsDefaultRankCumulative', '#settingsPrewarnToggle'].forEach(sel => assert.ok(A.q(sel).closest('.adv-only'), sel + ' ligger i en avansert del'));
  ['#settingsHalvesSeg', '#settingsFieldFormat', '#settingsSwapSoundToggle', '#shareSessionToggle', '#legendBtn', '#designPicker'].forEach(sel => assert.ok(!A.q(sel).closest('.adv-only'), sel + ' er med i enkel modus'));
  A.click('settingsTile');
  await sleep(5);
  assert.ok(A.open('settingsScreen'));
  assert.ok(A.q('#uiModeSeg [data-mode-pick="simple"]').classList.contains('active'));
  assert.ok(/2 skjulte valg er endret/.test(A.q('#settingsAdvHintText').textContent), A.q('#settingsAdvHintText').textContent);
  A.q('#settingsScreen .adv-hint-btn').click();
  assert.strictEqual(A.w.document.documentElement.getAttribute('data-ui-mode'), 'advanced');
  assert.strictEqual(A.w.localStorage.getItem('spillerbytte_ui_mode_v1'), 'advanced');
  assert.ok(A.q('#uiModeSeg [data-mode-pick="advanced"]').classList.contains('active'));
  A.q('#uiModeSeg [data-mode-pick="simple"]').click();
  assert.strictEqual(A.w.document.documentElement.getAttribute('data-ui-mode'), 'simple');
  A.close();
  // Denne kampen: standardvalg gir ingen «endret»-tekst.
  const B = loadApp(be, { storage: { [KEYS.state]: team({ swapTimeBasis: 'bench' }), spillerbytte_ui_mode_v1: 'simple' } });
  await sleep(5);
  B.t.openSettings(false);
  assert.strictEqual(B.q('#modalAdvHintText').textContent, 'Flere valg finnes i avansert modus.');
  B.close();
});

test('BA1 bruksanvisning: åpnes fra hjemskjermen, steg, Vis alt, og symbolforklaringen fra ⚙', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team(), spillerbytte_ui_mode_v1: 'simple' } });
  await sleep(5);
  assert.strictEqual(A.q('#legendModal'), null, 'det gamle symbolvinduet er borte');
  A.click('launcherManualBtn');
  assert.ok(A.open('manualScreen'));
  assert.ok(A.q('#manualIntro').textContent.length > 40);
  assert.ok(/Sett opp laget/.test(A.q('#manualStep').textContent));
  assert.ok(A.q('#manualStep [data-manual-step="-1"]').disabled, 'Forrige er av på første steg');
  for (let i = 0; i < 4; i++) A.q('#manualStep [data-manual-step="1"]').click();
  assert.ok(/Avslutt/.test(A.q('.manual-step-t').textContent));
  assert.strictEqual(A.q('#manualStep [data-manual-step="1"]').textContent, 'Se alle valg');
  // Enkel modus: ingen avanserte punkter, men en linje som sier at de finnes.
  assert.strictEqual(A.qa('#manualSections .manual-adv').length, 0);
  assert.ok(/avanserte valg er skjult/.test(A.q('#manualHiddenNote').textContent));
  const titles = A.qa('#manualSections .fold-t').map(e => e.textContent);
  assert.ok(!titles.includes('Cup'), 'Cup er bare avansert');
  A.q('#manualModeSeg [data-manual-all="1"]').click();
  assert.ok(A.qa('#manualSections .manual-adv').length >= 8);
  assert.ok(A.qa('#manualSections .fold-t').map(e => e.textContent).includes('Cup'));
  assert.strictEqual(A.q('#manualHiddenNote').hidden, true);
  const sec = A.q('#manualSections .fold-h');
  sec.click();
  assert.strictEqual(sec.closest('.fold').dataset.open, 'true');
  A.click('manualCloseBtn');
  assert.ok(!A.open('manualScreen'));
  // Fra ⚙: rett på symbolene. Fra Innstillinger: fra toppen.
  A.t.openSettings(false);
  A.click('legendBtn');
  assert.ok(A.open('manualScreen'));
  assert.strictEqual(A.q('#manualSymbols').dataset.open, 'true');
  assert.ok(A.qa('#manualSymbols .legend-row').length >= 6);
  A.click('manualCloseBtn');
  A.click('settingsLegendBtn');
  assert.strictEqual(A.q('#manualSymbols').dataset.open, 'false');
  A.close();
  // Avansert modus viser alt fra start.
  const B = loadApp(be, { storage: { [KEYS.state]: team() } });
  await sleep(5);
  B.click('launcherManualBtn');
  assert.ok(B.q('#manualModeSeg [data-manual-all="1"]').classList.contains('active'));
  assert.ok(B.qa('#manualSections .manual-adv').length >= 8);
  B.close();
});

test('BA2 boblen «Ny her?»: åpner bruksanvisningen, eller forsvinner med ×, og kommer ikke igjen', async () => {
  const be = makeBackend();
  const A = loadApp(be);
  await sleep(5);
  assert.strictEqual(A.q('#manualHint').hidden, false);
  A.click('manualHintOpenBtn');
  assert.ok(A.open('manualScreen'));
  assert.strictEqual(A.q('#manualHint').hidden, true);
  const stored = A.w.localStorage.getItem('spillerbytte_manual_hint_v1');
  A.close();
  assert.strictEqual(stored, '1');
  const B = loadApp(be);
  await sleep(5);
  B.click('manualHintCloseBtn');
  assert.strictEqual(B.q('#manualHint').hidden, true);
  assert.ok(!B.open('manualScreen'));
  B.close();
});

const rulesFormats = (A) => A.qa('#rulesFormatSeg [data-rules-format]').map(b => b.dataset.rulesFormat).join();
const defaults = (n) => ({ homeTeamName: 'Laget', homeTeamAbbr: 'LAG', matchDurationMs: 1200000, defaultDurationMs: 180000, fieldSize: n });
test('RG1 Regler åpner på lagets kampformat, 11v11 er skjult fra start, og formatene har riktig innhold', async () => {
  const A = loadApp(makeBackend(), { storage: { [KEYS.defaults]: defaults(7) } });
  await sleep(5);
  A.click('rulesTile');
  assert.ok(A.open('rulesScreen'));
  assert.strictEqual(rulesFormats(A), '3,5,7,9');
  assert.strictEqual(A.q('#rulesFormatSeg .active').dataset.rulesFormat, '7');
  const pins = () => A.qa('.rules-pin').map(p => p.dataset.rulesPin);
  const pick = (f, pin) => { A.q('[data-rules-format="' + f + '"]').click(); if (pin) A.q('[data-rules-pin="' + pin + '"]').click(); return A.q('.rules-card').textContent; };
  assert.ok(pins().includes('press') && !pins().includes('offside'));
  // 3v3: innspark, ingen keeper eller hjørnespark. Låst ball er markert 4 m inn fra begge sider og på midten.
  assert.ok(/Innspark/.test(pick(3, 'side')));
  ['keeper', 'hjorne', 'straffe', 'press', 'offside'].forEach(id => assert.ok(!pins().includes(id), id + ' finnes ikke i 3v3'));
  assert.ok(/vantet/.test(pick(3, 'laast')));
  assert.strictEqual(A.qa('.rules-pitch rect[fill="var(--rv)"][width="4"]').length, 2);
  assert.strictEqual(A.qa('.rules-pitch circle[r="4"]').length, 1);
  assert.ok(/minst 5 m unna/.test(pick(5, 'frispark')) && /minst 9,15 m/.test(pick(9, 'frispark')));
  assert.ok(/nest siste motspiller/.test(pick(9, 'offside')));
  // Merkelappen som ikke finnes i neste format, faller tilbake i stedet for å stå tom.
  pick(5);
  assert.ok(A.q('.rules-card h3').textContent.length > 2);
  // Pilene går rundt hele lista og tilbake.
  const first = A.q('.rules-card h3').textContent, n = pins().length;
  for (let i = 0; i < n; i++) A.q('[data-rules-step="1"]').click();
  assert.strictEqual(A.q('.rules-card h3').textContent, first);
  A.click('rulesCloseBtn');
  assert.ok(!A.open('rulesScreen'));
  assert.deepStrictEqual(A.errors, []);
  A.close();
});
test('RG2 Innstillinger: bare eget format eller alle, 11v11 på og av, og et 11v11-lag ser alltid sine regler', async () => {
  const A = loadApp(makeBackend(), { storage: { [KEYS.defaults]: defaults(5) } });
  await sleep(5);
  A.click('settingsTile');
  assert.strictEqual(A.q('#settingsRulesScopeSeg .active').dataset.rulesScope, 'all');
  assert.strictEqual(A.q('#settingsRules11Toggle').checked, false);
  A.q('#settingsRules11Toggle').click();
  A.click('rulesTile');
  assert.strictEqual(rulesFormats(A), '3,5,7,9,11');
  A.q('#settingsRulesScopeSeg [data-rules-scope="own"]').click();
  assert.strictEqual(A.q('#settingsRules11Row').hidden, true);
  assert.ok(/5 mot 5/.test(A.q('#settingsRulesScopeNote').textContent));
  A.click('rulesTile');
  assert.strictEqual(rulesFormats(A), '5');
  assert.strictEqual(A.q('#rulesFormatSeg').hidden, true);
  assert.ok(/5 mot 5/.test(A.q('#rulesTitle').textContent));
  A.q('[data-rules-tab="alle"]').click();
  assert.strictEqual(A.q('[data-rules-fold="cmp"]'), null, 'ingenting å sammenligne med');
  A.close();
  const B = loadApp(makeBackend(), { storage: { [KEYS.defaults]: defaults(11) } });
  await sleep(5);
  B.click('rulesTile');
  assert.strictEqual(rulesFormats(B), '3,5,7,9,11');
  assert.strictEqual(B.q('#rulesFormatSeg .active').dataset.rulesFormat, '11');
  B.close();
  // Økten som er i gang går foran lagets standard.
  const C = loadApp(makeBackend(), { storage: { [KEYS.state]: Object.assign(team(), { fieldSize: 9 }), [KEYS.defaults]: defaults(3) } });
  await sleep(5);
  C.click('rulesTile');
  assert.strictEqual(C.q('#rulesFormatSeg .active').dataset.rulesFormat, '9');
  C.close();
});
test('RG3 årsklassen i 9v9 og 11v11 endrer regler og huskes', async () => {
  const A = loadApp(makeBackend(), { storage: { [KEYS.defaults]: defaults(11) } });
  await sleep(5);
  A.click('rulesTile');
  const all = () => { A.q('[data-rules-tab="alle"]').click(); return A.q('#rulesAll').textContent; };
  assert.ok(/2 × 35/.test(all()) && /størrelse 4/.test(all()));
  A.q('[data-rules-class="15"]').click();
  assert.ok(/2 × 40/.test(all()) && /størrelse 5/.test(all()) && /fem minutter ute/.test(all()));
  A.q('[data-rules-class="v"]').click();
  assert.ok(/2 × 45/.test(all()) && !/fem minutter ute/.test(all()));
  assert.strictEqual(JSON.parse(A.w.localStorage.getItem('spillerbytte_rules_v1')).cls['11'], 'v');
  A.q('[data-rules-format="9"]').click();
  assert.ok(/40–50 × 58–64/.test(all()));
  A.q('[data-rules-class="13"]').click();
  assert.ok(/45–50 × 67–72/.test(all()));
  const links = A.qa('#rulesAll a').map(a => a.href);
  assert.ok(links.length === 1 && links[0].startsWith('https://www.fotball.no/') && A.q('#rulesAll a').rel === 'noopener');
  A.close();
});
test('RG4 søk, sammenligning og sjekkliste', async () => {
  const A = loadApp(makeBackend(), { storage: { [KEYS.defaults]: defaults(5) } });
  await sleep(5);
  A.click('rulesTile');
  A.q('[data-rules-tab="alle"]').click();
  const search = (q) => { const i = A.q('#rulesSearch'); i.value = q; i.dispatchEvent(new A.w.Event('input', { bubbles: true })); return A.q('#rulesAll'); };
  assert.ok(search('INNKAST').querySelector('mark'), 'treffet er markert');
  assert.strictEqual(A.q('#rulesSearch').value, 'INNKAST', 'feltet tegnes ikke på nytt mens man skriver');
  assert.ok(/Ingen treff/.test(search('<b>xyz').textContent) && !A.q('#rulesAll b'), 'søket skrives ut som tekst');
  assert.ok(search('').querySelector('[data-rules-fold="spill"]'));
  const fold = A.q('[data-rules-fold="spill"]'); fold.click();
  assert.strictEqual(fold.closest('.fold').dataset.open, 'true');
  assert.ok(!fold.closest('.fold').querySelector('.fold-b').hasAttribute('inert'));
  A.q('[data-rules-cmp="7"]').click();
  const row = A.qa('.rules-table tr').find(r => /^Spilletid/.test(r.textContent));
  assert.ok(/2 × 25 min2 × 30 min/.test(row.textContent) && row.classList.contains('diff'));
  A.q('[data-rules-tab="trener"]').click();
  const c = A.qa('[data-rules-check]'); c[0].click();
  assert.strictEqual(A.q('[data-rules-reset]').hidden, false);
  A.q('[data-rules-reset]').click();
  assert.ok(A.qa('[data-rules-check]').every(x => !x.checked) && A.q('[data-rules-reset]').hidden);
  assert.deepStrictEqual(A.errors, []);
  A.close();
});
test('RG5 9v9 kan velges som kampformat, i Innstillinger og i økten', async () => {
  const A = loadApp(makeBackend());
  await sleep(5);
  A.click('settingsTile');
  A.q('#settingsFieldFormat [data-size="9"]').click();
  A.click('settingsSaveBtn');
  assert.strictEqual(A.t.loadCoachDefaults().fieldSize, 9);
  A.click('settingsScreenCloseBtn'); A.click('settingsTile');
  assert.strictEqual(A.q('#settingsFieldFormat .active').dataset.size, '9', 'huskes som 9v9');
  A.t.openSettings(true);
  assert.strictEqual(A.q('#fieldFormatSeg .active').dataset.size, '9');
  assert.strictEqual(A.q('#keeperSeg .active').dataset.keeper, 'on');
  A.click('rulesTile');
  assert.strictEqual(A.q('#rulesFormatSeg .active').dataset.rulesFormat, '9');
  A.close();
});

test('HJ1 hjemskjermen: lagnavnet står øverst når det er valgt, og valget åpnes fra «Spill kamp»', async () => {
  const A = loadApp(makeBackend());
  await sleep(5);
  const name = A.w.document.getElementById('launcherTeam'), choice = A.w.document.getElementById('launcherChoiceOverlay');
  assert.strictEqual(name.hidden, true, 'ikke noe lag valgt');
  A.click('settingsTile');
  A.w.document.getElementById('settingsHomeName').value = 'Lillevik G2017';
  A.click('settingsSaveBtn');
  assert.deepStrictEqual([name.hidden, name.textContent], [false, 'Lillevik G2017']);
  A.click('settingsScreenCloseBtn');
  A.click('launcherTile');
  assert.ok(choice.classList.contains('open'));
  assert.strictEqual(A.w.document.getElementById('continueSessionChoiceBtn').hidden, true, 'ingen økt å fortsette');
  A.click('joinSessionChoiceBtn');
  assert.ok(choice.classList.contains('joining') && choice.classList.contains('open'), 'trykk i kortet lukker det ikke');
  A.click('launcherChoiceBackBtn');
  assert.ok(!choice.classList.contains('joining'));
  choice.click();
  assert.ok(!choice.classList.contains('open'), 'trykk utenfor kortet lukker');
  assert.deepStrictEqual(A.errors, []);
  A.close();
});

// ---------- DELT ØKT UNDER PRESS (hull funnet 19. desember 2026) ----------
const net = (d, v) => { d.client.offline = !v; d.w.dispatchEvent(new d.w.Event(v ? 'online' : 'offline')); };
const lagret = (d) => { const o = {}; for (let i = 0; i < d.w.localStorage.length; i++) { const k = d.w.localStorage.key(i); o[k] = d.w.localStorage.getItem(k); } return o; };
const bytt = (d, ut, inn) => { d.t.performSwap(ut, inn); d.t.saveState(); };
const melding = (d) => d.els().autoPauseNotice.textContent;

test('D1 uten nett: bytter og angre overlever at appen startes på nytt', async () => {
  const { be, A, B } = sharedPair();
  await sleep(40);
  net(A, false);
  bytt(A, 'p1', 'p4'); bytt(A, 'p2', 'p5'); bytt(A, 'p3', 'p1');
  A.t.undoLastAction();
  const for_ = A.t.state.swapCount, st = lagret(A);
  A.close();
  const A2 = loadApp(be, { storage: st });
  await sleep(120);
  assert.strictEqual(A2.t.state.swapCount, for_);
  assert.strictEqual(row(be).data.swapCount, for_, 'nådde serveren');
  assert.strictEqual(B.t.state.swapCount, for_, 'nådde medtreneren');
  A2.close(); B.close();
});
test('D2 bytte mens økten opprettes: medtreneren får det', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() }, client: { latency: 60 } });
  await sleep(10);
  A.t.createNewSession(() => {});
  bytt(A, 'p1', 'p4');
  await sleep(250);
  const B = loadApp(be, {});
  await sleep(10);
  B.t.joinSession(A.t.sessionCode, () => {}, () => {}, () => {});
  await sleep(250);
  assert.strictEqual(A.t.state.swapCount, 1);
  assert.strictEqual(B.t.state.swapCount, 1);
  A.close(); B.close();
});
test('D3 deling på og rett av igjen: økten blir ikke delt, og raden tømmes', async () => {
  const be = makeBackend();
  const A = loadApp(be, { storage: { [KEYS.state]: team() }, client: { latency: 40 } });
  await sleep(20);
  const tg = A.els().shareSessionToggle;
  tg.checked = true; tg.dispatchEvent(new A.w.Event('change'));
  await sleep(5);
  tg.checked = false; tg.dispatchEvent(new A.w.Event('change'));
  await sleep(250);
  assert.strictEqual(A.t.sessionCode, null);
  Object.values(be.tables.sessions).forEach(r => assert.ok(r.data.deleted && !r.data.players, 'ingen navn igjen på serveren'));
  A.close();
});
test('D4 begge trykker «Tilbakestill til kampslutt»: tiden trekkes fra én gang', async () => {
  const { A, B } = sharedPair({ matchDurationMs: 10 * MIN, globalRunning: true });
  await sleep(40);
  [A, B].forEach(d => d.adv(15 * MIN));
  net(B, false);
  A.t.forgottenReset(); await sleep(30); B.t.forgottenReset();
  net(B, true); await sleep(150);
  [A, B].forEach(d => assert.ok(Math.abs(d.t.matchClockElapsed(d.t.nowTs()) - 10 * MIN) < 1000, 'klokka viser ' + d.t.matchClockElapsed(d.t.nowTs())));
  A.close(); B.close();
});
test('D5 begge tar Kampslutt samtidig: én kamp og én rad i Historikk', async () => {
  const { be, A, B } = sharedPair({ sessionUid: 'u1', globalRunning: true });
  await sleep(40);
  [A, B].forEach(d => d.adv(5 * MIN));
  net(B, false);
  [A, B].forEach(d => { d.t.openEndSheet(); d.els().endSaveToggle.checked = true; d.els().endPeriodBtn.click(); });
  await sleep(60);
  net(B, true); await sleep(200);
  assert.strictEqual(Object.keys(be.tables.match_history).length, 1);
  assert.strictEqual(A.t.state.matchHistory.length, 1);
  assert.strictEqual(B.t.state.matchHistory.length, 1);
  // To kamper i samme økt skal fortsatt gi to rader.
  A.adv(5 * MIN); B.adv(5 * MIN);
  A.t.openEndSheet(); A.els().endSaveToggle.checked = true; A.els().endPeriodBtn.click();
  await sleep(100);
  assert.strictEqual(Object.keys(be.tables.match_history).length, 2);
  A.close(); B.close();
});
test('D6 eieren låser til Kun les mens medtreneren har et vindu åpent: ingenting skrives, og hen får vite det', async () => {
  const { be, A, B } = sharedPair();
  await sleep(40);
  B.els().opponentNameInput.value = 'Feil'; B.els().opponentModal.classList.add('open');
  A.t.recordOp({ t: 'set', fields: { shareEditable: false } }); A.t.saveState();
  await sleep(60);
  B.els().opponentSaveBtn.click(); B.t.performSwap('p1', 'p4'); B.t.saveState();
  await sleep(60);
  assert.notStrictEqual(row(be).data.opponentName, 'Feil');
  assert.strictEqual(row(be).data.swapCount, 0);
  assert.ok(/Kun les/.test(melding(B)), melding(B));
  A.close(); B.close();
});
test('D7 eieren forlater samtidig som medtreneren bytter: medtreneren blir eier, og byttet står', async () => {
  const { be, A, B } = sharedPair();
  await sleep(40);
  A.client.realtimeDown = true;
  bytt(B, 'p1', 'p4');
  A.els().closeSessionConfirmBtn.click();
  await sleep(250);
  assert.strictEqual(row(be).data.sessionOwnerDeviceId, 'devB');
  assert.deepStrictEqual(row(be).data.participants.map(p => p.deviceId), ['devB'], 'den som gikk er ute av deltakerlista');
  assert.strictEqual(row(be).data.swapCount, 1);
  assert.ok(B.t.isMaster());
  A.close(); B.close();
});
test('D8 emoji i navn: databasen får aldri et halvt tegn', async () => {
  const { be, A, B } = sharedPair();
  await sleep(40);
  A.els().opponentNameInput.value = '🦁 Lag \ud83e'; A.els().opponentAbbrInput.value = '';
  A.els().opponentSaveBtn.click();
  await sleep(60);
  assert.ok(/^🦁 Lag/.test(row(be).data.opponentName), 'kom fram: ' + row(be).data.opponentName);
  assert.strictEqual(A.t.pendingOpsLen, 0);
  A.close(); B.close();
});
test('D9 svar fra wifi-portal (tomt svar, 404) kobler ikke fra økten', async () => {
  if (process.argv.includes('--uten-funksjoner')) return;
  const { A, B } = sharedPair();
  await sleep(40);
  const ekte = A.client.sb.rpc;
  for (const svar of [{ data: null, error: null, status: 204 }, { data: null, error: { message: '<html>' }, status: 404 }]) {
    A.client.sb.rpc = () => Promise.resolve(svar);
    A.w.dispatchEvent(new A.w.Event('online'));
    await sleep(40);
    assert.strictEqual(A.t.sessionCode, '123');
  }
  A.client.sb.rpc = ekte;
  let tabell = 0; const from = A.client.sb.from;
  A.client.sb.from = (t) => { if (t === 'sessions') tabell++; return from(t); };
  bytt(A, 'p1', 'p4'); await sleep(60);
  assert.strictEqual(tabell, 0, 'bruker fortsatt databasefunksjonene');
  assert.strictEqual(B.t.state.swapCount, 1);
  A.close(); B.close();
});
test('D10 begge setter inn samme innbytter: telefonene ender likt, og treneren får beskjed', async () => {
  const { A, B } = sharedPair();
  await sleep(40);
  net(A, false); net(B, false);
  bytt(A, 'p1', 'p4'); bytt(B, 'p2', 'p4');
  net(A, true); await sleep(60); net(B, true); await sleep(120);
  assert.deepStrictEqual([...A.t.state.onField], [...B.t.state.onField]);
  assert.ok(/byttet samtidig/.test(melding(B)), melding(B));
  A.close(); B.close();
});
test('D11 bytte uten nett som spilles av etter et senere bytte: ingen minutter telles to ganger', async () => {
  const { A, B } = sharedPair({ globalRunning: true });
  await sleep(40);
  net(B, false);
  [A, B].forEach(d => d.adv(MIN)); bytt(B, 'p1', 'p4');
  [A, B].forEach(d => d.adv(MIN)); bytt(B, 'p4', 'p1');
  [A, B].forEach(d => d.adv(3 * MIN)); bytt(A, 'p1', 'p4');
  [A, B].forEach(d => d.adv(MIN));
  net(B, true); await sleep(200);
  [A, B].forEach(d => {
    const now = d.t.nowTs(), klokke = d.t.matchClockElapsed(now), s = d.t.state;
    s.players.forEach(p => {
      const benk = ((s.cumulative[p.id] || {}).benchMs || 0) + (s.onBench.includes(p.id) ? d.t.benchElapsed(p.id, now) : 0);
      assert.ok(Math.abs(d.t.cumulativeFieldMs(p.id, now) + benk - klokke) < 1000, p.id + ': bane ' + d.t.cumulativeFieldMs(p.id, now) + ' + benk ' + benk + ', klokke ' + klokke);
    });
  });
  A.close(); B.close();
});
test('D12 slett økten for alle: to trykk, navnene er borte fra serveren, medtrener og foreldre får beskjed, kampen blir liggende', async () => {
  const { be, A, B } = sharedPair({ opponentName: 'Motstander' });
  row(be).view_code = 'VIEW123';
  const S = process.argv.includes('--uten-funksjoner') ? null : loadApp(be, { prepare: () => {} });
  await sleep(40);
  if (S) { S.t.startSpectator('VIEW123'); await sleep(60); assert.strictEqual(S.t.state.players.length, 5); }
  B.els().closeSessionBtn.click();
  assert.strictEqual(B.els().deleteSessionBtn.hidden, true, 'bare eieren kan slette');
  B.els().closeSessionCancelBtn.click();
  A.els().closeSessionBtn.click();
  assert.strictEqual(A.els().deleteSessionBtn.hidden, false);
  A.click('deleteSessionBtn'); await sleep(30);
  assert.ok(!row(be).data.deleted, 'ett trykk er ikke nok');
  A.click('deleteSessionBtn'); await sleep(150);
  assert.ok(!/Ola|Motstander/.test(JSON.stringify(row(be).data)), 'ingen navn igjen');
  assert.strictEqual(A.t.sessionCode, null); assert.strictEqual(B.t.sessionCode, null);
  assert.strictEqual(A.t.state.players.length, 5); assert.strictEqual(B.t.state.players.length, 5);
  assert.ok(/slettet av eieren/.test(melding(B)), melding(B));
  let svar = ''; B.t.joinSession('123', () => { svar = 'inne'; }, () => { svar = 'finnes ikke'; }, () => { svar = 'feil'; });
  await sleep(40);
  assert.strictEqual(svar, 'finnes ikke');
  if (S) { S.w.dispatchEvent(new S.w.Event('online')); S.setHidden(true); S.setHidden(false); await sleep(80); assert.strictEqual(S.t.state.players.length, 0, 'foreldrevisningen er tømt'); S.close(); }
  A.close(); B.close();
});
test('D13 slett økten uten nett: økten beholdes, og treneren får vite at det ikke gikk', async () => {
  const { be, A, B } = sharedPair();
  await sleep(40);
  A.els().closeSessionBtn.click();
  A.client.offline = true;
  A.click('deleteSessionBtn'); A.click('deleteSessionBtn'); await sleep(60);
  assert.strictEqual(A.t.sessionCode, '123');
  assert.ok(!row(be).data.deleted);
  assert.ok(/ikke slettet/.test(melding(A)), melding(A));
  assert.strictEqual(A.els().deleteSessionBtn.disabled, false);
  A.close(); B.close();
});
test('D14 eieren går før noen andre er med: den neste som blir med, tar over', async () => {
  const be = makeBackend();
  be.insertSession('123', team({ sessionUid: 'u1', shareEditable: false, sessionOwnerDeviceId: 'devA', participants: [{ deviceId: 'devA', joinedAt: 1 }] }));
  const A = loadApp(be, { storage: { [KEYS.state]: row(be).data, [KEYS.code]: '123', [KEYS.dev]: 'devA' } });
  const B = loadApp(be, { storage: { [KEYS.dev]: 'devB' } });
  await sleep(40);
  A.els().closeSessionConfirmBtn.click(); await sleep(80);
  B.t.joinSession('123', () => {}, () => {}, () => {}); await sleep(100);
  assert.strictEqual(row(be).data.sessionOwnerDeviceId, 'devB');
  assert.ok(B.t.canEdit() && B.t.isMaster());
  A.close(); B.close();
});
test('D14b eieren forlater uten nett og lukker appen: eierskapet gis videre når nettet er tilbake', async () => {
  const { be, A, B } = sharedPair();
  await sleep(40);
  net(A, false);
  bytt(A, 'p1', 'p4');
  A.els().closeSessionConfirmBtn.click();
  const st = lagret(A); A.close();
  assert.strictEqual(row(be).data.sessionOwnerDeviceId, 'devA');
  const A2 = loadApp(be, { storage: st });
  await sleep(150);
  assert.strictEqual(A2.t.sessionCode, null, 'er ikke med igjen');
  assert.strictEqual(row(be).data.sessionOwnerDeviceId, 'devB');
  assert.strictEqual(row(be).data.swapCount, 1, 'siste bytte kom også fram');
  assert.ok(B.t.isMaster());
  assert.strictEqual(A2.w.localStorage.getItem('spillerbytte_leaving_v1'), null, 'ingenting igjen å sende');
  A2.close(); B.close();
});
test('D15 eieren blir med i en annen økt: den første økten får ny eier', async () => {
  const { be, A, B } = sharedPair({ sessionUid: 'u1' });
  be.insertSession('777', team({ sessionUid: 'u2', sessionOwnerDeviceId: 'devX', participants: [{ deviceId: 'devX', joinedAt: 1 }] }));
  await sleep(40);
  A.t.joinSession('777', () => {}, () => {}, () => {}); await sleep(40);
  A.click('joinConfirmYesBtn'); await sleep(120);
  assert.strictEqual(A.t.sessionCode, '777');
  assert.strictEqual(row(be).data.sessionOwnerDeviceId, 'devB');
  assert.strictEqual(be.tables.sessions['777'].data.sessionOwnerDeviceId, 'devX');
  A.close(); B.close();
});
test('D16 ødelagt lagring på telefonen: appen starter uansett', async () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'app.js'), 'utf8');
  const keys = [...new Set(src.match(/spillerbytte_[a-z0-9_]+/g))];
  const base = team({ sessionOwnerDeviceId: 'devA' });
  const apne = [];
  for (const k of keys) for (const junk of ['{bad', 'null', '[null]', '{"a":null}', '[{"t":"swap"},null,{"id":"a","t":"goal"}]']) {
    const be = makeBackend(); be.insertSession('123', base);
    const A = loadApp(be, { storage: Object.assign({ [KEYS.state]: base, [KEYS.code]: '123', [KEYS.dev]: 'devA' }, { [k]: junk }) });
    await sleep(5);
    A.t.renderAll(); A.t.openSettings(false); A.t.performSwap('p1', 'p4'); A.t.saveState();
    assert.deepStrictEqual(A.errors, [], k + ' = ' + junk);
    apne.push(A);
  }
  await sleep(60); // oppstarten skal være ferdig før vinduene lukkes
  apne.forEach(A => { assert.deepStrictEqual(A.errors, []); A.close(); });
});
test('D17 apen: tre telefoner trykker tilfeldig, mister nettet og starter på nytt, og ender likt med riktig tid', async () => {
  for (let seed = 1; seed <= 5; seed++) {
    let a = seed * 7919;
    const R = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const pick = (l) => l[Math.floor(R() * l.length)];
    const be = makeBackend();
    const base = team({ sessionUid: 'u1', sessionOwnerDeviceId: 'd0', participants: ['d0', 'd1', 'd2'].map((id, i) => ({ deviceId: id, joinedAt: i + 1 })) });
    be.insertSession('123', base);
    const D = ['d0', 'd1', 'd2'].map(id => loadApp(be, { storage: { [KEYS.state]: base, [KEYS.code]: '123', [KEYS.dev]: id } }));
    await sleep(20);
    let now = D[0].clock.t; const logg = [];
    for (let n = 0; n < 25; n++) {
      const i = Math.floor(R() * 3), d = D[i], t = d.t;
      now += Math.floor(R() * 60) * 1000; D.forEach(x => { x.clock.t = now; });
      const hva = pick(['bytt', 'bytt', 'bytt', 'klokke', 'klokke', 'angre', 'gjenta', 'av', 'på', 'på', 'omstart']);
      logg.push(i + ':' + hva);
      if (hva === 'bytt') { t.performSwap(pick(t.state.onField), pick(t.state.onBench)); t.saveState(); t.renderAll(); }
      else if (hva === 'klokke') t.togglePlayPause();
      else if (hva === 'angre') t.undoLastAction();
      else if (hva === 'gjenta') t.redoLastAction();
      else if (hva === 'av') net(d, false);
      else if (hva === 'på') net(d, true);
      else { await sleep(15); const st = lagret(d), av = d.client.offline; d.close(); D[i] = loadApp(be, { storage: st, now, prepare: c => { c.offline = av; } }); await sleep(15); }
      if (R() < .5) await sleep(R() * 12);
    }
    for (let k = 0; k < 4; k++) { D.forEach(d => net(d, true)); await sleep(60); }
    const hvor = 'frø ' + seed + ': ' + logg.join(' ');
    D.forEach(d => {
      const s = d.t.state, srv = row(be).data, klokke = d.t.matchClockElapsed(now);
      assert.deepStrictEqual(d.errors, [], hvor);
      assert.deepStrictEqual([s.onField.join(), s.swapCount, s.globalRunning, d.t.pendingOpsLen], [srv.onField.join(), srv.swapCount, srv.globalRunning, 0], hvor);
      s.players.forEach(p => {
        const sum = d.t.cumulativeFieldMs(p.id, now) + ((s.cumulative[p.id] || {}).benchMs || 0) + (s.onBench.includes(p.id) ? d.t.benchElapsed(p.id, now) : 0);
        assert.ok(Math.abs(sum - klokke) < 1500, p.id + ' har ' + sum + ', klokka ' + klokke + '. ' + hvor);
      });
    });
    D.forEach(d => d.close());
  }
});

test('V1 versjonen stemmer i app.js og sw.js, og alle filer i APP_SHELL finnes', async () => {
  const fs = require('fs'), path = require('path');
  const ROOT = path.resolve(__dirname, '..');
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8').match(/APP_VERSION = '([^']+)'/)[1];
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.strictEqual(sw.match(/APP_VERSION = '([^']+)'/)[1], app, 'APP_VERSION i sw.js');
  assert.ok(sw.match(/CACHE_NAME = '([^']+)'/)[1].endsWith('v' + app), 'CACHE_NAME følger versjonen');
  const shell = eval(sw.match(/APP_SHELL = (\[[^\]]+\])/)[1]);
  shell.filter(f => f !== '/').forEach(f => assert.ok(fs.existsSync(path.join(ROOT, f)), f + ' finnes'));
  ['style.css', 'designs.css', 'design-init.js', 'app.js', 'index.html'].forEach(f => assert.ok(shell.includes('/' + f), f + ' er med'));
});

(async () => {
  let pass = 0, fail = 0; const failed = [];
  for (const t of tests) {
    if (only && !t.name.startsWith(only)) continue;
    try { await Promise.race([t.fn(), sleep(12000).then(() => { throw new Error('timeout'); })]); pass++; console.log('  ok   ' + t.name); }
    catch (e) { fail++; failed.push(t.name); console.log('  FEIL ' + t.name + '\n         ' + String(e.message).split('\n')[0]); }
  }
  console.log(`\n${pass} ok, ${fail} feil av ${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
