import { BALANCE as B, wardenStageFor, partNameFor } from "../public/js/core/balance.js";
import { zoneLayoutFor, partLayoutFor, mapScale } from "../public/js/world/terrain.js";
import { isDifficulty, DEFAULT_DIFFICULTY, partAtFor, configNoteIds, codeFor, singleCodeNote, difficultyOf, sprayChargesFor } from "../public/js/core/difficulty.js";
import { roomFor, lootContents, planLoot, stateKeyOf, nextLevelOf, upgradeCostOf, shopItem, shopPrice, shopBlock, GEAR, weaponsHeld, lightsHeld, weaponCapOf, lightCapOf } from "../public/js/core/backpack.js";

export const meta = { game: "Castaway Isle", minPlayers: 1, maxPlayers: 2 }; // two-player co-op: both players share one run (server.js: the clock follows one player's ticks)

const SEC_PER_DAY = B.time.dayLengthSecs; // later days (configurable in balance.js)
const TOTAL_DAYS = 7;
const RESOURCES = ["wood", "food", "water"];
const GATHER_AMOUNT = { wood: 4, food: 3, water: 3 };
const GATHER_STAMINA_COST = 12;
export const SHELTER_WOOD_COST = 10;
const RESTORE = { food: 28, water: 32 };
const CONSUME_COST = { food: 3, water: 8 };
const SPEAR_WOOD_COST = 15;
const DODGE_STAMINA_COST = 15;
const HIT_COOLDOWN = 2;
const AMMO_BOX_ROUNDS = 5; // a loose ammo box in the forest
// Magazine + reserve: state.mag / state.magS are what is loaded (flare gun / shotgun), state.ammo / state.shells are the reserve. Firing uses the magazine, picking up fills the reserve,
// and a reload (reload, then reload_done from the server after RELOAD_MS) moves min(max - magazine, reserve) rounds from the reserve into the magazine.
export const MAG_GUN = B.weaponMag.gun, MAG_SHOTGUN = B.weaponMag.shotgun, RELOAD_MS = B.weaponMag.reloadMs;
const MAGS = { gun: { has: "hasGun", mag: "mag", res: "ammo", max: MAG_GUN, noun: "flare gun" }, shotgun: { has: "hasShotgun", mag: "magS", res: "shells", max: MAG_SHOTGUN, noun: "shotgun" } };
const countOf = (s, k) => Math.max(0, Math.floor(Number(s[k]) || 0));
function loadMag(s, w) { const M = MAGS[w], n = Math.min(M.max - countOf(s, M.mag), countOf(s, M.res)); if (n > 0) { s[M.mag] = countOf(s, M.mag) + n; s[M.res] = countOf(s, M.res) - n; } return n; } // reserve -> magazine
// The most one bite can take, by who bit (the server cannot see the creature, so it bounds what a client may claim). Zombies: the heaviest bite (BALANCE.sealedCave.kinds); the
// night creatures: their range in client.js (stalker 6-12, the others 10-20); the Warden: its own cap.
const damageCapFor = (kind) => (kind === "zombie" ? Math.max(...Object.values(B.sealedCave.kinds).map((k) => k.bite[1])) : kind === "stalker" ? 12 : kind === "warden" ? B.warden.attack.damageCap : 20);
// Where a pickup_ammo comes from decides how many rounds it gives (never a number from the client): a loose box "ab-N", a hut's cache "hut-N-ammo", the Warden's cache. A debug server
// still accepts a plain amount (the test helpers).
function ammoPickup(state, action) { // → { rounds, id } or null
  const id = action.id;
  if (id === undefined) return state.debugEnabled && Number.isInteger(action.amount) && action.amount >= 1 && action.amount <= 50 ? { rounds: action.amount, id: null } : null;
  if (typeof id !== "string") return null;
  let m;
  if ((m = /^ab-([0-9]{1,2})$/.exec(id))) return { rounds: AMMO_BOX_ROUNDS, id };
  if ((m = /^hut-([0-9])-ammo$/.exec(id)) && +m[1] < B.huts.count) return { rounds: B.huts.cacheAmmo, id };
  if (id === "warden-cache") return { rounds: B.warden.cache.ammo, id };
  return null;
}
const zombieSite = (id) => { for (const k in B.sealedCave.sites) { const S = B.sealedCave.sites[k]; if (S.zombies.some((z) => z.id === id) || (S.inside || []).some((z) => z.id === id)) return k; } return null; };
// Survival pacing (game seconds). Was 1200 / 300 / 16 / 1, which emptied thirst in 5 minutes and stamina in 6s of sprinting.
const HUNGER_EMPTY_SECS = 2400; // longer days and bigger islands: 40 min from full to empty
const THIRST_EMPTY_SECS = 900;  // 15 min
const SPRINT_DRAIN = 3.5; // ~28s of sprinting from full (was 10 = 10s)
const WALK_REGEN = 3;
const STORM_SURVIVE_SECS = 8;

const LEVELS = {
  1: { name: "Calm Shores", maxHit: 20, firstStorm: B.calmShores.firstStorm, stormInterval: 170, warnLen: 16, stormLen: 35 },
  2: { name: "Restless Isle", maxHit: 26, firstStorm: 110, stormInterval: 130, warnLen: 12, stormLen: 45 },
  3: { name: "Storm's Fury", maxHit: 45, firstStorm: 30, stormInterval: 15, warnLen: 5, stormLen: 75 },
};
const MAPS = {
  forest: { name: "Whispering Forest", artifactsTotal: B.parts.length, partWord: "car part" }, // one part per entry of BALANCE.parts
  // (the Lost Civilization map was taken out of the game: a new game on it is refused as an unknown map)
};

// the two sealed caves (BALANCE.sealedCave.sites): which state flags belong to which, and every zombie id there is
const sealedKeys = (site) => (site === "hidden" ? { open: "hiddenOpen", event: "hiddenEvent" } : { open: "sealedOpen", event: "zombieEvent" });
const allZombieIds = () => { const out = []; for (const k in B.sealedCave.sites) { const S = B.sealedCave.sites[k]; for (const z of S.zombies) out.push(z.id); for (const z of S.inside || []) out.push(z.id); } return out; };
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
const newCode = () => [0, 1, 2].map(() => Math.floor(Math.random() * 10)).join(""); // a new keypad code for every run

// ── the Hollow Warden's story stage (saved here so a browser refresh never resets it) ──
// trapped (days 1-3) -> stirring (days 4-6) -> escaped. It is freed by the first enabled rule in B.warden.escape.rules: the Nth vehicle part,
// forcing the stone door, or the start of Day 7. Once escaped it stays escaped. The client only draws it; hp / dead / destroyed shelters live here.
function escapeWarden(s, why) {
  s.wardenStage = "escaped"; s.wardenEscapeReason = why; s.wardenEscapedAt = s.clock;
  s.message = "THE HOLLOW WARDEN HAS ESCAPED!";
}
function updateWardenStage(s) {
  if (s.wardenStage === "escaped") return;
  const R = B.warden.escape.rules;
  if (R.onDay && s.day >= R.day) return escapeWarden(s, "day");
  if (R.onPart && s.artifactsFound >= R.partCount) return escapeWarden(s, "part");
  s.wardenStage = wardenStageFor(s.day, false);
}

// Day 1 is B.time.day1TotalSecs long in total: the daylight part is what is left once the night part (which runs at the normal day speed) is taken off.
// Returns how many seconds one whole "day" of the clock takes at this moment.
function secPerDayNow(day, time) {
  if (day === 1 && time < B.time.nightStart) return (B.time.day1TotalSecs - (1 - B.time.nightStart) * SEC_PER_DAY) / (B.time.nightStart - B.time.startTime);
  return SEC_PER_DAY;
}
// Seconds until the next dusk (0 while it is night). The client uses it for the "night is coming" warning.
function nightInSecs(day, time) {
  if (time >= B.time.nightStart || time < 0.18) return 0;
  return Math.max(0, (B.time.nightStart - time) * secPerDayNow(day, time));
}
function isFirstNight(s) {
  if (s.level !== B.firstNight.level) return false;
  return (s.day === 1 && (B.firstNight.coversDay1 || s.time >= B.time.nightStart)) || (s.day === 2 && s.time < B.firstNight.endsAtTime);
}

export function setup(players) {
  return {
    playerId: players[0],
    day: 1, time: B.time.startTime, isNight: false, nightIn: nightInSecs(1, B.time.startTime),
    health: 100, stamina: 100, hunger: 100, thirst: 100,
    wood: 0, food: 0, water: 0, shelters: [], hasGun: false, gunAmmoGiven: false, hasSpear: false, hasTorch: false, hasFlashlight: false, hasBane: false, hasShovel: false, hasBreaker: false, hasShotgun: false, shells: 0, mag: 0, magS: 0, reloading: null, sealedOpen: false, zombieEvent: false, hiddenOpen: false, hiddenEvent: false, zombiesDead: [], boatBuilt: false, hasFuel: false, ammo: 0,
    clock: 0, lastHitAt: -999, shelterSurviveFor: 0, hutsLooted: [], caveLooted: [], nodesUsed: {}, medkits: 0, sprays: 0, sprayTaken: false,
    uc: B.uc.startBalance, ucReceipts: [], // UC wallet: credited only by creditUc() (server side), spent by upgrade_backpack
    backpackLevel: B.backpack.startLevel, lootLeft: {}, gatherSeq: 0, lastGather: null, // carrying limits: BALANCE.backpack
    level: 1, difficulty: DEFAULT_DIFFICULTY, map: "forest", levelLocked: false, seed: 0, layout: null, partAt: {},
    artifactsTotal: MAPS.forest.artifactsTotal, artifactsFound: 0, foundArtifactIds: [],
    weather: "clear", nextStormAt: LEVELS[1].firstStorm, stormEndsAt: 0,
    items: [], code: newCode(), wardenStage: "trapped", wardenEscapeReason: null, wardenEscapedAt: null, wardenHp: B.warden.health, wardenHpMax: B.warden.health, wardenDead: false, debugEnabled: false,
    gameOver: false, win: false, dead: false, // dead: co-op only (server.js): this survivor has fallen but the other one is alive, so the run goes on
    message: "Washed ashore. Choose your expedition, then day 1 of 7 begins.",
  };
}

export function validateAction(state, playerId, action) {
  if (state.gameOver) return { ok: false, error: "game is over" };
  if (!action || typeof action.type !== "string") return { ok: false, error: "action.type required" };
  switch (action.type) {
    case "select_level":
      if (state.levelLocked) return { ok: false, error: "already locked" };
      if (!LEVELS[action.level]) return { ok: false, error: "unknown level" };
      if (!MAPS[action.map]) return { ok: false, error: "unknown map" };
      if (action.difficulty !== undefined && !isDifficulty(action.difficulty)) return { ok: false, error: "unknown difficulty" };
      if (action.seed !== undefined && !(Number.isInteger(action.seed) && action.seed >= 1 && action.seed <= 2147483646)) return { ok: false, error: "bad world seed" };
      return { ok: true };
    case "tick":
      if (typeof action.dt !== "number" || !(action.dt > 0) || action.dt > 3) return { ok: false, error: "dt out of range" };
      return { ok: true };
    case "gather":
      if (!RESOURCES.includes(action.resource)) return { ok: false, error: "unknown resource" };
      if (action.want !== undefined && !(Number.isInteger(action.want) && action.want >= 1 && action.want <= GATHER_AMOUNT[action.resource])) return { ok: false, error: "bad amount" }; // what is left in the node; never more than a normal gather
      if (action.node !== undefined) { // two players: the node is shared, so a tree / bush the friend has already emptied cannot be gathered again
        if (typeof action.node !== "string" || !/^[a-z]{3,8}_-?[0-9]{1,6}_-?[0-9]{1,6}$/.test(action.node)) return { ok: false, error: "bad node" };
        if (((state.nodesUsed || {})[action.node] || 0) >= nodeCap(action.resource)) return { ok: false, error: "already taken" };
      }
      if (roomFor(state, action.resource) <= 0) return { ok: false, error: "storage full" }; // checked before stamina: a full pack costs nothing
      if (state.stamina < GATHER_STAMINA_COST) return { ok: false, error: "too exhausted" };
      return { ok: true };
    case "consume":
      if (action.resource !== "food" && action.resource !== "water") return { ok: false, error: "unknown resource" };
      if (state[action.resource] < CONSUME_COST[action.resource]) return { ok: false, error: "not enough" };
      return { ok: true };
    case "build_shelter":
      if (!Number.isInteger(action.spotId) || action.spotId < 0 || action.spotId > 39) return { ok: false, error: "spotId required" };
      if (state.shelters.includes(action.spotId)) return { ok: false, error: "already built here" };
      if (state.wood < SHELTER_WOOD_COST) return { ok: false, error: "not enough wood" };
      return { ok: true };
    case "take_damage":
      if (typeof action.amount !== "number" || !Number.isFinite(action.amount) || action.amount <= 0) return { ok: false, error: "bad amount" };
      if (state.clock - state.lastHitAt < HIT_COOLDOWN) return { ok: false, error: "cooldown" };
      return { ok: true };
    case "find_artifact": {
      const pi = /^part-([0-9]+)$/.exec(typeof action.id === "string" ? action.id : "");
      if (!pi || +pi[1] >= B.parts.length) return { ok: false, error: "unknown part" };
      const gate = ((B.zones.text.gates || {})[state.map] || {})[+pi[1]]; // a part behind a locked door / keypad cannot be taken until it is open
      if (gate && !(state.items || []).includes(gate)) return { ok: false, error: "locked" };

      if (state.foundArtifactIds.includes(action.id)) return { ok: false, error: "already found" };
      if (state.artifactsFound >= state.artifactsTotal) return { ok: false, error: "all found" };
      return { ok: true };
    }
    case "pickup_gun":
      if (state.hasGun) return { ok: false, error: "already have gun" };
      if (weaponsHeld(state) >= weaponCapOf(state)) return { ok: false, error: "weapon limit" };
      return { ok: true };
    case "take_gear": { // the torch, flashlight, Warden's Bane or shovel: the server keeps them (and the weapon / light limits) so a refresh does not lose them
      const g = typeof action.item === "string" && Object.hasOwn(GEAR, action.item) ? GEAR[action.item] : null;
      if (!g) return { ok: false, error: "unknown item" };
      if (state[g.key]) return { ok: false, error: "already have it" };
      if (action.slot !== undefined) { // two players, two Heavy Rock Breakers: each can be taken once, by either of them
        if ((action.item !== "breaker" && action.item !== "bane") || !(action.slot === 0 || action.slot === 1)) return { ok: false, error: "bad slot" };
        if (action.item === "breaker" && (state.brkTaken || []).includes(action.slot)) return { ok: false, error: "already taken" };
        if (action.item === "bane" && (state.baneTaken || {})[action.slot]) return { ok: false, error: "already taken" }; // (the other player holds that one)
      }
      if (g.kind === "weapon" && weaponsHeld(state) >= weaponCapOf(state)) return { ok: false, error: "weapon limit" };
      if (g.kind === "light" && lightsHeld(state) >= lightCapOf(state)) return { ok: false, error: "light limit" };
      return { ok: true };
    }
    case "drop_gear": { // swapping: the torch, flashlight or Bane goes back on the ground (the client puts it there)
      const g = typeof action.item === "string" && Object.hasOwn(GEAR, action.item) ? GEAR[action.item] : null;
      if (!g || g.kind === null) return { ok: false, error: "cannot drop that" };
      if (!state[g.key]) return { ok: false, error: "do not have it" };
      return { ok: true };
    }
    case "drop_gun": // swapping weapons: the gun goes back on the ground (the client puts it there); the rounds stay with you
      if (!state.hasGun) return { ok: false, error: "no gun" };
      return { ok: true };
    case "drop_spear": // swapping weapons: the spear is left behind (a new one costs wood again)
      if (!state.hasSpear) return { ok: false, error: "no spear" };
      return { ok: true };
    case "drop_shotgun": // swapping weapons: the shotgun is left behind (a new one costs UC again); the shells stay with you
      if (!state.hasShotgun) return { ok: false, error: "no shotgun" };
      return { ok: true };
    case "fire_shotgun":
      if (!state.hasShotgun) return { ok: false, error: "no shotgun" };
      if (state.reloading) return { ok: false, error: "reloading" };
      if (!(countOf(state, "magS") > 0)) return { ok: false, error: "magazine empty" };
      return { ok: true };
    case "fire_gun":
      if (!state.hasGun) return { ok: false, error: "no gun" };
      if (state.reloading) return { ok: false, error: "reloading" };
      if (!(countOf(state, "mag") > 0)) return { ok: false, error: "magazine empty" };
      return { ok: true };
    case "reload": { // Q: only with the weapon, not while already reloading, a magazine that is not full, and rounds in reserve
      const M = action.weapon === "shotgun" ? MAGS.shotgun : action.weapon === "gun" ? MAGS.gun : null;
      if (!M) return { ok: false, error: "unknown weapon" };
      if (!state[M.has]) return { ok: false, error: "no " + M.noun };
      if (state.reloading) return { ok: false, error: "already reloading" };
      if (countOf(state, M.mag) >= M.max) return { ok: false, error: "magazine full" };
      if (countOf(state, M.res) <= 0) return { ok: false, error: "no ammo to reload" };
      return { ok: true };
    } // (reload_done has no case here: only the server itself finishes a reload, a client cannot send it)
    case "pickup_ammo": { // a box of rounds: where it comes from decides the amount, never a number the client makes up, and a box can be taken once
      const p = ammoPickup(state, action);
      if (!p) return { ok: false, error: "unknown ammo" };
      if (p.id && (state.ammoLooted || []).includes(p.id)) return { ok: false, error: "already taken" };
      return { ok: true };
    }
    case "dodge":
      if (state.stamina < DODGE_STAMINA_COST) return { ok: false, error: "too exhausted" };
      return { ok: true };
    case "craft_spear":
      if (state.hasSpear) return { ok: false, error: "already have spear" };
      if (state.wood < SPEAR_WOOD_COST) return { ok: false, error: "not enough wood" };
      if (weaponsHeld(state) >= weaponCapOf(state)) return { ok: false, error: "weapon limit" };
      return { ok: true };
    case "hut_supplies":
      if (typeof action.id !== "string" || !/^[a-z0-9-]{1,24}$/.test(action.id)) return { ok: false, error: "id required" }; // hut-N, and the crates / dig spots of the landmarks and caves (loc-lumber, cave1-crate, ...)
      if ((state.hutsLooted || []).length + Object.keys(state.lootLeft || {}).length >= 60) return { ok: false, error: "nothing left to loot" };
      if (/^hut-/.test(action.id) && !(/^hut-[0-9]$/.test(action.id) && +action.id.slice(4) < B.huts.count)) return { ok: false, error: "no such hut" };
      if ((state.hutsLooted || []).includes(action.id)) return { ok: false, error: "already looted" };
      if (!planLoot(state, lootContents(state, action)).any) return { ok: false, error: "storage full" }; // nothing fits: the crate stays as it is
      return { ok: true };
    case "find_fuel": // the can of fuel the escape car needs (found in a cave)
      if (state.hasFuel) return { ok: false, error: "already have fuel" };
      return { ok: true };
    case "take_spray": // the blinding spray hidden in one of the huts: once per game
      if (state.sprayTaken) return { ok: false, error: "already taken" };
      if (!sprayChargesFor(difficultyOf(state))) return { ok: false, error: "no spray in this mode" };
      return { ok: true };
    case "use_spray": // one puff of the blinding spray (the client works out which zombies it hits)
      if (!(state.sprays > 0)) return { ok: false, error: "no spray left" };
      return { ok: true };
    case "use_medkit": // heal with a medkit carried in the backpack
      if (!(state.medkits > 0)) return { ok: false, error: "no medkit" };
      if (state.health >= 100) return { ok: false, error: "already healthy" };
      return { ok: true };
    case "cave_loot": // one-off finds in the caves: medkit, old timbers, ammo, a backpack of supplies
      if (typeof action.id !== "string" || !/^[a-z0-9-]{1,24}$/.test(action.id)) return { ok: false, error: "id required" };
      if (!["medkit", "wood", "ammo", "supplies"].includes(action.kind)) return { ok: false, error: "unknown loot" };
      if ((state.caveLooted || []).length >= 40) return { ok: false, error: "nothing left to loot" };
      if ((state.caveLooted || []).includes(action.id)) return { ok: false, error: "already looted" };
      { const c = lootContents(state, action); if (c && !planLoot(state, c).any) return { ok: false, error: "storage full" }; } // ammo is not limited (c is null)
      return { ok: true };
    case "build_boat":
      if (state.boatBuilt) return { ok: false, error: "already built" };
      if (state.artifactsFound < state.artifactsTotal) return { ok: false, error: "missing parts" };
      if (!state.hasFuel) return { ok: false, error: "no fuel" };
      return { ok: true };
    case "board_boat":
      if (!state.boatBuilt) return { ok: false, error: "no boat" };
      return { ok: true };
    case "collect_item": { // a clue note or a key: one-off, saved here so it survives a reconnect and is never given twice. Only known items are accepted
      if (typeof action.id !== "string") return { ok: false, error: "bad item id" };
      const known = new Set(["key-cabin", "opened-cabin"]); for (const m of Object.values(B.zones.text.notes)) for (const id of Object.keys(m)) known.add(id); for (const id of configNoteIds()) known.add(id);
      if (!known.has(action.id)) return { ok: false, error: "unknown item" };
      if ((state.items || []).includes(action.id)) return { ok: false, error: "already have it" };
      if (action.id === "opened-cabin" && !(state.items || []).includes("key-cabin")) return { ok: false, error: "needs the key" };
      return { ok: true };
    }
    case "solve_code": { // the keypad of the research station (forest) / buried library (ruins): the server checks the code
      const want = { station: "forest", library: "ruins" }[action.key];
      if (!want || want !== state.map) return { ok: false, error: "no such lock" };
      if ((state.items || []).includes("solved-" + action.key)) return { ok: false, error: "already open" };
      if (String(action.code) !== state.code) return { ok: false, error: "wrong code" };
      return { ok: true };
    }
    case "open_sealed": { // the Heavy Rock Breaker brings the last boulder of a sealed cave down ("sealed" = the new cave, "hidden" = the Hidden cave)
      if (action.site !== "sealed" && action.site !== "hidden") return { ok: false, error: "unknown cave" };
      const k = sealedKeys(action.site);
      if (!state.hasBreaker) return { ok: false, error: "needs the Heavy Rock Breaker" };
      if (state[k.open]) return { ok: false, error: "already open" };
      return { ok: true };
    }
    case "zombie_event": { // the zombies come out: once per game and cave
      if (action.site !== "sealed" && action.site !== "hidden") return { ok: false, error: "unknown cave" };
      const k = sealedKeys(action.site);
      if (!state[k.open]) return { ok: false, error: "still sealed" };
      if (state[k.event]) return { ok: false, error: "already happened" };
      return { ok: true };
    }
    case "zombie_dead": // one zombie killed: saved, so it does not come back after a refresh
      if (!allZombieIds().includes(action.id)) return { ok: false, error: "unknown zombie" };
      if (!state[sealedKeys(zombieSite(action.id)).open]) return { ok: false, error: "that cave is still sealed" }; // nothing has come out yet, so nothing can have been killed
      if ((state.zombiesDead || []).includes(action.id)) return { ok: false, error: "already dead" };
      return { ok: true };
    case "warden_door": // the player forces the Ancient Cave's stone door
      if (state.wardenStage === "escaped") return { ok: false, error: "already free" };
      if (!B.warden.escape.rules.onDoor) return { ok: false, error: "door rule is off" };
      return { ok: true };
    case "warden_hit": // one hit of the Warden's Bane landed
      if (state.wardenStage !== "escaped") return { ok: false, error: "not free" };
      if (state.wardenDead) return { ok: false, error: "already dead" };
      return { ok: true };
    case "destroy_shelter": // the Warden tore a shelter down
      if (state.wardenStage !== "escaped") return { ok: false, error: "not free" };
      if (typeof action.spotId !== "number" || !state.shelters.includes(action.spotId)) return { ok: false, error: "no such shelter" };
      return { ok: true };
    case "upgrade_backpack": { // pay UC for the next backpack level
      const next = nextLevelOf(state), cost = upgradeCostOf(state);
      if (next === null) return { ok: false, error: "backpack is at the top level" };
      if (!(Number.isInteger(cost) && cost >= 0)) return { ok: false, error: "upgrade not available" };
      if ((state.uc || 0) < cost) return { ok: false, error: "not enough " + B.uc.name };
      return { ok: true };
    }
    case "buy_item": { // a shop purchase paid with UC (BALANCE.uc.shop); the server decides the price and the effect, the client only names the item
      const item = typeof action.itemId === "string" ? shopItem(action.itemId) : null;
      if (!item) return { ok: false, error: "unknown item" };
      const why = shopBlock(state, item);
      if (why) return { ok: false, error: why };
      return { ok: true };
    }
    case "credit_uc": // TEST ONLY (debug server): the real UC source must call creditUc() from server code after verifying a payment
      if (!state.debugEnabled) return { ok: false, error: "debug is off" };
      if (!(Number.isInteger(action.amount) && action.amount >= 1 && action.amount <= 100000)) return { ok: false, error: "bad amount" };
      return { ok: true };
    case "debug": // test hooks: only when the server was started with CASTAWAY_DEBUG=1 (server.js sets state.debugEnabled)
      if (!state.debugEnabled) return { ok: false, error: "debug is off" };
      return { ok: true };
    default:
      return { ok: false, error: "unknown action type" };
  }
}

// The ONLY way UC enters the wallet. Call it from trusted server code once a payment / reward is verified (never from a client message).
// receiptId makes it idempotent: the same receipt can never be credited twice (webhook retries, double clicks).
export function creditUc(state, amount, receiptId) {
  if (!Number.isInteger(amount) || amount < 1 || typeof receiptId !== "string" || !receiptId) return state;
  if ((state.ucReceipts || []).includes(receiptId)) return state;
  return { ...state, uc: (state.uc || 0) + amount, ucReceipts: [...(state.ucReceipts || []), receiptId].slice(-200), message: "+" + amount + " " + B.uc.name };
}

// A one-off pickup (crate, cave find): put in what fits, keep the remainder in state.lootLeft[id] so it can be collected later.
function takeLoot(s, action) {
  const p = planLoot(s, lootContents(s, action));
  for (const [res, n] of Object.entries(p.grant)) s[stateKeyOf(res)] = (s[stateKeyOf(res)] || 0) + n;
  const left = { ...(s.lootLeft || {}) };
  if (p.rest) left[action.id] = p.left; else delete left[action.id];
  s.lootLeft = left;
  return p;
}

// The Warden's health is out of B.warden.health (100). A run saved when it was 8 or 14 points (no wardenHpMax, 14 or less) starts the Warden at full health on the new scale (the old numbers
// would show as "8 / 100"); one that is already on the new scale keeps its health, and a dead Warden stays dead.
function migrateWardenHp(s) {
  if (s.wardenHpMax === B.warden.health) return s;
  const oldScale = s.wardenHpMax === undefined && typeof s.wardenHp === "number" && s.wardenHp <= 14;
  return { ...s, wardenHp: s.wardenDead ? 0 : oldScale || typeof s.wardenHp !== "number" ? B.warden.health : Math.min(s.wardenHp, B.warden.health), wardenHpMax: B.warden.health };
}
export function applyAction(state, playerId, action) {
  let s = migrateWardenHp({ ...state });
  const lv = LEVELS[s.level] || LEVELS[1];

  if (action.type === "select_level") {
    const nlv = LEVELS[action.level];
    const nmap = MAPS[action.map];
    s.level = action.level;
    s.map = action.map;
    s.difficulty = isDifficulty(action.difficulty) ? action.difficulty : DEFAULT_DIFFICULTY; // Easy / Medium / Hard (server.js passes the host's choice; the Lost Civilization only changes its zombies); a run without one is Hard
    s.levelLocked = true;
    // The SERVER decides the world of this game: the seed (where the pickups / resources are) and the layout of the areas (where the parts,
    // notes and keys are). The client only builds what it is sent. A seed from the client is honoured only in debug mode (tests).
    s.seed = state.debugEnabled && Number.isInteger(action.seed) ? action.seed : 1 + Math.floor(Math.random() * 2147483646);
    s.layout = zoneLayoutFor(action.map, s.seed);
    s.partAt = partAtFor(action.map, s.difficulty) || partLayoutFor(action.map, s.seed); // which part is in which area / cave this game (the Forest: the difficulty's layout; the Lost Civilization: shuffled)
    s.code = newCode();
    s.artifactsTotal = nmap.artifactsTotal;
    s.artifactsFound = 0;
    s.foundArtifactIds = [];
    s.nextStormAt = s.clock + nlv.firstStorm;
    s.message = "Landed in the " + nmap.name + " (" + nlv.name + "). Find all " + nmap.artifactsTotal + " vehicle parts and a can of fuel, repair the vehicle and escape.";
    return s;
  }

  if (action.type === "tick") {
    const dt = action.dt;
    s.clock = s.clock + dt;
    let time = s.time + dt / secPerDayNow(s.day, s.time);
    let day = s.day;
    if (time >= 1) { time -= 1; day += 1; }
    s.time = time;
    s.day = day;
    s.isNight = time >= 0.75 || time < 0.18;
    s.nightIn = nightInSecs(day, time);
    updateWardenStage(s);

    if (s.weather === "clear" && s.clock >= s.nextStormAt - lv.warnLen) {
      s.weather = "warning";
      s.message = "Dark clouds gather on the horizon — a storm is coming. Take shelter!";
    }
    if (s.weather !== "storm" && s.clock >= s.nextStormAt) {
      s.weather = "storm";
      s.stormEndsAt = s.clock + lv.stormLen;
      s.shelterSurviveFor = 0;
      s.message = s.shelters.length > 0 ? "The storm hits — get to one of your shelters." : "The storm hits! Get to shelter!";
    }
    if (s.weather === "storm") {
      if (action.inShelter) s.shelterSurviveFor = (s.shelterSurviveFor || 0) + dt;
      if (s.shelterSurviveFor >= STORM_SURVIVE_SECS) {
        s.weather = "clear";
        s.nextStormAt = s.clock + lv.stormInterval;
        s.stormEndsAt = s.clock;
        s.shelterSurviveFor = 0;
        s.message = "You weathered the storm — the skies clear.";
      }
    }
    if (s.weather === "storm" && s.clock >= s.stormEndsAt) {
      s.weather = "clear";
      s.nextStormAt = s.clock + lv.stormInterval;
      s.shelterSurviveFor = 0;
      s.message = "The storm has passed.";
    }
    if (s.weather !== "storm" && s.shelterSurviveFor) s.shelterSurviveFor = 0;

    s.hunger = clamp(s.hunger - dt * (100 / HUNGER_EMPTY_SECS), 0, 100);
    s.thirst = clamp(s.thirst - dt * (100 / THIRST_EMPTY_SECS), 0, 100);
    let staminaDelta = action.sitting ? dt * 13 : action.resting ? dt * 7 : action.sprinting ? -dt * SPRINT_DRAIN : dt * WALK_REGEN;
    if (action.inSwamp) staminaDelta -= dt * B.zones.text.swamp.staminaDrain; // wading through the swamp tires you out
    s.stamina = clamp(s.stamina + staminaDelta, 0, 100);

    let health = s.health;
    if (s.hunger <= 0) health -= dt * 4;
    if (s.thirst <= 0) health -= dt * 5;
    if (s.weather === "storm" && !action.inShelter) health -= dt * 3.2;
    s.health = clamp(health, 0, 100); // health never comes back by itself (not by resting, not by being fed): only a medkit heals (use_medkit)

    // Surviving is not a win any more: the days just keep coming. The only way out is to repair the vehicle and drive off (board_boat).
    if (s.health <= 0) {
      s.gameOver = true; s.win = false; s.message = "You did not survive.";
    }
    return s;
  }

  if (action.type === "gather") {
    s.stamina = clamp(s.stamina - GATHER_STAMINA_COST, 0, 100);
    // The backpack limit decides how much of the node comes along; `want` is what the node still holds (a node only partly emptied earlier).
    const asked = action.want === undefined ? GATHER_AMOUNT[action.resource] : action.want;
    const granted = Math.min(asked, roomFor(s, action.resource));
    s[action.resource] = (s[action.resource] || 0) + granted;
    if (action.node !== undefined && granted >= asked) { // the node is emptied one charge (a tree has several): the friend's screen and a late joiner see the same
      const used = { ...(s.nodesUsed || {}) };
      if (used[action.node] !== undefined || Object.keys(used).length < 800) used[action.node] = (used[action.node] || 0) + 1;
      s.nodesUsed = used;
    }
    s.gatherSeq = (s.gatherSeq || 0) + 1;
    s.lastGather = { seq: s.gatherSeq, resource: action.resource, granted, requested: asked }; // the client keeps a node while granted < requested
    s.message = granted < asked ? "Gathered " + granted + " " + action.resource + " — your pack is full, the rest stays here." : "Gathered " + action.resource + ".";
    return s;
  }
  if (action.type === "consume") {
    const bonus = action.nearFire ? 1.5 : 1;
    s[action.resource] = s[action.resource] - CONSUME_COST[action.resource];
    const key = action.resource === "food" ? "hunger" : "thirst";
    s[key] = clamp(s[key] + RESTORE[action.resource] * bonus, 0, 100);
    s.message = action.nearFire ? "Enjoyed a meal by the fire." : "Consumed " + action.resource + ".";
    return s;
  }
  if (action.type === "build_shelter") {
    s.wood = s.wood - SHELTER_WOOD_COST;
    s.shelters = [...s.shelters, action.spotId];
    s.message = "Shelter built (" + s.shelters.length + " total).";
    return s;
  }
  if (action.type === "take_damage") {
    const amount = clamp(action.amount, 0, Math.min(lv.maxHit, damageCapFor(action.kind)));
    s.health = clamp(s.health - amount, 0, 100);
    if (isFirstNight(s)) s.health = Math.max(s.health, Math.min(state.health, B.firstNight.minHealth)); // night 1 on Calm Shores: harass and drain, never kill
    s.lastHitAt = s.clock;
    s.message = "A creature attacked you!";
    if (s.health <= 0) { s.gameOver = true; s.win = false; s.message = s.isNight ? "You did not survive the night." : "You did not survive."; } // was always "the night", even at midday
    return s;
  }
  if (action.type === "find_artifact") {
    const nmap = MAPS[s.map] || MAPS.forest;
    s.foundArtifactIds = [...s.foundArtifactIds, action.id];
    s.artifactsFound = s.foundArtifactIds.length;
    const pidx = parseInt(String(action.id).split("-")[1], 10), part = B.parts[pidx]; // part-0..7: Battery, Engine part, Wheel, ... (on a boat map: the oars, oarlocks, planks...)
    const what = part ? "the " + partNameFor(s.map, pidx) : "a " + nmap.partWord;
    const boatMap = B.vehicle.boatMaps.includes(s.map), veh = boatMap ? "boat" : "car", fuelWord = boatMap ? "can of pitch" : "can of fuel";
    if (s.artifactsFound >= s.artifactsTotal) {
      s.message = "Found " + what + ". All parts found!" + (s.hasFuel ? " Get to the " + veh + " on the beach and build it." : " You still need a " + fuelWord + ".");
    } else {
      s.message = "Found " + what + " (" + s.artifactsFound + "/" + s.artifactsTotal + ").";
    }
    updateWardenStage(s);
    return s;
  }
  if (action.type === "pickup_gun") {
    s.hasGun = true;
    if (!s.gunAmmoGiven) { s.gunAmmoGiven = true; s.mag = MAG_GUN; s.message = "Picked up a flare gun with " + MAG_GUN + " rounds loaded. Find more ammo out there."; } // the first 10 rounds come loaded with the FIRST pickup only: dropping and re-taking the gun must not refill it
    else s.message = "Picked up the flare gun (" + countOf(s, "mag") + " loaded, " + countOf(s, "ammo") + " in reserve).";
    return s;
  }
  if (action.type === "take_gear") { s[GEAR[action.item].key] = true; if (action.slot !== undefined) { if (action.item === "bane") s.baneTaken = { ...(s.baneTaken || {}), [action.slot]: playerId }; else s.brkTaken = [...(s.brkTaken || []), action.slot]; } return s; }
  if (action.type === "drop_gear") {
    s[GEAR[action.item].key] = false;
    if (action.item === "bane" && s.baneTaken) { const t = { ...s.baneTaken }; for (const k in t) if (t[k] === playerId) delete t[k]; s.baneTaken = t; } // (two players: the Bane that was put down lies there again)
    return s;
  }
  if (action.type === "drop_gun") { s.hasGun = false; s.message = "You put the flare gun down."; return s; }
  if (action.type === "drop_spear") { s.hasSpear = false; s.message = "You left the spear behind."; return s; }
  if (action.type === "drop_shotgun") { s.hasShotgun = false; s.message = "You left the shotgun behind."; return s; }
  if (action.type === "fire_shotgun") { s.magS = Math.max(0, countOf(s, "magS") - 1); return s; } // (only the magazine goes down; the reserve stays)
  if (action.type === "fire_gun") {
    s.mag = Math.max(0, countOf(s, "mag") - 1);
    return s;
  }
  if (action.type === "reload") { s.reloading = action.weapon === "shotgun" ? "shotgun" : "gun"; s.message = "Reloading..."; return s; } // the server calls reload_done after RELOAD_MS
  if (action.type === "reload_done") {
    const w = s.reloading; s.reloading = null; if (!w || !MAGS[w] || !s[MAGS[w].has]) return s;
    const n = loadMag(s, w); s.message = n > 0 ? "Reloaded: " + countOf(s, MAGS[w].mag) + " loaded, " + countOf(s, MAGS[w].res) + " in reserve." : "Nothing to reload.";
    return s;
  }
  if (action.type === "dodge") {
    s.stamina = clamp(s.stamina - DODGE_STAMINA_COST, 0, 100);
    return s;
  }
  if (action.type === "pickup_ammo") {
    const p = ammoPickup(s, action), amt = p.rounds;
    if (p.id) s.ammoLooted = [...(s.ammoLooted || []), p.id]; // (shared: a box taken by one player is gone for the other)
    s.ammo = s.ammo + amt; // (reserve only: the magazine is filled by reloading)
    s.message = "Found " + amt + " rounds of ammo (" + s.ammo + " in reserve).";
    return s;
  }
  if (action.type === "craft_spear") {
    s.wood = s.wood - SPEAR_WOOD_COST;
    s.hasSpear = true;
    s.message = "Crafted a spear. Get close and strike creatures down.";
    return s;
  }
  if (action.type === "hut_supplies") { // a supply hut's crate: one-off food + water
    const p = takeLoot(s, action);
    if (!p.rest) s.hutsLooted = [...(s.hutsLooted || []), action.id];
    s.message = p.rest ? "Your pack is full: you took what fits and left the rest." : /^med-/.test(action.id) ? "Medkit found (press G to heal)." : p.grant.medicine ? "Found food, water and a medkit (press G to heal)." : "Found food and water in a hut.";
    return s;
  }
  if (action.type === "find_fuel") {
    const bm = B.vehicle.boatMaps.includes(s.map), cn = bm ? "can of pitch" : "can of fuel", vh = bm ? "boat" : "car";
    s.hasFuel = true; s.message = s.artifactsFound >= s.artifactsTotal ? "A " + cn + "! You have everything: build the " + vh + " at the beach." : "A " + cn + "! The " + vh + " will need it.";
    return s;
  }
  if (action.type === "take_spray") {
    s.sprayTaken = true; s.sprays = sprayChargesFor(difficultyOf(s)); s.message = B.spray.text.taken;
    return s;
  }
  if (action.type === "use_spray") {
    s.sprays = s.sprays - 1;
    return s;
  }
  if (action.type === "use_medkit") {
    s.medkits = s.medkits - 1; s.health = clamp(s.health + B.caves.loot.medkit, 0, 100); s.message = "Medkit used: +" + B.caves.loot.medkit + " health.";
    return s;
  }
  if (action.type === "cave_loot") {
    const L = B.caves.loot;
    if (action.kind === "ammo") { s.caveLooted = [...(s.caveLooted || []), action.id]; s.ammo = (s.ammo || 0) + L.ammo; s.message = "Found " + L.ammo + " rounds of ammo (" + s.ammo + " in reserve)."; return s; }
    const p = takeLoot(s, action);
    if (!p.rest) s.caveLooted = [...(s.caveLooted || []), action.id];
    if (p.rest) s.message = "Your pack is full: you took what fits and left the rest.";
    else if (action.kind === "medkit") s.message = "Medkit taken. Press G to heal.";
    else if (action.kind === "wood") s.message = "Old timbers: +" + L.wood + " wood.";
    else s.message = "Supplies: +" + L.supplies.food + " food, +" + L.supplies.water + " water.";
    return s;
  }
  if (action.type === "collect_item") { s.items = [...(s.items || []), action.id]; return s; }
  if (action.type === "solve_code") { s.items = [...(s.items || []), "solved-" + action.key]; s.message = "The lock clicks open."; return s; }
  if (action.type === "open_sealed") { s[sealedKeys(action.site).open] = true; s.message = B.sealedCave.text.opened; return s; }
  if (action.type === "zombie_event") { s[sealedKeys(action.site).event] = true; return s; }
  if (action.type === "zombie_dead") { s.zombiesDead = [...(s.zombiesDead || []), action.id]; return s; }
  if (action.type === "warden_door") { escapeWarden(s, "door"); return s; }
  if (action.type === "warden_hit") {
    s.wardenHp = Math.max(0, s.wardenHp - B.warden.bane.damage);
    if (s.wardenHp <= 0) { s.wardenDead = true; s.message = B.warden.bane.fallenText; }
    return s;
  }
  if (action.type === "destroy_shelter") {
    s.shelters = s.shelters.filter((id) => id !== action.spotId);
    s.message = "The Warden tore a shelter apart!";
    return s;
  }
  if (action.type === "upgrade_backpack") {
    const cost = upgradeCostOf(s), next = nextLevelOf(s);
    s.uc = (s.uc || 0) - cost;
    s.backpackLevel = next;
    s.message = "You bought the Unlimited Backpack (" + cost + " " + B.uc.name + ").";
    return s;
  }
  if (action.type === "buy_item") {
    const item = shopItem(action.itemId), price = shopPrice(s, item);
    s.uc = (s.uc || 0) - price;
    if (item.kind === "backpack") { s.backpackLevel = nextLevelOf(s); s.message = "You bought the Unlimited Backpack (" + price + " " + B.uc.name + ")."; }
    else if (item.kind === "weapon") { s.hasShotgun = true; s.shells = (s.shells || 0) + B.shotgun.shells; if (countOf(s, "magS") === 0) loadMag(s, "shotgun"); s.message = "Bought the shotgun with " + B.shotgun.shells + " shells (" + price + " " + B.uc.name + ")."; }
    else if (item.kind === "gear") { s[GEAR[item.gear].key] = true; s.message = "Bought a " + item.name.toLowerCase() + " (" + price + " " + B.uc.name + ")."; }
    else if (item.kind === "shells") { s.shells = (s.shells || 0) + item.qty; s.message = "Bought " + item.qty + " shotgun shells (" + price + " " + B.uc.name + ")."; }
    else { const k = stateKeyOf(item.resource); s[k] = (s[k] || 0) + item.qty; s.message = "Bought " + item.name + " (" + price + " " + B.uc.name + ")."; }
    return s;
  }
  if (action.type === "credit_uc") return creditUc(s, action.amount, action.receiptId || "debug-" + s.clock);
  if (action.type === "debug") {
    if (typeof action.day === "number") { s.day = clamp(Math.floor(action.day), 1, 9); s.time = typeof action.time === "number" ? clamp(action.time, 0, 0.999) : s.time; s.isNight = s.time >= 0.75 || s.time < 0.18; s.nightIn = nightInSecs(s.day, s.time); }
    if (typeof action.parts === "number") { const n = clamp(Math.floor(action.parts), 0, s.artifactsTotal); s.foundArtifactIds = Array.from({ length: n }, (_, i) => "part-" + i); s.artifactsFound = n; }
    if (action.fuel) s.hasFuel = true;
    if (action.gear && typeof action.gear === "object") for (const k of Object.keys(GEAR)) if (typeof action.gear[k] === "boolean") s[GEAR[k].key] = action.gear[k]; // tests only
    if (typeof action.wood === "number") s.wood = Math.max(0, Math.floor(action.wood));
    if (typeof action.backpackLevel === "number" && B.backpack.levels[action.backpackLevel]) s.backpackLevel = action.backpackLevel; // stands in for a future UC upgrade, tests only
    if (action.resetWarden) { s.wardenStage = "trapped"; s.wardenEscapeReason = null; s.wardenEscapedAt = null; s.wardenHp = B.warden.health; s.wardenDead = false; }
    if (typeof action.health === "number") s.health = clamp(action.health, 1, 100);
    updateWardenStage(s);
    s.message = "[debug] state changed";
    return s;
  }
  if (action.type === "build_boat") {
    s.boatBuilt = true;
    s.message = "The car is built. Get in and drive out along the causeway.";
    return s;
  }
  if (action.type === "board_boat") {
    s.gameOver = true; s.win = true; // every difficulty can be escaped (Storm's Fury used to wreck the car at the gate, which left no way to win)
    s.message = "You drove off the island and escaped Castaway Isle!";
    return s;
  }
  return s;
}

// A restored game (the server was restarted) keeps its progress, but the parts still to be found are hidden somewhere new.
export function rerollParts(state) {
  if (!state || !state.levelLocked || state.gameOver) return state;
  if (state.partAt && state.partAt._d) return state; // a layout made for a difficulty stays as it is (the notes in the caves say where things are)
  return { ...state, partAt: partLayoutFor(state.map, 1 + Math.floor(Math.random() * 2147483646)) };
}

export function isGameOver(state) {
  if (!state.gameOver) return { over: false };
  return { over: true, winner: state.win ? state.playerId : null };
}

export function viewFor(state, playerId) {
  // the code itself never leaves the server: the client only gets the digit of every note it has already picked up
  const slots = B.zones.text.codeSlots[state.map] || [], noteDigits = {}, codeCfg = codeFor(state.map, difficultyOf(state));
  if (codeCfg.mode === "single") { const id = singleCodeNote(codeCfg); if ((state.items || []).includes(id)) noteDigits[id] = { pos: 0, digit: state.code }; } // Easy / Medium: the whole code is on ONE note
  else slots.forEach((id, i) => { if ((state.items || []).includes(id)) noteDigits[id] = { pos: i, digit: state.code[i] }; });
  const { code: _secret, ...rest } = migrateWardenHp(state);
  return { ...rest, difficulty: isDifficulty(rest.difficulty) ? rest.difficulty : DEFAULT_DIFFICULTY, noteDigits }; // (a run saved before the modes existed is Hard)
}

// ── two players: who owns what ─────────────────────────────────────────────────────────────────────────────────────
// One run has ONE world (day, weather, shelters, parts found, notes and keys, containers already looted, the Warden...) but every player carries their own body and pack.
// The rules above are written for a single survivor, so they are not touched: the server (server.js) builds, for the player who acts, a flat state = the shared world +
// that player's personal part, runs validateAction / applyAction on it exactly as in a one-player game, then puts the personal part back into that player's slot and the
// shared part back into the world. Seat 0's personal part simply lives in the main state (a one-player game is therefore byte for byte what it always was).
export const nodeCap = (resource) => (resource === "wood" ? B.wood.chargesPerTree : 1); // how many gathers a node gives before it is gone
export const PERSONAL_KEYS = [
  "health", "stamina", "hunger", "thirst",                                                              // the body
  "wood", "food", "water", "ammo", "medkits", "sprays",                                                  // the pack
  "hasGun", "gunAmmoGiven", "hasSpear", "hasTorch", "hasFlashlight", "hasBane", "hasShovel", "hasBreaker", "hasShotgun", "shells", "mag", "magS", "reloading", // what is carried (ammo / shells = the reserve, mag / magS = what is loaded)
  "backpackLevel", "uc", "ucReceipts",                                                                   // pack size and wallet
  "lastHitAt", "gatherSeq", "lastGather", "message", "dead",                                             // per-player bookkeeping (dead: fallen, waiting to be carried)
];
const PERSONAL_SET = new Set(PERSONAL_KEYS);
export const isPersonalKey = (k) => PERSONAL_SET.has(k);
export function freshPersonal() { const f = setup(["_"]), out = {}; for (const k of PERSONAL_KEYS) out[k] = f[k]; return out; } // a survivor who has just washed ashore
// ── two players: giving things to each other ─────────────────────────────────────────────────────────────────────
// Pure: takes the giver's and the receiver's flat states, returns the new pair (or an error text). The server (server.js) checks that both are alive, near each other and in the same place.
const SHARE_RES = { wood: "wood", food: "food", water: "water", medkit: "medicine", ammo: null, shells: null }; // item → backpack limit name (null: no limit)
const SHARE_WEAPON = { gun: "hasGun", spear: "hasSpear", shotgun: "hasShotgun", torch: "hasTorch", flashlight: "hasFlashlight" }; // single items (the weapons and the two lights)
const LIGHTS = new Set(["torch", "flashlight"]);
export const SINGLE_ITEMS = Object.keys(SHARE_WEAPON);
export const SHARE_ITEMS = [...Object.keys(SHARE_RES), ...Object.keys(SHARE_WEAPON)];
export function giveItem(from, to, item, qty) { // → { error } | { from, to, text, toText }
  if (typeof item !== "string" || !SHARE_ITEMS.includes(item)) return { error: "cannot give that" };
  if (Object.hasOwn(SHARE_WEAPON, item)) {
    const k = SHARE_WEAPON[item];
    if (!from[k]) return { error: "you do not have that" };
    if (to[k]) return { error: "your friend already has one" };
    if (LIGHTS.has(item) ? lightsHeld(to) >= lightCapOf(to) : weaponsHeld(to) >= weaponCapOf(to)) return { error: LIGHTS.has(item) ? "your friend already carries a light" : "your friend's hands are full" };
    const nm = ITEM_NAMES[item], f = { ...from, [k]: false }, t = { ...to, [k]: true };
    if (item === "gun") t.gunAmmoGiven = true;
    f.message = "You gave your " + nm + " to your friend."; t.message = "Your friend gave you a " + nm + ".";
    return { from: f, to: t };
  }
  if (!Number.isInteger(qty) || qty < 1 || qty > 999) return { error: "bad amount" };
  const key = item === "medkit" ? "medkits" : item, res = SHARE_RES[item], have = Math.max(0, Math.floor(Number(from[key]) || 0));
  if (have <= 0) return { error: "you have none to give" };
  let n = Math.min(qty, have);
  if (res) n = Math.min(n, roomFor(to, res));
  if (n <= 0) return { error: "your friend's pack is full" };
  const nm = { wood: "wood", food: "food", water: "water", medkit: "medkit(s)", ammo: "flares", shells: "shells" }[item];
  return { from: { ...from, [key]: have - n, message: "You gave " + n + " " + nm + " to your friend." }, to: { ...to, [key]: Math.max(0, Math.floor(Number(to[key]) || 0)) + n, message: "Your friend gave you " + n + " " + nm + "." } };
}
// Dropping on the ground and picking up again (server.js keeps the items lying about): the same items as giving.
export function takeFromPack(s, item, qty) { // → { error } | { state, n }
  if (typeof item !== "string" || !SHARE_ITEMS.includes(item)) return { error: "cannot drop that" };
  if (Object.hasOwn(SHARE_WEAPON, item)) { const k = SHARE_WEAPON[item]; return s[k] ? { state: { ...s, [k]: false }, n: 1 } : { error: "you do not have that" }; }
  if (!Number.isInteger(qty) || qty < 1 || qty > 999) return { error: "bad amount" };
  const key = item === "medkit" ? "medkits" : item, have = Math.max(0, Math.floor(Number(s[key]) || 0)), n = Math.min(qty, have);
  return n > 0 ? { state: { ...s, [key]: have - n }, n } : { error: "you have none to drop" };
}
export function addToPack(s, item, qty) { // → { error } | { state, n } (n can be less than qty when the pack has no room for it all)
  if (typeof item !== "string" || !SHARE_ITEMS.includes(item)) return { error: "unknown item" };
  if (Object.hasOwn(SHARE_WEAPON, item)) {
    const k = SHARE_WEAPON[item]; if (s[k]) return { error: "you already have one" }; if (LIGHTS.has(item) ? lightsHeld(s) >= lightCapOf(s) : weaponsHeld(s) >= weaponCapOf(s)) return { error: LIGHTS.has(item) ? "you already carry a light" : "your hands are full" };
    return { state: { ...s, [k]: true, ...(item === "gun" ? { gunAmmoGiven: true } : {}) }, n: 1 };
  }
  const key = item === "medkit" ? "medkits" : item, res = SHARE_RES[item]; let n = Math.max(0, Math.floor(qty) || 0);
  if (res) n = Math.min(n, roomFor(s, res));
  return n > 0 ? { state: { ...s, [key]: Math.max(0, Math.floor(Number(s[key]) || 0)) + n }, n } : { error: "your pack is full" };
}
export const ITEM_NAMES = { wood: "wood", food: "food", water: "water", medkit: "medkit(s)", ammo: "flares", shells: "shells", gun: "flare gun", spear: "spear", shotgun: "shotgun", torch: "torch", flashlight: "flashlight" };
export function personalOf(state) { const out = {}; for (const k of PERSONAL_KEYS) if (k in state) out[k] = state[k]; return out; }
export function mergePersonal(state, slice) { return { ...state, ...slice }; }


// ── where a player has to be for an action ───────────────────────────────────────────────────────────────────────────────────────
// The server does not see the island, but it knows where the named areas are (zoneLayoutFor) and which part lies in which area (partAt), and it knows the last position the player
// reported (server.js, from the position messages). For the actions tied to one of those places it checks that the player is in the neighbourhood: within ZONE_REACH metres of the
// centre of the area (the pads are 12-17 m, so this is generous), or inside the right cave. Anything the server cannot place (loose pickups, trees, huts) is not checked here.
const ZONE_REACH = 80;
function zoneCentre(state, area) {
  const d0 = (B.zones.maps[state.map] || {})[area]; if (!d0) return null;
  const lay = state.layout && state.layout[area], a = (lay ? lay.a : d0.a) * Math.PI / 180, r = lay ? lay.r : d0.r, S = mapScale(state.map);
  return { x: Math.cos(a) * r * S, z: Math.sin(a) * r * S, reach: ZONE_REACH + (d0.pad || B.zones.pad.radius) };
}
export function partArea(state, idx) { // which area (or cave) the vehicle part with this index lies in: { area } or { cave }
  const base = B.parts[idx] && B.parts[idx].name; if (!base) return null;
  if (state.partAt && state.partAt._d) { for (const k in state.partAt) if (k[0] !== "_" && state.partAt[k] === base) return /^cave[1-4]$/.test(k) ? { cave: k } : { area: k }; return null; } // a layout made for a difficulty
  for (const k in B.caves.parts) if (B.caves.parts[k] === base) return { cave: k };
  const at = state.partAt || {}; for (const area in at) if (at[area] === base) return { area };
  for (const area in B.zones.parts) if (B.zones.parts[area] === base && (B.zones.maps[state.map] || {})[area] && !(B.zones.movableParts[state.map] || { areas: [] }).areas.includes(area)) return { area };
  for (const area in B.zones.parts) if (B.zones.parts[area] === base && (B.zones.maps[state.map] || {})[area]) return { area }; // (no seed: the original arrangement)
  return null;
}
export function presenceNeeded(action) { // do these actions need to know where the player is?
  const t = action.type, id = typeof action.id === "string" ? action.id : "";
  return t === "find_artifact" || t === "find_fuel" || t === "cave_loot" || t === "open_sealed" || t === "zombie_event" || t === "solve_code" || (t === "hut_supplies" && /^(loc-[a-z]+|c[1-4]-.*|cave[1-4]-.*)$/.test(id));
}
export function presenceError(state, action, here) { // here = { x, z, c } (c: the cave they are in, "" outside) → an error text, or null when it is fine
  const inCave = !!here.c, near = (area) => { const z = zoneCentre(state, area); return !z || (!inCave && Math.hypot(here.x - z.x, here.z - z.z) <= z.reach); };
  const caveOf = (id) => { const m = /^c(?:ave)?([1-4])-/.exec(id); return m ? "cave" + m[1] : null; };
  switch (action.type) {
    case "find_artifact": { const m = /^part-([0-9]+)$/.exec(action.id || ""); const w = m && partArea(state, +m[1]); if (!w) return null; return w.cave ? (here.c === w.cave ? null : "too far") : near(w.area) ? null : "too far"; }
    case "hut_supplies": { const id = action.id || "", m = /^loc-([a-z]+)$/.exec(id), cv = caveOf(id); if (m) return near(m[1]) ? null : "too far"; if (cv) return here.c === cv ? null : "too far"; return null; }
    case "cave_loot": { const cv = caveOf(action.id || ""); return inCave && (!cv || here.c === cv) ? null : "too far"; }
    case "find_fuel": return (state.difficulty === "easy" && state.map === "forest") ? (inCave ? "too far" : null) : inCave ? null : "too far"; // Easy: the can lies in a hut, not in a cave
    case "open_sealed": case "zombie_event": return near(action.site === "hidden" ? "hidden" : "sealed") ? null : "too far";
    case "solve_code": return near(state.map === "ruins" ? "library" : "station") ? null : "too far";
    default: return null;
  }
}
