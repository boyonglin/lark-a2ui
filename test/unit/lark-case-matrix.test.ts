import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { LARK_CARD_COMPONENT_TYPES, renderSurface } from "../../src/v1_0/index.js";
import { buildFormValue, click, load, validate } from "../support/a2ui.js";
import { larkCaseMatrix } from "../support/lark-case-matrix.js";

describe("Lark case matrix", () => {
  test("has at least 50 uniquely named cases that cover the catalog", () => {
    assert.ok(larkCaseMatrix.length >= 50, `got ${larkCaseMatrix.length}`);
    assert.equal(new Set(larkCaseMatrix.map(({ id }) => id)).size, larkCaseMatrix.length);
    const used = new Set(
      larkCaseMatrix.flatMap(({ components }) => components.map((c) => c.component)),
    );
    assert.deepEqual([...used].sort(), [...LARK_CARD_COMPONENT_TYPES].sort());
  });

  test.each(larkCaseMatrix)(
    "$id validates, renders, and answers clicks",
    ({ components, data }) => {
      assert.deepEqual(validate(components, data).issues, []);
      for (const { instanceId, actionName } of renderSurface(load(components, data))
        .callbackBindings) {
        const surface = load(components, data);
        const { action } = click(surface, instanceId, buildFormValue(surface));
        assert.equal(action.name, actionName);
        for (const [key, value] of Object.entries(action.context)) {
          assert.notEqual(value, null, `context '${key}' is empty`);
        }
      }
    },
  );
});
