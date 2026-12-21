export function logError(message: string, error: unknown, ...context: unknown[]) {
  // eslint-disable-next-line no-console -- Keep error diagnostics at a single call site.
  console.error(message, error, ...context);
}
