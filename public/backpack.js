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
  if ((state.uc || 0) < price) return "Not enough " + B.uc.name;
  return null;
}
export function upgradeCostOf(state) { const n = nextLevelOf(state); return n === null ? null : B.uc.backpackUpgradeCost[n]; }

// What a one-off pickup (hut crate, cave find) still holds, as { limitName: units }. A crate that was only partly taken keeps
// its remainder in state.lootLeft[id]. Unknown / uncapped kinds (ammo, notes) return null: they are not limited.
export function lootContents(state, action) {
  const left = (state.lootLeft || {})[action.id];
  if (action.type === "hut_supplies") return left || { food: B.huts.supplies.food, water: B.huts.supplies.water };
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
