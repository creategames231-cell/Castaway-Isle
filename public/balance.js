// Tunables for the new survival / onboarding rules. Imported by the browser (public/client.js) AND the server rules (src/logic.js),
// so a number changed here changes both. Pre-existing constants that were not touched live where they always did.
export const BALANCE = {
  map: {
    scale: 1.5,              // LIVE value: the island is this many times larger than the original 150 m map. Every radius, count and mesh size that depends on island size reads this. client.js sets it from `scales` when a world is built.
    scales: { forest: 2.2, ruins: 2.8 }, // island size per map (Lost Civilization is the bigger desert island)
    creatureLeash: 75,       // a night creature further than this from the player is moved to a spot spawnRing away (so the big map never leaves the player alone)
    spawnRing: [26, 40],     // night creatures appear this far from the player (min, max metres), on land
    minimapRange: 72,        // metres shown on the minimap (was 60 on the small map)
  },
  parts: [                   // the 5 vehicle parts (same on both islands; the vehicle is a boat on the forest island and a car on the ruins). Index = the "part-N" id the server stores.
    { name: "Battery", short: "battery", ring: [10, 26], hint: "Easy to find, close to where you washed up." },
    { name: "Engine part", short: "engine", ring: [24, 40], hint: "Look around the wreckage further out." },
    { name: "Wheel", short: "wheel", ring: [34, 50], hint: "Somewhere past the old camps." },
    { name: "Fuel component", short: "fuel", ring: [46, 60], hint: "Far from the start; you will need to explore." },
    { name: "Starter / alternator", short: "starter", ring: [54, 64], ringRuins: [3, 10], hint: "The hardest one. Look in the oldest ruins." }, // ruins: hidden on the ancient central plaza
  ],
  time: {
    startTime: 0.3,          // time of day when a run starts (0..1)
    nightStart: 0.75,        // time of day when night begins
    day1DaylightSecs: 240,   // real seconds from landing to the first dusk-into-night (4 min). Later days are 120 s long (logic.js SEC_PER_DAY)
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
  exit: {
    pillarHeight: 170,       // tall pillar of light on the exit, visible from anywhere on the island
    pillarRadius: 0.9,
    pillarOpacityIdle: 0.16, // before all parts are found
    pillarOpacityReady: 0.42,
    compassIconSize: 17,
    minimapIconSize: 9,
  },
  warden: {                  // Day 7 guardian (public/warden.js). Every Warden number lives here; nothing in it runs on days 1-6.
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
    detect: { alertRadius: 9, alertExitExtra: 3, graceSecs: 1.2, windupRadius: 4.2, observeDot: 0.5, minApproach: 2.8 },
    attack: { windupMs: 900, strikeMs: 380, hitAt: 0.45, reach: 5.0, cooldownSecs: 4, damageMin: 18, damageMax: 28, damageCap: 30 },
    move: { stalkSpeed: 1.3, returnSpeed: 2.2, cooldownBackSpeed: 1.4, leashMargin: 6, turnRate: 3.5, homeArrive: 0.6 },
    enrage: { secs: 6, speedMult: 1.2, chaseSpeed: 2.6, range: 40 }, // after the cache is taken
    difficulty: {            // by G.level: 1 Calm Shores, 2 Restless Isle, 3 Storm's Fury
      1: { detect: 0.85, stalk: 0.8, windup: 1.15, cooldown: 1.25, damage: 0.9 },
      2: { detect: 1.0, stalk: 1.0, windup: 1.0, cooldown: 1.0, damage: 1.0 },
      3: { detect: 1.1, stalk: 1.15, windup: 0.9, cooldown: 0.85, damage: 1.05 },
    },
    health: 8,               // hits from the Warden's Bane needed to kill it (no other weapon can hurt it)
    hunt: { enabled: true, speed: 5.0, loseRange: 45, loseSecs: 10 }, // loses track if the player is > loseRange away (or sheltered) for loseSecs
    body: { scaleX: 1.55, scaleY: 1.3 }, // overall size: roughly 3.8 m tall and very bulky
    patrol: { speed: 2.0, pauseSecs: 3, waypoints: 8, ringMin: 20, ringMax: 52, arrive: 1.5, stuckSecs: 1.5, scanRate: 0.7 },
    sight: { range: 24, fovDot: 0.25, nearRadius: 7, torchMult: 1.4 }, // sees the player in a cone ahead (fovDot ~ +-75 deg) up to range, hears within nearRadius; a lit torch at night = easier to spot // once it wakes it hunts the player anywhere on land (walk 4.0, sprint 7.5); shelters still protect
    bane: {                  // the hidden weapon that can kill it
      minFromSpawn: 30, campClear: 10, itemClear: 8, relicClear: 6, tries: 600, territoryClear: 6,
      reach: 4.4, dot: 0.3, staggerMs: 600, rearmGraceMs: 1200,
      label: "[E] Take the Warden's Bane",
      hint: "Ordinary weapons can't hurt it — find the hidden Bane blade!",
      shrugText: "It shrugs off ordinary weapons!", tookText: "Warden's Bane — only this can hurt the Warden!", fallenText: "The Hollow Warden has fallen!",
    },
    cache: { ammo: 10, offsetMin: 4, offsetMax: 6 }, // paid through the normal pickup_ammo action
    clues: { count: 10, ringInset: 0.6, poleHeight: 1.5 },
    eye: { patrol: 0.9, hidden: 0, alert: 1.3, stalk: 1.5, windup: 2.4, strike: 2.6, cooldown: 0.9, nightMult: 1.35, spriteSize: 0.15, fadeRate: 5, size: 0.075 },
    eyeColor: { calm: [1.0, 0.5, 0.08], hunting: [1.0, 0.03, 0.02], redRate: 4 }, // dim amber while it patrols, burning red the moment it has noticed you
    arms: { left: 1.32, right: 1.05, claw: 1.25 }, // length multipliers: the arms are long and uneven, the hands nearly drag
    aura: { count: 7, size: 5.2, opacity: 0.55, orbitSecs: 16, groundSize: 7.5, groundOpacity: 0.5 }, // dark fog around it
    dust: { count: 40, ratePerSec: 26, life: 1.2, size: 0.6, color: 0x7a6548, rise: 0.9, spread: 1.1 }, // kicked up by its feet while it walks
    fear: {
      heartbeatRange: 30, bpmFar: 54, bpmNear: 132, heartbeatGain: 0.4,  // lub-dub heartbeat from 30 m, faster and louder as it closes in
      vignetteRange: 15, vignetteMax: 0.95,                              // red-black screen edges from 15 m
      shakeRange: 9, shakeMag: 0.12,                                    // light continuous camera shake when it is close
    },
    huntText: "Its eyes burn red \u2014 it is hunting you! Run, hide in a shelter, or find the Warden's Bane.",
    deathText: "The Hollow Warden caught you. Its eyes glow red once it hunts \u2014 a lit torch lets it spot you from further away, and only the Warden's Bane can hurt it.",
    anim: {
      postureRate: 2.4, windRate: 8, breatheHz: 0.8, breatheAmp: 0.012, phaseRate: 3.4, stepSwing: 0.45, kneeLift: 0.5, armSwing: 0.12,
      vineHz: 1.3, vineAmp: 0.12, vineMoveBoost: 0.12,
      crouchThigh: 0.95, uprightThigh: 0.32, crouchKnee: 1.7, uprightKnee: 0.8, legUneven: 0.12,
      crouchLean: 1.0, uprightLean: 0.38, headDown: 0.5, headUp: -0.2, armHidden: 0.6, armAlive: 0.12,
      windLean: -0.5, windArm: 2.4, windHeadTilt: 0.3, strikeLean: 0.9, strikeArm: 0.3, lunge: 0.6, cooldownSlump: 0.18,
    },
    audio: {
      humRange: 24, humGain: 0.07, humPeriodSecs: 2.0, humFreq: 52,
      beatBpm: 66, beatGain: 0.3, creakGain: 0.16, rustleGain: 0.12, growl: 0.9, whooshGain: 0.35, stompGain: 0.35, stompRange: 30,
    },
  },
  torch: {                   // night survival: a buried torch + a hidden digging tool (public/terrain-visuals.js)
    light: { color: 0xffa94d, range: 28, intensity: 60, flicker: 0.25, dayLevel: 0.6, nightLevel: 0.2, height: 1.9, ahead: 3.4 }, // dayLevel / nightLevel: atmosphere light at which the torch is off / full
    place: { tries: 600, minLandHeight: 0.8, shovelFromSpawn: 25, moundFromSpawn: 35, moundFromShovel: 25, clear: 8 },
    digSecs: 2.5, digCancelDist: 3.2, tickMs: 420,
    digCreatureDist: 7,      // digging stops if any creature (or the Warden) comes this close to the player
    spadeHint: { range: 20, pulseHz: 1.4, glowMin: 0.12, glowMax: 0.4 }, // within this many metres the unfound spade shows as a faint "?" on the minimap / compass and its glow pulses
    dust: { color: 0x8a6a44, count: 10 },
    text: {
      hint: "Nights are dark. A torch lies buried on this island \u2014 find a digging tool, then look for disturbed earth.",
      shovel: "You found a spade! A faint ring on the map marks freshly disturbed earth \u2014 dig there.",
      shovelLabel: "[E] Take the spade",
      noShovel: "The earth is freshly turned\u2026 you need something to dig with.",
      needShovel: "[E] Disturbed earth \u2014 you need a digging tool",
      digLabel: "[E] Dig here", digging: "Digging\u2026", digStopped: "You stopped digging.",
      dugUp: "You dug something up!", digInterrupted: "Something is coming — you stopped digging!", torchLabel: "[E] Take the torch",
      torch: "Torch found! It lights the night \u2014 but the Warden can see the light too.",
    },
  },
  zones: {                   // fixed areas on both islands (public/zones.js). a = angle in degrees (x = cos a, z = sin a), r = distance from the island centre in unscaled metres (multiplied by map.scale). The player always starts at (10, 18).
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
      },
      ruins: {
        shipwreck: { a: 75, r: 66, shore: 0.3, pad: 17 },
        camp: { a: 185, r: 58 },        // oasis camp
        wreckage: { a: 155, r: 56 },
        hidden: { a: 120, r: 57 },
        settlement: { a: 265, r: 56 },  // old sandstone settlement
        cliffs: { a: 330, r: 58 },      // a mesa
      },
    },
    parts: { camp: "Battery", wreckage: "Engine part", settlement: "Wheel" }, // which area holds which part (BALANCE.parts name); the Fuel component and the Starter are in the caves (BALANCE.caves.parts)
    text: {
      found: { shipwreck: "The wreck on the beach", camp: "An abandoned expedition camp", wreckage: "Wreckage in the forest", settlement: "An old abandoned settlement", cliffs: "The cliffs", hidden: "A hidden cave entrance", circle: "An ancient stone circle" },
      sealed: "The entrance is sealed. Something heavy blocks the way — maybe later.",
      sealedLabel: "[E] Examine the entrance",
      flashlightLabel: "[E] Search the crate", flashlight: "A flashlight! It will light the dark places.", crateEmpty: "Nothing else useful in the crate.",
    },
    names: {                 // shown next to the area marker on the minimap and compass (places only; food, water and weapons are not labelled)
      forest: { shipwreck: "Beach wreck", camp: "Camp", wreckage: "Wreckage", settlement: "Settlement", cliffs: "Cliffs", hidden: "Hidden cave", circle: "Stone circle" },
      ruins: { shipwreck: "Beach wreck", camp: "Oasis camp", wreckage: "Wreckage", settlement: "Old village", cliffs: "Mesa", hidden: "Hidden cave" },
    },
    exitName: "Vehicle",    // label on the exit marker (the broken vehicle next to the beach wreck)
    discoverRadius: 15,      // metres: the first time you get this close, the area is announced
  },
  caves: {                   // three caves under the island (public/caves.js). Each is a separate dark level far away from the island; the player is moved there and back.
    cell: 1.8,               // metres per grid cell
    scale: 2,                // every cell of a plan becomes scale x scale cells: tunnels are at least 2 cells (3.6 m) wide and the chambers are big
    origin: { x: 4000, z: 4000, gap: 300 }, // where the caves live in the world (far outside the island); cave i starts at x + i * gap
    radius: 0.4,             // the player is kept this far from the walls
    entrances: { hidden: "cave1", cliffs: "cave2" }, // island entrance -> cave. Cave 3 is reached by the ancient stairs at the far end of Cave 2
    parts: { cave2: "Fuel component", cave3: "Starter / alternator" }, // which cave holds which vehicle part (Cave 1 holds the can of fuel)
    flash: { color: 0xfff1d2, intensity: 170, range: 50, angle: 0.55, penumbra: 0.55, key: "l" }, // the flashlight (key L): one SpotLight created once
    sky: { hemi: 0.3, fogDensity: 0.02, fogColor: 0x1c130b }, // dim warm brown ambient: shapes are readable, the flashlight and lanterns do the rest
    lamps: { count: 3, color: 0xffa24d, intensity: 15, range: 11, near: 20 }, // lantern light pool: the nearest lanterns glow (lights are created once)
    loot: { medkit: 35, wood: 8, ammo: 6, supplies: { food: 3, water: 3 } }, // one-off finds in the caves (server action cave_loot). A medkit goes into the backpack (key G heals), the rest is used at once
    fadeMs: 380,             // black fade when going in or out
    names: { cave1: "Small cave", cave2: "Deep cave", cave3: "Ancient cave" },
    drip: { minSecs: 2.5, maxSecs: 6 },              // dripping water sound
    rumble: { minSecs: 16, maxSecs: 34 },            // Cave 2: something large moves somewhere in the dark
    text: {
      enter: "[E] Enter the cave", exit: "[E] Leave the cave", down: "[E] Go down the ancient stairs", up: "[E] Climb the stairs back up",
      needLight: "It is pitch dark in there. You need a light \u2014 the flashlight from the beach, or a torch.",
      flashOn: "Flashlight on", flashOff: "Flashlight off", noFlash: "You do not have a flashlight yet.",
      pool: "[E] Drink from the pool", mushroom: "[E] Pick the cave mushrooms", mushroomTaken: "Pale cave mushrooms. Edible, probably.", crate: "[E] Open the old crate", crateTaken: "Old supplies: some food and water.",
      note: "[E] Read the note", door: "[E] Examine the stone door", doorText: "A huge stone door covered in symbols. It does not move. There must be a key, or a mechanism, somewhere.",
      exhausted: "Too exhausted \u2014 rest a moment",
      notes: {
        cave1: "Scratched on the wall: \"Marks like these are carved all over the island. The deeper cave is by the cliffs.\"",
        cave2a: "A torn journal page: \"Something big lives down here. The footprints are twice the size of a man.\"",
        cave2b: "Destroyed equipment, claw marks in the stone. Something tore this camp apart.",
        cave3: "A carved tablet: \"Those who guard the heart of the island were not always monsters.\"",
      },
      medkit: "[E] Take the medkit", medkitTaken: "Medkit taken. Press G to heal.", medkitUsed: "Medkit used: +35 health.", medkitNone: "You have no medkit.", medkitFull: "You are already at full health.", wood: "[E] Take the old timbers", woodTaken: "Old timbers: +8 wood.", ammo: "[E] Take the ammo box", ammoTaken: "Flare ammo found!",
      fuelcan: "[E] Take the can of fuel", fuelcanTaken: "A can of fuel! The vehicle will need it.",
      pack: "[E] Search the backpack", packTaken: "Supplies: some food and water.", gun: "[E] Take the old flare gun", gunTaken: "An old flare gun, still loaded.", gunAmmo: "[E] Take the spare flares",
      rumble: "Something large moves in the dark\u2026",
    },
  },
  vehicle: {                 // the escape car and the causeway it drives out on (public/client.js)
    bridgeLength: 300,       // metres of causeway leading off the island from the car
    bridgeWidth: 7,
    maxSpeed: 24, accel: 9, brake: 14, steer: 5.5, // m/s, m/s^2, m/s^2, m/s of sideways movement at speed
    text: { drive: "Hold W to drive, A / D to steer. Follow the causeway out of the island!", back: "The storm wrecks the car on the causeway and drags you back to shore…", needFuel: "The car needs fuel \u2014 find a can of fuel first.", needParts: "Need all parts before you can build the car" },
  },
  huts: {                    // 3 small huts: storm shelter, supply hut (food + water), cache hut (ammo + a note that marks the spade). public/terrain-visuals.js
    count: 3, tries: 900, ringMin: 16, ringMax: 62, spawn: { x: 10, z: 18 },
    minLandHeight: 0.8, maxSlope: 0.7,          // flat, dry ground under the whole footprint
    fromSpawn: 12, fromZone: 22, fromPickups: 8, fromTrees: 6, fromRocks: 4, fromWater: 8, apart: 26, // metres
    size: { w: 4.4, d: 3.8, wallH: 2.3, wallT: 0.3, door: 1.4 },
    cacheAmmo: 6, supplies: { food: 2, water: 2 },
    text: {
      stormEnter: "A storm shelter — stay inside and storms can't hurt you.", supplyEnter: "A supply hut — someone left a crate here.", cacheEnter: "An abandoned cache hut.",
      stormSafe: "The walls hold — the storm can't reach you in here.",
      supplyLabel: "[E] Open the supply crate (food + water)", supplyTaken: "You found food and water!",
      ammoLabel: "[E] Take the ammo", ammoTaken: "Flare ammo found!",
      noteLabel: "[E] Read the scribbled note", noteRead: "\"The digging tool is out there — I marked it.\" A \"?\" now shows the spade on your map.",
    },
  },
  camera: {
    keyTurnRate: 1.9,        // rad/s for the Q / R keys (fallback look when pointer lock is unavailable)
    dragSensitivity: 0.0026, // right-mouse drag look
  },
};
