// Success-only medians and the go/hold rule from the issue: openui-lang may be
// proposed only when no screen loses success rate and its output tokens drop.
// Missing metrics or a format with zero successes never passes.
export function median(values) {
  const clean = values.filter((value) => typeof value === "number" && !Number.isNaN(value)).sort((a, b) => a - b);
  if (!clean.length) return null;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[middle] : ((clean[middle - 1] + clean[middle]) / 2);
}

const METRICS = ["output_tokens", "output_minus_reasoning", "first_dom_ms", "done_ms"];

export function summarize(records) {
  const rows = [];
  const screens = [...new Set(records.map((record) => record.screen))];
  const formats = [...new Set(records.map((record) => record.format))];
  for (const screen of screens)
    for (const format of formats) {
      const all = records.filter((record) => record.screen === screen && record.format === format);
      const successes = all.filter((record) => record.pass);
      const measured = successes.filter((record) => record.metrics_ok);
      const medians = {};
      for (const metric of METRICS) {
        const values = measured.map((record) => (metric === "output_tokens" ? record.usage?.output_tokens : record[metric]));
        medians[metric] = median(values);
      }
      rows.push({
        screen,
        format,
        attempts: all.length,
        successes: successes.length,
        success_rate: all.length ? successes.length / all.length : 0,
        with_metrics: measured.length,
        missing_metrics: all.length - all.filter((record) => record.metrics_ok).length,
        medians,
      });
    }
  return rows;
}

export function verdict(records, rows) {
  const reasons = [];
  const missing = records.filter((record) => !record.metrics_ok).length;
  if (missing) reasons.push(`${missing} attempts have no usage metrics`);
  if (!records.length) reasons.push("no attempts");

  for (const row of rows) if (row.successes === 0) reasons.push(`${row.screen}/${row.format}: zero successes, nothing to compare`);

  const screens = [...new Set(rows.map((row) => row.screen))];
  for (const screen of screens) {
    const openui = rows.find((row) => row.screen === screen && row.format === "openui");
    const json = rows.find((row) => row.screen === screen && row.format === "json");
    if (!openui || !json) {
      reasons.push(`${screen}: a format is missing`);
      continue;
    }
    if (openui.success_rate < json.success_rate) reasons.push(`${screen}: openui-lang success rate is lower (${openui.successes}/${openui.attempts} vs ${json.successes}/${json.attempts})`);
    const a = openui.medians.output_minus_reasoning;
    const b = json.medians.output_minus_reasoning;
    if (a === null || b === null) reasons.push(`${screen}: no success medians (openui ${a}, json ${b})`);
    else if (a >= b) reasons.push(`${screen}: output tokens minus reasoning did not drop (openui ${a} vs json ${b})`);
  }

  const blocked = reasons.length > 0;
  return { status: blocked ? "hold" : "pass", reasons };
}

export function toMarkdown(rows, decision, meta = {}) {
  const lines = [
    "# openui-lang vs JSON 직접 생성",
    "",
    `모델: \`${meta.model ?? "?"}\`, effort ${meta.effort ?? "?"}, 화면 3개 × 형식 2개 × 반복 ${meta.reps ?? "?"}회 = ${meta.attempts ?? rows.reduce((n, r) => n + r.attempts, 0)}회, 재시도 없음.`,
    "",
    "| 화면 | 형식 | 시도 | 성공 | 성공률 | metrics | output tokens | output-reasoning | 첫 DOM ms | 완료 ms |",
    "|---|---|---|---|---|---|---|---|---|---|",
  ];
  for (const row of rows) {
    const m = row.medians;
    lines.push(
      `| ${row.screen} | ${row.format} | ${row.attempts} | ${row.successes} | ${(row.success_rate * 100).toFixed(0)}% | ${row.with_metrics}/${row.attempts} | ${m.output_tokens ?? "-"} | ${m.output_minus_reasoning ?? "-"} | ${m.first_dom_ms ?? "-"} | ${m.done_ms ?? "-"} |`,
    );
  }
  lines.push("", `판정: **${decision.status}**`, "");
  if (decision.reasons.length) lines.push(...decision.reasons.map((reason) => `- ${reason}`));
  lines.push("", "중앙값은 성공한 회차만 계산했다. 비용은 단가가 확인되지 않아 계산하지 않았다.");
  return `${lines.join("\n")}\n`;
}
