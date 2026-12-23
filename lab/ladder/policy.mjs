// Pure decision: given the attempts so far, what does ladder do next?
// history: [{ tier, family, passed, protected, error_sig, output }], oldest first.
// Returns { action, tier, family, fail_class } where fail_class explains the last attempt.
export function decide(history, config) {
  const last = history.at(-1);
  const stay = (action, fail_class) => ({ action, tier: last.tier, family: last.family, fail_class });
  if (last.passed) return stay("SUCCESS", null);

  // Out of quota: same tier, other family. With no other family left, climb instead.
  if (/usage limit|\b429\b/i.test(last.output ?? "")) {
    const other = Object.keys(config.tiers[last.tier]).find((f) => f !== last.family && !history.some((a) => a.tier === last.tier && a.family === f));
    if (other) return { action: "SWITCH_FAMILY", tier: last.tier, family: other, fail_class: "quota" };
    return climb(last.tier + 1, last.family, config, "quota") ?? stay("FAIL", "quota");
  }

  // The agent did not know the code base: more effort on the same model will not help.
  if (!last.protected && /cannot find|not found|is not defined|\bundefined\b/i.test(last.output ?? "")) {
    const model = config.tiers[last.tier][last.family][0];
    const tier = config.tiers.findIndex((t, i) => i > last.tier && t[last.family]?.[0] !== model);
    return tier < 0 ? stay("FAIL", "unknown_symbol") : { action: "NEXT_MODEL", tier, family: last.family, fail_class: "unknown_symbol" };
  }

  const prev = history.at(-2);
  const sameSpot = prev && prev.tier === last.tier && prev.family === last.family;
  if (!last.protected && sameSpot && last.error_sig && last.error_sig === prev.error_sig)
    return climb(last.tier + 1, last.family, config, "repeat") ?? stay("FAIL", "repeat");

  const fail_class = last.protected ? "protected" : "error";
  const triesHere = history.filter((a) => a.tier === last.tier && a.family === last.family).length;
  if (triesHere <= config.retries_per_tier) return stay("RETRY", fail_class);
  return climb(last.tier + 1, last.family, config, fail_class) ?? stay("FAIL", fail_class);
}

const climb = (tier, family, config, fail_class) =>
  tier < config.tiers.length ? { action: "NEXT_TIER", tier, family, fail_class } : null;
