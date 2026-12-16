// Runs every ~10 minutes on GitHub Actions.
//  1) ~24h before each flight, checks its live schedule (AeroDataBox) and alerts the owner if it changed.
//  2) Sends push notifications for due customer messages — only to the employee who owns the booking.
// Credentials come from GitHub OIDC -> Google Workload Identity (no stored key).
import { Firestore } from "@google-cloud/firestore";
import { GoogleAuth } from "google-auth-library";
import { msgText, confirmText, d24DueUtc } from "./messages.mjs";

const projectId = process.env.FIREBASE_PROJECT || "naseem-rihlat";
const APP_URL = process.env.APP_URL || "https://abdofawzy8999-svg.github.io/Alnaseem-travel-/rihlat/";
const db = new Firestore({ projectId });
const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform", "https://www.googleapis.com/auth/firebase.messaging"] });
const client = await auth.getClient();
const H = 3600e3, now = Date.now();
const ADMIN = (process.env.ADMIN_EMAIL || "abdofawzy8999@gmail.com").toLowerCase();
const teamNames = {};
try { (await db.collection("team").get()).docs.forEach(d => teamNames[d.id] = (d.data().name || "").trim()); } catch (_) {}
const nameOfEmail = em => teamNames[em] || em.split("@")[0];

const kindOf = t => t.kind || "flight";
function schedule(t) {
  const start = t.depUtc, end = t.arrUtc || (kindOf(t) === "flight" ? start + 3 * H : start + H);
  const third = kindOf(t) === "hotel" ? end - H : kindOf(t) === "embassy" ? end + H : end;
  // flights: first reminder at 10:00 Cairo time the day before departure
  const d1 = kindOf(t) === "flight" && t.depDate ? Math.min(d24DueUtc(t), start - 4 * H - 60e3) : start - 24 * H;
  return { d24: [d1, start - 4 * H], h4: [start - 4 * H, start], arr: [third, third + 30 * H] };
}
const LABEL = {
  flight: { d24: "تذكير برحلة بكرة", h4: "وقت الكاونتر", arr: "الوصول بالسلامة" },
  hotel: { d24: "تذكير الفندق قبلها بيوم", h4: "ميعاد دخول الفندق", arr: "الخروج من الفندق" },
  embassy: { d24: "تذكير ميعاد السفارة قبلها بيوم", h4: "ميعاد السفارة بعد 4 ساعات", arr: "متابعة بعد ميعاد السفارة" }
};
const what = t => kindOf(t) === "flight" ? `${t.from}←${t.to}` : kindOf(t) === "hotel" ? (t.place || "فندق") : (t.place || "سفارة");

/* ---------- push ---------- */
async function tokensFor(email) {
  const s = await db.collection("tokens").where("email", "==", email).get();
  return s.docs.map(d => d.id);
}
async function devicesFor(email) {
  const s = await db.collection("tokens").where("email", "==", email).get();
  return s.docs.map(d => { const x = d.data(); const ua = String(x.ua || ""); const kind = /iphone|ipad/i.test(ua) ? "iPhone" : /android/i.test(ua) ? "Android" : /windows/i.test(ua) ? "Windows PC" : /mac os/i.test(ua) ? "Mac" : "other";
    return `${kind} · registered ${x.updatedAt ? new Date(x.updatedAt).toISOString().slice(0, 16) : "?"} · ${ua.slice(0, 70)}`; });
}
async function push(email, title, body, tag) {
  const tokens = await tokensFor(email);
  let ok = 0;
  for (const token of tokens) {
    try {
      await client.request({
        url: `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, method: "POST",
        data: { message: { token, notification: { title, body },
          webpush: { headers: { Urgency: "high", TTL: String(4 * 3600) },
            notification: { icon: APP_URL + "icon-192.png", badge: APP_URL + "badge.png", tag, renotify: true, dir: "rtl", lang: "ar", requireInteraction: true },
            fcm_options: { link: APP_URL + "#queue" } } } }
      });
      ok++;
    } catch (e) {
      const st = e.response && e.response.status, msg = JSON.stringify((e.response && e.response.data) || e.message);
      console.log(`send failed (${st}): ${msg.slice(0, 160)}`);
      if (st === 404 || /UNREGISTERED|INVALID_ARGUMENT/.test(msg)) await db.collection("tokens").doc(token).delete().catch(() => {});
    }
  }
  console.log(`push to ${email}: ${ok}/${tokens.length} devices`);
  return { ok, total: tokens.length };
}
// If an employee's phone can't receive the alert, tell the admin so no customer message gets missed
async function pushOrEscalate(email, title, body, tag) {
  const r = await push(email, title, body, tag);
  if (r.ok === 0 && email !== ADMIN) {
    const why = r.total === 0 ? "مفعّلش الإشعارات على موبايله" : "الإشعارات مش بتوصل لموبايله";
    await push(ADMIN, `⚠️ ${nameOfEmail(email)}: ${title}`, `${body}\n— ${nameOfEmail(email)} ${why}، كلّمه يبعت الرسايل أو يفعّل الإشعارات من «الإعدادات».`, "naseem-escalate");
  }
  return r;
}

/* ---------- email (company Gmail + app password from GitHub secrets) ---------- */
const MAIL_USER = process.env.GMAIL_USER || "", MAIL_PASS = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
let mailer = null;
if (MAIL_USER && MAIL_PASS) {
  try { const nm = (await import("nodemailer")).default; mailer = nm.createTransport({ service: "gmail", auth: { user: MAIL_USER, pass: MAIL_PASS } }); }
  catch (e) { console.log("nodemailer not available: " + e.message); }
}
console.log(mailer ? "email: ON" : "email: OFF (GMAIL_USER / GMAIL_APP_PASSWORD not set)");
const escH = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
async function mail(to, subject, blocks) {
  if (!mailer || !to) return false;
  const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:15px;line-height:1.7">${blocks.map(b => `<div style="border:1px solid #dde3f0;border-radius:10px;padding:12px;margin:10px 0">${b.title ? `<b>${escH(b.title)}</b><br>` : ""}${b.text ? `<div style="white-space:pre-wrap;background:#f6f8fc;border-radius:8px;padding:10px;margin:6px 0">${escH(b.text)}</div>` : ""}${b.after ? `<div style="white-space:pre-wrap">${escH(b.after)}</div>` : ""}${b.link ? `<a href="${escH(b.link)}" style="display:inline-block;background:#25d366;color:#fff;padding:8px 14px;border-radius:8px;text-decoration:none;margin-top:6px">${escH(b.linkText || "فتح")}</a>` : ""}</div>`).join("")}<p><a href="${APP_URL}">افتح تطبيق رحلات النسيم</a></p></div>`;
  try { await mailer.sendMail({ from: `النسيم ترافل <${MAIL_USER}>`, to, subject, html, text: blocks.map(b => [b.title, b.text, b.after, b.link].filter(Boolean).join("\n")).join("\n\n———\n\n") }); console.log(`mail sent: ${subject}`); return true; }
  catch (e) { console.log("mail failed: " + e.message); return false; }
}


/* ---------- automatic WhatsApp sending (GREEN-API, linked by QR) ---------- */
const GREEN_URL = (process.env.GREEN_API_URL || "").replace(/\/+$/, ""), GREEN_ID = process.env.GREEN_ID || "", GREEN_TOKEN = process.env.GREEN_TOKEN || "";
const AUTO = !!(GREEN_URL && GREEN_ID && GREEN_TOKEN);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let sentThisRun = 0;
const MAX_PER_RUN = 40; // keep volume low and natural to protect the number
async function waSend(phone, text) {
  if (!AUTO || !/^\d{10,15}$/.test(String(phone || "")) || sentThisRun >= MAX_PER_RUN) return false;
  if (sentThisRun) await sleep(4000 + Math.random() * 6000); // human-like gap between messages
  try {
    const r = await fetch(`${GREEN_URL}/waInstance${GREEN_ID}/sendMessage/${GREEN_TOKEN}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: `${phone}@c.us`, message: text, linkPreview: false })
    });
    const body = await r.text();
    if (!r.ok || !/idMessage/.test(body)) { console.log(`whatsapp send failed (${r.status}): ${body.slice(0, 160)}`); return false; }
    sentThisRun++;
    console.log(`whatsapp sent to ${String(phone).slice(0, 5)}***`);
    return true;
  } catch (e) { console.log(`whatsapp send error: ${e.message}`); return false; }
}
console.log(AUTO ? "auto WhatsApp: ON" : "auto WhatsApp: OFF (no GREEN-API settings)");

/* ---------- flight check via AeroDataBox (RapidAPI) ---------- */
const ADB_KEY = process.env.AERODATABOX_KEY || "";
const toMin = hhmm => { const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || ""); return m ? +m[1] * 60 + +m[2] : NaN; };
const splitLocal = s => { const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(s || ""); return m ? { date: m[1], time: m[2] } : { date: "", time: "" }; };
async function adbFlight(number, date) {
  const r = await fetch(`https://aerodatabox.p.rapidapi.com/flights/number/${encodeURIComponent(number)}/${date}?withAircraftImage=false&withLocation=false&dateLocalRole=Departure`,
    { headers: { "X-RapidAPI-Key": ADB_KEY, "X-RapidAPI-Host": "aerodatabox.p.rapidapi.com" } });
  if (r.status === 204 || r.status === 404) return [];
  if (!r.ok) throw new Error(`AeroDataBox ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
async function checkFlight(t) {
  const number = String(t.flightNo || "").replace(/\s+/g, "").toUpperCase();
  const list = await adbFlight(number, t.depDate);
  const f = (list || []).find(x => x.departure && x.departure.airport && x.departure.airport.iata === t.from) || (list || [])[0];
  if (!f) return { at: now, source: "aerodatabox", found: false, status: "unknown", changed: false, resolved: false };
  const sched = splitLocal(f.departure.scheduledTime && f.departure.scheduledTime.local);
  const rev = splitLocal(f.departure.revisedTime && f.departure.revisedTime.local);
  const arrS = splitLocal(f.arrival && (f.arrival.revisedTime || f.arrival.scheduledTime) && (f.arrival.revisedTime || f.arrival.scheduledTime).local);
  const dep = rev.time ? rev : sched;
  const st = String(f.status || "").toLowerCase();
  const cancelled = /cancel/.test(st);
  const diff = dep.time ? Math.abs((dep.date === t.depDate ? 0 : 1440 * Math.sign(dep.date.localeCompare(t.depDate))) + toMin(dep.time) - toMin(t.depTime)) : 0;
  const changed = cancelled || (dep.date && dep.date !== t.depDate) || diff >= 20;
  return { at: now, source: "aerodatabox", found: true, status: cancelled ? "cancelled" : (rev.time && diff >= 20 ? "delayed" : changed ? "rescheduled" : "on_time"),
    depDate: dep.date, depTime: dep.time, arrDate: arrS.date, arrTime: arrS.time,
    note: cancelled ? "الرحلة ظاهرة ملغية على أنظمة الطيران" : changed ? `المعاد على أنظمة الطيران ${dep.date} ${dep.time}` : "المعاد زي ما هو", sources: [`https://www.flightradar24.com/data/flights/${number.toLowerCase()}`],
    changed: !!changed, resolved: false };
}

// manual diagnostics: list every registered device and send a test push from the server
if (process.env.TEST_PUSH) {
  const emails = process.env.TEST_PUSH === "all"
    ? [...new Set((await db.collection("tokens").get()).docs.map(d => String(d.data().email || "").toLowerCase()).filter(Boolean)), ...Object.keys(teamNames)]
    : process.env.TEST_PUSH.split(",").map(e => e.trim().toLowerCase());
  for (const em of [...new Set(emails)]) {
    const devs = await devicesFor(em);
    console.log(`DEVICES ${em}: ${devs.length}`); devs.forEach(d => console.log(`   - ${d}`));
    if (devs.length) await push(em, "تجربة إشعار من السيرفر ✓", "لو الإشعار ده وصلك، تذكيرات العملاء هتوصلك بنفس الطريقة.", "naseem-servertest");
  }
}

if (process.env.TEST_FLIGHT && ADB_KEY) {
  const [flightNo, from, depDate, depTime] = process.env.TEST_FLIGHT.split("|");
  console.log("TEST", JSON.stringify(await checkFlight({ flightNo, from, depDate, depTime })));
}

const snap = await db.collection("trips").where("depUtc", ">", now - 3 * 24 * H).get();

// 1) flight checks ~24h before departure (once per flight), then alert on changes
if (ADB_KEY) for (const d of snap.docs) {
  const t = d.data();
  if (kindOf(t) !== "flight" || !t.flightNo || t.check) continue;
  // checked once, ~an hour before the first reminder (10:00 Cairo the day before), so the reminder goes out with the right time
  const left = t.depUtc - now;
  if (now < schedule(t).d24[0] - 75 * 60e3 || left < 3 * H) continue;
  try { const check = await checkFlight(t); await d.ref.update({ check }); t.check = check; console.log(`check ${t.flightNo} ${t.depDate}: found=${check.found} ${check.status} changed=${check.changed}`); }
  catch (e) { console.log(`check failed ${t.flightNo}: ${e.message}`); }
}
else console.log("AERODATABOX_KEY not set: flight checks skipped");
const changesByOwner = {};
for (const d of (await db.collection("trips").where("depUtc", ">", now).get()).docs) {
  const t = d.data(), c = t.check;
  if (!c || !c.changed || c.resolved || c.alerted || t.depUtc < now) continue;
  (changesByOwner[t.createdBy] = changesByOwner[t.createdBy] || []).push({ t, check: c, ref: d.ref });
}
for (const [email, list] of Object.entries(changesByOwner)) {
  if (!email) continue;
  const body = list.map(({ t, check }) => `${t.name} · ${t.flightNo}: ${check.status === "cancelled" ? "اتلغت" : `المعاد الجديد ${check.depDate} ${check.depTime}`}`).join("\n");
  await pushOrEscalate(email, list.length === 1 ? `⚠️ تغيير في رحلة ${list[0].t.name}` : `⚠️ تغيير في ${list.length} رحلات`, body + "\nافتح التطبيق واعتمد المعاد الجديد", "naseem-change");
  await mail(email, list.length === 1 ? `⚠️ تغيير في رحلة ${list[0].t.name} (${list[0].t.flightNo})` : `⚠️ تغيير في ${list.length} رحلات`, list.map(({ t, check }) => ({
    title: `${t.name} · ${t.airline || ""} ${t.flightNo} · ${t.from} / ${t.to}`,
    after: `المسجل عندنا: ${t.depDate} الساعة ${t.depTime}\n${check.status === "cancelled" ? "على أنظمة الطيران: الرحلة ظاهرة ملغية" : `على أنظمة الطيران: ${check.depDate} الساعة ${check.depTime}${check.arrTime ? " · الهبوط " + check.arrTime : ""}`}\nالمصدر: AeroDataBox — اتأكد من موقع الشركة بالـ PNR ${t.pnr || t.ref || ""} قبل ما تعتمد.\nالتذكيرات واقفة لحد ما تعتمد المعاد الجديد من التطبيق.`,
    link: APP_URL, linkText: "افتح التطبيق واعتمد"
  })));
  for (const x of list) await x.ref.update({ "check.alerted": now });
}

// 2) due customer messages, grouped by the employee who owns them
const dueByOwner = {};
for (const d of snap.docs) {
  const t = d.data(); if (!t.depUtc) continue;
  if (t.check && t.check.changed && !t.check.resolved) continue; // hold reminders until the employee approves the new time
  const sc = schedule(t);
  for (const k of Object.keys(sc)) {
    const [from, until] = sc[k];
    if ((t.sent && t.sent[k]) || (t.notified && t.notified[k])) continue;
    if (now >= from - 5 * 60e3 && now <= until) (dueByOwner[t.createdBy || ""] = dueByOwner[t.createdBy || ""] || []).push({ ref: d.ref, t, k });
  }
}
// 2a) booking confirmations for new bookings saved in automatic mode (one message per booking group)
if (AUTO) {
  const fresh = await db.collection("trips").where("createdAt", ">", now - 48 * H).get();
  const groups = {};
  for (const d of fresh.docs) { const t = d.data(); if (!t.autoConfirm || t.confirmSent) continue; (groups[t.group || d.id] = groups[t.group || d.id] || []).push({ ref: d.ref, t }); }
  for (const list of Object.values(groups)) {
    list.sort((a, b) => a.t.depUtc - b.t.depUtc);
    const ok = await waSend(list[0].t.phone, confirmText(list.map(x => x.t)));
    if (ok) for (const x of list) await x.ref.update({ confirmSent: { at: Date.now(), by: "auto" } });
  }
}

// 2b) send due reminders automatically; anything that couldn't be sent goes to the employee as before
const autoDone = {};
if (AUTO) for (const [email, due] of Object.entries(dueByOwner)) {
  const left = [];
  for (const x of due) {
    if (await waSend(x.t.phone, msgText(x.t, x.k))) {
      await x.ref.update({ [`sent.${x.k}`]: { at: Date.now(), by: "auto" }, [`notified.${x.k}`]: now });
      (autoDone[email] = autoDone[email] || []).push(x);
    } else left.push(x);
  }
  dueByOwner[email] = left;
}
for (const [email, done] of Object.entries(autoDone)) {
  if (!email || !done.length) continue;
  const body = done.slice(0, 6).map(x => `${x.t.name} · ${LABEL[kindOf(x.t)][x.k]}`).join("\n") + (done.length > 6 ? `\n+${done.length - 6} كمان` : "");
  await push(email, done.length === 1 ? `✅ اتبعتت تلقائي لـ ${done[0].t.name}` : `✅ اتبعت ${done.length} رسايل تلقائي`, body, "naseem-auto");
}
for (const k of Object.keys(dueByOwner)) if (!dueByOwner[k].length) delete dueByOwner[k];

const all = Object.values(dueByOwner).flat();
console.log(`trips=${snap.size} due=${all.length} autoSent=${sentThisRun}`);
for (const [email, due] of Object.entries(dueByOwner)) {
  if (!email) continue;
  const title = due.length === 1 ? `رسالة واتساب لـ ${due[0].t.name}` : `${due.length} رسايل واتساب للعملاء لازم تتبعت`;
  const body = due.slice(0, 6).map(x => `${x.t.name} · ${LABEL[kindOf(x.t)][x.k]} (${what(x.t)})`).join("\n") + (due.length > 6 ? `\n+${due.length - 6} كمان` : "");
  await pushOrEscalate(email, title, body, "naseem-due");
  // email: each draft, then the customer's number on its own, then a ready WhatsApp link
  const localNo = p => /^20\d{10}$/.test(p || "") ? "0" + p.slice(2) : (p || "");
  await mail(email, title, due.map(x => ({
    title: `${x.t.name} · ${LABEL[kindOf(x.t)][x.k]} (${what(x.t)})`,
    text: msgText(x.t, x.k),
    after: x.t.phone ? `رقم العميل:\n${localNo(x.t.phone)}` : "رقم العميل مش متسجل",
    link: x.t.phone ? "https://wa.me/" + x.t.phone + "?text=" + encodeURIComponent(msgText(x.t, x.k)) : "", linkText: "ابعت على واتساب"
  })));
}
if (all.length) {
  const batch = db.batch();
  for (const x of all) batch.update(x.ref, { [`notified.${x.k}`]: now });
  await batch.commit();
}
