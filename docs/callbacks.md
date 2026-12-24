# Callback Normalization

Feishu/Lark card callbacks are platform-specific. The library should hide that
shape and return A2UI v0.8 client-to-server events.

## Output Contract

The normalized callback result should be:

```json
{
  "userAction": {
    "name": "submit_form",
    "surfaceId": "request_form",
    "sourceComponentId": "submit_button",
    "timestamp": "2026-04-28T12:00:00.000Z",
    "context": {
      "reason": "Looks good",
      "priority": "high"
    }
  }
}
```

This object is what the host application can pass to business logic or to an
LLM. The raw Feishu/Lark callback should remain host/internal data.

## Callback Envelope

When compiling an A2UI `Button`, the renderer should put an envelope in the
Feishu/Lark button value.

```json
{
  "__a2ui_lark": "v0_8",
  "surfaceId": "request_form",
  "sourceComponentId": "submit_button",
  "actionName": "submit_form"
}
```

The envelope schema is defined in
[callback-envelope.schema.json](../schemas/callback-envelope.schema.json).

For the first experiment, this stateless envelope is enough. A later production
version should also support a stateful envelope:

```json
{
  "__a2ui_lark": "v0_8",
  "surfaceId": "request_form",
  "sourceComponentId": "submit_button",
  "actionId": "act_01H..."
}
```

In the stateful version, the host persists the action binding server-side and
the callback only carries an opaque id.

## Context Resolution

For a normal button:

1. Read the action metadata from the callback envelope.
2. Check that the source button is rendered and its action name matches.
3. Resolve the action context.
4. Return `userAction`.

For a form submit:

1. Run the same button checks.
2. Find the form whose `submit` is the source button, and read only that form's
   fields. Other submitted names are ignored.
3. Validate each field against its component.
4. Apply the values to a copy of the data model, through their `path` bindings.
5. Resolve the action context from that copy.
6. Store the new data model on the surface and return `userAction`.

If any step fails, the surface is left unchanged.

## Raw Feishu/Lark Extraction

The first TypeScript implementation exposes:

```text
extractLarkCallback(rawPayload) -> normalizedCallbackInput
```

The extractor follows the official `card.action.trigger` callback structure:

- `event.action.value` carries the renderer callback envelope.
- `event.action.form_value` carries submitted form values.
- `header.create_time` can be converted into the callback timestamp.
- `event.operator` is preserved as metadata.

For SDKs that pass the inner event object directly, the extractor also accepts
an object with `action` at the top level. Real SDK behavior must still be
verified by the interactive Lark integration test before committing raw payload
fixtures.

## Normalized Callback Input

After extraction, the core normalizer consumes:

```json
{
  "envelope": {
    "__a2ui_lark": "v0_8",
    "surfaceId": "request_form",
    "sourceComponentId": "submit_button",
    "actionName": "submit_form"
  },
  "submittedValues": {
    "reason": "Looks good",
    "priority": "high"
  },
  "timestamp": "2026-04-28T12:00:00.000Z"
}
```

This shape is defined in
[normalized-callback-input.schema.json](../schemas/normalized-callback-input.schema.json).

## What The Library Should Validate

The callback parser throws when:

- The callback does not contain the A2UI envelope.
- The `surfaceId` does not match the provided surface.
- The `sourceComponentId` is not a Button rendered on the active surface.
- The action name does not match the source component's declared action.
- The envelope only has an `actionId`. The host must resolve it to an
  `actionName` first.

It throws `SubmittedValueError`, with `fieldName` and `reason`, when a field:

- Is `required` but missing or blank.
- Exceeds `maxLength`.
- Is a `number` or `email` field with a malformed value.
- Contains an option that was not declared, a duplicate, or too many selections.
- Is a `DateTimeInput` without a valid date or time.

`TextField.validationRegexp` is not evaluated. The pattern may come from a model,
and running it could block the host on a slow expression.

Picker values keep the format Lark submits, such as `2024-04-01 +0800`.

## What The Library Should Not Decide

The library should not decide whether an action is allowed. For example, it
should parse an `approve` action, but it should not approve a deployment,
execute a command, or update application data. Those are host application
decisions.
