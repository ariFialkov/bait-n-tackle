// Bait N' Tackle — bootstrap and game loop.

import * as THREE from 'three';
import { putIcons } from './icons.js';
putIcons(document);
import { CONFIG, LURES } from './config.js';
import { Lake } from './lake.js';
import { Boat, hullCompile, loadHull } from './boat.js';
import { BOATS } from './boats.js';
import { AmbientFish } from './fish.js';
import { CameraRig } from './cameraRig.js';
import { RTPEngine } from './rtp.js';
import { chooseBackend, errorText } from './backend.js';
import { Fishing } from './fishing.js';
import { Input } from './input.js';
import { HUD } from './hud.js';
import { Dex } from './dex.js';
import { Marina } from './marina.js';
import { Tournaments } from './tournament.js';
import { Player } from './player.js';
import { Docks, DOCK_HINT_RANGE, berthFor } from './docks.js';
import { Tender } from './tender.js';
import { separateHulls } from './hullphysics.js';
import { CrewDirector } from './deckcrew.js';
import { SPECIES } from './fishdata.js';
import { buildFishMesh } from './fishmodels.js';
import { Climate } from './climate.js';
import { Minimap } from './minimap.js';
import { NpcFleet } from './npc.js';
import { Labels } from './labels.js';
import { findStart } from './nav.js';
import { warmMaterials } from './props.js';
import { rockWakeMaterial } from './wake.js';
import { regionBlend, BIOMES } from './regions.js';

// --- Renderer / scene ---
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
// Resolution: a phone's screen is drawn at no more than 1.5x, a desktop's at
// 2x, and either comes down a notch when the frames run long (see below).
const COARSE = window.matchMedia('(pointer: coarse)').matches;
const DPR_CAP = Math.min(window.devicePixelRatio || 1, COARSE ? 1.5 : 2);
let resScale = 1;
renderer.setPixelRatio(DPR_CAP);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbfe3f2);
scene.fog = new THREE.Fog(0xbfe3f2, 90, 220);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 500);

const SUN_OFFSET = new THREE.Vector3(40, 70, 20);
const sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
sun.position.copy(SUN_OFFSET);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = sun.shadow.camera.bottom = -55;
sun.shadow.camera.right = sun.shadow.camera.top = 55;
sun.shadow.camera.near = 20;
sun.shadow.camera.far = 200;
sun.shadow.bias = -0.0015;
sun.shadow.normalBias = 0.03;   // against acne crawling over the props as the map moves
scene.add(sun);
scene.add(sun.target);
const ambientLight = new THREE.AmbientLight(0xcfe6f0, 0.75);
const hemiLight = new THREE.HemisphereLight(0xd8ecf5, 0x3a5f3f, 0.75);
scene.add(ambientLight);
scene.add(hemiLight);

// --- Game objects ---
const player = new Player();
const lake = new Lake(scene);
// Somewhere new every time: a random reach of fresh water with sea room.
const start = findStart();
lake.ensureChunks(start.x, start.z, true);   // the first ring, all at once
lake.update(0, start.x, start.z);
const boat = new Boat(scene, lake, player);
boat.placeAt(start.x, start.z, start.heading);
const docks = new Docks(scene, player);
lake.onDocksChanged = (list) => docks.sync(list);
docks.sync(lake.docks);
const labels = new Labels(document.getElementById('labels'), camera);
lake.onLandmarksChanged = (list) => labels.sync(list);
labels.sync(lake.landmarks);
const climate = new Climate(scene, sun, ambientLight, hemiLight);
const minimap = new Minimap(document.getElementById('minimap'));
const _sunDir = new THREE.Vector3();

/**
 * The shadow frustum follows the boat, and a frustum that slides by a
 * fraction of a shadow-map texel a frame makes every shadow edge shimmer
 * as the boat moves. So it moves in whole texels: the light's position and
 * target are shifted together, across the light's view, onto the texel
 * grid. Costs a few vector operations; changes nothing else.
 */
const _sRight = new THREE.Vector3(), _sUp = new THREE.Vector3(), _sDir = new THREE.Vector3(), _sShift = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);
function snapShadowFrustum() {
  const cam = sun.shadow.camera;
  const texel = (cam.right - cam.left) / sun.shadow.mapSize.x;
  _sDir.subVectors(sun.target.position, sun.position).normalize();
  _sRight.crossVectors(_sDir, _worldUp).normalize();
  _sUp.crossVectors(_sRight, _sDir).normalize();
  const t = sun.target.position;
  const lx = t.dot(_sRight), ly = t.dot(_sUp);
  const dx = Math.round(lx / texel) * texel - lx, dy = Math.round(ly / texel) * texel - ly;
  _sShift.copy(_sRight).multiplyScalar(dx).addScaledVector(_sUp, dy);
  sun.position.add(_sShift);
  sun.target.position.add(_sShift);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// New country and new hulls have their shaders compiled in the background
// before they are shown, so the first marina, rapid or stranger on the water
// never stalls a frame while the GPU driver builds a program.
// (The renderer's own compileAsync, but a material disposed while its
// program is still building — a boat gone over the horizon, a marina left
// behind — is simply dropped from the wait, not tripped over.)
const compileFor = (obj) => {
  const materials = renderer.compile(obj, camera, scene);
  return new Promise((resolve) => {
    const check = () => {
      materials.forEach((m) => { const p = renderer.properties.get(m).currentProgram; if (!p || p.isReady()) materials.delete(m); });
      if (materials.size === 0) resolve(obj); else setTimeout(check, 10);
    };
    setTimeout(check, 10);
  });
};
lake.compile = compileFor;
docks.compile = compileFor;
hullCompile.fn = compileFor;

/**
 * And the programs the world will want later — a marina's paint and its
 * sign, a falls, a rapid's white water, a stranger's name over their boat —
 * are compiled now, behind the menu, on stand-in meshes.
 */
function warmShaders() {
  const warm = new THREE.Group();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 8;
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
  const mats = [
    new THREE.MeshLambertMaterial({ color: 0xa97f4e }),
    new THREE.MeshLambertMaterial({ map: tex }),
    new THREE.MeshLambertMaterial({ color: 0xe8483f, side: THREE.DoubleSide }),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false }),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 }),
    ...warmMaterials(), rockWakeMaterial(),
  ];
  for (const m of mats) { const mesh = new THREE.Mesh(box, m); mesh.castShadow = true; warm.add(mesh); }
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })); warm.add(sp);
  const sp2 = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })); warm.add(sp2);
  compileFor(warm).catch(() => {});
}
warmShaders();

/**
 * The first fish of a species costs up to 9 ms to build (its body, its
 * skin painted on a canvas): all hundred-odd are built now, a few at a
 * time in the browser's idle moments, so none of it lands in play.
 */
function warmFish() {
  const todo = SPECIES.slice();
  const idle = window.requestIdleCallback
    ? (fn) => window.requestIdleCallback(fn, { timeout: 250 })
    : (fn) => setTimeout(() => fn({ timeRemaining: () => 8, didTimeout: false }), 50);
  const step = (deadline) => {
    // A busy browser never idles: after the timeout one is built regardless.
    if (deadline.didTimeout && todo.length) buildFishMesh(todo.shift());
    while (todo.length && deadline.timeRemaining() > 3) buildFishMesh(todo.shift());
    if (todo.length) idle(step);
  };
  idle(step);
}
warmFish();

/**
 * And the hull models: the first boat of each kind to appear used to bring
 * its model's parse with it (a few tens of milliseconds, in one frame). They
 * are fetched and parsed one at a time behind the menu instead, a moment
 * apart, and are cached from then on.
 */
function warmHulls() {
  const ids = BOATS.map((b) => b.id).filter((id) => id !== player.boat.hullId);
  const next = () => { const id = ids.shift(); if (!id) return; loadHull(id).catch(() => {}).then(() => setTimeout(next, 400)); };
  setTimeout(next, 1500);
}
warmHulls();

/**
 * Dynamic resolution. The frame interval is watched over a second or so;
 * if the frames are running long the picture is drawn a notch smaller (to
 * 0.6 of the cap), and once they are comfortably short again it climbs
 * back. Standard practice on phones; nothing to do with a bet.
 */
const resWatch = { acc: 0, n: 0, hold: 0 };
function watchResolution(interval) {
  const w = resWatch;
  if (w.hold > 0) { w.hold -= interval; return; }
  w.acc += interval; w.n++;
  if (w.n < 90) return;
  const avg = w.acc / w.n;
  w.acc = 0; w.n = 0;
  let want = resScale;
  if (avg > 0.025 && resScale > 0.6) want = Math.max(0.6, resScale - 0.15);
  else if (avg < 0.0172 && resScale < 1) want = Math.min(1, resScale + 0.1);
  if (want !== resScale) {
    resScale = want;
    renderer.setPixelRatio(DPR_CAP * resScale);   // (a resize: a few ms, once)
    renderer.setSize(window.innerWidth, window.innerHeight);
    w.hold = 3;   // let it settle before judging again
  }
}

const ambientFish = new AmbientFish(scene, 16);
ambientFish.setFocus(start.x, start.z);
const rig = new CameraRig(camera);
const hud = new HUD();
const dex = new Dex();
// The house: the Rollerz SDK when its script is on the page; the game's own
// paytable only on localhost (or ?math=local); otherwise no wagers at all.
const backend = chooseBackend();
if (backend) backend.onWarning = (text) => hud.hint(text, 6000);
const rtp = new RTPEngine(backend, player);
const fishing = new Fishing(scene, boat, lake, rtp, hud, player);
const tender = new Tender(scene, lake, rtp, player, hud);
const crew = new CrewDirector(scene, boat, tender, fishing);

// Which vessel the player is steering right now.
let helm = boat;
const atHelmOfTender = () => helm === tender;

// --- Boat swapping ---
async function equipBoat(key, fromMarina = false) {
  if (player.boatId !== key && player.has(key)) player.equip(key);
  // Any tender belongs to the old hull — bring it home first.
  if (tender.deployed || tender.hoisting) { tender.stow(); }
  helm = boat;
  fishing.setVessel(boat);
  // The net comes in with the old hull, so the HUD's badge and button agree
  // with the new one.
  if (boat.trawling) fishing.stopTrawl();
  await boat.setBoat(key);
  fishing.syncRods();
  hud.setBoat(boat.spec);
  rig.setBoatLength(boat.spec.length);
  if (!boat.spec.features.trawl && boat.trawling) fishing.stopTrawl();
  if (boat.spec.tender) {
    await tender.prepare(boat.spec.tender, boat.spec);
    // Aboard, it stands in the well the model had its own tender in.
    const well = boat.parts.tender?.box;
    const st = boat.stations;
    tender.stowOn(boat, st?.tenderWell || (well
      ? { x: (well[0] + well[3]) / 2, y: well[1], z: (well[2] + well[5]) / 2 }
      : { x: 0, y: boat.hullBounds.deckY, z: boat.hullBounds.length * 0.35 }));
  } else if (tender.stowedModel) {
    tender.stowedModel.visible = false;
  }
  if (fromMarina) berthAtMarina();
  crew.setBoat(boat.spec);
  refreshShipPanel();
}

/**
 * A boat handed over at a marina starts alongside the pier, not wherever the
 * last hull happened to be floating: a 26m steamboat taking the place of a
 * skiff would otherwise be born sitting across the planking or up the beach.
 * Away from a marina nothing moves.
 */
function berthAtMarina() {
  const near = docks.nearest(boat.pos.x, boat.pos.z);
  if (!near.dock || near.dist > 24) return;
  const berth = berthFor(near.dock,
    boat.hullBounds?.halfBeam ?? boat.spec.length * 0.16,
    boat.hullBounds?.length ?? boat.spec.length);
  if (berth) boat.placeAt(berth.x, berth.z, berth.heading);
}

function refreshShipPanel() {
  hud.buildShipPanel(boat.spec, {
    balance: player.balance,
    tender: {
      deployed: tender.deployed,
      busy: tender.hoisting,
      auto: tender.state === 'auto',
      controlling: atHelmOfTender(),
      remaining: tender.remaining,
    },
  });
}
boat.onBoatChanged = (spec) => hud.setBoat(spec);
equipBoat(player.boatId);

const marina = new Marina(player, (key) => { docks.sold(key); return equipBoat(key, true); });
// The other fishermen on the water, and the side bets they call across.
const npcs = new NpcFleet(scene, lake, player, rtp, hud, fishing, docks, ambientFish);
// The fishing tournaments the marinas host now and then.
// The weigh-in clip is fetched only when it is first needed.
const weighInAudio = {
  el: null,
  async play() {
    if (!this.el) { const m = await import('./weighin-audio.js'); this.el = new Audio(m.WEIGH_IN_AUDIO); }
    this.el.currentTime = 0;
    return this.el.play();
  },
  set currentTime(v) { if (this.el) this.el.currentTime = v; },
  get currentTime() { return this.el ? this.el.currentTime : 0; },
};
const tourneys = new Tournaments(scene, player, rtp, hud, fishing, npcs, docks, ambientFish, { audio: weighInAudio });
// Stock turned over while the store is open at that marina: show the new boats.
docks.onRestock = (dock) => { if (marina.open && marina.dock === dock) marina.render(); };

hud.onLureSelect = (i) => fishing.setLure(i);
hud.onNetSelect = (i) => fishing.setNet(i);
hud.onNetToggle = () => { if (state === 'play' && !marina.open) fishing.toggleTrawl(); };
hud.onPot = () => { if (state === 'play' && !marina.open) fishing.dropPot(); };
hud.onPotSelect = (i) => fishing.setPot(i);
hud.onAutoReel = () => {
  const on = fishing.setAutoReel(!fishing.autoReel);
  hud.setAutoReel(on);
  hud.hint(on
    ? 'Auto reel on — rods set the hook and reel themselves'
    : 'Auto reel off — swipe to set the hook and reel in');
};
hud.setAutoReel(fishing.autoReel);

// --- ship systems ---
hud.onShipOpen = () => refreshShipPanel();
hud.onCrew = () => {
  fishing.setCrew(!fishing.crew);
  refreshShipPanel();
};

hud.onTenderLaunch = () => {
  if (!boat.spec.features.tender) {
    hud.hint(`A ${boat.spec.name} carries no tender — upgrade at a marina`);
    return;
  }
  if (tender.hoisting) { hud.hint('The crane is busy'); return; }
  if (tender.deployed) {
    if (tender.state === 'auto') { hud.hint('The tender is still out fishing'); return; }
    if (tender.distanceTo(boat) > 14) { hud.hint('Bring the tender alongside first'); return; }
    if (atHelmOfTender()) { helm = boat; fishing.setVessel(boat); }
    fishing.endAll();
    tender.beginRecover(boat);
    hud.hint('Craning the tender aboard');
  } else if (tender.beginLaunch(boat)) {
    hud.hint('Craning the tender over the side');
  } else {
    hud.hint('No room alongside to launch');
  }
  refreshShipPanel();
};

hud.onTenderSwitch = () => {
  if (!tender.deployed || tender.state === 'auto') return;
  helm = atHelmOfTender() ? boat : tender;
  fishing.setVessel(helm);
  rig.setBoatLength(helm === tender ? tender.spec.length : boat.spec.length);
  hud.setBoat(helm === tender ? tender.spec : boat.spec);
  hud.hint(atHelmOfTender() ? 'At the tender\u2019s helm' : 'Back on the seiner');
  refreshShipPanel();
};

hud.onTenderSend = (bag) => {
  if (!tender.deployed || tender.state === 'auto') return;
  const total = bag.reduce((a, n, i) => a + n * LURES[i].cost, 0);
  const count = bag.reduce((a, n) => a + n, 0);
  if (!count) { hud.hint('Pick some bait to send it out with'); return; }
  if (!rtp.canPlay()) { hud.hint('The house is not open — nothing can be staked'); return; }
  if (player.shown < total) { hud.hint('Not enough cash to cover that bag of bait'); return; }
  if (atHelmOfTender()) { helm = boat; fishing.setVessel(boat); rig.setBoatLength(boat.spec.length); hud.setBoat(boat.spec); }
  // The bag is a spending limit, not a charge: each landed fish draws its
  // bait's stake from it exactly as a player cast would.
  tender.sendOut(bag);
  hud.hint(`Tender away with ${count} bait${count > 1 ? 's' : ''} ($${total})`);
  refreshShipPanel();
};
hud.bindNewRound(() => {
  rtp.reset();
  // A fresh bankroll is a thing of the local paytable only: with the house,
  // the wallet is the platform's.
  if (backend && backend.kind === 'local' && player.balance < 1) {
    player.balance = CONFIG.START_BALANCE;
    player.save();
    hud.hint('Fresh bankroll — good luck out there!');
  } else {
    hud.hint('New round started');
  }
});

let state = 'menu';

const input = new Input(canvas, camera, () => boat.netHit, {
  swipe: (s) => { if (state === 'play' && !marina.open) fishing.onSwipe(s); },
  tapNet: () => { if (state === 'play' && !marina.open) fishing.toggleTrawl(); },
  tap: () => {},
});

hud.showMenu(async () => {
  // The house is opened before the first cast: the SDK initialised with the
  // Single Shot engine and the game opened. Without it nothing can be staked.
  // While the menu is up its own status line says what happened: the hint
  // is in the HUD, which is hidden until the game starts.
  if (!backend) { hud.menuStatus('No connection to the house: the Rollerz SDK script did not load on this page (local math is for localhost only)', true); return false; }
  if (!backend.ready) {
    hud.menuStatus('Opening the house…');
    try { await backend.init(); }
    catch (e) { hud.menuStatus(`Could not open the house: ${errorText(e)}`, true); return false; }
    const b = await backend.balance();
    if (typeof b === 'number') { player.balance = b; player.pending = 0; player.save(); }
  }
  state = 'play';
  rig.startGame();
  input.enabled = true;
  hud.hint(input.isTouch
    ? 'Joystick to drive · swipe to cast & reel · catches pay out instantly'
    : 'WASD to drive · click-drag to cast & reel · catches pay out instantly', 6000);
});

hud.bindMenu(() => {
  if (state !== 'play') return;
  state = 'menu';
  fishing.endAll();
  if (boat.trawling) fishing.stopTrawl();
  if (helm === tender) { helm = boat; fishing.setVessel(boat); rig.setBoatLength(boat.spec.length); hud.setBoat(boat.spec); }
  marina.close();
  input.enabled = false;
  rig.backToMenu();
  hud.returnToMenu();
});

// --- Dock interaction ---
// Pulling up to a marina opens the store once; you must leave and come back
// (or close the store) before it opens again.
let lastDock = null;
let dockCooldown = 0;

function updateDocks(dt) {
  if (dockCooldown > 0) dockCooldown -= dt;
  const at = helm === tender ? tender.pos : boat.pos;
  const here = docks.dockAt(at.x, at.z);
  if (!here) {
    if (lastDock) { lastDock = null; }
    return;
  }
  if (here === lastDock || dockCooldown > 0) return;
  lastDock = here;

  marina.show(here);
  dockCooldown = 1.5;
  // Now and then the marina is hosting a tournament: the card goes up.
  if (helm === boat) tourneys.onMarinaVisit(here);
}

// --- Sonar readout ---
let sonarAcc = 0;
function updateSonar(dt) {
  if (!boat.spec.features.sonar) return;
  sonarAcc += dt;
  if (sonarAcc < 0.4) return;
  sonarAcc = 0;
  const at = helm === tender ? tender.pos : boat.pos;
  const near = lake.hotspotsNear(at.x, at.z, CONFIG.SONAR_RANGE).slice(0, 4);
  hud.setSonar(near.map((e) => ({
    dist: e.dist,
    lure: LURES.find((l) => l.id === e.hotspot.lureId) || LURES[0],
    bearing: Math.atan2(e.hotspot.x - at.x, -(e.hotspot.z - at.z)),
  })));
}

// --- Where you are ---
// The name of the water comes up as you come well onto it (not at the
// border, where you would be flickering between two), and goes again.
let lastRegion = null;
let regionAcc = 0;
const WATER_LABEL = { fresh: 'fresh water', brackish: 'brackish water', salt: 'salt water' };
function updateRegion(dt, x, z) {
  regionAcc += dt;
  if (regionAcc < 0.4) return;
  regionAcc = 0;
  const bl = regionBlend(x, z);
  if (bl.t < 0.35) return;
  const r = bl.a;
  if (r === lastRegion) return;
  lastRegion = r;
  hud.showRegion(r.name, `${r.biome.label} · ${WATER_LABEL[lake.waterKind(x, z)]}`);
}

// --- Loop ---
const clock = new THREE.Clock();
let saveAcc = 0;
let lastTenderState = tender.state;

// Frame profiling, off unless a test sets BNT.profile = {}: each step of
// the frame then leaves its milliseconds there under its name.
let profile = null, profT = 0;
const tick = (name) => { if (!profile) return; const now = performance.now(); profile[name] = (profile[name] || 0) + now - profT; profT = now; };

function frame() {
  requestAnimationFrame(frame);
  const raw = clock.getDelta();
  const dt = Math.min(raw, 0.05);
  const t = clock.elapsedTime;
  if (t > 4 && document.visibilityState !== 'hidden') watchResolution(raw);

  profile = window.BNT && window.BNT.profile; if (profile) profT = performance.now();
  const driving = state === 'play' && !marina.open;
  const move = driving ? input.moveVector() : { x: 0, z: 0 };
  // A mother ship with nobody at her helm holds station: she does not drift
  // off downstream while you are away in the tender.
  boat.anchored = helm !== boat;
  boat.update(dt, helm === boat ? move : { x: 0, z: 0 }, t);
  tick('boat');
  tender.update(dt, t, helm === tender ? move : { x: 0, z: 0 }, boat, helm === tender);
  // Two hulls, one patch of water: neither drives through the other.
  if (tender.deployed) separateHulls(boat, tender);
  tick('tender');
  // The boats lying at a marina give way and swing back.
  docks.update(dt, tender.deployed ? [boat, tender] : [boat]);
  tick('docks');
  // The other boats: driving, fishing, calling at the marinas, calling across.
  npcs.update(dt, t, tender.deployed ? [boat, tender] : [boat], state === 'play' && !marina.open);
  if (state === 'play') tourneys.update(dt, t, boat);
  tick('npcs');
  const eye = helm === tender ? tender.pos : boat.pos;
  lake.update(t, eye.x, eye.z, dt, tender.deployed ? [boat, tender] : [boat]);
  tick('lake');
  ambientFish.setFocus(eye.x, eye.z);
  ambientFish.update(t, dt);
  tick('fish');
  if (state === 'play') {
    fishing.update(dt, t);
    tick('fishing');
    updateDocks(dt);
    updateSonar(dt);
    updateRegion(dt, eye.x, eye.z);
    tick('finders');
  }
  crew.update(dt, t, helm === tender);
  tick('crew');
  climate.update(dt, eye.x, eye.z, lake);
  labels.update(eye.x, eye.z, state === 'play');
  tick('climateLabels');
  rig.update(dt, t, (helm === tender ? tender : boat).group.position);
  tick('rig');

  // Keep the sun (and its shadow frustum) centered on the boat. At sunset
  // it sits low, and the shadows run long.
  const ss = climate.sunset;
  sun.position.set(eye.x + SUN_OFFSET.x * (1 + ss * 0.7), SUN_OFFSET.y * (1 - ss * 0.68), eye.z + SUN_OFFSET.z * (1 + ss * 0.7));
  sun.target.position.set(eye.x, 0, eye.z);
  snapShadowFrustum();
  lake.setLight(sun.color, _sunDir.copy(sun.position).sub(sun.target.position), ss, scene.background);
  if (state === 'play') minimap.update(eye.x, eye.z, (helm === tender ? tender : boat).heading, lake.docks, npcs.mapDots());
  tick('minimap');

  hud.setWallet(player.shown, rtp.netRound());
  hud.setTenderChip(tender);
  // The ship panel follows the tender through the crane's own timing.
  if (tender.state !== lastTenderState) { lastTenderState = tender.state; refreshShipPanel(); }
  if (state === 'play') {
    const mar = docks.nearest(eye.x, eye.z);
    hud.setFinders(eye, mar.dist <= DOCK_HINT_RANGE ? mar : null);
  }
  tick('hud');

  saveAcc += dt;
  if (saveAcc > 3) { saveAcc = 0; player.save(); }
  tick('save');

  renderer.render(scene, camera);
  tick('render');
}
frame();

// Debug/test handle (harmless in production).
window.BNT = {
  tourneys, backend,
  hud, rtp, fishing, boat, tender, crew, player, dex, marina, docks, lake, rig, SPECIES,
  equipBoat, refreshShipPanel, separateHulls, labels, climate, minimap, npcs, start, BIOMES,
  renderer, scene, camera, sun, ambientFish,
  get resScale() { return resScale; },
  get helm() { return helm; },
  get region() { return lastRegion; },
};

// --- PWA ---
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
