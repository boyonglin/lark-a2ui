import type {
  A2uiActionEvent,
  A2uiComponent,
  CreateSurfaceMessage,
  SurfaceState,
} from "../../src/v1_0/index.js";
import {
  extractLarkCallback,
  LARK_CARD_CATALOG_ID,
  normalizeCallback,
  renderSurface,
  SurfaceStore,
  validateA2uiMessages,
} from "../../src/v1_0/index.js";

type Props = Record<string, unknown>;

export function component(type: string, id: string, props: Props = {}): A2uiComponent {
  return { id, component: type, ...props };
}
export const text = (id: string, value: unknown = id) => component("Text", id, { text: value });
export const column = (id: string, children: unknown, props: Props = {}) =>
  component("Column", id, { children, ...props });
export const row = (id: string, children: unknown, props: Props = {}) =>
  component("Row", id, { children, ...props });
export const button = (id: string, context: Props = {}, props: Props = {}) =>
  component("Button", id, { child: "label", action: { event: { name: id, context } }, ...props });
export const form = (id: string, children: string[], submit: string) =>
  component("Form", id, { children, submit });
export const field = (type: string, id: string, props: Props = {}) =>
  component(type, id, { label: id, value: { "@path": `/form/${id}` }, ...props });
export const choice = (id: string, values: string[], props: Props = {}) =>
  field("ChoicePicker", id, {
    options: values.map((value) => ({ label: value.toUpperCase(), value })),
    ...props,
  });

export function createSurface(
  components: A2uiComponent[],
  dataModel: Props = {},
): CreateSurfaceMessage {
  return {
    version: "1.0",
    createSurface: { surfaceId: "s", catalogId: LARK_CARD_CATALOG_ID, components, dataModel },
  };
}

export function validate(components: A2uiComponent[], dataModel: Props = {}) {
  return validateA2uiMessages([createSurface(components, dataModel)]);
}

export function load(components: A2uiComponent[], dataModel: Props = {}): SurfaceState {
  const store = new SurfaceStore();
  store.applyMessages(createSurface(components, dataModel));
  return store.getSurface("s");
}

/** Clicks a rendered button through the same path a real Lark callback takes. */
export function click(surface: SurfaceState, name: string, formValue?: Props): A2uiActionEvent {
  const envelope = renderSurface(surface).callbackBindings.find(
    (binding) => binding.instanceId === name,
  );
  return normalizeCallback(
    surface,
    extractLarkCallback({
      event: { action: { tag: "button", name, value: envelope, form_value: formValue } },
    }),
  );
}

export interface LarkElement {
  tag: string;
  name?: string;
  [property: string]: unknown;
}

/** Lists every tagged element in a rendered card. */
export function listElements(value: unknown): LarkElement[] {
  if (Array.isArray(value)) {
    return value.flatMap(listElements);
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }
  const nested = Object.values(value).flatMap(listElements);
  return "tag" in value ? [value as LarkElement, ...nested] : nested;
}

export function findElement(surface: SurfaceState, name: string): LarkElement | undefined {
  return listElements(renderSurface(surface).card).find((element) => element.name === name);
}

/** Valid answers for every field in the card, in the format Lark submits. */
export function buildFormValue(surface: SurfaceState): Props {
  const samples: Record<string, (element: LarkElement) => unknown> = {
    input: (element) => element.default_value ?? "7",
    select_static: (element) => (element.options as { value: string }[])[0]?.value,
    select_person: () => "ou_a",
    multi_select_person: () => ["ou_a", "ou_b"],
    multi_select_static: (element) => (element.options as { value: string }[]).map((o) => o.value),
    date_picker: () => "2026-05-07 +0800",
    picker_time: () => "09:30 +0800",
    picker_datetime: () => "2026-05-07 09:30 +0800",
  };
  return Object.fromEntries(
    listElements(renderSurface(surface).card).flatMap((element) => {
      const sample = samples[element.tag];
      return sample === undefined ? [] : [[element.name, sample(element)]];
    }),
  );
}
