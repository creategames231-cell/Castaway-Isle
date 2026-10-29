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

**How this file was made:** written on 2026-10-08 from the repo's docs, `balance.js`, `src/logic.js`, the git history and the file structure and comments of the client files. `client.js`, `terrain.js` and `warden.js` were not read line by line, so feature details in section 5 come from their comments and commit messages. Treat anything surprising as "check the code".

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
public/js/core/balance.js      Tunables, imported by BOTH the browser and src/logic.js
public/index.html      HUD markup, all CSS (incl. mobile), menu / How to Play / pause screens
public/js/client.js       The game client (~4150 lines): scene, input, audio, HUD, creatures, combat, tutorial, menu scene
public/js/world/terrain.js   Ground/water/atmosphere visuals, shoreline limit, footsteps, torch + spade system, huts (~2000 lines)
public/js/entities/warden.js       The Day 7 Hollow Warden (the zombie boss model, `models/zombies/boss.glb`) and the Warden's Bane weapon
public/js/entities/zombie-models.js The sealed-cave zombies' bodies (`models/zombies/z1..z6.glb`): loading, walk and bite
public/js/world/caves.js        The three caves: plans, geometry, props, going in and out, flashlight
public/zones.js        Fixed areas on both islands: beach wreck, abandoned camp, wreckage, settlement, stone circle, cliffs with sealed cave entrances
public/models/*.glb    castaway, castaway2, castaway-running, castaway_withgun, creature, tree, pillar, menu-castaway(2)
fetch-models.js        Downloads the model binaries from the hosted site
```

**Client/server split.** The server owns the numbers that decide win/lose: the day clock, hunger/thirst/stamina, health, storms, resource counts, shelters, relics, ammo. The client does movement, camera, animation, AI for creatures and the Warden, and asks the server to apply actions (`gather`, `consume`, `take_damage`, …). The client sends a `tick` action with `dt`, `sprinting`, `resting`, `sitting`, `inShelter`. The server broadcasts the full state after every action. One seat per room: the newest tab takes the seat and older tabs become spectators.

Things that live only on the client (not in the server state): the spade, the torch, the Warden's Bane (`G.hasShovel`, `G.hasTorch`, `G.hasBane`), the Warden itself, creature positions and health, hut crates (the server only records `hutsLooted`).

Wire protocol: in `{type:"join",playerId}`, `{type:"action",action}`, `{type:"reset"}`; out `{type:"state", status, seats, you, connected, view, result, meta}` and `{type:"error"}`.

### Where to change things
| I want to change… | Edit |
|---|---|
| Any number (day length, damage, Warden, huts, torch, map size) | `public/js/core/balance.js` |
| A rule (costs, drain, storms, win/lose) | `src/logic.js` |
| Menus, HUD, CSS, How to Play text | `public/index.html` |
| Movement, combat, creatures, tutorial, minimap, audio | `public/js/client.js` |
| Terrain, water, sky details, torch, spade, huts | `public/js/world/terrain.js` |
| The fixed areas (where they are, what they contain), cliffs, sealed caves, flashlight crate | `public/zones.js` (positions and texts in `BALANCE.zones`) |
| The Warden or the Bane | `public/js/entities/warden.js` |

---

## 4. Game rules (server, `src/logic.js`)

- **Clock:** a normal day is 120 s (`SEC_PER_DAY`). A run starts at time 0.3. Night is time >= 0.75 or < 0.18. **Day 1 daylight lasts 240 s** (`BALANCE.time.day1DaylightSecs`) so a new player can finish the tutorial and a shelter before the first dusk. `nightIn` (seconds to dusk) is sent to the client for the warning banner.
- **Survival drain:** hunger empties in 1800 s, thirst in 600 s. Sprinting costs 3.5 stamina/s (~28 s from full), walking regenerates 3/s, resting 7/s, sitting 13/s. At 0 hunger you lose 4 hp/s, at 0 thirst 5 hp/s. Sitting heals 0.35/s; being well fed and watered heals 0.15/s.
- **Costs:** gather uses 12 stamina and gives +4 wood / +3 food / +3 water. Shelter costs 18 wood, spear 15 wood. Eating needs 3 food (restores 28 hunger), drinking needs 8 water (restores 32 thirst). Eating by a fire gives a 1.5x bonus. Dodge costs 15 stamina.
- **Storms** (per difficulty): warning, then storm, 3.2 hp/s unless sheltered. Surviving 8 s inside a shelter ends the storm early.

| Level | Max single hit | First storm | Between storms | Storm length |
|---|---|---|---|---|
| 1 Calm Shores | 20 | 540 s | 170 s | 35 s |
| 2 Restless Isle | 26 | 110 s | 130 s | 45 s |
| 3 Storm's Fury | 45 | 30 s | 15 s | 75 s |

- **Calm Shores protections:** every bite is 70% of normal (`calmShoresDamageMult`), and creature hits cannot take health below 6 from landing until the end of night 1 (`firstNight`). This also covers day 1 because the water guards bite in daylight.
- **Hit cooldown:** the server ignores damage within 2 s of the last hit.
- **Vehicle parts:** 5 per island (`find_artifact`, ids `part-0`..`part-4`): Battery, Engine part, Wheel, Fuel component, Starter / alternator (`BALANCE.parts`; the server message names the part). With all 5 parts **and the can of fuel** (`hasFuel`, found in Cave 1), `build_boat` builds the car, then `board_boat` (after driving out the causeway) wins (level 3 refuses).
- **Huts:** `hut_supplies` gives +2 food and +2 water once per hut (`hutsLooted`).

---

## 5. Features, by area

### World and visuals
- Two islands generated from noise heightmaps: forest (Whispering Forest, 1.5x the original 150 m map) and ruins (Lost Civilization: a desert island with stepped terraces, stairs, walls, dunes, cacti and sea stacks). Both were made a little bigger again: forest 1.8x, desert 2.4x of the original 150 m map (`BALANCE.map.scales`). Trees, bushes, water, rubble, vines, fountains, pillars, statues and wall chunks are placed per map; ground clutter is instanced.
- `terrain.js` adds: world-space ground detail shader, swaying grass, drifting clouds, sparkling water with depth colour/fresnel/foam, pollen, birds/butterflies/falling leaves, contact-shadow blobs, light colour grading and vignette, a **Low / Medium / High** quality setting, a shoreline push-back (you can wade in but never walk out over open water), and surface-aware footsteps.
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

### The Hollow Warden: story and hunt (`warden-story.js`, `warden.js`)
- **Story stage (server, `src/logic.js`)**: `wardenStage` = trapped (days 1-3) → stirring (days 4-6) → escaped. Also saved: escape reason, Warden hp, dead flag. It is freed by the first enabled rule in `BALANCE.warden.escape.rules`: the 3rd vehicle part, forcing the stone door (two [E] presses in cave 3), or the start of Day 7. Server actions: `warden_door`, `warden_hit`, `destroy_shelter`.
- **Trapped / stirring (`warden-story.js`)**: the Ancient Cave's stone door glows red through its cracks, shakes, dust falls, claw marks on cave walls (`caves.js`), growls and scratching near the caves. Days 4-6 add huge footprints, broken branches and fences, dead animals, distant night roars, birds that go silent, and glimpses of eyes. Nothing attacks.
- **Escape**: camera shake, stone cracking, two roars, music sting, red flash and banner; the door breaks apart (the Warden's cell behind it opens). After `emergeDelaySecs` the Warden walks out of the cave under the cliffs. Freed before Day 7 it is weaker at first (`escape.earlyScale`).
- **Hunt**: ~3.8 m guardian built from 55 primitives. Senses: sight cone (shorter at night / storm, longer with a lit torch or the flashlight), hearing (walking 7 m, sprinting 30 m, flares 40 m), memory of the last known spot. States: EMERGE → PATROL (roams, pulled towards you) / ALERT → STALK → WINDUP → STRIKE → COOLDOWN; lost you → SEARCH → CHECK a shelter → POUND (breaks it; weaker shelters sooner; server removes it); you in a cave → GUARD (waits outside, never goes in). Never gives up for good (`hunt.persistent`). STRIKE is 18-28 damage (cap 30). Shelters protect you until they are broken.
- **Defence**: a lit torch held close makes it flinch and slow; a flare that hits it slows and blinds it; a flare landing nearby lures it away; trees / rubble and cave mouths slow it; sprinting costs stamina (3.5/s).
- Ordinary weapons do nothing ("It shrugs off ordinary weapons!"). The **Warden's Bane** kills it in 25 hits (it has 100 health and each hit takes 4; `BALANCE.warden.health` / `bane.damage`). Clues (poles) around the island point toward the Bane. A cache of 10 ammo near its territory enrages it for 6 s when taken.
- Difficulty scales detection, stalk speed, wind-up, cooldown and damage per level.
- Fear effects: heartbeat from 30 m, screen vignette from 15 m, camera shake under 9 m (each heavy step jolts the camera under 16 m), deep breathing and growls, red-tinted fog, low hum, dust kicked up by its feet, dark fog aura.

### Areas (both islands, `zones.js`)
Fixed places (same every game, `BALANCE.zones.maps`), each on a levelled pad. Every place is on the minimap and compass with its name from the start (the hidden cave only after you find it); the first time you get within 15 m it is also announced.

| Area | Forest | Desert (Lost Civilization) | Contains |
|---|---|---|---|
| Beach / shipwreck | shore, south | shore, south | hull ribs, mast, crates; the **flashlight** crate; the **broken vehicle / exit** sits just inland |
| Abandoned camp | west | oasis camp, west | tents, cold fire, table, flag; the **Battery** |
| Wreckage | west | west | crashed vehicle, scorch mark, tracks; the **Engine part** |
| Old settlement | north | north | ruined houses, well, cart; the **Wheel** |
| Cliffs / mesa | north-east | north-east | a raised plateau with a steep face (cannot be walked up) and one long gentle ramp; the big entrance to the **Deep cave** at its foot |
| Hidden cave | south-west | south-west | boulders with a crevice and a carved marker: the entrance to the **Small cave** |
| Stone circle | east (forest only) | the central plaza (already there) | standing stones, runed altar (scenery) |

- The player still starts at (10, 18). Trees, rocks, pickups and huts keep out of the areas. Pressing E at a cave entrance goes into the cave (see Caves below).
- Cliff faces are rock-coloured and stop the player (slopes steeper than `steepBlock`); only the ramp climbs to the top.
- Scenery in the areas is walk-through (like the rest of the island), except the cliff terrain itself.

### Caves (both islands, `caves.js`)
Each cave is its own level built far away from the island (BALANCE.caves.origin); entering moves the player there with a black fade, leaving moves the player back to just outside the entrance. Flat floor, walls are the edges of a grid plan (the same grid is the collision and the minimap).

| Cave | Entrance | What is in it |
|---|---|---|
| Small cave (safe) | the Hidden cave | tunnels, a water pool (drink), cave mushrooms (food), an old crate (food + water), old timbers (wood), a medkit, lanterns, runes, a note |
| Deep cave | the big cliff entrance | narrow tunnels, a chamber with skeletons and expedition gear, an old flare gun, ammo, a backpack, timbers, a medkit, torn journal pages, very large footprints, a distant rumble, the **Fuel component**, ancient stairs down |
| Ancient cave | stairs at the end of the Deep cave | stone halls with pillars, statues, an altar, ruins, a medkit, a backpack, ammo, a carved tablet, a **locked stone door** |

Need a light to go in (flashlight, key L, or a lit torch). Medkits are carried (G heals), timbers add wood at once. Inside: black sky, dim ambient, flashlight / torch only, dripping sounds. No creatures, no Warden, storms cannot reach you; hunger and thirst still run. The compass shows only the cave name and the minimap shows the cave plan with an "Exit" marker.

#### Whispering Forest cave look (`caves.js`, forest only)
Only the **look** of the three caves on Whispering Forest changed. The grid plans, entrances, collision (`caveClamp`), marks, pickups, lanterns, the Warden's door and the Lost Civilization caves are untouched; nothing added below blocks the player and **no light is added** (three.js recompiles every shader when the light count changes).

| What | How | Where |
|---|---|---|
| Grey rock | grey wall / floor / ceiling palette (`palette()`, `mapId === "forest"`); walls use 7 subdivisions with two octaves of lumps and ledges, darker and wetter towards the floor and deeper in, lighter near the way out | `buildMesh` |
| Moss | vertex-colour moss on the lower and upper part of walls (more near the daylight), mossy patches and wet dark patches on the floor, grey boulders with moss clumps, bluish puddles | `buildMesh`, `buildDecor` |
| Hanging growth | instanced tapered vines + leaf tufts and hanging grass blades from the ceiling edges, grass tufts and ferns along the floor edges, moss clumps (amounts: `BALANCE.caves.forestLife`; the ancient hall only gets ~35 %) | `buildForestLife` |
| Daylight | 3 cracks in the roof with an additive blue-white shaft under each (small and deep cave only), cooler arch at the entrance, cool blue-grey fog and ambient (`BALANCE.caves.skyForest`, used by `caveSky()` in client.js) | `buildForestLife`, `client.js` |
| Waterfall | next to each cave's pool (small + deep cave): water comes from an opening between elevated rocks above dark wet rock, two scrolling streak layers, a basin with spreading ripple rings, foam, wet rocks, mist sprites and a thin stream into the pool you drink from; the rush of water gets louder as you come close | `buildForestWaterfall`, `updateForestWater` |

Assets: all procedural (canvas textures for the streaks and the pool, instanced primitives); materials are `K.mat` / `K.basic` from the kit, geometry from `K.geo`. Everything is created in `buildCaves`, so the shaders are compiled behind the loading spinner (`warmUp`). Cost: ~1000 extra instances per cave, no extra draw calls beyond a handful of instanced meshes.

### The sealed cave and the zombies (Whispering Forest only; `BALANCE.sealedCave`)
A fourth cave, separate from the Small, Deep and Ancient caves (the Deep and Ancient caves and the Warden behind the stone door are unchanged). The **Hidden cave** (the Small cave) is now sealed the same way: its mouth is blocked by the same boulders, needs the same Heavy Rock Breaker, and has its own zombie escape (8 zombies, ids `h0` to `h7`) plus **4 zombies inside the cave** (`i0` to `i3`, standing on cells of the cave plan, awake only while you are in that cave, chasing within 13 m, moving by the cave walls). Nothing else inside the Hidden cave changed. State: `hiddenOpen`, `hiddenEvent`.

**Look of the three Whispering Forest cave entrances** (after `public/assets/caves.jpg`; `caveFacade` in `terrain.js`). Built from real Poly Haven (CC0) assets in `public/models/cave/`, loaded by `client.js` before a game starts: two photoscanned rock formations (`rock_face_01`, `rock_face_02`, Dario Barresi) stand on both sides and above the arch, the arch stones, boulders and the hill use the `mossy_rock` texture (Rob Tuytel), and the track uses `brown_mud_leaves_01` (Rob Tuytel). If the assets cannot load, plain low-poly rocks are used instead. The hill behind them closes every gap, so no sky or sea shows through. A grassy, moss-covered hill of weathered rock with a real arch cut into its front (a dark, arch-shaped tunnel you can see into once the boulders are gone), moss caps on the stones, ferns and large leaves around the foot, hanging vines, and a muddy track with soft puddles out of the arch. There are no glowing marks on the stones. The Sealed cave and the Hidden cave block the arch with boulders; the cliff cave (the Deep cave, `buildCliffMouth`) uses the same arch, stones and growth against the cliff face but stays open, so it can be entered without the Heavy Rock Breaker. The Lost Civilization's caves keep their old look. Area `sealed` (angle 232, distance 64, far north-west): a rock face whose cave mouth is blocked by 7 grey boulders with vines, roots and moss (`buildSealedCave` in `terrain.js`).

| Step | What happens | Where |
|---|---|---|
| Tool | The **Heavy Rock Breaker** lies on the ground by the stump in the **lumber camp** (E to take). The server keeps it like the spade (`take_gear` item `breaker`, `state.hasBreaker`); it shows under Gear in the backpack. | `breakerItem` in `terrain.js`, `GEAR` in `backpack.js` |
| Without the tool | E at the boulders: "Examine the boulders", then a message saying they are too heavy and the lumber camp might have a tool. The mouth stays blocked (every boulder is a collision box, `ZN.solids`). | `SC.entry` |
| Breaking | With the tool the prompt is "[E] Break the rocks". One press starts the sequence: a strike every 0.85 s (top boulders first); each boulder shakes, falls and bounces away with dust, sound and a small camera shake, and its collision box is removed as it goes. Stepping more than about 8.5 m away pauses it (press E again); a second press while it runs does nothing. | `strikeSealed`, `sealedTick` |
| Opened | The last strike sends `open_sealed` (saved as `state.sealedOpen`). The prompt becomes "[E] Enter the cave". | `src/logic.js` |
| Escape event (once) | About 3.5 s after the last strike (once the last boulder has sunk into the ground and the mouth is clear): rumble, dust, a growl from inside, then the 14 zombies of the Sealed cave roster come out of the mouth one after another (1.8 s, 3 s, 4.2 s ... 23 s) and walk out through it. `zombie_event` is saved (`state.zombieEvent`), so the event never plays twice, not even after a refresh. | `startZombieEvent` in `client.js` |
| Zombies | Humanoid, built from primitives. Three kinds: walker (4 HP, 1.9 m/s), runner (2 HP, 3.5 m/s, you can out-sprint it at 7.5), heavy (7 HP, 1.35 m/s, bites hardest). Roles: "chase" (go for you at once), "door" (stay around the mouth), "forest" (wander off 30 to 58 m). Since the zombie bodies update every zombie that comes out of the cave walks on to a spot of its own in the forest (30 to 60 m out, a different direction each; `zombieHome`, `ud.dispersing`) and still turns on you when it sees you; the voices are in `public/js/entities/zombie-voice.js`. Look: one of five bodies from `public/models/zombies/` (`BALANCE.sealedCave.bodies` / `.models`; `public/js/entities/zombie-models.js`; the survivor body below is only the fallback until they have downloaded): z1 and z6 are rigged and walk by turning their bones, z2, z3 and z4 have no skeleton and walk through a vertex shader that swings their legs and arms. The files carry no animation, so the walk, the bite wind-up and the lunge are made in code. Fallback look: the survivor body cloned per zombie, recoloured from `assets/zombie.png` (pale skin, torn grey-beige shirt, dark jeans, rips with wounds, blood and grime), no rucksack or weapon, a painted zombie face laid over the survivor's own face (clouded bloodshot eyes with blood running down the cheeks, a wide open mouth with big teeth, blood on the chin; `zombieFaceAssets` in `client.js`), hunched with the arms reaching out. Zombies more than 85 m away are not drawn or animated. They notice you within 24 m (a bit more at night), give up beyond 50 m, otherwise wander slowly near their home, never enter a built shelter, and obey the same ground rules as the player (cliffs, huts, zone walls, the waterline). A bite is a 0.5 s wind-up and then a hit within 2.3 m with no wall in between; it uses the normal `sendDamage`, so the 2 s bite limit and the Calm Shores damage scale apply. They do not follow you into the cave. | `updateZombies` |
| Fighting | Flare gun 1 damage, spear 2, Warden's Bane 3 (`BALANCE.sealedCave.hit`); same aiming, ammo and weapon limits as before. A killed zombie falls, lies there and sinks away. | `damageZombie`, `meleeAttack`, `fireGun` |
| Persistence | Dead zombies are saved (`zombie_dead`, `state.zombiesDead`) and never come back. Survivors stay in the world day and night. After a refresh or Continue the survivors are put back at their home spots around the cave and in the forest (their exact positions and health are **not** saved). | `restore` hook |
| Inside | Cave 4 (`planCave4`): bone-strewn antechamber, a large main chamber, a small cache chamber, a damp alcove with a pool. Loot uses the existing marks and server actions (`cave_loot`, `hut_supplies`): 2 ammo boxes, 2 medkits, 2 packs, a crate, spare flares (or a flare gun if you have none), mushrooms, a pool, and a journal page about where the zombies came from. | `caves.js` |

Limitations: zombies do not enter the cave (the caves are separate levels); the sounds are made in the browser (no audio files); there is no rare weapon, because the weapon system only has the flare gun, the spear and the Bane.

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
| L | Flashlight on / off |
| G | Use a medkit |
| M / click the minimap | Open the big map |
| C | Sit and rest |
| Q / R | Turn camera (fallback) |
| T | Skip tutorial |
| Esc / Menu | Pause |

---

## 7. Change log

Newest first. Format: **Added** (new), **Changed** (existing behaviour or numbers), **Fixed** (bugs). Commit hashes are on branch `ar/feat/castaway-island-updates`. Put new entries at the top under "Unreleased" until they are committed.

### Unreleased
- **Changed** **co-op: stability, per-player state, security** (server.js, src/logic.js, client.js). *Stability:* the server used to stop for everybody on any broken socket (no `error` listener on the websocket); now every socket, handler and url is guarded, `uncaughtException` is logged, messages are capped at 16 KB, per socket limits apply (pos 15/s, actions 20/s), a dead connection is dropped by a 20 s heartbeat, a player who drops keeps the seat 60 s, empty rooms with no game are forgotten after 10 min; the client shows "Connection lost. Reconnecting..." and "Friend disconnected, waiting...". *Per-player state:* one world, two survivors. `PERSONAL_KEYS` (src/logic.js: health, hunger, thirst, stamina, wood/food/water/ammo/medkits/spray puffs, gear, wallet, pack level) are per player, everything else (day, weather, shelters, parts, looted containers, notes, the Warden) is shared. The rules are untouched: the server runs them on `shared world + this player's personal part` and splits the result back; seat 0's personal part lives in `room.state` (a one-player game is exactly as before), seat 1's in `room.extra[playerId]`. Both players' ticks drain their own needs, only the clock owner's moves the world; a death ends the run for both. The other player is a cyan dot on the minimap / compass / big map (an arch at the cave entrance when they are inside a cave). *Security:* a playerId is public, so the server issues a secret token per room and player (`welcome` message, kept in localStorage `hf:game:tokens`, only a hash is stored); joining as an id needs its token. Server-side limits: a tick may report only the time that really passed (a saved-up budget), gather / shots / medkits have minimum gaps, a 3-digit keypad locks for 30 s after 5 wrong tries, `pickup_ammo` needs a box id (the server decides the rounds, once per box), a bite is capped by who bit, a zombie cannot die before its cave is open, only the host can restart a running shared game. Positions: bounds, max speed 40 m/s (a jump is believed once per 8 s when the client marks it as a teleport, three bad ones in a row put the player back with a `snap` message); in a two-player game the actions tied to a place (parts, `loc-*` crates, cave loot, the fuel can, the sealed cave, the keypad) need the player to have been near that place (zones are computed from the layout, checked against the client's real placement for 7 seeds on both maps). **Not checked** (the server cannot place them): trees / ponds, loose ammo boxes, hut crates, the vehicle spot, whether you are really inside a shelter. Tests were scripts in the temp folder, none are in the repo.
- **Added** **two-player co-op, phase 1** ("Play with a friend" on the menu). The game code is the room name (`?room=CODE`); `meta.maxPlayers` is 2 (src/logic.js), a seat whose player is offline is handed to the newest player (server.js). Both players act on ONE shared run (health, food, water and the backpack are shared for now). The first player starts a New Game, the second presses Continue and builds the same island (huts, the spade and the torch are now placed from the run seed instead of `Math.random()`, so both browsers agree). Only the **clock owner's** `tick` is applied (the first seated player who is online), otherwise two players would make the day run twice as fast. Positions go through `{type:"pos"}` ~10x a second and the server relays them as `{type:"peer"}` / `{type:"peer_left"}` (nothing is stored); `public/js/entities/remote-players.js` draws the other castaway (boy or girl, whichever they chose) with idle / walk / run, drawn 120 ms in the past and interpolated, snapped on teleports, hidden when they are in another cave, with a "Friend" name tag. **Not shared yet:** zombies, creatures and the Warden (each browser runs its own), per-player stats, a New Game by one player does not rebuild the other's world. Debug: `__dbg.remote()`, `__dbg.seats()`.
- **Added** the **blinding spray** (key R, 3 puffs, `BALANCE.spray`): lies in one random hut, blinds the zombies in a cone in front of you for 15 s (they stumble about, never bite, and their eyes turn white); shown on the minimap and big map until picked up. The two zombie caves keep most of their zombies inside (15 in all: sealed 4 out + 5 in, hidden 2 out + 4 in); the ones inside are built one per frame when you enter that cave. All zombie bodies now use the lite models on every device.
- **Changed** the **phone** build is lighter: lite zombie/Warden models (public/models/zombies/lite/), a ground mesh with fewer points, a 320 m camera far plane, shorter zombie draw distance. Desktop is unchanged.
- **Changed** the **phone HUD** (touch devices only; the desktop HUD is untouched) is slimmer: the status panel shows icon + thin bar only (no labels or numbers), the compass is a thin pill with the day / time pill and the one-line "Parts · Fuel · Exit" pill under it, the minimap sits top-right next to a round menu button (no place names on the phone minimap), and the buttons have dark translucent fills with gold rings on the action ones. In portrait the compass and pills move under the status / map row. All of it is CSS in `public/index.html` (block "phone HUD redesign", `html.touch ... !important`, which beats the older per-size rules).
- **Changed** the phone **action buttons**: only the tool button (attack when armed, otherwise the hammer = craft a spear), jump, dodge, sprint and interact stay on screen (plus the contextual flashlight / torch / switch / holster buttons that already appeared on demand). Eat, drink and medkit buttons are gone (use them from the backpack), and **Build shelter, Craft spear, Rest and Vehicle parts** moved into a new **Actions** section of the backpack panel (`PACK_ACTIONS` in client.js; they close the backpack and then run the same `triggerBuild` / `triggerCraftSpear` / sit / parts-list code as before). The old button elements still exist (hidden by CSS) so their touch listeners need no change.
- **Changed** the phone **tutorial**: the objective list, its title and the permanent "Skip tutorial (T)" button are hidden; one short hint pill shows at a time (the existing context hint, or the current objective as a fallback) and vanishes when that step is done. The tutorial can be skipped from the **pause menu** (new "Skip tutorial" button, only shown on a phone while the tutorial is active; it calls `endTutorial(true)`). Desktop keeps the objective panel and the T key.
- **Changed** the phone **dusk warning**: "Night falls in Ns" now shows for 7 seconds when dusk starts and then hides (it used to be a permanent countdown banner), and the duplicate toast is skipped. Storm warnings stay visible as before.
- **Added** a **Full screen** button on the phone / tablet menu (Android Chrome and iPad use the Fullscreen API and ask for landscape; iPhone Safari shows how to Add to Home Screen), plus `public/manifest.webmanifest`, `public/icon.svg` and the apple web-app meta tags so the installed icon opens full screen. `server.js` now serves `.webmanifest` and `.svg` with the right type.
- **Changed** parts now live underground too: the **Fuel component** is in Cave 2 and the **Starter / alternator** is in Cave 3 (the stone circle is scenery again). The Battery, Engine part and Wheel stay in the camp, wreckage and settlement.
- **Added** **fuel**: a can of fuel (red jerry can) lies in Cave 1; the car cannot be built without it (server: `hasFuel`, action `find_fuel`, `build_boat` now needs all parts AND fuel). The HUD shows "Parts 3/5 · ⛽ Fuel 0/1". The Hidden cave is now on the map from the start, since the fuel is inside.
- **Changed** the escape vehicle is a **proper car on both islands** (the boat is gone): a red off-road car with cabin, windows, roof rails, lights, wheels and a spare. On the beach it starts as a rusty shell with the hood open and **fills up as you find each part** (wheels, engine, battery, starter, fuel tank, can of fuel); building (B) finishes it. It now stands beside the beach wreck instead of in it.
- **Added** a **drivable escape**: a 300 m **causeway** with piers, lamps and a glowing gate leads off the island from the car. Press E at the built car, hold W, steer with A / D (touch: joystick), and drive through the gate to win (`BALANCE.vehicle`; Storm's Fury still refuses and sends you back).
- **Changed** the caves are much bigger (every plan cell is now 2 x 2 cells, cell 1.8 m: tunnels at least 3.6 m wide, big chambers) and the way in is wide and open. Fixed players getting stuck at the cave mouth: tunnels used to be one cell wide with diagonal-only joins; plans now join diagonal cells, and a check connects every cut-off chamber to the entrance (Cave 2's far chambers and the stairs were cut off before). All three caves are fully reachable from the entrance (checked by a flood fill).
- **Added** a **medkit inventory**: a medkit from a cave goes into the backpack (server `medkits`, new action `use_medkit`, 🩹 counter in the HUD) and **G** heals 35 health. Old timbers still add 8 wood at once (shown in the wood counter, used for shelters and spears).
- **Added** the buried **torch on the map**: once you hold the spade, a flame icon named "Torch" marks the spot on the minimap, the compass and the big map (it was a faint ring). The "?" clue for the spade is unchanged.
- **Added** a **big map**: press **M** or click the minimap. The whole island painted from the real terrain with every named place, huts, water, the vehicle, found parts, shelters, the torch and your arrow; inside a cave it shows the cave plan. M, Esc or a click closes it.
- **Changed** bigger islands again (forest 2.2x, desert 2.8x) and the areas are further apart (`BALANCE.zones.maps`); each area has its own ground colour around it (camp: trodden earth, wreckage: scorched, settlement: packed earth, stone circle: mossy grey, beach: sand; desert versions are sandier) so places look different from far away (`zoneTintAt`).
- **Changed** the caves look like real caves: warm brown earth and rock (strata, lumpy walls, dusty dirt floor), a dim brown ambient so shapes stay readable, and glowing lanterns (a pool of 3 lights, created once) in addition to the flashlight; the floor has pebbles, boulders heaped against the walls, stalagmites, hanging roots and shallow puddles.
- **Added** survival finds in the caves (new server action `cave_loot`, one-off per item, `BALANCE.caves.loot`): **medkit** (+35 health), **old timbers** (+8 wood), **ammo box** (+6 flares), **backpack** (+3 food, +3 water), and an **old flare gun** next to a skeleton in the Deep cave (gives the gun if you have none, otherwise spare flares). Cave 1 has timbers, a crate and a medkit; Cave 2 has the gun, backpack, ammo, timbers and a medkit; Cave 3 has a medkit, backpack and ammo.
- **Added** the **three caves, enterable on both islands** (`public/js/world/caves.js`, `BALANCE.caves`). Press E at the big cliff entrance (Deep cave) or the hidden entrance (Small cave); a black fade moves the player into the cave and back. Cave 3 (Ancient cave) is reached by ancient stairs at the far end of Cave 2. Needs a light (flashlight or lit torch).
- **Added** the **flashlight** (key L): one SpotLight created once; found in the crate on the beach. The torch also lights caves.
- **Added** cave levels: each cave is a grid plan turned into merged floor / wall / ceiling meshes (rock is lumpy, the ancient halls are stone), with collision from the grid (`caveClamp`), a camera that is pulled in inside tunnels, a black sky and a dim ambient, and the minimap showing the cave plan with an "Exit" marker.
- **Added** cave content: Cave 1 (safe): water pool, cave mushrooms (food), an old crate (food + water), runes, a note. Cave 2: skeletons, expedition equipment, torn journal pages, very large footprints (first Warden hint), distant rumbling, the **Fuel component** (moved here from the foot of the cliffs). Cave 3: stone halls with pillars, statues, an altar, ruins, a tablet, and a **locked stone door** (nothing opens it yet).
- **Changed** while underground: creatures, the Warden and storms do not reach you, the compass shows only the cave name, and the HUD shows the cave name instead of the exit distance.
- **Added** fixed **areas on both islands** (`public/zones.js`, `BALANCE.zones`): beach wreck, abandoned camp, wreckage, old settlement, cliffs (forest) / mesa (desert) with a big sealed cave entrance, a small hidden sealed cave entrance, and an ancient stone circle (forest). Each is announced the first time you reach it and stays on the minimap. Step A of the roadmap.
- **Added** a **flashlight** in a crate on the beach (`G.hasFlashlight`; it has no effect yet, darkness and Cave 1 are Step B).
- **Added** cliff terrain: a plateau with a steep face and one gentle ramp (`zoneHeightMod`); the player cannot walk up the face (`cliffClamp`).
- **Changed** the islands are bigger again: forest 1.8x (was 1.5), desert 2.4x (was 2.0).
- **Changed** the broken vehicle / exit is now fixed on the beach next to the wreck (it used to be on a random spot of the shore ring).
- **Changed** four of the five vehicle parts now lie in their area (Battery: camp, Engine part: wreckage, Wheel: settlement, Fuel component: foot of the cliffs for now, Starter: stone circle on the forest, central plaza on the desert island).
- **Added** place names on the **minimap and compass** (Beach wreck is shown as "Vehicle", Camp / Oasis camp, Wreckage, Settlement / Old village, Cliffs / Mesa, Stone circle; the Hidden cave only once found). Only places are labelled; food, water and weapons are not, and the "?" clue for the spade stays as it was (`BALANCE.zones.names`).
- **Changed** How to Play: named places, sealed caves and cliff ramp, where each vehicle part is, flashlight, torch and spade, huts.
- **Changed** steep faces get no grass and are rock-coloured; the minimap shows discovered areas; `?debug=1` has `zones()`, `zonesFound()`, `clamp()`.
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

- `?debug=1` exposes `window.__dbg` with: `G`, `torch()`, `height`, `exit()`, `nodes()`, `camps()`, `pos()`, `huts`, `pickups()`, `parts()`, `zones()`, `zonesFound()`, `clamp()`, `warden()`, `wardenState()`, `send(msg)`, `creatures()`, `camera()`, `setCam(fn)`, `key(k)`, `skipToDay(n, night)`, `tpTo(x, z)`, `giveAll()`, `spawnWarden(dist)`, `zombies()`, `spawnZombie(kind, id, dist, state)`, `rinfo()`, `programs()`, `swingPose(u)`, `wardenAtk(kind)`, `seized()`, `stage()`, `story()`, `storyTrigger(what)`, `skipCine()`, `escape(reason)`, `collectParts(n)`, `resetWardenStage()`, `tpCave(n)`, `shelters()`, `entrances()`. Start the server with `CASTAWAY_DEBUG=1` and `skipToDay` / `collectParts` / `resetWardenStage` change the real server state (the Warden stage follows the real rules); without it `skipToDay` only changes what the client shows.
- Earlier work used a headless Chrome bot (`bot.mjs`, puppeteer-core). It is not in the repo.
- Not tested so far: real phones, real GPU frame rates, audio by ear.

---

## Roadmap (from the "Main Gameplay Loop" document)

The design document asks for: survive the shipwreck, explore several areas, explore 3 caves, follow clues, collect 5 vehicle parts, find fuel, face the Hollow Warden, escape. Work is done in phases. Decisions so far:

- **Both islands** get the same structure (Whispering Forest and Lost Civilization).
- **Vehicle parts:** done (Battery, Engine part, Wheel, Fuel component, Starter / alternator). Later the **Fuel component moves into Cave 2** (deep cave), as in the document.
- **Flashlight:** found early, near the start (the document lists it among the first objectives). The buried torch and the spade stay as they are.
- **Win condition and the Day 7 Warden:** undecided, to be discussed later.

| Step | What | Status |
|---|---|---|
| A | Areas and landmarks on both islands: beach / shipwreck, abandoned camp, wreckage, settlement, cliffs with a **sealed** cave entrance, hidden cave entrance, stone circle | **done** (needs playtest) |
| B | Flashlight found early + darkness system + Cave 1 (small, safe: note, first clue) | **done** (needs playtest) |
| C | Cave 2 (deep: tunnels, skeletons, large footprints = first Warden hint, Fuel component) | **done** (needs playtest) |
| D | Cave 3 (ancient: stone walls, statues, locked stone door, ruins) | **done**, the door stays locked until keys exist |
| later | 12 journal pages and story, keys and map, Warden foreshadowing, optional discoveries | not started |

## 9. Known issues and risks

- The stone door in Cave 3 cannot be opened yet (needs a key or mechanism). The caves have no enemies yet, only atmosphere (drips, rumbling, footprints).
- Scenery in the new areas has no collision (tents, houses, wreckage are walk-through).
- Not play-tested by a person yet: area layout, distances between areas, the cliff feel (headless-browser screenshots and scripted walks only). With the bigger islands, walks between areas are longer.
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
3. If a number changed, update it here and in `public/js/core/balance.js`. Note it under "Balance values that differ from older docs" if an older doc quotes the old number.
4. Add new keys to section 6, new URL options to section 2, new debug hooks to section 8.
5. Move fixed items out of section 9 and add new known issues.
6. Bump "Last updated" at the top.

---

## Known doc drift (other files)

- `README.md` still says the game is a plain local copy with "nothing different" from the hosted one, lists only 5 models, and omits `balance.js`, `warden.js` and `terrain.js`.
- `CHANGELOG.md` and `AUDIT.md` quote day 1 = 420 s and day = 180 s; the code now uses 240 s and 120 s. Their client.js line counts (~3500) are also out of date.
