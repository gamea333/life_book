/** Between signing in with Google and with a password. */
export function OrDivider() {
  return (
    <div className="text-muted-foreground flex items-center gap-3 text-xs">
      <span className="h-px flex-1 border-t" />
      or
      <span className="h-px flex-1 border-t" />
    </div>
  );
}
