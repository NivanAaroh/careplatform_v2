// Provider abstraction for the one agent execution engine. API keys are read from the server environment only.
import { fail } from "./http.ts";

export interface ChatMessage { role: "user" | "assistant"; content: string }
export interface Completion { text: string; inputTokens: number; outputTokens: number }

interface Provider {
  keyVar: string;
  modelsVar: string;
  defaultModels: string;
  call(key: string, model: string, system: string, messages: ChatMessage[]): Promise<Completion>;
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body), signal: AbortSignal.timeout(90_000),
    });
  } catch {
    return fail(502, "The AI provider could not be reached. Try again.");
  }
  if (!res.ok) {
    console.error(`AI provider returned ${res.status}`); // never log the request: it may hold health data
    return fail(502, `The AI provider rejected the request (status ${res.status}). Check the key and model.`);
  }
  return res.json();
}

const PROVIDERS: Record<string, Provider> = {
  anthropic: {
    keyVar: "ANTHROPIC_API_KEY",
    modelsVar: "ANTHROPIC_MODELS",
    defaultModels: "claude-sonnet-5-6,claude-haiku-5-5,claude-opus-5-6",
    async call(key, model, system, messages) {
      const base = process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com";
      const data = await post(`${base}/v1/messages`, { "x-api-key": key, "anthropic-version": "2023-06-01" },
        { model, system, messages, max_tokens: 4096 });
      const text = (data.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
      return { text, inputTokens: data.usage?.input_tokens ?? 0, outputTokens: data.usage?.output_tokens ?? 0 };
    },
  },
  openai: {
    keyVar: "OPENAI_API_KEY",
    modelsVar: "OPENAI_MODELS",
    defaultModels: "",
    async call(key, model, system, messages) {
      const base = process.env.OPENAI_BASE_URL || "https://api.openai.com";
      const data = await post(`${base}/v1/chat/completions`, { authorization: `Bearer ${key}` },
        { model, messages: [{ role: "system", content: system }, ...messages] });
      return { text: data.choices?.[0]?.message?.content ?? "", inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 };
    },
  },
};

export function listModels() {
  return Object.entries(PROVIDERS).flatMap(([provider, p]) =>
    (process.env[p.modelsVar] || p.defaultModels).split(",").map((m) => m.trim()).filter(Boolean)
      .map((model) => ({ provider, model, configured: Boolean(process.env[p.keyVar]) })));
}

export const isConfigured = (provider: string) => Boolean(PROVIDERS[provider] && process.env[PROVIDERS[provider].keyVar]);

export async function complete(provider: string, model: string, system: string, messages: ChatMessage[]): Promise<Completion> {
  if (!isConfigured(provider))
    fail(503, `Live AI is not configured. An administrator must set ${PROVIDERS[provider]?.keyVar ?? "a provider key"} on the server.`);
  const p = PROVIDERS[provider];
  const result = await p.call(process.env[p.keyVar]!, model, system, messages);
  if (!result.text) fail(502, "The AI provider returned no text. Try rephrasing the message.");
  return result;
}
