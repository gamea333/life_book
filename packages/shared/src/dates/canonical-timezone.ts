/**
 * Timezone names that every runtime and Postgres agree on.
 *
 * Browsers and Node report CLDR names, some of which are old IANA aliases (`Asia/Calcutta`).
 * Postgres images without the legacy tz links reject those, and one unknown name breaks queries
 * that convert times for many users at once. So names are stored in their current IANA form.
 */
const RENAMED: Readonly<Record<string, string>> = {
  'Africa/Asmera': 'Africa/Asmara',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Europe/Kiev': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
  'Etc/UTC': 'UTC',
  'Etc/GMT': 'UTC',
};

/** The current IANA name for a timezone the runtime reports, e.g. `Asia/Calcutta` → `Asia/Kolkata`. */
export function canonicalTimezone(tz: string): string {
  return RENAMED[tz] ?? tz;
}

let known: Set<string> | undefined;

/**
 * Every timezone a user can pick, in canonical form, sorted. Falls back to just `UTC` on runtimes
 * without `Intl.supportedValuesOf`.
 */
export function selectableTimezones(): string[] {
  known ??= new Set([
    'UTC',
    ...(typeof Intl.supportedValuesOf === 'function'
      ? Intl.supportedValuesOf('timeZone').map(canonicalTimezone)
      : []),
  ]);
  return [...known].sort();
}

/** Whether a (canonical) timezone is one of the selectable ones. */
export function isSelectableTimezone(tz: string): boolean {
  if (typeof Intl.supportedValuesOf !== 'function') {
    // Older runtimes: accept what Intl accepts.
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }
  if (!known) selectableTimezones();
  return known?.has(tz) ?? false;
}
