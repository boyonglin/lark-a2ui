/** Minimal Lark OpenAPI client for integration tests. Never logs credentials. */
export interface LarkApiConfig {
  baseUrl: string;
  appId: string;
  appSecret: string;
}

export async function fetchTenantAccessToken(config: LarkApiConfig): Promise<string> {
  const body = await postJson(
    `${config.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
    {},
    { app_id: config.appId, app_secret: config.appSecret },
  );
  if (typeof body.tenant_access_token !== "string") {
    throw new Error("Lark auth response did not contain tenant_access_token");
  }
  return body.tenant_access_token;
}

export async function sendInteractiveCard(
  config: LarkApiConfig,
  token: string,
  chatId: string,
  card: Record<string, unknown>,
): Promise<string> {
  const body = await postJson(
    `${config.baseUrl}/open-apis/im/v1/messages?receive_id_type=chat_id`,
    { authorization: `Bearer ${token}` },
    { receive_id: chatId, msg_type: "interactive", content: JSON.stringify(card) },
  );
  const data = body.data as { message_id?: unknown } | undefined;
  if (typeof data?.message_id !== "string") {
    throw new Error("Lark send response did not contain message_id");
  }
  return data.message_id;
}

/** Lark can report a failure with HTTP 200, so success also requires `code: 0`. */
async function postJson(
  url: string,
  headers: Record<string, string>,
  payload: unknown,
): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
    body: JSON.stringify(payload),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || body.code !== 0) {
    throw new Error(
      `Lark API ${new URL(url).pathname} failed: HTTP ${response.status}, code ${String(body.code)}, ${String(body.msg)}`,
    );
  }
  return body;
}
