// The house: every wager is one Rollerz Single Shot round. A mock SDK of the
// real SDK's shape is put on the page before the game loads, and the game is
// watched to init and open it once, play one round per stake, collect each
// round, deliver multiple × stake as the prize, hold a purse back until the
// finish, and stake nothing when the house does not answer.
import { createRequire } from 'node:module';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const require = createRequire('/home/user/bait-n-tackle/package.json');
const { chromium } = require('playwright-core');
const ROOT = '/home/user/bait-n-tackle', PORT = 8360;
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise((r) => server.listen(PORT, r));
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 800, height: 600 } });
// The SDK script on the page cannot be fetched here: the mock stands in before anything loads.
await ctx.route('**/sdk.global.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: '/* mocked */' }));
await ctx.route('**/ragency.global.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: '/* mocked */' }));
await ctx.addInitScript(() => {
  // The shape the real SDK answers in (read from test.rollerz.dev/sdk/sdk.global.js
  // and the demo server): money in minor units, only the session's play amounts.
  const log = [];
  const LADDER = [0, 0.5, 1, 2, 5, 20];
  const AMOUNTS = [100, 200, 500, 1000, 2500, 5000, 10000];
  const CURRENCY = { code: 'eur', prefix: '€', suffix: '', grouping: ',', decimal: '.', precision: 2, denomination: 100 };
  let seq = 1, balance = 50000, inFlight = 0, overlap = 0, opened = false, inited = false;
  const sdk = {
    Engines: { SINGLE_SHOT: 'single-shot' },
    __log: log, __queue: [], __failNext: 0, __delay: 0, __collectFail: 0, __oddShape: 0, __refuseWith: 'mock: house down', __mode: 'real',
    __balance: () => balance / 100,
    async init(opts) { if (inited) throw new Error('SDK is already initialized'); log.push(['init', opts]); inited = true; },
    async openGame(opts) {
      if (!inited) throw new Error('SDK not initialized. Call init() first.');
      log.push(['openGame', opts]); opened = true;
      return { sessionId: 's1', balance, currency: CURRENCY, engineId: 'single-shot', mode: sdk.__mode,
        choices: [{ choice: 'shot', playAmounts: AMOUNTS, minPlayAmount: 100, maxPlayAmount: 10000, defaultPlayAmount: 200 }],
        defaultChoice: 'shot', presets: { classic: { payouts: LADDER, method: 'geometric', rtp: 0.95 } }, defaultPreset: 'classic', preset: 'classic' };
    },
    async getPlayer() { return { balance, currency: CURRENCY, sessionId: 's1' }; },
    async getCheats() { return { cheats: { shot: ['NO_WIN', 'TOP_BAND', ...LADDER.map((_, i) => 'BAND_' + i)] } }; },
    async play(amount, opts = {}) {
      if (!opened) throw new Error('No active session. Call openGame() first.');
      const choice = opts.choice ?? 'shot';
      if (choice !== 'shot') throw new Error(`Unknown choice "${choice}". Allowed: [shot]`);
      if (!AMOUNTS.includes(amount)) { log.push(['badAmount', amount]); throw new Error(`That amount isn't available: ${amount} for choice ${choice}. Play amounts: ${AMOUNTS.join(', ')}`); }
      inFlight++; if (inFlight > 1) overlap++;
      await new Promise((r) => setTimeout(r, sdk.__delay));
      if (sdk.__failNext > 0) { sdk.__failNext--; inFlight--; throw new Error(sdk.__refuseWith); }
      let band = sdk.__queue.length ? sdk.__queue.shift() : Math.floor(Math.random() * LADDER.length);
      if (opts.cheat === 'NO_WIN') band = 0; else if (opts.cheat === 'TOP_BAND') band = LADDER.length - 1; else if (/^BAND_\d+$/.test(opts.cheat || '')) band = +opts.cheat.slice(5);
      const payout = LADDER[band];
      const multiple = payout === 0 ? 0 : payout * (0.97 + Math.random() * 0.06);
      const totalWinAmount = Math.round(amount * multiple);
      balance = balance - amount + totalWinAmount;
      const roundId = 'r' + seq++;
      log.push(['play', amount / 100, roundId, multiple, totalWinAmount / 100, opts]);
      inFlight--;
      if (sdk.__oddShape > 0) { sdk.__oddShape--; return { id: roundId, outcome: { bandIndex: band } }; }   // a shape the game does not know
      return { roundId, balance, playAmount: amount, totalWinAmount, nextAction: ['collect'], data: { multiple, band, payout, params: { payouts: LADDER, rtp: 0.95, method: 'geometric', fraction: 0.1 } } };
    },
    async collect(roundId) {
      if (sdk.__collectFail > 0) { sdk.__collectFail--; log.push(['collectFail', roundId]); throw new Error('mock: collect refused'); }
      log.push(['collect', roundId]);
      return { balance, result: { roundId, balance, nextAction: [] } };
    },
    __overlap: () => overlap,
  };
  window.RollerzSDK = sdk;
  // Ragency stands in too: what the game reports is logged next to the rounds.
  window.ragency = { version: 'mock', reportResult(r) { log.push(['report', r && r.roundId, r && r.winAmount]); return { ok: true }; }, updateWin() {}, setLogging() {} };
});
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://localhost:${PORT}/index.html`);
await page.waitForFunction(() => window.BNT && window.BNT.boat.spec, null, { timeout: 30000 });
// Before Set Sail: nothing has been asked of the house.
const pre = await page.evaluate(() => ({ kind: window.BNT.backend && window.BNT.backend.kind, ready: window.BNT.backend.ready, calls: window.RollerzSDK.__log.length }));
await page.click('#play-btn'); await page.waitForTimeout(1500);
const R = await page.evaluate(async () => {
  const sdk = window.RollerzSDK;
  const { boat, lake, rig, fishing, crew, tender, npcs, player, hud, rtp, docks, ambientFish, backend, tourneys } = window.BNT;
  rig.update = () => {}; fishing.endAll();
  const R = { errors: [] };
  let t = 0;
  const step = (n) => { for (let i = 0; i < n; i++) { t += 0.05; boat.update(0.05, { x: 0, z: 0 }, t); tender.update(0.05, t, { x: 0, z: 0 }, boat, false); docks.update(0.05, [boat]); npcs.update(0.05, t, [boat], true); tourneys.update(0.05, t, boat); lake.update(t, boat.pos.x, boat.pos.z, 0.05, [boat]); ambientFish.update(t, 0.05); fishing.update(0.05, t); crew.update(0.05, t, false); } };
  const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
  const waitReady = async () => { for (let i = 0; i < 80 && npcs.boats.some((f) => !f.ready); i++) await tick(300); };
  const calls = (name) => sdk.__log.filter((e) => e[0] === name);
  // 1. Opened once, with the Single Shot engine; the wallet is the platform's.
  R.open = { inits: calls('init').length, engine: calls('init')[0] && calls('init')[0][1].engineId, opens: calls('openGame').length, kind: backend.kind, ready: backend.ready, balance: player.balance, shown: player.shown, platform: sdk.__balance() };
  R.open.ok = R.open.inits === 1 && R.open.engine === 'single-shot' && R.open.opens === 1 && R.open.kind === 'rollerz' && R.open.ready && R.open.balance === 500 && R.open.shown === 500;
  // 2. A cast: one round on the lure's cost, collected, and a fish worth exactly what it paid.
  const cast = async () => {
    fishing.endAll();
    let line = null;
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { fishing.cast({ x, z, power: 0.5 }, true); line = fishing.lines.find((l) => l.busy); if (line) break; }
    if (!line) return null;
    fishing.launch(line);
    for (let i = 0; i < 200 && line.state !== 'out'; i++) step(1);
    step(3);
    line.biting = true; line.hooked = false;
    fishing.pull(line, 1);
    for (let i = 0; i < 50 && !line.catch && line.busy; i++) { await tick(10); step(1); }
    return line;
  };
  {
    const before = sdk.__log.length, shown0 = player.shown, cost = fishing.lure.cost;   // three calls: play, the Ragency report, collect
    sdk.__queue.push(3);                                  // the 2× band
    const line = await cast();
    const plays = calls('play').slice(-1)[0], collects = calls('collect');
    const c = line && line.catch;
    R.cast = { cost, stake: plays && plays[1], roundId: plays && plays[2], win: plays && plays[4], value: c && c.value, species: c && c.species.name, collected: collects.some((e) => e[1] === (plays && plays[2])), newCalls: sdk.__log.length - before, shownDelta: +(player.shown - shown0).toFixed(2), net: +rtp.netRound().toFixed(2), platform: sdk.__balance(), mirror: player.balance };
    R.cast.ok = !!c && R.cast.stake === cost && Math.abs(R.cast.value - R.cast.win) < 0.005 && R.cast.collected && R.cast.newCalls === 3 && Math.abs(R.cast.shownDelta - (R.cast.win - cost)) < 0.005 && Math.abs(R.cast.mirror - R.cast.platform) < 0.005;
    line && line.end();
  }
  // 3. A round that pays nothing is still a catch — a tiddler worth nothing.
  {
    sdk.__queue.push(0);
    const line = await cast();
    const c = line && line.catch;
    R.nothing = { value: c && c.value, kg: c && +c.kg.toFixed(3), ok: !!c && c.value === 0 };
    line && line.end();
  }
  // 4. The house does not answer: the fish slips the hook, nothing is staked.
  {
    const shown0 = player.shown, spent0 = rtp.spent;
    sdk.__failNext = 1;
    const line = await cast();
    await tick(30);
    R.down = { busy: !!(line && line.busy), hooking: !!(line && line.hooking), catch: !!(line && line.catch), shownDelta: +(player.shown - shown0).toFixed(2), spentDelta: +(rtp.spent - spent0).toFixed(2) };
    R.down.ok = !R.down.busy && !R.down.catch && R.down.shownDelta === 0 && R.down.spentDelta === 0;
  }
  // 4b. The SDK's own reason reaches the player, so a refusal can be read off the screen.
  {
    const hints = []; const h = hud.hint.bind(hud); hud.hint = (m, ms) => { hints.push(String(m)); h(m, ms); };
    sdk.__failNext = 1; sdk.__refuseWith = 'mock: insufficient funds (demo)';
    const line = await cast();
    await tick(30);
    hud.hint = h;
    R.reason = { hint: hints.find((m) => /house/i.test(m)) || null, lastError: backend.lastError };
    R.reason.ok = !!R.reason.hint && R.reason.hint.includes('insufficient funds (demo)') && !(line && line.busy);
    sdk.__refuseWith = 'mock: house down';
  }
  // 4c. A collect that fails never un-plays the round: the fish is still paid, and the collect is tried again before the next play.
  {
    const shown0 = player.shown;
    sdk.__collectFail = 1; sdk.__queue.push(3);
    const line = await cast();
    const c = line && line.catch;
    const afterFail = { catch: !!c, value: c && c.value, win: c && c.shot.win, uncollected: backend.uncollected.slice(), shownDelta: +(player.shown - shown0).toFixed(2) };
    line && line.end();
    sdk.__queue.push(2);
    const line2 = await cast();                            // the next play collects the one left behind first
    const log = sdk.__log.map((e) => e[0] + (e[1] && typeof e[1] === 'string' ? ':' + e[1] : ''));
    const failAt = log.lastIndexOf('collectFail:' + afterFail.uncollected[0]);
    const retryAt = log.indexOf('collect:' + afterFail.uncollected[0], failAt);
    const nextPlayAt = log.findIndex((e, i) => i > failAt && e.startsWith('play'));
    R.collect = { ...afterFail, retried: retryAt > failAt, beforeNextPlay: retryAt > failAt && retryAt < nextPlayAt, leftNow: backend.uncollected.length };
    R.collect.ok = afterFail.catch && Math.abs(afterFail.value - afterFail.win) < 0.005 && afterFail.uncollected.length === 1 && Math.abs(afterFail.shownDelta - (afterFail.win - fishing.lure.cost)) < 0.005 && R.collect.retried && R.collect.beforeNextPlay && R.collect.leftNow === 0 && !!(line2 && line2.catch);
    line2 && line2.end();
  }
  // 4d. A round in a shape the game does not know is played all the same: counted as no win, the player warned.
  {
    const hints = []; const h = hud.hint.bind(hud); hud.hint = (m, ms) => { hints.push(String(m)); h(m, ms); };
    const shown0 = player.shown, spent0 = rtp.spent;
    sdk.__oddShape = 1; sdk.__queue.push(0);              // (a paying band here would put the mirror off the platform, which the books check would catch)
    const line = await cast();
    await tick(20);
    hud.hint = h;
    const c = line && line.catch;
    R.shape = { catch: !!c, value: c && c.value, shownDelta: +(player.shown - shown0).toFixed(2), spentDelta: +(rtp.spent - spent0).toFixed(2), warned: hints.some((m) => /shape/i.test(m)) };
    R.shape.ok = !!c && c.value === 0 && Math.abs(R.shape.shownDelta + fishing.lure.cost) < 0.005 && R.shape.spentDelta === fishing.lure.cost && R.shape.warned;
    line && line.end();
  }
  // 5. Two rods bite at once: the rounds are played one after the other, never two in flight.
  {
    sdk.__delay = 40;
    fishing.endAll();
    const lines = [];
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { fishing.cast({ x, z, power: 0.5 }, true); const l = fishing.lines.find((q) => q.busy && !lines.includes(q)); if (l) { fishing.launch(l); lines.push(l); } if (lines.length === 2) break; }
    for (let i = 0; i < 200 && lines.some((l) => l.state !== 'out'); i++) step(1);
    step(3);
    for (const l of lines) { l.biting = true; l.hooked = false; fishing.pull(l, 1); }
    for (let i = 0; i < 60 && lines.some((l) => !l.catch && l.busy); i++) { await tick(10); step(1); }
    R.twoRods = { rods: lines.length, caught: lines.filter((l) => l.catch).length, overlap: sdk.__overlap() };
    R.twoRods.ok = R.twoRods.rods >= 1 && R.twoRods.caught === R.twoRods.rods && R.twoRods.overlap === 0;
    sdk.__delay = 0; fishing.endAll();
  }
  // 6. A race: one round on the stake; the purse is banked at once but held back from the wallet shown until the finish.
  {
    const f = npcs.spawnEncounter('moored'); await waitReady();
    f.state = 'idle'; f.timer = -1e9; f.endCast(); f.route = null; f.boat.placeAt(boat.pos.x + 9, boat.pos.z, 0);
    // A race wants a named water 150–520 m off with a ≥220 m route: try here, then a few spots along the way.
    let o = null;
    for (let k = 0; k < 8 && !o; k++) {
      o = npcs.buildOffer(f, 'race', { pos: boat.pos });
      if (!o) { boat.placeAt(boat.pos.x + 60, boat.pos.z + (k % 2 ? 60 : -60), 0); lake.settle(); step(2); f.boat.placeAt(boat.pos.x + 9, boat.pos.z, 0); }
    }
    if (!o) R.race = { ok: false, why: 'no race offered here' };
    else {
      npcs.offer = o;
      const shown0 = player.shown, plays0 = calls('play').length;
      sdk.__queue.push(4);                                // the 5× band: a win
      const ok = await npcs.accept();
      const c = npcs.challenge;
      const afterAccept = { shown: +(player.shown - shown0).toFixed(2), pending: +player.pending.toFixed(2), plays: calls('play').length - plays0, win: c && c.win, payout: c && +c.payout.toFixed(2), stake: c && c.stake };
      // Straight to the goal.
      for (let i = 0; i < 6000 && npcs.challenge; i++) { const g = o.goal; const dx = g.x - boat.pos.x, dz = g.z - boat.pos.z, d = Math.hypot(dx, dz) || 1; boat.placeAt(boat.pos.x + dx / d * 0.6, boat.pos.z + dz / d * 0.6, Math.atan2(-dx, -dz)); step(1); }
      R.race = { accepted: ok, ...afterAccept, fin: npcs.lastFinish, shownEnd: +(player.shown - shown0).toFixed(2), pendingEnd: +player.pending.toFixed(2) };
      R.race.ok = ok && R.race.plays === 1 && R.race.win && R.race.shown === -R.race.stake && R.race.pending === R.race.payout && R.race.fin && R.race.fin.result === 'win' && Math.abs(R.race.shownEnd - (R.race.payout - R.race.stake)) < 0.005 && R.race.pendingEnd === 0;
      // ... and a loss that pays a little back: the bookie's consolation.
      f.state = 'idle'; f.route = null; f.boat.placeAt(boat.pos.x + 9, boat.pos.z, 0);
      const o2 = npcs.buildOffer(f, 'race', { pos: boat.pos });
      if (o2) {
        npcs.offer = o2; const s0 = player.shown;
        sdk.__queue.push(1);                              // the 0.5× band: lost, half the stake back
        await npcs.accept(); const c2 = npcs.challenge;
        for (let i = 0; i < 6000 && npcs.challenge; i++) { const g = o2.goal; const dx = g.x - boat.pos.x, dz = g.z - boat.pos.z, d = Math.hypot(dx, dz) || 1; boat.placeAt(boat.pos.x + dx / d * 0.6, boat.pos.z + dz / d * 0.6, Math.atan2(-dx, -dz)); step(1); }
        R.raceLoss = { win: c2 && c2.win, payout: c2 && +c2.payout.toFixed(2), stake: c2 && c2.stake, fin: npcs.lastFinish && npcs.lastFinish.result, shownEnd: +(player.shown - s0).toFixed(2) };
        R.raceLoss.ok = c2 && !c2.win && c2.payout > 0 && c2.payout < c2.stake && R.raceLoss.fin === 'lose' && Math.abs(R.raceLoss.shownEnd - (c2.payout - c2.stake)) < 0.005;
      } else R.raceLoss = { ok: true, skipped: true };
    }
  }
  // 7. A tournament: the fee's round sets the place; each weight is a round of its own that joins the purse; collected per round.
  {
    const dk = await import('./src/docks.js'); const cfg = (await import('./src/config.js')).CONFIG;
    const size = cfg.CHUNK_SIZE, cx0 = Math.round(boat.pos.x / size), cz0 = Math.round(boat.pos.z / size);
    let dock = null;
    for (let r = 0; r <= 12 && !dock; r++) for (let dz = -r; dz <= r && !dock; dz++) for (let dx = -r; dx <= r && !dock; dx++) { if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue; const l = dk.chunkDocks(cx0 + dx, cz0 + dz); if (l.length) dock = l[0]; }
    boat.placeAt(dock.headX + Math.sin(dock.angle) * 14, dock.headZ + Math.cos(dock.angle) * 14, dock.angle); lake.settle(); step(4);
    tourneys.audio = { play() { return Promise.resolve(); }, set currentTime(v) {}, get currentTime() { return 0; } };
    const spec = tourneys.onMarinaVisit(dock, { tier: 'local', rule: 'any', seconds: 30, golden: false });
    const shown0 = player.shown, plays0 = calls('play').length;
    sdk.__queue.push(3);                                  // the 2× band on the fee: second place (first wants 2.5×)
    const entered = await tourneys.enter();
    const T = tourneys.live;
    const afterEntry = { plays: calls('play').length - plays0, feeStake: calls('play').slice(-1)[0][1], place: T && T.place, purse: T && +T.purse.toFixed(2), shown: +(player.shown - shown0).toFixed(2) };
    // Two weights: one pays nothing, one pays 20× ($20 on a $1 weight) — the purse grows past 2.5× the fee and the place moves up.
    sdk.__queue.push(0, 5);
    await tourneys.dropWeight(); await tourneys.dropWeight();
    const afterWeights = { plays: calls('play').length - plays0, weightStakes: calls('play').slice(-2).map((e) => e[1]), place: T && T.place, purse: T && +T.purse.toFixed(2), weights: T && T.weights };
    for (let i = 0; i < 2000 && tourneys.live; i++) step(1);
    const res = tourneys.lastResult;
    const collected = calls('collect').length, played = calls('play').length;
    R.tourney = { entered, fee: spec.fee, ...afterEntry, afterWeights, res, shownEnd: +(player.shown - shown0).toFixed(2), pendingEnd: +player.pending.toFixed(2), collectedAll: collected === played };
    R.tourney.ok = entered && afterEntry.plays === 1 && afterEntry.feeStake === spec.fee && afterEntry.place === 2 && afterEntry.shown === -spec.fee && afterWeights.plays === 3 && afterWeights.weightStakes.every((s) => s === 1) && afterWeights.place === 1 && afterWeights.purse > afterEntry.purse && res && res.place === 1 && !res.caught && Math.abs(R.tourney.shownEnd - (afterWeights.purse - spec.fee - 2)) < 0.01 && R.tourney.pendingEnd === 0 && R.tourney.collectedAll;
  }
  // 7b. Every stake went as minor units, from the house's list, with the choice; nothing was refused for its amount.
  R.amounts = { bad: calls('badAmount').length, stakes: [...new Set(calls('play').map((e) => e[1]))].sort((a, b) => a - b), choices: [...new Set(calls('play').map((e) => e[5] && e[5].choice))], houseStakes: backend.stakes };
  R.amounts.ok = R.amounts.bad === 0 && R.amounts.stakes.every((v) => [1, 2, 5, 10, 25, 50, 100].includes(v)) && R.amounts.choices.length === 1 && R.amounts.choices[0] === 'shot' && R.amounts.houseStakes.join() === '1,2,5,10,25,50,100';
  // 7c. A stake the house does not take is refused before the SDK: nothing staked.
  {
    const shown0 = player.shown, plays0 = calls('play').length + calls('badAmount').length;
    let threw = null; try { await rtp.shot(3); } catch (e) { threw = String(e.message || e); }
    R.offList = { threw, shownDelta: +(player.shown - shown0).toFixed(2), sdkCalls: calls('play').length + calls('badAmount').length - plays0 };
    R.offList.ok = !!threw && /not a stake the house takes/.test(threw) && R.offList.shownDelta === 0 && R.offList.sdkCalls === 0;
  }
  // 7d. A forced outcome (test host cheats) goes with the next round only.
  {
    backend.cheat = 'TOP_BAND';
    const s1 = await rtp.shot(1); const s2c = backend.cheat;
    const sent = calls('play').slice(-1)[0][5];
    R.cheat = { multiple: +s1.multiple.toFixed(2), sent: sent && sent.cheat, after: s2c };
    R.cheat.ok = R.cheat.sent === 'TOP_BAND' && s1.multiple > 19 && s2c === null;
  }
  // 7e. In demo mode the house's float is not the player's money: no balance is read.
  {
    const m = backend.mode; backend.mode = 'demo';
    const v = await backend.balance(); backend.mode = m;
    R.demo = { balance: v, real: await backend.balance(), ok: v === null && Math.abs((await backend.balance()) - sdk.__balance()) < 0.005 };
  }
  // 7f. Ragency is told every round's win, in minor units, exactly what was paid, after the play and before the collect.
  {
    const L = sdk.__log, bad = [];
    let checked = 0;
    for (let i = 0; i < L.length; i++) {
      const e = L[i]; if (e[0] !== 'play') continue;
      const id = e[2], paid = Math.round(e[4] * 100);
      const ri = L.findIndex((x, j) => j > i && x[0] === 'report' && x[1] === id);
      const ci = L.findIndex((x, j) => j > i && (x[0] === 'collect' || x[0] === 'collectFail') && x[1] === id);
      const odd = L.findIndex((x, j) => j > i && x[0] === 'report' && x[1] === undefined);   // the unknown shape has no roundId to report under
      if (ri < 0 && odd >= 0 && ci < 0) continue;
      checked++;
      if (ri < 0 || L[ri][2] !== paid || (ci >= 0 && ri > ci)) bad.push({ id, paid, reported: ri >= 0 ? L[ri][2] : null, order: [ri, ci] });
    }
    R.ragency = { checked, bad, reports: L.filter((x) => x[0] === 'report').length };
    R.ragency.ok = checked >= 10 && bad.length === 0;
  }
  // 8. The ledger and the mirror agree with the platform.
  R.books = { spent: +rtp.spent.toFixed(2), earned: +rtp.earned.toFixed(2), net: +rtp.netRound().toFixed(2), mirror: +player.balance.toFixed(2), platform: sdk.__balance(), rounds: backend.rounds, plays: calls('play').length, collects: calls('collect').length };
  R.books.ok = Math.abs(R.books.mirror - R.books.platform) < 0.02 && R.books.plays === R.books.collects && R.books.rounds === R.books.plays && Math.abs(R.books.net - (R.books.earned - R.books.spent)) < 0.005;
  R.ok = [R.open, R.cast, R.nothing, R.down, R.reason, R.collect, R.shape, R.twoRods, R.race, R.raceLoss, R.tourney, R.amounts, R.offList, R.cheat, R.demo, R.ragency, R.books].every((x) => x && x.ok);
  return R;
});
R.pre = pre; R.pageErrors = errors;
console.log(JSON.stringify(R, null, 1));
console.log(R.ok && pre.calls === 0 && !pre.ready && errors.length === 0 ? 'PASS' : 'FAIL');
await b.close(); server.close();
