type StatementLine = {
  id: string;
  date: string;
  text: string;
  /** Cents, positive when money came in. */
  amount: number;
};
type BookLine = {
  id: string;
  date: string;
  /** What the entry says, with the cheque number when there is one. */
  text: string;
  amount: number;
};

const maxDaysApart = 7;
const daysApart = (a: string, b: string) =>
  Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const numbers = (text: string) => new Set(text.match(/\d{4,}/g) ?? []);

/**
 * Pairs statement lines with book lines of exactly the same amount. A number both sides
 * mention, such as a cheque number, decides; otherwise the nearest day within a week. When
 * two book lines fit equally well the pair is left for a person.
 */
export function matchStatement(statement: StatementLine[], books: BookLine[]) {
  const free = new Set(books);
  const pairs: { statementLineId: string; journalLineId: string }[] = [];
  const pair = (
    line: StatementLine,
    score: (book: BookLine) => number | null
  ) => {
    const fits = Array.from(free)
      .filter(book => book.amount === line.amount)
      .map(book => ({ book, score: score(book) }))
      .filter(
        (fit): fit is { book: BookLine; score: number } => fit.score !== null
      )
      .sort((a, b) => a.score - b.score);
    if (!fits.length || fits[1]?.score === fits[0].score) return false;
    free.delete(fits[0].book);
    pairs.push({ statementLineId: line.id, journalLineId: fits[0].book.id });
    return true;
  };
  const rest = statement.filter(line => {
    const mentioned = numbers(line.text);
    return !pair(line, book =>
      Array.from(numbers(book.text)).some(number => mentioned.has(number))
        ? 0
        : null
    );
  });
  for (const line of rest)
    pair(line, book => {
      const days = daysApart(line.date, book.date);
      return days <= maxDaysApart ? days : null;
    });
  return pairs;
}
