export const CATEGORIES = [
  { id: 'מזון וסופר', color: '#4f46e5', icon: '🛒' },
  { id: 'דיור וחשבונות', color: '#0284c7', icon: '🏠' },
  { id: 'הלוואות ומימון', color: '#7c3aed', icon: '🏦' },
  { id: 'רכב ותחבורה', color: '#f59e0b', icon: '🚗' },
  { id: 'מסעדות ובילויים', color: '#ec4899', icon: '🍽️' },
  { id: 'בריאות וביטוח', color: '#8b5cf6', icon: '🩺' },
  { id: 'קניות ואונליין', color: '#06b6d4', icon: '🛍️' },
  { id: 'חינוך ומשפחה', color: '#f97316', icon: '👨‍👩‍👧' },
  { id: 'מנויים ותקשורת', color: '#6366f1', icon: '📱' },
  { id: 'מזומן וכספומט', color: '#0d9488', icon: '💵' },
  { id: 'עמלות ובנק', color: '#64748b', icon: '🧾' },
  { id: 'משכורת והכנסות', color: '#0ea5e9', icon: '💰' },
  { id: 'לא מסווג', color: '#94a3b8', icon: '❓' },
];

const KEYWORD_MAP = [
  { keys: ['כספומט', 'כספ.', 'בנק-קט', 'בנקט', 'משיכת מזומן'], cat: 'מזומן וכספומט' },
  { keys: ['נעמת', 'ויצו', 'לביא', 'חינוך', 'גני ילדים', 'אמונה', 'מעון', 'גן', 'צהרון', 'בית ספר', 'חוג', 'שילב', 'צעצוע', 'מרום', 'בית הצעצוע'], cat: 'חינוך ומשפחה' },
  { keys: ['עירית', 'עיריית', 'מיסים', 'ארנונה', 'חשמל', 'מי אביבים', 'הגיחון', 'מי מודיעין', 'תאגיד מים', 'ועד בית', 'גז', 'שכירות', 'משכנתא', 'טפחות'], cat: 'דיור וחשבונות' },
  { keys: ['הלוואה', 'פרעון', 'פירעון'], cat: 'הלוואות ומימון' },
  { keys: ['שופרסל', 'רמי לוי', 'יוחננוף', 'ויקטורי', 'אושר עד', 'טיב טעם', 'סופר', 'am:pm', 'מאפייה', 'חצי חינם', 'מחסני השוק', 'שפע ברכה', 'מאפה נאמן', 'מרכז הפיצוח', 'בורקס', 'לאכול בכייף'], cat: 'מזון וסופר' },
  { keys: ['דלק', 'פז', 'סונול', 'דור אלון', 'פנגו', 'סלופארק', 'רב קו', 'כביש 6', 'חניון', 'מוסך', 'אגד', 'רכבת', 'ליסינג', 'צמיגי', 'קאר גואו'], cat: 'רכב ותחבורה' },
  { keys: ['מסעדה', 'קפה', 'ארומה', 'וולט', 'wolt', 'תן ביס', 'קולנוע', 'פיצה', 'סושי', 'גפניקה', 'japanika', 'מקדונלדס', 'בר', 'לנדוור', 'מפעל הפיס', 'הטבות פיס', 'השמן', 'קפה עגנון', 'או חיון', 'אוחיון'], cat: 'מסעדות ובילויים' },
  { keys: ['מכבי', 'כללית', 'מאוחדת', 'לאומית', 'סופר פארם', 'בית מרקחת', 'ביטוח', 'הראל', 'מגדל', 'פניקס', 'איילון', 'מנורה'], cat: 'בריאות וביטוח' },
  { keys: ['אמזון', 'amazon', 'עליאקספרס', 'aliexpress', 'זארה', 'קסטרו', 'ksp', 'אייבורי', 'איקאה', 'ikea', 'אפל', 'apple', 'שיין', 'shein', 'עדיקה', 'פוקס', 'גולף', 'טרמינל', 'דלתא', 'fox', 'בזאר שטראוס', 'מקס סטוק', 'בית הטורקיז'], cat: 'קניות ואונליין' },
  { keys: ['בזק', 'פרטנר', 'סלקום', 'הוט', 'hot', 'גולן', 'סלולר', 'טוויק', 'prime video', 'disney', 'netflix', 'spotify', 'google', 'youtube'], cat: 'מנויים ותקשורת' },
  { keys: ['עמלת', 'עמלה', 'ריבית', 'ערוץ ישיר', 'דמי כרטיס'], cat: 'עמלות ובנק' },
  { keys: ['משכורת', 'משכור', 'שכר', 'זיכוי', 'קצבה', 'קיצבת', 'ביטוח לאומי', 'אפי קפיטל', 'פייבוקס'], cat: 'משכורת והכנסות' },
];

export function autoCategorize(desc, isIncome, customRules = []) {
  const lower = (desc || '').toLowerCase();
  for (const r of customRules) {
    if (r.keyword && lower.includes(r.keyword.toLowerCase())) {
      return { category: r.category, needsReview: false };
    }
  }
  for (const item of KEYWORD_MAP) {
    if (item.keys.some((k) => lower.includes(k))) {
      return { category: item.cat, needsReview: false };
    }
  }
  if (isIncome) return { category: 'משכורת והכנסות', needsReview: false };
  return { category: 'לא מסווג', needsReview: true };
}

export function isInternalCreditCharge(desc, account) {
  if (account !== 'מזרחי טפחות') return false;
  const d = (desc || '').toLowerCase();
  return (
    d.includes('כאל') ||
    d.includes('כא"ל') ||
    d.includes('ויזה') ||
    d.includes('מקס') ||
    d.includes('max') ||
    d.includes('לאומי קארד') ||
    d.includes('ישראכרט') ||
    d.includes('אמריקן אקספרס') ||
    d.includes('חיוב כרטיס')
  );
}

export function detectSourceFromFile(filename, selected) {
  if (selected && selected !== 'auto') return selected;
  const f = (filename || '').toLowerCase();
  if (f.includes('cal') || f.includes('כאל') || f.includes('visa')) return 'כאל';
  if (f.includes('max') || f.includes('מקס')) return 'מקס';
  return 'מזרחי טפחות';
}
