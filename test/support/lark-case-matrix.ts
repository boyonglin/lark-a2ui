import type { A2uiComponent } from "../../src/v1_0/index.js";
import { button, choice, column, component, field, form, row, text } from "./a2ui.js";

export interface LarkMatrixCase {
  id: string;
  components: A2uiComponent[];
  data?: Record<string, unknown>;
}

const label = text("label", "Send");
const stack = (...children: A2uiComponent[]) => [
  column(
    "root",
    children.map(({ id }) => id),
  ),
  ...children,
];
const inForm = (...fields: A2uiComponent[]) => [
  form(
    "root",
    fields.map(({ id }) => id),
    "send",
  ),
  ...fields,
  label,
  button("send", Object.fromEntries(fields.map(({ id }) => [id, { "@path": `/form/${id}` }])), {
    variant: "primary",
  }),
];
const card = (props: Record<string, unknown>) => [
  component("Card", "root", { title: "Title", children: ["body"], ...props }),
  text("body"),
];
const people = { people: [{ name: "Alex" }, { name: "Sam" }, { name: "Kim" }] };
const each = (componentId: string) => ({ componentId, path: "/people" });
const greeting = {
  "@call": "formatString",
  args: { value: "${@index(offset: 1)}. ${name}" },
};

const layoutCases: LarkMatrixCase[] = [
  { id: "text_literal", components: [text("root", "Plain text")] },
  { id: "text_markdown", components: [text("root", "**Bold** and _italic_\n- item")] },
  { id: "text_html_escaped", components: [text("root", "<at id=all></at> 1 < 2")] },
  { id: "text_bound", components: [text("root", { "@path": "/a" })], data: { a: "Bound" } },
  { id: "text_long", components: [text("root", "Long text. ".repeat(200))] },
  { id: "column", components: stack(text("a"), text("b")) },
  { id: "column_gap", components: [column("root", ["a", "b"], { gap: 16 }), text("a"), text("b")] },
  { id: "divider", components: stack(text("a"), component("Divider", "line"), text("b")) },
  ...["start", "center", "end"].map((justify) => ({
    id: `row_${justify}`,
    components: [row("root", ["a", "b"], { justify }), text("a"), text("b")],
  })),
  { id: "row_gap", components: [row("root", ["a", "b"], { gap: 24 }), text("a"), text("b")] },
  { id: "row_in_column", components: [...stack(row("r", ["a", "b"])), text("a"), text("b")] },
  { id: "box_plain", components: [component("Box", "root", { children: ["a"] }), text("a")] },
  {
    id: "box_styled",
    components: [
      component("Box", "root", { children: ["a"], tone: "warning", padding: 12 }),
      text("a"),
    ],
  },
  {
    id: "box_in_row",
    components: [
      row("root", ["x", "y"]),
      component("Box", "x", { children: ["a"], tone: "success" }),
      component("Box", "y", { children: ["b"], tone: "danger" }),
      text("a"),
      text("b"),
    ],
  },
  { id: "card_default", components: card({}) },
  { id: "card_subtitle", components: card({ subtitle: "Subtitle" }) },
  ...["neutral", "info", "success", "warning", "danger"].map((tone) => ({
    id: `card_${tone}`,
    components: card({ tone }),
  })),
];

const listCases: LarkMatrixCase[] = [
  { id: "list_text", components: [column("root", each("p")), text("p", greeting)], data: people },
  { id: "list_row", components: [row("root", each("p")), text("p", greeting)], data: people },
  {
    id: "list_buttons",
    components: [
      column("root", each("item")),
      row("item", ["p", "pick"]),
      text("p", greeting),
      label,
      button("pick", { name: { "@path": "name" } }),
    ],
    data: people,
  },
  {
    id: "list_empty",
    components: [
      column("root", ["a", "l"]),
      text("a"),
      column("l", each("p")),
      text("p", greeting),
    ],
    data: { people: [] },
  },
];

const sales = {
  rows: [
    { name: "Alex", amount: 120000, rate: { text: "108%", tone: "success" } },
    { name: "Sam", amount: 76000, rate: { text: "76%", tone: "danger" } },
    { name: "Kim", rate: "New" },
  ],
};
const salesTable = (id: string) =>
  component("Table", id, {
    columns: [
      { name: "name", label: "Name" },
      { name: "amount", label: "Amount", type: "number" },
      { name: "rate", label: "Rate", type: "tag" },
    ],
    rows: { "@path": "/rows" },
  });

const tableCases: LarkMatrixCase[] = [
  { id: "table", components: [salesTable("root")], data: sales },
  { id: "table_empty", components: stack(text("a"), salesTable("t")), data: { rows: [] } },
  {
    id: "table_in_card",
    components: [
      component("Card", "root", { title: "Sales", children: ["wrap", "more"] }),
      column("wrap", ["a", "t"], { gap: 8 }),
      text("a"),
      salesTable("t"),
      label,
      button("more"),
    ],
    data: sales,
  },
];

const buttonCases: LarkMatrixCase[] = [
  ...["default", "primary", "danger"].map((variant) => ({
    id: `button_${variant}`,
    components: [label, button("root", {}, { variant })],
  })),
  {
    id: "button_context",
    components: [label, button("root", { text: "a", count: 7, ok: true, list: [1, { a: 1 }] })],
  },
  {
    id: "button_bound_label",
    components: [text("label", { "@path": "/a" }), button("root")],
    data: { a: "Bound label" },
  },
  {
    id: "button_open_url",
    components: [
      label,
      button(
        "root",
        {},
        {
          action: {
            functionCall: { "@call": "openUrl", args: { url: "https://example.com/a?b=1" } },
          },
        },
      ),
    ],
  },
  {
    id: "button_row",
    components: [row("root", ["yes", "no"]), label, button("yes"), button("no")],
  },
];

const inputCases: LarkMatrixCase[] = [
  ...["shortText", "longText", "number", "email", "obscured"].map((variant) => ({
    id: `text_field_${variant}`,
    components: inForm(field("TextField", "value", { variant })),
    ...(variant === "email" ? { data: { form: { value: "a@example.com" } } } : {}),
  })),
  {
    id: "text_field_required",
    components: inForm(field("TextField", "value", { required: true })),
  },
  {
    id: "text_field_placeholder",
    components: inForm(field("TextField", "value", { placeholder: "Type here", maxLength: 20 })),
  },
  {
    id: "text_field_initial",
    components: inForm(field("TextField", "value")),
    data: { form: { value: "Initial" } },
  },
  { id: "choice_single", components: inForm(choice("value", ["a", "b"])) },
  {
    id: "choice_multiple",
    components: inForm(choice("value", ["a", "b"], { variant: "multipleSelection" })),
  },
  { id: "choice_required", components: inForm(choice("value", ["a", "b"], { required: true })) },
  {
    id: "choice_single_initial",
    components: inForm(choice("value", ["a", "b"])),
    data: { form: { value: ["b"] } },
  },
  {
    id: "choice_multiple_initial",
    components: inForm(choice("value", ["a", "b", "c"], { variant: "multipleSelection" })),
    data: { form: { value: ["a", "c"] } },
  },
  {
    id: "choice_bound_options",
    components: inForm(field("ChoicePicker", "value", { options: { "@path": "/options" } })),
    data: { options: [{ label: "One", value: "1" }] },
  },
  ...(
    [
      ["date", {}, "2026-05-07"],
      ["time", { enableDate: false, enableTime: true }, "09:30"],
      ["datetime", { enableTime: true }, "2026-05-07 09:30"],
    ] as const
  ).flatMap(([mode, props, value]) => [
    { id: `picker_${mode}`, components: inForm(field("DateTimeInput", "value", props)) },
    {
      id: `picker_${mode}_initial`,
      components: inForm(field("DateTimeInput", "value", props)),
      data: { form: { value } },
    },
  ]),
  { id: "person_single", components: inForm(field("PersonPicker", "value")) },
  {
    id: "person_multiple",
    components: inForm(field("PersonPicker", "value", { variant: "multipleSelection" })),
  },
  {
    id: "person_offered_initial",
    components: inForm(field("PersonPicker", "value", { people: { "@path": "/people" } })),
    data: { people: ["ou_a", "ou_b"], form: { value: ["ou_b"] } },
  },
  {
    id: "form_all_inputs",
    components: inForm(
      field("TextField", "note", { variant: "longText" }),
      choice("level", ["low", "high"]),
      choice("tags", ["a", "b"], { variant: "multipleSelection" }),
      field("DateTimeInput", "when", { enableTime: true }),
    ),
  },
  {
    id: "form_in_card",
    components: [
      component("Card", "root", { title: "Request", tone: "info", children: ["wrap", "cancel"] }),
      column("wrap", ["f"], { gap: 8 }),
      form("f", ["note"], "send"),
      field("TextField", "note"),
      label,
      button("send", { note: { "@path": "/form/note" } }),
      button("cancel"),
    ],
  },
  {
    id: "form_two",
    components: [
      ...stack(form("f1", ["a"], "send_a"), form("f2", ["b"], "send_b")),
      field("TextField", "a"),
      field("TextField", "b"),
      label,
      button("send_a", { a: { "@path": "/form/a" } }),
      button("send_b", { b: { "@path": "/form/b" } }),
    ],
  },
];

export const larkCaseMatrix: LarkMatrixCase[] = [
  ...layoutCases,
  ...listCases,
  ...tableCases,
  ...buttonCases,
  ...inputCases,
];
