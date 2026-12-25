import { isInputComponent } from "./catalog.js";
import type { Scope } from "./expression.js";
import { resolvePath, resolveText } from "./expression.js";
import { getJsonPointer, isRecord, setJsonPointer } from "./json.js";
import type { ComponentInstance } from "./tree.js";
import { walkInstances } from "./tree.js";
import type { A2uiComponent } from "./types.js";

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

export interface ChoiceOption {
  label: string;
  value: string;
}

export type PickerMode = "date" | "time" | "datetime";

export function readPickerMode(input: A2uiComponent): PickerMode {
  const date = input.enableDate !== false;
  const time = input.enableTime === true;
  if (!date && !time) {
    throw new Error(`DateTimeInput '${input.id}' must enable a date or a time`);
  }
  return date && time ? "datetime" : date ? "date" : "time";
}

/** Options may come from the data model, so they are checked every time. */
export function readOptions(
  picker: A2uiComponent,
  dataModel: unknown,
  scope: Scope,
): ChoiceOption[] {
  const { options } = picker;
  const isBound = isRecord(options);
  const list = isBound
    ? getJsonPointer(dataModel, resolvePath(options["@path"] as string, scope))
    : options;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error(`ChoicePicker '${picker.id}' needs at least one option`);
  }
  const values = new Set<string>();
  return list.map((option: unknown) => {
    if (!isRecord(option) || typeof option.value !== "string" || option.value.length === 0) {
      throw new Error(`ChoicePicker '${picker.id}' options must have a label and a string value`);
    }
    if (values.has(option.value)) {
      throw new Error(`ChoicePicker '${picker.id}' has a duplicate option '${option.value}'`);
    }
    values.add(option.value);
    // Labels from the data model are plain data, so directives in them are not resolved.
    const label = isBound ? option.label : resolveText(option.label, dataModel, scope);
    if (typeof label !== "string" || label.trim().length === 0) {
      throw new Error(`ChoicePicker '${picker.id}' option '${option.value}' needs a text label`);
    }
    return { label, value: option.value };
  });
}

const OPEN_ID = /^ou_\w+$/;

/** The open_ids a PersonPicker offers, or undefined for everyone in the chat. */
export function readPeople(
  picker: A2uiComponent,
  dataModel: unknown,
  scope: Scope,
): string[] | undefined {
  if (!isRecord(picker.people)) {
    return undefined;
  }
  const people = getJsonPointer(dataModel, resolvePath(picker.people["@path"] as string, scope));
  // Lark would offer everyone in the chat for an empty or invalid list.
  if (!Array.isArray(people) || people.length === 0 || !people.every(isOpenId)) {
    throw new Error(`PersonPicker '${picker.id}' needs a list of open_ids that start with 'ou_'`);
  }
  return [...new Set(people)];
}

function isOpenId(value: unknown): value is string {
  return typeof value === "string" && OPEN_ID.test(value);
}

/**
 * Validates the values submitted for `form` and returns the data model with
 * them applied. A field missing from the submission counts as empty. Values that
 * do not belong to one of its fields are ignored.
 */
export function readFormValues(
  dataModel: unknown,
  form: ComponentInstance,
  submittedValues: Record<string, unknown>,
): unknown {
  let updated = dataModel;
  for (const { id, component, scope } of walkInstances(form)) {
    if (!isInputComponent(component.component)) {
      continue;
    }
    const submitted = Object.hasOwn(submittedValues, id) ? submittedValues[id] : null;
    const value = readInput(component, id, submitted, dataModel, scope);
    const binding = component.value as { "@path": string };
    updated = setJsonPointer(updated, resolvePath(binding["@path"], scope), value);
  }
  return updated;
}

function readInput(
  input: A2uiComponent,
  name: string,
  submitted: unknown,
  dataModel: unknown,
  scope: Scope,
): unknown {
  switch (input.component) {
    case "ChoicePicker": {
      const values = readOptions(input, dataModel, scope).map((option) => option.value);
      return readSelections(input, name, submitted, (entry) => values.includes(entry as string));
    }
    case "PersonPicker": {
      const people = readPeople(input, dataModel, scope);
      return readSelections(input, name, submitted, (entry) =>
        people === undefined ? isOpenId(entry) : people.includes(entry as string),
      );
    }
    case "DateTimeInput":
      return readDateTime(input, name, submitted);
    default:
      return readTextField(input, name, submitted);
  }
}

function readTextField(field: A2uiComponent, name: string, value: unknown): unknown {
  const text = typeof value === "number" ? String(value) : (value ?? "");
  if (typeof text !== "string") {
    throw new SubmittedValueError(name, "must be text");
  }
  if (text.trim().length === 0) {
    assertNotRequired(field, name);
    return "";
  }
  if (typeof field.maxLength === "number" && [...text].length > field.maxLength) {
    throw new SubmittedValueError(name, `exceeds ${field.maxLength} characters`);
  }
  if (field.variant === "email" && !/^[^\s@]+@[^\s@]+$/.test(text)) {
    throw new SubmittedValueError(name, "must be an email address");
  }
  return field.variant === "number" ? readNumber(name, text.trim()) : text;
}

function readNumber(name: string, text: string): number {
  const parsed = Number(text);
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(parsed)) {
    throw new SubmittedValueError(name, "must be a number");
  }
  return parsed;
}

function readSelections(
  picker: A2uiComponent,
  name: string,
  value: unknown,
  isOffered: (value: unknown) => boolean,
): string[] {
  const selections: unknown[] = Array.isArray(value)
    ? value
    : value == null || value === ""
      ? []
      : [value];
  if (selections.length === 0) {
    assertNotRequired(picker, name);
    return [];
  }
  if (!selections.every((entry): entry is string => isOffered(entry))) {
    throw new SubmittedValueError(name, "contains a value that is not one of its options");
  }
  if (new Set(selections).size !== selections.length) {
    throw new SubmittedValueError(name, "contains a duplicate selection");
  }
  if (picker.variant !== "multipleSelection" && selections.length > 1) {
    throw new SubmittedValueError(name, "allows only one selection");
  }
  return selections;
}

/** Accepts the shapes Lark pickers submit, such as `2024-04-29 07:07 +0800`. */
function readDateTime(input: A2uiComponent, name: string, value: unknown): string {
  if (value == null || value === "") {
    assertNotRequired(input, name);
    return "";
  }
  const mode = readPickerMode(input);
  const match =
    typeof value === "string"
      ? /^(\d{4}-\d{2}-\d{2})?(?:(?:^|[ T])(\d{2}):(\d{2})(?::\d{2})?)?(?: ?(?:Z|[+-]\d{2}:?\d{2}))?$/.exec(
          value,
        )
      : null;
  const [, date, hour, minute] = match ?? [];
  const valid =
    match != null &&
    (date !== undefined) === (mode !== "time") &&
    (hour !== undefined) === (mode !== "date") &&
    (date === undefined || isCalendarDate(date)) &&
    (hour === undefined || (Number(hour) < 24 && Number(minute) < 60));
  if (!valid) {
    throw new SubmittedValueError(name, `must be a valid ${mode}`);
  }
  return value as string;
}

function isCalendarDate(text: string): boolean {
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

function assertNotRequired(field: A2uiComponent, name: string): void {
  if (field.required === true) {
    throw new SubmittedValueError(name, "is required");
  }
}
