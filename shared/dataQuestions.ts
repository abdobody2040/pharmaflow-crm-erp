import { plainText } from "./arabicText";
import { addDays } from "./cairoTime";
import type { Feature } from "./features";

/**
 * Questions become one of these fixed reports, in Arabic or English. A question never turns
 * into a database command, whoever wrote it and whatever it says.
 */
type Metric = {
  /** The feature whose records answer it. Customers belong to every company. */
  feature: Feature | null;
  title: string;
  value: "count" | "money" | "percent";
  groups: readonly Group[];
  /** False for a picture of today, such as what is owed now. */
  period: boolean;
};
export const questionGroups = [
  "month",
  "rep",
  "customer",
  "product",
  "tier",
  "specialty",
  "type",
  "territory",
  "category",
  "method",
] as const;
export type Group = (typeof questionGroups)[number];

const metrics = {
  visits: {
    feature: "visits",
    title: "Visits made",
    value: "count",
    groups: ["month", "rep", "customer", "product", "tier", "specialty", "type"],
    period: true,
  },
  coverage: {
    feature: "visits",
    title: "Planned visits completed (%)",
    value: "percent",
    groups: ["rep", "month"],
    period: true,
  },
  not_visited: {
    feature: "visits",
    title: "Customers nobody visited",
    value: "count",
    groups: ["customer", "tier", "specialty", "type", "territory"],
    period: true,
  },
  samples: {
    feature: "samples",
    title: "Samples given",
    value: "count",
    groups: ["product", "rep", "month"],
    period: true,
  },
  sales: {
    feature: "sales",
    title: "Net sales before tax",
    value: "money",
    groups: ["month", "product", "customer", "rep", "type", "territory"],
    period: true,
  },
  collections: {
    feature: "sales",
    title: "Money collected",
    value: "money",
    groups: ["month", "customer", "method", "rep"],
    period: true,
  },
  debts: {
    feature: "sales",
    title: "Owed by customers now",
    value: "money",
    groups: ["customer", "rep", "type", "territory"],
    period: false,
  },
  stock: {
    feature: "inventory",
    title: "Units in the warehouses now",
    value: "count",
    groups: ["product"],
    period: false,
  },
  expenses: {
    feature: "hr",
    title: "Approved expenses",
    value: "money",
    groups: ["category", "month", "rep"],
    period: true,
  },
  customers: {
    feature: null,
    title: "Active customers",
    value: "count",
    groups: ["tier", "specialty", "type", "territory"],
    period: false,
  },
} as const satisfies Record<string, Metric>;
export type QuestionMetric = keyof typeof metrics;
export const questionMetrics = Object.keys(metrics) as [
  QuestionMetric,
  ...QuestionMetric[],
];
export const metricInfo: Record<QuestionMetric, Metric> = metrics;

export const accountKinds = [
  "hcp",
  "pharmacy",
  "hospital",
  "distributor",
  "organization",
] as const;
export type AccountKind = (typeof accountKinds)[number];

export type QuestionPlan = {
  metric: QuestionMetric;
  groupBy: Group;
  /** Calendar days in Egypt, the last one included. Null for a picture of today. */
  period: { from: string; to: string } | null;
  accountType: AccountKind | null;
  order: "most" | "least";
  limit: number | null;
};

const start = "(?<![\\p{L}\\p{N}])";
const end = "(?![\\p{L}\\p{N}])";
/** Words in the plain spelling of `plainText`, with "and", "the", "for" or "by" joined to them. */
const words = (...choices: string[]) =>
  new RegExp(
    `${start}(?:[وفبل]|)(?:ال|ل|)(?:${choices.join("|")})${end}`,
    "u"
  );

const metricWords: Array<[QuestionMetric, RegExp]> = [
  [
    "not_visited",
    words(
      "(?:م|ما\\s*)ا?(?:تزار|زرنا|زار)\\p{L}*",
      "لم\\s+(?:يزر|تزر|يزورهم|نزر|تتم)\\p{L}*",
      "(?:من\\s+غير|بدون|بلا)\\s+(?:اي\\s+)?زيار\\p{L}+",
      "محدش\\s+زار\\p{L}*",
      "(?:not|never|haven't\\s+been|weren't)\\s+visited",
      "without\\s+(?:a\\s+|any\\s+)?visits?",
      "unvisited"
    ),
  ],
  [
    "debts",
    words(
      "مديوني\\p{L}*",
      "ديون\\p{L}*",
      "مدين\\p{L}*",
      "مستحق\\p{L}*",
      "متاخرات",
      "(?:عليه|عليهم|عليها)\\s+(?:فلوس|كام|مبالغ|ديون)",
      "ارصده\\s+(?:ال)?عملاء",
      "outstanding",
      "ow(?:e|es|ed|ing)",
      "debts?",
      "overdue",
      "receivables?"
    ),
  ],
  [
    "stock",
    words(
      "مخزون",
      "مخزن",
      "مخازن",
      "رصيد\\s+(?:ال)?(?:صنف|اصناف|مخزن|مخزون|منتج|منتجات)",
      "stock",
      "inventory",
      "warehouses?"
    ),
  ],
  [
    "samples",
    words("عين(?:ه|ات)", "samples?", "handoffs?", "distribution", "lots?"),
  ],
  [
    "collections",
    words(
      "تحصيل\\p{L}*",
      "حصل(?:نا|وا|ت)\\p{L}*",
      "(?:ات|م)حصل\\p{L}*",
      "collect(?:ed|ions?)?",
      "payments?",
      "paid"
    ),
  ],
  [
    "expenses",
    words(
      "مصروف\\p{L}*",
      "مصاريف",
      "نفقات",
      "صرف(?:نا|وا|ت)",
      "expenses?",
      "spend(?:ing)?",
      "spent",
      "reimburse\\p{L}*",
      "costs?"
    ),
  ],
  [
    "coverage",
    words(
      "(?:تنفيذ|انجاز|تحقيق)\\s+(?:ال)?خط(?:ه|ط)",
      "تغطيه",
      "خط(?:ه|ط)\\s+(?:ال)?زيارات",
      "زيارات\\s+(?:ال)?مخططه",
      "coverage",
      "planned\\s+visits?",
      "plan\\s+achievement"
    ),
  ],
  [
    "sales",
    words(
      "مبيع\\p{L}*",
      "بيع",
      "(?:ب|ات|ن)?باع(?:نا|وا|ت|و)?",
      "بعنا",
      "بيبيع\\p{L}*",
      "اشتر\\p{L}*",
      "شراء",
      "بيشتر\\p{L}*",
      "فواتير",
      "ايراد\\p{L}*",
      "sales?",
      "sold",
      "sell(?:ing|s)?",
      "revenue",
      "invoices?",
      "bought",
      "buy(?:ing|s)?"
    ),
  ],
  [
    "visits",
    words(
      "زيار(?:ه|ات)",
      "زار(?:وا|و|ت)?",
      "زرنا\\p{L}*",
      "بيزور\\p{L}*",
      "نشاط",
      "visit(?:s|ed)?",
      "calls?",
      "activity",
      "engagement"
    ),
  ],
  [
    "customers",
    words(
      "عميل",
      "عملاء",
      "زباين",
      "دكتور",
      "دكاتره",
      "طبيب",
      "اطباء?",
      "صيدلي(?:ه|ات)",
      "مستشفي(?:ات)?",
      "customers?",
      "accounts?",
      "doctors?",
      "hcps?",
      "pharmac(?:y|ies)",
      "hospitals?",
      "tiers?"
    ),
  ],
];

const groupWords: Array<[Group, RegExp]> = [
  [
    "month",
    words(
      "(?:كل|ب)\\s*(?:ال)?شهر",
      "شهري\\p{L}*",
      "شهر\\s+(?:ب|ورا\\s+)شهر",
      "حسب\\s+(?:ال)?(?:شهر|شهور)",
      "(?:by|per|each|every)\\s+month",
      "monthly",
      "trend"
    ),
  ],
  [
    "rep",
    words(
      "مندوب\\p{L}*",
      "مناديب",
      "موظف(?:ين)?",
      "reps?",
      "representatives?",
      "employees?",
      "salesm[ae]n"
    ),
  ],
  [
    "product",
    words("صنف", "اصناف", "منتج(?:ات)?", "ادويه", "دواء?", "products?", "medicines?"),
  ],
  ["specialty", words("تخصص(?:ات)?", "special(?:ty|ties|i[sz]ation)")],
  ["tier", words("تصنيف", "فئ?ي?(?:ه|ات)", "درجه", "tiers?", "class(?:es)?")],
  ["territory", words("منطقه", "مناطق", "territor(?:y|ies)", "areas?", "regions?")],
  ["category", words("بند", "بنود", "انواع?", "نوع", "categor(?:y|ies)", "types?")],
  ["method", words("طريقه\\s+(?:ال)?(?:دفع|سداد)", "(?:payment\\s+)?methods?")],
  [
    "customer",
    words(
      "عميل",
      "عملاء",
      "زباين",
      "دكتور",
      "دكاتره",
      "طبيب",
      "اطباء?",
      "صيدلي(?:ه|ات)",
      "مستشفي(?:ات)?",
      "customers?",
      "accounts?",
      "doctors?",
      "pharmac(?:y|ies)",
      "hospitals?"
    ),
  ],
];

const kindWords: Array<[AccountKind, RegExp]> = [
  ["pharmacy", words("صيدلي(?:ه|ات)", "pharmac(?:y|ies)")],
  ["hospital", words("مستشفي(?:ات)?", "hospitals?")],
  ["distributor", words("موزع(?:ين)?", "distributors?")],
  ["hcp", words("دكتور", "دكاتره", "طبيب", "اطباء?", "doctors?", "hcps?")],
];

const most = words(
  "اكتر",
  "اكثر",
  "اعلي",
  "اكبر",
  "افضل",
  "احسن",
  "top",
  "most",
  "best",
  "highest",
  "biggest"
);
const least = words(
  "اقل",
  "اضعف",
  "اوطي",
  "اسوا",
  "least",
  "lowest",
  "worst",
  "fewest",
  "bottom"
);

const numberWords: Array<[RegExp, number]> = [
  [/^(?:واحد|one)$/, 1],
  [/^(?:اتنين|اثنين|two)$/, 2],
  [/^(?:تلات\S*|ثلاث\S*|three)$/, 3],
  [/^(?:اربع\S*|four)$/, 4],
  [/^(?:خمس\S*|five)$/, 5],
  [/^(?:ست|سته|six)$/, 6],
  [/^(?:سبع\S*|seven)$/, 7],
  [/^(?:تمن\S*|ثمان\S*|eight)$/, 8],
  [/^(?:تسع\S*|nine)$/, 9],
  [/^(?:عشر|عشره|ten)$/, 10],
];
const numberFrom = (text: string) =>
  /^\d{1,3}$/.test(text)
    ? Number(text)
    : numberWords.find(([pattern]) => pattern.test(text))?.[1];

const months: string[][] = [
  ["يناير", "january", "jan"],
  ["فبراير", "february", "feb"],
  ["مارس", "march", "mar"],
  ["ابريل", "april", "apr"],
  // "may" is also an ordinary English word, so it needs "in" before it.
  ["مايو", "(?<=(?:in|of|during|since)\\s)may"],
  ["يونيو", "يونيه", "june", "jun"],
  ["يوليو", "يوليه", "july", "jul"],
  ["اغسطس", "august", "aug"],
  ["سبتمبر", "september", "sep", "sept"],
  ["اكتوبر", "october", "oct"],
  ["نوفمبر", "november", "nov"],
  ["ديسمبر", "december", "dec"],
];

const two = (value: number) => String(value).padStart(2, "0");
const firstOfMonth = (day: string, move = 0) => {
  const date = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + move);
  return date.toISOString().slice(0, 10);
};
const wholeMonth = (first: string) => ({
  from: first,
  to: addDays(firstOfMonth(first, 1), -1),
});

const thisOne = "(?:ده|دا|دي|هذا|هذه|الحالي|الحاليه|الجاري)";
const lastOne =
  "(?:اللي\\s+فات\\p{L}*|الماضي|الماضيه|الفايت|الفايته|اللي\\s+عد\\p{L}+|السابق|السابقه)";
const units = {
  day: "(?:يوم|ايام|days?)",
  week: "(?:اسبوع|اسابيع|weeks?)",
  month: "(?:شهر|شهور|اشهر|months?)",
  year: "(?:سنه|سنين|سنوات|years?)",
};

/** Finds the period in a question. `today` is the calendar day in Egypt. */
function readPeriod(text: string, today: string) {
  const year = Number(today.slice(0, 4));
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  // The working week in Egypt is counted from Saturday.
  const weekStart = addDays(today, -((weekday + 1) % 7));
  const quarter = firstOfMonth(
    `${year}-${two(Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1)}-01`
  );
  const lastQuarter = firstOfMonth(quarter, -3);
  const find = (pattern: string) =>
    new RegExp(`${start}(?:في\\s+|خلال\\s+|[وفبل])?${pattern}${end}`, "u").exec(
      text
    );
  const fixed: Array<[string, string, string]> = [
    ["(?:امبارح|امس|yesterday)", addDays(today, -1), addDays(today, -1)],
    ["(?:النهارده|انهارده|اليوم|today)", today, today],
    [`(?:الاسبوع\\s+${thisOne}|this\\s+week)`, weekStart, today],
    [
      `(?:الاسبوع\\s+${lastOne}|last\\s+week)`,
      addDays(weekStart, -7),
      addDays(weekStart, -1),
    ],
    [`(?:الشهر\\s+${thisOne}|this\\s+month)`, firstOfMonth(today), today],
    [
      `(?:الشهر\\s+${lastOne}|last\\s+month)`,
      firstOfMonth(today, -1),
      addDays(firstOfMonth(today), -1),
    ],
    [`(?:الربع\\s+${thisOne}|this\\s+quarter)`, quarter, today],
    [
      `(?:الربع\\s+${lastOne}|last\\s+quarter)`,
      lastQuarter,
      addDays(quarter, -1),
    ],
    [
      `(?:(?:السنه|العام)\\s+${thisOne}|this\\s+year)`,
      `${year}-01-01`,
      today,
    ],
    [
      `(?:(?:السنه|العام)\\s+${lastOne}|last\\s+year)`,
      `${year - 1}-01-01`,
      `${year - 1}-12-31`,
    ],
  ];
  for (const [pattern, from, to] of fixed) {
    const match = find(pattern);
    if (match) return { from, to, used: match[0] };
  }

  const back = (unit: keyof typeof units, count: number) => {
    if (unit === "day") return addDays(today, 1 - count);
    if (unit === "week") return addDays(today, 1 - 7 * count);
    const date = new Date(`${today}T00:00:00Z`);
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - count * (unit === "year" ? 12 : 1));
    const longest = Number(wholeMonth(date.toISOString().slice(0, 10)).to.slice(8));
    date.setUTCDate(Math.min(day, longest));
    return addDays(date.toISOString().slice(0, 10), 1);
  };
  const pairs: Array<[string, keyof typeof units]> = [
    ["يومين", "day"],
    ["اسبوعين", "week"],
    ["شهرين", "month"],
    ["سنتين", "year"],
  ];
  for (const [pattern, unit] of pairs) {
    const match = find(`(?:اخر|من)\\s+${pattern}`);
    if (match) return { from: back(unit, 2), to: today, used: match[0] };
  }
  for (const unit of Object.keys(units) as Array<keyof typeof units>) {
    const match = find(
      `(?:اخر|من|(?:the\\s+)?(?:last|past))\\s+(?:([\\p{L}\\d]+)\\s+)?${units[unit]}`
    );
    if (!match) continue;
    const count = match[1] ? numberFrom(match[1]) : 1;
    if (count) return { from: back(unit, count), to: today, used: match[0] };
  }

  const yearMatch = /(?<!\d)(20\d\d)(?!\d)/.exec(text);
  const named = yearMatch ? Number(yearMatch[1]) : null;
  const inMonth = (month: number, used: string) => {
    // A month that has not come yet this year means last year's.
    const chosen =
      named ?? (`${year}-${two(month)}` > today.slice(0, 7) ? year - 1 : year);
    const whole = wholeMonth(`${chosen}-${two(month)}-01`);
    return {
      from: whole.from,
      to: whole.to > today && whole.from <= today ? today : whole.to,
      used: yearMatch ? `${used} ${yearMatch[0]}` : used,
    };
  };
  for (const [index, names] of Array.from(months.entries())) {
    const match = find(`(?:شهر\\s+)?(?:${names.join("|")})`);
    if (match) return inMonth(index + 1, match[0]);
  }
  const numbered = find("شهر\\s+(1[0-2]|0?[1-9])");
  if (numbered) return inMonth(Number(numbered[1]), numbered[0]);
  if (named)
    return {
      from: `${named}-01-01`,
      to: named === year ? today : `${named}-12-31`,
      used: yearMatch![0],
    };
  return null;
}

/** Words that carry no meaning for the report. Any other unused word is shown to the person. */
const filler = new Set(
  plainText(
    `كام عدد إجمالي مجموع نسبة ايه إيه ما ماذا هي هو هم مين من اللي الي في على عن الى إلى كل حسب
     بال او أو و يا لو سمحت اعرض عرض وريني ورينى هات هاتلي قول قولي قوللي عايز عاوز عايزة اعرف أعرف محتاج تقرير
     ممكن لي ليا لنا عندنا عندي عنده اتعمل اتعملت اتعملوا عمل عملوا عملنا عملت اخر آخر خلال فترة مدة مقارنة بين
     قد كانت كان كانوا تم تمت بتاع بتاعت بتوع بتاعة الشركة شركة فلوس مبلغ مبالغ جنيه وحدة وحدات كمية رصيد قيمة
     تفاصيل النشطين نشط الحالي الحالية دلوقتي الان الآن انهي أنهي أي اي كم هل لكل لحد حتى جدا فيها فيه منها
     المسجلة المسجل مسجلة المعتمدة معتمدة معتمد موزعة موزع مرات مرة عليهم عليه عليها لسه اتباع راحوا راح
     show me the a an of for in by per and or to is are was were did do does our my we us all how many much what which who
     list give get tell please total number count amount each every have has had been made make from with on at during
     active approved recorded last past days product by category current now company team did net value units money than`
  )
    .split(/\s+/)
    .filter(Boolean)
);
const vocabulary = [
  ...metricWords.map(([, pattern]) => pattern),
  ...groupWords.map(([, pattern]) => pattern),
  ...kindWords.map(([, pattern]) => pattern),
  most,
  least,
];

/** Chooses a grouping the report has, or the one that reads best for its period. */
export function fitPlan(
  plan: Omit<QuestionPlan, "groupBy" | "period"> & {
    groupBy: Group | null;
    period: QuestionPlan["period"];
  },
  today: string
): QuestionPlan {
  const info = metricInfo[plan.metric];
  const period = info.period
    ? (plan.period ?? { from: addDays(today, -89), to: today })
    : null;
  let groupBy = plan.groupBy;
  if (groupBy === "category" && !info.groups.includes("category"))
    groupBy = "type";
  if (!groupBy || !info.groups.includes(groupBy)) {
    groupBy = info.groups[0];
    // One month as a single bar says little, so a short period shows the next best view.
    if (
      groupBy === "month" &&
      period &&
      Date.parse(period.to) - Date.parse(period.from) < 32 * 86_400_000
    )
      groupBy = info.groups[1];
  }
  return { ...plan, groupBy, period };
}

export type QuestionReading = {
  plan: QuestionPlan;
  /** Words of the question that changed nothing, so the person can see what was missed. */
  unused: string[];
};

/**
 * Reads a question without any outside service. `names` are the people and products found in
 * it, which are not reported as unused. Returns null when no report fits.
 */
export function readQuestion(
  question: string,
  today: string,
  names: readonly string[] = []
): QuestionReading | null {
  let text = plainText(question).replace(/[؟?!،,.;:"“”()«»]/g, " ");
  for (const name of names)
    text = text.replace(plainText(name.trim()), " ");
  const metric = metricWords.find(([, pattern]) => pattern.test(text))?.[0];
  if (!metric) return null;

  const period = readPeriod(text, today);
  let rest = text;
  if (period)
    for (const part of [period.used, ...period.used.split(" ").slice(-1)])
      rest = rest.replace(part, " ");
  const accountType =
    kindWords.find(([, pattern]) => pattern.test(rest))?.[0] ?? null;
  const ranked = most.test(rest) || least.test(rest);
  const limit = ranked
    ? rest
        .split(/\s+/)
        .map(numberFrom)
        .find(value => value && value <= 100)
    : undefined;
  const info = metricInfo[metric];
  const asked = groupWords
    .filter(([, pattern]) => pattern.test(rest))
    .map(([group]) => group)
    .map(group =>
      group === "category" && !info.groups.includes("category") ? "type" : group
    )
    .filter(group => info.groups.includes(group));
  // "Sales of pharmacies" narrows the customers; "top pharmacies" lists them.
  const groupBy =
    asked.find(group => group !== "customer") ??
    (asked.length && (ranked || !accountType) ? "customer" : null) ??
    (ranked && info.groups.includes("customer") ? "customer" : null);

  let leftover = rest;
  for (const pattern of vocabulary)
    leftover = leftover.replace(new RegExp(pattern.source, "gu"), " ");
  const unused = leftover
    .split(/\s+/)
    .filter(
      token =>
        token.length > 1 &&
        numberFrom(token) === undefined &&
        !filler.has(token) &&
        !filler.has(token.replace(/^(?:[وفبل]?ال|[وفبل])/, ""))
    );
  return {
    plan: fitPlan(
      {
        metric,
        groupBy,
        period: period && { from: period.from, to: period.to },
        accountType,
        order: least.test(rest) ? "least" : "most",
        limit: limit ?? null,
      },
      today
    ),
    unused: Array.from(new Set(unused)),
  };
}
