// The one component library both formats target: openui-lang parses against it,
// JSON output is validated against the same JSON schema.
import { z } from "zod";
import { createLibrary, createParser, defineComponent } from "@openuidev/lang-core";

const Text = defineComponent({
  name: "Text",
  description: "Plain paragraph of text.",
  props: z.object({ text: z.string() }),
  component: "Text",
});

const Field = defineComponent({
  name: "Field",
  description: "One form field: its form name, its visible label, and whether it is required.",
  props: z.object({ name: z.string(), label: z.string(), required: z.boolean() }),
  component: "Field",
});

const InquiryForm = defineComponent({
  name: "InquiryForm",
  description: "Inquiry form that blocks submit until every required field is filled, then shows successText.",
  props: z.object({
    title: z.string(),
    fields: z.array(Field.ref),
    submitLabel: z.string(),
    successText: z.string(),
  }),
  component: "InquiryForm",
});

const Column = defineComponent({
  name: "Column",
  description: "Table column: its key and its visible label.",
  props: z.object({ key: z.string(), label: z.string() }),
  component: "Column",
});

const Row = defineComponent({
  name: "Row",
  description: "Table row: its id and one cell per column, in column order.",
  props: z.object({ id: z.string(), cells: z.array(z.string()) }),
  component: "Row",
});

const DataTable = defineComponent({
  name: "DataTable",
  description: "Result table; clicking a row selects it.",
  props: z.object({
    caption: z.string(),
    columns: z.array(Column.ref),
    rows: z.array(Row.ref),
  }),
  component: "DataTable",
});

const StatusCard = defineComponent({
  name: "StatusCard",
  description: "Job status card that shows the current status and a retry button.",
  props: z.object({ title: z.string(), status: z.string(), retryLabel: z.string() }),
  component: "StatusCard",
});

const Root = defineComponent({
  name: "Root",
  description: "Page container. Every screen is one Root.",
  props: z.object({
    children: z.array(z.union([Text.ref, InquiryForm.ref, DataTable.ref, StatusCard.ref])),
  }),
  component: "Root",
});

export const library = createLibrary({
  components: [Text, Field, InquiryForm, Column, Row, DataTable, StatusCard, Root],
  root: "Root",
});

export const schema = library.toJSONSchema();
export const parser = createParser(schema);
