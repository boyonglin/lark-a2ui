import { getJsonPointer, isRecord, isUnsafeKey } from "./json.js";
export const ROOT_SCOPE = Object.freeze({ path: "" });
export function isBinding(value) {
    return isRecord(value) && typeof value["@path"] === "string" && Object.keys(value).length === 1;
}
/** Turns a relative or unnormalized path into an absolute JSON Pointer. `""` is the root. */
export function resolvePath(path, scope) {
    const absolute = path.startsWith("/")
        ? path
        : path === "" || path === "."
            ? scope.path
            : `${scope.path}/${path}`;
    return absolute.replace(/\/{2,}/g, "/").replace(/\/$/, "");
}
/** Resolves an A2UI dynamic value: a literal, a binding, or a function call. */
export function resolveValue(value, dataModel, scope) {
    if (isBinding(value)) {
        return getJsonPointer(dataModel, resolvePath(value["@path"], scope));
    }
    if (isRecord(value) && Object.hasOwn(value, "@call")) {
        return callFunction(value, dataModel, scope);
    }
    return unescapeLiteral(value);
}
export function resolveText(value, dataModel, scope) {
    return stringify(resolveValue(value, dataModel, scope));
}
/** Lists the paths a dynamic value reads, as written. */
export function readPaths(value) {
    if (isBinding(value)) {
        return [value["@path"]];
    }
    if (isRecord(value) && value["@call"] === "formatString") {
        return parseFormatString(readFormatArgument(value)).flatMap((part) => part.kind === "path" ? [part.path] : []);
    }
    return [];
}
export function parseFormatString(template) {
    const parts = [];
    let text = "";
    let position = 0;
    while (position < template.length) {
        if (template.startsWith("\\${", position)) {
            text += "${";
            position += 3;
        }
        else if (template.startsWith("${", position)) {
            const end = template.indexOf("}", position);
            if (end < 0) {
                throw new Error("formatString has an unclosed '${'");
            }
            if (text.length > 0) {
                parts.push({ kind: "text", text });
                text = "";
            }
            parts.push(parseExpression(template.slice(position + 2, end).trim()));
            position = end + 1;
        }
        else {
            text += template[position];
            position += 1;
        }
    }
    if (text.length > 0) {
        parts.push({ kind: "text", text });
    }
    return parts;
}
function parseExpression(expression) {
    const index = /^@index\(\s*(?:offset\s*:\s*(-?\d+)\s*)?\)$/.exec(expression);
    if (index != null) {
        return { kind: "index", offset: Number(index[1] ?? 0) };
    }
    if (expression.length === 0 || /[(){}$@\s]/.test(expression)) {
        throw new Error(`formatString cannot evaluate '\${${expression}}'; use a data path or @index(offset: 1)`);
    }
    return { kind: "path", path: expression };
}
function callFunction(call, dataModel, scope) {
    if (call["@call"] === "@index") {
        const offset = isRecord(call.args) ? call.args.offset : undefined;
        return readIndex(scope, typeof offset === "number" ? offset : 0);
    }
    if (call["@call"] === "formatString") {
        return parseFormatString(readFormatArgument(call))
            .map((part) => {
            if (part.kind === "text") {
                return part.text;
            }
            if (part.kind === "index") {
                return String(readIndex(scope, part.offset));
            }
            return stringify(getJsonPointer(dataModel, resolvePath(part.path, scope)));
        })
            .join("");
    }
    throw new Error(`Unsupported function '${String(call["@call"])}'`);
}
function readFormatArgument(call) {
    if (!isRecord(call.args) || typeof call.args.value !== "string") {
        throw new Error("formatString requires a string 'value' argument");
    }
    return call.args.value;
}
function readIndex(scope, offset) {
    if (scope.index === undefined) {
        throw new Error("@index is only available inside a repeated list item");
    }
    return scope.index + offset;
}
function stringify(value) {
    if (value == null) {
        return "";
    }
    // String() would call a data-supplied toString, so objects are serialized instead.
    return typeof value === "object" ? JSON.stringify(value) : String(value);
}
/** `@@name` is an escaped literal key. Any other `@` key is a reserved directive. */
function unescapeLiteral(value) {
    if (Array.isArray(value)) {
        return value.map(unescapeLiteral);
    }
    if (!isRecord(value)) {
        return value;
    }
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => {
        if (isUnsafeKey(key) || /^@(?!@)/.test(key)) {
            throw new Error(`Key '${key}' is not allowed in a literal value`);
        }
        return [key.startsWith("@@") ? key.slice(1) : key, unescapeLiteral(entry)];
    }));
}
