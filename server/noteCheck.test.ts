import { describe, expect, it } from "vitest";
import { findNoteProblems } from "../shared/noteCheck";

const codes = (note: string, samplesRecorded = true) =>
  findNoteProblems(note, { samplesRecorded }).map(item => item.code);

describe("visit note check", () => {
  it.each([
    ["قلت للدكتور إن الدواء آمن تمامًا للحوامل", ["absolute_safety"]],
    ["الدوا مفيش له أي أعراض جانبية", ["absolute_safety"]],
    ["It has no side effects at all", ["absolute_safety"]],
    ["ده أحسن دواء في السوق", ["superlative"]],
    ["It is the most effective treatment", ["superlative"]],
    ["اتكلمنا عن استخدام غير معتمد للأطفال", ["off_label"]],
    ["asked about off-label use in children", ["off_label"]],
    ["الدكتور طلب عمولة", ["inducement"]],
    ["طلب نسبة على الروشتات", ["inducement"]],
    ["المريض اسمه محمود", ["patient_data"]],
    ["رقم قومي ٢٩٠٠١٠١١٢٣٤٥٦٧", ["patient_data"]],
    ["كلموه على 01012345678", ["patient_data"]],
    ["المريضة جالها طفح بعد الجرعة", ["adverse_event"]],
    ["A patient had a rash after two days", ["adverse_event"]],
    ["منتج المنافس مغشوش", ["competitor"]],
  ])("points at: %s", (note, expected) => {
    expect(codes(note)).toEqual(expected);
  });

  it.each([
    "شرحت دواعي الاستعمال والجرعة والدكتور مهتم",
    "الدكتور سأل عن الأعراض الجانبية وشرحت له النشرة",
    "المريض بقى أحسن من الأول",
    "الدواء مش أحسن دواء في كل الحالات",
    "قابلت أمن المستشفى عند الباب",
    "الصيدلية هتدفع كاش يوم الخميس",
    "Discussed the leaflet and the side effects section",
    "Order of 20 boxes, invoice 1234567",
    "",
  ])("leaves alone: %s", note => {
    expect(codes(note, false)).toEqual([]);
  });

  it("asks about samples only where none were recorded", () => {
    const note = "سلمت الدكتور 3 عينات";
    expect(codes(note, false)).toEqual(["samples_not_recorded"]);
    expect(codes(note, true)).toEqual([]);
  });

  it("returns the words as they were written", () => {
    expect(findNoteProblems("الدواء آمِن تمامًا.")).toEqual([
      { code: "absolute_safety", written: expect.stringContaining("آمِن") },
    ]);
  });
});
