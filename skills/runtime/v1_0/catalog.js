/**
 * The Lark card catalog. This table is the single source for validation and for
 * the published `catalog.json`, which `scripts/build-catalog.js` generates.
 */
export const LARK_CARD_CATALOG_ID = "urn:a2ui:catalog:lark-card:v1_0";
export const TABLE_COLUMN_TYPES = ["text", "number", "tag"];
export const TONES = ["neutral", "info", "success", "warning", "danger"];
const children = {
    kind: "childList",
    required: true,
    description: "Child component ids, or {componentId, path} to repeat one component for each item of a list.",
};
const label = {
    kind: "dynamicString",
    required: true,
    description: "Label shown to the user.",
};
const required = {
    kind: "boolean",
    description: "Whether the user must fill in this field. Defaults to false.",
};
const gap = {
    kind: "integer",
    minimum: 0,
    maximum: 99,
    description: "Spacing between children in pixels.",
};
export const LARK_CARD_COMPONENTS = {
    Card: {
        description: "Card with a colored title bar. Can only be the root component.",
        allowedParents: ["Surface"],
        props: {
            title: { kind: "dynamicString", required: true, description: "Title bar text." },
            subtitle: { kind: "dynamicString", description: "Smaller text under the title." },
            tone: {
                kind: "enum",
                values: TONES,
                description: "Meaning of the title bar color. Defaults to neutral.",
            },
            children,
        },
    },
    Text: {
        description: "Text with Markdown formatting. HTML tags are shown literally.",
        props: {
            text: { kind: "dynamicString", required: true, description: "Text to display." },
        },
    },
    Column: {
        description: "Vertical layout.",
        props: { children, gap },
    },
    Row: {
        description: "Horizontal layout. Children share the width equally.",
        props: {
            children,
            gap,
            justify: {
                kind: "enum",
                values: ["start", "center", "end"],
                description: "Horizontal alignment. Defaults to start.",
            },
        },
    },
    Box: {
        description: "Vertical container with a background color and padding.",
        props: {
            children,
            tone: {
                kind: "enum",
                values: TONES,
                description: "Meaning of the background color. No background if omitted.",
            },
            padding: {
                kind: "integer",
                minimum: 0,
                maximum: 99,
                description: "Inner spacing in pixels.",
            },
        },
    },
    Divider: { description: "Horizontal line.", props: {} },
    Table: {
        description: "Table with one row for each item of a list. Shows 10 rows per page. Cannot be in a Form.",
        props: {
            columns: {
                kind: "columns",
                required: true,
                description: "Columns as {name, label, type}. name is the property to read from each row. type is text (default), number (right-aligned, needs numbers), or tag (colored label; the cell is a string or {text, tone}).",
            },
            rows: {
                kind: "listBinding",
                required: true,
                description: "Binding to the list of rows. Each row is an object.",
            },
        },
    },
    Button: {
        description: "Button that sends an event or opens a link. Inside a Form, only Form.submit may be a Button.",
        props: {
            child: {
                kind: "componentId",
                required: true,
                description: "Id of the Text component used as the label.",
            },
            variant: {
                kind: "enum",
                values: ["default", "primary", "danger"],
                description: "Visual style. Defaults to default.",
            },
            action: { kind: "action", required: true, description: "What happens on click." },
        },
    },
    Form: {
        description: "Groups input fields that are submitted together by one button.",
        props: {
            children,
            submit: {
                kind: "componentId",
                required: true,
                description: "Id of the submit Button. Do not list it in children.",
            },
        },
    },
    TextField: {
        description: "Text input. Must be inside a Form.",
        props: {
            label,
            value: {
                kind: "inputBinding",
                required: true,
                description: 'Where the input is stored, such as {"@path": "/form/reason"}.',
            },
            placeholder: { kind: "dynamicString", description: "Hint shown while the field is empty." },
            variant: {
                kind: "enum",
                values: ["shortText", "longText", "number", "email", "obscured"],
                description: "Input type. Defaults to shortText.",
            },
            required,
            maxLength: {
                kind: "integer",
                minimum: 1,
                maximum: 1000,
                description: "Maximum number of characters.",
            },
        },
    },
    ChoicePicker: {
        description: "Drop-down for one or more options. Must be inside a Form.",
        props: {
            label,
            value: {
                kind: "inputBinding",
                required: true,
                description: "Where the selected option values are stored. Always a list of strings.",
            },
            options: {
                kind: "options",
                required: true,
                description: "A list of {label, value}, or a binding to such a list.",
            },
            variant: {
                kind: "enum",
                values: ["mutuallyExclusive", "multipleSelection"],
                description: "One option or several. Defaults to mutuallyExclusive.",
            },
            required,
        },
    },
    DateTimeInput: {
        description: "Date picker, time picker, or both. Must be inside a Form.",
        props: {
            label,
            value: {
                kind: "inputBinding",
                required: true,
                description: "Where the value is stored. Submitted values end with a UTC offset.",
            },
            enableDate: { kind: "boolean", description: "Ask for a date. Defaults to true." },
            enableTime: { kind: "boolean", description: "Ask for a time. Defaults to false." },
            required,
        },
    },
    PersonPicker: {
        description: "Picker for one or more people. Must be inside a Form.",
        props: {
            label,
            value: {
                kind: "inputBinding",
                required: true,
                description: "Where the selected Lark open_ids are stored. Always a list of strings.",
            },
            people: {
                kind: "listBinding",
                description: "Binding to a list of open_ids to choose from. Everyone in the chat if omitted.",
            },
            variant: {
                kind: "enum",
                values: ["mutuallyExclusive", "multipleSelection"],
                description: "One person or several. Defaults to mutuallyExclusive.",
            },
            required,
        },
    },
};
export const LARK_CARD_COMPONENT_TYPES = Object.keys(LARK_CARD_COMPONENTS);
export function getComponentSpec(type) {
    return Object.hasOwn(LARK_CARD_COMPONENTS, type)
        ? LARK_CARD_COMPONENTS[type]
        : undefined;
}
const INPUT_TYPES = new Set(["TextField", "ChoicePicker", "DateTimeInput", "PersonPicker"]);
export function isInputComponent(type) {
    return INPUT_TYPES.has(type);
}
/** Builds the A2UI v1.0 catalog document for this renderer. */
export function buildCatalog() {
    const components = Object.fromEntries(LARK_CARD_COMPONENT_TYPES.map((type) => [type, componentSchema(type)]));
    return {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        $id: LARK_CARD_CATALOG_ID,
        protocolVersion: "1.0",
        title: "Lark Card Catalog",
        description: "A2UI components that map to Feishu/Lark Card JSON 2.0.",
        catalogId: LARK_CARD_CATALOG_ID,
        components,
        functions: FUNCTIONS,
        $defs: {
            anyComponent: {
                oneOf: LARK_CARD_COMPONENT_TYPES.map((type) => ({ $ref: `#/components/${type}` })),
                discriminator: { propertyName: "component" },
            },
            anyFunction: {
                oneOf: Object.keys(FUNCTIONS).map((name) => ({ $ref: `#/functions/${name}` })),
            },
        },
    };
}
const COMMON = "common_types.json#/$defs";
const FUNCTIONS = {
    formatString: {
        type: "object",
        description: "Inserts data into text. Use ${/path} for a value and ${@index(offset: 1)} for the position in a repeated list. Write \\${ for a literal ${.",
        returnType: "string",
        allowedCallers: "rendererOnly",
        properties: {
            "@call": { const: "formatString" },
            args: {
                type: "object",
                properties: { value: { type: "string" } },
                required: ["value"],
                additionalProperties: false,
            },
        },
        required: ["@call", "args"],
    },
    openUrl: {
        type: "object",
        description: "Opens an https link. Only allowed as a Button action.",
        returnType: "void",
        allowedCallers: "rendererOnly",
        requiresUserActivation: true,
        properties: {
            "@call": { const: "openUrl" },
            args: {
                type: "object",
                properties: { url: { $ref: `${COMMON}/DynamicString` } },
                required: ["url"],
                additionalProperties: false,
            },
        },
        required: ["@call", "args"],
    },
};
function componentSchema(type) {
    const spec = LARK_CARD_COMPONENTS[type];
    const props = Object.entries(spec.props);
    return {
        type: "object",
        description: spec.description,
        ...(spec.allowedParents === undefined ? {} : { allowedParents: spec.allowedParents }),
        properties: {
            component: { const: type },
            ...Object.fromEntries(props.map(([name, prop]) => [name, propSchema(prop)])),
        },
        required: ["component", ...props.filter(([, prop]) => prop.required).map(([name]) => name)],
    };
}
function propSchema(prop) {
    const { description } = prop;
    switch (prop.kind) {
        case "dynamicString":
            return { $ref: `${COMMON}/DynamicString`, description };
        case "inputBinding":
        case "listBinding":
            return { $ref: `${COMMON}/DataBinding`, description };
        case "componentId":
            return { $ref: `${COMMON}/Child`, description };
        case "childList":
            return { $ref: `${COMMON}/ChildList`, description };
        case "action":
            return { $ref: `${COMMON}/Action`, description };
        case "options":
            return {
                description,
                oneOf: [
                    {
                        type: "array",
                        minItems: 1,
                        items: {
                            type: "object",
                            properties: {
                                label: { $ref: `${COMMON}/DynamicString` },
                                value: { type: "string", minLength: 1 },
                            },
                            required: ["label", "value"],
                            additionalProperties: false,
                        },
                    },
                    { $ref: `${COMMON}/DataBinding` },
                ],
            };
        case "columns":
            return {
                type: "array",
                minItems: 1,
                maxItems: 50,
                description,
                items: {
                    type: "object",
                    properties: {
                        name: { type: "string", minLength: 1 },
                        label: { $ref: `${COMMON}/DynamicString` },
                        type: { type: "string", enum: TABLE_COLUMN_TYPES },
                    },
                    required: ["name", "label"],
                    additionalProperties: false,
                },
            };
        case "integer":
            return { type: "integer", minimum: prop.minimum, maximum: prop.maximum, description };
        case "boolean":
            return { type: "boolean", description };
        case "enum":
            return { type: "string", enum: prop.values, description };
    }
}
