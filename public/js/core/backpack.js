// Backpack carrying limits: pure helpers shared by the server rules (src/logic.js) and the client HUD / pickup prompts.
// The limits themselves live in BALANCE.backpack (balance.js). The server is the authority; the client only uses these to
// show numbers and to avoid sending a pickup that cannot fit.
import { BALANCE as B } from "./balance.js";

export const CARRIED = ["food", "water", "wood", "stone", "medicine"]; // limit names
const STATE_KEY = { food: "food", water: "water", wood: "wood", stone: "stone", medicine: "medkits" }; // where the count lives in the game state

export function levelOf(state) {
  const lv = Math.floor(Number(state && state.backpackLevel));
  return B.backpack.levels[lv] ? lv : B.backpack.startLevel;
}
export function capacityOf(state, res) { return B.backpack.levels[levelOf(state)][res]; }
export function carried(state, res) { return Math.max(0, Math.floor(Number(state[STATE_KEY[res]]) || 0)); }
export function roomFor(state, res) { return Math.max(0, capacityOf(state, res) - carried(state, res)); }
// Weapon and light limits (BALANCE.backpack.levels[..].weapons / .lights; Infinity = no limit). The weapons (flare gun, spear, Warden's Bane) and the
// lights (torch, flashlight) are counted by the client, which owns the Bane, the torch and the flashlight: see carryBlock() in client.js.
// Gear that is carried and kept on the server (so a refresh does not lose it): state.hasTorch / hasFlashlight / hasBane / hasShovel.
// kind decides which limit applies: "weapon" (with the flare gun and the spear) or "light" (torch or flashlight); the shovel is not limited.
export const GEAR = { torch: { key: "hasTorch", kind: "light" }, flashlight: { key: "hasFlashlight", kind: "light" }, bane: { key: "hasBane", kind: "weapon" }, shovel: { key: "hasShovel", kind: null }, breaker: { key: "hasBreaker", kind: null } };
export const weaponsHeld = (state) => (state.hasGun ? 1 : 0) + (state.hasSpear ? 1 : 0) + (state.hasBane ? 1 : 0) + (state.hasShotgun ? 1 : 0);
export const lightsHeld = (state) => (state.hasTorch ? 1 : 0) + (state.hasFlashlight ? 1 : 0);
export function weaponCapOf(state) { return B.backpack.levels[levelOf(state)].weapons; }
export function lightCapOf(state) { return B.backpack.levels[levelOf(state)].lights; }
export function stateKeyOf(res) { return STATE_KEY[res]; }

// Upgrades: the next level (or null at the top) and what it costs in UC (BALANCE.uc.backpackUpgradeCost).
export function nextLevelOf(state) { const n = levelOf(state) + 1; return B.backpack.levels[n] ? n : null; }
export function shopItem(id) { return B.uc.shop.find((i) => i.id === id) || null; }
export function shopPrice(state, item) { return item.kind === "backpack" ? upgradeCostOf(state) : item.price; }
// Why this item cannot be bought right now (null = it can). Shared by the server (authoritative) and the shop panel (to grey buttons out).
export function shopBlock(state, item) {
  if (item.kind === "backpack" && nextLevelOf(state) === null) return "Max level";
  const price = shopPrice(state, item);
  if (!(Number.isInteger(price) && price >= 0)) return "Not available";
  if (item.kind === "resource" && roomFor(state, item.resource) < item.qty) return "Backpack full";
  if (item.kind === "weapon") { if (state.hasShotgun) return "Owned"; if (weaponsHeld(state) >= weaponCapOf(state)) return "Hands full"; } // (the shotgun is the only weapon on sale)
  if (item.kind === "gear") { if (state[GEAR[item.gear].key]) return "Owned"; if (lightsHeld(state) >= lightCapOf(state)) return "Carrying a light"; }
  if (item.kind === "shells" && !state.hasShotgun) return "Needs the shotgun";
  if ((state.uc || 0) < price) return "Not enough " + B.uc.name;
  return null;
}
export function upgradeCostOf(state) { const n = nextLevelOf(state); return n === null ? null : B.uc.backpackUpgradeCost[n]; }

// What a one-off pickup (hut crate, cave find) still holds, as { limitName: units }. A crate that was only partly taken keeps
// its remainder in state.lootLeft[id]. Unknown / uncapped kinds (ammo, notes) return null: they are not limited.
export function lootContents(state, action) {
  const left = (state.lootLeft || {})[action.id];
  if (action.type === "hut_supplies" && /^med-[0-9]{1,2}$/.test(action.id)) return left || { medicine: 1 }; // a medkit lying on the land
  if (action.type === "hut_supplies") return left || { food: B.huts.supplies.food, water: B.huts.supplies.water, ...(B.huts.medicineAt.includes(action.id) ? { medicine: B.huts.medicine } : {}) };
  if (action.type === "cave_loot") {
    if (action.kind === "medkit") return { medicine: 1 };
    if (action.kind === "wood") return { wood: B.caves.loot.wood };
    if (action.kind === "supplies") return left || { food: B.caves.loot.supplies.food, water: B.caves.loot.supplies.water };
  }
  return null;
}

// Split contents into what fits now and what stays in the world.
export function planLoot(state, contents) {
  const grant = {}, left = {};
  let any = false, rest = false;
  for (const [res, n] of Object.entries(contents)) {
    const g = Math.min(n, roomFor(state, res));
    if (g > 0) { grant[res] = g; any = true; }
    if (n - g > 0) { left[res] = n - g; rest = true; }
  }
  return { grant, left, any, rest };
}
