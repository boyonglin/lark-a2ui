export const PROTOCOL_VERSION = "1.0";
export const CALLBACK_ENVELOPE_VERSION = "v1_0";

/** Component-specific properties sit next to `id` and `component`. */
export interface A2uiComponent {
  id: string;
  component: string;
  [property: string]: unknown;
}

export interface CreateSurfaceMessage {
  version: typeof PROTOCOL_VERSION;
  createSurface: {
    surfaceId: string;
    catalogId: string;
    components?: A2uiComponent[];
    dataModel?: Record<string, unknown>;
  };
}

export interface UpdateComponentsMessage {
  version: typeof PROTOCOL_VERSION;
  updateComponents: { surfaceId: string; components: A2uiComponent[] };
}

export interface UpdateDataModelMessage {
  version: typeof PROTOCOL_VERSION;
  updateDataModel: { surfaceId: string; path?: string; value: unknown };
}

export interface DeleteSurfaceMessage {
  version: typeof PROTOCOL_VERSION;
  deleteSurface: { surfaceId: string };
}

export type A2uiMessage =
  CreateSurfaceMessage | UpdateComponentsMessage | UpdateDataModelMessage | DeleteSurfaceMessage;

export interface SurfaceState {
  surfaceId: string;
  components: Map<string, A2uiComponent>;
  dataModel: unknown;
}

export interface CallbackEnvelope {
  __a2ui_lark: typeof CALLBACK_ENVELOPE_VERSION;
  surfaceId: string;
  /** Rendered instance. Differs from the component id only inside a repeated list. */
  instanceId: string;
  actionName: string;
}

export interface NormalizedCallbackInput {
  envelope: CallbackEnvelope;
  submittedValues?: Record<string, unknown>;
  timestamp?: string;
  operator?: Record<string, unknown>;
}

export interface A2uiActionEvent {
  version: typeof PROTOCOL_VERSION;
  action: {
    name: string;
    surfaceId: string;
    sourceComponentId: string;
    timestamp: string;
    context: Record<string, unknown>;
    userMessage?: string;
  };
}

export interface RenderWarning {
  code: "UNRESOLVED_BINDING" | "UNSENT_INPUT" | "TIME_OFFSET_IGNORED" | "SELECTION_NOT_SHOWN";
  message: string;
  componentId: string;
}

export interface RenderResult {
  surfaceId: string;
  card: Record<string, unknown>;
  callbackBindings: CallbackEnvelope[];
  warnings: RenderWarning[];
}
