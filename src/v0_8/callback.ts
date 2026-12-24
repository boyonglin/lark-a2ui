import { readFormValues } from "./form-values.js";
import { getJsonPointer, isRecord, isUnsafeKey, resolveBoundValue } from "./json.js";
import { readComponentRef } from "./surface.js";
import { collectReachable } from "./tree.js";
import { CALLBACK_ENVELOPE_VERSION } from "./types.js";
import type {
  A2uiUserActionEvent,
  ActionContextEntry,
  ButtonAction,
  CallbackEnvelope,
  NormalizedCallbackInput,
  SurfaceState,
} from "./types.js";

export function extractLarkCallback(rawPayload: unknown): NormalizedCallbackInput {
  const root = readRecord(rawPayload, "Lark callback payload");
  const event = readLarkCallbackEvent(root);
  const action = readRecord(event.action, "Lark callback event.action");
  const envelope = readCallbackEnvelope(action.value);
  const submittedValues = readSubmittedValues(action);
  const timestamp = readCallbackTimestamp(root);

  const input: NormalizedCallbackInput = {
    envelope,
  };
  if (submittedValues != null) {
    input.submittedValues = submittedValues;
  }
  if (timestamp != null) {
    input.timestamp = timestamp;
  }
  if (isRecord(event.operator)) {
    input.operator = event.operator;
  }
  return input;
}

/**
 * Resolves a callback into a `userAction`. The surface is updated only after
 * every check has passed; a rejected callback leaves it untouched.
 */
export function normalizeCallback(
  surface: SurfaceState,
  input: NormalizedCallbackInput,
): A2uiUserActionEvent {
  validateEnvelope(surface, input.envelope);
  if (surface.root == null) {
    throw new Error(`Surface '${surface.surfaceId}' has not received beginRendering`);
  }

  const sourceId = input.envelope.sourceComponentId;
  const source = readComponentRef(surface, sourceId);
  if (source.type !== "Button") {
    throw new Error(`Callback source '${sourceId}' is not a Button`);
  }
  const rendered = collectReachable(surface, [surface.root]);
  if (!rendered.has(sourceId)) {
    throw new Error(`Callback source '${sourceId}' is not rendered on the surface`);
  }

  const action = readButtonAction(source.props.action);
  if (input.envelope.actionName !== action.name) {
    throw new Error(
      `Callback action '${input.envelope.actionName}' does not match Button action '${action.name}'`,
    );
  }

  const form = [...rendered.values()].find(
    (ref) => ref.type === "Form" && ref.props.submit === sourceId,
  );
  // Only a form submit carries field values, and only for that form's own fields.
  const dataModel =
    form == null ? surface.dataModel : readFormValues(surface, form, input.submittedValues ?? {});

  const event: A2uiUserActionEvent = {
    userAction: {
      name: action.name,
      surfaceId: surface.surfaceId,
      sourceComponentId: source.id,
      timestamp: input.timestamp ?? new Date().toISOString(),
      context: resolveActionContext(action.context ?? [], dataModel),
    },
  };
  surface.dataModel = dataModel;
  return event;
}

function readLarkCallbackEvent(root: Record<string, unknown>): Record<string, unknown> {
  if (isRecord(root.event) && isRecord(root.event.action)) {
    return root.event;
  }
  if (isRecord(root.action)) {
    return root;
  }
  throw new Error("Lark callback payload does not contain event.action");
}

function readCallbackEnvelope(value: unknown): CallbackEnvelope {
  const envelopeValue = parseCallbackValue(value);
  if (
    !isRecord(envelopeValue) ||
    envelopeValue.__a2ui_lark !== CALLBACK_ENVELOPE_VERSION ||
    typeof envelopeValue.surfaceId !== "string" ||
    typeof envelopeValue.sourceComponentId !== "string"
  ) {
    throw new Error("Lark callback action.value does not contain an A2UI callback envelope");
  }

  const envelope: CallbackEnvelope = {
    __a2ui_lark: CALLBACK_ENVELOPE_VERSION,
    surfaceId: envelopeValue.surfaceId,
    sourceComponentId: envelopeValue.sourceComponentId,
  };
  if (typeof envelopeValue.actionName === "string") {
    envelope.actionName = envelopeValue.actionName;
  }
  if (typeof envelopeValue.actionId === "string") {
    envelope.actionId = envelopeValue.actionId;
  }
  return envelope;
}

function parseCallbackValue(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function readSubmittedValues(action: Record<string, unknown>): Record<string, unknown> | undefined {
  if (isRecord(action.form_value)) {
    return action.form_value;
  }

  const name = typeof action.name === "string" && action.name.length > 0 ? action.name : null;
  if (name == null) {
    return undefined;
  }
  if ("input_value" in action) {
    return { [name]: action.input_value };
  }
  if ("option" in action) {
    return { [name]: action.option };
  }
  if ("options" in action) {
    return { [name]: action.options };
  }
  if ("checked" in action) {
    return { [name]: action.checked };
  }
  return undefined;
}

function readCallbackTimestamp(root: Record<string, unknown>): string | undefined {
  const header = isRecord(root.header) ? root.header : undefined;
  const createTime = header?.create_time ?? root.create_time;
  if (typeof createTime !== "string" || createTime.length === 0) {
    return undefined;
  }
  if (/^\d+$/.test(createTime)) {
    const milliseconds = Number(BigInt(createTime) / 1000n);
    const date = new Date(milliseconds);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
  const parsed = Date.parse(createTime);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

function readRecord(value: unknown, field: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${field} must be an object`);
  }
  return value;
}

function validateEnvelope(surface: SurfaceState, envelope: CallbackEnvelope): void {
  if (envelope.__a2ui_lark !== CALLBACK_ENVELOPE_VERSION) {
    throw new Error(`Unsupported callback envelope version '${envelope.__a2ui_lark}'`);
  }
  if (envelope.surfaceId !== surface.surfaceId) {
    throw new Error(
      `Callback surface '${envelope.surfaceId}' does not match '${surface.surfaceId}'`,
    );
  }
  if (envelope.actionName == null) {
    throw new Error(
      "Callback envelope must contain actionName; the host must resolve actionId before normalizing",
    );
  }
}

function resolveActionContext(
  context: ActionContextEntry[],
  dataModel: unknown,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const entry of context) {
    if (typeof entry.key !== "string" || isUnsafeKey(entry.key)) {
      throw new Error(`Invalid action context key '${String(entry.key)}'`);
    }
    const value =
      isRecord(entry.value) && typeof entry.value.path === "string"
        ? getJsonPointer(dataModel, entry.value.path)
        : resolveBoundValue(entry.value, dataModel);
    resolved[entry.key] = value;
  }
  return resolved;
}

function readButtonAction(value: unknown): ButtonAction {
  if (!isRecord(value) || typeof value.name !== "string" || value.name.length === 0) {
    throw new Error("Button.action.name is required");
  }
  const action: ButtonAction = {
    name: value.name,
  };
  if (Array.isArray(value.context)) {
    action.context = value.context as ActionContextEntry[];
  }
  return action;
}
