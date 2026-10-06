// Tunables for the new survival / onboarding rules. Imported by the browser (public/client.js) AND the server rules (src/logic.js),
// so a number changed here changes both. Pre-existing constants that were not touched live where they always did.
export const BALANCE = {
  time: {
    startTime: 0.3,          // time of day when a run starts (0..1)
    nightStart: 0.75,        // time of day when night begins
    day1DaylightSecs: 240,   // real seconds from landing to the first dusk-into-night (4 min). Later days are 120 s long (logic.js SEC_PER_DAY)
    duskWarnSecs: 60,        // "night is coming" banner + sound this long before night starts
  },
  calmShores: {
    firstStorm: 540,         // was 180 s: an unsheltered new player died to the storm (3.2 hp/s for up to 35 s) before the first dusk. 540 s = morning of day 2
  },
  firstNight: {              // Calm Shores only: creatures harass and drain but cannot finish the run on night 1
    level: 1,
    minHealth: 6,            // creature hits never take health below this during night 1
    endsAtTime: 0.28,        // night 1 is over this far into day 2
  },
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
    eye: { patrol: 0.8, hidden: 0, alert: 1.2, stalk: 1.4, windup: 2.4, strike: 2.6, cooldown: 0.5, nightMult: 1.35, spriteSize: 0.12, fadeRate: 5 },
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
    text: {
      hint: "Nights are dark. A torch lies buried on this island \u2014 find a digging tool, then look for disturbed earth.",
      shovel: "You found a spade! A faint ring on the map marks freshly disturbed earth \u2014 dig there.",
      shovelLabel: "[E] Take the spade",
      noShovel: "The earth is freshly turned\u2026 you need something to dig with.",
      needShovel: "[E] Disturbed earth \u2014 you need a digging tool",
      digLabel: "[E] Dig here", digging: "Digging\u2026", digStopped: "You stopped digging.",
      dugUp: "You dug something up!", torchLabel: "[E] Take the torch",
      torch: "Torch found! It lights the night \u2014 but the Warden can see the light too.",
    },
  },
  camera: {
    keyTurnRate: 1.9,        // rad/s for the Q / R keys (fallback look when pointer lock is unavailable)
    dragSensitivity: 0.0026, // right-mouse drag look
  },
};
