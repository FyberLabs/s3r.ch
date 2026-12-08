/** Replace nonempty tags with spaces and preserve unmatched delimiters as text. */
export function stripTags(value: string): string {
  const parts: string[] = [];
  let textStart = 0;
  let open = value.indexOf("<");
  while (open !== -1) {
    const close = value.indexOf(">", open + 1);
    if (close === -1) break;
    if (close > open + 1) {
      parts.push(value.slice(textStart, open), " ");
      textStart = close + 1;
    }
    open = value.indexOf("<", close + 1);
  }
  parts.push(value.slice(textStart));
  return parts.join("").replace(/\s+/g, " ").trim();
}
