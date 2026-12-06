// Player state: cash, and the boat you own and sail.
//
// IMPORTANT (RTP): a landed catch is paid straight into the balance the
// moment it comes over the rail. There is no hold, no storage and no trip
// ashore between winning a bet and being paid for it, so the realised RTP is
// exactly the paytable's and nothing a player does with a catch afterwards
// can change what a bet was worth.

import { DEFAULT_BOAT, resolveBoat } from './boats.js';
import { SKINS } from './skins.js';
import { CONFIG } from './config.js';

const KEY = 'bnt-save-v1';

/**
 * Accept either a current skin key ("cuddy:cherry-red") or a pre-skin save's
 * bare hull id ("cuddy"), which is granted that hull's standard skin.
 */
function migrateKey(id) {
  if (typeof id !== 'string' || !id) return null;
  const [hullId, skinId] = id.includes(':') ? id.split(':') : [id, null];
  const list = SKINS[hullId];
  if (!list) return null;                       // hull is gone entirely
  if (skinId && list.some((s) => s.id === skinId)) return id;
  // The hull still exists but that paint does not (a pre-skin save, or a
  // retired palette). Keep the boat and put it in the hull's default livery
  // rather than repossessing something the player paid for.
  return `${hullId}:${list[0].id}`;
}

export class Player {
  constructor() {
    this.balance = CONFIG.START_BALANCE;
    this.pending = 0;              // prizes banked but not yet shown (a purse paid at the finish)
    this.boatId = DEFAULT_BOAT;
    this.owned = [DEFAULT_BOAT];
    this.autoReel = false;
    this.load();
  }

  get boat() { return resolveBoat(this.boatId); }

  /** The wallet as the player sees it: what is banked, less what is still to be revealed. */
  get shown() { return this.balance - this.pending; }

  /** A held-back prize is shown now. */
  reveal(amount) { this.pending = Math.max(0, this.pending - amount); }

  has(id) { return this.owned.includes(id); }

  // There is no way to pay a catch straight into the wallet: every prize
  // arrives through the betting engine (rtp.js), from a round at the house.

  /** Buy a skin by its key ("cuddy:cherry-red") — out of the wallet shown, never a purse held back. */
  buy(key) {
    const b = resolveBoat(key);
    if (!b || b.key !== key || this.has(key) || this.shown < b.price) return false;
    this.balance -= b.price;
    this.owned.push(key);
    this.save();
    return true;
  }

  equip(id) {
    if (!this.has(id)) return false;
    this.boatId = id;
    this.save();
    return true;
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        balance: Math.round(this.balance * 100) / 100,
        boatId: this.boatId,
        owned: this.owned,
        autoReel: this.autoReel,
      }));
    } catch { /* private mode / quota — play on without persistence */ }
  }

  load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch { return; }
    if (!raw) {
      // Migrate the old balance-only save from before boats existed.
      // Guard the null case: Number(null) is 0, which would silently wipe
      // the starting balance on a fresh install.
      try {
        const legacy = localStorage.getItem('bnt-balance');
        if (legacy !== null && legacy !== '') {
          const old = Number(legacy);
          if (Number.isFinite(old)) this.balance = old;
        }
      } catch { /* ignore */ }
      return;
    }
    try {
      const s = JSON.parse(raw);
      if (Number.isFinite(s.balance)) this.balance = s.balance;
      if (Array.isArray(s.owned) && s.owned.length) {
        this.owned = s.owned.map(migrateKey).filter(Boolean);
        if (!this.owned.includes(DEFAULT_BOAT)) this.owned.unshift(DEFAULT_BOAT);
        this.owned = [...new Set(this.owned)];
      }
      const boatKey = migrateKey(s.boatId);
      if (boatKey && this.owned.includes(boatKey)) this.boatId = boatKey;
      if (typeof s.autoReel === 'boolean') this.autoReel = s.autoReel;
      // A save from before auto-cashout may still carry a `hold` array. Those
      // fish were won but never cashed, so pay them out now at face value —
      // exactly what pulling up to a market would have done. Dropping them
      // instead would destroy value the player had already staked for.
      if (Array.isArray(s.hold)) {
        for (const f of s.hold) if (Number.isFinite(f?.value)) this.balance += f.value;
      }
    } catch { /* corrupt save — start fresh rather than crash */ }
  }

  /** Reset progress. */
  resetAll() {
    this.balance = CONFIG.START_BALANCE;
    this.boatId = DEFAULT_BOAT;
    this.owned = [DEFAULT_BOAT];
    this.save();
  }
}
