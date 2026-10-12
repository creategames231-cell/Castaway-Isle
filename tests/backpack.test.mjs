// Backpack carrying limits: server rules (src/logic.js). Run: node tests/backpack.test.mjs
import assert from "node:assert/strict";
import { setup, validateAction, applyAction, viewFor, creditUc } from "../src/logic.js";
import { BALANCE as B } from "../public/balance.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok  " + name); };
const fresh = (over = {}) => ({ ...setup(["p"]), ...over });
const act = (s, a) => { const v = validateAction(s, "p", a); return v.ok ? { ok: true, s: applyAction(s, "p", a) } : v; };

t("default limits are food 20 / water 20 / wood 30 / medicine 10", () => {
  assert.deepEqual(B.backpack.levels[1], { food: 20, water: 20, wood: 30, stone: 20, medicine: 10 });
  assert.deepEqual(B.backpack.levels[4], { food: 50, water: 50, wood: 60, stone: 50, medicine: 25 });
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
  const r = act(fresh({ food: 20, water: 20 }), { type: "hut_supplies", id: "hut-1" });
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
t("backpack level 2 raises the limits", () => {
  const s = applyAction(fresh({ debugEnabled: true }), "p", { type: "debug", backpackLevel: 2 });
  assert.equal(act({ ...s, food: 25 }, { type: "gather", resource: "food" }).s.food, 28);
  assert.equal(act({ ...s, food: 30 }, { type: "gather", resource: "food" }).ok, false);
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
t("UC: upgrade needs UC, charges the price, raises the level, stops at level 4", () => {
  const s0 = fresh();
  assert.equal(s0.uc, 0);
  assert.equal(act(s0, { type: "upgrade_backpack" }).error, "not enough UC");
  let s = { ...s0, uc: 600 };
  for (const [lvl, cost] of [[2, 60], [3, 150], [4, 300]]) {
    const before = s.uc; s = act(s, { type: "upgrade_backpack" }).s;
    assert.equal(s.backpackLevel, lvl); assert.equal(s.uc, before - cost);
  }
  assert.equal(act(s, { type: "upgrade_backpack" }).ok, false);
  assert.equal(act({ ...s, food: 49 }, { type: "gather", resource: "food" }).s.food, 50);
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
  assert.equal(act(fresh({ uc: 5 }), { type: "buy_item", itemId: "food" }).error, "Not enough UC");
  let r = act(fresh({ uc: 50, food: 3 }), { type: "buy_item", itemId: "food" });
  assert.equal(r.s.food, 8); assert.equal(r.s.uc, 40);
  assert.equal(act(fresh({ uc: 50, food: 18 }), { type: "buy_item", itemId: "food" }).error, "Backpack full"); // 5 do not fit: nothing is charged
  r = act(fresh({ uc: 100, medkits: 0 }), { type: "buy_item", itemId: "medkit" });
  assert.equal(r.s.medkits, 1); assert.equal(r.s.uc, 75);
  assert.equal(act(fresh({ uc: 100, medkits: 10 }), { type: "buy_item", itemId: "medkit" }).error, "Backpack full");
  r = act(fresh({ uc: 100 }), { type: "buy_item", itemId: "backpack" });
  assert.equal(r.s.backpackLevel, 2); assert.equal(r.s.uc, 40);
  assert.equal(act({ ...fresh({ uc: 999 }), backpackLevel: 4 }, { type: "buy_item", itemId: "backpack" }).error, "Max level");
});
console.log("\n" + n + " passed");
