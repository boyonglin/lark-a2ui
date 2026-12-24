# Contracts

Behavior that every implementation of this renderer should share.

## Templates

- `validateTemplate(input)` checks structure, sample data, and paths, then renders
  the sample data. It reports components that the sample data does not show.
- `instantiateTemplate(template, { surfaceId, data })` returns a `createSurface`
  message. It throws when the data does not match the parameters or the card
  would exceed a limit. The template is not modified.

## Validation

To check updates to surfaces that already exist, pass
`{ store }`; it is not modified.

`validateA2uiMessages(messages)` reports all structural problems together. Each
issue has a JSON Pointer `path`, a `message`, and a `severity`. Only errors make
`ok` false. An unresolved binding in messages is a warning; in a template it is
an error.

## Rendering

- `renderSurface` is deterministic for a given surface.
- Every event button carries a callback envelope.
- Spacing, element choice, and widths are implementation details.

## Rendering Budget

`renderSurface`, `normalizeCallback`, and the validators accept
`{ limits }`. Pass the same overrides to all of them. Exceeding a limit throws
`RenderLimitError` or reports a validation error.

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
