import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext } from "react";

export type Language = "ar" | "en";

const en = {
  appName: "PharmaFlow",
  switchLanguage: "عربي",
  signInTitle: "Sign in",
  signInAgain: "Your session ended. Sign in again to send your visits.",
  server: "Server address",
  company: "Company code",
  email: "Email",
  password: "Password",
  signIn: "Sign in",
  signingIn: "Signing in…",
  badServer: "Write the server address, starting with https://",
  noConnection: "The server could not be reached. Check your connection.",
  firstTime:
    "The first sign-in needs a connection. After that you can record visits without one.",
  signOut: "Sign out",
  signOutUnsent:
    "Some visits were not sent yet. They stay on this phone and are sent when you sign in here again.",
  signOutPlain: "The customer list is removed from this phone.",
  cancel: "Cancel",
  notField: "This app is for representatives. Your role cannot record visits.",
  closed: "Visits are not open for your company.",
  allSent: "All visits are sent",
  waitingOne: "1 visit is waiting to be sent",
  waitingMany: "{n} visits are waiting to be sent",
  sending: "Sending…",
  offline: "No connection. You can keep recording.",
  sessionEnded: "Sign in again to send your visits",
  sendNow: "Send now",
  recordVisit: "Record a visit",
  plan: "Planned visits",
  late: "Late",
  today: "Today",
  next: "Coming up",
  noPlan: "No visits are planned for you in the next two weeks.",
  noCopy:
    "The customer list is not on this phone yet. Connect once to download it.",
  updated: "Updated {when}",
  myVisits: "My visits on this phone",
  noVisits: "Visits you record appear here.",
  pending: "Waiting",
  sent: "Sent",
  refused: "Not accepted",
  refusedReason: "The server did not accept this visit: {reason}",
  fix: "Correct",
  tryAgain: "Try again",
  chooseCustomer: "Who did you visit?",
  search: "Search by name or specialty",
  noMatch: "No customer matches this search.",
  more: "Showing the first {n}. Search to narrow the list.",
  back: "Back",
  objective: "What was the visit about?",
  products: "Products discussed",
  productsHint: "Separate names with a comma",
  nextSteps: "Next steps (optional)",
  when: "When was the visit?",
  yesterday: "Yesterday",
  time: "Time",
  save: "Save visit",
  savedTitle: "Visit saved",
  savedText:
    "It is on this phone and is sent as soon as there is a connection.",
  leave: "Leave without saving?",
  leaveText: "What you wrote is lost.",
  leaveYes: "Leave",
  stay: "Stay",
  needObjective: "Write what the visit was about.",
  needProducts: "Write one to 40 products.",
  productTooLong: "A product name is too long. Separate names with a comma.",
  badTime: "Write the time like 14:30.",
  futureTime: "The visit time is still to come.",
  shift: "Shift and location",
  shiftOn: "Your location is recorded until you end the shift.",
  shiftOff: "Your location is never recorded outside a shift.",
  startShift: "Start shift",
  endShift: "End shift",
  disclosure:
    "During the shift the app records your location every 60 seconds, or every 15 seconds within 200 metres of a planned visit, also when the screen is off. It stops as soon as you end the shift. Locations are kept for 90 days.",
  agree: "I agree, start the shift",
  permission:
    "Allow location “all the time” for PharmaFlow in the phone settings, then start the shift again.",
  nextStop: "Next stop",
  navigate: "Open in maps",
  priorities: "Suggested visits this week",
  content: "Approved content",
  present: "Record as shown",
  presented: "Recorded",
  aiTitle: "Turn a note into a visit",
  aiHint: "Write freely, then review what was filled in before you save.",
  aiFill: "Fill in the visit",
  aiSamples: "Samples mentioned: {names}. Record them separately.",
  failed: "It did not work",
  hcp: "Doctor",
  pharmacy: "Pharmacy",
  hospital: "Hospital",
  distributor: "Distributor",
  organization: "Organization",
  briefTitle: "Before the visit",
  briefOffline: "The summary of this customer needs a connection.",
  briefFirst: "This is the first recorded visit to this customer.",
  briefNext: "Agreed last time: {text}",
  briefGap: "Last visited {days} days ago.",
  briefLate: "Late payments: {money}",
  briefStopped: "Last invoice was {days} days ago.",
  briefPlanned: "Planned objective",
  briefPeople: "People there",
  briefSamples: "Samples given in 90 days",
  briefBought: "Bought in 180 days",
  briefOwed: "Owed now",
  briefVisits: "Last visits",
  briefWrite: "Suggest talking points with AI",
  briefPoints: "Points to raise",
  briefQuestions: "Questions to ask",
  briefWritten:
    "Written by AI from the records above. Check it before you rely on it.",
  checkTitle:
    "Look at these words before saving. You can still save the visit.",
  checkAi: "Check the note with AI",
  checkClean:
    "The AI check found nothing. You are still responsible for the note.",
};

const ar: Record<keyof typeof en, string> = {
  appName: "PharmaFlow",
  switchLanguage: "English",
  signInTitle: "تسجيل الدخول",
  signInAgain: "انتهت جلستك. سجّل الدخول مرة أخرى لإرسال زياراتك.",
  server: "عنوان السيرفر",
  company: "كود الشركة",
  email: "البريد الإلكتروني",
  password: "كلمة المرور",
  signIn: "دخول",
  signingIn: "جارٍ الدخول…",
  badServer: "اكتب عنوان السيرفر ويبدأ بـ https://",
  noConnection: "تعذّر الوصول إلى السيرفر. راجع اتصالك بالإنترنت.",
  firstTime:
    "أول دخول يحتاج إلى إنترنت. بعدها يمكنك تسجيل الزيارات من غير اتصال.",
  signOut: "خروج",
  signOutUnsent:
    "توجد زيارات لم تُرسل بعد. ستبقى على هذا الهاتف وتُرسل عندما تسجّل الدخول عليه مرة أخرى.",
  signOutPlain: "ستُحذف قائمة العملاء من هذا الهاتف.",
  cancel: "إلغاء",
  notField: "هذا التطبيق للمندوبين. دورك لا يسمح بتسجيل الزيارات.",
  closed: "خاصية الزيارات غير مفتوحة لشركتك.",
  allSent: "كل الزيارات أُرسلت",
  waitingOne: "زيارة واحدة في انتظار الإرسال",
  waitingMany: "زيارات في انتظار الإرسال: {n}",
  sending: "جارٍ الإرسال…",
  offline: "لا يوجد اتصال. يمكنك الاستمرار في التسجيل.",
  sessionEnded: "سجّل الدخول مرة أخرى لإرسال زياراتك",
  sendNow: "إرسال الآن",
  recordVisit: "تسجيل زيارة",
  plan: "الزيارات المخططة",
  late: "متأخرة",
  today: "اليوم",
  next: "القادمة",
  noPlan: "لا توجد زيارات مخططة لك خلال الأسبوعين القادمين.",
  noCopy:
    "قائمة العملاء ليست على هذا الهاتف بعد. اتصل بالإنترنت مرة واحدة لتنزيلها.",
  updated: "آخر تحديث {when}",
  myVisits: "زياراتي على هذا الهاتف",
  noVisits: "الزيارات التي تسجّلها تظهر هنا.",
  pending: "في الانتظار",
  sent: "أُرسلت",
  refused: "لم تُقبل",
  refusedReason: "لم يقبل السيرفر هذه الزيارة: {reason}",
  fix: "تصحيح",
  tryAgain: "إعادة المحاولة",
  chooseCustomer: "من الذي زرته؟",
  search: "ابحث بالاسم أو التخصص",
  noMatch: "لا يوجد عميل مطابق للبحث.",
  more: "تظهر أول {n} نتيجة. ابحث لتضييق القائمة.",
  back: "رجوع",
  objective: "ما موضوع الزيارة؟",
  products: "المنتجات التي ناقشتها",
  productsHint: "افصل بين الأسماء بفاصلة",
  nextSteps: "الخطوات القادمة (اختياري)",
  when: "متى كانت الزيارة؟",
  yesterday: "أمس",
  time: "الساعة",
  save: "حفظ الزيارة",
  savedTitle: "حُفظت الزيارة",
  savedText: "الزيارة محفوظة على الهاتف وتُرسل فور توفر الاتصال.",
  leave: "الخروج بدون حفظ؟",
  leaveText: "سيضيع ما كتبته.",
  leaveYes: "خروج",
  stay: "البقاء",
  needObjective: "اكتب موضوع الزيارة.",
  needProducts: "اكتب من منتج واحد إلى 40 منتجًا.",
  productTooLong: "اسم أحد المنتجات طويل جدًا. افصل بين الأسماء بفاصلة.",
  badTime: "اكتب الساعة مثل 14:30.",
  futureTime: "وقت الزيارة لم يأتِ بعد.",
  shift: "الوردية والموقع",
  shiftOn: "يُسجَّل موقعك حتى تنهي الوردية.",
  shiftOff: "لا يُسجَّل موقعك أبدًا خارج الوردية.",
  startShift: "بدء الوردية",
  endShift: "إنهاء الوردية",
  disclosure:
    "أثناء الوردية يسجّل التطبيق موقعك كل 60 ثانية، أو كل 15 ثانية على بُعد 200 متر من زيارة مخططة، حتى والشاشة مغلقة. يتوقف التسجيل فور إنهاء الوردية. تُحفظ المواقع لمدة 90 يومًا.",
  agree: "أوافق، ابدأ الوردية",
  permission:
    "اسمح لتطبيق PharmaFlow بالموقع «طوال الوقت» من إعدادات الهاتف، ثم ابدأ الوردية مرة أخرى.",
  nextStop: "المحطة القادمة",
  navigate: "فتح في الخرائط",
  priorities: "زيارات مقترحة هذا الأسبوع",
  content: "المحتوى المعتمد",
  present: "تسجيل أنه عُرض",
  presented: "سُجّل",
  aiTitle: "تحويل ملاحظة إلى زيارة",
  aiHint: "اكتب بحرية، ثم راجع البيانات قبل الحفظ.",
  aiFill: "ملء بيانات الزيارة",
  aiSamples: "عينات مذكورة: {names}. سجّلها بشكل منفصل.",
  failed: "لم تنجح العملية",
  hcp: "طبيب",
  pharmacy: "صيدلية",
  hospital: "مستشفى",
  distributor: "موزّع",
  organization: "مؤسسة",
  briefTitle: "قبل الزيارة",
  briefOffline: "ملخص هذا العميل يحتاج إلى اتصال بالإنترنت.",
  briefFirst: "هذه أول زيارة مسجلة لهذا العميل.",
  briefNext: "اتفقتم المرة الماضية على: {text}",
  briefGap: "آخر زيارة كانت منذ {days} يوم.",
  briefLate: "مدفوعات متأخرة: {money}",
  briefStopped: "آخر فاتورة كانت منذ {days} يوم.",
  briefPlanned: "هدف الزيارة المخطط",
  briefPeople: "من ستقابل",
  briefSamples: "عينات سُلّمت خلال 90 يوماً",
  briefBought: "اشترى خلال 180 يوماً",
  briefOwed: "عليه الآن",
  briefVisits: "آخر الزيارات",
  briefWrite: "اقترح نقاط كلام بالذكاء الاصطناعي",
  briefPoints: "نقاط تتكلم فيها",
  briefQuestions: "أسئلة تسألها",
  briefWritten:
    "كتبه الذكاء الاصطناعي من السجلات أعلاه. راجعه قبل أن تعتمد عليه.",
  checkTitle: "راجع هذه الكلمات قبل الحفظ. يمكنك حفظ الزيارة في كل الأحوال.",
  checkAi: "افحص الملاحظة بالذكاء الاصطناعي",
  checkClean: "لم يجد الفحص شيئاً. تبقى أنت المسؤول عن الملاحظة.",
};

export type TextKey = keyof typeof en;
export type Translate = (
  key: TextKey,
  values?: Record<string, string | number>
) => string;

export const translator =
  (language: Language): Translate =>
  (key, values = {}) =>
    Object.entries(values).reduce(
      (text, [name, value]) => text.replace(`{${name}}`, String(value)),
      (language === "ar" ? ar : en)[key]
    );

const storageKey = "pharmaflow-mobile-language";
export async function readLanguage(): Promise<Language> {
  const saved = await AsyncStorage.getItem(storageKey);
  if (saved === "ar" || saved === "en") return saved;
  const phone = Intl.DateTimeFormat().resolvedOptions().locale;
  return phone.startsWith("ar") ? "ar" : "en";
}
export const saveLanguage = (language: Language) =>
  AsyncStorage.setItem(storageKey, language);

/** Western digits in both languages, like the web screens. */
export const formatWhen = (language: Language, date: Date) =>
  date.toLocaleString(language === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

export const LanguageContext = createContext<Language>("en");
export function useLanguage() {
  const language = useContext(LanguageContext);
  return { language, t: translator(language) };
}
