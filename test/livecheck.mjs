// Against the REAL Rollerz demo server (needs network to test.rollerz.dev):
// the game is loaded with the real SDK, Set Sail opens the house, and a few
// rounds are played and collected for real, with the real Ragency checker
// on the page. Prints the rounds and PASS when every one was played, paid
// and reported to Ragency without a complaint.
import { createRequire } from 'node:module';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), PORT = 8370;
const require = createRequire(path.join(ROOT, 'package.json'));
const { chromium } = require('playwright-core');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise((r) => server.listen(PORT, r));
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
const page = await (await b.newContext({ viewport: { width: 800, height: 600 } })).newPage();
const house = [], ragencyErrors = [];
page.on('console', (m) => {
  const t = m.text();
  if (t.includes('[house]')) house.push(t.slice(0, 300));
  if (t.includes('[Ragency]') && (m.type() === 'error' || m.type() === 'warning')) ragencyErrors.push(t.slice(0, 300));
});
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://localhost:${PORT}/index.html`);
await page.waitForFunction(() => window.BNT && window.BNT.boat.spec, null, { timeout: 60000 });
await page.click('#play-btn');
await page.waitForFunction(() => window.BNT.backend && window.BNT.backend.ready, null, { timeout: 30000 }).catch(() => {});
const R = await page.evaluate(async () => {
  const { backend, rtp, player } = window.BNT;
  const R = { kind: backend.kind, ready: backend.ready, mode: backend.mode, stakes: backend.stakes, balance: await backend.balance(), ragency: window.ragency && window.ragency.version, rounds: [], errors: [] };
  const play = async (stake, cheat) => {
    if (cheat) backend.cheat = cheat;
    try { const s = await rtp.shot(stake); R.rounds.push({ stake, cheat, roundId: s.roundId, multiple: +s.multiple.toFixed(4), win: s.win, collected: !backend.uncollected.includes(s.roundId) }); }
    catch (e) { R.errors.push(`${stake}: ${e.message}`); }
  };
  const w0 = player.balance;
  await play(1); await play(2); await play(5, 'NO_WIN'); await play(1, 'TOP_BAND'); await play(10);
  R.walletDelta = +(player.balance - w0).toFixed(2);
  R.expected = +R.rounds.reduce((a, r) => a + r.win - r.stake, 0).toFixed(2);
  return R;
});
await page.waitForTimeout(500);
R.house = house; R.ragencyErrors = ragencyErrors; R.pageErrors = errors;
console.log(JSON.stringify(R, null, 1));
const ok = R.kind === 'rollerz' && R.ready && R.errors.length === 0 && R.rounds.length === 5 && R.rounds.every((r) => r.roundId && r.collected)
  && R.rounds[2].win === 0 && R.rounds[3].multiple > 1 && Math.abs(R.walletDelta - R.expected) < 0.005 && (R.mode !== 'demo' || R.balance === null)
  && !!R.ragency && ragencyErrors.length === 0;
console.log(ok ? 'PASS' : 'FAIL');
await b.close(); server.close();
