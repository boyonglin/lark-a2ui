import { isInputComponent } from "./catalog.js";
import type { Scope } from "./expression.js";
import { ROOT_SCOPE, resolvePath } from "./expression.js";
import { getJsonPointer, isRecord } from "./json.js";
import type { RenderLimits } from "./limits.js";
import { assertWithinLimit } from "./limits.js";
import type { A2uiComponent, SurfaceState } from "./types.js";

/** One rendered occurrence of a component, bound to its data scope. */
export interface ComponentInstance {
  /** Unique per card: list items append `-<index>`, which ids cannot contain. Used as the Lark `name`. */
  id: string;
  component: A2uiComponent;
  scope: Scope;
  children: ComponentInstance[];
  submit?: ComponentInstance;
}

type FormPosition = "outside" | "field" | "submit";

interface Placement {
  scope: Scope;
  /** Appended to component ids so that every list item gets its own. */
  suffix: string;
  parentType: string;
  form: FormPosition;
}

/** Components that carry no identity in the card, so repeating them is harmless. */
const REPEATABLE_TYPES = new Set(["Text", "Divider"]);

export function readComponent(surface: SurfaceState, id: string): A2uiComponent {
  const component = surface.components.get(id);
  if (component == null) {
    throw new Error(`Unknown component '${id}' in surface '${surface.surfaceId}'`);
  }
  return component;
}

/**
 * Expands the component list into the tree to render, repeating list items.
 * Rejects cycles, misplaced components, and anything over budget.
 */
export function expandSurface(surface: SurfaceState, limits: RenderLimits): ComponentInstance {
  const ancestors: string[] = [];
  const usedIds = new Set<string>();
  let visits = 0;

  const visit = (componentId: string, placement: Placement): ComponentInstance => {
    if (ancestors.includes(componentId)) {
      throw new Error(`Component cycle: ${[...ancestors, componentId].join(" -> ")}`);
    }
    visits += 1;
    assertWithinLimit(limits, "maxComponents", visits, "Surface renders too many components");
    const depth = ancestors.length + 1;
    assertWithinLimit(limits, "maxDepth", depth, `Component '${componentId}' is nested too deeply`);

    const component = readComponent(surface, componentId);
    const type = component.component;
    const id = `${componentId}${placement.suffix}`;
    assertPlacement(component, placement);
    if (!REPEATABLE_TYPES.has(type)) {
      if (usedIds.has(id)) {
        throw new Error(`Component '${id}' (${type}) is rendered more than once`);
      }
      usedIds.add(id);
    }

    ancestors.push(componentId);
    const inner: Placement = {
      ...placement,
      parentType: type,
      form: type === "Form" ? "field" : placement.form,
    };
    const instance: ComponentInstance = {
      id,
      component,
      scope: placement.scope,
      children: Array.isArray(component.children)
        ? component.children.map((childId: string) => visit(childId, inner))
        : visitItems(component.children, inner),
    };
    if (type === "Form") {
      instance.submit = visit(component.submit as string, { ...inner, form: "submit" });
    }
    ancestors.pop();
    return instance;
  };

  const visitItems = (children: unknown, placement: Placement): ComponentInstance[] => {
    if (!isRecord(children)) {
      return [];
    }
    const { componentId, path } = children as { componentId: string; path: string };
    const listPath = resolvePath(path, placement.scope);
    const items = getJsonPointer(surface.dataModel, listPath) ?? [];
    if (!Array.isArray(items)) {
      throw new Error(`List path '${path}' must point to a list`);
    }
    return items.map((_, index) =>
      visit(componentId, {
        ...placement,
        scope: { path: `${listPath}/${index}`, index },
        suffix: `${placement.suffix}-${index}`,
      }),
    );
  };

  return visit("root", {
    scope: ROOT_SCOPE,
    suffix: "",
    parentType: "Surface",
    form: "outside",
  });
}

export function* walkInstances(root: ComponentInstance): Generator<ComponentInstance> {
  yield root;
  for (const child of root.children) {
    yield* walkInstances(child);
  }
  if (root.submit != null) {
    yield* walkInstances(root.submit);
  }
}

function assertPlacement(
  { id, component: type }: A2uiComponent,
  { parentType, form }: Placement,
): void {
  if (type === "Card" && parentType !== "Surface") {
    throw new Error(`Card '${id}' can only be the root component`);
  }
  if (form === "submit" && type !== "Button") {
    throw new Error(`Form.submit '${id}' must be a Button`);
  }
  if (form === "field" && type === "Button") {
    throw new Error(`Button '${id}' cannot be in Form.children; use Form.submit`);
  }
  if (form !== "outside" && type === "Table") {
    throw new Error(`Table '${id}' cannot be inside a Form`);
  }
  if (form !== "outside" && type === "Form") {
    throw new Error(`Form '${id}' cannot be nested inside another Form`);
  }
  if (form === "outside" && isInputComponent(type)) {
    throw new Error(`${type} '${id}' must be inside Form.children`);
  }
}
