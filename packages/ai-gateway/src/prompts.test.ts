import { describe, expect, it } from 'vitest';
import { extractJson } from './prompts';

describe('extractJson', () => {
  it.each([
    ['plain', '{"a":1}'],
    ['fenced', '```json\n{"a":1}\n```'],
    ['with prose', 'Sure! Here you go: {"a":1} Hope that helps.'],
  ])('reads %s JSON', (_name, text) => {
    expect(extractJson(text)).toEqual({ a: 1 });
  });

  it('throws when there is no object', () => {
    expect(() => extractJson('I cannot do that')).toThrow();
  });
});
