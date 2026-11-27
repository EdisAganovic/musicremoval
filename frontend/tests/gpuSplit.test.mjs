import assert from "node:assert/strict";
import { rebalanceSplit, toIntegerSplit } from "../src/components/gpuSplit.js";

const total = (split) => Object.values(split).reduce((a, b) => a + b, 0);

assert.deepEqual(toIntegerSplit({ a: 50, b: 50 }), { a: 50, b: 50 });
const thirds = toIntegerSplit({ a: 33.33, b: 33.33, c: 33.34 });
assert.equal(total(thirds), 100);
assert.ok(Object.values(thirds).every((v) => v >= 1));
assert.equal(total(toIntegerSplit({ a: 0, b: 0 })), 100);

for (const start of [{ a: 60, b: 40 }, { a: 50, b: 30, c: 20 }, { a: 25, b: 25, c: 25, d: 25 }]) {
  for (const key of Object.keys(start)) {
    for (const value of [1, 17, 50, 99, 100, 0]) {
      const next = rebalanceSplit(start, key, value);
      assert.equal(total(next), 100, JSON.stringify([start, key, value, next]));
      assert.ok(Object.values(next).every((v) => Number.isInteger(v) && v >= 1));
    }
  }
}
assert.deepEqual(rebalanceSplit({ a: 60, b: 40 }, "a", 70), { a: 70, b: 30 });
console.log("gpuSplit ok");
