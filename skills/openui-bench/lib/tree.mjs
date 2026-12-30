// Strict parsing: openui-lang through the real @openuidev/lang-core parser,
// JSON through JSON.parse. Both end as the same { type, props } tree, and both
// pass the same strict component check against the library schema. Nothing is
// repaired: a truncated, fenced, prose-wrapped or half-valid answer fails.
import { parser, schema } from "./library.mjs";

const STATEMENT = /^[A-Za-z_][A-Za-z0-9_]*\s*=\s*.+$/;

const isElement = (v) => !!v && typeof v === "object" && v.type === "element";

function toTree(element) {
  const props = {};
  for (const [key, value] of Object.entries(element.props ?? {})) {
    if (Array.isArray(value)) props[key] = value.map((item) => (isElement(item) ? toTree(item) : item));
    else if (isElement(value)) props[key] = toTree(value);
    else props[key] = value;
  }
  return { type: element.typeName, props };
}

function parseOpenUI(answer) {
  const errors = [];
  const lines = answer.split(/\r?\n/);
  if (answer.includes("```")) errors.push("answer: a code fence is present");
  for (const [index, line] of lines.entries()) {
    const text = line.trim();
    if (text && !STATEMENT.test(text)) errors.push(`line ${index + 1}: not an openui-lang statement: ${text.slice(0, 60)}`);
  }
  if (errors.length) return { errors };

  const result = parser.parse(answer);
  if (!result.root) errors.push("parse: no root");
  if (result.meta.incomplete) errors.push("parse: input is incomplete (truncated)");
  if (!result.meta.statementCount) errors.push("parse: no statements");
  for (const e of result.meta.errors) errors.push(`parse: ${e.code} ${e.component ?? ""} ${e.message ?? ""}`.trim());
  if (result.meta.unresolved.length) errors.push(`parse: unresolved references: ${result.meta.unresolved.join(", ")}`);
  if (result.meta.orphaned.length) errors.push(`parse: unreachable statements: ${result.meta.orphaned.join(", ")}`);
  if (result.root && result.root.typeName !== "Root") errors.push(`parse: root is ${result.root.typeName}, not Root`);
  if (errors.length) return { errors };
  return { tree: toTree(result.root) };
}

function parseJSON(answer) {
  const errors = [];
  let raw;
  try {
    raw = JSON.parse(answer.trim());
  } catch (error) {
    return { errors: [`json: ${error.message.split("\n")[0]}`] };
  }
  return { tree: raw, errors };
}

function checkProp(value, spec, path, errors) {
  if (!spec) return;
  if (spec.$ref) {
    const name = spec.$ref.replace("#/$defs/", "");
    if (value?.type !== name) errors.push(`${path}: expected ${name}, got ${JSON.stringify(value?.type)}`);
    return checkNode(value, path, errors);
  }
  if (spec.anyOf) {
    const ok = spec.anyOf.some((branch) => {
      const branchErrors = [];
      checkProp(value, branch, path, branchErrors);
      return branchErrors.length === 0;
    });
    if (!ok) errors.push(`${path}: matches none of the allowed components`);
    return;
  }
  if (spec.type === "array") {
    if (!Array.isArray(value)) return errors.push(`${path}: expected an array`);
    value.forEach((item, index) => checkProp(item, spec.items, `${path}[${index}]`, errors));
    return;
  }
  const expected = { string: "string", number: "number", integer: "number", boolean: "boolean" }[spec.type];
  if (expected && typeof value !== expected) errors.push(`${path}: expected ${spec.type}`);
}

function checkNode(node, path, errors) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return errors.push(`${path}: expected a { type, props } node`);
  for (const key of Object.keys(node)) if (key !== "type" && key !== "props") errors.push(`${path}.${key}: unexpected key`);
  if (typeof node.type !== "string" || !schema.$defs[node.type]) return errors.push(`${path}.type: unknown component ${JSON.stringify(node.type)}`);
  const props = node.props ?? {};
  if (typeof props !== "object" || Array.isArray(props)) return errors.push(`${path}.props: expected an object`);
  const expected = schema.$defs[node.type];
  for (const key of Object.keys(props)) if (!expected.properties?.[key]) errors.push(`${path}.${key}: ${node.type} has no such prop`);
  for (const key of expected.required ?? []) if (props[key] === undefined) errors.push(`${path}.${key}: missing required prop`);
  for (const [key, value] of Object.entries(props)) checkProp(value, expected.properties?.[key], `${path}.${key}`, errors);
}

// Same check for both formats: schema-driven, so neither format gets slack.
export function checkTree(tree) {
  const errors = [];
  checkNode(tree, "root", errors);
  if (!errors.length && tree.type !== "Root") errors.push(`root.type: ${tree.type}, not Root`);
  return errors;
}

export function parseAnswer(format, answer) {
  const text = String(answer ?? "");
  if (!text.trim()) return { ok: false, errors: ["answer: empty"] };
  const parsed = format === "openui" ? parseOpenUI(text) : parseJSON(text);
  const errors = [...(parsed.errors ?? [])];
  if (parsed.tree) errors.push(...checkTree(parsed.tree));
  return { ok: errors.length === 0, tree: parsed.tree, errors };
}
