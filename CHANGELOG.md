# Changelog

## Phase 1: fix what is broken (uncommitted, awaiting review)

### Rules (server, `src/logic.js`; numbers in `public/balance.js`)
- Day 1 daylight lasts **420 s** (7 min) instead of 81 s. Later days stay 180 s. The server now also sends `nightIn` (seconds to dusk).
- Calm Shores: the first storm moved from 180 s to **540 s** (it killed unsheltered new players before the first dusk).
- Calm Shores night 1: creature hits can no longer take health below **6** (they still harass and drain). Other levels and later nights unchanged.

### Client
- **Dusk warning**: 60 s before night a pulsing banner ("Night falls in 49s, build a shelter!"), a low horn and a toast.
- **Danger radar**: creatures within 25 m show as pulsing red minimap dots and drive the red screen-edge arrow (it used to stop at 9 m). Nothing is shown beyond 25 m. The hit-direction arrow was already there and is kept.
- **Creatures at night**: red glow sprite around the eyes (visible from far away), one short warning growl when a creature first comes within 16 m, growls are now stereo-panned toward the creature.
- **Exit**: 170 m tall faint pillar of light (brighter once all parts are found), larger glowing compass icon, larger minimap icon, "Parts 0/5 . Exit: 84 m SE" line.
- **Toasts**: single queue, max 2.5 s each, duplicates merged ("x2"), urgent hints replace the current one, hidden when empty.
- **Wood**: each tree gives 3 gathers (shrinks after each); the gather prompt shows `(2 left) . wood 8/18`; the shelter prompt shows `wood 8/18`.
- **Camera fallback**: hold a mouse button and drag when pointer lock is unavailable, or turn with **Q** / **R**. Listed in How to Play. Touch drag look already worked and was verified.
- Fix found by the test run: the new glow sprite broke gun raycasts (`Sprite.raycast` needs a camera). Sprites are now excluded from raycasts.

### How I tested this
- `bot.mjs`: a headless Chrome (puppeteer-core) bot plays a whole run with the real game code: gather (3 gathers per tree), drink, eat, build shelter (tutorial reaches "complete"), craft spear, night + creature fight, find 5 parts, build the vehicle, board and escape. Passes on Whispering Forest / Calm Shores and Lost Civilization / Restless Isle, 0 JS errors, 0 stuck states.
- Night-1 scenario: 5 creatures attack an unsheltered player for 35 s: Calm Shores bottoms out at 6 hp and survives; Restless Isle (control) dies as before.
- Dusk banner/horn verified at `nightIn` ~49 s; toast expiry (2.5 s) verified; Q/R and right-drag look verified; touch drag verified at 390x844, 360x640, 844x390 with no HUD overlap.
- All earlier suites (weapon panel, crosshair/melee, movement, dodge, animation, both characters) re-run: 0 failures.
- Not tested: real phones, real GPU frame rates, audio by ear (the horn / panned growl are synthesised and only checked for errors).

### Top 3 remaining risks
1. **Balance feel**: 7-minute day 1 and night-1 floor of 6 hp are my guesses; a real playtest may want shorter day 1 or a higher floor. All in `balance.js`.
2. **Storm timing**: moving the Calm Shores first storm to 540 s is a core-rule change (not in the brief); Restless Isle and Storm's Fury still start storms at 110 s / 30 s.
3. **Spec vs. existing keys**: the brief asked for arrow keys to look, but arrows already strafe. I used Q / R instead so no existing control changed.
