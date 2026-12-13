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
    const { mode = 'chat', question, context, items, categories, imageBase64, mimeType } = req.body || {};

    // Mode 1: Auto-categorize unknown merchants in bulk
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

    // Mode 2: Smart audit for duplicates & anomalies
    if (mode === 'audit') {
      const prompt = `אתה מבקר פיננסי זוגי חד עין. סרוק את נתוני משק הבית והעסקאות האחרונות ומצא:
1. חיובים כפולים או מנויים כפולים (למשל אותו שירות שירד פעמיים בחודש כמו Google One או ספק דומה).
2. קטגוריות או בתי עסק שקפצו בצורה חריגה.
3. סיכון תזרימי מול מסגרת המינוס ומועדי חיוב.
כתוב 3 עד 4 נקודות קצרות, חדות ופרקטיות בעברית (בלי הקדמה ובלי סיכום מיותר), עם מספרים מדויקים מתוך הנתונים בלבד.

נתונים:
${JSON.stringify(context || {})}`;

      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 700 },
        }),
      });
      const data = await r.json();
      if (!r.ok) return res.status(r.status).json({ error: 'GEMINI_ERROR', message: data?.error?.message });
      const answer = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('\n') || '';
      return res.status(200).json({ answer });
    }

    // Mode 3: Vision extraction from screenshot / receipt / bank photo
    if (mode === 'vision') {
      if (!imageBase64 || !mimeType) {
        return res.status(400).json({ error: 'חסרה תמונה לניתוח' });
      }
      const prompt = `נתח את צילום המסך / המסמך המצורף של בנק, כרטיס אשראי, לוח סילוקין או קבלה מישראל.
חלץ JSON בלבד בפורמט הבא (השמט שדות שלא קיימים בתמונה):
{
  "summary": "תיאור קצר בעברית של מה שזוהה בתמונה",
  "bankBalance": null או מספר (למשל -5555.31),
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

    // Default Mode: Financial Advisor Chat
    if (!question) {
      return res.status(400).json({ error: 'שאלה ריקה' });
    }

    const systemPrompt = `אתה יועץ פיננסי זוגי חכם, ישיר ופרקטי עבור משק בית ישראלי (משתמשים באפליקציית זוגי-פיננס עם בנק מזרחי טפחות, כאל ומקס).
ענה בעברית טבעית, חמה וברורה, עם מספרים מדויקים מתוך הנתונים שקיבלת בלבד. אל תמציא מספרים.
הדגש תזרים, מסגרת מינוס, מועדי חיוב אשראי (כאל/מקס ב-2/3 לחודש מול משכורות), קצבאות, והמלצות פרקטיות קצרות.

נתוני משק הבית הנוכחיים (JSON):
${JSON.stringify(context || {}, null, 2)}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: `${systemPrompt}\n\nשאלת המשתמש: ${question}` }],
          },
        ],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 1200,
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
