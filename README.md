# זוגי-פיננס (גרסת ענן מלאה)

פרויקט React + Vite + Tailwind CSS + Supabase לניהול כספים זוגי בזמן אמת (מזרחי טפחות, כאל ומקס).

## שלבי התקנה והעלאה לענן (חינם)
1. **פתיחת פרויקט ב-Supabase:**
   - היכנסו ל-[Supabase](https://supabase.com) וצרו פרויקט חדש.
   - עברו ל-**SQL Editor**, הדביקו את התוכן של `supabase/schema.sql` והריצו (Run).
   - עברו ל-**Authentication -> Users** וצרו שני משתמשים (לך ולאשתך), והוסיפו שורה לכל אחד בטבלת `household_members` עם אותו `household_id`.
2. **העלאה ל-Vercel:**
   - התקינו מקומית עם `npm install` והגדירו `.env` לפי `.env.example`, או העלו ל-GitHub וחברו ל-Vercel.
   - הגדירו ב-Vercel את `VITE_SUPABASE_URL` ו-`VITE_SUPABASE_ANON_KEY`.
   - מיד לאחר הפריסה שניכם תוכלו להיכנס מהטלפון ומהמחשב ולראות את הנתונים בסנכרון מלא.
