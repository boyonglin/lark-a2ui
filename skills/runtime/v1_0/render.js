import { isInputComponent, TONES } from "./catalog.js";
import { readPaths, resolvePath, resolveText, resolveValue } from "./expression.js";
import { readOptions, readPeople, readPickerMode } from "./form-values.js";
import { getJsonPointer, isRecord } from "./json.js";
import { assertWithinLimit, resolveLimits } from "./limits.js";
import { expandSurface, readComponent, walkInstances } from "./tree.js";
import { CALLBACK_ENVELOPE_VERSION } from "./types.js";
const HEADER_TEMPLATES = {
    neutral: "default",
    info: "blue",
    success: "green",
    warning: "orange",
    danger: "red",
};
/** Lark color names, because Lark adapts them to dark mode. */
const BOX_BACKGROUNDS = {
    neutral: "grey-50",
    info: "blue-50",
    success: "green-50",
    warning: "orange-50",
    danger: "red-50",
};
/** Names from Lark's tag palette. */
const TAG_COLORS = new Map([
    ["neutral", "neutral"],
    ["info", "blue"],
    ["success", "green"],
    ["warning", "orange"],
    ["danger", "red"],
]);
/** Lark shows at most 10 table rows per page and 5 tables per card. */
const TABLE_PAGE_SIZE = 10;
const MAX_TABLES = 5;
/** Lark limits placeholder text to 100 characters. */
const MAX_PLACEHOLDER_LENGTH = 100;
export function renderSurface(surface, options = {}) {
    const limits = resolveLimits(options.limits);
    const root = expandSurface(surface, limits);
    const context = {
        surface,
        limits,
        callbackBindings: [],
        warnings: [],
    };
    const isCard = root.component.component === "Card";
    const header = isCard ? renderHeader(context, root) : null;
    const elements = isCard ? renderChildren(context, root) : renderInstance(context, root);
    const summary = header?.title.content ?? findFirstText(context, root);
    const card = {
        schema: "2.0",
        config: {
            update_multi: true,
            summary: { content: summary.slice(0, 120) },
        },
        ...(header == null ? {} : { header }),
        body: { elements },
    };
    assertCardWithinLimits(card, limits);
    return {
        surfaceId: surface.surfaceId,
        card,
        callbackBindings: context.callbackBindings,
        warnings: context.warnings,
    };
}
function renderInstance(context, instance) {
    const { component } = instance;
    switch (component.component) {
        case "Text":
            return [
                { tag: "markdown", content: toMarkdown(readText(context, instance, component.text)) },
            ];
        case "Divider":
            return [{ tag: "hr" }];
        case "Table":
            return [renderTable(context, instance)];
        case "Column":
            return component.gap === undefined
                ? renderChildren(context, instance)
                : renderContainer(context, instance, { vertical_spacing: `${component.gap}px` });
        case "Box":
            return renderContainer(context, instance, {
                vertical_spacing: "0px",
                padding: `${component.padding ?? 0}px`,
                ...(typeof component.tone === "string"
                    ? { background_style: BOX_BACKGROUNDS[component.tone] }
                    : {}),
            });
        case "Row":
            return renderRow(context, instance);
        case "Button":
            return [renderButton(context, instance)];
        case "Form":
            return [renderForm(context, instance)];
        case "TextField":
            return [renderTextField(context, instance)];
        case "ChoicePicker":
            return [renderLabel(context, instance), renderChoicePicker(context, instance)];
        case "PersonPicker":
            return [renderLabel(context, instance), renderPersonPicker(context, instance)];
        case "DateTimeInput":
            return [renderLabel(context, instance), renderDateTimeInput(context, instance)];
        default:
            throw new Error(`Unsupported component type '${component.component}'`);
    }
}
function renderChildren(context, instance) {
    const { children, id } = instance.component;
    if (isRecord(children)) {
        const path = resolvePath(children.path, instance.scope);
        if (getJsonPointer(context.surface.dataModel, path) === undefined) {
            context.warnings.push({
                code: "UNRESOLVED_BINDING",
                componentId: id,
                message: `No list at '${children.path}'`,
            });
        }
    }
    return instance.children.flatMap((child) => renderInstance(context, child));
}
function renderHeader(context, card) {
    const { title, subtitle, tone } = card.component;
    return {
        title: plainText(readText(context, card, title)),
        ...(subtitle === undefined ? {} : { subtitle: plainText(readText(context, card, subtitle)) }),
        template: HEADER_TEMPLATES[typeof tone === "string" ? tone : "neutral"],
    };
}
function renderContainer(context, instance, column) {
    if (containsTopLevelElement(instance)) {
        return renderChildren(context, instance);
    }
    return [
        {
            tag: "column_set",
            flex_mode: "none",
            columns: [
                {
                    tag: "column",
                    width: "weighted",
                    weight: 1,
                    vertical_align: "top",
                    ...column,
                    elements: renderChildren(context, instance),
                },
            ],
        },
    ];
}
function renderRow(context, instance) {
    if (containsTopLevelElement(instance)) {
        return renderChildren(context, instance);
    }
    const { justify, gap } = instance.component;
    return [
        {
            tag: "column_set",
            flex_mode: "none",
            horizontal_align: justify === "end" ? "right" : justify === "center" ? "center" : "left",
            ...(gap === undefined ? {} : { horizontal_spacing: `${gap}px` }),
            columns: instance.children.map((child) => ({
                tag: "column",
                width: "weighted",
                weight: 1,
                elements: renderInstance(context, child),
            })),
        },
    ];
}
/** Lark only accepts forms and tables at the top level, so their containers are dropped. */
function containsTopLevelElement(instance) {
    for (const { component } of walkInstances(instance)) {
        if (component.component === "Form" || component.component === "Table") {
            return true;
        }
    }
    return false;
}
function renderTable(context, table) {
    const { id } = table.component;
    const columns = table.component.columns;
    const path = table.component.rows["@path"];
    const rows = getJsonPointer(context.surface.dataModel, resolvePath(path, table.scope));
    if (rows === undefined) {
        context.warnings.push({
            code: "UNRESOLVED_BINDING",
            componentId: id,
            message: `No list at '${path}'`,
        });
    }
    // Deleting a list item from the data model leaves null in its place.
    const items = Array.isArray(rows) ? rows.filter((row) => row !== null) : (rows ?? []);
    if (!Array.isArray(items) || !items.every(isRecord)) {
        throw new Error(`Table '${id}' rows must be a list of objects`);
    }
    for (const { name } of columns) {
        if (items.length > 0 && !items.some((row) => Object.hasOwn(row, name))) {
            context.warnings.push({
                code: "UNRESOLVED_BINDING",
                componentId: id,
                message: `No row at '${path}' has '${name}'`,
            });
        }
    }
    return {
        tag: "table",
        page_size: TABLE_PAGE_SIZE,
        row_height: "auto",
        row_max_height: "999px",
        header_style: { background_style: "grey", bold: true },
        columns: columns.map(({ name, label, type }) => ({
            name,
            display_name: readText(context, table, label),
            data_type: type === "tag" ? "options" : (type ?? "text"),
            ...(type === "number" ? { format: { separator: true } } : {}),
        })),
        rows: items.map((row) => Object.fromEntries(columns.flatMap((column) => {
            const value = Object.hasOwn(row, column.name) ? row[column.name] : undefined;
            return value == null || value === ""
                ? []
                : [[column.name, renderCell(context, id, column, value)]];
        }))),
    };
}
function renderCell(context, tableId, { name, type }, value) {
    if (type === "number") {
        if (typeof value !== "number" || !Number.isFinite(value)) {
            throw new Error(`Table '${tableId}' column '${name}' needs numbers`);
        }
        return value;
    }
    const { text, tone } = type === "tag" && isRecord(value) ? value : { text: value, tone: undefined };
    if (typeof text === "object" || text === undefined) {
        throw new Error(`Table '${tableId}' column '${name}' needs text`);
    }
    const content = String(text);
    assertWithinLimit(context.limits, "maxTextLength", content.length, "Text value is too long");
    if (type !== "tag") {
        return content;
    }
    const color = TAG_COLORS.get(tone ?? "neutral");
    if (color === undefined) {
        throw new Error(`Table '${tableId}' column '${name}' tone must be one of: ${TONES.join(", ")}`);
    }
    return [{ text: content, color }];
}
function renderForm(context, form) {
    const submit = form.submit;
    if (!isRecord(submit.component.action) || !isRecord(submit.component.action.event)) {
        throw new Error(`Form.submit '${submit.id}' must use an event action`);
    }
    assertSeparateInputPaths(form);
    return {
        tag: "form",
        name: form.id,
        elements: [
            ...renderChildren(context, form),
            { ...renderButton(context, submit, form), form_action_type: "submit" },
        ],
    };
}
function renderButton(context, button, form) {
    const { child, variant, action } = button.component;
    const label = readComponent(context.surface, child);
    if (label.component !== "Text") {
        throw new Error(`Button.child '${label.id}' must be a Text component`);
    }
    return {
        tag: "button",
        name: button.id,
        text: plainText(readText(context, button, label.text)),
        type: typeof variant === "string" ? variant : "default",
        behaviors: [renderBehavior(context, button, action, form)],
    };
}
function renderBehavior(context, button, action, form) {
    if (isRecord(action) && isRecord(action.event)) {
        checkEventData(context, button, action.event, form);
        const envelope = {
            __a2ui_lark: CALLBACK_ENVELOPE_VERSION,
            surfaceId: context.surface.surfaceId,
            instanceId: button.id,
            actionName: action.event.name,
        };
        context.callbackBindings.push(envelope);
        return { type: "callback", value: envelope };
    }
    const { args } = action.functionCall;
    const url = readText(context, button, args.url);
    if (!URL.canParse(url) || new URL(url).protocol !== "https:") {
        throw new Error(`Button '${button.id}' must open an https link`);
    }
    return { type: "open_url", default_url: url };
}
/**
 * Event data is resolved on click, so mistakes in it would otherwise go
 * unnoticed until a user's answer is lost.
 */
function checkEventData(context, button, event, form) {
    const { dataModel } = context.surface;
    const values = [
        ...Object.values(isRecord(event.context) ? event.context : {}),
        event.userMessage,
    ];
    const sentPaths = values.flatMap((value) => {
        resolveValue(value, dataModel, button.scope);
        return readPaths(value).map((path) => resolvePath(path, button.scope));
    });
    const inputs = form === undefined ? [] : [...walkInstances(form)].filter(isInput);
    const inputPaths = inputs.map(readInputPath);
    for (const path of sentPaths) {
        const isAnswer = inputPaths.some((inputPath) => containsPath(path, inputPath));
        if (!isAnswer && getJsonPointer(dataModel, path) === undefined) {
            context.warnings.push({
                code: "UNRESOLVED_BINDING",
                componentId: button.component.id,
                message: `No data or input of this button's form at '${path}'`,
            });
        }
    }
    for (const [index, inputPath] of inputPaths.entries()) {
        if (!sentPaths.some((path) => containsPath(path, inputPath))) {
            context.warnings.push({
                code: "UNSENT_INPUT",
                componentId: button.component.id,
                message: `The answer to '${inputs[index]?.component.id}' is missing from the event context`,
            });
        }
    }
}
/** Inputs that share a path would overwrite each other's answers. */
function assertSeparateInputPaths(form) {
    const inputs = [...walkInstances(form)].filter(isInput);
    for (const [index, input] of inputs.entries()) {
        const path = readInputPath(input);
        if (path === "") {
            throw new Error(`Input '${input.id}' cannot replace the whole data model`);
        }
        for (const other of inputs.slice(0, index)) {
            const otherPath = readInputPath(other);
            if (containsPath(path, otherPath) || containsPath(otherPath, path)) {
                throw new Error(`Inputs '${other.id}' and '${input.id}' store answers at the same path`);
            }
        }
    }
}
function isInput({ component }) {
    return isInputComponent(component.component);
}
function readInputPath({ component, scope }) {
    return resolvePath(component.value["@path"], scope);
}
function containsPath(path, target) {
    return target === path || target.startsWith(`${path}/`);
}
function renderTextField(context, field) {
    const { label, placeholder, variant, maxLength, required } = field.component;
    const value = readInitialValue(context, field);
    return {
        tag: "input",
        name: field.id,
        label: plainText(readText(context, field, label)),
        ...(placeholder === undefined
            ? {}
            : { placeholder: placeholderText(readText(context, field, placeholder)) }),
        // Lark rejects "number" and "email" input types, so those are checked on submit.
        input_type: variant === "longText" ? "multiline_text" : variant === "obscured" ? "password" : "text",
        ...(value == null || value === "" ? {} : { default_value: String(value) }),
        ...(maxLength === undefined ? {} : { max_length: maxLength }),
        required: required === true,
    };
}
/** Lark selects and pickers have no label of their own. */
function renderLabel(context, input) {
    const label = toMarkdown(readText(context, input, input.component.label));
    const marker = input.component.required === true ? "<font color='red'>*</font>" : "";
    return { tag: "markdown", content: `${label}${marker}` };
}
function renderChoicePicker(context, picker) {
    const { label, variant, required } = picker.component;
    const options = readOptions(picker.component, context.surface.dataModel, picker.scope);
    assertWithinLimit(context.limits, "maxOptions", options.length, `ChoicePicker '${picker.id}' has too many options`);
    const value = readInitialValue(context, picker);
    const selected = Array.isArray(value) ? value : [value];
    const base = {
        name: picker.id,
        placeholder: placeholderText(readText(context, picker, label)),
        options: options.map((option) => ({ text: plainText(option.label), value: option.value })),
        required: required === true,
        width: "fill",
    };
    if (variant === "multipleSelection") {
        const values = options
            .map((option) => option.value)
            .filter((entry) => selected.includes(entry));
        return {
            tag: "multi_select_static",
            ...base,
            ...(values.length === 0 ? {} : { selected_values: values }),
        };
    }
    const index = options.findIndex((option) => option.value === selected[0]);
    return {
        tag: "select_static",
        ...base,
        // Lark counts from 1; 0 means no selection.
        ...(index < 0 ? {} : { initial_index: index + 1 }),
    };
}
function renderPersonPicker(context, picker) {
    const { label, variant, required } = picker.component;
    const people = readPeople(picker.component, context.surface.dataModel, picker.scope);
    assertWithinLimit(context.limits, "maxOptions", people?.length ?? 0, `PersonPicker '${picker.id}' has too many people`);
    const value = readInitialValue(context, picker);
    const selected = (Array.isArray(value) ? value : [value]).filter((id) => typeof id === "string" && id !== "" && (people === undefined || people.includes(id)));
    const isMultiple = variant === "multipleSelection";
    // Lark rejects the whole card when selected_values has no matching options.
    const isRejected = isMultiple && people === undefined && selected.length > 0;
    if (isRejected) {
        context.warnings.push({
            code: "SELECTION_NOT_SHOWN",
            componentId: picker.component.id,
            message: "Lark can only preselect several people when 'people' lists who can be chosen",
        });
    }
    return {
        tag: isMultiple ? "multi_select_person" : "select_person",
        name: picker.id,
        placeholder: placeholderText(readText(context, picker, label)),
        ...(people === undefined ? {} : { options: people.map((id) => ({ value: id })) }),
        ...(selected.length === 0 || isRejected
            ? {}
            : isMultiple
                ? { selected_values: selected }
                : { initial_option: selected[0] }),
        required: required === true,
        width: "fill",
    };
}
function renderDateTimeInput(context, input) {
    const value = String(readInitialValue(context, input) ?? "");
    const date = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0];
    const time = /(?:^|[ T])(\d{2}:\d{2})/.exec(value)?.[1];
    if (time !== undefined && /(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) {
        context.warnings.push({
            code: "TIME_OFFSET_IGNORED",
            componentId: input.component.id,
            message: "Lark shows initial times without their UTC offset; use the reader's local time",
        });
    }
    const base = {
        name: input.id,
        placeholder: placeholderText(readText(context, input, input.component.label)),
        required: input.component.required === true,
        width: "fill",
    };
    switch (readPickerMode(input.component)) {
        case "date":
            return { tag: "date_picker", ...base, ...(date === undefined ? {} : { initial_date: date }) };
        case "time":
            return { tag: "picker_time", ...base, ...(time === undefined ? {} : { initial_time: time }) };
        case "datetime":
            return {
                tag: "picker_datetime",
                ...base,
                ...(date === undefined || time === undefined
                    ? {}
                    : { initial_datetime: `${date} ${time}` }),
            };
    }
}
/** Resolves display text and reports bindings that found nothing. */
function readText(context, instance, value) {
    const { dataModel } = context.surface;
    for (const path of readPaths(value)) {
        if (getJsonPointer(dataModel, resolvePath(path, instance.scope)) === undefined) {
            context.warnings.push({
                code: "UNRESOLVED_BINDING",
                componentId: instance.component.id,
                message: `No data at '${path}'`,
            });
        }
    }
    const text = resolveText(value, dataModel, instance.scope);
    assertWithinLimit(context.limits, "maxTextLength", text.length, "Text value is too long");
    return text;
}
/** An input path that does not exist yet is normal: the user has not filled it in. */
function readInitialValue(context, input) {
    return getJsonPointer(context.surface.dataModel, readInputPath(input));
}
function findFirstText(context, root) {
    for (const { component, scope } of walkInstances(root)) {
        if (component.component === "Text") {
            return resolveText(component.text, context.surface.dataModel, scope);
        }
    }
    return "A2UI card";
}
function plainText(content) {
    return { tag: "plain_text", content };
}
function placeholderText(content) {
    return plainText([...content].slice(0, MAX_PLACEHOLDER_LENGTH).join(""));
}
/**
 * Lark Markdown runs tags such as `<at id=all>`, which would notify everyone in
 * the chat, and drops single line breaks inside list items. Link targets other
 * than https are shown as text.
 */
function toMarkdown(text) {
    return text
        .replace(/</g, "&#60;")
        .replace(/\]\((?!\s*https:\/\/)/gi, "]&#40;")
        .replace(/\]:/g, "]&#58;")
        .replace(/(?<=\S)\n(?=\S)/g, "  \n");
}
function assertCardWithinLimits(card, limits) {
    let elementCount = 0;
    let tableCount = 0;
    const visit = (value, containerDepth) => {
        if (Array.isArray(value)) {
            for (const entry of value) {
                visit(entry, containerDepth);
            }
            return;
        }
        if (!isRecord(value)) {
            return;
        }
        let depth = containerDepth;
        if (typeof value.tag === "string") {
            elementCount += 1;
            tableCount += value.tag === "table" ? 1 : 0;
            if (value.tag === "column_set" || value.tag === "form") {
                depth += 1;
            }
        }
        assertWithinLimit(limits, "maxContainerDepth", depth, "Card containers are nested too deeply");
        for (const [key, entry] of Object.entries(value)) {
            // Table rows hold data, not elements, and may have a property named "tag".
            if (value.tag !== "table" || key !== "rows") {
                visit(entry, depth);
            }
        }
    };
    visit(card.body, 0);
    if (tableCount > MAX_TABLES) {
        throw new Error(`Card has ${tableCount} tables; Lark allows ${MAX_TABLES}`);
    }
    assertWithinLimit(limits, "maxCardElements", elementCount, `Card has ${elementCount} elements`);
    // Lark receives the card as a JSON string inside the request JSON, so measure it escaped.
    const bytes = new TextEncoder().encode(JSON.stringify(JSON.stringify(card))).length;
    assertWithinLimit(limits, "maxCardBytes", bytes, `Card is ${bytes} bytes as message content`);
}
