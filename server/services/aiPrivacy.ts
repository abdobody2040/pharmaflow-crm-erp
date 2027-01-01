import { matchPlain, namePattern, plainText } from "../../shared/arabicText";

/** Words in a customer's name that do not identify anyone. */
const common = new Set([
  "دكتور", "دكتوره", "صيدليه", "صيدليات", "مستشفي", "عياده", "عيادات", "مركز", "شركه", "مجموعه",
  "الدكتور", "الدكتوره", "الصيدليه", "المستشفي", "المركز", "الشركه", "العياده",
  "doctor", "pharmacy", "pharmacies", "hospital", "clinic", "clinics", "center", "centre", "company", "group", "medical", "the", "and", "for",
]);

const contactDetails = [
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/,
  // Phone numbers, national IDs and other long numbers.
  /(?<!\d)\+?\d(?:[\s-]?\d){7,}(?!\d)/,
];

/**
 * Takes people out of a text before it leaves the company's server, and puts them back in the
 * answer. It knows the names it is given, emails and long numbers. It cannot know a name that
 * someone typed into a note and that is registered nowhere.
 */
export function hidePeople(names: ReadonlyArray<string | null | undefined>) {
  const given = names
    .map(name => name?.trim() ?? "")
    .filter(name => name.length > 2);
  const parts = given
    .flatMap(name => name.split(/[\s.،,\-/()]+/))
    .filter(
      part =>
        part.length > 2 &&
        !/^\d+$/.test(part) &&
        !common.has(plainText(part))
    );
  const patterns = [
    // Whole names first, so that one person becomes one mark.
    ...Array.from(new Set(given)).sort((a, b) => b.length - a.length),
    ...Array.from(new Set(parts)),
  ].map(namePattern);
  const hidden: string[] = [];
  const mark = (written: string) => {
    const known = hidden.indexOf(written);
    return `[P${(known >= 0 ? known : hidden.push(written) - 1) + 1}]`;
  };
  return {
    hide(text: string) {
      let result = text;
      for (const pattern of [...patterns, ...contactDetails]) {
        // Searched from the end of the last mark on, so a name such as "P1" cannot loop.
        let done = "";
        for (;;) {
          const match = matchPlain(result, pattern);
          if (!match) break;
          done += result.slice(0, match.start) + mark(match.written);
          result = result.slice(match.end);
        }
        result = done + result;
      }
      return result;
    },
    restore: (text: string) =>
      text.replace(
        /\[P(\d+)\]/g,
        (whole, index) => hidden[Number(index) - 1] ?? whole
      ),
  };
}
export type HiddenPeople = ReturnType<typeof hidePeople>;
