import { isRecord, setJsonPointer } from "./json.js";
import { collectReachable, isInputComponent, isMultiSelect } from "./tree.js";
import type { ComponentRef, SurfaceState } from "./types.js";

/** A submitted field that violates its component's declaration. */
export class SubmittedValueError extends Error {
  constructor(
    readonly fieldName: string,
    readonly reason: string,
  ) {
    super(`Submitted field '${fieldName}' ${reason}`);
    this.name = "SubmittedValueError";
  }
}

/**
 * Validates the values submitted for `form` and returns the data model with
 * them applied. Values that do not belong to one of its fields are ignored.
 */
export function readFormValues(
  surface: SurfaceState,
  form: ComponentRef,
  submittedValues: Record<string, unknown>,
): unknown {
  let dataModel = surface.dataModel;
  for (const field of collectReachable(surface, [form.id]).values()) {
    const name = field.props.name;
    if (!isInputComponent(field.type) || typeof name !== "string") {
      continue;
    }
    if (!Object.hasOwn(submittedValues, name)) {
      if (field.props.required === true) {
        throw new SubmittedValueError(name, "is required");
      }
      continue;
    }
    const value = readFieldValue(field, name, submittedValues[name]);
    const binding = readBinding(field);
    if (isRecord(binding) && typeof binding.path === "string") {
      dataModel = setJsonPointer(dataModel, binding.path, value);
    }
  }
  return dataModel;
}

function readBinding(field: ComponentRef): unknown {
  if (field.type === "TextField") {
    return field.props.text;
  }
  return field.type === "MultipleChoice" ? field.props.selections : field.props.value;
}

function readFieldValue(field: ComponentRef, name: string, value: unknown): unknown {
  if (field.type === "MultipleChoice") {
    return readSelections(field.props, name, value);
  }
  if (field.type === "TextField" && field.props.textFieldType === "number") {
    return readNumber(field.props, name, value);
  }

  const text = value ?? "";
  if (typeof text !== "string") {
    throw new SubmittedValueError(name, "must be a string");
  }
  if (text.trim().length === 0) {
    assertNotRequired(field.props, name);
    return text;
  }
  if (field.type === "DateTimeInput") {
    if (!isDateTime(text)) {
      throw new SubmittedValueError(name, "must be a valid date or time");
    }
    return text;
  }
  assertMaxLength(field.props, name, text);
  if (field.props.textFieldType === "email" && !/^[^\s@]+@[^\s@]+$/.test(text)) {
    throw new SubmittedValueError(name, "must be an email address");
  }
  return text;
}

function readNumber(props: Record<string, unknown>, name: string, value: unknown): unknown {
  const text = typeof value === "number" ? String(value) : (value ?? "");
  if (typeof text !== "string") {
    throw new SubmittedValueError(name, "must be a number");
  }
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    assertNotRequired(props, name);
    return "";
  }
  assertMaxLength(props, name, text);
  const parsed = Number(trimmed);
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed) || !Number.isFinite(parsed)) {
    throw new SubmittedValueError(name, "must be a number");
  }
  return parsed;
}

function readSelections(props: Record<string, unknown>, name: string, value: unknown): string[] {
  const entries: unknown[] = Array.isArray(value)
    ? value
    : value == null || value === ""
      ? []
      : [value];
  if (entries.length === 0) {
    assertNotRequired(props, name);
    return [];
  }

  const options = Array.isArray(props.options) ? props.options.filter(isRecord) : [];
  const allowed = new Set(options.map((option) => option.value));
  const selections: string[] = [];
  for (const entry of entries) {
    if (typeof entry !== "string" || !allowed.has(entry)) {
      throw new SubmittedValueError(name, "contains a value that is not one of its options");
    }
    if (selections.includes(entry)) {
      throw new SubmittedValueError(name, "contains a duplicate selection");
    }
    selections.push(entry);
  }

  const declaredMaximum =
    typeof props.maxAllowedSelections === "number" ? props.maxAllowedSelections : Infinity;
  const maximum = isMultiSelect(props) ? declaredMaximum : 1;
  if (selections.length > maximum) {
    throw new SubmittedValueError(name, `allows at most ${maximum} selection(s)`);
  }
  return selections;
}

function assertNotRequired(props: Record<string, unknown>, name: string): void {
  if (props.required === true) {
    throw new SubmittedValueError(name, "is required");
  }
}

function assertMaxLength(props: Record<string, unknown>, name: string, text: string): void {
  if (typeof props.maxLength === "number" && [...text].length > props.maxLength) {
    throw new SubmittedValueError(name, `exceeds ${props.maxLength} characters`);
  }
}

/**
 * Accepts ISO 8601 and the shapes Lark pickers submit, such as
 * `2024-04-01 +0800`, `2024-04-29 07:07 +0800`, and `00:00 +0800`.
 */
function isDateTime(text: string): boolean {
  const match =
    /^(?:(\d{4})-(\d{2})-(\d{2}))?(?:[T ]?(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(?: ?(?:Z|[+-]\d{2}:?\d{2}))?$/.exec(
      text,
    );
  if (match == null || (match[1] == null && match[4] == null)) {
    return false;
  }
  const [year, month, day, hour, minute, second] = match
    .slice(1)
    .map((part) => Number(part ?? Number.NaN));
  if (match[1] != null) {
    const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
    if (
      Number.isNaN(date.getTime()) ||
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() + 1 !== month ||
      date.getUTCDate() !== day
    ) {
      return false;
    }
  }
  return !(Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59);
}
