#!/usr/bin/env node
// Offline self-test: no model calls. Checks the strict parsers, the shared
// component check, the jsdom interaction tests, the codex JSONL reader, the
// alternating 30-attempt plan, and the success-only medians / verdict rule.
//
//   node selftest.mjs
import "./lib/env.mjs";
import assert from "node:assert/strict";
import { parseCodexEvents, codexArgs } from "./lib/codex.mjs";
import { evaluateAttempt } from "./lib/evaluate.mjs";
import { median, summarize, verdict } from "./lib/report.mjs";
import { buildPrompt, planAttempts, screens } from "./lib/screens.mjs";
import { parseAnswer } from "./lib/tree.mjs";

const cases = [];
const test = (name, run) => cases.push({ name, run });

const FORM_LANG = `root = Root([intro, form])
intro = Text("아래 항목을 채워 문의를 보내 주세요.")
form = InquiryForm("문의 접수", [name, email, message, phone], "문의 보내기", "문의가 접수되었습니다.")
name = Field("name", "이름", true)
email = Field("email", "이메일", true)
message = Field("message", "문의 내용", true)
phone = Field("phone", "연락처", false)`;

const FORM_JSON = JSON.stringify({
  type: "Root",
  props: {
    children: [
      { type: "Text", props: { text: "아래 항목을 채워 문의를 보내 주세요." } },
      {
        type: "InquiryForm",
        props: {
          title: "문의 접수",
          fields: [
            { type: "Field", props: { name: "name", label: "이름", required: true } },
            { type: "Field", props: { name: "email", label: "이메일", required: true } },
            { type: "Field", props: { name: "message", label: "문의 내용", required: true } },
            { type: "Field", props: { name: "phone", label: "연락처", required: false } },
          ],
          submitLabel: "문의 보내기",
          successText: "문의가 접수되었습니다.",
        },
      },
    ],
  },
});

const TABLE_LANG = `root = Root([table])
table = DataTable("주문 처리 결과", [customer, amount, state], [r1, r2, r3])
customer = Column("customer", "고객")
amount = Column("amount", "금액")
state = Column("state", "상태")
r1 = Row("ORD-1001", ["김민수", "120,000원", "완료"])
r2 = Row("ORD-1002", ["이서연", "88,000원", "대기"])
r3 = Row("ORD-1003", ["박준호", "45,500원", "취소"])`;

const TABLE_JSON = JSON.stringify({
  type: "Root",
  props: {
    children: [
      {
        type: "DataTable",
        props: {
          caption: "주문 처리 결과",
          columns: [
            { type: "Column", props: { key: "customer", label: "고객" } },
            { type: "Column", props: { key: "amount", label: "금액" } },
            { type: "Column", props: { key: "state", label: "상태" } },
          ],
          rows: [
            { type: "Row", props: { id: "ORD-1001", cells: ["김민수", "120,000원", "완료"] } },
            { type: "Row", props: { id: "ORD-1002", cells: ["이서연", "88,000원", "대기"] } },
            { type: "Row", props: { id: "ORD-1003", cells: ["박준호", "45,500원", "취소"] } },
          ],
        },
      },
    ],
  },
});

const STATUS_LANG = `root = Root([card])
card = StatusCard("배포 상태", "배포 실패 — 롤백 완료", "다시 시도")`;

const STATUS_JSON = JSON.stringify({
  type: "Root",
  props: { children: [{ type: "StatusCard", props: { title: "배포 상태", status: "배포 실패 — 롤백 완료", retryLabel: "다시 시도" } }] },
});

const screenOf = (id) => screens.find((screen) => screen.id === id);

// --- plan ------------------------------------------------------------------
test("30 attempts: 5 per format per screen, order alternating", () => {
  const plan = planAttempts(5);
  assert.equal(plan.length, 30);
  const count = (screen, format) => plan.filter((a) => a.screen.id === screen && a.format === format).length;
  for (const screen of ["form", "table", "status"]) for (const format of ["openui", "json"]) assert.equal(count(screen, format), 5);
  for (const screen of ["form", "table", "status"]) {
    const orders = [...new Set(plan.filter((a) => a.screen.id === screen).map((a) => a.format))];
    assert.deepEqual(orders, screen === "table" ? ["json", "openui"] : ["openui", "json"]);
    const perRep = [1, 2, 3, 4, 5].map((rep) => plan.find((a) => a.screen.id === screen && a.rep === rep).format);
    assert.deepEqual(perRep, screen === "table" ? ["json", "openui", "json", "openui", "json"] : ["openui", "json", "openui", "json", "openui"]);
  }
});

test("prompts are identical except the output-format block", () => {
  for (const screen of screens) {
    const lang = buildPrompt(screen, "openui");
    const json = buildPrompt(screen, "json");
    const head = lang.split("## 출력 형식")[0];
    assert.equal(head, json.split("## 출력 형식")[0], screen.id);
    assert.ok(lang.includes("openui-lang") && json.includes('"$defs"'), screen.id);
  }
});

// --- codex events ----------------------------------------------------------
const STREAM = [
  { type: "thread.started", thread_id: "t" },
  { type: "turn.started" },
  { type: "item.completed", item: { id: "item_0", type: "agent_message", phase: "final_answer", text: "root = Root([])" } },
  { type: "turn.completed", usage: { input_tokens: 1200, cached_input_tokens: 800, output_tokens: 340, reasoning_output_tokens: 120 } },
]
  .map((event) => JSON.stringify(event))
  .join("\n");

test("codex JSONL: one final answer plus usage including reasoning", () => {
  const events = parseCodexEvents(STREAM);
  assert.deepEqual(events.answers, ["root = Root([])"]);
  assert.deepEqual(events.toolCalls, []);
  assert.equal(events.turns, 1);
  assert.deepEqual(events.usage, { input_tokens: 1200, cached_input_tokens: 800, output_tokens: 340, reasoning_output_tokens: 120 });
});

test("codex JSONL: a tool call is visible, a missing usage is null", () => {
  const withTool = parseCodexEvents([{ type: "item.completed", item: { type: "command_execution" } }, { type: "turn.completed", usage: { output_tokens: 5 } }].map((e) => JSON.stringify(e)).join("\n"));
  assert.deepEqual(withTool.toolCalls, ["command_execution"]);
  assert.equal(withTool.usage, null);
});

test("codex command line is the documented one", () => {
  const args = codexArgs("hello");
  for (const flag of ["exec", "--ignore-user-config", "--ephemeral", "--skip-git-repo-check", "-s", "read-only", "--effort", "low", "--json"]) assert.ok(args.includes(flag), flag);
  assert.equal(args[args.indexOf("-m") + 1], "gpt-6.3-astra");
  assert.equal(args.at(-1), "hello");
});

// --- strict parsing --------------------------------------------------------
test("openui-lang and JSON answers both parse and validate", () => {
  for (const [format, answer] of [["openui", FORM_LANG], ["json", FORM_JSON], ["openui", TABLE_LANG], ["json", TABLE_JSON], ["openui", STATUS_LANG], ["json", STATUS_JSON]]) {
    const result = parseAnswer(format, answer);
    assert.deepEqual(result.errors, [], `${format}: ${answer.slice(0, 40)}`);
    assert.equal(result.ok, true);
    assert.equal(result.tree.type, "Root");
  }
});

test("invalid answers are rejected, not repaired", () => {
  const rejected = [
    ["openui", `다음과 같이 만들었습니다.\n${STATUS_LANG}`],
    ["openui", `\`\`\`openui-lang\n${STATUS_LANG}\n\`\`\``],
    ["openui", `root = Root([card])\ncard = StatusCard("배포 상태", "배포 실패")`],
    ["openui", `root = Root([missing])`],
    ["openui", `root = Root([])\nextra = Text("쓰이지 않음")`],
    ["openui", `root = Root([card])\ncard = StatusCard("배포 상태", "배포 실패 — 롤백 완료", "다시 시도"`],
    ["openui", `root = Root([card])\ncard = Chart("x")`],
    ["json", `Sure! ${STATUS_JSON}`],
    ["json", "```json\n" + STATUS_JSON + "\n```"],
    ["json", JSON.stringify({ type: "Root", props: { children: [{ type: "Field", props: { name: "a", label: "b", required: true } }] } })],
    ["json", JSON.stringify({ type: "Root", props: { children: [{ type: "StatusCard", props: { title: "배포 상태", status: "실패" } }] } })],
    ["json", JSON.stringify({ type: "Root", props: { children: [{ type: "StatusCard", props: { title: "t", status: "s", retryLabel: "r", extra: 1 } }] } })],
    ["openui", ""],
  ];
  for (const [format, answer] of rejected) {
    const result = parseAnswer(format, answer);
    assert.equal(result.ok, false, `${format} should fail: ${answer.slice(0, 60)}`);
    assert.ok(result.errors.length > 0, `${format}: no reason recorded`);
  }
});

// --- interaction tests -----------------------------------------------------
const USAGE = { input_tokens: 1000, cached_input_tokens: 0, output_tokens: 300, reasoning_output_tokens: 100 };

test("form: each required field missing blocks submit, then one exact submit succeeds", async () => {
  for (const [format, answer] of [["openui", FORM_LANG], ["json", FORM_JSON]]) {
    const record = await evaluateAttempt({ screen: screenOf("form"), format, answer, usage: USAGE });
    assert.equal(record.pass, true, `${format}: ${JSON.stringify(record.tests)}\n${record.parse_errors}`);
    assert.deepEqual(record.parse_errors, []);
    const names = record.tests.map((t) => t.name);
    for (const field of ["name", "email", "message"]) assert.ok(names.includes(`${field} missing blocks submit`), `${format}: ${names}`);
    assert.ok(names.includes("exact submit succeeds"));
    assert.equal(record.output_minus_reasoning, 200);
  }
});

test("table: second row click selects the id from the data", async () => {
  for (const [format, answer] of [["openui", TABLE_LANG], ["json", TABLE_JSON]]) {
    const record = await evaluateAttempt({ screen: screenOf("table"), format, answer, usage: USAGE });
    assert.equal(record.pass, true, `${format}: ${JSON.stringify(record.tests)}`);
    assert.ok(record.tests.some((t) => t.name === "second row click selects its id" && t.pass), format);
  }
});

test("status: status text and retry click", async () => {
  for (const [format, answer] of [["openui", STATUS_LANG], ["json", STATUS_JSON]]) {
    const record = await evaluateAttempt({ screen: screenOf("status"), format, answer, usage: USAGE });
    assert.equal(record.pass, true, `${format}: ${JSON.stringify(record.tests)}`);
    assert.ok(record.tests.some((t) => t.name === "retry click is handled" && t.pass), format);
  }
});

test("a screen that renders the wrong data fails", async () => {
  const wrongFields = JSON.stringify({
    type: "Root",
    props: {
      children: [
        {
          type: "InquiryForm",
          props: { title: "문의 접수", fields: [{ type: "Field", props: { name: "name", label: "이름", required: true } }], submitLabel: "보내기", successText: "끝" },
        },
      ],
    },
  });
  const record = await evaluateAttempt({ screen: screenOf("form"), format: "json", answer: wrongFields, usage: USAGE });
  assert.equal(record.pass, false);

  const wrongRow = TABLE_LANG.replace('r2 = Row("ORD-1002"', 'r2 = Row("ORD-9999"');
  const table = await evaluateAttempt({ screen: screenOf("table"), format: "openui", answer: wrongRow, usage: USAGE });
  assert.equal(table.pass, false);
});

test("timings are recorded, first DOM before completion", async () => {
  const record = await evaluateAttempt({ screen: screenOf("table"), format: "openui", answer: TABLE_LANG, usage: USAGE });
  assert.equal(typeof record.first_dom_ms, "number");
  assert.ok(record.first_dom_ms >= 0 && record.done_ms >= record.first_dom_ms);
  assert.ok(Number.isFinite(record.t_parse_ms));
});

// --- medians and verdict ---------------------------------------------------
const row = (screen, format, pass, output, reasoning = 0, metrics = true) => ({
  screen,
  format,
  pass,
  metrics_ok: metrics,
  usage: metrics ? { output_tokens: output, input_tokens: 100, reasoning_output_tokens: reasoning } : null,
  output_minus_reasoning: metrics ? output - reasoning : null,
  first_dom_ms: 5,
  done_ms: 9,
});

test("medians use successes only", () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
  const records = [row("form", "openui", true, 100), row("form", "openui", true, 200), row("form", "openui", false, 10)];
  const [summary] = summarize(records);
  assert.equal(summary.attempts, 3);
  assert.equal(summary.successes, 2);
  assert.equal(summary.medians.output_tokens, 150);
});

test("verdict passes only when no screen loses success rate and output drops", () => {
  const good = [row("form", "openui", true, 100, 20), row("form", "openui", true, 120, 20), row("form", "json", true, 260), row("form", "json", false, 240)];
  const passed = verdict(good, summarize(good));
  assert.equal(passed.status, "pass", passed.reasons.join("; "));
  assert.equal(summarize(good).find((r) => r.format === "openui").medians.output_minus_reasoning, 90);

  const higher = [row("form", "openui", true, 300), row("form", "json", true, 200)];
  assert.equal(verdict(higher, summarize(higher)).status, "hold");

  const lowerRate = [row("form", "openui", true, 100), row("form", "openui", false, 100), row("form", "json", true, 200), row("form", "json", true, 200)];
  assert.equal(verdict(lowerRate, summarize(lowerRate)).status, "hold");

  const noSuccess = [row("form", "openui", false, 100), row("form", "json", true, 200)];
  const decision = verdict(noSuccess, summarize(noSuccess));
  assert.equal(decision.status, "hold");
  assert.ok(decision.reasons.some((reason) => reason.includes("zero successes")));

  const missingMetrics = [row("form", "openui", true, 100), row("form", "json", true, 200, 0, false)];
  assert.equal(verdict(missingMetrics, summarize(missingMetrics)).status, "hold");
});

// --- runner ----------------------------------------------------------------
let failed = 0;
for (const { name, run } of cases) {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${error.message.split("\n").slice(0, 6).join("\n     ")}`);
  }
}
console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);
