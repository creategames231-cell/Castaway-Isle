// Tunables for the new survival / onboarding rules. Imported by the browser (public/js/client.js) AND the server rules (src/logic.js),
// so a number changed here changes both. Pre-existing constants that were not touched live where they always did.
// The Lost Civilization has more zombies than the Forest: extra roster entries marked m: "ruins" (the Forest leaves them out, client.js zsites). They come out of the Hidden cave and roam the whole land,
// each with its own direction and distance from the cave mouth (the golden angle spreads them evenly round it), so the crowd is scattered over the island instead of standing together.
const ruinsRoam = (prefix, n, firstAt) => Array.from({ length: n }, (_, i) => ({ id: prefix + i, kind: ["walker", "runner", "walker", "walker", "runner"][i % 5], at: firstAt + i * 1.3, role: "forest", ang: Math.round(((i * 137.5) % 360) - 180), dist: 45 + ((i * 37) % 120), m: "ruins" }));
export const BALANCE = {
  map: {
    scale: 1.5,              // LIVE value: the island is this many times larger than the original 150 m map. Every radius, count and mesh size that depends on island size reads this. client.js sets it from `scales` when a world is built.
    scales: { forest: 3.2, ruins: 3.8 }, // island size per map (Lost Civilization is the bigger desert island). Phase 3: was 2.2 / 2.8
    baseScales: { forest: 2.2, ruins: 2.8 }, // the sizes the object counts were tuned for: counts grow with scale * sqrt(scale / baseScale), so density only drops a little
    creatureLeash: 75,       // a night creature further than this from the player is moved to a spot spawnRing away (so the big map never leaves the player alone)
    spawnRing: [26, 40],     // night creatures appear this far from the player (min, max metres), on land
    shelterSpots: 6,         // shelter build spots around the island (was 4 on the smaller islands)
    minimapRange: 84,        // metres shown on the minimap (was 60 on the small map)
  },
  // boat: what the part is on a map whose vehicle is a boat (vehicle.boatMaps): a rowing boat, so oars, oarlocks, planks... The internal name stays.
  parts: [                   // the 8 vehicle parts (same on both islands; the vehicle is a car on the Whispering Forest island and a boat on the Lost Civilization: see vehicle.boatMaps). Index = the "part-N" id the server stores. hint: shown in the parts list (index >= 3: only after the matching clue note was read, see zones.notes)
    { name: "Battery", boat: { name: "Left oar", short: "oarL" }, short: "battery", ring: [10, 26], hint: "In the abandoned expedition camp." },
    { name: "Engine part", boat: { name: "Right oar", short: "oarR" }, short: "engine", ring: [24, 40], hint: "In the wrecked vehicle out in the wild." },
    { name: "Wheel", boat: { name: "Oarlocks", short: "oarlocks" }, short: "wheel", ring: [34, 50], hint: "On the cart in the old settlement." },
    { name: "Fuel component", boat: { name: "Hull planks", short: "planks" }, short: "fuel", ring: [46, 60], hint: "Far from the start; you will need to explore." },
    { name: "Starter / alternator", boat: { name: "Keel beam", short: "keel" }, short: "starter", ring: [54, 64], ringRuins: [3, 10], hint: "The hardest one. Look in the oldest ruins." }, // ruins: hidden on the ancient central plaza
    { name: "Spark plugs", boat: { name: "Mooring rope", short: "rope" }, short: "plugs", ring: [30, 60], hint: "Left somewhere out in the wild." },
    { name: "Steering wheel / rudder", boat: { name: "Seat plank", short: "thwart" }, short: "steering", ring: [30, 60], hint: "Kept somewhere under a roof." },
    { name: "Toolkit", boat: { name: "Caulking kit", short: "caulk" }, short: "toolkit", ring: [30, 60], hint: "Locked away. You will need a code." },
  ],
  time: {
    startTime: 0.3,          // time of day when a run starts (0..1)
    nightStart: 0.75,        // time of day when night begins
    day1TotalSecs: 240,      // real seconds from landing to the start of Day 2 (4 min, night included)
    dayLengthSecs: 300,      // every later day: 5 min (daylight + night)
    duskWarnSecs: 60,        // "night is coming" banner + sound this long before night starts
  },
  calmShores: {
    firstStorm: 540,         // was 180 s: an unsheltered new player died to the storm (3.2 hp/s for up to 35 s) before the first dusk. 540 s = morning of day 2
  },
  firstNight: {              // Calm Shores only: creatures harass and drain but cannot finish the run on day 1 or night 1
    level: 1,
    minHealth: 6,            // creature hits never take health below this from landing until the end of night 1
    endsAtTime: 0.28,        // night 1 is over this far into day 2
    coversDay1: true,        // the water guards bite in daylight too: a new player was killed on day 1 before the first night's protection began
  },
  calmShoresDamageMult: 0.7, // Calm Shores only: every creature bite is this fraction of normal (levels 2 and 3 are untouched)
  radar: {
    range: 25,               // metres: creatures closer than this show on the minimap + as a screen-edge arrow. Nothing beyond it.
    warnGrowlRange: 16,      // one short warning growl the first time a creature gets this close
    dotPulseHz: 2.2,
  },
  creatureGlow: {
    nightSize: 0.9,          // glow sprite around the eyes (world metres)
    daySize: 0.4,
    nightOpacity: 0.95,
    dayOpacity: 0.35,
  },
  toast: {
    maxSecs: 2.5,            // no on-screen message stays longer than this
    queueMax: 3,
  },
  wood: {
    chargesPerTree: 3,       // gathers per tree before it disappears (each gather still gives GATHER_AMOUNT.wood from logic.js)
    shrinkPerGather: 0.86,   // tree mesh shrinks a little after every gather so you can see it depleting
  },
  // Backpack carrying limits: the ONE place to tune them. Read by src/logic.js (server, authoritative) and by the HUD (public/js/core/backpack.js).
  // `medicine` is the medkit count. `stone` has no source in the game yet; its limit is ready for when it gets one.
  // Level 1 is what everyone starts with. Level 2 is the Unlimited Backpack, bought with UC (BALANCE.uc): no limit on food / water / wood / stone /
  // medicine and none on weapons (Infinity). `weapons` = how many of the flare gun, spear and Warden's Bane you can carry. `lights` = how many of the
  // torch and the flashlight you can carry (one: either, not both; the backpack does not change that). state.backpackLevel is the server's record.
  backpack: {
    startLevel: 1,
    levels: {
      1: { food: 20, water: 20, wood: 30, stone: 20, medicine: 10, weapons: 2, lights: 1 },
      2: { food: Infinity, water: Infinity, wood: Infinity, stone: Infinity, medicine: Infinity, weapons: Infinity, lights: 1 },
    },
    carryText: {             // shown when a pickup is refused because of the weapon / light limits
      weapons: "You can only carry 2 weapons. Buy the Unlimited Backpack to carry more.",
      lights: "You can carry a torch or a flashlight, not both.",
    },
    fullText: {
      food: "Food storage is full! Upgrade your backpack to carry more.",
      water: "Water storage is full! Upgrade your backpack to carry more.",
      wood: "Wood storage is full! Upgrade your backpack to carry more.",
      stone: "Stone storage is full! Upgrade your backpack to carry more.",
      medicine: "Medicine storage is full! Upgrade your backpack to carry more.",
    },
    notifyCooldownSecs: 4,   // the same "storage is full" message is not repeated more often than this
  },
  // UC (premium currency). The wallet and the upgrade purchase are real server rules (src/logic.js); how UC is OBTAINED is not wired yet.
  // UC must only ever be credited by the server after a verified payment (see creditUc in logic.js), never by a client message.
  // Prices below are placeholders: change them here and nothing else needs to move.
  uc: {
    name: "UC",
    enabled: false,          // false until a payment provider is connected: UC cannot be bought or earned, balances stay 0
    startBalance: 0,
    backpackUpgradeCost: { 2: 150 }, // UC to buy the Unlimited Backpack (level 2); level 1 is free
    // Food, water and wood are no longer sold: you gather them, and the backpack is what lets you carry more.
    // The shop (key U / the cart button). kind "backpack": the Unlimited Backpack, price from backpackUpgradeCost. kind "resource": qty units
    // of `resource` (a limit name from BALANCE.backpack.levels) for `price` UC; it is only sold if all of it fits in the backpack. Placeholder prices.
    shop: [
      { id: "backpack", kind: "backpack", name: "Unlimited Backpack", desc: "No limit on food, water, wood and medicine, and carry as many weapons as you find.", icon: "\u{1F392}" },
      { id: "medkit", kind: "resource", resource: "medicine", qty: 1, price: 25, name: "Medkit", hidden: true, icon: "\u{1FA79}" },
      { id: "torch", kind: "gear", gear: "torch", price: 40, name: "Torch", desc: "A light for the night and the caves. You can carry a torch or a flashlight, not both.", icon: "\u{1F526}" },
      { id: "water", kind: "resource", resource: "water", qty: 5, price: 10, name: "Water (5)", icon: "\u{1F4A7}" },
      { id: "shotgun", kind: "weapon", weapon: "shotgun", price: 120, name: "Shotgun", desc: "Hits every zombie in front of you. Comes with its first shells. Counts as one of your weapons.", icon: "\u{1F52B}" },
      { id: "shells", kind: "shells", qty: 6, price: 30, name: "Shotgun shells (6)", icon: "\u{1F4A5}" },
    ],
    packs: [],               // future UC packs for sale, e.g. { id: "uc_60", uc: 60, priceUsd: 0.99 }: filled in when payments are set up
  },
  // The shotgun (bought with UC, see uc.shop): one shot hits every target in a cone in front of you, up to `range` metres. `shells` are given with the purchase.
  shotgun: { shells: 8, cooldownSecs: 1, range: 12, halfAngle: 16, zombieDamage: 3 },
  // Magazines: a weapon fires from its magazine (gun 10 flares, shotgun 2 shells); the rest of the rounds are the reserve (state.ammo / state.shells). Z reloads: after reloadMs the server moves rounds reserve -> magazine.
  weaponMag: { gun: 10, shotgun: 2, reloadMs: 1600 },
  exit: {
    pillarHeight: 170,     // tall pillar of light on the exit, visible from anywhere on the island
    pillarRadius: 0.9,
    pillarOpacityIdle: 0.16, // before all parts are found
    pillarOpacityReady: 0.42,
    compassIconSize: 17,
    minimapIconSize: 9,
  },
  warden: {                  // Day 7 guardian (public/js/entities/warden.js). Every Warden number lives here; nothing in it runs on days 1-6.
    day: 7,
    testParam: "warden",     // ?warden=1 : client-side only, shows Day 7 + night and lets the Warden spawn (server day / timers / win are untouched)
    testTime: 0.95,          // time of day shown while testing
    bannerText: "Day 7 \u2014 the last night. Something old guards the island's heart.",
    hintText: "Something is watching you\u2026",
    territory: {
      radius: 14, minLandHeight: 0.8, minFromSpawn: 45, spawnX: 10, spawnZ: 18, minFromPlayer: 24,
      tries: 1200, ringSamples: 8, ringLandMin: 6,
      exitStandoff: 5,       // territory edge stays at least this far from the exit (but the site is chosen as close to it as possible)
      relicStandoff: 2, itemStandoff: 2, // gun / ammo boxes / relics stay outside the territory
      maxStepHeight: 0.7,    // the Warden will not step up or down more than this in one move (terraces, walls)
    },
    detect: { alertRadius: 14, alertExitExtra: 3, graceSecs: 0.7, windupRadius: 5.8, observeDot: 0.5, minApproach: 3.8 }, // (a bigger Warden: it sees you from far, loses no time, and starts its swing from further away)
    attack: { windupMs: 900, strikeMs: 380, hitAt: 0.45, reach: 6.8, cooldownSecs: 4, damageMin: 18, damageMax: 28, damageCap: 30,
      kinds: {                 // what it does when it attacks (chosen at random, by weight, when the wind-up starts; the arms show which one is coming)
        slam: { weight: 0.3 }, // both arms over the head, then down on you (damage as above)
        swipe: { weight: 0.3, reach: 6.8, damageMin: 14, damageMax: 22, knockSpeed: 8.5, knockUp: 4 }, // a backhand: its right arm sweeps across and knocks you sideways through the air
        grab: { weight: 0.4, reach: 6.0, windupMult: 1.15, liftSecs: 1.0, throwSecs: 0.4, releaseAt: 0.5, throwSpeed: 9.5, throwUp: 5.5, gravity: 16, damageMin: 20, damageMax: 28, handDrop: 1.3 }, // it seizes you, lifts you high over the ground and throws you away: the damage is the landing
      } },
    move: { emergeSpeed: 3.2, stalkSpeed: 1.3, returnSpeed: 2.2, cooldownBackSpeed: 1.4, leashMargin: 6, turnRate: 3.5, homeArrive: 0.6 },
    enrage: { secs: 6, speedMult: 1.2, chaseSpeed: 2.6, range: 40 }, // after the cache is taken
    difficulty: {            // by G.level: 1 Calm Shores, 2 Restless Isle, 3 Storm's Fury
      1: { detect: 0.85, stalk: 0.8, windup: 1.15, cooldown: 1.25, damage: 0.9, sense: 0.85, breakMul: 1.3, search: 0.8 },
      2: { detect: 1.0, stalk: 1.0, windup: 1.0, cooldown: 1.0, damage: 1.0, sense: 1.0, breakMul: 1.0, search: 1.0 },
      3: { detect: 1.1, stalk: 1.15, windup: 0.9, cooldown: 0.85, damage: 1.05, sense: 1.15, breakMul: 0.75, search: 1.25 },
    },
    health: 100,             // its health, shown as "100 / 100" over its head; only the Warden's Bane can hurt it, and every hit of the Bane takes bane.damage of it (4: it takes 25 hits)
    hunt: { enabled: true, speed: 6.2, loseRange: 45, loseSecs: 10, closeRange: 14, closeBoost: 1.2, persistent: true }, // persistent: once free it never gives up for good (it searches, then roams towards you). closeBoost: faster inside closeRange. loseRange/loseSecs only apply when persistent is false
    body: { scaleX: 1.55, scaleY: 1.3 }, // overall size: roughly 3.8 m tall and very bulky
    patrol: { speed: 2.0, pauseSecs: 1.5, waypoints: 8, ringMin: 20, ringMax: 52, arrive: 1.5, stuckSecs: 1.5, scanRate: 0.7 },
    sight: { range: 24, fovDot: 0.25, nearRadius: 7, torchMult: 1.4 }, // sees the player in a cone ahead (fovDot ~ +-75 deg) up to range, hears within nearRadius; a lit torch at night = easier to spot // once it wakes it hunts the player anywhere on land (walk 4.0, sprint 7.5); shelters still protect
    bane: {                  // the hidden weapon that can kill it
      minFromSpawn: 30, campClear: 10, itemClear: 8, relicClear: 6, tries: 600, territoryClear: 6,
      reach: 4.4, dot: 0.3, staggerMs: 600, rearmGraceMs: 1200, damage: 4,
      label: "[E] Take the Warden's Bane",
      hint: "Ordinary weapons can't hurt it — find the hidden Bane blade in the Hidden cave!",
      hintOpen: "Ordinary weapons can't hurt it — find the Bane blade at the foot of the radio tower!", // (when there is no Hidden cave: Easy)
      shrugText: "It shrugs off ordinary weapons!", tookText: "Warden's Bane — only this can hurt the Warden!", fallenText: "The Hollow Warden has fallen!",
    },
    trap: {                  // the spike trap the Warden throws with its own hand (warden.js). Never from the sky: it is carried in the hand, swung, released, flies, lands and arms itself.
      enabled: true,
      // WHEN: never the moment it sees you. It chases and attacks you; the places where it SAW you are remembered (a spot every spotEverySecs, at least spotGap metres apart, the last maxSpots).
      // Once you are out of its sight for escapeSecs it throws a trap at up to `batch` of them, one every gapSecs, then waits cooldownSecs before the next batch. The traps lie around those places (scatter).
      spotEverySecs: 2.5, spotGap: 6, maxSpots: 6, escapeSecs: 1.5, batch: 3, queueSecs: 45, gapSecs: 4, cooldownSecs: 25, scatter: 2.5,
      minDist: 4, maxDist: 34, rollSecs: 0.8, // metres from the Warden: a place nearer or further than this is skipped (it throws from where it stands)
      alertRadius: 120, // a trap that snaps on someone makes the Warden turn up there (it senses it from this far)
      swingAt: 0.95, releaseAt: 1.1, total: 1.6, // seconds from the start of the throw: the arm swings from swingAt, the trap leaves the hand at releaseAt
      speed: 17, gravity: 20, // flight: metres per second (sets the flight time), gravity of the arc
      triggerRadius: 0.95, removeSecs: 3.5, aimDeg: 38, // step on it within this radius; holding E this long frees you; the trap must be within this angle of where the camera looks
      catchDelaySecs: 0, catchHold: 12, // someone caught in a trap: the Warden comes straight for them and strikes as soon as it sees them (raise catchDelaySecs to make it wait catchHold m away first)
      snapDamage: 8, graceSecs: 6, tickDamage: 3, tickSecs: 2.2, // the snap hurts; after graceSecs stuck it hurts every tickSecs until you are free
      maxTraps: 5, lifeSecs: 150, // the oldest of the traps on the ground goes first; a trap rusts away after this long
    },
    cache: { ammo: 10, offsetMin: 9, offsetMax: 13 }, // paid through the normal pickup_ammo action
    clues: { count: 10, ringInset: 0.6, poleHeight: 1.5 },
    eye: { patrol: 0.9, hidden: 0, alert: 1.3, stalk: 1.5, windup: 2.4, strike: 2.6, cooldown: 0.9, nightMult: 1.35, spriteSize: 0.15, fadeRate: 5, size: 0.075 },
    eyeColor: { calm: [1.0, 0.5, 0.08], hunting: [1.0, 0.03, 0.02], redRate: 4 }, // dim amber while it patrols, burning red the moment it has noticed you
    arms: { left: 1.32, right: 1.05, claw: 1.25 }, // length multipliers: the arms are long and uneven, the hands nearly drag
    aura: { count: 7, size: 5.2, opacity: 0.22, orbitSecs: 16, groundSize: 7.5, groundOpacity: 0.5 }, // dark fog around it
    dust: { count: 40, ratePerSec: 26, life: 1.2, size: 0.6, color: 0x7a6548, rise: 0.9, spread: 1.1 }, // kicked up by its feet while it walks
    fear: {
      heartbeatRange: 30, bpmFar: 54, bpmNear: 132, heartbeatGain: 0.4,  // lub-dub heartbeat from 30 m, faster and louder as it closes in
      vignetteRange: 15, vignetteMax: 0.95,                              // red-black screen edges from 15 m
      shakeRange: 9, shakeMag: 0.12,                                    // light continuous camera shake when it is close
    },
    // ── story: the Warden is trapped behind the Ancient Cave's stone door until one of the escape rules fires (server-side, src/logic.js) ──
    stage: { stirringFromDay: 4 }, // days 1-3 trapped, days 4-6 stirring, then escaped (a rule fired). The stage is saved on the server.
    escape: {
      rules: { onPart: true, partCount: 3, onDoor: true, onDay: true, day: 7 }, // any enabled rule frees it: the 3rd vehicle part, forcing the stone door, or the start of Day 7
      earlyScale: { speed: 0.82, sense: 0.8, daysToFull: 7 }, // freed before Day 7: weaker senses and speed that grow to full strength by Day 7
      doorConfirmSecs: 5,    // forcing the door needs a second [E] press within this many seconds
      emergeDelaySecs: 7,    // seconds between the escape and the Warden walking out of the cliffs cave
      cine: { totalSecs: 7, shakeMag: 0.55, flashMs: 900, roarAtSecs: [1.4, 5.6], bannerSecs: 4.5, debris: 14 },
      text: {
        banner: "THE HOLLOW WARDEN HAS ESCAPED",
        sub: { part: "Taking the third part broke the seal.", door: "You forced the stone door.", day: "The seal could not hold any longer.", debug: "The seal broke." },
        where: "It is coming out of the cave under the cliffs.",
        doorWarn: "The door shudders under your hand. Something huge is breathing behind it… Press E again to force it open.",
        doorLabel: "[E] Examine the stone door", doorForce: "[E] Force the stone door open (it will free the Warden!)",
        doorBroken: "The door lies in pieces.",
      },
    },
    atmosphere: {            // clues before the escape (public/js/entities/warden.js). Everything is seeded: the same world shows the same clues
      cave: {                // days 1-3 (and still on days 4-6): signs behind the stone door
        doorShakeEverySecs: [14, 30], doorShakeSecs: 1.1, doorShakeMag: 0.035, dustEverySecs: [9, 20], dustCount: 26,
        scratchEverySecs: [10, 24], growlEverySecs: [26, 55], redGlow: { base: 0.22, pulse: 0.1, strengthPerDay: 0.12 },
        island: { range: 70, growlEverySecs: [38, 80], scratchEverySecs: [25, 55] }, // faint sounds heard on the island near a cave entrance
        claws: 7,            // claw marks on the walls of caves 2 and 3 (the most are near the door)
      },
      island: {              // days 4-6
        footprints: { perDay: 4, size: 1.35, nearPlayerFromDay: 6 }, // huge prints, a trail from the cliffs cave that gets closer every day
        branches: { perDay: 3 }, fences: { count: 3 }, carcasses: { perDay: 1 },
        roars: { everySecs: [45, 95], gain: 0.55 },                       // distant roars at night
        birds: { everySecs: [3, 8], gain: 0.02, silentSecs: [28, 50], silentEverySecs: [70, 140], silentAfterDay: 4 }, // birdsong by day; from day 4 it goes dead silent now and then
        eyes: { everySecs: [50, 120], showSecs: [0.7, 1.4], range: [18, 32], fromDay: 4 }, // a pair of eyes in the dark, gone almost at once
      },
    },
    senses: {                // how the free Warden finds you (public/js/entities/warden.js)
      sight: { range: 48, nightMult: 0.85, torchMult: 1.4, flashlightMult: 1.25, stormMult: 0.8, fovDot: -0.1, nearRadius: 12 }, // (it spots you from far away, in a wide cone ahead of it)
      hearing: { walk: 11, sprint: 30, jump: 14, gun: 42, flare: 40 }, // metres: it hears you inside this radius even without seeing you
      sightLostSecs: 2.0,    // keeps chasing your real position this long after losing sight, then goes to the last known spot
      noiseError: 6,         // how far off its guess is when it only heard you
    },
    search: { secs: 11, points: 3, radius: 9, speedMult: 0.85, scanRate: 1.1 },
    track: { bias: 0.55, retargetSecs: 7, jitter: 26, speedMult: 0.9 }, // roaming: heads for a point part-way to the player, with some error (so it feels like it knows the island)
    shelter: { canBreak: true, checkRange: 30, inspectSecs: 2.2, breakSecs: 9, hitEverySecs: 0.95, weakMin: 0.7, weakMax: 1.35, collapseText: "The shelter collapses!", poundText: "It is tearing at the shelter!" },
    cave: { standoff: 11, guardSecs: 40, slowRadius: 9, slowMult: 0.45, keepOut: 4 }, // waits outside a cave you went into, slow near any entrance, never goes in
    squeeze: { radius: 2.6, perObstacle: 0.07, maxSlow: 0.35 }, // trees and rubble in the way slow it down (narrow passages)
    defend: {
      torch: { range: 5.5, speedMult: 0.55, cooldownAdd: 1.5, flinchSecs: 0.7 }, // a lit torch held close makes it recoil and hesitate
      flare: { hitRadius: 2.6, slowSecs: 4, slowMult: 0.45, blindSecs: 2.5, lureRange: 38, lureSecs: 7, flameSecs: 6, range: 28, hitText: "The flare burns it!", lureText: "The flare drew it away!" }, // a flare landing near it lures it; a direct hit slows and blinds it
    },
    fxHunt: {                // what the player hears, sees and feels while it hunts
      footShake: { range: 16, mag: 0.1 }, breath: { range: 20, gain: 0.5, everySecs: 2.6 }, growl: { range: 34, everySecs: [6, 11], gain: 0.9 },
      atmos: { range: 24, fog: 0.5, tint: [0.28, 0.04, 0.03] },
    },
    huntText: "Its eyes burn red \u2014 it is hunting you! Run, hide in a shelter, or find the Warden's Bane.",
    deathText: "The Hollow Warden caught you. Its eyes glow red once it hunts \u2014 a lit torch lets it spot you from further away, and only the Warden's Bane can hurt it.",
    anim: {
      postureRate: 2.4, windRate: 8, breatheHz: 0.8, breatheAmp: 0.012, phaseRate: 3.4, stepSwing: 0.45, kneeLift: 0.5, armSwing: 0.12,
      vineHz: 1.3, vineAmp: 0.12, vineMoveBoost: 0.12,
      crouchThigh: 0.95, uprightThigh: 0.32, crouchKnee: 1.7, uprightKnee: 0.8, legUneven: 0.12,
      crouchLean: 1.0, uprightLean: 0.38, headDown: 0.5, headUp: -0.2, armHidden: 0.6, armAlive: 0.12,
      windLean: -0.5, windArm: 2.4, windHeadTilt: 0.3, strikeLean: 0.9, strikeArm: 0.3, lunge: 0.35, cooldownSlump: 0.18,
    },
    audio: {
      humRange: 24, humGain: 0.07, humPeriodSecs: 2.0, humFreq: 52,
      beatBpm: 66, beatGain: 0.3, creakGain: 0.16, rustleGain: 0.12, growl: 0.9, whooshGain: 0.35, stompGain: 0.35, stompRange: 30,
    },
  },
  torch: {                   // night survival: a buried torch + a hidden digging tool (public/js/world/terrain.js)
    light: { color: 0xffa94d, range: 28, intensity: 60, flicker: 0.25, dayLevel: 0.6, nightLevel: 0.2, height: 1.9, ahead: 3.4 }, // dayLevel / nightLevel: atmosphere light at which the torch is off / full
    place: { tries: 600, minLandHeight: 0.8, shovelFromSpawn: 25, moundFromSpawn: 35, moundFromShovel: 25, clear: 8 },
    digSecs: 2.5, digCancelDist: 3.2, tickMs: 420,
    digCreatureDist: 7,      // digging stops if any creature (or the Warden) comes this close to the player
    spadeHint: { range: 20, pulseHz: 1.4, glowMin: 0.12, glowMax: 0.4 }, // within this many metres the unfound spade shows as a faint "?" on the minimap / compass and its glow pulses
    dust: { color: 0x8a6a44, count: 10 },
    text: {
      hint: "Nights are dark. A torch lies buried on this island \u2014 take the spade (marked on your map), then dig where the torch shows.",
      hutHint: "Nights are dark. A torch lies in one of the huts — it is marked on your map.", // Easy / Medium
      shovel: "You found a spade! A faint ring on the map marks freshly disturbed earth \u2014 dig there.",
      shovelLabel: "[E] Take the spade",
      noShovel: "The earth is freshly turned\u2026 you need something to dig with.",
      needShovel: "[E] Disturbed earth \u2014 you need a digging tool",
      digLabel: "[E] Dig here", digging: "Digging\u2026", digStopped: "You stopped digging.",
      dugUp: "You dug something up!", digInterrupted: "Something is coming — you stopped digging!", torchLabel: "[E] Take the torch",
      torch: "Torch found! It lights the night \u2014 but the Warden can see the light too.",
    },
  },
  zones: {                   // fixed areas on both islands (public/js/world/terrain.js). a = angle in degrees (x = cos a, z = sin a), r = distance from the island centre in unscaled metres (multiplied by map.scale). The player always starts at (10, 18).
    pad: { radius: 12, blend: 8 }, // ground is levelled to the area centre height within radius, then blends back over blend metres
    cliff: { radius: 11, height: 7.5, edge: 4, ramp: 26, rampWidth: 0.6, steepBlock: 1.9 }, // a plateau with a steep face everywhere except one long gentle ramp; slopes steeper than steepBlock stop the player
    maps: {
      forest: {
        shipwreck: { a: 75, r: 66, shore: 0.3, pad: 17 }, // beach where the vehicle wreck and the first supplies are (shore = ground height that counts as dry land)
        camp: { a: 200, r: 44 },        // abandoned expedition camp: the Battery
        wreckage: { a: 155, r: 54 },    // crashed vehicle in the forest: the Engine part
        hidden: { a: 115, r: 54 },      // small hidden cave entrance (the Small cave)
        settlement: { a: 265, r: 52 },  // old abandoned settlement: the Wheel
        cliffs: { a: 330, r: 56 },      // cliffs with the big cave entrance (the Deep cave)
        circle: { a: 40, r: 56 },       // ancient stone circle: the Starter / alternator
        // Phase 3 locations (dh: pad height offset in metres, so the swamp sits low)
        lumber: { a: 238, r: 34, pad: 11 },   // abandoned lumber camp: the cabin key, a note, a supply crate, and the Heavy Rock Breaker
        sealed: { a: 232, r: 64, pad: 11 },   // the sealed cave: boulders block the mouth until the Heavy Rock Breaker (lumber camp) breaks them. See sealedCave below
        station: { a: 8, r: 46, pad: 9 },     // overgrown research station: the Toolkit in a locker behind a 3-digit code
        cabin: { a: 302, r: 38, pad: 8 },     // hunter's cabin, locked: the Rudder
        swamp: { a: 132, r: 33, pad: 14, dh: -0.45 }, // swamp: mud slows you and tires you; the Spark plugs lie in a crate on a small mound
        waterfall: { a: 82, r: 30, pad: 10 }, // waterfall: a note and a supply crate behind the falling water
        tower: { a: 352, r: 60, pad: 8 },     // radio tower: a radio log (a code digit) and a view that reveals the places on the map
      },
      ruins: {
        shipwreck: { a: 75, r: 66, shore: 0.3, pad: 17 },
        camp: { a: 185, r: 58 },        // oasis camp
        wreckage: { a: 155, r: 56 },
        hidden: { a: 120, r: 57 },
        settlement: { a: 265, r: 56 },  // old sandstone settlement
        cliffs: { a: 330, r: 58 },      // a mesa
        temple: { a: 306, r: 44, pad: 13 },   // collapsed temple near the mesa (where the Warden comes out): the Steering wheel
        library: { a: 18, r: 40, pad: 11 },   // buried library: the Toolkit behind a 3-glyph code
        quarry: { a: 208, r: 32, pad: 14, dh: -3.2 }, // quarry pit: a note and supplies at the bottom
        watchtower: { a: 42, r: 60, pad: 8 }, // ancient watchtower: a note, and a climb to the lookout that reveals the places on the map
        riverbed: { a: 162, r: 26, pad: 6 },  // dry riverbed: a note and a buried supply stash
        caravan: { a: 236, r: 60, pad: 10 },  // abandoned caravan wreck, far out: the Spark plugs
        sealed: { a: 358, r: 58, pad: 11 },   // Hard: the sealed cave (boulders, the Heavy Rock Breaker from the quarry), as on the Whispering Forest. Easy / Medium do not build it (difficulty.js cavesFor)
      },
    },
    // Per game the server shuffles WHICH of these areas holds which part (state.partAt, from terrain.js partLayoutFor). The areas themselves never move.
    // Parts behind a gate (cabin key, keypad), and the cave parts, are not shuffled.
    shuffleAreas: false,     // true = the old behaviour: the named areas swap places every game
    movableParts: {
      forest: { areas: ["camp", "wreckage", "settlement", "swamp"], parts: ["Battery", "Engine part", "Wheel", "Spark plugs"] },
      ruins: { areas: ["camp", "wreckage", "settlement", "caravan"], parts: ["Battery", "Engine part", "Wheel", "Spark plugs"] },
    },
    parts: { camp: "Battery", wreckage: "Engine part", settlement: "Wheel", swamp: "Spark plugs", caravan: "Spark plugs", cabin: "Steering wheel / rudder", temple: "Steering wheel / rudder", station: "Toolkit", library: "Toolkit" }, // which area holds which part (BALANCE.parts name); the Fuel component and the Starter are in the caves (BALANCE.caves.parts)
    text: {
      found: { sealed: "A cave sealed shut with huge boulders", shipwreck: "The wreck on the beach", camp: "An abandoned expedition camp", wreckage: "Wreckage in the forest", settlement: "An old abandoned settlement", cliffs: "The cliffs", hidden: "A hidden cave entrance", circle: "An ancient stone circle", lumber: "An abandoned lumber camp", station: "An overgrown research station", cabin: "A hunter's cabin", swamp: "A stinking swamp", waterfall: "A waterfall", tower: "A radio tower", temple: "A collapsed temple", library: "A library half buried in the sand", quarry: "An old quarry", watchtower: "An ancient watchtower", riverbed: "A dry riverbed", caravan: "A wrecked caravan" },
      partWhere: { camp: "in the abandoned expedition camp", wreckage: "in the wrecked vehicle out in the wild", settlement: "on the cart in the old settlement", swamp: "in a crate on a mound in the swamp", caravan: "in the wrecked caravan, out in the dunes" }, // {where} in a note: where a shuffled part really is this game
      partVague: "Somewhere {dir} of the wreck, roughly {m} m away.", // the parts list, for a shuffled part nobody has explained yet
      notes: {               // clue notes: reading one saves it on the server (items). part = the parts index it explains; hints = what the parts list says once it is read. {d} is replaced by the digit the SERVER picked for this run (a new random code every run).
        forest: {
          "n-lumber": { part: 5, text: "Foreman's log: \"I left the spark plugs {where}. Never going back there.\"", hints: { 5: "The spark plugs are {where}." } },
          "n-waterfall": { part: 6, text: "Scratched into the rock: \"First digit of the station code: {d}. The hunter's key is in the lumber camp toolbox. The rudder is in his cabin.\"", hints: { 6: "The rudder is in the hunter's cabin. The key is in the lumber camp toolbox." } },
          "n-tower": { part: 7, text: "Radio log: \"Second digit: {d}. The toolkit is locked in the research station. It opens with the three digits.\"", hints: { 7: "The toolkit is locked in the research station. The code is three digits: waterfall, radio tower, hidden cave." } },
          "n-cave": { part: [], text: "Scratched on the wall: \"Third digit: {d}. The can of fuel is in this cave. The deeper cave is by the cliffs.\"", hints: {} },
          "n-station": { part: [3, 4], text: "Research notes: \"The fuel component is in the Deep cave, the big entrance in the cliffs. The starter is in the Ancient cave, down the stairs at its far end. The Keeper warned us about the stone door.\"", hints: { 3: "The fuel component is in the Deep cave (the big entrance in the cliffs).", 4: "The starter is in the Ancient cave, down the stairs at the far end of the Deep cave." } },
        },
        ruins: {
          "n-quarry": { part: 5, text: "Quarry foreman: \"The mooring rope went with the wagon train. Look {where}.\"", hints: { 5: "The mooring rope is {where}." } },
          "n-riverbed": { part: 7, text: "Carved in a dry river stone: \"First number: {d}. The library lies buried in the sand. Its door wants three numbers.\"", hints: { 7: "The caulking kit is in the buried library. Its door wants three numbers: riverbed, watchtower, hidden cave." } },
          "n-watchtower": { part: 6, text: "Lookout's note: \"Second number: {d}. The seat plank lies in the collapsed temple near the mesa. Something paces there at night.\"", hints: { 6: "The seat plank is in the collapsed temple, near the mesa." } },
          "n-cave": { part: [], text: "Scratched on the wall: \"Third number: {d}. The can of pitch is in this cave. The deeper cave is under the mesa.\"", hints: {} },
          "n-library": { part: [3, 4], text: "Dusty page: \"The hull planks are in the Mesa cave, under the mesa. The keel beam is in the Ancient cave, down the stairs at its far end. Those who guard the heart of the island were not always monsters.\"", hints: { 3: "The hull planks are in the Mesa cave (the big entrance under the mesa).", 4: "The keel beam is in the Ancient cave, down the stairs at the far end of the Mesa cave." } },
        },
      },
      codeSlots: { forest: ["n-waterfall", "n-tower", "n-cave"], ruins: ["n-riverbed", "n-watchtower", "n-cave"] }, // which note holds digit 1, 2 and 3 of the keypad code. The code itself is random every run (server, src/logic.js)
      gates: { forest: { 6: "opened-cabin", 7: "solved-station" }, ruins: { 7: "solved-library" } }, // the server refuses a part until its gate item exists (part index -> item)
      loc: {
        noteLabel: "[E] Read the note", noteSaved: "Note saved. It is listed under Parts.",
        crate: "[E] Search the crate", crateTaken: "You found food and water.", crateEmpty: "Nothing else here.", waterfallWater: "[E] Collect water from the waterfall", waterfallExhausted: "Too exhausted — rest a moment",
        keyLabel: "[E] Search the toolbox", keyTaken: "A heavy iron key! Probably for the hunter's cabin.",
        cabinLocked: "[E] Locked door (needs a key)", cabinUnlock: "[E] Unlock the door", cabinNeedKey: "The door is locked. You need a key.", cabinOpened: "The key turns. The door swings open.",
        codeLabel: "[E] Keypad (3 digits)", codeTitle: "Enter the code", codeWrong: "Wrong code.", codeRight: "Click. The locker opens.", codeSolvedLabel: "The locker is open.",
        plugsLabel: "[E] Search the crate", muddy: "The swamp drags at your legs and tires you out.",
        lookoutUp: "[E] Climb to the lookout", lookoutDown: "[E] Climb down", lookoutMap: "From up here you can see every place on the island. They are now on your map.",
        radioLabel: "[E] Use the radio", radioText: "Static, then a voice repeating a number.",
        dryLabel: "[E] Dig in the sand", dugUp: "You dug up a hidden stash.",
      },
      swamp: { slow: 0.62, staminaDrain: 4.5 }, // walking speed multiplier inside the swamp and extra stamina drain per second (the server applies the drain)
      sealed: "The entrance is sealed. Something heavy blocks the way — maybe later.",
      sealedLabel: "[E] Examine the entrance",
      flashlightLabel: "[E] Search the crate", flashlight: "A flashlight! It will light the dark places.", crateEmpty: "Nothing else useful in the crate.",
    },
    names: {                 // shown next to the area marker on the minimap and compass (places only; food, water and weapons are not labelled)
      forest: { sealed: "Sealed cave", shipwreck: "Beach wreck", camp: "Camp", wreckage: "Wreckage", settlement: "Settlement", cliffs: "Cliffs", hidden: "Hidden cave", circle: "Stone circle", lumber: "Lumber camp", station: "Research station", cabin: "Hunter cabin", swamp: "Swamp", waterfall: "Waterfall", tower: "Radio tower" },
      ruins: { sealed: "Sealed cave", shipwreck: "Beach wreck", camp: "Oasis camp", wreckage: "Wreckage", settlement: "Old village", cliffs: "Mesa cave", hidden: "Hidden cave", temple: "Collapsed temple", library: "Buried library", quarry: "Quarry", watchtower: "Watchtower", riverbed: "Dry riverbed", caravan: "Caravan wreck" },
    },
    exitName: "Vehicle",    // label on the exit marker (the broken vehicle next to the beach wreck)
    discoverRadius: 15,      // metres: the first time you get this close, the area is announced
  },
  caves: {                   // three caves under the island (public/js/world/caves.js). Each is a separate dark level far away from the island; the player is moved there and back.
    cell: 1.8,               // metres per grid cell
    scale: 2,                // every cell of a plan becomes scale x scale cells: tunnels are at least 2 cells (3.6 m) wide and the chambers are big
    origin: { x: 4000, z: 4000, gap: 300 }, // where the caves live in the world (far outside the island); cave i starts at x + i * gap
    radius: 0.4,             // the player is kept this far from the walls
    entrances: { hidden: "cave1", cliffs: "cave2", sealed: "cave4" }, // island entrance -> cave. Cave 3 is reached by the ancient stairs at the far end of Cave 2
    parts: { cave2: "Fuel component", cave3: "Starter / alternator" }, // which cave holds which vehicle part (Cave 1 holds the can of fuel)
    flash: { color: 0xfff1d2, intensity: 170, range: 50, angle: 0.55, penumbra: 0.55, key: "l" }, // the flashlight (key L): one SpotLight created once
    sky: { hemi: 0.3, fogDensity: 0.02, fogColor: 0x1c130b }, // dim warm brown ambient: shapes are readable, the flashlight and lanterns do the rest
    skyForest: { hemi: 0.36, fogDensity: 0.016, fogColor: 0x111a1f }, // Whispering Forest caves: cool blue-grey, damp air (a little brighter and clearer than the desert caves)
    forestLife: { vines: 0.4, hangGrass: 0.5, floorGrass: 0.35, ferns: 36, bushes: 26, moss: 0.25, shafts: 3, fallWidth: 1.15 }, // Whispering Forest caves only (caves.js buildForestLife): amounts of growth, daylight shafts, waterfall
    lamps: { count: 3, color: 0xffa24d, intensity: 15, range: 11, near: 20 }, // lantern light pool: the nearest lanterns glow (lights are created once)
    loot: { medkit: 35, wood: 8, ammo: 6, supplies: { food: 3, water: 3 } }, // one-off finds in the caves (server action cave_loot). A medkit goes into the backpack (key G heals), the rest is used at once
    fadeMs: 380,             // black fade when going in or out
    names: { cave1: "Small cave", cave2: "Deep cave", cave3: "Ancient cave", cave4: "Sealed cave" },
    namesRuins: { cave1: "Hidden cave", cave2: "Mesa cave", cave3: "Ancient cave", cave4: "Sealed cave" }, // the Lost Civilization names its caves after its map ("Mesa", "Hidden cave")
    drip: { minSecs: 2.5, maxSecs: 6 },              // dripping water sound
    rumble: { minSecs: 16, maxSecs: 34 },            // Cave 2: something large moves somewhere in the dark
    text: {
      enter: "[E] Enter the cave", exit: "[E] Leave the cave", down: "[E] Go down the ancient stairs", up: "[E] Climb the stairs back up",
      needLight: "It is pitch dark in there. You need a light \u2014 the flashlight from the beach, or a torch.",
      flashOn: "Flashlight on", flashOff: "Flashlight off", noFlash: "You do not have a flashlight yet.",
      echo: "The sound echoes.", pool: "[E] Drink from the pool", mushroom: "[E] Pick the cave mushrooms", mushroomTaken: "Pale cave mushrooms. Edible, probably.", crate: "[E] Open the old crate", crateTaken: "Old supplies: some food and water.",
      note: "[E] Read the note", door: "[E] Examine the stone door", doorText: "A huge stone door covered in symbols. It does not move. There must be a key, or a mechanism, somewhere.",
      exhausted: "Too exhausted \u2014 rest a moment",
      notes: {
        cave1: "Scratched on the wall: \"Marks like these are carved all over the island. The deeper cave is by the cliffs.\"",
        cave2a: "A torn journal page: \"Something big lives down here. The footprints are twice the size of a man.\"",
        cave2b: "Destroyed equipment, claw marks in the stone. Something tore this camp apart.",
        cave4: "A water-stained journal page: \"Day 41. The ones we sealed in did not die. They only stopped. We rolled the stones against the mouth ourselves and swore never to open it. If you are reading this, put the rocks back.\"",
        cave3: "A carved tablet: \"Those who guard the heart of the island were not always monsters.\"",
      },
      medkit: "[E] Take the medkit", medkitTaken: "Medkit taken. Press Q and pick Medkit to heal.", medkitUsed: "Medkit used: +35 health.", medkitNone: "You have no medkit.", medkitFull: "You are already at full health.", wood: "[E] Take the old timbers", woodTaken: "Old timbers: +8 wood.", ammo: "[E] Take the ammo box", ammoTaken: "Flare ammo found!",
      fuelcan: "[E] Take the can of fuel", fuelcanTaken: "A can of fuel! The vehicle will need it.",
      pack: "[E] Search the backpack", packTaken: "Supplies: some food and water.", gun: "[E] Take the old flare gun", gunTaken: "An old flare gun, still loaded.", gunAmmo: "[E] Take the spare flares",
      rumble: "Something large moves in the dark\u2026",
    },
  },
  sealedCave: {              // the zombie cave mission (Whispering Forest only): terrain.js (boulders, the tool), caves.js (cave4), client.js (zombies), src/logic.js (what is saved)
    boulders: 7,             // boulders in the cave mouth; each strike of the Heavy Rock Breaker brings one down
    impactSecs: 0.5,         // seconds from the start of a hammer swing (it goes up) to the moment it hits the stone; the rest of strikeSecs is the recovery
    strikeSecs: 0.85,        // seconds between strikes while you stay within reach
    reach: 5.5,              // metres: step further away and the breaking pauses (press E again to carry on)
    detect: 24, giveUp: 50,  // metres: a zombie notices you inside detect and gives up when you are beyond giveUp (from its home, for the ones that guard a place)
    hit: { melee: 2, gun: 1, bane: 3 },          // damage to a zombie per spear / flare / Bane hit (their health is below)
    kinds: {                 // lightweight variations of the same body
      walker: { health: 4, speed: 1.9, bite: [8, 14], scale: 1, tint: 0x6f7a5c },
      runner: { health: 2, speed: 3.5, bite: [6, 10], scale: 0.94, tint: 0x7d6f5c },
      heavy: { health: 12, speed: 1.35, bite: [14, 22], scale: 1.2, tint: 0x5b6358 },
    },
    // The zombie bodies (public/js/entities/zombie-models.js, files in public/models/zombies/). rig "bones": a rigged body, legs = leg swing (rad), lean = forward hunch (rad), armDown = how far a T-pose arm comes
    // down, elbows = bend the forearms, bright = brightens a dark texture (all rigs). rig "shader": no skeleton, hip / knee / shoulder = heights on a unit-tall body, armX = where the arms start (half the body width), legs = leg swing (0: a long dress, the legs stay hidden).
    bodies: {
      z1: { rig: "bones", bright: 1.1, height: 1.8, legs: 0.5, lean: 0.2, elbows: true },
      z6: { rig: "bones", bright: 2.2, height: 1.88, legs: 0.5, lean: 0.2, armDown: 1.45 },
      z2: { rig: "shader", bright: 2.2, height: 1.76, legs: 0.5, lean: 0.2, hip: 0.5, knee: 0.27, shoulder: 0.8, armX: 0.11 },
      z4: { rig: "shader", bright: 2, height: 1.82, legs: 0.5, lean: 0.2, hip: 0.5, knee: 0.27, shoulder: 0.82, armX: 0.15 },
      z3: { rig: "shader", phoneTex: 256, bright: 1.6, height: 1.6, legs: 0, lean: 0.2, hip: 0.5, knee: 0.27, shoulder: 0.78, armX: 0.11 },
    },
    models: { walker: ["z1", "z2", "z4", "z3"], runner: ["z3", "z4", "z2"], heavy: ["z6", "z1"] }, // which bodies each kind picks from (by roster id, so the same zombie always looks the same)
    // The rosters, per cave. at = seconds after the last boulder falls; role: "chase" goes for you at once, "door" lingers around the cave mouth, "forest" wanders off into the woods (ang = degrees off the mouth direction, dist = metres from the mouth).
    // "inside" zombies are in the cave itself (only the Hidden cave has them): cell = a cell of the cave plan; they wake when you walk in.
    sites: {
      // Only a few come out; the rest stay in the cave (the "inside" list) until the player walks in, so the blinding spray (BALANCE.spray) is what makes exploring the cave possible.
      sealed: { cave: "cave4", zombies: [
        { id: "z0", kind: "walker", at: 1.8, role: "chase" }, { id: "z2", kind: "runner", at: 4.2, role: "chase" },
        { id: "z5", kind: "walker", at: 8, role: "door", dist: 6 },
        { id: "z8", kind: "walker", at: 13, role: "forest", ang: 40, dist: 38 },
        { id: "z9", kind: "walker", at: 15, role: "forest", ang: -75, dist: 70 }, { id: "z10", kind: "runner", at: 17, role: "forest", ang: 115, dist: 85 }, // Medium / Hard: more of them roam the land, far apart
      ], inside: [ // cells of the sealed cave's plan (caves.js planCave4): antechamber, the big main chamber, the small chamber with the cache
        { id: "z1", kind: "walker", cell: [12, 14] }, { id: "z3", kind: "walker", cell: [24, 11] }, { id: "z4", kind: "runner", cell: [30, 14] },
        { id: "z6", kind: "heavy", cell: [28, 12] }, { id: "z7", kind: "walker", cell: [27, 25] },
      ] },
      hidden: { cave: "cave1", zombies: [ // 20 zombies in all: 10 come out (sealed 6, hidden 4) and 10 live inside (sealed 5, hidden 5)
        { id: "h0", kind: "walker", at: 1.8, role: "chase" },
        { id: "h3", kind: "walker", at: 7, role: "door", dist: 6 },
        { id: "h4", kind: "runner", at: 11, role: "forest", ang: -40, dist: 60 }, { id: "h5", kind: "walker", at: 14, role: "forest", ang: 80, dist: 95 },
        ...ruinsRoam("rh", 11, 15), // Lost Civilization only: 15 come out of the Hidden cave (Medium: all of them; Hard: 15 + the 6 of the Sealed cave)
      ], inside: [
        { id: "i0", kind: "walker", cell: [14, 10] }, { id: "i1", kind: "walker", cell: [14, 5] }, { id: "i2", kind: "runner", cell: [24, 16] }, { id: "i3", kind: "heavy", cell: [26, 19] }, { id: "i4", kind: "walker", cell: [15, 10] },
        { id: "ri0", kind: "walker", cell: [13, 12], m: "ruins" }, { id: "ri1", kind: "runner", cell: [14, 3], m: "ruins" }, { id: "ri2", kind: "walker", cell: [23, 17], m: "ruins" }, // Lost Civilization only: 8 live inside the Hidden cave
      ] },
    },
    text: {
      breakerLabel: "[E] Take the Heavy Rock Breaker", breakerTaken: "Heavy Rock Breaker! It could shatter big boulders.", breakerName: "Heavy Rock Breaker", breakerDesc: "A heavy iron-headed breaker. Shatters boulders.",
      examine: "[E] Examine the boulders", noTool: "Huge boulders are wedged in the cave mouth, far too heavy to move by hand. You need something heavy to break them. The old lumber camp might have a tool.",
      breakLabel: "[E] Break the rocks", breaking: "Breaking the rocks…", paused: "You stepped back. Press E to keep breaking.", opened: "The way is open… something is moving inside.", enter: "[E] Enter the cave",
    },
  },
  spray: {                   // the blinding spray: lies in ONE random hut (terrain.js placeHuts), is used with key R (client.js), blinds the zombies in front of you (src/logic.js keeps the count)
    charges: 2,              // puffs in the can (Medium and Hard; Easy has no spray, see sprayChargesFor in difficulty.js)
    range: 8, halfAngle: 42, // metres and degrees either side of where you face: a zombie inside this cone is hit
    blindSecs: 15,           // a blinded zombie cannot see you: it stumbles about and its bites miss, then it recovers
    cooldownSecs: 0.8,
    key: "r",
    text: {
      label: "[E] Take the blinding spray", taken: "Blinding spray! Press R to spray zombies and blind them.", hint: "Blinding spray found — it should help in the zombie caves.",
      none: "The spray can is empty.", noneYet: "You have no blinding spray.", used: "Psssh! The zombies are blind.", missed: "Psssh! Nothing in front of you.",
      name: "Blinding spray", desc: "Blinds the zombies in front of you for a while.",
    },
  },
  vehicle: {                 // the escape car and the causeway it drives out on (public/js/client.js)
    bridgeLength: 300,       // metres of causeway leading off the island from the car
    bridgeWidth: 7,
    maxSpeed: 24, accel: 9, brake: 14, steer: 5.5, // m/s, m/s^2, m/s^2, m/s of sideways movement at speed
    wallBefore: 80,          // metres before the end of the causeway: a stone barrier stands across the road
    breakSpeed: 9,           // m/s: the car breaks through the barrier at this speed or more; slower and it stops against it
    landRadius: 42,          // the safe island at the end of the causeway where the car comes to rest and the game ends
    // The Lost Civilization (ruins) has a BOAT instead of the car: no causeway. When the 8 parts are in and the boat is built you sail it over open
    // water to another land (a snowy lighthouse island, nothing like the forest island's palms) and moor at its pier.
    boatMaps: ["ruins"],
    sea: {
      distance: 240,         // metres from the boat to the far island's centre, straight out to sea
      landRadius: 36,        // the far island
      maxSpeed: 8, accel: 2.4, brake: 4, turn: 0.8, // m/s, m/s^2, m/s^2, rad/s at full speed (rowing)
      half: 140,             // metres either side of the route you can sail before the sea turns you back
      launchSecs: 1.4,       // the boat slides off the beach into the water
      mooredAt: 7,           // metres from the end of the pier: the boat is moored and the game ends
    },
    boatText: {
      name: "boat",
      drive: "Hold W to row, A / D to turn. Head out to sea \u2014 the lighthouse on the far island shows the way.",
      land: "That is land \u2014 steer away and sail out to sea.",
      island: "Rocks! Go round the island and moor at its pier.",
      sea: "The open sea is too wild out there \u2014 turn back toward the lighthouse.",
      escapedSub: "Land at last \u2014 a new shore.",
      needFuel: "The boat needs a can of pitch to seal the hull \u2014 find it first.", needParts: "Need all the boat parts before you can build it",
      press: "[E] Get in the boat and row out", pressTouch: "Tap E to get in the boat and row out",
      fuelWord: "Pitch", fuelcan: "[E] Take the can of pitch", fuelcanTaken: "A can of pitch! The boat's hull needs sealing.",
    },
    text: { drive: "Hold W to drive, A / D to steer. Follow the causeway \u2014 and smash through the wall!", wall: "Too slow! Back up and drive faster to break through the wall.", crash: "CRASH! The wall breaks \u2014 keep going!", escaped: "You escaped the island!", escapedSub: "Safe at last.", back: "The storm wrecks the car on the causeway and drags you back to shore…", needFuel: "The car needs fuel \u2014 find a can of fuel first.", needParts: "Need all parts before you can build the car" },
  },
  huts: {                    // 3 small huts: storm shelter, supply hut (food + water), cache hut (ammo + a note that marks the spade). public/js/world/terrain.js
    count: 5, tries: 1400, ringMin: 16, ringMax: 62, spawn: { x: 10, z: 18 },
    minLandHeight: 0.8, maxSlope: 0.7,          // flat, dry ground under the whole footprint
    fromSpawn: 12, fromZone: 22, fromPickups: 8, fromTrees: 6, fromRocks: 4, fromWater: 8, apart: 26, // metres
    size: { w: 4.4, d: 3.8, wallH: 2.3, wallT: 0.3, door: 1.4 },
    cacheAmmo: 6, supplies: { food: 2, water: 2 },
    // Health does not come back by itself, so medkits are also found on the land: the crates (server action hut_supplies) with these ids hold `medicine` medkit(s) on top of their food and water.
    // hut-1 / hut-3 are the two supply huts; loc-* are the crates and dig spots of the landmarks (each island has some of them).
    medicineAt: ["hut-1", "hut-3", "loc-lumber", "loc-cabin", "loc-waterfall", "loc-quarry", "loc-caravan"], medicine: 1,
    landMedkits: { one: 18, two: 28 }, // loose medkits lying on the land (ids med-0, med-1, ...): more when two play
    text: {
      medLabel: "[E] Take the medkit", medTaken: "Medkit found. Press Q and pick Medkit to heal.",
      stormEnter: "A storm shelter — stay inside and storms can't hurt you.", supplyEnter: "A supply hut — someone left a crate here.", cacheEnter: "An abandoned cache hut.",
      stormSafe: "The walls hold — the storm can't reach you in here.",
      supplyLabel: "[E] Open the supply crate (food, water + a medkit)", supplyTaken: "You found food and water!",
      ammoLabel: "[E] Take the ammo", ammoTaken: "Flare ammo found!",
      noteLabel: "[E] Read the scribbled note", noteRead: "\"The digging tool is out there — I marked it.\" A \"?\" now shows the spade on your map.",
    },
  },
  audio: {                   // every audio number (client.js audio graph, terrain.js footsteps). Buses: sfx / footsteps / creatures / ambience go through one muffling filter and a limiter; music goes straight to the master
    defaults: { version: 3, master: 1, music: 0.6, sfx: 0.85, foot: 0.55, breath: false }, // slider defaults (saved in localStorage "hf:audio")
    limiter: { threshold: -12, knee: 8, ratio: 10, attack: 0.003, release: 0.25 }, // stops overlapping sounds from clipping
    muffle: { hz: 700, ambienceMult: 0.6, rampSecs: 0.3 }, // inside a shelter or hut the outside world is dull and quieter
    reverb: { secs: 3.4, send: { cave1: 0.34, cave2: 0.48, cave3: 0.6 }, tone: { cave1: 2600, cave2: 1900, cave3: 3200 } }, // wet level and brightness of the cave echo (small cave dry, ancient halls big)
    step: { gain: 0.055, sprintMult: 0.95, nightMult: 1.05, pitchJitter: 0.1, variants: 10, minGap: 0.13, fallbackMult: 1.7 }, // variants per surface; fallbackMult: a timer step is forced if the animation gives none for this many nominal intervals
    cloth: { gain: 0.015, packEvery: [7, 15] }, // clothing swish every step, a backpack clink every few steps
    jump: { gain: 0.25, landGain: 0.4, heavyFrom: 1.4 }, // landing power above heavyFrom adds a heavy thud
    breath: { below: 28, gain: 0, periodSlow: 3.6, periodFast: 1.2, recoverySecs: 7 }, // breathing starts under this stamina and fades slowly after resting
    ambience: {
      forest: { wind: 0, windHz: 600, crickets: 0.012, leavesEvery: [12, 26] },
      ruins: { wind: 0, windHz: 360, creakEvery: [28, 60] },
      // inside a cave the world goes quiet and close: everything is dulled (hushHz), the music bed is turned down (musicMult), water drips now and
      // then, and the first thing you hear on stepping in is your own echo (text.echo in BALANCE.caves)
      cave: { creatureEvery: [35, 75], gain: 0.2, hushHz: 5200, musicMult: 0.35, dripEvery: [2.5, 7], dripGain: 0.05 }, // faint far-off creature sounds in caves 2 and 3
    },
  },
  camera: {
    keyTurnRate: 1.9,        // rad/s for the R key (fallback look when pointer lock is unavailable)
    dragSensitivity: 0.0026, // right-mouse drag look
  },
};

// The Hollow Warden's story stage for a given day: shared by the server rules (src/logic.js) and the client (public/js/entities/warden.js).
// The part's name as the player sees it on this map (the Lost Civilization builds a rowing boat, so its parts are oars, planks and so on).
export function partNameFor(map, i) {
  const p = BALANCE.parts[i]; if (!p) return "Part";
  return BALANCE.vehicle.boatMaps.includes(map) && p.boat ? p.boat.name : p.name;
}
export function wardenStageFor(day, escaped) {
  if (escaped) return "escaped";
  return day >= BALANCE.warden.stage.stirringFromDay ? "stirring" : "trapped";
}
