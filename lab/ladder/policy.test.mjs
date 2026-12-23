// Seam S2: policy.decide(history, config) picks ladder's next move from the attempts so far.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "./policy.mjs";

const config = {
  tiers: [
    { claude: ["m0", "low"], codex: ["c0", "low"] },
    { claude: ["m0", "high"], codex: ["c0", "high"] },
    { claude: ["m1", "medium"], codex: ["c1", "medium"] },
  ],
  retries_per_tier: 2,
  family: "claude",
};
const failed = (error_sig, more = {}) => ({ tier: 0, family: "claude", passed: false, protected: false, error_sig, output: error_sig, ...more });

test("T6: a failure with a new error retries the same tier", () => {
  assert.deepEqual(decide([failed("TypeError: a"), failed("TypeError: b")], config), { action: "RETRY", tier: 0, family: "claude", fail_class: "error" });
});

test("T7: the same error twice in a row climbs to the next tier", () => {
  assert.deepEqual(decide([failed("TypeError: a"), failed("TypeError: a")], config), { action: "NEXT_TIER", tier: 1, family: "claude", fail_class: "repeat" });
});

test("T8: a missing module or symbol skips the effort-only tier and goes to the next model", () => {
  const missing = failed("Error: Cannot find module './util.mjs'");
  assert.deepEqual(decide([missing], config), { action: "NEXT_MODEL", tier: 2, family: "claude", fail_class: "unknown_symbol" });
});

test("T9: a usage limit switches to the other family on the same tier", () => {
  assert.deepEqual(decide([failed(null, { output: "Error: usage limit reached, resets at 5pm" })], config), { action: "SWITCH_FAMILY", tier: 0, family: "codex", fail_class: "quota" });
});

test("T10: past the retry limit, a new error climbs to the next tier", () => {
  const strict = { ...config, retries_per_tier: 1 };
  assert.deepEqual(decide([failed("TypeError: a"), failed("TypeError: b")], strict), { action: "NEXT_TIER", tier: 1, family: "claude", fail_class: "error" });
});
