// The betting engine. Every wager is an ISOLATED bet, and every bet is one
// round at the house (backend.js): the stake goes to Rollerz as a Single
// Shot play, and the multiple it pays, times the stake, is the total prize
// the game delivers for that bet alone. The engine never draws an outcome
// in play; it turns the house's prize into what the player sees — a fish
// worth exactly that, a race won or lost, a placing — and keeps the
// running spent/earned ledger for the round P/L display. The ledger never
// influences an outcome, and neither does player position or skill.
//
// The fish is chosen to *fit* the prize, not the other way about: species
// are weighted by how close their inherent value is to the prize, then the
// size roll makes the displayed catch worth exactly the prize.

import { CONFIG } from './config.js';
import { speciesInTiers } from './fishdata.js';
import { clamp } from './noise.js';
import { cents } from './backend.js';

// The fishing tournaments' prestige tiers: the entry fee and the field. The
// fee is one of the house's stakes in that range; the
// purse is whatever the house pays on the entry fee's round; the place is
// read off the multiple (PLACE_STEPS below).
export const TOURNEY_TIERS = {
  local:    { name: 'Local open',          fee: [10, 25],   field: 5 },
  regional: { name: 'Regional classic',    fee: [25, 50],   field: 6 },
  major:    { name: 'Major',               fee: [50, 100],  field: 7 },
  iconic:   { name: 'Iconic invitational', fee: [100, 100], field: 8 },
};
// A multiple of the stake, and the place it stands for, best first: a
// tournament's four paid places and the long haul's three.
export const TOURNEY_STEPS = [2.5, 1, 0.5, 0.000001];   // 1st, 2nd, 3rd, 4th (the cash spot); below: no place
export const LONG_STEPS = [2, 1, 0.000001];              // 1st, 2nd, 3rd; nothing: 4th

/** The place a multiple earns, by a ladder of steps: 1 for the first step met, … , steps.length + 1 for none. */
export function placeFor(multiple, steps) {
  for (let i = 0; i < steps.length; i++) if (multiple >= steps[i] - 1e-9) return i + 1;
  return steps.length + 1;
}

export class RTPEngine {
  constructor(backend = null, player = null) {
    this.backend = backend;
    this.player = player;
    this.reset();
  }

  reset() {
    this.spent = 0;
    this.earned = 0;
  }

  wager(amount) { this.spent += amount; }
  book(amount) { this.earned += amount; }
  netRound() { return this.earned - this.spent; }

  /** Is there a house to stake with? */
  canPlay() { return !!(this.backend && this.backend.ready); }

  /** Why the last stake was refused, for a hint: "The house did not answer (reason)". */
  refusal() {
    const why = this.backend && this.backend.lastError;
    return why ? `The house did not answer (${String(why).slice(0, 120)})` : 'The house did not answer';
  }

  /**
   * One round for `stake` at the house: the stake leaves the wallet (unless
   * `prepaid`, when it already has), the round is played and collected,
   * the prize is banked. With `reveal` false the prize is banked but held
   * back from the wallet shown until the caller reveals it — a purse paid
   * at the finish, not the start. Returns the round: { multiple, win, … }.
   * Throws when the house does not answer; then nothing has moved.
   */
  async shot(stake, { prepaid = false, reveal = true } = {}) {
    if (!this.canPlay()) throw new Error('no house');
    const amount = cents(stake);
    const p = this.player;
    if (p && !prepaid) { p.balance -= amount; p.save(); }
    this.wager(amount);
    let s;
    try { s = await this.backend.play(amount); }
    catch (e) {
      // Not played: the stake comes back.
      this.spent -= amount;
      if (p && !prepaid) { p.balance += amount; p.save(); }
      throw e;
    }
    this.book(s.win);
    if (p) { p.balance += s.win; if (!reveal) p.pending += s.win; p.save(); }
    return s;
  }

  /**
   * Weighted pick of a species whose inherent value sits near `value`, from
   * the pool of the water it is caught in ('fresh' | 'salt' | 'both'). The
   * water only decides which fish is shown for a value already drawn.
   */
  pickSpecies(value, minTier, maxTier, rng = Math.random, water = 'fresh') {
    const pool = speciesInTiers(minTier, maxTier, water);
    let totalW = 0;
    const weights = pool.map((s) => {
      const rel = Math.abs(Math.log((s.value + 0.01) / Math.max(value, 0.02)));
      const w = 1 / (0.1 + rel * rel * 4);
      totalW += w;
      return w;
    });
    let pick = rng() * totalW;
    for (let i = 0; i < pool.length; i++) {
      pick -= weights[i];
      if (pick <= 0) return pool[i];
    }
    return pool[pool.length - 1];
  }

  /**
   * Build the catch for a prize that has already been paid.
   * Returns { species, sizeMult, kg, value } with value === prize (rounded).
   * A prize of nothing is a tiddler worth nothing.
   */
  describeCatch(prize, minTier, maxTier, rng = Math.random, water = 'fresh') {
    const value = Math.max(0, cents(prize));
    const species = this.pickSpecies(value, minTier, maxTier, rng, water);
    const sizeMult = clamp(value / species.value, 0.5, 1.6);
    const kg = Math.max(0.005, species.kg * sizeMult * sizeMult);
    return { species, sizeMult, kg, value };
  }

  /** A cast's bet: one round, and the fish that is worth what it paid. */
  async resolveBet(stake, minTier, maxTier, rng = Math.random, water = 'fresh', opts = {}) {
    const s = await this.shot(stake, opts);
    const c = this.describeCatch(s.win, minTier, maxTier, rng, water);
    c.shot = s;
    return c;
  }

  /** A haul's bet (a net, a pot): one round; the prize is split over the fish shown. */
  async haul(stake, opts = {}) {
    const s = await this.shot(stake, opts);
    return s.win;
  }

  /**
   * A side bet against another boat — a race, a run through the rocks, a
   * fishing match. One round on the stake: the bet is WON when the round
   * pays at least the stake (a multiple of one or more), and the purse is
   * whatever it paid; below that it is lost, and whatever it paid short of
   * the stake comes back as the bookie's consolation. The purse is held
   * from the wallet shown until the finish. Returns { win, payout, multiple }.
   */
  async sideBet(stake) {
    const s = await this.shot(stake, { reveal: false });
    return { win: s.multiple >= 1 - 1e-9, payout: s.win, multiple: s.multiple, shot: s };
  }

  /**
   * A four-boat race, placed by the round's multiple: two times the stake
   * and more is first, the stake back and more second, anything at all
   * third, nothing fourth. The purse is what the round paid, held back
   * until the finish. Returns { place (1..4), payout, multiple }.
   */
  async placeBet(stake) {
    const s = await this.shot(stake, { reveal: false });
    return { place: placeFor(s.multiple, LONG_STEPS), payout: s.win, multiple: s.multiple, shot: s };
  }

  /**
   * A fishing tournament entry: one round on the fee, placed by its
   * multiple — two and a half times the fee and more is first, the fee
   * back and more second, half of it third, anything at all the cash spot
   * for fourth, nothing no place. The purse is what the round paid, held
   * back until the weigh-in. Returns { place (1..4, or 5 for none), payout }.
   */
  async tournamentBet(fee) {
    const s = await this.shot(fee, { reveal: false });
    return { place: placeFor(s.multiple, TOURNEY_STEPS), payout: s.win, multiple: s.multiple, shot: s };
  }
}
