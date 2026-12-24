import { ROOT_SCOPE, resolvePath } from "./expression.js";
import { getJsonPointer, setJsonPointer } from "./json.js";
/** Holds active surfaces. Validate messages before applying them. */
export class SurfaceStore {
    surfaces = new Map();
    applyMessages(messages) {
        for (const message of Array.isArray(messages) ? messages : [messages]) {
            this.applyMessage(message);
        }
    }
    getSurface(surfaceId) {
        const surface = this.surfaces.get(surfaceId);
        if (surface == null) {
            throw new Error(`Unknown surface '${surfaceId}'; send createSurface first`);
        }
        return surface;
    }
    applyMessage(message) {
        if ("createSurface" in message) {
            const { surfaceId, components = [], dataModel = {} } = message.createSurface;
            if (this.surfaces.has(surfaceId)) {
                throw new Error(`Surface '${surfaceId}' already exists; delete it first`);
            }
            this.surfaces.set(surfaceId, { surfaceId, dataModel, components: indexById(components) });
        }
        else if ("updateComponents" in message) {
            const { surfaceId, components } = message.updateComponents;
            const surface = this.getSurface(surfaceId);
            surface.components = new Map([...surface.components, ...indexById(components)]);
        }
        else if ("updateDataModel" in message) {
            const { surfaceId, path = "/", value } = message.updateDataModel;
            const surface = this.getSurface(surfaceId);
            surface.dataModel = updateData(surface.dataModel, resolvePath(path, ROOT_SCOPE), value);
        }
        else {
            this.surfaces.delete(message.deleteSurface.surfaceId);
        }
    }
}
function indexById(components) {
    return new Map(components.map((component) => [component.id, component]));
}
/** A `null` value removes the key. List items keep their position and become `null`. */
function updateData(dataModel, pointer, value) {
    if (value !== null) {
        return setJsonPointer(dataModel, pointer, value);
    }
    if (pointer === "") {
        return {};
    }
    if (getJsonPointer(dataModel, pointer) === undefined) {
        return dataModel;
    }
    const separator = pointer.lastIndexOf("/");
    const parentPointer = pointer.slice(0, separator);
    const parent = getJsonPointer(dataModel, parentPointer);
    if (Array.isArray(parent)) {
        return setJsonPointer(dataModel, pointer, null);
    }
    const key = pointer
        .slice(separator + 1)
        .replace(/~1/g, "/")
        .replace(/~0/g, "~");
    const remaining = Object.entries(parent).filter(([name]) => name !== key);
    return setJsonPointer(dataModel, parentPointer, Object.fromEntries(remaining));
}
