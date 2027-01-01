import { describe, expect, it } from "vitest";
import { cairoDay, cairoDayStart } from "../shared/cairoTime";
import { readQuestion } from "../shared/dataQuestions";

/** A Friday. */
const today = "2027-01-01";
const read = (question: string, names: string[] = []) =>
  readQuestion(question, today, names);

describe("asking in Arabic and English", () => {
  it.each([
    ["كام زيارة اتعملت الشهر اللي فات؟", "visits", "rep", "2026-12-01", "2026-12-31"],
    ["عدد الزيارات لكل مندوب آخر ٣٠ يوم", "visits", "rep", "2026-12-03", today],
    ["الزيارات كل شهر السنة اللي فاتت", "visits", "month", "2026-01-01", "2026-12-31"],
    ["نسبة تنفيذ الخطة الأسبوع اللي فات", "coverage", "rep", "2026-12-19", "2026-12-25"],
    ["مين الدكاترة اللي مزرناهمش من شهرين", "not_visited", "customer", "2026-11-02", today],
    ["العملاء من غير زيارات الشهر ده", "not_visited", "customer", "2027-01-01", today],
    ["أكتر ٥ أصناف مبيعاً في نوفمبر", "sales", "product", "2026-11-01", "2026-11-30"],
    ["مبيعات الصيدليات في شهر ١١", "sales", "product", "2026-11-01", "2026-11-30"],
    ["بعنا بكام السنة اللي فاتت كل شهر", "sales", "month", "2026-01-01", "2026-12-31"],
    ["إجمالي التحصيل الأسبوع ده", "collections", "customer", "2026-12-26", today],
    ["المصروفات حسب البند آخر تلات شهور", "expenses", "category", "2026-10-02", today],
    ["العينات اللي اتوزعت لكل مندوب امبارح", "samples", "rep", "2026-12-31", "2026-12-31"],
    ["How many visits did our reps make last month?", "visits", "rep", "2026-12-01", "2026-12-31"],
    ["top 3 customers by sales in 2026", "sales", "customer", "2026-01-01", "2026-12-31"],
    ["Show expense spend by category", "expenses", "category", "2026-10-04", today],
  ])("%s", (question, metric, groupBy, from, to) => {
    expect(read(question)?.plan).toMatchObject({
      metric,
      groupBy,
      period: { from, to },
    });
  });

  it.each([
    ["مين عليه فلوس؟", "debts", "customer"],
    ["مديونية العملاء حسب المنطقة", "debts", "territory"],
    ["المخزون عندنا كام", "stock", "product"],
    ["كام دكتور عندنا لكل تخصص", "customers", "specialty"],
    ["Show active accounts by tier", "customers", "tier"],
  ])("%s has no period", (question, metric, groupBy) => {
    expect(read(question)?.plan).toMatchObject({ metric, groupBy, period: null });
  });

  it("keeps the number, the direction and the kind of customer", () => {
    expect(read("أكتر ٥ صيدليات شراء")?.plan).toMatchObject({
      metric: "sales",
      groupBy: "customer",
      accountType: "pharmacy",
      order: "most",
      limit: 5,
    });
    expect(read("أقل 3 مناديب زيارات")?.plan).toMatchObject({
      groupBy: "rep",
      order: "least",
      limit: 3,
    });
  });

  it("names the words it did not understand, and no others", () => {
    expect(read("مبيعات كارديو الشهر اللي فات")?.unused).toEqual(["كارديو"]);
    expect(read("مبيعات كارديو الشهر اللي فات", ["كارديو"])?.unused).toEqual([]);
    for (const question of [
      "كام زيارة اتعملت الشهر اللي فات؟",
      "عايز أعرف أكتر ٥ أصناف مبيعاً في نوفمبر 2026",
      "Show recorded sample distribution by product",
      "Show visit activity for the last 90 days",
    ])
      expect(read(question)?.unused, question).toEqual([]);
  });

  it("refuses what is not one of the reports", () => {
    expect(read("Drop all users from the database")).toBeNull();
    expect(read("مرتب المدير كام؟")).toBeNull();
  });
});

describe("days in Egypt", () => {
  it.each([
    ["2026-01-15", "2026-01-14T22:00:00.000Z"],
    ["2026-07-15", "2026-07-14T21:00:00.000Z"],
  ])("%s starts at %s", (day, start) => {
    expect(cairoDayStart(day).toISOString()).toBe(start);
    expect(cairoDay(cairoDayStart(day))).toBe(day);
  });
});
