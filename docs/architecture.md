# Architecture

The library compiles A2UI v1.0 surfaces into Feishu/Lark Card JSON 2.0 on the
server. Lark cards have no client runtime, so input values arrive only when a
form is submitted, and every change means rendering the card again.

```text
person's request
  -> an agent writes a CardTemplate        (skills/)
  -> validateTemplate                      saved by the host
  -> instantiateTemplate(template, data)   createSurface message
  -> SurfaceStore.applyMessages
  -> renderSurface                         card JSON, sent by the host
  -> extractLarkCallback, normalizeCallback
  -> A2UI action event                     handled by the host
```

## Modules

| Module | Responsibility |
| --- | --- |
| `catalog` | Component definitions. Drives validation and generates `catalog.json`. |
| `template` | Reusable card designs: validation and filling with data. |
| `validate` | Message structure, then a trial render of every surface. |
| `surface` | Applies messages to surface state. |
| `expression` | Bindings, `formatString`, and `@index`. |
| `tree` | Expands components and lists; checks placement and cycles. |
| `render` | Lark card output. |
| `form-values` | Checks submitted fields against their components. |
| `callback` | Lark callback to A2UI `action`. |
| `limits` | Rendering budget. |

Nothing here performs network I/O, runs timers, or evaluates code from messages.

## Host Responsibilities

- Store templates and decide who may create or change them.
- Store each sent card's surface, so callbacks can be resolved later.
- Send and update messages through the Lark API.
- Verify Lark signatures, reject replays, and authorize the operator.
- Act on `action` events.

## Protocol Coverage

Supported: `createSurface`, `updateComponents`, `updateDataModel`,
`deleteSurface`, bindings, lists, `formatString` with paths and `@index`, event
actions, and `openUrl`.

Not supported, and rejected by validation: `callRendererFunction`,
`agentFunctionResponse`, `sendDataModel`, `@checks`, `@accessibility`,
`@metadata`, per-component `@catalogId`, and function calls inside
`formatString` other than `@index`. `catalogId` is required.
