# lark-a2ui-renderer Agent Guide

Standalone TypeScript package that lets an agent turn a person's request into a
reusable Feishu/Lark card, using A2UI v1.0.

## Project Goal

1. Give agents a small component catalog and a skill for writing card templates.
2. Validate templates and messages with errors an agent can act on.
3. Fill templates with data and compile them to Feishu/Lark Card JSON 2.0.
4. Normalize callbacks into A2UI `action` events.

The package must not own application business logic, LLM calls in production,
message routing, persistence, or authorization decisions.

## Versioning

- `src/v1_0/` is the only implementation. v0.8 was removed, not kept alongside.
- Catalog id: `urn:a2ui:catalog:lark-card:v1_0`.
- Follow the published A2UI v1.0 schemas for everything the catalog supports.
- Do not add code execution, timers, or network I/O to this package.

## Important Local Rules

- Use this package's own TypeScript toolchain. Do not run source through another
  repository's `node_modules`, `tsx`, or test runner.
- Do not commit changes unless explicitly asked.
- Do not invent Feishu/Lark raw callback payload shapes. Use official docs or
  capture real payloads with integration tests.
- `src/` must stay free of runtime dependencies and Node.js APIs so it runs on
  Cloudflare Workers. `tsconfig.build.json` enforces this by omitting Node types.
- Treat A2UI messages and callbacks as untrusted input. Validate before mutating
  surface state.
- Do not print secrets. In particular, avoid SDK logs that include request
  config containing `app_secret`.
- Keep probing scripts out of committed source. Use `.tmp/` or `test/integration`
  only when the probe itself is a deliberate integration test.

## Key Files

- `docs/architecture.md`: modules, data flow, and protocol coverage.
- `src/v1_0/catalog.ts`: component definitions. Validation reads them, and
  `scripts/build-catalog.js` generates `catalogs/` from them.
- `skills/`: distributable agent skill, including its templates. It must work
  without the rest of the repository.
- `scripts/sync-skill-runtime.js`: copies the compiled runtime into `skills/runtime`.
- `test/support/lark-case-matrix.ts`: cases shared by unit and real Lark tests.

## Development Commands

Run from this directory:

```bash
pnpm install
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test:unit
pnpm build
```

Before committing, run:

```bash
pnpm precommit
```

`pnpm check` runs lint, format check, build, and unit tests.

`pnpm build` also regenerates `skills/runtime/` and `catalogs/`. Commit them with
the source changes.

The skill body should remain user-facing and generic. Put protocol details and
examples under `skills/references/`; put repository maintenance notes here in
`AGENTS.md`, not in `skills/SKILL.md`.

Useful integration commands:

```bash
pnpm test:integration:llm
pnpm test:integration:lark
```

Integration tests load `.env.integration` automatically. Copy the template first:

```bash
cp .env.integration.example .env.integration
```

## LLM Integration

Current local LLM test configuration uses an OpenAI-compatible endpoint:

```env
RUN_A2UI_LLM_INTEGRATION=1
A2UI_LLM_MODEL=google/gemini-3-flash-preview
A2UI_LLM_BASE_URL=https://openrouter.ai/api/v1
```

The test gives the model the skill and a plain-language instruction, returns
validation errors to it for up to three attempts, and checks the template.

## Feishu/Lark Integration

Real Lark integration tests send interactive cards to `LARK_CHAT_ID` from
`.env.integration`.

Relevant env:

```env
RUN_LARK_A2UI_INTEGRATION=1
LARK_APP_ID=
LARK_APP_SECRET=
LARK_CHAT_ID=
LARK_BASE_URL=https://open.feishu.cn
LARK_A2UI_MATRIX_FILTER=
LARK_A2UI_SEND_DELAY_MS=100
LARK_A2UI_LISTEN_CALLBACKS=0
```

`LARK_A2UI_MATRIX_FILTER` is a regex for rerunning one case or a subset:

```bash
LARK_A2UI_MATRIX_FILTER=picker_ pnpm test:integration:lark
```

Cards are sent with plain `fetch`, and the helper requires `code: 0` because Lark
can report failures with HTTP 200. Set `LARK_BASE_URL=https://open.larksuite.com`
for international tenants. Only `LARK_A2UI_LISTEN_CALLBACKS=1` needs the Lark
Node SDK. It is not a dependency; point `LARK_NODE_SDK_MODULE` at a local install.

Useful template and callback options:

```env
LARK_A2UI_TEMPLATE=approval_request
LARK_A2UI_PRINT_CARD_JSON=1
LARK_A2UI_LISTEN_CALLBACKS=1
LARK_A2UI_CALLBACK_TIMEOUT_MS=180000
LARK_A2UI_CALLBACK_OUTPUT=.tmp/lark-callback-result.json
A2UI_INTEGRATION_ENV_FILE=.env.integration
```

Network access to `open.feishu.cn` may need to run outside the sandbox.

## Official Feishu/Lark Docs

Use the official LLM documentation index first:

- https://open.feishu.cn/llms.txt

Relevant entries:

- Feishu cards: https://open.feishu.cn/llms-docs/zh-CN/llms-feishu-card.txt
- Messaging: https://open.feishu.cn/llms-docs/zh-CN/llms-messaging.txt
- Events and callbacks: https://open.feishu.cn/llms-docs/zh-CN/llms-events-and-callbacks.txt
- Server-side SDK: https://open.feishu.cn/llms-docs/zh-CN/llms-server-side-sdk.txt
- Authentication and authorization: https://open.feishu.cn/llms-docs/zh-CN/llms-authenticate-and-authorize.txt

When a Feishu card component fails in real integration, check these docs before
changing renderer behavior.

## Known Lark Findings From Real Tests

These are observed against real Feishu/Lark APIs and must be respected until
official docs or later tests prove otherwise:

- A Lark Card JSON `form` element requires a non-empty `name`.
- The real card API rejected the tag `time_picker`. It accepts
  `picker_time` and `picker_datetime`, including their initial values.
- The real card API rejected `input_type: "number"` and `input_type: "email"`
  in the current form/input mapping with `invalid input type`. Keep the A2UI
  `TextField.variant` semantics, but render those two as Lark
  `input_type: "text"` until official docs or later real tests prove a better
  mapping.
- Official docs cap a Card JSON 2.0 card at 200 elements and components, five
  nested containers, and 30 KB per message request. `element_id` is optional but
  limited to 20 characters, so the renderer does not emit it.
- Pickers submit values with a UTC offset, such as `2024-04-01 +0800`, while
  `initial_date` accepts only `yyyy-MM-dd`, `initial_time` only `HH:mm`, and
  `initial_datetime` only `yyyy-MM-dd HH:mm`.
- Lark requires interactive component `name` values to be unique across the
  card. Do not render the same submit button both inside a `form` and again in
  an external action row.
- Node SDK message/event long connection works for bot DM messages and exposes
  `message.chat_id` in `im.message.receive_v1`.
- The current test DM chat id was discovered from a real message event; do not
  hard-code it into source code.

## Test Expectations

Offline unit tests must remain deterministic and fast:

- Validate every shipped template.
- Validate the generated Lark case matrix.
- Assert at least 50 Lark matrix cases.
- Assert every supported catalog component is covered.
- Assert generated form submits can normalize into A2UI `action`.

Real Lark integration tests must exercise the same matrix by sending real cards.
If a matrix case fails against the Lark API, treat it as useful feedback about
the renderer mapping or catalog subset, not as noise to hide.

## Callback Boundary

Never pass raw Lark callbacks to an LLM. Pass the normalized A2UI `action`. See
`docs/callbacks.md`.
