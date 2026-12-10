import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from './logger';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  return { lines, stream };
}

describe('createLogger', () => {
  it('redacts diary content and credentials', () => {
    const { lines, stream } = capture();
    const logger = createLogger({ service: 'test', level: 'info' }, stream);

    logger.info(
      {
        entry: { id: 'e1', content: 'my secret diary page', transcript: 'spoken words' },
        body: { password: 'hunter2', refreshToken: 'rt' },
        req: { headers: { authorization: 'Bearer abc', cookie: 'sid=1' } },
      },
      'saving entry',
    );

    const output = lines.join('');
    expect(output).toContain('"id":"e1"');
    for (const secret of [
      'my secret diary page',
      'spoken words',
      'hunter2',
      'Bearer abc',
      'sid=1',
    ]) {
      expect(output).not.toContain(secret);
    }
  });
});
