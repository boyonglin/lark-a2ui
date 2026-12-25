# lark-a2ui

Describe a card in plain words, let an AI agent build it, and reuse it in
Feishu/Lark with different data.

The agent writes a template from [A2UI](https://a2ui.org/) v1.0 components. This
library checks the template, fills it with data, compiles it to Lark Card JSON
2.0, and turns button clicks back into A2UI `action` events. It is not an
official A2UI renderer and supports a subset of the protocol; see
[docs/architecture.md](docs/architecture.md#protocol-coverage).

## Install

```bash
npm install https://github.com/boyonglin/lark-a2ui/releases/download/v0.2.2/lark-a2ui-0.2.2.tgz
```

The package is not on npm. Requires Node.js 20 or later, or Cloudflare Workers.

## Make A Card With An Agent

Give your agent the skill in [`skills/`](skills/SKILL.md), which the package
also includes. The folder works on its own and needs only Node.js. Then ask for
what you need:

> Make a card that asks a manager to approve a purchase. Show who is asking, the
> amount, and the reason. The manager can approve or reject and leave a comment.

The agent saves a JSON template. You can check and preview it yourself:

```bash
node skills/scripts/a2ui.js list skills/templates
node skills/scripts/a2ui.js check skills/templates/approval_request.json
node skills/scripts/a2ui.js render skills/templates/approval_request.json data.json
```

## What A Card Can Contain

- Layout: `Card`, `Row`, `Column`, `Box`, `Divider`
- Content: `Text`, `Table`, `Button`
- Input: `Form`, `TextField`, `ChoicePicker`, `DateTimeInput`, `PersonPicker`

[docs/catalog.md](docs/catalog.md) maps each component to its Lark element.
Images, file uploads, and charts are not supported.

Seven templates are included as starting points: purchase approval, event signup,
task list, leave request, room booking, repair request, and weekly sales. They
are in [`skills/templates/`](skills/templates).

## Use Templates In Code

```ts
import {
  extractLarkCallback,
  instantiateTemplate,
  normalizeCallback,
  renderSurface,
  SurfaceStore,
} from "lark-a2ui";

const store = new SurfaceStore();
store.applyMessages(instantiateTemplate(template, { surfaceId: "request_42", data }));
const { card } = renderSurface(store.getSurface("request_42"));
// Send `card` through the Lark API.

// After verifying the Lark event:
const { action } = normalizeCallback(
  store.getSurface("request_42"),
  extractLarkCallback(payload),
);
```

Call `validateTemplate` before saving a template. `instantiateTemplate` assumes
that it passed.

## Safety

Templates and messages usually come from a model, so they are treated as
untrusted. The library never runs code from them, enforces Lark's card limits,
shows HTML literally, allows only https targets in buttons and Markdown links,
and checks every submitted field before changing anything. It has no runtime
dependencies and uses no Node.js APIs.

Verifying Lark signatures, authorizing the operator, rejecting replays, and
storing templates and surfaces are the host application's job.

## Development

See [AGENTS.md](AGENTS.md).

## License

MIT. Based on
[danielwpz/lark-a2ui-renderer](https://github.com/danielwpz/lark-a2ui-renderer).
