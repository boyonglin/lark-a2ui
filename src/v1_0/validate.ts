import type { PropSpec } from "./catalog.js";
import { getComponentSpec, LARK_CARD_CATALOG_ID, TABLE_COLUMN_TYPES } from "./catalog.js";
import { isBinding, parseFormatString } from "./expression.js";
import { isRecord, isUnsafeKey } from "./json.js";
import type { RenderLimits } from "./limits.js";
import { MAX_DATA_DEPTH } from "./limits.js";
import { renderSurface } from "./render.js";
import { SurfaceStore } from "./surface.js";
import type { A2uiComponent, A2uiMessage, SurfaceState } from "./types.js";
import { PROTOCOL_VERSION } from "./types.js";

export interface ValidationIssue {
  /** JSON Pointer to the invalid value. */
  path: string;
  message: string;
  severity: "error" | "warning";
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
  renderedSurfaceIds: string[];
}

export interface ValidationOptions {
  /** Rendering budget overrides. Use the same values as `renderSurface`. */
  limits?: Partial<RenderLimits>;
  /** Surfaces the messages may update. They are not modified. */
  store?: SurfaceStore;
}

type Report = (path: string, message: string, severity?: ValidationIssue["severity"]) => void;
type Check = (value: unknown, path: string, report: Report) => void;

/** Lark hides columns after the 50th. */
const MAX_TABLE_COLUMNS = 50;

const IDENTIFIER = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;

/**
 * Validates messages by structure first, then by rendering every surface they
 * change. All structural problems are reported together.
 */
export function validateA2uiMessages(
  input: unknown,
  options: ValidationOptions = {},
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const renderedSurfaceIds: string[] = [];
  const report: Report = (path, message, severity = "error") => {
    issues.push({ path, message, severity });
  };
  const hasErrors = () => issues.some((issue) => issue.severity === "error");
  const finish = () => ({ ok: !hasErrors(), issues, renderedSurfaceIds });

  if (!Array.isArray(input) || input.length === 0) {
    report("", "Expected a non-empty JSON array of A2UI v1.0 messages");
    return finish();
  }
  for (const [index, message] of input.entries()) {
    checkMessage(message, `/${index}`, report);
  }
  if (hasErrors()) {
    return finish();
  }

  const store = new SurfaceStore();
  for (const [surfaceId, surface] of options.store?.surfaces ?? []) {
    store.surfaces.set(surfaceId, { ...surface });
  }
  for (const [index, message] of (input as A2uiMessage[]).entries()) {
    try {
      store.applyMessages(message);
    } catch (error) {
      report(`/${index}`, readMessage(error));
      return finish();
    }
  }
  const changedIds = new Set((input as A2uiMessage[]).map(readSurfaceId));
  for (const surface of store.surfaces.values()) {
    if (changedIds.has(surface.surfaceId) && checkReferences(surface, report)) {
      renderForValidation(surface, options, report, renderedSurfaceIds);
    }
  }
  return finish();
}

export function formatValidationIssues(issues: ValidationIssue[]): string {
  return issues
    .map((issue) => `${issue.severity.toUpperCase()} ${issue.path || "/"}: ${issue.message}`)
    .join("\n");
}

/** Checks each component on its own. References between components are not resolved. */
export function checkComponents(value: unknown, path: string, report: Report): void {
  if (!Array.isArray(value) || value.length === 0) {
    report(path, "components must be a non-empty array");
    return;
  }
  const ids = new Set<string>();
  for (const [index, component] of value.entries()) {
    checkComponent(component, `${path}/${index}`, ids, report);
  }
}

/** Rejects data that is too deep or that could reach an object's prototype. */
export const checkData: Check = (value, path, report) => {
  checkKeys(value, path, report, isUnsafeKey);
};

/** Like `checkData`, but `@` directives are only allowed at the top of a dynamic value. */
const checkLiteral: Check = (value, path, report) => {
  checkKeys(value, path, report, (key) => isUnsafeKey(key) || /^@(?!@)/.test(key));
};

function checkKeys(
  value: unknown,
  path: string,
  report: Report,
  isForbidden: (key: string) => boolean,
  depth = 0,
): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  if (depth > MAX_DATA_DEPTH) {
    report(path, `Data must not nest deeper than ${MAX_DATA_DEPTH} levels`);
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (isForbidden(key)) {
      report(`${path}/${key}`, `Data key '${key}' is not allowed`);
    } else {
      checkKeys(entry, `${path}/${key}`, report, isForbidden, depth + 1);
    }
  }
}

export function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && IDENTIFIER.test(value) && !isUnsafeKey(value);
}

function renderForValidation(
  surface: SurfaceState,
  options: ValidationOptions,
  report: Report,
  renderedSurfaceIds: string[],
): void {
  const path = `/surfaces/${surface.surfaceId}`;
  try {
    const rendered = renderSurface(surface, options);
    for (const warning of rendered.warnings) {
      report(`${path}/components/${warning.componentId}`, warning.message, "warning");
    }
    renderedSurfaceIds.push(surface.surfaceId);
  } catch (error) {
    report(path, readMessage(error));
  }
}

function checkMessage(message: unknown, path: string, report: Report): void {
  if (!isRecord(message)) {
    report(path, "Message must be an object");
    return;
  }
  if (message.version !== PROTOCOL_VERSION) {
    report(`${path}/version`, `version must be "${PROTOCOL_VERSION}"`);
  }
  const keys = Object.keys(message).filter((key) => key !== "version");
  const key = keys[0];
  const spec = key === undefined ? undefined : MESSAGE_FIELDS.get(key);
  if (key === undefined || keys.length !== 1 || spec === undefined) {
    report(path, `Message must contain exactly one of: ${[...MESSAGE_FIELDS.keys()].join(", ")}`);
    return;
  }
  checkFields(message[key], `${path}/${key}`, spec, report);
}

const checkString: Check = (value, path, report) => {
  if (typeof value !== "string" || value.length === 0) {
    report(path, "Expected a non-empty string");
  }
};

const checkCatalogId: Check = (value, path, report) => {
  if (value !== LARK_CARD_CATALOG_ID) {
    report(path, `catalogId must be "${LARK_CARD_CATALOG_ID}"`);
  }
};

const checkDataModel: Check = (value, path, report) => {
  if (!isRecord(value)) {
    report(path, "dataModel must be an object");
  } else {
    checkData(value, path, report);
  }
};

type Fields = Record<string, { check: Check; required?: true }>;

const MESSAGE_FIELDS = new Map<string, Fields>([
  [
    "createSurface",
    {
      surfaceId: { check: checkString, required: true },
      catalogId: { check: checkCatalogId, required: true },
      components: { check: checkComponents },
      dataModel: { check: checkDataModel },
    },
  ],
  [
    "updateComponents",
    {
      surfaceId: { check: checkString, required: true },
      components: { check: checkComponents, required: true },
    },
  ],
  [
    "updateDataModel",
    {
      surfaceId: { check: checkString, required: true },
      path: { check: checkString },
      value: { check: checkData, required: true },
    },
  ],
  ["deleteSurface", { surfaceId: { check: checkString, required: true } }],
]);

function checkFields(value: unknown, path: string, fields: Fields, report: Report): void {
  if (!isRecord(value)) {
    report(path, "Expected an object");
    return;
  }
  for (const [name, { check, required }] of Object.entries(fields)) {
    if (value[name] !== undefined) {
      check(value[name], `${path}/${name}`, report);
    } else if (required) {
      report(`${path}/${name}`, `${name} is required`);
    }
  }
  for (const name of Object.keys(value)) {
    if (!Object.hasOwn(fields, name)) {
      report(`${path}/${name}`, `Unsupported property '${name}'`);
    }
  }
}

function checkComponent(value: unknown, path: string, ids: Set<string>, report: Report): void {
  if (!isRecord(value)) {
    report(path, "Component must be an object");
    return;
  }
  checkIdentifier(value.id, `${path}/id`, report);
  if (typeof value.id === "string") {
    if (ids.has(value.id)) {
      report(`${path}/id`, `Duplicate component id '${value.id}'`);
    }
    ids.add(value.id);
  }
  const type = value.component;
  const spec = typeof type === "string" ? getComponentSpec(type) : undefined;
  if (spec === undefined) {
    report(`${path}/component`, `Unsupported component type '${String(type)}'`);
    return;
  }
  const fields: Fields = Object.fromEntries(
    Object.entries(spec.props).map(([name, prop]) => [
      name,
      {
        check: (entry, entryPath) => checkProp(prop, entry, entryPath, report),
        ...(prop.required ? { required: true as const } : {}),
      },
    ]),
  );
  const { id: _id, component: _component, ...props } = value;
  checkFields(props, path, fields, report);
}

function checkProp(prop: PropSpec, value: unknown, path: string, report: Report): void {
  switch (prop.kind) {
    case "dynamicString":
      checkDynamicString(value, path, report);
      return;
    case "inputBinding":
    case "listBinding":
      checkBinding(value, path, report);
      return;
    case "componentId":
      checkIdentifier(value, path, report);
      return;
    case "childList":
      checkChildList(value, path, report);
      return;
    case "options":
      checkOptions(value, path, report);
      return;
    case "columns":
      checkColumns(value, path, report);
      return;
    case "action":
      checkAction(value, path, report);
      return;
    case "integer":
      if (
        !Number.isInteger(value) ||
        (value as number) < (prop.minimum ?? 0) ||
        (value as number) > (prop.maximum ?? Infinity)
      ) {
        report(path, `Expected an integer from ${prop.minimum} to ${prop.maximum}`);
      }
      return;
    case "boolean":
      if (typeof value !== "boolean") {
        report(path, "Expected true or false");
      }
      return;
    case "enum":
      if (!prop.values?.includes(value as string)) {
        report(path, `Expected one of: ${prop.values?.join(", ")}`);
      }
      return;
  }
}

const checkIdentifier: Check = (value, path, report) => {
  if (!isIdentifier(value)) {
    report(path, "Expected an id made of letters, digits, and underscores");
  }
};

const checkBinding: Check = (value, path, report) => {
  if (!isBinding(value) || value["@path"].length === 0) {
    report(path, 'Expected a data binding such as {"@path": "/form/reason"}');
  }
};

const checkDynamicString: Check = (value, path, report) => {
  if (typeof value === "string" || isBinding(value) || isIndexCall(value)) {
    return;
  }
  if (
    !isRecord(value) ||
    value["@call"] !== "formatString" ||
    !isRecord(value.args) ||
    typeof value.args.value !== "string"
  ) {
    report(path, "Expected a string, {@path}, or a formatString call with args.value");
    return;
  }
  try {
    parseFormatString(value.args.value);
  } catch (error) {
    report(`${path}/args/value`, readMessage(error));
  }
};

function isIndexCall(value: unknown): boolean {
  return (
    isRecord(value) &&
    value["@call"] === "@index" &&
    (value.args === undefined || (isRecord(value.args) && Number.isInteger(value.args.offset)))
  );
}

const checkChildList: Check = (value, path, report) => {
  if (Array.isArray(value)) {
    for (const [index, id] of value.entries()) {
      checkIdentifier(id, `${path}/${index}`, report);
    }
    return;
  }
  checkFields(
    value,
    path,
    {
      componentId: { check: checkIdentifier, required: true },
      path: { check: checkString, required: true },
    },
    report,
  );
};

const checkOptions: Check = (value, path, report) => {
  if (!Array.isArray(value)) {
    checkBinding(value, path, report);
    return;
  }
  if (value.length === 0) {
    report(path, "Expected at least one option");
  }
  for (const [index, option] of value.entries()) {
    checkFields(
      option,
      `${path}/${index}`,
      {
        label: { check: checkDynamicString, required: true },
        value: { check: checkString, required: true },
      },
      report,
    );
  }
};

const checkColumnType: Check = (value, path, report) => {
  if (!(TABLE_COLUMN_TYPES as readonly unknown[]).includes(value)) {
    report(path, `Expected one of: ${TABLE_COLUMN_TYPES.join(", ")}`);
  }
};

const checkColumns: Check = (value, path, report) => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_TABLE_COLUMNS) {
    report(path, `Expected 1 to ${MAX_TABLE_COLUMNS} columns`);
    return;
  }
  const names = new Set<unknown>();
  for (const [index, column] of value.entries()) {
    checkFields(
      column,
      `${path}/${index}`,
      {
        name: { check: checkIdentifier, required: true },
        label: { check: checkDynamicString, required: true },
        type: { check: checkColumnType },
      },
      report,
    );
    if (isRecord(column)) {
      if (names.has(column.name)) {
        report(`${path}/${index}/name`, `Duplicate column '${String(column.name)}'`);
      }
      names.add(column.name);
    }
  }
};

const checkAction: Check = (value, path, report) => {
  if (!isRecord(value) || Object.keys(value).length !== 1) {
    report(path, "Expected exactly one of: event, functionCall");
    return;
  }
  if (value.functionCall !== undefined) {
    checkOpenUrl(value.functionCall, `${path}/functionCall`, report);
    return;
  }
  checkFields(
    value.event,
    `${path}/event`,
    {
      name: { check: checkString, required: true },
      userMessage: { check: checkDynamicString },
      context: { check: checkActionContext },
    },
    report,
  );
};

const checkOpenUrl: Check = (value, path, report) => {
  if (!isRecord(value) || value["@call"] !== "openUrl") {
    report(path, "Only the openUrl function can be used as an action");
    return;
  }
  checkFields(
    value.args,
    `${path}/args`,
    { url: { check: checkDynamicString, required: true } },
    report,
  );
};

const checkActionContext: Check = (value, path, report) => {
  if (!isRecord(value)) {
    report(path, "context must be an object");
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (isUnsafeKey(key)) {
      report(`${path}/${key}`, `Context key '${key}' is not allowed`);
    } else if (isRecord(entry) && ("@path" in entry || "@call" in entry)) {
      checkDynamicString(entry, `${path}/${key}`, report);
    } else {
      checkLiteral(entry, `${path}/${key}`, report);
    }
  }
};

/** Reports every missing component at once. Rendering would stop at the first one. */
function checkReferences(surface: SurfaceState, report: Report): boolean {
  let ok = true;
  const require = (id: unknown, path: string) => {
    if (typeof id === "string" && !surface.components.has(id)) {
      report(path, `Unknown component '${id}'`);
      ok = false;
    }
  };
  const base = `/surfaces/${surface.surfaceId}/components`;
  require("root", base);
  for (const component of surface.components.values()) {
    for (const [property, id] of readReferences(component)) {
      require(id, `${base}/${component.id}/${property}`);
    }
  }
  return ok;
}

function readReferences(component: A2uiComponent): [string, unknown][] {
  const { children, child, submit } = component;
  const childIds = Array.isArray(children)
    ? children
    : isRecord(children)
      ? [children.componentId]
      : [];
  return [
    ...childIds.map((id): [string, unknown] => ["children", id]),
    ["child", child],
    ["submit", submit],
  ];
}

function readSurfaceId(message: A2uiMessage): string {
  const { version: _version, ...body } = message;
  return (Object.values(body)[0] as { surfaceId: string }).surfaceId;
}

function readMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
