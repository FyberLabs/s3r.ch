/** UTF-16 code-unit order used by canonical JSON, identifiers, and signatures. */
export function compareStrings(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
