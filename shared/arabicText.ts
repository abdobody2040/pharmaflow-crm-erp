/**
 * Arabic is typed in many spellings of the same word: أ or ا, ة or ه, ى or ي, with marks or
 * without. Searching works on one plain spelling and remembers where each letter came from.
 */
const plainLetter: Record<string, string> = {
  أ: "ا",
  إ: "ا",
  آ: "ا",
  ٱ: "ا",
  ى: "ي",
  ئ: "ي",
  ؤ: "و",
  ة: "ه",
};
const dropped = /[\u064B-\u065F\u0670\u0640\u200E\u200F\u2066-\u2069]/;

function plain(text: string) {
  let result = "";
  const from: number[] = [];
  for (let index = 0; index < text.length; index++) {
    const letter = text[index];
    if (dropped.test(letter)) continue;
    const digit = "٠١٢٣٤٥٦٧٨٩".indexOf(letter);
    const lower = letter.toLowerCase();
    result +=
      plainLetter[letter] ??
      (digit >= 0 ? String(digit) : lower.length === 1 ? lower : letter);
    from.push(index);
  }
  return { result, from };
}

export const plainText = (text: string) => plain(text).result;

/** Runs a pattern on the plain spelling and returns what was really written. */
export function matchPlain(text: string, pattern: RegExp) {
  const { result, from } = plain(text);
  const match = pattern.exec(result);
  if (!match || !match[0]) return null;
  const start = from[match.index];
  const end = from[match.index + match[0].length - 1] + 1;
  return {
    written: text.slice(start, end),
    start,
    end,
    before: result.slice(0, match.index),
    after: result.slice(match.index + match[0].length),
  };
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A whole word or name, also with an Arabic "and", "for" or "by" joined to it. */
export const namePattern = (name: string) =>
  new RegExp(
    `(?<=^|[^\\p{L}\\p{N}]|(?<![\\p{L}\\p{N}])[وفبلك])${escaped(plainText(name.trim())).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`,
    "u"
  );
