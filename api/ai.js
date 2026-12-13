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

  try {
    const { question, context } = req.body || {};
    if (!question) {
      return res.status(400).json({ error: 'שאלה ריקה' });
    }

    const systemPrompt = `אתה יועץ פיננסי זוגי חכם, ישיר ופרקטי עבור משק בית ישראלי (משתמשים באפליקציית זוגי-פיננס עם בנק מזרחי טפחות, כאל ומקס).
ענה בעברית טבעית, חמה וברורה, עם מספרים מדויקים מתוך הנתונים שקיבלת בלבד. אל תמציא מספרים.
הדגש תזרים, מסגרת מינוס, מועדי חיוב אשראי (כאל/מקס ב-2/3 לחודש מול משכורות), קצבאות, והמלצות פרקטיות קצרות.

נתוני משק הבית הנוכחיים (JSON):
${JSON.stringify(context || {}, null, 2)}`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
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
      }
    );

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
