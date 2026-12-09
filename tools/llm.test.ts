import { afterEach, describe, expect, it, vi } from 'vitest';
import { chat, chatFull, type Message } from './llm.ts';

const msg: Message[] = [{ role: 'user', content: 'hello' }];

/** A /chat/completions response with one choice and usage, as postChat sees it. */
const completion = (choice: Record<string, unknown>, usage: Record<string, unknown> = {}) => ({
  ok: true as const,
  json: async () => ({ choices: [choice], usage }),
});

const truncated = () => completion({ finish_reason: 'length', message: { content: '', reasoning_content: 'thinking…' } }, { completion_tokens: 24000, completion_tokens_details: { reasoning_tokens: 24000 } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('chat(): fail fast when reasoning eats max_tokens (ara-driving b829ea9 port)', () => {
  it('throws the raise-maxTokens error on finish_reason length with empty content, after one call', async () => {
    vi.stubEnv('LLM_MAX_TOKENS', '24000');
    const fetchMock = vi.fn().mockResolvedValue(truncated());
    vi.stubGlobal('fetch', fetchMock);
    await expect(chat(msg)).rejects.toThrow('model: max_tokens 24000 used up by reasoning with no answer yet (raise LLM_MAX_TOKENS or maxTokens)');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('names the maxTokens option when the caller set it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(truncated());
    vi.stubGlobal('fetch', fetchMock);
    await expect(chat(msg, { maxTokens: 512 })).rejects.toThrow('model: max_tokens 512 used up by reasoning with no answer yet');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('still retries a plain empty reply as transient, so only length truncation fails fast', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(completion({ finish_reason: 'stop', message: { content: '   ' } }));
    vi.stubGlobal('fetch', fetchMock);
    const p = chat(msg);
    const rejection = expect(p).rejects.toThrow(/empty reply \(finish stop/);
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(30_000);
    await rejection;
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('returns the content on a normal reply', async () => {
    const fetchMock = vi.fn().mockResolvedValue(completion({ finish_reason: 'stop', message: { content: 'hi there' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(chat(msg)).resolves.toBe('hi there');
  });
});

describe('chatFull(): keeps the same fail-fast', () => {
  it('throws instead of recording a length truncation with no answer', async () => {
    const fetchMock = vi.fn().mockResolvedValue(truncated());
    vi.stubGlobal('fetch', fetchMock);
    await expect(chatFull(msg)).rejects.toThrow(/max_tokens \d+ used up by reasoning/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});