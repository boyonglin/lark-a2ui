import { isRecord } from "./json.js";
import { assertWithinLimit } from "./limits.js";
import type { RenderLimits } from "./limits.js";
import { readComponentRef } from "./surface.js";
import type { ComponentRef, SurfaceState } from "./types.js";

/** Components that carry no identity in the card, so repeating them is harmless. */
const REPEATABLE_TYPES = new Set(["Text", "Divider"]);

export function isInputComponent(type: string): boolean {
  return type === "TextField" || type === "MultipleChoice" || type === "DateTimeInput";
}

export function isMultiSelect(props: Record<string, unknown>): boolean {
  // Lark cannot cap a multi-select, so an explicit limit of 1 must render as single-select.
  if (props.maxAllowedSelections === 1) {
    return false;
  }
  if (props.variant === "checkbox" || props.variant === "chips") {
    return true;
  }
  if (props.variant === "radio" || props.variant === "select") {
    return false;
  }
  return typeof props.maxAllowedSelections === "number" && props.maxAllowedSelections > 1;
}

/** Ids of the components rendered beneath `ref`. Button labels are not separate nodes. */
export function readRenderedChildIds(ref: ComponentRef): string[] {
  const children = ref.props.children;
  const ids =
    isRecord(children) && Array.isArray(children.explicitList)
      ? children.explicitList.filter((id): id is string => typeof id === "string")
      : [];
  if (ref.type === "Form" && typeof ref.props.submit === "string") {
    ids.push(ref.props.submit);
  }
  return ids;
}

/** Collects every component reachable from `rootIds`. Safe on cyclic input. */
export function collectReachable(
  surface: SurfaceState,
  rootIds: string[],
): Map<string, ComponentRef> {
  const found = new Map<string, ComponentRef>();
  const pending = [...rootIds];
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    if (found.has(id)) {
      continue;
    }
    const ref = readComponentRef(surface, id);
    found.set(id, ref);
    pending.push(...readRenderedChildIds(ref));
  }
  return found;
}

/**
 * Checks that the tree is acyclic, within budget, and renders every
 * identity-bearing component once. Must run before any recursive rendering.
 */
export function assertRenderableTree(
  surface: SurfaceState,
  rootId: string,
  limits: RenderLimits,
): void {
  const ancestors = new Set<string>();
  const rendered = new Set<string>();
  const interactiveNames = new Set<string>();
  let visits = 0;

  const visit = (id: string, depth: number, insideForm: boolean): void => {
    if (ancestors.has(id)) {
      throw new Error(`Component cycle: ${[...ancestors, id].join(" -> ")}`);
    }
    visits += 1;
    assertWithinLimit(limits, "maxComponents", visits, "Surface renders too many components");
    assertWithinLimit(limits, "maxDepth", depth, `Component '${id}' is nested too deeply`);

    const ref = readComponentRef(surface, id);
    if (rendered.has(id) && !REPEATABLE_TYPES.has(ref.type)) {
      throw new Error(`Component '${id}' (${ref.type}) is rendered more than once`);
    }
    rendered.add(id);
    if (ref.type === "Form" && insideForm) {
      throw new Error(`Form '${id}' cannot be nested inside another Form`);
    }

    const name = readInteractiveName(ref);
    if (name != null) {
      if (interactiveNames.has(name)) {
        throw new Error(`Duplicate interactive name '${name}' on component '${id}'`);
      }
      interactiveNames.add(name);
    }

    ancestors.add(id);
    for (const childId of readRenderedChildIds(ref)) {
      visit(childId, depth + 1, insideForm || ref.type === "Form");
    }
    ancestors.delete(id);
  };
  visit(rootId, 1, false);
}

/** The Lark `name` this component renders with. Lark requires these to be unique per card. */
function readInteractiveName(ref: ComponentRef): string | null {
  if (ref.type === "Form" || ref.type === "Button") {
    return ref.id;
  }
  return isInputComponent(ref.type) && typeof ref.props.name === "string" ? ref.props.name : null;
}
