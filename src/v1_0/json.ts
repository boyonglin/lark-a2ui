import { MAX_DATA_DEPTH } from "./limits.js";

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Keys that could reach or replace an object's prototype. */
export function isUnsafeKey(key: string): boolean {
  return UNSAFE_KEYS.has(key);
}

/** Reads own properties only. Unknown, inherited, and unsafe paths resolve to `undefined`. */
export function getJsonPointer(root: unknown, pointer: string): unknown {
  if (pointer === "" || pointer === "/") {
    return root;
  }
  if (!pointer.startsWith("/")) {
    return undefined;
  }

  let current: unknown = root;
  for (const part of parsePointer(pointer)) {
    if (isUnsafeKey(part)) {
      return undefined;
    }
    current = readOwn(current, part);
    if (current === undefined) {
      return undefined;
    }
  }
  return current;
}

/** Returns an updated copy of `root`; the input is never mutated. */
export function setJsonPointer(root: unknown, pointer: string, value: unknown): unknown {
  if (pointer === "" || pointer === "/") {
    return value;
  }
  if (!pointer.startsWith("/")) {
    throw new Error(`Invalid JSON pointer: ${pointer}`);
  }

  const parts = parsePointer(pointer);
  const unsafe = parts.find(isUnsafeKey);
  if (unsafe !== undefined) {
    throw new Error(`Unsafe JSON pointer segment '${unsafe}' in '${pointer}'`);
  }
  if (parts.length > MAX_DATA_DEPTH) {
    throw new Error(`JSON pointer must not be deeper than ${MAX_DATA_DEPTH} segments`);
  }

  const base = cloneContainer(root, parts[0]);
  let current = base;
  for (const [index, part] of parts.entries()) {
    const next =
      index === parts.length - 1 ? value : cloneContainer(readOwn(current, part), parts[index + 1]);
    if (Array.isArray(current)) {
      const arrayIndex = parseArrayIndex(part);
      if (arrayIndex == null || arrayIndex > current.length) {
        throw new Error(`Invalid array index '${part}' in JSON pointer '${pointer}'`);
      }
      current[arrayIndex] = next;
    } else {
      current[part] = next;
    }
    current = next as Container;
  }
  return base;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

type Container = Record<string, unknown> | unknown[];

function parsePointer(pointer: string): string[] {
  return pointer
    .slice(1)
    .split("/")
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function parseArrayIndex(part: string): number | null {
  return /^(?:0|[1-9]\d*)$/.test(part) ? Number(part) : null;
}

function readOwn(container: unknown, part: string): unknown {
  if (Array.isArray(container)) {
    const index = parseArrayIndex(part);
    return index == null ? undefined : container[index];
  }
  return isRecord(container) && Object.hasOwn(container, part) ? container[part] : undefined;
}

/** Copies a container, or creates one: an array only when it would start at index 0. */
function cloneContainer(value: unknown, firstKey: string | undefined): Container {
  if (Array.isArray(value)) {
    return [...value];
  }
  if (isRecord(value)) {
    return { ...value };
  }
  return firstKey === "0" ? [] : {};
}
