// The house: where every wager's math actually runs. The game never draws
// an outcome itself in play — each stake goes to the Rollerz backend as one
// "Single Shot" round (sdk.play(stake)), and the multiple that comes back,
// times the stake, is the total prize the game then delivers as a fish, a
// purse, a placing. Nothing on this side can change what a round pays.
//
// Two backends share one interface, { ready, init(), play(stake) }:
//
//   RollerzBackend — the real one, over window.RollerzSDK (the platform's
//     script, loaded by index.html). init() runs sdk.init with the Single
//     Shot engine and opens the game; play(stake) plays one round, collects
//     it at once (the win is the player's the moment it is drawn; nothing
//     the game shows afterwards can lose it), and returns what it paid.
//     Rounds are played one at a time, in the order they were asked for.
//
//   LocalBackend — the game's own paytable (config.js), for development
//     and the test harness only: it is used when there is no SDK on the
//     page AND the page is served from localhost (or asked for with
//     ?math=local). Anywhere else, with no SDK, nothing can be staked.
//
// A play() result: { roundId, stake, multiple, win, band, bandPayout,
// ladder }. `win` is the total prize in money (the SDK's totalWinAmount,
// or stake × multiple when it is absent); `ladder` the preset's bands,
// when the round told them.

import { CONFIG } from './config.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '']);

/** Round money to the cent, as the house counts it. */
export const cents = (v) => Math.round(v * 100) / 100;

export class RollerzBackend {
  constructor(sdk) {
    this.sdk = sdk;
    this.kind = 'rollerz';
    this.ready = false;
    this.ladder = null;
    this.rounds = 0;
    this._queue = Promise.resolve();
  }

  /** Initialise the SDK with the Single Shot engine and open the game. Once. */
  async init() {
    if (this.ready) return;
    if (!this._init) {
      this._init = (async () => {
        const sdk = this.sdk;
        const engines = sdk.Engines || {};
        await sdk.init({ engineId: engines.SINGLE_SHOT ?? 'single-shot' });
        await sdk.openGame();
        this.ready = true;
      })().catch((e) => { this._init = null; throw e; });
    }
    return this._init;
  }

  /** The platform's balance, when the SDK gives one; null when it does not. */
  async balance() {
    try {
      const s = this.sdk;
      const v = typeof s.getBalance === 'function' ? await s.getBalance() : typeof s.balance === 'number' ? s.balance : null;
      return typeof v === 'number' && Number.isFinite(v) ? v : (v && typeof v.amount === 'number' ? v.amount : null);
    } catch { return null; }
  }

  /** One round for `stake`, collected at once. Rounds run one after another. */
  play(stake) {
    const run = () => this._play(stake);
    const p = this._queue.then(run, run);
    this._queue = p.catch(() => {});
    return p;
  }

  async _play(stake) {
    if (!this.ready) throw new Error('the house is not open');
    const amount = cents(stake);
    if (!(amount > 0)) throw new Error('nothing staked');
    const r = await this.sdk.play(amount);
    const d = (r && r.data) || {};
    const multiple = Number(d.multiple ?? d.payout ?? 0);
    if (!Number.isFinite(multiple) || multiple < 0) throw new Error('the house answered with no multiple');
    const win = r.totalWinAmount != null && Number.isFinite(Number(r.totalWinAmount)) ? cents(Number(r.totalWinAmount)) : cents(amount * multiple);
    const ladder = ladderOf(d.params);
    if (ladder) this.ladder = ladder;
    // Collected now: the prize is banked before anything is shown.
    if (r.roundId != null && typeof this.sdk.collect === 'function') {
      try { await this.sdk.collect(r.roundId); }
      catch (e) { await this.sdk.collect(r.roundId); }   // once more; a second failure is the caller's
    }
    this.rounds++;
    return { roundId: r.roundId, stake: amount, multiple, win, band: d.band, bandPayout: d.payout, ladder: this.ladder, raw: r };
  }
}

/** The ladder of multiples in a round's preset params, whatever it is called there. */
function ladderOf(params) {
  if (!params || typeof params !== 'object') return null;
  for (const k of ['payouts', 'ladder', 'bands', 'multiples']) {
    const v = params[k];
    if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'number')) return v.slice();
    if (Array.isArray(v) && v.length && v.every((x) => x && typeof x.payout === 'number')) return v.map((x) => x.payout);
  }
  for (const v of Object.values(params)) if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'number')) return v.slice();
  return null;
}

/**
 * The game's own paytable, for development and tests. Each round draws a
 * band by its probability and a multiple inside it, exactly as the game
 * did before the house: E[multiple] = CONFIG.RTP.
 */
export class LocalBackend {
  constructor(rng = Math.random) {
    this.rng = rng;
    this.kind = 'local';
    this.ready = false;
    this.ladder = CONFIG.PAYTABLE.map((b) => cents((b.lo + b.hi) / 2));
    this.rounds = 0;
    this.latencyMs = 0;            // tests may ask for a delay, as the real thing has
    this.failNext = 0;             // ... or for the next rounds to fail
  }
  async init() { this.ready = true; }
  async balance() { return null; }
  async play(stake) {
    if (!this.ready) throw new Error('the house is not open');
    const amount = cents(stake);
    if (!(amount > 0)) throw new Error('nothing staked');
    if (this.latencyMs) await new Promise((r) => setTimeout(r, this.latencyMs));
    if (this.failNext > 0) { this.failNext--; throw new Error('the house did not answer'); }
    const r = this.rng();
    let acc = 0, band = CONFIG.PAYTABLE.length - 1;
    for (let i = 0; i < CONFIG.PAYTABLE.length; i++) { acc += CONFIG.PAYTABLE[i].p; if (r <= acc) { band = i; break; } }
    const b = CONFIG.PAYTABLE[band];
    const multiple = b.lo + this.rng() * (b.hi - b.lo);
    this.rounds++;
    return { roundId: `local-${this.rounds}`, stake: amount, multiple, win: cents(amount * multiple), band, bandPayout: this.ladder[band], ladder: this.ladder, raw: null };
  }
}

/**
 * The backend for this page: the Rollerz SDK when its script is on the
 * page; the local paytable only on localhost or when asked for by
 * ?math=local; otherwise none, and nothing can be staked.
 */
export function chooseBackend({ sdk = globalThis.RollerzSDK, location = globalThis.location } = {}) {
  if (sdk && typeof sdk.play === 'function') return new RollerzBackend(sdk);
  const host = location ? location.hostname : '';
  const asked = location && /[?&]math=local\b/.test(location.search || '');
  if (asked || LOCAL_HOSTS.has(host)) return new LocalBackend();
  return null;
}
