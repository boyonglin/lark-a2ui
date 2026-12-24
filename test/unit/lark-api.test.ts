import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";

import { sendInteractiveCard } from "../support/lark-api.js";

const config = { baseUrl: "https://lark.test", appId: "app", appSecret: "top-secret" };

afterEach(() => vi.unstubAllGlobals());

function stubResponse(body: unknown, status = 200): void {
  vi.stubGlobal("fetch", async () => Response.json(body, { status }));
}

test("a Lark error code fails even with HTTP 200", async () => {
  stubResponse({ code: 230099, msg: "Failed to create card content" });
  await assert.rejects(sendInteractiveCard(config, "token", "chat", {}), /code 230099/);
});

test("a response without a message id fails", async () => {
  stubResponse({ code: 0, data: {} });
  await assert.rejects(sendInteractiveCard(config, "token", "chat", {}), /message_id/);
});

test("returns the message id on success", async () => {
  stubResponse({ code: 0, data: { message_id: "om_1" } });
  assert.equal(await sendInteractiveCard(config, "token", "chat", {}), "om_1");
});
