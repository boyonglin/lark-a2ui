import assert from "node:assert/strict";
import { describe, test } from "vitest";

import {
  getJsonPointer,
  normalizeCallback,
  RenderLimitError,
  renderSurface,
  resolveString,
  setJsonPointer,
  SubmittedValueError,
  SurfaceStore,
  validateA2uiMessages,
} from "../../src/v0_8/index.js";
import type {
  A2uiComponentNode,
  A2uiServerMessage,
  DataEntry,
  RenderLimits,
  SurfaceState,
} from "../../src/v0_8/index.js";

describe("JSON pointer safety", () => {
  test("reads own properties only", () => {
    assert.equal(getJsonPointer({}, "/toString"), undefined);
    assert.equal(getJsonPointer({}, "/__proto__"), undefined);
    assert.equal(getJsonPointer({}, "/constructor/name"), undefined);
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
    assert.equal(getJsonPointer({ a: ["x"] }, "/a/"), undefined);
  });

  test("numeric keys on a missing container do not allocate a sparse array", () => {
    assert.deepEqual(setJsonPointer({}, "/orders/4000000000/name", "A"), {
      orders: { "4000000000": { name: "A" } },
    });
    assert.deepEqual(setJsonPointer({}, "/tags/0", "a"), { tags: ["a"] });
  });

  test("does not mutate its input", () => {
    const input = { a: { b: 1 } };
    setJsonPointer(input, "/a/b", 2);
    assert.deepEqual(input, { a: { b: 1 } });
  });

  test("text bound to an object never calls data-supplied methods", () => {
    assert.equal(resolveString({ path: "/a" }, { a: { toString: "x" } }), '{"toString":"x"}');
    assert.equal(resolveString({ path: "/a" }, { a: ["x", "y"] }), "x,y");
  });

  test("validator rejects unsafe data keys, context keys, and deep nesting", () => {
    assertInvalid([text("root")], /'__proto__' is not allowed/, [
      { key: "__proto__", valueMap: [{ key: "polluted", valueBoolean: true }] },
    ]);
    assertInvalid(
      [
        text("label"),
        button("root", "label", [{ key: "__proto__", value: { literalString: "x" } }]),
      ],
      /Action context key '__proto__' is not allowed/,
    );
    let entry: DataEntry = { key: "leaf", valueString: "x" };
    for (let depth = 0; depth < 20_000; depth += 1) {
      entry = { key: "n", valueMap: [entry] };
    }
    assertInvalid([text("root")], /must not nest deeper than 32/, [entry]);
  });
});

describe("rendering budget", () => {
  test("reports a component cycle by path", () => {
    assertInvalid(
      [column("root", ["child"]), column("child", ["root"])],
      /Component cycle: root -> child -> root/,
    );
  });

  test("rejects interactive components rendered twice", () => {
    assertInvalid(
      [text("label"), button("ok", "label"), column("root", ["ok", "ok"])],
      /'ok' \(Button\) is rendered more than once/,
    );
    assertInvalid(
      [
        text("label"),
        button("submit", "label"),
        field("note", {}),
        form("form", ["note"], "submit"),
        column("root", ["form", "submit"]),
      ],
      /'submit' \(Button\) is rendered more than once/,
    );
  });

  test("allows repeating text and dividers", () => {
    assert.equal(validate([text("a"), column("root", ["a", "a"])]).ok, true);
  });

  test("rejects nested forms and names shared by a field and a button", () => {
    assertInvalid(
      [
        text("label"),
        button("s1", "label"),
        button("s2", "label"),
        form("inner", [], "s2"),
        form("root", ["inner"], "s1"),
      ],
      /Form 'inner' cannot be nested/,
    );
    assertInvalid(
      [text("label"), button("send", "label"), field("send_field", { name: "send" })].concat(
        form("root", ["send_field"], "send"),
      ),
      /Duplicate interactive name 'send'/,
    );
  });

  test("bounds exponential reuse before rendering it", () => {
    const nodes = [text("n0")];
    for (let level = 1; level <= 40; level += 1) {
      nodes.push(column(`n${level}`, [`n${level - 1}`, `n${level - 1}`]));
    }
    nodes.push(column("root", ["n40"]));
    assert.equal(validate(nodes).ok, false);
  });

  test.each<[keyof RenderLimits, A2uiComponentNode[]]>([
    ["maxComponents", [text("a"), column("root", Array(201).fill("a"))]],
    ["maxDepth", [text("n0"), ...chain(25), column("root", ["n25"])]],
    ["maxTextLength", [text("root", "x".repeat(10_001))]],
    ["maxCardBytes", [text("a", "字".repeat(9_000)), column("root", ["a", "a"])]],
    [
      "maxOptions",
      [
        choice(
          "root",
          Array.from({ length: 101 }, (_, index) => `v${index}`),
        ),
      ],
    ],
    [
      "maxCardElements",
      [choice("a", options(99)), choice("b", options(99)), row("root", ["a", "b"])],
    ],
    ["maxContainerDepth", [text("n0"), ...chain(6, 4), column("root", ["n6"])]],
  ])("enforces %s", (limit, nodes) => {
    assert.throws(
      () => renderSurface(load(nodes)),
      (error) => error instanceof RenderLimitError && error.limit === limit,
    );
    assert.equal(validate(nodes).ok, false);
  });

  test("limits can be overridden and are checked", () => {
    const surface = load([text("root", "hello")]);
    assert.throws(() => renderSurface(surface, { limits: { maxTextLength: 4 } }), RenderLimitError);
    assert.throws(
      () => renderSurface(surface, { limits: { maxTextLength: Number.NaN } }),
      /must be a positive number/,
    );
  });

  test("does not emit element_id values, which Lark caps at 20 characters", () => {
    const card = renderSurface(
      load([
        text("a"),
        column("a_component_id_longer_than_20", ["a"], 4),
        column("root", ["a_component_id_longer_than_20"]),
      ]),
    ).card;
    assert.doesNotMatch(JSON.stringify(card), /element_id/);
  });
});

describe("callback validation", () => {
  test("a rejected callback leaves the surface unchanged", () => {
    const surface = formSurface();
    const before = structuredClone(surface.dataModel);
    const values = { note: "changed", level: "high" };
    assert.throws(() => submit(surface, values, { actionName: "forged" }), /does not match/);
    assert.throws(() => submit(surface, values, { sourceComponentId: "label" }), /not a Button/);
    assert.throws(() => submit(surface, values, { sourceComponentId: "orphan" }), /not rendered/);
    assert.throws(() => submit(surface, { note: "changed", level: "nope" }), SubmittedValueError);
    assert.deepEqual(surface.dataModel, before);
  });

  test("an unresolved actionId is rejected", () => {
    assert.throws(
      () =>
        normalizeCallback(formSurface(), {
          envelope: {
            __a2ui_lark: "v0_8",
            surfaceId: "s",
            sourceComponentId: "submit",
            actionId: "act_1",
          },
        }),
      /must resolve actionId/,
    );
  });

  test("only fields of the submitted form are applied", () => {
    const surface = formSurface();
    const event = submit(surface, { note: "mine", level: "high", other: "leak", unknown: 1 });
    assert.deepEqual(event.userAction.context, { note: "mine", level: ["high"] });
    assert.deepEqual(surface.dataModel, { form: { note: "mine", level: ["high"] } });
  });

  test("a button outside the form cannot write field values", () => {
    const surface = formSurface();
    submit(surface, { note: "sneaky" }, { sourceComponentId: "cancel", actionName: "cancel" });
    assert.deepEqual(surface.dataModel, {});
  });

  test.each<[string, Record<string, unknown>, unknown, unknown]>([
    ["trims and parses numbers", { textFieldType: "number" }, " 7.5 ", 7.5],
    ["keeps an optional empty number", { textFieldType: "number" }, "", ""],
    ["accepts text at the limit", { maxLength: 2 }, "😀😀", "😀😀"],
    ["accepts an email", { textFieldType: "email" }, "a@b.co", "a@b.co"],
  ])("TextField %s", (_name, props, value, expected) => {
    assert.deepEqual(submitField(field("f", props), value), expected);
  });

  test.each<[string, Record<string, unknown>, unknown]>([
    ["non-string", {}, { a: 1 }],
    ["blank required", { required: true }, "  "],
    ["null required", { required: true }, null],
    ["too long", { maxLength: 3 }, "abcd"],
    ["non-numeric", { textFieldType: "number" }, "12abc"],
    ["infinite", { textFieldType: "number" }, "1e999"],
    ["hexadecimal", { textFieldType: "number" }, "0x10"],
    ["bad email", { textFieldType: "email" }, "nope"],
  ])("TextField rejects %s", (_name, props, value) => {
    assert.throws(() => submitField(field("f", props), value), SubmittedValueError);
  });

  test("a missing required field is rejected", () => {
    assert.throws(() => submitField(field("f", { required: true })), /'f' is required/);
  });

  test("MultipleChoice enforces options and selection count", () => {
    const multi = choice("f", ["a", "b", "c"], { variant: "checkbox", maxAllowedSelections: 2 });
    assert.deepEqual(submitField(multi, ["a", "b"]), ["a", "b"]);
    assert.deepEqual(submitField(multi, []), []);
    assert.throws(() => submitField(multi, ["a", "b", "c"]), /at most 2/);
    assert.throws(() => submitField(multi, ["a", "a"]), /duplicate/);
    assert.throws(() => submitField(multi, ["z"]), /not one of its options/);
    assert.throws(() => submitField(choice("f", ["a", "b"]), ["a", "b"]), /at most 1/);
  });

  test.each([
    "2024-04-01",
    "2024-04-01 +0800",
    "2024-04-29 07:07 +0800",
    "00:00 +0800",
    "2024-04-29T07:07:01.5Z",
  ])("DateTimeInput accepts %s", (value) => {
    assert.equal(submitField(date("f"), value), value);
  });

  test.each(["2024-02-30", "2024-13-01", "24:00", "+0800", "tomorrow", 5])(
    "DateTimeInput rejects %s",
    (value) => {
      assert.throws(() => submitField(date("f"), value), SubmittedValueError);
    },
  );

  test("a submitted Lark date re-renders as a valid initial_date", () => {
    const surface = fieldSurface(date("f"));
    submit(surface, { f: "2024-04-01 +0800" });
    assert.match(JSON.stringify(renderSurface(surface).card), /"initial_date":"2024-04-01"/);
  });
});

test("dynamic data and Grid extensions are no longer accepted", () => {
  const result = validateA2uiMessages([{ dataSourceUpdate: { surfaceId: "s", sources: [] } }]);
  assert.match(result.issues[0]?.message ?? "", /exactly one A2UI v0.8 message key/);
  assertInvalid(
    [{ id: "root", component: { Grid: { rows: 1, cols: 1 } } }],
    /Unsupported component type 'Grid'/,
  );
});

function text(id: string, value = id): A2uiComponentNode {
  return { id, component: { Text: { text: { literalString: value } } } };
}
function column(id: string, explicitList: string[], gap?: number): A2uiComponentNode {
  return {
    id,
    component: { Column: { children: { explicitList }, ...(gap === undefined ? {} : { gap }) } },
  };
}
function row(id: string, explicitList: string[]): A2uiComponentNode {
  return { id, component: { Row: { children: { explicitList } } } };
}
function chain(length: number, gap?: number): A2uiComponentNode[] {
  return Array.from({ length }, (_, index) => column(`n${index + 1}`, [`n${index}`], gap));
}
function button(id: string, child: string, context: unknown[] = []): A2uiComponentNode {
  return { id, component: { Button: { child, action: { name: id, context } } } };
}
function form(id: string, explicitList: string[], submitId: string): A2uiComponentNode {
  return { id, component: { Form: { children: { explicitList }, submit: submitId } } };
}
function field(id: string, props: Record<string, unknown>): A2uiComponentNode {
  const base = { name: id, label: { literalString: id }, text: { path: `/form/${id}` } };
  return { id, component: { TextField: { ...base, ...props } } };
}
function options(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `v${index}`);
}
function choice(
  id: string,
  values: string[],
  props: Record<string, unknown> = {},
): A2uiComponentNode {
  return {
    id,
    component: {
      MultipleChoice: {
        name: id,
        label: { literalString: id },
        selections: { path: `/form/${id}` },
        options: values.map((value) => ({ label: { literalString: value }, value })),
        ...props,
      },
    },
  };
}
function date(id: string): A2uiComponentNode {
  return { id, component: { DateTimeInput: { name: id, value: { path: `/form/${id}` } } } };
}

function toMessages(components: A2uiComponentNode[], contents: DataEntry[]): A2uiServerMessage[] {
  return [
    { dataModelUpdate: { surfaceId: "s", contents } },
    { surfaceUpdate: { surfaceId: "s", components } },
    {
      beginRendering: {
        surfaceId: "s",
        catalogId: "urn:a2ui:catalog:lark-card:v0_8",
        root: "root",
      },
    },
  ];
}
function validate(components: A2uiComponentNode[], contents: DataEntry[] = []) {
  return validateA2uiMessages(toMessages(components, contents));
}
function assertInvalid(nodes: A2uiComponentNode[], message: RegExp, contents: DataEntry[] = []) {
  const result = validate(nodes, contents);
  assert.equal(result.ok, false);
  assert.match(result.issues.map((issue) => issue.message).join("\n"), message);
}
function load(components: A2uiComponentNode[]): SurfaceState {
  const store = new SurfaceStore();
  store.applyMessages(toMessages(components, []));
  return store.getSurface("s");
}

function formSurface(): SurfaceState {
  return load([
    text("label"),
    field("note", {}),
    choice("level", ["low", "high"]),
    button("submit", "label", [
      { key: "note", value: { path: "/form/note" } },
      { key: "level", value: { path: "/form/level" } },
    ]),
    form("form_a", ["note", "level"], "submit"),
    field("other", {}),
    button("submit_b", "label"),
    form("form_b", ["other"], "submit_b"),
    button("cancel", "label"),
    button("orphan", "label"),
    column("root", ["form_a", "form_b", "cancel"]),
  ]);
}
function fieldSurface(node: A2uiComponentNode): SurfaceState {
  return load([
    text("label"),
    node,
    button("submit", "label", [{ key: "value", value: { path: "/form/f" } }]),
    form("root", ["f"], "submit"),
  ]);
}
function submit(
  surface: SurfaceState,
  submittedValues: Record<string, unknown>,
  envelope: { actionName?: string; sourceComponentId?: string } = {},
) {
  return normalizeCallback(surface, {
    envelope: {
      __a2ui_lark: "v0_8",
      surfaceId: "s",
      sourceComponentId: "submit",
      actionName: "submit",
      ...envelope,
    },
    submittedValues,
  });
}
function submitField(node: A2uiComponentNode, ...value: unknown[]): unknown {
  const values = value.length === 0 ? {} : { f: value[0] };
  return submit(fieldSurface(node), values).userAction.context.value;
}
