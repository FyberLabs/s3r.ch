/** Compare the enumerable JSON field names, independently of insertion order. */
export function hasExactFields(value: unknown, expected: readonly string[]): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const actual = Object.keys(value);
  return actual.length === expected.length && actual.every(field => expected.includes(field));
}
