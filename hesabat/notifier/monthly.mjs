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
// detailed petty-expense lines, operations of the month by type, money accounts, end-of-month position (for the PDF)
const expLines = E.filter(e => byId[e.acc]?.kind === "expense" && !e.mclose && e.kind !== "cost" && per((e.date || "").slice(0, 7)) === M)
  .map(e => ({ date: e.date || "", acc: byId[e.acc].name, from: byId[e.pair]?.name || "", note: e.note || "", amount: r2(e.cur === "SAR" ? e.amt * rate : e.amt) })).sort((a, b) => a.date.localeCompare(b.date));
const TYPES = { ticket: "تذاكر طيران", svisa: "تأشيرة سياحية السعودية", uaevisa: "تأشيرة الإمارات", umvisa: "تأشيرة عمرة", visa: "تأشيرات دول أخرى", hotel: "فنادق", train: "قطار الحرمين", umrah: "برامج عمرة", shop: "المحل", other: "خدمات أخرى" };
const opsM = ops.filter(o => o.status === "closed" && per((o.closedDate || o.date || "").slice(0, 7)) === M);
const byType = Object.entries(opsM.reduce((acc, o) => { const k = o.type || "other", t = acc[k] = acc[k] || { n: 0, sale: 0, cost: 0, net: 0 }; t.n++; t.sale += n(o.calc?.saleE); t.cost += n(o.calc?.costE); t.net += n(o.calc?.net); return acc; }, {}))
  .map(([k, t]) => ({ name: TYPES[k] || k, n: t.n, sale: r2(t.sale), cost: r2(t.cost), net: r2(t.net) })).sort((a, b) => b.net - a.net);
const moneyRows = money.map(a => ({ name: a.name, kind: { cash: "خزنة", bank: "بنك / محفظة", custody: "عهدة" }[a.kind], start: startBal(a.id), end: endBal(a.id) })).filter(x => x.start || x.end);
const posEnd = { recv: 0, pay: 0 };
for (const a of accounts) { if (["cash", "bank", "custody", "expense", "investor", "equity"].includes(a.kind)) continue; const b = endBal(a.id); if (b > 0) posEnd.recv += b; else posEnd.pay -= b; }
posEnd.recv = r2(posEnd.recv); posEnd.pay = r2(posEnd.pay);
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
<p style="color:#667;margin:0 0 14px">الشهر اتقفل ${C.auto ? "تلقائي" : ""} يوم ${new Date(C.at).toLocaleDateString("ar-EG", { timeZone: "Africa/Cairo" })} — المصروفات والرواتب اتخصمت من الأرباح. مرفق التقرير الشامل PDF + ملف Excel.</p>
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

/* ---------- PDF (full report) — rendered by the Chrome that is installed on the GitHub runner ---------- */
let pdf = null;
try {
  const fs = await import("node:fs"), path = await import("node:path");
  const root = path.resolve(process.cwd(), "../.."), font = w => { try { return fs.readFileSync(path.join(root, `assets/news/fonts/cairo-arabic-${w}-normal.woff2`)).toString("base64"); } catch (e) { return ""; } };
  const logo = (() => { try { return "data:image/png;base64," + fs.readFileSync(path.join(root, "hesabat/logo.png")).toString("base64"); } catch (e) { return ""; } })();
  const ff = [400, 700, 800].map(w => font(w) ? `@font-face{font-family:Cairo;font-weight:${w};src:url(data:font/woff2;base64,${font(w)}) format("woff2")}` : "").join("");
  const T = (head, body, foot) => `<table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${body}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ""}</table>`;
  const R = (L, bold) => `<tr${bold ? ' class="b"' : ""}>${L.map((v, i) => `<td${typeof v === "number" ? ' class="n"' : ""}>${typeof v === "number" ? f(v) : esc(v)}</td>`).join("")}</tr>`;
  const kpi = (t, v, c) => `<div class="k ${c || ""}"><span>${esc(t)}</span><b>${f(v)}</b><small>جنيه</small></div>`;
  const page = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>${ff}
  @page{size:A4;margin:14mm 12mm}*{box-sizing:border-box}body{font-family:Cairo,"DejaVu Sans",sans-serif;color:#1b2333;font-size:11.5px;margin:0}
  header{display:flex;align-items:center;gap:14px;border-bottom:3px solid #f39200;padding-bottom:8px;margin-bottom:12px}header img{height:46px}header h1{font-size:19px;color:#17398f;margin:0}header p{margin:2px 0 0;color:#667;font-size:11px}
  h2{font-size:14px;color:#17398f;margin:16px 0 6px;border-right:4px solid #f39200;padding-right:8px;break-after:avoid}
  .kp{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.k{border:1px solid #dfe4ef;border-radius:8px;padding:8px}.k span{display:block;color:#667;font-size:10.5px}.k b{font-size:16px;color:#17398f}.k small{color:#889;margin-right:4px}.k.g b{color:#0f8a4b}.k.r b{color:#c62828}
  table{width:100%;border-collapse:collapse;margin:4px 0 6px;break-inside:auto}tr{break-inside:avoid}th{background:#17398f;color:#fff;padding:5px 6px;text-align:right;font-weight:700;font-size:11px}
  td{padding:4px 6px;border-bottom:1px solid #e6e9f1}td.n{direction:ltr;text-align:left;font-variant-numeric:tabular-nums;white-space:nowrap}tr.b td{font-weight:800;background:#f3f6ff}tfoot td{font-weight:800;background:#fff4e0}
  .two{display:grid;grid-template-columns:1fr 1fr;gap:12px}.note{color:#778;font-size:10px}footer{margin-top:14px;color:#889;font-size:9.5px;text-align:center}</style></head><body>
  <header>${logo ? `<img src="${logo}">` : ""}<div><h1>التقرير الشهري الشامل — ${esc(monthAr(M))}</h1><p>النسيم إبتاح ترافيل · اتقفل ${new Date(C.at).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" })}${C.auto ? " (تلقائي)" : ""} · كل المبالغ بالجنيه المصري${rate ? ` (الريال محسوب بـ ${rate})` : ""}</p></div></header>
  <div class="kp">${kpi("إجمالي البيع", C.sale)}${kpi("صافي ربح العمليات", C.opsNet, "g")}${kpi("صافي ربح الشهر", C.P, n(C.P) < 0 ? "r" : "g")}${kpi("نصيب الشركة", C.company, n(C.company) < 0 ? "r" : "g")}</div>
  <h2>1) الأرباح والخصومات</h2>${T(["البند", "المبلغ"], [R(["عدد العمليات المقفولة", n(C.ops)]), R(["إجمالي البيع", n(C.sale)]), R(["إجمالي التكلفة", n(C.cost)]), R(["صافي ربح العمليات (بعد عمولات العمليات)", n(C.opsNet)], 1),
    R(["− الرواتب (شامل المدير)", n(C.sal)]), R(["− الكوميشن", n(C.com)]), n(C.adj) ? R([n(C.adj) > 0 ? "− مكافآت الموظفين" : "+ خصومات الموظفين", Math.abs(n(C.adj))]) : "", R(["− المصروفات الثابتة", n(C.fixT)]), R(["− المصروفات المتغيرة والنثريات", n(C.varExp)]),
    R(["صافي ربح الشهر", n(C.P)], 1), R(["− أرباح المستثمرين", n(C.invPaid)]), R(["نصيب الشركة", n(C.company)], 1)].join(""))}
  <h2>2) العمليات حسب النوع</h2>${T(["النوع", "العدد", "البيع", "التكلفة", "صافي الربح"], byType.map(x => R([x.name, x.n, x.sale, x.cost, x.net])).join(""), R(["الإجمالي", opsM.length, r2(byType.reduce((s, x) => s + x.sale, 0)), r2(byType.reduce((s, x) => s + x.cost, 0)), r2(byType.reduce((s, x) => s + x.net, 0))]))}
  <h2>3) رواتب الموظفين والعمولات</h2>${T(["الموظف", "ربح شغله", "النسبة", "الكوميشن", "مكافأة / خصم", "الراتب", "المستحق"], rows.map(r => R([r.name + (r.scheme === "owner" ? " (المدير)" : ""), n(r.done), (n(r.pct) || 0) + "%", n(r.comm), n(r.adjT), n(r.salary), n(r.total)])).join(""), R(["الإجمالي", r2(rows.reduce((s, r) => s + n(r.done), 0)), "", n(C.com), n(C.adj), n(C.sal), r2(rows.reduce((s, r) => s + n(r.total), 0))]))}
  <p class="note">المستحق = الراتب + الكوميشن ± المكافأة/الخصم، ونازل في حساب كل موظف "له". الكوميشن بالسالب = خصم خسارة.</p>
  <h2>4) المصروفات</h2><div class="two"><div>${T(["المصروف الثابت", "المبلغ"], fixed.map(x => R([x.name, n(x.amount)])).join("") || R(["—", 0]), R(["الإجمالي", n(C.fixT)]))}</div>
  <div>${T(["بند المصروف", "المبلغ"], expenses.map(x => R([x.name, x.amount])).join("") || R(["—", 0]), R(["الإجمالي", n(C.varExp)]))}</div></div>
  ${expLines.length ? T(["التاريخ", "البند", "اتدفع من", "البيان", "المبلغ"], expLines.map(x => R([x.date, x.acc, x.from, x.note, x.amount])).join("")) : ""}
  <h2>5) المستثمرين</h2>${T(["المستثمر", "رصيده أول الشهر", "متوسط رأس المال", "أرباح الشهر", "رصيده آخر الشهر"], investors.map(x => R([x.name, x.start, x.avg, x.pay, x.end])).join(""), R(["الإجمالي", r2(investors.reduce((s, x) => s + x.start, 0)), r2(investors.reduce((s, x) => s + x.avg, 0)), r2(investors.reduce((s, x) => s + x.pay, 0)), r2(investors.reduce((s, x) => s + x.end, 0))]))}
  <h2>6) فلوس المالك</h2>${T(["البند", "أول الشهر", "آخر الشهر"], owners.map(o => R([`حساب ${o.name}`, o.start, o.end])).join(""))}
  <p class="note">حساب المالك = راتب المدير + نصيب الشركة − مصاريفه الشخصية والمسحوبات.</p>
  <h2>7) الخزن والبنوك والعهد</h2>${T(["الحساب", "النوع", "أول الشهر", "آخر الشهر"], moneyRows.map(x => R([x.name, x.kind, x.start, x.end])).join(""), R(["الإجمالي", "", cashStart, cashEnd]))}
  <h2>8) المركز المالي آخر الشهر</h2>${T(["البند", "المبلغ"], [R(["الخزن والبنوك والعهد", cashEnd]), R(["فلوس لينا عند العملاء والشركات (عليهم)", posEnd.recv]), R(["فلوس علينا للموردين والموظفين (ليهم)", posEnd.pay]), R(["أرصدة المستثمرين", r2(investors.reduce((s, x) => s + x.end, 0))]), ...owners.map(o => R([`حساب ${o.name}`, o.end])), R(["الصافي (خزن + لينا − علينا − مستثمرين)", r2(cashEnd + posEnd.recv - posEnd.pay - investors.reduce((s, x) => s + x.end, 0))], 1)].join(""))}
  <footer>تقرير آلي من نظام حسابات النسيم — ${esc(cairoDay)}</footer></body></html>`;
  const pp = (await import("puppeteer-core")).default;
  const br = await pp.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-gpu"] });
  const pg = await br.newPage(); await pg.setContent(page, { waitUntil: "load" }); await pg.evaluate(() => document.fonts.ready);
  pdf = Buffer.from(await pg.pdf({ format: "A4", printBackground: true, margin: { top: "14mm", bottom: "14mm", left: "12mm", right: "12mm" }, displayHeaderFooter: true, headerTemplate: "<span></span>", footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#999"><span class="pageNumber"></span> / <span class="totalPages"></span></div>' }));
  await br.close();
  if (process.env.PDF_OUT) fs.writeFileSync(process.env.PDF_OUT, pdf);
  console.log("pdf", pdf.length, "bytes");
} catch (e) { console.log("PDF failed (the e-mail goes without it):", e.message); }

const mailer = nodemailer.createTransport({ service: "gmail", auth: { user: MAIL_USER, pass: MAIL_PASS } });
await mailer.sendMail({
  from: `"حسابات النسيم" <${MAIL_USER}>`, to: TO.join(","), subject: `تقرير شهر ${monthAr(M)} — الأرباح والرواتب والمصروفات والمستثمرين`, html,
  attachments: [...(pdf ? [{ filename: `التقرير-الشامل-${M}.pdf`, content: pdf, contentType: "application/pdf" }] : []), { filename: `تقرير-${M}.xlsx`, content: xlsx }]
});
await closeRef.set({ emailedAt: Date.now(), emailedTo: TO }, { merge: true });
console.log(`report ${M} sent to ${TO.join(", ")}`);
