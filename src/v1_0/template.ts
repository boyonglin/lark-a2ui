import { isInputComponent, LARK_CARD_CATALOG_ID } from "./catalog.js";
import { ROOT_SCOPE, readPaths, resolvePath } from "./expression.js";
import { getJsonPointer, isRecord } from "./json.js";
import { MAX_DATA_DEPTH, resolveLimits } from "./limits.js";
import { SurfaceStore } from "./surface.js";
import { expandSurface, walkInstances } from "./tree.js";
import type { A2uiComponent, CreateSurfaceMessage } from "./types.js";
import { PROTOCOL_VERSION } from "./types.js";
import type { ValidationIssue, ValidationOptions, ValidationResult } from "./validate.js";
import {
  checkComponents,
  checkData,
  formatValidationIssues,
  isIdentifier,
  validateA2uiMessages,
} from "./validate.js";

const PARAMETER_TYPES = ["string", "number", "boolean", "array", "object"] as const;

export interface ParameterSpec {
  type: (typeof PARAMETER_TYPES)[number];
  description?: string;
  /** Parameters are required unless this is `false`. */
  required?: boolean;
  /** Item shape. Required for arrays. */
  items?: ParameterSpec;
  /** Field shapes. Required for objects. */
  properties?: Record<string, ParameterSpec>;
}

/** A card design saved once and filled with different data each time. */
export interface CardTemplate {
  name: string;
  /** Tells a person or a model when to use this template. */
  description: string;
  /** Becomes the top level of the data model: `/title` reads the `title` parameter. */
  parameters: Record<string, ParameterSpec>;
  components: A2uiComponent[];
  /** Example data. Validation renders the template with it. */
  sampleData: Record<string, unknown>;
}

const TEMPLATE_KEYS = ["name", "description", "parameters", "components", "sampleData"];
const TEXT_PROPERTIES = ["title", "subtitle", "text", "label", "placeholder"];
const PARAMETER_KEYS = ["type", "description", "required", "items", "properties"];

/** Checks a template before it is saved, including a trial render with its sample data. */
export function validateTemplate(
  input: unknown,
  options: ValidationOptions = {},
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const report = (path: string, message: string) => {
    issues.push({ path, message, severity: "error" });
  };
  const fail = () => ({ ok: false, issues, renderedSurfaceIds: [] });

  if (!isRecord(input)) {
    report("", "Template must be an object");
    return fail();
  }
  for (const key of Object.keys(input).filter((entry) => !TEMPLATE_KEYS.includes(entry))) {
    report(`/${key}`, `Unsupported property '${key}'`);
  }
  if (!isIdentifier(input.name)) {
    report("/name", "Expected a name made of letters, digits, and underscores");
  }
  if (typeof input.description !== "string" || input.description.trim().length === 0) {
    report("/description", "Describe when to use this template");
  }
  checkParameters(input.parameters, "/parameters", report);
  checkComponents(input.components, "/components", report);
  if (!isRecord(input.sampleData)) {
    report("/sampleData", "sampleData must be an object");
  }
  if (issues.length > 0) {
    return fail();
  }

  const template = input as unknown as CardTemplate;
  issues.push(...checkTemplateData(template, template.sampleData, "/sampleData"));
  checkPaths(template, report);
  if (issues.length > 0) {
    return fail();
  }
  const message = createMessage(template, "preview", template.sampleData);
  const result = validateA2uiMessages([message], options);
  // Sample data must fill every binding, so an unresolved one is a wrong path.
  issues.push(...result.issues.map((issue) => ({ ...issue, severity: "error" as const })));
  if (issues.length > 0) {
    return fail();
  }
  checkAllRendered(message, options, report);
  checkWithoutOptionalData(template, options, report);
  return issues.length > 0 ? fail() : result;
}

/**
 * Fills a validated template with data. Throws when the data does not match the
 * declared parameters or the resulting card cannot be rendered.
 */
export function instantiateTemplate(
  template: CardTemplate,
  input: { surfaceId: string; data: Record<string, unknown> },
  options: ValidationOptions = {},
): CreateSurfaceMessage {
  const message = createMessage(template, input.surfaceId, input.data);
  const issues = checkTemplateData(template, input.data, "/data");
  if (issues.length === 0) {
    issues.push(
      ...validateA2uiMessages([message], options).issues.filter(
        (issue) => issue.severity === "error",
      ),
    );
  }
  if (issues.length > 0) {
    throw new Error(`Cannot fill template '${template.name}':\n${formatValidationIssues(issues)}`);
  }
  return message;
}

/** Optional data may be missing in use, so the card must also render without it. */
function checkWithoutOptionalData(
  template: CardTemplate,
  options: ValidationOptions,
  report: (path: string, message: string) => void,
): void {
  const spec: ParameterSpec = { type: "object", properties: template.parameters };
  const data = omitOptional(spec, template.sampleData) as Record<string, unknown>;
  const { issues } = validateA2uiMessages([createMessage(template, "preview", data)], options);
  for (const { path, message, severity } of issues) {
    if (severity === "error") {
      report(path, `Without optional parameters: ${message}`);
    }
  }
}

function omitOptional(spec: ParameterSpec, value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => omitOptional(spec.items as ParameterSpec, item));
  }
  if (!isRecord(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(spec.properties ?? {})
      .filter(([, property]) => property.required !== false)
      .map(([name, property]) => [name, omitOptional(property, value[name])]),
  );
}

/** Finds lists shown as text, components nothing refers to, and list items that empty sample data left untested. */
function checkAllRendered(
  message: CreateSurfaceMessage,
  options: ValidationOptions,
  report: (path: string, message: string) => void,
): void {
  const { surfaceId, components = [] } = message.createSurface;
  const store = new SurfaceStore();
  store.applyMessages(message);
  const rendered = new Set<unknown>();
  const unreadable = new Set<string>();
  const root = expandSurface(store.getSurface(surfaceId), resolveLimits(options.limits));
  for (const { component, scope } of walkInstances(root)) {
    rendered.add(component.id).add(component.child);
    const { dataModel } = message.createSurface;
    for (const property of TEXT_PROPERTIES) {
      for (const path of readPaths(component[property])) {
        if (typeof (getJsonPointer(dataModel, resolvePath(path, scope)) ?? "") === "object") {
          unreadable.add(`Component '${component.id}' shows '${path}' as text, but it is not text`);
        }
      }
    }
    if (component.component === "Table") {
      const { "@path": path } = component.rows as { "@path": string };
      const rows = getJsonPointer(dataModel, resolvePath(path, scope));
      if (Array.isArray(rows) && rows.length === 0) {
        report("/sampleData", `Table '${component.id}' needs at least one sample row`);
      }
    }
  }
  for (const text of unreadable) {
    report("/components", text);
  }
  for (const [index, { id }] of components.entries()) {
    if (!rendered.has(id)) {
      report(`/components/${index}`, `Component '${id}' is not shown with the sample data`);
    }
  }
}

function createMessage(
  template: CardTemplate,
  surfaceId: string,
  data: Record<string, unknown>,
): CreateSurfaceMessage {
  return {
    version: PROTOCOL_VERSION,
    createSurface: {
      surfaceId,
      catalogId: LARK_CARD_CATALOG_ID,
      components: template.components,
      dataModel: data,
    },
  };
}

function checkParameters(
  value: unknown,
  path: string,
  report: (path: string, message: string) => void,
  depth = 0,
): void {
  if (!isRecord(value)) {
    report(path, "Expected an object that maps each name to its type");
    return;
  }
  for (const [name, spec] of Object.entries(value)) {
    if (!isIdentifier(name)) {
      report(`${path}/${name}`, "Expected a name made of letters, digits, and underscores");
    }
    checkParameter(spec, `${path}/${name}`, report, depth);
  }
}

function checkParameter(
  spec: unknown,
  path: string,
  report: (path: string, message: string) => void,
  depth = 0,
): void {
  if (!isRecord(spec)) {
    report(path, "Parameter must be an object with a type");
    return;
  }
  if (depth > MAX_DATA_DEPTH) {
    report(path, `Parameters must not nest deeper than ${MAX_DATA_DEPTH} levels`);
    return;
  }
  for (const key of Object.keys(spec).filter((entry) => !PARAMETER_KEYS.includes(entry))) {
    report(`${path}/${key}`, `Unsupported property '${key}'`);
  }
  if (!(PARAMETER_TYPES as readonly unknown[]).includes(spec.type)) {
    report(`${path}/type`, `Expected one of: ${PARAMETER_TYPES.join(", ")}`);
  }
  if (spec.required !== undefined && typeof spec.required !== "boolean") {
    report(`${path}/required`, "Expected true or false");
  }
  if (spec.type === "array") {
    checkParameter(spec.items, `${path}/items`, report, depth + 1);
  }
  if (spec.type === "object") {
    checkParameters(spec.properties, `${path}/properties`, report, depth + 1);
  }
}

function checkTemplateData(
  template: CardTemplate,
  data: Record<string, unknown>,
  path: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const report = (issuePath: string, message: string) => {
    issues.push({ path: issuePath, message, severity: "error" });
  };
  checkData(data, path, report);
  if (issues.length === 0) {
    checkValue({ type: "object", properties: template.parameters }, data, path, report);
  }
  return issues;
}

function checkValue(
  spec: ParameterSpec,
  value: unknown,
  path: string,
  report: (path: string, message: string) => void,
): void {
  const actual = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  if (actual !== spec.type) {
    report(path, `Expected ${spec.type}, got ${actual}`);
    return;
  }
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      checkValue(spec.items as ParameterSpec, item, `${path}/${index}`, report);
    }
  } else if (isRecord(value)) {
    const properties = spec.properties ?? {};
    for (const [name, property] of Object.entries(properties)) {
      if (Object.hasOwn(value, name)) {
        checkValue(property, value[name], `${path}/${name}`, report);
      } else if (property.required !== false) {
        report(`${path}/${name}`, `${name} is required`);
      }
    }
    for (const name of Object.keys(value)) {
      if (!Object.hasOwn(properties, name)) {
        report(`${path}/${name}`, `'${name}' is not a declared parameter`);
      }
    }
  }
}

/** Every absolute path must start at a parameter or at data written by an input. */
function checkPaths(template: CardTemplate, report: (path: string, message: string) => void): void {
  const known = new Set(Object.keys(template.parameters));
  for (const component of template.components) {
    if (isInputComponent(component.component)) {
      known.add(readRoot((component.value as { "@path": string })["@path"]));
    }
  }
  const visit = (value: unknown, path: string): void => {
    for (const pointer of readPaths(value)) {
      checkPointer(pointer, path);
    }
    if (typeof value === "object" && value !== null) {
      for (const [key, entry] of Object.entries(value)) {
        visit(entry, `${path}/${key}`);
      }
    }
  };
  const checkPointer = (pointer: string, path: string) => {
    if (pointer.startsWith("/") && !known.has(readRoot(pointer))) {
      report(path, `'${pointer}' does not start with a declared parameter`);
    }
  };
  for (const [index, component] of template.components.entries()) {
    visit(component, `/components/${index}`);
    if (isRecord(component.children)) {
      checkPointer(String(component.children.path), `/components/${index}/children/path`);
    }
  }
}

function readRoot(pointer: string): string {
  return resolvePath(pointer, ROOT_SCOPE).split("/")[1] ?? "";
}
