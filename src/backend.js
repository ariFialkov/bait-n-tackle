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

/** What an error says, for a hint and the console. */
export const errorText = (e) => {
  if (e == null) return 'no reason given';
  if (typeof e === 'string') return e;
  const m = e.message || e.error || e.code || e.reason;
  return typeof m === 'string' && m ? m : (() => { try { return JSON.stringify(e).slice(0, 200); } catch { return String(e); } })();
};

const num = (v) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : null; };

export class RollerzBackend {
  constructor(sdk) {
    this.sdk = sdk;
    this.kind = 'rollerz';
    this.ready = false;
    this.ladder = null;
    this.rounds = 0;
    this.lastError = null;         // what the SDK last said when something failed
    this.uncollected = [];         // rounds played whose collect has not gone through yet
    this.onWarning = null;         // (text) => void: something the player should hear about
    this._queue = Promise.resolve();
  }

  warn(text, ...detail) {
    console.warn('[house]', text, ...detail);
    if (this.onWarning) this.onWarning(text);
  }

  /** Initialise the SDK with the Single Shot engine and open the game. Once. */
  async init() {
    if (this.ready) return;
    if (!this._init) {
      this._init = (async () => {
        const sdk = this.sdk;
        const engines = sdk.Engines || {};
        const engineId = engines.SINGLE_SHOT ?? 'single-shot';
        console.info('[house] init', { engineId });
        const r = await sdk.init({ engineId });
        if (r !== undefined) console.info('[house] init answered', r);
        if (typeof sdk.openGame === 'function') {
          const g = await sdk.openGame();
          if (g !== undefined) console.info('[house] openGame answered', g);
        }
        this.ready = true;
      })().catch((e) => { this._init = null; this.lastError = errorText(e); console.error('[house] init failed', e); throw e; });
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
  play(stake) { return this._enqueue(() => this._play(stake)); }

  /** Everything that talks to the SDK runs through one queue, in order. */
  _enqueue(run) {
    const p = this._queue.then(run, run);
    this._queue = p.catch(() => {});
    return p;
  }

  async _play(stake) {
    if (!this.ready) throw new Error('the house is not open');
    const amount = cents(stake);
    if (!(amount > 0)) throw new Error('nothing staked');
    await this.collectPending();
    // The one call that can refuse the stake. Anything that fails before
    // this resolves means nothing was staked; anything after it means the
    // round IS played and the stake IS spent, whatever else goes wrong.
    let r;
    try { r = await this.sdk.play(amount); }
    catch (e) {
      this.lastError = errorText(e);
      console.error('[house] play refused', { amount }, e);
      throw e;
    }
    this.rounds++;
    const d = (r && (r.data || r.result || r.round)) || {};
    const roundId = r && (r.roundId ?? r.round_id ?? r.id ?? (r.round && r.round.id));
    const total = r && num(r.totalWinAmount ?? r.totalWin ?? r.winAmount ?? r.win);
    let multiple = num(d.multiple ?? d.payout);
    if (multiple == null && total != null) multiple = amount > 0 ? total / amount : 0;
    let win;
    if (multiple == null) {
      // Played, but in a shape the game does not know: it cannot be
      // un-played, so it counts as no win, and everyone hears about it.
      console.error('[house] round in an unknown shape', r);
      this.warn('The house answered in a shape the game does not know — counted as no win (see the console)');
      multiple = 0; win = 0;
    } else {
      if (multiple < 0) multiple = 0;
      win = total != null ? cents(total) : cents(amount * multiple);
    }
    const ladder = ladderOf(d.params);
    if (ladder) this.ladder = ladder;
    console.info('[house] round', { roundId, stake: amount, multiple, win, band: d.band });
    // Collected now: the prize is banked before anything is shown. A
    // collect that fails is tried again before the next round and on a
    // timer; it never un-plays the round.
    await this.collect(roundId);
    return { roundId, stake: amount, multiple, win, band: d.band, bandPayout: d.payout, ladder: this.ladder, raw: r };
  }

  async collect(roundId) {
    if (roundId == null || typeof this.sdk.collect !== 'function') return;
    try { await this.sdk.collect(roundId); }
    catch (e) {
      this.lastError = errorText(e);
      console.error('[house] collect failed', { roundId }, e);
      if (!this.uncollected.includes(roundId)) this.uncollected.push(roundId);
      if (!this._retry) this._retry = setTimeout(() => { this._retry = null; this._enqueue(() => this.collectPending()); }, 5000);
    }
  }

  async collectPending() {
    const list = this.uncollected.splice(0);
    for (const id of list) await this.collect(id);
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
    this.lastError = null;
    this.uncollected = [];
    this.onWarning = null;
  }
  async init() { this.ready = true; }
  async balance() { return null; }
  async play(stake) {
    if (!this.ready) throw new Error('the house is not open');
    const amount = cents(stake);
    if (!(amount > 0)) throw new Error('nothing staked');
    if (this.latencyMs) await new Promise((r) => setTimeout(r, this.latencyMs));
    if (this.failNext > 0) { this.failNext--; this.lastError = 'the house did not answer'; throw new Error(this.lastError); }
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
