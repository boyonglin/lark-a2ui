# Callbacks

`extractLarkCallback(payload)` reads a `card.action.trigger` payload, either as
received or already unwrapped by the Lark SDK. `normalizeCallback(surface, input)`
turns the result into an A2UI event:

```json
{
  "version": "1.0",
  "action": {
    "name": "submit_decision",
    "surfaceId": "approval_request",
    "sourceComponentId": "submit",
    "timestamp": "2026-04-28T12:00:00.000Z",
    "context": { "requestId": "REQ-42", "decision": ["approve"], "comment": "" }
  }
}
```

## Envelope

Every event button carries an envelope as its callback value, defined in
[callback-envelope.schema.json](../schemas/callback-envelope.schema.json):

```json
{
  "__a2ui_lark": "v1_0",
  "surfaceId": "task_list",
  "instanceId": "done-1",
  "actionName": "complete_task"
}
```

`instanceId` is the component id. Inside a list, the item's position is added, so
the second `done` button is `done-1`. The context is resolved from the stored
surface, never taken from the callback.

If list items were added, removed, or reordered after the card was sent, the same
position can refer to a different item. Resolve callbacks against the surface as
it was when that card was rendered.

## Checks

`normalizeCallback` throws unless the button is on the surface and its action
name matches. For a form, it reads only that form's fields and throws
`SubmittedValueError`, with `fieldName` and `reason`, when a value:

- is required but missing or blank
- is longer than `maxLength`
- is not a valid number or email
- is not one of the options, is repeated, or exceeds a single choice
- is not a valid date or time of the requested kind

An optional field that is missing from the submission is stored as empty.

The surface changes only after every check has passed.

The library does not decide whether the operator may perform the action.
