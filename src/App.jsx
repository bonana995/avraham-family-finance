import React, { useEffect, useMemo, useState } from 'react';
import {
  Wallet, LayoutDashboard, UploadCloud, ListFilter, Target,
  Plus, Search, Trash2, Sparkles, ArrowDownLeft, ArrowUpRight,
  Scale, CreditCard, LogOut, X, Check, Download, Eraser,
  TrendingUp, Store, Eye, EyeOff, Share2, Landmark, ChevronDown, ChevronUp
} from 'lucide-react';
import { supabase } from './lib/supabase';
import { parseStatementFile, parseLoanScheduleFile } from './lib/parsers';
import {
  CATEGORIES, autoCategorize, isInternalCreditCharge, detectSourceFromFile
} from './lib/categorizer';

const FIXED_CATEGORIES = new Set(['דיור וחשבונות', 'הלוואות ומימון', 'בריאות וביטוח', 'חינוך ומשפחה', 'מנויים ותקשורת']);
const KEY_BANK_BALANCE = '__BANK_BALANCE__';
const KEY_OVERDRAFT_LIMIT = '__OVERDRAFT_LIMIT__';
const KEY_IGNORE_PREFIX = '__IGNORE_COMMITMENT__:';
const KEY_LOAN_PREFIX = '__LOAN__:';
const KEY_CAL_UPCOMING = '__CAL_UPCOMING__';
const KEY_MAX_UPCOMING = '__MAX_UPCOMING__';
const KEY_EXPECTED_SALARIES = '__EXPECTED_SALARIES__';
const KEY_FIXED_PREFIX = '__FIXED_ITEM__:';
const DEFAULT_BANK_LOAN = {
  id: 'loan_bank_20k',
  name: 'הלוואה בנקאית (₪20,000)',
  monthly: 661.23,
  remainingPrincipal: 13059.68,
  totalPayments: 36,
  paidAsOfBase: 14,
  baseMonth: '2026-12',
  endDate: '2028-10-10',
  dayOfMonth: 10,
  isDefault: true,
};
const ONE_TIME_OR_CASH_RE = /(כספומט|כספ\.|בנק-קט|בנקט|משיכת מזומן|העברה באינטרנט|העברה בנקאית|^העברה\b|ביט|פייבוקס|paybox)/i;

function formatNIS(num) {
  const n = Number(num || 0);
  const abs = Math.abs(n).toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  return (n < 0 ? '-' : '') + '₪' + abs;
}

export default function App() {
  const [session, setSession] = useState(null);
  const [householdId, setHouseholdId] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [rules, setRules] = useState([]);
  const [budgets, setBudgets] = useState([]);
  const [goals, setGoals] = useState([]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');

  const [activeTab, setActiveTab] = useState('dashboard');
  const [filterMonth, setFilterMonth] = useState('all');
  const [filterAccount, setFilterAccount] = useState('all');
  const [txSearch, setTxSearch] = useState('');
  const [txCatFilter, setTxCatFilter] = useState('all');
  const [showInternal, setShowInternal] = useState(false);
  const [showReviewPanel, setShowReviewPanel] = useState(false);
  const [showCommitmentsDetail, setShowCommitmentsDetail] = useState(false);
  const [showLoanModal, setShowLoanModal] = useState(false);
  const [showCardModal, setShowCardModal] = useState(false);
  const [showSalaryModal, setShowSalaryModal] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMessages, setAiMessages] = useState([]);
  const [aiCategorizing, setAiCategorizing] = useState(false);
  const [aiAuditText, setAiAuditText] = useState('');
  const [aiAuditing, setAiAuditing] = useState(false);
  const [visionLoading, setVisionLoading] = useState(false);
  const [visionResult, setVisionResult] = useState(null);
  const [salaryInput, setSalaryInput] = useState('');
  const [cardForm, setCardForm] = useState({ cal: '', max: '' });
  const [showFixedModal, setShowFixedModal] = useState(false);
  const [fixedForm, setFixedForm] = useState({ name: '', amount: '', account: 'מזרחי טפחות', day: '10' });
  const [activeCardDetail, setActiveCardDetail] = useState(null);
  const [loanForm, setLoanForm] = useState({
    id: '', name: '', monthly: '', remainingPrincipal: '', totalPayments: '36', remainingPayments: '', endDate: '', dayOfMonth: '10'
  });
  const [showForecastDetail, setShowForecastDetail] = useState(false);

  const [importSource, setImportSource] = useState('auto');
  const [importOwner, setImportOwner] = useState('משותף');
  const [pendingRows, setPendingRows] = useState([]);
  const [pendingLatestBalance, setPendingLatestBalance] = useState(null);
  const [pendingImportAccount, setPendingImportAccount] = useState(null);
  const [toast, setToast] = useState(null);

  const [showBankModal, setShowBankModal] = useState(false);
  const [bankForm, setBankForm] = useState({ balance: '0', overdraft: '6000' });

  const [showAddTx, setShowAddTx] = useState(false);
  const [newTx, setNewTx] = useState({
    tx_type: 'expense',
    tx_date: new Date().toISOString().slice(0, 10),
    description: '',
    amount: '',
    category: 'מזון וסופר',
    account: 'מזרחי טפחות',
    owner_role: 'משותף',
  });

  const [showAddGoal, setShowAddGoal] = useState(false);
  const [newGoal, setNewGoal] = useState({ title: '', target_amount: '', current_amount: '0' });
  const [clearAccountModal, setClearAccountModal] = useState(false);
  const [accountToClear, setAccountToClear] = useState('מזרחי טפחות');

  function notify(msg, type = 'success') {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return;
    loadAll();
    const ch = supabase
      .channel('household-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'budgets' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'savings_goals' }, loadAll)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, [session]);

  async function loadAll() {
    const { data: member } = await supabase.from('household_members').select('household_id').limit(1).single();
    if (!member) return;
    setHouseholdId(member.household_id);

    const [txRes, ruleRes, budRes, goalRes] = await Promise.all([
      supabase.from('transactions').select('*').order('tx_date', { ascending: false }),
      supabase.from('category_rules').select('*'),
      supabase.from('budgets').select('*'),
      supabase.from('savings_goals').select('*').order('created_at', { ascending: true }),
    ]);
    const loadedTx = txRes.data || [];
    setTransactions(loadedTx);
    if (loadedTx.length > 0) {
      const months = Array.from(new Set(loadedTx.map((t) => (t.tx_date || '').slice(0, 7)).filter(Boolean))).sort().reverse();
      if (months[0]) setFilterMonth((prev) => (prev === 'all' ? months[0] : prev));
    }
    setRules(ruleRes.data || []);
    setBudgets(budRes.data || []);
    setGoals(goalRes.data || []);
  }

  async function handleLogin(e) {
    e.preventDefault();
    setAuthError('');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setAuthError('פרטי ההתחברות שגויים או שהמשתמש לא קיים');
  }

  // Bank balance & overdraft limit stored cleanly in budgets table
  const bankStatus = useMemo(() => {
    const balRow = budgets.find((b) => b.category === KEY_BANK_BALANCE);
    const ovRow = budgets.find((b) => b.category === KEY_OVERDRAFT_LIMIT);
    const balance = balRow ? Number(balRow.monthly_limit) : 0;
    const overdraft = ovRow ? Number(ovRow.monthly_limit) : 6000;
    const headroom = balance + overdraft; // How much money is left before hitting -overdraft
    const usedOverdraft = balance < 0 ? Math.abs(balance) : 0;
    const usedPct = overdraft > 0 ? Math.min(100, Math.round((usedOverdraft / overdraft) * 100)) : 0;
    return { balance, overdraft, headroom, usedPct, hasBalanceSet: Boolean(balRow) };
  }, [budgets]);

  const ignoredCommitments = useMemo(() => {
    return new Set(
      budgets
        .filter((b) => b.category && b.category.startsWith(KEY_IGNORE_PREFIX) && Number(b.monthly_limit) === 1)
        .map((b) => b.category.slice(KEY_IGNORE_PREFIX.length))
    );
  }, [budgets]);

  async function toggleIgnoreCommitment(desc) {
    if (!householdId || !desc) return;
    const key = KEY_IGNORE_PREFIX + desc.trim();
    const isIgnored = ignoredCommitments.has(desc.trim());
    await supabase.from('budgets').upsert(
      { household_id: householdId, category: key, monthly_limit: isIgnored ? 0 : 1 },
      { onConflict: 'household_id,category' }
    );
    notify(isIgnored ? 'הוחזר לחישוב הצפי' : 'הוסר מהצפי וההתחייבויות');
    loadAll();
  }

  const activeLoans = useMemo(() => {
    const saved = [];
    let defaultHidden = false;
    budgets.forEach((b) => {
      if (!b.category) return;
      if (b.category === '__LOAN_HIDE_DEFAULT__' && Number(b.monthly_limit) === 1) {
        defaultHidden = true;
        return;
      }
      if (b.category.startsWith(KEY_LOAN_PREFIX)) {
        try {
          const parsed = JSON.parse(b.category.slice(KEY_LOAN_PREFIX.length));
          saved.push({ ...parsed, dbCategory: b.category });
        } catch {}
      }
    });

    const hasSavedDefault = saved.some((l) => l.id === DEFAULT_BANK_LOAN.id);
    const list = [...(!defaultHidden && !hasSavedDefault ? [DEFAULT_BANK_LOAN] : []), ...saved];
    const nowYM = new Date().toISOString().slice(0, 7);
    const [ny, nm] = nowYM.split('-').map(Number);

    return list.map((l) => {
      const [by, bm] = (l.baseMonth || nowYM).split('-').map(Number);
      const elapsed = Math.max(0, (ny - by) * 12 + (nm - bm));
      const total = Number(l.totalPayments) || 0;
      const paid = Math.min(total || 999, (Number(l.paidAsOfBase) || 0) + elapsed);
      const remaining = total > 0 ? Math.max(0, total - paid) : Math.max(0, (Number(l.remainingPayments) || 0) - elapsed);
      return { ...l, paid, remaining, total };
    });
  }, [budgets]);

  async function saveLoan(e) {
    e.preventDefault();
    if (!householdId) return;
    const total = parseInt(loanForm.totalPayments, 10) || 0;
    const rem = parseInt(loanForm.remainingPayments, 10) || 0;
    const paidAsOfBase = total > 0 ? Math.max(0, total - rem) : 0;
    const id = loanForm.id || ('loan_' + Date.now());
    const payload = {
      id,
      name: loanForm.name.trim(),
      monthly: Number(loanForm.monthly) || 0,
      remainingPrincipal: Number(loanForm.remainingPrincipal) || 0,
      totalPayments: total,
      paidAsOfBase,
      remainingPayments: rem,
      baseMonth: new Date().toISOString().slice(0, 7),
      endDate: loanForm.endDate.trim(),
      dayOfMonth: parseInt(loanForm.dayOfMonth, 10) || 10,
    };

    // Remove old row with same id if editing
    const oldRow = budgets.find((b) => {
      if (!b.category || !b.category.startsWith(KEY_LOAN_PREFIX)) return false;
      try { return JSON.parse(b.category.slice(KEY_LOAN_PREFIX.length)).id === id; } catch { return false; }
    });
    if (oldRow) {
      await supabase.from('budgets').delete().eq('household_id', householdId).eq('category', oldRow.category);
    }

    await supabase.from('budgets').upsert(
      { household_id: householdId, category: KEY_LOAN_PREFIX + JSON.stringify(payload), monthly_limit: payload.monthly },
      { onConflict: 'household_id,category' }
    );
    setShowLoanModal(false);
    notify('ההלוואה נשמרה בהצלחה');
    loadAll();
  }

  async function deleteLoan(loan) {
    if (!householdId) return;
    if (loan.isDefault) {
      await supabase.from('budgets').upsert(
        { household_id: householdId, category: '__LOAN_HIDE_DEFAULT__', monthly_limit: 1 },
        { onConflict: 'household_id,category' }
      );
    } else if (loan.dbCategory) {
      await supabase.from('budgets').delete().eq('household_id', householdId).eq('category', loan.dbCategory);
    }
    notify('ההלוואה הוסרה');
    loadAll();
  }

  const availableMonths = useMemo(() => {
    const set = new Set(transactions.map((t) => (t.tx_date || '').slice(0, 7)).filter(Boolean));
    return Array.from(set).sort().reverse();
  }, [transactions]);

  const filteredTx = useMemo(() => {
    return transactions.filter((t) => {
      if (!showInternal && t.is_internal) return false;
      if (filterMonth !== 'all' && !(t.tx_date || '').startsWith(filterMonth)) return false;
      if (filterAccount !== 'all' && t.account !== filterAccount) return false;
      return true;
    });
  }, [transactions, showInternal, filterMonth, filterAccount]);

  const visibleForKPI = useMemo(() => filteredTx.filter((t) => !t.is_internal), [filteredTx]);
  const income = useMemo(() => visibleForKPI.filter((t) => t.tx_type === 'income').reduce((s, t) => s + Number(t.amount), 0), [visibleForKPI]);
  const expense = useMemo(() => visibleForKPI.filter((t) => t.tx_type === 'expense').reduce((s, t) => s + Number(t.amount), 0), [visibleForKPI]);
  const fixedExpense = useMemo(() => visibleForKPI.filter((t) => t.tx_type === 'expense' && FIXED_CATEGORIES.has(t.category)).reduce((s, t) => s + Number(t.amount), 0), [visibleForKPI]);
  const variableExpense = Math.max(0, expense - fixedExpense);
  const net = income - expense;
  const savingsRate = income > 0 ? Math.round((net / income) * 100) : 0;

  // Detect which active accounts are missing in the currently selected month
  const missingAccountsInMonth = useMemo(() => {
    if (filterMonth === 'all' || filterAccount !== 'all') return [];
    const activeAccounts = ['מזרחי טפחות', 'כאל', 'מקס'].filter((acc) =>
      transactions.some((t) => t.account === acc)
    );
    return activeAccounts.filter(
      (acc) => !transactions.some((t) => t.account === acc && (t.tx_date || '').startsWith(filterMonth))
    );
  }, [transactions, filterMonth, filterAccount]);

  // Accurate time-aware future installments + true recurring credit card charges (ללא תפיסת מסגרת)
  const creditCommitments = useMemo(() => {
    const refStr = filterMonth !== 'all' ? filterMonth : new Date().toISOString().slice(0, 7);
    const [refY, refM] = refStr.split('-').map(Number);

    let futureInstallmentsTotal = 0;
    const installmentsList = [];
    transactions.forEach((t) => {
      if (!t.installment_total || !t.installment_current || !t.tx_date) return;
      const descTrim = (t.description || '').trim();
      if (ignoredCommitments.has(descTrim)) return;
      if (/^(מקס|כאל|כא"ל|ויזה|ישראכרט|פריסת חיוב)$/i.test(descTrim)) return;
      const [ty, tm] = t.tx_date.slice(0, 7).split('-').map(Number);
      const elapsed = (refY - ty) * 12 + (refM - tm);
      if (elapsed < 0) return;
      const effectiveCurrent = t.installment_current + elapsed;
      const remaining = Math.max(0, t.installment_total - effectiveCurrent);
      if (remaining > 0) {
        const amt = Number(t.amount);
        const remTotal = amt * remaining;
        futureInstallmentsTotal += remTotal;
        installmentsList.push({
          id: t.id,
          description: t.description,
          account: t.account,
          monthlyAmount: amt,
          remainingCount: remaining,
          totalCount: t.installment_total,
          remainingTotal: remTotal,
        });
      }
    });

    // True recurring credit card charges (subscriptions / standing orders, NOT supermarkets or restaurants)
    const VARIABLE_CATS = new Set([
      'מזון וסופר', 'מסעדות וקפה', 'קניות וביגוד', 'רכב ותחבורה', 'מזומן וכספומט', 'פנאי ובילויים', 'אחר'
    ]);
    const cardTx = transactions.filter(
      (t) => !t.is_internal && t.tx_type === 'expense' && (t.account === 'כאל' || t.account === 'מקס') && !t.installment_total
    );
    const merchMonths = {};
    cardTx.forEach((t) => {
      const key = (t.description || '').trim();
      const m = (t.tx_date || '').slice(0, 7);
      const amt = Number(t.amount);
      if (!key || !m || amt <= 0) return;
      if (!merchMonths[key]) {
        merchMonths[key] = {
          months: new Set(),
          minAmount: amt,
          maxAmount: amt,
          lastAmount: amt,
          lastDate: t.tx_date,
          category: t.category,
          account: t.account,
        };
      }
      const entry = merchMonths[key];
      entry.months.add(m);
      entry.minAmount = Math.min(entry.minAmount, amt);
      entry.maxAmount = Math.max(entry.maxAmount, amt);
      if (t.tx_date > entry.lastDate) {
        entry.lastAmount = amt;
        entry.lastDate = t.tx_date;
        entry.category = t.category;
      }
    });

    const recurringList = Object.entries(merchMonths)
      .filter(([name, v]) => {
        if (ignoredCommitments.has(name.trim())) return false;
        if (ONE_TIME_OR_CASH_RE.test(name)) return false;
        if (v.months.size < 2) return false;
        const isExactOrFixedAmt = v.maxAmount <= v.minAmount * 1.05;
        if (VARIABLE_CATS.has(v.category)) return isExactOrFixedAmt;
        return FIXED_CATEGORIES.has(v.category) ? v.maxAmount <= v.minAmount * 1.5 : isExactOrFixedAmt;
      })
      .map(([name, v]) => ({
        name,
        amount: v.lastAmount,
        category: v.category,
        account: v.account,
        monthsCount: v.months.size,
      }))
      .sort((a, b) => b.amount - a.amount);

    const recurringMonthlyTotal = recurringList.reduce((s, r) => s + r.amount, 0);

    return {
      futureInstallmentsTotal,
      activeInstallmentsCount: installmentsList.length,
      installmentsList,
      recurringMonthlyTotal,
      recurringCount: recurringList.length,
      recurringList,
    };
  }, [transactions, filterMonth, ignoredCommitments]);

  // Estimate expected monthly expenses for the selected month based on actuals + upcoming known commitments
  const monthlyForecast = useMemo(() => {
    if (filterMonth === 'all' || filterAccount !== 'all') {
      return { hasUpcoming: false, upcomingTotal: 0, upcomingIncome: 0, projectedExpense: expense, projectedNet: net, projectedEndBalance: bankStatus.balance, projectedHeadroom: bankStatus.headroom, upcomingItems: [] };
    }

    const existingDescsInMonth = new Set(
      transactions
        .filter((t) => !t.is_internal && (t.tx_date || '').startsWith(filterMonth))
        .map((t) => (t.description || '').trim())
    );

    const prevMonths = availableMonths.filter((m) => m < filterMonth).slice(0, 3);
    const upcomingItems = [];

    // A. Recurring / fixed bank expenses (loans, car/leasing, municipal, education, insurance) not yet debited this month
    if (prevMonths.length > 0) {
      const bankMap = {};
      transactions
        .filter(
          (t) =>
            !t.is_internal &&
            t.tx_type === 'expense' &&
            t.account === 'מזרחי טפחות' &&
            prevMonths.includes((t.tx_date || '').slice(0, 7))
        )
        .forEach((t) => {
          const key = (t.description || '').trim();
          const m = (t.tx_date || '').slice(0, 7);
          const amt = Number(t.amount);
          if (!key || amt <= 0) return;
          if (!bankMap[key]) {
            bankMap[key] = { months: new Set(), lastAmount: amt, lastDate: t.tx_date, category: t.category };
          }
          bankMap[key].months.add(m);
          if (t.tx_date > bankMap[key].lastDate) {
            bankMap[key].lastAmount = amt;
            bankMap[key].lastDate = t.tx_date;
            bankMap[key].category = t.category;
          }
        });

      Object.entries(bankMap).forEach(([name, info]) => {
        if (existingDescsInMonth.has(name)) return;
        if (ignoredCommitments.has(name)) return;
        if (ONE_TIME_OR_CASH_RE.test(name)) return;
        const isCarOrLoan =
          name.includes('ליסינג') || name.includes('הלוואה') || name.includes('פרעון') || name.includes('פירעון') || name.includes('משכנתא') || name.includes('מימון');
        const isFixedBank = FIXED_CATEGORIES.has(info.category) || isCarOrLoan;
        if (!isFixedBank) return;
        if (info.months.size >= 2 || info.months.has(prevMonths[0])) {
          upcomingItems.push({
            name,
            rawName: name,
            amount: info.lastAmount,
            source: 'בנק (צפוי החודש)',
            category: info.category,
          });
        }
      });
    }

    // B. Active credit card installments whose monthly payment hasn't appeared in this month yet
    creditCommitments.installmentsList.forEach((inst) => {
      const key = (inst.description || '').trim();
      if (existingDescsInMonth.has(key)) return;
      upcomingItems.push({
        name: `${key} (תשלום חודשי)`,
        rawName: key,
        amount: inst.monthlyAmount,
        source: inst.account,
        category: 'תשלומים באשראי',
      });
    });

    // C. Recurring credit card charges (קבועים ללא מסגרת) not yet in this month
    creditCommitments.recurringList.forEach((rec) => {
      const key = (rec.name || '').trim();
      if (existingDescsInMonth.has(key)) return;
      upcomingItems.push({
        name: key,
        rawName: key,
        amount: rec.amount,
        source: rec.account,
        category: rec.category,
      });
    });

    // D. Recurring bank income (salary / child allowance) not yet received in current month
    let upcomingIncome = 0;
    if (prevMonths.length > 0) {
      const incMap = {};
      transactions
        .filter(
          (t) =>
            !t.is_internal &&
            t.tx_type === 'income' &&
            t.account === 'מזרחי טפחות' &&
            prevMonths.includes((t.tx_date || '').slice(0, 7))
        )
        .forEach((t) => {
          const key = (t.description || '').trim();
          const m = (t.tx_date || '').slice(0, 7);
          const amt = Number(t.amount);
          if (!key || amt <= 0) return;
          if (!incMap[key]) incMap[key] = { months: new Set(), lastAmount: amt, lastDate: t.tx_date };
          incMap[key].months.add(m);
          if (t.tx_date > incMap[key].lastDate) {
            incMap[key].lastAmount = amt;
            incMap[key].lastDate = t.tx_date;
          }
        });
      Object.entries(incMap).forEach(([name, info]) => {
        if (existingDescsInMonth.has(name)) return;
        const isRegularInc =
          /(משכור|שכר|קצב|קיצב|ביטוח לאומי|ב\.\s*לאומי)/i.test(name) ||
          (info.months.size >= 2 && /זיכוי/i.test(name));
        if (isRegularInc) upcomingIncome += info.lastAmount;
      });
    }

    upcomingItems.sort((a, b) => b.amount - a.amount);
    const upcomingTotal = upcomingItems.reduce((s, x) => s + x.amount, 0);
    const projectedExpense = expense + upcomingTotal;
    const projectedNet = (income + upcomingIncome) - projectedExpense;
    const projectedEndBalance = bankStatus.balance + upcomingIncome - upcomingTotal;
    const projectedHeadroom = projectedEndBalance + bankStatus.overdraft;

    return {
      hasUpcoming: upcomingTotal > 0 || upcomingIncome > 0,
      upcomingTotal,
      upcomingIncome,
      projectedExpense,
      projectedNet,
      projectedEndBalance,
      projectedHeadroom,
      upcomingItems,
    };
  }, [transactions, filterMonth, filterAccount, availableMonths, creditCommitments, expense, income, net, ignoredCommitments, bankStatus]);

  // Manual upcoming Cal / Max overrides (if user enters exact figure from Cal/Max app)
  const cardOverrides = useMemo(() => {
    const calRow = budgets.find((b) => b.category === KEY_CAL_UPCOMING);
    const maxRow = budgets.find((b) => b.category === KEY_MAX_UPCOMING);
    const salRow = budgets.find((b) => b.category === KEY_EXPECTED_SALARIES);
    return {
      cal: calRow && Number(calRow.monthly_limit) > 0 ? Number(calRow.monthly_limit) : null,
      max: maxRow && Number(maxRow.monthly_limit) > 0 ? Number(maxRow.monthly_limit) : null,
      expectedSalaries: salRow && Number(salRow.monthly_limit) > 0 ? Number(salRow.monthly_limit) : null,
    };
  }, [budgets]);

  // Manual fixed commitments added by user
  const manualFixedItems = useMemo(() => {
    const out = [];
    budgets.forEach((b) => {
      if (!b.category || !b.category.startsWith(KEY_FIXED_PREFIX)) return;
      try {
        const parsed = JSON.parse(b.category.slice(KEY_FIXED_PREFIX.length));
        out.push({ ...parsed, dbCategory: b.category });
      } catch {}
    });
    return out;
  }, [budgets]);

  // Organized view of Bank Fixed, Cal, Max, and End-of-Month Cashflow
  const organizedSummary = useMemo(() => {
    const refMonth = filterMonth !== 'all' ? filterMonth : (availableMonths[0] || new Date().toISOString().slice(0, 7));
    const inMonth = (t) => !t.is_internal && (t.tx_date || '').startsWith(refMonth);

    // 1. Bank fixed items (paid this month + expected from history + manual bank fixed)
    const monthBankExp = transactions.filter((t) => inMonth(t) && t.account === 'מזרחי טפחות' && t.tx_type === 'expense');
    const paidBankDescs = new Set(monthBankExp.map((t) => (t.description || '').trim()));

    const bankFixedItems = [];
    monthBankExp.forEach((t) => {
      const name = (t.description || '').trim();
      const isCarOrLoan = /ליסינג|הלוואה|פרעון|פירעון|משכנתא|מימון/i.test(name);
      if (FIXED_CATEGORIES.has(t.category) || isCarOrLoan) {
        bankFixedItems.push({
          name,
          amount: Number(t.amount),
          paid: true,
          date: t.tx_date,
          category: t.category,
        });
      }
    });
    monthlyForecast.upcomingItems
      .filter((x) => x.source.includes('בנק'))
      .forEach((x) => {
        bankFixedItems.push({
          name: x.rawName || x.name,
          amount: x.amount,
          paid: false,
          date: null,
          category: x.category,
        });
      });
    manualFixedItems
      .filter((m) => m.account === 'מזרחי טפחות' && !paidBankDescs.has(m.name))
      .forEach((m) => {
        bankFixedItems.push({
          name: m.name,
          amount: Number(m.amount),
          paid: false,
          date: m.day ? `כל ${m.day} לחודש` : null,
          category: 'קבוע ידני',
          dbCategory: m.dbCategory,
        });
      });

    const bankVariablePaid = monthBankExp
      .filter((t) => !FIXED_CATEGORIES.has(t.category) && !/ליסינג|הלוואה|פרעון|פירעון|משכנתא|מימון/i.test(t.description || ''))
      .reduce((s, t) => s + Number(t.amount), 0);

    const bankFixedPaid = bankFixedItems.filter((i) => i.paid).reduce((s, i) => s + i.amount, 0);
    const bankFixedRemaining = bankFixedItems.filter((i) => !i.paid).reduce((s, i) => s + i.amount, 0);
    const bankFixedTotal = bankFixedPaid + bankFixedRemaining;

    // 2. Cal & Max monthly charges
    const calTx = transactions.filter((t) => inMonth(t) && t.account === 'כאל' && t.tx_type === 'expense');
    const maxTx = transactions.filter((t) => inMonth(t) && t.account === 'מקס' && t.tx_type === 'expense');
    const calFileTotal = calTx.reduce((s, t) => s + Number(t.amount), 0);
    const maxFileTotal = maxTx.reduce((s, t) => s + Number(t.amount), 0);

    const calRecurring = creditCommitments.recurringList.filter((r) => r.account === 'כאל');
    const maxRecurring = creditCommitments.recurringList.filter((r) => r.account === 'מקס');
    const calManualFixed = manualFixedItems.filter((m) => m.account === 'כאל');
    const maxManualFixed = manualFixedItems.filter((m) => m.account === 'מקס');

    const calRecurringSum = calRecurring.reduce((s, r) => s + r.amount, 0) + calManualFixed.reduce((s, r) => s + Number(r.amount), 0);
    const maxRecurringSum = maxRecurring.reduce((s, r) => s + r.amount, 0) + maxManualFixed.reduce((s, r) => s + Number(r.amount), 0);

    const calDisplayTotal = cardOverrides.cal !== null ? cardOverrides.cal : (calFileTotal || calRecurringSum);
    const maxDisplayTotal = cardOverrides.max !== null ? cardOverrides.max : (maxFileTotal || maxRecurringSum);

    const totalCardsNextMonth = calDisplayTotal + maxDisplayTotal;
    const totalOutflowMonth = bankFixedTotal + bankVariablePaid + totalCardsNextMonth;
    const remainingIncomeExpected = cardOverrides.expectedSalaries !== null
      ? Math.max(0, cardOverrides.expectedSalaries - income)
      : monthlyForecast.upcomingIncome;
    const endBalanceBankOnly = bankStatus.balance + remainingIncomeExpected - bankFixedRemaining;
    const headroomBankOnly = endBalanceBankOnly + bankStatus.overdraft;

    return {
      refMonth,
      bankFixedItems,
      bankFixedPaid,
      bankFixedRemaining,
      bankFixedTotal,
      bankVariablePaid,
      calTx,
      maxTx,
      calFileTotal,
      maxFileTotal,
      calRecurring,
      maxRecurring,
      calManualFixed,
      maxManualFixed,
      calRecurringSum,
      maxRecurringSum,
      calDisplayTotal,
      maxDisplayTotal,
      totalCardsNextMonth,
      totalOutflowMonth,
      remainingIncomeExpected,
      endBalanceBankOnly,
      headroomBankOnly,
    };
  }, [transactions, filterMonth, availableMonths, monthlyForecast, creditCommitments, cardOverrides, manualFixedItems, bankStatus, income]);

  async function saveCardUpcoming(e) {
    e.preventDefault();
    if (!householdId) return;
    await supabase.from('budgets').upsert(
      [
        { household_id: householdId, category: KEY_CAL_UPCOMING, monthly_limit: Number(cardForm.cal) || 0 },
        { household_id: householdId, category: KEY_MAX_UPCOMING, monthly_limit: Number(cardForm.max) || 0 },
      ],
      { onConflict: 'household_id,category' }
    );
    setShowCardModal(false);
    notify('סכומי החיוב הקרוב של כאל ומקס עודכנו');
    loadAll();
  }

  async function saveExpectedSalaries(e) {
    e.preventDefault();
    if (!householdId) return;
    await supabase.from('budgets').upsert(
      { household_id: householdId, category: KEY_EXPECTED_SALARIES, monthly_limit: Number(salaryInput) || 0 },
      { onConflict: 'household_id,category' }
    );
    setShowSalaryModal(false);
    notify('צפי המשכורות החודשי עודכן');
    loadAll();
  }

  async function askAiAdvisor(customQ) {
    const q = (customQ || aiQuestion).trim();
    if (!q || aiLoading) return;
    setAiLoading(true);
    setAiQuestion('');
    setAiMessages((prev) => [...prev, { role: 'user', text: q }]);

    const contextPayload = {
      selectedMonth: organizedSummary.refMonth,
      bankStatus: {
        currentBalance: bankStatus.balance,
        overdraftLimit: -bankStatus.overdraft,
        headroomLeft: bankStatus.headroom,
      },
      incomeReceivedThisMonth: income,
      expectedRemainingIncomeThisMonth: organizedSummary.remainingIncomeExpected,
      bankFixedDebits: {
        total: organizedSummary.bankFixedTotal,
        alreadyPaid: organizedSummary.bankFixedPaid,
        stillRemainingThisMonth: organizedSummary.bankFixedRemaining,
        items: organizedSummary.bankFixedItems.map((i) => ({ name: i.name, amount: i.amount, paid: i.paid })),
      },
      creditCards: {
        calTotal: organizedSummary.calDisplayTotal,
        calRecurringSum: organizedSummary.calRecurringSum,
        maxTotal: organizedSummary.maxDisplayTotal,
        maxRecurringSum: organizedSummary.maxRecurringSum,
        futureInstallmentsTotal: creditCommitments.futureInstallmentsTotal,
        installments: creditCommitments.installmentsList.map((i) => ({
          name: i.description,
          monthly: i.monthlyAmount,
          remainingCount: i.remainingCount,
          remainingTotal: i.remainingTotal,
        })),
      },
      projectedEndOfMonthBankBalance: organizedSummary.endBalanceBankOnly,
      activeLoans: activeLoans.map((l) => ({
        name: l.name,
        monthly: l.monthly,
        remainingPrincipal: l.remainingPrincipal,
        remainingPayments: l.remaining,
        endDate: l.endDate,
      })),
      topCategoriesThisMonth: categoryBreakdown.slice(0, 6).map((c) => ({ category: c.cat, amount: c.value })),
    };

    try {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, context: contextPayload }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error === 'MISSING_KEY'
          ? 'כדי להפעיל את היועץ, יש להוסיף את המפתח GEMINI_API_KEY ב-Vercel (תחת Settings → Environment Variables) ולבצע Redeploy.'
          : (data.message || 'שגיאה בקבלת תשובה מה-AI');
        setAiMessages((prev) => [...prev, { role: 'assistant', text: msg, isError: true }]);
      } else {
        setAiMessages((prev) => [...prev, { role: 'assistant', text: data.answer }]);
      }
    } catch {
      setAiMessages((prev) => [...prev, { role: 'assistant', text: 'שגיאת חיבור לשרת ה-AI', isError: true }]);
    } finally {
      setAiLoading(false);
    }
  }

  async function saveManualFixed(e) {
    e.preventDefault();
    if (!householdId) return;
    const payload = {
      id: 'fx_' + Date.now(),
      name: fixedForm.name.trim(),
      amount: Number(fixedForm.amount) || 0,
      account: fixedForm.account,
      day: fixedForm.day,
    };
    await supabase.from('budgets').upsert(
      { household_id: householdId, category: KEY_FIXED_PREFIX + JSON.stringify(payload), monthly_limit: payload.amount },
      { onConflict: 'household_id,category' }
    );
    setShowFixedModal(false);
    setFixedForm({ name: '', amount: '', account: 'מזרחי טפחות', day: '10' });
    notify('ההורדה הקבועה נשמרה');
    loadAll();
  }

  async function deleteManualFixed(dbCategory) {
    if (!householdId || !dbCategory) return;
    await supabase.from('budgets').delete().eq('household_id', householdId).eq('category', dbCategory);
    notify('ההורדה הקבועה הוסרה');
    loadAll();
  }

  const monthlyAverages = useMemo(() => {
    const activeMonths = availableMonths.length || 1;
    const allVis = transactions.filter((t) => !t.is_internal);
    const totalInc = allVis.filter((t) => t.tx_type === 'income').reduce((s, t) => s + Number(t.amount), 0);
    const totalExp = allVis.filter((t) => t.tx_type === 'expense').reduce((s, t) => s + Number(t.amount), 0);
    return { avgIncome: totalInc / activeMonths, avgExpense: totalExp / activeMonths, count: activeMonths };
  }, [transactions, availableMonths]);

  const accountSyncStatus = useMemo(() => {
    return ['מזרחי טפחות', 'כאל', 'מקס'].map((acc) => {
      const dates = transactions.filter((t) => t.account === acc && t.tx_date).map((t) => t.tx_date).sort().reverse();
      return { account: acc, lastDate: dates[0] || null };
    });
  }, [transactions]);

  async function aiAutoCategorizeAll() {
    if (!householdId || reviewGroups.length === 0 || aiCategorizing) return;
    setAiCategorizing(true);
    try {
      const batch = reviewGroups.slice(0, 30).map((g) => ({
        description: g.key,
        amount: g.sample.amount,
        tx_type: g.sample.tx_type,
      }));
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'categorize',
          items: batch,
          categories: CATEGORIES.map((c) => c.id).filter((id) => id !== 'לא מסווג'),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.message || 'שגיאה בסיווג AI', 'error');
        return;
      }
      const validSet = new Set(CATEGORIES.map((c) => c.id));
      const mappings = (data.mappings || []).filter((m) => m.description && validSet.has(m.category));
      let updatedCount = 0;
      for (const m of mappings) {
        const grp = reviewGroups.find((g) => g.key === m.description);
        if (!grp) continue;
        await supabase.from('transactions').update({ category: m.category, needs_review: false }).in('id', grp.ids);
        await supabase.from('category_rules').upsert(
          { household_id: householdId, keyword: m.description, category: m.category },
          { onConflict: 'household_id,keyword' }
        );
        updatedCount += grp.ids.length;
      }
      notify(`ה-AI סיווג אוטומטית ${updatedCount} תנועות ושמר את הכללים!`);
      loadAll();
    } catch {
      notify('שגיאה בחיבור ל-AI', 'error');
    } finally {
      setAiCategorizing(false);
    }
  }

  async function runAiAudit() {
    if (aiAuditing) return;
    setAiAuditing(true);
    try {
      const recentTx = visibleForKPI.slice(0, 60).map((t) => ({
        date: t.tx_date,
        desc: t.description,
        amount: t.amount,
        type: t.tx_type,
        account: t.account,
        category: t.category,
      }));
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'audit',
          context: {
            month: organizedSummary.refMonth,
            bankBalance: bankStatus.balance,
            overdraftLimit: -bankStatus.overdraft,
            calTotal: organizedSummary.calDisplayTotal,
            maxTotal: organizedSummary.maxDisplayTotal,
            bankFixedTotal: organizedSummary.bankFixedTotal,
            recentTransactions: recentTx,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) notify(data.message || 'שגיאה בסריקת AI', 'error');
      else setAiAuditText(data.answer || '');
    } catch {
      notify('שגיאה בחיבור ל-AI', 'error');
    } finally {
      setAiAuditing(false);
    }
  }

  async function handleVisionFile(file) {
    if (!file) return;
    setVisionLoading(true);
    setVisionResult(null);
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'vision',
          imageBase64: base64,
          mimeType: file.type || 'image/jpeg',
        }),
      });
      const data = await res.json();
      if (!res.ok) notify(data.message || 'לא הצלחתי לנתח את התמונה', 'error');
      else setVisionResult(data);
    } catch {
      notify('שגיאה בקריאת התמונה', 'error');
    } finally {
      setVisionLoading(false);
    }
  }

  async function saveVisionResult() {
    if (!visionResult || !householdId) return;
    let msgParts = [];
    if (visionResult.bankBalance !== null && visionResult.bankBalance !== undefined && !isNaN(Number(visionResult.bankBalance))) {
      await supabase.from('budgets').upsert(
        { household_id: householdId, category: KEY_BANK_BALANCE, monthly_limit: Number(visionResult.bankBalance) },
        { onConflict: 'household_id,category' }
      );
      msgParts.push(`יתרת בנק עודכנה ל-${formatNIS(visionResult.bankBalance)}`);
    }
    if (visionResult.overdraftLimit !== null && visionResult.overdraftLimit !== undefined && Number(visionResult.overdraftLimit) > 0) {
      await supabase.from('budgets').upsert(
        { household_id: householdId, category: KEY_OVERDRAFT_LIMIT, monthly_limit: Number(visionResult.overdraftLimit) },
        { onConflict: 'household_id,category' }
      );
    }
    const txs = Array.isArray(visionResult.transactions) ? visionResult.transactions : [];
    if (txs.length > 0) {
      const acc = ['מזרחי טפחות', 'כאל', 'מקס'].includes(visionResult.account) ? visionResult.account : 'מזרחי טפחות';
      const rowsToSave = txs
        .filter((r) => r.description && Number(r.amount) > 0)
        .map((r) => {
          const dt = /^\d{4}-\d{2}-\d{2}$/.test(r.tx_date || '') ? r.tx_date : new Date().toISOString().slice(0, 10);
          const amt = Math.abs(Number(r.amount));
          const isInc = r.tx_type === 'income';
          const cat = autoCategorize(r.description, isInc, rules);
          const isInt = isInternalCreditCharge(r.description, acc);
          return {
            household_id: householdId,
            tx_date: dt,
            description: r.description,
            amount: amt,
            tx_type: isInc ? 'income' : 'expense',
            category: isInt ? 'לא מסווג' : cat.category,
            account: acc,
            owner_role: importOwner,
            needs_review: !isInt && cat.needsReview,
            is_internal: isInt,
            external_hash: `${dt}|${r.description}|${amt.toFixed(2)}|${acc}`,
          };
        });
      if (rowsToSave.length > 0) {
        await supabase.from('transactions').upsert(rowsToSave, { onConflict: 'household_id,external_hash', ignoreDuplicates: true });
        msgParts.push(`נשמרו ${rowsToSave.length} תנועות`);
      }
    }
    notify(msgParts.length ? msgParts.join(' · ') : 'הנתונים נשמרו');
    setVisionResult(null);
    loadAll();
  }

  const insights = useMemo(() => {
    const idx = availableMonths.indexOf(filterMonth);
    const prevMonth = idx >= 0 && idx + 1 < availableMonths.length ? availableMonths[idx + 1] : null;
    let prevExpense = 0;
    let biggestJump = null;

    if (prevMonth) {
      const prevTx = transactions.filter((t) => !t.is_internal && t.tx_type === 'expense' && (t.tx_date || '').startsWith(prevMonth));
      prevExpense = prevTx.reduce((s, t) => s + Number(t.amount), 0);
      const curByCat = {};
      const prevByCat = {};
      visibleForKPI.filter((t) => t.tx_type === 'expense').forEach((t) => { curByCat[t.category] = (curByCat[t.category] || 0) + Number(t.amount); });
      prevTx.forEach((t) => { prevByCat[t.category] = (prevByCat[t.category] || 0) + Number(t.amount); });
      Object.keys(curByCat).forEach((cat) => {
        const diff = curByCat[cat] - (prevByCat[cat] || 0);
        if (!biggestJump || diff > biggestJump.diff) biggestJump = { cat, diff };
      });
    }

    const merchMap = {};
    visibleForKPI.filter((t) => t.tx_type === 'expense').forEach((t) => {
      const name = (t.description || '').trim();
      if (!name) return;
      if (!merchMap[name]) merchMap[name] = { name, total: 0, count: 0 };
      merchMap[name].total += Number(t.amount);
      merchMap[name].count += 1;
    });
    const topMerchants = Object.values(merchMap).sort((a, b) => b.total - a.total).slice(0, 3);
    const diffPct = prevExpense > 0 ? Math.round(((expense - prevExpense) / prevExpense) * 100) : null;
    return { prevMonth, prevExpense, diffPct, biggestJump, topMerchants };
  }, [availableMonths, filterMonth, transactions, visibleForKPI, expense]);

  const reviewGroups = useMemo(() => {
    const items = transactions.filter((t) => t.needs_review && !t.is_internal);
    const map = {};
    items.forEach((t) => {
      const key = (t.description || '').trim();
      if (!map[key]) map[key] = { key, sample: t, count: 0, total: 0, ids: [] };
      map[key].count += 1;
      map[key].total += Number(t.amount);
      map[key].ids.push(t.id);
    });
    return Object.values(map).sort((a, b) => b.total - a.total);
  }, [transactions]);

  const monthlyTrend = useMemo(() => {
    const map = {};
    transactions.filter((t) => !t.is_internal).forEach((t) => {
      const m = (t.tx_date || '').slice(0, 7);
      if (!m) return;
      if (!map[m]) map[m] = { month: m, income: 0, expense: 0 };
      map[m][t.tx_type] += Number(t.amount);
    });
    return Object.values(map).sort((a, b) => a.month.localeCompare(b.month)).slice(-6);
  }, [transactions]);

  const categoryBreakdown = useMemo(() => {
    const sums = {};
    visibleForKPI.filter((t) => t.tx_type === 'expense').forEach((t) => {
      sums[t.category] = (sums[t.category] || 0) + Number(t.amount);
    });
    return Object.entries(sums)
      .map(([cat, value]) => ({
        cat,
        value,
        meta: CATEGORIES.find((c) => c.id === cat) || { color: '#94a3b8', icon: '📌' },
      }))
      .sort((a, b) => b.value - a.value);
  }, [visibleForKPI]);

  async function handleFileSelect(file) {
    if (!file || !householdId) return;
    try {
      const { rows, detectedSource, latestBalance } = await parseStatementFile(file);
      if (!rows.length) {
        notify('לא נמצאו שורות תקינות בקובץ', 'error');
        return;
      }
      const source = importSource !== 'auto'
        ? importSource
        : (detectedSource || detectSourceFromFile(file.name, 'auto'));
      const existingHashes = new Set(transactions.map((t) => t.external_hash));

      const prepared = rows.map((r, i) => {
        const external_hash = `${r.tx_date}|${r.description}|${r.amount.toFixed(2)}|${source}`;
        const isDuplicate = existingHashes.has(external_hash);
        const is_internal = isInternalCreditCharge(r.description, source);
        const cat = autoCategorize(r.description, r.tx_type === 'income', rules);
        return {
          tempId: i,
          household_id: householdId,
          tx_date: r.tx_date,
          description: r.description,
          amount: r.amount,
          tx_type: r.tx_type,
          category: is_internal ? 'לא מסווג' : cat.category,
          account: source,
          owner_role: importOwner,
          needs_review: !is_internal && cat.needsReview,
          is_internal,
          installment_current: r.installment_current,
          installment_total: r.installment_total,
          external_hash,
          isDuplicate,
        };
      });
      setPendingRows(prepared);
      setPendingLatestBalance(source === 'מזרחי טפחות' ? latestBalance : null);
      setPendingImportAccount(source);
    } catch (err) {
      console.error(err);
      notify('שגיאה בקריאת הקובץ', 'error');
    }
  }

  async function confirmImport() {
    const existingByHash = new Map(transactions.map((t) => [t.external_hash, t]));
    const toUpdateInst = pendingRows.filter((r) => {
      if (!r.isDuplicate || !r.installment_total) return false;
      const ex = existingByHash.get(r.external_hash);
      return ex && !ex.installment_total;
    });
    for (const r of toUpdateInst) {
      const ex = existingByHash.get(r.external_hash);
      if (ex) {
        await supabase
          .from('transactions')
          .update({ installment_current: r.installment_current, installment_total: r.installment_total })
          .eq('id', ex.id);
      }
    }

    const toInsert = pendingRows
      .filter((r) => !r.isDuplicate)
      .map(({ tempId, isDuplicate, ...row }) => row);

    if (pendingLatestBalance !== null && householdId) {
      await supabase.from('budgets').upsert(
        { household_id: householdId, category: KEY_BANK_BALANCE, monthly_limit: pendingLatestBalance },
        { onConflict: 'household_id,category' }
      );
    }
    if (householdId && pendingImportAccount === 'כאל') {
      await supabase.from('budgets').upsert(
        { household_id: householdId, category: KEY_CAL_UPCOMING, monthly_limit: 0 },
        { onConflict: 'household_id,category' }
      );
    }
    if (householdId && pendingImportAccount === 'מקס') {
      await supabase.from('budgets').upsert(
        { household_id: householdId, category: KEY_MAX_UPCOMING, monthly_limit: 0 },
        { onConflict: 'household_id,category' }
      );
    }

    if (!toInsert.length) {
      notify(toUpdateInst.length > 0 ? `עודכנו פרטי תשלומים ל-${toUpdateInst.length} עסקאות קיימות` : 'כל השורות בקובץ כבר קיימות במערכת (היתרה עודכנה)', 'info');
      setPendingRows([]);
      setPendingLatestBalance(null);
      setPendingImportAccount(null);
      loadAll();
      return;
    }
    const { error } = await supabase
      .from('transactions')
      .upsert(toInsert, { onConflict: 'household_id,external_hash', ignoreDuplicates: true });
    if (error) {
      notify('שגיאה בשמירה: ' + error.message, 'error');
    } else {
      notify(`נשמרו ${toInsert.length} תנועות חדשות בענן!`);
      setPendingRows([]);
      setPendingLatestBalance(null);
      setPendingImportAccount(null);
      setActiveTab('dashboard');
      loadAll();
    }
  }

  async function saveBankStatus(e) {
    e.preventDefault();
    if (!householdId) return;
    await Promise.all([
      supabase.from('budgets').upsert(
        { household_id: householdId, category: KEY_BANK_BALANCE, monthly_limit: Number(bankForm.balance) || 0 },
        { onConflict: 'household_id,category' }
      ),
      supabase.from('budgets').upsert(
        { household_id: householdId, category: KEY_OVERDRAFT_LIMIT, monthly_limit: Math.abs(Number(bankForm.overdraft) || 0) },
        { onConflict: 'household_id,category' }
      ),
    ]);
    setShowBankModal(false);
    notify('יתרת הבנק והמסגרת עודכנו!');
    loadAll();
  }

  async function updateCategory(tx, newCat, ids = null) {
    const targetIds = ids && ids.length ? ids : [tx.id];
    await supabase.from('transactions').update({ category: newCat, needs_review: false }).in('id', targetIds);
    if (householdId && tx.description) {
      await supabase.from('category_rules').upsert(
        { household_id: householdId, keyword: tx.description.trim(), category: newCat },
        { onConflict: 'household_id,keyword' }
      );
    }
    notify('הקטגוריה עודכנה ונשמר כלל אוטומטי להבא');
    loadAll();
  }

  async function toggleInternal(tx) {
    const nextVal = !tx.is_internal;
    await supabase.from('transactions').update({ is_internal: nextVal }).eq('id', tx.id);
    notify(nextVal ? 'השורה הוחרגה מהתזרים (נשמרה בהיסטוריה)' : 'השורה הוחזרה לתזרים');
    loadAll();
  }

  async function copyWhatsAppSummary() {
    const top3 = categoryBreakdown.slice(0, 3).map((c, i) => `${i + 1}. ${c.cat}: ${formatNIS(c.value)}`).join('\n');
    const title = filterMonth === 'all' ? 'כל התקופה' : filterMonth;
    const text = `סיכום כספים (${title}):\nיתרה בבנק: ${formatNIS(bankStatus.balance)}\nהכנסות: ${formatNIS(income)}\nהוצאות: ${formatNIS(expense)}\nתזרים נטו: ${formatNIS(net)}\n\nקטגוריות מובילות:\n${top3 || 'אין נתונים'}`;
    try {
      await navigator.clipboard.writeText(text);
      notify('הסיכום הועתק — מוכן להדבקה בוואטסאפ!');
    } catch {
      notify('לא ניתן להעתיק אוטומטית בדפדפן זה', 'error');
    }
  }

  async function deleteTx(id) {
    await supabase.from('transactions').delete().eq('id', id);
    notify('התנועה נמחקה');
    loadAll();
  }

  async function recategorizeAll() {
    if (!transactions.length) return;
    let updated = 0;
    for (const t of transactions) {
      if (t.is_internal) continue;
      const res = autoCategorize(t.description, t.tx_type === 'income', rules);
      if (res.category !== 'לא מסווג' && (t.category !== res.category || t.needs_review)) {
        await supabase.from('transactions').update({ category: res.category, needs_review: false }).eq('id', t.id);
        updated += 1;
      }
    }
    notify(`עודכנו אוטומטית ${updated} תנועות לפי המילון החדש!`);
    loadAll();
  }

  async function clearAccountTransactions() {
    if (!householdId) return;
    let query = supabase.from('transactions').delete().eq('household_id', householdId);
    if (accountToClear !== 'ALL') {
      query = query.eq('account', accountToClear);
    }
    await query;
    if (accountToClear === 'ALL') {
      await supabase.from('budgets').upsert([
        { household_id: householdId, category: KEY_CAL_UPCOMING, monthly_limit: 0 },
        { household_id: householdId, category: KEY_MAX_UPCOMING, monthly_limit: 0 },
      ], { onConflict: 'household_id,category' });
      notify('כל התנועות נמחקו — אפשר להתחיל נקי מחדש!');
    } else {
      notify(`כל התנועות של ${accountToClear} נמחקו`);
    }
    setClearAccountModal(false);
    loadAll();
  }

  function exportCSV() {
    const rows = filteredTx.map((t) => [
      t.tx_date,
      `"${(t.description || '').replace(/"/g, '""')}"`,
      t.account,
      t.category,
      t.tx_type === 'income' ? t.amount : -t.amount,
    ]);
    const csv = '\uFEFFתאריך,תיאור,חשבון,קטגוריה,סכום\n' + rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zugi-finance-${filterMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function saveManualTx(e) {
    e.preventDefault();
    if (!householdId) return;
    const amt = parseFloat(newTx.amount);
    if (!amt || amt <= 0) return;
    const external_hash = `manual|${newTx.tx_date}|${newTx.description}|${amt}|${Date.now()}`;
    const { error } = await supabase.from('transactions').insert({
      ...newTx,
      amount: amt,
      household_id: householdId,
      needs_review: false,
      is_internal: false,
      external_hash,
    });
    if (error) notify('שגיאה בהוספה: ' + error.message, 'error');
    else {
      notify('התנועה נוספה בהצלחה');
      setShowAddTx(false);
      setNewTx({ ...newTx, description: '', amount: '' });
      loadAll();
    }
  }

  async function updateBudget(category, limit) {
    if (!householdId) return;
    await supabase.from('budgets').upsert(
      { household_id: householdId, category, monthly_limit: Number(limit) || 0 },
      { onConflict: 'household_id,category' }
    );
    notify('תקרת התקציב עודכנה');
    loadAll();
  }

  async function createGoal(e) {
    e.preventDefault();
    if (!householdId) return;
    await supabase.from('savings_goals').insert({
      household_id: householdId,
      title: newGoal.title,
      target_amount: Number(newGoal.target_amount),
      current_amount: Number(newGoal.current_amount) || 0,
    });
    setShowAddGoal(false);
    setNewGoal({ title: '', target_amount: '', current_amount: '0' });
    notify('יעד החיסכון נוצר');
    loadAll();
  }

  async function depositGoal(g) {
    await supabase.from('savings_goals').update({ current_amount: Number(g.current_amount) + 500 }).eq('id', g.id);
    notify(`נוספו ₪500 ליעד "${g.title}"`);
    loadAll();
  }

  if (!session) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-100">
        <form onSubmit={handleLogin} className="bg-white p-7 rounded-2xl shadow-lg max-w-sm w-full space-y-4 border border-slate-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">זוגי־פיננס</h1>
              <p className="text-xs text-slate-500">כניסה לחשבון המשותף בענן</p>
            </div>
          </div>
          {authError && <p className="text-xs text-rose-600 bg-rose-50 p-2.5 rounded-xl">{authError}</p>}
          <input type="email" required placeholder="אימייל" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm" />
          <input type="password" required placeholder="סיסמה" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm" />
          <button type="submit" className="w-full bg-indigo-600 hover:bg-indigo-700 text-white py-2.5 rounded-xl font-semibold text-sm transition">כניסה למערכת</button>
        </form>
      </div>
    );
  }

  const maxTrend = Math.max(1, ...monthlyTrend.flatMap((m) => [m.income, m.expense]));

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight">זוגי־פיננס</h1>
              <p className="text-[11px] text-slate-500 hidden sm:block">מזרחי טפחות · כאל · מקס</p>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
            {[
              { id: 'dashboard', label: 'דשבורד', Icon: LayoutDashboard },
              { id: 'import', label: 'ייבוא אקסל / PDF', Icon: UploadCloud },
              { id: 'transactions', label: 'תנועות', Icon: ListFilter },
              { id: 'budgets', label: 'תקציבים ויעדים', Icon: Target },
            ].map(({ id, label, Icon }) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`px-3.5 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 transition ${
                  activeTab === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowAiModal(true)}
              className="bg-slate-900 hover:bg-slate-800 text-white px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 shadow-sm"
            >
              <Sparkles className="w-4 h-4 text-amber-300" />
              <span>יועץ AI</span>
            </button>
            <button onClick={() => setShowAddTx(true)} className="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1 shadow-sm">
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">תנועה חדשה</span>
            </button>
            <button onClick={() => supabase.auth.signOut()} title="התנתק" className="p-2 text-slate-400 hover:text-rose-600">
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="md:hidden border-t border-slate-100 px-2 py-1.5 flex justify-around bg-white">
          {[
            { id: 'dashboard', label: 'דשבורד' },
            { id: 'import', label: 'ייבוא' },
            { id: 'transactions', label: 'תנועות' },
            { id: 'budgets', label: 'תקציבים' },
          ].map(({ id, label }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`px-3 py-1 rounded-lg text-xs font-medium ${activeTab === id ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {toast && (
        <div className={`fixed bottom-4 left-4 z-50 px-4 py-3 rounded-xl shadow-lg text-sm font-medium text-white ${
          toast.type === 'error' ? 'bg-rose-600' : toast.type === 'info' ? 'bg-slate-800' : 'bg-indigo-600'
        }`}>
          {toast.msg}
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-5">
        {/* Clean Unclipped Filter Bar */}
        {(activeTab === 'dashboard' || activeTab === 'transactions') && (
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <select value={filterMonth} onChange={(e) => setFilterMonth(e.target.value)} className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm font-medium">
                <option value="all">כל החודשים</option>
                {availableMonths.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <select value={filterAccount} onChange={(e) => setFilterAccount(e.target.value)} className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm font-medium">
                <option value="all">כל החשבונות</option>
                <option value="מזרחי טפחות">מזרחי טפחות</option>
                <option value="כאל">כאל</option>
                <option value="מקס">מקס</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
              <div className="hidden sm:flex flex-wrap items-center gap-2 text-[11px]">
                {accountSyncStatus.map((s) => (
                  <span key={s.account} className={`px-2 py-1 rounded-lg border ${s.lastDate ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-amber-50 border-amber-200 text-amber-700'}`}>
                    <strong>{s.account}:</strong> {s.lastDate || 'טרם עלה'}
                  </span>
                ))}
              </div>
              <button onClick={copyWhatsAppSummary} className="text-xs font-medium bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-2 rounded-xl flex items-center gap-1">
                <Share2 className="w-3.5 h-3.5" />
                העתק סיכום
              </button>
            </div>
          </div>
        )}

        {activeTab === 'dashboard' && (
          <div className="space-y-5">
            {missingAccountsInMonth.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 text-amber-900 px-4 py-3 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm">
                <div>
                  <strong>שימו לב — חודש חלקי ({filterMonth}):</strong> עדיין לא הועלו תנועות מ־<strong>{missingAccountsInMonth.join(' ו־')}</strong>, ולכן ההוצאות והתזרים נטו מציגים רק את מה שכבר ירד מהבנק.
                </div>
                {availableMonths[1] && (
                  <button
                    onClick={() => setFilterMonth(availableMonths[1])}
                    className="shrink-0 bg-amber-100 hover:bg-amber-200 text-amber-900 font-semibold px-3 py-1.5 rounded-xl text-xs transition"
                  >
                    עבור לחודש מלא ({availableMonths[1]})
                  </button>
                )}
              </div>
            )}
            {/* Bank Account & Overdraft Card (Visible prominently on both Mobile & Desktop) */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center">
                    <Landmark className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="font-bold text-sm text-slate-900">מצב חשבון בבנק (מזרחי טפחות)</h2>
                    <p className="text-xs text-slate-500">מסגרת מינוס מוגדרת: {formatNIS(-bankStatus.overdraft)}</p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setBankForm({ balance: String(bankStatus.balance), overdraft: String(bankStatus.overdraft) });
                    setShowBankModal(true);
                  }}
                  className="text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 px-3 py-1.5 rounded-xl"
                >
                  עדכן יתרה / מסגרת
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
                <div>
                  <div className="text-xs text-slate-500">יתרה נוכחית</div>
                  <div className={`text-2xl font-extrabold ${bankStatus.balance >= 0 ? 'text-sky-600' : 'text-rose-600'}`}>
                    {formatNIS(bankStatus.balance)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">מרווח פנוי עד קצה המסגרת</div>
                  <div className={`text-lg font-bold ${bankStatus.headroom > 1500 ? 'text-indigo-600' : 'text-rose-600'}`}>
                    {formatNIS(bankStatus.headroom)}
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-xs text-slate-500 mb-1">
                    <span>ניצול מסגרת המינוס</span>
                    <span className="font-bold">{bankStatus.usedPct}%</span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${bankStatus.usedPct >= 80 ? 'bg-rose-500' : bankStatus.usedPct >= 50 ? 'bg-amber-500' : 'bg-indigo-600'}`}
                      style={{ width: `${bankStatus.usedPct}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* CRYSTAL-CLEAR 4 CARDS (Mobile & Desktop): Bank Fixed, Cal, Max, End-of-Month Summary */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {/* 1. Bank Fixed Debits */}
              <div
                onClick={() => setActiveCardDetail((v) => (v === 'bank' ? null : 'bank'))}
                className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm cursor-pointer hover:border-indigo-300 transition"
              >
                <div className="flex justify-between items-center mb-1.5">
                  <span className="text-xs sm:text-sm font-medium text-slate-500">קבועות בבנק</span>
                  <Landmark className="w-4 h-4 text-slate-700" />
                </div>
                <div className="text-xl sm:text-2xl font-extrabold text-slate-900">{formatNIS(organizedSummary.bankFixedTotal)}</div>
                <div className="text-[11px] text-slate-500 mt-1">
                  ירד: {formatNIS(organizedSummary.bankFixedPaid)} · <strong className="text-rose-600">עוד יירד: {formatNIS(organizedSummary.bankFixedRemaining)}</strong>
                </div>
              </div>

              {/* 2. Cal (כאל) */}
              <div
                onClick={() => setActiveCardDetail((v) => (v === 'כאל' ? null : 'כאל'))}
                className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm cursor-pointer hover:border-indigo-300 transition"
              >
                <div className="flex justify-between items-center mb-1.5">
                  <span className="text-xs sm:text-sm font-medium text-slate-500">חיוב כאל</span>
                  <CreditCard className="w-4 h-4 text-indigo-600" />
                </div>
                <div className="text-xl sm:text-2xl font-extrabold text-indigo-600">{formatNIS(organizedSummary.calDisplayTotal)}</div>
                <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between gap-1">
                  <span>{cardOverrides.cal !== null ? 'הוזן ידנית' : `${organizedSummary.calTx.length} עסקאות`} · קבועים: {formatNIS(organizedSummary.calRecurringSum)}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCardForm({ cal: String(cardOverrides.cal ?? organizedSummary.calFileTotal ?? ''), max: String(cardOverrides.max ?? organizedSummary.maxFileTotal ?? '') });
                      setShowCardModal(true);
                    }}
                    className="text-indigo-600 font-semibold underline shrink-0"
                  >
                    עדכן
                  </button>
                </div>
              </div>

              {/* 3. Max (מקס) */}
              <div
                onClick={() => setActiveCardDetail((v) => (v === 'מקס' ? null : 'מקס'))}
                className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm cursor-pointer hover:border-indigo-300 transition"
              >
                <div className="flex justify-between items-center mb-1.5">
                  <span className="text-xs sm:text-sm font-medium text-slate-500">חיוב מקס</span>
                  <CreditCard className="w-4 h-4 text-amber-600" />
                </div>
                <div className="text-xl sm:text-2xl font-extrabold text-amber-600">{formatNIS(organizedSummary.maxDisplayTotal)}</div>
                <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between gap-1">
                  <span>{cardOverrides.max !== null ? 'הוזן ידנית' : `${organizedSummary.maxTx.length} עסקאות`} · קבועים: {formatNIS(organizedSummary.maxRecurringSum)}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCardForm({ cal: String(cardOverrides.cal ?? organizedSummary.calFileTotal ?? ''), max: String(cardOverrides.max ?? organizedSummary.maxFileTotal ?? '') });
                      setShowCardModal(true);
                    }}
                    className="text-indigo-600 font-semibold underline shrink-0"
                  >
                    עדכן
                  </button>
                </div>
              </div>

              {/* 4. End of Month Projection (Bank Balance based on Salaries vs Bank Fixed) */}
              <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm">
                <div className="flex justify-between items-center mb-1.5">
                  <span className="text-xs sm:text-sm font-medium text-slate-500">יתרה צפויה בבנק (סוף חודש)</span>
                  <Scale className="w-4 h-4 text-sky-600" />
                </div>
                <div className={`text-xl sm:text-2xl font-extrabold ${organizedSummary.endBalanceBankOnly >= 0 ? 'text-sky-600' : organizedSummary.headroomBankOnly >= 0 ? 'text-indigo-600' : 'text-rose-600'}`}>
                  {formatNIS(organizedSummary.endBalanceBankOnly)}
                </div>
                <div className="text-[11px] mt-1 flex items-center justify-between gap-1">
                  {organizedSummary.headroomBankOnly >= 0 ? (
                    <span className="text-slate-500">מרווח מהמסגרת: <strong className="text-indigo-600">{formatNIS(organizedSummary.headroomBankOnly)}</strong></span>
                  ) : (
                    <span className="text-rose-600 font-semibold">חריגה מהמסגרת: {formatNIS(Math.abs(organizedSummary.headroomBankOnly))}</span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSalaryInput(String(cardOverrides.expectedSalaries ?? Math.round(monthlyAverages.avgIncome) ?? ''));
                      setShowSalaryModal(true);
                    }}
                    className="text-indigo-600 font-semibold underline shrink-0"
                  >
                    משכורות
                  </button>
                </div>
              </div>
            </div>

            {/* Monthly Totals Strip (Salaries vs Bank & Next Month Credit Cards) */}
            <div className="bg-white px-4 py-3 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>נכנס החודש: <strong className="text-sky-600">{formatNIS(income)}</strong></span>
                {organizedSummary.remainingIncomeExpected > 0 && (
                  <span>עוד צפוי להיכנס: <strong className="text-sky-600">+{formatNIS(organizedSummary.remainingIncomeExpected)}</strong></span>
                )}
                <span>חיוב אשראי (כאל + מקס): <strong className="text-amber-600">{formatNIS(organizedSummary.totalCardsNextMonth)}</strong></span>
                {creditCommitments.futureInstallmentsTotal > 0 && (
                  <span className="text-slate-500">יתרת תשלומים: <strong>{formatNIS(creditCommitments.futureInstallmentsTotal)}</strong></span>
                )}
              </div>
              <button
                onClick={() => setShowFixedModal(true)}
                className="text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-1.5 rounded-xl flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                הוסף הורדה קבועה
              </button>
            </div>

            {/* Expandable Detail when clicking Bank Fixed / Cal / Max */}
            {activeCardDetail && (
              <div className="bg-white p-5 rounded-2xl border border-indigo-200 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-sm text-slate-900">
                    {activeCardDetail === 'bank' && `פירוט הורדות קבועות בבנק (${organizedSummary.refMonth})`}
                    {activeCardDetail === 'כאל' && `פירוט חיובי כאל (${organizedSummary.refMonth})`}
                    {activeCardDetail === 'מקס' && `פירוט חיובי מקס (${organizedSummary.refMonth})`}
                  </h3>
                  <button onClick={() => setActiveCardDetail(null)} className="text-xs text-slate-500 hover:text-slate-800">סגור</button>
                </div>

                {activeCardDetail === 'bank' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {organizedSummary.bankFixedItems.length === 0 ? (
                      <p className="text-xs text-slate-400">לא זוהו הורדות קבועות בבנק</p>
                    ) : organizedSummary.bankFixedItems.map((item, idx) => (
                      <div key={idx} className="flex justify-between items-center gap-2 text-xs bg-slate-50 px-3 py-2 rounded-xl border border-slate-100">
                        <div className="truncate flex-1">
                          <div className="font-medium text-slate-800 truncate">{item.name}</div>
                          <div className={`text-[10px] ${item.paid ? 'text-sky-600 font-semibold' : 'text-amber-600 font-semibold'}`}>
                            {item.paid ? `ירד ב-${item.date}` : 'צפוי לרדת החודש'}
                          </div>
                        </div>
                        <span className="font-bold text-rose-600 shrink-0">{formatNIS(item.amount)}</span>
                        <button
                          onClick={() => item.dbCategory ? deleteManualFixed(item.dbCategory) : toggleIgnoreCommitment(item.name)}
                          title="הסר מהרשימה"
                          className="text-slate-400 hover:text-rose-600 p-1"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {(activeCardDetail === 'כאל' || activeCardDetail === 'מקס') && (() => {
                  const isCal = activeCardDetail === 'כאל';
                  const list = isCal ? organizedSummary.calTx : organizedSummary.maxTx;
                  const recs = isCal ? organizedSummary.calRecurring : organizedSummary.maxRecurring;
                  const manuals = isCal ? organizedSummary.calManualFixed : organizedSummary.maxManualFixed;
                  return (
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-2 text-xs">
                        <span className="bg-slate-100 px-2.5 py-1 rounded-lg">קבועים שזוהו: <strong>{formatNIS(isCal ? organizedSummary.calRecurringSum : organizedSummary.maxRecurringSum)}</strong></span>
                        <span className="bg-slate-100 px-2.5 py-1 rounded-lg">סך קובץ האקסל לחודש: <strong>{formatNIS(isCal ? organizedSummary.calFileTotal : organizedSummary.maxFileTotal)}</strong></span>
                      </div>
                      {(recs.length > 0 || manuals.length > 0) && (
                        <div>
                          <div className="text-xs font-semibold text-slate-600 mb-1.5">חיובים קבועים בכרטיס:</div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                            {recs.map((r, idx) => (
                              <div key={idx} className="flex justify-between items-center gap-2 text-xs bg-indigo-50/60 px-3 py-2 rounded-xl">
                                <span className="truncate font-medium">{r.name}</span>
                                <span className="font-bold">{formatNIS(r.amount)}</span>
                                <button onClick={() => toggleIgnoreCommitment(r.name)} className="text-slate-400 hover:text-rose-600"><X className="w-3.5 h-3.5" /></button>
                              </div>
                            ))}
                            {manuals.map((m, idx) => (
                              <div key={'m' + idx} className="flex justify-between items-center gap-2 text-xs bg-indigo-50/60 px-3 py-2 rounded-xl">
                                <span className="truncate font-medium">{m.name}</span>
                                <span className="font-bold">{formatNIS(m.amount)}</span>
                                <button onClick={() => deleteManualFixed(m.dbCategory)} className="text-slate-400 hover:text-rose-600"><X className="w-3.5 h-3.5" /></button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {list.length > 0 && (
                        <div>
                          <div className="text-xs font-semibold text-slate-600 mb-1.5">עסקאות החודש מהקובץ ({list.length}):</div>
                          <div className="max-h-48 overflow-y-auto space-y-1">
                            {list.slice(0, 20).map((t) => (
                              <div key={t.id} className="flex justify-between text-xs bg-slate-50 px-3 py-1.5 rounded-lg">
                                <span className="truncate max-w-[65%]">{t.tx_date} · {t.description}</span>
                                <span className="font-bold">{formatNIS(t.amount)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Collapsible Review Banner (Keeps Home calm until clicked!) */}
            {reviewGroups.length > 0 && (
              <div className="bg-white rounded-2xl border border-indigo-200 shadow-sm overflow-hidden">
                <div className="w-full px-4 sm:px-5 py-3 bg-indigo-50/70 flex flex-wrap items-center justify-between gap-2">
                  <button
                    onClick={() => setShowReviewPanel(!showReviewPanel)}
                    className="flex items-center gap-2 text-right"
                  >
                    <Sparkles className="w-4 h-4 text-indigo-600" />
                    <span className="font-bold text-sm">יש {reviewGroups.length} עסקים שממתינים לסיווג</span>
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={aiAutoCategorizeAll}
                      disabled={aiCategorizing}
                      className="text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-3 py-1.5 rounded-xl flex items-center gap-1 transition"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                      {aiCategorizing ? 'מסווג...' : 'סווג הכל עם AI'}
                    </button>
                    <button
                      onClick={() => setShowReviewPanel(!showReviewPanel)}
                      className="text-xs text-indigo-700 font-semibold flex items-center gap-1"
                    >
                      {showReviewPanel ? 'הסתר' : 'פתח'}
                      {showReviewPanel ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                {showReviewPanel && (
                  <div className="divide-y divide-slate-100">
                    {reviewGroups.slice(0, 6).map((g) => (
                      <ReviewRow key={g.key} group={g} onApprove={updateCategory} />
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Active Loans Card (Amortization Schedule Tracker) */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-bold text-sm text-slate-900">הלוואות פעילות (לוח סילוקין)</h2>
                  <p className="text-xs text-slate-500">
                    סה״כ החזר חודשי: <strong>{formatNIS(activeLoans.reduce((s, l) => s + Number(l.monthly || 0), 0))}</strong> · יתרת קרן כוללת: <strong>{formatNIS(activeLoans.reduce((s, l) => s + Number(l.remainingPrincipal || 0), 0))}</strong>
                  </p>
                </div>
                <button
                  onClick={() => {
                    setLoanForm({ id: '', name: '', monthly: '', remainingPrincipal: '', totalPayments: '36', remainingPayments: '', endDate: '', dayOfMonth: '10' });
                    setShowLoanModal(true);
                  }}
                  className="text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-1.5 rounded-xl flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  הוסף הלוואה
                </button>
              </div>

              {activeLoans.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">אין הלוואות פעילות מוגדרות</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {activeLoans.map((l) => {
                    const pct = l.total > 0 ? Math.min(100, Math.round((l.paid / l.total) * 100)) : 0;
                    return (
                      <div key={l.id} className="bg-slate-50 border border-slate-100 rounded-xl p-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-bold text-sm text-slate-900">{l.name}</div>
                            <div className="text-[11px] text-slate-500">
                              כל {l.dayOfMonth || 10} לחודש {l.endDate ? `· סיום: ${l.endDate}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-extrabold text-sm text-rose-600">{formatNIS(l.monthly)}/חודש</span>
                            <button
                              onClick={() => {
                                setLoanForm({
                                  id: l.id,
                                  name: l.name,
                                  monthly: String(l.monthly),
                                  remainingPrincipal: String(l.remainingPrincipal),
                                  totalPayments: String(l.total || 36),
                                  remainingPayments: String(l.remaining),
                                  endDate: l.endDate || '',
                                  dayOfMonth: String(l.dayOfMonth || 10),
                                });
                                setShowLoanModal(true);
                              }}
                              className="text-[11px] text-indigo-600 hover:underline px-1"
                            >
                              ערוך
                            </button>
                            <button onClick={() => deleteLoan(l)} className="text-slate-400 hover:text-rose-600 p-0.5" title="מחק">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="flex justify-between text-xs text-slate-600">
                          <span>יתרת קרן: <strong>{formatNIS(l.remainingPrincipal)}</strong></span>
                          <span>{l.total > 0 ? `${l.paid}/${l.total} שולמו (${l.remaining} נותרו)` : `${l.remaining} תש׳ נותרו`}</span>
                        </div>
                        {l.total > 0 && (
                          <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                            <div className="h-full bg-indigo-600 rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Category Breakdown (Clean on both Mobile & Desktop) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
                <h2 className="font-bold mb-4">לאן הלך הכסף החודש</h2>
                {categoryBreakdown.length === 0 ? (
                  <p className="text-sm text-slate-400 py-8 text-center">אין הוצאות בתקופה זו</p>
                ) : (
                  <div className="space-y-4">
                    <div className="hidden md:block">
                      <DonutChart items={categoryBreakdown} total={expense} />
                    </div>
                    <div className="space-y-2.5">
                      {categoryBreakdown.slice(0, 6).map((item) => {
                        const pct = expense > 0 ? Math.round((item.value / expense) * 100) : 0;
                        return (
                          <div key={item.cat}>
                            <div className="flex justify-between text-xs font-medium mb-1">
                              <span>{item.meta.icon} {item.cat}</span>
                              <span className="font-bold">{formatNIS(item.value)} ({pct}%)</span>
                            </div>
                            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: item.meta.color }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="lg:col-span-2 space-y-5">
                <div className="hidden md:block bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="font-bold">הכנסות מול הוצאות לפי חודש</h2>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-sky-500 inline-block" /> הכנסות</span>
                      <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> הוצאות</span>
                    </div>
                  </div>
                  {monthlyTrend.length === 0 ? (
                    <p className="text-sm text-slate-400 py-12 text-center">העלו קובץ כדי לראות מגמה חודשית</p>
                  ) : (
                    <div className="h-56 flex items-end gap-4 pt-4">
                      {monthlyTrend.map((m) => (
                        <div key={m.month} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                          <div className="w-full flex items-end justify-center gap-1.5 h-44">
                            <div className="w-6 bg-sky-500 rounded-t-md" style={{ height: `${Math.max(4, (m.income / maxTrend) * 100)}%` }} />
                            <div className="w-6 bg-rose-500 rounded-t-md" style={{ height: `${Math.max(4, (m.expense / maxTrend) * 100)}%` }} />
                          </div>
                          <span className="text-xs text-slate-500 font-medium">{m.month}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Insights + Top 3 Merchants */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-gradient-to-br from-indigo-600 to-slate-900 text-white p-5 rounded-2xl shadow-sm space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-indigo-200 text-xs font-semibold">
                        <TrendingUp className="w-4 h-4" />
                        <span>תובנה חודשית + גלאי כפילויות AI</span>
                      </div>
                      <button
                        onClick={runAiAudit}
                        disabled={aiAuditing}
                        className="text-[11px] font-semibold bg-white/15 hover:bg-white/25 text-white px-2.5 py-1 rounded-lg flex items-center gap-1 transition"
                      >
                        <Sparkles className="w-3 h-3 text-amber-300" />
                        {aiAuditing ? 'סורק...' : 'סרוק כפילויות וחריגות'}
                      </button>
                    </div>
                    <div className="text-sm">
                      {aiAuditText ? (
                        <div className="text-xs leading-relaxed whitespace-pre-wrap text-indigo-50 bg-white/10 p-3 rounded-xl">
                          {aiAuditText}
                        </div>
                      ) : (
                        <>
                          {insights.prevMonth && insights.diffPct !== null ? (
                            <p>הוצאות החודש {insights.diffPct > 0 ? `גבוהות ב-${insights.diffPct}%` : `נמוכות ב-${Math.abs(insights.diffPct)}%`} לעומת {insights.prevMonth}.</p>
                          ) : (
                            <p>לחצו על "סרוק כפילויות וחריגות" כדי שה-AI יחפש חיובים כפולים וקפיצות החודש.</p>
                          )}
                          {insights.biggestJump && insights.biggestJump.diff > 0 && (
                            <p className="text-indigo-100 text-xs mt-1">עלייה בולטת: <strong>{insights.biggestJump.cat}</strong> (+{formatNIS(insights.biggestJump.diff)}).</p>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
                    <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold mb-2.5">
                      <Store className="w-4 h-4 text-indigo-600" />
                      <span>3 ההוצאות הגדולות החודש</span>
                    </div>
                    <div className="space-y-1.5">
                      {insights.topMerchants.map((m, idx) => (
                        <div key={m.name} className="flex items-center justify-between text-xs sm:text-sm">
                          <span className="truncate font-medium">{idx + 1}. {m.name}</span>
                          <span className="font-bold">{formatNIS(m.total)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'import' && (
          <div className="space-y-6">
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
              <h2 className="text-xl font-bold">ייבוא אקסל, CSV או PDF</h2>
              <p className="text-sm text-slate-500">מזהה אוטומטית עמודות בעברית, מעדכן יתרת בנק (אם קיימת עמודת יתרה), מנטרל כפילויות וחיובי אשראי בעו"ש.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">מקור הקובץ</label>
                  <select value={importSource} onChange={(e) => setImportSource(e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm">
                    <option value="auto">זיהוי אוטומטי (מתוכן ושם הקובץ)</option>
                    <option value="מזרחי טפחות">בנק מזרחי טפחות</option>
                    <option value="כאל">כרטיס אשראי כאל</option>
                    <option value="מקס">כרטיס אשראי מקס</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">שיוך</label>
                  <select value={importOwner} onChange={(e) => setImportOwner(e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm">
                    <option value="משותף">משותף</option>
                    <option value="אני">אני</option>
                    <option value="אשתי">אשתי</option>
                  </select>
                </div>
              </div>
              <label className="block border-2 border-dashed border-slate-300 hover:border-indigo-500 rounded-2xl p-8 text-center cursor-pointer bg-slate-50/50 transition">
                <UploadCloud className="w-8 h-8 text-indigo-600 mx-auto mb-2" />
                <span className="text-sm font-semibold block">לחצו לבחירת קובץ Excel, CSV או PDF</span>
                <input type="file" accept=".xlsx,.xls,.csv,.pdf" onChange={(e) => handleFileSelect(e.target.files?.[0])} className="hidden" />
              </label>
            </div>

            {/* Vision Screenshot / Receipt Import via AI */}
            <div className="bg-white p-6 rounded-2xl border border-indigo-200 shadow-sm space-y-4">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-indigo-600" />
                <h2 className="text-lg font-bold">קליטה מצילום מסך או תמונה (AI)</h2>
              </div>
              <p className="text-xs sm:text-sm text-slate-500">
                צלמו מסך מהאפליקציה של הבנק, כאל, מקס או קבלה — וה-AI יוציא את היתרה והתנועות ישירות לאפליקציה.
              </p>
              <label className="block border-2 border-dashed border-indigo-200 hover:border-indigo-500 rounded-2xl p-6 text-center cursor-pointer bg-indigo-50/30 transition">
                <Sparkles className="w-7 h-7 text-indigo-600 mx-auto mb-1.5" />
                <span className="text-sm font-semibold block">
                  {visionLoading ? 'ה-AI מנתח את התמונה...' : 'לחצו להעלאת צילום מסך / תמונה'}
                </span>
                <input type="file" accept="image/*" onChange={(e) => handleVisionFile(e.target.files?.[0])} className="hidden" />
              </label>

              {visionResult && (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm text-slate-900">{visionResult.summary || 'נתונים שזוהו מהתמונה'}</div>
                      <div className="text-xs text-slate-500">
                        {visionResult.bankBalance !== null && visionResult.bankBalance !== undefined && `יתרה: ${formatNIS(visionResult.bankBalance)} · `}
                        {Array.isArray(visionResult.transactions) && `${visionResult.transactions.length} תנועות זוהו`}
                      </div>
                    </div>
                    <button
                      onClick={saveVisionResult}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-xs font-semibold"
                    >
                      שמור בענן
                    </button>
                  </div>
                  {Array.isArray(visionResult.transactions) && visionResult.transactions.length > 0 && (
                    <div className="max-h-40 overflow-y-auto space-y-1">
                      {visionResult.transactions.map((t, i) => (
                        <div key={i} className="flex justify-between text-xs bg-white px-3 py-1.5 rounded-lg border border-slate-100">
                          <span>{t.tx_date} · {t.description}</span>
                          <span className="font-bold">{formatNIS(t.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {pendingRows.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm font-bold">
                    תצוגה מקדימה: {pendingRows.filter((r) => !r.isDuplicate).length} שורות חדשות
                    {pendingLatestBalance !== null && ` · יתרת בנק שזוהתה: ${formatNIS(pendingLatestBalance)}`}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setPendingRows([])} className="px-4 py-2 rounded-xl text-sm text-slate-600 hover:bg-slate-100">ביטול</button>
                    <button onClick={confirmImport} className="px-4 py-2 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700">אישור ושמירה לענן</button>
                  </div>
                </div>
                <div className="overflow-x-auto max-h-96">
                  <table className="w-full text-sm text-right">
                    <thead className="bg-slate-50 text-xs text-slate-600">
                      <tr>
                        <th className="p-3">סטטוס</th>
                        <th className="p-3">תאריך</th>
                        <th className="p-3">תיאור</th>
                        <th className="p-3">חשבון</th>
                        <th className="p-3">קטגוריה</th>
                        <th className="p-3 text-left">סכום</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {pendingRows.map((r) => (
                        <tr key={r.tempId} className={r.isDuplicate ? 'opacity-40' : ''}>
                          <td className="p-3 text-xs">{r.isDuplicate ? 'כפילות' : r.is_internal ? 'חיוב אשראי (מנוטרל)' : 'חדש'}</td>
                          <td className="p-3 text-xs">{r.tx_date}</td>
                          <td className="p-3 font-medium">{r.description}</td>
                          <td className="p-3 text-xs">{r.account}</td>
                          <td className="p-3 text-xs">{r.category}</td>
                          <td className="p-3 text-left font-bold">{formatNIS(r.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'transactions' && (
          <div className="space-y-4">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 shadow-sm">
              <div className="flex flex-wrap items-center gap-3 flex-1">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input type="text" value={txSearch} onChange={(e) => setTxSearch(e.target.value)} placeholder="חיפוש בית עסק..." className="w-full bg-slate-50 border border-slate-200 rounded-xl pr-9 pl-3 py-2 text-sm" />
                </div>
                <select value={txCatFilter} onChange={(e) => setTxCatFilter(e.target.value)} className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm">
                  <option value="all">כל הקטגוריות</option>
                  {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.id}</option>)}
                </select>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                  <input type="checkbox" checked={showInternal} onChange={(e) => setShowInternal(e.target.checked)} />
                  הצג העברות פנימיות
                </label>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={recategorizeAll} className="text-xs font-medium bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-2 rounded-xl flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  סווג מחדש
                </button>
                <button onClick={exportCSV} className="text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 px-3 py-2 rounded-xl flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5" />
                  ייצוא CSV
                </button>
                <button onClick={() => setClearAccountModal(true)} className="text-xs font-medium bg-rose-50 hover:bg-rose-100 text-rose-700 px-3 py-2 rounded-xl flex items-center gap-1.5">
                  <Eraser className="w-3.5 h-3.5" />
                  ניקוי לפי חשבון
                </button>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right">
                  <thead className="bg-slate-50 text-xs text-slate-600 border-b">
                    <tr>
                      <th className="p-3">תאריך</th>
                      <th className="p-3">תיאור</th>
                      <th className="p-3">חשבון</th>
                      <th className="p-3">קטגוריה</th>
                      <th className="p-3 text-left">סכום</th>
                      <th className="p-3 text-center">פעולות</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredTx
                      .filter((t) => txCatFilter === 'all' || t.category === txCatFilter)
                      .filter((t) => !txSearch || t.description.toLowerCase().includes(txSearch.toLowerCase()))
                      .map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50">
                          <td className="p-3 text-xs text-slate-500 whitespace-nowrap">{t.tx_date}</td>
                          <td className="p-3 font-medium">
                            {t.description}
                            {t.installment_total && <span className="mr-2 text-[11px] bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded">תשלום {t.installment_current}/{t.installment_total}</span>}
                          </td>
                          <td className="p-3 text-xs text-slate-600">{t.account}</td>
                          <td className="p-3">
                            <select value={t.category} onChange={(e) => updateCategory(t, e.target.value)} className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs">
                              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.id}</option>)}
                            </select>
                          </td>
                          <td className={`p-3 text-left font-bold ${t.tx_type === 'income' ? 'text-sky-600' : ''}`}>
                            {t.tx_type === 'income' ? '+' : '-'}{formatNIS(t.amount)}
                          </td>
                          <td className="p-3 text-center whitespace-nowrap">
                            <button onClick={() => toggleInternal(t)} title={t.is_internal ? 'החזר לתזרים' : 'החרג מתזרים'} className={`p-1 ml-1 ${t.is_internal ? 'text-indigo-600' : 'text-slate-400 hover:text-indigo-600'}`}>
                              {t.is_internal ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                            </button>
                            <button onClick={() => deleteTx(t.id)} title="מחק" className="text-slate-400 hover:text-rose-600 p-1"><Trash2 className="w-4 h-4" /></button>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'budgets' && (
          <div className="space-y-6">
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
              <h2 className="text-lg font-bold mb-4">תקציב חודשי לפי קטגוריה</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {CATEGORIES.filter((c) => c.id !== 'משכורת והכנסות' && c.id !== 'לא מסווג').map((c) => {
                  const b = budgets.find((x) => x.category === c.id);
                  const limit = b ? Number(b.monthly_limit) : 0;
                  const spent = visibleForKPI.filter((t) => t.tx_type === 'expense' && t.category === c.id).reduce((s, t) => s + Number(t.amount), 0);
                  const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;
                  const rawPct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
                  return (
                    <div key={c.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50">
                      <div className="flex justify-between text-sm font-bold mb-2">
                        <span>{c.icon} {c.id}</span>
                        <span className={rawPct >= 100 ? 'text-rose-600' : 'text-slate-600'}>{rawPct}%</span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden mb-2">
                        <div className={`h-full rounded-full ${rawPct >= 100 ? 'bg-rose-500' : rawPct >= 80 ? 'bg-amber-500' : 'bg-indigo-600'}`} style={{ width: `${pct}%` }} />
                      </div>
                      <div className="flex justify-between items-center text-xs text-slate-600">
                        <span>הוצאה: <strong>{formatNIS(spent)}</strong></span>
                        <label className="flex items-center gap-1">
                          תקרה:
                          <input
                            type="number"
                            defaultValue={limit}
                            onBlur={(e) => updateBudget(c.id, e.target.value)}
                            className="w-20 bg-white border rounded-lg px-2 py-0.5 text-xs font-bold"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
              <div className="flex justify-between items-center mb-4">
                <h2 className="text-lg font-bold">יעדי חיסכון משותפים</h2>
                <button onClick={() => setShowAddGoal(true)} className="text-xs font-semibold bg-slate-900 text-white px-3 py-2 rounded-xl">+ יעד חדש</button>
              </div>
              {goals.length === 0 ? (
                <p className="text-sm text-slate-400">עדיין לא הוגדרו יעדי חיסכון.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {goals.map((g) => {
                    const pct = g.target_amount > 0 ? Math.min(100, Math.round((g.current_amount / g.target_amount) * 100)) : 0;
                    return (
                      <div key={g.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2.5">
                        <div className="flex justify-between font-bold">
                          <span>{g.title}</span>
                          <span className="text-xs bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full">{pct}%</span>
                        </div>
                        <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                          <div className="h-full bg-indigo-600 rounded-full" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="flex justify-between text-xs text-slate-600">
                          <span>{formatNIS(g.current_amount)} מתוך {formatNIS(g.target_amount)}</span>
                          <button onClick={() => depositGoal(g)} className="text-indigo-700 font-semibold hover:underline">+ הפקד ₪500</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Modal: Bank Balance & Overdraft */}
      {showBankModal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={saveBankStatus} className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-xl">
            <h3 className="font-bold text-lg">מצב חשבון ומסגרת בבנק</h3>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">יתרה נוכחית בעו״ש (למינוס רשמו עם סימן מינוס, למשל 2400-)</label>
              <input type="number" step="0.01" required value={bankForm.balance} onChange={(e) => setBankForm({ ...bankForm, balance: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">מסגרת אשראי בבנק (בשקלים, למשל 6000)</label>
              <input type="number" min="0" required value={bankForm.overdraft} onChange={(e) => setBankForm({ ...bankForm, overdraft: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowBankModal(false)} className="px-4 py-2 text-sm text-slate-600">ביטול</button>
              <button type="submit" className="px-5 py-2 rounded-xl text-sm font-semibold bg-indigo-600 text-white">שמור</button>
            </div>
          </form>
        </div>
      )}

      {showAddTx && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={saveManualTx} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-3 shadow-xl">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-lg">הוספת תנועה</h3>
              <button type="button" onClick={() => setShowAddTx(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <select value={newTx.tx_type} onChange={(e) => setNewTx({ ...newTx, tx_type: e.target.value })} className="border rounded-xl px-3 py-2 text-sm">
                <option value="expense">הוצאה</option>
                <option value="income">הכנסה</option>
              </select>
              <input type="date" required value={newTx.tx_date} onChange={(e) => setNewTx({ ...newTx, tx_date: e.target.value })} className="border rounded-xl px-3 py-2 text-sm" />
            </div>
            <input type="text" required placeholder="תיאור / בית עסק" value={newTx.description} onChange={(e) => setNewTx({ ...newTx, description: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            <div className="grid grid-cols-2 gap-3">
              <input type="number" step="0.01" min="0.01" required placeholder="סכום (₪)" value={newTx.amount} onChange={(e) => setNewTx({ ...newTx, amount: e.target.value })} className="border rounded-xl px-3 py-2 text-sm" />
              <select value={newTx.category} onChange={(e) => setNewTx({ ...newTx, category: e.target.value })} className="border rounded-xl px-3 py-2 text-sm">
                {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.id}</option>)}
              </select>
            </div>
            <select value={newTx.account} onChange={(e) => setNewTx({ ...newTx, account: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm">
              <option value="מזרחי טפחות">מזרחי טפחות</option>
              <option value="כאל">כאל</option>
              <option value="מקס">מקס</option>
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAddTx(false)} className="px-4 py-2 text-sm text-slate-600">ביטול</button>
              <button type="submit" className="px-5 py-2 rounded-xl text-sm font-semibold bg-indigo-600 text-white">שמור</button>
            </div>
          </form>
        </div>
      )}

      {showAddGoal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={createGoal} className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-3 shadow-xl">
            <h3 className="font-bold text-lg">יעד חיסכון חדש</h3>
            <input type="text" required placeholder="שם היעד" value={newGoal.title} onChange={(e) => setNewGoal({ ...newGoal, title: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            <input type="number" min="1" required placeholder="סכום יעד (₪)" value={newGoal.target_amount} onChange={(e) => setNewGoal({ ...newGoal, target_amount: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            <input type="number" min="0" required placeholder="נחסך עד כה (₪)" value={newGoal.current_amount} onChange={(e) => setNewGoal({ ...newGoal, current_amount: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAddGoal(false)} className="px-4 py-2 text-sm text-slate-600">ביטול</button>
              <button type="submit" className="px-4 py-2 rounded-xl text-sm font-semibold bg-slate-900 text-white">שמור</button>
            </div>
          </form>
        </div>
      )}

      {showLoanModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={saveLoan} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-3 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-lg">{loanForm.id ? 'עריכת הלוואה' : 'הוספת הלוואה פעילה'}</h3>
              <label className="cursor-pointer text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-1.5 rounded-xl flex items-center gap-1">
                <UploadCloud className="w-3.5 h-3.5" />
                העלה לוח סילוקין
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.pdf"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const parsed = await parseLoanScheduleFile(f);
                    if (!parsed) {
                      notify('לא הצלחתי לקרוא את לוח הסילוקין מהקובץ — אפשר להזין ידנית', 'error');
                      return;
                    }
                    setLoanForm((prev) => ({
                      ...prev,
                      name: prev.name || parsed.name,
                      monthly: String(parsed.monthly || ''),
                      remainingPrincipal: String(parsed.remainingPrincipal || ''),
                      totalPayments: String(parsed.totalPayments || ''),
                      remainingPayments: String(parsed.remainingPayments || ''),
                      endDate: parsed.endDate || '',
                      dayOfMonth: String(parsed.dayOfMonth || 10),
                    }));
                    notify(`נקראו ${parsed.totalPayments} תשלומים מהקובץ!`);
                  }}
                />
              </label>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">שם ההלוואה (למשל: הלוואה בנקאית / רכב)</label>
              <input type="text" required value={loanForm.name} onChange={(e) => setLoanForm({ ...loanForm, name: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">החזר חודשי (₪)</label>
                <input type="number" step="0.01" required value={loanForm.monthly} onChange={(e) => setLoanForm({ ...loanForm, monthly: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">יתרת קרן (₪)</label>
                <input type="number" step="0.01" required value={loanForm.remainingPrincipal} onChange={(e) => setLoanForm({ ...loanForm, remainingPrincipal: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">תשלומים שנותרו</label>
                <input type="number" required value={loanForm.remainingPayments} onChange={(e) => setLoanForm({ ...loanForm, remainingPayments: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">סה״כ תשלומים במקור</label>
                <input type="number" value={loanForm.totalPayments} onChange={(e) => setLoanForm({ ...loanForm, totalPayments: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">יום חיוב בחודש</label>
                <input type="number" min="1" max="31" value={loanForm.dayOfMonth} onChange={(e) => setLoanForm({ ...loanForm, dayOfMonth: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">תאריך סיום</label>
                <input type="text" placeholder="2028-10-10" value={loanForm.endDate} onChange={(e) => setLoanForm({ ...loanForm, endDate: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowLoanModal(false)} className="px-4 py-2 text-sm text-slate-600">ביטול</button>
              <button type="submit" className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-sm font-semibold">שמור הלוואה</button>
            </div>
          </form>
        </div>
      )}

      {showAiModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-amber-300" />
                <div>
                  <h3 className="font-bold text-base">יועץ AI זוגי (Gemini)</h3>
                  <p className="text-[11px] text-slate-300">מנתח את הנתונים האמיתיים שלכם בזמן אמת</p>
                </div>
              </div>
              <button onClick={() => setShowAiModal(false)} className="text-slate-300 hover:text-white p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50">
              {aiMessages.length === 0 && (
                <div className="space-y-2">
                  <p className="text-xs text-slate-500">שאלו כל שאלה על המצב שלכם, או בחרו שאלה מהירה:</p>
                  <div className="flex flex-wrap gap-2">
                    {[
                      'נתח לי את המצב החודש ואיפה אפשר לקצץ',
                      'מה עוד צפוי להיכנס ולרדת עד סוף החודש?',
                      'איך להימנע מחריגה מהמסגרת בתחילת החודש הבא?',
                    ].map((preset) => (
                      <button
                        key={preset}
                        onClick={() => askAiAdvisor(preset)}
                        className="text-xs bg-white hover:bg-indigo-50 border border-slate-200 hover:border-indigo-300 text-slate-700 px-3 py-2 rounded-xl text-right transition"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {aiMessages.map((m, idx) => (
                <div
                  key={idx}
                  className={`p-3 rounded-2xl text-sm whitespace-pre-wrap leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-indigo-600 text-white mr-8'
                      : m.isError
                      ? 'bg-rose-50 border border-rose-200 text-rose-800 ml-4'
                      : 'bg-white border border-slate-200 text-slate-800 ml-4 shadow-sm'
                  }`}
                >
                  {m.text}
                </div>
              ))}

              {aiLoading && (
                <div className="bg-white border border-slate-200 text-slate-500 p-3 rounded-2xl text-xs ml-8 animate-pulse">
                  מחשב ומנתח את הנתונים שלכם...
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                askAiAdvisor();
              }}
              className="p-3 bg-white border-t border-slate-200 flex gap-2"
            >
              <input
                type="text"
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                placeholder="שאלו את ה-AI על החשבון, כאל, מקס או הלוואות..."
                className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={aiLoading || !aiQuestion.trim()}
                className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 py-2 rounded-xl text-sm font-semibold"
              >
                שלח
              </button>
            </form>
          </div>
        </div>
      )}

      {showSalaryModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={saveExpectedSalaries} className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-xl">
            <h3 className="font-bold text-lg">צפי משכורות והכנסות בחודש</h3>
            <p className="text-xs text-slate-500">
              המערכת מחשבת כמה עוד צפוי להיכנס החודש לפי ההפרש בין הסכום שתגדירו כאן לבין מה שכבר נכנס ({formatNIS(income)}). השאירו 0 כדי לזהות אוטומטית מהאקסל.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">סך משכורות והכנסות צפוי לחודש (₪)</label>
              <input type="number" step="1" value={salaryInput} onChange={(e) => setSalaryInput(e.target.value)} className="w-full border rounded-xl px-3 py-2 text-sm" placeholder="לדוגמה: 16000" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowSalaryModal(false)} className="px-4 py-2 text-sm text-slate-600">ביטול</button>
              <button type="submit" className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-sm font-semibold">שמור</button>
            </div>
          </form>
        </div>
      )}

      {showCardModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={saveCardUpcoming} className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-xl">
            <h3 className="font-bold text-lg">עדכון חיוב קרוב (כאל ומקס)</h3>
            <p className="text-xs text-slate-500">אם באפליקציה של כאל או מקס מופיע סכום חיוב קרוב עדכני יותר מהאקסל, אפשר להזין אותו כאן (השאירו 0 כדי להשתמש בחישוב האוטומטי מהאקסל).</p>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">חיוב קרוב בכאל (₪)</label>
              <input type="number" step="1" value={cardForm.cal} onChange={(e) => setCardForm({ ...cardForm, cal: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" placeholder="לדוגמה: 5900" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">חיוב קרוב במקס (₪)</label>
              <input type="number" step="1" value={cardForm.max} onChange={(e) => setCardForm({ ...cardForm, max: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" placeholder="0 לחישוב אוטומטי" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCardModal(false)} className="px-4 py-2 text-sm text-slate-600">ביטול</button>
              <button type="submit" className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-sm font-semibold">שמור</button>
            </div>
          </form>
        </div>
      )}

      {showFixedModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={saveManualFixed} className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-3 shadow-xl">
            <h3 className="font-bold text-lg">הוספת הורדה קבועה</h3>
            <p className="text-xs text-slate-500">רשמו כאן הורדה קבועה בבנק או באשראי כדי שתופיע תמיד ברשימה ובחישוב סוף החודש בלי לנחש.</p>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">תיאור (למשל: ליסינג / גן / נטפליקס)</label>
              <input type="text" required value={fixedForm.name} onChange={(e) => setFixedForm({ ...fixedForm, name: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">סכום חודשי (₪)</label>
                <input type="number" step="1" required value={fixedForm.amount} onChange={(e) => setFixedForm({ ...fixedForm, amount: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">יום בחודש</label>
                <input type="number" min="1" max="31" value={fixedForm.day} onChange={(e) => setFixedForm({ ...fixedForm, day: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">מאיפה יורד?</label>
              <select value={fixedForm.account} onChange={(e) => setFixedForm({ ...fixedForm, account: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm">
                <option value="מזרחי טפחות">בנק מזרחי טפחות</option>
                <option value="כאל">כרטיס כאל</option>
                <option value="מקס">כרטיס מקס</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowFixedModal(false)} className="px-4 py-2 text-sm text-slate-600">ביטול</button>
              <button type="submit" className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-sm font-semibold">שמור</button>
            </div>
          </form>
        </div>
      )}

      {clearAccountModal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-xl">
            <h3 className="font-bold text-lg">ניקוי תנועות לפי חשבון</h3>
            <p className="text-xs text-slate-500">בחרו את החשבון שממנו תרצו למחוק את כל התנועות כדי לטעון מחדש בצורה נקייה:</p>
            <select value={accountToClear} onChange={(e) => setAccountToClear(e.target.value)} className="w-full border rounded-xl px-3 py-2 text-sm">
              <option value="ALL">איפוס מלא — מחק את כל החשבונות (התחלה מחדש)</option>
              <option value="מזרחי טפחות">בנק מזרחי טפחות בלבד</option>
              <option value="כאל">כרטיס כאל בלבד</option>
              <option value="מקס">כרטיס מקס בלבד</option>
            </select>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setClearAccountModal(false)} className="px-4 py-2 text-sm text-slate-600">ביטול</button>
              <button type="button" onClick={clearAccountTransactions} className="px-4 py-2 rounded-xl text-sm font-semibold bg-rose-600 text-white">מחק חשבון זה</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DonutChart({ items, total }) {
  const size = 140;
  const stroke = 20;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex justify-center">
      <svg width={size} height={size} className="-rotate-90">
        {items.slice(0, 6).map((item) => {
          const pct = total > 0 ? item.value / total : 0;
          const dash = pct * circumference;
          const seg = (
            <circle
              key={item.cat}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="transparent"
              stroke={item.meta.color}
              strokeWidth={stroke}
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={-offset}
            />
          );
          offset += dash;
          return seg;
        })}
      </svg>
    </div>
  );
}

function ReviewRow({ group, onApprove }) {
  const tx = group.sample;
  const [cat, setCat] = useState(tx.category || 'לא מסווג');
  const isIncome = tx.tx_type === 'income';
  return (
    <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
      <div>
        <div className="font-semibold text-sm flex items-center gap-2">
          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isIncome ? 'bg-sky-100 text-sky-700' : 'bg-rose-100 text-rose-700'}`}>
            {isIncome ? 'הכנסה' : 'הוצאה'}
          </span>
          <span>{tx.description}</span>
          {group.count > 1 && <span className="text-[11px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">{group.count} מופעים</span>}
        </div>
        <div className="text-xs text-slate-500 mt-0.5">{tx.tx_date} · {tx.account}</div>
      </div>
      <div className="flex items-center gap-2">
        <div className="text-left">
          <div className={`font-bold text-sm ${isIncome ? 'text-sky-600' : 'text-rose-600'}`}>
            {isIncome ? '+' : '-'}{formatNIS(tx.amount)}
          </div>
          {group.count > 1 && (
            <div className="text-[10px] text-slate-400">סה״כ ({group.count}): {formatNIS(group.total)}</div>
          )}
        </div>
        <select value={cat} onChange={(e) => setCat(e.target.value)} className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs">
          {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.id}</option>)}
        </select>
        <button onClick={() => onApprove(tx, cat, group.ids)} className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg flex items-center gap-1">
          <Check className="w-3.5 h-3.5" />
          אשר
        </button>
      </div>
    </div>
  );
}
