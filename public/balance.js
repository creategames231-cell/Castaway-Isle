// Tunables for the new survival / onboarding rules. Imported by the browser (public/client.js) AND the server rules (src/logic.js),
// so a number changed here changes both. Pre-existing constants that were not touched live where they always did.
export const BALANCE = {
  time: {
    startTime: 0.3,          // time of day when a run starts (0..1)
    nightStart: 0.75,        // time of day when night begins
    day1DaylightSecs: 420,   // real seconds from landing to the first dusk-into-night (7 min). Later days are still 180 s long (logic.js SEC_PER_DAY)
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
  camera: {
    keyTurnRate: 1.9,        // rad/s for the Q / R keys (fallback look when pointer lock is unavailable)
    dragSensitivity: 0.0026, // right-mouse drag look
  },
};
