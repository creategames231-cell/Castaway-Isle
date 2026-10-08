# Castaway Isle: project overview

The single place that describes the game as it is **now** and how it got here. Update it with every change (see section 10).

| | |
|---|---|
| **Project** | Castaway Isle: single-player 3D survival game, runs in the browser |
| **Stack** | Three.js client, Node.js + `ws` server, plain JavaScript (ES modules), no build step |
| **Branch** | `ar/feat/castaway-island-updates` (main branch: `master`) |
| **Last updated** | 2026-10-08, covers everything up to commit `26ef434` |
| **Status** | In active development; no automated tests in the repo |

**Related docs:** `README.md` (setup, written for the original local copy), `CHANGELOG.md` (Phase 1 notes only), `AUDIT.md` (code audit from before Phase 1). Where they disagree with this file, the code and this file win (see "Known doc drift" at the end).

**How this file was made:** written on 2026-10-08 from the repo's docs, `balance.js`, `src/logic.js`, the git history and the file structure and comments of the client files. `client.js`, `terrain-visuals.js` and `warden.js` were not read line by line, so feature details in section 5 come from their comments and commit messages. Treat anything surprising as "check the code".

## Contents
1. [What the game is](#1-what-the-game-is)
2. [How to run it](#2-how-to-run-it)
3. [Architecture](#3-architecture)
4. [Game rules](#4-game-rules-server-srclogicjs)
5. [Features, by area](#5-features-by-area)
6. [Controls](#6-controls)
7. [Change log](#7-change-log)
8. [Testing and debugging](#8-testing-and-debugging)
9. [Known issues and risks](#9-known-issues-and-risks)
10. [How to maintain this file](#10-how-to-maintain-this-file)

---

## 1. What the game is

A single-player, third-person 3D survival game that runs in the browser. You are washed up on an island. You gather wood, food and water, build shelters before night and storms, fight off creatures that come out at night, and either **escape** (find 5 parts, build a boat or car at the exit, board it) or **survive all 7 days**. Day 7 adds a boss, the **Hollow Warden**.

It began as a local copy of the hosted game *Castaway Isle* (castaway-isle.higgsfield.app) with the backend replaced by a small Node server. Everything since the first commit has been added on top of that.

### Choices at the start of a run
| Choice | Options |
|---|---|
| Castaway | `castaway` (male) or `castaway2` (female). The female model has no run clip (different skeleton); sprint is a faster walk plus lean. |
| Island | **Whispering Forest** (boat parts) or **Lost Civilization** (ruins with terraces, car parts) |
| Difficulty | **1 Calm Shores**, **2 Restless Isle**, **3 Storm's Fury** (never ends; the boat is torn apart, you can only survive) |

### Win and lose
- **Win:** board the vehicle (levels 1 and 2), or survive past day 7 (levels 1 and 2). Storm's Fury has no ending.
- **Lose:** health reaches 0 (creature bites, storm without shelter, starvation, thirst, the Warden).
- Best run is stored in the browser (`localStorage`, key `castaway.best`). The tutorial on/off preference is stored under `castaway.tutorial`.

---

## 2. How to run it

```bash
npm install
npm run fetch-models   # one time: downloads the .glb models into public/models/ (most are already committed)
npm start              # http://localhost:8787
```
Needs Node 18+ and internet access while playing (Three.js loads from the unpkg CDN). `render.yaml` is the Render hosting config. `PORT` env var overrides 8787.

URL options:
| URL | Effect |
|---|---|
| `?room=name` | Use a different server room (default `main`) |
| `?debug=1` | Enables `window.__dbg` test hooks (see section 8). Does not exist in normal play. |
| `?warden=1` | Client-side only: shows Day 7 at night so the Warden spawns |

---

## 3. Architecture

```
server.js              HTTP static server for public/ + WebSocket server at /ws/<room>
src/logic.js           The authoritative rules (setup / validateAction / applyAction / isGameOver / viewFor)
public/balance.js      Tunables, imported by BOTH the browser and src/logic.js
public/index.html      HUD markup, all CSS (incl. mobile), menu / How to Play / pause screens
public/client.js       The game client (~4150 lines): scene, input, audio, HUD, creatures, combat, tutorial, menu scene
public/terrain-visuals.js   Ground/water/atmosphere visuals, shoreline limit, footsteps, torch + spade system, huts (~2000 lines)
public/warden.js       The Day 7 Hollow Warden and the Warden's Bane weapon (~630 lines)
public/models/*.glb    castaway, castaway2, castaway-running, castaway_withgun, creature, tree, pillar, menu-castaway(2)
fetch-models.js        Downloads the model binaries from the hosted site
```

**Client/server split.** The server owns the numbers that decide win/lose: the day clock, hunger/thirst/stamina, health, storms, resource counts, shelters, relics, ammo. The client does movement, camera, animation, AI for creatures and the Warden, and asks the server to apply actions (`gather`, `consume`, `take_damage`, …). The client sends a `tick` action with `dt`, `sprinting`, `resting`, `sitting`, `inShelter`. The server broadcasts the full state after every action. One seat per room: the newest tab takes the seat and older tabs become spectators.

Things that live only on the client (not in the server state): the spade, the torch, the Warden's Bane (`G.hasShovel`, `G.hasTorch`, `G.hasBane`), the Warden itself, creature positions and health, hut crates (the server only records `hutsLooted`).

Wire protocol: in `{type:"join",playerId}`, `{type:"action",action}`, `{type:"reset"}`; out `{type:"state", status, seats, you, connected, view, result, meta}` and `{type:"error"}`.

### Where to change things
| I want to change… | Edit |
|---|---|
| Any number (day length, damage, Warden, huts, torch, map size) | `public/balance.js` |
| A rule (costs, drain, storms, win/lose) | `src/logic.js` |
| Menus, HUD, CSS, How to Play text | `public/index.html` |
| Movement, combat, creatures, tutorial, minimap, audio | `public/client.js` |
| Terrain, water, sky details, torch, spade, huts | `public/terrain-visuals.js` |
| The Warden or the Bane | `public/warden.js` |

---

## 4. Game rules (server, `src/logic.js`)

- **Clock:** a normal day is 120 s (`SEC_PER_DAY`). A run starts at time 0.3. Night is time >= 0.75 or < 0.18. **Day 1 daylight lasts 240 s** (`BALANCE.time.day1DaylightSecs`) so a new player can finish the tutorial and a shelter before the first dusk. `nightIn` (seconds to dusk) is sent to the client for the warning banner.
- **Survival drain:** hunger empties in 1800 s, thirst in 600 s. Sprinting costs 10 stamina/s, walking regenerates 2/s, resting 7/s, sitting 13/s. At 0 hunger you lose 4 hp/s, at 0 thirst 5 hp/s. Sitting heals 0.35/s; being well fed and watered heals 0.15/s.
- **Costs:** gather uses 12 stamina and gives +4 wood / +3 food / +3 water. Shelter costs 18 wood, spear 15 wood. Eating needs 3 food (restores 28 hunger), drinking needs 8 water (restores 32 thirst). Eating by a fire gives a 1.5x bonus. Dodge costs 15 stamina.
- **Storms** (per difficulty): warning, then storm, 3.2 hp/s unless sheltered. Surviving 8 s inside a shelter ends the storm early.

| Level | Max single hit | First storm | Between storms | Storm length |
|---|---|---|---|---|
| 1 Calm Shores | 20 | 540 s | 170 s | 35 s |
| 2 Restless Isle | 26 | 110 s | 130 s | 45 s |
| 3 Storm's Fury | 45 | 30 s | 15 s | 75 s |

- **Calm Shores protections:** every bite is 70% of normal (`calmShoresDamageMult`), and creature hits cannot take health below 6 from landing until the end of night 1 (`firstNight`). This also covers day 1 because the water guards bite in daylight.
- **Hit cooldown:** the server ignores damage within 2 s of the last hit.
- **Vehicle parts:** 5 per island (`find_artifact`, ids `part-0`..`part-4`): Battery, Engine part, Wheel, Fuel component, Starter / alternator (`BALANCE.parts`; the server message names the part). With all 5, `build_boat`, then `board_boat` wins (level 3 refuses).
- **Huts:** `hut_supplies` gives +2 food and +2 water once per hut (`hutsLooted`).

---

## 5. Features, by area

### World and visuals
- Two islands generated from noise heightmaps: forest (Whispering Forest, 1.5x the original 150 m map) and ruins (Lost Civilization: a desert island with stepped terraces, stairs, walls, dunes, cacti and sea stacks, 2.0x). Size per map is `BALANCE.map.scales`. Trees, bushes, water, rubble, vines, fountains, pillars, statues and wall chunks are placed per map; ground clutter is instanced.
- `terrain-visuals.js` adds: world-space ground detail shader, swaying grass, drifting clouds, sparkling water with depth colour/fresnel/foam, pollen, birds/butterflies/falling leaves, contact-shadow blobs, light colour grading and vignette, a **Low / Medium / High** quality setting, a shoreline push-back (you can wade in but never walk out over open water), and surface-aware footsteps.
- Day/dusk/night/storm sky colours and lighting are blended in `updateSky`. Nights are dark. A live 3D sunset beach with both castaways sits behind the main menu.

### Player
- Walk 4.0 / sprint 7.5 m/s with smooth acceleration, **jump** (Space), **dodge dash** (Ctrl/Alt: 15 stamina, 1.2 s cooldown, i-frames), sit and rest (C).
- Body turns toward travel direction; idle pose with a stretch every 8-14 s; 0.2 s cross-fades between idle, walk and run.
- Camera: third-person; over-the-shoulder aim camera while holding the gun. Fallback look when pointer lock fails: hold a mouse button and drag, or Q / R.
- Mobile: joystick, drag-look, on-screen buttons, responsive HUD.

### Items and weapons
| Item | How you get it | Notes |
|---|---|---|
| Flare gun | Pickup on the map (tall beam of light) | 10 rounds, raycast shots with aim assist (26 m), 600 ms cooldown, crosshair hit flash |
| Ammo | Ammo boxes (+5) and the cache hut (+6) | |
| Spear | Craft with V at 15 wood | Unlimited, melee range 3.2 m, lunge and knockback; used when the gun is empty |
| Spade | Lies somewhere on the island | Needed to dig. Within 20 m a faint pulsing "?" shows on the minimap and compass |
| Torch | Dig it up at the disturbed earth (hold E, 2.5 s) | Lights the night (forward light, flicker). A lit torch also makes the Warden spot you from further away |
| Warden's Bane | Hidden on the island (Day 7) | The only weapon that hurts the Warden |

Weapons are shown in the hand (hand-bone attach). **X** switches weapon, **H** holsters/draws it into the rucksack, **J** stows/takes out the torch. The rucksack, spear, gun and torch are 3D models built from primitives. Digging stops if any creature gets within 7 m.

### Creatures
- Spawn at night (and water guards in daytime). Pulsing red eye glow, one warning growl at 16 m, growls panned toward the creature. Attacks telegraph with a 450 ms wind-up and 2.2 s cooldown.
- Night creatures spawn 26-40 m from the player and are moved back near the player if they are further than 75 m (so the big map never leaves you alone). They retreat and despawn when the storm clears.
- **Danger radar:** creatures within 25 m show as pulsing red dots on the minimap plus a screen-edge arrow. Nothing is shown beyond 25 m. A fear vignette and heartbeat build as they close in.

### Day 7: the Hollow Warden (`warden.js`)
- A ~3.8 m tall guardian built from 55 primitives. It **patrols** the island along a waypoint loop (speed 2.0) and sees the player in a forward cone up to 24 m, hears within 7 m. A lit torch at night makes it easier to spot.
- State machine: PATROL → ALERT (1.2 s grace) → STALK/hunt (speed 5.0, eyes turn red) → WINDUP (900 ms telegraph) → STRIKE (18-28 damage, capped at 30) → COOLDOWN (backs away). It loses track if you are > 45 m away or sheltered for 10 s. Shelters protect you.
- Ordinary weapons do nothing ("It shrugs off ordinary weapons!"). The **Warden's Bane** kills it in 8 hits. Clues (poles) around the island point toward the Bane. A cache of 10 ammo near its territory enrages it for 6 s when taken.
- Difficulty scales detection, stalk speed, wind-up, cooldown and damage per level.
- Fear effects: heartbeat from 30 m, screen vignette from 15 m, camera shake under 9 m, low hum, dust kicked up by its feet, dark fog aura.

### Huts (3 per world)
Placed on flat dry ground away from spawn, pickups, trees and water, each at least 26 m apart:
- **Storm hut:** no storm damage while inside.
- **Supply hut:** a crate with food and water (once).
- **Cache hut:** ammo plus a scribbled note that marks the spade on the map.
The roof hides while you are inside. A simple wall push stops you walking through (open doorway).

### HUD and feedback
- High-contrast stats with icons, low-stat flash, weapon panel with ammo, compass bar with markers, minimap with discovery markers, "unexplored zone" hint after 75 s of play.
- **Toasts:** one queue, 2.5 s max each, duplicates merged ("x2").
- **Dusk warning:** pulsing banner and low horn 60 s before night.
- **Exit:** a 170 m pillar of light, bigger compass and minimap icon, "Parts 0/5 . Exit: 84 m SE" line.
- Pickup bursts, floating "+N" text, sprint flash, denied-action buzz, hit flash and camera feedback.
- Day summary card after each day, final stats screen, best run saved.
- Audio is fully synthesised (no sound files): ambient loop, tension loop, storm, thunder, footsteps, sfx.

### Tutorial
Guided start with world markers and an objective tracker: gather wood → collect water and drink → find food and eat → build a shelter before night. Skippable with T or in Settings. Warns if you build a shelter on the wrong side of a camp spot.

### Escape
When all 5 parts are found, the exit spot gets a beacon. Press B there to build the boat/car, E to board. A look-back cinematic plays (boat visible first, then the island).

---

## 6. Controls

| Key | Action |
|---|---|
| W A S D / arrows | Move |
| Mouse | Look (click to lock pointer) |
| Shift | Sprint |
| Space | Jump |
| Ctrl / Alt | Dodge dash |
| E | Interact (gather, pick up, dig, take, open, board) |
| 1 / 2 | Eat / Drink |
| B | Build shelter / vehicle |
| V | Craft spear |
| F / left click | Attack |
| X | Switch weapon |
| H | Holster or draw weapon |
| J | Stow or take out torch |
| C | Sit and rest |
| Q / R | Turn camera (fallback) |
| T | Skip tutorial |
| Esc / Menu | Pause |

---

## 7. Change log

Newest first. Format: **Added** (new), **Changed** (existing behaviour or numbers), **Fixed** (bugs). Commit hashes are on branch `ar/feat/castaway-island-updates`. Put new entries at the top under "Unreleased" until they are committed.

### Unreleased
- **Added** `overview.md` (this file): one project overview and change log, kept up to date with every change.
- **Changed** the rucksack on the player's back now follows the reference image (olive canvas, brown leather pocket and back straps, two metal flasks, bedroll) and is smaller (`RUCKSACK_SCALE = 0.7` in `client.js`); stowed weapon offsets scale with it.
- **Changed** Lost Civilization is now a **desert** island and **bigger** (scale 2.0, was 1.5; the forest island stays 1.5). Warm sand and red-ochre ground with dry scrub instead of green moss, wind-blown dunes beyond the terraces, cacti, bleached dead trees, sandstone stacks standing in the sea, a dusty warm haze in daylight. Island size is now per map (`BALANCE.map.scales`, set when a world is built; the live value is `BALANCE.map.scale`); palms and boulders on the ruins now spread over the real island size, and the "unexplored" hint covers the whole island.
- **Changed** the 5 vehicle parts (both islands) are now the parts from the gameplay-loop document: **Battery, Engine part, Wheel, Fuel component, Starter / alternator** (`BALANCE.parts`). Each has its own 3D model, the prompt and server message use its name ("Found the Battery (1/5)"), and each sits in its own direction and distance band, from near the start (battery) to far away (fuel component, starter). On Lost Civilization the starter is hidden on the ancient central plaza. How to Play and the story text mention the new parts.
- **Fixed** jump pose: legs swung sideways (to the left) instead of tucking forward, and arms/torso rolled sideways, because the pose rotated bones about their local X axis, which is the forward axis on the `castaway` rig. Bones are now posed about the model's own left-right and forward axes, read from the skeleton bind pose (`applyJumpPose`, `setBoneQ`, `boneAxisQ` in `client.js`). Checked with screenshots of both characters at the top of a jump.

### 2026-10-07: world scale, huts and a harder Warden (`26ef434`)
- **Added** 3 huts per world (storm, supply, cache), see section 5.
- **Added** a faint pulsing "?" on the minimap and compass within 20 m of the unfound spade; digging can be cancelled.
- **Added** `?debug=1` test hooks (`window.__dbg`, section 8).
- **Changed** the island is 1.5x larger (`map.scale`); minimap range 60 m to 72 m; night creatures are moved back near the player beyond 75 m.
- **Changed** the Warden is scarier: bigger body, fear effects (heartbeat, vignette, camera shake), dust and fog aura, hunts the player across the island.
- **Fixed** Calm Shores day 1: water guards could kill a new player in daylight. Bites are now 70% of normal and health cannot drop below 6 until the end of night 1.

### 2026-10-06: torch and hand-held gear (`539f1d5`, `802e724`)
- **Added** a buried torch plus a hidden spade (find the spade, then dig at the disturbed earth).
- **Added** 3D torch, hand-held gun / spear / torch, a rucksack, holster key **H**, torch key **J**, a forward torch light.
- **Added** a roaming Warden (patrols and hunts) and the hidden Warden's Bane.
- **Changed** nights are darker; the main menu is now a golden-hour scene; the new-game screen is restyled.
- **Changed** removed the glow and rings around objectives.

### 2026-10-04: Day 7 and movement (`f31399f`)
- **Added** the Day 7 Hollow Warden and the hidden Bane weapon.
- **Added** jump (Space) and weapon switch (X).
- **Changed** graphics polish pass.

### 2026-10-03: Phase 1 fixes, combat feel, menu (`722eb63` and earlier that day)
- **Added** over-the-shoulder aim camera and + crosshair with the gun, aim assist (26 m).
- **Added** dodge dash (Ctrl/Alt), idle animation with cross-fades, smooth acceleration, sprint FOV, pickup beams.
- **Added** spear lunge and knockback, weapon panel with ammo count, gun crosshair hit flash.
- **Added** live 3D sunset-beach main menu with fast first paint.
- **Added** Phase 1 (see `CHANGELOG.md`): dusk warning, danger radar, creature eye glow, exit pillar, toast queue, 3 gathers per tree, mouse-drag / Q / R camera fallback.
- **Changed** the body now turns toward travel direction; the crosshair ended as a 3 px white dot.
- **Fixed** night 1 was unwinnable (first storm and creature hits killed unsheltered new players).
- **Fixed** the server gives the seat to the newest tab, so a stale tab cannot lock you out.

### 2026-10-02: first features on top of the local copy (`14685d8` to `4fd7fa2`)
- **Added** guided tutorial, compass bar, minimap with discovery markers, exploration hint.
- **Added** day summary card, final stats, best run saved in the browser; larger HUD with low-stat flash; phone layouts.
- **Added** creature attack telegraphing, threat direction arrow, fear vignette and heartbeat; pickup bursts and floating "+N" text.
- **Added** terrain variation, instanced ground scatter, sky gradient, fog; running character model.
- **Added** escape look-back cinematic; creatures retreat when the storm clears; a storm ends after 8 s sheltered.
- **Added** `render.yaml` (Render hosting) and How to Play in the pause menu.
- **Changed** hunger and thirst drain slower; sprint stamina easier.
- **Fixed** 2 s freezes when picking up parts or ammo; trees and bushes now vanish only after the server confirms.
- **Reverted** several attempts at a held-gun pose and a `_withgun` model swap; the hand-bone attach stayed.
- `14685d8`: initial commit, a local copy of the hosted game.

### Balance values that differ from older docs
Day 1 daylight is now **240 s** (`CHANGELOG.md` says 420 s). Later days are **120 s** (older docs say 180 s). Calm Shores first storm is 540 s.

---

## 8. Testing and debugging

- `?debug=1` exposes `window.__dbg` with: `G`, `torch()`, `height`, `exit()`, `nodes()`, `camps()`, `pos()`, `huts`, `pickups()`, `parts()`, `warden()`, `wardenState()`, `send(msg)`, `creatures()`, `camera()`, `setCam(fn)`, `key(k)`, `skipToDay(n, night)`, `tpTo(x, z)`, `giveAll()`, `spawnWarden(dist)`. `skipToDay` and the Warden/Bane/torch overrides are client-side only; the server stays authoritative.
- Earlier work used a headless Chrome bot (`bot.mjs`, puppeteer-core). It is not in the repo.
- Not tested so far: real phones, real GPU frame rates, audio by ear.

---

## 9. Known issues and risks

- If *New Game* is clicked before `creature.glb` finishes loading, the water guards stay as black boxes.
- A spear-kill test assertion occasionally flakes on slow frames (timing only).
- Female character has no run clip.
- `client.js` is one 4000+ line file; it will be split into modules when a change needs it.
- Balance feel (day 1 length, first-night health floor, hut contents) are guesses until a real playtest.
- The Calm Shores first storm at 540 s is a core-rule change from the original game.
- State is in memory only: restarting the server loses the run.

---

## 10. How to maintain this file

Whenever you add, change or remove anything in the game:

1. Update the relevant section above (rules, features, controls, architecture) so it describes the game **as it is now**.
2. Add a bullet (**Added** / **Changed** / **Fixed**) under "Unreleased" in section 7. When the work is committed, move it under a dated heading with the commit hash.
3. If a number changed, update it here and in `public/balance.js`. Note it under "Balance values that differ from older docs" if an older doc quotes the old number.
4. Add new keys to section 6, new URL options to section 2, new debug hooks to section 8.
5. Move fixed items out of section 9 and add new known issues.
6. Bump "Last updated" at the top.

---

## Known doc drift (other files)

- `README.md` still says the game is a plain local copy with "nothing different" from the hosted one, lists only 5 models, and omits `balance.js`, `warden.js` and `terrain-visuals.js`.
- `CHANGELOG.md` and `AUDIT.md` quote day 1 = 420 s and day = 180 s; the code now uses 240 s and 120 s. Their client.js line counts (~3500) are also out of date.
