// Monthly report e-mail (GitHub Actions: hesabat-monthly.yml, days 1–5 of every month).
// The month is closed by the web app (doMonthClose → accMeta/close_<YYYY-MM>: salaries, commissions, fixed + petty
// expenses deducted, investors' profit, company share). This job reads that closing, adds the owner's and the
// investors' balances at the start / end of the month and the expense breakdown, and e-mails it with an Excel file.
// Sends once per month (marks close_<m>.emailedAt). Inputs: MONTH=YYYY-MM (default: last month), FORCE=1 to resend.
import { Firestore } from "@google-cloud/firestore";
import ExcelJS from "exceljs";
import nodemailer from "nodemailer";
import { ledger } from "../summary.mjs";

const projectId = process.env.FIREBASE_PROJECT || "naseem-rihlat";
const TO = (process.env.REPORT_TO || "abdofawzy8999@gmail.com").split(",").map(s => s.trim()).filter(Boolean);
const MAIL_USER = process.env.GMAIL_USER || "", MAIL_PASS = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
const FORCE = process.env.FORCE === "1" || process.env.FORCE === "true";
const db = new Firestore({ projectId });

const n = v => { const x = parseFloat(String(v ?? "").replace(/[,،\s]/g, "")); return isFinite(x) ? x : 0; };
const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
const f = x => r2(x || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const cairoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
const prev = m => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 2, 1)); return d.toISOString().slice(0, 7); };
const M = (process.env.MONTH || "").trim() || prev(cairoDay.slice(0, 7));
const FIRST = "2026-12", per = m => (m && m < FIRST ? FIRST : m);
const lastDay = m => { const [y, mo] = m.split("-").map(Number); return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, "0")}`; };
const monthAr = m => new Date(m + "-15T12:00:00Z").toLocaleDateString("ar-EG", { month: "long", year: "numeric", timeZone: "UTC" });

const closeRef = db.collection("accMeta").doc("close_" + M);
const closeSnap = await closeRef.get();
const C = closeSnap.exists ? closeSnap.data() : null;
if (!C || C.status !== "done") { console.log(`month ${M} is not closed yet (the app closes it when someone opens it) — nothing to send`); process.exit(0); }
if (C.emailedAt && !FORCE) { console.log(`report for ${M} already e-mailed at ${new Date(C.emailedAt).toISOString()}`); process.exit(0); }
if (!MAIL_USER || !MAIL_PASS) { console.log("GMAIL_USER / GMAIL_APP_PASSWORD secrets missing"); process.exit(1); }

const all = async c => (await db.collection(c).get()).docs.map(d => { const { _u, ...x } = d.data(); return { id: d.id, ...x }; }).filter(x => !x._del);
const [accounts, ops, transfers, metaDocs] = await Promise.all(["accounts", "ops", "transfers", "accMeta"].map(all));
const settings = metaDocs.find(d => d.id === "settings") || {}, rate = n(settings.sarRate);
const E = ledger(ops, transfers), byId = Object.fromEntries(accounts.map(a => [a.id, a]));
const start = `${M}-01`, end = lastDay(M);
// balance in EGP (SAR converted at the settings rate) up to a date; before = strictly earlier than the date
const bal = (id, upTo, strict) => {
  const a = byId[id]; let b = n(a?.openEGP) + n(a?.openSAR) * rate;
  for (const e of E) if (e.acc === id) { const d = e.date || ""; if (strict ? d < upTo : d <= upTo) b += e.cur === "SAR" ? e.amt * rate : e.amt; }
  return r2(b);
};
const startBal = id => (M === FIRST ? r2(n(byId[id]?.openEGP) + n(byId[id]?.openSAR) * rate) : bal(id, start, true));
const endBal = id => bal(id, end, false);
// owner = equity accounts; investors = investor accounts ("له" = minus the ledger balance)
const owners = accounts.filter(a => a.kind === "equity").map(a => ({ name: a.name, start: -startBal(a.id), end: -endBal(a.id) }));
const invAcc = accounts.filter(a => a.kind === "investor");
const investors = invAcc.map(a => { const c = (C.inv || []).find(x => x.name === a.name) || {}; return { name: a.name, start: -startBal(a.id), avg: n(c.avg), pay: n(c.pay), end: -endBal(a.id) }; });
const money = accounts.filter(a => ["cash", "bank", "custody"].includes(a.kind));
const cashStart = r2(money.reduce((s, a) => s + startBal(a.id), 0)), cashEnd = r2(money.reduce((s, a) => s + endBal(a.id), 0));
// petty / variable expenses of the month by expense account (month-close entries excluded: those are salaries + fixed)
const expMap = {};
for (const e of E) { const a = byId[e.acc]; if (a?.kind !== "expense" || e.mclose || e.kind === "cost" || per((e.date || "").slice(0, 7)) !== M) continue; expMap[a.name] = r2((expMap[a.name] || 0) + (e.cur === "SAR" ? e.amt * rate : e.amt)); }
const expenses = Object.entries(expMap).filter(([, v]) => v).map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
const rows = (C.rows || []), fixed = (C.fixed || []);
const totalExp = r2(n(C.fixT) + n(C.varExp));

/* ---------- Excel ---------- */
const wb = new ExcelJS.Workbook(); wb.creator = "حسابات النسيم";
const sheet = (name, head, data) => {
  const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  ws.addRow(head).font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.getRow(1).eachCell(c => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17398F" } }; });
  data.forEach(r => ws.addRow(r));
  ws.columns.forEach((c, i) => { c.width = i === 0 ? 34 : 18; c.numFmt = "#,##0.00"; });
  return ws;
};
sheet("الملخص", ["البند", "المبلغ (جنيه)"], [
  ["عدد العمليات المقفولة", n(C.ops)], ["إجمالي البيع", n(C.sale)], ["صافي ربح العمليات", n(C.opsNet)],
  ["الرواتب (شامل المدير)", -n(C.sal)], ["الكوميشن", -n(C.com)], [n(C.adj) > 0 ? "مكافآت" : "خصومات الموظفين", -n(C.adj)],
  ["المصروفات الثابتة", -n(C.fixT)], ["النثريات", -n(C.varExp)], ["صافي ربح الشهر", n(C.P)],
  ["أرباح المستثمرين", -n(C.invPaid)], ["نصيب الشركة", n(C.company)],
  [], ["الخزن والبنوك والعهد — أول الشهر", cashStart], ["الخزن والبنوك والعهد — آخر الشهر", cashEnd],
  ...owners.flatMap(o => [[`حساب ${o.name} — أول الشهر`, o.start], [`حساب ${o.name} — آخر الشهر`, o.end]])
]);
sheet("الرواتب والعمولات", ["الموظف", "ربحه", "النسبة %", "الكوميشن", "مكافأة/خصم", "الراتب", "المستحق"], rows.map(r => [r.name + (r.scheme === "owner" ? " (المدير)" : ""), n(r.done), n(r.pct), n(r.comm), n(r.adjT), n(r.salary), n(r.total)]));
sheet("المصروفات", ["البند", "النوع", "المبلغ"], [...fixed.map(x => [x.name, "ثابت", n(x.amount)]), ...expenses.map(x => [x.name, "نثريات", x.amount]), [], ["الإجمالي", "", totalExp]]);
sheet("المستثمرين", ["المستثمر", "رصيده أول الشهر", "متوسط رأس المال", "أرباح الشهر", "رصيده آخر الشهر"], investors.map(x => [x.name, x.start, x.avg, x.pay, x.end]));
const xlsx = Buffer.from(await wb.xlsx.writeBuffer());

/* ---------- e-mail ---------- */
const tr = (k, v, b) => `<tr${b ? ' style="font-weight:700;background:#f3f6ff"' : ""}><td style="padding:6px 10px;border-bottom:1px solid #e5e8f0">${esc(k)}</td><td style="padding:6px 10px;border-bottom:1px solid #e5e8f0;direction:ltr;text-align:left">${f(v)}</td></tr>`;
const table = (head, body) => `<table style="border-collapse:collapse;width:100%;max-width:640px;margin:8px 0 18px;font-size:14px"><tr>${head.map(h => `<th style="background:#17398f;color:#fff;padding:7px 10px;text-align:right">${esc(h)}</th>`).join("")}</tr>${body}</table>`;
const cells = L => `<tr>${L.map((v, i) => `<td style="padding:6px 10px;border-bottom:1px solid #e5e8f0;${i ? "direction:ltr;text-align:left" : ""}">${i ? f(v) : esc(v)}</td>`).join("")}</tr>`;
const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;color:#1b2333">
<h2 style="color:#17398f;margin:0 0 4px">تقرير شهر ${esc(monthAr(M))} — النسيم إبتاح ترافيل</h2>
<p style="color:#667;margin:0 0 14px">الشهر اتقفل ${C.auto ? "تلقائي" : ""} يوم ${new Date(C.at).toLocaleDateString("ar-EG", { timeZone: "Africa/Cairo" })} — المصروفات والرواتب اتخصمت من الأرباح. الملف المرفق فيه نفس التقرير Excel.</p>
<h3 style="color:#17398f">الملخص</h3>${table(["البند", "المبلغ"], [
  tr("عمليات مقفولة (عدد)", C.ops), tr("إجمالي البيع", C.sale), tr("صافي ربح العمليات", C.opsNet, 1),
  tr("− الرواتب (شامل المدير)", C.sal), tr("− الكوميشن", C.com), n(C.adj) ? tr(n(C.adj) > 0 ? "− مكافآت" : "+ خصومات الموظفين", Math.abs(n(C.adj))) : "",
  tr("− المصروفات الثابتة", C.fixT), tr("− النثريات", C.varExp), tr("صافي ربح الشهر", C.P, 1),
  tr("− أرباح المستثمرين", C.invPaid), tr("نصيب الشركة", C.company, 1)].join(""))}
<h3 style="color:#17398f">فلوسك</h3>${table(["البند", "المبلغ"], [
  ...owners.map(o => tr(`حساب ${o.name} أول الشهر`, o.start) + tr(`حساب ${o.name} آخر الشهر (بعد التقفيل)`, o.end, 1)),
  tr("الخزن والبنوك والعهد أول الشهر", cashStart), tr("الخزن والبنوك والعهد آخر الشهر", cashEnd)].join(""))}
<h3 style="color:#17398f">رواتب الموظفين والعمولات</h3>${table(["الموظف", "الراتب", "الكوميشن", "مكافأة/خصم", "المستحق"], rows.map(r => cells([r.name + (r.scheme === "owner" ? " (المدير)" : ""), r.salary, r.comm, r.adjT, r.total])).join(""))}
<h3 style="color:#17398f">المصروفات</h3>${table(["البند", "المبلغ"], [...fixed.map(x => tr(x.name + " (ثابت)", x.amount)), ...expenses.map(x => tr(x.name, x.amount)), tr("الإجمالي", totalExp, 1)].join(""))}
<h3 style="color:#17398f">المستثمرين</h3>${table(["المستثمر", "أول الشهر", "متوسط رأس المال", "أرباح الشهر", "آخر الشهر"], investors.map(x => cells([x.name, x.start, x.avg, x.pay, x.end])).join(""))}
<p style="color:#889;font-size:12px">اتبعت تلقائي من نظام حسابات النسيم.</p></div>`;

const mailer = nodemailer.createTransport({ service: "gmail", auth: { user: MAIL_USER, pass: MAIL_PASS } });
await mailer.sendMail({
  from: `"حسابات النسيم" <${MAIL_USER}>`, to: TO.join(","), subject: `تقرير شهر ${monthAr(M)} — الأرباح والرواتب والمصروفات والمستثمرين`, html,
  attachments: [{ filename: `تقرير-${M}.xlsx`, content: xlsx }]
});
await closeRef.set({ emailedAt: Date.now(), emailedTo: TO }, { merge: true });
console.log(`report ${M} sent to ${TO.join(", ")}`);
