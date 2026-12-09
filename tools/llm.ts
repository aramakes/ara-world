// Minimal client for the local LM Studio server (OpenAI-compatible).
import { Agent, setGlobalDispatcher } from 'undici';

// The reasoning model can think for many minutes before the first byte; fetch's default 300 s header timeout
// would abort those requests and throw the work away.
setGlobalDispatcher(new Agent({ headersTimeout: 0, bodyTimeout: 0, connectTimeout: 30_000 }));
// LLM_URL points at the server (put it in .env.llm, which git ignores); the default is LM Studio on this computer.
export const BASE = (process.env.LLM_URL ?? 'http://localhost:1234/v1').replace(/\/$/, '');
export const MODEL = process.env.LLM_MODEL ?? 'qwen/qwen3.8-27b';
export const VISION_MODEL = process.env.LLM_VISION_MODEL ?? 'qwen/qwen3.8-27b';

export type Message = { role: 'system' | 'user' | 'assistant'; content: string | unknown[] };

type ChatBody = {
  choices?: { finish_reason?: string; message?: { content?: string; reasoning_content?: string } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  };
  timings?: Record<string, number>;
  error?: unknown;
};

/** One POST to /chat/completions with the shared headers and body shape; throws on HTTP errors. */
async function postChat(payload: Record<string, unknown>): Promise<ChatBody> {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    // A bearer key only when LLM_API_KEY is set: LM Studio on :1234 and ara-brain-evo-x2 on :8080 both accept none.
    headers: { 'Content-Type': 'application/json', ...(process.env.LLM_API_KEY ? { Authorization: `Bearer ${process.env.LLM_API_KEY}` } : {}) },
    body: JSON.stringify({ model: MODEL, temperature: 0.7, max_tokens: 24000, ...payload }),
  });
  if (!res.ok) throw new Error(`model: HTTP ${res.status} ${await res.text()}`);
  return (await res.json()) as ChatBody;
}

/** Ask the model; waits and retries while the server is unreachable or the model is being (re)loaded. */
export async function chat(messages: Message[], opts: { model?: string; maxTokens?: number; temperature?: number } = {}): Promise<string> {
  for (let tries = 1; ; tries++) {
    try {
      return await chatOnce(messages, opts);
    } catch (e) {
      const msg = (e as Error).message;
      const transient = /unloaded|loading|fetch failed|ECONNRESET|terminated|HTTP 5\d\d|empty reply/i.test(msg);
      if (!transient || tries >= 6) throw e;
      console.log(`  (server: ${msg.slice(0, 80)}; retrying in 30s)`);
      await new Promise((r) => setTimeout(r, 30_000));
    }
  }
}

async function chatOnce(messages: Message[], opts: { model?: string; maxTokens?: number; temperature?: number }): Promise<string> {
  const body = await postChat({
    model: opts.model ?? MODEL,
    messages,
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? Number(process.env.LLM_MAX_TOKENS ?? 24000),
  });
  const choice = body.choices?.[0];
  const content = String(choice?.message?.content ?? '');
  if (content.trim() === '') {
    const u = body.usage;
    // A thinking model can spend the whole budget on reasoning before any answer arrives: retrying the same
    // request would burn six 30 s waits for the same truncation, so say what to raise instead.
    if (choice?.finish_reason === 'length')
      throw new Error(`model: max_tokens ${opts.maxTokens ?? Number(process.env.LLM_MAX_TOKENS ?? 24000)} used up by reasoning with no answer yet (raise LLM_MAX_TOKENS or maxTokens)`);
    throw new Error(`empty reply (finish ${choice?.finish_reason}, ${u?.completion_tokens} tokens, ${u?.completion_tokens_details?.reasoning_tokens} reasoning${body.error ? `, error ${JSON.stringify(body.error)}` : ''})`);
  }
  return content;
}

export type ChatOpts = { model?: string; maxTokens?: number; temperature?: number; seed?: number; thinking?: boolean };

/** The whole reply: the answer, any thinking text, why it stopped and what it cost. */
export type ChatResult = {
  content: string;
  reasoning: string;
  finishReason?: string;
  usage?: { promptTokens?: number; completionTokens?: number; reasoningTokens?: number; cachedTokens?: number };
  /** llama.cpp's own timings (prompt_per_second, predicted_per_second, …) when the server sends them. */
  timings?: Record<string, number>;
  seconds: number;
};

/** Ask the model and keep everything, for measuring: thinking text, finish reason, token usage and seconds.
 *  Unlike chat(), an empty or truncated answer is a result to record, not a transient failure to retry —
 *  only an unreachable server or a reloading model is retried. */
export async function chatFull(messages: Message[], opts: ChatOpts = {}): Promise<ChatResult> {
  for (let tries = 1; ; tries++) {
    const t0 = Date.now();
    try {
      const body = await postChat({
        model: opts.model ?? MODEL,
        messages,
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens ?? Number(process.env.LLM_MAX_TOKENS ?? 24000),
        ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
        // Qwen4 thinks by default; enable_thinking:false asks for the direct answer (decision 0009).
        ...(opts.thinking === false ? { chat_template_kwargs: { enable_thinking: false } } : {}),
      });
      const choice = body.choices?.[0];
      const content = String(choice?.message?.content ?? '');
      // A thinking model can spend the whole budget on reasoning before any answer arrives: retrying the same
      // request would burn six 30 s waits for the same truncation, so say what to raise instead.
      if (content.trim() === '' && choice?.finish_reason === 'length')
        throw new Error(`model: max_tokens ${opts.maxTokens ?? Number(process.env.LLM_MAX_TOKENS ?? 24000)} used up by reasoning with no answer yet (raise maxTokens or set thinking:false)`);
      const u = body.usage;
      return {
        content,
        reasoning: String(choice?.message?.reasoning_content ?? ''),
        finishReason: choice?.finish_reason,
        usage: u && {
          promptTokens: u.prompt_tokens,
          completionTokens: u.completion_tokens,
          reasoningTokens: u.completion_tokens_details?.reasoning_tokens,
          cachedTokens: u.prompt_tokens_details?.cached_tokens,
        },
        timings: body.timings,
        seconds: (Date.now() - t0) / 1000,
      };
    } catch (e) {
      const msg = (e as Error).message;
      const transient = /unloaded|loading|fetch failed|ECONNRESET|terminated|HTTP 5\d\d/i.test(msg);
      if (!transient || tries >= 6) throw e;
      console.log(`  (server: ${msg.slice(0, 80)}; retrying in 30s)`);
      await new Promise((r) => setTimeout(r, 30_000));
    }
  }
}

/** Reply text without thinking or code fences. */
export const clean = (reply: string): string => reply.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json|svg)?/g, '');

/** The JSON value (array or object) in a reply, or null. */
export function parseJson(reply: string, shape: 'array' | 'object' = 'array'): unknown {
  const text = clean(reply);
  const [open, close] = shape === 'array' ? ['[', ']'] : ['{', '}'];
  const start = text.indexOf(open);
  const end = text.lastIndexOf(close);
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}
