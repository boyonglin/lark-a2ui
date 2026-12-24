import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "vitest";
import "./load-integration-env.js";

import type { CardTemplate } from "../../src/v1_0/index.js";
import { buildCatalog, formatValidationIssues, validateTemplate } from "../../src/v1_0/index.js";

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

const MAX_ATTEMPTS = 3;
const shouldRun = process.env.RUN_A2UI_LLM_INTEGRATION === "1";
const readSkill = (path: string) =>
  readFileSync(new URL(`../../skills/${path}`, import.meta.url), "utf8");

const instructions: { instruction: string; components: string[]; parameters: string[] }[] = [
  {
    instruction: "做一張請假申請卡片，讓主管可以核准或退回，並填寫原因。",
    components: ["Card", "Form", "ChoicePicker", "TextField", "Button"],
    parameters: ["string"],
  },
  {
    instruction: "I want a card I can reuse every Monday that lists each project with its status.",
    components: ["Card", "Text"],
    parameters: ["array"],
  },
  {
    instruction: "做一張會議邀約卡片：顯示會議主題，讓對方選日期時間與想討論的議題（可複選）。",
    components: ["Form", "DateTimeInput", "ChoicePicker", "Button"],
    parameters: ["string"],
  },
];

describe.skipIf(!shouldRun)("a model turns an instruction into a reusable template", () => {
  test.each(instructions)(
    "$instruction",
    async ({ instruction, components, parameters }) => {
      const template = await authorTemplate(instruction);
      const used = new Set(template.components.map(({ component }) => component));
      const types = Object.values(template.parameters).map(({ type }) => type as string);
      assert.deepEqual(
        components.filter((type) => !used.has(type)),
        [],
        "missing components",
      );
      assert.deepEqual(
        parameters.filter((type) => !types.includes(type)),
        [],
        "missing parameters",
      );
    },
    240_000,
  );
});

/** Feeds validation errors back to the model, as an agent using the skill would. */
async function authorTemplate(instruction: string): Promise<CardTemplate> {
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: [
        readSkill("SKILL.md"),
        readSkill("references/protocol.md"),
        `Catalog:\n${JSON.stringify(buildCatalog())}`,
        `Example:\n${readSkill("templates/approval_request.json")}`,
        "Reply with the template JSON only.",
      ].join("\n\n"),
    },
    { role: "user", content: instruction },
  ];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const reply = await generateWithLlm(messages);
    const errors = readErrors(reply);
    if (errors === null) {
      console.log(`valid after ${attempt} attempt(s)\n${reply}`);
      return parseReply(reply) as CardTemplate;
    }
    console.log(`attempt ${attempt} was rejected\n${errors}`);
    messages.push(
      { role: "assistant", content: reply },
      { role: "user", content: `Fix these problems and reply with the full JSON:\n${errors}` },
    );
  }
  throw new Error(`No valid template after ${MAX_ATTEMPTS} attempts`);
}

function readErrors(reply: string): string | null {
  try {
    const { ok, issues } = validateTemplate(parseReply(reply));
    return ok ? null : formatValidationIssues(issues);
  } catch (error) {
    return `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`;
  }
}

function parseReply(reply: string): unknown {
  return JSON.parse(/```(?:json)?\s*([\s\S]*?)```/i.exec(reply)?.[1] ?? reply);
}

async function generateWithLlm(messages: ChatMessage[]): Promise<string> {
  const apiKey = requireEnv("A2UI_LLM_API_KEY");
  const model = requireEnv("A2UI_LLM_MODEL");
  const endpoint =
    process.env.A2UI_LLM_CHAT_COMPLETIONS_URL ??
    `${(process.env.A2UI_LLM_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "")}/chat/completions`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      messages,
    }),
  });

  const body = (await response.json()) as unknown;
  if (!response.ok) {
    throw new Error(`LLM request failed with ${response.status}: ${JSON.stringify(body)}`);
  }

  const content = readChatCompletionContent(body);
  if (content == null || content.trim().length === 0) {
    throw new Error(`LLM response did not contain message content: ${JSON.stringify(body)}`);
  }
  return content;
}

function readChatCompletionContent(value: unknown): string | null {
  if (!isRecord(value) || !Array.isArray(value.choices)) {
    return null;
  }
  const choice = value.choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) {
    return null;
  }
  const content = choice.message.content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : ""))
      .join("");
  }
  return null;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value == null || value.length === 0) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}
