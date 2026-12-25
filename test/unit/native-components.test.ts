import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { renderSurface } from "../../src/v1_0/index.js";
import {
  button,
  click,
  column,
  component,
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
