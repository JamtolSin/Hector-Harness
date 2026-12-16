// Pure decision: given the attempts so far, what does ladder do next?
// history: [{ tier, family, passed, protected, error_sig, output }], oldest first.
// Returns { action, tier, family, fail_class } where fail_class explains the last attempt.
export function decide(history, config) {
  const last = history.at(-1);
  const stay = (action, fail_class) => ({ action, tier: last.tier, family: last.family, fail_class });
  if (last.passed) return stay("SUCCESS", null);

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
