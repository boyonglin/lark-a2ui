import { isRecord, resolveString } from "./json.js";
import { assertWithinLimit, resolveLimits } from "./limits.js";
import { readComponentRef } from "./surface.js";
import { assertRenderableTree, collectReachable, isInputComponent, isMultiSelect } from "./tree.js";
import { CALLBACK_ENVELOPE_VERSION } from "./types.js";
export function renderSurface(surface, options = {}) {
    if (surface.root == null) {
        throw new Error(`Surface '${surface.surfaceId}' has not received beginRendering`);
    }
    const limits = resolveLimits(options.limits);
    assertRenderableTree(surface, surface.root, limits);
    const context = {
        surface,
        limits,
        callbackBindings: [],
        warnings: [],
        colorStyles: new Map(),
    };
    const elements = renderNodeAsElements(context, surface.root);
    const summary = readStringStyle(surface.styles.summary) ?? summarizeElements(elements);
    const colorStyles = buildColorStyleConfig(context.colorStyles);
    const card = {
        schema: "2.0",
        config: {
            update_multi: true,
            wide_screen_mode: false,
            summary: {
                content: summary,
            },
            ...(colorStyles == null
                ? {}
                : {
                    style: {
                        color: colorStyles,
                    },
                }),
        },
        body: {
            elements,
        },
    };
    assertCardWithinLimits(card, limits);
    return {
        surfaceId: surface.surfaceId,
        callbackBindings: context.callbackBindings,
        warnings: context.warnings,
        card,
    };
}
function assertCardWithinLimits(card, limits) {
    let elementCount = 0;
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
            if (value.tag === "column_set" || value.tag === "form") {
                depth += 1;
            }
        }
        for (const entry of Object.values(value)) {
            visit(entry, depth);
        }
        assertWithinLimit(limits, "maxContainerDepth", depth, "Card containers are nested too deeply");
    };
    visit(card.body, 0);
    assertWithinLimit(limits, "maxCardElements", elementCount, `Card has ${elementCount} elements`);
    // Lark receives the card as a JSON string inside the request JSON, so measure it escaped.
    const bytes = new TextEncoder().encode(JSON.stringify(JSON.stringify(card))).length;
    assertWithinLimit(limits, "maxCardBytes", bytes, `Card is ${bytes} bytes as message content`);
}
function resolveText(context, value) {
    const text = resolveString(value, context.surface.dataModel);
    assertWithinLimit(context.limits, "maxTextLength", text.length, "Text value is too long");
    return text;
}
function renderNodeAsElements(context, componentId) {
    const component = readComponentRef(context.surface, componentId);
    switch (component.type) {
        case "Text":
            return [renderText(context, component.props)];
        case "Column":
            return renderColumn(context, component.props);
        case "Row":
            return renderRow(context, component.props);
        case "Box":
            return renderBox(context, component.props);
        case "Divider":
            return [{ tag: "hr" }];
        case "Button":
            return [renderButton(context, component.id, component.props)];
        case "Form":
            return [renderForm(context, component.id, component.props)];
        case "TextField":
            return [renderTextField(context, component.props)];
        case "MultipleChoice":
            return [renderMultipleChoice(context, component.props)];
        case "DateTimeInput":
            return [renderDateTimeInput(context, component.props)];
        default:
            context.warnings.push({
                code: "UNSUPPORTED_COMPONENT",
                componentId,
                message: `Unsupported component type '${component.type}'`,
            });
            return [
                {
                    tag: "markdown",
                    content: `[Unsupported component: ${component.type}]`,
                },
            ];
    }
}
function renderText(context, props) {
    const content = resolveText(context, props.text);
    return {
        tag: "markdown",
        content,
    };
}
function renderColumn(context, props) {
    const childIds = readExplicitChildren(props.children);
    if (props.gap === undefined || containsLarkFormElement(context, childIds)) {
        return renderChildren(context, childIds);
    }
    const gap = readNonNegativeInteger(props.gap, "Column.gap", 0);
    return [
        {
            tag: "column_set",
            flex_mode: "none",
            horizontal_spacing: "0px",
            horizontal_align: "left",
            margin: "0px",
            background_style: "default",
            columns: [
                {
                    tag: "column",
                    width: "weighted",
                    weight: 1,
                    vertical_align: "top",
                    vertical_spacing: `${gap}px`,
                    padding: "0px",
                    background_style: "default",
                    elements: renderChildren(context, childIds),
                },
            ],
        },
    ];
}
function renderRow(context, props) {
    const childIds = readExplicitChildren(props.children);
    if (containsLarkFormElement(context, childIds)) {
        return renderChildren(context, childIds);
    }
    const gap = props.gap === undefined ? null : readNonNegativeInteger(props.gap, "Row.gap", 0);
    return [
        {
            tag: "column_set",
            flex_mode: "none",
            horizontal_align: mapHorizontalAlign(props.distribution),
            ...(gap == null ? {} : { horizontal_spacing: `${gap}px` }),
            columns: childIds.map((childId) => ({
                tag: "column",
                width: "weighted",
                weight: 1,
                elements: renderNodeAsElements(context, childId),
            })),
        },
    ];
}
function renderBox(context, props) {
    const childIds = readExplicitChildren(props.children);
    if (containsLarkFormElement(context, childIds)) {
        return renderChildren(context, childIds);
    }
    const backgroundColor = readStringStyle(props.backgroundColor);
    const padding = readNonNegativeInteger(props.padding, "Box.padding", 0);
    return [
        {
            tag: "column_set",
            flex_mode: "none",
            horizontal_spacing: "0px",
            horizontal_align: "left",
            margin: "0px",
            background_style: "default",
            columns: [
                {
                    tag: "column",
                    width: "weighted",
                    weight: 1,
                    vertical_align: "top",
                    vertical_spacing: "0px",
                    padding: `${padding}px`,
                    background_style: backgroundColor == null ? "default" : registerColorStyle(context, backgroundColor),
                    elements: renderChildren(context, childIds),
                },
            ],
        },
    ];
}
function containsLarkFormElement(context, componentIds) {
    for (const component of collectReachable(context.surface, componentIds).values()) {
        if (component.type === "Form" || isInputComponent(component.type)) {
            return true;
        }
    }
    return false;
}
function renderForm(context, componentId, props) {
    const fieldIds = readExplicitChildren(props.children);
    const submitId = typeof props.submit === "string" ? props.submit : null;
    const elements = renderChildren(context, fieldIds);
    if (submitId != null) {
        elements.push(renderFormSubmitButton(context, submitId));
    }
    return {
        tag: "form",
        name: componentId,
        elements,
    };
}
function renderFormSubmitButton(context, componentId) {
    const component = readComponentRef(context.surface, componentId);
    if (component.type !== "Button") {
        context.warnings.push({
            code: "FORM_SUBMIT_NOT_BUTTON",
            componentId,
            message: "Form.submit should reference a Button component in the Lark card catalog",
        });
        return {
            tag: "markdown",
            content: `[Invalid form submit: ${component.type}]`,
        };
    }
    return renderButton(context, component.id, component.props, { actionType: "form_submit" });
}
function renderTextField(context, props) {
    return {
        tag: "input",
        name: readRequiredString(props.name, "TextField.name"),
        label: {
            tag: "plain_text",
            content: resolveText(context, props.label),
        },
        placeholder: {
            tag: "plain_text",
            content: resolveText(context, props.placeholder),
        },
        input_type: mapTextFieldType(props.textFieldType),
        default_value: resolveText(context, props.text),
        required: props.required === true,
        ...(typeof props.maxLength === "number" ? { max_length: props.maxLength } : {}),
    };
}
function renderMultipleChoice(context, props) {
    const options = Array.isArray(props.options) ? props.options : [];
    assertWithinLimit(context.limits, "maxOptions", options.length, "MultipleChoice has too many options");
    const multiSelect = isMultiSelect(props);
    return {
        tag: multiSelect ? "multi_select_static" : "select_static",
        name: readRequiredString(props.name, "MultipleChoice.name"),
        placeholder: {
            tag: "plain_text",
            content: resolveText(context, props.label),
        },
        options: options.filter(isRecord).map((option) => ({
            text: {
                tag: "plain_text",
                content: resolveText(context, option.label),
            },
            value: readRequiredString(option.value, "MultipleChoice.options[].value"),
        })),
        required: props.required === true,
    };
}
function renderDateTimeInput(context, props) {
    return {
        tag: "date_picker",
        name: readRequiredString(props.name, "DateTimeInput.name"),
        placeholder: {
            tag: "plain_text",
            content: resolveText(context, props.label),
        },
        initial_date: readDatePart(resolveText(context, props.value)),
        required: props.required === true,
    };
}
/** Lark accepts only `yyyy-MM-dd` here, but submits values such as `2024-04-01 +0800`. */
function readDatePart(value) {
    return /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0] ?? "";
}
function renderButton(context, componentId, props, options = {}) {
    const childId = readRequiredString(props.child, "Button.child");
    const action = readButtonAction(props.action);
    const envelope = {
        __a2ui_lark: CALLBACK_ENVELOPE_VERSION,
        surfaceId: context.surface.surfaceId,
        sourceComponentId: componentId,
        actionName: action.name,
    };
    context.callbackBindings.push({
        envelope,
        actionName: action.name,
    });
    return {
        tag: "button",
        name: componentId,
        text: {
            tag: "plain_text",
            content: renderButtonLabel(context, childId),
        },
        ...(options.actionType == null ? {} : { action_type: options.actionType }),
        type: props.danger === true ? "danger" : props.primary === true ? "primary" : "default",
        value: envelope,
    };
}
function renderButtonLabel(context, childId) {
    const child = readComponentRef(context.surface, childId);
    if (child.type !== "Text") {
        context.warnings.push({
            code: "BUTTON_LABEL_NOT_TEXT",
            componentId: childId,
            message: "Button child should be a Text component in the Lark card catalog",
        });
        return childId;
    }
    return resolveText(context, child.props.text);
}
function renderChildren(context, childIds) {
    return childIds.flatMap((childId) => renderNodeAsElements(context, childId));
}
function readExplicitChildren(value) {
    if (!isRecord(value)) {
        throw new Error("children must be an object");
    }
    const childList = value;
    if (!Array.isArray(childList.explicitList)) {
        throw new Error("Only children.explicitList is supported in the first renderer version");
    }
    return childList.explicitList;
}
function readButtonAction(value) {
    if (!isRecord(value) || typeof value.name !== "string" || value.name.length === 0) {
        throw new Error("Button.action.name is required");
    }
    const action = {
        name: value.name,
    };
    if (Array.isArray(value.context)) {
        action.context = value.context;
    }
    return action;
}
function readRequiredString(value, field) {
    if (typeof value !== "string" || value.length === 0) {
        throw new Error(`${field} is required`);
    }
    return value;
}
function readStringStyle(value) {
    return typeof value === "string" && value.length > 0 ? value : null;
}
function readNonNegativeInteger(value, field, fallback) {
    if (value === undefined) {
        return fallback;
    }
    if (Number.isInteger(value) && value >= 0) {
        return value;
    }
    throw new Error(`${field} must be a non-negative integer`);
}
function registerColorStyle(context, color) {
    const normalized = normalizeCssColor(color);
    const existing = context.colorStyles.get(normalized);
    if (existing != null) {
        return existing;
    }
    const key = `a2ui_color_${context.colorStyles.size}`;
    context.colorStyles.set(normalized, key);
    return key;
}
function buildColorStyleConfig(colorStyles) {
    if (colorStyles.size === 0) {
        return null;
    }
    const styles = {};
    for (const [color, key] of colorStyles.entries()) {
        styles[key] = {
            light_mode: color,
            dark_mode: color,
        };
    }
    return styles;
}
function normalizeCssColor(color) {
    const trimmed = color.trim();
    const hex = /^#([0-9a-f]{6})$/i.exec(trimmed);
    if (hex?.[1] == null) {
        return trimmed;
    }
    const raw = hex[1];
    const red = Number.parseInt(raw.slice(0, 2), 16);
    const green = Number.parseInt(raw.slice(2, 4), 16);
    const blue = Number.parseInt(raw.slice(4, 6), 16);
    return `rgba(${red},${green},${blue},1)`;
}
function mapHorizontalAlign(value) {
    if (value === "end") {
        return "right";
    }
    if (value === "center") {
        return "center";
    }
    return "left";
}
function mapTextFieldType(value) {
    if (value === "longText") {
        return "multiline_text";
    }
    if (value === "obscured") {
        return "password";
    }
    return "text";
}
function summarizeElements(elements) {
    const firstMarkdown = elements.find((element) => element.tag === "markdown" && typeof element.content === "string");
    if (firstMarkdown != null && typeof firstMarkdown.content === "string") {
        return firstMarkdown.content.slice(0, 120);
    }
    return "A2UI card";
}
