// The house: where every wager's math actually runs. The game never draws
// an outcome itself in play — each stake goes to the Rollerz backend as one
// "Single Shot" round, and the multiple that comes back, times the stake,
// is the total prize the game then delivers as a fish, a purse, a placing.
// Nothing on this side can change what a round pays.
//
// Two backends share one interface, { ready, stakes, init(), play(stake),
// balance() }:
//
//   RollerzBackend — the real one, over window.RollerzSDK (the platform's
//     script, loaded by index.html). What the SDK actually does (read from
//     test.rollerz.dev/sdk/sdk.global.js and checked against the demo):
//       sdk.init({ engineId: sdk.Engines.SINGLE_SHOT })
//       sdk.openGame() -> session { mode ('demo'…), balance, currency
//         { denomination: 100, … }, choices [{ choice: 'shot',
//         playAmounts: [100, 200, 500, …] }], defaultChoice, presets
//         { name: { payouts: [...] } }, preset }
//       sdk.play(amount, { choice, cheat? }) — amount in MINOR units (cents)
//         and only one of the choice's playAmounts; anything else is
//         refused before it reaches the server. Resolves { roundId,
//         balance, playAmount, totalWinAmount (minor units), nextAction:
//         ['collect'], data: { multiple, band, payout, params: { payouts } } }
//       sdk.collect(roundId) -> { balance, result } — ends the round
//       ragency.reportResult({ roundId, winAmount }) — the platform's
//         checker (ragency.global.js, after the SDK): the win shown, in
//         minor units, reported after play and before collect
//       sdk.getPlayer() -> { balance, currency } ; sdk.getCheats() ->
//         { cheats: { shot: ['NO_WIN', 'TOP_BAND', 'BAND_0', …] } }
//     So every stake the game makes is one of the house's amounts
//     (`stakes`, in dollars): the prices are snapped to them (snapStake).
//     play(stake) plays one round, collects it at once (the win is the
//     player's the moment it is drawn), and returns what it paid. Rounds
//     are played one at a time, in the order they were asked for.
//
//   LocalBackend — the game's own paytable (config.js), for development
//     and the test harness only: it is used when there is no SDK on the
//     page AND the page is served from localhost (or asked for with
//     ?math=local). Anywhere else, with no SDK, nothing can be staked. It
//     takes the same stakes the demo does.
//
// A play() result: { roundId, stake, multiple, win, band, bandPayout,
// ladder }, all money in dollars. `win` is the total prize (the round's
// totalWinAmount); `ladder` the preset's payouts.

import { CONFIG } from './config.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '']);

/** Round money to the cent, as the house counts it. */
export const cents = (v) => Math.round(v * 100) / 100;

/** What an error says, for a hint and the console. */
export const errorText = (e) => {
  if (e == null) return 'no reason given';
  if (typeof e === 'string') return e;
  const m = e.message || e.error || e.code || e.reason;
  const text = typeof m === 'string' && m ? m : (() => { try { return JSON.stringify(e).slice(0, 200); } catch { return String(e); } })();
  // The SDK's RollerzApiError carries a code (LAUNCH_CREDENTIAL_MISSING,
  // BRIDGE_READY_TIMEOUT, …) and an HTTP status: both say where to look.
  const tags = [typeof e.code === 'string' && e.code !== text ? e.code : null, typeof e.status === 'number' ? `HTTP ${e.status}` : null].filter(Boolean);
  return tags.length ? `${text} [${tags.join(', ')}]` : text;
};

/** The amounts the house takes, in dollars: the demo's Single Shot list. Updated from the session when the game opens. */
export const DEFAULT_STAKES = [1, 2, 5, 10, 25, 50, 100];
let houseStakes = DEFAULT_STAKES.slice();
/** The stakes the house takes now, lowest first. */
export const stakeSteps = () => houseStakes.slice();
function setStakes(list) {
  const v = [...new Set(list.map(cents).filter((x) => x > 0))].sort((a, b) => a - b);
  if (v.length) houseStakes = v;
}

/**
 * A price made a stake the house takes: the largest step at or under
 * `amount` (never above `max`, e.g. the wallet), or the smallest step when
 * `amount` is under all of them. 0 when even that is above `max`.
 */
export function snapStake(amount, { max = Infinity, steps = houseStakes } = {}) {
  const fits = steps.filter((s) => s <= max + 1e-9);
  if (!fits.length) return 0;
  const under = fits.filter((s) => s <= amount + 1e-9);
  return under.length ? under[under.length - 1] : fits[0];
}

/** Is `amount` (dollars) a stake the house takes? */
export const isStake = (amount) => houseStakes.some((s) => Math.abs(s - amount) < 1e-9);

const num = (v) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : null; };

export class RollerzBackend {
  constructor(sdk) {
    this.sdk = sdk;
    this.kind = 'rollerz';
    this.ready = false;
    this.ladder = null;
    this.session = null;           // what openGame answered
    this.denom = 100;              // minor units to the dollar
    this.choice = undefined;       // the Single Shot choice ('shot')
    this.mode = null;              // 'demo' on the test host
    this.cheat = null;             // test host only: force the next round (NO_WIN, TOP_BAND, BAND_n)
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
        await sdk.init({ engineId });
        const g = this.session = await sdk.openGame();
        this.applySession(g);
        console.info('[house] open', { mode: this.mode, choice: this.choice, stakes: stakeSteps(), preset: g && g.preset });
        this.ready = true;
      })().catch((e) => { this._init = null; this.lastError = errorText(e); console.error('[house] init failed', e); throw e; });
    }
    return this._init;
  }

  /** Read the choice, the stakes and the ladder off openGame's session. */
  applySession(g) {
    if (!g || typeof g !== 'object') return;
    this.mode = g.mode ?? null;
    const d = num(g.currency && g.currency.denomination);
    if (d && d > 0) this.denom = d;
    const choices = Array.isArray(g.choices) ? g.choices : [];
    const c = choices.find((x) => x.choice === g.defaultChoice) || choices.find((x) => x.choice === 'shot') || choices[0];
    if (c) {
      this.choice = c.choice;
      if (Array.isArray(c.playAmounts)) setStakes(c.playAmounts.map((a) => a / this.denom));
    }
    const preset = g.presets && g.presets[g.preset ?? g.defaultPreset];
    const ladder = preset && ladderOf(preset);
    if (ladder) this.ladder = ladder;
  }

  /** The stakes the house takes, in dollars. */
  get stakes() { return stakeSteps(); }

  /**
   * The player's balance at the house, in dollars — null in demo mode,
   * where the house plays from a pretend float that is not the player's
   * money (the wallet then keeps its own, locally saved, balance).
   */
  async balance() {
    if (this.mode === 'demo' || typeof this.sdk.getPlayer !== 'function') return null;
    try {
      const p = await this.sdk.getPlayer();
      const v = num(p && p.balance);
      return v == null ? null : cents(v / this.denom);
    } catch (e) { console.warn('[house] balance unavailable', e); return null; }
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
    if (!isStake(amount)) {
      this.lastError = `$${amount} is not a stake the house takes ($${stakeSteps().join(', $')})`;
      throw new Error(this.lastError);
    }
    await this.collectPending();
    // The one call that can refuse the stake. Anything that fails before
    // this resolves means nothing was staked; anything after it means the
    // round IS played and the stake IS spent, whatever else goes wrong.
    const units = Math.round(amount * this.denom);
    const opts = {};
    if (this.choice !== undefined) opts.choice = this.choice;
    if (this.cheat) { opts.cheat = this.cheat; this.cheat = null; }
    let r;
    try { r = await this.sdk.play(units, opts); }
    catch (e) {
      this.lastError = errorText(e);
      console.error('[house] play refused', { amount, units, ...opts }, e);
      throw e;
    }
    this.rounds++;
    const d = (r && r.data) || {};
    const roundId = r && (r.roundId ?? r.id);   // the SDK says roundId; an unknown shape is still collected if it can be
    const total = r ? num(r.totalWinAmount) : null;
    let multiple = num(d.multiple);
    if (multiple == null && total != null) multiple = total / units;
    let win;
    if (multiple == null) {
      // Played, but in a shape the game does not know: it cannot be
      // un-played, so it counts as no win, and everyone hears about it.
      console.error('[house] round in an unknown shape', r);
      this.warn('The house answered in a shape the game does not know — counted as no win (see the console)');
      multiple = 0; win = 0;
    } else {
      if (multiple < 0) multiple = 0;
      // The money is the house's own figure; the multiple is what it said.
      win = total != null ? cents(total / this.denom) : cents(amount * multiple);
    }
    const ladder = ladderOf(d.params);
    if (ladder) this.ladder = ladder;
    console.info('[house] round', { roundId, stake: amount, multiple, win, band: d.band });
    // Ragency (the platform's checker) is told the win the game will show,
    // before the round is collected: the game shows exactly what was paid,
    // so that is the house's own figure, in minor units.
    this.reportToRagency(roundId, total != null ? Math.round(total) : Math.round(win * this.denom));
    // Collected now: the prize is banked before anything is shown. A
    // collect that fails is tried again before the next round and on a
    // timer; it never un-plays the round.
    const next = r && r.nextAction;
    if (!Array.isArray(next) || next.includes('collect') || next.includes('cashout')) await this.collect(roundId);
    return { roundId, stake: amount, multiple, win, band: d.band, bandPayout: num(d.payout), ladder: this.ladder, raw: r };
  }

  /** Ragency's reportResult, when Ragency is on the page; never lets it get in the way of a round. */
  reportToRagency(roundId, winAmount) {
    const rg = globalThis.ragency;
    if (!rg || typeof rg.reportResult !== 'function' || typeof roundId !== 'string' || !roundId) return;
    try {
      const r = rg.reportResult({ roundId, winAmount });
      if (r && r.ok === false) console.warn('[house] ragency did not match', { roundId, winAmount }, r);
    } catch (e) { console.warn('[house] ragency report failed', e); }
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
  get stakes() { return stakeSteps(); }
  async balance() { return null; }
  async play(stake) {
    if (!this.ready) throw new Error('the house is not open');
    const amount = cents(stake);
    if (!(amount > 0)) throw new Error('nothing staked');
    if (!isStake(amount)) { this.lastError = `$${amount} is not a stake the house takes ($${stakeSteps().join(', $')})`; throw new Error(this.lastError); }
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
