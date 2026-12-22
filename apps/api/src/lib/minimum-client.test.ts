import { expect, it } from 'vitest';
import { isOlderVersion } from './minimum-client';

it('compares versions by number, not by text', () => {
  expect(isOlderVersion('0.9.0', '0.10.0')).toBe(true);
  expect(isOlderVersion('1.0.0', '0.10.9')).toBe(false);
  expect(isOlderVersion('1.2.3', '1.2.3')).toBe(false);
  expect(isOlderVersion('1.2.2', '1.2.3')).toBe(true);
});
