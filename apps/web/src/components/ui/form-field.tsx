import { useId, type ReactElement } from 'react';
import { cloneElement } from 'react';
import { Label } from './label';

interface FormFieldProps {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  /** A single input element; it receives id and aria attributes. */
  children: ReactElement<Record<string, unknown>>;
}

/** Label + control + error/hint, wired for screen readers. */
export function FormField({ label, error, hint, children }: FormFieldProps) {
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {cloneElement(children, {
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy,
      })}
      {error ? (
        <p id={`${id}-error`} className="text-destructive text-xs" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
