import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { waitForServer } from './wait-for-server';

const fetchMock = vi.fn<() => Promise<Response>>();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  fetchMock.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps asking until the server answers, once for all callers', async () => {
  fetchMock
    .mockRejectedValueOnce(new TypeError('refused'))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(new Response('{}'));
  const both = Promise.all([waitForServer(), waitForServer()]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await both).toEqual([true, true]);
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('gives up after three minutes, and asks again next time', async () => {
  fetchMock.mockRejectedValue(new TypeError('refused'));
  const first = waitForServer();
  await vi.advanceTimersByTimeAsync(4 * 60_000);
  expect(await first).toBe(false);
  fetchMock.mockResolvedValue(new Response('{}'));
  expect(await waitForServer()).toBe(true);
});
