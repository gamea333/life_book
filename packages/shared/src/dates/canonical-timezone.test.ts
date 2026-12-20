import { describe, expect, it } from 'vitest';
import { timezoneSchema } from '../schemas/common';
import { canonicalTimezone, isSelectableTimezone, selectableTimezones } from './canonical-timezone';

describe('canonicalTimezone', () => {
  it('maps old aliases to their current names', () => {
    expect(canonicalTimezone('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(canonicalTimezone('Europe/Kiev')).toBe('Europe/Kyiv');
    expect(canonicalTimezone('Etc/UTC')).toBe('UTC');
    expect(canonicalTimezone('Europe/London')).toBe('Europe/London');
  });

  it('lists only canonical names, once each', () => {
    const zones = selectableTimezones();
    expect(zones).toContain('Asia/Kolkata');
    expect(zones).toContain('UTC');
    expect(zones).not.toContain('Asia/Calcutta');
    expect(new Set(zones).size).toBe(zones.length);
    expect(isSelectableTimezone('US/Eastern')).toBe(false);
  });
});

describe('timezoneSchema', () => {
  it('stores what the browser reports in canonical form', () => {
    expect(timezoneSchema.parse('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(timezoneSchema.parse(Intl.DateTimeFormat().resolvedOptions().timeZone)).toBeTruthy();
  });

  it('rejects unknown and legacy link names', () => {
    expect(timezoneSchema.safeParse('Mars/Olympus').success).toBe(false);
    expect(timezoneSchema.safeParse('US/Eastern').success).toBe(false);
  });
});
