// Runs every night on GitHub Actions (hesabat-daily.yml):
//  1) saves a full backup of the accounting data inside Firestore (accBackups), keeps the last 30 days
//  2) sends the owner a push notification with the day's summary (opens the app on #/daily)
// Credentials come from GitHub OIDC -> Google Workload Identity (no stored key), same as rihlat-notify.
import { Firestore } from "@google-cloud/firestore";
import { GoogleAuth } from "google-auth-library";
import { daySummary, summaryLines, BACKUP_COLS, splitChunks } from "../summary.mjs";

const projectId = process.env.FIREBASE_PROJECT || "naseem-rihlat";
const APP_URL = process.env.APP_URL || "https://abdofawzy8999-svg.github.io/Alnaseem-travel-/hesabat/";
const ONLY = (process.env.ONLY || "").trim(); // "backup" | "summary" | ""
const db = new Firestore({ projectId });
const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform", "https://www.googleapis.com/auth/firebase.messaging"] });
const client = await auth.getClient();
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
const all = async c => (await db.collection(c).get()).docs.map(d => { const { _u, ...x } = d.data(); return { id: d.id, ...x }; }).filter(x => !x._del); // _del = deleted (tombstone)

const data = {};
for (const c of BACKUP_COLS) data[c] = await all(c);
console.log("loaded", Object.fromEntries(BACKUP_COLS.map(c => [c, data[c].length])));

/* ---------- 1) backup ---------- */
if (ONLY !== "summary") {
  const id = day, json = JSON.stringify({ v: 1, at: Date.now(), by: "nightly", data });
  const parts = splitChunks(json);
  for (let i = 0; i < parts.length; i++) await db.collection("accBackups").doc(`${id}__${i}`).set({ part: i, data: parts[i] });
  await db.collection("accBackups").doc(id).set({ meta: true, at: Date.now(), by: "nightly", src: "auto", parts: parts.length, size: json.length, counts: Object.fromEntries(BACKUP_COLS.map(c => [c, data[c].length])) });
  console.log(`backup ${id}: ${parts.length} parts, ${json.length} chars`);
  // keep the last 30 backups
  const metas = (await db.collection("accBackups").where("meta", "==", true).get()).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.at - a.at);
  for (const m of metas.slice(30)) {
    for (let i = 0; i < (m.parts || 1); i++) await db.collection("accBackups").doc(`${m.id}__${i}`).delete().catch(() => { });
    await db.collection("accBackups").doc(m.id).delete().catch(() => { });
    console.log("pruned", m.id);
  }
}

/* ---------- 2) daily summary push ---------- */
if (ONLY !== "backup") {
  const settings = data.accMeta.find(d => d.id === "settings") || {};
  const start = new Date(new Date().toLocaleString("en-US", { timeZone: "Africa/Cairo" })); // not used for math, only logging
  const dayStart = Date.parse(day + "T00:00:00+02:00") - 3600e3; // safe lower bound (covers summer time)
  let deletes = 0, edits = 0;
  try {
    const logs = (await db.collection("accLog").where("at", ">=", dayStart).get()).docs.map(d => d.data())
      .filter(l => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(l.at)) === day);
    deletes = logs.filter(l => l.act === "delete").length; edits = logs.filter(l => l.act === "update").length;
  } catch (e) { console.log("log read failed", e.message); }
  const s = daySummary(day, { ...data, settings, deletes, edits });
  const lines = summaryLines(s);
  console.log(day, start.toISOString(), "\n" + lines.join("\n"));
  const to = [...new Set([String(process.env.ADMIN_EMAIL || "abdofawzy8999@gmail.com").toLowerCase(), ...(settings.summaryTo || []).map(x => String(x).toLowerCase())])].filter(Boolean);
  for (const email of to) {
    const tokens = (await db.collection("tokens").where("email", "==", email).get()).docs.map(d => d.id);
    let ok = 0;
    for (const token of tokens) {
      try {
        await client.request({
          url: `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, method: "POST",
          data: { message: { token, notification: { title: `ملخص اليوم ${day.slice(8)}/${day.slice(5, 7)} — حسابات النسيم`, body: lines.join("\n") },
            webpush: { headers: { Urgency: "normal" }, notification: { tag: "hesabat-daily-" + day, icon: APP_URL + "logo.png", dir: "rtl", lang: "ar" }, fcm_options: { link: APP_URL + "#/daily" } } } }
        });
        ok++;
      } catch (e) {
        const st = e?.response?.status, msg = JSON.stringify(e?.response?.data || e.message);
        console.log("push failed", st, msg.slice(0, 200));
        if (st === 404 || /UNREGISTERED/.test(msg)) await db.collection("tokens").doc(token).delete().catch(() => { });
      }
    }
    console.log(`summary push to ${email}: ${ok}/${tokens.length} devices`);
  }
}
