// ملخص اليوم + بيانات النسخة الاحتياطية — shared by the web app (hesabat/app.js) and the nightly job (hesabat/notifier/daily.mjs)
const n = v => { const x = parseFloat(String(v ?? "").replace(/[,،\s]/g, "")); return isFinite(x) ? x : 0; };
const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
const MONEY = new Set(["cash", "bank", "custody"]);
const NOT_PERSON = new Set(["cash", "bank", "custody", "expense", "investor", "equity"]);
export const fmtN = x => r2(x || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

// every ledger movement (same rules as the app): amt > 0 = عليه / فلوس داخلة, amt < 0 = له / فلوس خارجة
export function ledger(ops, transfers) {
  const E = [];
  const move = (p, date, kind, ref, src) => {
    if (!p.from || !p.to) return;
    const a = n(p.amount), toCur = p.toCur || p.cur, toA = p.toCur && p.toCur !== p.cur ? n(p.toAmount) : a;
    E.push({ acc: p.from, cur: p.cur, amt: -a, date, kind, pair: p.to, ref, ...src, note: p.note || "" });
    E.push({ acc: p.to, cur: toCur, amt: toA, date, kind, pair: p.from, ref, ...src, note: p.note || "" });
  };
  for (const op of ops) {
    (op.sales || []).forEach(l => l.acc && E.push({ acc: l.acc, cur: l.cur, amt: n(l.amount), date: l.date || op.date, kind: "sale", type: op.type }));
    (op.costs || []).forEach(l => l.acc && E.push({ acc: l.acc, cur: l.cur, amt: -n(l.amount), date: l.date || op.date, kind: "cost" }));
    (op.pays || []).forEach(p => move(p, p.date || op.date, "pay", op.no, { opId: op.id }));
    if (op.status === "closed") (op.calc?.comms || []).forEach(c => c.acc && E.push({ acc: c.acc, cur: "EGP", amt: -n(c.amountEGP), date: op.closedDate || op.date, kind: "comm" }));
  }
  for (const t of transfers) {
    if (t.kind === "manual") { if (t.acc) E.push({ acc: t.acc, cur: t.cur, amt: t.side === "debit" ? n(t.amount) : -n(t.amount), date: t.date, kind: "manual", mclose: t.mclose || "", ref: t.no, trId: t.id, note: t.note || "" }); }
    else move(t, t.date, "pay", t.no, { trId: t.id });
  }
  return E;
}

export function daySummary(day, { accounts = [], ops = [], transfers = [], closings = [], settings = {}, staff = [], deletes = 0, edits = 0 }) {
  const rate = n(settings.sarRate) || 0, kind = {}; accounts.forEach(a => kind[a.id] = a.kind);
  const toE = (E, S) => r2(E + S * rate);
  const E = ledger(ops, transfers);
  // balances at the end of the day
  const B = {};
  accounts.forEach(a => { if (a.openEGP || a.openSAR) B[a.id] = { EGP: n(a.openEGP), SAR: n(a.openSAR) }; });
  E.forEach(e => { if ((e.date || "") > day) return; const b = B[e.acc] = B[e.acc] || { EGP: 0, SAR: 0 }; b[e.cur] = (b[e.cur] || 0) + e.amt; });
  const pos = { cash: { EGP: 0, SAR: 0 }, in: { EGP: 0, SAR: 0 }, out: { EGP: 0, SAR: 0 } };
  for (const id in B) {
    const k = kind[id]; if (!k) continue;
    for (const c of ["EGP", "SAR"]) {
      const v = B[id][c] || 0;
      if (MONEY.has(k)) pos.cash[c] += v;
      else if (!NOT_PERSON.has(k)) { if (v > 0) pos.in[c] += v; else pos.out[c] -= v; }
    }
  }
  for (const k in pos) { pos[k].EGP = r2(pos[k].EGP); pos[k].SAR = r2(pos[k].SAR); }
  // operations
  const real = ops.filter(o => o.type !== "shop");
  const created = real.filter(o => o.date === day);
  const closed = real.filter(o => o.status === "closed" && (o.closedDate || o.date) === day);
  const shopOps = ops.filter(o => o.type === "shop" && o.date === day);
  const sum = (L, f) => r2(L.reduce((s, o) => s + n(o.calc?.[f]), 0));
  const per = m => m && m < "2026-12" ? "2026-12" : m; // first period = system start .. 31 Dec 2026
  const month = per(day.slice(0, 7));
  const monthClosed = ops.filter(o => { const d = o.closedDate || o.date || ""; return o.status === "closed" && per(d.slice(0, 7)) === month && d <= day; });
  // money movements of the day
  const coll = { EGP: 0, SAR: 0 }, paid = { EGP: 0, SAR: 0 };
  let exp = 0; const D = { coll: [], paid: [], exp: [] };
  E.forEach(e => {
    if (e.date !== day) return;
    if (e.kind === "pay" && MONEY.has(kind[e.acc]) && !MONEY.has(kind[e.pair])) { if (e.amt > 0) { coll[e.cur] += e.amt; D.coll.push(e); } else if (kind[e.pair] !== "expense") { paid[e.cur] -= e.amt; D.paid.push(e); } }
    if (kind[e.acc] === "expense" && e.kind !== "cost" && !e.mclose && e.amt > 0) { exp += e.cur === "SAR" ? e.amt * rate : e.amt; D.exp.push(e); }
  });
  // staff profit closed today
  const sName = id => staff.find(s => s.id === id)?.name || "";
  const byStaff = {};
  closed.concat(shopOps).forEach(o => (o.shares || []).forEach(sh => { const nm = sName(sh.sid); if (nm) byStaff[nm] = r2((byStaff[nm] || 0) + n(sh.amount)); }));
  const cl = closings.find(c => c.id === day);
  return {
    day, rate,
    created: { n: created.length, sale: sum(created, "saleE"), net: sum(created, "net") },
    closed: { n: closed.length, sale: sum(closed, "saleE"), net: sum(closed, "net") },
    shop: { n: shopOps.length, net: sum(shopOps, "net") },
    month: { n: monthClosed.filter(o => o.type !== "shop").length, net: sum(monthClosed, "net"), shop: sum(monthClosed.filter(o => o.type === "shop"), "net") },
    coll: { EGP: r2(coll.EGP), SAR: r2(coll.SAR) }, paid: { EGP: r2(paid.EGP), SAR: r2(paid.SAR) }, exp: r2(exp),
    open: ops.filter(o => o.status !== "closed").length,
    pos, cashE: toE(pos.cash.EGP, pos.cash.SAR), inE: toE(pos.in.EGP, pos.in.SAR), outE: toE(pos.out.EGP, pos.out.SAR),
    closing: cl ? { diffE: n(cl.diffE), diffS: n(cl.diffS), by: cl.by || "" } : null,
    byStaff, deletes, edits,
    profit: r2(sum(closed, "net") + sum(shopOps, "net") - exp),
    det: { created: created.map(o => o.id), closed: closed.map(o => o.id), shop: shopOps.map(o => o.id), month: monthClosed.map(o => o.id), ...D }
  };
}

const two = o => `${fmtN(o.EGP)} ج${o.SAR ? ` + ${fmtN(o.SAR)} ر` : ""}`;
// short lines for a phone notification / WhatsApp message
export function summaryLines(s) {
  const L = [];
  L.push(`💰 ربح اليوم ${fmtN(s.profit)} ج (عمليات مقفولة ${fmtN(s.closed.net)}${s.shop.n ? ` + زيادة/عجز ${fmtN(s.shop.net)}` : ""}${s.exp ? ` − مصروفات ${fmtN(s.exp)}` : ""})`);
  L.push(`عمليات جديدة ${s.created.n} (بيع ${fmtN(s.created.sale)} ج) · اتقفل ${s.closed.n} بربح ${fmtN(s.closed.net)} ج`);
  L.push(`اتحصّل ${two(s.coll)} · اتدفع ${two(s.paid)} · مصروفات ${fmtN(s.exp)} ج`);
  if (s.shop.n) L.push(`${s.shop.net >= 0 ? "زيادة" : "عجز"} في الحسابات ${fmtN(Math.abs(s.shop.net))} ج`);
  L.push(`الخزن ${two(s.pos.cash)} · لينا ${fmtN(s.inE)} · علينا ${fmtN(s.outE)} ج`);
  L.push(s.closing ? (s.closing.diffE || s.closing.diffS ? `تقفيل الخزنة: فرق ${fmtN(s.closing.diffE)} ج${s.closing.diffS ? " و " + fmtN(s.closing.diffS) + " ر" : ""}` : "تقفيل الخزنة: مظبوط ✅") : "⚠️ متعملش تقفيل الخزنة النهارده");
  L.push(`ربح الشهر لحد اليوم ده ${fmtN(s.month.net)} ج${s.month.shop ? ` (منه زيادة/عجز ${fmtN(s.month.shop)})` : ""} · مفتوحة ${s.open}`);
  if (s.deletes) L.push(`🗑️ اتحذف ${s.deletes} حاجة النهارده — راجع سجل التعديلات`);
  return L;
}

// what goes into a backup
export const BACKUP_COLS = ["accounts", "ops", "transfers", "staff", "accMeta", "closings"];
export const CHUNK = 250000;
export function splitChunks(str) { const P = []; for (let i = 0; i < str.length; i += CHUNK) P.push(str.slice(i, i + CHUNK)); return P.length ? P : [""]; }
