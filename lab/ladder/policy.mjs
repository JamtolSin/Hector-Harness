// Pure decision: given the attempts so far, what does ladder do next?
// history: [{ tier, family, passed }], oldest first. Returns { action, tier, family }.
export function decide(history, config) {
  const last = history.at(-1);
  const stay = (action) => ({ action, tier: last.tier, family: last.family });
  if (last.passed) return stay("SUCCESS");

  const triesHere = history.filter((a) => a.tier === last.tier && a.family === last.family).length;
  if (triesHere <= config.retries_per_tier) return stay("RETRY");
  return climb(last.tier + 1, last.family, config) ?? stay("FAIL");
}

const climb = (tier, family, config) => (tier < config.tiers.length ? { action: "NEXT_TIER", tier, family } : null);
