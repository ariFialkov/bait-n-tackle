# Bait N’ Tackle 🎣

A casual 3D betting game for desktop and mobile, built as an installable PWA.
Pilot a little fishing boat across an infinite, procedurally generated
country of named lakes, rivers, coves, lagoons, marshes, mangroves, falls and
rapids that runs out, to the east, into the open sea — trawl the shallows for
steady low-stakes hauls, park in a glowing cove and cast an expensive lure
for a trophy fish, or cross the coast for the sea's own sixty species.

No build step: plain ES modules + a vendored Three.js.

## Run it

Any static file server works:

```bash
npm start            # serves on http://localhost:8080
# or: python3 -m http.server 8080
```

Open it on a phone and “Add to Home Screen” to install; the service worker
caches everything for offline play.

## Build it

There is no bundler or compile step — the game is plain ES modules with
Three.js vendored in. `./build.sh` just assembles a clean, uploadable
`dist/` folder (runtime files only, no `node_modules`, no git, no docs):

```bash
./build.sh                 # dist/ with the manifest as manifest.json
./build.sh --no-manifest   # dist/ with no manifest at all
./build.sh --zip           # also writes bait-n-tackle.zip
./build.sh --models-as data   # the .glb models shipped as .data (see below)
./build.sh --sdk production   # point the Rollerz SDK tag at rollerz.dev (default: test.rollerz.dev)
```

A Rollerz upload is `./build.sh --models-as data --sdk test` while
playtesting and `--sdk production` for the real thing; see
[The house](#the-house) for what the SDK does.

Some hosts (Rollerz, for one) accept only the file types of a "static
WebGL build" and refuse `.glb`. The models are plain GLB bytes and the
loader reads the bytes, not the name, so `--models-as EXT` ships them
under whatever extension the host allows and tells the game once (the
`MODEL_EXT` constant in `config.js`). Try `data` first (a Unity build's
own binary extension); if that is refused too, `js` or `json` will be on
any such list. The weigh-in clip is carried inside `src/weighin-audio.js`
as a data URL, fetched only when it is first needed, and with
`--models-as` the SVG icon is dropped for its PNGs, so the build holds
nothing but `.html`, `.css`, `.js`, `.json`, `.png` and the models.

The manifest is emitted as `manifest.json` rather than
`manifest.webmanifest` because many static hosts reject the `.webmanifest`
extension; both filenames are equally valid to browsers. Upload the
*contents* of `dist/` so that `index.html` lands at your site root.

Hosting requirements: static files over HTTPS, `.js` served as
`text/javascript` (ES modules are rejected under the wrong MIME type), and
no path rewriting — every reference in the build is relative, so it works
from a subdirectory as-is.

## The house

The game draws **no outcome of its own**. Every wager — a cast, a stretch
of trawl, a pot, a bait the tender lands, a side bet, a tournament entry, a
weight in a fish — is **one round at the Rollerz backend**, played through
the platform's SDK in its *Single Shot* format: the stake goes in,
`sdk.play(amount, { choice: 'shot' })`, and the multiple that comes back, times the stake, is
the **total prize** the game then delivers for that bet alone. The code
that does this is [`src/backend.js`](src/backend.js) (the house) and
[`src/rtp.js`](src/rtp.js) (the betting engine that turns a prize into a
fish, a purse, a placing):

- `index.html` loads the platform's script
  (`https://test.rollerz.dev/sdk/sdk.global.js`; `./build.sh --sdk
  production` points a build at `rollerz.dev`). When the player presses
  **Set Sail** the game runs `sdk.init({ engineId: sdk.Engines.SINGLE_SHOT })`
  and `sdk.openGame()` once. Nothing is asked of the house before that
  press. If it cannot open, the menu stays up and **the reason is shown
  under Set Sail**, with the SDK's error code when it gives one (e.g.
  `BRIDGE_READY_TIMEOUT`, `LAUNCH_CREDENTIAL_MISSING`, `HTTP 401`).
- **Money at the SDK is in minor units** (cents: the session's
  `currency.denomination`, 100), and **a stake must be one of the
  session's `playAmounts`** — on the demo server 100, 200, 500, 1000,
  2500, 5000, 10000, i.e. **$1, $2, $5, $10, $25, $50, $100**. The SDK
  refuses any other amount before it reaches the server ("That amount
  isn't available …"). So every price in the game is one of those steps:
  lures $1 → $100, pots $2 / $10 / $50, a trawl haul $1 / $5 / $25 / $100
  by net, side bets $10 / $25 / $50 / $100, tournament fees $10 → $100,
  weights $1. `backend.stakes` holds the list read from `openGame`, and
  `snapStake` fits a price to it; a stake off the list is refused before
  the SDK with "$3 is not a stake the house takes". Currency is shown as
  dollars (the demo reports EUR; it is ignored).
- Each stake is `sdk.play(dollars × 100, { choice })`, then
  `sdk.collect(roundId)` at once (the round answers `nextAction:
  ['collect']`): the win is the player's the moment it is drawn, and
  nothing the game shows afterwards — the reel, the net, the race, the
  weigh-in — can lose it. Rounds are played one after another, in the
  order they were asked for, never two in flight. The round answers
  `{ roundId, balance, playAmount, totalWinAmount, nextAction, data:
  { multiple, band, payout, params: { payouts } } }`; the prize is
  `totalWinAmount ÷ 100`, and the preset's ladder is `params.payouts`.
- **Ragency.** `index.html` also loads Rollerz's checker,
  `ragency.global.js`, right after the SDK (`./build.sh --sdk production`
  swaps both to `rollerz.dev`). It plugs into the SDK and checks that
  the win the game shows is the win the house paid: after each `play`
  and before its `collect` the game calls `ragency.reportResult({
  roundId, winAmount })` with the round's `totalWinAmount` (minor units),
  which is exactly what the fish, haul or purse is worth. A round left
  unreported or reported wrong is logged to the platform as such, and
  shown in the console under `[Ragency]`.
- **Launching on a real platform.** The production SDK takes the launch
  credential only from the game page's own URL: the platform must open
  `index.html?key=…&operator=…&wallet=…` (and `signature=…` when Rollerz
  issues one). Without them the server answers `LAUNCH_CREDENTIAL_MISSING`
  (HTTP 400), shown under Set Sail.
- **Balance.** Off the demo, the wallet is taken from `sdk.getPlayer()`
  (`balance` in minor units). The demo (`session.mode === 'demo'`) plays
  from a pretend float that is not the player's account, so there the
  wallet starts from the locally saved balance (`backend.balance()` is
  null).
- **Forcing outcomes on the test host.** `sdk.getCheats()` lists
  `NO_WIN`, `TOP_BAND`, `BAND_0` … per choice. Set
  `BNT.backend.cheat = 'TOP_BAND'` in the console and the next round is
  played with it (once).
- **How a prize becomes the game.** A cast's fish is worth exactly the
  prize (a round that pays nothing is a tiddler worth nothing); a haul's
  fish split it; a race, a run or a fishing match is **won when the round
  pays at least the stake** and the purse is what it paid, lost otherwise
  with whatever it paid short of the stake handed back as the bookie's
  consolation; the long haul's place is read off the multiple (2× and
  more first, the stake back second, anything third, nothing fourth); a
  tournament's place likewise (2.5× first, 1× second, 0.5× third, anything
  the cash spot), and each $1 weight is a round whose win joins the purse,
  moving the place up when the purse crosses a step. The staging on the
  water is built to end at the result the house already paid.
- **A purse is held back from the wallet shown** until its finish
  (`player.pending`): the stake leaves at once, the win is banked at once,
  and the HUD reveals it at the line or the scales. Nothing can be spent
  out of a held-back purse.
- **If the house refuses the stake** (`play` rejects), nothing is staked:
  the hook slips, the haul's or the pot's stake comes back, the bait goes
  back in the bag, the offer or the entry card comes back up, and the
  player is told *with the SDK's own reason* in the hint. Once `play` has
  resolved the round **is** played and is never un-played: a `collect`
  that fails is retried before the next round and on a timer, and a result
  in a shape the game does not recognise counts as no win with a warning
  on screen. Every init, round, and failure is logged to the browser
  console under `[house]`, which is the first place to look when a stake
  is refused.
- The game's own paytable (`CONFIG.PAYTABLE`) is **development math only**:
  it runs when there is no SDK on the page *and* the page is served from
  localhost (or asked for with `?math=local`). Anywhere else without the
  SDK there is no house, and nothing can be staked.

`node test/livecheck.mjs` plays real rounds against the demo server with
the real Ragency on the page (needs network to `test.rollerz.dev`). The
protocol is checked by `node test/rollerzcheck.mjs` (a mock SDK in
the real SDK's shape, as read from `sdk.global.js` and the demo server,
under the real game) and the money flows by
`node test/smoke.mjs` (the local paytable, and a page off localhost that
must have no house). Both need `npm install` for the headless browser.

## How to play

|            | Desktop                                | Mobile                       |
| ---------- | -------------------------------------- | ---------------------------- |
| Drive      | `WASD` / arrow keys                    | static joystick, bottom-left |
| Cast       | click + drag in any direction          | swipe in any direction       |
| Reel       | drag again (1-2 pulls for a long cast) | swipe again                  |
| Hook       | drag while the bobber dunks (❗)        | swipe while the bobber dunks |
| Auto reel  | reel button, right edge                | reel button, right edge      |
| Trawl      | click the net on the boat’s stern      | tap the net                  |
| Drop a pot | 🦀 button, right edge → Drop pot       | same                         |
| Pick gear  | 🎣 / 🕸️ / 🦀 buttons, right edge        | same                         |

With more than one rod, a swipe resolves by urgency: set the hook on a
biting line, else keep cranking a hooked one, else cast from whichever
**free rod is nearest where the cast will land**, else reel the line you
swiped toward.

Casts fly in the direction you swipe; swipe length and speed set the
distance, and you can cast at any speed — there is nothing to be gained by
stopping first. The reel is a flywheel: a swipe spins it up hard and it runs
down slowly, so a full-length cast comes back in a couple of cranks. **Once the hook sets the fish is yours** — you can watch it fighting
under the surface as you crank it in, and it breaks the water alongside before
you swing it aboard. Stop reeling and it just tires and works its own way in,
slowly; it can never be lost.

Don't fancy working the rods? **Auto reel** sets the hook and cranks for you
the moment a rod goes down, and brings back a lure nothing is interested in.
It changes how many bets you place, never what one pays.

### The two bets

- **Trawling** costs per meter with the net down and scoops up whatever you
  drive over. Four nets set the stakes — the $0.06/m Skiff Net hauls in
  every $1 it runs up, the Gill Net ($0.30/m) every $5, the Seine Net
  ($1.50/m) every $25, the $6/m Deep Trawl every $100 — and each net's
  rating caps the biggest tier it can land.
  Legend-tier fish never end up in a net. The net itself (`net.js`) is a
  cloth-physics funnel sized to the hull, towed on two warps and held open
  at the mouth as otter boards would — free cloth otherwise, so it lags,
  sways and swings wide through a turn. It is drawn as a square rope mesh,
  every rope between two knots a thin lit cylinder in off-white manila with
  a twisted-strand texture (the headline, selvedges and warps heavier), with
  cork floats along the headline. Each
  haul's fish leap and fall back through the surface over the cod end, at
  the same larger-than-life scale as a hooked fish on the line, for exactly
  as long as the haul notice is up, then fade out with it — the fish the
  bet already produced, shown after the fact.
- **Casting** is the high-stakes bet. Pick one of 8 lures
  ($1 Garden Worm, $2 Spinner, $5 Spoon, $10 Jig, $25 Crankbait, $50 Live
  Shad, $100 Big Swimbait or Trophy Rig — the Trophy Rig the only lure
  for the Legend tier) and swipe. Pricier lures target
  proportionally bigger prize fish, and casting is the only way to land
  the four-figure Legend-tier sturgeon.

Watch for **rough water** — the rippling rings near coves, deltas and passage
mouths mark fish activity. Casting there gets faster bites and a better
chance of a fish showing up at all, but never a bigger payout.

### The economy

Every bet is **isolated** ([`src/rtp.js`](src/rtp.js)): when it resolves it
is one round at [the house](#the-house), and the multiple that round pays,
applied to that bet's stake alone, is the whole prize. No outcome depends
on your history, your position, or your skill:

- **Casting** — the bet is placed the instant the hook sets, and settles right
  there: stake charged, payout drawn, winnings banked. An empty cast still
  costs nothing. Hotspots raise the *catch chance* (80% → 95%) and bite
  speed, but never what a catch pays.

  Settling at the hook is what makes it safe to *show* you the fish while you
  reel. If a hooked fish could still be lost, seeing a small one would be an
  invitation to drop it for free and keep only the winners — cherry-picking
  your way past the paytable. So the hook is the point of no return, and the
  reel is presentation.
- **Trawling** — the net's running cost is taken from the wallet as it
  tows; each time it has run up the net's stake, the net comes in as one
  round on exactly that stake. What it has run up short of a full haul
  when it is stowed goes back in the wallet, unplayed. Location never
  affects trawl results.
- **Pots** — the stake is paid when a pot is dropped and the bet resolves
  when it is collected, against that stake alone. Three pots set the stake
  ($2 Crab Pot on fish scraps, $10 Lobster Trap on a whole herring, $50
  Deep Cage on a mackerel); the bait, like a net's rating, only widens which
  species can be in the cage when it comes up — the bigger bait brings up
  bigger fish because the bigger stake is paying for them, never the other
  way round. A pot already out keeps the bet it went in with.

Every win is **banked the moment the round is collected**, before the fish
comes over the rail. There is no hold to fill, nothing to haul ashore and
no step between winning a bet and being paid for it, so the realised return
is exactly the house's.

The fish is chosen to fit the prize (species weighted by how close their
inherent value is, size roll makes the catch worth exactly the prize), not
the other way around. The development paytable in
[`src/config.js`](src/config.js) returns 0.940 over a million draws; what
the live game returns is the Rollerz preset's business, not the game's.

### The country

The map is infinite and the same every time — it is all generated from
one seed, so a place is where it was and a name is what it was, however
far out you go — but you start **somewhere new every time** you open it: a random reach of fresh water with
sea room (`terrain.js findStart`). Everything in it is deterministic, so a
place is where you left it and a name is what it was.

The world is tiled into big cells with wandering borders, each one a named
body of water of one **biome** (`regions.js`), chosen by a slow temperature
field — the cold country runs to pines, coves and falls, the warm to lagoons
and mangroves:

| Biome | The water | The country | What grows and lies there |
| --- | --- | --- | --- |
| Lake | deep, clear blue, sometimes a *Lac du …* | broad basins | pines, rocks |
| River / Waterway | winding carved channels | land between them | pines, reeds, logs |
| Cove | rocky, jagged, dark | steep shingle shores | boulders, driftwood, pines |
| Lagoon | shallow, turquoise, a soft floor | white sand, sinuous sandbars | palms, reeds |
| Marsh | murky green-brown flats | mud, low and wide, grey drizzle | reeds, cattails, lily pads, logs, sticks |
| Mangroves | warm green shallows, hazy | mud | mangroves on prop roots |
| Falls | cold, clear | mountains, snow above the line | waterfalls, snow pines, boulders |
| Rapids | a strait, running hard | narrow rock channels | boulders funnelling the stream, white water tearing off them |
| Beaver creek | still, brown-green | low country | beaver dams and lodges, lily pads, sticks |
| Pond | flat calm | small and sheltered | lily pads, cattails |
| Delta | silty, braided, brackish | sand flats | reeds, driftwood |
| Bay | rough, salt | headlands opening to the sea | sea stacks, driftwood |
| Open sea | deep blue swell, whitecaps | none: a jagged coastline and then nothing | sea stacks off the coast |

The height of the ground is one seeded noise shaped by whichever regions a
point lies between (`terrain.js`) — a lake sits lower and deeper, a river is
land cut by channels, a marsh is pressed into flats, falls country climbs —
blended over seventy metres at every border so nothing has a seam. Each
region then **builds its features** into the ground and caches them per
cell: a waterfall raises a cliff with a sheer face behind its lip, cuts the
stream's gully across the top of it and digs a plunge pool at its foot (a
hotspot, as it happens) — the water pours off in two curved sheets, one
behind the other, ropes of white racing down glassy blue, into a boil of
foam and spray, framed by boulders along the lip and at the foot, fed by a
river of flowing water laid down the gully above; a falls region has
several, and a cove the odd one. A beaver dam is two dense, messy
bundles of logs and sticks reaching in from each bank — a half-built
bridge of timber, three times in four with a gap between the wings a boat
can take, and once in four finished right across and blocking the creek
(which is which re-rolls every twenty minutes, each dam on its own clock),
with a stick lodge in the water off one end — creeks carry several, rivers
and ponds the odd one. Rapids are a strait, the channel narrowed, boulders along both edges
funnelling the stream and plenty more standing in it (never two mid-stream
rocks so close a hull cannot pass between them), each with a boat's wake of
white water tearing off it downstream (see *Wake*, below), rushing. The coast gets sea stacks standing out of the
swell. The props (`props.js`) are instanced per chunk from lists decided
once per chunk (`scatter.js`), and the **solid** ones — rocks, boulders,
logs, driftwood, mangrove trunks — are obstacles the hull physics respects
(`nav.js`): a boat stops at a log as it stops at a bank. The **soft** ones
— reeds, cattails, lily pads — bend out of a passing hull's way on a spring
and swing back once it has gone.

**Moving water** (`currents.js`). Down the core of every carved channel —
the middle of a river or a creek, the braids of a delta, the deepest line
of the trench through a lake — a current runs, seaward more or less (a slow
potential wanders the way), and where warm water meets cold an **eddy** runs
along the contour through deep water: long winding flows that follow the
country and can carry a hull for kilometres, with still water either side
of them. Through a rapid the whole strait runs, at six metres a second. Where a
channel turns across the seaward potential the stream slackens through
the turn rather than snapping round.
A hull in a current is carried — the helm can turn out of it, and can
fight it, but it is work — and the flow is drawn as streaks riding the
surface, so it can be seen before it is felt. A mother ship with nobody at
her helm holds station, so she is where you left her when the tender comes
back. It moves the boat; it never touches a bet.

The one water plane is re-coloured **per vertex** from the regions under it
whenever it steps, with its own chop, murk and depth: a lagoon is turquoise,
a marsh is brown and half opaque, and where the water is rough the swell
rolls in and **breaks white on its crests** and on every shore, hardest on
the coast. The open sea's swell is two trains of waves crossing, with
peaked crests and long troughs, the surface pulled toward each crest so
the faces steepen, and the faces lit toward the sun and shaded away from
it, with chop heaped between the swells, so the sea has height rather than
a rippling colour; the hull rides the same two trains. The glitter runs in
long thin lines along the wave trains, and the crests tear into streaks of
foam along the wind. Sky, fog, the colour and strength of the sun, and what is falling
(rain over the marshes, snow in falls country) are the regions' too
(`climate.js`), eased toward as you cross from one to the next.

**Sunset.** Five minutes in every twenty, by the wall clock (minutes 15
to 19 of each third of the hour), the light goes down: the sky and the haze
turn pink and orange, the sun drops low and orange and the shadows run
long, the ambient light warms, and the water takes the sky's colour at a
grazing angle with the sun's glitter down its faces. It eases in and out
over half a minute, rolls round on its own with no switch and no HUD, and
is the same for everyone at the same moment.

**Icons.** Every button, chip and gear row wears a stroke icon from one
family (`icons.js`): a 26-unit box, round-capped strokes, no fill, drawn
like the auto reel glyph — sail, book, net, rod, pot, gear, anchor, sonar,
the lures, nets and pots, the landmark kinds. The one emoji kept is the
bold red exclamation mark of a bite, which nothing drawn can beat. Taking a boat at a marina shows a
spinner by the close button while the hull loads and is built, and the
close button waits until the boat is alongside.

**The minimap.** A small round map in the top-left corner: the country
round the boat at five metres a pixel, north up, water shaded by depth and
salt, the shore, the land rising to snow, the marinas as dots, the names
of the waters at their sites, and the boat an arrow in the middle. It is painted from the same terrain the world is
built from, a tile a frame as new ground comes into range, and keeps what
it has painted (`minimap.js`).

**The sea.** To the east the whole freshwater system runs out into the
ocean: across a band of deltas and bays the water turns brackish, and beyond
a single jagged coastline it is salt, deep, and goes on for ever. Fresh water
gives the river's 60 species; salt gives the **sea's own 60** — anchovy to
whale shark, with octopus, squid, lobster, crab, flatfish, sunfish, sharks,
tuna and billfish among them (`fishdata.js`, and their bodies in
`fishmodels.js`); brackish water gives both. Which pool a catch is shown from
is decided by the water it is caught in; the payout it is drawn to fit is
not — the water changes the fish, never the money. The Fishopedia lists all
120 and filters by water.

**Names.** Every region is named, and the names belong to places rather
than cells: the country is divided into **basins**, neighbourhoods three
cells across on a jittered lattice, and every water in a basin shares its
word — Juniper Lake, Juniper Falls, Juniper Creek, Juniper Bay — with the
kind of water telling them apart. Two waters of one kind in one basin are
ranked apart (Upper Juniper Lake, Lower Juniper Lake, Little …), so no two
waters in a basin share a name, and neighbouring basins never share a word.
The odd cold-country name comes out in French (Lac Juniper, Petit Étang
Rowan, Chutes Rowan). The whole country is generated from one fixed seed,
so every place has the same name and the same shape on every load, wherever
you happen to start. The name fades in, centred and out of the
way, as you come well onto it, with the kind of water under it. Landmarks
worth a name get one on a pin, the way a maps app marks them — Mount X,
X Hill, X Beach, X Rock or Island, X Point, X Dam, X Falls, mostly with the
basin's word (Mount Juniper stands over Juniper Lake), and the like-named
landmarks of a basin ranked apart the same way (Juniper Falls, Upper
Juniper Falls; Mount Juniper, Juniper Peak) — an HTML pill
like the rest of the HUD, held over its point in the world by projecting
it every frame, fading in as the landmark comes into view and out again as
it leaves (`labels.js`).

### Other fishermen, and the side bets

A handful of **NPC boats** live round the player (`npc.js`): real hulls
from the fleet in their paint, driven by the same physics as the player's
own boat — the same wake, heel and trim, rods and casts, smoke — with a
name over the wheelhouse (Big Earl, Grandma Lou, Two-Hook Tony …). They
cruise between spots along routes planned round the land (A* over a grid
of the navigable water, pulled straight where it can be), stop to fish —
cast, wait, hook something, fight it in — and call in at the marinas.
They are **solid**: a hull runs into one as it runs into the tender, the
shove shared by size, and they steer clear of the player.

They come as **encounters**, not a standing crowd: every minute and a
half or two (sooner if the player has been alone a while) one is put on
the water where the player will come across it — crossing their path from
one side to the other a boat-length or two off the beam, moored ahead of
them fishing, bound for a marina near them, or three of them circling on
open water waiting for a fourth — and goes on living after that,
wandering, fishing and calling at marinas, until it is left far behind.
Up to six are alive at once. Two in five are **just out on the water**
and never call across. Hulls follow the water: small and common ones
mostly (skiffs, speedboats, cuddies), the working boats now and then, a
paddleboat or steamboat rarely and almost never in a creek; the circling
three are sturdy, fast mid-sized boats. A boat's cost scales with its
distance: near the player it runs in full; further off it is stepped a
few times a second without its wake and smoke and throws no shadow; its
feelers over the water ahead are cast a few times a second rather than
every frame.

Passing one that is not the idle kind, it may **call across** with a side
bet — what it proposes goes with its hull: the nimble boats race and run
the rocks, the working boats fish — and a card comes up with fourteen
seconds to answer:

* **Race** — first boat to a named water two to five hundred metres off
  (at least two hundred and twenty by water, so the lead has room to
  change hands). A chip on the HUD points at the goal with the distance.
* **Run the rocks** — through three or four gates to a named water, in
  order, then home. The route has to thread a real rapid: it is only
  offered where it runs through rapids with eight boulders and more
  within ten metres of it, and the gates are put where the rock is
  thickest. The chip points at the next gate ("Gate 2 of 4 · 85 m").
* **Fishing match** — most of a named species by weight on the rod in
  ninety seconds. For those ninety seconds the rods play **a separate
  game**: casts cost nothing and pay nothing, the water round the boat
  is stocked with the species (most of the fish in view become it, and
  most bites are it), anything else is tossed back at the rail, and only
  the named species counts, by weight. Nothing caught in a match touches
  the wallet or the RTP ledger; the side bet itself was settled when it
  was accepted.
* **The long haul** — three boats found circling and waiting for a
  fourth, and a race of four **paid by place**: first home takes 2½×
  the stake, second has the stake back, third half of it, last nothing.
  The finish is a far named water that connects to here: the water
  round the player is flood-filled first (a 6 m grid laid on the world,
  sliced over frames, its own path back remembered), a water three or
  four basins off is taken by preference, then two, and never the open
  sea while there is anything else; a kilometre by water at least where
  the water runs that far, and no more than three and a half where there
  is a choice. The route is the fill's own path, pulled straight, behind
  a short link from the circle. The card names the finish and the
  distance by water; the chip points at it; and the live panel shows a
  **leaderboard of all four boats** in order, each with its progress bar
  (the player's lit), and the **next water on the way** with the metres
  to it ("2nd of 4 · next Birch River 340 m", then "finish Wolf Pond
  120 m"). The long haul is only proposed where the water runs six
  hundred metres and more; a small lake gets an ordinary boat instead.
  The finish is a spot a hull can lie at (deep, with a boat length of
  water round it), never in a rapid or at a falls — and always in
  **fresh water**: the sea and the brackish water along the coast are
  dear for the scout to cross and no finish at all, and a route that
  would still run more than a quarter of its length through them is
  passed over, so a long haul is a run through the river systems, not a
  straight shot down the coast.

The stake is ten, twenty-five, fifty or a hundred dollars (the house's
steps), by the kind of bet: a race is ten or twenty-five, a run through
the rocks twenty-five or fifty, the long haul fifty or a hundred, and a fishing match goes by
the fish — a match for a species worth a couple of dollars is a tenner,
one for a fish worth hundreds is a hundred — never more than the wallet
holds. Every side bet is **one round at the house** exactly like a
catch, played the moment the bet is taken and held back from the wallet
shown until the finish. A race, a run and a match are binary
(`rtp.js sideBet`): the bet is **won when the round pays at least the
stake**, and the purse is whatever it paid; below that it is lost, and
whatever it paid short of the stake comes back at the line as the
bookie's consolation. The long haul reads a place off the round instead
(`rtp.js placeBet`): twice the stake and more is first, the stake back
second, anything at all third, nothing fourth — and the purse is what the
round paid. The outcome is fixed before anything happens on the water,
and what happens on the water is **staged to match**, with no skill in
it — but it is staged as a race, neck and neck, not a procession:

* Each other boat holds a **mark in metres** ahead of or behind the
  player: level while the order is open, drifting out to its final
  margin (thirty to fifty metres, ahead or behind; in the long haul the
  three spread out ahead of and behind the player's drawn place) over
  the third quarter of the way, and in the order drawn from about six
  sevenths on. Over the mark run two slow swings, a couple of boat
  lengths each, one with the race and one with the clock, that die away
  as the order settles — so the gaps open and close by a few lengths,
  boats pass and are passed, and the places change hands often
  (dozens of times over a long haul) and smoothly.
* A boat's **speed is the player's own** over the ground plus a gentle
  correction toward its mark, never more than a little over the
  player's or over its hull's top, and only ever changed at the rate a
  helmsman would move a throttle: no surges, no jumps. The cap is on
  the hull's drive as well as its speed, since drag is what sets a
  hull's top and a cap alone would change nothing.
* A boat meant to finish behind may be eased right off, and is never
  let over the line before the player. One meant to finish ahead is
  never held under half its speed once the order is settling: it goes
  on and finishes even if the player stops.
* Race progress is measured **along the route** (a bend counts), and
  with memory, so a route that doubles back round a spit cannot flip a
  boat's place to the far side.
* The boats find their own way. A route keeps to water a hull fits in
  (a half-beam of water either side of every grid cell beside a bank),
  keeps to the middle of a channel where there is one (cells beside a
  bank cost more to cross), keeps out of rapids unless the event is a
  run through them, and a pulled leg keeps a few metres off the banks.
  At the helm a boat leans to the wider side of a channel, makes a mark
  once past it (a mark hard against a bank need not be touched), and
  if it makes no way for a few seconds — read from its speed over the
  ground, not its drive, since a bank holds a hull that still has way
  on — backs off for a couple of seconds and takes its route up again
  from the next mark. A boat hung there for a long while whatever it
  tried, and out of the player's sight, is put back on its route at the
  next mark; in sight a boat is never moved.
* In a fishing match the other basket fills, fish by fish, and a basket
  only ever fills, so the swings are one-sided: on a match the player is
  to win, the other basket closes to within a fish and falls back, never
  past (nothing the player then did could put it behind again); on one
  the player is to lose it may lead early, fall back, and surge over the
  last third of the clock, the last fish landing on the bell.

Nothing the player does can move the result; giving up (the four-minute
limit, longer for the long haul, ninety seconds for a match) only
forfeits the stake. The purse is paid at the finish — the long haul's by
the place drawn, whatever the player saw — and the live card in the
corner shows both boats' progress, or both baskets, and the clock.

### Fishing tournaments

Now and then a marina the player comes to is **hosting a tournament**
(`tournament.js`). It is decided as the marina comes within a few
hundred metres — roughly one marina in seven, never within eight minutes
of the last, and likely after twenty minutes without one — and the
marina is **dressed for it** before the player gets there: bunting along
the pier and across its head, a banner naming the day, a podium with the
trophy on its top step by the shore end, a crowd of fishermen on the
planking, and the contestants' boats moored round the harbour, waiting.
The dressing is a handful of plain, unlit, unshadowed meshes (the flags
one geometry), drawn only within a couple of hundred metres; the crowd
are the crew figures, put out one a frame and posed at a third of the
frames while the player is near. The **card** — the tier, the rules, the
entry fee, the purse and the field — sits at the top of the screen, clear
of the boat, comes up within fifty metres of the pier head and fades
past eighty, and keeps coming back for two minutes from the first time
they see it; then, or on Pass, the dressing comes down and the boats go
their ways. A tournament is **a minute** of fishing.

* **Four tiers** by prestige (`rtp.js TOURNEY_TIERS`): a local open, a
  regional classic, a major, an iconic invitational — a bigger field and
  a bigger entry fee, one of the house's steps (ten or twenty-five dollars
  at a local, twenty-five or fifty at a regional, fifty or a hundred at a
  major, a hundred at an invitational), never more than the wallet holds.
* **The purse is one round at the house** on the entry fee, like every
  other wager here, and the place is read off what it pays
  (`rtp.js tournamentBet`, `TOURNEY_STEPS`): two and a half times the fee
  and more is **first**, the fee back and more second, half of it third,
  anything at all the **cash spot for fourth**, nothing no place. The
  purse is what the round paid, held back from the wallet shown until the
  weigh-in. The place is **fixed when the fee is paid**, and the
  tournament is staged to end that way.
* **Rules.** Each tournament targets something: a family of these waters
  (any trout, any catfish, any perch and walleye …), the bottom feeders,
  a single species, only fish over so many kilograms, or the heaviest
  basket of anything; and one in ten is limited to a single hull class
  (mud-dredgers only, say) — a boat of another class cannot enter, and
  the field shows up in that hull. For the tournament's minutes the rods
  play the match's game: nothing is charged or paid, the water is
  stocked with the target, anything that does not count goes back at
  the rail, and the live panel shows the clock, the rules and a
  **leaderboard of the whole field** by weight.
* **The field.** On entry the moored boats leave for spots of their own
  on the water off the marina and fish there. Their baskets fill, fish
  by fish, and only ever fill. While the order is open they swing about
  short of the player's honest catch; then each boat that is to finish
  ahead **makes its move on its own timing** over the last third of the
  clock — a run of fish starting somewhere between three fifths and six
  sevenths of the way, ending where it means to be with a little of the
  clock to spare, so two such boats race each other for it rather than
  leaping past the player on the bell — and the rest settle short.
  Nobody calls across during a tournament.
* **The golden fish.** Some tournaments name a prize fish of these
  waters: hook it and the tournament is yours outright, whatever the
  scales say. It never bites of its own accord — it is only ever sent,
  to a rod that is out in the last third of the clock, on a tournament
  the draw already gave to the player, and on only a third of those, so
  the moment keeps its shine.
* **Weights in the fish.** A $1 weight can be slipped into the basket at
  any time from the panel, and each adds a little to what the scales
  read (a fortieth of the leading basket, a fifth of a kilo at least).
  Each weight is a **$1 round of its own at the house**, and whatever it
  pays **joins the purse**: when the purse crosses the next step of the
  fee (half of it, the fee back, two and a half times it) the judge
  looks the other way and the entitlement moves up a place, and
  everything in the fish so far is as good as honest — the field is
  re-staged over it. A weight at the top of the house's ladder pays
  twenty dollars, so the cheap steps are the low ones — out of no place
  into the cash spot takes any win at all, and from fourth to third half
  the fee — while a step up the podium at a big invitational takes a run
  of them. Already entitled to first, a weight's win is simply more
  purse, the sponsors' bonus. Every dollar is the same bet at the same
  house, whatever the player does with it. But stuff **past** what the
  entitlement allows and the judge finds
  the weights at the weigh-in: the crowd, the shout, the flashing —
  disqualified from the place claimed, and paid only for the place the
  honest catch (plus whatever was laundered) truly held, which for
  someone who needed to stuff is usually nothing. The entitled place is
  never taken away by a disqualification, since the weights that led to
  it were bets the player has already paid for; only the stolen place
  is.
* **The results card** at the weigh-in shows the trophy and the tier,
  the place and the prize, the biggest catch, the top three, and — if
  weights went in — whether the player got away with it and how many
  places the judge's blind eye moved them, or that they were busted,
  struck from the place claimed, and where their honest catch stood. A
  podium gets a medal, a banner and confetti over the whole screen; a
  win gets a gold card, twice the confetti, and gold in it.

### Boats and the shore

**Marinas** generate deterministically along the shoreline as the river
streams in. Pull up to one and the boat store opens; the HUD keeps a
non-intrusive compass chip pointing at the nearest, by name. A marina is
somewhere you choose to go, never a chore — catches pay themselves out at
the rail.

Every marina is a yard (`docks.js`): a boathouse in one of three builds —
a working boathouse with its bay open to the water, dormer and life ring;
an A-frame lodge with a glass front, chimney and veranda; a long boat-yard
shed with a corrugated roof, a sliding door, a hoist arm and a water tank —
in its own paint, with a pier of lamps, cleats and tyre fenders, gas pumps
under a canopy at the head, an ice cream stand with a striped awning and a
great cone on the roof, a flag, and the marina's name on a board at the
gate. The buildings stand on the ground on posts, their floors a hand
above the highest point under them; where the bank is too high or too
steep for that they go out over the water instead, on their own platforms
off the pier, so nothing is ever buried in a hillside.

The harbour is laid out like a car park: the main pier runs out from the
shore and rows of fingers stand off it on both sides, a slip beside each
finger, the rows nearest the shore for the small boats and the rows
further out for the middling ones. Each row is placed at the first water
deep enough for it, on whichever sides have the depth, so a creek marina
gets a short lot and a lake marina the whole thing. Big marinas (two in
five) have more rows. Anything too big for a slip — a paddleboat, a
seiner, a steamboat — lies at a mooring in a line beyond the head, on a
rope to a buoy, the centre lane left clear for whoever is coming in. In a
narrow waterway, where a pier thrust out from the bank would bar the
stream, the marina lies along the bank instead: its pier runs parallel to
the shore a few metres out, the fingers on the water side only, and the
channel stays open past it.

The planking is **solid** — the main pier, the fingers and any platform a
building stands on are obstacles like rocks, and a hull scrapes along them
rather than through. The boats lying in the slips and at the moorings are
**soft**: run into one and it gives way, the bigger it is the less (the
two hulls share the shove by the square of their lengths, so a skiff can
barely stir a seiner and a seiner shoulders a skiff aside), and it swings
back to its berth on a spring, the bow nodding with the shove. A boat you
buy is gone from the docks it was lying at, and from that marina's list. The names are not respectable (Master Baiters, The Wet
Spot, Hooker's Landing, Cod Piece Harbour, Moist Marina …); most come off a
lattice of the chunk so neighbours never share one, the rest take the word
of the basin they stand in (Cardwell Crack Yacht Club, Deep Cardwell
Landing).

Each marina carries its **own stock**: three to five boats at a small
marina, five to nine at a big harbour, rolled from its seed and the
six-hour slot of the wall clock, so the stock is fixed between rolls and
the same for everyone, and **turns over every six hours** — the old boats
leave the docks and the new ones take their slips, even while you watch;
the store says how long until the next roll. The stock is dealt over the
lot as real hulls in their paint. The roll leans hard
toward cheap hulls and Standard paint, so a Signature steamboat is out
there but you have to find the yard that carries it. Only what is on the
docks can be bought there. Anything you already own can be taken from any
marina — policy is that a boat is shipped between yards at once, for
nothing — so the store shows what is for sale here, then your fleet.

Nine hulls, increasingly grand, each unlocking mechanics rather than odds.
Every hull is sold as **four skins** — same model and same mechanics, but
their own name, paint, price and a small speed/handling/wake spread, from
Standard up to Signature. A skin is what you actually buy and sail, so the
shop is a ladder of 36 boats rather than 9:

| Boat | Rods | Top speed | Unlocks |
| --- | --- | --- | --- |
| Skiff | 1 | 14.0 m/s | — (casting only, and free) |
| Speedboat | 1 | 17.5 m/s | — (the fastest, sharpest hull in the game) |
| Cuddy | 2 | 12.6 m/s | — |
| Trawler | 3 | 11.0 m/s | Trawl net |
| Mud-Dredger | 4 | 10.0 m/s | Sonar fish-finder, pots |
| Gillnetter | 6 | 10.5 m/s | Pots & set nets |
| Paddleboat | 8 | 9.5 m/s | — (the biggest jump in rods) |
| Seiner | 10 | 10.3 m/s | Launchable tender |
| Steamboat | 16 | 8.7 m/s | NPC crew |

`maxSpeed` is the hull's **true** top speed: drag is derived from it
(`hullDrag`), so the figure in the catalog is the figure you reach and a
Signature skin's extra knots are actually there.

The boat goes where you point, at once — the stick drives the velocity, as it
always has. What the hull's size changes is how fast the **heading** can
follow (`hullphysics.js`): the chase is a smooth ease with a hard ceiling on
how many radians a second the hull may swing, so small corrections stay soft
and a big one runs into a ceiling a 26m steamboat cannot argue with. The
skiff flicks its head round inside its own length; the steamboat sweeps
through one long turn. The shop's Handling pips show that real yaw rate, not
the raw agility rating, because the same rating buys far less on a long
hull.

There are people aboard. The **captain** is you: at the helm — a hand back
on the skiff's outboard tiller, the driver's seat of the speedboat and the
cuddy, the wheel inside the trawler's and dredger's cabins, the open wheel on
the top deck of the paddlers — and off it the moment there is a rod to work.
Rods stand in holders on the rail — a tube on a post down to the deck, the
butt in the tube — until someone lifts one out. A cast is not thrown until
someone is there to throw it: the line waits, the nearest free body walks
to the rod, lifts it out of its holder into their hands over half a second
(the hands chase the grip on the rod, so the two meet without a snap),
turns to face the throw (the torso first, the feet only if it has to), the
rod swings that way and the lure leaves off the whip of that swing. When
the line is done the rod settles back into its holder the same way. The hull itself never moves for a cast.
While a line is out the body stays turned toward it. The bigger hulls carry **crew**, posted by what the
boat has: a hand at the net on the stern, the dredger's crane operator, the
gillnetter's lookout on the rail, the seiner's tender driver (who also takes
the tender out to keep station on the seiner's quarter while you drive the
big boat, and gives the seat back when you take the tender's helm), the
steamboat's engineer and spotters. Any of them will leave a post to work a
rod when they are the nearest body to it, and when more rods are cast than
there are bodies, more hands come out of the cabin until every rod in the
water has one — on every hull with a cabin, not only the steamboat — and go
back in when there is nothing left to do.
Three bodies are rotated through the posts and dressed differently — hair,
hat, top, trousers and boots each recoloured per hand, skin and eyes kept as
painted — so no two look alike. All of it is animated procedurally on the
rigged skeletons (`crew.js`): the models arrive with no animation at all.

Where people can stand is read off each model (`deckmap.js`): every surface
in the hull's working band with standing room over it is a floor, walls are
found by raying between neighbouring cells at body height, and paths go
round a wheelhouse and up the ladders the hull has rather than through
anything. The posts themselves, the rod rails and the size of a person on
each boat are measured by hand (`stations.js`) — the models were built at
different human scales, so the people are sized to their boat rather than
the boats to a person. Each hull also carries a `lift`: the models put
their cockpit soles and working decks below the waterline, so the whole
hull frame (model, rods, people, gear) rides high enough that the lowest
deck stays clear of the water even heeled hard over in a turn, trimmed by
the throttle and down in a wave trough. The heel itself is capped by beam
(`boat.js`), so a wide hull rolls only a few degrees. The hull rides the
water under it: the wave is read at the bow, the stern and both sides, so it
heaves on the average — a short ripple averages out under a long hull, the
sea's long swell lifts the whole boat — and pitches and rolls with the slope
between them.

Anything under water floats a hull: the navigable depth is a hand's
breadth, so the submerged banks across a channel mouth are a place to
drive, not a wall, and the tender can follow the seiner through the
narrows. The shore stops the whole hull (`hullphysics.js`). A hull is a footprint of
points down its centreline and along both sides, tapered to a stem, and a
move or a swing of the heading is allowed only if it leaves no more of those
points aground than before — so a seiner's bow can no longer ride up the
beach while its middle floats. Into a bank the hull scrapes along it rather
than sticking: the part of the move heading into the shore is stripped and
the rest slides, and where the shore's normal is only a guess (a shelving
flat, whose navigable line wanders at the metre scale) the hull feels round
it, swinging its move a little either way until something gives, and a hull that has somehow been put on the bank (a shove
from another hull) always has a way off, and only off.

The moving parts move. The converter carves them out of each model and the
game drives them from the hull's own motion: the **outboards** (Skiff,
Speedboat) swing with the helm and tilt clear of the water at idle, and the
**paddlewheels** (Paddleboat, Steamboat) roll with the boat's way through the
water, the inner wheel backing off in a turn while the outer drives on. Hulls
heel into their turns and lift the bow under power, and the rods swing to
follow their own lines and load up when a fish is on. The wake is laid down
at the hull's real transom (`wake.js` reads the model's stern), so it meets
the boat on a paddler as wide as it is long and a seiner twice as long as it
is wide alike. The steam hulls make
smoke (`smoke.js`): puffs leave the funnels with the ship's way still on
them, rise, are taken by the breeze and come apart into wisps, laid down in
world space like the wake — drive a circle and the plume reads the circle
back to you.

Skins are a side-spend, not a grind — the whole fleet runs from **$0.50 to
about $100**, because the game is the betting. Six per hull, in two paint
styles:

- **Clean** (Standard and Custom tiers) — every component of the boat is one
  flat colour with a hard edge: a coloured hull, a deck, a cabin, dark
  fittings. Every hull's default *Classic* wears the same livery (charcoal,
  deep blue, orange, off-white) so the fleet reads as one family, and two
  simple colourways sit beside it.
- **Camo** (Premium and Signature tiers) — four soft bands following the
  model's own shading, busy and patchy: Clownfish, Whale Shark, Blue Tang,
  Koi and Lionfish through to Patriot, Stealth, Carbon Fibre and Hazard
  Stripe. The ramp is a brightness ramp rather than a stencil, so a theme is
  a palette — a clownfish skiff is black/orange/white, not actual stripes.

A hull's six skins share one downloaded model. The converter bakes two
*neutral* maps per hull, each storing where a pixel sits along a four-stop
paint ramp rather than a colour, and the game turns that back into paint at
load time ([`src/skinner.js`](src/skinner.js)). The clean map is embedded in
the GLB and its labels come from the **geometry** — each triangle is classed
as hull, deck, superstructure or fitting from its height and the way it
faces, then painted straight into its UV footprint — because the source
atlases are mosaics of thousands of shaded islands and nothing derived from
their brightness could ever come out solid. The camo map is that brightness
bake, shipped as a `<hull>-camo.png` sidecar and fetched only when a camo
skin is worn. The atlases are not clean partitions either: where a triangle
shares UV space with an unrelated part and would read the wrong label, the
converter re-points it at a solid swatch of its own label in an unused
corner of the atlas. It also drops the clutter a model is better without —
the seiner's roofs were strewn with pea-sized blobs that read as black warts
on most skins — and lets a hull set its own threshold for what counts as a
"small fitting", which is what stopped the mud-dredger's second roof plate
being painted dark and z-fighting with the white roof around it. A hull with
no model falls back to a procedural shape
([`src/hullshapes.js`](src/hullshapes.js)). Wake size is purely cosmetic.

**Boats never change the odds.** More rods, more speed and sharper handling
mean more bets per minute; with an RTP below 1.0 that is faster churn, not a
better return. A Signature skin gets you between spots sooner — it cannot win
you more per wager.

Wake size is pure decoration ([`src/wake.js`](src/wake.js)). The trail is a
ribbon laid from the transom whose half-width grows at the Kelvin angle, so it
opens into the correct V on its own. It is nine vertices wide rather than two,
which gives it a cross-section: a hollow lane down the centreline with a
raised, curling crest riding each edge, lifted above the water in the vertex
shader and lit in the fragment shader so the arms read as waves with height.

The water texture is sampled in **world metres**, not across the ribbon, so it
keeps a fixed physical scale however wide the wake has opened and stays put on
the lake as you drive away from it — that is what stops it reading as a
stretched stripe. Foam then *dissolves* rather than fading: a noise threshold
climbs with age, so the sheet breaks into shrinking islands of chop the way
real foam does, with smooth laminar ripples curling around them. Hull
displacement sets how wide the V opens and how tall the crests stand; engine
power sets how white and noisy it churns and how hard the transom throws
spray.

A boulder standing in a rapid is a hull the water is driving past, so it
gets exactly this wake, not a painted strip: `RockWakes` in `wake.js` lays
the same nine-column ribbon once along the streamline running off each
boulder downstream, with the same crests, the same split down the middle
and the same dissolving foam, and the same spray tearing off its upstream
face and flying over it. The one difference is that the rock stands still
and the water moves, so every sample carries the current's velocity and the
texture, the crests and the dissolving islands are all carried off with it.
The ribbon follows the current's bends, and nothing about its shape is
ruled: each rock rolls its own spread, a smooth late widening that fans out
at the tail as the foam dies, a meander of the centreline and a wobble of
the foam lines, so the wakes read as water finding its own way down the
bed, curving and twisting through the rocks and running into one another
where the strait narrows.

The top two hulls automate rather than improve. The **tender** (Seiner) can be
taken into channels the seiner cannot enter, or sent out fishing on its own
with a **bag of bait** you make up yourself — so many worms, so many spoons,
one trophy rig, the total stake shown as you build it. A bait is used up only
when a fish takes it, and its cost is staked at that moment; the autonomous
casts run through the same catch roll and the same paytable, and the stake
is charged from your cash exactly as yours is. The run ends when the bag is
empty or your cash cannot cover what is left in it. Aboard, the tender
stands on chocks in the seiner's stern well (the model's own painted-on
tender is carved off so the real hull can take its place); in the water it
is a second hull on the same lake — it keeps station off the seiner's
quarter (or the other quarter, or astern, whichever has water round it),
steers round her rather than through her, and neither boat can be driven
through the other (`hullphysics.js separateHulls`). Its helmsman has an eye
for the shore: feelers fan out either side of the wanted course and the
tender turns to the nearest one with a metre of water all the way out,
holds off any bank within a boat's length, and backs out toward the
deepest water in sight when it has been pushing into a corner. The tender
carries a **mate** who works its rods whoever is driving, and the cuddy
has one too, so on the small boats a cast never needs the boat to stop:
under way the captain keeps the helm and the mate throws; stopped, either
takes the nearest rod. The **crew** (Steamboat) work the rods through the very same `cast()` and
`pull()` calls your swipes use — extra hands, identical bets.

The gear moves the way gear does, and none of it changes a bet — every
animation below is the picture of something already decided. The tender
goes over the side on a **deck crane** (`crane.js`): a hydraulic pedestal
crane at the well's forward corner, beside the hand at its levers, that is
driven only by where its hook should be and works out its own slew, luff
and wire, each at a machine's pace. To launch, the hook comes down onto the
tender on its chocks, takes the weight, lifts it clear of the bulwark,
swings it out over the starboard side and lowers it to the water; let go,
it is a boat with the ship's way on it. Called back, the tender comes
alongside under the hook and the same film runs backwards into the well.
Where a model has the machinery, the machinery does the work. The
converter carves it out as driven parts (`rig` rules in the converter,
driven from `boat.js`): the **trawler's** aft gallows swing down over the
water while the cone of netting hangs upright from their apex on a wire,
swinging a little as they move; the wire then pays out until the cone is
wholly under, where it is put away and the netting in the water takes over
from it; stowing winds the netting in, brings the cone back up out of the
water on its wire, and raises the gallows. The **gillnetter's** net drum
turns one way as the net pays out and the other as it is wound in. (The
dredger's grab was tried for its pots and dropped: it made setting a pot
a production; a deckhand scoops them at the rail like everywhere else.)
The net also has its own button at the top of the net
panel (Deploy net / Pull net), the same as tapping the net on the stern,
and the seiner's crane is painted the skin's hull colour. A hull's wake
starts where the transom meets the water — the trawler's model runs out to
the cone hanging over its stern, and the wake used to start under that.

On the other hulls the **trawl net** and the **pots** are worked by a
deckhand, the way the
rods are: the net hand (or whoever is loose) walks to the bundle on the
stern deck, lifts it into their hands, winds up and heaves it over the
transom off the whip of the throw, and it pays out from a bundle into its
full funnel as the winch lets the ropes run; stowing winds it back to a
bundle and the same hand hauls it in over the transom and sets it down.
A pot is carried to the rail and thrown in a tumbling arc, splashes, and
its cage sinks away under the float until the rope is straight — where it
comes down is decided only as it leaves the hands, beside the boat where
it is by then and carried a little forward by its way, so a pot set from a
moving boat does not fly back to where the button was pressed; reached,
the hand goes to the rail, the cage is hauled up to the surface and lifted
into their arms, and only then is the haul shown. With nobody free to
come (a skiff has no deckhand), the gear goes over on its own after a
moment, from the gallows or the rail.
A **line that parts** whips back: the rod springs the other way, the loose
end flies up toward the tip and settles slack on the water, and the
cut-off float rolls over and goes under.

The **sonar** on the Mud-Dredger reads nearby hotspots and names the bait
each one favours. That only changes how *often* a fish shows up for that
bait — the payout is still drawn from the same paytable against the same
stake — so it cannot be played for an edge.

### Keeping the frame smooth

Nothing the world does is allowed to land in one frame. The rule is that a
frame carries a couple of milliseconds of world work at most, and anything
bigger is cut into slices and spread over the frames that follow, out in
the fog, before it can be seen:

* **Chunks stream in a stage at a time** (`lake.js`). The seven new chunks
  the boat wants every 64 m used to be built whole, in one frame (50 ms —
  the stutter at every chunk line). Each is now a generator: a few rows of
  ground per step, then the props, then each built feature, then the
  marina; a queue builds the nearest first under a per-frame budget, and
  a finished chunk joins the lake only once its shaders are compiled
  (below). A chunk builds in about a third of a second, at 160 m and
  more from the boat, where the fog has it anyway.
* **The water plane slides instead of being redone.** Its vertices sit on
  a 4 m lattice the plane steps along in whole chunks, so after a step the
  colour, chop, salt and depth of nearly every vertex are shifted along
  the arrays (a memcpy) and only the new strip at the far edge is worked
  out, a few hundred vertices a frame. The recolour was 27 ms a step.
* **Region cells are warmed ahead.** A beaver or pond cell (its dams, its
  soundings) costs 10–40 ms to lay out, and it used to be built by
  whatever first touched it — a chunk, the water, the map, the boat. Cell
  builds are generators too, and the lake advances the seven-by-seven
  cells round the boat a slice a frame, long before anything asks for
  them; anything that does ask for an unfinished cell finishes it on the
  spot, so no reader ever sees half a cell. The same goes for a chunk's
  marina placement and the dealing of a yard's stock.
* **The minimap** marks the other fishermen's boats as teal dots, moved
  every redraw, so they can be found; the marinas stay gold.
* **Marinas** are built in stages the same way (a big yard was 35 ms),
  and their four hundred little meshes are folded into one mesh per paint,
  so a yard in view costs the GPU two dozen draw calls instead of four
  hundred. A fish is four draw calls rather than ten (its fins and eyes
  merged, once per species), which matters sixteen fish at a time.
* **Shaders are compiled in the background.** New country, new yards and
  new hulls go through the renderer's `compile` and a wait on their
  programs (parallel shader compile where the browser has it) before they
  are shown — a material disposed while its program is still building, a
  boat gone over the horizon, is dropped from the wait rather than
  tripped over — and the programs the
  world will want later — a yard's paint and sign, a falls, a rapid's
  white water, a name over a boat — are compiled behind the menu on
  stand-in meshes. The first fish of every species is built there too, in
  the browser's idle moments, and until it is the water is stocked from
  the species already built.
* **The water's noise is a texture**: the fragment shader read five
  hash-noise evaluations a pixel over most of the screen; it now reads a
  baked 256² value-noise tile once per call, the same noise at the same
  frequencies. Shadows use plain PCF, and the shadow frustum that follows
  the boat moves in whole shadow-map texels (the light and its target are
  snapped together across the light's view), so shadow edges do not
  shimmer as the boat moves; a small normal bias keeps acne off the props.
  A marina's slivers — railing posts, plank seams, cleats, mullions, under
  two texels wide — cast no shadow at all (their shadows could only pop in
  and out as the map stepped); everything solid still does. Hull maps,
  painted and original, are sampled with anisotropic filtering: the busy
  camo paints shimmered where the map is seen at a slant and squeezed to
  a few pixels (the hull models themselves carry no doubled faces).
* **Resolution follows the frame rate.** A phone is drawn at no more than
  1.5× its screen, a desktop at 2×; if the frames run long the picture is
  drawn a notch smaller (down to 0.6 of that), and climbs back when they
  are comfortably short again.
* **A boat comes in without a freeze.** The deck map (where the crew can
  stand and walk, `deckmap.js`) used to be scanned by casting rays at the
  whole hull model, cell by cell: a tenth of a second for a skiff and ten
  seconds for a steamboat, on the main thread, every time a boat was
  built — including every other fisherman's boat as it appeared. The
  scan now bins the hull's triangles by the cells they stand over and
  asks each cell only its own few dozen, which gives the same map (every
  floor, wall and ladder identical) in ten to seventy milliseconds; and
  a boat nobody boards (another fisherman's) has no deck map at all. A
  skin's paint (a megapixel of pixel work) is done in slices of a few
  milliseconds with the frame given back between them, and one skin
  wanted by two boats at once is painted once.
* **Smaller things, each a fraction of a millisecond a frame** that were
  adding up: the flow streaks read the current off a cached 4 m lattice
  (they were a fifth of the update, asking the field five hundred times a
  frame) with only so many fresh points worked out per frame; the
  marinas' planking is looked up once per chunk rather than nine times
  per footprint point; the HUD writes to the DOM only when a figure
  changes; the minimap paints its tiles six rows a frame, keeps the
  country and names on a layer redone only when the boat has moved a
  pixel, and redraws fifteen times a second; the deck-crew path search
  uses a heap and numeric keys.

For measuring it, `BNT.profile = {}` on the debug handle makes the frame
loop leave each step's milliseconds there under its name, and
`BNT.lake.stageMs = []` / `BNT.docks.stageMs = []` record the dearest
step of each build stage.

## Project layout

```
index.html            app shell + HUD DOM
styles.css            menu / HUD styling
sw.js                 service worker (offline precache)
manifest.webmanifest  PWA manifest
vendor/three.module.js  vendored Three.js
vendor/addons/          vendored GLTFLoader
assets/boats/           boat models (.glb) + store portraits (.png)
assets/crew/            the four rigged fishermen (.glb), atlas classed for recolouring
test/rollerzcheck.mjs   the house protocol under a mock Rollerz SDK (headless Chromium)
test/smoke.mjs          the money flows on the local paytable; no house off localhost
src/
  config.js    all tuning knobs: costs, lures, nets, camera; the development-only paytable
  boats.js     the nine-hull catalog: stats, unlocks, rod mounts
  hullshapes.js procedural hulls for boats with no modelled GLB
  player.js    cash and the owned/equipped boat (persisted)
  docks.js     shoreline marinas: names, stock, yards, parked boats, generated per chunk
  marina.js    the boat store UI
  skins.js     the 54 purchasable skins: names, paint, style, prices, spread
  skinner.js   repaints a hull's neutral texture for the skin it is wearing
  tender.js    the Seiner's launchable / autonomous tender
  crane.js     the deck crane that puts it over the side and back
  fishdata.js  the 120 species (60 fresh, 60 salt): values, weights, tiers + style
  fishmodels.js procedural per-species fish prefabs (bodies, fins, skins)
  fishicons.js 2D species icons rendered from the 3D prefabs
  dex.js       the Fishopedia overlay
  backend.js   the house: the Rollerz SDK (Single Shot rounds) or, on localhost only, the development paytable
  rtp.js       the betting engine: one round per wager, the spent/earned ledger, prize → fish / purse / place
  noise.js     seeded value noise / fbm
  regions.js   the named biome cells, the coast and salinity, the climates
  terrain.js   the ground: per-biome heights, the ocean floor, built features, landmarks
  scatter.js   what lies where on a chunk, decided once: the prop lists and the obstacles
  nav.js       where a hull may float: depth plus nothing solid in the way; the random start
  currents.js  the moving water: channel flow, rapids, eddies, and the streaks that show it
  props.js     the props drawn by biome, the brush spring, waterfalls, white water, dams, stacks
  climate.js   sky, fog, sun and precipitation eased toward the regions round the boat, and the sunset
  minimap.js   the round map in the corner
  icons.js     the HUD's stroke icons, one family, filled into every [data-icon] element
  npc.js       the other fishermen: their boats, their routes and fishing, and the side bets
  labels.js    the landmark pins in the world
  lake.js      infinite chunked water and country, the per-region water shader, hotspots
  boat.js      boat mesh, trawl net, and the working machinery on it
  hullphysics.js how a hull answers the helm: yaw rate, thrust, keel grip
  rods.js      the rods as gear: raked outboard, aimed at their lines
  smoke.js     funnel plumes for the steam hulls
  crew.js      a fisherman: rig, dressing, procedural animation and IK
  crewlook.js  recolouring a crew member's clothes from the classed atlas
  deckcrew.js  who is on deck and what they are doing
  deckmap.js   where on a hull a person can stand and walk
  stations.js  the posts, rails and ladders of each hull, measured by hand
  wake.js      the Kelvin-angle wake ribbon and its foam shader
  hookedfish.js the fish on your line: fighting, breaching, swung aboard
  fishing.js   trawl + cast/bite/reel state machines
  fish.js      ambient fish swimming under the surface
  cameraRig.js menu cam ↔ 30°-off-top-down gameplay cam
  input.js     WASD, joystick, swipe-to-cast, net tap raycast
  hud.js       balance, lure panel, toasts, hints, menu overlay
  main.js      bootstrap + game loop
```

*This is a just-for-fun fake-currency game — no real money is involved.*
