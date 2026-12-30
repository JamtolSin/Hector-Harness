// One attempt: parse the answer strictly, render it, drive it, keep the numbers.
// Nothing is retried and nothing is repaired, so a failure stays a failure.
import { parseAnswer } from "./tree.mjs";
import { renderAndTest } from "./ui.mjs";

export async function evaluateAttempt({ screen, format, answer, usage }) {
  const parseStarted = performance.now();
  const parsed = parseAnswer(format, answer);
  const t_parse_ms = Math.round(performance.now() - parseStarted);

  const rendered = parsed.ok
    ? await renderAndTest(parsed.tree, screen)
    : { ok: false, tests: [], timings: { first_dom_ms: null, done_ms: null } };

  const metricsOk = Number.isInteger(usage?.reasoning_output_tokens) && typeof usage.output_tokens === "number" && typeof usage.input_tokens === "number";
  return {
    screen: screen.id,
    format,
    pass: parsed.ok && rendered.ok,
    parse_ok: parsed.ok,
    parse_errors: parsed.errors,
    render_ok: rendered.ok,
    tests: rendered.tests,
    t_parse_ms,
    first_dom_ms: rendered.timings.first_dom_ms,
    done_ms: rendered.timings.done_ms,
    usage: usage ?? null,
    metrics_ok: metricsOk,
    output_minus_reasoning: metricsOk ? Math.max(0, usage.output_tokens - usage.reasoning_output_tokens) : null,
    answer,
  };
}
