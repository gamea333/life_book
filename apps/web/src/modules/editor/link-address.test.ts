import { describe, expect, it } from 'vitest';
import { normaliseLink } from './link-address';

describe('normaliseLink', () => {
  it('keeps http, https and mailto links', () => {
    expect(normaliseLink(' https://example.com/a ')).toBe('https://example.com/a');
    expect(normaliseLink('mailto:me@example.com')).toBe('mailto:me@example.com');
  });

  it('adds https to bare domains', () => {
    expect(normaliseLink('example.com')).toBe('https://example.com');
  });

  it('refuses other schemes', () => {
    expect(normaliseLink('javascript:alert(1)')).toBeNull();
    expect(normaliseLink('data:text/html,hi')).toBeNull();
  });

  it('treats empty input as removing the link', () => {
    expect(normaliseLink('  ')).toBe('');
  });
});
