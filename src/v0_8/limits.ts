/**
 * Rendering budget. Generated UI is untrusted input, so these are enforced in
 * code rather than left to prompt instructions.
 */
export interface RenderLimits {
  /** Component visits while walking the tree from the root. */
  maxComponents: number;
  /** A2UI component nesting depth. Bounds recursion. */
  maxDepth: number;
  /** Tagged nodes in the rendered card. Lark Card JSON 2.0 allows 200. */
  maxCardElements: number;
  /** Nested Lark containers in the rendered card. Lark allows 5. */
  maxContainerDepth: number;
  /** UTF-8 size of the card as an escaped message `content`. Lark allows 30 KB per request. */
  maxCardBytes: number;
  /** Options in one MultipleChoice. */
  maxOptions: number;
  /** Characters in one resolved text value. */
  maxTextLength: number;
}

export const DEFAULT_RENDER_LIMITS: Readonly<RenderLimits> = Object.freeze({
  maxComponents: 200,
  maxDepth: 20,
  maxCardElements: 200,
  maxContainerDepth: 5,
  maxCardBytes: 30_000,
  maxOptions: 100,
  maxTextLength: 10_000,
});

/** Nesting bound for data-model values. Not configurable: it only prevents stack overflow. */
export const MAX_DATA_DEPTH = 32;

export class RenderLimitError extends Error {
  constructor(
    readonly limit: keyof RenderLimits,
    readonly maximum: number,
    message: string,
  ) {
    super(`${message} (${limit}: ${maximum})`);
    this.name = "RenderLimitError";
  }
}

export function resolveLimits(overrides: Partial<RenderLimits> = {}): RenderLimits {
  const limits = { ...DEFAULT_RENDER_LIMITS };
  for (const key of Object.keys(limits) as (keyof RenderLimits)[]) {
    const value = overrides[key];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== "number" || !(value > 0)) {
      throw new Error(`Render limit '${key}' must be a positive number`);
    }
    limits[key] = value;
  }
  return limits;
}

export function assertWithinLimit(
  limits: RenderLimits,
  limit: keyof RenderLimits,
  actual: number,
  message: string,
): void {
  if (actual > limits[limit]) {
    throw new RenderLimitError(limit, limits[limit], message);
  }
}
