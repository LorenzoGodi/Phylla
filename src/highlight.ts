import { normalizeSearch } from './domain';

/**
 * Where `query` occurs in `text`, matched the same way the search matches
 * (accents and case ignored), as [start, end) offsets into the original text.
 */
export function matchRange(text: string, query: string): [number, number] | null {
  const needle = normalizeSearch(query);
  if (!needle) return null;

  let folded = '';
  const origin: number[] = [];
  let offset = 0;
  for (const char of text) {
    const foldedChar = char
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    for (const unit of foldedChar) {
      folded += unit;
      origin.push(offset);
    }
    offset += char.length;
  }

  const start = folded.indexOf(needle);
  if (start < 0) return null;
  const lastOrigin = origin[start + needle.length - 1];
  const lastChar = String.fromCodePoint(text.codePointAt(lastOrigin) ?? 0);
  return [origin[start], lastOrigin + lastChar.length];
}
