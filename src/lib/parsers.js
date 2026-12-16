import * as XLSX from 'xlsx';
import * as pdfjsLib from 'pdfjs-dist';

pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.mjs`;

export function normalizeDate(val) {
  if (!val) return null;
  if (val instanceof Date && !isNaN(val)) return val.toISOString().slice(0, 10);
  const s = String(val).trim();
  const m = s.match(/^(\d{1,2})[\/\.\-](\d{1,2})[\/\.\-](\d{2,4})$/);
  if (m) {
    let [, d, mo, y] = m;
    if (y.length === 2) y = '20' + y;
    return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return null;
}

function parseNum(v) {
  if (typeof v === 'number') return v;
  const n = parseFloat(String(v || '').replace(/[₪,\s]/g, ''));
  return isNaN(n) ? 0 : n;
}

function detectSource(headers, titleText, filename) {
  const hJoined = (headers || []).join(' ');
  // If table has bank checking columns (חובה + זכות or יתרה), it is ALWAYS a bank statement!
  if ((hJoined.includes('חובה') && hJoined.includes('זכות')) || hJoined.includes('יתרה')) {
    return 'מזרחי טפחות';
  }
  const combined = `${filename || ''} ${titleText || ''}`.toLowerCase();
  if (combined.includes('כאל') || combined.includes('cal') || combined.includes('ויזה')) return 'כאל';
  if (combined.includes('מקס') || combined.includes('max') || combined.includes('לאומי קארד')) return 'מקס';
  if (combined.includes('מזרחי') || combined.includes('טפחות') || combined.includes('עו"ש')) return 'מזרחי טפחות';
  return null;
}

export async function parseStatementFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (ext === 'pdf') return parsePdf(file);

  const buf = await file.arrayBuffer();
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(buf.slice(0, 600)).toLowerCase();
  let rows = [];
  if (headText.includes('<html') || headText.includes('<table')) {
    const htmlStr = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    const doc = new DOMParser().parseFromString(htmlStr, 'text/html');
    rows = Array.from(doc.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th, td')).map((td) => td.textContent.trim())
    );
  } else {
    const wb = XLSX.read(buf, { type: 'array', cellDates: true });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  }

  let headerIdx = rows.findIndex((r) => {
    const j = r.join(' ');
    return j.includes('תאריך') && (j.includes('סכום') || j.includes('חובה') || j.includes('זכות') || j.includes('בית עסק') || j.includes('בית העסק') || j.includes('תיאור'));
  });
  if (headerIdx === -1) headerIdx = 0;

  const headers = (rows[headerIdx] || []).map((h) => String(h || '').replace(/\s+/g, ' ').trim());
  const titleText = rows.slice(0, headerIdx).map((r) => r.join(' ')).join(' ');
  const detectedSource = detectSource(headers, titleText, file.name);

  const findCol = (keys) => headers.findIndex((h) => keys.some((k) => h.includes(k)));
  const dateCol = findCol(['תאריך עסקה', 'תאריך']);
  const descCol = findCol(['שם בית העסק', 'שם בית עסק', 'תיאור', 'פרטים', 'תנועה']);
  const debitCol = findCol(['חובה']);
  const creditCol = findCol(['זכות']);
  const chargeCol = findCol(['סכום חיוב', 'סכום החיוב', 'סכום עסקה', 'סכום']);
  const txAmountCol = findCol(['סכום עסקה', 'סכום']);
  const billingDateCol = findCol(['תאריך חיוב']);
  const noteCol = findCol(['הערות', 'פירוט', 'תשלומים', 'סוג עסקה']);
  const balanceCol = findCol(['יתרה']);

  const out = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((c) => c === '')) continue;
    const tx_date = normalizeDate(dateCol >= 0 ? row[dateCol] : row[0]);
    const description = String(descCol >= 0 ? row[descCol] : row[1] || '').trim();
    if (!tx_date || !description) continue;

    let amount = 0;
    let tx_type = 'expense';
    if (debitCol >= 0 || creditCol >= 0) {
      const deb = parseNum(debitCol >= 0 ? row[debitCol] : 0);
      const cred = parseNum(creditCol >= 0 ? row[creditCol] : 0);
      if (cred > 0) { amount = cred; tx_type = 'income'; }
      else if (deb > 0) { amount = deb; tx_type = 'expense'; }
    } else if (chargeCol >= 0) {
      let rawVal = row[chargeCol];
      if ((rawVal === '' || rawVal === null || rawVal === undefined) && txAmountCol >= 0) {
        rawVal = row[txAmountCol];
      }
      const val = parseNum(rawVal);
      if (val < 0) { amount = Math.abs(val); tx_type = 'income'; }
      else { amount = val; tx_type = 'expense'; }
    }
    if (amount < 0.01) continue;

    let installment_current = null;
    let installment_total = null;
    const note = noteCol >= 0 ? String(row[noteCol] || '') : '';
    const fullRowText = row.map((c) => String(c || '')).join(' ');
    const combinedInst = description + ' ' + note + ' ' + fullRowText;
    let instMatch = combinedInst.match(/(?:תשלום\s*(?:מס\'?\s*)?)?(\d+)\s*(?:מתוך|מ-|מ\s+)\s*(\d+)/);
    if (!instMatch) {
      // Match "תשלום 3/12" anywhere or "3/12" in note/type columns (avoiding dates like DD/MM/YYYY)
      instMatch = combinedInst.match(/תשלום\s*(\d{1,2})\s*\/\s*(\d{1,2})(?!\s*\/)/) ||
        (note ? note.match(/(?:^|\s)(\d{1,2})\s*\/\s*(\d{1,2})(?:$|\s)/) : null);
    }
    if (instMatch) {
      const cur = parseInt(instMatch[1], 10);
      const tot = parseInt(instMatch[2], 10);
      if (cur >= 1 && tot >= cur && tot <= 120) {
        installment_current = cur;
        installment_total = tot;
      }
    }

    let finalDate = tx_date;
    if (billingDateCol >= 0 && row[billingDateCol]) {
      const bDate = normalizeDate(row[billingDateCol]);
      if (bDate) {
        const [by, bm, bd] = bDate.split('-').map(Number);
        let sy = by;
        let sm = bd <= 15 ? bm - 1 : bm;
        if (sm <= 0) { sm = 12; sy -= 1; }
        const spendMonth = `${sy}-${String(sm).padStart(2, '0')}`;
        if (tx_date.slice(0, 7) < spendMonth) {
          finalDate = `${spendMonth}-${bDate.slice(8, 10)}`;
        }
      }
    }

    const balance = balanceCol >= 0 && row[balanceCol] !== '' ? parseNum(row[balanceCol]) : null;
    out.push({ tx_date: finalDate, description, amount, tx_type, installment_current, installment_total, balance });
  }
  const withBal = out.filter((r) => r.balance !== null);
  let latestBalance = null;
  if (withBal.length > 0) {
    const isAscending = withBal[0].tx_date < withBal[withBal.length - 1].tx_date;
    const maxDate = withBal.reduce((m, r) => (r.tx_date > m ? r.tx_date : m), withBal[0].tx_date);
    const onMaxDate = withBal.filter((r) => r.tx_date === maxDate);
    latestBalance = isAscending ? onMaxDate[onMaxDate.length - 1].balance : onMaxDate[0].balance;
  }
  return { rows: out, detectedSource, latestBalance };
}

async function parsePdf(file) {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const lines = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const byY = {};
    content.items.forEach((item) => {
      const y = Math.round(item.transform[5] / 4) * 4;
      if (!byY[y]) byY[y] = [];
      byY[y].push({ x: item.transform[4], str: item.str });
    });
    Object.keys(byY)
      .sort((a, b) => b - a)
      .forEach((y) => {
        const text = byY[y].sort((a, b) => b.x - a.x).map((i) => i.str).join(' ').trim();
        if (text) lines.push(text);
      });
  }

  const headText = lines.slice(0, 12).join(' ');
  let detectedSource = detectSource([], headText, file.name);
  if (!detectedSource && (headText.includes('עובר ושב') || headText.includes('יתרה נוכחית'))) {
    detectedSource = 'מזרחי טפחות';
  }

  let latestBalance = null;
  for (const l of lines.slice(0, 15)) {
    if (l.includes('יתרה נוכחית')) {
      const bm = l.match(/(-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|-?\d+(?:\.\d{1,2})?)(-?)/);
      // Look for trailing minus or ₪-
      const neg = l.includes('₪-') || /\d-/.test(l);
      const nums = [...l.matchAll(/(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)/g)].map((m) => parseFloat(m[1].replace(/,/g, '')));
      const balCandidates = nums.filter((n) => n > 100 || l.includes('₪'));
      if (balCandidates.length > 0) {
        const val = balCandidates[balCandidates.length - 1];
        latestBalance = neg ? -Math.abs(val) : val;
      }
      break;
    }
  }

  const results = [];
  const dateRegex = /(\d{2}[\/\.\-]\d{2}[\/\.\-]\d{2,4})/;
  const amountRegex = /(-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?-?)/g;
  lines.forEach((line) => {
    if (line.includes('יתרה נוכחית') || line.includes('תנועות בחשבון') || line.includes('עמוד ')) return;
    const dMatch = line.match(dateRegex);
    if (!dMatch) return;
    const tx_date = normalizeDate(dMatch[1]);
    if (!tx_date) return;

    const rest = line.replace(dMatch[0], ' ');
    const tokens = [...rest.matchAll(amountRegex)]
      .map((m) => m[1])
      .filter((t) => t.includes('.') || t.includes(',') || t.endsWith('-'));

    if (tokens.length === 0) return;
    // First decimal/amount token is usually transaction amount (second is running balance, last integer is reference)
    const amtTok = tokens[0];
    const isNeg = amtTok.startsWith('-') || amtTok.endsWith('-');
    const amount = Math.abs(parseFloat(amtTok.replace(/[-,]/g, '')));
    if (!amount || amount < 0.01 || amount > 500000) return;

    const tx_type = isNeg ? 'expense' : 'income';
    const description = rest
      .replace(dateRegex, '')
      .replace(/-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?-?/g, '')
      .replace(/\s+/g, ' ')
      .trim() || 'תנועה מ-PDF';

    results.push({ tx_date, description, amount, tx_type, installment_current: null, installment_total: null, balance: null });
  });
  return { rows: results, detectedSource, latestBalance };
}

export async function parseLoanScheduleFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  const today = new Date().toISOString().slice(0, 10);
  let scheduleRows = [];

  if (ext === 'pdf') {
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    const lines = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const byY = {};
      content.items.forEach((item) => {
        const y = Math.round(item.transform[5] / 4) * 4;
        if (!byY[y]) byY[y] = [];
        byY[y].push({ x: item.transform[4], str: item.str });
      });
      Object.keys(byY)
        .sort((a, b) => b - a)
        .forEach((y) => {
          const text = byY[y].sort((a, b) => b.x - a.x).map((i) => i.str).join(' ').trim();
          if (text) lines.push(text);
        });
    }
    const dateRegex = /(\d{1,2}[\/\.\-]\d{1,2}[\/\.\-]\d{2,4})/;
    const numRegex = /(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)/g;
    lines.forEach((line) => {
      const dm = line.match(dateRegex);
      if (!dm) return;
      const d = normalizeDate(dm[1]);
      if (!d) return;
      const afterDate = line.replace(dm[1], ' ');
      const nums = [...afterDate.matchAll(numRegex)]
        .map((m) => parseFloat(m[1].replace(/,/g, '')))
        .filter((n) => !isNaN(n));
      if (nums.length >= 2) {
        const remainingPrincipal = nums[nums.length - 1];
        const monthly = nums[nums.length - 2];
        scheduleRows.push({ date: d, monthly, remainingPrincipal });
      }
    });
  } else {
    const buf = await file.arrayBuffer();
    const headText = new TextDecoder('utf-8', { fatal: false }).decode(buf.slice(0, 600)).toLowerCase();
    let rows = [];
    if (headText.includes('<html') || headText.includes('<table')) {
      const htmlStr = new TextDecoder('utf-8', { fatal: false }).decode(buf);
      const doc = new DOMParser().parseFromString(htmlStr, 'text/html');
      rows = Array.from(doc.querySelectorAll('tr')).map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((td) => td.textContent.trim())
      );
    } else {
      const wb = XLSX.read(buf, { type: 'array', cellDates: true });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    }

    let headerIdx = rows.findIndex((r) => {
      const j = r.join(' ');
      return j.includes('תאריך') && (j.includes('קרן') || j.includes('החזר') || j.includes('יתרה') || j.includes('יתרת'));
    });
    if (headerIdx === -1) headerIdx = 0;

    const headers = (rows[headerIdx] || []).map((h) => String(h || '').trim());
    const findCol = (keys) => headers.findIndex((h) => keys.some((k) => h.includes(k)));
    const dateCol = findCol(['תאריך חיוב', 'תאריך']);
    const monthlyCol = findCol(['סך החזר', 'החזר חודשי', 'סכום החזר', 'סה"כ החזר', 'סכום']);
    const remCol = findCol(['יתרת הקרן', 'יתרת קרן', 'יתרה']);

    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.every((c) => c === '')) continue;
      const d = normalizeDate(dateCol >= 0 ? row[dateCol] : row[0]);
      if (!d) continue;
      const monthly = monthlyCol >= 0 ? parseNum(row[monthlyCol]) : 0;
      const remainingPrincipal = remCol >= 0 ? parseNum(row[remCol]) : 0;
      if (monthly > 0 || remainingPrincipal > 0) {
        scheduleRows.push({ date: d, monthly, remainingPrincipal });
      }
    }
  }

  if (scheduleRows.length === 0) return null;
  scheduleRows.sort((a, b) => a.date.localeCompare(b.date));

  const pastOrToday = scheduleRows.filter((r) => r.date <= today);
  const future = scheduleRows.filter((r) => r.date > today);
  const currentRow = pastOrToday.length > 0 ? pastOrToday[pastOrToday.length - 1] : scheduleRows[0];
  const lastRow = scheduleRows[scheduleRows.length - 1];
  const dayOfMonth = parseInt((currentRow.date || '').slice(8, 10), 10) || 10;

  return {
    name: file.name.replace(/\.[^.]+$/, ''),
    monthly: currentRow.monthly || (future[0] ? future[0].monthly : 0),
    remainingPrincipal: currentRow.remainingPrincipal,
    totalPayments: scheduleRows.length,
    remainingPayments: future.length,
    endDate: lastRow.date,
    dayOfMonth,
  };
}
