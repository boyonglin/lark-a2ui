import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "vitest";
import type { A2uiComponent } from "../../src/v1_0/index.js";
import { buildCatalog, SurfaceStore, validateA2uiMessages } from "../../src/v1_0/index.js";
import {
  button,
  choice,
  column,
  component,
  createSurface,
  form,
  text,
  validate,
} from "../support/a2ui.js";

describe("message validation", () => {
  test.each<[string, unknown, RegExp]>([
    ["raw Lark card JSON", { schema: "2.0", body: {} }, /non-empty JSON array/],
    ["an empty list", [], /non-empty JSON array/],
    ["a missing version", [{ deleteSurface: { surfaceId: "s" } }], /version must be "1.0"/],
    ["v0.8 messages", [{ version: "1.0", beginRendering: {} }], /exactly one of/],
    [
      "two messages in one",
      [{ ...createSurface([text("root")]), deleteSurface: { surfaceId: "s" } }],
      /exactly one of/,
    ],
    [
      "another catalog",
      [{ version: "1.0", createSurface: { surfaceId: "s", catalogId: "other" } }],
      /catalogId must be/,
    ],
    ["a surface without a root", [createSurface([text("a")])], /Unknown component 'root'/],
    [
      "an update to an unknown surface",
      [{ version: "1.0", updateDataModel: { surfaceId: "x", value: 1 } }],
      /Unknown surface 'x'/,
    ],
  ])("rejects %s", (_name, input, message) => {
    const result = validateA2uiMessages(input);
    assert.equal(result.ok, false);
    assert.match(result.issues.map((issue) => issue.message).join("\n"), message);
  });

  test("reports every structural problem with its path", () => {
    const { issues } = validate([
      column("root", ["a-b"], { gap: "4px", color: "red" }),
      component("Image", "image"),
      { id: "t", component: "Text" },
      text("t", { path: "/a" }),
      component("Text", "f", {
        text: { "@call": "formatString", args: { value: "${upper(/a)}" } },
      }),
      button("b", {}, { variant: "huge", action: { event: { name: "x" }, functionCall: {} } }),
      button("link", {}, { action: { functionCall: { "@call": "eval", args: {} } } }),
      choice("c", [], { value: "literal" }),
    ]);
    const base = "/0/createSurface/components";
    assert.deepEqual(
      issues.map((issue) => issue.path),
      [
        `${base}/0/children/0`,
        `${base}/0/gap`,
        `${base}/0/color`,
        `${base}/1/component`,
        `${base}/2/text`,
        `${base}/3/id`,
        `${base}/3/text`,
        `${base}/4/text/args/value`,
        `${base}/5/variant`,
        `${base}/5/action`,
        `${base}/6/action/functionCall`,
        `${base}/7/value`,
        `${base}/7/options`,
      ],
    );
  });

  test("validates updates against existing surfaces without changing them", () => {
    const store = new SurfaceStore();
    store.applyMessages(createSurface([text("root", { "@path": "/a" })], { a: 1 }));
    const update = (value: unknown) => [
      { version: "1.0", updateDataModel: { surfaceId: "s", path: "/a", value } },
    ];
    assert.deepEqual(validateA2uiMessages(update(2), { store }).issues, []);
    assert.equal(validateA2uiMessages(update("x".repeat(10_001)), { store }).ok, false);
    assert.deepEqual(store.getSurface("s").dataModel, { a: 1 });
  });

  test("rejects directives nested in event data", () => {
    const context = { a: { b: { "@call": "formatString" } } };
    assert.match(
      validate([text("label"), button("root", context)]).issues[0]?.message ?? "",
      /'@call' is not allowed/,
    );
  });

  test("reports every missing reference at once", () => {
    const { issues } = validate([
      column("root", ["x", "f"]),
      form("f", ["y"], "z"),
    ] as A2uiComponent[]);
    assert.deepEqual(
      issues.map((issue) => issue.message),
      ["x", "y", "z"].map((id) => `Unknown component '${id}'`),
    );
  });
});

test("the published catalog matches the source", () => {
  const url = new URL("../../catalogs/lark-card/v1_0/catalog.json", import.meta.url);
  assert.deepEqual(
    JSON.parse(readFileSync(url, "utf8")),
    JSON.parse(JSON.stringify(buildCatalog())),
  );
});
