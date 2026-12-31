export function parseValuationInput(input: string): number | null {
  if (!input.trim()) return null;
  const value = Number(input);
  return Number.isFinite(value) && value >= 0 && value <= 99_999_999.99 ? value : null;
}
