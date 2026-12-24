import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";
import "./load-integration-env.js";

import {
  extractLarkCallback,
  formatValidationIssues,
  normalizeCallback,
  renderSurface,
  SurfaceStore,
  validateA2uiMessages,
} from "../../src/v0_8/index.js";
import type { A2uiServerMessage } from "../../src/v0_8/index.js";
import { fetchTenantAccessToken, sendInteractiveCard } from "../support/lark-api.js";
import type { LarkApiConfig } from "../support/lark-api.js";
import { larkCaseMatrix, prepareLarkCase } from "../support/lark-case-matrix.js";

interface LarkSocket {
  start(input: { eventDispatcher: unknown }): void;
  stop?: () => void;
  close?: () => void;
  handleEventData?: (data: unknown) => unknown;
}

interface LarkModule {
  EventDispatcher: new (
    options: Record<string, never>,
  ) => {
    register(handlers: Record<string, (data: unknown) => unknown>): unknown;
  };
  Domain: {
    Feishu: unknown;
    Lark: unknown;
  };
  LoggerLevel: {
    fatal: unknown;
  };
  WSClient: new (options: {
    appId: string;
    appSecret: string;
    autoReconnect: boolean;
    domain: unknown;
    loggerLevel?: unknown;
  }) => LarkSocket;
}

const shouldRun = process.env.RUN_LARK_A2UI_INTEGRATION === "1";
const rootDir = join(dirname(fileURLToPath(import.meta.url)), "../..");
const matrixFilter = process.env.LARK_A2UI_MATRIX_FILTER;
const matrixCases =
  matrixFilter == null || matrixFilter.length === 0
    ? larkCaseMatrix
    : larkCaseMatrix.filter((testCase) => new RegExp(matrixFilter).test(testCase.id));
const sendDelayMs = Number(process.env.LARK_A2UI_SEND_DELAY_MS ?? 100);
const fixtureCallbackTimeoutMs = Number(process.env.LARK_A2UI_CALLBACK_TIMEOUT_MS ?? 180_000);

interface LarkContext {
  config: LarkApiConfig;
  token: string;
  chatId: string;
}

let larkContextPromise: Promise<LarkContext> | null = null;

test.skipIf(!shouldRun)(
  "sends a fixture card to Feishu/Lark and optionally logs card callbacks",
  async () => {
    const listenCallbacks = process.env.LARK_A2UI_LISTEN_CALLBACKS === "1";
    const fixture = process.env.LARK_A2UI_FIXTURE ?? "confirm-button";
    const { config, token, chatId } = await getLarkContext();

    const messages = readJson<A2uiServerMessage[]>(
      join(rootDir, "fixtures", fixture, "a2ui.messages.json"),
    );
    const validation = validateA2uiMessages(messages);
    assert.equal(validation.ok, true, formatValidationIssues(validation.issues));
    const surfaceId = process.env.LARK_A2UI_SURFACE_ID ?? validation.renderedSurfaceIds[0];
    assert.ok(surfaceId, "No renderable surface found in fixture");

    const store = new SurfaceStore();
    store.applyMessages(messages);
    const surface = store.getSurface(surfaceId);
    const rendered = renderSurface(surface);

    console.log(
      `sending Lark A2UI fixture '${fixture}' surface '${surfaceId}' with ${rendered.callbackBindings.length} callback binding(s)`,
    );
    if (process.env.LARK_A2UI_PRINT_CARD_JSON === "1") {
      console.log("rendered Lark card JSON");
      console.log(JSON.stringify(rendered.card, null, 2));
    }

    const messageId = await sendInteractiveCard(config, token, chatId, rendered.card);
    console.log("sent lark a2ui fixture card", messageId);

    if (!listenCallbacks) {
      return;
    }

    console.log("starting callback logger; interact with the card now");
    const callback = await listenForOneCardCallback(config);
    console.log("captured raw card callback for fixture", fixture);
    console.log(JSON.stringify(callback, null, 2));
    const callbackInput = extractLarkCallback(callback);
    const userAction = normalizeCallback(surface, callbackInput);
    assert.equal(userAction.userAction.surfaceId, surface.surfaceId);
    assert.equal(userAction.userAction.sourceComponentId, callbackInput.envelope.sourceComponentId);
    writeCallbackArtifact({ rawCallback: callback, callbackInput, userAction });
    console.log("normalized A2UI userAction");
    console.log(JSON.stringify(userAction, null, 2));
  },
  fixtureCallbackTimeoutMs + 30_000,
);

describe.skipIf(!shouldRun)("Lark card render matrix", () => {
  test("matrix has at least 50 real-send cases", () => {
    assert.ok(
      larkCaseMatrix.length >= 50,
      `expected at least 50 cases, got ${larkCaseMatrix.length}`,
    );
    assert.ok(matrixCases.length > 0, `matrix filter '${matrixFilter}' matched no cases`);
  });

  for (const testCase of matrixCases) {
    test(`sends matrix case: ${testCase.id}`, async () => {
      const { config, token, chatId } = await getLarkContext();
      const prepared = prepareLarkCase(testCase);

      assert.ok(
        prepared.rendered.callbackBindings.length >= testCase.expectedMinimumBindings,
        `${testCase.id} expected at least ${testCase.expectedMinimumBindings} callback bindings`,
      );

      await sendInteractiveCard(config, token, chatId, prepared.rendered.card);
      if (sendDelayMs > 0) {
        await sleep(sendDelayMs);
      }
    }, 30_000);
  }
});

function getLarkContext(): Promise<LarkContext> {
  larkContextPromise ??= (async () => {
    const config: LarkApiConfig = {
      baseUrl: (process.env.LARK_BASE_URL || "https://open.feishu.cn").replace(/\/+$/, ""),
      appId: requireEnv("LARK_APP_ID"),
      appSecret: requireEnv("LARK_APP_SECRET"),
    };
    const chatId = requireEnv("LARK_CHAT_ID");
    return { config, token: await fetchTenantAccessToken(config), chatId };
  })();
  return larkContextPromise;
}

/**
 * Callback capture needs Lark's long connection, which only the SDK provides.
 * The SDK is not a dependency of this package; install it locally when needed.
 */
async function loadLarkSdk(): Promise<LarkModule> {
  const specifier = process.env.LARK_NODE_SDK_MODULE || "@larksuiteoapi/node-sdk";
  try {
    return (await import(specifier)) as LarkModule;
  } catch (cause) {
    throw new Error(`LARK_A2UI_LISTEN_CALLBACKS=1 needs '${specifier}' to be installed`, { cause });
  }
}

async function listenForOneCardCallback(config: LarkApiConfig): Promise<unknown> {
  const Lark = await loadLarkSdk();
  const timeoutMs = fixtureCallbackTimeoutMs;
  return await new Promise<unknown>((resolve, reject) => {
    let socket: LarkSocket | undefined;
    const timeout = setTimeout(() => {
      closeSocket(socket);
      reject(new Error(`Timed out waiting for card.action.trigger after ${timeoutMs}ms`));
    }, timeoutMs);

    const dispatcher = new Lark.EventDispatcher({}).register({
      "card.action.trigger": (data: unknown) => {
        console.log("raw card.action.trigger payload");
        console.log(JSON.stringify(data, null, 2));
        clearTimeout(timeout);
        closeSocket(socket);
        resolve(data);
        return {
          toast: {
            type: "success",
            content: "callback logged",
          },
        };
      },
    });

    socket = new Lark.WSClient({
      appId: config.appId,
      appSecret: config.appSecret,
      autoReconnect: false,
      domain: config.baseUrl.includes("larksuite") ? Lark.Domain.Lark : Lark.Domain.Feishu,
      loggerLevel: Lark.LoggerLevel.fatal,
    });
    patchWsClientForCardCallbacks(socket);
    socket.start({ eventDispatcher: dispatcher });
  });
}

function closeSocket(socket: LarkSocket | undefined): void {
  if (socket == null) {
    return;
  }
  if (typeof socket.stop === "function") {
    socket.stop();
    return;
  }
  if (typeof socket.close === "function") {
    socket.close();
  }
}

function patchWsClientForCardCallbacks(socket: unknown): void {
  const candidate = socket as {
    handleEventData?: (data: unknown) => unknown;
  };
  if (typeof candidate.handleEventData !== "function") {
    return;
  }
  const original = candidate.handleEventData.bind(socket);
  candidate.handleEventData = (data: unknown) => {
    if (isRecord(data) && Array.isArray(data.headers)) {
      data.headers = data.headers.map((header) => {
        if (isRecord(header) && header.key === "type" && header.value === "card") {
          return { ...header, value: "event" };
        }
        return header;
      });
    }
    return original(data);
  };
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function writeCallbackArtifact(value: unknown): void {
  const outputPath =
    process.env.LARK_A2UI_CALLBACK_OUTPUT ?? join(rootDir, ".tmp", "lark-callback-result.json");
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(redactDiagnosticValue(value), null, 2)}\n`);
}

function redactDiagnosticValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactDiagnosticValue);
  }
  if (!isRecord(value)) {
    return value;
  }

  const redacted = [
    "token",
    "app_id",
    "tenant_key",
    "user_id",
    "open_id",
    "union_id",
    "open_chat_id",
    "open_message_id",
  ];
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      redacted.includes(key) ? "[redacted]" : redactDiagnosticValue(entry),
    ]),
  );
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value == null || value.length === 0) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}
