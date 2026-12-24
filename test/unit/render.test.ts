import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { A2uiMessage } from "../../src/v1_0/index.js";
import { renderSurface, SurfaceStore } from "../../src/v1_0/index.js";
import {
  button,
  choice,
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
} from "../support/a2ui.js";

const format = (value: string) => ({ "@call": "formatString", args: { value } });
const readText = (value: unknown, data: Record<string, unknown> = {}) =>
  listElements(renderSurface(load([text("root", value)], data)).card)[0]?.content;

describe("dynamic text", () => {
  const data = { a: { b: "x" }, n: 0, off: false, none: null, list: [1, 2] };

  test.each<[unknown, string]>([
    [{ "@path": "/a/b" }, "x"],
    [{ "@path": "a/b" }, "x"],
    [{ "@path": "//a//b/" }, "x"],
    [{ "@path": "/none" }, ""],
    [{ "@path": "/list" }, "[1,2]"],
    [format("${/a/b}-${/n}-${/off}"), "x-0-false"],
    [format("\\${/a/b} costs $5"), "${/a/b} costs $5"],
  ])("resolves %j", (value, expected) => {
    assert.equal(readText(value, data), expected);
  });

  test("never calls methods that come from data", () => {
    assert.equal(readText({ "@path": "/a" }, { a: { toString: "x" } }), '{"toString":"x"}');
  });

  test("shows HTML literally so data cannot mention everyone", () => {
    assert.equal(
      readText({ "@path": "/a" }, { a: "<at id=all></at>" }),
      "&#60;at id=all>&#60;/at>",
    );
  });

  test("shows links that are not https as text", () => {
    assert.equal(
      readText("[a](https://a.co) [b](http://b.co)"),
      "[a](https://a.co) [b]&#40;http://b.co)",
    );
    assert.equal(readText("[a]\n\n[a]: http://a.co"), "[a]\n\n[a]&#58; http://a.co");
  });

  test("keeps single line breaks", () => {
    assert.equal(readText("1. a\nb\n\nc"), "1. a  \nb\n\nc");
  });

  test("warns when a binding finds nothing", () => {
    const { warnings } = renderSurface(load([text("root", format("Hi ${/missing}"))]));
    assert.deepEqual(warnings, [
      { code: "UNRESOLVED_BINDING", componentId: "root", message: "No data at '/missing'" },
    ]);
  });
});

describe("repeated lists", () => {
  const data = {
    groups: [
      { name: "A", items: [{ id: "a1" }, { id: "a2" }] },
      { name: "B", items: [{ id: "b1" }] },
    ],
  };
  const components = [
    column("root", { componentId: "group", path: "/groups" }),
    column("group", ["name", "items"]),
    text("name", { "@path": "name" }),
    column("items", { componentId: "pick", path: "items" }),
    text("label", format("${@index(offset: 1)} ${id}")),
    button("pick", {
      id: { "@path": "id" },
      first: { "@path": "/groups/0/name" },
      position: { "@call": "@index" },
    }),
  ];

  test("each item gets its own scope, index, and callback", () => {
    const surface = load(components, data);
    assert.deepEqual(
      renderSurface(surface).callbackBindings.map((binding) => binding.instanceId),
      ["pick-0-0", "pick-0-1", "pick-1-0"],
    );
    const { action } = click(surface, "pick-0-1");
    assert.equal(action.sourceComponentId, "pick");
    assert.deepEqual(action.context, { id: "a2", first: "A", position: 1 });
  });

  test("warns when a list path finds nothing, but not for an empty list", () => {
    const list = [column("root", { componentId: "a", path: "/items" }), text("a")];
    assert.equal(renderSurface(load(list, { items: [] })).warnings.length, 0);
    assert.equal(
      renderSurface(load(list, { itmes: [1] })).warnings[0]?.message,
      "No list at '/items'",
    );
  });

  test("a list path that is not a list is rejected", () => {
    assert.throws(() => renderSurface(load(components, { groups: "x" })), /must point to a list/);
  });
});

describe("Lark mapping", () => {
  const inForm = (input: ReturnType<typeof field>, value: unknown) =>
    findElement(
      load([form("root", ["f"], "send"), input, text("label"), button("send")], {
        form: { f: value },
      }),
      "f",
    );

  test.each<[string, ReturnType<typeof field>, unknown, Record<string, unknown>]>([
    ["single choice", choice("f", ["a", "b"]), ["b"], { tag: "select_static", initial_index: 2 }],
    [
      "multiple choice",
      choice("f", ["a", "b"], { variant: "multipleSelection" }),
      ["b", "gone"],
      { tag: "multi_select_static", selected_values: ["b"] },
    ],
    [
      "date",
      field("DateTimeInput", "f"),
      "2024-04-01 +0800",
      { tag: "date_picker", initial_date: "2024-04-01" },
    ],
    [
      "time",
      field("DateTimeInput", "f", { enableDate: false, enableTime: true }),
      "09:30 +0800",
      { tag: "picker_time", initial_time: "09:30" },
    ],
    [
      "date and time",
      field("DateTimeInput", "f", { enableTime: true }),
      "2024-04-01T09:30:00Z",
      { tag: "picker_datetime", initial_datetime: "2024-04-01 09:30" },
    ],
    [
      "number",
      field("TextField", "f", { variant: "number" }),
      0,
      { input_type: "text", default_value: "0" },
    ],
  ])("%s keeps its current value", (_name, input, value, expected) => {
    assert.partialDeepStrictEqual(inForm(input, value), expected);
  });

  test("box backgrounds use Lark colors, which adapt to dark mode", () => {
    const { card } = renderSurface(
      load([component("Box", "root", { tone: "neutral", children: ["a"] }), text("a")]),
    );
    const column = listElements(card).find(({ tag }) => tag === "column");
    assert.equal(column?.background_style, "grey-50");
  });

  test("required choices and dates are marked like text inputs", () => {
    const labels = (required: boolean) =>
      listElements(
        renderSurface(
          load([
            form("root", ["f"], "send"),
            choice("f", ["a"], { required }),
            text("label"),
            button("send"),
          ]),
        ).card,
      ).find(({ tag }) => tag === "markdown")?.content;
    assert.equal(labels(true), "f<font color='red'>*</font>");
    assert.equal(labels(false), "f");
  });

  test("warns that an initial time loses its offset", () => {
    const warnings = (value: string) =>
      renderSurface(
        load(
          [
            form("root", ["f"], "send"),
            field("DateTimeInput", "f", { enableTime: true }),
            text("label"),
            button("send", { f: { "@path": "/form/f" } }),
          ],
          { form: { f: value } },
        ),
      ).warnings.map(({ code }) => code);
    assert.deepEqual(warnings("2026-05-07T01:30:00Z"), ["TIME_OFFSET_IGNORED"]);
    assert.deepEqual(warnings("2026-05-07 09:30"), []);
  });

  test("options from data need a plain text label", () => {
    const open = (label: unknown) =>
      inForm(field("ChoicePicker", "f", { options: { "@path": "/form/f" } }), [
        { label, value: "a" },
      ]);
    assert.throws(() => open(undefined), /needs a text label/);
    assert.throws(() => open({ "@path": "/secret" }), /needs a text label/);
  });

  test("the submit button is inside the form", () => {
    const surface = load([form("root", [], "send"), text("label"), button("send")]);
    const elements = listElements(renderSurface(surface).card);
    assert.equal(elements[0]?.tag, "form");
    assert.equal(findElement(surface, "send")?.form_action_type, "submit");
  });

  test("a button only opens https links", () => {
    const open = (url: string) =>
      load([
        text("label"),
        button("root", {}, { action: { functionCall: { "@call": "openUrl", args: { url } } } }),
      ]);
    assert.deepEqual(findElement(open("https://example.com"), "root")?.behaviors, [
      { type: "open_url", default_url: "https://example.com" },
    ]);
    for (const url of ["javascript:alert(1)", "http://example.com", "lark://x", "nope"]) {
      assert.throws(() => renderSurface(open(url)), /https link/);
    }
  });
});

describe("surface updates", () => {
  const update = (value: unknown, path?: string): A2uiMessage => ({
    version: "1.0",
    updateDataModel: { surfaceId: "s", value, ...(path === undefined ? {} : { path }) },
  });
  const apply = (...messages: A2uiMessage[]) => {
    const store = new SurfaceStore();
    store.applyMessages([
      createSurface([text("root")], { a: { b: 1, c: 2 }, l: [1, 2] }),
      ...messages,
    ]);
    return store;
  };

  test.each<[string, A2uiMessage, unknown]>([
    ["sets a value", update(5, "/a/b"), { a: { b: 5, c: 2 }, l: [1, 2] }],
    ["creates parents", update(5, "/x/y"), { a: { b: 1, c: 2 }, l: [1, 2], x: { y: 5 } }],
    ["null removes a key", update(null, "/a/b"), { a: { c: 2 }, l: [1, 2] }],
    ["null keeps list positions", update(null, "/l/0"), { a: { b: 1, c: 2 }, l: [null, 2] }],
    [
      "null on a missing path changes nothing",
      update(null, "/x"),
      { a: { b: 1, c: 2 }, l: [1, 2] },
    ],
    ["replaces the whole model", update({ z: 1 }), { z: 1 }],
  ])("%s", (_name, message, expected) => {
    assert.deepEqual(apply(message).getSurface("s").dataModel, expected);
  });

  test("updateComponents replaces by id and deleteSurface removes", () => {
    const store = apply({
      version: "1.0",
      updateComponents: { surfaceId: "s", components: [text("root", "new")] },
    });
    assert.equal(store.getSurface("s").components.get("root")?.text, "new");
    store.applyMessages({ version: "1.0", deleteSurface: { surfaceId: "s" } });
    assert.throws(() => store.getSurface("s"), /Unknown surface/);
  });

  test("rejects a second createSurface and updates to unknown surfaces", () => {
    assert.throws(() => apply(createSurface([text("root")])), /already exists/);
    assert.throws(() => new SurfaceStore().applyMessages(update(1)), /Unknown surface/);
  });
});
