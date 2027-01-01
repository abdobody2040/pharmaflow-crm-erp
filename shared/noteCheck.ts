import { matchPlain } from "./arabicText";

/**
 * Words in a visit note that someone should look at. It only points at them: a note is never
 * refused or changed, and finding nothing does not prove that a note is right.
 *
 * The claims follow the Egyptian Drug Authority's prescription medicine promotion guidelines
 * (sections 6.1 and 6.3): "safe" and "no side effects", "best" and "cures completely", and uses
 * that are not in the approved leaflet.
 */
export const noteProblems = {
  absolute_safety: {
    level: "high",
    title: "Says the medicine is safe or has no side effects",
    advice: "Write what the approved leaflet says, with its source.",
    titleAr: "يقول إن الدواء آمن تماماً أو بلا أعراض جانبية",
    adviceAr: "اكتب ما في النشرة المعتمدة، مع ذكر المصدر.",
  },
  superlative: {
    level: "high",
    title: "Says the medicine is the best or cures completely",
    advice: "Such a claim needs a published study behind it.",
    titleAr: "يقول إن الدواء هو الأفضل أو يشفي تماماً",
    adviceAr: "هذا الكلام يحتاج إلى دراسة منشورة تثبته.",
  },
  off_label: {
    level: "high",
    title: "Mentions a use outside the approved leaflet",
    advice:
      "Send the doctor's question to the medical department instead of answering it.",
    titleAr: "يذكر استخداماً خارج النشرة المعتمدة",
    adviceAr: "حوّل سؤال الطبيب إلى القسم الطبي بدلاً من الرد عليه.",
  },
  inducement: {
    level: "high",
    title: "Mentions a gift, commission or money",
    advice: "Nothing may be given in return for prescriptions or orders.",
    titleAr: "يذكر هدية أو عمولة أو مالاً",
    adviceAr: "لا يجوز تقديم أي شيء مقابل الوصفات أو الطلبات.",
  },
  patient_data: {
    level: "high",
    title: "Has details that identify a patient",
    advice: "Remove the name and numbers. Write the case without them.",
    titleAr: "فيه بيانات تكشف شخصية مريض",
    adviceAr: "احذف الاسم والأرقام، واكتب الحالة بدونها.",
  },
  adverse_event: {
    level: "medium",
    title: "May describe a side effect in a patient",
    advice: "Report it to the company's pharmacovigilance officer.",
    titleAr: "قد يصف عرضاً جانبياً عند مريض",
    adviceAr: "بلّغ مسؤول اليقظة الدوائية في الشركة.",
  },
  competitor: {
    level: "medium",
    title: "Speaks badly of another company's product",
    advice: "Compare only with published studies.",
    titleAr: "يذم منتج شركة أخرى",
    adviceAr: "قارن بدراسات منشورة فقط.",
  },
  samples_not_recorded: {
    level: "medium",
    title: "Mentions samples that are not recorded",
    advice: "Record the samples with the visit, with batch and quantity.",
    titleAr: "يذكر عينات غير مسجلة",
    adviceAr: "سجّل العينات مع الزيارة بالتشغيلة والكمية.",
  },
} as const satisfies Record<
  string,
  {
    level: "high" | "medium";
    title: string;
    advice: string;
    titleAr: string;
    adviceAr: string;
  }
>;
export type NoteProblem = keyof typeof noteProblems;
export const noteProblemCodes = Object.keys(noteProblems) as [
  NoteProblem,
  ...NoteProblem[],
];
/** `written` is the part of the note it is about. */
export type NoteFinding = { code: NoteProblem; written: string };

const word = "(?<![\\p{L}\\p{N}])";
const end = "(?![\\p{L}\\p{N}])";
const phrase = (...choices: string[]) =>
  new RegExp(`${word}[وف]?(?:${choices.join("|")})${end}`, "u");

const sideEffects = "(?:ال)?(?:اعراض|اثار)\\s+(?:ال)?جانبيه";
const no =
  "(?:مفيش|مافيش|ما\\s+فيش|مفهوش|مافيهوش|ملوش|مالوش|ليس\\s+له|ليست\\s+له|لا\\s+يوجد(?:\\s+له)?|لا\\s+توجد(?:\\s+له)?|بدون|بلا|من\\s+غير)";
const medicine = "(?:دوا|دواء|علاج|منتج|صنف|مضاد|حقنه|شراب|كريم)";

/** Patterns are written in the plain spelling of `plainText`. */
const patterns: Partial<Record<NoteProblem, RegExp[]>> = {
  absolute_safety: [
    phrase(
      `${no}\\s+(?:له\\s+|ليه\\s+)?(?:اي\\s+)?${sideEffects}`,
      "امن(?:ه)?\\s+(?:تماما|جدا|خالص|علي|لل\\p{L}+|بنسبه|100)",
      `(?:ال)?${medicine}\\s+(?:ده\\s+|دا\\s+)?امن`,
      "no\\s+(?:known\\s+)?side\\s+effects?",
      "(?:completely|totally|absolutely|perfectly|100\\s*%)\\s+safe",
      "safe\\s+(?:for|in)\\s+\\p{L}+",
      "without\\s+(?:any\\s+)?side\\s+effects?"
    ),
  ],
  superlative: [
    phrase(
      `(?:احسن|افضل|اقوي|انجح)\\s+${medicine}`,
      `(?:ال)?${medicine}\\s+(?:ال)?(?:احسن|افضل|اقوي|اول)(?!\\s+من)`,
      "(?:احسن|افضل|اقوي)\\s+(?:حاجه|واحد)\\s+في\\s+السوق",
      "(?:احسن|افضل|اقوي)\\s+من\\s+(?:ال)?(?:منافس\\p{L}*|منتج\\p{L}*|ادويه|شركات)",
      "(?:بيشفي|يشفي|بيعالج|يعالج|شفاء|علاج)\\s+(?:\\p{L}+\\s+)?(?:تماما|نهائي|نهائيا|100)",
      "(?:the\\s+)?(?:best|strongest|most\\s+effective|safest)\\s+(?:drug|medicine|product|treatment|antibiotic|choice|option|on\\s+the\\s+market)",
      "cures?\\s+(?:completely|permanently|100)",
      "100\\s*%\\s+(?:effective|cure)"
    ),
  ],
  off_label: [
    phrase(
      "خارج\\s+(?:ال)?(?:نشره|استخدام\\s+المعتمد|دواعي\\s+الاستعمال|الاستخدام)",
      "(?:مش|غير)\\s+(?:مكتوب\\p{L}*|موجود\\p{L}*|مذكور\\p{L}*)\\s+في\\s+(?:ال)?نشره",
      "(?:استخدام|استعمال|جرعه|دواعي)\\s+(?:\\p{L}+\\s+)?غير\\s+معتمد\\p{L}*",
      "off[\\s-]?label",
      "unapproved\\s+(?:use|indication|dose)",
      "not\\s+in\\s+the\\s+leaflet"
    ),
  ],
  inducement: [
    phrase(
      "(?:ال)?(?:هديه|هدايا|عموله|عمولات|رشوه|اكراميه)(?!\\s+المندوب)",
      "نسبه\\s+(?:علي|من|عن)\\s+(?:كل\\s+)?(?:ال)?(?:روشته|روشتات|وصفات|كتابه)",
      "مقابل\\s+(?:\\p{L}+\\s+)?(?:ال)?(?:روشتات|روشته|كتابه|يكتب|وصفات)",
      "(?:فلوس|مبلغ|كاش|شيك)\\s+(?:لل|ل)(?:دكتور|طبيب|صيدلي)\\p{L}*",
      "(?:gift|gifts|kickbacks?|bribe|commission)",
      "(?:cash|money|payment)\\s+(?:to|for)\\s+the\\s+(?:doctor|physician|pharmacist)",
      "in\\s+(?:return|exchange)\\s+for\\s+(?:\\p{L}+\\s+)?(?:prescri\\p{L}*|orders?)"
    ),
  ],
  patient_data: [
    // An Egyptian national ID, then a mobile number.
    /(?<!\d)[23]\d{13}(?!\d)/,
    /(?<!\d)(?:\+?20|0020|0)1[0125][\s-]?\d{4}[\s-]?\d{4}(?!\d)/,
    phrase(
      "(?:ال)?(?:مريض|مريضه|حاله)\\s+(?:اسمه|اسمها|باسم)\\s+\\p{L}+",
      "اسم\\s+(?:ال)?(?:مريض|مريضه|حاله)\\s*:?\\s*\\p{L}+",
      "patient(?:'s)?\\s+name(?:\\s+is|:)?\\s+\\p{L}+",
      "patient\\s+(?:named|called|mr\\.?|mrs\\.?|ms\\.?)\\s+\\p{L}+"
    ),
  ],
  adverse_event: [
    phrase(
      sideEffects,
      "(?:ال)?(?:مريض|مريضه|حاله)\\s+(?:\\p{L}+\\s+){0,3}(?:حساسيه|طفح|تسمم|نزيف|نزف|نزفت|اغماء|هبوط|ترجيع|قيء|دوخه|توفي|توفت|مات|ماتت|دخل\\s+المستشفي|دخلت\\s+المستشفي|العنايه)",
      "حساسيه\\s+(?:من|بعد)\\s+(?:ال)?(?:دوا|دواء|علاج|حقنه|منتج|صنف|جرعه)",
      "side\\s+effects?",
      "adverse\\s+(?:event|reaction|effect)s?",
      "allergic\\s+reaction",
      "patient\\s+(?:\\p{L}+\\s+){0,3}(?:rash|bleeding|vomit\\p{L}*|hospitali[sz]ed|fainted|died)"
    ),
  ],
  competitor: [
    phrase(
      "(?:ال)?منافس(?:ين)?\\s+(?:\\p{L}+\\s+){0,2}(?:وحش|وحشه|سيي|سييه|مغشوش|مضروب|خطر|فاشل|ضعيف|زباله)",
      "competitors?(?:'s?)?\\s+(?:\\p{L}+\\s+){0,3}(?:bad|fake|dangerous|useless|garbage|terrible)"
    ),
  ],
  samples_not_recorded: [
    phrase(
      "(?:اديت|اديته|اديتها|عطيت|اعطيت|اعطيته|سلمت|سلمته|سبت|سبتله|سيبت|تركت|وزعت|اخد|اخدت|استلم|استلمت|صرفت)\\s+(?:\\p{L}+\\s+|\\d+\\s+){0,3}(?:ال)?عين(?:ه|ات|تين)",
      "(?:gave|left|handed|delivered|dropped)\\s+(?:\\p{L}+\\s+|\\d+\\s+){0,3}samples?",
      "received\\s+(?:\\p{L}+\\s+|\\d+\\s+){0,2}samples?"
    ),
  ],
};

/** Talking about side effects in general is part of the job, not a report of one. */
const general =
  /(?:سال|سالني|يسال|بيسال|استفسر|شرحت|شرح|وضحت|وضح|ناقشت|ناقش|ناقشنا|راجعت|اتكلمنا|asked|asks|explained|discussed|reviewed|talked|questions?)(?:\s+\S+){0,5}\s*$/;
const negated = /(?:^|\s)(?:مش|ليس|ليست|غير|not|isn't|never)\s+(?:the\s+)?$/;

export function findNoteProblems(
  note: string,
  {
    samplesRecorded = true,
  }: {
    /** False where the company records samples and this visit has none. */
    samplesRecorded?: boolean;
  } = {}
): NoteFinding[] {
  const found: NoteFinding[] = [];
  let rest = note;
  for (const code of noteProblemCodes) {
    if (code === "samples_not_recorded" && samplesRecorded) continue;
    for (const pattern of patterns[code] ?? []) {
      const match = matchPlain(rest, pattern);
      if (!match) continue;
      if (code === "adverse_event" && general.test(match.before)) continue;
      if (
        (code === "absolute_safety" || code === "superlative") &&
        negated.test(match.before)
      )
        continue;
      found.push({ code, written: match.written.trim() });
      // "No side effects" is a claim; it must not count as a side effect as well.
      if (code === "absolute_safety")
        rest = rest.slice(0, match.start) + " . " + rest.slice(match.end);
      break;
    }
  }
  return found;
}
