import { isApiError } from '@lifebook/api-client';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';

/** Shows server-side field errors (problem+json `errors`) on the matching form fields. Returns true if any matched. */
export function applyServerFieldErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[],
): boolean {
  if (!isApiError(error)) return false;
  let applied = false;
  for (const [field, message] of Object.entries(error.fieldErrors())) {
    if ((fields as readonly string[]).includes(field)) {
      setError(field as Path<T>, { type: 'server', message });
      applied = true;
    }
  }
  return applied;
}
