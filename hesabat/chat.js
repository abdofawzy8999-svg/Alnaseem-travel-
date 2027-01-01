// 💬 جروب الحسابات — team chat like a WhatsApp group + an AI accountant (shared by /hesabat and /rihlat)
// Firestore: teamChat (messages) · chatCtx/main (what the AI needs: account names, staff, receiving accounts, creditors —
// written by the accountant's browser; staff never read balances directly).
// The AI runs in the sender's browser. It turns work posted in the chat into cards; nothing is recorded in the books
// until مروان / عبدالرحمن (full access in the accounting system) open the card, review it in the normal form and save.
export const CHAT_COL = "teamChat", CTX_COL = "chatCtx";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = v => { const n = parseFloat(String(v ?? "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[,،\s]/g, "")); return isFinite(n) ? n : 0; };
const fmt = n => (Math.round((n || 0) * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const TYPES = { ticket: "تذكرة طيران", svisa: "تأشيرة سياحية السعودية", uaevisa: "تأشيرة الإمارات", umvisa: "تأشيرة عمرة", visa: "تأشيرة", hotel: "فندق", train: "قطار الحرمين", umrah: "عمرة", other: "خدمة" };
export const AI_NAME = "🤖 المحاسب";

/* ---------- storage adapters ---------- */
export function fireStore(F, db) {
  return {
    watch(cb, n = 80) {
      const q = F.query(F.collection(db, CHAT_COL), F.orderBy("at", "desc"), F.limit(n));
      return F.onSnapshot(q, { includeMetadataChanges: true }, s => cb(s.docs.map(d => ({ id: d.id, ...d.data(), _pending: d.metadata.hasPendingWrites })).reverse(), null, s.metadata), e => cb(null, e));
    },
    newId: () => F.doc(F.collection(db, CHAT_COL)).id,
    set: (id, d) => F.setDoc(F.doc(db, CHAT_COL, id), d),
    update: (id, d) => F.setDoc(F.doc(db, CHAT_COL, id), d, { merge: true }),
    get: async id => { const s = await F.getDoc(F.doc(db, CHAT_COL, id)); return s.exists() ? { id, ...s.data() } : null; },
    ctx: async () => { const s = await F.getDoc(F.doc(db, CTX_COL, "main")); return s.exists() ? s.data() : {}; },
    saveCtx: d => F.setDoc(F.doc(db, CTX_COL, "main"), d)
  };
}
export function memStore() {
  const M = new Map(), L = []; let ctx = {}, seq = 0;
  const fire = () => { const a = [...M.entries()].map(([id, d]) => ({ id, ...d })).sort((x, y) => x.at - y.at); L.forEach(cb => cb(a)); };
  const deep = (a, b) => { const o = { ...a }; for (const k in b) o[k] = b[k] && typeof b[k] === "object" && !Array.isArray(b[k]) && a?.[k] && typeof a[k] === "object" ? deep(a[k], b[k]) : b[k]; return o; };
  return {
    watch(cb) { L.push(cb); setTimeout(fire, 5); return () => L.splice(L.indexOf(cb), 1); },
    newId: () => "m" + (++seq) + Math.random().toString(36).slice(2, 6),
    set: async (id, d) => { M.set(id, JSON.parse(JSON.stringify(d))); fire(); },
    update: async (id, d) => { M.set(id, deep(M.get(id) || {}, JSON.parse(JSON.stringify(d)))); fire(); },
    get: async id => M.has(id) ? { id, ...M.get(id) } : null,
    ctx: async () => ctx, saveCtx: async d => { ctx = d; }
  };
}

/* ---------- transfer advice (deterministic, no AI) ----------
   recv: [{name, pr (1 = first), lim, fill (0..1), bank, accNo, iban, insta}] — money accounts that receive transfers
   cred: [{name, owed, bank, accNo, iban, insta}] — people we owe who need their money */
export function adviceSplit(amount, recv) {
  const A = (recv || []).filter(a => num(a.lim) > 0).map(a => ({ ...a, lim: num(a.lim), fill: num(a.fill), pr: num(a.pr) || 5 }));
  const out = new Map(); let left = Math.round(num(amount));
  if (!A.length || left <= 0) return { parts: [], left };
  const chunk = Math.max(1000, Math.ceil(left / 4 / 500) * 500);
  const score = a => a.fill + 0.12 * (a.pr - 1);
  let guard = 0;
  while (left > 0 && guard++ < 50) {
    const c = A.filter(a => a.lim * (1 - a.fill) >= 1).sort((x, y) => score(x) - score(y))[0];
    if (!c) break;
    const room = Math.floor(c.lim * (1 - c.fill));
    let g = Math.min(chunk, left, room);
    if (left - g > 0 && left - g < 500) g = Math.min(left, room); // don't leave a tiny remainder
    c.fill += g / c.lim; left -= g; out.set(c.name, (out.get(c.name) || 0) + g);
  }
  const parts = [...out.entries()].map(([name, amt]) => ({ ...A.find(a => a.name === name), amt })).sort((x, y) => y.amt - x.amt);
  return { parts, left };
}
const payLine = a => [a.bank && `🏦 ${a.bank}`, a.accNo && `رقم الحساب: ${a.accNo}`, a.iban && `IBAN: ${a.iban}`, a.insta && `إنستاباي: ${a.insta}`].filter(Boolean).join(" · ");
export function adviceText(amount, cur, ctx, purpose) {
  const cu = cur === "SAR" ? "ريال" : "ج";
  if (cur === "SAR") return `💡 التحويلات بالريال اسأل فيها المحاسب مباشرة — الاقتراح التلقائي بالجنيه بس.`;
  const { parts, left } = adviceSplit(amount, ctx.recv);
  const cred = (ctx.cred || []).filter(c => num(c.owed) >= 500).sort((a, b) => num(b.owed) - num(a.owed)).slice(0, 2);
  let t = `💡 اقتراح لتحويل ${fmt(amount)} ${cu}:`;
  if (parts.length) t += "\n" + parts.map((p, i) => `${i + 1}) ${fmt(p.amt)} ${cu} ← ${p.name}${payLine(p) ? "\n   " + payLine(p) : ""}`).join("\n");
  else t += "\n(لسه محدش حدد حسابات استقبال وليمت في الإعدادات — اسأل المحاسب)";
  if (left > 0 && parts.length) t += `\n⚠️ فاضل ${fmt(left)} ${cu} مفيش له مكان في الحسابات (كلها قربت من الليمت) — استنى رد المحاسب.`;
  if (cred.length && purpose !== "receive_only") t += `\n\nأو بدل كده سدّد مباشرة لحد محتاج فلوسه:\n` + cred.map(c => `• ${c.name} — ليه ${fmt(c.owed)} ج${payLine(c) ? "\n   " + payLine(c) : ""}`).join("\n");
  t += `\n\nبعد ما تحوّل ابعت صورة الإيصال هنا عشان تتسجل.`;
  return t;
}

/* ---------- AI ---------- */
function cardLine(m) {
  const c = m.card; if (!c) return "";
  const j = c.j || {};
  return `[card #${m.id} status=${c.status}${c.ref ? ` recorded_as=${c.ref}` : ""}] ${JSON.stringify(j).slice(0, 600)}`;
}
export function chatPrompt(ctx, history, batch, me, prevImg) {
  if (!Array.isArray(batch)) batch = [batch];
  const hist = history.slice(-25).map(m => m.card ? cardLine(m) : `[#${m.id}] ${m.by === "ai" ? AI_NAME : m.name}: ${String(m.text || "").slice(0, 400)}${m.img ? " (📷 صورة)" : ""}`).join("\n");
  return `You are "المحاسب" — the AI accountant inside the accounting group chat (like a WhatsApp group) of an Egyptian travel agency (النسيم - إبتاح ترافيل). Today is ${today()}.
Everyone in the agency is in this group. Staff post their work here: new bookings (flight tickets, visas, hotels, Umrah, Haramain train…), customer payments, transfers between accounts, supplier payments, expenses. Speak short, friendly Egyptian Arabic.
Think like an experienced, sharp Egyptian travel-agency accountant: read the WHOLE history, connect messages to each other, remember instructions people gave earlier in the chat, and never answer with something generic or wrong. Before answering, reason step by step inside "thinking" (English, short) — it is not shown.
HARD RULE — you have NO hands except "items": the ONLY way to create or fix anything is to return the item in THIS response (a fix = the complete corrected item + "replaces":"<old card id>"). The system then shows it as a new card. So:
- NEVER write "هظبطها / هعدلها / حالا / فوراً / عدلتها / سجلتها / اتبعتت" unless the matching item is in "items" of this same response. Never promise anything for later — do it now or ask exactly what you need.
- EDITING something already recorded (a card with status=approved and recorded_as=<number>, or an operation number from the open operations list): return the COMPLETE corrected item with "editOf":"<that number>" (e.g. "2026-0015" or "T-2026-0007"). The accountant approves it and the recorded entry is updated (not duplicated). Never create a new duplicate entry for a correction.
- When asked "فين؟" about something, point to the exact card (by its summary), or admit it was not created and create it now.
How the app works (explain it if someone is confused): to send a photo they press 📎, choose the photo and it is sent at once. Cards wait for مروان / عبدالرحمن to press «راجع واعتمد». The accountant can reject with a reason.
A RECEIPT / transfer screenshot (InstaPay, bank, wallet, Fawry, cash receipt): read amount, date, sender name and receiving account; match it to the operation it belongs to — first the pending cards in the history, then the open operations list below (same customer name or an amount that fits the remaining balance) — and return it as a payment: a transfer item from that customer to the receiving account (use our account name that matches the receiving bank/number), note = the operation number if you matched one. Say in reply which operation you linked it to, or ask if unsure.
If the history shows the sender already said he sent something (e.g. a receipt) but there is no image in the history, tell him it did not arrive and how to send it.
If the sender is the owner/accountant giving an instruction to staff or to you, acknowledge briefly and follow it from then on.
Your jobs for the NEW message (use the history for context):
1) Turn every financial entry into structured items. The accountant (مروان أو عبدالرحمن) must approve each item before it is recorded — say so briefly ("اتبعت للمراجعة").
   If the new message completes or corrects an entry from an earlier card in the history, return the COMPLETE merged item with "replaces":"<that card id>".
2) ASK, NEVER GUESS: if anything essential is missing or unclear (a number, a name that could be two accounts, which treasury, the currency, the rate, who paid), still return what you have with "unclear" listing it, AND in "reply" mention the person as @<name> and ask short numbered questions, e.g. «@احمد محتاج منك: 1) سعر البيع كام؟ 2) الكاش اتحط في أنهي خزنة؟». Ask the person who wrote the entry (or the staff member it belongs to). Ask only what is really needed, max 3 questions.
   When someone answers your questions, return the complete item with "replaces" = the card that was waiting, and say thanks briefly. Essential: for an operation — type, customer/passenger name, sale price, cost and the supplier (unless they say the cost is not known yet), and who paid what to which treasury/account if money was received; for a transfer/payment — amount, from, to.
3) If the sender asks where/to whom to send or deposit money («عايز احول 20 الف احولهم فين», «العميل هيحول 5000 على انهي حساب», «معايا كاش اوديه فين») → action "advice" with amount and cur. The system computes the split between our accounts and suggests creditors; you write nothing else.
4) If they ask you something (a question about how to write an entry, etc.) → action "reply". If the message is chit-chat, greetings, or not for you → action "none", reply "".
Never invent numbers or names. Numbers in western digits. Currencies: "EGP" (جنيه/ج) or "SAR" (ريال/ر).
Sender of the new message: ${me.name}${ctx.staffEmails?.[me.email] ? ` (staff member: ${ctx.staffEmails[me.email]})` : ""}. "employee" defaults to the sender when he is a staff member.
Staff members: ${(ctx.staff || []).join("، ") || "(none)"}. Approvers (accountant/owner): ${(ctx.approvers || ["عبدالرحمن", "مروان"]).join("، ")}.
Open operations (no|type|passenger|customer|sale EGP|paid EGP|remaining EGP):
${(ctx.openOps || []).join("\n") || "(none)"}
Existing accounts (name|kind) — when a person/company/treasury matches, use EXACTLY that name, otherwise write the new name as said:
${(ctx.accList || []).join("\n") || "(none)"}
Kinds: cash=treasury, bank=bank/wallet, custody=money held by an employee, customer, company, supplier, partner=commission earner, expense.
${ctx.glossary ? `GLOSSARY of this office's WhatsApp group (learned from the real group compared with how the accountant recorded each entry — follow it):\n${ctx.glossary}\n` : ""}${ctx.rules ? `Office rules learned from the accountant's corrections (follow strictly):\n${ctx.rules}\n` : ""}${(ctx.examples || []).length ? `WORKED EXAMPLES — real group messages and the item the accountant recorded for each (copy this style and these exact account names):\n${ctx.examples.map(e => `MESSAGE:\n${e.msg}\nITEM: ${JSON.stringify(e.item)}`).join("\n---\n")}\n` : ""}
Return ONLY JSON:
{"thinking":"...","rule":"","action":"none|reply|ask|entry|advice","reply":"<Arabic message to post in the group, '' for none/advice>","amount":0,"cur":"EGP","items":[ ... ]}
Each item is one of:
{"kind":"op","type":"ticket|visa|umvisa|svisa|hotel|train|umrah|other","date":"YYYY-MM-DD","customer":{"name":"","phone":""},
 "details":{"pax":"","mobile":"","pnr":"","route":"","airline":"","travelDate":"","visaType":"","passport":"","hotel":"","city":"","checkIn":"","checkOut":"","program":"","trainTime":"","seatClass":"","desc":""},
 "saleRate":0,"buyRate":0,
 "sales":[{"account":"<who pays us, default the customer>","cur":"EGP|SAR","amount":0,"note":""}],
 "costs":[{"account":"<supplier>","cur":"EGP|SAR","amount":0,"note":""}],
 "comms":[{"account":"","mode":"profit|sale|fixed","value":0,"cur":"EGP"}],
 "pays":[{"from":"<account money leaves>","to":"<account money goes to>","cur":"EGP|SAR","amount":0}],
 "closed":false,"employee":"","splits":[],"note":"","unclear":"<Arabic: what is missing or guessed, '' if none>","replaces":"","editOf":""}
or {"kind":"transfer","date":"YYYY-MM-DD","from":"","to":"","amount":0,"cur":"EGP|SAR","toCur":"","toAmount":0,"xRate":0,"note":"","unclear":"","replaces":"","editOf":""}
Currency conversion: "3000 من صلاح لحازم ب14.40" = 3000 leaves صلاح in the currency of his money (SAR when it is riyals — a Saudi bank receipt like الراجحي/مدى/الأهلي = SAR) and reaches حازم converted at 14.40 → toCur "EGP", toAmount 43200, xRate 14.4. Unless they say otherwise, a rate like 13–16 means SAR→EGP and the receiver is credited in EGP. Never put the same account in from and to.
"rule": when the owner/accountant CORRECTS your understanding, also return "rule":"<one short Arabic standing rule to remember, e.g. «حازم = حازم بتاع لتس جو، الحساب بالجنيه المصري»>" plus the corrected item with "replaces".
Rules: "بعنا/سعر البيع/بـ" = sales; "اشترينا/التكلفة/من المورد" = costs; a customer paying = pays from the customer to the named treasury/account; a staff member who says "معايا/استلمت كاش" received it into his custody account if one exists. A receipt image = a payment/transfer: read the amount, sender and receiver.

History (oldest first):
${hist || "(empty)"}

${prevImg ? `(The FIRST attached image is an earlier photo from the history [#${prevImg.id}] — use it only for context/corrections; it was already handled if a card exists for it.)\n` : ""}NEW message(s) from ${me.name} — treat them together as ONE request (later lines complete or correct earlier ones):
${batch.map(m => `[#${m.id}]${m.img ? " (📷 attached image)" : ""} ${m.text || "(no text — read the attached image)"}`).join("\n")}`;
}
export function cardSummary(j) {
  if (!j) return "";
  if (j.editOf) return `✏️ <b>تعديل على ${esc(j.editOf)}</b><br>` + cardSummary({ ...j, editOf: "" });
  if (j.kind === "transfer") return `💸 تحويل ${fmt(num(j.amount))} ${j.cur === "SAR" ? "ريال" : "ج"}${j.toCur && j.toCur !== j.cur && num(j.toAmount) ? ` ← ${fmt(num(j.toAmount))} ${j.toCur === "SAR" ? "ريال" : "ج"} (بسعر ${num(j.xRate)})` : ""}: من <b>${esc(j.from || "؟")}</b> إلى <b>${esc(j.to || "؟")}</b>${j.note ? ` — ${esc(j.note)}` : ""}`;
  const sum = (L, c) => (L || []).filter(l => (l.cur || "EGP") === c).reduce((a, l) => a + num(l.amount), 0);
  const money = L => ["EGP", "SAR"].map(c => sum(L, c) ? `${fmt(sum(L, c))} ${c === "SAR" ? "ر" : "ج"}` : "").filter(Boolean).join(" + ") || "—";
  const pay = (j.pays || []).reduce((a, p) => a + num(p.amount), 0);
  const d = j.details || {};
  const extra = [d.route, d.airline, d.pnr && "PNR " + d.pnr, d.travelDate, d.hotel, d.program].filter(Boolean).join(" · ");
  const sup = (j.costs || []).map(l => l.account).filter(Boolean).join("، ");
  return `🧾 ${TYPES[j.type] || "عملية"} — <b>${esc(j.customer?.name || d.pax || "؟")}</b>${extra ? `<br><small>${esc(extra)}</small>` : ""}<br>بيع ${money(j.sales)} · تكلفة ${money(j.costs)}${sup ? ` (${esc(sup)})` : ""}${pay ? ` · مدفوع ${fmt(pay)}` : ""}${j.employee ? ` · ${esc(j.employee)}` : ""}`;
}

/* ---------- Claude through our Cloudflare Worker (the API key never reaches the browser); Gemini is the fallback ---------- */
export function withClaude(url, getTokens, fallback, model = "haiku") {
  if (!url) return fallback;
  return async (parts, opt) => {
    let cerr = "";
    try {
      const tk = await getTokens(); const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 60000);
      const r = await fetch(url, { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", authorization: "Bearer " + tk.id, ...(tk.ac ? { "x-firebase-appcheck": tk.ac } : {}) }, body: JSON.stringify({ parts, model }) });
      clearTimeout(tm); const j = await r.json().catch(() => ({}));
      if (r.ok && j.text) return j.text;
      cerr = "Claude " + r.status + (j.error ? " " + j.error : ""); console.warn(cerr);
    } catch (e) { cerr = "Claude " + (e.name === "AbortError" ? "timeout" : e.message); console.warn("claude", e); }
    try { return await fallback(parts, opt); } catch (e) { throw new Error(cerr + " | Gemini " + ((e && e.message) || e)); }
  };
}

/* ---------- styles ---------- */
const CSS = `
.tc{color:#111b21;color-scheme:light;display:flex;flex-direction:column;height:calc(100dvh - var(--tc-top,140px));min-height:420px;max-width:100%;min-width:0;background:#efeae2;border-radius:12px;overflow:hidden;border:1px solid #ddd}
.tc-hd{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#075e54;color:#fff;font-weight:700}
.tc-hd small{font-weight:400;opacity:.85}.tc-hd .sp{flex:1}
.tc-hd button{background:rgba(255,255,255,.15);color:#fff;border:0;border-radius:8px;padding:4px 10px;cursor:pointer;font:inherit;font-size:13px}
.tc-list{flex:1;min-height:0;min-width:0;overflow-x:hidden;overflow-y:auto;padding:10px 10px 4px;display:flex;flex-direction:column;gap:6px}
.tc-m{max-width:min(82%,560px);padding:6px 9px 4px;border-radius:9px;background:#fff;box-shadow:0 1px .5px rgba(0,0,0,.13);align-self:flex-end;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;min-width:0;font-size:14.5px;line-height:1.55}
.tc-m.me{background:#d9fdd3;align-self:flex-start}
.tc-m.ai{background:#eef4ff;border:1px solid #c9d8fb}
.tc-m .nm{font-size:12.5px;font-weight:700;color:#1f7a5a;margin-bottom:1px}
.tc-m.ai .nm{color:#2453c7}
.tc-m .tm{font-size:11px;color:#667;text-align:left;margin-top:2px}
.tc-m img{width:auto;height:auto;max-width:100%;max-height:300px;border-radius:7px;display:block;margin:3px 0;cursor:zoom-in}
.tc-card{white-space:normal;border-right:4px solid #f39200;background:#fffaf2}
.tc-card.approved{border-color:#0f8a4b;background:#f0fbf4}.tc-card.rejected,.tc-card.replaced{border-color:#aaa;background:#f6f6f6;opacity:.75}
.tc-card .st{font-size:12px;font-weight:700;margin-top:4px}
.tc-card .uc{font-size:12.5px;color:#a35d00;margin-top:3px}
.tc-card .bt{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
.tc-card .bt button,.tc-cp{border:0;border-radius:7px;padding:4px 10px;font:inherit;font-size:13px;cursor:pointer;background:#17398f;color:#fff}
.tc-card .bt .no{background:#fde8e8;color:#c62828}
.tc-cp{background:#e8eefc;color:#17398f;padding:2px 8px;font-size:12px;margin-top:4px}
.tc a{color:#2453c7}
.tc-day{align-self:center;background:#e1f2fb;color:#445;font-size:12px;padding:2px 10px;border-radius:8px;margin:4px 0}
.tc-wait{align-self:flex-end;font-size:12.5px;color:#556;background:#fff8;padding:3px 9px;border-radius:8px}
.tc-in{display:flex;gap:6px;align-items:flex-end;padding:8px;background:#f0f2f5;min-width:0}
.tc-in textarea{flex:1;min-width:0;resize:none;border:0;border-radius:20px;padding:9px 14px;font:inherit;font-size:15px;max-height:140px;min-height:42px;outline:none;background:#fff;width:auto}
.tc-in button{border:0;border-radius:50%;width:42px;height:42px;flex:none;cursor:pointer;font-size:19px;background:#00a884;color:#fff;padding:0}
.tc-in .at{background:#fff;color:#556}
.tc-prev[hidden],.tc [hidden]{display:none!important}
.tc-prev{padding:6px 10px;background:#f0f2f5;font-size:13px;display:flex;gap:8px;align-items:center}
.tc-prev img{height:54px;border-radius:6px}
.tc-empty{margin:auto;color:#667;font-size:14px;text-align:center;padding:20px}
`;
function injectCss() { if (document.getElementById("tc-css")) return; const s = document.createElement("style"); s.id = "tc-css"; s.textContent = CSS; document.head.appendChild(s); }

export async function compressImg(file, max = 1100, q = .72) {
  const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
  if (!/^data:image\//.test(url)) throw new Error("ابعت صورة بس (مش PDF) في الشات");
  const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
  // long screenshots (tickets, receipts) keep their width so the text stays readable
  const k = Math.min(1, max / im.width, (max * 2.2) / im.height), c = document.createElement("canvas");
  c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
  let out = c.toDataURL("image/jpeg", q);
  for (const qq of [.6, .5, .4]) { if (out.length < 700000) break; out = c.toDataURL("image/jpeg", qq); } // stay well under Firestore's 1 MB document limit
  return out;
}

/* ---------- the chat ----------
   o = { store, ai(parts)->json text, me:{email,name}, canApprove, onApprove(msg), onReject?, approveHint, toast, onUnread(n) } */
export function mountChat(root, o) {
  injectCss();
  const S = { msgs: [], img: null, busy: new Set(), ctx: null, ctxAt: 0 };
  const toast = o.toast || (m => alert(m));
  root.innerHTML = `<div class="tc"><div class="tc-hd">💬 جروب الحسابات <small>— الكل + ${AI_NAME}</small><span class="sp"></span>${o.headerBtn || ""}</div>
   <div class="tc-list" id="tcL"><div class="tc-empty">بنحمّل…</div></div>
   <div class="tc-prev" id="tcP" hidden></div>
   <div class="tc-in"><button class="at" id="tcA" title="صورة إيصال / تذكرة">📎</button><input type="file" id="tcF" accept="image/*" hidden>
   <textarea id="tcT" rows="1" placeholder="اكتب العملية أو التحويل… أو ابعت صورة الإيصال"></textarea>
   <button id="tcS" title="إرسال">➤</button></div></div>`;
  const L = root.querySelector("#tcL"), T = root.querySelector("#tcT"), P = root.querySelector("#tcP"), Fi = root.querySelector("#tcF");
  const hb = root.querySelector("[data-tc-head]"); if (hb && o.onHeader) hb.onclick = o.onHeader;
  T.addEventListener("input", () => { T.style.height = "auto"; T.style.height = Math.min(140, T.scrollHeight) + "px"; });
  T.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && innerWidth > 700) { e.preventDefault(); send(); } });
  root.querySelector("#tcA").onclick = () => Fi.click();
  Fi.onchange = async () => {
    const f = Fi.files[0]; Fi.value = ""; if (!f) return;
    P.hidden = false; P.innerHTML = `<span>⏳ بنجهز الصورة…</span>`;
    try {
      S.img = await compressImg(f);
      P.innerHTML = `<img src="${S.img}"><span style="flex:1">📷 اكتب تعليق لو حابب ودوس ➤ إرسال</span><button class="tc-cp" id="tcX">✕ إلغاء</button>`;
      P.querySelector("#tcX").onclick = () => { S.img = null; P.hidden = true; P.innerHTML = ""; };
      T.focus();
    } catch (e) { S.img = null; P.hidden = true; P.innerHTML = ""; toast(e.message || "الصورة مش راضية تتقري"); }
  };
  root.querySelector("#tcS").onclick = send;

  async function getCtx(force) { if (force || !S.ctx || Date.now() - S.ctxAt > 120000) { try { S.ctx = await o.store.ctx() || {}; } catch (e) { S.ctx = S.ctx || {}; } S.ctxAt = Date.now(); } return S.ctx; }
  async function send() {
    const text = T.value.trim(); if (!text && !S.img) return;
    const id = o.store.newId(), d = { at: Date.now(), by: o.me.email, name: o.me.name, text, ai: "wait" };
    if (S.img) d.img = S.img;
    T.value = ""; T.style.height = "auto"; S.img = null; P.hidden = true;
    // don't wait for the server to confirm (on a weak connection that can take minutes) — the AI starts right away
    trySend(id, d);
    runAI({ id, ...d });
  }
  // a message the server refused stays on screen in red with the reason and a resend button (instead of vanishing)
  S.failed = new Map();
  function trySend(id, d) {
    S.failed.delete(id);
    o.store.set(id, d).then(() => { if (S.failed.delete(id)) draw(); }).catch(e => {
      S.failed.set(id, { d, err: (e && (e.code || e.message)) || String(e) }); draw();
      toast("الرسالة ما اتبعتتش: " + ((e && (e.code || e.message)) || e));
    });
  }
  async function post(d) { const id = o.store.newId(); await o.store.set(id, { at: Date.now(), by: "ai", via: o.me.email, name: AI_NAME, ...d }); return id; }
  // messages sent close together are read together, one request at a time, so the AI always sees its own previous answers
  const Q = []; let qT = null, chain = Promise.resolve();
  function runAI(m) { if (S.busy.has(m.id) || Q.some(x => x.id === m.id)) return; Q.push(m); S.busy.add(m.id); draw(); clearTimeout(qT); qT = setTimeout(flush, 2500); }
  function flush() { const list = Q.splice(0); if (!list.length) return; chain = chain.then(() => runBatch(list)).catch(() => { }); }
  async function runBatch(list) {
    const last = list[list.length - 1], who = { email: last.by, name: last.name };
    try {
      const ctx = await getCtx();
      const history = S.msgs.filter(x => x.at < list[0].at);
      const prevImg = [...history].reverse().slice(0, 12).find(x => x.img && x.by !== "ai" && Date.now() - x.at < 30 * 60000 && !list.some(l => l.img));
      const parts = [{ text: chatPrompt(ctx, history, list, who, prevImg) }];
      if (prevImg) parts.push({ inlineData: { mimeType: "image/jpeg", data: prevImg.img.split(",")[1] } });
      list.filter(m => m.img).slice(0, 4).forEach(m => parts.push({ inlineData: { mimeType: "image/jpeg", data: m.img.split(",")[1] } }));
      const parse = t => {
        t = String(t).replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim();
        try { return JSON.parse(t); } catch (e) { }
        const a = t.indexOf("{"), b = t.lastIndexOf("}");
        if (a >= 0 && b > a) { const u = t.slice(a, b + 1); try { return JSON.parse(u); } catch (e) { try { return JSON.parse(u.replace(/[\u0000-\u001f]+/g, " ")); } catch (e2) { } } }
        throw new Error("bad JSON");
      };
      const ask = async ps => {
        try { return parse(await o.ai(ps, { smart: true })); }
        catch (e) { // one more try, asking for short valid JSON
          const p2 = [{ ...ps[0], text: ps[0].text + "\n\nIMPORTANT: your last answer was not valid JSON. Return ONE valid JSON object only, keep \"thinking\" under 30 words, no line breaks inside strings." }, ...ps.slice(1)];
          return parse(await o.ai(p2, { smart: true }));
        }
      };
      const pick = j => Array.isArray(j.items) ? j.items.filter(x => x && (x.kind === "op" || x.kind === "transfer")) : [];
      const claims = t => /هظبط|هعدل|هسجل|ظبطت|عدلت|سجلت|اتسجل|اتبعت|اتعدل|حالا|حالاً|فورا|فوراً|عدّلت|مظبطها|خليتها/.test(String(t || ""));
      let j = await ask(parts), items = pick(j);
      if (!items.length && claims(j.reply) && j.action !== "advice") {
        // the model promised an action without doing it — make it either return the item or be honest
        parts[0].text += `\n\nYOUR PREVIOUS ANSWER WAS INVALID: you wrote «${String(j.reply).slice(0, 200)}» but returned no items. Now either return the complete (corrected) item(s) with "replaces" where it fixes an old card, or if you truly lack information, ask for exactly what is missing — without claiming you did anything.`;
        try { j = await ask(parts); items = pick(j); } catch (e) { }
        if (!items.length && claims(j.reply)) j.reply = "مقدرتش أعمل الكارت المعدّل من الكلام ده 🙏 اكتبها في رسالة واحدة كاملة: من مين، لمين، المبلغ والعملة، والسعر لو فيه تحويل عملة.";
      }
      if (j.rule && String(j.rule).trim() && o.onRule && o.canApprove && who.email === o.me.email) { try { await o.onRule(String(j.rule).trim(), who); if (S.ctx) S.ctx.rules = ((S.ctx.rules || "") + "\n" + String(j.rule).trim()).trim(); } catch (e) { } }
      if (j.action === "advice" && num(j.amount) > 0) await post({ text: adviceText(num(j.amount), j.cur, await getCtx(true)), replyTo: last.id, advice: { amount: num(j.amount), cur: j.cur || "EGP" } });
      else if (j.reply && String(j.reply).trim()) await post({ text: String(j.reply).trim(), replyTo: last.id });
      const img = (list.find(m => m.img) || prevImg || {}).img || null;
      for (const it of items) {
        const rep = String(it.replaces || "").replace(/^#/, ""); delete it.replaces;
        if (rep && S.msgs.some(x => x.id === rep && x.card && x.card.status === "pending")) await o.store.update(rep, { card: { status: "replaced" } }).catch(() => { });
        await post({ replyTo: last.id, card: { status: "pending", j: it, from: last.by, fromName: last.name }, img });
      }
      for (const m of list) await o.store.update(m.id, { ai: "done" });
    } catch (e) {
      const why = String((e && (e.code || e.message)) || e).slice(0, 160);
      for (const m of list) await o.store.update(m.id, { ai: "err", aiErr: why }).catch(() => { });
      console.warn("chat ai", e);
    } finally { list.forEach(m => S.busy.delete(m.id)); draw(); }
  }
  // the accountant's browser picks up messages whose sender closed the app before the AI answered
  async function sweep() {
    if (!o.canApprove) return;
    const stale = S.msgs.filter(m => m.by !== "ai" && (m.ai === "wait" && Date.now() - m.at > 90000 && Date.now() - m.at < 864e5) && !S.busy.has(m.id));
    for (const m of stale.slice(0, 3)) { try { await o.store.update(m.id, { ai: "run", aiBy: o.me.email }); await runAI(m); } catch (e) { } }
  }
  // ⏰ follow-up: a card with open questions and no answer from that person after 2 hours → remind him once (again after 24h)
  let remindAt = 0;
  async function remind() {
    if (Date.now() - remindAt < 25000) return; remindAt = Date.now();
    const H2 = 2 * 3600e3, D = 864e5;
    for (const m of S.msgs) {
      const c = m.card; if (!c || c.status !== "pending" || !c.j?.unclear) continue;
      if (!(o.canApprove || c.from === o.me.email)) continue;
      const last = c.reminded || m.at, wait = c.reminded ? D : H2;
      if (Date.now() - last < wait || Date.now() - m.at > 3 * D) continue;
      if (S.msgs.some(x => x.at > m.at && x.by === c.from)) continue; // he already wrote something after the card
      try {
        await o.store.update(m.id, { card: { reminded: Date.now() } });
        await post({ replyTo: m.id, text: `⏰ @${c.fromName || ""} لسه مستني منك علشان أكمّل العملية دي:\n${c.j.unclear}\n(${cardSummary(c.j).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140)})` });
      } catch (e) { }
      break; // one reminder per minute at most
    }
  }
  const tm = t => new Date(t).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit" });
  const dy = t => new Date(t).toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long" });
  function bubble(m) {
    const mine = m.by === o.me.email, ai = m.by === "ai";
    if (m.card) {
      const c = m.card, st = { pending: "⏳ مستني اعتماد مروان / عبدالرحمن", approved: `✅ اتسجلت${c.ref ? " " + esc(c.ref) : ""}${c.byName ? " — اعتمدها " + esc(c.byName) : ""}`, rejected: `❌ اترفضت${c.reason ? ": " + esc(c.reason) : ""}${c.byName ? " — " + esc(c.byName) : ""}`, replaced: "↩️ اتعدلت (شوف الكارت الأحدث)" }[c.status] || "";
      return `<div class="tc-m ai tc-card ${c.status}" data-id="${m.id}"><div class="nm">${AI_NAME} · عملية من ${esc(c.fromName || "")}</div>
       <div>${cardSummary(c.j)}</div>${c.j?.unclear && c.status === "pending" ? `<div class="uc">⚠️ ${esc(c.j.unclear)}</div>` : ""}
       ${m.img ? `<img src="${m.img}" alt="">` : ""}<div class="st">${st}</div>
       ${c.status === "pending" && o.canApprove ? `<div class="bt"><button data-ok="${m.id}">${c.j?.editOf ? "✏️ راجع واعتمد التعديل" : "✅ راجع واعتمد"}</button><button class="no" data-no="${m.id}">❌ رفض</button></div>` : ""}
       ${c.status === "pending" && !o.canApprove && o.approveHint ? `<div class="uc">${o.approveHint}</div>` : ""}
       <div class="tm">${tm(m.at)}</div></div>`;
    }
    const wait = !ai && (m.ai === "wait" || m.ai === "run") && (S.busy.has(m.id) || Date.now() - m.at < 120000);
    const tagged = ai && o.me.name && String(m.text || "").includes("@" + o.me.name);
    return `<div class="tc-m ${mine ? "me" : ""} ${ai ? "ai" : ""}" data-id="${m.id}"${tagged ? ' style="border:2px solid #f39200"' : ""}>${mine && !ai ? "" : `<div class="nm">${esc(m.name || m.by)}</div>`}${m.img ? `<img src="${m.img}" alt="">` : ""}${esc(m.text || "")}${m.advice ? `<br><button class="tc-cp" data-cp="${m.id}">📋 نسخ</button>` : ""}<div class="tm">${tm(m.at)}${m._pending ? " · 🕓 لسه بتتبعت (النت ضعيف)" : ""}${wait ? " · 🤖 بيقرا…" : m.ai === "err" ? ` · <a href="#" data-re="${m.id}">🤖 ماقدرش يقرا — حاول تاني</a>${m.aiErr ? `<br><small style="direction:ltr;display:block;color:#a33">${esc(m.aiErr)}</small>` : ""}` : !ai && (m.ai === "wait" || m.ai === "run") && !S.busy.has(m.id) && Date.now() - m.at > 120000 ? ` · <a href="#" data-re="${m.id}">🤖 ماردّش — دوس هنا يقرا تاني</a>` : ""}</div></div>`;
  }
  function draw() {
    const atBottom = L.scrollHeight - L.scrollTop - L.clientHeight < 80;
    if (!S.msgs.length && !(S.failed && S.failed.size)) { L.innerHTML = `<div class="tc-empty">ابدأ الجروب 👋<br>اكتب أي عملية أو تحويل والمحاسب الذكي هيجهزها للاعتماد،<br>أو اسأله «عايز احول 20000 احولهم فين؟»</div>`; return; }
    let h = "", last = "";
    for (const m of S.msgs) { const d = new Date(m.at).toDateString(); if (d !== last) { h += `<div class="tc-day">${dy(m.at)}</div>`; last = d; } h += bubble(m); }
    for (const [id, f] of S.failed || []) h += `<div class="tc-m me" style="background:#fde8e8;border:1px solid #f3a3a3">${f.d.img ? `<img src="${f.d.img}" alt="">` : ""}${esc(f.d.text || "")}<div class="tm">❌ ما اتبعتتش (${esc(f.err)}) · <a href="#" data-rs="${id}">ابعتها تاني</a></div></div>`;
    L.innerHTML = h;
    if (atBottom || !S.drawn) L.scrollTop = L.scrollHeight; S.drawn = true;
  }
  L.addEventListener("click", async e => {
    const im = e.target.closest(".tc-m img"); if (im) { const w = open(); if (w) { w.document.write(`<img src="${im.src}" style="max-width:100%">`); } return; }
    const ok = e.target.closest("[data-ok]"), no = e.target.closest("[data-no]"), cp = e.target.closest("[data-cp]"), re = e.target.closest("[data-re]");
    if (ok) { const m = S.msgs.find(x => x.id === ok.dataset.ok); if (m && o.onApprove) o.onApprove(m); }
    if (no) {
      const m = S.msgs.find(x => x.id === no.dataset.no); if (!m) return;
      const reason = prompt("سبب الرفض (هيظهر للموظف في الجروب):", ""); if (reason === null) return;
      try { await o.store.update(m.id, { card: { status: "rejected", reason, by: o.me.email, byName: o.me.name, at: Date.now() } }); if (reason) await post({ text: `❌ ${m.card.fromName || ""}: العملية دي اترفضت — ${reason}`, replyTo: m.id }); } catch (err) { toast(err.message); }
    }
    if (cp) { const m = S.msgs.find(x => x.id === cp.dataset.cp); try { await navigator.clipboard.writeText(m.text); toast("اتنسخ"); } catch (err) { } }
    const rs = e.target.closest("[data-rs]"); if (rs) { e.preventDefault(); const f = S.failed.get(rs.dataset.rs); if (f) trySend(rs.dataset.rs, { ...f.d, at: Date.now() }); return; }
    if (re) { e.preventDefault(); const m = S.msgs.find(x => x.id === re.dataset.re); if (m) runAI(m); }
  });
  const unsub = o.store.watch((msgs, err, meta) => {
    const hd = root.querySelector(".tc-hd small"); if (hd && meta) hd.textContent = meta.fromCache ? "— ⚠️ مش متصل بالسيرفر دلوقتي" : `— الكل + ${AI_NAME}`;
    if (!msgs) { L.innerHTML = `<div class="tc-empty">⚠️ مش قادر يفتح الجروب${err ? ` (${esc(err.code || err.message)})` : ""}.<br>لو أول مرة: لازم قواعد Firestore تسمح بمجموعة teamChat.</div>`; return; }
    S.msgs = msgs; draw(); sweep(); remind();
  });
  const tick = setInterval(() => { if (!root.isConnected) { clearInterval(tick); unsub && unsub(); return; } draw(); remind(); }, 30000);
  setTimeout(() => T.focus(), 50);
  return {
    destroy() { clearInterval(tick); unsub && unsub(); },
    // called by the host after the accountant saved the reviewed card in the books
    async approved(msgId, ref) {
      const m = S.msgs.find(x => x.id === msgId);
      await o.store.update(msgId, { card: { status: "approved", ref: ref || "", by: o.me.email, byName: o.me.name, at: Date.now() } });
      await post({ text: `✅ ${m?.card?.fromName ? m.card.fromName + ": " : ""}اتسجلت${ref ? " برقم " + ref : ""}. شكراً 🙏`, replyTo: msgId });
    }
  };
}

// standalone (the chat page may be closed while the accountant fills the form)
export async function markApproved(store, msgId, me, ref, fromName) {
  await store.update(msgId, { card: { status: "approved", ref: ref || "", by: me.email, byName: me.name, at: Date.now() } });
  const id = store.newId();
  await store.set(id, { at: Date.now(), by: "ai", via: me.email, name: AI_NAME, replyTo: msgId, text: `✅ ${fromName ? fromName + ": " : ""}اتسجلت${ref ? " برقم " + ref : ""}. شكراً 🙏` });
}

/* ---------- unread counter for a nav badge (works without opening the chat) ---------- */
export function watchUnread(store, myEmail, cb) {
  const key = "tc_seen_" + myEmail;
  return store.watch((msgs) => {
    if (!msgs) return; let seen = 0; try { seen = +localStorage.getItem(key) || 0; } catch (e) { }
    cb(msgs.filter(m => m.at > seen && m.by !== myEmail && m.via !== myEmail).length);
  }, 20);
}
export function markSeen(myEmail) { try { localStorage.setItem("tc_seen_" + myEmail, String(Date.now())); } catch (e) { } }
