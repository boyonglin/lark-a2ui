import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { renderSurface, SurfaceStore, validateTemplate } from "../../src/v1_0/index.js";
import {
  button,
  click,
  column,
  component,
  createSurface,
  field,
  findElement,
  form,
  listElements,
  load,
  text,
  validate,
} from "../support/a2ui.js";

type Props = Record<string, unknown>;

const table = (id: string, type?: string) =>
  component("Table", id, {
    columns: [{ name: "a", label: "A", ...(type === undefined ? {} : { type }) }],
    rows: { "@path": "/rows" },
  });
const renderRows = (value: unknown, type?: string) =>
  listElements(renderSurface(load([table("root", type)], { rows: [{ a: value }] })).card)[0]?.rows;

describe("Table", () => {
  test("renders each column type", () => {
    assert.deepEqual(renderRows("<at id=all></at>"), [{ a: "<at id=all></at>" }]);
    assert.deepEqual(renderRows(false), [{ a: "false" }]);
    assert.deepEqual(renderRows(0, "number"), [{ a: 0 }]);
    assert.deepEqual(renderRows("x", "tag"), [{ a: [{ text: "x", color: "neutral" }] }]);
    assert.deepEqual(renderRows({ text: "x", tone: "danger" }, "tag"), [
      { a: [{ text: "x", color: "red" }] },
    ]);
  });

  test("leaves missing cells empty and ignores inherited or extra properties", () => {
    const surface = load([table("root")], { rows: [{}, { a: null }, { b: "hidden" }] });
    assert.deepEqual(listElements(renderSurface(surface).card)[0]?.rows, [{}, {}, {}]);
  });

  test.each<[unknown, string | undefined, RegExp]>([
    ["12", "number", /needs numbers/],
    [{ b: 1 }, undefined, /needs text/],
    [{ tone: "info" }, "tag", /needs text/],
    [{ text: "x", tone: "pink" }, "tag", /tone must be one of/],
    [{ text: "x", tone: "toString" }, "tag", /tone must be one of/],
  ])("rejects cell %j in a %s column", (value, type, expected) => {
    assert.throws(() => renderRows(value, type), expected);
  });

  test("treats rows as data, even with a property named tag", () => {
    const tags = component("Table", "root", {
      columns: [{ name: "tag", label: "Tag" }],
      rows: { "@path": "/rows" },
    });
    renderSurface(load([tags], { rows: Array(300).fill({ tag: "table" }) }));
  });

  test("skips rows deleted from the data model", () => {
    const store = new SurfaceStore();
    store.applyMessages(createSurface([table("root")], { rows: [{ a: "1" }, { a: "2" }] }));
    store.applyMessages({
      version: "1.0",
      updateDataModel: { surfaceId: "s", path: "/rows/0", value: null },
    });
    assert.deepEqual(listElements(renderSurface(store.getSurface("s")).card)[0]?.rows, [
      { a: "2" },
    ]);
  });

  test("a template with a wrong column name or no sample row is rejected", () => {
    const check = (rows: Props[]) =>
      validateTemplate({
        name: "t",
        description: "d",
        parameters: {
          rows: {
            type: "array",
            items: { type: "object", properties: { b: { type: "string" } } },
          },
        },
        components: [table("root")],
        sampleData: { rows },
      }).issues.map(({ message }) => message);
    assert.deepEqual(check([{ b: "x" }]), ["No row at '/rows' has 'a'"]);
    assert.deepEqual(check([]), ["Table 'root' needs at least one sample row"]);
  });

  test("rejects rows that are not a list of objects and warns when they are missing", () => {
    assert.throws(() => renderSurface(load([table("root")], { rows: ["x"] })), /list of objects/);
    assert.equal(renderSurface(load([table("root")])).warnings[0]?.message, "No list at '/rows'");
  });

  test("is placed at the top level, never in a form, at most five times", () => {
    const wrapped = [
      column("root", ["box"], { gap: 8 }),
      component("Box", "box", { children: ["t"] }),
    ];
    const { card } = renderSurface(load([...wrapped, table("t")], { rows: [] }));
    assert.deepEqual(
      listElements(card).map(({ tag }) => tag),
      ["table"],
    );
    assert.throws(
      () =>
        renderSurface(
          load([form("root", ["t"], "send"), table("t"), text("label"), button("send")], {
            rows: [],
          }),
        ),
      /cannot be inside a Form/,
    );
    const ids = ["a", "b", "c", "d", "e", "f"];
    assert.throws(
      () => renderSurface(load([column("root", ids), ...ids.map((id) => table(id))], { rows: [] })),
      /6 tables; Lark allows 5/,
    );
  });

  test("reports duplicate, missing, and unknown columns", () => {
    const issues = (columns: unknown) =>
      validate([component("Table", "root", { columns, rows: { "@path": "/rows" } })], { rows: [] })
        .issues.length;
    assert.equal(issues([]), 1);
    assert.equal(
      issues([
        { name: "a", label: "A" },
        { name: "a", label: "B" },
      ]),
      1,
    );
    assert.equal(issues([{ name: "a", label: "A", type: "chart" }]), 1);
  });
});

describe("PersonPicker", () => {
  const picker = (props: Props = {}) => [
    form("root", ["who"], "send"),
    field("PersonPicker", "who", props),
    text("label"),
    button("send", { who: { "@path": "/form/who" } }),
  ];
  const offered = { people: { "@path": "/people" } };
  const submit = (props: Props, who: unknown, data: Props = {}) =>
    click(load(picker(props), data), "send", { who }).action.context.who;

  test("answers are always a list of open_ids", () => {
    assert.deepEqual(submit({}, "ou_a"), ["ou_a"]);
    assert.deepEqual(submit({ variant: "multipleSelection" }, ["ou_a", "ou_b"]), ["ou_a", "ou_b"]);
    assert.deepEqual(submit(offered, "ou_a", { people: ["ou_a"] }), ["ou_a"]);
  });

  test.each<[Props, unknown]>([
    [{}, "x"],
    [{}, ["ou_a", "ou_b"]],
    [offered, "ou_c"],
    [{ required: true }, ""],
  ])("rejects an invalid answer for %j: %j", (props, who) => {
    assert.throws(() => submit(props, who, { people: ["ou_a"] }), /Submitted field 'who'/);
  });

  test("an invalid list of people is rejected instead of offering everyone", () => {
    for (const people of [undefined, [], ["x"], ["ou_a", ""]]) {
      assert.throws(
        () => renderSurface(load(picker(offered), { people })),
        /needs a list of open_ids/,
      );
    }
  });

  test("does not preselect several people without a list, which Lark rejects", () => {
    const render = (props: Props) => {
      const { card, warnings } = renderSurface(
        load(picker(props), { people: ["ou_a"], form: { who: ["ou_a"] } }),
      );
      const element = listElements(card).find(({ name }) => name === "who");
      return [element?.selected_values ?? element?.initial_option, warnings.length];
    };
    const variant = "multipleSelection";
    assert.deepEqual(render({ variant }), [undefined, 1]);
    assert.deepEqual(render({ variant, ...offered }), [["ou_a"], 0]);
    assert.deepEqual(render({}), ["ou_a", 0]);
  });

  test("shows only offered people as the initial selection", () => {
    const initial = (who: string[]) =>
      findElement(load(picker(offered), { people: ["ou_a"], form: { who } }), "who")
        ?.initial_option;
    assert.equal(initial(["ou_a"]), "ou_a");
    assert.equal(initial(["ou_b"]), undefined);
  });
});

test.each([undefined, null, "", []])("an unanswered optional field sent as %j is empty", (sent) => {
  const surface = load(
    [
      form("root", ["who", "when", "note"], "send"),
      field("PersonPicker", "who"),
      field("DateTimeInput", "when"),
      field("TextField", "note"),
      text("label"),
      button("send", { form: { "@path": "/form" } }),
    ],
    { form: { who: ["ou_a"], when: "2026-05-07", note: "old" } },
  );
  const answer = Array.isArray(sent) ? null : sent;
  const { context } = click(surface, "send", { who: sent, when: answer, note: answer }).action;
  assert.deepEqual(context.form, { who: [], when: "", note: "" });
});
