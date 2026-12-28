// 所有報表的計算都在這裡，網頁和測試共用
const MOBILE = ['Line Pay', '街口支付', '悠遊卡'];
const DEPOSIT_CATS = ['存出保證金', '存入保證金']; // 押金：會動到現金，不算損益
const FEE_LABEL = '行動支付手續費（估算）';

function monthsOf(year) {
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
}

function fixedOf(fixed, month) {
  return fixed.filter(f => f.start <= month && (!f.end || f.end >= month));
}

function calcMonth(data, month) {
  const { records, fixed, settings } = data;
  const m = { month, revenue: {}, other: 0, settled: {}, banked: 0, expense: {}, paid: 0 };
  const add = (box, key, n) => { box[key] = (box[key] || 0) + n; };

  for (const r of records) {
    const cashMonth = r.date.slice(0, 7);
    if (r.kind === '支出') {
      if (r.month === month) add(m.expense, r.item, r.amount);
      if (cashMonth === month && !r.noncash) m.paid += r.amount;
    } else if (cashMonth === month) {
      if (r.kind === '營收') add(m.revenue, r.item, r.amount);
      else if (r.kind === '業外收入') m.other += r.amount;
      else if (r.kind === '入帳') add(m.settled, r.item, r.amount);
      else if (r.kind === '存銀行') m.banked += r.amount;
      else if (r.kind === '叫貨') add(m.expense, r.item, r.amount);
      else if (r.kind === '付款') m.paid += r.amount;
    }
  }
  for (const f of fixedOf(fixed, month)) {
    if (f.kind === '業外收入') { m.other += f.amount; continue; }
    add(m.expense, f.item, f.amount);
    if (!f.noncash) m.paid += f.amount;
  }
  const feeStart = settings['手續費起算月'];
  if (feeStart && month >= feeStart) {
    const fee = MOBILE.reduce((s, p) => s + Math.round((m.revenue[p] || 0) * (Number(settings['手續費率 ' + p]) || 0)), 0);
    if (fee) m.expense[FEE_LABEL] = fee;
  }

  const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
  m.revenueTotal = sum(m.revenue);
  m.settledTotal = sum(m.settled);
  m.pending = MOBILE.reduce((s, p) => s + (m.revenue[p] || 0), 0) - m.settledTotal;
  m.food = m.expense['進貨'] || 0;
  m.expenseTotal = sum(m.expense) - DEPOSIT_CATS.reduce((s, c) => s + (m.expense[c] || 0), 0);
  m.gross = m.revenueTotal - m.food;
  m.operating = m.revenueTotal - m.expenseTotal;
  m.net = m.operating + m.other;
  m.cashIn = (m.revenue['現金'] || 0) + (m.revenue['匯款'] || 0) + m.other + m.settledTotal;
  return m;
}

// 期初餘額：設定裡有手動值就用，沒有就接上個月期末
function calcRange(data, months) {
  let prev = 0;
  return months.map(month => {
    const m = calcMonth(data, month);
    const manual = data.settings['期初餘額 ' + month];
    m.opening = manual === undefined || manual === '' ? prev : Number(manual);
    m.closing = prev = m.opening + m.cashIn - m.paid;
    return m;
  });
}

function calcVendors(data) {
  const out = {};
  for (const name of data.settings['廠商'].split('|')) out[name] = { ordered: 0, paid: 0 };
  for (const r of data.records) {
    if (r.kind !== '叫貨' && r.kind !== '付款') continue;
    const v = out[r.vendor] ||= { ordered: 0, paid: 0 };
    v[r.kind === '叫貨' ? 'ordered' : 'paid'] += r.amount;
  }
  return out;
}

// 過完的月份還缺什麼（和有登的月份中位數比，不到三分之一就提醒；行動支付看是否入帳過半）
function findMissing(data, thisMonth) {
  const past = monthsOf(thisMonth.slice(0, 4)).filter(m => m < thisMonth).map(m => calcMonth(data, m));
  const checks = [
    ['營收', m => m.revenueTotal], ['進貨', m => m.food], ['員工薪資', m => m.expense['員工薪資'] || 0],
    ['勞健保勞退', m => m.expense['勞健保勞退'] || 0], ['電費', m => m.expense['電費'] || 0], ['瓦斯', m => m.expense['瓦斯'] || 0],
  ];
  const out = [];
  for (const [name, get] of checks) {
    const values = past.map(get).filter(n => n > 0).sort((a, b) => a - b);
    const mid = values[Math.floor(values.length / 2)] || 0;
    // 勞健保各月金額差很多，只看有沒有登
    past.forEach(m => { const n = get(m); if (mid && (name === '勞健保勞退' ? !n : n < mid / 3)) out.push({ month: m.month, name, amount: n }); });
  }
  past.forEach(m => {
    const mobile = m.pending + m.settledTotal;
    if (mobile && m.settledTotal < mobile / 2) out.push({ month: m.month, name: '行動支付入帳', amount: m.settledTotal });
  });
  return out.sort((a, b) => b.month.localeCompare(a.month));
}

if (typeof module !== 'undefined') module.exports = { calcMonth, calcRange, calcVendors, findMissing, monthsOf };
