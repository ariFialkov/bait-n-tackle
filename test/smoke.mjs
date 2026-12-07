// Localhost smoke: with no SDK on the page the game runs on its own paytable
// (LocalBackend), and every money flow still goes through one round per
// stake — casts, the trawl, pots, the tender, a race, a tournament — with the
// wallet shown never counting a purse held back for a finish, and nothing
// staked when the house does not answer. A second page, not on localhost,
// must have no house at all and refuse every stake.
//
//   node test/smoke.mjs
import { createRequire } from 'node:module';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const require = createRequire('/home/user/bait-n-tackle/package.json');
const { chromium } = require('playwright-core');
const ROOT = '/home/user/bait-n-tackle', PORT = 8361;
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise((r) => server.listen(PORT, r));
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 800, height: 600 } });
await ctx.route('**/sdk.global.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: '/* no sdk here */' }));

const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://localhost:${PORT}/index.html`);
await page.waitForFunction(() => window.BNT && window.BNT.boat.spec, null, { timeout: 30000 });
await page.click('#play-btn'); await page.waitForTimeout(1500);

const R = await page.evaluate(async () => {
  const { boat, lake, rig, fishing, crew, tender, npcs, player, hud, rtp, docks, ambientFish, backend, tourneys } = window.BNT;
  rig.update = () => {}; fishing.endAll();
  const R = {};
  let t = 0;
  const step = (n) => { for (let i = 0; i < n; i++) { t += 0.05; boat.update(0.05, { x: 0, z: 0 }, t); tender.update(0.05, t, { x: 0, z: 0 }, boat, false); docks.update(0.05, [boat]); npcs.update(0.05, t, [boat], true); tourneys.update(0.05, t, boat); lake.update(t, boat.pos.x, boat.pos.z, 0.05, [boat]); ambientFish.update(t, 0.05); fishing.update(0.05, t); crew.update(0.05, t, false); } };
  const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
  const waitReady = async () => { for (let i = 0; i < 80 && npcs.boats.some((f) => !f.ready); i++) await tick(300); };
  const near = (a, b, eps = 0.011) => Math.abs(a - b) < eps;
  // The start is open water the game chose; the trawl drives off it, so later bets go back there first.
  const home = { x: boat.pos.x, z: boat.pos.z, h: boat.heading };
  const goHome = (dx = 0, dz = 0) => { boat.placeAt(home.x + dx, home.z + dz, home.h); lake.settle(); step(2); };
  // The books must always agree: mirror == start + earned − spent, and shown == mirror − pending.
  const START = player.balance;
  const books = () => near(player.balance, START + rtp.earned - rtp.spent) && near(player.shown, player.balance - player.pending);

  R.open = { kind: backend.kind, ready: backend.ready, balance: player.balance, canPlay: rtp.canPlay() };
  R.open.ok = backend.kind === 'local' && backend.ready && rtp.canPlay() && player.balance > 0;

  // 1. Casts: each a round on the lure's cost, the fish worth what it paid.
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
    const shown0 = player.shown, rounds0 = backend.rounds, cost = fishing.lure.cost;
    let caught = 0, value = 0, exact = 0;
    for (let k = 0; k < 6; k++) { const l = await cast(); if (l && l.catch) { caught++; value += l.catch.value; if (near(l.catch.value, l.catch.shot.win)) exact++; } l && l.end(); }
    R.casts = { caught, exact, rounds: backend.rounds - rounds0, shownDelta: +(player.shown - shown0).toFixed(2), expected: +(value - caught * cost).toFixed(2), books: books() };
    R.casts.ok = caught === 6 && exact === 6 && R.casts.rounds === 6 && near(R.casts.shownDelta, R.casts.expected) && R.casts.books;
  }
  // 2. The house down: the hook slips, nothing staked, nothing lost.
  {
    const shown0 = player.shown, spent0 = rtp.spent, rounds0 = backend.rounds;
    backend.failNext = 1;
    const l = await cast();
    await tick(30);
    R.down = { busy: !!(l && l.busy), catch: !!(l && l.catch), shownDelta: +(player.shown - shown0).toFixed(2), spentDelta: +(rtp.spent - spent0).toFixed(2), rounds: backend.rounds - rounds0, books: books() };
    R.down.ok = !R.down.busy && !R.down.catch && R.down.shownDelta === 0 && R.down.spentDelta === 0 && R.down.books;
    l && l.end();
  }
  // 3. A trawl on a boat with the gear: each time the net runs up its stake, one round on exactly that stake (prepaid), fish worth its win.
  {
    await boat.setBoat('gillnetter', { lite: true });
    fishing.setVessel(boat);
    const shown0 = player.shown, rounds0 = backend.rounds, earned0 = rtp.earned, spent0 = rtp.spent;
    fishing.toggleTrawl();
    const trawling = boat.trawling;
    let hauled = 0; const seen = hud.showTrawlHaul.bind(hud); hud.showTrawlHaul = (c, total) => { hauled++; R.trawlLast = { n: c.length, total: +total.toFixed(2) }; seen(c, total); };
    for (let i = 0; i < 400 && hauled < 1; i++) { boat.placeAt(boat.pos.x + 0.4, boat.pos.z, Math.PI / 2); lake.settle(); step(1); if (i % 20 === 0) await tick(5); }
    await tick(30);
    const firstWin = +(rtp.earned - earned0).toFixed(2), firstHaul = R.trawlLast;
    // Stowing the net hands back whatever it has run up short of a haul, unplayed: nothing paid is lost.
    for (let i = 0; i < 10; i++) { boat.placeAt(boat.pos.x + 0.4, boat.pos.z, Math.PI / 2); lake.settle(); step(1); }
    const runUp = +fishing.trawlCostAcc.toFixed(2);
    fishing.stopTrawl();
    await tick(30);
    hud.showTrawlHaul = seen;
    R.trawl = { trawling, hauled, runUp, rounds: backend.rounds - rounds0, firstWin, firstHaul, win: +(rtp.earned - earned0).toFixed(2), spent: +(rtp.spent - spent0).toFixed(2), shownDelta: +(player.shown - shown0).toFixed(2), books: books() };
    R.trawl.ok = trawling && hauled === 1 && runUp >= 0.01 && R.trawl.rounds === 1 && near(R.trawl.spent, fishing.trawlNet.stake) && firstHaul && near(firstHaul.total, firstWin, 0.05) && near(R.trawl.shownDelta, R.trawl.win - R.trawl.spent) && R.trawl.books;
  }
  // 4. A pot: staked when set, one round when it is pulled; the haul shown is worth what it paid.
  {
    goHome();
    const shown0 = player.shown, rounds0 = backend.rounds, earned0 = rtp.earned;
    const stake = fishing.potGear.stake;
    fishing.dropPot();
    const set = fishing.pots.length === 1;
    const afterDrop = +(player.shown - shown0).toFixed(2);
    step(80);                                             // off the deck, into the water, sunk
    const pot = fishing.pots[0];
    if (pot) { pot.ready = 0; boat.placeAt(pot.x + 1.5, pot.z, 0); lake.settle(); }
    let shown = null; const seen = hud.showPotHaul.bind(hud); hud.showPotHaul = (c, total) => { shown = { n: c.length, total: +total.toFixed(2) }; seen(c, total); };
    for (let i = 0; i < 400 && !shown; i++) { step(1); if (i % 10 === 0) await tick(5); }
    hud.showPotHaul = seen;
    R.pot = { set, stake, afterDrop, shown, rounds: backend.rounds - rounds0, win: +(rtp.earned - earned0).toFixed(2), shownDelta: +(player.shown - shown0).toFixed(2), books: books() };
    R.pot.ok = set && near(afterDrop, -stake) && !!shown && R.pot.rounds === 1 && near(shown.total, R.pot.win, 0.05) && near(R.pot.shownDelta, R.pot.win - stake) && R.pot.books;
  }
  // 5. A race: the stake leaves at once, the purse is held back until the finish, then revealed.
  {
    goHome();
    const f = npcs.spawnEncounter('moored'); await waitReady();
    f.state = 'idle'; f.timer = -1e9; f.endCast(); f.route = null; f.boat.placeAt(boat.pos.x + 9, boat.pos.z, 0);
    // A race wants a named water 150–520 m off with a ≥220 m route: try at home, then a spiral of spots round it.
    let o = null;
    for (let k = 0; k < 16 && !o; k++) {
      o = npcs.buildOffer(f, 'race', { pos: boat.pos });
      if (!o) { const r = 90 * (1 + k / 3), a = k * 2.4; goHome(Math.cos(a) * r, Math.sin(a) * r); f.boat.placeAt(boat.pos.x + 9, boat.pos.z, 0); }
    }
    if (!o) R.race = { ok: false, why: 'no race offered here' };
    else {
      npcs.offer = o;
      const shown0 = player.shown, rounds0 = backend.rounds;
      const ok = await npcs.accept();
      const c = npcs.challenge;
      const mid = { shown: +(player.shown - shown0).toFixed(2), pending: +player.pending.toFixed(2), payout: c && +c.payout.toFixed(2), stake: c && c.stake, books: books() };
      // A pot while the purse is held back: it must not be spendable.
      const canSpendPurse = player.shown < fishing.potGear.stake ? (fishing.dropPot(), fishing.pots.length > 0) : null;
      for (let i = 0; i < 6000 && npcs.challenge; i++) { const g = o.goal; const dx = g.x - boat.pos.x, dz = g.z - boat.pos.z, d = Math.hypot(dx, dz) || 1; boat.placeAt(boat.pos.x + dx / d * 0.6, boat.pos.z + dz / d * 0.6, Math.atan2(-dx, -dz)); step(1); }
      R.race = { accepted: ok, ...mid, canSpendPurse, fin: npcs.lastFinish && npcs.lastFinish.result, rounds: backend.rounds - rounds0, shownEnd: +(player.shown - shown0).toFixed(2), pendingEnd: +player.pending.toFixed(2), books: books() };
      R.race.ok = ok && R.race.rounds === 1 && near(mid.shown, -mid.stake) && near(mid.pending, mid.payout) && mid.books && !canSpendPurse && (R.race.fin === 'win' || R.race.fin === 'lose') && ((R.race.fin === 'win') === (c.payout >= c.stake - 1e-9)) && near(R.race.shownEnd, mid.payout - mid.stake) && R.race.pendingEnd === 0 && R.race.books;
    }
  }
  // 6. A tournament: the fee's round sets the place; weights are rounds of their own; the purse is revealed at the weigh-in.
  {
    const dk = await import('./src/docks.js'); const cfg = (await import('./src/config.js')).CONFIG;
    const size = cfg.CHUNK_SIZE, cx0 = Math.round(boat.pos.x / size), cz0 = Math.round(boat.pos.z / size);
    let dock = null;
    for (let r = 0; r <= 12 && !dock; r++) for (let dz = -r; dz <= r && !dock; dz++) for (let dx = -r; dx <= r && !dock; dx++) { if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue; const l = dk.chunkDocks(cx0 + dx, cz0 + dz); if (l.length) dock = l[0]; }
    boat.placeAt(dock.headX + Math.sin(dock.angle) * 14, dock.headZ + Math.cos(dock.angle) * 14, dock.angle); lake.settle(); step(4);
    tourneys.audio = { play() { return Promise.resolve(); }, set currentTime(v) {}, get currentTime() { return 0; } };
    const spec = tourneys.onMarinaVisit(dock, { tier: 'regional', rule: 'any', seconds: 30, golden: false });
    const shown0 = player.shown, rounds0 = backend.rounds;
    const entered = await tourneys.enter();
    const Tn = tourneys.live;
    const afterEntry = { place: Tn && Tn.place, purse: Tn && +Tn.purse.toFixed(2), shown: +(player.shown - shown0).toFixed(2), pending: +player.pending.toFixed(2), books: books() };
    // A weight while the house is down: nothing staked, the purse unchanged.
    backend.failNext = 1; await tourneys.dropWeight();
    const afterDown = { purse: Tn && +Tn.purse.toFixed(2), weights: Tn && Tn.weights, shown: +(player.shown - shown0).toFixed(2) };
    await tourneys.dropWeight(); await tourneys.dropWeight();
    const afterWeights = { purse: Tn && +Tn.purse.toFixed(2), weights: Tn && Tn.weights, rounds: backend.rounds - rounds0, shown: +(player.shown - shown0).toFixed(2) };
    for (let i = 0; i < 2000 && tourneys.live; i++) step(1);
    const res = tourneys.lastResult;
    R.tourney = { entered, fee: spec.fee, afterEntry, afterDown, afterWeights, res: res && { place: res.place, shown: res.shown, caught: res.caught, payout: +res.payout.toFixed(2) }, shownEnd: +(player.shown - shown0).toFixed(2), pendingEnd: +player.pending.toFixed(2), books: books() };
    const placeOf = (m) => m >= 2.5 - 1e-9 ? 1 : m >= 1 - 1e-9 ? 2 : m >= 0.5 - 1e-9 ? 3 : m > 1e-7 ? 4 : 5;
    R.tourney.ok = entered && afterEntry.books && near(afterEntry.shown, -spec.fee) && near(afterEntry.pending, afterEntry.purse) && afterEntry.place === placeOf(afterEntry.purse / spec.fee)
      && afterDown.purse === afterEntry.purse && afterDown.weights === 0 && near(afterDown.shown, -spec.fee)
      && afterWeights.weights === 2 && afterWeights.rounds === 3 && afterWeights.purse >= afterEntry.purse - 1e-9 && near(afterWeights.shown, -spec.fee - 2)
      && res && near(res.payout, afterWeights.purse) && near(R.tourney.shownEnd, afterWeights.purse - spec.fee - 2) && R.tourney.pendingEnd === 0 && R.tourney.books;
  }
  // 7. The tender fishes on the house too: each fish it lands is a round on its bait.
  {
    const rounds0 = backend.rounds, shown0 = player.shown;
    goHome();                                             // off the marina: the tender wants open water alongside
    if (!player.has('seiner')) player.owned.push('seiner');
    await window.BNT.equipBoat('seiner');
    const launched = tender.launch(boat);
    const bag = tender.bag.map((_, i) => (i === 0 ? 3 : 0));
    tender.sendOut(bag);
    for (let i = 0; i < 300 && tender.catches.length < 1; i++) { tender.autoFish(); await tick(5); }
    await tick(30);
    R.tender = { launched, deployed: tender.deployed, catches: tender.catches.length, spent: tender.spent, rounds: backend.rounds - rounds0, shownDelta: +(player.shown - shown0).toFixed(2), books: books() };
    R.tender.ok = launched && R.tender.catches >= 1 && R.tender.rounds === R.tender.catches && R.tender.books;
    tender.stow();
  }
  R.books = { spent: +rtp.spent.toFixed(2), earned: +rtp.earned.toFixed(2), rounds: backend.rounds, mirror: +player.balance.toFixed(2), pending: player.pending, start: START, ok: books() && player.pending === 0 };
  R.ok = [R.open, R.casts, R.down, R.trawl, R.pot, R.race, R.tourney, R.tender, R.books].every((x) => x && x.ok);
  return R;
});

// 8. Not localhost, no SDK: no house, nothing can be staked, the menu says so.
const page2 = await ctx.newPage();
const errors2 = []; page2.on('pageerror', (e) => errors2.push(e.message));
await page2.route('**/*', (route) => { const u = new URL(route.request().url()); if (u.hostname === 'game.example') { u.hostname = 'localhost'; u.port = String(PORT); u.protocol = 'http:'; return route.continue({ url: u.toString() }); } return route.fallback(); });
await page2.goto(`http://game.example/index.html`).catch(() => {});
let noHouse = { ok: false };
try {
  await page2.waitForFunction(() => window.BNT && window.BNT.boat.spec, null, { timeout: 30000 });
  await page2.click('#play-btn'); await page2.waitForTimeout(800);
  noHouse = await page2.evaluate(async () => {
    const { backend, rtp, fishing, player, hud, tourneys } = window.BNT;
    const shown0 = player.shown;
    const hints = []; const h = hud.hint.bind(hud); hud.hint = (m, ms) => { hints.push(String(m)); h(m, ms); };
    fishing.cast({ x: 1, z: 0, power: 0.5 }, false);
    const line = fishing.lines.find((l) => l.busy);
    fishing.toggleTrawl(); fishing.dropPot();
    return { backend: backend === null, canPlay: rtp.canPlay(), cast: !!line, trawling: window.BNT.boat.trawling, pots: fishing.pots.length, shownDelta: player.shown - shown0, hint: hints.find((m) => /house/i.test(m)) || null, playing: document.body.classList.contains('playing') || null };
  });
  noHouse.ok = noHouse.backend && !noHouse.canPlay && !noHouse.cast && !noHouse.trawling && noHouse.pots === 0 && noHouse.shownDelta === 0 && !!noHouse.hint;
} catch (e) { noHouse.why = String(e.message).slice(0, 200); }
R.noHouse = noHouse;
R.pageErrors = errors; R.pageErrors2 = errors2;
console.log(JSON.stringify(R, null, 1));
console.log(R.ok && noHouse.ok && errors.length === 0 && errors2.length === 0 ? 'PASS' : 'FAIL');
await b.close(); server.close();
