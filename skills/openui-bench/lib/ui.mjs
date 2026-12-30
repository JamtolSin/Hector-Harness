// Renders a { type, props } tree with React into jsdom and drives it like a
// user: submit the inquiry form with each required field missing, then once with
// everything filled; click the second result row; click retry on the status card.
// jsdom never paints, so the first-screen time is labelled as a buffered time:
// the first DOM written after the initial act() flush, not a paint.
import { JSDOM } from "jsdom";

const KEYS = ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "MouseEvent", "KeyboardEvent", "CustomEvent", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"];

let React;
let createRoot;
let act;

export async function loadDOM() {
  if (React) return;
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url: "http://localhost/" });
  for (const key of KEYS) Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true, writable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  act = React.act;
}

const h = (...args) => React.createElement(...args);
// Sub-components arrive as { type, props } nodes; the renderer wants their props.
const plain = (node) => (node && typeof node === "object" && node.props && typeof node.props === "object" ? node.props : (node ?? {}));

function InquiryForm({ props }) {
  const fields = (props.fields ?? []).map(plain);
  const [errors, setErrors] = React.useState([]);
  const [done, setDone] = React.useState(false);
  const submit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const missing = fields
      .filter((field) => field.required && !String(form.elements[field.name]?.value ?? "").trim())
      .map((field) => field.name);
    setErrors(missing);
    setDone(missing.length === 0);
  };
  return h(
    "form",
    { "data-form": props.title, onSubmit: submit, noValidate: true },
    h("h2", null, props.title),
    fields.map((field) =>
      h(
        "label",
        { key: field.name },
        field.label,
        h("input", { name: field.name, "aria-label": field.label, type: "text", defaultValue: "" }),
      ),
    ),
    h("button", { type: "submit" }, props.submitLabel),
    errors.map((name) => {
      const field = fields.find((f) => f.name === name);
      return h("p", { key: name, "data-error": name }, `${field?.label ?? name}: 필수 항목입니다.`);
    }),
    done ? h("p", { "data-success": "" }, props.successText) : null,
  );
}

function DataTable({ props }) {
  const columns = (props.columns ?? []).map(plain);
  const rows = (props.rows ?? []).map(plain);
  const [selected, setSelected] = React.useState(null);
  return h(
    "div",
    { "data-table": props.caption },
    h(
      "table",
      null,
      h("caption", null, props.caption),
      h("thead", null, h("tr", null, columns.map((column) => h("th", { key: column.key }, column.label)))),
      h(
        "tbody",
        null,
        rows.map((row) =>
          h(
            "tr",
            { key: row.id, "data-row-id": row.id, onClick: () => setSelected(row.id) },
            (row.cells ?? []).map((cell, index) => h("td", { key: index }, cell)),
          ),
        ),
      ),
    ),
    selected ? h("p", { "data-selected": "" }, selected) : null,
  );
}

function StatusCard({ props }) {
  const [retries, setRetries] = React.useState(0);
  return h(
    "section",
    { "data-card": props.title },
    h("h2", null, props.title),
    h("p", { "data-status": "" }, props.status),
    h("button", { type: "button", onClick: () => setRetries((n) => n + 1) }, props.retryLabel),
    retries ? h("p", { "data-retry": "" }, `재시도 ${retries}회`) : null,
  );
}

const COMPONENTS = { InquiryForm, DataTable, StatusCard };

function Node({ node }) {
  if (!node || typeof node !== "object") return null;
  if (node.type === "Text") return h("p", null, node.props?.text ?? "");
  if (node.type === "Root") {
    const children = Array.isArray(node.props?.children) ? node.props.children : [];
    return h("main", { "data-root": "" }, children.map((child, index) => h(Node, { key: index, node: child })));
  }
  const component = COMPONENTS[node.type];
  return component ? h(component, { props: node.props ?? {} }) : h("pre", null, `unknown ${node.type}`);
}

const text = (element) => (element ? element.textContent.trim() : null);
const click = async (element) => {
  await act(async () => element.click());
};

function formTests(screen) {
  const { data } = screen;
  const tests = [];
  const check = (name, run) => tests.push({ name, ...run() });

  const form = document.querySelector("[data-form]");
  check("form renders", () => (form ? { pass: true } : { pass: false, detail: "no [data-form]" }));
  if (!form) return { tests, form };

  check("title and labels from data", () => {
    const names = [...form.querySelectorAll("input")].map((input) => input.getAttribute("name"));
    const labels = [...form.querySelectorAll("input")].map((input) => input.getAttribute("aria-label"));
    const wantNames = data.fields.map((field) => field.name).join(",");
    const wantLabels = data.fields.map((field) => field.label).join(",");
    const ok = form.getAttribute("data-form") === data.title && names.join(",") === wantNames && labels.join(",") === wantLabels;
    return { pass: ok, detail: `names=${names.join(",")} labels=${labels.join(",")}` };
  });
  return { tests, form };
}

export async function renderAndTest(tree, screen) {
  await loadDOM();
  document.body.innerHTML = '<div id="app"></div>';
  const container = document.getElementById("app");
  const root = createRoot(container);
  const timings = {};
  const tests = [];
  const record = (name, pass, detail) => tests.push({ name, pass: !!pass, ...(detail ? { detail } : {}) });

  const started = performance.now();
  try {
    await act(async () => root.render(h(Node, { node: tree })));
  } catch (error) {
    return { ok: false, tests: [{ name: "render", pass: false, detail: error.message }], timings: { first_dom_ms: null, done_ms: null } };
  }
  timings.first_dom_ms = Math.round(performance.now() - started);
  if (!container.innerHTML.trim()) {
    return { ok: false, tests: [{ name: "render", pass: false, detail: "empty DOM" }], timings };
  }

  const { data } = screen;
  try {
    if (screen.id === "form") {
      const { tests: formChecks, form } = formTests(screen);
      tests.push(...formChecks);
      if (form) {
        const required = data.fields.filter((field) => field.required);
        for (const field of required) {
          for (const other of required) form.elements[other.name].value = other.name === field.name ? "" : "테스트";
          await click(form.querySelector('button[type="submit"]'));
          const missingError = form.querySelector(`[data-error="${field.name}"]`);
          const success = form.querySelector("[data-success]");
          record(
            `${field.name} missing blocks submit`,
            missingError && !success,
            missingError ? (success ? "success shown anyway" : "") : "no error shown",
          );
        }
        for (const field of required) form.elements[field.name].value = "테스트";
        await click(form.querySelector('button[type="submit"]'));
        const success = document.querySelectorAll("[data-success]");
        const errors = document.querySelectorAll("[data-error]");
        record(
          "exact submit succeeds",
          success.length === 1 && text(success[0]) === data.successText && errors.length === 0,
          `success=${success.length} errors=${errors.length}`,
        );
      }
    }

    if (screen.id === "table") {
      const table = document.querySelector("[data-table]");
      record("table renders", !!table);
      if (table) {
        const headers = [...table.querySelectorAll("th")].map(text);
        const ids = [...table.querySelectorAll("[data-row-id]")].map((row) => row.getAttribute("data-row-id"));
        record("caption and headers from data", text(table.querySelector("caption")) === data.caption && headers.join(",") === data.columns.map((c) => c.label).join(","), `headers=${headers.join(",")}`);
        record("row ids from data", ids.join(",") === data.rows.map((row) => row.id).join(","), `ids=${ids.join(",")}`);
        const rows = table.querySelectorAll("[data-row-id]");
        if (rows.length >= 2) {
          await click(rows[1]);
          const selected = document.querySelector("[data-selected]");
          record("second row click selects its id", text(selected)?.includes(data.rows[1].id), `selected=${text(selected)}`);
        } else record("second row click selects its id", false, `${rows.length} rows`);
      }
    }

    if (screen.id === "status") {
      const status = document.querySelector("[data-status]");
      record("status from data", text(status) === data.status, `status=${text(status)}`);
      const buttons = [...document.querySelectorAll("button")];
      const retry = buttons.find((button) => text(button) === data.retryLabel);
      record("retry button rendered", !!retry, `buttons=${buttons.map(text).join("|")}`);
      if (retry) {
        await click(retry);
        record("retry click is handled", !!document.querySelector("[data-retry]"));
      }
    }
  } catch (error) {
    record("interaction", false, error.message);
  }

  timings.done_ms = Math.round(performance.now() - started);
  await act(async () => root.unmount());
  return { ok: tests.every((test) => test.pass), tests, timings };
}
