# Lark Card Catalog

Catalog id: `urn:a2ui:catalog:lark-card:v1_0`

`src/v1_0/catalog.ts` is the source. `pnpm build` generates
[catalog.json](../catalogs/lark-card/v1_0/catalog.json) from it. Component usage
is described in
[skills/references/protocol.md](../skills/references/protocol.md).

| Component | Lark element |
| --- | --- |
| `Card` | Card header and body |
| `Text` | `markdown`, with `<` escaped |
| `Column` | Body elements, or a one-column `column_set` when `gap` is set |
| `Row` | `column_set` with equal columns |
| `Box` | One-column `column_set` with background and padding |
| `Divider` | `hr` |
| `Button` | `button` with a `callback` or `open_url` behavior |
| `Form` | `form` |
| `TextField` | `input` |
| `ChoicePicker` | `select_static` or `multi_select_static` |
| `DateTimeInput` | `date_picker`, `picker_time`, or `picker_datetime` |
| `PersonPicker` | `select_person` or `multi_select_person` |
| `Table` | `table` |

Lark accepts forms and tables only at the top level of the card. `Column`, `Row`,
and `Box` containers around a `Form` or `Table` are therefore dropped, and their
children are placed one below another.
