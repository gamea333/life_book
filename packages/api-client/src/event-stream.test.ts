import { describe, expect, it } from 'vitest';
import { readEventStream, type StreamMessage } from './event-stream';

/** A stream that delivers `chunks` one by one, as a network would. */
function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(chunks: string[]): Promise<StreamMessage[]> {
  const messages: StreamMessage[] = [];
  for await (const message of readEventStream(streamOf(chunks))) messages.push(message);
  return messages;
}

describe('readEventStream', () => {
  it('parses events split across chunks, skipping keep-alive comments', async () => {
    const messages = await collect([
      'retry: 3000\n\n: ping\n\nid: 7\nevent: entry.status_changed\nda',
      'ta: {"status":"READY"}\n\n',
      'id: 8\r\nevent: summary.ready\r\ndata: {}\r',
      '\n\r\n',
    ]);
    expect(messages).toEqual([
      { id: '7', event: 'entry.status_changed', data: '{"status":"READY"}' },
      { id: '8', event: 'summary.ready', data: '{}' },
    ]);
  });

  it('joins multi-line data and defaults the event name', async () => {
    expect(await collect(['data: one\ndata: two\n\n'])).toEqual([
      { id: null, event: 'message', data: 'one\ntwo' },
    ]);
  });

  it('drops an unfinished event when the stream ends', async () => {
    expect(await collect(['event: x\ndata: half'])).toEqual([]);
  });
});
