# Changelog

## Escape fix and random lock code (uncommitted)
- **Escape on Storm's Fury:** the game used to wreck the car at the end of the causeway on the hardest difficulty, which left no way out (and since surviving no longer wins, no way to win). Every difficulty can now be escaped. If the server does not answer at the gate the client retries once and then brings you back to the car with a clear message.
- **Lock code is random every run** (server, `select_level` / reset). The three digits are on the waterfall note, the radio tower log and the hidden-cave note (ruins: dry riverbed, watchtower, hidden cave). The code never leaves the server: the client only receives the digit of a note it has picked up (`noteDigits`), and the keypad asks the server (`solve_code`). The parts list shows LOCK CODE with the digits found so far.
- **Clearer part hints:** Battery / Engine / Wheel say where they are; the fuel component, starter, spark plugs, rudder / steering wheel and toolkit each get their own hint once the matching note is read.
- **Interaction picks the nearest pickup** (it used to pick the first in a list, so a note next to a toolbox could not be chosen).

## Bug-fix pass (uncommitted)
- **Win rules:** surviving no longer wins; only driving the repaired vehicle off does. Day 1 = 4 min, later days = 5 min (`balance.js time`). Hunger / thirst slowed for the longer game.
- **Server:** parts behind a lock are refused until the lock is open; notes / keys are an allow-list; the keypad code is checked by the server (`solve_code`); ids are validated.
- **Warden:** walls and locked doors of the new places block it and its claw; it steers round obstacles and gives up a target when wedged.
- **Continue** button on the main menu (the server keeps the run); "Play in this tab instead" when another tab holds the seat; spectator tabs no longer spam the server.
- **Minimap / big map:** names never overlap (they move, or are skipped); the Warden's cell is off the cave map until its door breaks.
- **Vehicle shell** shows spark plugs, steering wheel and toolkit. Props at the new places block the player. Watchtower: hit while on top = you are brought down.
- **Audio defaults version:** saved volume sliders are reset once when the defaults change.

## Phase 3A: bigger islands, new places, 8 parts (uncommitted, awaiting review)
- **Islands**: Whispering Forest 2.2 -> 3.2, Lost Civilization 2.8 -> 3.8 (`map.scales`). Object counts grow with scale * sqrt(scale / baseScale). Shelter spots 4 -> 6, huts 3 -> 5.
- **Bug fixed on the way**: the desert island's pillar meshes had a fixed capacity of 24 (the stone walls 520, rubble 260); on the bigger island they overflowed and blanked the whole frame. Capacities now follow the number of items.
- **12 new places** (`zones.js`, `balance.js zones.maps`): forest: lumber camp, research station, hunter's cabin (locked), swamp (mud slows you, drains stamina, mud footsteps), waterfall, radio tower. Ruins: collapsed temple, buried library, quarry (a pit), watchtower (climb to the lookout), dry riverbed (a carved channel), caravan wreck.
- **8 parts** (was 5): + Spark plugs, Steering wheel / rudder, Toolkit. Gated parts: the cabin needs the key from the lumber camp, the station / library need a 3-digit code made of digits in notes found around the island. Notes and keys are saved on the server (`items`, action `collect_item`).
- **HUD**: "VEHICLE PARTS n/8" panel on the right: found parts are ticked, the others show a hint only after you read the note that explains them.
- Server: `artifactsTotal` = number of parts, `items`, `collect_item`, swamp stamina drain (`inSwamp` in the tick).

## Phase 2: audio (uncommitted, awaiting review)
- **Footsteps** (`terrain-visuals.js`): 7 pre-rendered variants per surface (forest leaves, grass, dirt/gravel, sand, rock, ruins stone, dry cave, wet cave, shallow water, wood floors in huts, mud ready but no mud exists in the game). Rendered once, never per step; a variant never repeats within 3 steps; random pitch/level; clothing swish every step, backpack clink every few steps. Steps follow the walk/run animation (foot bones coming down), with a timer fallback; none while standing or in the air.
- **Movement sounds**: jump swish, landing (heavier with impact), splash in shallow water, breathing when stamina is low (fades slowly after resting; toggle in Settings).
- **Audio graph** (`client.js`): separate buses (music, effects, footsteps, creatures, ambience) with Master / Music / Sound effects / Footsteps sliders (saved), a limiter, one shared noise buffer, audio starts on the first click / key / touch.
- **Environment**: forest wind, leaf gusts and night crickets; ruins wind and stone creaks; cave echo (small cave dry, ancient halls big); far-off creatures in caves 2 and 3; outside sounds muffled inside a shelter or hut. Warden and creature sounds use the creature bus.
- All numbers in `balance.js` under `audio`.

## Hollow Warden, phase 1: story, escape and hunt (uncommitted, awaiting review)
- **Server**: `wardenStage` (trapped / stirring / escaped), escape reason, Warden hp and dead flag are saved in the game state; new actions `warden_door`, `warden_hit`, `destroy_shelter`; test action `debug` only when the server runs with `CASTAWAY_DEBUG=1`.
- **New `public/warden-story.js`**: signs while it is sealed in (door glow / shake, dust, scratching, growls, claw marks, footprints, branches, fences, carcasses, roars, silent birds, eyes), the escape scene, the door interaction.
- **`caves.js`**: breakable stone door, the Warden's cell behind it, claw marks, ceiling dust, door collision.
- **`warden.js`**: the Warden walks out of the cliffs cave and hunts with sight / hearing / memory, searches, checks and breaks shelters, waits outside caves, is slowed by trees and cave mouths, flinches from a torch, is slowed / lured by flares; heavy footsteps with camera jolts, breathing, growls, red fog.
- **`balance.js`**: all new numbers under `warden.stage / escape / atmosphere / senses / search / track / shelter / cave / squeeze / defend / fxHunt`.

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
