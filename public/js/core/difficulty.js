// The ONE place for everything the Easy / Medium / Hard modes change. Pure data (no THREE, no DOM): the server (src/logic.js, server.js) and the client import the same file.
// The Whispering Forest uses all of it (caves, parts, notes, code, zombies). The Lost Civilization has no Sealed cave and keeps its own parts and notes: there Easy / Medium / Hard only change the zombies (Hard = exactly as before).
// "hard" reproduces the game as it was; "easy" and "medium" are overrides on top of it. Phase 1 only STORES and SYNCS the choice: nothing reads the settings below yet
// (the caves, zombies, parts, notes and code are switched over in the next phases), so every mode still plays as Hard until then.
//
// Spot ids (parts): the existing open-world areas of BALANCE.zones.maps.forest (camp, wreckage, settlement, swamp, cabin, station, circle, tower, waterfall, lumber ...), the caves
// ("cave1" Hidden, "cave2" Cliff / Deep, "cave3" Ancient, "cave4" Sealed) and "hut" (one of the supply huts). Part ids are the server's "part-N" (index of BALANCE.parts).

import { BALANCE as B } from "./balance.js";

export const DIFFICULTIES = ["easy", "medium", "hard"];
export const DEFAULT_DIFFICULTY = "hard";
export const isDifficulty = (v) => typeof v === "string" && DIFFICULTIES.includes(v);

export const DIFFICULTY_CONFIG = {
  easy: {
    label: "Easy",
    blurb: "Beginner-friendly survival. No caves. All vehicle parts easy to find. Complete code in one location.",
    // sealed / hidden: the cave exists or not (entrance, collision, minimap and compass marker). cliff: the Cliff cave keeps its mouth, the Ancient cave and the Warden's stone door (the Warden's
    // story lives there), but holds no part and no note when cliffLoot is false.
    caves: { sealed: false, hidden: false, cliff: true, cliffLoot: false },
    // outsideMult: scales the zombies that come out of the caves and the night creatures' count; caveMult: the zombies that live inside a cave (0 = none). respawn: the timed Hard-cave respawn.
    zombies: { minHealth: 0, outsideMult: 0.4, caveMult: 0, respawn: { enabled: false, intervalSec: 0, maxAlive: 0, perCaveCap: 0, minDistFromPlayer: 0, nearRadius: 0 } },
    // Everything that lies in a cave today moves to an open-world spot, easy to find.
    parts: { "part-0": "camp", "part-1": "wreckage", "part-2": "settlement", "part-3": "circle", "part-4": "lumber", "part-5": "swamp", "part-6": "cabin", "part-7": "station" },
    showAllHints: true, // every part shows a direction and a distance in the parts list from the start
    fuelCan: "hut", // the can of fuel (today in the Hidden cave): in a supply hut
    bane: "open",   // the Warden's Bane (today in the Hidden cave): lies in the open world
    notes: [],      // Easy needs no cave note: the existing clue notes of the open world do the job
    code: { mode: "single", location: "waterfall" }, // the complete 3-digit code is on ONE note ({d} in its text is the whole code)
    noteOverrides: { // what the existing notes say in this mode (text / hints by part index); {where} and {d} are filled in by the game
      "n-waterfall": { text: "Scratched into the rock: \"The station code: {d}. The hunter's key is in the lumber camp toolbox. The rudder is in his cabin.\"" },
      "n-tower": { text: "Radio log: \"The toolkit is locked in the research station. Its code is scratched into the rock at the waterfall.\"", hints: { 7: "The toolkit is locked in the research station. The code is written at the waterfall." } },
      "n-station": { part: [3, 4], text: "Research notes: \"The fuel component lies on the altar of the ancient stone circle. The starter is on the workbench at the lumber camp. The Warden fears only one blade, the Bane. It lies at the foot of the radio tower.\"", hints: { 3: "The fuel component is {where}.", 4: "The starter is {where}." } },
    },
  },
  medium: {
    label: "Medium",
    blurb: "Two dangerous caves. 10 zombies roam outside and 10 wait inside, and each takes 4+ hits. Some parts hidden inside caves. Floating location note.",
    caves: { sealed: true, hidden: true, cliff: true, cliffLoot: false },
    zombies: { minHealth: 8, outsideMult: 1, caveMult: 1, respawn: { enabled: false, intervalSec: 0, maxAlive: 0, perCaveCap: 0, minDistFromPlayer: 0, nearRadius: 0 } },
    parts: { "part-0": "camp", "part-1": "wreckage", "part-2": "settlement", "part-3": "cave4", "part-4": "cave1", "part-5": "swamp", "part-6": "cabin", "part-7": "station" },
    fuelCan: "cave1",
    bane: "cave1",
    // A floating note (bobbing, slowly turning, glowing) in the Hidden cave: once picked up it tells where the cave-hidden parts are (fills their "???" slots). Hidden until collected.
    gateHints: true, // a part shows "???" until a floating note that explains it has been picked up (no hint at the start)
    notes: [{ id: "n-hidden-parts", cave: "hidden", position: "floating", revealParts: [0, 1, 2, 3, 4, 5, 6, 7], text: "A page, glowing faintly in the dark: \"I wrote down where every part lies. {parts} The research station's lock code is written in the radio log at the radio tower.\"" }],
    code: { mode: "single", location: "tower" },
    noteOverrides: {
      "n-waterfall": { text: "Scratched into the rock: \"The hunter's key is in the lumber camp toolbox. The rudder is in his cabin.\"" },
      "n-tower": { text: "Radio log: \"The station code: {d}. The toolkit is locked in the research station.\"", hints: { 7: "The toolkit is locked in the research station. The code is in the radio log at the radio tower." } },
      "n-cave": { text: "Scratched on the wall: \"The can of fuel is in this cave. The deeper cave is by the cliffs.\"" },
      "n-station": { part: [], text: "Research notes: \"The Keeper warned us about the stone door in the Ancient cave. What we lost is hidden in the caves. The Warden fears only one blade, the Bane. It lies in the Hidden cave.\"", hints: {} },
    },
  },
  hard: {
    label: "Hard",
    blurb: "All three caves. 10 zombies roam outside and 10 wait inside (4+ hits each), more come back. Eight parts spread across locations. Two hidden notes. Three-digit code hidden across three locations.",
    caves: { sealed: true, hidden: true, cliff: true, cliffLoot: true },
    zombies: { minHealth: 8, outsideMult: 1, caveMult: 1, respawn: { enabled: true, intervalSec: 90, maxAlive: 12, perCaveCap: 6, minDistFromPlayer: 18, nearRadius: 60 } }, // Hard: a killed cave's zombies slowly come back (timer, caps, never next to you, paused while nobody is near)
    // The parts are spread over the open world (camp, wreckage, cabin, station), the Hidden cave (Wheel), the Cliff caves (Fuel component, Starter) and the swamp (Spark plugs).
    // The note in the Hidden cave tells where four of them are, the one in the Sealed cave the other four.
    parts: { "part-0": "camp", "part-1": "wreckage", "part-2": "cave1", "part-3": "cave2", "part-4": "cave3", "part-5": "swamp", "part-6": "cabin", "part-7": "station" },
    fuelCan: "cave1",
    bane: "cave1",
    gateHints: true,
    notes: [
      { id: "n-hidden-parts", cave: "hidden", position: "floating", revealParts: [0, 1, 2, 3], text: "A page, glowing faintly in the dark: \"The first four, as far as I remember them. {parts} The research station's lock code has three digits: one is scratched into the rock at the waterfall, one is in the radio log at the radio tower, and the last one is here in this cave.\"" },
      { id: "n-sealed-parts", cave: "sealed", position: "floating", revealParts: [4, 5, 6, 7], text: "A page, glowing faintly in the dark: \"And the other four. {parts}\"" },
    ],
    code: { mode: "three", location: null }, // digits at the waterfall, the radio tower and the Hidden cave (BALANCE.zones.text.codeSlots)
    noteOverrides: {
      "n-station": { text: "Research notes: \"The fuel component is in the Deep cave, the big entrance in the cliffs. The starter is in the Ancient cave, down the stairs at its far end. The Keeper warned us about the stone door. The Warden fears only one blade, the Bane. It lies in the Hidden cave.\"" },
    },
  },
};

const ALL_CAVES = { sealed: true, hidden: true, cliff: true, cliffLoot: true }, NO_RESPAWN = { enabled: false, intervalSec: 0, maxAlive: 0, perCaveCap: 0, minDistFromPlayer: 0, nearRadius: 0 };
// What the Whispering Forest builds this game. Any other island (and any unknown value) is the game as it always was.
export function cavesFor(map, difficulty) {
  if (map === "ruins") return difficulty === "easy" ? { sealed: false, hidden: true, cliff: true, cliffLoot: true } : ALL_CAVES; // the Lost Civilization: only Hard has the Sealed cave (3 caves, as on the Forest's Hard)
  return map === "forest" && isDifficulty(difficulty) ? DIFFICULTY_CONFIG[difficulty].caves : ALL_CAVES;
}
export function zombieSettingsFor(map, difficulty) { // the same settings on both islands (the Lost Civilization just has more zombies on its roster, BALANCE.sealedCave.sites)
  return isDifficulty(difficulty) ? DIFFICULTY_CONFIG[difficulty].zombies : { minHealth: 0, outsideMult: 1, caveMult: 1, respawn: NO_RESPAWN };
}
// What the difficulty cards say on each island (the Lost Civilization only changes the zombies).
export const RUINS_BLURB = { easy: "Beginner-friendly. Far fewer zombies, and the caves are free of them.", medium: "Hidden cave and Sealed cave are sealed (Heavy Rock Breaker in the quarry): zombies come out of both. Parts stay hidden until you read the glowing note in the Hidden cave.", hard: "Three caves: the Hidden cave and the Sealed cave (Heavy Rock Breaker in the quarry), and the Mesa cave with the Ancient cave below it. Two glowing notes. 21 zombies spread over the land." };
export const blurbFor = (map, d) => (map === "ruins" ? RUINS_BLURB[d] : DIFFICULTY_CONFIG[d].blurb);
// Where a spot is, in words (the notes and the parts list). The open-world areas have their own wording in BALANCE.zones.text.partWhere (used first).
export const SPOT_TEXT = {
  camp: "in the abandoned expedition camp", wreckage: "in the wrecked vehicle out in the wild", settlement: "on the cart in the old settlement", swamp: "in a crate on a mound in the swamp",
  cabin: "in the hunter's cabin", station: "in a locker in the research station", circle: "on the altar of the ancient stone circle", lumber: "on the workbench at the abandoned lumber camp", tower: "in a crate beside the radio tower",
  cave1: "in the Hidden cave", cave2: "in the Deep cave (the big entrance in the cliffs)", cave3: "in the Ancient cave, down the stairs at the far end of the Deep cave", cave4: "in the Sealed cave",
};
// The Lost Civilization words its places differently (a boat, the temple, the library, the mesa)
export const RUINS_SPOT_TEXT = { // the places are named as on the Lost Civilization's map
  camp: "at the Oasis camp", wreckage: "at the Wreckage", settlement: "in the Old village", caravan: "at the Caravan wreck, out in the dunes", temple: "in the Collapsed temple, next to the Warden's cave", library: "in a locker in the Buried library",
  cave1: "in the Hidden cave", cave4: "in the Sealed cave", cave2: "in the Mesa cave (the big entrance under the Mesa)", cave3: "in the Ancient cave, down the stairs at the far end of the Mesa cave",
};
export const spotText = (k, map) => (map === "ruins" && RUINS_SPOT_TEXT[k]) || (B.zones.text.partWhere || {})[k] || SPOT_TEXT[k] || "somewhere out in the wild";

// Which part lies at which spot this game, in the shape the game already uses for a shuffled layout: { area | cave: partName }. Every default spot is listed (null = empty) so nothing is left of the
// old arrangement; "_d" marks it as a layout made for a difficulty. null for the Lost Civilization (it keeps its own shuffled layout).
// The Lost Civilization on Hard: the same layout as the Forest's Hard (two parts in the Hidden / Deep / Ancient caves, the notes in the Hidden and the Sealed cave tell where they are), with its own places.
// Medium: like the Forest's Medium, a part in the Sealed cave and one in the Hidden cave (the Mesa and Ancient caves hold none); the Hidden cave's note tells where all eight are.
const RUINS_MEDIUM_PARTS = { "part-0": "camp", "part-1": "wreckage", "part-2": "settlement", "part-3": "cave4", "part-4": "cave1", "part-5": "caravan", "part-6": "temple", "part-7": "library" };
const RUINS_HARD_PARTS = { "part-0": "camp", "part-1": "wreckage", "part-2": "cave1", "part-3": "cave2", "part-4": "cave3", "part-5": "caravan", "part-6": "temple", "part-7": "library" };
export function partAtFor(map, difficulty) {
  if (!isDifficulty(difficulty) || (map !== "forest" && !(map === "ruins" && (difficulty === "hard" || difficulty === "medium")))) return null;
  const at = { _d: difficulty };
  for (const a in B.zones.parts) at[a] = null;
  for (const c in B.caves.parts) at[c] = null;
  for (const [pid, spot] of Object.entries(map === "ruins" ? (difficulty === "hard" ? RUINS_HARD_PARTS : RUINS_MEDIUM_PARTS) : DIFFICULTY_CONFIG[difficulty].parts)) { const i = +pid.slice(5); if (B.parts[i]) at[spot] = B.parts[i].name; }
  return at;
}
export const spotOfPart = (partAt, name) => { for (const k in partAt || {}) if (k[0] !== "_" && partAt[k] === name) return k; return null; };
const sentence = (partAt, i, map) => { const nm = map === "ruins" ? B.parts[i].boat.name : B.parts[i].name; return "The " + nm.toLowerCase() + (/(plugs|locks|planks)$/i.test(nm) ? " are " : " is ") + spotText(spotOfPart(partAt, B.parts[i].name), map) + "."; };
// Lost Civilization, Medium: the same floating note in the Hidden cave as on the Whispering Forest. Until it is read every part shows "???" and none can be taken; it then shows where all eight lie.
const RUINS_MEDIUM_NOTE = { id: "n-hidden-parts", cave: "hidden", position: "floating", revealParts: [0, 1, 2, 3, 4, 5, 6, 7], text: "A page, glowing faintly in the dark: \"I wrote down where every part of the boat lies. {parts} The buried library's lock code is written in the watchtower.\"" };
const RUINS_HARD_NOTES = [
  { id: "n-hidden-parts", cave: "hidden", position: "floating", revealParts: [0, 1, 2, 3], text: "A page, glowing faintly in the dark: \"The first four, as far as I remember them. {parts} The buried library's lock wants three numbers: one is carved in the dry riverbed, one is in the watchtower, and the last one is here in this cave.\"" },
  { id: "n-sealed-parts", cave: "sealed", position: "floating", revealParts: [4, 5, 6, 7], text: "A page, glowing faintly in the dark: \"And the other four. {parts}\"" },
];
// Does this map + difficulty hide the parts until a floating note is read?
export const gateFor = (map, difficulty) => isDifficulty(difficulty) && (map === "forest" ? !!DIFFICULTY_CONFIG[difficulty].gateHints : map === "ruins" && (difficulty === "medium" || difficulty === "hard"));

// The notes this difficulty adds (the floating ones in the caves) and what it changes in the existing ones, ready for the game: { id: { part, text, hints, cave, floating } }. {parts} in a text is the list of
// the parts the note explains; {where} / {d} are filled in when it is read.
// Lost Civilization, Easy / Medium: the complete code is on ONE note (Easy: the dry riverbed, Medium: the watchtower); only Hard spreads it over three places.
const RUINS_CODE_NOTES = {
  easy: {
    "n-riverbed": { text: "Carved in a dry river stone: \"The library lies buried in the sand. Its door wants a code.\"", hints: { 7: "The caulking kit is in the buried library. The code for its door is written in the watchtower." } },
    "n-watchtower": { text: "Lookout's note: \"The library door code: {d}. The seat plank lies in the collapsed temple near the mesa. Something paces there at night.\"" },
    "n-cave": { text: "Scratched on the wall: \"The can of pitch is in this cave. The deeper cave is under the mesa.\"" },
  },
  medium: {
    "n-riverbed": { text: "Carved in a dry river stone: \"The library lies buried in the sand. Its door wants a code.\"", hints: { 7: "The caulking kit is in the buried library. The code for its door is written in the watchtower." } },
    "n-watchtower": { text: "Lookout's note: \"The library door code: {d}. The seat plank lies in the collapsed temple near the mesa. Something paces there at night.\"" },
    "n-cave": { text: "Scratched on the wall: \"The can of pitch is in this cave. The deeper cave is under the mesa.\"" },
  },
};
export function notesFor(map, difficulty, partAt) {
  if (map === "ruins" && (difficulty === "easy" || difficulty === "medium")) {
    const out = {}; for (const id in RUINS_CODE_NOTES[difficulty]) out[id] = Object.assign({}, RUINS_CODE_NOTES[difficulty][id]);
    if (difficulty === "easy") return out;
    const base = notesForRuinsFloating(difficulty, partAt);
    for (const id in out) base[id] = out[id];
    return base;
  }
  if (map === "ruins" && difficulty === "hard") return notesForRuinsFloating(difficulty, partAt);
  return notesForForest(map, difficulty, partAt);
}
function notesForRuinsFloating(difficulty, partAt) {
  { // the areas of the Lost Civilization (shuffled by the server on Medium), its caves, then this game's layout on top
    const at = {}; for (const a of Object.keys(B.zones.parts)) if (B.zones.maps.ruins[a]) at[a] = B.zones.parts[a];
    for (const c in B.caves.parts) at[c] = B.caves.parts[c];
    Object.assign(at, partAt || {});
    const out = {};
    for (const n of (difficulty === "hard" ? RUINS_HARD_NOTES : [RUINS_MEDIUM_NOTE])) {
      const hints = {}; for (const i of n.revealParts) hints[i] = sentence(at, i, "ruins");
      out[n.id] = { part: n.revealParts.slice(), text: n.text.replace("{parts}", n.revealParts.map((i) => sentence(at, i, "ruins")).join(" ")), hints, cave: n.cave, floating: true };
    }
    return out;
  }
}
function notesForForest(map, difficulty, partAt) {
  if (map !== "forest" || !isDifficulty(difficulty)) return {};
  const cfg = DIFFICULTY_CONFIG[difficulty], out = {};
  for (const n of cfg.notes) {
    const hints = {}; for (const i of n.revealParts) hints[i] = sentence(partAt, i);
    out[n.id] = { part: n.revealParts.slice(), text: n.text.replace("{parts}", n.revealParts.map((i) => sentence(partAt, i)).join(" ")), hints, cave: n.cave, floating: n.position === "floating" };
  }
  for (const id in cfg.noteOverrides) out[id] = Object.assign({}, out[id] || {}, cfg.noteOverrides[id]);
  return out;
}
export function configNoteIds() { const s = new Set(); for (const d of DIFFICULTIES) for (const n of DIFFICULTY_CONFIG[d].notes) s.add(n.id); return s; }
// Where the code is: { mode: "single", location } (the complete code on one note) or { mode: "three" } (a digit on each of the three code notes, BALANCE.zones.text.codeSlots)
export function codeFor(map, difficulty) {
  if (map === "ruins") return difficulty === "hard" ? { mode: "three", location: null } : { mode: "single", location: "watchtower" };
  return map === "forest" && isDifficulty(difficulty) ? DIFFICULTY_CONFIG[difficulty].code : { mode: "three", location: null };
}
const SINGLE_NOTE = { waterfall: "n-waterfall", tower: "n-tower", station: "n-station", riverbed: "n-riverbed", watchtower: "n-watchtower" };
export const singleCodeNote = (code) => SINGLE_NOTE[code.location] || "n-waterfall";
// The blinding spray only helps against the zombies in the caves: Easy has none (no caves / far fewer zombies), so no spray lies in a hut there. Medium and Hard get at least 2 puffs.
export const sprayChargesFor = (difficulty) => (difficulty === "easy" ? 0 : Math.max(2, B.spray.charges));
// The torch: on Hard it is buried (a note in a hut shows the spade, the spade shows the disturbed earth, dig there). On Easy and Medium none of that: the torch simply lies in one of the huts and is marked on the map.
export const torchInHutFor = (difficulty) => difficulty === "easy" || difficulty === "medium";
export function difficultyOf(state) { return state && isDifficulty(state.difficulty) ? state.difficulty : DEFAULT_DIFFICULTY; } // a run saved before the modes existed is Hard
export function configOf(state) { return DIFFICULTY_CONFIG[difficultyOf(state)]; }
