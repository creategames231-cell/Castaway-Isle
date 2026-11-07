// Backpack carrying limits: server rules (src/logic.js). Run: node tests/backpack.test.mjs
import assert from "node:assert/strict";
import { setup, validateAction, applyAction, viewFor, creditUc, rerollParts } from "../src/logic.js";
import { BALANCE as B } from "../public/js/core/balance.js";
import { weaponCapOf, lightCapOf } from "../public/js/core/backpack.js";
import { partLayoutFor, zoneLayoutFor } from "../public/js/world/terrain.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok  " + name); };
const fresh = (over = {}) => ({ ...setup(["p"]), ...over });
const act = (s, a) => { const v = validateAction(s, "p", a); return v.ok ? { ok: true, s: applyAction(s, "p", a) } : v; };

t("default limits are food 20 / water 20 / wood 30 / medicine 10", () => {
  assert.deepEqual(B.backpack.levels[1], { food: 20, water: 20, wood: 30, stone: 20, medicine: 10, weapons: 2, lights: 1 });
  assert.deepEqual(B.backpack.levels[2], { food: Infinity, water: Infinity, wood: Infinity, stone: Infinity, medicine: Infinity, weapons: Infinity, lights: 1 });
  assert.deepEqual(Object.keys(B.backpack.levels), ["1", "2"]);
});
t("gather below the limit adds the full amount", () => {
  const r = act(fresh({ food: 15 }), { type: "gather", resource: "food" });
  assert.equal(r.s.food, 18); assert.equal(r.s.lastGather.granted, 3); assert.equal(r.s.lastGather.requested, 3);
});
t("gather near the limit adds only what fits (18 + 3 -> 20, node keeps 1)", () => {
  const r = act(fresh({ food: 18 }), { type: "gather", resource: "food" });
  assert.equal(r.s.food, 20); assert.equal(r.s.lastGather.granted, 2); assert.equal(r.s.lastGather.requested, 3);
});
t("a node that still holds `want` units gives at most that", () => {
  const r = act(fresh({ food: 10 }), { type: "gather", resource: "food", want: 1 });
  assert.equal(r.s.food, 11);
  assert.equal(act(fresh(), { type: "gather", resource: "food", want: 99 }).ok, false); // more than a normal gather: rejected
});
t("gather with a full pack is rejected and costs no stamina", () => {
  const s = fresh({ food: 20 }), r = act(s, { type: "gather", resource: "food" });
  assert.equal(r.ok, false); assert.equal(r.error, "storage full"); assert.equal(s.stamina, 100);
});
t("wood caps at 30 (28 + 4 -> 30)", () => {
  const r = act(fresh({ wood: 28 }), { type: "gather", resource: "wood" });
  assert.equal(r.s.wood, 30); assert.equal(act(r.s, { type: "gather", resource: "wood" }).ok, false);
});
t("water caps at 20", () => {
  assert.equal(act(fresh({ water: 20 }), { type: "gather", resource: "water" }).ok, false);
  assert.equal(act(fresh({ water: 19 }), { type: "gather", resource: "water" }).s.water, 20);
});
t("crate: partly collectible keeps its remainder and stays lootable", () => {
  const s = fresh({ food: 19, water: 0 });
  const r = act(s, { type: "hut_supplies", id: "hut-1" });
  const hs = B.huts.supplies;
  assert.equal(r.s.food, 20); assert.equal(r.s.water, hs.water);
  assert.deepEqual(r.s.hutsLooted, []);
  assert.deepEqual(r.s.lootLeft["hut-1"], { food: hs.food - 1 });
  const r2 = act({ ...r.s, food: 5 }, { type: "hut_supplies", id: "hut-1" }); // later, with room again
  assert.equal(r2.s.food, 5 + hs.food - 1); assert.deepEqual(r2.s.hutsLooted, ["hut-1"]); assert.equal(r2.s.lootLeft["hut-1"], undefined);
});
t("crate: completely full pack is rejected, nothing changes", () => {
  const r = act(fresh({ food: 20, water: 20, medkits: 10 }), { type: "hut_supplies", id: "hut-1" });
  assert.equal(r.ok, false); assert.equal(r.error, "storage full");
});
t("cave medkit: 10 max, a full pack leaves the medkit in the cave", () => {
  assert.equal(act(fresh({ medkits: 10 }), { type: "cave_loot", id: "c1", kind: "medkit" }).ok, false);
  const r = act(fresh({ medkits: 9 }), { type: "cave_loot", id: "c1", kind: "medkit" });
  assert.equal(r.s.medkits, 10); assert.deepEqual(r.s.caveLooted, ["c1"]);
});
t("cave timbers: partial wood, remainder kept", () => {
  const r = act(fresh({ wood: 27 }), { type: "cave_loot", id: "c2", kind: "wood" });
  assert.equal(r.s.wood, 30); assert.deepEqual(r.s.caveLooted, []); assert.deepEqual(r.s.lootLeft.c2, { wood: B.caves.loot.wood - 3 });
});
t("ammo is not limited", () => {
  const r = act(fresh({ ammo: 100 }), { type: "cave_loot", id: "c3", kind: "ammo" });
  assert.equal(r.s.ammo, 100 + B.caves.loot.ammo);
});
t("the Unlimited Backpack (level 2) removes every carry limit", () => {
  const s = applyAction(fresh({ debugEnabled: true }), "p", { type: "debug", backpackLevel: 2 });
  assert.equal(act({ ...s, food: 25 }, { type: "gather", resource: "food" }).s.food, 28);
  assert.equal(act({ ...s, food: 500 }, { type: "gather", resource: "food" }).s.food, 503);
  assert.equal(act({ ...s, wood: 999 }, { type: "gather", resource: "wood" }).ok, true);
});
t("weapon / light limits: 2 weapons, one light, the Unlimited Backpack lifts only the weapon limit", () => {
  assert.equal(weaponCapOf(fresh()), 2); assert.equal(lightCapOf(fresh()), 1);
  assert.equal(weaponCapOf({ ...fresh(), backpackLevel: 2 }), Infinity); assert.equal(lightCapOf({ ...fresh(), backpackLevel: 2 }), 1);
});
t("swap: drop_gun / drop_spear free the slot, and re-taking the gun does not refill its rounds", () => {
  assert.equal(act(fresh(), { type: "drop_gun" }).error, "no gun"); assert.equal(act(fresh(), { type: "drop_spear" }).error, "no spear");
  let r = act(fresh(), { type: "pickup_gun" }); assert.equal(r.s.hasGun, true); assert.equal(r.s.mag, 10); assert.equal(r.s.ammo, 0); // the first 10 rounds come loaded in the magazine
  r = act({ ...r.s, mag: 3 }, { type: "drop_gun" }); assert.equal(r.s.hasGun, false); assert.equal(r.s.mag, 3); // the rounds stay with you
  assert.equal(act(r.s, { type: "fire_gun" }).error, "no gun");
  r = act(r.s, { type: "pickup_gun" }); assert.equal(r.s.hasGun, true); assert.equal(r.s.mag, 3); assert.equal(r.s.ammo, 0); // not 10 again: no free ammo by dropping and re-taking
  r = act(fresh({ wood: 20 }), { type: "craft_spear" }); assert.equal(r.s.hasSpear, true);
  r = act(r.s, { type: "drop_spear" }); assert.equal(r.s.hasSpear, false);
  assert.equal(act(r.s, { type: "craft_spear" }).error, "not enough wood"); assert.equal(act({ ...r.s, wood: 15 }, { type: "craft_spear" }).ok, true); // crafting it again costs wood again
});
t("gear: the server keeps the torch, flashlight, Bane and shovel and enforces the weapon / light limits", () => {
  const take = (s, item) => act(s, { type: "take_gear", item });
  assert.equal(take(fresh(), "nope").error, "unknown item"); assert.equal(take(fresh(), "toString").error, "unknown item"); assert.equal(take(fresh(), "__proto__").error, "unknown item");
  let s = take(fresh(), "torch").s; assert.equal(s.hasTorch, true); assert.equal(take(s, "torch").error, "already have it");
  assert.equal(take(s, "flashlight").error, "light limit"); // one light only, with or without the backpack
  assert.equal(take({ ...s, backpackLevel: 2 }, "flashlight").error, "light limit");
  assert.equal(take(s, "shovel").ok, true); // the shovel is not limited
  s = act(s, { type: "drop_gear", item: "torch" }).s; assert.equal(s.hasTorch, false); assert.equal(take(s, "flashlight").ok, true);
  assert.equal(act(s, { type: "drop_gear", item: "torch" }).error, "do not have it"); assert.equal(act(s, { type: "drop_gear", item: "shovel" }).error, "cannot drop that");
  // weapons: gun + spear + Bane share the limit of 2, on the server too
  let w = act(fresh({ wood: 40 }), { type: "pickup_gun" }).s; w = act(w, { type: "craft_spear" }).s;
  assert.equal(take(w, "bane").error, "weapon limit"); assert.equal(act({ ...w, hasSpear: false }, { type: "craft_spear" }).error, undefined);
  w = act(w, { type: "drop_spear" }).s; w = take(w, "bane").s; assert.equal(w.hasBane, true);
  assert.equal(act({ ...w, hasSpear: false }, { type: "craft_spear" }).error, "weapon limit"); // gun + Bane: no 3rd weapon
  assert.equal(act({ ...fresh(), hasBane: true, hasSpear: true }, { type: "pickup_gun" }).error, "weapon limit");
  assert.equal(take({ ...w, backpackLevel: 2 }, "torch").ok, true); assert.equal(act({ ...w, backpackLevel: 2, wood: 40, hasGun: false }, { type: "craft_spear" }).ok, true);
  assert.equal(viewFor(take(s, "shovel").s, "p").hasShovel, true); // the client gets them in the view (and so gets them back after a refresh)
});
t("old saved state without the gear fields still works", () => {
  const { hasTorch, hasFlashlight, hasBane, hasShovel, ...old } = fresh();
  assert.equal(act(old, { type: "take_gear", item: "torch" }).ok, true); assert.equal(act(old, { type: "pickup_gun" }).ok, true);
});
t("old saved state without backpackLevel/lootLeft still works", () => {
  const { backpackLevel, lootLeft, lastGather, gatherSeq, ...old } = fresh({ food: 19 });
  assert.equal(act(old, { type: "gather", resource: "food" }).s.food, 20);
  assert.equal(act(old, { type: "hut_supplies", id: "hut-0" }).ok, true);
});
t("the view exposes level and leftovers to the client", () => {
  const v = viewFor(fresh(), "p");
  assert.equal(v.backpackLevel, 1); assert.deepEqual(v.lootLeft, {});
});
t("UC: the Unlimited Backpack needs UC, charges the price, and there is nothing above it", () => {
  const s0 = fresh();
  assert.equal(s0.uc, 0);
  assert.equal(act(s0, { type: "upgrade_backpack" }).error, "not enough UC");
  let s = { ...s0, uc: 600 };
  const before = s.uc; s = act(s, { type: "upgrade_backpack" }).s;
  assert.equal(s.backpackLevel, 2); assert.equal(s.uc, before - B.uc.backpackUpgradeCost[2]);
  assert.equal(act(s, { type: "upgrade_backpack" }).ok, false);
  assert.equal(act({ ...s, food: 49 }, { type: "gather", resource: "food" }).s.food, 52);
});
t("UC: only the server's creditUc adds UC, and a receipt counts once; credit_uc is closed unless debug", () => {
  assert.equal(act(fresh(), { type: "credit_uc", amount: 100 }).ok, false);
  const a = creditUc(fresh(), 100, "r1"), b = creditUc(a, 100, "r1");
  assert.equal(a.uc, 100); assert.equal(b.uc, 100);
  assert.equal(act(fresh({ debugEnabled: true }), { type: "credit_uc", amount: 5 }).s.uc, 5);
  assert.equal(creditUc(fresh(), -5, "r2").uc, 0);
});
t("shop: buy_item charges UC, adds the goods, and the server refuses what cannot be bought", () => {
  assert.equal(act(fresh({ uc: 1000 }), { type: "buy_item", itemId: "nope" }).error, "unknown item");
  for (const id of ["food", "wood"]) assert.equal(act(fresh({ uc: 1000 }), { type: "buy_item", itemId: id }).error, "unknown item"); // not sold (water is: 5 for 10 UC)
  assert.equal(act(fresh({ uc: 5 }), { type: "buy_item", itemId: "medkit" }).error, "Not enough UC");
  let r = act(fresh({ uc: 100, medkits: 0 }), { type: "buy_item", itemId: "medkit" });
  assert.equal(r.s.medkits, 1); assert.equal(r.s.uc, 75);
  assert.equal(act(fresh({ uc: 100, medkits: 10 }), { type: "buy_item", itemId: "medkit" }).error, "Backpack full");
  r = act(fresh({ uc: 200 }), { type: "buy_item", itemId: "backpack" });
  assert.equal(r.s.backpackLevel, 2); assert.equal(r.s.uc, 200 - B.uc.backpackUpgradeCost[2]);
  assert.equal(act(fresh({ uc: 100 }), { type: "buy_item", itemId: "backpack" }).error, "Not enough UC");
  assert.equal(act({ ...fresh({ uc: 999 }), backpackLevel: 2 }, { type: "buy_item", itemId: "backpack" }).error, "Max level");
});
t("areas stay fixed, parts are shuffled per game and differ between games", () => {
  for (const map of ["forest", "ruins"]) {
    assert.deepEqual(zoneLayoutFor(map, 12345), {}); // landmarks never move
    const M = B.zones.movableParts[map], seen = new Set();
    for (let seed = 1; seed <= 60; seed++) {
      const L = partLayoutFor(map, seed);
      assert.deepEqual(Object.keys(L).sort(), M.areas.slice().sort());
      assert.deepEqual(Object.values(L).sort(), M.parts.slice().sort()); // a permutation: no part lost or doubled
      assert.deepEqual(L, partLayoutFor(map, seed));                      // same seed, same answer (server and client agree)
      assert.notDeepEqual(L, Object.fromEntries(M.areas.map((a) => [a, B.zones.parts[a]])));
      seen.add(JSON.stringify(L));
    }
    assert.ok(seen.size >= 8, map + ": only " + seen.size + " different arrangements in 60 games");
  }
});
t("select_level stores partAt, and a restored game gets its remaining parts re-hidden", () => {
  const f = applyAction(fresh(), "p", { type: "select_level", level: 1, map: "forest" }); // the Whispering Forest has a fixed layout per difficulty (Hard by default): never re-hidden
  assert.equal(f.partAt._d, "hard"); assert.deepEqual(rerollParts(f).partAt, f.partAt);
  const s = applyAction(fresh(), "p", { type: "select_level", level: 1, map: "ruins" }); // the Lost Civilization still shuffles
  assert.deepEqual(Object.keys(s.partAt).sort(), B.zones.movableParts.ruins.areas.slice().sort());
  let moved = 0; for (let i = 0; i < 20; i++) if (JSON.stringify(rerollParts(s).partAt) !== JSON.stringify(s.partAt)) moved++;
  assert.ok(moved >= 10);
  assert.deepEqual(rerollParts(fresh()).partAt, {}); // a game that has not started is left alone
});
t("every crate / dig-spot id the game sends is accepted", () => {
  for (const id of ["hut-0", "hut-4", "loc-lumber", "loc-cabin", "loc-waterfall", "loc-quarry", "loc-caravan", "loc-riverbed", "cave1-crate"]) {
    const r = act(fresh(), { type: "hut_supplies", id });
    assert.equal(r.ok, true, id); assert.equal(r.s.food, B.huts.supplies.food); assert.deepEqual(r.s.hutsLooted, [id]);
  }
  assert.equal(act(fresh(), { type: "hut_supplies", id: "Bad Id!" }).ok, false);
});
t("fuzz: 20000 random actions never break a limit, go negative or produce NaN", () => {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  let s = applyAction(fresh({ debugEnabled: true }), "p", { type: "select_level", level: 1, map: "forest", seed: 99 });
  const caps = (st) => B.backpack.levels[st.backpackLevel];
  for (let i = 0; i < 20000; i++) {
    const a = pick([
      () => ({ type: "gather", resource: pick(["food", "water", "wood"]), ...(rnd() < 0.3 ? { want: 1 + Math.floor(rnd() * 3) } : {}) }),
      () => ({ type: "hut_supplies", id: pick(["hut-0", "hut-1", "loc-cabin", "cave1-crate"]) }),
      () => ({ type: "cave_loot", id: pick(["c1", "c2", "c3", "c4", "c5"]), kind: pick(["medkit", "wood", "ammo", "supplies"]) }),
      () => ({ type: "consume", resource: pick(["food", "water"]) }),
      () => ({ type: "use_medkit" }),
      () => ({ type: "buy_item", itemId: pick(["backpack", "medkit", "food", "water", "wood"]) /* food / water / wood are no longer sold: must be refused */ }),
      () => ({ type: "credit_uc", amount: 1 + Math.floor(rnd() * 80) }),
      () => ({ type: "build_shelter", spotId: Math.floor(rnd() * 6) }),
      () => ({ type: "tick", dt: 0.5 + rnd() * 2 }),
    ])();
    if (a.type === "tick" || rnd() < 0.2) s = { ...s, stamina: 100, health: Math.max(s.health, 50), hunger: Math.max(s.hunger, 40), thirst: Math.max(s.thirst, 40), gameOver: false };
    const v = validateAction(s, "p", a);
    if (v.ok) s = applyAction(s, "p", a);
    const c = caps(s);
    for (const [k, cap] of [["food", c.food], ["water", c.water], ["wood", c.wood], ["medkits", c.medicine]]) {
      assert.ok(Number.isFinite(s[k]) && s[k] >= 0, k + " is " + s[k] + " after " + JSON.stringify(a));
      if (a.type !== "debug") assert.ok(s[k] <= cap, k + " " + s[k] + " > " + cap + " after " + JSON.stringify(a));
    }
    assert.ok(Number.isFinite(s.uc) && s.uc >= 0, "uc " + s.uc + " after " + JSON.stringify(a));
    assert.ok(s.backpackLevel >= 1 && s.backpackLevel <= 2);
  }
});
console.log("\n" + n + " passed");
