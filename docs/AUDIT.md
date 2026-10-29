# Castaway Isle: code audit

Snapshot taken before Phase 1 (branch `ar/feat/castaway-island-updates`).

## What exists

A single-player 3D survival game. Three.js client, a small Node `ws` server that owns the rules.

| File | Lines | Role |
|---|---|---|
| `server.js` | ~190 | HTTP static server for `public/` and a WebSocket server (`/ws/<room>`). One seat per room; the newest tab takes the seat, older tabs become spectators. Runs `src/logic.js`. |
| `src/logic.js` | ~290 | **Authoritative rules**: `setup`, `validateAction`, `applyAction`, `viewFor`. Day clock, hunger/thirst/stamina drain, storms, shelter / spear / boat costs, damage. The client never imports it. |
| `public/js/core/balance.js` | new | Tunables for the Phase 1 rules. Imported by **both** the browser and `src/logic.js`. |
| `public/js/client.js` | ~3500 | Everything on the client (see map below). |
| `public/index.html` | ~470 | HUD markup, all CSS (incl. mobile media blocks), menu / How to Play screens. |
| `public/models/*.glb` | | `castaway`, `castaway2`, `castaway-running`, `creature`, menu models. |

## client.js function map (by area)

- **Terrain / helpers**: `islandHeight`, `forestHeight`, `ruinsHeight`, `fbm`, `terrainColor`, `rnd`, `softHide`, `shadowify`.
- **Audio** (all synthesised, no files): `ensureAudio`, `playNoiseBurst`, `playTone`, `startAmbientLoop`, `startTensionLoop`, `startStormLoop`, `sfx*` (incl. new `sfxDusk`, `sfxGrowlAt`), `updateAudio`.
- **Characters / animation**: `loadCharacterTemplate`, `buildLocomotion`, `setLocomotion`, `updateLocomotionFx`, `setBoneOffset`, `attachCharacterModel`, `createPlayer`, `updateFacing`.
- **Creatures**: `createCreature`, `getCreatureGlowMat`, `animateCreatureBob`, `tickAttack` (450 ms wind-up, 2.2 s cooldown), `spawnCreatures` (night only), `updateCreatures`, `spawnGuards` / `updateGuards` (water guards).
- **World**: `buildWorld`, `placeNode`, `placeArtifact`, scatter (`buildScatter`), props (`create*`), camp spots, `createBoatBeacon`, new `createExitPillar`.
- **Player**: `updateMovement` (accel 12 / decel 16, walk 4.0, sprint 7.5), `triggerDodge`, `updateCamera`, `updateHeldWeapon`.
- **Combat**: `fireGun` (raycast, 600 ms cooldown), `meleeAttack` (range 3.2, lunge, knockback), `triggerAttack`, `sendDamage`.
- **HUD**: `updateHud`, `updateWeaponPanel`, `updateToasts` / `pushToast` / `showHint`, `updateThreat` (screen-edge red wedge), `updateFear`, `drawCompass`, `updateMinimap`, `updateBoatWaypoint`, `floatText`, `trackGains`.
- **Tutorial**: `startTutorial`, `tutorialState`, `updateTutorial` (4 steps: wood, water, food, shelter), markers.
- **Run stats**: `RUN`, `DAYSTATS`, `showDaySummary`, `finishRun`, best run in localStorage.
- **Menu / flow**: `showScreen`, pause menu, live 3D menu scene, `connect` / `send` (WebSocket), `animate` main loop.

## Rules at a glance (src/logic.js)

- Day = 180 s (`SEC_PER_DAY`); night when time >= 0.75 or < 0.18. Run starts at time 0.3.
- Gather: stamina -12, +4 wood / +3 food / +3 water. Shelter 18 wood. Spear 15 wood. Eat needs 3 food, drink 8 water. Dodge 15 stamina.
- Storm (level 1): first at 180 s, 35 s long, 3.2 hp/s unsheltered. Hits: clamp `maxHit` (20 / 26 / 45), 2 s server cooldown.

## What was broken (found before and during Phase 1)

| # | Problem | Cause | Status |
|---|---|---|---|
| 1 | Night 1 unwinnable | Night began 81 s after landing (clock starts at 0.3 of a 180 s day); first storm at 180 s killed an unsheltered player (up to 112 damage); unarmed creature hits up to 20 | **Fixed**: day 1 daylight = 420 s, first Calm Shores storm moved to 540 s, creatures cannot drop health below 6 on night 1 (Calm Shores) |
| 2 | No creature danger indicator on the minimap | `updateMinimap` never plotted creatures; the edge wedge only reached 9 m | **Fixed**: pulsing red dots + edge arrow within 25 m, nothing beyond |
| 3 | Attacker hard to see at night | Small eyes, silent approach, non-directional growl | **Fixed**: red glow sprite on the eyes, one warning growl at 16 m, growls panned to the creature |
| 4 | Exit hard to find | Beacon only appeared after all parts; 11 px compass icon | **Fixed**: 170 m pillar, 17 px glowing compass icon, "Exit: 84 m SE" in the HUD |
| 5 | Toasts lingered 10+ s | The server `message` stays until replaced | **Fixed**: one queue, 2.5 s cap, duplicates merged |
| 6 | Wood economy | One gather deleted the tree (5 trees per shelter) | **Fixed**: 3 gathers per tree, prompt shows `wood 8/18` |
| 7 | Camera needed pointer lock | Only `mousemove` under lock | **Fixed**: mouse drag fallback + Q / R keys (touch look already worked) |

## Known remaining issues / risks

- If *New Game* is clicked before `creature.glb` finishes loading, the water guards stay as black boxes.
- Headless stability test flake: a spear-kill assertion occasionally fails on slow frames (timing only).
- Female character has no run clip (different skeleton): sprint = faster walk + lean.
- `client.js` is one 3500-line file; splitting into modules is planned only when a phase needs it.
