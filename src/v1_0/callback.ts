import { resolveText, resolveValue } from "./expression.js";
import { readFormValues } from "./form-values.js";
import { isRecord } from "./json.js";
import { resolveLimits } from "./limits.js";
import type { RenderOptions } from "./render.js";
import { expandSurface, walkInstances } from "./tree.js";
import type {
  A2uiActionEvent,
  CallbackEnvelope,
  NormalizedCallbackInput,
  SurfaceState,
} from "./types.js";
import { CALLBACK_ENVELOPE_VERSION, PROTOCOL_VERSION } from "./types.js";

/** Reads a `card.action.trigger` payload, wrapped or already unwrapped by the Lark SDK. */
export function extractLarkCallback(rawPayload: unknown): NormalizedCallbackInput {
  if (!isRecord(rawPayload)) {
    throw new Error("Lark callback payload must be an object");
  }
  const event = isRecord(rawPayload.event) ? rawPayload.event : rawPayload;
  if (!isRecord(event.action)) {
    throw new Error("Lark callback payload does not contain event.action");
  }
  const timestamp = readTimestamp(rawPayload);
  return {
    envelope: readEnvelope(event.action.value),
    ...(isRecord(event.action.form_value) ? { submittedValues: event.action.form_value } : {}),
    ...(timestamp === undefined ? {} : { timestamp }),
    ...(isRecord(event.operator) ? { operator: event.operator } : {}),
  };
}

/**
 * Resolves a callback into an A2UI `action` event. The surface is updated only
 * after every check has passed; a rejected callback leaves it untouched.
 * Pass the same limits as `renderSurface`.
 */
export function normalizeCallback(
  surface: SurfaceState,
  input: NormalizedCallbackInput,
  options: RenderOptions = {},
): A2uiActionEvent {
  const { envelope } = input;
  if (envelope.surfaceId !== surface.surfaceId) {
    throw new Error(
      `Callback surface '${envelope.surfaceId}' does not match '${surface.surfaceId}'`,
    );
  }
  const instances = [...walkInstances(expandSurface(surface, resolveLimits(options.limits)))];
  const source = instances.find(
    ({ id, component }) => id === envelope.instanceId && component.component === "Button",
  );
  if (source === undefined) {
    throw new Error(`Callback source '${envelope.instanceId}' is not a Button on the surface`);
  }
  const { action } = source.component;
  const event = isRecord(action) && isRecord(action.event) ? action.event : undefined;
  if (event === undefined || event.name !== envelope.actionName) {
    throw new Error(`Callback action '${envelope.actionName}' does not match '${source.id}'`);
  }

  // Only a form submit carries field values, and only for that form's own fields.
  const form = instances.find((instance) => instance.submit === source);
  const dataModel =
    form === undefined
      ? surface.dataModel
      : readFormValues(surface.dataModel, form, input.submittedValues ?? {});

  const context = Object.fromEntries(
    Object.entries(isRecord(event.context) ? event.context : {}).map(([key, value]) => [
      key,
      resolveValue(value, dataModel, source.scope) ?? null,
    ]),
  );
  const result: A2uiActionEvent = {
    version: PROTOCOL_VERSION,
    action: {
      name: envelope.actionName,
      surfaceId: surface.surfaceId,
      sourceComponentId: source.component.id,
      timestamp: input.timestamp ?? new Date().toISOString(),
      context,
      ...(event.userMessage === undefined
        ? {}
        : { userMessage: resolveText(event.userMessage, dataModel, source.scope) }),
    },
  };
  surface.dataModel = dataModel;
  return result;
}

function readEnvelope(value: unknown): CallbackEnvelope {
  const envelope = typeof value === "string" ? parseJson(value) : value;
  if (
    !isRecord(envelope) ||
    envelope.__a2ui_lark !== CALLBACK_ENVELOPE_VERSION ||
    typeof envelope.surfaceId !== "string" ||
    typeof envelope.instanceId !== "string" ||
    typeof envelope.actionName !== "string"
  ) {
    throw new Error("Lark callback action.value does not contain an A2UI callback envelope");
  }
  return {
    __a2ui_lark: CALLBACK_ENVELOPE_VERSION,
    surfaceId: envelope.surfaceId,
    instanceId: envelope.instanceId,
    actionName: envelope.actionName,
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Lark reports `create_time` in microseconds. */
function readTimestamp(root: Record<string, unknown>): string | undefined {
  const createTime = isRecord(root.header) ? root.header.create_time : root.create_time;
  if (typeof createTime !== "string" || createTime.length === 0) {
    return undefined;
  }
  const date = new Date(/^\d+$/.test(createTime) ? Number(createTime) / 1000 : createTime);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
