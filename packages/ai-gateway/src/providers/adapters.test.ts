import { describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../errors';
import { GeminiTextGenerator } from './gemini';
import { GeminiEmbedder } from './gemini-embedder';
import { GroqSpeechToText, GroqTextGenerator } from './groq';
import { OllamaTextGenerator, WhisperCppSpeechToText } from './local';

function respond(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  return vi.fn((_url: string | URL | Request, _init?: RequestInit) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
      }),
    ),
  );
}

const request = { system: 'sys', prompt: 'hello', json: true, maxOutputTokens: 100 };
const chat = {
  choices: [{ message: { content: '{"ok":true}' } }],
  usage: { prompt_tokens: 7, completion_tokens: 3 },
};

async function failureOf(promise: Promise<unknown>): Promise<ProviderError> {
  const error: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProviderError);
  return error as ProviderError;
}

describe('provider adapters (stubbed network)', () => {
  it('Groq LLM sends the key in a header, asks for JSON and reads token usage', async () => {
    const fetchStub = respond(200, chat);
    const groq = new GroqTextGenerator({
      id: 'groq_llm',
      model: 'm',
      apiKey: 'k',
      fetch: fetchStub,
    });
    const result = await groq.generate(request);
    expect(result).toEqual({ text: '{"ok":true}', tokensIn: 7, tokensOut: 3 });
    const [url, init] = fetchStub.mock.calls[0] ?? [];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer k');
    expect(JSON.parse(init?.body as string)).toMatchObject({
      response_format: { type: 'json_object' },
      max_tokens: 100,
    });
  });

  it('Gemini keeps the key out of the URL', async () => {
    const fetchStub = respond(200, {
      candidates: [{ content: { parts: [{ text: 'hi' }] } }],
      usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1 },
    });
    const gemini = new GeminiTextGenerator({
      id: 'gemini_lite',
      model: 'g',
      apiKey: 'secret',
      fetch: fetchStub,
    });
    expect(await gemini.generate({ ...request, json: false })).toEqual({
      text: 'hi',
      tokensIn: 4,
      tokensOut: 1,
    });
    const [url, init] = fetchStub.mock.calls[0] ?? [];
    expect(url).not.toContain('secret');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('secret');
  });

  it('Gemini embeds in one batch, prefixes by kind and returns unit vectors', async () => {
    const fetchStub = respond(200, { embeddings: [{ values: [3, 4] }, { values: [0, 2] }] });
    const embedder = new GeminiEmbedder({
      id: 'gemini_embed',
      model: 'e',
      apiKey: 'secret',
      dimensions: 2,
      fetch: fetchStub,
    });
    expect(embedder.local).toBe(false);
    const { vectors } = await embedder.embed(['a', 'b'], 'query');
    expect(vectors).toEqual([
      [0.6, 0.8],
      [0, 1],
    ]);
    const [url, init] = fetchStub.mock.calls[0] ?? [];
    expect(url).toMatch(/models\/e:batchEmbedContents$/);
    const body = JSON.parse(init?.body as string) as { requests: unknown[] };
    expect(body.requests).toHaveLength(2);
    expect(body.requests[0]).toEqual({
      model: 'models/e',
      content: { parts: [{ text: 'task: search result | query: a' }] },
      outputDimensionality: 2,
    });
  });

  it('Gemini embedding rejects vectors that would not fit the database column', async () => {
    const embedder = new GeminiEmbedder({
      id: 'gemini_embed',
      model: 'e',
      apiKey: 'k',
      dimensions: 3,
      fetch: respond(200, { embeddings: [{ values: [1, 0] }] }),
    });
    expect((await failureOf(embedder.embed(['a'], 'passage'))).kind).toBe('unavailable');
  });

  it('Groq STT posts multipart audio and returns the text', async () => {
    const fetchStub = respond(200, { text: ' hello world ', language: 'en' });
    const stt = new GroqSpeechToText({ id: 'groq_stt', model: 'w', apiKey: 'k', fetch: fetchStub });
    const result = await stt.transcribe(
      { data: new Uint8Array([1, 2, 3]), mimeType: 'audio/webm', durationSeconds: 3 },
      { language: 'en' },
    );
    expect(result).toEqual({ text: 'hello world', language: 'en' });
    const init = fetchStub.mock.calls[0]?.[1];
    expect(init?.body).toBeInstanceOf(FormData);
  });

  it('local adapters talk to their own base URL', async () => {
    const whisper = respond(200, { text: 'local words' });
    const ollama = respond(200, { message: { content: 'x' }, prompt_eval_count: 2, eval_count: 1 });
    const audio = { data: new Uint8Array(1), mimeType: 'audio/webm', durationSeconds: 1 };

    await new WhisperCppSpeechToText({
      id: 'w',
      model: 'm',
      baseUrl: 'http://w:8080/',
      fetch: whisper,
    }).transcribe(audio, {});
    await new OllamaTextGenerator({
      id: 'o',
      model: 'm',
      baseUrl: 'http://o:11434',
      fetch: ollama,
    }).generate(request);

    expect(whisper.mock.calls[0]?.[0]).toBe('http://w:8080/inference');
    expect(ollama.mock.calls[0]?.[0]).toBe('http://o:11434/api/chat');
  });

  it('maps HTTP failures to provider errors without echoing the body', async () => {
    const make = (fetchStub: ReturnType<typeof respond>) =>
      new GroqTextGenerator({ id: 'groq_llm', model: 'm', apiKey: 'k', fetch: fetchStub });

    const limited = await failureOf(
      make(respond(429, { error: 'my diary text' }, { 'retry-after': '12' })).generate(request),
    );
    expect(limited).toMatchObject({ kind: 'rate_limited', retryAfterMs: 12_000 });
    expect(limited.message).not.toContain('diary');

    expect((await failureOf(make(respond(503)).generate(request))).kind).toBe('unavailable');
    expect((await failureOf(make(respond(401)).generate(request))).kind).toBe('unavailable');
    expect((await failureOf(make(respond(400)).generate(request))).kind).toBe('rejected');

    const down = vi.fn(() => Promise.reject(new TypeError('fetch failed')));
    expect(
      (await failureOf(make(down as unknown as ReturnType<typeof respond>).generate(request))).kind,
    ).toBe('unavailable');
  });
});
