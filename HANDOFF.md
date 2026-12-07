# Handoff: finish the Rollerz SDK integration

Read this first, then the README's **The house** section, then
`src/backend.js` and `src/rtp.js`.

## The one open problem

On the Rollerz test host every cast ends with the hint "The house did not
answer … nothing staked". Since the player got past Set Sail, `sdk.init`
and `sdk.openGame` succeeded; the failure is in `sdk.play`, `sdk.collect`,
or the shape of what `play` resolves with. The game's own code was written
from the user's pasted notes, never from the SDK itself, because the
previous session's environment could not reach `test.rollerz.dev`.

This session runs on the `bait-n-tackle` environment, which allows
`test.rollerz.dev` and `rollerz.dev`. So:

1. Fetch `https://test.rollerz.dev/sdk/sdk.global.js` and read the real
   API: the global's name, `init` options, `openGame`, the exact `play`
   signature (bare number vs `{ amount, choice: 'shot', … }`), the result
   shape (round id, total win, `data.{band,payout,multiple,params}`),
   `collect` rules, any balance API, how test outcomes are forced, and
   the error messages.
2. Read the docs with the `rollerz-sdk` skill (`.claude/skills/rollerz-sdk/SKILL.md`;
   the docs token is in `~/.rollerz/docs-token` — if it is missing, run
   `npx @rollerz/sdk install --token <token from the user>`). Keep the token
   out of every file and commit.
3. Fix `src/backend.js` (`RollerzBackend.init/_play/collect/balance`) to
   match, update the mock in `test/rollerzcheck.mjs` to the real shape,
   and rerun both suites.

## What the user wants

Everything working for real against the Rollerz **demo/test** server —
every wager (cast, trawl haul, pot, tender bait, race, rock run, fishing
match, long haul, tournament entry, each $1 weight) is one Single Shot
round, and the prize is multiple × stake. The only thing the demo cannot
do is give the player's account balance; in that case the wallet starts
from the locally saved balance (already handled: `backend.balance()` may
return null). Currency: ignore, or assume USD.

## Standing rules (from the user)

- It is a gambling game: no outcome may depend on skill or purchases;
  every wager is an isolated bet; the staging on the water only matches a
  result the house already paid.
- Work only on branch `claude/bait-tackle-fishing-game-fdbo6e`; never push
  elsewhere; no pull requests unless asked.
- Bump `CACHE` in `sw.js` on every change; keep the README current; no
  stray `*.png` in the repo root; no model identifiers in anything pushed.
- Before committing run `npm install` once, then
  `node test/rollerzcheck.mjs` and `node test/smoke.mjs` (headless
  Chromium at `/opt/pw-browsers/chromium`); both must print PASS.
- Rollerz uploads: `./build.sh --models-as data --sdk test` (hosts refuse
  `.glb`; `--sdk production` for the live host).

## Where things are

- `src/backend.js` — the house: `RollerzBackend` (SDK), `LocalBackend`
  (dev paytable, localhost only), `chooseBackend`.
- `src/rtp.js` — betting engine: `shot()`, `resolveBet`, `haul`,
  `sideBet`, `placeBet`, `tournamentBet`, `TOURNEY_STEPS`, `LONG_STEPS`.
- `src/player.js` — `balance`, `pending` (purse held back), `shown`.
- Callers: `src/fishing.js` (`setHook`, `resolveTrawlCatch`,
  `resolvePot`), `src/tender.js` (`autoFish`), `src/npc.js` (`accept`,
  `finish`), `src/tournament.js` (`enter`, `dropWeight`, `finish`),
  `src/main.js` (Set Sail → `backend.init()`, balance sync, `onWarning`).
- Console logging under `[house]`; hints carry `backend.lastError`.

## Known assumptions to verify against the SDK

collect timing (now: immediately after play, retried on failure); balance
API (`getBalance()` / `balance`); preset ladder field in
`result.data.params`; minimum stake step (trawl stakes are fractional
dollars rounded to cents); forcing test outcomes NO_WIN / TOP_BAND /
BAND_n (not wired); whether `play` needs `choice: 'shot'`.

Delete this file once the integration is verified on the test host.
