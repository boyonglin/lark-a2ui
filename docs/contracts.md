# Language-Neutral Contracts

This document defines the API shape that TypeScript, Python, Go, Java, or other
implementations should share. Concrete names can vary by language, but behavior
and JSON inputs/outputs should stay compatible.

The base protocol is [A2UI](https://a2ui.org/) v0.8. These contracts describe
the renderer-side API for this Lark implementation.

## Core Operations

```text
applyMessages(surfaceStore, messages) -> surfaceStore
renderSurface(surfaceStore, surfaceId) -> renderResult
normalizeCallback(surfaceStore, callbackInput) -> clientEvent
```

These operations are pure from the perspective of network I/O. They do not send
messages to Feishu/Lark and do not call an LLM.

## applyMessages

Input:

- A surface store.
- One A2UI v0.8 message or an ordered list of messages.

Behavior:

- `surfaceUpdate` adds or replaces component definitions by id.
- `dataModelUpdate` updates the surface data model.
- `beginRendering` records the render root, catalog id, and optional styles.
- `deleteSurface` removes the surface.

Output:

- Updated surface store.
- Validation errors or warnings when messages are invalid for this catalog.

## renderSurface

Input:

- A surface store.
- A `surfaceId`.

Output:

```ts
interface RenderResult {
  surfaceId: string;
  card: Record<string, unknown>;
  callbackBindings: CallbackBinding[];
  warnings: RenderWarning[];
}
```

Required semantics:

- The returned `card` must represent the current A2UI surface.
- Every interactive control must carry a callback envelope matching
  [callback-envelope.schema.json](../schemas/callback-envelope.schema.json).
- Rendering details such as exact spacing, markdown element choice, and column
  widths are implementation details. They must not change the user action
  semantics.
- `renderSurface` must remain deterministic for a given surface state. It must
  not run programs, timers, network calls, or platform update APIs.

### Rendering Budget

`renderSurface(surface, { limits })` and `validateA2uiMessages(messages, { limits })`
enforce these limits. Exceeding one throws `RenderLimitError` or reports a
validation error. Pass the same overrides to both.

| Limit               | Default | Basis                                                  |
| ------------------- | ------- | ------------------------------------------------------ |
| `maxCardElements`   | 200     | Lark limit for elements and components per card        |
| `maxContainerDepth` | 5       | Lark limit for nested containers                       |
| `maxCardBytes`      | 30000   | Lark limit of 30 KB per card message, measured escaped |
| `maxComponents`     | 200     | Library guard                                          |
| `maxDepth`          | 20      | Library guard against deep recursion                   |
| `maxOptions`        | 100     | Library guard                                          |
| `maxTextLength`     | 10000   | Library guard                                          |

`maxCardElements` counts every tagged node, including `column` and `plain_text`.
The tree must also be acyclic, a `Form` cannot contain another `Form`, and only
`Text` and `Divider` components may be rendered more than once.

## normalizeCallback

Input:

- A surface store.
- A normalized callback input matching
  [normalized-callback-input.schema.json](../schemas/normalized-callback-input.schema.json).

Output:

- An A2UI v0.8 client event matching `client_to_server.json`, usually a
  `userAction`.

Required semantics:

- Resolve `action.context` from the source A2UI button.
- Use submitted values to update bound input paths before resolving action
  context.
- Apply only the fields of the form that the source button submits. Ignore other
  submitted names.
- Validate everything before updating the surface. A rejected callback must leave
  it unchanged.
- Reject callbacks whose envelope does not match the active surface/component.

## Raw Feishu/Lark Callback Extraction

Feishu/Lark raw callback extraction is intentionally separate:

```text
extractLarkCallback(rawPayload) -> normalizedCallbackInput
```

The TypeScript implementation supports the official `card.action.trigger`
wrapper shape and SDK-style unwrapped event objects. Raw payload fixtures should
only be committed after being captured from a real integration run and reviewed.

## Test Strategy

- Unit tests run semantic fixtures and must not call Feishu/Lark APIs.
- Integration tests may call Feishu/Lark APIs only when explicitly enabled by
  environment variables.
- Integration tests may log raw callback payloads for discovery, but those logs
  are diagnostic output and should not be committed as fixtures until reviewed.
