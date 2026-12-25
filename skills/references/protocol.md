# Writing Templates

## Template

```json
{
  "name": "leave_request",
  "description": "Ask a manager to approve time off.",
  "parameters": {
    "employee": { "type": "string" },
    "days": { "type": "number", "description": "Working days." },
    "note": { "type": "string", "required": false }
  },
  "components": [],
  "sampleData": { "employee": "Alex", "days": 2, "note": "Family trip" }
}
```

- `name`: letters, digits, and underscores.
- `description`: when to use the template. People and agents search by it.
- `parameters`: `type` is `string`, `number`, `boolean`, `array`, or `object`.
  Arrays need `items`; objects need `properties`. Parameters are required unless
  `"required": false`. The card must also work without the optional ones, so do
  not use them for links or option lists.
- `sampleData`: must match the parameters and fill every binding. Give each list
  at least one item, so that its components are tested.

## Components

`components` is a flat list. Each entry has an `id`, a `component` type, and its
properties. Containers refer to children by id. One component must have the id
`root`.

```json
[
  { "id": "root", "component": "Card", "title": "Time off", "children": ["body"] },
  { "id": "body", "component": "Text", "text": "**Two days** requested." }
]
```

| Component | Properties (`*` required) |
| --- | --- |
| `Card` | `title*`, `subtitle`, `tone`, `children*`. Can only be the `root`. |
| `Text` | `text*`. Markdown works; HTML is shown literally. |
| `Column` | `children*`, `gap` |
| `Row` | `children*`, `gap`, `justify` |
| `Box` | `children*`, `tone`, `padding` |
| `Divider` | |
| `Table` | `columns*`, `rows*` |
| `Button` | `child*` (id of a `Text`), `action*`, `variant` |
| `Form` | `children*`, `submit*` (id of a `Button`) |
| `TextField` | `label*`, `value*`, `variant`, `placeholder`, `required`, `maxLength` |
| `ChoicePicker` | `label*`, `value*`, `options*`, `variant`, `required` |
| `DateTimeInput` | `label*`, `value*`, `enableDate`, `enableTime`, `required` |
| `PersonPicker` | `label*`, `value*`, `people`, `variant`, `required` |

Fixed choices, which cannot be bound to data:

- `tone`: `neutral`, `info`, `success`, `warning`, `danger`
- `justify`: `start`, `center`, `end`
- `Button.variant`: `default`, `primary`, `danger`
- `TextField.variant`: `shortText`, `longText`, `number`, `email`, `obscured`
- `ChoicePicker.variant` and `PersonPicker.variant`: `mutuallyExclusive` (one
  answer) or `multipleSelection`

There is no component for uploading files or photos. Offer a text field for a
link instead, and tell the person.

## Data

Any text property accepts one of:

- Fixed text: `"Hello"`
- A parameter: `{ "@path": "/employee" }`
- Mixed text:
  `{ "@call": "formatString", "args": { "value": "${/employee} asks for ${/days} days" } }`

Paths that start with `/` begin at the template's data. `${...}` accepts a path
or `@index(offset: 1)` only; it cannot calculate, count a list, or format dates. Pass values
that are ready to show.

## Lists

To repeat a component for each item, give `children` a component id and a list
path. Inside it, paths without a leading `/` read the current item.

```json
[
  { "id": "root", "component": "Column", "children": { "componentId": "item", "path": "/items" } },
  {
    "id": "item",
    "component": "Text",
    "text": { "@call": "formatString", "args": { "value": "${@index(offset: 1)}. ${name}" } }
  }
]
```

## Tables

Use a `Table` to compare several values per item. It reads each row directly, so
it needs no child components and stays small for long lists.

```json
{
  "id": "reps",
  "component": "Table",
  "columns": [
    { "name": "name", "label": "Name" },
    { "name": "amount", "label": "Amount", "type": "number" },
    { "name": "rate", "label": "Rate", "type": "tag" }
  ],
  "rows": { "@path": "/reps" }
}
```

- `text` columns show plain text without Markdown.
- `number` columns need numbers and add thousands separators. Use `text` for
  years and values with a unit.
- `tag` cells are a string or `{ "text": "76%", "tone": "danger" }`. This is the
  only color that data can control.
- Keep cells short. Very long text is cut off.
- A table cannot be in a `Form`. A card holds five tables.

## Buttons

A button sends an event to the host:

```json
{
  "id": "approve",
  "component": "Button",
  "child": "approve_label",
  "variant": "primary",
  "action": {
    "event": { "name": "approve", "context": { "requestId": { "@path": "/requestId" } } }
  }
}
```

Put everything the host needs into `context`, including the id of the record.
Use a clear verb as the event name.

A button can open an https link instead:
`"action": { "functionCall": { "@call": "openUrl", "args": { "url": { "@path": "/url" } } } }`

## Forms

Inputs only work inside a `Form`. Each input stores its answer at its `value`
path. The submit button must list every one of those paths in `context`, or the
answers are not sent. Buttons outside the form cannot read them.

```json
[
  { "id": "root", "component": "Form", "children": ["reason"], "submit": "send" },
  {
    "id": "reason",
    "component": "TextField",
    "label": "Reason",
    "value": { "@path": "/form/reason" },
    "required": true
  },
  { "id": "send_label", "component": "Text", "text": "Send" },
  {
    "id": "send",
    "component": "Button",
    "child": "send_label",
    "action": {
      "event": { "name": "send_reason", "context": { "reason": { "@path": "/form/reason" } } }
    }
  }
]
```

- Keep answers under `/form`, separate from the parameters.
- Each input needs its own path. Inside a list, use a relative path such as
  `answer`.
- To prefill an input, point `value` at a parameter. Give times in the reader's
  local time without an offset, such as `2026-05-07 09:30`.
- `ChoicePicker` answers are always lists. Its `options` are a list of
  `{ "label", "value" }`, or a path to one.
- `DateTimeInput` answers look like `2026-05-07 09:30 +0800`, or
  `2026-05-07 +0800` and `09:30 +0800` for only a date or a time.
- `PersonPicker` answers are always lists of Lark `open_id`s. People can choose
  anyone in the chat unless `people` points to a list of `open_id`s. To prefill
  several people, `people` is required.
- Optional fields left empty are sent as `""`, or `[]` for the two pickers.
- `Row` works inside a form, for example to put two times side by side.
- A card cannot compare answers, such as an end time after a start time. The
  host must check that.
- Do not list the submit button in `children`, and do not put other buttons in
  the form. Place them after it.

## Limits

A card holds 200 elements, five nested containers, and 30 KB. A list row with a
button uses about six elements, so keep lists to about 30 rows.
Except for `Text` and `Divider`, list each component in only one `children`.
Repeating a list item does not count.
