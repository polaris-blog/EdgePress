export function nowIso(): string {
  return new Date().toISOString();
}

export function dayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}
