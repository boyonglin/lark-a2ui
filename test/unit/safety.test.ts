import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { A2uiComponent, RenderLimits, SurfaceState } from "../../src/v1_0/index.js";
import {
  extractLarkCallback,
  normalizeCallback,
  RenderLimitError,
  renderSurface,
  SubmittedValueError,
} from "../../src/v1_0/index.js";
import { getJsonPointer, setJsonPointer } from "../../src/v1_0/json.js";
import {
  button,
  choice,
  click,
  column,
  component,
  field,
  form,
  load,
  row,
  text,
  validate,
} from "../support/a2ui.js";

describe("JSON pointer safety", () => {
  test("reads own properties only", () => {
    for (const pointer of ["/toString", "/__proto__", "/constructor/name"]) {
      assert.equal(getJsonPointer({}, pointer), undefined);
    }
    assert.equal(getJsonPointer(["a"], "/length"), undefined);
    assert.equal(getJsonPointer({ toString: "own" }, "/toString"), "own");
  });

  test.each(["/__proto__/polluted", "/a/__proto__", "/constructor/prototype/polluted"])(
    "rejects writes to %s",
    (pointer) => {
      assert.throws(() => setJsonPointer({ a: {} }, pointer, true), /Unsafe JSON pointer/);
      assert.equal(({} as Record<string, unknown>).polluted, undefined);
    },
  );

  test("validates array indexes", () => {
    assert.deepEqual(setJsonPointer({ a: ["x"] }, "/a/1", "y"), { a: ["x", "y"] });
    for (const index of ["-1", "01", "1.5", "", "9999999", "x"]) {
      assert.throws(() => setJsonPointer({ a: ["x"] }, `/a/${index}`, "y"), /Invalid array index/);
    }
  });

  test("numeric keys on a missing container do not allocate a sparse array", () => {
    assert.deepEqual(setJsonPointer({}, "/orders/4000000000/name", "A"), {
      orders: { "4000000000": { name: "A" } },
    });
  });

  test("does not mutate its input", () => {
    const input = { a: { b: 1 } };
    setJsonPointer(input, "/a/b", 2);
    assert.deepEqual(input, { a: { b: 1 } });
  });

  test("the validator rejects unsafe keys and deep nesting", () => {
    const unsafe = JSON.parse('{"__proto__": {"polluted": true}}');
    assertInvalid([text("root")], /'__proto__' is not allowed/, unsafe);
    assertInvalid([text("label"), button("root", unsafe)], /'__proto__' is not allowed/);
    let deep: Record<string, unknown> = {};
    for (let depth = 0; depth < 20_000; depth += 1) {
      deep = { n: deep };
    }
    assertInvalid([text("root")], /must not nest deeper than 32/, deep);
  });
});

describe("rendering budget", () => {
  test.each<[string, A2uiComponent[], RegExp]>([
    [
      "cycles",
      [column("root", ["child"]), column("child", ["root"])],
      /Component cycle: root -> child -> root/,
    ],
    [
      "buttons shown twice",
      [text("label"), button("ok"), column("root", ["ok", "ok"])],
      /'ok' \(Button\) is rendered more than once/,
    ],
    [
      "nested forms",
      [
        text("label"),
        button("a"),
        button("b"),
        form("inner", [], "a"),
        form("root", ["inner"], "b"),
      ],
      /Form 'inner' cannot be nested/,
    ],
    ["inputs outside a form", [field("TextField", "root")], /must be inside Form.children/],
    [
      "extra buttons inside a form",
      [text("label"), button("a"), button("b"), form("root", ["a"], "b")],
      /use Form.submit/,
    ],
    [
      "inputs that share a path",
      inForm(field("TextField", "f"), field("TextField", "g", { value: { "@path": "/form/f/x" } })),
      /'f' and 'g' store answers at the same path/,
    ],
    [
      "inputs that replace all data",
      inForm(field("TextField", "f", { value: { "@path": "/" } })),
      /cannot replace the whole data model/,
    ],
    [
      "nested cards",
      [column("root", ["c"]), component("Card", "c", { title: "t", children: [] })],
      /can only be the root/,
    ],
    [
      "buttons that open a link as Form.submit",
      [
        text("label"),
        button(
          "go",
          {},
          { action: { functionCall: { "@call": "openUrl", args: { url: "https://a.co" } } } },
        ),
        form("root", [], "go"),
      ],
      /must use an event action/,
    ],
  ])("rejects %s", (_name, components, message) => {
    assertInvalid(components, message);
  });

  test("allows repeating text and dividers", () => {
    assert.equal(validate([text("a"), column("root", ["a", "a"])]).ok, true);
  });

  test("bounds exponential reuse before rendering it", () => {
    const nodes = [text("n0")];
    for (let level = 1; level <= 40; level += 1) {
      nodes.push(column(`n${level}`, [`n${level - 1}`, `n${level - 1}`]));
    }
    assert.equal(validate([...nodes, column("root", ["n40"])]).ok, false);
  });

  test("bounds lists that come from data", () => {
    const list = [column("root", { componentId: "a", path: "/items" }), text("a")];
    assertInvalid(list, /too many components/, { items: Array(10_000).fill(0) });
  });

  test.each<[keyof RenderLimits, A2uiComponent[]]>([
    ["maxComponents", [text("a"), column("root", Array(201).fill("a"))]],
    ["maxDepth", [text("n0"), ...chain(25), column("root", ["n25"])]],
    ["maxTextLength", [text("root", "x".repeat(10_001))]],
    ["maxCardBytes", [text("a", "字".repeat(9_000)), column("root", ["a", "a"])]],
    ["maxOptions", inForm(choice("f", options(101)))],
    ["maxCardElements", inForm(choice("f", options(99)), choice("g", options(99)))],
    ["maxContainerDepth", [text("n0"), ...chain(6, { gap: 4 }), column("root", ["n6"])]],
  ])("enforces %s", (limit, components) => {
    assert.throws(
      () => renderSurface(load(components)),
      (error) => error instanceof RenderLimitError && error.limit === limit,
    );
    assert.equal(validate(components).ok, false);
  });

  test("limits can be overridden and are checked", () => {
    const surface = load([text("root", "hello")]);
    assert.throws(() => renderSurface(surface, { limits: { maxTextLength: 4 } }), RenderLimitError);
    assert.throws(
      () => renderSurface(surface, { limits: { maxTextLength: Number.NaN } }),
      /must be a positive number/,
    );
  });
});

describe("callback validation", () => {
  const formSurface = () =>
    load([
      text("label"),
      field("TextField", "note"),
      choice("level", ["low", "high"]),
      button("submit", { note: { "@path": "/form/note" }, level: { "@path": "/form/level" } }),
      form("form_a", ["note", "level"], "submit"),
      field("TextField", "other"),
      button("submit_b"),
      form("form_b", ["other"], "submit_b"),
      button("cancel"),
      button("orphan"),
      column("root", ["form_a", "form_b", "cancel"]),
    ]);
  const forge = (surface: SurfaceState, change: Record<string, string>) =>
    normalizeCallback(surface, {
      envelope: {
        __a2ui_lark: "v1_0",
        surfaceId: "s",
        instanceId: "submit",
        actionName: "submit",
        ...change,
      },
      submittedValues: { note: "changed", level: "high" },
    });

  test("a rejected callback leaves the surface unchanged", () => {
    const surface = formSurface();
    const before = structuredClone(surface.dataModel);
    assert.throws(() => forge(surface, { actionName: "forged" }), /does not match/);
    assert.throws(() => forge(surface, { surfaceId: "x" }), /does not match/);
    assert.throws(() => forge(surface, { instanceId: "label" }), /not a Button/);
    assert.throws(() => forge(surface, { instanceId: "orphan" }), /not a Button on the surface/);
    assert.throws(
      () => click(surface, "submit", { note: "x", level: "nope" }),
      SubmittedValueError,
    );
    assert.deepEqual(surface.dataModel, before);
  });

  test("an optional field missing from the submission is cleared", () => {
    const surface = load(inForm(choice("f", ["a", "b"])), { form: { f: ["a"] } });
    assert.deepEqual(click(surface, "submit", {}).action.context, { value: [] });
  });

  test("only fields of the submitted form are applied", () => {
    const surface = formSurface();
    const values = { note: "mine", level: "high", other: "leak", unknown: 1 };
    assert.deepEqual(click(surface, "submit", values).action.context, {
      note: "mine",
      level: ["high"],
    });
    assert.deepEqual(surface.dataModel, { form: { note: "mine", level: ["high"] } });
  });

  test("a button outside the form cannot write field values", () => {
    const surface = formSurface();
    click(surface, "cancel", { note: "sneaky" });
    assert.deepEqual(surface.dataModel, {});
  });

  test("reads wrapped and SDK-style payloads", () => {
    const envelope = {
      __a2ui_lark: "v1_0",
      surfaceId: "s",
      instanceId: "submit",
      actionName: "submit",
    };
    const timestamp = "2026-04-28T12:05:00.000Z";
    assert.deepEqual(
      extractLarkCallback({
        header: { create_time: String(Date.parse(timestamp) * 1000) },
        event: {
          operator: { open_id: "test" },
          action: { value: envelope, form_value: { note: "a" } },
        },
      }),
      { envelope, submittedValues: { note: "a" }, timestamp, operator: { open_id: "test" } },
    );
    assert.deepEqual(extractLarkCallback({ action: { value: JSON.stringify(envelope) } }), {
      envelope,
    });
    for (const value of [
      undefined,
      "{",
      { unrelated: true },
      { ...envelope, __a2ui_lark: "v0_8" },
    ]) {
      assert.throws(() => extractLarkCallback({ action: { value } }), /callback envelope/);
    }
  });

  const time = { enableDate: false, enableTime: true };
  const both = { enableTime: true };
  const multiple = { variant: "multipleSelection" };

  test.each<[string, A2uiComponent, unknown, unknown]>([
    ["parses numbers", field("TextField", "f", { variant: "number" }), " 7.5 ", 7.5],
    ["keeps an optional empty number", field("TextField", "f", { variant: "number" }), "", ""],
    ["counts characters, not bytes", field("TextField", "f", { maxLength: 2 }), "😀😀", "😀😀"],
    ["accepts an email", field("TextField", "f", { variant: "email" }), "a@b.co", "a@b.co"],
    ["returns one choice as a list", choice("f", ["a", "b"]), "a", ["a"]],
    ["accepts several choices", choice("f", ["a", "b"], multiple), ["a", "b"], ["a", "b"]],
    ["accepts no choice", choice("f", ["a", "b"], multiple), [], []],
    ["accepts a date", field("DateTimeInput", "f"), "2024-04-01 +0800", "2024-04-01 +0800"],
    ["accepts a time", field("DateTimeInput", "f", time), "00:00 +0800", "00:00 +0800"],
    [
      "accepts a date and time",
      field("DateTimeInput", "f", both),
      "2024-04-29 07:07 +0800",
      "2024-04-29 07:07 +0800",
    ],
  ])("%s", (_name, input, value, expected) => {
    assert.deepEqual(submitField(input, { f: value }), expected);
  });

  const required = { required: true };
  test.each<[string, A2uiComponent, unknown]>([
    ["non-string text", field("TextField", "f"), { a: 1 }],
    ["blank required text", field("TextField", "f", required), "  "],
    ["long text", field("TextField", "f", { maxLength: 3 }), "abcd"],
    ["text as a number", field("TextField", "f", { variant: "number" }), "12abc"],
    ["infinity", field("TextField", "f", { variant: "number" }), "1e999"],
    ["hexadecimal", field("TextField", "f", { variant: "number" }), "0x10"],
    ["a bad email", field("TextField", "f", { variant: "email" }), "nope"],
    ["an undeclared option", choice("f", ["a", "b"], multiple), ["z"]],
    ["duplicate options", choice("f", ["a", "b"], multiple), ["a", "a"]],
    ["two answers to a single choice", choice("f", ["a", "b"]), ["a", "b"]],
    ["no answer to a required choice", choice("f", ["a", "b"], required), []],
    ["an impossible date", field("DateTimeInput", "f"), "2024-02-30"],
    ["a time in a date field", field("DateTimeInput", "f"), "07:07"],
    ["an impossible time", field("DateTimeInput", "f", time), "24:00"],
    ["a date in a time field", field("DateTimeInput", "f", time), "2024-04-01"],
    ["a date without a time", field("DateTimeInput", "f", both), "2024-04-01"],
    ["only an offset", field("DateTimeInput", "f"), "+0800"],
  ])("rejects %s", (_name, input, value) => {
    assert.throws(() => submitField(input, { f: value }), SubmittedValueError);
  });

  test("rejects a missing required field", () => {
    assert.throws(() => submitField(field("TextField", "f", required), {}), /'f' is required/);
  });
});

function inForm(...fields: A2uiComponent[]): A2uiComponent[] {
  const ids = fields.map(({ id }) => id);
  const context = { value: { "@path": "/form/f" } };
  return [form("root", ids, "submit"), ...fields, text("label"), button("submit", context)];
}
function submitField(input: A2uiComponent, values: Record<string, unknown>): unknown {
  return click(load(inForm(input)), "submit", values).action.context.value;
}
function options(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `v${index}`);
}
function chain(length: number, props = {}): A2uiComponent[] {
  return Array.from({ length }, (_, index) =>
    (index % 2 ? row : column)(`n${index + 1}`, [`n${index}`], props),
  );
}
function assertInvalid(components: A2uiComponent[], message: RegExp, data = {}) {
  const result = validate(components, data);
  assert.equal(result.ok, false);
  assert.match(result.issues.map((issue) => issue.message).join("\n"), message);
}
