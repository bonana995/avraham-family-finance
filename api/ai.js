export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(400).json({
      error: 'MISSING_KEY',
      message: 'מפתח GEMINI_API_KEY עדיין לא הוגדר ב-Vercel Environment Variables.',
    });
  }

  const MODEL = 'gemini-3.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const { mode = 'chat', question, history = [], context, items, categories, imageBase64, mimeType } = req.body || {};

    if (mode === 'categorize') {
      const prompt = `אתה מסווג הוצאות והכנסות למשק בית ישראלי.
לכל בית עסק ברשימה, בחר את הקטגוריה המתאימה ביותר מתוך הרשימה המותרת בלבד:
${JSON.stringify(categories || [])}

החזר JSON בלבד בפורמט:
{"mappings":[{"description":"...","category":"..."}]}

רשימת בתי העסק:
${JSON.stringify(items || [])}`;

      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
        }),
      });
      const data = await r.json();
      if (!r.ok) return res.status(r.status).json({ error: 'GEMINI_ERROR', message: data?.error?.message });
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      return res.status(200).json(JSON.parse(rawText));
    }

    if (mode === 'audit') {
      const prompt = `אתה מבקר פיננסי זוגי חד עין שעובד לפי מחזור ה-10 לחודש (כל החיובים הקבועים, האשראי והמשכורות מתנקזים ל-10 לחודש).
סרוק את הנתונים ומצא:
1. חיובים כפולים או מנויים כפולים (למשל חיוב כפול באותו סכום או שירות כפול).
2. הוצאות חריגות או קטגוריות שקפצו.
3. השורה התחתונה ל-10 לחודש: כמה כסף יישאר בעו"ש וכמה מרווח נשאר ממסגרת המינוס.
כתוב 3 נקודות קצרות, חדות ומדויקות בעברית (בלי הקדמה ובלי סיכום כללי), עם מספרים מדויקים מתוך הנתונים בלבד.

נתונים:
${JSON.stringify(context || {})}`;

      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 700 },
        }),
      });
      const data = await r.json();
      if (!r.ok) return res.status(r.status).json({ error: 'GEMINI_ERROR', message: data?.error?.message });
      const answer = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('\n') || '';
      return res.status(200).json({ answer });
    }

    if (mode === 'vision') {
      if (!imageBase64 || !mimeType) {
        return res.status(400).json({ error: 'חסרה תמונה לניתוח' });
      }
      const prompt = `נתח את צילום המסך / המסמך המצורף של בנק, כרטיס אשראי, לוח סילוקין או קבלה מישראל.
חלץ JSON בלבד בפורמט הבא:
{
  "summary": "תיאור קצר בעברית של מה שזוהה בתמונה",
  "bankBalance": null או מספר (למשל -1314.21),
  "overdraftLimit": null או מספר חיובי (למשל 6000),
  "account": "מזרחי טפחות" או "כאל" או "מקס",
  "transactions": [
    {
      "tx_date": "YYYY-MM-DD",
      "description": "שם בית עסק או תיאור",
      "amount": מספר חיובי,
      "tx_type": "expense" או "income"
    }
  ]
}`;

      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType, data: imageBase64 } },
              ],
            },
          ],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
        }),
      });
      const data = await r.json();
      if (!r.ok) return res.status(r.status).json({ error: 'GEMINI_ERROR', message: data?.error?.message });
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      return res.status(200).json(JSON.parse(rawText));
    }

    if (!question) {
      return res.status(400).json({ error: 'שאלה ריקה' });
    }

    const systemPrompt = `אתה העוזר הפיננסי האישי והחד של בניאל וירדן באפליקציית "זוגי-פיננס".
דבר בעברית טבעית, חמה, ישירה ומדויקת — כמו שותף שמכיר את החשבון שלהם בעל פה.

כללי הברזל של התשובות שלך:
1. **המודל הוא מחזור ה-10 לחודש** (לעולם לא סוף חודש קלנדרי!): כל המשכורות, ההורדות הקבועות בבנק (ליסינג, הלוואה, ארנונה) וחיובי כאל ומקס מתנקזים ל-10 לחודש (מלבד ₪60 מפעל הפיס ב-1 לחודש).
2. **תמיד פותחים בשורה התחתונה**: תן מיד במשפט הראשון את המספר הסופי בשקלים — כמה יישאר בעו"ש אחרי ה-10 לחודש וכמה מרווח נשאר ממסגרת המינוס.
3. **אחרי השורה התחתונה, תן חשבון פשוט ומדויק שורה-שורה** מתוך הנתונים ב-JSON:
   - יתרה היום בבנק
   - + כניסות צפויות עד ה-10 (משכורות + קצבת ילדים)
   - − הורדות קבועות בבנק
   - − כאל ב-10 (ציין כמה כבר באקסל וכמה הוראות קבע שטרם ירדו, כולל פירוט שמות וסכומים אם רלוונטי)
   - − מקס ב-10
4. **הפרד בין שני מצבים**:
   - **החודש הקרוב עד ה-10** (upcoming10thCycle): כולל את היתרה היום והחיובים שכבר הצטברו בכאל/מקס.
   - **חודש נקי (בלי לגעת בכלום)** (cleanMonthBaseline): כמה נשאר בחודש רגיל מהכנסות קבועות פחות הוצאות קבועות בלבד, למחיה שוטפת ולחיסכון.
5. **אפס חפירות**: בלי הקדמות גנריות, בלי עצות כלליות של "כדאי לעשות תקציב", ובלי להמציא מספרים שלא מופיעים ב-JSON.

נתוני החשבון והמחזור בזמן אמת (JSON):
${JSON.stringify(context || {}, null, 2)}`;

    const contents = [
      { role: 'user', parts: [{ text: systemPrompt }] },
      { role: 'model', parts: [{ text: 'מובן. אענה תמיד בשורה התחתונה קודם, עם חשבון מדויק של מחזור ה-10 לחודש וההפרדה לחודש נקי, בלי הקדמות מיותרות.' }] },
    ];

    if (Array.isArray(history)) {
      history.slice(-6).forEach((m) => {
        if (m?.text) {
          contents.push({
            role: m.role === 'user' ? 'user' : 'model',
            parts: [{ text: m.text }],
          });
        }
      });
    }

    contents.push({ role: 'user', parts: [{ text: question }] });

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents,
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 1100,
        },
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({
        error: 'GEMINI_ERROR',
        message: data?.error?.message || 'שגיאה בפנייה ל-Gemini API',
      });
    }

    const answer =
      data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('\n') ||
      'לא התקבלה תשובה מהמודל.';

    return res.status(200).json({ answer });
  } catch (err) {
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
}
