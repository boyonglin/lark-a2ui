import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "vitest";
import type { CardTemplate } from "../../src/v1_0/index.js";
import {
  instantiateTemplate,
  renderSurface,
  SurfaceStore,
  validateTemplate,
} from "../../src/v1_0/index.js";
import {
  buildFormValue,
  button,
  click,
  column,
  component,
  field,
  form,
  listElements,
  row,
  text,
} from "../support/a2ui.js";

const directory = new URL("../../skills/templates/", import.meta.url);
const shipped = readdirSync(directory).map(
  (file) => JSON.parse(readFileSync(new URL(file, directory), "utf8")) as CardTemplate,
);

const template: CardTemplate = {
  name: "todo",
  description: "Shows open items.",
  parameters: {
    title: { type: "string" },
    note: { type: "string", required: false },
    items: { type: "array", items: { type: "object", properties: { id: { type: "string" } } } },
  },
  components: [
    component("Card", "root", { title: { "@path": "/title" }, children: ["note", "list"] }),
    text("note", { "@path": "/note" }),
    column("list", { componentId: "item", path: "/items" }),
    row("item", ["name", "done"]),
    text("name", { "@path": "id" }),
    text("label", "Done"),
    button("done", { id: { "@path": "id" } }),
  ],
  sampleData: { title: "Sample", note: "n", items: [{ id: "1" }] },
};

function open(source: CardTemplate, surfaceId: string, data: Record<string, unknown>) {
  const store = new SurfaceStore();
  store.applyMessages(instantiateTemplate(source, { surfaceId, data }));
  return store.getSurface(surfaceId);
}

describe("shipped templates", () => {
  test.each(shipped)("$name is valid and every button works", (source) => {
    assert.deepEqual(validateTemplate(source).issues, []);
    const { card, callbackBindings } = renderSurface(open(source, "s", source.sampleData));
    assert.ok(listElements(card).some(({ tag }) => tag === "button"));
    for (const { instanceId } of callbackBindings) {
      const surface = open(source, "s", source.sampleData);
      const values = { ...buildFormValue(surface), email: "a@b.co" };
      const { action } = click(surface, instanceId, values);
      assert.ok(Object.values(action.context).every((value) => value !== null));
    }
  });
});

describe("reuse", () => {
  test("rejects a list or object shown as text", () => {
    const check = (value: string) =>
      validateTemplate({
        ...template,
        components: template.components.map((entry) =>
          entry.id === "note" ? text("note", { "@call": "formatString", args: { value } }) : entry,
        ),
      }).issues.map(({ message }) => message);
    assert.deepEqual(check("${/note} ${/title}"), []);
    assert.deepEqual(check("Total: ${/items}"), [
      "Component 'note' shows '/items' as text, but it is not text",
    ]);
  });

  test("one template makes independent cards from different data", () => {
    const first = open(template, "s1", { title: "One", items: [{ id: "a" }, { id: "b" }] });
    const second = open(template, "s2", { title: "Two", items: [] });
    const buttons = (surface: typeof first) =>
      listElements(renderSurface(surface).card).filter((element) => element.tag === "button")
        .length;
    assert.deepEqual([buttons(first), buttons(second)], [2, 0]);
    assert.deepEqual(click(first, "done-1").action.context, { id: "b" });
    assert.deepEqual(template.sampleData, { title: "Sample", note: "n", items: [{ id: "1" }] });
  });

  test.each<[string, Record<string, unknown>, RegExp]>([
    ["missing data", { items: [] }, /\/data\/title: title is required/],
    ["the wrong type", { title: 1, items: [] }, /\/data\/title: Expected string, got number/],
    ["a bad list item", { title: "t", items: [{}] }, /\/data\/items\/0\/id: id is required/],
    ["undeclared data", { title: "t", items: [], x: 1 }, /'x' is not a declared parameter/],
    [
      "more items than a card can hold",
      { title: "t", items: Array(200).fill({ id: "a" }) },
      /too many components/,
    ],
  ])("rejects %s", (_name, data, message) => {
    assert.throws(() => open(template, "s", data), message);
  });
});

function withForm(path: string, context: Record<string, unknown>) {
  return [
    form("root", ["reason"], "done"),
    field("TextField", "reason", { value: { "@path": path } }),
    text("label"),
    button("done", context),
  ];
}

describe("template validation", () => {
  test("ids that look like list positions do not collide", () => {
    const source = {
      ...template,
      components: [
        ...template.components.filter(({ id }) => id !== "root"),
        component("Card", "root", { title: "t", children: ["note", "list", "item_1"] }),
        row("item_1", ["label"]),
      ],
      parameters: { note: template.parameters.note, items: template.parameters.items },
      sampleData: { note: "n", items: [{ id: "1" }] },
    } as CardTemplate;
    assert.deepEqual(validateTemplate(source).issues, []);
    renderSurface(open(source, "s", { items: [{ id: "1" }, { id: "2" }] }));
  });

  test("bounds nested parameter definitions", () => {
    let spec: Record<string, unknown> = { type: "string" };
    for (let depth = 0; depth < 20_000; depth += 1) {
      spec = { type: "array", items: spec };
    }
    const { issues } = validateTemplate({ ...template, parameters: { a: spec } });
    assert.match(issues[0]?.message ?? "", /nest deeper than 32/);
  });

  test("optional parameters must really be optional", () => {
    const action = { functionCall: { "@call": "openUrl", args: { url: { "@path": "/u" } } } };
    const { issues } = validateTemplate({
      name: "link",
      description: "d",
      parameters: { u: { type: "string", required: false } },
      components: [text("label"), button("root", {}, { action })],
      sampleData: { u: "https://a.co" },
    });
    assert.match(issues[0]?.message ?? "", /Without optional parameters: .* https link/);
  });

  test.each<[string, Record<string, unknown>, string, RegExp]>([
    ["a missing description", { description: " " }, "/description", /when to use/],
    ["a bad name", { name: "my-card" }, "/name", /letters/],
    ["unknown properties", { version: 1 }, "/version", /Unsupported/],
    ["an unknown type", { parameters: { a: { type: "date" } } }, "/parameters/a/type", /one of/],
    [
      "a list without items",
      { parameters: { a: { type: "array" } } },
      "/parameters/a/items",
      /type/,
    ],
    [
      "sample data that does not match",
      { sampleData: { ...template.sampleData, title: 1 } },
      "/sampleData/title",
      /string/,
    ],
    [
      "a path that is not a parameter",
      { components: [...template.components.slice(1), text("root", { "@path": "/titel" })] },
      "/components/6/text",
      /'\/titel' does not start with a declared parameter/,
    ],
    [
      "a wrong path inside a list",
      {
        components: template.components.map((c) =>
          c.id === "name" ? text("name", { "@path": "nme" }) : c,
        ),
      },
      "/surfaces/preview/components/name",
      /No data at 'nme'/,
    ],
    [
      "a component nothing shows",
      { components: [...template.components, text("extra")] },
      "/components/7",
      /'extra' is not shown/,
    ],
    [
      "an answer that would be lost",
      { components: withForm("/form/reason", {}) },
      "/surfaces/preview/components/done",
      /answer to 'reason' is missing/,
    ],
    [
      "an answer read from the wrong path",
      { components: withForm("/form/reason", { reason: { "@path": "/form/reasn" } }) },
      "/surfaces/preview/components/done",
      /No data or input of this button's form at '\/form\/reasn'/,
    ],
    [
      "a position used outside a list",
      { components: [text("label"), button("root", { position: { "@call": "@index" } })] },
      "/surfaces/preview",
      /only available inside a repeated list/,
    ],
    [
      "an empty sample list",
      { sampleData: { ...template.sampleData, items: [] } },
      "/components/3",
      /'item' is not shown/,
    ],
  ])("reports %s", (_name, change, path, message) => {
    const { ok, issues } = validateTemplate({ ...template, ...change });
    assert.equal(ok, false);
    assert.equal(issues[0]?.path, path);
    assert.match(issues[0]?.message ?? "", message);
  });
});
