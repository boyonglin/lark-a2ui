export const DEFAULT_RENDER_LIMITS = Object.freeze({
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
    limit;
    maximum;
    constructor(limit, maximum, message) {
        super(`${message} (${limit}: ${maximum})`);
        this.limit = limit;
        this.maximum = maximum;
        this.name = "RenderLimitError";
    }
}
export function resolveLimits(overrides = {}) {
    const limits = { ...DEFAULT_RENDER_LIMITS };
    for (const key of Object.keys(limits)) {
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
export function assertWithinLimit(limits, limit, actual, message) {
    if (actual > limits[limit]) {
        throw new RenderLimitError(limit, limits[limit], message);
    }
}
