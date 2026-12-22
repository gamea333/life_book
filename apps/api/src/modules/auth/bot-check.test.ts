import { expect, it } from 'vitest';
import { createTurnstileCheck } from './bot-check';

const checkAnswering = (answer: () => Promise<Response>) =>
  createTurnstileCheck({ secret: 'secret', fetch: answer });

it('follows Cloudflare’s answer and refuses a missing token without asking', async () => {
  const yes = checkAnswering(() => Promise.resolve(Response.json({ success: true })));
  const no = checkAnswering(() => Promise.resolve(Response.json({ success: false })));
  expect(await yes('token', '192.0.2.1')).toBe(true);
  expect(await yes(undefined, '192.0.2.1')).toBe(false);
  expect(await no('token', '192.0.2.1')).toBe(false);
});

it('lets people in while Cloudflare is down', async () => {
  const down = checkAnswering(() => Promise.reject(new Error('unreachable')));
  expect(await down('token', '192.0.2.1')).toBe(true);
});
