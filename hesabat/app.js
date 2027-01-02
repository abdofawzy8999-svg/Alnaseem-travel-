// نظام حسابات النسيم - إبتاح ترافيل
// Firestore collections: accUsers, accounts, ops, transfers, accFiles, comms, accMeta
import * as CH from "./chat.js?v=15";
const CFG = self.NASEEM || {};
const OWNER = (CFG.ownerEmail || "").toLowerCase();
const DEMO = new URLSearchParams(location.search).has("demo");

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = v => { const n = parseFloat(String(v ?? "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[,،\s]/g, "")); return isFinite(n) ? n : 0; };
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const fmt = n => r2(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const N = (n, cls = "") => `<span class="n ${cls}">${fmt(n)}</span>`;
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const clean = o => JSON.parse(JSON.stringify(o));
const CUR = { EGP: "جنيه", SAR: "ريال" };
const KINDS = { cash: "خزينة نقدية", bank: "بنك / محفظة", custody: "عهدة مع موظف", customer: "عميل فرد", company: "عميل شركة", supplier: "مورد / شركة (بنشتري ونبيع لها)", partner: "موظف / شريك (عمولة)", expense: "مصروفات", investor: "مستثمر", equity: "حقوق ملكية / المالك" };
const TYPES = { ticket: "تذكرة طيران", svisa: "تأشيرة سياحية السعودية", uaevisa: "تأشيرة سياحية الإمارات", umvisa: "تأشيرة عمرة", visa: "تأشيرة لدولة أخرى", hotel: "فندق", train: "قطار الحرمين", umrah: "عمرة / برنامج", fx: "تحويل عملة", other: "أخرى", shop: "زيادة / عجز" };
const MODES = { profit: "% من الربح", sale: "% من البيع", fixed: "مبلغ ثابت" };
const umPend = o => !!o && o.type === "umvisa" && o.details?.issued === "no";
const umTag = o => o?.type === "umvisa" ? (umPend(o) ? "⏳ لم تصدر بعد" : "✅ صدرت") : "";
async function umToggle(o) {
  const v = umPend(o) ? "" : "no";
  try { await api.commit([{ col: "ops", id: o.id, data: { details: { ...(o.details || {}), issued: v }, updatedAt: Date.now() }, merge: true }]); toast(v ? "⏳ اتعلّمت: لم تصدر بعد" : "✅ اتعلّمت: صدرت"); }
  catch (e) { toast(e.message); }
}
const DETAILS = {
  ticket: [["pax", "اسم المسافر"], ["mobile", "موبايل المسافر"], ["pnr", "PNR"], ["route", "خط السير"], ["airline", "شركة الطيران"], ["travelDate", "تاريخ السفر", "date"]],
  visa: [["pax", "الاسم"], ["mobile", "الموبايل"], ["country", "الدولة"], ["visaType", "نوع التأشيرة"], ["passport", "رقم الطلب / المرجع"]],
  uaevisa: [["pax", "الاسم"], ["mobile", "الموبايل"], ["visaType", "نوع التأشيرة"], ["passport", "رقم الطلب / المرجع"]],
  umvisa: [["pax", "الاسم"], ["mobile", "الموبايل"], ["visaType", "نوع التأشيرة"], ["passport", "رقم الطلب / المرجع"]],
  train: [["pax", "اسم الراكب / الركاب"], ["mobile", "الموبايل"], ["route", "من ← إلى (مثلاً مكة ← المدينة)"], ["travelDate", "تاريخ الرحلة", "date"], ["trainTime", "ميعاد القطار"], ["seatClass", "الدرجة"], ["pnr", "رقم الحجز"]],
  hotel: [["pax", "اسم النزيل"], ["mobile", "الموبايل"], ["hotel", "الفندق"], ["city", "المدينة"], ["checkIn", "دخول", "date"], ["checkOut", "خروج", "date"]],
  umrah: [["pax", "الاسم"], ["mobile", "الموبايل"], ["program", "البرنامج"], ["travelDate", "تاريخ السفر", "date"]],
  fx: [["fxAmount", "المبلغ المحوّل"], ["buyRate", "سعر الشراء"], ["sellRate", "سعر البيع"], ["desc", "بيان"]],
  other: [["pax", "الاسم"], ["mobile", "الموبايل"], ["desc", "الوصف"]],
  shop: [["desc", "البيان"]],
  svisa: [["pax", "الاسم"], ["mobile", "الموبايل"]]
};
let toastT;
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 3200); }

/* ---------- state ---------- */
const S = { user: null, email: "", role: null, accounts: [], ops: [], transfers: [], users: [], ready: {}, dirty: false };
const acc = id => S.accounts.find(a => a.id === id);
const accName = id => acc(id)?.name || "—";

/* ---------- data layer ---------- */
let api, AIM;
async function firebaseApi() {
  const V = CFG.sdk || "12.3.0";
  const SDK = n => import(`https://www.gstatic.com/firebasejs/${V}/firebase-${n}.js`);
  const [{ initializeApp }, A, F, AC] = await Promise.all(["app", "auth", "firestore", "app-check"].map(SDK));
  const app = initializeApp(CFG.firebase);
  let appCheck = null;
  if (CFG.recaptchaKey) try { appCheck = AC.initializeAppCheck(app, { provider: new AC.ReCaptchaEnterpriseProvider(CFG.recaptchaKey), isTokenAutoRefreshEnabled: true }); } catch (e) { }
  const auth = A.getAuth(app);
  let db;
  try { // device cache owned by ONE tab, never stolen (rihlat keeps no cache, so they don't fight). A second tab, or a new tab
    // while an old one is frozen in the background on a phone, falls back to memory and reads everything fresh instead of
    // waiting forever for the other tab (that's what the shared multi-tab mode did with many tabs open on mobile)
    db = F.initializeFirestore(app, { experimentalAutoDetectLongPolling: true, localCache: F.persistentLocalCache({ tabManager: F.persistentSingleTabManager({ forceOwnership: false }), cacheSizeBytes: F.CACHE_SIZE_UNLIMITED }) }); }
  catch (e) { db = F.initializeFirestore(app, { experimentalAutoDetectLongPolling: true, localCache: F.memoryLocalCache() }); }
  // incremental sync: the big collections are read in full once every few days per device; in between the app
  // starts from the local cache and only asks the server for documents changed since then (_u = server time of the
  // last write). Deletes in these collections are tombstones {_del:true} so other devices learn about them.
  const SYNC = new Set(["accounts", "ops", "transfers", "closings", "staff"]);
  const unpack = d => { const x = d.data({ serverTimestamps: "estimate" }) || {}; const u = x._u?.toMillis?.() || 0; delete x._u; return [{ id: d.id, ...x }, u]; };
  const live = (col, docs) => docs.map(d => unpack(d)[0]).filter(o => !(SYNC.has(col) && o._del));
  const err = col => e => toast("خطأ صلاحيات: " + col + (/quota|resource/i.test(e?.code + e?.message) ? " (الحصة اليومية خلصت)" : ""));
  const watchSync = async (col, cb) => {
    const C = F.collection(db, col), key = "hsync_" + col, base = new Map(); let last = 0, maxU = 0, inc = false;
    try { last = +localStorage.getItem(key) || 0; } catch (e) { }
    const put = d => { const [o, u] = unpack(d); base.set(d.id, o); if (u > maxU) maxU = u; };
    const emit = () => cb([...base.values()].filter(o => !o._del));
    if (last && Date.now() - last < 3 * 864e5) { try { const s = await Promise.race([F.getDocsFromCache(C), new Promise((_, r) => setTimeout(() => r(new Error("cache slow")), 5000))]); s.docs.forEach(put); inc = s.size > 0; } catch (e) { base.clear(); maxU = 0; } }
    if (inc) {
      const since = maxU ? maxU - 6e5 : last - 36e5; emit();
      F.onSnapshot(F.query(C, F.where("_u", ">", F.Timestamp.fromMillis(since))), s => { s.docChanges().forEach(ch => { if (ch.type !== "removed") put(ch.doc); }); emit(); }, err(col));
    } else {
      let marked = false; // includeMetadataChanges: when the server just confirms the cached data, only the metadata changes
      F.onSnapshot(C, { includeMetadataChanges: true }, s => {
        if (!s.metadata.fromCache && !marked) { marked = true; try { localStorage.setItem(key, String(Date.now())); } catch (e) { } }
        if (s.docChanges().length || !base.size) { base.clear(); s.docs.forEach(put); emit(); }
      }, err(col));
    }
  };
  return {
    onAuth: cb => A.onAuthStateChanged(auth, cb),
    login: async () => {
      const p = new A.GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" });
      try { await A.signInWithPopup(auth, p); } catch (e) { if (/popup/.test(e.code || "")) await A.signInWithRedirect(auth, p); else throw e; }
    },
    logout: () => A.signOut(auth),
    watch: (col, cb) => SYNC.has(col) ? watchSync(col, cb) : F.onSnapshot(F.collection(db, col), s => cb(live(col, s.docs)), err(col)),
    watchQ: (col, field, op, val, cb) => F.onSnapshot(F.query(F.collection(db, col), F.where(field, op, val)), s => cb(live(col, s.docs)), () => { }),
    newId: col => F.doc(F.collection(db, col)).id,
    list: async col => live(col, (await F.getDocs(F.collection(db, col))).docs),
    query: async (col, field, val, op = "==") => live(col, (await F.getDocs(F.query(F.collection(db, col), F.where(field, op, val)))).docs),
    get: async (col, id) => { const s = await F.getDoc(F.doc(db, col, id)); return s.exists() ? live(col, [s])[0] || null : null; },
    commit: async list => {
      for (let i = 0; i < list.length; i += 400) {
        const b = F.writeBatch(db);
        for (const o of list.slice(i, i + 400)) {
          const r = F.doc(db, o.col, o.id), sy = SYNC.has(o.col);
          if (o.del) sy ? b.set(r, { _del: true, _u: F.serverTimestamp() }) : b.delete(r);
          else b.set(r, sy ? { ...clean(o.data), _u: F.serverTimestamp() } : clean(o.data), { merge: !!o.merge });
        }
        await b.commit();
      }
    },
    claim: (col, id, data, staleMs = 6e5) => F.runTransaction(db, async tx => {
      const r = F.doc(db, col, id), s = await tx.get(r);
      if (s.exists() && !(s.data().status === "closing" && Date.now() - (s.data().at || 0) > staleMs)) return false;
      tx.set(r, data); return true;
    }),
    nextNo: key => F.runTransaction(db, async tx => {
      const r = F.doc(db, "accMeta", "counters"); const s = await tx.get(r); const d = s.exists() ? s.data() : {};
      const y = new Date().getFullYear(); const n = (d[key + "Y"] === y ? d[key] || 0 : 0) + 1;
      tx.set(r, { [key]: n, [key + "Y"]: y }, { merge: true });
      return `${key === "tr" ? "T-" : ""}${y}-${String(n).padStart(4, "0")}`;
    }),
    ai: async (parts, opt = {}) => {
      AIM = AIM || await SDK("ai");
      const names = CFG.aiModels || ["gemini-flash-lite-latest", "gemini-flash-latest"];
      let last;
      // measured on this project: Flash-Lite answers in ~1s, while gemini-flash-latest often hangs > 40s.
      // so Flash-Lite goes first, the bigger model is only a short-timeout fallback
      const lite = names.find(n => /lite/.test(n)) || "gemini-flash-lite-latest", big = names.find(n => !/lite/.test(n)) || "gemini-flash-latest";
      const tries = opt.smart ? [[big, 35000], [lite, 25000]] : [[lite, 25000], [big, 30000]];
      for (const [name, ms] of tries) {
        for (let k = 0; k < 2; k++) {
          try {
            const ai = AIM.getAI(app, { backend: new AIM.GoogleAIBackend() });
            const m = AIM.getGenerativeModel(ai, { model: name, generationConfig: { responseMimeType: "application/json", temperature: 0 } }, { timeout: ms });
            const r = await Promise.race([m.generateContent(parts), new Promise((_, j) => setTimeout(() => j(new Error("timeout")), ms))]); return r.response.text();
          } catch (e) { last = e; const msg = String(e?.message || ""); if (/\[(429|500|503)|overloaded|unavailable|high demand/i.test(msg)) { await new Promise(r => setTimeout(r, 1200 * (k + 1))); continue; } break; }
        }
      }
      throw last;
    },
    chatStore: CH.fireStore(F, db),
    tokens: async () => ({ id: await auth.currentUser.getIdToken(), ac: appCheck ? await AC.getToken(appCheck).then(t => t.token).catch(() => "") : "" }),
    myComms: async email => (await F.getDocs(F.query(F.collection(db, "comms"), F.where("email", "==", email)))).docs.map(d => d.data()),
    recent: async (col, field, n) => (await F.getDocs(F.query(F.collection(db, col), F.orderBy(field, "desc"), F.limit(n)))).docs.map(d => ({ id: d.id, ...d.data() }))
  };
}
function demoApi() {
  const mem = { accounts: {}, ops: {}, transfers: {}, accUsers: {}, accFiles: {}, comms: {}, accMeta: {}, closings: {}, snapshots: {}, staff: {}, accLog: {}, accBackups: {}, accNotes: {}, trips: {}, team: {} }, L = {};
  const fire = col => (L[col] || []).forEach(cb => cb(Object.entries(mem[col]).map(([id, d]) => ({ id, ...d }))));
  let seq = 0, cnt = { op: 0, tr: 0 };
  const seed = [["c1", "الخزينة - كاش", "cash"], ["b1", "إنستاباي / بنك", "bank"], ["s1", "مصر للطيران", "supplier"], ["s2", "وكيل التأشيرات - الرياض", "supplier"], ["p1", "أحمد (موظف)", "partner"], ["u1", "عهدة أحمد", "custody"], ["k1", "محمد علي", "customer", "01001234567"], ["k2", "شركة الأمل للمقاولات", "company", "0225551234"]];
  seed.forEach(([id, name, kind, phone]) => mem.accounts[id] = { name, kind, phone: phone || "", createdAt: Date.now() });
  return {
    onAuth: cb => setTimeout(() => cb({ email: OWNER || "demo@x", displayName: "تجربة" }), 50),
    login: async () => { }, logout: async () => location.reload(),
    watch: (col, cb) => { (L[col] = L[col] || []).push(cb); setTimeout(() => fire(col), 10); },
    watchQ: (col, field, op, val, cb) => { const f = d => cb(d.filter(x => op === "array-contains" ? (x[field] || []).includes(val) : x[field] === val)); (L[col] = L[col] || []).push(f); setTimeout(() => fire(col), 10); },
    list: async col => Object.entries(mem[col] || {}).map(([id, d]) => ({ id, ...d })),
    query: async (col, field, val, op = "==") => Object.entries(mem[col] || {}).map(([id, d]) => ({ id, ...d })).filter(d => op === "array-contains" ? (d[field] || []).includes(val) : op === ">=" ? d[field] >= val : d[field] === val),
    newId: () => "d" + (++seq) + Math.random().toString(36).slice(2, 6),
    get: async (col, id) => mem[col][id] ? { id, ...mem[col][id] } : null,
    commit: async list => { const cs = new Set(); list.forEach(o => { o.del ? delete mem[o.col][o.id] : mem[o.col][o.id] = o.merge ? { ...mem[o.col][o.id], ...clean(o.data) } : clean(o.data); cs.add(o.col); }); cs.forEach(fire); },
    claim: async (col, id, data) => { if (mem[col][id]) return false; mem[col][id] = data; return true; },
    nextNo: async key => `${key === "tr" ? "T-" : ""}${new Date().getFullYear()}-${String(++cnt[key]).padStart(4, "0")}`,
    myComms: async email => Object.values(mem.comms).filter(c => c.email === email),
    recent: async (col, field, n) => Object.entries(mem[col] || {}).map(([id, d]) => ({ id, ...d })).sort((a, b) => (b[field] || 0) - (a[field] || 0)).slice(0, n),
    chatStore: CH.memStore(),
    ai: async parts => { if (window.__ai) return window.__ai(parts); throw new Error("الذكاء الاصطناعي مش شغال في نسخة التجربة"); }
  };
}

/* ---------- accounting core ---------- */
function calcOp(op) {
  const sr = num(op.saleRate), br = num(op.buyRate);
  const sale = { EGP: 0, SAR: 0 }, cost = { EGP: 0, SAR: 0 };
  let saleE = 0, costE = 0, noRateS = false, noRateC = false;
  (op.sales || []).forEach(l => { const a = num(l.amount); sale[l.cur] += a; if (l.cur === "SAR") { const r = num(l.rate) || sr; if (!r && a) noRateS = true; saleE += a * r; } else saleE += a; });
  (op.costs || []).forEach(l => { const a = num(l.amount); cost[l.cur] += a; if (l.cur === "SAR") { const r = num(l.rate) || br; if (!r && a) noRateC = true; costE += a * r; } else costE += a; });
  const profit = saleE - costE;
  const comms = (op.comms || []).map(c => {
    const v = num(c.value);
    const amountEGP = c.mode === "profit" ? profit * v / 100 : c.mode === "sale" ? saleE * v / 100 : (c.cur === "SAR" ? v * sr : v);
    return { acc: c.acc, mode: c.mode, value: v, cur: c.cur || "EGP", amountEGP: r2(amountEGP) };
  });
  const commT = comms.reduce((s, c) => s + c.amountEGP, 0);
  const warn = [];
  if (noRateS) warn.push("في بيع بالريال: اكتب سعر الريال للبيع");
  if (noRateC) warn.push("في تكلفة بالريال: اكتب سعر الريال للشراء");
  (op.comms || []).forEach(c => { if (c.mode === "fixed" && c.cur === "SAR" && !sr) warn.push("عمولة بالريال تحتاج سعر البيع"); });
  return { sale, cost, saleE: r2(saleE), costE: r2(costE), profit: r2(profit), comms, commT: r2(commT), net: r2(profit - commT), warn };
}
// All ledger movements. amt > 0 = مدين (عليه لنا / فلوس داخلة للخزينة), amt < 0 = دائن (له عندنا / فلوس خارجة)
function entries() {
  const E = [];
  for (const op of S.ops) {
    const ref = op.no, opId = op.id, date = op.date, who = op.details?.pax || "";
    (op.sales || []).forEach(l => l.acc && E.push({ acc: l.acc, cur: l.cur, amt: num(l.amount), date: l.date || date, ref, opId, kind: "sale", um: umPend(op), text: `${TYPES[op.type] || ""} ${who} ${l.note || ""}`.trim(), ust: op.type === "umvisa" ? (umPend(op) ? "⏳ لم تصدر بعد" : "✅ صدرت") : "" }));
    (op.costs || []).forEach(l => l.acc && E.push({ acc: l.acc, cur: l.cur, amt: -num(l.amount), date: l.date || date, ref, opId, kind: "cost", um: umPend(op), text: `تكلفة ${TYPES[op.type] || ""} ${who} ${l.note || ""}`.trim(), ust: op.type === "umvisa" ? (umPend(op) ? "⏳ لم تصدر بعد" : "✅ صدرت") : "" }));
    (op.pays || []).forEach(p => pushMove(E, p, p.date || date, ref, opId));
    if (op.status === "closed") (op.calc?.comms || []).forEach(c => c.acc && E.push({ acc: c.acc, cur: "EGP", amt: -c.amountEGP, date: op.closedDate || date, ref, opId, kind: "comm", text: `عمولة ${TYPES[op.type] || ""} ${who}` }));
  }
  for (const t of S.transfers) {
    if (t.kind === "manual") { if (t.acc) E.push({ acc: t.acc, cur: t.cur, amt: t.side === "debit" ? num(t.amount) : -num(t.amount), date: t.date, ref: t.no, trId: t.id, kind: "manual", mclose: t.mclose || "", mzero: !!t.mzero, text: `قيد ${t.side === "debit" ? "عليه" : "له"}: ${t.note || ""}` }); }
    else pushMove(E, t, t.date, t.no, null, t.id);
  }
  return E;
}
function pushMove(E, p, date, ref, opId, trId) {
  if (!p.from || !p.to) return;
  const a = num(p.amount), toCur = p.toCur || p.cur, toA = p.toCur && p.toCur !== p.cur ? num(p.toAmount) : a;
  const note = (p.note ? ` - ${p.note}` : "") + (p.toCur && p.toCur !== p.cur && p.xRate ? ` (سعر ${p.xRate})` : "");
  E.push({ acc: p.from, cur: p.cur, amt: -a, date, ref, opId, trId, kind: "pay", text: `تحويل إلى ${accName(p.to)}${note}` });
  E.push({ acc: p.to, cur: toCur, amt: toA, date, ref, opId, trId, kind: "pay", text: `تحويل من ${accName(p.from)}${note}` });
}
function balances() {
  const B = {};
  for (const e of entries()) { const b = B[e.acc] = B[e.acc] || { EGP: 0, SAR: 0 }; b[e.cur] += e.amt; }
  for (const a of S.accounts) if (a.openEGP || a.openSAR) { const b = B[a.id] = B[a.id] || { EGP: 0, SAR: 0 }; b.EGP += a.openEGP || 0; b.SAR += a.openSAR || 0; }
  for (const k in B) { B[k].EGP = r2(B[k].EGP); B[k].SAR = r2(B[k].SAR); }
  return B;
}
const isMoney = k => k === "cash" || k === "bank" || k === "custody";
function balTxt(v, kind) {
  if (!v) return `<span class="mut">0</span>`;
  if (isMoney(kind)) return N(v, v < 0 ? "neg" : "");
  return v > 0 ? `${N(v, "neg")} <small class="mut">عليه</small>` : `${N(-v, "pos")} <small class="mut">له</small>`;
}

/* ---------- boot ---------- */
async function boot() {
  try { api = DEMO ? demoApi() : await firebaseApi(); wrapAudit(api); }
  catch (e) { $("#view").innerHTML = `<div class="login card"><p>تعذر تحميل النظام. تأكد من الإنترنت وحدث الصفحة.</p></div>`; return; }
  api.onAuth(async u => {
    S.user = u; S.email = (u?.email || "").toLowerCase();
    if (!u) return showLogin();
    if (DEMO || S.email === OWNER) S.role = "full";
    else {
      try { const d = await api.get("accUsers", S.email); S.role = d?.role || null; S.myAcc = d?.accountId || null; S.staffId = d?.staffId || null; }
      catch (e) { S.role = null; }
    }
    if (!S.role) return showLogin(`الحساب ${esc(S.email)} ليس له صلاحية على نظام الحسابات. اطلب من الإدارة إضافتك.`);
    $("#hdr").style.display = ""; $("#who").textContent = u.displayName || S.email;
    if (S.role === "full") {
      ["accounts", "ops", "transfers"].forEach(c => api.watch(c, d => { S[c] = d; S.ready[c] = 1; refresh(); }));
      api.watch("accMeta", d => { S.meta = Object.fromEntries(d.map(x => [x.id, x])); if (S.loaded && /closes|investors|staff$/.test(location.hash) && !S.dirty && !$(".modal")) route(true); });
      api.watch("closings", d => { S.closings = d; });
      api.watch("staff", d => { S.staff = d; if (S.loaded && /staff|home|m$/.test(location.hash) && !S.dirty) route(true); });
      if (S.email === OWNER) api.watch("accUsers", d => { S.users = d; refresh(); });
    }
    // full access sees every thread (owner / accountant follow up on each other's); staff only their own
    S.notes = []; (S.role === "full" ? f => api.watch("accNotes", f) : f => api.watchQ("accNotes", "parts", "array-contains", S.email, f))(d => {
      const opm = location.hash.match(/^#\/(?:op|visa)\/([^/]+)$/), sig = L => JSON.stringify((L || []).filter(n => opm && n.opId === opm[1]).map(n => [n.id, n.updatedAt, n.status]));
      const before = sig(S.notes); S.notes = d; noteBadge();
      if (!$(".modal") && !S.typing && !S.dirty && (/#\/notes/.test(location.hash) || (opm && sig(d) !== before))) route(true);
    });
    buildNav(); route();
  });
  $("#out").onclick = () => api.logout().then(() => location.reload());
  window.addEventListener("hashchange", () => { if (S.dirty && !confirm("فيه بيانات مش محفوظة. تخرج بدون حفظ؟")) { history.back(); return; } S.dirty = false; route(); });
  window.addEventListener("beforeunload", e => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });
}
function showLogin(msg) {
  $("#hdr").style.display = "none";
  $("#view").innerHTML = `<div class="login card"><img src="logo.png" alt=""><h1>نظام الحسابات</h1>
  ${msg ? `<p class="warn">${msg}</p>` : `<p class="mut">سجل دخول بحساب جوجل المسموح له</p>`}
  <button class="btn" id="li">تسجيل الدخول بجوجل</button>${msg ? ` <button class="btn g" id="lo">تبديل الحساب</button>` : ""}</div>`;
  $("#li").onclick = () => api.login().catch(e => toast("فشل الدخول: " + (e.code || e.message)));
  if ($("#lo")) $("#lo").onclick = () => api.logout();
}
function buildNav() {
  const items = S.role === "full"
    ? [["m", "📱 إدخال سريع"], ["chat", "💬 جروب الحسابات"], ["home", "الرئيسية"], ["open", "📂 المفتوحة"], ["ops", "العمليات"], ["op/new", "+ عملية جديدة"], ["notes", "💬 المنشن"], ["wa", "📥 من الواتساب"], ["recon", "🔍 مطابقة كشف"], ["accounts", "الحسابات"], ["transfers", "التحويلات"], ["collect", "التحصيل"], ["close", "تقفيل الخزنة"], ["staff", "الموظفين"], ["investors", "المستثمرين"], ["expenses", "المصروفات"], ["closes", "تقفيل الشهور"], ["reports", "التقارير"], ["daily", "📊 ملخص اليوم"], ["log", "سجل التعديلات"], ["backup", "النسخ الاحتياطية"]].concat(S.email === OWNER ? [["users", "المستخدمين"]] : [])
    : [["chat", "💬 جروب الحسابات"]].concat(S.staffId ? [["me", "حسابي وعملياتي"]] : [["mine", "عمولتي"]]).concat([["notes", "💬 المنشن"]]);
  $("#nav").innerHTML = items.map(([h, t]) => `<a href="#/${h}" data-h="${h}">${t}</a>`).join(""); noteBadge(); chatBadgeStart();
  $("#mnu").onclick = e => { e.stopPropagation(); $("#hdr").classList.toggle("open"); };
  $("#nav").onclick = () => $("#hdr").classList.remove("open");
  document.addEventListener("click", e => { if (!e.target.closest("#hdr")) $("#hdr").classList.remove("open"); });
}
function refresh() {
  // re-render read-only pages when data changes; never wipe an open form
  if (!(S.ready.accounts && S.ready.ops && S.ready.transfers)) return;
  if (!S.loaded) { S.loaded = true; setTimeout(saveSnapshot, 4000); setTimeout(() => autoClose().catch(() => { }), 6000); setTimeout(() => autoBackup().catch(() => { }), 20000); return route(); }
  chatCtxSoon();
  if (S.dirty || /\/(new|edit)$/.test(location.hash)) return refreshPickers();
  if (location.hash.startsWith("#/chat")) return;
  route(true);
}
function route() {
  const h = location.hash.replace(/^#\/?/, "") || (S.role === "full" ? (innerWidth < 700 ? "m" : "home") : S.staffId ? "me" : "mine");
  document.body.classList.toggle("mob", h === "m" || (h === "open" && innerWidth < 700));
  $$("#nav a").forEach(a => a.classList.toggle("on", h === a.dataset.h || h.startsWith(a.dataset.h + "/") && a.dataset.h !== "op/new"));
  $("#hdr")?.classList.remove("open"); const cur = $("#nav a.on"); if ($("#ptitle")) $("#ptitle").textContent = cur ? cur.textContent : "";
  const [p, id, sub] = h.split("/");
  if (S.chatUI && p !== "chat") { S.chatUI.destroy(); S.chatUI = null; }
  if (p === "chat") return viewChat();
  if (S.role !== "full") return p === "notes" ? viewNotes(id) : S.staffId ? viewMe() : viewMine();
  if (!(S.ready.accounts && S.ready.ops && S.ready.transfers)) { $("#view").innerHTML = `<p class="mut">جاري تحميل البيانات…</p>`; return; }
  const y = scrollY;
  if (p === "m") viewMobile();
  else if (p === "home") viewHome();
  else if (p === "ops") viewOps();
  else if (p === "op" && id === "new") sub === "svisa" ? viewVisaForm(null) : viewOpForm(null);
  else if (p === "op" && !sub && S.ops.find(o => o.id === id)?.type === "svisa") viewVisa(id);
  else if (p === "op" && sub === "edit") viewOpForm(S.ops.find(o => o.id === id));
  else if (p === "visas") viewVisas();
  else if (p === "visa") viewVisa(id);
  else if (p === "op") viewOp(id);
  else if (p === "accounts") viewAccounts();
  else if (p === "acc") viewAcc(id);
  else if (p === "transfers") viewTransfers();
  else if (p === "reports") viewReports();
  else if (p === "collect") viewCollect();
  else if (p === "open") viewOpen();
  else if (p === "staff") viewStaff();
  else if (p === "investors") viewInvestors();
  else if (p === "expenses") viewExpenses();
  else if (p === "closes") viewCloses();
  else if (p === "close") viewClose();
  else if (p === "users") viewUsers();
  else if (p === "daily") viewDaily();
  else if (p === "wa") viewWa();
  else if (p === "recon") viewRecon(id);
  else if (p === "approve") viewApprove(id);
  else if (p === "notes") viewNotes(id);
  else if (p === "log") { if (!arguments[0]) LOGS = null; viewLog(); }
  else if (p === "backup") { if (!arguments[0]) viewBackups(); }
  else viewHome();
  if (arguments[0]) scrollTo(0, y);
}

/* ---------- account picker ---------- */
const accLabel = a => `${a.name}${a.phone ? " — " + a.phone : ""}`;
function pickerHTML(name, val, kinds, ph = "اختر حساب…") {
  const a = acc(val), nw = !a && typeof val === "string" && val.startsWith("new:") ? val.slice(4) : "";
  return `<div class="pk" data-kinds="${kinds || ""}" ${nw ? "data-new" : ""}><input name="${name}" data-id="${a ? a.id : ""}" value="${a ? esc(accLabel(a)) : esc(nw)}" placeholder="${ph}" autocomplete="off"></div>`;
}
// find an existing account by typed text / name / phone
function findAcc(text, phone) {
  const t = String(text || "").trim(), ph = String(phone || "").replace(/\D/g, "");
  if (!t && !ph) return null;
  const norm = x => String(x || "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim().toLowerCase();
  return S.accounts.find(a => accLabel(a) === t) || (ph.length > 6 && S.accounts.find(a => (a.phone || "").replace(/\D/g, "").endsWith(ph.slice(-10))))
    || S.accounts.find(a => norm(a.name) === norm(t)) || null;
}
function guessKind(name, kinds) {
  const ks = (kinds || "").split(",").filter(Boolean); if (ks.length) return ks[0];
  if (/عهد/.test(name)) return "custody";
  if (/بنك|انستا|إنستا|محفظ|فودافون|اتصالات|كاش\s*موبايل|bank|insta/i.test(name)) return "bank";
  if (/خزن|خزين|كاش|نقد|cash/i.test(name)) return "cash";
  if (/مصروف|ايجار|إيجار|كهرب|مرتب/.test(name)) return "expense";
  return "customer";
}
// create accounts for every picker in root that has a typed name with no account yet
async function createPending(root, phoneFor) {
  const made = {}, W = [];
  for (const i of $$(".pk input", root)) {
    const name = i.value.trim(); if (!name || i.dataset.id) continue;
    const ex = findAcc(name); if (ex) { i.dataset.id = ex.id; continue; }
    if (!made[name]) {
      const id = api.newId("accounts"), kind = guessKind(name, i.closest(".pk").dataset.kinds);
      made[name] = id;
      const data = { name, phone: (phoneFor && phoneFor(i)) || "", kind, note: "اتعمل تلقائي", openEGP: 0, openSAR: 0, createdAt: Date.now(), by: S.email };
      W.push({ col: "accounts", id, data }); S.accounts.push({ id, ...data });
    }
    i.dataset.id = made[name]; i.closest(".pk").removeAttribute("data-new");
  }
  if (W.length) { await api.commit(W); toast(`اتعمل ${W.length} حساب جديد`); }
}
function datalists() {
  const sets = { all: "", cust: "customer,company,supplier", sup: "supplier,expense,company,customer", part: "partner,company,supplier,customer" };
  return Object.entries(sets).map(([k, ks]) => `<datalist id="dl-${ks || "all"}">${S.accounts.filter(a => !ks || ks.split(",").includes(a.kind)).sort((a, b) => a.name.localeCompare(b.name, "ar")).map(a => `<option value="${esc(accLabel(a))}">${KINDS[a.kind]}</option>`).join("")}</datalist>`).join("");
}
function refreshPickers() { const d = $("#dls"); if (d) d.innerHTML = datalists(); }
function bindPickers(root) {
  root.addEventListener("change", e => {
    const i = e.target; if (!i.closest(".pk")) return;
    const a = S.accounts.find(a => accLabel(a) === i.value.trim()) || S.accounts.filter(a => a.name === i.value.trim()).slice(0, 1)[0];
    i.dataset.id = a ? a.id : "";
    i.closest(".pk").toggleAttribute("data-new", !!(i.value.trim() && !a));
    root.dispatchEvent(new Event("input"));
  });
}
const pid = i => i?.dataset.id || "";

/* ---------- exchange rate (always جنيه لكل ريال) ---------- */
function fxCalc(g, src) {
  const q = n => g.querySelector(`[name=${n}]`); if (!g.isConnected || !q("toCur")) return;
  const cur = q("cur").value, to = q("toCur").value, a = num(q("amount").value), rateI = q("xRate"), toI = q("toAmount");
  const on = to && to !== cur; rateI.disabled = toI.disabled = !on; [rateI, toI].forEach(x => (x.closest("div") || x).style.opacity = on ? 1 : .45);
  if (!on) return;
  const r = num(rateI.value), t = num(toI.value);
  const amtI = q("amount");
  if (!a && t && r && (src === "toAmount" || src === "xRate")) { amtI.value = r2(cur === "SAR" ? t / r : t * r); return; }
  if (src === "toAmount") { if (a && t) rateI.value = +(cur === "SAR" ? t / a : a / t).toFixed(4); }
  else if (a && r) toI.value = r2(cur === "SAR" ? a * r : a / r);
}
function fxWire(root) {
  const h = e => { const g = e.target.closest("[data-fx]"); if (g && /^(cur|toCur|amount|xRate|toAmount)$/.test(e.target.name)) fxCalc(g, e.target.name); };
  root.addEventListener("input", h); root.addEventListener("change", h);
  $$("[data-fx]", root).forEach(g => fxCalc(g, "init"));
}
const fxTxt = p => p.toCur && p.toCur !== p.cur ? ` ← ${fmt(p.toAmount)} ${CUR[p.toCur]}${p.xRate ? ` <small class="mut">(بسعر ${p.xRate})</small>` : ""}` : "";

/* ---------- modals ---------- */
function modal(html, onReady) {
  const m = document.createElement("div"); m.className = "modal"; m.innerHTML = `<div class="card">${html}</div>`;
  document.body.appendChild(m); m.addEventListener("mousedown", e => { if (e.target === m) m.remove(); });
  onReady && onReady(m, () => m.remove()); return m;
}
function accountModal(a = {}, done) {
  modal(`<h2>${a.id ? "تعديل حساب" : "حساب جديد"}</h2>
  <div class="grid g2">
   <div><label>الاسم *</label><input id="an" value="${esc(a.name || "")}"></div>
   <div><label>الموبايل</label><input id="ap" value="${esc(a.phone || "")}" inputmode="tel"></div>
   <div><label>النوع</label><select id="ak">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${a.kind === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
   <div><label>ملاحظات</label><input id="ao" value="${esc(a.note || "")}"></div>
   <div><label>رصيد افتتاحي جنيه (فلوس موجودة أو عليه لينا: + · له عندنا: −)</label><input id="ae" value="${a.openEGP || ""}" inputmode="decimal"></div>
   <div><label>رصيد افتتاحي ريال</label><input id="as" value="${a.openSAR || ""}" inputmode="decimal"></div>
  </div><br><div class="row"><button class="btn" id="sv">حفظ</button><button class="btn g" id="cx">إلغاء</button></div>`, (m, close) => {
    $("#cx", m).onclick = close; $("#an", m).focus();
    $("#sv", m).onclick = async () => {
      const name = $("#an", m).value.trim(), phone = $("#ap", m).value.replace(/\s/g, "");
      if (!name) return toast("اكتب الاسم");
      if (phone && S.accounts.some(x => x.phone === phone && x.id !== a.id)) return toast("رقم الموبايل ده متسجل لحساب تاني");
      const id = a.id || api.newId("accounts");
      const data = { ...a, name, phone, kind: $("#ak", m).value, note: $("#ao", m).value, openEGP: num($("#ae", m).value), openSAR: num($("#as", m).value), createdAt: a.createdAt || Date.now(), by: S.email };
      delete data.id;
      try { await api.commit([{ col: "accounts", id, data }]); S.accounts = S.accounts.filter(x => x.id !== id).concat([{ id, ...data }]); refreshPickers(); toast("تم الحفظ"); close(); done && done(id); }
      catch (e) { toast("لم يتم الحفظ: " + e.message); }
    };
  });
}

/* ---------- views: home ---------- */
// first accounting period: everything from the system start until 31 Dec 2026 counts as December 2026
const FIRST_PERIOD = "2026-12";
function monthOf(d) { const m = (d || "").slice(0, 7); return m && m < FIRST_PERIOD ? FIRST_PERIOD : m; }
/* ---------- shared figures ---------- */
const DAY = 864e5;
const daysSince = d => d ? Math.floor((Date.parse(today()) - Date.parse(d)) / DAY) : null;
function sarRate() { return num(S.meta?.settings?.sarRate) || num([...S.ops].sort(byNew).find(o => num(o.saleRate))?.saleRate) || 0; }
const custodyLimit = () => num(S.meta?.settings?.custodyLimit) || 20000;
const toE = (o, rate = sarRate()) => r2((o.EGP || 0) + (o.SAR || 0) * rate);
const isPerson = k => !isMoney(k) && k !== "expense" && k !== "investor" && k !== "equity";
// last movement date for every account (new system entries + last date carried from the old program)
function lastMoves() {
  const L = {};
  for (const e of entries()) if (e.date && (!L[e.acc] || e.date > L[e.acc])) L[e.acc] = e.date;
  for (const a of S.accounts) {
    const old = /آخر حركة (\d{4}-\d{2}-\d{2})/.exec(a.note || "")?.[1] || (a.createdAt ? new Date(a.createdAt).toISOString().slice(0, 10) : "");
    if (old && (!L[a.id] || old > L[a.id])) L[a.id] = old;
  }
  return L;
}
function position(B = balances()) {
  const P = { cash: { EGP: 0, SAR: 0 }, in: { EGP: 0, SAR: 0 }, out: { EGP: 0, SAR: 0 }, inv: { EGP: 0, SAR: 0 }, own: { EGP: 0, SAR: 0 } };
  for (const a of S.accounts) for (const c of ["EGP", "SAR"]) {
    const v = B[a.id]?.[c] || 0;
    if (isMoney(a.kind)) P.cash[c] += v; else if (a.kind === "investor") P.inv[c] -= v; else if (a.kind === "equity") P.own[c] -= v; else if (a.kind !== "expense") { if (v > 0) P.in[c] += v; else P.out[c] -= v; }
  }
  for (const k in P) { P[k].EGP = r2(P[k].EGP); P[k].SAR = r2(P[k].SAR); }
  P.net = { EGP: r2(P.cash.EGP + P.in.EGP - P.out.EGP), SAR: r2(P.cash.SAR + P.in.SAR - P.out.SAR) };
  P.netOwn = { EGP: r2(P.net.EGP - P.inv.EGP), SAR: r2(P.net.SAR - P.inv.SAR) };
  return P;
}
// month figures: closed ops by closing month + expenses booked to expense accounts
function monthFigures(m, E = entries()) {
  const rate = sarRate();
  const ops = S.ops.filter(o => o.status === "closed" && monthOf(o.closedDate || o.date) === m);
  const sm = f => r2(ops.reduce((s, o) => s + (o.calc?.[f] || 0), 0));
  const expAcc = new Set(S.accounts.filter(a => a.kind === "expense").map(a => a.id));
  const ex = E.filter(e => expAcc.has(e.acc) && monthOf(e.date) === m && e.kind !== "cost"), val = e => e.cur === "SAR" ? e.amt * rate : e.amt;
  const exp = r2(ex.filter(e => !e.mclose).reduce((s, e) => s + val(e), 0)), expFix = r2(ex.filter(e => e.mclose && !e.mzero).reduce((s, e) => s + val(e), 0));
  const f = { m, n: ops.length, sale: sm("saleE"), cost: sm("costE"), profit: sm("profit"), comm: sm("commT"), net: sm("net"), exp, expFix };
  f.final = r2(f.net - exp - expFix);
  return f;
}
const prevMonth = m => { const [y, mo] = m.split("-").map(Number); const d = new Date(y, mo - 2, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const monthName = m => new Date(m + "-01").toLocaleDateString("ar-EG", { month: "long", year: "numeric" }) + (m === FIRST_PERIOD ? " (من أول السيستم)" : "");
function pct(a, b) { if (!b) return a ? `<small class="pos">جديد</small>` : ""; const p = Math.round((a - b) / Math.abs(b) * 100); return `<small class="${p >= 0 ? "pos" : "neg"}">${p >= 0 ? "▲" : "▼"} ${Math.abs(p)}%</small>`; }
function alerts(B, L) {
  const A = [];
  const late = S.accounts.filter(a => isPerson(a.kind) && ((B[a.id]?.EGP || 0) > 0 || (B[a.id]?.SAR || 0) > 0) && daysSince(L[a.id]) > 15);
  if (late.length) A.push(`<a href="#/collect">⏰ <b>${late.length}</b> حساب عليهم فلوس ومفيش حركة من أكتر من 15 يوم — إجمالي ${fmt(late.reduce((s, a) => s + Math.max(0, B[a.id]?.EGP || 0), 0))} ج</a>`);
  const myN = notesUnread().length; if (myN) A.push(`<a href="#/notes">💬 <b>${myN}</b> منشن مستني ردك</a>`);
  const rejV = S.ops.filter(o => o.type === "svisa" && o.status !== "closed" && rejPend(o).length);
  if (rejV.length) A.push(`<a href="#/open">✗ <b>${rejV.length}</b> تأشيرة مرفوضة لسه مقفلتش (متابعة إلغاء / استرداد)</a>`);
  const oldOpen = S.ops.filter(o => o.status !== "closed" && daysSince(o.date) > 7);
  if (oldOpen.length) A.push(`<a href="#/ops">📂 <b>${oldOpen.length}</b> عملية مفتوحة من أكتر من أسبوع: ${oldOpen.slice(0, 4).map(o => esc(o.no)).join("، ")}${oldOpen.length > 4 ? "…" : ""}</a>`);
  S.accounts.filter(a => a.kind === "custody" && (B[a.id]?.EGP || 0) > custodyLimit()).forEach(a => A.push(`<a href="#/acc/${a.id}">👛 عهدة <b>${esc(a.name)}</b> وصلت ${fmt(B[a.id].EGP)} ج (الحد ${fmt(custodyLimit())})</a>`));
  const lastClose = (S.closings || []).map(c => c.id).sort().pop();
  if (S.accounts.some(a => isMoney(a.kind)) && lastClose !== today()) A.push(`<a href="#/close">🧮 متعملش تقفيل الخزنة النهارده${lastClose ? ` — آخر تقفيل ${esc(lastClose)}` : ""}</a>`);
  if (!num(S.meta?.settings?.sarRate)) A.push(`<span>💱 اكتب سعر الريال تحت عشان الإجماليات تتحسب بالجنيه</span>`);
  return A;
}
async function saveSettings(patch) { await api.commit([{ col: "accMeta", id: "settings", data: patch, merge: true }]); S.meta = S.meta || {}; S.meta.settings = { ...(S.meta.settings || {}), ...patch }; }
// one snapshot per day of the financial position, so the past can be viewed later
async function saveSnapshot() {
  try {
    if (S.role !== "full" || !S.accounts.length) return;
    const B = balances(), P = position(B), rate = sarRate(), money = {};
    S.accounts.filter(a => isMoney(a.kind)).forEach(a => money[a.id] = { name: a.name, EGP: B[a.id]?.EGP || 0, SAR: B[a.id]?.SAR || 0 });
    await api.commit([{ col: "snapshots", id: today(), data: { date: today(), at: Date.now(), rate, cash: P.cash, in: P.in, out: P.out, net: P.net, netE: toE(P.net, rate), money, openOps: S.ops.filter(o => o.status !== "closed").length } }]);
  } catch (e) { }
}

/* ---------- home ---------- */
// columns for home tables according to the currency toggle
function curCols(E, Sr, cls = "") {
  const md = posMode(), rate = sarRate() || 13;
  if (md === "EGP") return `<td>${N(E, cls)}</td>`;
  if (md === "SAR") return `<td>${N(Sr, cls)}</td>`;
  return `<td>${E ? N(E, cls) : ""}</td><td>${Sr ? N(Sr, cls) : ""}</td><td><b>${N(E + Sr * rate, cls)}</b></td>`;
}
const curHead = () => posMode() === "EGP" ? "<th>جنيه</th>" : posMode() === "SAR" ? "<th>ريال</th>" : "<th>جنيه</th><th>ريال</th><th>الإجمالي بالجنيه</th>";
const curKeep = (E, Sr) => posMode() === "EGP" ? Math.abs(E) > 0.009 : posMode() === "SAR" ? Math.abs(Sr) > 0.009 : true;
const curVal = (E, Sr) => posMode() === "EGP" ? E : posMode() === "SAR" ? Sr : E + Sr * (sarRate() || 13);
function posMode() { if (S.posMode) return S.posMode; try { return localStorage.getItem("posMode") || "all"; } catch (e) { return "all"; } }
function viewHome() {
  const B = balances(), L = lastMoves(), m = monthOf(today()), E = entries();
  const open = S.ops.filter(o => o.status !== "closed");
  const sumF = (arr, f) => r2(arr.reduce((s, o) => s + (o.calc?.[f] || 0), 0));
  const money = S.accounts.filter(a => isMoney(a.kind));
  const bal = (id, c) => B[id]?.[c] || 0;
  const P = position(B), rate = sarRate();
  const cur = monthFigures(m, E), prev = monthFigures(prevMonth(m), E);
  const two = o => `${N(o.EGP)} ج${o.SAR ? `<br><small>${N(o.SAR)} ر</small>` : ""}`;
  const AL = alerts(B, L);
  $("#view").innerHTML = `<div class="row"><h1>الرئيسية</h1><span class="sp"></span><button class="btn" id="aiH">✨ إدخال بالكلام</button><a class="btn o" href="#/op/new">+ عملية جديدة</a><button class="btn g" id="nt">تحويل جديد</button><button class="btn g" id="nx">💱 تحويل عملة</button><button class="btn g" id="ne">📝 قيد عليه/له</button><button class="btn g" id="nsh">⚖️ زيادة / عجز</button></div>
  ${AL.length ? `<div class="card alerts"><h2>تنبيهات</h2>${AL.map(a => `<div>${a}</div>`).join("")}</div>` : ""}
  <div class="card"><div class="row"><h2 style="margin:0">المركز المالي دلوقتي</h2><span class="sp"></span><label style="margin:0">سعر الريال للتقارير</label><input id="rate" style="width:100px" inputmode="decimal" value="${rate || ""}"><button class="btn sm g" id="rateS">حفظ</button></div><br>
   <div class="tabs" id="pcm" style="margin:10px 0">${[["all", "الكل بالجنيه"], ["EGP", "جنيه بس"], ["SAR", "ريال بس"]].map(([k, t]) => `<button data-m="${k}" class="${posMode() === k ? "on" : ""}">${t}</button>`).join("")}</div>
   <div class="grid g4">
   ${(() => {
     const md = posMode(), v = o => md === "all" ? toE(o) : r2(o[md] || 0), u = md === "SAR" ? "ر" : "ج";
     const vals = { cash: v(P.cash), in: v(P.in), out: v(P.out) }, tot = Math.abs(vals.cash) + vals.in + vals.out || 1;
     const card = (k, title, cls) => { const pc = Math.round(Math.abs(vals[k]) / tot * 100); return `<div class="liq ${cls}"><div class="fill" style="height:${Math.max(4, pc)}%"></div><div class="lq"><span>${title}</span><b>${N(vals[k])} ${u}</b><em>${pc}%</em>${md === "all" ? `<small>${fmt(P[k].EGP)} ج + ${fmt(P[k].SAR)} ر</small>` : ""}</div></div>`; };
     return card("cash", "فلوس الشركة (خزن + بنوك + عهد)", "lb") + card("in", "لينا عند الناس", "lg") + card("out", "علينا للناس", "lr")
       + `<div class="stat" style="border-color:var(--b)"><span>صافي وضع الشركة (بالمستثمرين)</span><b style="font-size:28px">${N(v(P.net))} ${u}</b>${md === "all" ? `<small class="mut">${fmt(P.net.EGP)} ج + ${fmt(P.net.SAR)} ر</small>` : ""}</div>`;
   })()}
   ${P.inv.EGP || P.inv.SAR ? `<div class="stat"><span>حقوق المستثمرين (رأس مال + أرباح لسه متصرفتش)</span><b class="neg">${N(toE(P.inv))} ج</b></div>
   <div class="stat" style="border-color:var(--o)"><span>حق الشركة من غير المستثمرين</span><b>${N(toE(P.netOwn))} ج</b></div>` : ""}
  </div></div>
  <div class="card"><div class="row"><h2 style="margin:0">${monthName(m)}</h2><span class="mut">مقارنة بـ ${monthName(prev.m)}</span><span class="sp"></span><a href="#/reports">التقارير الكاملة ←</a></div><br>
   <div class="grid g4">
    <div class="stat"><span>البيع (${cur.n} عملية مقفولة)</span><b>${N(cur.sale)} ج</b>${pct(cur.sale, prev.sale)}</div>
    <div class="stat"><span>صافي ربح العمليات</span><b class="pos">${N(cur.net)} ج</b>${pct(cur.net, prev.net)}</div>
    <div class="stat"><span>المصاريف</span><b class="neg">${N(cur.exp)} ج</b>${pct(cur.exp, prev.exp)}</div>
    <div class="stat" style="border-color:var(--b)"><span>الربح النهائي بعد المصاريف</span><b class="${cur.final < 0 ? "neg" : "pos"}">${N(cur.final)} ج</b>${pct(cur.final, prev.final)}</div>
    <div class="stat"><span>عمليات مفتوحة (${open.length}) - ربح متوقع</span><b style="color:#a35d00">${N(r2(open.reduce((a, o) => a + netOf(o), 0)))} ج</b></div>
   </div></div>
  <div class="grid g2">
   <div class="card"><h2>الخزن والبنوك والعهد</h2>${money.length ? `<table><tr><th>الحساب</th><th>النوع</th>${curHead()}</tr>${money.filter(a => curKeep(bal(a.id, "EGP"), bal(a.id, "SAR"))).sort((a, b) => curVal(bal(b.id, "EGP"), bal(b.id, "SAR")) - curVal(bal(a.id, "EGP"), bal(a.id, "SAR"))).map(a => `<tr class="cl" data-a="${a.id}"><td>${esc(a.name)}</td><td class="mut">${KINDS[a.kind]}</td>${curCols(bal(a.id, "EGP"), bal(a.id, "SAR"))}</tr>`).join("")}<tr><th colspan="2">الإجمالي</th>${curCols(P.cash.EGP, P.cash.SAR).replace(/td>/g, "th>")}</tr></table>` : `<p class="mut">لسه مفيش حسابات خزنة أو بنك أو عهدة — حددها من صفحة الحسابات (تغيير النوع)</p>`}</div>
   <div class="card"><h2>عمليات مفتوحة</h2>${opsTable(open.slice(0, 8))}</div>
  </div>
  <div class="grid g2">${["in", "out"].map(side => {
    const sg = side === "in" ? 1 : -1, part = (v) => Math.max(0, sg * v);
    const L = S.accounts.filter(a => isPerson(a.kind)).map(a => ({ a, E: part(bal(a.id, "EGP")), Sr: part(bal(a.id, "SAR")) })).filter(x => (x.E > 0.009 || x.Sr > 0.009) && curKeep(x.E, x.Sr))
      .sort((x, y) => curVal(y.E, y.Sr) - curVal(x.E, x.Sr));
    return `<div class="card"><h2>${side === "in" ? "لينا عند الناس" : "علينا للناس"} <small class="mut">(${L.length})</small></h2>${L.length ? `<div class="tw" style="max-height:420px;overflow:auto"><table><tr><th>الحساب</th><th>النوع</th>${curHead()}</tr>${L.map(x => `<tr class="cl" data-a="${x.a.id}"><td>${esc(x.a.name)}</td><td class="mut">${KINDS[x.a.kind]}</td>${curCols(x.E, x.Sr, side === "in" ? "pos" : "neg")}</tr>`).join("")}
     <tr><th colspan="2">الإجمالي</th>${curCols(P[side].EGP, P[side].SAR).replace(/td>/g, "th>")}</tr></table></div>` : `<p class="mut">لا يوجد</p>`}</div>`;
  }).join("")}</div>
  <div class="card"><h2>آخر العمليات</h2>${opsTable([...S.ops].sort(byNew).slice(0, 10))}</div>`;
  bindRows(); $("#pcm").onclick = e => { const b = e.target.closest("button"); if (!b) return; try { localStorage.setItem("posMode", b.dataset.m); } catch (er) { } S.posMode = b.dataset.m; viewHome(); };
  $("#nt").onclick = () => transferModal(); $("#aiH").onclick = () => aiModal(); $("#nx").onclick = () => fxModal(); $("#ne").onclick = () => entryModal(); $("#nsh").onclick = () => shopModal();
  $("#rateS").onclick = () => { const v = num($("#rate").value); if (!v) return toast("اكتب سعر الريال"); saveSettings({ sarRate: v }).then(() => { toast("تم حفظ سعر الريال"); viewHome(); }).catch(e => toast(e.message)); };
}
// by close date (profit counts on the day the operation is closed); open ones by their date
const byClose = (a, b) => { const k = o => o.status === "closed" ? (o.closedDate || o.date || "") : (o.date || ""); return k(b).localeCompare(k(a)) || (b.no || "").localeCompare(a.no || ""); };
const byNew = (a, b) => (b.date || "").localeCompare(a.date || "") || (b.no || "").localeCompare(a.no || "");
// how much of this operation the customer paid inside it (per currency)
// payments linked to specific operations by transfers ("سداد عمليات")
let _stlRef = null, _stlMap = {};
function settledMap(skipTr) {
  if (!skipTr && _stlRef === S.transfers) return _stlMap;
  const M = {};
  S.transfers.forEach(t => { if (t.id === skipTr) return; (t.settles || []).forEach(x => { const m = M[x.opId] = M[x.opId] || { EGP: 0, SAR: 0, trs: [] }; m[x.cur] += num(x.amount); m.trs.push(t.no); }); });
  if (!skipTr) { _stlRef = S.transfers; _stlMap = M; }
  return M;
}
function payStatus(o, B, skipTr) {
  const due = { EGP: 0, SAR: 0 }, paid = { EGP: 0, SAR: 0 };
  (o.sales || []).filter(l => l.acc === o.customer).forEach(l => due[l.cur] += num(l.amount));
  (o.pays || []).filter(p => p.from === o.customer).forEach(p => paid[p.cur] += num(p.amount));
  const sm = settledMap(skipTr)[o.id]; if (sm) { paid.EGP += sm.EGP; paid.SAR += sm.SAR; }
  const rem = { EGP: r2(due.EGP - paid.EGP), SAR: r2(due.SAR - paid.SAR) };
  const anyDue = due.EGP || due.SAR, anyPaid = paid.EGP || paid.SAR;
  let st = !anyDue ? "none" : rem.EGP <= 0.01 && rem.SAR <= 0.01 ? "paid" : anyPaid ? "part" : "unpaid";
  // not paid inside the operation, but the customer's account overall doesn't owe us (prior credit / separate transfers)
  const cb = B && B[o.customer];
  if ((st === "part" || st === "unpaid") && cb && (cb.EGP || 0) <= 0.01 && (cb.SAR || 0) <= 0.01) st = "credit";
  const txt = st === "credit" ? "مغطاة من رصيده ✓" : st === "paid" ? "مدفوعة ✓" : st === "unpaid" ? "مش مدفوعة" : st === "part" ? `باقي ${[rem.EGP > 0.01 ? fmt(rem.EGP) + " ج" : "", rem.SAR > 0.01 ? fmt(rem.SAR) + " ر" : ""].filter(Boolean).join(" + ")}` : "—";
  return { due, paid, rem, st, txt, html: `<span class="tag ${st === "paid" || st === "credit" ? "closed" : st === "part" ? "open" : st === "unpaid" ? "late" : ""}">${txt}</span>` };
}
function opsTable(list) {
  if (!list.length) return `<p class="mut">لا توجد عمليات</p>`;
  const B = balances();
  return `<div class="tw"><table><tr><th>رقم القيد</th><th>التاريخ</th><th>النوع</th><th>العميل</th><th>الموظف</th><th>التفاصيل</th><th>البيع ج</th><th>صافي الربح</th><th>الدفع</th><th>الحالة</th></tr>
  ${list.map(o => `<tr class="cl" data-o="${o.id}"><td><b class="n">${esc(o.no)}</b></td><td class="n">${dtm(o.date, o.createdAt)}</td><td>${TYPES[o.type] || ""}</td><td>${esc(accName(o.customer))}</td><td>${esc(staffBy(o.staffId)?.name || "")}</td>
  <td>${esc([o.details?.pax, o.details?.pnr, o.details?.hotel].filter(Boolean).join(" · "))}${o.type === "umvisa" ? ` <button class="btn sm ${umPend(o) ? "o" : "g"}" data-umt="${o.id}" title="اضغط للتغيير">${umTag(o)}</button>` : ""}</td><td>${N(o.calc?.saleE)}</td><td>${N(netOf(o), netOf(o) < 0 ? "neg" : "pos")}${o.type === "svisa" && o.status !== "closed" && visaMiss(o) ? `<br><small class="mut">متوقع</small>` : ""}</td><td>${payStatus(o, B).html}</td>
  <td><span class="tag ${o.status === "closed" ? "closed" : "open"}">${o.status === "closed" ? "مقفولة" : "مفتوحة"}</span></td></tr>`).join("")}</table></div>`;
}
function bindRows(root = document) {
  $$("tr[data-o]", root).forEach(r => r.onclick = () => location.hash = "#/op/" + r.dataset.o);
  $$("[data-umt]", root).forEach(b => b.onclick = e => { e.stopPropagation(); const o = S.ops.find(x => x.id === b.dataset.umt); if (o) umToggle(o); });
  $$("tr[data-a]", root).forEach(r => r.onclick = () => location.hash = "#/acc/" + r.dataset.a);
}

/* ---------- ops list ---------- */
let opF = { q: "", st: "", ty: "", m: "" };
function viewOps() {
  $("#view").innerHTML = `<div class="row"><h1>العمليات</h1><span class="sp"></span><a class="btn o" href="#/op/new">+ عملية جديدة</a></div>
  <div class="card row">
   <div class="f" style="flex:2;min-width:200px"><label>بحث (رقم قيد، اسم، موبايل، PNR)</label><input id="q" value="${esc(opF.q)}"></div>
   <div class="f"><label>الحالة</label><select id="st"><option value="">الكل</option><option value="open">مفتوحة</option><option value="closed">مقفولة</option></select></div>
   <div class="f"><label>النوع</label><select id="ty"><option value="">الكل</option>${Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></div>
   <div class="f"><label>الشهر</label><input type="month" id="m" value="${opF.m}"></div>
  </div><div id="res"></div>`;
  $("#st").value = opF.st; $("#ty").value = opF.ty;
  const run = () => {
    opF = { q: $("#q").value.trim(), st: $("#st").value, ty: $("#ty").value, m: $("#m").value };
    const q = opF.q.toLowerCase();
    const list = S.ops.filter(o => (!opF.st || (o.status || "open") === opF.st) && (!opF.ty || o.type === opF.ty) && (!opF.m || monthOf(o.date) === opF.m)
      && (!q || [o.no, accName(o.customer), acc(o.customer)?.phone, ...Object.values(o.details || {})].join(" ").toLowerCase().includes(q))).sort(byNew);
    const t = list.reduce((s, o) => (s.s += o.calc?.saleE || 0, s.n += o.calc?.net || 0, s), { s: 0, n: 0 });
    $("#res").innerHTML = `<p class="mut">${list.length} عملية · بيع ${fmt(t.s)} ج · صافي ربح ${fmt(t.n)} ج</p>${opsTable(list)}`; bindRows($("#res"));
  };
  ["q", "st", "ty", "m"].forEach(i => $("#" + i).addEventListener("input", run)); run();
}

/* ---------- op form ---------- */
function viewOpForm(op) {
  if (op?.type === "svisa") return viewVisaForm(op);
  const isNew = !op;
  if (!op && S.draft) { op = S.draft; S.draft = null; }
  if (op && op.id && S.editDraft && S.editDraft.id === op.id) { op = S.editDraft; S.editDraft = null; }
  op = op ? structuredClone(op) : { type: "ticket", date: today(), status: "open", details: {}, sales: [{ cur: "EGP" }], costs: [{ cur: "EGP" }], comms: [], pays: [], files: [] };
  const newFiles = op.preFiles ? [...op.preFiles] : []; let removed = []; delete op.preFiles;
  const waId = op.waId; delete op.waId;
  let closedChk = op.status === "closed" || !!op.aiClosed; delete op.aiClosed;
  const v = $("#view");
  v.innerHTML = `<div id="dls">${datalists()}</div>
  <div class="row"><h1>${isNew ? "عملية جديدة" : "تعديل عملية " + esc(op.no)}</h1><span class="sp"></span>${isNew ? `<button type="button" class="btn o" id="aiB">✨ اكتب العملية بالكلام</button>` : ""}<a class="btn g" href="${isNew ? "#/ops" : "#/op/" + op.id}">إلغاء</a></div>
  <form id="fm" class="layout" autocomplete="off"><div>
   <div class="card"><div class="grid g4">
    <div><label>نوع العملية</label><select name="type">${Object.entries(TYPES).filter(([k]) => k !== "shop" || op.type === k).map(([k, t]) => `<option value="${k}" ${op.type === k ? "selected" : ""}>${t}</option>`).join("")}</select></div>
    <div><label>التاريخ</label><input type="date" name="date" value="${esc(op.date)}"></div>
    <div style="grid-column:span 2"><label>العميل (اسم أو موبايل) — مش موجود؟ اكتب الاسم وهيتعمل حساب</label>${pickerHTML("customer", op.customer, "customer,company,supplier", "ابحث باسم العميل أو رقمه…")}</div>
   </div><br><div class="grid g4" id="det"></div></div>
   <div class="card"><div class="grid g4">
    <div><label>سعر الريال للبيع (معامل البيع)</label><input name="saleRate" inputmode="decimal" value="${op.saleRate || ""}" placeholder="مثلاً 13.25"></div>
    <div><label>سعر الريال للشراء (معامل الشراء)</label><input name="buyRate" inputmode="decimal" value="${op.buyRate || ""}" placeholder="مثلاً 13.10"></div>
   </div></div>
   <div class="lines"><h3>سعر البيع <button type="button" class="add" data-add="sales">+</button><small class="mut">على مين — عملة — مبلغ</small></h3><div id="sales"></div></div>
   <div class="lines"><h3>التكلفة <button type="button" class="add" data-add="costs">+</button><small class="mut">من مين (مورد/طيران/وكيل) — عملة — مبلغ</small></h3><div id="costs"></div></div>
   <div class="lines"><h3>الموظف المسؤول عن الحجز</h3><div class="grid g4"><div><select name="staffId">${staffOpts(op.staffId ?? (op.id ? "" : myStaff()?.id), "— من غير موظف —")}</select></div></div>
    <h3 style="margin-top:10px">نصيب لموظف تاني <button type="button" class="add" data-add="splits">+</button><small class="mut">نسبة من ربح الحجز أو مبلغ ثابت — بيتخصم من نصيب الموظف المسؤول</small></h3><div id="splits"></div></div>
   <div class="lines"><h3>عمولات خارجية <button type="button" class="add" data-add="comms">+</button><small class="mut">شركة/وسيط/شريك برا الموظفين — بتتخصم من ربح الشركة</small></h3><div id="comms"></div></div>
   <div class="lines"><h3>تحويلات/مدفوعات في العملية <button type="button" class="add" data-add="pays">+</button><small class="mut">مثلاً من العميل إلى الخزينة، أو من البنك إلى المورد</small></h3><div id="pays"></div></div>
   <div class="card"><label>صور الإيصالات / المرفقات</label><input type="file" id="fl" accept="image/*,application/pdf" multiple><br><br><div class="thumbs" id="th"></div>
   <br><label>ملاحظات</label><textarea name="opnote" rows="2">${esc(op.note || "")}</textarea></div>
  </div>
  <div><div class="card sum" id="sum"></div></div></form>`;
  const fm = $("#fm"); bindPickers(fm);
  if ($("#aiB")) $("#aiB").onclick = () => aiModal();
  if (op.aiNote) { $("#fm").insertAdjacentHTML("beforebegin", `<div class="warn">✨ البيانات دي اتملت بالذكاء الاصطناعي — راجعها قبل الحفظ. الأسماء اللي عليها "حساب جديد" هيتعملها حساب تلقائي.${op.aiNote !== true ? "<br>" + esc(op.aiNote) : ""}</div>`); delete op.aiNote; S.dirty = true; }
  const Q = n => fm.querySelector(`[name=${n}]`);
  const lineHTML = (k, l = {}) => {
    const cur = n => `<div><label>العملة</label><select name="cur">${["EGP", "SAR"].map(c => `<option value="${c}" ${(l[n] || "EGP") === c ? "selected" : ""}>${CUR[c]}</option>`).join("")}</select></div>`;
    const X = `<button type="button" class="x" title="حذف">✕</button>`;
    if (k === "sales") return `<div class="ln s" data-k="sales"><div><label>على حساب</label>${pickerHTML("acc", l.acc || pid(Q("customer")) || (Q("customer")?.value ? "new:" + Q("customer").value : ""), "customer,company,supplier")}</div>${cur("cur")}<div><label>المبلغ</label><input name="amount" inputmode="decimal" value="${l.amount ?? ""}"></div><div><label>بيان</label><input name="note" value="${esc(l.note || "")}"></div>${X}</div>`;
    if (k === "costs") return `<div class="ln s" data-k="costs"><div><label>المورد</label>${pickerHTML("acc", l.acc, "supplier,expense,company,customer")}</div>${cur("cur")}<div><label>المبلغ</label><input name="amount" inputmode="decimal" value="${l.amount ?? ""}"></div><div><label>بيان</label><input name="note" value="${esc(l.note || "")}"></div>${X}</div>`;
    if (k === "splits") return `<div class="ln c" data-k="splits"><div><label>الموظف</label><select name="sid">${staffOpts(l.sid)}</select></div><div><label>النوع</label><select name="mode"><option value="profit" ${l.mode !== "fixed" ? "selected" : ""}>% من ربح الحجز</option><option value="fixed" ${l.mode === "fixed" ? "selected" : ""}>مبلغ ثابت</option></select></div><div><label>القيمة</label><input name="value" inputmode="decimal" value="${l.value ?? ""}"></div><div></div><div><label>= نصيبه</label><input name="calc" disabled></div><button type="button" class="x" title="حذف">✕</button></div>`;
    if (k === "comms") return `<div class="ln c" data-k="comms"><div><label>لمين</label>${pickerHTML("acc", l.acc, "partner,company,supplier,customer")}</div><div><label>نوع العمولة</label><select name="mode">${Object.entries(MODES).map(([m, t]) => `<option value="${m}" ${(l.mode || "profit") === m ? "selected" : ""}>${t}</option>`).join("")}</select></div><div><label>القيمة (% أو مبلغ)</label><input name="value" inputmode="decimal" value="${l.value ?? ""}"></div>${cur("cur")}<div><label>= بالجنيه</label><input name="calc" disabled></div>${X}</div>`;
    return `<div class="ln p" data-k="pays" data-fx><div><label>من حساب</label>${pickerHTML("from", l.from || pid(Q("customer")) || (Q("customer")?.value ? "new:" + Q("customer").value : ""), "")}</div><div><label>إلى حساب</label>${pickerHTML("to", l.to, "")}</div>${cur("cur")}<div><label>المبلغ</label><input name="amount" inputmode="decimal" value="${l.amount ?? ""}"></div>
     <div><label>يوصل بعملة</label><select name="toCur"><option value="">نفس العملة</option>${["EGP", "SAR"].map(c => `<option value="${c}" ${l.toCur === c ? "selected" : ""}>${CUR[c]}</option>`).join("")}</select></div><div><label>سعر الريال</label><input name="xRate" inputmode="decimal" value="${l.xRate || ""}" placeholder="جنيه/ريال"></div><div><label>المبلغ الواصل</label><input name="toAmount" inputmode="decimal" value="${l.toAmount || ""}"></div>${X}</div>`;
  };
  const addLine = (k, l) => { $("#" + k).insertAdjacentHTML("beforeend", lineHTML(k, l)); if (k === "pays") fxCalc($("#pays").lastElementChild, "init"); };
  ["sales", "costs", "comms", "pays", "splits"].forEach(k => (op[k] || []).forEach(l => addLine(k, l)));
  fxWire($("#pays"));
  const drawDet = () => { const t = Q("type").value; const old = readDet(); $("#det").innerHTML = DETAILS[t].map(([k, lb, ty]) => `<div><label>${lb}</label><input name="d_${k}" type="${ty || "text"}" value="${esc(old[k] ?? op.details?.[k] ?? "")}"></div>`).join("") + (t === "umvisa" ? `<div><label>حالة التأشيرة</label><select name="d_issued"><option value="">✅ صدرت</option><option value="no" ${(old.issued ?? op.details?.issued) === "no" ? "selected" : ""}>⏳ لم تصدر بعد</option></select></div>` : ""); };
  const readDet = () => Object.fromEntries($$("[name^=d_]", fm).map(i => [i.name.slice(2), i.value.trim()]).filter(([, v]) => v));
  drawDet();
  Q("type").onchange = () => { if (Q("type").value !== "svisa") return drawDet(); if (!isNew) { toast("نوع العملية مش بيتغير لتأشيرة سعودي بعد الحفظ — افتح عملية جديدة"); Q("type").value = op.type; return; } S.dirty = false; viewVisaForm({ date: Q("date").value || today(), details: { pax: $("[name=d_pax]", fm)?.value || "", mobile: $("[name=d_mobile]", fm)?.value || "" } }); };
  const read = () => {
    const rows = k => $$(`#${k} .ln`).map(r => {
      const g = n => r.querySelector(`[name=${n}]`);
      if (k === "pays") return { from: pid(g("from")), to: pid(g("to")), cur: g("cur").value, amount: num(g("amount").value), toCur: g("toCur").value || "", toAmount: num(g("toAmount").value), xRate: num(g("xRate").value) };
      if (k === "comms") return { acc: pid(g("acc")), mode: g("mode").value, value: num(g("value").value), cur: g("cur").value };
      if (k === "splits") return { sid: g("sid").value, mode: g("mode").value, value: num(g("value").value) };
      return { acc: pid(g("acc")), cur: g("cur").value, amount: num(g("amount").value), note: g("note").value.trim() };
    });
    return { ...op, staffId: Q("staffId").value, splits: rows("splits").filter(x => x.sid && x.value), type: Q("type").value, date: Q("date").value || today(), customer: pid(Q("customer")), details: readDet(), saleRate: num(Q("saleRate").value), buyRate: num(Q("buyRate").value), note: Q("opnote").value.trim(), sales: rows("sales"), costs: rows("costs"), comms: rows("comms"), pays: rows("pays") };
  };
  const drawSum = () => {
    const o = read(), c = calcOp(o);
    $$("#comms .ln").forEach((r, i) => r.querySelector("[name=calc]").value = fmt(c.comms[i]?.amountEGP || 0));
    $$("#splits .ln").forEach(r => { const v = num(r.querySelector("[name=value]").value); r.querySelector("[name=calc]").value = fmt(r.querySelector("[name=mode]").value === "fixed" ? v : c.net * v / 100); });
    $$("#comms .ln").forEach(r => r.querySelector("[name=cur]").parentElement.style.visibility = r.querySelector("[name=mode]").value === "fixed" ? "" : "hidden");
    const paid = { EGP: 0, SAR: 0 }; o.pays.forEach(p => { if (p.from && p.from === o.customer) paid[p.cur] += p.amount; });
    $("#sum").innerHTML = `<h2>ملخص العملية</h2>
     <div><span>البيع جنيه</span>${N(c.sale.EGP)}</div><div><span>البيع ريال</span>${N(c.sale.SAR)}</div>
     <div><span>التكلفة جنيه</span>${N(c.cost.EGP)}</div><div><span>التكلفة ريال</span>${N(c.cost.SAR)}</div>
     <div><span>إجمالي البيع بالجنيه</span><b>${N(c.saleE)}</b></div><div><span>إجمالي التكلفة بالجنيه</span><b>${N(c.costE)}</b></div>
     <div class="big"><span>الربح</span>${N(c.profit, c.profit < 0 ? "neg" : "pos")}</div>
     <div><span>العمولات</span>${N(c.commT)}</div>
     <div class="big"><span>صافي الربح</span>${N(c.net, c.net < 0 ? "neg" : "pos")}</div>
     ${staffShares(o, c.net).map(sh => `<div><span>نصيب ${esc(staffBy(sh.sid)?.name || "")}</span>${N(sh.amount)}</div>`).join("")}
     ${o.customer ? `<div><span>حالة الدفع</span>${payStatus(o).html}</div>` : ""}
     ${o.customer ? `<div><span>العميل دفع في العملية</span><span>${fmt(paid.EGP)} ج${paid.SAR ? " / " + fmt(paid.SAR) + " ر" : ""}</span></div>` : ""}
     ${c.warn.map(w => `<div class="warn">${w}</div>`).join("")}
     <br><label style="display:flex;gap:8px;align-items:center;color:var(--tx)"><input type="checkbox" id="cls" style="width:auto" ${closedChk ? "checked" : ""}> العملية خلصت (اقفلها ونزل الربح)</label><br>
     <button type="button" class="btn" id="save" style="width:100%">حفظ العملية</button>
     <button type="button" class="btn g" id="saveP" style="width:100%;margin-top:8px">حفظ وطباعة إيصال</button>`;
    $("#cls").onchange = e => { closedChk = e.target.checked; S.dirty = true; };
    $("#save").onclick = () => save(false); $("#saveP").onclick = () => save(true);
  };
  fm.addEventListener("input", () => { S.dirty = true; drawSum(); });
  fm.addEventListener("click", e => {
    if (e.target.dataset.add) { addLine(e.target.dataset.add, e.target.dataset.add === "sales" ? { acc: pid(Q("customer")) } : {}); drawSum(); }
    if (e.target.classList.contains("x")) { e.target.closest(".ln").remove(); S.dirty = true; drawSum(); }
  });
  // customer -> fill sale lines without account
  Q("customer").addEventListener("change", () => setTimeout(() => {
    const id = pid(Q("customer")), a = acc(id), txt = Q("customer").value.trim();
    if (!id) { if (txt) $$("#sales [name=acc]").forEach(i => { if (!i.dataset.id && !i.value) { i.value = txt; i.closest(".pk").setAttribute("data-new", ""); } }); drawSum(); return; }
    $$("#sales [name=acc]").forEach(i => { if (!i.dataset.id) { i.dataset.id = id; i.value = accLabel(a); i.closest(".pk").removeAttribute("data-new"); } });
    if (a?.phone && !$("[name=d_mobile]", fm)?.value) { const m = $("[name=d_mobile]", fm); if (m) m.value = a.phone; }
    if (a && !$("[name=d_pax]", fm)?.value && a.kind === "customer") { const p = $("[name=d_pax]", fm); if (p) p.value = a.name; }
    drawSum();
  }, 0));
  const drawFiles = () => {
    $("#th").innerHTML = (op.files || []).filter(f => !removed.includes(f.id)).map(f => `<div class="t" data-f="${f.id}">📎 ${esc(f.name)}<button type="button" data-rm="${f.id}">✕</button></div>`).join("")
      + newFiles.map((f, i) => `<div class="t">${f.data.startsWith("data:image") ? `<img src="${f.data}">` : "📄 " + esc(f.name)}<button type="button" data-rn="${i}">✕</button></div>`).join("");
  };
  $("#th").onclick = e => { if (e.target.dataset.rm) removed.push(e.target.dataset.rm); if (e.target.dataset.rn) newFiles.splice(+e.target.dataset.rn, 1); drawFiles(); };
  $("#fl").onchange = async e => { for (const f of e.target.files) { try { newFiles.push({ name: f.name, data: await compress(f) }); } catch (er) { toast(er.message); } } e.target.value = ""; S.dirty = true; drawFiles(); };
  drawFiles(); drawSum();

  let busy = false;
  async function save(print) {
    if (busy) return;
    try { await createPending(fm, i => i.name === "customer" ? ($("[name=d_mobile]", fm)?.value || "") : ""); } catch (e) { return toast("تعذر إنشاء الحساب: " + e.message); }
    const o = read();
    o.sales = o.sales.filter(l => l.amount); o.costs = o.costs.filter(l => l.amount); o.comms = o.comms.filter(l => l.acc && l.value); o.pays = o.pays.filter(p => p.amount);
    if (!o.customer && o.type !== "shop") return toast("اختار العميل");
    if (!o.sales.length) return toast("اكتب سعر البيع");
    if (o.sales.some(l => !l.acc) || o.costs.some(l => !l.acc)) return toast("كل سطر بيع/تكلفة لازم يكون عليه حساب");
    if (o.pays.some(p => !p.from || !p.to || p.from === p.to)) return toast("التحويل لازم يكون من حساب إلى حساب مختلف");
    if (o.pays.some(p => p.toCur && p.toCur !== p.cur && !p.toAmount)) return toast("اكتب المبلغ الواصل بالعملة التانية");
    const c = calcOp(o); if (c.warn.length) return toast(c.warn[0]);
    if (o.type === "ticket" && !newFiles.length && !(op.files || []).some(f => !removed.includes(f.id))) return toast("لازم ترفع صورة التذكرة أو ملفها (PDF) قبل الحفظ");
    busy = true; $("#save").textContent = "جاري الحفظ…";
    try {
      const id = op.id || api.newId("ops");
      if (!o.no) o.no = await api.nextNo("op");
      const closed = $("#cls").checked;
      o.status = closed ? "closed" : "open";
      o.closedDate = closed ? (op.status === "closed" && op.closedDate ? op.closedDate : today()) : "";
      o.calc = { saleE: c.saleE, costE: c.costE, profit: c.profit, commT: c.commT, net: c.net, sale: c.sale, cost: c.cost, comms: c.comms };
      stampStaff(o);
      const W = [];
      const files = (op.files || []).filter(f => !removed.includes(f.id));
      removed.forEach(fid => W.push({ col: "accFiles", id: fid, del: true }));
      for (const f of newFiles) { const fid = api.newId("accFiles"); files.push({ id: fid, name: f.name }); W.push({ col: "accFiles", id: fid, data: { data: f.data, name: f.name, opId: id, ts: Date.now() } }); }
      o.files = files;
      W.forEach(w => { if (w.col === "accFiles" && !w.del) w.data.staffEmails = o.staffEmails; });
      files.forEach(f => { if (!W.some(w => w.id === f.id)) W.push({ col: "accFiles", id: f.id, data: { staffEmails: o.staffEmails }, merge: true }); });
      (op.commIds || []).forEach(cid => W.push({ col: "comms", id: cid, del: true }));
      o.commIds = c.comms.map((cm, i) => `${id}_${i}`);
      c.comms.forEach((cm, i) => W.push({ col: "comms", id: `${id}_${i}`, data: commMirror(o, cm, id) }));
      o.updatedAt = Date.now(); o.updatedBy = S.email; o.createdAt = op.createdAt || Date.now(); o.createdBy = op.createdBy || S.email;
      delete o.id;
      W.unshift({ col: "ops", id, data: o });
      await api.commit(W);
      S.dirty = false; toast(`تم حفظ العملية ${o.no}`); if (waId) waDone(waId, o.no);
      const saved = { id, ...o }; S.ops = S.ops.filter(x => x.id !== id).concat([saved]);
      location.hash = "#/op/" + id;
      if (print) setTimeout(() => printOpReceipt(saved), 300);
      else if (o.type === "ticket" && newFiles.length) setTimeout(() => tripsFromTicket(saved, newFiles.map(f => f.data)), 400);
    } catch (e) { toast("لم يتم الحفظ: " + e.message); }
    busy = false; if ($("#save")) $("#save").textContent = "حفظ العملية";
  }
}
function commMirror(o, cm, id) {
  const a = acc(cm.acc) || {};
  return { email: (a.email || "").toLowerCase(), acc: cm.acc, accName: a.name || "", opId: id, opNo: o.no, type: o.type, date: o.date, amountEGP: cm.amountEGP, mode: cm.mode, value: cm.value, status: o.status, closedDate: o.closedDate || "" };
}
async function compress(file, maxSide = 1600) {
  if (file.type === "application/pdf") {
    if (file.size > 700000) throw new Error("ملف PDF أكبر من 700KB — ارفعه كصورة");
    return await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
  }
  const img = await createImageBitmap(file); let w = img.width, h = img.height; const M = maxSide;
  if (Math.max(w, h) > M) { const k = M / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const x = cv.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
  let q = .82, d; do { d = cv.toDataURL("image/jpeg", q); q -= .12; } while (d.length > 850000 && q > .2);
  if (d.length > 950000) throw new Error("الصورة كبيرة جداً");
  return d;
}

/* ---------- ticket -> customer reminders (trips in the رحلات النسيم app) ---------- */
const AIRPORT_TZ = { CAI: "Africa/Cairo", HBE: "Africa/Cairo", SPX: "Africa/Cairo", HRG: "Africa/Cairo", SSH: "Africa/Cairo", LXR: "Africa/Cairo", ASW: "Africa/Cairo", ATZ: "Africa/Cairo", HMB: "Africa/Cairo", RMF: "Africa/Cairo", ALY: "Africa/Cairo",
  JED: "Asia/Riyadh", RUH: "Asia/Riyadh", MED: "Asia/Riyadh", DMM: "Asia/Riyadh", TIF: "Asia/Riyadh", AHB: "Asia/Riyadh", ELQ: "Asia/Riyadh", TUU: "Asia/Riyadh", YNB: "Asia/Riyadh", GIZ: "Asia/Riyadh", HAS: "Asia/Riyadh", AJF: "Asia/Riyadh", ULH: "Asia/Riyadh", HOF: "Asia/Riyadh", NUM: "Asia/Riyadh",
  DXB: "Asia/Dubai", AUH: "Asia/Dubai", SHJ: "Asia/Dubai", DWC: "Asia/Dubai", RKT: "Asia/Dubai", KWI: "Asia/Kuwait", DOH: "Asia/Qatar", BAH: "Asia/Bahrain", MCT: "Asia/Muscat", AMM: "Asia/Amman", IST: "Europe/Istanbul", SAW: "Europe/Istanbul", BEY: "Asia/Beirut",
  KUL: "Asia/Kuala_Lumpur", BKK: "Asia/Bangkok", CMN: "Africa/Casablanca", TUN: "Africa/Tunis", KRT: "Africa/Khartoum", LHR: "Europe/London", CDG: "Europe/Paris", FCO: "Europe/Rome", TAS: "Asia/Tashkent", ALA: "Asia/Almaty" };
const validTz = z => { try { new Intl.DateTimeFormat("en", { timeZone: z }); return !!z; } catch (_) { return false; } };
function tzOff(ts, tz) { const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ts)); const g = t => +p.find(x => x.type === t).value; return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second")) - ts; }
function localUtc(date, time, tz) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !/^\d{1,2}:\d{2}$/.test(time || "")) return null;
  const [y, m, d] = date.split("-").map(Number), [h, mi] = time.split(":").map(Number), guess = Date.UTC(y, m - 1, d, h, mi);
  return guess - tzOff(guess - tzOff(guess, tz), tz);
}
function waPhone(raw) {
  let p = String(raw || "").replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660).replace(/[^\d+]/g, "");
  if (p.startsWith("+")) p = p.slice(1); if (p.startsWith("00")) p = p.slice(2);
  if (/^01\d{9}$/.test(p)) p = "20" + p.slice(1); else if (/^05\d{8}$/.test(p)) p = "966" + p.slice(1);
  return /^\d{10,15}$/.test(p) ? p : "";
}
const TICKET_PROMPT = today0 => `These file(s) are an airline e-ticket / itinerary for ONE booking of an Egyptian travel agency (English or Arabic, image or PDF).
Return ONLY one JSON object:
{"passengers":[string],"segments":[{"airline":"airline name as printed","flightNo":"e.g. NP231","from":"IATA","to":"IATA","depDate":"YYYY-MM-DD","depTime":"HH:MM","arrDate":"YYYY-MM-DD","arrTime":"HH:MM","terminal":"departure terminal as printed, else empty","bag":"checked baggage allowance as printed, e.g. 30 كجم or 2 قطعة × 23 كجم, else empty","pnr":"booking reference / PNR"}]}
Rules: one segment per flight leg (outbound, connections, return) in travel order. Times are 24h LOCAL times exactly as printed. Convert city/airport names to IATA (Cairo=CAI, Jeddah=JED, Madinah=MED, Riyadh=RUH, Dammam=DMM, Dubai=DXB, Sharjah=SHJ, Borg El Arab=HBE, Sphinx=SPX). Write kg as كجم. Never guess: use "" when not visible. If the year is missing, use the next future date after ${today0}. Don't repeat the same flight twice.`;
async function tripsFromTicket(o, datas) {
  datas = (datas || []).filter(d => /^data:(image\/|application\/pdf)/.test(d));
  if (!datas.length) return;
  const owner = (staffBy(o.staffId)?.email || "").toLowerCase() || S.email, ownerName = staffBy(o.staffId)?.name || "";
  const phone0 = o.details?.mobile || acc(o.customer)?.phone || "";
  modal(`<h2>🔔 تذكيرات العميل — ${esc(o.no || "")}</h2><p id="trst" class="mut">بنقرا التذكرة أوتوماتيك… استنى ثواني</p><div id="trbox"></div>`, async (m, close) => {
    let segs = [], pax = [];
    try {
      const raw = await api.ai([{ text: TICKET_PROMPT(today()) }, ...datas.slice(0, 6).map(d => ({ inlineData: { mimeType: d.slice(5, d.indexOf(";")), data: d.split(",")[1] } }))]);
      const j = JSON.parse(String(raw).trim().replace(/^```(?:json)?/i, "").replace(/```$/, ""));
      segs = (j.segments || []).map(x => ({ ...x, from: String(x.from || "").toUpperCase().slice(0, 3), to: String(x.to || "").toUpperCase().slice(0, 3), flightNo: String(x.flightNo || "").replace(/\s+/g, "").toUpperCase(), pnr: String(x.pnr || "").toUpperCase() }));
      pax = (j.passengers || []).filter(Boolean);
      $("#trst", m).textContent = segs.length ? "راجع البيانات (من صورة التذكرة) وعدّل لو فيه حاجة غلط، وبعدين احفظ." : "مالقيناش رحلات في الملف. ضيفها بإيدك.";
    } catch (e) { $("#trst", m).textContent = "ماقدرناش نقرا التذكرة أوتوماتيك — اكتب البيانات بإيدك. (" + (e.message || e) + ")"; }
    if (!segs.length) segs = [{ airline: o.details?.airline || "", pnr: o.details?.pnr || "", depDate: o.details?.travelDate || "" }];
    const row = (x = {}) => `<div class="trs card" style="padding:8px;margin:6px 0"><div class="grid g4">
      <div><label>شركة الطيران</label><input name="airline" value="${esc(x.airline || "")}"></div><div><label>رقم الرحلة</label><input name="flightNo" value="${esc(x.flightNo || "")}" style="text-transform:uppercase"></div><div><label>PNR</label><input name="pnr" value="${esc(x.pnr || o.details?.pnr || "")}" style="text-transform:uppercase"></div>
      <div><label>من (كود المطار)</label><input name="from" value="${esc(x.from || "")}" maxlength="3" style="text-transform:uppercase"></div><div><label>إلى</label><input name="to" value="${esc(x.to || "")}" maxlength="3" style="text-transform:uppercase"></div><div><label>المبنى</label><input name="terminal" value="${esc(x.terminal || "")}"></div>
      <div><label>تاريخ الإقلاع</label><input name="depDate" type="date" value="${esc(x.depDate || "")}"></div><div><label>ساعة الإقلاع (محلي)</label><input name="depTime" type="time" value="${esc(x.depTime || "")}"></div><div><label>الشنط المسجلة</label><input name="bag" value="${esc(x.bag || "")}" placeholder="30 كجم"></div>
      <div><label>تاريخ الهبوط</label><input name="arrDate" type="date" value="${esc(x.arrDate || x.depDate || "")}"></div><div><label>ساعة الهبوط (محلي)</label><input name="arrTime" type="time" value="${esc(x.arrTime || "")}"></div><div style="align-self:end"><button type="button" class="btn g sm trx">✕ حذف الرحلة</button></div></div></div>`;
    $("#trbox", m).innerHTML = `<div class="grid g2"><div><label>اسم العميل</label><input id="trn" value="${esc(o.details?.pax || pax[0] || accName(o.customer) || "")}"></div><div><label>واتساب العميل</label><input id="trp" inputmode="tel" value="${esc(phone0)}"></div></div>
      <div id="trl">${segs.map(row).join("")}</div><button type="button" class="btn g" id="tradd">+ رحلة</button>
      <p class="mut">التذكيرات (10 الصبح اليوم اللي قبل الرحلة · وقت الحضور قبل الإقلاع بـ 4 ساعات · وصلت بالسلامة) هتوصل لـ <b>${esc(ownerName || owner)}</b> في تطبيق رحلات النسيم وعلى الإيميل.</p>
      <div class="row"><button class="btn" id="trsv">احفظ التذكيرات</button><button class="btn g" id="trcl">بعدين</button></div>`;
    $("#trl", m).onclick = e => { if (e.target.classList.contains("trx")) e.target.closest(".trs").remove(); };
    $("#tradd", m).onclick = () => $("#trl", m).insertAdjacentHTML("beforeend", row());
    $("#trcl", m).onclick = close;
    $("#trsv", m).onclick = async () => {
      const name = $("#trn", m).value.trim(), phone = waPhone($("#trp", m).value);
      const items = $$("#trl .trs", m).map(r => Object.fromEntries([...r.querySelectorAll("input")].map(i => [i.name, i.value.trim()])));
      if (!items.length) return toast("مفيش رحلات");
      for (const it of items) { if (!it.from || !it.to || !it.depDate || !it.depTime) return toast("كل رحلة محتاجة: من، إلى، تاريخ وساعة الإقلاع"); }
      if ($("#trp", m).value.trim() && !phone) return toast("رقم الواتساب مش مظبوط");
      const W = (o.tripIds || []).map(t => ({ col: "trips", id: t, del: true })), ids = [], group = "op-" + o.id;
      items.sort((a, b) => (a.depDate + a.depTime).localeCompare(b.depDate + b.depTime)).forEach(it => {
        const from = it.from.toUpperCase(), to = it.to.toUpperCase(), fromTz = AIRPORT_TZ[from] || "Africa/Cairo", toTz = AIRPORT_TZ[to] || fromTz;
        const depUtc = localUtc(it.depDate, it.depTime, fromTz); let arrUtc = it.arrTime ? localUtc(it.arrDate || it.depDate, it.arrTime, toTz) : null;
        if (arrUtc && arrUtc < depUtc) arrUtc += 86400e3;
        const id = api.newId("trips"); ids.push(id);
        W.push({ col: "trips", id, data: { kind: "flight", name: name || "عميل", phone, type: "", ref: it.pnr.toUpperCase(), pnr: it.pnr.toUpperCase(), from, to, airline: it.airline, flightNo: it.flightNo.replace(/\s+/g, "").toUpperCase(),
          place: "", city: "", address: "", companions: "", fromTz, toTz, depDate: it.depDate, depTime: it.depTime, arrDate: it.arrDate || it.depDate, arrTime: it.arrTime, depUtc, arrUtc, terminal: it.terminal, bag: it.bag,
          ticketIds: [], accFileIds: (o.files || []).map(f => f.id), group, opId: o.id, opNo: o.no || "", createdAt: Date.now(), createdBy: owner, enteredBy: S.email, sent: {}, notified: {} } });
      });
      const f = items[0], det = { ...(o.details || {}) };
      if (!det.pnr && f.pnr) det.pnr = f.pnr.toUpperCase();
      if (!det.airline && f.airline) det.airline = f.airline;
      if (!det.travelDate) det.travelDate = f.depDate;
      if (!det.route) det.route = items.map(x => x.from.toUpperCase()).concat(items[items.length - 1].to.toUpperCase()).join(" / ");
      if (!det.mobile && phone) det.mobile = $("#trp", m).value.trim();
      if (!det.pax && name) det.pax = name;
      W.push({ col: "ops", id: o.id, data: { tripIds: ids, tripsFor: ownerName || owner, details: det, updatedAt: Date.now() }, merge: true });
      $("#trsv", m).disabled = true;
      try {
        await api.commit(W);
        const x = S.ops.find(y => y.id === o.id); if (x) Object.assign(x, { tripIds: ids, tripsFor: ownerName || owner, details: det });
        toast(`✅ اتعملت تذكيرات ${ids.length} ${ids.length === 1 ? "رحلة" : "رحلات"}`); close(); if (location.hash === "#/op/" + o.id) route(true);
      } catch (e) { $("#trsv", m).disabled = false; toast(/permission/i.test(e.message) ? "التذكيرات ماتحفظتش: محتاجين نحدّث قواعد Firebase (قولي)" : "ماتحفظش: " + e.message); }
    };
  });
}

/* ---------- op view ---------- */
function viewOp(id) {
  const o = S.ops.find(x => x.id === id);
  if (!o) { $("#view").innerHTML = `<p>العملية غير موجودة. <a href="#/ops">رجوع</a></p>`; return; }
  const c = calcOp(o), cust = acc(o.customer) || {};
  const dl = DETAILS[o.type] || [];
  const lines = (arr, who) => arr?.length ? `<table><tr><th>${who}</th><th>العملة</th><th>المبلغ</th><th>بيان</th></tr>${arr.map(l => `<tr><td><a href="#/acc/${l.acc}">${esc(accName(l.acc))}</a></td><td>${CUR[l.cur]}</td><td>${N(l.amount)}</td><td>${esc(l.note || "")}</td></tr>`).join("")}</table>` : `<p class="mut">—</p>`;
  $("#view").innerHTML = `<div class="row"><h1>عملية ${esc(o.no)} — ${TYPES[o.type]}</h1><span class="tag ${o.status === "closed" ? "closed" : "open"}">${o.status === "closed" ? "مقفولة " + esc(o.closedDate || "") : "مفتوحة"}</span><span class="sp"></span>
   <a class="btn" href="#/op/${o.id}/edit">تعديل</a><button class="btn g" id="onote">💬 منشن موظف</button><button class="btn o" id="tg">${o.status === "closed" ? "إعادة فتح" : "قفل العملية ونزول الربح"}</button>${(() => { const st = payStatus(o).st; return st === "unpaid" || st === "part" ? `<button class="btn" id="pay">💵 تسجيل سداد</button>` : ""; })()}<button class="btn g" id="pr">طباعة إيصال</button><button class="btn red" id="dl">حذف</button></div>
  ${opNotesHTML(o.id)}<div class="layout"><div>
   <div class="card"><div class="kv"><div><span>التاريخ والوقت</span>${dtm(o.date, o.createdAt)}${o.closedDate ? ` <small class="mut">· اتقفلت ${esc(o.closedDate)}</small>` : ""}</div><div><span>العميل</span><a href="#/acc/${o.customer}">${esc(cust.name || "—")}</a></div><div><span>موبايل العميل</span><span class="n">${esc(cust.phone || "")}</span></div>
   ${dl.filter(([k]) => o.details?.[k]).map(([k, lb]) => `<div><span>${lb}</span><b>${esc(o.details[k])}</b></div>`).join("")}
   ${o.type === "umvisa" ? `<div><span>حالة التأشيرة</span><b style="color:${umPend(o) ? "#a35d00" : "#15803d"}">${umTag(o)}</b> <button class="btn sm g" id="umt">${umPend(o) ? "✅ صدرت" : "⏳ لم تصدر بعد"}</button></div>` : ""}
   <div><span>سعر بيع الريال</span>${o.saleRate || "—"}</div><div><span>سعر شراء الريال</span>${o.buyRate || "—"}</div></div>${o.note ? `<p class="mut">ملاحظات: ${esc(o.note)}</p>` : ""}</div>
   <div class="card"><h2>البيع</h2>${lines(o.sales, "على حساب")}</div>
   <div class="card"><h2>التكلفة</h2>${lines(o.costs, "المورد")}</div>
   <div class="card"><h2>الموظفين</h2>${(o.shares || []).length ? `<table><tr><th>الموظف</th><th></th><th>نصيبه من الربح</th></tr>${o.shares.map(sh => `<tr><td>${esc(staffBy(sh.sid)?.name || "")}</td><td class="mut">${sh.main ? "المسؤول عن الحجز" : sh.mode === "fixed" ? "مبلغ ثابت" : sh.value + "% من الربح"}${directFixed(o, sh) ? " — بيتدفع كامل من الشركة" : ""}</td><td>${N(shAmt(o, sh))}</td></tr>`).join("")}</table>` : `<p class="mut">من غير موظف</p>`}</div>
   <div class="card"><h2>العمولات الخارجية</h2>${c.comms.length ? `<table><tr><th>لمين</th><th>النوع</th><th>القيمة</th><th>بالجنيه</th></tr>${c.comms.map(cm => `<tr><td>${esc(accName(cm.acc))}</td><td>${MODES[cm.mode]}</td><td>${cm.value}${cm.mode === "fixed" ? " " + CUR[cm.cur] : "%"}</td><td>${N(cm.amountEGP)}</td></tr>`).join("")}</table>` : `<p class="mut">لا يوجد</p>`}</div>
   <div class="card"><h2>تحويلات العملية</h2>${o.pays?.length ? `<table><tr><th>من</th><th>إلى</th><th>المبلغ</th></tr>${o.pays.map(p => `<tr><td>${esc(accName(p.from))}</td><td>${esc(accName(p.to))}</td><td>${N(p.amount)} ${CUR[p.cur]}${fxTxt(p)}</td></tr>`).join("")}</table>` : `<p class="mut">لا يوجد</p>`}</div>
   ${o.type === "ticket" ? `<div class="card"><h2>🔔 تذكيرات العميل</h2>${(o.tripIds || []).length ? `<p>✅ اتعمل ${o.tripIds.length} ${o.tripIds.length === 1 ? "رحلة" : "رحلات"} في تطبيق رحلات النسيم${o.tripsFor ? " — التذكيرات بتوصل لـ " + esc(o.tripsFor) : ""}.</p>` : `<p class="mut">لسه مفيش تذكيرات للتذكرة دي.</p>`}<button class="btn g" id="otrips">${(o.tripIds || []).length ? "اقرا التذكرة تاني وعدّل التذكيرات" : "اعمل التذكيرات من صورة التذكرة"}</button></div>` : ""}
   <div class="card"><h2>المرفقات</h2><div class="thumbs" id="fs">${(o.files || []).map(f => `<div class="t" data-f="${f.id}">⏳ ${esc(f.name)}</div>`).join("") || `<p class="mut">لا يوجد</p>`}</div></div>
  </div><div><div class="card sum"><h2>الحساب</h2>
   <div><span>إجمالي البيع ج</span>${N(c.saleE)}</div><div><span>إجمالي التكلفة ج</span>${N(c.costE)}</div>
   <div class="big"><span>الربح</span>${N(c.profit, c.profit < 0 ? "neg" : "pos")}</div><div><span>العمولات</span>${N(c.commT)}</div>
   <div class="big"><span>صافي الربح</span>${N(c.net, c.net < 0 ? "neg" : "pos")}</div>
   ${(() => { const BB = balances(), ps = payStatus(o, BB), cb = BB[o.customer] || {}; return `<div><span>دفع العملية</span>${ps.html}</div>
   <div><span>رصيد العميل الكلي</span><span>${balTxt(cb.EGP || 0, acc(o.customer)?.kind)}${cb.SAR ? " · " + balTxt(cb.SAR, acc(o.customer)?.kind) : ""}</span></div>
   ${o.status !== "closed" && (ps.st === "paid" || ps.st === "credit") ? `<p class="warn">${ps.st === "credit" ? "العميل ليه رصيد عندنا غطّى تمن العملية" : "العميل دفع تمن العملية كامل"} — لو الخدمة خلصت دوس "قفل العملية".</p>` : ""}
   ${o.status === "closed" && (ps.st === "part" || ps.st === "unpaid") && ((cb.EGP || 0) > 0 || (cb.SAR || 0) > 0) ? `<p class="warn">العملية مقفولة ولسه على العميل فلوس (${ps.txt}).</p>` : ""}`; })()}
   <p class="mut" style="font-size:12px">${o.status === "closed" ? "الربح والعمولات نزلت في الحسابات" : "الربح متوقع — هينزل لما تقفل العملية"}</p>
   <p class="mut" style="font-size:12px">أنشأها ${esc(o.createdBy || "")}${o.updatedBy && o.updatedBy !== o.createdBy ? " · عدلها " + esc(o.updatedBy) : ""}</p></div></div></div>`;
  $("#pr").onclick = () => printOpReceipt(o); $("#onote").onclick = () => noteModal(o); bindOpNotes();
  if ($("#pay")) $("#pay").onclick = () => { const ps = payStatus(o); const cur = ps.rem.EGP > 0.01 ? "EGP" : "SAR"; transferModal({ from: o.customer, cur, amount: ps.rem[cur], preSettle: [o.id], note: "سداد " + o.no }); };
  $("#tg").onclick = async () => {
    const closed = o.status !== "closed"; const d = { ...o, status: closed ? "closed" : "open", closedDate: closed ? today() : "" }; delete d.id;
    const W = [{ col: "ops", id: o.id, data: d }];
    (o.calc?.comms || []).forEach((cm, i) => W.push({ col: "comms", id: `${o.id}_${i}`, data: commMirror(d, cm, o.id) }));
    await api.commit(W).then(() => toast(closed ? "تم قفل العملية" : "تم إعادة الفتح")).catch(e => toast(e.message));
  };
  if ($("#otrips")) $("#otrips").onclick = async () => {
    if (!(o.files || []).length) return toast("ارفع صورة التذكرة الأول من «تعديل»");
    $("#otrips").disabled = true; $("#otrips").textContent = "بنحمّل الملفات…";
    const ds = (await Promise.all(o.files.map(f => api.get("accFiles", f.id).catch(() => null)))).filter(d => d && d.data).map(d => d.data);
    $("#otrips").disabled = false; $("#otrips").textContent = "اعمل التذكيرات من صورة التذكرة";
    tripsFromTicket(o, ds);
  };
  if ($("#umt")) $("#umt").onclick = () => umToggle(o);
  $("#dl").onclick = async () => {
    if (!confirm(`حذف العملية ${o.no} نهائياً؟`)) return;
    const W = [{ col: "ops", id: o.id, del: true }, ...(o.commIds || []).map(cid => ({ col: "comms", id: cid, del: true })), ...(o.files || []).map(f => ({ col: "accFiles", id: f.id, del: true })), ...(o.tripIds || []).map(t => ({ col: "trips", id: t, del: true }))];
    await api.commit(W).then(() => { toast("تم الحذف"); location.hash = "#/ops"; }).catch(e => toast(e.message));
  };
  (o.files || []).forEach(async f => {
    const d = await api.get("accFiles", f.id).catch(() => null); const el = $(`#fs [data-f="${f.id}"]`); if (!el) return;
    if (!d) { el.textContent = "❌ " + f.name; return; }
    el.innerHTML = d.data.startsWith("data:image") ? `<img src="${d.data}" title="${esc(f.name)}">` : `<a href="#" class="pdf">📄 ${esc(f.name)}</a>`;
    el.onclick = e => { e.preventDefault(); openData(d.data); };
  });
}
function openData(data) { fetch(data).then(r => r.blob()).then(b => window.open(URL.createObjectURL(b), "_blank")); }

/* ---------- receipts ---------- */
function receiptShell(title, no, date, body) {
  return `<div class="rc"><div class="hd"><img src="logo.png" alt=""><div style="text-align:left"><b class="n">رقم: ${esc(no)}</b><br><span class="n">التاريخ: ${esc(date)}</span></div></div>
  <h2>${title}</h2>${body}
  <div class="sig"><div>توقيع العميل</div><div>توقيع المسؤول / الختم</div></div>
  <div class="ft">النسيم - إبتاح ترافيل · ${esc(CFG.companyWhatsApp || "")} — هذا الإيصال صادر من نظام حسابات الشركة</div></div>`;
}
function doPrint(html) { $("#print").innerHTML = html; const img = $("#print img"); const go = () => setTimeout(() => window.print(), 100); img && !img.complete ? (img.onload = go, img.onerror = go) : go(); }
function printOpReceipt(o) {
  const cust = acc(o.customer) || {}, dl = DETAILS[o.type] || [];
  const tot = { EGP: 0, SAR: 0 }, paid = { EGP: 0, SAR: 0 };
  (o.sales || []).filter(l => l.acc === o.customer).forEach(l => tot[l.cur] += num(l.amount));
  (o.pays || []).filter(p => p.from === o.customer).forEach(p => paid[p.cur] += num(p.amount));
  const cs = ["EGP", "SAR"].filter(c => tot[c] || paid[c]);
  const body = `<table><tr><th>العميل</th><td>${esc(cust.name || "")}</td><th>الموبايل</th><td class="n">${esc(cust.phone || "")}</td></tr>
   <tr><th>الخدمة</th><td colspan="3">${TYPES[o.type]}</td></tr>
   ${dl.filter(([k]) => o.details?.[k]).map(([k, lb]) => `<tr><th>${lb}</th><td colspan="3">${esc(o.details[k])}</td></tr>`).join("")}</table>
   <table><tr><th>البيان</th><th>العملة</th><th>المبلغ</th></tr>${(o.sales || []).filter(l => l.acc === o.customer).map(l => `<tr><td>${esc(l.note || TYPES[o.type])}</td><td>${CUR[l.cur]}</td><td>${N(l.amount)}</td></tr>`).join("")}
   ${cs.map(c => `<tr class="tot"><td>الإجمالي (${CUR[c]})</td><td></td><td>${N(tot[c])}</td></tr><tr><td>المدفوع (${CUR[c]})</td><td></td><td>${N(paid[c])}</td></tr><tr class="tot"><td>${tot[c] - paid[c] < 0 ? "رصيد للعميل" : "المتبقي"} (${CUR[c]})</td><td></td><td>${N(Math.abs(tot[c] - paid[c]))}</td></tr>`).join("")}</table>
   ${o.note ? `<p>ملاحظات: ${esc(o.note)}</p>` : ""}`;
  doPrint(receiptShell("إيصال خدمة", o.no, o.date, body));
}
function printTransfer(t) {
  if (t.kind === "manual") return doPrint(receiptShell(t.side === "debit" ? "إشعار مدين" : "إشعار دائن", t.no, t.date, `<table><tr><th>الحساب</th><td>${esc(accName(t.acc))}</td></tr><tr><th>${t.side === "debit" ? "عليه" : "له"}</th><td class="tot">${N(t.amount)} ${CUR[t.cur]}</td></tr><tr><th>البيان</th><td>${esc(t.note || "")}</td></tr></table>`));
  const body = `<table><tr><th>من</th><td>${esc(accName(t.from))}</td></tr><tr><th>إلى</th><td>${esc(accName(t.to))}</td></tr>
   <tr><th>المبلغ</th><td class="tot">${N(t.amount)} ${CUR[t.cur]}${t.toCur && t.toCur !== t.cur ? ` (يعادل ${fmt(t.toAmount)} ${CUR[t.toCur]}${t.xRate ? " بسعر " + t.xRate : ""})` : ""}</td></tr>${t.note ? `<tr><th>البيان</th><td>${esc(t.note)}</td></tr>` : ""}</table>`;
  const k = acc(t.from)?.kind, title = (k === "customer" || k === "company") ? "سند قبض" : (isMoney(k) ? "سند صرف" : "سند تحويل");
  doPrint(receiptShell(title, t.no, t.date, body));
}
function printStatement(a, rows, bal, um = { n: 0 }, P = {}) {
  const body = `<p><b>${esc(a.name)}</b> ${a.phone ? " — " + esc(a.phone) : ""} (${KINDS[a.kind]})${P.from || P.to ? `<br>الفترة: من ${esc(P.from || "البداية")} إلى ${esc(P.to || today())}` : ""}</p>
  <table><tr><th>التاريخ</th><th>المرجع</th><th>البيان</th>${um.all ? "<th>التأشيرة</th>" : ""}<th>جنيه</th><th>ريال</th><th>رصيد ج</th><th>رصيد ر</th></tr>${rows.map(r => `<tr><td class="n">${esc(r.date)}</td><td class="n">${esc(r.ref || "")}</td><td>${esc(r.text)}</td>${um.all ? `<td style="white-space:nowrap">${r.ust ? r.ust.slice(2) : ""}</td>` : ""}<td>${r.amt != null && r.cur === "EGP" ? N(r.amt) : ""}</td><td>${r.amt != null && r.cur === "SAR" ? N(r.amt) : ""}</td><td>${N(r.bE)}</td><td>${N(r.bS)}</td></tr>`).join("")}
  <tr class="tot"><td colspan="${um.all ? 6 : 5}">الرصيد النهائي (موجب = عليه / سالب = له)</td><td>${N(bal.EGP)}</td><td>${N(bal.SAR)}</td></tr></table>
  ${um.all ? `<table><tr class="tot"><td>تأشيرات عمرة لم تصدر بعد: ${um.n} من ${um.all} — منفصلة للعلم، ومتحسبة في الرصيد</td><td>${um.n ? [um.EGP ? fmt(Math.abs(um.EGP)) + " جنيه" : "", um.SAR ? fmt(Math.abs(um.SAR)) + " ريال" : ""].filter(Boolean).join(" / ") : "0 — كلها صدرت"}</td></tr></table>` : ""}`;
  doPrint(receiptShell("كشف حساب", a.name, today(), body));
}

/* ---------- accounts ---------- */
let accF = { k: "", q: "", s: "new" };
const ACC_SORTS = { new: "الأحدث حركة", egp: "أكبر مبلغ بالجنيه", sar: "أكبر مبلغ بالريال", owe: "عليه الأكبر", owed: "له الأكبر", name: "الاسم (أ ← ي)" };
function viewAccounts() {
  const B = balances(), L = lastMoves(), sel = new Set();
  $("#view").innerHTML = `<div class="row"><h1>الحسابات</h1><span class="sp"></span><button class="btn o" id="na">+ حساب جديد</button></div>
  <div class="tabs" id="tb">${[["", "الكل"], ...Object.entries(KINDS)].map(([k, t]) => `<button data-k="${k}" class="${accF.k === k ? "on" : ""}">${t} <small>${k ? S.accounts.filter(a => a.kind === k).length : S.accounts.length}</small></button>`).join("")}</div>
  <div class="card row"><input id="q" style="flex:1;min-width:200px" placeholder="ابحث بالاسم أو رقم الموبايل…" value="${esc(accF.q)}">
   <label style="margin:0">ترتيب</label><select id="srt" style="width:auto">${Object.entries(ACC_SORTS).map(([k, t]) => `<option value="${k}" ${accF.s === k ? "selected" : ""}>${t}</option>`).join("")}</select>
   <span id="bulk" class="row" style="display:none"><b id="bn"></b><select id="bk" style="width:auto">${Object.entries(KINDS).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select><button class="btn sm" id="ba">غيّر النوع للمحدد</button><button class="btn sm g" id="bc">إلغاء التحديد</button></span></div>
  <div id="res"></div>`;
  const upd = () => { $("#bulk").style.display = sel.size ? "" : "none"; $("#bn").textContent = `${sel.size} محدد`; };
  const run = () => {
    accF.q = $("#q").value.trim(); const q = accF.q.toLowerCase();
    const bE = a => B[a.id]?.EGP || 0, bS = a => B[a.id]?.SAR || 0, rate = sarRate() || 13;
    const cmp = { new: (a, b) => (L[b.id] || "").localeCompare(L[a.id] || "") || (b.createdAt || 0) - (a.createdAt || 0), egp: (a, b) => Math.abs(bE(b)) - Math.abs(bE(a)), sar: (a, b) => Math.abs(bS(b)) - Math.abs(bS(a)),
      owe: (a, b) => (bE(b) + bS(b) * rate) - (bE(a) + bS(a) * rate), owed: (a, b) => (bE(a) + bS(a) * rate) - (bE(b) + bS(b) * rate), name: (a, b) => a.name.localeCompare(b.name, "ar") }[accF.s] || ((a, b) => a.name.localeCompare(b.name, "ar"));
    const nq = normAr(accF.q), dq = accF.q.replace(/\D/g, "");
    let list = S.accounts.filter(a => (!accF.k || a.kind === accF.k) && (!nq || normAr(a.name).includes(nq) || (dq.length >= 3 && (a.phone || "").replace(/\D/g, "").includes(dq))));
    if (accF.s === "sar") list = list.filter(a => Math.abs(bS(a)) > 0.009);
    if (accF.s === "egp") list = list.filter(a => Math.abs(bE(a)) > 0.009);
    if (accF.s === "owe") list = list.filter(a => bE(a) > 0.009 || bS(a) > 0.009);
    if (accF.s === "owed") list = list.filter(a => bE(a) < -0.009 || bS(a) < -0.009);
    list = list.sort((a, b) => cmp(a, b) || a.name.localeCompare(b.name, "ar"));
    const tE = list.reduce((s, a) => s + (B[a.id]?.EGP || 0), 0), tS = list.reduce((s, a) => s + (B[a.id]?.SAR || 0), 0);
    $("#res").innerHTML = list.length ? `<p class="mut">${list.length} حساب · صافي الرصيد ${fmt(tE)} ج${tS ? " و " + fmt(tS) + " ر" : ""}</p><div class="tw"><table><tr><th style="width:30px"><input type="checkbox" id="all" style="width:auto"></th><th>الاسم</th><th>الموبايل</th><th>النوع</th><th>رصيد جنيه</th><th>رصيد ريال</th><th>آخر حركة</th></tr>
    ${list.map(a => { const b = B[a.id] || {}; return `<tr class="cl" data-a="${a.id}"><td><input type="checkbox" class="ck" data-id="${a.id}" style="width:auto" ${sel.has(a.id) ? "checked" : ""}></td><td><b>${esc(a.name)}</b></td><td class="n">${esc(a.phone || "")}</td><td>${KINDS[a.kind]}</td><td>${balTxt(b.EGP || 0, a.kind)}</td><td>${balTxt(b.SAR || 0, a.kind)}</td><td class="n mut">${esc(L[a.id] || "")}</td></tr>`; }).join("")}</table></div>` : `<p class="mut">لا توجد نتائج</p>`;
    bindRows($("#res"));
    $$("#res .ck").forEach(c => { c.onclick = e => e.stopPropagation(); c.onchange = () => { c.checked ? sel.add(c.dataset.id) : sel.delete(c.dataset.id); upd(); }; c.closest("td").onclick = e => e.stopPropagation(); });
    if ($("#all")) $("#all").onchange = e => { list.forEach(a => e.target.checked ? sel.add(a.id) : sel.delete(a.id)); $$("#res .ck").forEach(c => c.checked = e.target.checked); upd(); };
  };
  $("#ba").onclick = async () => {
    const k = $("#bk").value; if (!sel.size) return;
    try { await api.commit([...sel].map(id => ({ col: "accounts", id, data: { kind: k }, merge: true }))); toast(`اتغير نوع ${sel.size} حساب إلى ${KINDS[k]}`); sel.clear(); }
    catch (e) { toast(e.message); }
  };
  $("#bc").onclick = () => { sel.clear(); upd(); run(); };
  $("#tb").onclick = e => { const b = e.target.closest("button"); if (!b) return; accF.k = b.dataset.k; $$("#tb button").forEach(x => x.classList.toggle("on", x === b)); run(); };
  $("#q").oninput = run; $("#srt").onchange = e => { accF.s = e.target.value; run(); }; $("#na").onclick = () => accountModal({ kind: accF.k || "customer" }); run();
}

/* ---------- collections (التحصيل) ---------- */
let colF = { q: "", d: 0 };
function waLink(phone, text) {
  let p = String(phone || "").replace(/\D/g, ""); if (!p || p.length < 9) return "";
  if (p.startsWith("00")) p = p.slice(2); else if (p.startsWith("01") && p.length === 11) p = "2" + p; else if (p.startsWith("05") && p.length === 10) p = "966" + p.slice(1);
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}
const DEFAULT_COLLECT_MSG = `السلام عليكم ورحمة الله وبركاته

نحيط حضرتك علماً بأن المستحق على حضرتك لدى النسيم ترافل هو:
{المبلغ}

نرجو التكرم بسداد المبلغ خلال اليوم لضرورة تسوية الحسابات.

يمكن السداد نقداً بالمكتب أو بالتحويل.

شاكرين تعاونكم 🌹
النسيم ترافل`;
const collectTpl = () => SET().collectMsg || DEFAULT_COLLECT_MSG;
const fillMsg = (tpl, x) => tpl.replace(/\{المبلغ\}/g, [x.E ? fmt(x.E) + " جنيه" : "", x.Sr ? fmt(x.Sr) + " ريال" : ""].filter(Boolean).join(" و ")).replace(/\{جنيه\}/g, fmt(x.E)).replace(/\{ريال\}/g, fmt(x.Sr)).replace(/\{الاسم\}/g, x.a.name);
function collectTplModal() {
  modal(`<h2>✏️ رسالة المطالبة الافتراضية</h2><p class="mut" style="font-size:13px">اكتب الرسالة زي ما تحب. الكلمات دي بتتبدل لوحدها: <b>{المبلغ}</b> = المبلغ بالجنيه والريال · <b>{جنيه}</b> · <b>{ريال}</b> · <b>{الاسم}</b> = اسم العميل (لو حبيت تستخدمه)</p>
  <textarea id="tpl" rows="14">${esc(collectTpl())}</textarea><br><br>
  <div class="row"><button class="btn" id="ts">حفظ</button><button class="btn g" id="tr">رجّع الرسالة الأصلية</button><button class="btn g" id="tc">إلغاء</button></div>`, (m, close) => {
    $("#tc", m).onclick = close; $("#tr", m).onclick = () => { $("#tpl", m).value = DEFAULT_COLLECT_MSG; };
    $("#ts", m).onclick = () => saveSettings({ collectMsg: $("#tpl", m).value.trim() }).then(() => { toast("اتحفظت الرسالة"); close(); }).catch(e => toast(e.message));
  });
}
// desktop: always reuse ONE WhatsApp Web tab (named window); phone: open the WhatsApp app
function openWA(waMe) {
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (mobile) { location.href = waMe; return; }
  const u = new URL(waMe), phone = u.pathname.replace(/\D/g, ""), text = u.searchParams.get("text") || "";
  const web = `https://web.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(text)}`;
  const w = window.open(web, "naseem_whatsapp"); if (w) w.focus(); else location.href = web;
}
function sendMsgModal(x, phone) {
  modal(`<h2>رسالة واتساب</h2><p class="mut" style="font-size:13px">${esc(x.a.name)} — <span class="n">${esc(phone)}</span> · تقدر تعدل الرسالة قبل الإرسال</p>
  <textarea id="mt" rows="13">${esc(fillMsg(collectTpl(), x))}</textarea><br><br>
  <div class="row"><button class="btn" id="mo" style="background:#25d366">فتح واتساب بالرسالة</button><button class="btn g" id="mc">إلغاء</button></div>`, (m, close) => {
    $("#mc", m).onclick = close;
    $("#mo", m).onclick = () => { const w = waLink(phone, $("#mt", m).value); if (w) openWA(w); close(); };
  });
}
function viewCollect() {
  const B = balances(), L = lastMoves(), rate = sarRate();
  $("#view").innerHTML = `<div class="row"><h1>التحصيل — اللي عليهم فلوس</h1><span class="sp"></span><a class="btn g" href="#/reports" onclick="window.__repTab='aging'">⏳ أعمار الديون</a><button class="btn g" id="etpl">✏️ تعديل رسالة المطالبة</button></div>
  <div class="card row"><input id="q" style="flex:1;min-width:200px" placeholder="بحث بالاسم أو الموبايل…" value="${esc(colF.q)}">
  <div><label>بدون حركة من</label><select id="d" style="width:auto"><option value="0">أي مدة</option><option value="7">أكتر من 7 أيام</option><option value="15">أكتر من 15 يوم</option><option value="30">أكتر من 30 يوم</option><option value="90">أكتر من 3 شهور</option></select></div></div><div id="res"></div>`;
  $("#d").value = colF.d;
  const run = () => {
    colF = { q: $("#q").value.trim(), d: +$("#d").value }; const q = colF.q.toLowerCase();
    const list = S.accounts.filter(a => isPerson(a.kind) && ((B[a.id]?.EGP || 0) > 0.009 || (B[a.id]?.SAR || 0) > 0.009))
      .map(a => ({ a, E: Math.max(0, B[a.id]?.EGP || 0), Sr: Math.max(0, B[a.id]?.SAR || 0), last: L[a.id], d: daysSince(L[a.id]) ?? 9999 }))
      .filter(x => (!colF.d || x.d > colF.d) && (!q || (x.a.name + " " + (x.a.phone || "")).toLowerCase().includes(q)))
      .sort((x, y) => y.d - x.d || (y.E + y.Sr * rate) - (x.E + x.Sr * rate));
    const tE = list.reduce((s, x) => s + x.E, 0), tS = list.reduce((s, x) => s + x.Sr, 0);
    $("#res").innerHTML = `<div class="grid g4"><div class="stat"><span>عدد الحسابات</span><b>${list.length}</b></div><div class="stat"><span>إجمالي المطلوب تحصيله</span><b class="neg">${N(tE)} ج${tS ? `<br><small>${N(tS)} ر</small>` : ""}</b></div></div><br>
    ${list.length ? `<div class="tw"><table><tr><th>الاسم</th><th>الموبايل</th><th>عليه جنيه</th><th>عليه ريال</th><th>آخر حركة</th><th>من كام يوم</th><th></th></tr>
    ${list.map((x, i) => { const ph = x.a.phone || (x.a.name.match(/(\+?\d[\d\s]{8,})/) || [])[1] || ""; const w = waLink(ph, "x"); x.ph = ph;
      return `<tr class="cl" data-a="${x.a.id}"><td><b>${esc(x.a.name)}</b></td><td class="n">${esc(x.a.phone || "")}</td><td>${N(x.E, "neg")}</td><td>${x.Sr ? N(x.Sr, "neg") : ""}</td><td class="n">${esc(x.last || "")}</td><td><span class="tag ${x.d > 30 ? "late" : x.d > 15 ? "open" : "closed"}">${x.d === 9999 ? "—" : x.d + " يوم"}</span></td><td>${w ? `<button class="btn sm" style="background:#25d366" data-wa="${i}">مطالبة</button> <button class="btn sm g" data-ws="${i}">كشف</button>` : `<span class="mut" style="font-size:12px">مفيش رقم</span>`}</td></tr>`; }).join("")}</table></div>` : `<p class="mut">مفيش حد عليه فلوس بالفلتر ده</p>`}`;
    bindRows($("#res")); $$("#res [data-wa]").forEach(b => b.onclick = e => { e.stopPropagation(); const x = list[+b.dataset.wa]; sendMsgModal(x, x.ph); });
    $$("#res [data-ws]").forEach(b => b.onclick = e => { e.stopPropagation(); waStatement(list[+b.dataset.ws].a); });
  };
  $("#q").oninput = run; $("#d").onchange = run; $("#etpl").onclick = collectTplModal; run();
}

/* ---------- daily cash closing (تقفيل الخزنة) ---------- */
function viewClose() {
  const B = balances(), money = S.accounts.filter(a => isMoney(a.kind));
  const prev = (S.closings || []).find(c => c.id === today());
  const hist = [...(S.closings || [])].sort((a, b) => b.id.localeCompare(a.id)).slice(0, 30);
  $("#view").innerHTML = `<h1>تقفيل الخزنة — ${today()}</h1>
  ${money.length ? `<div class="card"><p class="mut">اعدّ الفلوس الموجودة فعلاً في كل خزنة/بنك/عهدة واكتبها. النظام هيقارنها بالرصيد المحسوب ويطلعلك العجز أو الزيادة.</p>
  <div class="tw"><table id="ct"><tr><th>الحساب</th><th>المحسوب جنيه</th><th>الفعلي جنيه</th><th>الفرق</th><th>المحسوب ريال</th><th>الفعلي ريال</th><th>الفرق</th></tr>
  ${money.map(a => { const p = prev?.items?.find(i => i.acc === a.id) || {}; return `<tr data-id="${a.id}"><td><b>${esc(a.name)}</b><br><small class="mut">${KINDS[a.kind]}</small></td><td>${N(B[a.id]?.EGP || 0)}</td><td><input class="aE" inputmode="decimal" value="${p.actE ?? ""}" placeholder="${fmt(B[a.id]?.EGP || 0)}"></td><td class="dE"></td><td>${N(B[a.id]?.SAR || 0)}</td><td><input class="aS" inputmode="decimal" value="${p.actS ?? ""}" placeholder="${fmt(B[a.id]?.SAR || 0)}"></td><td class="dS"></td></tr>`; }).join("")}
  <tr><th>الإجمالي</th><th id="tsE"></th><th id="taE"></th><th id="tdE"></th><th id="tsS"></th><th id="taS"></th><th id="tdS"></th></tr></table></div><br>
  <div id="shd"></div><label>ملاحظات</label><input id="cn" value="${esc(prev?.note || "")}"><br><br><button class="btn" id="cs">حفظ التقفيل</button> <span class="mut">${prev ? "اتعمل تقفيل النهارده بواسطة " + esc(prev.by || "") + " — الحفظ هيحدثه" : ""}</span></div>`
    : `<div class="card"><p>مفيش حسابات خزنة أو بنك أو عهدة لسه. روح "الحسابات" وحدد الحسابات دي وغيّر نوعها.</p></div>`}
  ${shopCard()}
  <div class="card"><h2>آخر التقفيلات</h2>${hist.length ? `<table><tr><th>اليوم</th><th>المحسوب ج</th><th>الفعلي ج</th><th>الفرق ج</th><th>الفرق ر</th><th>بواسطة</th><th>ملاحظات</th></tr>${hist.map(c => `<tr><td class="n">${esc(c.id)}</td><td>${N(c.sysE)}</td><td>${N(c.actE)}</td><td>${N(c.diffE, c.diffE < 0 ? "neg" : c.diffE > 0 ? "pos" : "")}</td><td>${N(c.diffS, c.diffS < 0 ? "neg" : c.diffS > 0 ? "pos" : "")}</td><td>${esc((c.by || "").split("@")[0])}</td><td>${esc(c.note || "")}</td></tr>`).join("")}</table>` : `<p class="mut">لسه مفيش تقفيلات</p>`}</div>`;
  bindRows(); $("#shN").onclick = () => shopModal();
  if (!money.length) return;
  const calc = () => {
    const T = { sE: 0, aE: 0, sS: 0, aS: 0 }, items = [];
    $$("#ct tr[data-id]").forEach(r => {
      const id = r.dataset.id, sE = B[id]?.EGP || 0, sS = B[id]?.SAR || 0;
      const vE = r.querySelector(".aE").value.trim(), vS = r.querySelector(".aS").value.trim();
      const aE = vE === "" ? sE : num(vE), aS = vS === "" ? sS : num(vS), dE = r2(aE - sE), dS = r2(aS - sS);
      r.querySelector(".dE").innerHTML = vE === "" ? "" : N(dE, dE < 0 ? "neg" : dE > 0 ? "pos" : "");
      r.querySelector(".dS").innerHTML = vS === "" ? "" : N(dS, dS < 0 ? "neg" : dS > 0 ? "pos" : "");
      T.sE += sE; T.aE += aE; T.sS += sS; T.aS += aS;
      items.push({ acc: id, name: accName(id), sysE: r2(sE), sysS: r2(sS), actE: r2(aE), actS: r2(aS), diffE: dE, diffS: dS });
    });
    $("#tsE").innerHTML = N(T.sE); $("#taE").innerHTML = N(T.aE); $("#tdE").innerHTML = N(T.aE - T.sE, T.aE < T.sE ? "neg" : "pos");
    $("#tsS").innerHTML = N(T.sS); $("#taS").innerHTML = N(T.aS); $("#tdS").innerHTML = N(T.aS - T.sS, T.aS < T.sS ? "neg" : "pos");
    const dif = items.flatMap(i => [["EGP", i.diffE], ["SAR", i.diffS]].filter(([, d]) => Math.abs(d) > 0.009).map(([cur, d]) => ({ acc: i.acc, name: i.name, cur, d })));
    $("#shd").innerHTML = dif.length ? `<p class="mut" style="margin:10px 0 4px">لو الفرق ده زيادة أو عجز (عمولات تحويلات / فودافون كاش / فروق…) سجّله عشان ينزل في تارجت الموظف المسؤول والخزنة تتظبط:</p><div class="row">${dif.map((x, k) => `<button type="button" class="btn g sm" data-sh="${k}">⚖️ ${esc(x.name)}: ${x.d > 0 ? "زيادة" : "عجز"} ${fmt(Math.abs(x.d))} ${x.cur === "SAR" ? "ر" : "ج"}</button>`).join("")}</div><br>` : "";
    $$("#shd [data-sh]").forEach(b => b.onclick = () => { const x = dif[+b.dataset.sh]; shopModal({ acc: x.acc, amount: x.d, cur: x.cur, note: "فرق تقفيل الخزنة " + today() }); });
    return { items, sysE: r2(T.sE), actE: r2(T.aE), diffE: r2(T.aE - T.sE), sysS: r2(T.sS), actS: r2(T.aS), diffS: r2(T.aS - T.sS) };
  };
  $("#ct").addEventListener("input", calc); calc();
  $("#cs").onclick = async () => {
    const d = { ...calc(), note: $("#cn").value.trim(), by: S.email, at: Date.now() };
    try {
      await api.commit([{ col: "closings", id: today(), data: d }]);
      const dif = d.items.flatMap(i => [["EGP", i.diffE], ["SAR", i.diffS]].filter(([, x]) => Math.abs(x) > 0.009).map(([cur, x]) => ({ acc: i.acc, name: i.name, cur, d: x })));
      if (dif.length) { toast("اتحفظ التقفيل — سجّل الفروق عشان الأرصدة تتظبط"); closeDiffModal(dif); } else { toast("اتحفظ — الخزنة مظبوطة ✅"); setTimeout(viewClose, 300); }
    }
    catch (e) { toast(e.message); }
  };
}

/* ---------- reports ---------- */
let repTab = "month";
function viewReports() {
  const tabs = [["month", "ملخص الشهر"], ["year", "آخر 12 شهر"], ["top", "أكبر العملاء"], ["past", "المركز المالي السابق"], ["range", "📥 فترة مخصصة / شيت Excel"], ["aging", "⏳ أعمار الديون"]];
  if (window.__repTab) { repTab = window.__repTab; window.__repTab = null; }
  $("#view").innerHTML = `<h1>التقارير</h1><div class="tabs" id="rt">${tabs.map(([k, t]) => `<button data-k="${k}" class="${repTab === k ? "on" : ""}">${t}</button>`).join("")}</div><div id="rb"></div>`;
  $("#rt").onclick = e => { const b = e.target.closest("button"); if (!b) return; repTab = b.dataset.k; viewReports(); };
  const el = $("#rb");
  if (repTab === "month") repMonth(el); else if (repTab === "year") repYear(el); else if (repTab === "top") repTop(el); else if (repTab === "past") repPast(el); else if (repTab === "aging") repAging(el); else rangeReport(el);
}
let repM = null;
function repMonth(el) {
  repM = repM || monthOf(today());
  const E = entries(), c = monthFigures(repM, E), p = monthFigures(prevMonth(repM), E);
  const ops = S.ops.filter(o => o.status === "closed" && monthOf(o.closedDate || o.date) === repM);
  const byT = Object.keys(TYPES).map(k => { const a = ops.filter(o => o.type === k); return [k, a.length, r2(a.reduce((s, o) => s + (o.calc?.saleE || 0), 0)), r2(a.reduce((s, o) => s + (o.calc?.net || 0), 0))]; }).filter(r => r[1]).sort((a, b) => b[3] - a[3]);
  const expAcc = S.accounts.filter(a => a.kind === "expense"), rate = sarRate();
  const expBy = expAcc.map(a => [a, r2(E.filter(e => e.acc === a.id && monthOf(e.date) === repM && e.kind !== "cost" && !e.mzero).reduce((s, e) => s + (e.cur === "SAR" ? e.amt * rate : e.amt), 0))]).filter(x => x[1]);
  const row = (t, a, b, cls = "") => `<tr><td>${t}</td><td class="${cls}">${N(a)}</td><td class="mut">${N(b)}</td><td>${pct(a, b)}</td></tr>`;
  el.innerHTML = `<div class="card row"><label style="margin:0">الشهر</label><input type="month" id="mm" value="${repM}" style="width:auto"><span class="mut">مقارنة بـ ${monthName(p.m)}</span></div>
  <div class="grid g2"><div class="card"><h2>${monthName(repM)}</h2><table><tr><th></th><th>الشهر ده</th><th>الشهر اللي قبله</th><th>التغير</th></tr>
   ${row("عدد العمليات المقفولة", c.n, p.n)}${row("البيع", c.sale, p.sale)}${row("التكلفة", c.cost, p.cost)}${row("الربح قبل العمولات", c.profit, p.profit)}${row("العمولات", c.comm, p.comm)}${row("صافي ربح العمليات", c.net, p.net, "pos")}${row("المصاريف", c.exp, p.exp, "neg")}
   <tr style="font-weight:800;font-size:16px"><td>الربح النهائي</td><td class="${c.final < 0 ? "neg" : "pos"}">${N(c.final)}</td><td class="mut">${N(p.final)}</td><td>${pct(c.final, p.final)}</td></tr></table></div>
   <div><div class="card"><h2>الربح حسب نوع الشغل</h2>${byT.length ? `<table><tr><th>النوع</th><th>العدد</th><th>البيع</th><th>صافي الربح</th><th>النسبة</th></tr>${byT.map(r => `<tr><td>${TYPES[r[0]]}</td><td>${r[1]}</td><td>${N(r[2])}</td><td>${N(r[3])}</td><td>${c.net ? Math.round(r[3] / c.net * 100) + "%" : ""}</td></tr>`).join("")}</table>` : `<p class="mut">مفيش عمليات مقفولة</p>`}</div>
   <div class="card"><h2>المصاريف</h2>${expBy.length ? `<table>${expBy.map(([a, v]) => `<tr><td>${esc(a.name)}</td><td>${N(v)}</td></tr>`).join("")}</table>` : `<p class="mut">مفيش مصاريف متسجلة الشهر ده. المصاريف بتتحسب من التحويلات لحسابات نوعها "مصروفات".</p>`}</div></div></div>`;
  $("#mm").onchange = e => { repM = e.target.value || monthOf(today()); repMonth(el); };
}
function repYear(el) {
  const E = entries(), months = []; let m = monthOf(today());
  for (let i = 0; i < 12; i++) { months.unshift(monthFigures(m, E)); m = prevMonth(m); }
  const W = 720, H = 240, pad = 30, bw = (W - pad * 2) / 12;
  const pM = Math.max(0, ...months.map(x => x.final)), nM = Math.max(0, ...months.map(x => -x.final)), top = 22, bot = H - pad - 4;
  const sc = (bot - top) / Math.max(1, pM + nM), y0 = top + pM * sc;
  const kf = v => Math.abs(v) >= 1000 ? Math.round(v / 1000) + "k" : Math.round(v);
  const bars = months.map((x, i) => { const h = Math.abs(x.final) * sc, y = x.final >= 0 ? y0 - h : y0; const xx = pad + i * bw + bw * .18;
    return `<rect x="${xx}" y="${y}" width="${bw * .64}" height="${Math.max(1, h)}" rx="3" fill="${x.final >= 0 ? "var(--b2)" : "var(--bad)"}"><title>${monthName(x.m)}: ${fmt(x.final)} ج</title></rect>
    <text x="${xx + bw * .32}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--mut)">${x.m.slice(5)}/${x.m.slice(2, 4)}</text>${x.final ? `<text x="${xx + bw * .32}" y="${x.final >= 0 ? y - 4 : y + h + 12}" text-anchor="middle" font-size="10" fill="var(--tx)">${kf(x.final)}</text>` : ""}`; }).join("");
  const T = months.reduce((s, x) => ({ sale: s.sale + x.sale, net: s.net + x.net, exp: s.exp + x.exp, final: s.final + x.final, n: s.n + x.n }), { sale: 0, net: 0, exp: 0, final: 0, n: 0 });
  el.innerHTML = `<div class="grid g4"><div class="stat"><span>بيع آخر 12 شهر</span><b>${N(T.sale)} ج</b></div><div class="stat"><span>صافي ربح العمليات</span><b class="pos">${N(T.net)} ج</b></div><div class="stat"><span>المصاريف</span><b class="neg">${N(T.exp)} ج</b></div><div class="stat"><span>الربح النهائي</span><b>${N(T.final)} ج</b></div></div><br>
  <div class="card"><h2>الربح النهائي شهر بشهر (بعد العمولات والمصاريف)</h2><svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;direction:ltr"><line x1="${pad}" x2="${W - pad}" y1="${y0}" y2="${y0}" stroke="var(--line)"/>${bars}</svg>
  <p class="mut" style="font-size:12px">الشهور اللي قبل بداية النظام هتبان صفر لأن الحركات القديمة مش متدخلة.</p></div>
  <div class="card tw"><table><tr><th>الشهر</th><th>العمليات</th><th>البيع</th><th>صافي ربح العمليات</th><th>المصاريف</th><th>الربح النهائي</th></tr>${[...months].reverse().map(x => `<tr><td>${monthName(x.m)}</td><td>${x.n}</td><td>${N(x.sale)}</td><td>${N(x.net)}</td><td>${N(x.exp)}</td><td><b class="${x.final < 0 ? "neg" : "pos"}">${N(x.final)}</b></td></tr>`).join("")}</table></div>`;
}
let topF = null;
function repTop(el) {
  topF = topF || { from: monthOf(today()).slice(0, 4) + "-01-01", to: today() };
  const B = balances(), rate = sarRate();
  el.innerHTML = `<div class="card row"><div><label>من</label><input type="date" id="tf1" value="${topF.from}"></div><div><label>إلى</label><input type="date" id="tf2" value="${topF.to}"></div></div><div id="tr"></div>`;
  const run = () => {
    topF = { from: $("#tf1").value, to: $("#tf2").value };
    const C = {};
    S.ops.filter(o => o.date >= topF.from && o.date <= topF.to).forEach(o => { const c = C[o.customer] = C[o.customer] || { n: 0, sale: 0, net: 0 }; c.n++; c.sale += o.calc?.saleE || 0; c.net += o.calc?.net || 0; });
    const arr = Object.entries(C);
    const tbl = (rows, cols) => rows.length ? `<table><tr><th>#</th><th>الاسم</th>${cols.map(c => `<th>${c[0]}</th>`).join("")}</tr>${rows.map(([id, v], i) => `<tr class="cl" data-a="${id}"><td>${i + 1}</td><td>${esc(accName(id))}</td>${cols.map(c => `<td>${c[1](v)}</td>`).join("")}</tr>`).join("")}</table>` : `<p class="mut">لا يوجد</p>`;
    const owe = S.accounts.filter(a => isPerson(a.kind)).map(a => [a.id, toE({ EGP: Math.max(0, B[a.id]?.EGP || 0), SAR: Math.max(0, B[a.id]?.SAR || 0) }, rate)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const owed = S.accounts.filter(a => isPerson(a.kind)).map(a => [a.id, toE({ EGP: Math.max(0, -(B[a.id]?.EGP || 0)), SAR: Math.max(0, -(B[a.id]?.SAR || 0)) }, rate)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
    $("#tr").innerHTML = `<div class="grid g2">
     <div class="card"><h2>أكبر 10 عملاء في البيع</h2>${tbl(arr.sort((a, b) => b[1].sale - a[1].sale).slice(0, 10), [["عمليات", v => v.n], ["البيع ج", v => N(v.sale)]])}</div>
     <div class="card"><h2>أكبر 10 عملاء في الربح</h2>${tbl(arr.sort((a, b) => b[1].net - a[1].net).slice(0, 10), [["عمليات", v => v.n], ["صافي الربح ج", v => N(v.net)]])}</div>
     <div class="card"><h2>أكبر 10 عليهم فلوس (دلوقتي)</h2>${tbl(owe, [["عليه بالجنيه", v => N(v, "neg")]])}</div>
     <div class="card"><h2>أكبر 10 ليهم فلوس عندنا (دلوقتي)</h2>${tbl(owed, [["ليه بالجنيه", v => N(v, "pos")]])}</div></div>`;
    bindRows($("#tr"));
  };
  $("#tf1").onchange = run; $("#tf2").onchange = run; run();
}
async function repPast(el) {
  el.innerHTML = `<p class="mut">جاري التحميل…</p>`;
  let snaps = [];
  try { snaps = (await api.list("snapshots")).sort((a, b) => a.id.localeCompare(b.id)); } catch (e) { el.innerHTML = `<p class="warn">تعذر التحميل: ${esc(e.message)}</p>`; return; }
  if (!snaps.length) { el.innerHTML = `<div class="card"><p>النظام بيحفظ صورة من المركز المالي كل يوم بيتفتح فيه. أول صورة هتتحفظ النهارده، وبعد كام يوم هتقدر تقارن.</p></div>`; return; }
  const last = snaps[snaps.length - 1];
  const W = 720, H = 200, pad = 30, vals = snaps.map(s => s.netE || 0), mx = Math.max(...vals), mn = Math.min(...vals), rg = (mx - mn) || 1;
  const pts = snaps.map((s, i) => `${pad + (snaps.length === 1 ? (W - 2 * pad) / 2 : i * (W - 2 * pad) / (snaps.length - 1))},${H - pad - ((s.netE || 0) - mn) / rg * (H - 2 * pad)}`).join(" ");
  el.innerHTML = `<div class="card row"><label style="margin:0">قارن النهارده بيوم</label><select id="sd" style="width:auto">${snaps.map(s => `<option value="${s.id}">${s.id}</option>`).join("")}</select></div><div id="cmp"></div>
  <div class="card"><h2>صافي وضع الشركة يوم بيوم (بالجنيه)</h2><svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;direction:ltr"><polyline points="${pts}" fill="none" stroke="var(--b2)" stroke-width="2.5"/>${snaps.map((s, i) => { const [x, y] = pts.split(" ")[i].split(","); return `<circle cx="${x}" cy="${y}" r="3.5" fill="var(--b)"><title>${s.id}: ${fmt(s.netE)} ج</title></circle>`; }).join("")}
   <text x="${pad}" y="${H - 8}" font-size="11" fill="var(--mut)">${snaps[0].id}</text><text x="${W - pad}" y="${H - 8}" font-size="11" text-anchor="end" fill="var(--mut)">${last.id}</text></svg></div>`;
  const show = () => {
    const a = snaps.find(s => s.id === $("#sd").value), b = last;
    const r = (t, f) => { const x = toE(a[f] || {}, a.rate), y = toE(b[f] || {}, b.rate); return `<tr><td>${t}</td><td>${N(x)}</td><td>${N(y)}</td><td class="${y - x < 0 ? "neg" : "pos"}">${N(y - x)}</td></tr>`; };
    $("#cmp").innerHTML = `<div class="card"><table><tr><th>بالجنيه</th><th>${esc(a.id)}</th><th>${esc(b.id)} (آخر صورة)</th><th>الفرق</th></tr>${r("فلوس الشركة", "cash")}${r("لينا عند الناس", "in")}${r("علينا للناس", "out")}${r("صافي الوضع", "net")}</table></div>`;
  };
  $("#sd").value = snaps[Math.max(0, snaps.length - 8)].id; $("#sd").onchange = show; show();
}

let accP = { id: "", from: "", to: "" };
function umSummary(E) {
  const t = { EGP: 0, SAR: 0, n: new Set(), all: new Set() };
  E.filter(e => e.ust && (e.kind === "sale" || e.kind === "cost")).forEach(e => { t.all.add(e.opId); if (e.um) { t[e.cur] += e.amt; t.n.add(e.opId); } });
  return { EGP: r2(t.EGP), SAR: r2(t.SAR), n: t.n.size, all: t.all.size };
}
function stmtCSV(a, rows, P) {
  const h = ["التاريخ", "المرجع", "البيان", "حالة تأشيرة العمرة", "جنيه", "ريال", "رصيد ج", "رصيد ر"];
  const L = rows.map(r => { const o = r.opId && S.ops.find(x => x.id === r.opId); return [r.date, r.ref || "", r.text, o && o.type === "umvisa" ? (umPend(o) ? "لم تصدر بعد" : "صدرت") : "", r.amt != null && r.cur === "EGP" ? r.amt : "", r.amt != null && r.cur === "SAR" ? r.amt : "", r.bE, r.bS]; });
  const csv = "\ufeff" + [[`كشف حساب ${a.name}`, P.from || P.to ? `من ${P.from || "البداية"} إلى ${P.to || today()}` : ""], h, ...L].map(r => r.map(x => `"${String(x ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  downloadText(`كشف-${a.name}${P.from || P.to ? `-${P.from || "start"}-${P.to || today()}` : ""}.csv`, csv, "text/csv");
}
function viewAcc(id) {
  const a = acc(id); if (!a) { $("#view").innerHTML = `<p>الحساب غير موجود</p>`; return; }
  if (accP.id !== id) accP = { id, from: "", to: "" };
  const E = entries().filter(e => e.acc === id).sort((x, y) => (x.date || "").localeCompare(y.date || "") || (x.ref || "").localeCompare(y.ref || ""));
  let bE = a.openEGP || 0, bS = a.openSAR || 0;
  const rows = [];
  if (bE || bS) rows.push({ date: "", ref: "", text: "رصيد افتتاحي", cur: bE ? "EGP" : "SAR", amt: bE || bS, bE, bS });
  if (bE && bS) rows.push({ date: "", ref: "", text: "رصيد افتتاحي", cur: "SAR", amt: bS, bE, bS });
  E.forEach(e => { e.cur === "EGP" ? bE += e.amt : bS += e.amt; rows.push({ ...e, bE: r2(bE), bS: r2(bS) }); });
  let shown = rows;
  if (accP.from || accP.to) {
    const f = accP.from, t = accP.to || "9999";
    const before = rows.filter(r => f && (r.date || "") < f), last = before[before.length - 1];
    const pE = last ? last.bE : (f ? (a.openEGP || 0) : 0), pS = last ? last.bS : (f ? (a.openSAR || 0) : 0);
    shown = rows.filter(r => r.date ? r.date >= (f || "") && r.date <= t : !f);
    if (f) shown.unshift({ date: f, ref: "", text: "رصيد سابق (قبل الفترة)", amt: null, bE: r2(pE), bS: r2(pS) });
  }
  const fin = shown.length ? { EGP: shown[shown.length - 1].bE, SAR: shown[shown.length - 1].bS } : { EGP: 0, SAR: 0 };
  const um = umSummary(E);
  const myOps = S.ops.filter(o => o.customer === id).sort(byNew);
  const sum = (k, f) => r2(E.filter(f).reduce((s, e) => s + (e.cur === k ? Math.abs(e.amt) : 0), 0));
  const isC = a.kind === "customer" || a.kind === "company" || a.kind === "supplier";
  const spent = myOps.reduce((s, o) => (s.EGP += o.calc?.cost?.EGP || 0, s.SAR += o.calc?.cost?.SAR || 0, s), { EGP: 0, SAR: 0 });
  $("#view").innerHTML = `<div class="row"><h1>${esc(a.name)}</h1><span class="tag open">${KINDS[a.kind]}</span><span class="n mut">${esc(a.phone || "")}</span><span class="sp"></span>
   <button class="btn g" id="ed">تعديل</button><button class="btn" id="nt">تحويل</button><button class="btn g" id="ne">📝 قيد عليه/له</button>${isC ? `<a class="btn o" href="#/op/new" id="no">+ عملية لهذا العميل</a>` : ""}<a class="btn g" href="#/recon/${a.id}">🔍 مطابقة كشف</a><button class="btn g" id="ps">طباعة كشف حساب</button><button class="btn" id="wst" style="background:#25d366">📤 كشف واتساب</button></div>
  <div class="grid g4">
   <div class="stat"><span>الرصيد جنيه</span><b>${balTxt(r2(bE), a.kind)}</b></div><div class="stat"><span>الرصيد ريال</span><b>${balTxt(r2(bS), a.kind)}</b></div>
   ${isC ? `<div class="stat"><span>إجمالي عملياته (بيع)</span><b>${N(sum("EGP", e => e.kind === "sale"))} ج ${sum("SAR", e => e.kind === "sale") ? " / " + fmt(sum("SAR", e => e.kind === "sale")) + " ر" : ""}</b></div>
   <div class="stat"><span>إجمالي اللي حوّله / دفعه</span><b class="pos">${N(sum("EGP", e => e.kind === "pay" && e.amt < 0))} ج ${sum("SAR", e => e.kind === "pay" && e.amt < 0) ? " / " + fmt(sum("SAR", e => e.kind === "pay" && e.amt < 0)) + " ر" : ""}</b></div>
   <div class="stat"><span>إجمالي اللي صرفناه على عملياته</span><b>${N(spent.EGP)} ج ${spent.SAR ? " / " + fmt(spent.SAR) + " ر" : ""}</b></div>
   <div class="stat"><span>عدد العمليات</span><b>${myOps.length} <small class="mut">(${myOps.filter(o => o.status !== "closed").length} مفتوحة)</small></b></div>` : ""}
  </div><br>
  ${isC ? `<div class="card"><h2>عملياته</h2>${opsTable(myOps)}</div>` : ""}
  <div class="card"><h2>كشف الحساب</h2>
  <div class="row" style="gap:8px;align-items:flex-end"><div><label>من</label><input type="date" id="sf" value="${accP.from}"></div><div><label>إلى</label><input type="date" id="st" value="${accP.to}"></div>${accP.from || accP.to ? `<button class="btn g sm" id="sclr">كل الفترات</button>` : ""}<span class="sp"></span><button class="btn g" id="scsv">⬇️ تحميل الكشف Excel</button></div>
  <p class="mut" style="font-size:13px">موجب = عليه لنا (أو فلوس داخلة للخزينة) · سالب = له عندنا (أو فلوس خارجة)</p>
  ${shown.length ? `<div class="tw"><table><tr><th>التاريخ</th><th>المرجع</th><th>البيان</th>${um.all ? "<th>التأشيرة</th>" : ""}<th>جنيه</th><th>ريال</th><th>رصيد ج</th><th>رصيد ر</th></tr>
  ${[...shown].reverse().map(r => `<tr ${r.opId ? `class="cl" data-o="${r.opId}"` : ""}><td class="n">${esc(r.date)}</td><td class="n">${esc(r.ref || "")}</td><td>${esc(r.text)}</td>${um.all ? `<td style="white-space:nowrap;color:${r.um ? "#a35d00" : "#15803d"}"><b>${r.ust || ""}</b></td>` : ""}<td>${r.amt != null && r.cur === "EGP" ? N(r.amt, r.amt < 0 ? "neg" : "") : ""}</td><td>${r.amt != null && r.cur === "SAR" ? N(r.amt, r.amt < 0 ? "neg" : "") : ""}</td><td>${N(r.bE)}</td><td>${N(r.bS)}</td></tr>`).join("")}</table></div>` : `<p class="mut">لا توجد حركات${accP.from || accP.to ? " في الفترة دي" : ""}</p>`}
  ${um.all ? `<div class="card" style="background:#fff7e6;border-color:#f0c36d;margin-top:10px"><h3 style="margin-top:0">⏳ تأشيرات عمرة لم تصدر بعد: ${um.n} من ${um.all}</h3>
   <p style="margin:4px 0">قيمتها: <b>${um.n ? [um.EGP ? fmt(Math.abs(um.EGP)) + " ج" : "", um.SAR ? fmt(Math.abs(um.SAR)) + " ر" : ""].filter(Boolean).join(" / ") + (um.EGP + um.SAR > 0 ? " عليه" : " له") : "0 — كل التأشيرات صدرت ✅"}</b></p>
   <p class="mut" style="font-size:13px;margin:4px 0">المبلغ ده متحسب في الرصيد فوق. الرصيد من غيرها: ${N(r2(bE - um.EGP))} ج${bS || um.SAR ? " / " + fmt(r2(bS - um.SAR)) + " ر" : ""}</p></div>` : ""}</div>`;
  bindRows();
  $("#ed").onclick = () => accountModal(a);
  $("#ps").onclick = () => printStatement(a, shown, fin, um, accP);
  const setP = () => { accP = { id, from: $("#sf").value, to: $("#st").value }; viewAcc(id); };
  $("#sf").onchange = setP; $("#st").onchange = setP; if ($("#sclr")) $("#sclr").onclick = () => { accP = { id, from: "", to: "" }; viewAcc(id); };
  $("#scsv").onclick = () => stmtCSV(a, shown, accP); $("#wst").onclick = () => waStatement(a);
  $("#nt").onclick = () => transferModal(isC ? { from: id } : { to: id }); $("#ne").onclick = () => entryModal({ acc: id });
  if ($("#no")) $("#no").onclick = e => { e.preventDefault(); location.hash = "#/op/new"; setTimeout(() => { const i = $("[name=customer]"); if (i) { i.value = accLabel(a); i.dispatchEvent(new Event("change", { bubbles: true })); } }, 50); };
}

/* ---------- link a payment to specific operations ---------- */
function settleWidget(box, getFrom, getCur, amountI, t = {}) {
  let picked = {}; (t.settles || []).forEach(x => picked[x.opId] = num(x.amount)); (t.preSettle || []).forEach(id => picked[id] = null);
  const draw = () => {
    const from = getFrom(), cur = getCur();
    if (!from) { box.innerHTML = ""; return; }
    const B = balances();
    const ops = S.ops.filter(o => o.customer === from).map(o => ({ o, ps: payStatus(o, null, t.id) })).filter(x => x.ps.rem[cur] > 0.01 || picked[x.o.id] !== undefined).sort((a, b) => (a.o.date || "").localeCompare(b.o.date || ""));
    if (!ops.length) { box.innerHTML = `<p class="mut" style="font-size:13px">مفيش عمليات عليها باقي بال${CUR[cur]} للحساب ده.</p>`; return; }
    ops.forEach(x => { if (picked[x.o.id] === null) picked[x.o.id] = x.ps.rem[cur]; });
    box.innerHTML = `<label>💵 التحويل ده سداد لأنهي عمليات؟ (اختياري)</label><div class="stl">${ops.map(({ o, ps }) => `<label class="chk"><input type="checkbox" data-op="${o.id}" ${picked[o.id] !== undefined ? "checked" : ""}> <b class="n">${esc(o.no)}</b> ${TYPES[o.type] || ""} ${esc(o.details?.pax || o.details?.pnr || "")} <span class="mut">— باقي ${fmt(ps.rem[cur])} ${CUR[cur]}</span><input class="sa" data-op="${o.id}" inputmode="decimal" value="${picked[o.id] ?? ps.rem[cur]}" ${picked[o.id] === undefined ? "disabled" : ""}></label>`).join("")}</div>
    <div class="row" style="margin-top:6px"><button type="button" class="btn g sm" id="stAll">سدد الكل</button><span class="mut" id="stSum"></span></div>`;
    const sum = () => { const v = r2(Object.values(picked).reduce((a, b) => a + num(b), 0)); $("#stSum", box).textContent = v ? `إجمالي المحدد ${fmt(v)} ${CUR[cur]}` : ""; return v; };
    box.querySelectorAll("input[type=checkbox]").forEach(c => c.onchange = () => { const i = box.querySelector(`.sa[data-op="${c.dataset.op}"]`); if (c.checked) { picked[c.dataset.op] = num(i.value); i.disabled = false; } else { delete picked[c.dataset.op]; i.disabled = true; } amountI.value = sum() || amountI.value; amountI.dispatchEvent(new Event("input", { bubbles: true })); });
    box.querySelectorAll(".sa").forEach(i => i.oninput = () => { if (picked[i.dataset.op] !== undefined) { picked[i.dataset.op] = num(i.value); amountI.value = sum(); } });
    $("#stAll", box).onclick = () => { ops.forEach(({ o, ps }) => picked[o.id] = ps.rem[cur]); draw(); amountI.value = sum(); amountI.dispatchEvent(new Event("input", { bubbles: true })); };
    const v = sum(); if (v && !num(amountI.value)) amountI.value = v;
  };
  draw();
  return { draw, get: () => Object.entries(picked).filter(([, v]) => num(v) > 0).map(([opId, v]) => ({ opId, amount: r2(num(v)), cur: getCur() })) };
}

/* ---------- AI entry ---------- */
function aiModal() {
  modal(`<h2>✨ إدخال بالكلام</h2>
  <p class="mut" style="font-size:13px">اكتب العملية أو التحويل زي ما بتقولها، أو ارفع صورة إيصال/تذكرة. مثال:<br>
  «تذكرة القاهرة جدة لمحمد أحمد 01012345678 PNR KX7P2Q، بعناها 950 ريال بسعر 13.4، اشتريناها من مصر للطيران بـ 11800 جنيه، أحمد ليه 10% من الربح، ودفع 5000 كاش»<br>
  «حوّل 20000 من البنك لوكيل التأشيرات»</p>
  <textarea id="aiT" rows="6" placeholder="اكتب هنا…"></textarea><br><br>
  <label>صور / مستندات (اختياري — تقدر تختار أكتر من ملف)</label><input type="file" id="aiF" accept="image/*,application/pdf" multiple><div id="aiL" class="mut" style="font-size:13px;margin-top:4px"></div><br>
  <div class="row"><button class="btn" id="aiGo">املأ البيانات</button><button class="btn g" id="aiX">إلغاء</button><span id="aiS" class="mut"></span></div>`, (m, close) => {
    $("#aiX", m).onclick = close; $("#aiT", m).focus();
    $("#aiF", m).onchange = e => { $("#aiL", m).textContent = [...e.target.files].map(f => "📎 " + f.name).join("  "); };
    $("#aiGo", m).onclick = async () => {
      const text = $("#aiT", m).value.trim(), files = [...$("#aiF", m).files];
      if (!text && !files.length) return toast("اكتب العملية أو ارفع صورة");
      if (files.length > 10) return toast("أقصى حاجة 10 ملفات مرة واحدة");
      $("#aiGo", m).disabled = true; const t0 = Date.now(); $("#aiS", m).textContent = "⏳ جاري القراءة…";
      const tick = setInterval(() => { if (!m.isConnected) return clearInterval(tick); const el = $("#aiS", m); if (el && el.textContent.startsWith("⏳")) el.textContent = `⏳ جاري القراءة… ${Math.round((Date.now() - t0) / 1000)} ث`; }, 1000);
      try {
        const parts = [{ text: aiPrompt(text) }];
        const att = [];
        for (const file of files) { const d = await compress(file, 1280); att.push({ name: file.name, data: d }); parts.push({ inlineData: { mimeType: d.slice(5, d.indexOf(";")), data: d.split(",")[1] } }); }
        if (att.length > 1) parts[0].text += `\n(${att.length} attached files belong to the SAME operation/transfer: combine them — e.g. several receipts are several payments, add them all.)`;
        const raw = await api.ai(parts);
        const j = JSON.parse(raw.replace(/^```(json)?|```$/g, "").trim());
        close(); applyAI(j, att);
      } catch (e) { $("#aiS", m).textContent = "❌ " + (e.message || "فشل"); $("#aiGo", m).disabled = false; }
    };
  });
}
function aiPrompt(text) {
  const list = [...S.accounts].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)).slice(0, 400).map(a => a.phone ? `${a.name}|${a.phone}|${a.kind}` : `${a.name}||${a.kind}`).join("\n");
  return `You are the data-entry assistant of an Egyptian travel agency accounting system (النسيم - إبتاح ترافيل). Today is ${today()}.
Read the user's Arabic (Egyptian) message and/or the attached image (ticket, visa, hotel voucher, bank/InstaPay receipt) and return ONLY JSON. type "train" = Haramain high-speed train booking (قطار الحرمين / قطار مكة المدينة); trainTime = departure time, seatClass = class.
Currencies: "EGP" (جنيه/ج/مصري) or "SAR" (ريال/ر/سعودي). Numbers in western digits.
Staff members: ${(S.staff || []).map(x => x.name).join("، ") || "(none)"}. "employee" = the staff member the booking is for ("باسم احمد"، "حجز ابتسام"); "splits" = another staff member who gets "X%" of the profit or a fixed amount from it.
Existing accounts (name|phone|kind). When a person/company/treasury in the message matches one of these, use EXACTLY that name; otherwise write the new name as said:
${list || "(none yet)"}
Kinds: cash=treasury, bank=bank/wallet, custody=money held by an employee, customer, company=corporate customer, supplier, partner=commission earner, expense.
Return one of:
{"kind":"op","type":"ticket|visa|hotel|train|umrah|other","date":"YYYY-MM-DD","customer":{"name":"","phone":""},
 "details":{"pax":"","mobile":"","pnr":"","route":"","airline":"","travelDate":"","visaType":"","passport":"","hotel":"","city":"","checkIn":"","checkOut":"","program":"","trainTime":"","seatClass":"","desc":""},
 "saleRate":0,"buyRate":0,
 "sales":[{"account":"<who pays us, default the customer>","cur":"EGP|SAR","amount":0,"note":""}],
 "costs":[{"account":"<supplier we buy from>","cur":"EGP|SAR","amount":0,"note":""}],
 "comms":[{"account":"<who gets commission>","mode":"profit|sale|fixed","value":0,"cur":"EGP|SAR"}],
 "pays":[{"from":"<account money leaves>","to":"<account money goes to>","cur":"EGP|SAR","amount":0,"toCur":"","toAmount":0,"xRate":0}],
 "closed":false,"employee":"<staff member responsible if mentioned>","splits":[{"employee":"","mode":"profit|fixed","value":0}],"note":"","unclear":"<Arabic note about anything missing or guessed, empty if none>"}
or {"kind":"transfer","date":"YYYY-MM-DD","from":"","to":"","amount":0,"cur":"EGP|SAR","toCur":"","toAmount":0,"xRate":0,"note":"","unclear":""}
${aiRulesTxt()}Rules: "بعنا/سعر البيع" = sales; "اشترينا/التكلفة/من المورد" = costs; "دفع/حوّل/استلمنا منه" by the customer = pays from customer to the named treasury (default the first cash account in the list). Rate words: "بسعر/المعامل" for SAR: sale rate vs purchase rate; if only one rate is given use it for both. "ليه X%" = commission mode profit unless "من البيع". "closed" is true ONLY if the message says the service is finished/delivered (خلصت، اتسلمت، طلعت، اتقفلت، سافر) — being paid alone does NOT mean closed. Omit empty fields and empty arrays.
Message:
${text || "(see image)"}`;
}
function applyAI(j, att = []) {
  const ref = (name, phone) => { if (!name) return ""; const a = findAcc(name, phone); return a ? a.id : "new:" + String(name).trim(); };
  const cur = c => c === "SAR" ? "SAR" : "EGP";
  if (j.kind === "transfer") {
    const t = { from: ref(j.from), to: ref(j.to), amount: num(j.amount), cur: cur(j.cur), toCur: j.toCur && j.toCur !== j.cur ? cur(j.toCur) : "", toAmount: num(j.toAmount), xRate: num(j.xRate), date: j.date || today(), note: j.note || "" };
    t.preFiles = att; if (j.waId) t.waId = j.waId;
    const old = j.editOf && S.transfers.find(x => x.no === String(j.editOf).trim());
    if (j.editOf && !old) toast("مش لاقي التحويل " + j.editOf + " — هيتفتح كتحويل جديد");
    transferModal(old ? { ...old, ...t, id: old.id, no: old.no, files: old.files || [], settles: old.settles, createdAt: old.createdAt } : t); if (j.unclear) toast(j.unclear); return;
  }
  const custName = j.customer?.name || j.details?.pax || "", custId = ref(custName, j.customer?.phone || j.details?.mobile);
  const det = {}; Object.entries(j.details || {}).forEach(([k, v]) => { if (v) det[k] = String(v); });
  if (!det.pax && custName) det.pax = custName; if (!det.mobile && j.customer?.phone) det.mobile = j.customer.phone;
  const sf = n => { if (!n) return ""; const t = String(n).replace(/[أإآ]/g, "ا").trim(); return (S.staff || []).find(x => x.name.replace(/[أإآ]/g, "ا").includes(t) || t.includes(x.name.replace(/[أإآ]/g, "ا")))?.id || ""; };
  S.draft = {
    staffId: sf(j.employee) || myStaff()?.id || "", splits: (j.splits || []).map(x => ({ sid: sf(x.employee), mode: x.mode === "fixed" ? "fixed" : "profit", value: num(x.value) })).filter(x => x.sid && x.value),
    type: TYPES[j.type] ? j.type : "other", date: j.date || today(), status: "open", customer: custId, details: det,
    saleRate: num(j.saleRate) || num(j.buyRate) || "", buyRate: num(j.buyRate) || num(j.saleRate) || "",
    sales: (j.sales || []).map(l => ({ acc: ref(l.account) || custId, cur: cur(l.cur), amount: num(l.amount), note: l.note || "" })),
    costs: (j.costs || []).map(l => ({ acc: ref(l.account), cur: cur(l.cur), amount: num(l.amount), note: l.note || "" })),
    comms: (j.comms || []).map(l => ({ acc: ref(l.account), mode: MODES[l.mode] ? l.mode : "profit", value: num(l.value), cur: cur(l.cur) })),
    pays: (j.pays || []).map(p => ({ from: ref(p.from) || custId, to: ref(p.to), cur: cur(p.cur), amount: num(p.amount), toCur: p.toCur && p.toCur !== p.cur ? cur(p.toCur) : "", toAmount: num(p.toAmount), xRate: num(p.xRate) })),
    files: [], note: j.note || "", aiNote: j.unclear || true, aiClosed: !!j.closed, preFiles: att, waId: j.waId || ""
  };
  if (!S.draft.sales.length) S.draft.sales = [{ acc: custId, cur: "EGP" }];
  if (!S.draft.costs.length) S.draft.costs = [{ cur: "EGP" }];
  S.dirty = false;
  const old = j.editOf && S.ops.find(x => x.no === String(j.editOf).trim());
  if (j.editOf && !old) toast("مش لاقي العملية " + j.editOf + " — هتتفتح كعملية جديدة");
  if (old && old.type !== "svisa") {
    // ✏️ the AI's corrected version of an operation that is already recorded → open its edit form pre-filled
    S.editDraft = { ...structuredClone(old), ...S.draft, type: old.type, id: old.id, no: old.no, files: old.files || [], status: old.status, createdAt: old.createdAt, aiClosed: old.status === "closed" };
    S.draft = null; const h = `#/op/${old.id}/edit`;
    if (location.hash === h) route(); else location.hash = h; return;
  }
  if (location.hash === "#/op/new") route(); else location.hash = "#/op/new";
}

/* ====================================================================================
   📥 إدخالات من جروب الواتساب: paste the chat → AI turns it into draft operations/transfers →
   the accountant reviews each one in the normal form and saves. Corrections become standing rules
   (accMeta/aiRules) that are added to every AI prompt, so it keeps learning the office's way of writing.
   ==================================================================================== */
const WAQ = () => S.meta?.waQueue?.items || [];
const aiRulesTxt = () => { const r = (S.meta?.aiRules?.text || "").trim(), g = (S.meta?.aiTrain?.glossary || "").trim(); return (g ? `Office WhatsApp-group glossary (learned from the real group and the recorded entries):\n${g}\n` : "") + (r ? `Office rules learned from the accountant's corrections (follow them strictly):\n${r}\n` : ""); };
const hashStr = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
async function waSave(items, seen) {
  const d = { items: items.slice(-300) }; if (seen) d.seen = seen.slice(-4000); else d.seen = S.meta?.waQueue?.seen || [];
  await api.commit([{ col: "accMeta", id: "waQueue", data: d }]);
  S.meta = { ...S.meta, waQueue: { id: "waQueue", ...d } };
}
function waDone(id, ref) {
  if (String(id).startsWith("chat:")) return chatApproved(id.slice(5), ref);
  waSave(WAQ().filter(x => x.id !== id)).catch(() => { });
}
// split a pasted WhatsApp chat into messages (supports "[6/12/26, 10:15:32 AM] Name: text" and "6/12/26, 10:15 - Name: text")
function waSplit(txt) {
  const L = txt.replace(/\r/g, "").replace(/[\u200e\u200f\u202a-\u202e]/g, "").split("\n"), M = [];
  const head = /^\[?(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}),?\s+([\d:]+\s*(?:[AaPp][Mm]|ص|م)?)\]?\s*(?:-\s*)?([^:]{1,40}):\s?(.*)$/;
  for (const l of L) { const m = l.match(head); if (m) M.push({ date: m[1], time: m[2], sender: m[3].trim(), text: m[4] }); else if (M.length) M[M.length - 1].text += "\n" + l; else if (l.trim()) M.push({ date: "", time: "", sender: "", text: l }); }
  return M.filter(m => m.text.trim() && !/^(<.*(omitted|محذوف|attached|مرفق).*>|.*تم حذف هذه الرسالة.*|This message was deleted)$/i.test(m.text.trim()));
}
function waPrompt(chunk) {
  return aiPrompt(chunk).replace("Return one of:", `The message below is a PASTED WHATSAPP GROUP CHAT where the agency's staff report their work (each line: [date time] sender: text).
Extract EVERY financial entry: new operations (tickets, visas, hotels, Umrah, other services sold), customer payments, transfers between accounts/treasuries, supplier payments, expenses.
Ignore greetings, questions, jokes, and anything that is not an entry. If a later message adds details to an operation reported earlier in this chat (its cost, a payment, the PNR), merge them into ONE item.
If a payment refers to an operation not in this chat (e.g. «محمد علي دفع 3000 كاش»), return it as a transfer from that customer to the treasury.
"employee" defaults to the sender when the sender is a staff member. "date" = the message date (YYYY-MM-DD, the chat may use D/M/YY).
Return ONLY {"items":[ ... ]} where each item is one of the objects below PLUS "src" (the original message text it came from, short), "sender" and "time". If nothing financial: {"items":[]}.
Each item is one of:`);
}
function waSummary(j) {
  if (j.kind === "transfer") return `💸 تحويل ${fmt(num(j.amount))} ${CUR[j.cur] || "ج"}: ${esc(j.from || "؟")} ← ${esc(j.to || "؟")}`;
  const sum = (L, c) => (L || []).filter(l => (l.cur || "EGP") === c).reduce((a, l) => a + num(l.amount), 0);
  const money = L => ["EGP", "SAR"].map(c => sum(L, c) ? `${fmt(sum(L, c))} ${c === "SAR" ? "ر" : "ج"}` : "").filter(Boolean).join(" + ") || "—";
  const pay = (j.pays || []).reduce((a, p) => a + num(p.amount), 0);
  return `🧾 ${TYPES[j.type] || "عملية"} — <b>${esc(j.customer?.name || j.details?.pax || "؟")}</b> · بيع ${money(j.sales)} · تكلفة ${money(j.costs)}${pay ? ` · دفع ${fmt(pay)}` : ""}${j.closed ? " · ✓ مقفولة" : ""}`;
}
function viewWa() {
  const Q = WAQ();
  $("#view").innerHTML = `<div class="row"><h1>📥 إدخالات من الواتساب</h1></div>
  <div class="card"><p class="mut" style="font-size:13px;margin-top:0">من جروب الموظفين: حدّد الرسايل وانسخها (أو ⋮ ← More ← Export chat ← Without media وافتح الملف وانسخه) والصقها هنا. الرسايل اللي اتقرت قبل كده بتتشال لوحدها، فتقدر تلصق الشات كله كل مرة.</p>
   <textarea id="wt" rows="7" placeholder="الصق رسايل الجروب هنا…"></textarea><br><br>
   <div class="row"><button class="btn" id="wgo">✨ طلّع العمليات</button><span id="ws" class="mut"></span></div></div>
  <div class="card"><h2>مستني المراجعة (${Q.length})</h2>${Q.length ? `<p class="mut" style="font-size:13px;margin-top:0">"راجع واحفظ" بيفتح الفورم متعبي — راجعه وصلّح أي حاجة واحفظ، والبند بيختفي من هنا لوحده.</p>` + Q.map(x => `<div class="card" style="margin:8px 0;padding:10px"><div>${waSummary(x.j)}</div>
     <div class="mut" style="font-size:12px;margin:4px 0">${esc(x.sender || "")} ${esc(x.time || "")} — «${esc(String(x.src || "").slice(0, 220))}»</div>${x.j.unclear ? `<div class="warn" style="font-size:13px">⚠️ ${esc(x.j.unclear)}</div>` : ""}
     <div class="row"><button class="btn sm" data-go="${x.id}">✏️ راجع واحفظ</button><button class="btn sm g" data-fix="${x.id}">❌ غلط؟ علّمه</button><button class="btn sm red" data-del="${x.id}">تجاهل</button></div></div>`).join("") : `<p class="mut">مفيش حاجة مستنية.</p>`}</div>
  <div class="card"><h2>🧠 اللي الـ AI اتعلمه</h2><p class="mut" style="font-size:13px;margin-top:0">قواعد بيمشي عليها في كل إدخال (من هنا ومن الإدخال بالكلام). كل "علّمه" بتتضاف هنا، وتقدر تعدلها. مثال: «كلمة "كاش" يعني خزنة المحل» · «"ند" = ندى» · «الباركود بيتدفع لـ يوسف للسياحة».</p>
   <textarea id="wr" rows="5">${esc(S.meta?.aiRules?.text || "")}</textarea><br><br><button class="btn g" id="wrs">حفظ القواعد</button></div>`;
  $("#wrs").onclick = async () => { try { await api.commit([{ col: "accMeta", id: "aiRules", data: { text: $("#wr").value.trim(), at: Date.now(), by: S.email } }]); toast("✅ اتحفظت"); } catch (e) { toast(e.message); } };
  $$("[data-go]").forEach(b => b.onclick = () => { const x = WAQ().find(i => i.id === b.dataset.go); if (x) applyAI({ ...x.j, waId: x.id }); });
  $$("[data-del]").forEach(b => b.onclick = async () => { if (!confirm("تتجاهل البند ده؟")) return; await waSave(WAQ().filter(i => i.id !== b.dataset.del)); viewWa(); });
  $$("[data-fix]").forEach(b => b.onclick = async () => {
    const x = WAQ().find(i => i.id === b.dataset.fix); if (!x) return;
    const n = prompt("إيه الغلط؟ اكتب القاعدة الصح عشان الـ AI يمشي عليها بعد كده (مثال: «تحويل لأشرف يعني لعهدة أشرف مش لحسابه»):"); if (!n || !n.trim()) return;
    const t = ((S.meta?.aiRules?.text || "").trim() + `\n- ${n.trim()}`).trim();
    try { await api.commit([{ col: "accMeta", id: "aiRules", data: { text: t, at: Date.now(), by: S.email } }]); S.meta = { ...S.meta, aiRules: { id: "aiRules", text: t } }; toast("✅ اتعلّمها — دوس \"راجع واحفظ\" وصلّح البند ده بإيدك"); viewWa(); } catch (e) { toast(e.message); }
  });
  $("#wgo").onclick = async () => {
    const txt = $("#wt").value.trim(); if (!txt) return toast("الصق الرسايل الأول");
    const seen = new Set(S.meta?.waQueue?.seen || []), msgs = waSplit(txt).map(m => ({ ...m, h: hashStr(m.sender + "|" + m.date + "|" + m.time + "|" + m.text.trim()) }));
    const fresh = msgs.filter(m => !seen.has(m.h));
    if (!fresh.length) return toast("كل الرسايل دي اتقرت قبل كده");
    const chunks = []; let cur = "";
    for (const m of fresh) { const line = m.sender ? `[${m.date} ${m.time}] ${m.sender}: ${m.text}` : m.text; if (cur.length + line.length > 12000 && cur) { chunks.push(cur); cur = ""; } cur += line + "\n"; }
    if (cur) chunks.push(cur);
    $("#wgo").disabled = true; const got = [];
    try {
      for (let i = 0; i < chunks.length; i++) {
        $("#ws").textContent = `⏳ بيقرا ${fresh.length} رسالة… ${chunks.length > 1 ? `(${i + 1}/${chunks.length})` : ""}`;
        const raw = await api.ai([{ text: waPrompt(chunks[i]) }]);
        const j = JSON.parse(raw.replace(/^```(json)?|```$/g, "").trim());
        (Array.isArray(j) ? j : j.items || []).forEach(it => { if (it && (it.kind === "op" || it.kind === "transfer")) got.push({ id: api.newId("accMeta"), j: it, src: it.src || "", sender: it.sender || "", time: it.time || "", at: Date.now(), by: S.email }); });
      }
      fresh.forEach(m => seen.add(m.h));
      await waSave(WAQ().concat(got), [...seen]);
      $("#wt").value = ""; toast(got.length ? `✅ طلع ${got.length} بند للمراجعة` : "مفيش عمليات في الرسايل دي"); viewWa();
    } catch (e) { $("#ws").textContent = "❌ " + (e.message || "فشل"); $("#wgo").disabled = false; }
  };
}

/* ====================================================================================
   🔍 مطابقة كشف حساب: upload the other side's statement (PDF / photo / Excel / CSV) → AI reads its rows →
   they are matched against our ledger for that account → report: what matches, what is only on one side,
   amount differences, and how they explain the difference in the final balance.
   Amounts are always from OUR side: + = عليه (he owes us more), − = له (we owe him more).
   ==================================================================================== */
let RECON = null;
function reconPrompt(a, cur, csv) {
  return `You read an ACCOUNT STATEMENT (كشف حساب) for an Egyptian travel agency accounting system. Today is ${today()}.
WE are the agency "النسيم - إبتاح ترافيل" (owner عبدالرحمن فوزي, staff ${(S.staff || []).map(x => x.name).join("، ")}). The other party of this account is "${a.name}".
The statement may be ISSUED BY THE OTHER PARTY about us (e.g. titled "كشف حساب السيد عبد الرحمن فوزي") or ISSUED BY US / our old app about them (e.g. titled "كشف حساب ${a.name}").
Return every movement row converted to OUR point of view: "amount" > 0 means the other party owes us MORE after this row (we paid them, they received money for us, they bought from us, a refund/credit they owe us); "amount" < 0 means we owe them MORE (they sold/issued something to us, they paid us or paid on our behalf).
How to convert: if issued by the other party, THEIR debit/مدين/عليه toward us = we owe them = negative, THEIR credit/دائن/له = positive. If issued by us, عليه = positive, له = negative. Use the running balance column to check every sign: consecutive balances must change by exactly the row amount.
Opening-balance rows (رصيد أول المدة / رصيد سابق) go to "opening", not to rows. Rows with no amount are skipped. Keep the reference numbers (بوكست، إيصال، PNR) in "ref" and the description in "desc" (short Arabic). Dates as YYYY-MM-DD (input may be DD/MM/YYYY).
Only rows in currency ${cur} (${CUR[cur]}); if the statement converts riyals to pounds, use the pound amount.
Also copy each row's running balance exactly as printed (with its sign as printed, ignore direction) into "bal" (null if the statement has no balance column), and the printed opening balance into "openBal".
Return ONLY JSON: {"issuer":"them|us","opening":0,"openBal":0,"closing":0,"rows":[{"date":"YYYY-MM-DD","desc":"","ref":"","amount":0,"bal":0}]}
"opening" and "closing" are balances from OUR point of view (positive = they owe us). If the statement shows no closing balance, compute it.
${csv ? "Statement (spreadsheet as CSV):\n" + csv : ""}`;
}
async function reconRead(file, a, cur) {
  let parts;
  if (/\.(xlsx|xls|ods)$/i.test(file.name)) {
    if (!self.XLSX) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"; s.onload = ok; s.onerror = () => no(new Error("تعذر تحميل قارئ الإكسل")); document.head.appendChild(s); });
    const wb = XLSX.read(await file.arrayBuffer()); const csv = wb.SheetNames.map(n => XLSX.utils.sheet_to_csv(wb.Sheets[n])).join("\n").slice(0, 60000);
    parts = [{ text: reconPrompt(a, cur, csv) }];
  } else if (/\.(csv|txt)$/i.test(file.name)) parts = [{ text: reconPrompt(a, cur, (await file.text()).slice(0, 60000)) }];
  else {
    let d;
    if (file.type === "application/pdf") { if (file.size > 6e6) throw new Error("الملف أكبر من 6MB"); d = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); }); }
    else d = await compress(file, 2200);
    parts = [{ text: reconPrompt(a, cur, "") }, { inlineData: { mimeType: d.slice(5, d.indexOf(";")), data: d.split(",")[1] } }];
  }
  const raw = await api.ai(parts);
  const j = JSON.parse(raw.replace(/^```(json)?|```$/g, "").trim());
  j.rows = (j.rows || []).map((r, i) => ({ i, date: String(r.date || "").slice(0, 10), desc: String(r.desc || ""), ref: String(r.ref || ""), amt: r2(num(r.amount)), bal: r.bal == null || r.bal === "" ? null : num(r.bal) })).filter(r => r.amt);
  // the model sometimes flips a sign: the printed running balance is the truth. Find how their balance maps to our
  // direction (k = ±1) from the rows that agree, then fix every row whose size matches the balance change.
  const R = j.rows, hasB = R.filter(r => r.bal != null).length >= Math.max(3, R.length * 0.6);
  if (hasB) {
    const start = j.openBal != null && j.openBal !== "" ? num(j.openBal) : (R[0].bal != null ? R[0].bal - R[0].amt : 0);
    const dl = R.map((r, i) => r.bal == null ? null : r2(r.bal - (i ? (R[i - 1].bal ?? 0) : start)));
    const votes = k => R.filter((r, i) => dl[i] != null && Math.abs(r.amt - k * dl[i]) < 0.01).length;
    const k = votes(1) >= votes(-1) ? 1 : -1; let fixed = 0;
    R.forEach((r, i) => { if (dl[i] != null && Math.abs(Math.abs(r.amt) - Math.abs(dl[i])) < 0.01 && Math.abs(r.amt - k * dl[i]) > 0.01) { r.amt = r2(k * dl[i]); fixed++; } });
    const last = [...R].reverse().find(r => r.bal != null); if (last) j.closing = r2(k * last.bal);
    j.opening = r2(k * start); j.fixed = fixed;
  }
  return j;
}
const dDiff = (a, b) => Math.abs((Date.parse(a) || 0) - (Date.parse(b) || 0)) / 864e5;
function reconMatch(ours, theirs, win = 20) {
  const O = ours.map(x => ({ ...x, m: null })), T = theirs.map(x => ({ ...x, m: null })), pairs = [], combos = [], diffs = [];
  // 1) same amount, closest date
  for (const t of T) { const c = O.filter(o => !o.m && Math.abs(o.amt - t.amt) < 0.01 && dDiff(o.date, t.date) <= win).sort((a, b) => dDiff(a.date, t.date) - dDiff(b.date, t.date))[0]; if (c) { c.m = t.m = "ok"; pairs.push({ o: [c], t: [t] }); } }
  // 2) two-to-one either way (e.g. we recorded 15,500 + 15,500, they recorded 31,000)
  const two = (A, B, side) => { for (const b of B.filter(x => !x.m)) { const L = A.filter(x => !x.m && Math.sign(x.amt) === Math.sign(b.amt) && dDiff(x.date, b.date) <= win); let done = false;
    for (let i = 0; i < L.length && !done; i++) for (let k = i + 1; k < L.length && !done; k++) if (Math.abs(L[i].amt + L[k].amt - b.amt) < 0.01) { L[i].m = L[k].m = b.m = "ok"; combos.push(side === "o" ? { o: [L[i], L[k]], t: [b] } : { o: [b], t: [L[i], L[k]] }); done = true; } } };
  two(O, T, "o"); two(T, O, "t");
  // 3) same sign, close date and close amount → amount differs
  for (const t of T.filter(x => !x.m)) { const c = O.filter(o => !o.m && Math.sign(o.amt) === Math.sign(t.amt) && dDiff(o.date, t.date) <= 5 && Math.abs(o.amt - t.amt) <= Math.max(500, Math.abs(t.amt) * 0.05)).sort((a, b) => Math.abs(a.amt - t.amt) - Math.abs(b.amt - t.amt))[0]; if (c) { c.m = t.m = "diff"; diffs.push({ o: c, t, d: r2(t.amt - c.amt) }); } }
  return { pairs, combos, diffs, onlyO: O.filter(x => !x.m), onlyT: T.filter(x => !x.m) };
}
function reconRun() {
  const R = RECON, a = acc(R.accId); if (!a || !R.j) return;
  const opn = { EGP: num(a.openEGP), SAR: num(a.openSAR) }[R.cur] || 0;
  const all = entries().filter(e => e.acc === a.id && e.cur === R.cur).map((e, i) => ({ i, date: e.date || "", ref: e.ref || "", desc: e.text || "", amt: r2(e.amt), opId: e.opId, trId: e.trId })).sort((x, y) => x.date.localeCompare(y.date));
  const sign = R.flip ? -1 : 1, theirs = R.j.rows.map(r => ({ ...r, amt: r2(r.amt * sign) }));
  // our side starts a little before their first row: the same payment is often booked a few days apart
  const dates = theirs.map(r => r.date).filter(Boolean).sort(), back = d => d ? new Date(Date.parse(d) - 20 * 864e5).toISOString().slice(0, 10) : "";
  const from = R.from || back(dates[0]), to = R.to || dates[dates.length - 1] || today();
  // an account carried over from the old app starts with one opening balance: compare their running balance on
  // that day with it, and only match the movements after it one by one
  const cut = opn && a.createdAt ? new Date(a.createdAt + 2 * 3600e3).toISOString().slice(0, 10) : "";
  const usePre = cut && dates[0] && dates[0] < cut;
  const from2 = usePre ? cut : from, back20 = usePre ? back(cut) : "";
  const before = usePre ? r2(opn + all.filter(e => e.date < cut).reduce((s, e) => s + e.amt, 0)) : r2(opn + all.filter(e => e.date < from).reduce((s, e) => s + e.amt, 0));
  const ours = all.filter(e => e.date >= from2 && e.date <= to);
  // rows a little before the cut may still be the same thing we booked after it (or have no clear date)
  const tRows = usePre ? theirs.filter(r => r.date >= back20) : theirs;
  const res = reconMatch(ours, tRows);
  let pre = null;
  if (usePre) {
    const un = new Set(res.onlyT.map(r => r.i));
    const tPre = theirs.filter(r => r.date < cut && (r.date < back20 || un.has(r.i)));
    res.onlyT = res.onlyT.filter(r => r.date >= cut);
    const tBal = r2(r2(num(R.j.opening) * sign) + tPre.reduce((s, r) => s + r.amt, 0));
    pre = { cut, tBal, oBal: before, n: tPre.length };
  }
  const oClose = r2(before + ours.reduce((s, e) => s + e.amt, 0)), tOpen = r2(num(R.j.opening) * sign), tClose = r2(num(R.j.closing) * sign) || r2(tOpen + theirs.reduce((s, e) => s + e.amt, 0));
  RECON.res = { ...res, from, to, tFrom: dates[0] || from, before, oClose, tOpen: pre ? pre.tBal : tOpen, tClose, nO: ours.length, nT: tRows.length - (pre ? theirs.filter(r => r.date < pre.cut && r.date >= back20 && !res.pairs.concat(res.combos).some(p => p.t.some(x => x.i === r.i))).length : 0), pre };
}
function reconText() {
  const R = RECON, r = R.res, a = acc(R.accId), c = R.cur === "SAR" ? "ريال" : "جنيه", f = x => fmt(Math.abs(x));
  const side = x => x > 0.01 ? `عليكم لينا ${f(x)} ${c}` : x < -0.01 ? `لحضرتكم علينا ${f(x)} ${c}` : "صفر";
  const L = [`السلام عليكم، راجعنا كشف حساب ${a.name} من ${r.tFrom} لـ ${r.to}:`, `• الرصيد عندكم: ${side(r.tClose)}`, `• الرصيد عندنا: ${side(r.oClose)}`];
  if (Math.abs(r.tClose - r.oClose) < 0.01) L.push("الحسابين مطابقين ✅");
  else {
    L.push(`الفرق ${f(r.tClose - r.oClose)} ${c}، وتفاصيله:`);
    r.onlyT.forEach(x => L.push(`- عندكم ومش عندنا: ${x.date} ${x.desc}${x.ref ? " (" + x.ref + ")" : ""} — ${f(x.amt)} ${x.amt < 0 ? "علينا" : "لينا"}`));
    r.onlyO.forEach(x => L.push(`- عندنا ومش عندكم: ${x.date} ${x.desc}${x.ref ? " (" + x.ref + ")" : ""} — ${f(x.amt)} ${x.amt < 0 ? "علينا" : "لينا"}`));
    r.diffs.forEach(x => L.push(`- مبلغ مختلف: ${x.t.date} ${x.t.desc} — عندكم ${f(x.t.amt)} وعندنا ${f(x.o.amt)}`));
    if (Math.abs(r.tOpen - r.before) > 0.01) L.push(r.pre ? `- الرصيد يوم ${r.pre.cut}: عندكم ${side(r.tOpen)} وعندنا ${side(r.before)} (الفرق ${f(r.tOpen - r.before)})` : `- رصيد أول المدة: عندكم ${side(r.tOpen)} وعندنا ${side(r.before)}`);
  }
  L.push("برجاء المراجعة والرد. شكراً."); return L.join("\n");
}
function viewRecon(id) {
  if (!RECON || (id && RECON.accId !== id)) RECON = { accId: id || RECON?.accId || "", cur: "EGP", flip: false };
  const R = RECON, a = acc(R.accId);
  const rowsT = L => L.map(x => `<tr${x.opId || x.trId ? ` class="cl" data-o="${x.opId || ""}" data-t="${x.trId || ""}"` : ""}><td class="n">${esc(x.date)}</td><td class="n">${esc(x.ref || "")}</td><td>${esc(x.desc || "")}</td><td>${N(x.amt, x.amt < 0 ? "neg" : "")}</td></tr>`).join("");
  const tb = (L, h) => L.length ? `<div class="tw"><table><tr><th>التاريخ</th><th>المرجع</th><th>البيان</th><th>المبلغ (+ عليه / − له)</th></tr>${rowsT(L)}</table></div>` : `<p class="mut">${h}</p>`;
  let out = "";
  if (R.res) {
    const r = R.res, dif = r2(r.tClose - r.oClose), sT = r.onlyT.reduce((s, x) => s + x.amt, 0), sO = r.onlyO.reduce((s, x) => s + x.amt, 0), sD = r.diffs.reduce((s, x) => s + x.d, 0), dOpen = r2(r.tOpen - r.before);
    const unexpl = r2(dif - (sT - sO + sD + dOpen));
    out = `<div class="card"><h2>النتيجة</h2><div class="grid g4">
      <div class="stat"><span>الرصيد في كشفهم</span><b>${balTxt(r.tClose, a.kind)}</b></div><div class="stat"><span>الرصيد عندنا (لحد ${esc(r.to)})</span><b>${balTxt(r.oClose, a.kind)}</b></div>
      <div class="stat"><span>الفرق</span><b class="${Math.abs(dif) < 0.01 ? "pos" : "neg"}">${Math.abs(dif) < 0.01 ? "مطابق ✅" : fmt(dif)}</b></div><div class="stat"><span>بنود متطابقة</span><b>${r.pairs.length + r.combos.length} <small class="mut">من ${r.nT} عندهم / ${r.nO} عندنا</small></b></div></div>
      ${r.pre ? `<p style="font-size:14px">📌 الحساب ده دخل السيستم يوم ${esc(r.pre.cut)} برصيد افتتاحي من السيستم القديم، فـ ${r.pre.n} بند قبل اليوم ده اتقارنوا كرصيد: <b>رصيدهم يومها ${balTxt(r.pre.tBal, a.kind)}</b> · <b>رصيدنا الافتتاحي ${balTxt(r.pre.oBal, a.kind)}</b> ${Math.abs(r.pre.tBal - r.pre.oBal) < 0.01 ? "✅" : `→ فرق <b class="neg">${fmt(r.pre.tBal - r.pre.oBal)}</b> (راجعه مع كشف السيستم القديم)`}</p>` : ""}
      ${R.j.fixed ? `<p class="mut" style="font-size:12px">اتصلح اتجاه ${R.j.fixed} بند من عمود الرصيد في الكشف.</p>` : ""}
      <p class="mut" style="font-size:13px">الفرق = بنود عندهم بس (${fmt(sT)}) − بنود عندنا بس (${fmt(sO)}) + فروق مبالغ (${fmt(sD)})${Math.abs(dOpen) > 0.01 ? ` + ${r.pre ? "فرق الرصيد قبل السيستم" : "فرق رصيد أول المدة"} (${fmt(dOpen)})` : ""}${Math.abs(unexpl) > 1 ? ` · <b class="neg">باقي ${fmt(unexpl)} مش متفسر — غالباً الـ AI قرا بند غلط، راجع كشفهم</b>` : ""}</p>
      <div class="row"><button class="btn" id="rwa">📋 انسخ رسالة للمحاسب</button><button class="btn g" id="rpr">🖨️ طباعة</button><button class="btn g" id="rfl">↕️ اعكس إشارات كشفهم</button>
       <label style="display:flex;gap:6px;align-items:center">من <input type="date" id="rfr" value="${esc(r.from)}" style="width:auto"></label><label style="display:flex;gap:6px;align-items:center">لحد <input type="date" id="rto" value="${esc(r.to)}" style="width:auto"></label></div></div>
     <div class="card"><h2 class="neg">في كشفهم ومش عندنا (${r.onlyT.length})</h2>${tb(r.onlyT, "مفيش")}</div>
     <div class="card"><h2 class="neg">عندنا ومش في كشفهم (${r.onlyO.length})</h2>${tb(r.onlyO, "مفيش")}</div>
     <div class="card"><h2>مبالغ مختلفة (${r.diffs.length})</h2>${r.diffs.length ? `<div class="tw"><table><tr><th>التاريخ</th><th>البيان عندهم</th><th>عندهم</th><th>عندنا</th><th>الفرق</th></tr>${r.diffs.map(x => `<tr><td class="n">${esc(x.t.date)}</td><td>${esc(x.t.desc)}</td><td>${N(x.t.amt)}</td><td>${N(x.o.amt)}</td><td>${N(x.d, "neg")}</td></tr>`).join("")}</table></div>` : `<p class="mut">مفيش</p>`}</div>
     <div class="card"><h2 class="pos">متطابق (${r.pairs.length + r.combos.length})</h2><details><summary>اعرض</summary><div class="tw"><table><tr><th>عندهم</th><th>عندنا</th><th>المبلغ</th></tr>${r.pairs.concat(r.combos).map(p => `<tr><td>${p.t.map(x => esc(x.date + " " + x.desc)).join("<br>")}</td><td>${p.o.map(x => esc(x.date + " " + (x.ref || "") + " " + x.desc)).join("<br>")}</td><td>${p.t.map(x => fmt(x.amt)).join(" + ")}${p.o.length > 1 ? ` = ${p.o.map(x => fmt(x.amt)).join(" + ")}` : ""}</td></tr>`).join("")}</table></div></details></div>`;
  }
  $("#view").innerHTML = `<div class="row"><h1>🔍 مطابقة كشف حساب</h1></div>
   <div class="card"><p class="mut" style="font-size:13px;margin-top:0">اختار الحساب وارفع الكشف اللي جالك من الشركة (PDF أو صورة أو إكسل). الـ AI بيقرا البنود ويقارنها بحسابنا، ويطلعلك الفرق فين بالظبط.</p>
    <div class="grid g4"><div style="grid-column:span 2"><label>الحساب</label>${pickerHTML("racc", R.accId, "", "اكتب اسم الشركة…")}</div>
     <div><label>العملة</label><select id="rcur"><option value="EGP">جنيه</option><option value="SAR" ${R.cur === "SAR" ? "selected" : ""}>ريال</option></select></div>
     <div><label>الكشف</label><input type="file" id="rfile" accept="application/pdf,image/*,.xlsx,.xls,.csv,.txt"></div></div><br>
    <div class="row"><button class="btn" id="rgo">✨ طابق</button><span id="rst" class="mut">${R.j ? `اتقرا ${R.j.rows.length} بند من "${esc(R.file || "")}"` : ""}</span></div></div>${out}`;
  const pk = $("#view [name=racc]")?.closest("form, .card") || $("#view"); bindPickers(pk);
  $$("#view tr[data-o], #view tr[data-t]").forEach(tr => tr.onclick = () => { if (tr.dataset.o) location.hash = "#/op/" + tr.dataset.o; else if (tr.dataset.t) { const t = S.transfers.find(x => x.id === tr.dataset.t); if (t) transferModal(t); } });
  $("#rgo").onclick = async () => {
    const id2 = pid($("#view [name=racc]")), f = $("#rfile").files[0];
    if (!id2) return toast("اختار الحساب من القائمة");
    const cur = $("#rcur").value;
    if (!f && !(R.j && R.accId === id2 && R.cur === cur)) return toast("ارفع الكشف");
    $("#rgo").disabled = true;
    try {
      if (f) { $("#rst").textContent = "⏳ بيقرا الكشف… (ممكن ياخد دقيقة)"; const j = await reconRead(f, acc(id2), cur); RECON = { accId: id2, cur, flip: false, j, file: f.name }; }
      else Object.assign(RECON, { accId: id2, cur });
      reconRun();
      // if the AI got the direction backwards, the flipped version matches far more rows
      const k = RECON.res.pairs.length + RECON.res.combos.length; RECON.flip = true; reconRun(); const k2 = RECON.res.pairs.length + RECON.res.combos.length;
      if (k2 <= k) { RECON.flip = false; reconRun(); }
      viewRecon(id2);
    } catch (e) { $("#rst").textContent = "❌ " + (e.message || "فشل"); $("#rgo").disabled = false; }
  };
  if (R.res) {
    $("#rfl").onclick = () => { RECON.flip = !RECON.flip; reconRun(); viewRecon(); };
    $("#rfr").onchange = $("#rto").onchange = () => { RECON.from = $("#rfr").value; RECON.to = $("#rto").value; reconRun(); viewRecon(); };
    $("#rwa").onclick = async () => { const t = reconText(); try { await navigator.clipboard.writeText(t); toast("✅ اتنسخت — الصقها في الواتساب"); } catch (e) { modal(`<h2>الرسالة</h2><textarea rows="14" style="width:100%">${esc(t)}</textarea><br><br><button class="btn g" id="xx">قفل</button>`, (m, close) => $("#xx", m).onclick = close); } };
    $("#rpr").onclick = () => print();
  }
}

/* ====================================================================================
   💬 المنشن / المراجعة: the owner or accountant mentions an employee on an operation to ask for a clarification,
   a request or a review; the employee answers from his own login. Stored in accNotes, visible to its participants.
   ==================================================================================== */
const NKIND = { ask: "❓ استفسار / توضيح", req: "📌 طلب", rev: "🔎 مراجعة" };
const NST = { open: "مستني رد", answered: "اترد عليه", done: "✓ اتقفل" };
const myName = () => myStaff()?.name || S.user?.displayName || S.email.split("@")[0];
const lastMsg = n => (n.msgs || [])[(n.msgs || []).length - 1] || {};
// waiting for me: not closed, last word is someone else's, and I have not opened it since
const notesUnread = () => (S.notes || []).filter(n => (n.parts || []).includes(S.email) && n.status !== "done" && lastMsg(n).by !== S.email && (n.seen?.[S.email.replace(/\./g, "_")] || 0) < (n.updatedAt || 0));
function noteBadge() { const a = $('#nav a[data-h="notes"]'); if (a) { const k = notesUnread().length; a.innerHTML = "💬 المنشن" + (k ? ` <span class="tag late">${k}</span>` : ""); } }
const opLabel = o => [o.no, TYPES[o.type], o.details?.pax || accName(o.customer)].filter(Boolean).join(" · ");
function noteModal(o) {
  // anyone with a login: staff with an email, users with full access (the accountant) and the owner
  const P = new Map();
  (S.staff || []).filter(x => !x.off && x.email).forEach(x => P.set(x.email.toLowerCase(), { email: x.email.toLowerCase(), name: x.name, id: x.id }));
  (S.users || []).filter(u => u.role === "full").forEach(u => { if (!P.has(u.id)) P.set(u.id, { email: u.id, name: staffBy(u.staffId)?.name || u.name || u.id.split("@")[0] + " (صلاحية كاملة)" }); });
  if (OWNER && !P.has(OWNER)) P.set(OWNER, { email: OWNER, name: "المدير" });
  const ppl = [...P.values()].filter(x => x.email !== S.email);
  if (!ppl.length) return toast("مفيش حد ليه إيميل دخول — ضيف الإيميل من صفحة الموظفين أو المستخدمين");
  const me = myStaff()?.id;
  modal(`<h2>💬 منشن على ${esc(opLabel(o))}</h2>
  <div class="grid g2"><div><label>لمين</label><select id="nto">${ppl.map(x => `<option value="${esc(x.email)}" ${x.id && x.id === o.staffId && x.id !== me ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>
  <div><label>النوع</label><select id="nk">${Object.entries(NKIND).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select></div></div>
  <label>الرسالة</label><textarea id="ntx" rows="4" placeholder="مثلاً: التكلفة دي اتدفعت من أنهي حساب؟ / ابعت صورة الإيصال / راجع سعر البيع"></textarea><br><br>
  <div class="row"><button class="btn" id="nok">إرسال</button><button class="btn g" id="nx">إلغاء</button></div>`, (m, close) => {
    $("#nx", m).onclick = close; $("#ntx", m).focus();
    $("#nok", m).onclick = async () => {
      const text = $("#ntx", m).value.trim(), to = $("#nto", m).value; if (!text) return toast("اكتب الرسالة");
      const now = Date.now(), id = api.newId("accNotes");
      const d = { opId: o.id, opNo: o.no || "", opLabel: opLabel(o), kind: $("#nk", m).value, from: S.email, fromName: myName(), to: [to], toName: ppl.find(x => x.email === to)?.name || to, parts: [S.email, to], status: "open", msgs: [{ by: S.email, name: myName(), text, at: now }], at: now, updatedAt: now, seen: { [S.email.replace(/\./g, "_")]: now } };
      $("#nok", m).disabled = true;
      try { await api.commit([{ col: "accNotes", id, data: d }]); toast("✅ اتبعت لـ " + d.toName); close(); if (!S.notes.some(n => n.id === id)) S.notes = S.notes.concat([{ id, ...d }]); route(true); } catch (e) { toast(e.message); $("#nok", m).disabled = false; }
    };
  });
}
function noteCard(n, full) {
  const canClose = n.from === S.email || S.role === "full";
  return `<div class="card" style="margin:8px 0;padding:10px;${n.status === "done" ? "opacity:.65" : ""}" data-n="${n.id}">
   <div class="row" style="gap:6px"><b>${NKIND[n.kind] || ""}</b>${full !== false ? (S.role === "full" ? `<a href="#/op/${esc(n.opId)}">${esc(n.opLabel || n.opNo)}</a>` : `<span>${esc(n.opLabel || n.opNo)}</span>`) : ""}<span class="tag ${n.status === "done" ? "closed" : n.status === "answered" ? "open" : "late"}">${NST[n.status] || ""}</span><span class="sp"></span><small class="mut">${esc(n.fromName || n.from)} ← ${esc(n.toName || (n.to || []).join("، "))}</small></div>
   ${(n.msgs || []).map(x => `<div style="margin:6px 0;padding:6px 10px;border-radius:8px;background:${x.by === S.email ? "#eef6ff" : "#f6f6f6"}"><small class="mut">${esc(x.name || x.by)} · ${new Date(x.at).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small><div style="white-space:pre-wrap">${esc(x.text)}</div></div>`).join("")}
   ${n.status !== "done" ? `<div class="row" style="gap:6px;align-items:flex-start"><textarea class="nrep" rows="2" style="flex:1" placeholder="اكتب ردك…"></textarea><button class="btn sm" data-nr="${n.id}">رد</button>${canClose ? `<button class="btn g sm" data-nd="${n.id}">✓ اتقفل</button>` : ""}</div>` : canClose ? `<button class="btn g sm" data-no="${n.id}">إعادة فتح</button>` : ""}</div>`;
}
async function noteReply(id, text) {
  const n = (S.notes || []).find(x => x.id === id); if (!n || !text) return;
  const now = Date.now(), msgs = (n.msgs || []).concat([{ by: S.email, name: myName(), text, at: now }]);
  await api.commit([{ col: "accNotes", id, data: { msgs, updatedAt: now, status: S.email === n.from ? "open" : "answered", seen: { ...(n.seen || {}), [S.email.replace(/\./g, "_")]: now } }, merge: true }]);
}
function bindNotes(root = document) {
  $$("[data-nr]", root).forEach(b => b.onclick = async () => { const t = b.closest("[data-n]").querySelector(".nrep").value.trim(); if (!t) return toast("اكتب الرد"); b.disabled = true; try { await noteReply(b.dataset.nr, t); toast("✅ اتبعت"); S.typing = false; route(true); } catch (e) { toast(e.message); b.disabled = false; } });
  $$("[data-nd]", root).forEach(b => b.onclick = () => api.commit([{ col: "accNotes", id: b.dataset.nd, data: { status: "done", updatedAt: Date.now() }, merge: true }]).then(() => toast("اتقفل")).catch(e => toast(e.message)));
  $$("[data-no]", root).forEach(b => b.onclick = () => api.commit([{ col: "accNotes", id: b.dataset.no, data: { status: "open", updatedAt: Date.now() }, merge: true }]).catch(e => toast(e.message)));
  $$(".nrep", root).forEach(t => { t.onfocus = () => S.typing = true; t.onblur = () => setTimeout(() => S.typing = !!document.activeElement?.classList?.contains("nrep"), 300); });
}
function markSeen(L) {
  const k = S.email.replace(/\./g, "_"), now = Date.now();
  const W = L.filter(n => (n.parts || []).includes(S.email) && (n.seen?.[k] || 0) < (n.updatedAt || 0)).map(n => ({ col: "accNotes", id: n.id, data: { seen: { ...(n.seen || {}), [k]: now } }, merge: true }));
  if (W.length) api.commit(W).catch(() => { });
}
const opNotesHTML = opId => { const L = (S.notes || []).filter(n => n.opId === opId).sort((a, b) => b.updatedAt - a.updatedAt); return L.length ? `<div class="card" id="opn"><h2 style="margin-top:0">💬 المنشن على العملية دي</h2>${L.map(n => noteCard(n, false)).join("")}</div>` : ""; };
function bindOpNotes() { const el = $("#opn"); if (el) { bindNotes(el); markSeen((S.notes || []).filter(n => el.querySelector(`[data-n="${n.id}"]`))); } }
let noteF = "open";
function viewNotes() {
  const L = (S.notes || []).filter(n => noteF === "all" || (noteF === "open" ? n.status !== "done" : noteF === "mine" ? notesUnread().includes(n) : n.status === "done")).sort((a, b) => b.updatedAt - a.updatedAt);
  const unread = notesUnread().length;
  $("#view").innerHTML = `<div class="row"><h1>💬 المنشن والمراجعة</h1><span class="sp"></span><div class="tabs" id="nf" style="margin:0">${[["mine", `مستني ردي${unread ? ` (${unread})` : ""}`], ["open", "المفتوحة"], ["done", "المقفولة"], ["all", "الكل"]].map(([k, t]) => `<button data-k="${k}" class="${noteF === k ? "on" : ""}">${t}</button>`).join("")}</div></div>
  ${S.role === "full" ? `<p class="mut" style="font-size:13px">عشان تعمل منشن: افتح أي عملية ودوس "💬 منشن موظف". الموظف بيشوفها هنا من حسابه ويرد عليها.</p>` : ""}
  ${L.length ? L.map(n => noteCard(n)).join("") : `<p class="mut">مفيش حاجة هنا.</p>`}`;
  $("#nf").onclick = e => { const b = e.target.closest("button"); if (!b) return; noteF = b.dataset.k; viewNotes(); };
  bindNotes($("#view")); markSeen(L);
}

/* ---------- transfers ---------- */
function transferModal(t = {}) {
  modal(`<h2>${t.id ? "تعديل تحويل " + esc(t.no) : "تحويل بين حسابات"}</h2><div id="dls">${datalists()}</div>
  <form id="tf" autocomplete="off" data-fx><div class="grid g2">
   <div><label>من حساب *</label>${pickerHTML("from", t.from, "")}</div><div><label>إلى حساب *</label>${pickerHTML("to", t.to, "")}</div>
   <div><label>المبلغ *</label><input name="amount" inputmode="decimal" value="${t.amount || ""}"></div>
   <div><label>العملة</label><select name="cur">${["EGP", "SAR"].map(c => `<option value="${c}" ${t.cur === c ? "selected" : ""}>${CUR[c]}</option>`).join("")}</select></div>
   <div><label>يوصل بعملة (لو مختلفة)</label><select name="toCur"><option value="">نفس العملة</option>${["EGP", "SAR"].map(c => `<option value="${c}" ${t.toCur === c ? "selected" : ""}>${CUR[c]}</option>`).join("")}</select></div>
   <div><label>سعر الريال (جنيه لكل ريال)</label><input name="xRate" inputmode="decimal" value="${t.xRate || ""}"></div>
   <div><label>المبلغ الواصل</label><input name="toAmount" inputmode="decimal" value="${t.toAmount || ""}"></div>
   <div><label>التاريخ</label><input type="date" name="date" value="${t.date || today()}"></div>
   <div><label>بيان</label><input name="note" value="${esc(t.note || "")}"></div>
   <div style="grid-column:1/-1" id="stlBox"></div>
   <div style="grid-column:1/-1"><label>صور الإيصالات (تقدر تختار أكتر من صورة)</label><input type="file" name="img" accept="image/*,application/pdf" multiple>${t.preFiles?.length ? `<div class="mut" style="font-size:13px">📎 ${t.preFiles.length} ملف من الإدخال بالكلام هيتحفظوا مع التحويل</div>` : ""}</div>
  </div><br><div class="row"><button type="button" class="btn" id="sv">حفظ</button><button type="button" class="btn g" id="svp">حفظ وطباعة سند</button><button type="button" class="btn g" id="cx">إلغاء</button></div></form>`, (m, close) => {
    const f = $("#tf", m); bindPickers(f); fxWire(m); $("#cx", m).onclick = close;
    const stw = settleWidget($("#stlBox", m), () => pid(f.from), () => f.cur.value, f.amount, t);
    f.from.addEventListener("change", () => setTimeout(stw.draw, 0)); f.cur.addEventListener("change", stw.draw);
    const save = async print => {
      try { await createPending(f); } catch (e) { return toast("تعذر إنشاء الحساب: " + e.message); }
      const d = { from: pid(f.from), to: pid(f.to), amount: num(f.amount.value), cur: f.cur.value, toCur: f.toCur.value, toAmount: num(f.toAmount.value), xRate: f.toCur.value && f.toCur.value !== f.cur.value ? num(f.xRate.value) : 0, date: f.date.value || today(), note: f.note.value.trim() };
      if (!d.from || !d.to || d.from === d.to) return toast("اكتب حسابين مختلفين");
      if (!d.amount) return toast("اكتب المبلغ");
      if (d.toCur && d.toCur !== d.cur && !d.toAmount) return toast("اكتب المبلغ الواصل");
      d.settles = stw.get(); delete t.preSettle;
      if (r2(d.settles.reduce((a, x) => a + x.amount, 0)) > d.amount + 0.01) return toast("مبالغ السداد أكبر من مبلغ التحويل");
      try {
        const id = t.id || api.newId("transfers"); const W = [];
        d.no = t.no || await api.nextNo("tr"); d.files = t.files || [];
        const add = [...(t.preFiles || [])]; for (const fl of f.img.files) add.push({ name: fl.name, data: await compress(fl) });
        for (const x of add) { const fid = api.newId("accFiles"); W.push({ col: "accFiles", id: fid, data: { data: x.data, name: x.name, trId: id, ts: Date.now() } }); d.files.push({ id: fid, name: x.name }); }
        delete t.preFiles; d.createdAt = t.createdAt || Date.now(); d.by = S.email;
        W.unshift({ col: "transfers", id, data: d }); await api.commit(W); if (t.waId) waDone(t.waId, d.no);
        toast("تم حفظ التحويل " + d.no); close(); if (print) printTransfer({ id, ...d });
      } catch (e) { toast("لم يتم الحفظ: " + e.message); }
    };
    $("#sv", m).onclick = () => save(false); $("#svp", m).onclick = () => save(true);
  });
}
function viewTransfers() {
  $("#view").innerHTML = `<div class="row"><h1>التحويلات والقيود</h1><span class="sp"></span><button class="btn g" id="nx">💱 تحويل عملة</button><button class="btn g" id="ne">📝 قيد عليه / له</button><button class="btn o" id="nt">+ تحويل جديد</button></div>
  <div class="card"><input id="q" placeholder="بحث بالاسم أو الرقم…"></div><div id="res"></div>`;
  const run = () => {
    const q = $("#q").value.trim().toLowerCase();
    const list = S.transfers.filter(t => !q || [t.no, accName(t.from), accName(t.to), accName(t.acc), t.note].join(" ").toLowerCase().includes(q)).sort(byNew);
    $("#res").innerHTML = list.length ? `<div class="tw"><table><tr><th>الرقم</th><th>التاريخ</th><th>من</th><th>إلى</th><th>المبلغ</th><th>بيان</th><th></th></tr>
    ${list.map(t => `<tr><td class="n">${esc(t.no)}</td><td class="n">${dtm(t.date, t.createdAt)}</td>${t.kind === "manual" ? `<td colspan="2"><a href="#/acc/${t.acc}">${esc(accName(t.acc))}</a> <span class="tag ${t.side === "debit" ? "late" : "closed"}">قيد ${t.side === "debit" ? "عليه" : "له"}</span></td>` : `<td><a href="#/acc/${t.from}">${esc(accName(t.from))}</a></td><td><a href="#/acc/${t.to}">${esc(accName(t.to))}</a></td>`}
    <td>${N(t.amount)} ${CUR[t.cur]}${fxTxt(t)}</td><td>${esc(t.note || "")}${t.settles?.length ? `<br><small class="pos">سداد: ${t.settles.map(x => esc(S.ops.find(o => o.id === x.opId)?.no || "")).join("، ")}</small>` : ""}</td>
    <td style="white-space:nowrap">${(t.files || []).map(f => `<button class="btn g sm" data-img="${f.id}">📎</button>`).join("")} <button class="btn g sm" data-p="${t.id}">طباعة</button> <button class="btn g sm" data-e="${t.id}">تعديل</button> <button class="btn red sm" data-d="${t.id}">حذف</button></td></tr>`).join("")}</table></div>` : `<p class="mut">لا توجد تحويلات</p>`;
  };
  $("#res").onclick = async e => {
    const b = e.target.closest("button"); if (!b) return; const t = S.transfers.find(x => x.id === (b.dataset.p || b.dataset.e || b.dataset.d));
    if (b.dataset.img) { const d = await api.get("accFiles", b.dataset.img); d && openData(d.data); }
    else if (b.dataset.p) printTransfer(t);
    else if (b.dataset.e) t.kind === "manual" ? entryModal(t) : transferModal(t);
    else if (b.dataset.d && confirm(`حذف التحويل ${t.no}؟`)) api.commit([{ col: "transfers", id: t.id, del: true }, ...(t.files || []).map(f => ({ col: "accFiles", id: f.id, del: true }))]).then(() => toast("تم الحذف"));
  };
  $("#q").oninput = run; $("#nt").onclick = () => transferModal(); $("#nx").onclick = () => fxModal(); $("#ne").onclick = () => entryModal(); run();
}

/* ---------- reports ---------- */
let repF = null;
function rangeReport(el) {
  repF = repF || { from: today().slice(0, 8) + "01", to: today() };
  el.innerHTML = `<div class="card row"><div><label>من</label><input type="date" id="fr" value="${repF.from}"></div><div><label>إلى</label><input type="date" id="to" value="${repF.to}"></div><div><label>الشيت يشمل</label><select id="xm" style="width:auto"><option value="closed">العمليات اللي اتقفلت في الفترة</option><option value="all">كل العمليات المسجلة في الفترة (مفتوحة ومقفولة)</option></select></div><span class="sp"></span><button class="btn g" id="csv">تحميل Excel (CSV)</button></div><div id="res"></div>`;
  let cur = [];
  const run = () => {
    repF = { from: $("#fr").value, to: $("#to").value };
    const inR = x => x && x >= repF.from && x <= repF.to;
    const closed = S.ops.filter(o => o.status === "closed" && inR(o.closedDate || o.date));
    const opened = S.ops.filter(o => o.status !== "closed");
    cur = closed;
    const sm = (arr, f) => r2(arr.reduce((s, o) => s + (o.calc?.[f] || 0), 0));
    const byT = Object.keys(TYPES).map(k => { const a = closed.filter(o => o.type === k); return [k, a.length, sm(a, "saleE"), sm(a, "profit"), sm(a, "net")]; }).filter(r => r[1]);
    const cm = {}; closed.forEach(o => (o.calc?.comms || []).forEach(c => cm[c.acc] = (cm[c.acc] || 0) + c.amountEGP));
    $("#res").innerHTML = `<div class="grid g4">
     <div class="stat"><span>عمليات مقفولة</span><b>${closed.length}</b></div><div class="stat"><span>إجمالي البيع ج</span><b>${N(sm(closed, "saleE"))}</b></div>
     <div class="stat"><span>إجمالي التكلفة ج</span><b>${N(sm(closed, "costE"))}</b></div><div class="stat"><span>الربح</span><b>${N(sm(closed, "profit"))}</b></div>
     <div class="stat"><span>العمولات</span><b>${N(sm(closed, "commT"))}</b></div><div class="stat"><span>صافي الربح</span><b class="pos">${N(sm(closed, "net"))}</b></div>
     <div class="stat"><span>مفتوحة حالياً (ربح متوقع)</span><b style="color:#a35d00">${opened.length} · ${N(sm(opened, "net"))}</b></div></div><br>
     <div class="grid g2"><div class="card"><h2>حسب نوع العملية</h2><table><tr><th>النوع</th><th>العدد</th><th>البيع</th><th>الربح</th><th>الصافي</th></tr>${byT.map(r => `<tr><td>${TYPES[r[0]]}</td><td>${r[1]}</td><td>${N(r[2])}</td><td>${N(r[3])}</td><td>${N(r[4])}</td></tr>`).join("")}</table></div>
     <div class="card"><h2>العمولات المستحقة في الفترة</h2><table><tr><th>الاسم</th><th>العمولة ج</th></tr>${Object.entries(cm).map(([k, v]) => `<tr><td>${esc(accName(k))}</td><td>${N(v)}</td></tr>`).join("") || `<tr><td colspan=2 class="mut">لا يوجد</td></tr>`}</table></div></div>
     <div class="card"><h2>العمليات المقفولة في الفترة</h2>${opsTable([...closed].sort(byNew))}</div>`;
    bindRows($("#res"));
  };
  $("#fr").onchange = run; $("#to").onchange = run;
  $("#csv").onclick = () => {
    const all = $("#xm").value === "all", inR = x => x && x >= repF.from && x <= repF.to;
    const src = all ? S.ops.filter(o => inR(o.date)).sort((a, b) => (a.date || "").localeCompare(b.date || "")) : cur;
    const h = ["رقم القيد", "التاريخ", "تاريخ القفل", "الحالة", "النوع", "حالة تأشيرة العمرة", "العميل", "الاسم", "الموبايل", "PNR", "بيع جنيه", "بيع ريال", "تكلفة جنيه", "تكلفة ريال", "سعر بيع الريال", "سعر شراء الريال", "إجمالي البيع ج", "إجمالي التكلفة ج", "الربح", "العمولات", "الصافي"];
    const rows = src.map(o => [o.no, o.date, o.status === "closed" ? o.closedDate : "", o.status === "closed" ? "مقفولة" : "مفتوحة", TYPES[o.type], o.type === "umvisa" ? (umPend(o) ? "لم تصدر بعد" : "صدرت") : "", accName(o.customer), o.details?.pax, o.details?.mobile, o.details?.pnr, o.calc?.sale?.EGP, o.calc?.sale?.SAR, o.calc?.cost?.EGP, o.calc?.cost?.SAR, o.saleRate, o.buyRate, o.calc?.saleE, o.calc?.costE, o.calc?.profit, o.calc?.commT, o.calc?.net]);
    const csv = "﻿" + [h, ...rows].map(r => r.map(x => `"${String(x ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `${all ? "كل-العمليات" : "تقرير"}-${repF.from}-${repF.to}.csv`; a.click();
  };
  run();
}

/* ---------- users (owner) ---------- */
function viewUsers() {
  const parts = S.accounts.filter(a => a.kind === "partner");
  $("#view").innerHTML = `<h1>المستخدمين والصلاحيات</h1>
  <div class="card"><p class="mut">• <b>صلاحية كاملة</b>: يشوف ويعدل كل الحسابات (زي المحاسب).<br>• <b>موظف</b>: يشوف عمولته بس (لازم تربطه بحساب العمولة بتاعه). الدخول بحساب جوجل (Gmail).</p>
  <div class="grid g4"><div><label>إيميل جوجل</label><input id="ue" dir="ltr" placeholder="name@gmail.com"></div>
  <div><label>الصلاحية</label><select id="ur"><option value="full">صلاحية كاملة</option><option value="staff">موظف — عمولته فقط</option></select></div>
  <div><label>حساب العمولة (للموظف)</label><select id="ua"><option value="">—</option>${parts.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select></div>
  <div style="align-self:end"><button class="btn" id="ua2">إضافة / تحديث</button></div></div></div>
  <div class="card"><table><tr><th>الإيميل</th><th>الصلاحية</th><th>حساب العمولة</th><th></th></tr>
  <tr><td dir="ltr">${esc(OWNER)}</td><td>المالك</td><td></td><td></td></tr>
  ${S.users.map(u => `<tr><td dir="ltr">${esc(u.id)}</td><td>${u.role === "full" ? "صلاحية كاملة" : "موظف"}</td><td>${esc(accName(u.accountId))}</td><td><button class="btn red sm" data-d="${esc(u.id)}">حذف</button></td></tr>`).join("")}</table></div>`;
  $("#ua2").onclick = async () => {
    const email = $("#ue").value.trim().toLowerCase(), role = $("#ur").value, accountId = $("#ua").value;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast("اكتب إيميل صحيح");
    if (role === "staff" && !accountId) return toast("اختار حساب العمولة للموظف (اعمله من الحسابات بنوع موظف/شريك)");
    const W = [{ col: "accUsers", id: email, data: { role, accountId: role === "staff" ? accountId : "", addedAt: Date.now() } }];
    if (role === "staff") {
      W.push({ col: "accounts", id: accountId, data: { email }, merge: true });
      // update existing commission mirrors so the employee sees old commissions too
      S.ops.forEach(o => (o.calc?.comms || []).forEach((cm, i) => { if (cm.acc === accountId) W.push({ col: "comms", id: `${o.id}_${i}`, data: { email }, merge: true }); }));
    }
    await api.commit(W).then(() => toast("تم")).catch(e => toast(e.message));
  };
  $$("[data-d]").forEach(b => b.onclick = () => confirm("حذف صلاحية " + b.dataset.d + "؟") && api.commit([{ col: "accUsers", id: b.dataset.d, del: true }]).then(() => toast("تم الحذف")));
  $("#view").insertAdjacentHTML("beforeend", `<div class="card"><h2>استيراد حسابات (ملف JSON)</h2><input type="file" id="imf" accept=".json,application/json"> <span id="ims" class="mut"></span></div>`);
  $("#imf").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    let list; try { list = JSON.parse(await f.text()); } catch (er) { return toast("ملف غير صالح"); }
    const have = new Set(S.accounts.map(a => a.name.trim()));
    const add = list.filter(x => x.name && !have.has(String(x.name).trim()));
    $("#ims").innerHTML = `هيتضاف <b>${add.length}</b> حساب (${list.length - add.length} موجودين بالفعل هيتسابوا) <button class="btn sm" id="imGo">استيراد</button>`;
    await new Promise(r => $("#imGo").onclick = r);
    const W = add.map(x => ({ col: "accounts", id: api.newId("accounts"), data: { name: String(x.name).trim(), phone: x.phone || "", kind: KINDS[x.kind] ? x.kind : "customer", note: x.note || "", openEGP: num(x.openEGP), openSAR: num(x.openSAR), oldId: x.old ?? "", createdAt: Date.now(), by: S.email, imported: true } }));
    $("#ims").textContent = "⏳ جاري الاستيراد…";
    try { await api.commit(W); $("#ims").textContent = `✅ اتضاف ${W.length} حساب`; window.__imported = W.length; } catch (er) { $("#ims").textContent = "❌ " + er.message; window.__imported = "ERR " + er.message; }
  };
}

/* ---------- staff: my commission ---------- */
async function viewMine() {
  $$("#nav a").forEach(a => a.classList.add("on"));
  $("#view").innerHTML = `<p class="mut">جاري التحميل…</p>`;
  let list = [];
  try { list = await api.myComms(S.email); } catch (e) { $("#view").innerHTML = `<p class="warn">تعذر تحميل العمولات</p>`; return; }
  list.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const done = list.filter(c => c.status === "closed"), pend = list.filter(c => c.status !== "closed");
  const s = a => r2(a.reduce((t, c) => t + (c.amountEGP || 0), 0));
  const m = monthOf(today()), mon = done.filter(c => monthOf(c.closedDate || c.date) === m);
  $("#view").innerHTML = `<h1>عمولتي</h1><div class="grid g4">
   <div class="stat"><span>عمولة الشهر الحالي</span><b class="pos">${N(s(mon))} ج</b></div>
   <div class="stat"><span>إجمالي العمولة المستحقة</span><b>${N(s(done))} ج</b></div>
   <div class="stat"><span>عمولة متوقعة (عمليات لسه مفتوحة)</span><b style="color:#a35d00">${N(s(pend))} ج</b></div></div><br>
   <div class="card"><table><tr><th>رقم القيد</th><th>التاريخ</th><th>النوع</th><th>العمولة ج</th><th>الحالة</th></tr>
   ${list.map(c => `<tr><td class="n">${esc(c.opNo)}</td><td class="n">${esc(c.date)}</td><td>${TYPES[c.type] || ""}</td><td>${N(c.amountEGP)}</td><td><span class="tag ${c.status === "closed" ? "closed" : "open"}">${c.status === "closed" ? "مستحقة" : "مفتوحة"}</span></td></tr>`).join("") || `<tr><td colspan=5 class="mut">لا توجد عمولات بعد</td></tr>`}</table></div>`;
}

/* ---------- mobile quick entry (#/m) ---------- */
let mTab = "ticket";
function viewMobile() {
  document.body.classList.add("mob");
  const mine = [...S.ops.filter(o => o.createdBy === S.email && o.date === today()).map(o => ({ t: "op", d: o, k: o.createdAt || 0 })),
    ...S.transfers.filter(t => t.by === S.email && t.date === today()).map(t => ({ t: "tr", d: t, k: t.createdAt || 0 }))].sort((a, b) => b.k - a.k);
  const cur = n => `<select name="${n}"><option value="EGP">جنيه</option><option value="SAR">ريال</option></select>`;
  $("#view").innerHTML = `<div id="dls">${datalists()}</div>
  <div class="mtabs"><button data-t="ticket" class="${mTab === "ticket" ? "on" : ""}">✈️ تذكرة</button><button data-t="transfer" class="${mTab === "transfer" ? "on" : ""}">💸 تحويل</button><button data-t="ai" class="ai">✨ بالكلام</button><button data-t="fx">💱 تحويل عملة</button><button data-t="entry">📝 عليه / له</button><button data-t="visas">🛂 تأشيرة</button><button data-t="open">📂 المفتوحة <small>(${S.ops.filter(o => o.status !== "closed").length})</small></button></div>
  ${mTab === "ticket" ? `<form id="mf" class="mform" autocomplete="off">
   <label>العميل (اسم أو موبايل)</label>${pickerHTML("customer", "", "customer,company,supplier", "اكتب اسم العميل…")}
   <div class="m2"><div><label>موبايل</label><input name="mobile" inputmode="tel"></div><div><label>اسم المسافر</label><input name="pax"></div></div>
   <div class="m2"><div><label>PNR</label><input name="pnr" style="text-transform:uppercase"></div><div><label>خط السير</label><input name="route" placeholder="القاهرة - جدة"></div></div>
   <div class="m2"><div><label>شركة الطيران</label><input name="airline"></div><div><label>تاريخ السفر</label><input name="travelDate" type="date"></div></div>
   <label>الموظف المسؤول</label><select name="staffId">${staffOpts(myStaff()?.id, "— من غير موظف —")}</select>
   <div id="msplits"></div><button type="button" class="btn g" id="addSplit" style="width:100%;margin-top:8px">+ نصيب لموظف تاني</button>
   <h3>البيع</h3><div class="m2"><div><label>سعر البيع</label><input name="sale" inputmode="decimal"></div><div><label>العملة</label>${cur("saleCur")}</div></div>
   <h3>التكلفة</h3><label>اشتريناها من</label>${pickerHTML("supplier", "", "supplier,expense,company,customer", "المورد / شركة الطيران / الموقع…")}
   <div class="m2"><div><label>التكلفة</label><input name="cost" inputmode="decimal"></div><div><label>العملة</label>${cur("costCur")}</div></div>
   <div class="m2" id="rates" style="display:none"><div><label>سعر الريال للبيع</label><input name="saleRate" inputmode="decimal"></div><div><label>سعر الريال للشراء</label><input name="buyRate" inputmode="decimal"></div></div>
   <h3>الدفع <small class="mut">(اختياري — كل دفعة لوحدها)</small></h3><div id="mpays"></div>
   <button type="button" class="btn g" id="addPay" style="width:100%;margin-top:8px">+ دفعة تانية</button>
   <label>صورة التذكرة أو ملفها * <small class="mut">(لازم — منها بتتعمل تذكيرات العميل)</small></label><input type="file" name="img" accept="image/*,application/pdf" multiple>
   <label class="chk"><input type="checkbox" name="closed"> العملية خلصت (اقفلها ونزل الربح)</label>
   <div class="msum" id="ms"></div>
   <button type="button" class="btn big" id="msv">حفظ التذكرة</button></form>`
  : `<form id="mf" class="mform" autocomplete="off" data-fx>
   <label>من حساب</label>${pickerHTML("from", "", "", "من مين / من أي خزنة…")}
   <label>إلى حساب</label>${pickerHTML("to", "", "", "لمين / لأي خزنة…")}
   <div class="m2"><div><label>المبلغ</label><input name="amount" inputmode="decimal"></div><div><label>العملة</label>${cur("cur")}</div></div>
   <div class="m2"><div><label>يوصل بعملة</label><select name="toCur"><option value="">نفس العملة</option><option value="EGP">جنيه</option><option value="SAR">ريال</option></select></div><div><label>سعر الريال</label><input name="xRate" inputmode="decimal"></div></div>
   <div><label>المبلغ الواصل</label><input name="toAmount" inputmode="decimal"></div>
   <label>بيان</label><input name="note"><div id="stlBox"></div>
   <label>صورة الإيصال</label><input type="file" name="img" accept="image/*,application/pdf" multiple>
   <button type="button" class="btn big" id="msv">حفظ التحويل</button></form>`}
  <div class="card"><h2>اللي دخلته النهارده (${mine.length})</h2>${mine.length ? mine.map(x => x.t === "op"
    ? `<div class="mrow"><small class="mut">${tm(x.k)}</small><b>✈️ ${esc(x.d.no)}</b> ${esc(accName(x.d.customer))} ${esc(x.d.details?.pnr || "")}<span>${fmt(x.d.calc?.saleE)} ج · ربح ${fmt(x.d.calc?.net)}</span></div>`
    : x.d.kind === "manual" ? `<div class="mrow"><b>📝 ${esc(x.d.no)}</b> ${esc(accName(x.d.acc))} ${x.d.side === "debit" ? "عليه" : "له"}<span>${fmt(x.d.amount)} ${CUR[x.d.cur]}</span></div>`
    : `<div class="mrow"><b>💸 ${esc(x.d.no)}</b> ${esc(accName(x.d.from))} ← ${esc(accName(x.d.to))}<span>${fmt(x.d.amount)} ${CUR[x.d.cur]}</span></div>`).join("") : `<p class="mut">لسه مفيش</p>`}
   <p style="margin-top:10px"><a href="#/home">فتح النظام الكامل ←</a></p></div>`;
  $(".mtabs").onclick = e => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.t === "ai") return aiModal(); if (b.dataset.t === "open") { location.hash = "#/open"; return; } if (b.dataset.t === "visas") { location.hash = "#/op/new/svisa"; return; } if (b.dataset.t === "fx") return fxModal(); if (b.dataset.t === "entry") return entryModal(); mTab = b.dataset.t; viewMobile(); };
  const f = $("#mf"), q = n => f.querySelector(`[name=${n}]`);
  bindPickers(f);
  f.addEventListener("input", () => { S.dirty = true; });
  if (mTab === "transfer") {
    fxWire(f);
    const stw = settleWidget($("#stlBox"), () => pid(q("from")), () => q("cur").value, q("amount"));
    q("from").addEventListener("change", () => setTimeout(stw.draw, 0)); q("cur").addEventListener("change", stw.draw);
    $("#msv").onclick = async () => {
      try { await createPending(f); } catch (e) { return toast(e.message); }
      const d = { from: pid(q("from")), to: pid(q("to")), amount: num(q("amount").value), cur: q("cur").value, toCur: q("toCur").value, toAmount: num(q("toAmount").value), xRate: num(q("xRate").value), date: today(), note: q("note").value.trim() };
      if (!d.toCur || d.toCur === d.cur) { d.toCur = ""; d.toAmount = 0; d.xRate = 0; }
      d.settles = stw.get();
      if (!d.from || !d.to || d.from === d.to) return toast("اكتب حسابين مختلفين");
      if (!d.amount) return toast("اكتب المبلغ");
      if (d.toCur && !d.toAmount) return toast("اكتب سعر الريال أو المبلغ الواصل");
      $("#msv").disabled = true; $("#msv").textContent = "جاري الحفظ…";
      try {
        const id = api.newId("transfers"), W = []; d.no = await api.nextNo("tr"); d.files = [];
        for (const file of q("img").files) { const fid = api.newId("accFiles"); W.push({ col: "accFiles", id: fid, data: { data: await compress(file), name: file.name, trId: id, ts: Date.now() } }); d.files.push({ id: fid, name: file.name }); }
        d.createdAt = Date.now(); d.by = S.email; W.unshift({ col: "transfers", id, data: d });
        await api.commit(W); S.dirty = false; toast("✅ اتحفظ التحويل " + d.no); S.transfers = S.transfers.filter(x => x.id !== id).concat([{ id, ...d }]); viewMobile(); scrollTo(0, 0);
      } catch (e) { toast("لم يتم الحفظ: " + e.message); $("#msv").disabled = false; $("#msv").textContent = "حفظ التحويل"; }
    };
    return;
  }
  // ticket
  const payRow = () => `<div class="mpay"><div class="m2"><div><label>العميل دفع</label><input name="pAmt" inputmode="decimal"></div><div><label>بعملة</label><select name="pCur"><option value="EGP">جنيه</option><option value="SAR">ريال</option></select></div></div>
    <label>الفلوس دخلت فين</label>${pickerHTML("pTo", "", "", "الخزنة / انستا / البنك…")}
    <div class="pfx" style="display:none"><label>سعر الريال للدفعة دي</label><input name="pRate" inputmode="decimal"><small class="mut pinfo"></small></div>
    <button type="button" class="x px" style="width:100%;height:30px;margin-top:6px">✕ شيل الدفعة</button></div>`;
  $("#mpays").insertAdjacentHTML("beforeend", payRow());
  const splitRow = () => `<div class="mpay msp"><div class="m2"><div><label>الموظف</label><select name="sSid">${staffOpts("")}</select></div><div><label>النوع</label><select name="sMode"><option value="profit">% من الربح</option><option value="fixed">مبلغ ثابت</option></select></div></div>
    <div class="m2"><div><label>القيمة</label><input name="sVal" inputmode="decimal"></div><div><label>= نصيبه</label><input name="sCalc" disabled></div></div><button type="button" class="x px" style="width:100%;height:30px;margin-top:6px">✕ شيل</button></div>`;
  $("#addSplit").onclick = () => { $("#msplits").insertAdjacentHTML("beforeend", splitRow()); draw(); };
  $("#msplits").addEventListener("click", e => { if (e.target.classList.contains("px")) { e.target.closest(".msp").remove(); draw(); } });
  $("#addPay").onclick = () => { $("#mpays").insertAdjacentHTML("beforeend", payRow()); draw(); };
  $("#mpays").addEventListener("click", e => { if (e.target.classList.contains("px")) { e.target.closest(".mpay").remove(); draw(); } });
  // each payment is stored in the sale currency (deducted from the customer) and arrives in the currency actually paid
  const payLines = () => $$("#mpays .mpay").map(r => {
    const g = n => r.querySelector(`[name=${n}]`), amt = num(g("pAmt").value), pc = g("pCur").value, sc = q("saleCur").value, rate = num(g("pRate").value);
    if (!amt) return null;
    const p = { from: pid(q("customer")), to: pid(g("pTo")), cur: pc, amount: amt, toCur: "", toAmount: 0, _row: r };
    if (pc !== sc) Object.assign(p, { cur: sc, amount: rate ? r2(sc === "EGP" ? amt * rate : amt / rate) : 0, toCur: pc, toAmount: amt, xRate: rate });
    return p;
  }).filter(Boolean);
  const build = () => {
    const sale = num(q("sale").value), cost = num(q("cost").value);
    const o = { staffId: q("staffId").value, splits: $$("#msplits .msp").map(r => ({ sid: r.querySelector("[name=sSid]").value, mode: r.querySelector("[name=sMode]").value, value: num(r.querySelector("[name=sVal]").value) })).filter(x => x.sid && x.value), type: "ticket", date: today(), customer: pid(q("customer")), details: {}, saleRate: num(q("saleRate").value), buyRate: num(q("buyRate").value),
      sales: sale ? [{ acc: pid(q("customer")), cur: q("saleCur").value, amount: sale, note: "" }] : [],
      costs: cost ? [{ acc: pid(q("supplier")), cur: q("costCur").value, amount: cost, note: "" }] : [], comms: [],
      pays: payLines().map(({ _row, ...p }) => p), note: "" };
    ["pax", "mobile", "pnr", "route", "airline", "travelDate"].forEach(k => { const v = q(k).value.trim(); if (v) o.details[k] = k === "pnr" ? v.toUpperCase() : v; });
    return o;
  };
  const draw = () => {
    if (!f.isConnected) return;
    const sar = q("saleCur").value === "SAR" || q("costCur").value === "SAR";
    f.querySelector("#rates").style.display = sar ? "" : "none";
    if (sar && !q("saleRate").value && sarRate()) { q("saleRate").value = sarRate(); q("buyRate").value = sarRate(); }
    const sc = q("saleCur").value;
    $$("#mpays .mpay").forEach(r => {
      const pc = r.querySelector("[name=pCur]").value, ri = r.querySelector("[name=pRate]"), box = r.querySelector(".pfx"), amt = num(r.querySelector("[name=pAmt]").value);
      box.style.display = pc !== sc ? "" : "none";
      if (pc !== sc && !ri.value) ri.value = num(q("saleRate").value) || sarRate() || "";
      const rt = num(ri.value); r.querySelector(".pinfo").textContent = pc !== sc && amt && rt ? `= ${fmt(sc === "EGP" ? amt * rt : amt / rt)} ${CUR[sc]} هتتخصم من حساب العميل` : "";
    });
    const o = build(), c = calcOp(o);
    $$("#msplits .msp").forEach(r => { const v = num(r.querySelector("[name=sVal]").value); r.querySelector("[name=sCalc]").value = fmt(r.querySelector("[name=sMode]").value === "fixed" ? v : c.net * v / 100); });
    const shTxt = staffShares(o, c.net).map(sh => `${esc(staffBy(sh.sid)?.name || "")}: ${fmt(sh.amount)}`).join(" · ");
    const ps = o.customer || q("customer").value ? payStatus({ ...o, customer: o.customer || "x", sales: o.sales.map(l => ({ ...l, acc: o.customer || "x" })), pays: o.pays.map(p => ({ ...p, from: o.customer || "x" })) }) : null;
    f.querySelector("#ms").innerHTML = `<div><span>البيع</span><b>${fmt(c.saleE)} ج</b></div><div><span>التكلفة</span><b>${fmt(c.costE)} ج</b></div><div><span>الربح</span><b class="${c.profit < 0 ? "neg" : "pos"}">${fmt(c.profit)} ج</b></div>${ps && ps.st !== "none" ? `<div style="grid-column:1/-1"><span>الدفع</span>${ps.html}</div>` : ""}${shTxt ? `<div style="grid-column:1/-1"><span>نصيب الموظفين</span>${shTxt}</div>` : ""}`;
  };
  f.addEventListener("input", draw); f.addEventListener("change", draw); draw();
  q("customer").addEventListener("change", () => setTimeout(() => { const a = acc(pid(q("customer"))); if (a) { if (!q("mobile").value && a.phone) q("mobile").value = a.phone; } if (!q("pax").value) q("pax").value = a ? a.name : q("customer").value.trim(); }, 0));
  $("#msv").onclick = async () => {
    if (!q("customer").value.trim()) return toast("اكتب اسم العميل");
    if (!num(q("sale").value)) return toast("اكتب سعر البيع");
    if (num(q("cost").value) && !q("supplier").value.trim()) return toast("اكتب اشتريناها من مين");
    if (!q("img").files.length) return toast("لازم ترفع صورة التذكرة أو ملفها (PDF)");
    const pl = payLines();
    if (pl.some(p => !p._row.querySelector("[name=pTo]").value.trim())) return toast("اكتب كل دفعة دخلت فين");
    if (pl.some(p => p.toCur && !p.xRate)) return toast("اكتب سعر الريال للدفعة اللي بعملة مختلفة");
    try { await createPending(f, i => i.name === "customer" ? q("mobile").value.trim() : ""); } catch (e) { return toast(e.message); }
    const o = build(), c = calcOp(o); if (c.warn.length) return toast(c.warn[0]);
    $("#msv").disabled = true; $("#msv").textContent = "جاري الحفظ…";
    try {
      const id = api.newId("ops"), W = []; o.no = await api.nextNo("op");
      const closed = q("closed").checked; o.status = closed ? "closed" : "open"; o.closedDate = closed ? today() : "";
      o.calc = { saleE: c.saleE, costE: c.costE, profit: c.profit, commT: c.commT, net: c.net, sale: c.sale, cost: c.cost, comms: c.comms };
      stampStaff(o); o.files = []; const datas = [];
      for (const file of q("img").files) { const fid = api.newId("accFiles"), d = await compress(file); datas.push(d); W.push({ col: "accFiles", id: fid, data: { data: d, name: file.name, opId: id, ts: Date.now(), staffEmails: o.staffEmails } }); o.files.push({ id: fid, name: file.name }); }
      o.commIds = []; o.createdAt = o.updatedAt = Date.now(); o.createdBy = o.updatedBy = S.email; o.via = "mobile";
      W.unshift({ col: "ops", id, data: o }); await api.commit(W);
      S.dirty = false; S.ops = S.ops.filter(x => x.id !== id).concat([{ id, ...o }]); toast(`✅ اتحفظت التذكرة ${o.no}`); viewMobile(); scrollTo(0, 0); tripsFromTicket({ id, ...o }, datas);
    } catch (e) { toast("لم يتم الحفظ: " + e.message); $("#msv").disabled = false; $("#msv").textContent = "حفظ التذكرة"; }
  };
}

/* ---------- staff, targets & payroll ---------- */
const TIERS = [[25000, 25], [20000, 20], [15000, 15], [10000, 10], [5000, 5]];
const tierPct = p => (TIERS.find(([t]) => p >= t) || [0, 0])[1];
const staffBy = id => (S.staff || []).find(x => x.id === id);
const myStaff = () => (S.staff || []).find(x => (x.email || "").toLowerCase() === S.email);
const staffOpts = (sel, blank = "— اختار —") => `<option value="">${blank}</option>` + (S.staff || []).filter(x => !x.off).sort((a, b) => (a.order ?? 99) - (b.order ?? 99)).map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(x.name)}</option>`).join("");
const DEFAULT_STAFF = [
  ["أحمد", 3500, "tier"], ["ابتسام", 3500, "tier"], ["ندى", 3500, "tier"], ["ياسمين", 3500, "tier"],
  ["أشرف", 0, "flat", 25], ["مروان", 6000, "tier"], ["عبدالرحمن", 10000, "owner"]
];
// how the operation's net profit is split between staff
function staffShares(o, net = (o.calc?.net ?? calcOp(o).net)) {
  const out = []; let other = 0;
  (o.splits || []).forEach(s => { if (!s.sid || !num(s.value)) return; const a = r2(s.mode === "fixed" ? num(s.value) : net * num(s.value) / 100); const x = { sid: s.sid, amount: a, split: true, mode: s.mode, value: num(s.value), ...(s.role ? { role: s.role } : {}) }; if (!directFixed(o, x)) other += a; out.push(x); });
  if (o.staffId) out.unshift({ sid: o.staffId, amount: r2(net - other), main: true });
  return out;
}
function stampStaff(o) {
  const sh = staffShares(o);
  o.shares = sh; o.staffIds = [...new Set(sh.map(x => x.sid))];
  o.staffEmails = [...new Set(o.staffIds.map(id => (staffBy(id)?.email || "").toLowerCase()).filter(Boolean))];
  o.staffName = staffBy(o.staffId)?.name || ""; o.custName = accName(o.customer);
}
// a visa executor's FIXED amount is paid to him in full (not added to his target, no % on it) — applies to past operations too
function directFixed(o, sh) {
  return !!(sh && sh.split && sh.mode === "fixed" && (o.type === "svisa" || (o.splits || []).some(s => s.sid === sh.sid && s.role === "exec" && s.mode === "fixed")));
}
// a share's real amount: the seller's (main) share is the net minus the other staff's shares, EXCEPT the visa executor's fixed amount (the company pays that) — recomputed so it applies to past operations too
function shAmt(o, sh) {
  if (!sh) return 0;
  if (!sh.main) return num(sh.amount);
  const other = (o.shares || []).filter(x => x.split && !directFixed(o, x)).reduce((a, x) => a + num(x.amount), 0);
  return r2((o.calc?.net ?? num(sh.amount) + (o.shares || []).filter(x => x.split).reduce((a, x) => a + num(x.amount), 0)) - other);
}
function payroll(m, ops = S.ops, staff = S.staff || []) {
  const rows = staff.filter(x => !x.off).sort((a, b) => (a.order ?? 99) - (b.order ?? 99)).map(st => {
    let done = 0, exp = 0, n = 0, direct = 0, gains = 0;
    ops.forEach(o => (o.shares || []).forEach(sh => {
      if (sh.sid !== st.id) return;
      if (o.status === "closed" && monthOf(o.closedDate || o.date) === m) { if (directFixed(o, sh)) direct += sh.amount; else { const v = shAmt(o, sh); done += v; if (v > 0) gains += v; } n++; }
      else if (o.status !== "closed") exp += o.type === "svisa" && sh.main ? r2(shAmt(o, sh) - (o.calc?.net || 0) + netOf(o)) : shAmt(o, sh);
    }));
    // losses count exactly like profits: commission = net profit × rate, so a net loss gives a negative commission (deducted from what he's owed).
    // tier rate: from the net profit; if the month is a net loss, the rate of his gross profits that month
    const pct = st.scheme === "owner" ? 0 : st.scheme === "flat" ? num(st.flatRate) : tierPct(done >= 0 ? done : gains);
    const comm = r2(done * pct / 100 + direct), salary = num(st.salary);
    const next = st.scheme === "tier" ? TIERS.slice().reverse().find(([t]) => done < t) : null;
    const adjs = (st.adj || []).filter(x => x.m === m), adjT = r2(adjs.reduce((s, x) => s + num(x.amount), 0));
    return { st, done: r2(done), exp: r2(exp), n, pct, comm, direct: r2(direct), salary, adjT, adjs, total: r2(salary + comm + adjT), next };
  });
  return rows;
}
const schemeTxt = st => st.scheme === "owner" ? "مدير — راتب + صافي الأرباح" : st.scheme === "flat" ? `عمولة ثابتة ${num(st.flatRate)}%` : "شرائح التارجت";

// owner's own net after the ad / general expenses and his personal expenses (accounts named "مصاريف…")
function ownerBox(owner, companyNet) {
  const inM = e => monthOf(e.date) === stM, E = entries().filter(e => e.cur === "EGP" && inM(e));
  const pers = S.accounts.filter(a => /مصاريف\s*عبد\s*ال?رحمن/.test(a.name || ""));
  const gen = S.accounts.filter(a => !pers.includes(a) && a.kind !== "expense" && (/^\s*مصاريف\s*$/.test(a.name || "") || /^(مصاريف\s*)?(ال)?[اإ]علان/.test(a.name || "")));
  const tot = L => r2(E.filter(e => L.some(a => a.id === e.acc)).reduce((s, e) => s + e.amt, 0) + (stM === FIRST_PERIOD ? L.reduce((s, a) => s + num(a.openEGP), 0) : 0));
  const adsT = r2(E.filter(e => gen.some(a => a.id === e.acc) && /[اإ]علان|ميتا|meta|فيس|tiktok|تيك/i.test(e.text || "")).reduce((s, e) => s + e.amt, 0));
  const genT = tot(gen), persT = tot(pers), due = r2(owner.salary + Math.max(0, companyNet)), net = r2(due - genT - persT);
  return `<div class="card" style="border:2px solid var(--o, #ff7f11)"><h2>💼 أرباحي الصافية — ${monthName(stM)}</h2><table>
    <tr><td>مستحقي (راتب + صافي الشركة بعد المستثمرين)</td><td>${N(due, "pos")}</td></tr>
    <tr><td>− مصاريف الإعلانات والمصاريف العامة <small class="mut">(${gen.map(a => esc(a.name)).join("، ") || "—"}${adsT ? ` · منها إعلانات ${fmt(adsT)}` : ""})</small></td><td>${N(-genT, "neg")}</td></tr>
    <tr><td>− مصاريفي الشخصية <small class="mut">(${pers.map(a => esc(a.name)).join("، ") || "—"})</small></td><td>${N(-persT, "neg")}</td></tr>
    <tr style="font-weight:800;font-size:17px"><td>صافي أرباحي بعد المصاريف</td><td class="${net < 0 ? "neg" : "pos"}">${N(net)}</td></tr></table>
    <p class="mut" style="font-size:12px">المصاريف هنا هي اللي متسجلة في حسابات "مصاريف" و"مصاريف عبدالرحمن" في الشهر ده (من أول السيستم لشهر ديسمبر). الحسابات دي مش داخلة في صافي الشركة فوق، علشان كده بتتخصم هنا.</p></div>`;
}
let stM = null;
function viewStaff() {
  stM = stM || monthOf(today());
  const staff = S.staff || [];
  if (!staff.length) {
    $("#view").innerHTML = `<h1>الموظفين والأرباح</h1><div class="card"><p>لسه مفيش موظفين متسجلين. أضيف الموظفين الافتراضيين؟</p><p class="mut">${DEFAULT_STAFF.map(d => `${d[0]} (${d[2] === "owner" ? "مدير " + d[1] : d[2] === "flat" ? "عمولة " + d[3] + "%" : d[1] + " + عمولة"})`).join(" · ")}</p><button class="btn" id="seed">أضفهم</button></div>`;
    $("#seed").onclick = async () => { await api.commit(DEFAULT_STAFF.map(([name, salary, scheme, flatRate], i) => ({ col: "staff", id: api.newId("staff"), data: { name, salary, scheme, flatRate: flatRate || 0, order: i, email: "", createdAt: Date.now() } }))); toast("اتضافوا"); };
    return;
  }
  const rows = payroll(stM), E = entries(), mf = monthFigures(stM, E), SB = balances();
  const owner = rows.find(r => r.st.scheme === "owner");
  const salaries = r2(rows.reduce((s, r) => s + r.salary, 0)), comms = r2(rows.reduce((s, r) => s + r.comm, 0)), adjs = r2(rows.reduce((s, r) => s + r.adjT, 0));
  const unassigned = r2(S.ops.filter(o => o.status === "closed" && monthOf(o.closedDate || o.date) === stM).reduce((s, o) => s + (o.calc?.net || 0) - (o.shares || []).reduce((a, x) => a + shAmt(o, x), 0), 0));
  const mc = monthClose(stM), companyNet = mc.iv.company;
  $("#view").innerHTML = `<div class="row"><h1>الموظفين والأرباح</h1><span class="sp"></span><input type="month" id="sm" value="${stM}" style="width:auto"><button class="btn o" id="ns">+ موظف</button></div>
  <div class="card tw"><table><tr><th>الموظف</th><th>النظام</th><th>ربح عملياته (مقفولة)</th><th>متوقع (مفتوحة)</th><th>النسبة</th><th>العمولة</th><th>مكافأة / خصم</th><th>الراتب</th><th>المستحق</th><th>للشريحة الجاية</th><th>حساب العمولة</th><th>العهدة معاه</th><th></th></tr>
  ${rows.map(r => `<tr class="cl" data-st="${r.st.id}"><td><b>${esc(r.st.name)}</b>${r.st.email ? `<br><small class="mut" dir="ltr">${esc(r.st.email)}</small>` : ""}</td><td><small>${schemeTxt(r.st)}</small></td><td>${N(r.done)} <small class="mut">(${r.n})</small></td><td class="mut">${N(r.exp)}</td>
   <td>${r.st.scheme === "owner" ? "—" : r.pct + "%"}</td><td>${N(r.comm, "pos")}${r.direct ? `<br><small class="mut">منها ${fmt(r.direct)} ثابت تنفيذ تأشيرات (كامل)</small>` : ""}</td><td><button class="btn g sm" data-adj="${r.st.id}" title="مكافأة / خصم">${r.adjT ? N(r.adjT, r.adjT < 0 ? "neg" : "pos") : "±"}</button></td><td>${N(r.salary)}</td><td><b>${r.st.scheme === "owner" ? N(r.salary + r.adjT + Math.max(0, companyNet)) : N(r.total)}</b></td>
   <td><small class="mut">${r.next ? `فاضل ${fmt(r.next[0] - r.done)} للـ ${r.next[1]}%` : r.st.scheme === "tier" ? "أعلى شريحة ✓" : ""}</small></td>
   <td>${r.st.accId && acc(r.st.accId) ? `<a href="#/acc/${r.st.accId}" onclick="event.stopPropagation()">${esc(accName(r.st.accId))}</a><br>${balTxt(SB[r.st.accId]?.EGP || 0, "partner")}` : `<span class="mut">—</span>`}</td>
   <td>${(r.st.custodyIds || []).filter(acc).map(id => `<a href="#/acc/${id}" onclick="event.stopPropagation()">${esc(accName(id))}</a>: ${N(SB[id]?.EGP || 0)}`).join("<br>") || `<span class="mut">—</span>`}</td>
   <td><button class="btn g sm" data-e="${r.st.id}">تعديل</button></td></tr>`).join("")}
  <tr><th colspan="2">الإجمالي</th><th>${N(rows.reduce((s, r) => s + r.done, 0))}</th><th>${N(rows.reduce((s, r) => s + r.exp, 0))}</th><th></th><th>${N(comms)}</th><th>${N(adjs)}</th><th>${N(salaries)}</th><th>${N(salaries + comms + adjs)}</th><th colspan="4"></th></tr></table></div>
  <div class="grid g2">
   <div class="card"><h2>صافي الشركة — ${monthName(stM)}</h2><table>
    <tr><td>صافي ربح العمليات المقفولة</td><td>${N(mf.net, "pos")}</td></tr>
    ${unassigned ? `<tr><td class="mut">منها للشركة مباشرة (مش في تارجت حد)</td><td class="mut">${N(unassigned)}</td></tr>` : ""}
    <tr><td>− الرواتب الثابتة (شامل المدير)</td><td>${N(salaries, "neg")}</td></tr>
    <tr><td>− عمولات الموظفين</td><td>${N(comms, "neg")}</td></tr>
    ${adjs ? `<tr><td>${adjs > 0 ? "− مكافآت" : "+ خصومات"} الموظفين</td><td>${N(-adjs, adjs > 0 ? "neg" : "pos")}</td></tr>` : ""}
    <tr><td>− المصروفات الثابتة</td><td>${N(mc.fixT, "neg")}</td></tr>
    <tr><td>− النثريات</td><td>${N(mf.exp, "neg")}</td></tr>
    <tr><td>− أرباح المستثمرين</td><td>${N(mc.iv.paid, "neg")}</td></tr>
    <tr style="font-weight:800;font-size:16px"><td>صافي أرباح الشركة</td><td class="${companyNet < 0 ? "neg" : "pos"}">${N(companyNet)}</td></tr>
    ${owner ? `<tr><td>مستحق ${esc(owner.st.name)} (راتب + الصافي)</td><td><b>${N(owner.salary + Math.max(0, companyNet))}</b></td></tr>` : ""}</table></div>
   ${owner && S.email === OWNER ? ownerBox(owner, companyNet) : ""}
   <div class="card"><h2>شرائح العمولة</h2><table><tr><th>ربح الموظف في الشهر</th><th>النسبة</th></tr><tr><td>أقل من 5,000</td><td>0%</td></tr><tr><td>5,000 – 10,000</td><td>5%</td></tr><tr><td>10,000 – 15,000</td><td>10%</td></tr><tr><td>15,000 – 20,000</td><td>15%</td></tr><tr><td>20,000 – 25,000</td><td>20%</td></tr><tr><td>25,000 فأكتر</td><td>25% (الحد الأقصى)</td></tr></table>
   <p class="mut" style="font-size:12px">النسبة بتتحسب على إجمالي ربح الموظف في الشهر من العمليات المقفولة. ربح كل عملية = صافي ربحها بعد العمولات الخارجية، وبيتقسم بين الموظفين حسب المكتوب في العملية.</p></div></div>
  <div id="sd"></div>`;
  $("#sm").onchange = e => { stM = e.target.value || monthOf(today()); viewStaff(); };
  $("#ns").onclick = () => staffModal({ scheme: "tier", salary: 3500 });
  $$("[data-e]").forEach(b => b.onclick = e => { e.stopPropagation(); staffModal(staffBy(b.dataset.e)); });
  $$("[data-adj]").forEach(b => b.onclick = e => { e.stopPropagation(); adjModal(staffBy(b.dataset.adj), stM); });
  $$("tr[data-st]").forEach(r => r.onclick = () => staffDetail(r.dataset.st));
}
function staffDetail(sid) {
  const st = staffBy(sid), list = S.ops.filter(o => (o.shares || []).some(s => s.sid === sid) && o.status === "closed" && monthOf(o.closedDate || o.date) === stM).sort(byClose);
  $("#sd").innerHTML = `<div class="card"><h2>عمليات ${esc(st.name)} — ${monthName(stM)} (المقفولة بس)</h2><p class="mut" style="font-size:13px">العمليات المفتوحة ربحها المتوقع في صفحة "المفتوحة" ومش بيتحسب غير لما تتقفل.</p>${list.length ? `<div class="tw"><table><tr><th>رقم القيد</th><th>التاريخ</th><th>اتقفلت</th><th>العميل</th><th>صافي ربح العملية</th><th>نصيبه</th><th>الحالة</th></tr>${list.map(o => { const sh = o.shares.filter(s => s.sid === sid).reduce((a, s) => a + shAmt(o, s), 0); return `<tr class="cl" data-o="${o.id}"><td class="n">${esc(o.no)}</td><td class="n">${esc(o.date)}</td><td class="n">${o.status === "closed" ? esc(o.closedDate || "") : "—"}</td><td>${esc(accName(o.customer))}</td><td>${N(o.calc?.net)}</td><td><b>${N(sh)}</b></td><td><span class="tag ${o.status === "closed" ? "closed" : "open"}">${o.status === "closed" ? "مقفولة" : "مفتوحة"}</span></td></tr>`; }).join("")}</table></div>` : `<p class="mut">لا يوجد</p>`}</div>`;
  bindRows($("#sd")); $("#sd").scrollIntoView({ behavior: "smooth" });
}
function staffModal(st = {}) {
  modal(`<h2>${st.id ? "تعديل " + esc(st.name) : "موظف جديد"}</h2><div class="grid g2">
   <div><label>الاسم</label><input id="sn" value="${esc(st.name || "")}"></div>
   <div><label>إيميل جوجل (عشان يدخل يشوف عملياته)</label><input id="se" dir="ltr" value="${esc(st.email || "")}" placeholder="name@gmail.com"></div>
   <div><label>الراتب الثابت</label><input id="ss" inputmode="decimal" value="${st.salary ?? ""}"></div>
   <div><label>نظام العمولة</label><select id="sk"><option value="tier">شرائح التارجت (0–25%)</option><option value="flat">نسبة ثابتة على كل الربح</option><option value="owner">مدير (راتب + صافي الأرباح)</option></select></div>
   <div id="sfw"><label>النسبة الثابتة %</label><input id="sf" inputmode="decimal" value="${st.flatRate || ""}"></div>
   <div><label class="chk"><input type="checkbox" id="so" ${st.off ? "checked" : ""}> موقوف (مايظهرش)</label></div></div>
   <p class="mut" style="font-size:12px">لما تكتب الإيميل، الموظف يقدر يدخل على النظام ويشوف عملياته وأرباحه وإيصالاته بس.</p>
   <br><div class="row"><button class="btn" id="sv">حفظ</button><button class="btn g" id="cx">إلغاء</button></div>`, (m, close) => {
    $("#sk", m).value = st.scheme || "tier"; const tg = () => $("#sfw", m).style.display = $("#sk", m).value === "flat" ? "" : "none"; $("#sk", m).onchange = tg; tg();
    $("#cx", m).onclick = close;
    $("#sv", m).onclick = async () => {
      const name = $("#sn", m).value.trim(), email = $("#se", m).value.trim().toLowerCase();
      if (!name) return toast("اكتب الاسم");
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast("الإيميل مش صحيح");
      const id = st.id || api.newId("staff");
      const data = { name, email, salary: num($("#ss", m).value), scheme: $("#sk", m).value, flatRate: num($("#sf", m).value), off: $("#so", m).checked, order: st.order ?? 50, createdAt: st.createdAt || Date.now() };
      const W = [{ col: "staff", id, data, merge: true }]; // merge: keep accId / custodyIds / adj that this form does not show
      if (email && S.email === OWNER) W.push({ col: "team", id: email, data: { name, addedAt: Date.now(), by: S.email }, merge: true });
      const old = (st.email || "").toLowerCase();
      if (old && old !== email) { const u = S.users.find(x => x.id === old); if (u?.role === "staff") W.push({ col: "accUsers", id: old, del: true }); }
      if (email && !S.users.some(x => x.id === email && x.role === "full") && email !== OWNER) W.push({ col: "accUsers", id: email, data: { role: "staff", staffId: id, addedAt: Date.now() } });
      // refresh emails on this staff member's operations & attachments so their access follows the change
      const tmp = (S.staff || []).filter(x => x.id !== id).concat([{ id, ...data }]); const keep = S.staff; S.staff = tmp;
      S.ops.filter(o => (o.staffIds || []).includes(id)).forEach(o => { const c = { ...o }; stampStaff(c); W.push({ col: "ops", id: o.id, data: { staffEmails: c.staffEmails, staffName: c.staffName }, merge: true }); (o.files || []).forEach(f => W.push({ col: "accFiles", id: f.id, data: { staffEmails: c.staffEmails }, merge: true })); });
      S.staff = keep;
      try { await api.commit(W); toast("اتحفظ"); close(); } catch (e) { toast(e.message); }
    };
  });
}

/* ---------- staff member's own page (role staff) ---------- */
let meM = null, meQ = "";
async function viewMe() {
  meM = meM || monthOf(today());
  if (!S.meLoaded) {
    $("#view").innerHTML = `<p class="mut">جاري التحميل…</p>`;
    try {
      S.staff = await api.query("staff", "email", S.email);
      S.ops = await api.query("ops", "staffEmails", S.email, "array-contains");
      S.meLoaded = true;
    } catch (e) { $("#view").innerHTML = `<p class="warn">تعذر التحميل: ${esc(e.message)}</p>`; return; }
  }
  const me = S.staff[0];
  if (!me) { $("#view").innerHTML = `<div class="card"><p>حسابك مش مربوط بموظف. كلم الإدارة.</p></div>`; return; }
  const r = payroll(meM, S.ops, [me])[0];
  const mine = S.ops.filter(o => (o.shares || []).some(s => s.sid === me.id)).sort(byClose);
  $("#view").innerHTML = `<div class="row"><h1>أهلاً ${esc(me.name)}</h1><span class="sp"></span><input type="month" id="mm" value="${meM}" style="width:auto"></div>
  <div class="grid g4">
   <div class="stat"><span>ربح عملياتك المقفولة — ${monthName(meM)}</span><b class="pos">${N(r.done)} ج</b><small class="mut">${r.n} عملية</small></div>
   <div class="stat"><span>نسبة عمولتك</span><b>${me.scheme === "owner" ? "—" : r.pct + "%"}</b><small class="mut">${r.next ? `فاضلك ${fmt(r.next[0] - r.done)} ج وتوصل ${r.next[1]}%` : me.scheme === "tier" ? "وصلت أعلى شريحة 👏" : schemeTxt(me)}</small></div>
   <div class="stat"><span>عمولتك</span><b class="pos">${N(r.comm)} ج</b><small class="mut">${r.adjT ? `${r.adjT > 0 ? "+ مكافأة" : "− خصم"} ${fmt(Math.abs(r.adjT))} ` : ""}+ الراتب ${fmt(r.salary)} = ${fmt(r.total)} ج</small></div>
   ${r.adjs.length ? `<div class="stat"><span>مكافآت وخصومات الشهر</span>${r.adjs.map(x => `<small>${num(x.amount) > 0 ? "➕" : "➖"} ${fmt(Math.abs(x.amount))} ج — ${esc(x.note || "")}</small>`).join("<br>")}</div>` : ""}
   <div class="stat"><span>ربح متوقع (عمليات لسه مفتوحة)</span><b style="color:#a35d00">${N(r.exp)} ج</b></div></div><br>
  <div class="card"><div class="row"><h2 style="margin:0">عملياتك</h2><span class="sp"></span><input id="mq" style="max-width:320px" placeholder="بحث: اسم، PNR، رقم قيد…" value="${esc(meQ)}"></div><br><div id="ml"></div></div>`;
  const run = () => {
    meQ = $("#mq").value.trim(); const q = meQ.toLowerCase();
    const l = mine.filter(o => !q || [o.no, o.custName, ...Object.values(o.details || {})].join(" ").toLowerCase().includes(q));
    $("#ml").innerHTML = l.length ? `<div class="tw"><table><tr><th>رقم القيد</th><th>التاريخ</th><th>النوع</th><th>العميل</th><th>التفاصيل</th><th>البيع ج</th><th>نصيبك</th><th>الحالة</th></tr>${l.map(o => `<tr class="cl" data-mo="${o.id}"><td class="n">${esc(o.no)}</td><td class="n">${esc(o.date)}</td><td>${TYPES[o.type] || ""}</td><td>${esc(o.custName || "")}</td><td>${esc([o.details?.pax, o.details?.pnr].filter(Boolean).join(" · "))}</td><td>${N(o.calc?.saleE)}</td><td><b>${N(o.shares.filter(s => s.sid === me.id).reduce((a, s) => a + shAmt(o, s), 0))}</b></td><td><span class="tag ${o.status === "closed" ? "closed" : "open"}">${o.status === "closed" ? "مقفولة" : "مفتوحة"}</span></td></tr>`).join("")}</table></div>` : `<p class="mut">لا توجد عمليات</p>`;
    $$("[data-mo]").forEach(t => t.onclick = () => meOp(S.ops.find(o => o.id === t.dataset.mo), me));
  };
  $("#mq").oninput = run; $("#mm").onchange = e => { meM = e.target.value || monthOf(today()); viewMe(); }; run();
}
function meOp(o, me) {
  const dl = DETAILS[o.type] || [];
  modal(`<h2>عملية ${esc(o.no)} — ${TYPES[o.type]}</h2><div class="kv"><div><span>التاريخ</span>${esc(o.date)}</div><div><span>العميل</span>${esc(o.custName || "")}</div>${dl.filter(([k]) => o.details?.[k]).map(([k, lb]) => `<div><span>${lb}</span><b>${esc(o.details[k])}</b></div>`).join("")}</div><br>
  <table><tr><td>البيع</td><td>${N(o.calc?.saleE)} ج</td></tr><tr><td>التكلفة</td><td>${N(o.calc?.costE)} ج</td></tr><tr><td>صافي ربح العملية</td><td>${N(o.calc?.net)} ج</td></tr>
  ${(o.shares || []).map(s => `<tr><td>${s.sid === me.id ? "<b>نصيبك</b>" : "موظف آخر"}${s.split ? ` <small class="mut">(${s.mode === "fixed" ? "مبلغ ثابت" : s.value + "%"})</small>` : ""}</td><td>${N(shAmt(o, s))} ج</td></tr>`).join("")}</table>
  <h3>الإيصالات</h3><div class="thumbs" id="mf2">${(o.files || []).map(f => `<div class="t" data-f="${f.id}">⏳ ${esc(f.name)}</div>`).join("") || `<p class="mut">لا يوجد</p>`}</div><br><button class="btn g" id="cx">قفل</button>`, (m, close) => {
    $("#cx", m).onclick = close;
    (o.files || []).forEach(async f => { const d = await api.get("accFiles", f.id).catch(() => null); const el = $(`#mf2 [data-f="${f.id}"]`, m); if (!el) return; if (!d) { el.textContent = "🔒 " + f.name; return; } el.innerHTML = d.data.startsWith("data:image") ? `<img src="${d.data}">` : `📄 ${esc(f.name)}`; el.onclick = () => openData(d.data); });
  });
}

/* ---------- clear-selected-files button for every multi-file input ---------- */
document.addEventListener("change", e => {
  const i = e.target; if (!(i instanceof HTMLInputElement) || i.type !== "file" || i.id === "fl" || i.id === "tcF") return;
  let b = i.nextElementSibling;
  if (!b || !b.classList?.contains("fclr")) { b = document.createElement("button"); b.type = "button"; b.className = "btn red sm fclr"; b.style.marginTop = "6px"; i.after(b); b.onclick = () => { i.value = ""; i.dispatchEvent(new Event("change", { bubbles: true })); }; }
  b.style.display = i.files.length ? "" : "none"; b.textContent = `✕ شيل ${i.files.length > 1 ? "الـ " + i.files.length + " ملفات" : "الملف"}`;
}, true);

/* ---------- account autocomplete (works on phones, Arabic-insensitive) ---------- */
function normAr(x) { return String(x || "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/[ًٌٍَُِّْـ]/g, "").replace(/['’‘`´".,،\-_()]/g, "").replace(/\s+/g, " ").trim().toLowerCase(); }
function acMatches(text, kinds) {
  const t = normAr(text), digits = String(text || "").replace(/\D/g, "");
  if (!t) return [];
  const ks = (kinds || "").split(",").filter(Boolean);
  const B = balances();
  return S.accounts.map(a => {
    const n = normAr(a.name), ph = (a.phone || "").replace(/\D/g, "");
    let sc = n.startsWith(t) ? 3 : n.split(" ").some(w => w.startsWith(t)) ? 2 : n.includes(t) ? 1 : (digits.length >= 3 && ph.includes(digits)) ? 2 : 0;
    if (!sc) return null;
    if (ks.length && ks.includes(a.kind)) sc += 1.5;
    return { a, sc, b: B[a.id] || {} };
  }).filter(Boolean).sort((x, y) => y.sc - x.sc || x.a.name.localeCompare(y.a.name, "ar")).slice(0, 8);
}
function acClose() { $$(".ac").forEach(x => x.remove()); }
document.addEventListener("input", e => {
  const i = e.target; if (!(i instanceof HTMLInputElement) || !i.closest(".pk")) return;
  i.removeAttribute("list"); i.closest(".pk").querySelectorAll(".ac").forEach(x => x.remove());
  const pk = i.closest(".pk"), res = acMatches(i.value, pk.dataset.kinds);
  if (!res.length) return;
  const box = document.createElement("div"); box.className = "ac";
  box.innerHTML = res.map(({ a, b }) => `<div data-id="${a.id}"><b>${esc(a.name)}</b><small>${esc(a.phone || "")} · ${KINDS[a.kind] || ""}${b.EGP ? ` · ${b.EGP > 0 ? "عليه" : "له"} ${fmt(Math.abs(b.EGP))} ج` : ""}${b.SAR ? ` · ${b.SAR > 0 ? "عليه" : "له"} ${fmt(Math.abs(b.SAR))} ر` : ""}</small></div>`).join("");
  pk.appendChild(box);
  box.addEventListener("pointerdown", ev => ev.preventDefault()); // keep focus so the box isn't closed before the tap lands
  box.addEventListener("click", ev => {
    const d = ev.target.closest("[data-id]"); if (!d) return; ev.preventDefault(); ev.stopPropagation();
    const a = acc(d.dataset.id); i.value = accLabel(a); i.dataset.id = a.id; pk.removeAttribute("data-new"); acClose();
    i.dispatchEvent(new Event("change", { bubbles: true }));
  });
});
document.addEventListener("focusout", e => { const pk = e.target.closest?.(".pk"); if (pk) setTimeout(() => { if (!pk.contains(document.activeElement)) pk.querySelectorAll(".ac").forEach(x => x.remove()); }, 150); });
document.addEventListener("keydown", e => { if (e.key === "Escape") acClose(); });

/* ---------- open (unfinished) operations ---------- */
let opnQ = "", opnT = "";
function viewOpen() {
  const B = balances(), mob = document.body.classList.contains("mob") || innerWidth < 700;
  const rej = S.ops.filter(o => o.type === "svisa" && o.status !== "closed" && rejPend(o).length).sort(byNew);
  $("#view").innerHTML = `<div class="row"><h1>العمليات المفتوحة</h1><span class="sp"></span>${mob ? `<a class="btn g sm" href="#/m">← الإدخال السريع</a>` : ""}</div>
  ${rej.length ? `<div class="card" style="border:2px solid #c0392b"><h2 style="margin-top:0">✗ التأشيرات المرفوضة — متابعة الإلغاء والاسترداد (${rej.length})</h2><p class="mut" style="font-size:13px;margin-top:0">غيّر المرحلة لـ "اتقدم طلب إلغاء" لما تقدّمه، ولـ "اتلغت والفلوس رجعت" لما الفلوس ترجع — ساعتها هيظهر مربع الاسترداد جوه التأشيرة.</p><div class="tw"><table><tr><th>رقم</th><th>الاسم</th><th>الحالة</th><th>من</th><th>التكلفة المدفوعة</th></tr>${rej.map(o => `<tr class="cl" data-o="${o.id}"><td class="n">${esc(o.no)}</td><td>${esc(o.details?.pax || accName(o.customer))}</td><td>${stageTxt(o)}</td><td>${daysSince(o.date)} يوم</td><td>${N(o.calc?.costE)}</td></tr>`).join("")}</table></div></div>` : ""}
  <div class="card row"><input id="oq" style="flex:1;min-width:200px" placeholder="ابحث: اسم العميل، موبايل، رقم القيد، PNR، المسافر، الموظف…" value="${esc(opnQ)}">
   <select id="ot" style="width:auto"><option value="">كل الأنواع</option>${Object.entries(TYPES).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select></div><div id="or"></div>`;
  $("#ot").value = opnT; $$(".card tr[data-o]").forEach(r => r.onclick = () => location.hash = "#/op/" + r.dataset.o);
  const run = () => {
    opnQ = $("#oq").value.trim(); opnT = $("#ot").value; const q = normAr(opnQ), qd = opnQ.replace(/\D/g, "");
    const list = S.ops.filter(o => o.status !== "closed" && (!opnT || o.type === opnT) && (!q || (() => {
      const a = acc(o.customer) || {}; const hay = normAr([o.no, a.name, o.staffName, staffBy(o.staffId)?.name, ...Object.values(o.details || {})].join(" "));
      return hay.includes(q) || (qd.length >= 3 && [a.phone, o.details?.mobile].some(p => String(p || "").replace(/\D/g, "").includes(qd)));
    })())).sort((a, b) => (b.date || "").localeCompare(a.date || "") || byNew(a, b));
    const tot = list.reduce((s, o) => s + (o.calc?.net || 0), 0);
    $("#or").innerHTML = `<p class="mut">${list.length} عملية مفتوحة · ربح متوقع ${fmt(tot)} ج</p>` + (list.length ? (mob
      ? list.map(o => { const ps = payStatus(o, B), d = daysSince(o.date); return `<div class="card ocard" data-o="${o.id}"><div class="row"><b class="n">${esc(o.no)}</b><span class="tag ${d > 7 ? "late" : "open"}">${d} يوم</span><span class="sp"></span>${ps.html}</div>
        <div>${TYPES[o.type] || ""} — <b>${esc(accName(o.customer))}</b> ${esc(acc(o.customer)?.phone || "")}</div><div class="mut" style="font-size:13px">${esc([o.details?.pax, o.details?.pnr, o.details?.route, staffBy(o.staffId)?.name].filter(Boolean).join(" · "))}</div>
        <div class="row" style="margin-top:6px"><span>بيع ${fmt(o.calc?.saleE)} · ربح ${fmt(o.calc?.net)}</span><span class="sp"></span><button class="btn sm o" data-close="${o.id}">قفل ✓</button></div></div>`; }).join("")
      : `<div class="tw"><table><tr><th>رقم القيد</th><th>التاريخ</th><th>من كام يوم</th><th>النوع</th><th>العميل</th><th>الموبايل</th><th>التفاصيل</th><th>الموظف</th><th>البيع</th><th>الربح المتوقع</th><th>الدفع</th><th></th></tr>
      ${list.map(o => { const d = daysSince(o.date); return `<tr class="cl" data-o="${o.id}"><td class="n"><b>${esc(o.no)}</b></td><td class="n">${dtm(o.date, o.createdAt)}</td><td><span class="tag ${d > 7 ? "late" : "open"}">${d} يوم</span></td><td>${TYPES[o.type] || ""}</td><td>${esc(accName(o.customer))}</td><td class="n">${esc(acc(o.customer)?.phone || o.details?.mobile || "")}</td><td>${esc([o.details?.pax, o.details?.pnr, o.details?.route].filter(Boolean).join(" · "))}</td><td>${esc(staffBy(o.staffId)?.name || "")}</td><td>${N(o.calc?.saleE)}</td><td>${N(netOf(o))}</td><td>${payStatus(o, B).html}</td><td><button class="btn sm o" data-close="${o.id}">قفل ✓</button></td></tr>`; }).join("")}</table></div>`)
      : `<p class="mut">مفيش عمليات مفتوحة${q ? " بالبحث ده" : ""} 👍</p>`);
    bindRows($("#or")); $$(".ocard").forEach(c => c.onclick = () => location.hash = "#/op/" + c.dataset.o);
    $$("[data-close]").forEach(b => b.onclick = async e => {
      e.stopPropagation(); const o = S.ops.find(x => x.id === b.dataset.close); if (!o) return;
      const d = { ...o, status: "closed", closedDate: today() }; delete d.id;
      const W = [{ col: "ops", id: o.id, data: d }]; (o.calc?.comms || []).forEach((cm, i) => W.push({ col: "comms", id: `${o.id}_${i}`, data: commMirror(d, cm, o.id) }));
      b.disabled = true; try { await api.commit(W); toast(`اتقفلت ${o.no} ونزل ربحها`); } catch (er) { toast(er.message); b.disabled = false; }
    });
  };
  $("#oq").oninput = run; $("#ot").onchange = run; run(); if (!mob) $("#oq").focus();
}

/* ---------- balance hint under every account field ---------- */
function balHint(id) {
  const a = acc(id); if (!a) return "";
  const b = balances()[id] || {}, part = (v, c) => !v ? "" : isMoney(a.kind) ? `${fmt(v)} ${c}` : `${v > 0 ? "عليه" : "له"} ${fmt(Math.abs(v))} ${c}`;
  const t = [part(b.EGP || 0, "ج"), part(b.SAR || 0, "ر")].filter(Boolean).join(" · ") || "رصيده صفر";
  return `${a.phone ? `📞 ${esc(a.phone)} · ` : ""}${t}`;
}
function showHint(i) {
  const pk = i.closest(".pk"); if (!pk) return;
  let h = pk.nextElementSibling?.classList?.contains("pkh") ? pk.nextElementSibling : null;
  const txt = i.dataset.id ? balHint(i.dataset.id) : "";
  if (!txt) { h && h.remove(); return; }
  if (!h) { h = document.createElement("div"); h.className = "pkh"; pk.after(h); }
  h.innerHTML = txt;
}
document.addEventListener("change", e => { if (e.target instanceof HTMLInputElement && e.target.closest(".pk")) setTimeout(() => showHint(e.target), 0); });
new MutationObserver(() => $$(".pk input[data-id]:not([data-h])").forEach(i => { i.dataset.h = 1; if (i.dataset.id) showHint(i); })).observe(document.body, { childList: true, subtree: true });

/* ---------- currency exchange with profit (تحويل عملة) ---------- */
function fxModal() {
  modal(`<h2>💱 تحويل عملة</h2><p><button type="button" class="btn sm o" id="xcash">💵 صرافة كاش في المحل (اشترينا / بعنا ريال) ←</button></p><p class="mut" style="font-size:13px">مثال: شركة محتاجة 500 ريال → عبدالحليم يحولهم → بنحاسب عبدالحليم بالمصري بسعر الشراء، ونبيع للشركة بالمصري بسعر البيع، والفرق ربح.</p>
  <form id="xf" autocomplete="off"><div class="grid g2">
   <div><label>المبلغ</label><input name="amt" inputmode="decimal" placeholder="500"></div>
   <div><label>العملة المحوّلة</label><select name="cur"><option value="SAR">ريال</option><option value="EGP">جنيه</option></select></div>
   <div><label>مين اللي حوّل (بنشتري منه)</label>${pickerHTML("from", "", "supplier,customer,company", "مثلاً عبدالحليم…")}</div>
   <div><label>سعر الشراء (المعامل)</label><input name="buy" inputmode="decimal" placeholder="14.40"></div>
   <div><label>اتحوّل لمين / لحساب مين (العميل)</label>${pickerHTML("to", "", "customer,company,supplier", "مثلاً ابتاح / الشركة…")}</div>
   <div><label>سعر البيع (المعامل)</label><input name="sell" inputmode="decimal" placeholder="14.60"></div>
   <div><label>الحساب بعملة</label><select name="settle"><option value="EGP">جنيه</option><option value="SAR">ريال</option></select></div>
   <div><label>الربح لمين (موظف)</label><select name="staffId">${staffOpts(myStaff()?.id, "— الشركة —")}</select></div>
   <div><label>التاريخ</label><input type="date" name="date" value="${today()}"></div>
   <div><label>بيان</label><input name="note"></div>
   <div style="grid-column:1/-1"><label>صور الإيصالات</label><input type="file" name="img" accept="image/*,application/pdf" multiple></div>
  </div><div class="msum" id="xs"></div>
  <div class="row"><button type="button" class="btn" id="xsv">حفظ</button><button type="button" class="btn g" id="xcx">إلغاء</button></div></form>`, (m, close) => {
    const f = $("#xf", m), q = n => f.querySelector(`[name=${n}]`); bindPickers(f); $("#xcx", m).onclick = close;
    $("#xcash", m).onclick = () => { close(); cashFxModal(); };
    const calc = () => {
      const a = num(q("amt").value), b = num(q("buy").value), s = num(q("sell").value), cur = q("cur").value, st = q("settle").value;
      const conv = r => cur === st ? a : st === "EGP" ? a * r : a / r;
      const cost = r2(conv(b)), sale = r2(conv(s));
      $("#xs", m).innerHTML = `<div><span>علينا لـ ${esc(q("from").value || "المحوّل")}</span><b>${fmt(cost)} ${CUR[st]}</b></div><div><span>على ${esc(q("to").value || "العميل")}</span><b>${fmt(sale)} ${CUR[st]}</b></div><div><span>الربح</span><b class="${sale - cost < 0 ? "neg" : "pos"}">${fmt(sale - cost)} ${CUR[st]}</b></div>`;
      return { a, b, s, cur, st, cost, sale };
    };
    f.addEventListener("input", calc); f.addEventListener("change", calc); calc();
    $("#xsv", m).onclick = async () => {
      const c = calc();
      if (!c.a) return toast("اكتب المبلغ");
      if (!q("from").value.trim() || !q("to").value.trim()) return toast("اكتب مين حوّل ولمين");
      if (c.cur !== c.st && (!c.b || !c.s)) return toast("اكتب سعر الشراء وسعر البيع");
      try { await createPending(f); } catch (e) { return toast(e.message); }
      const from = pid(q("from")), to = pid(q("to"));
      const o = { type: "fx", date: q("date").value || today(), customer: to, staffId: q("staffId").value, splits: [], status: "closed", closedDate: q("date").value || today(),
        details: { fxAmount: `${fmt(c.a)} ${CUR[c.cur]}`, buyRate: String(c.b || ""), sellRate: String(c.s || ""), desc: q("note").value.trim() },
        saleRate: c.st === "EGP" ? c.s : 0, buyRate: c.st === "EGP" ? c.b : 0,
        sales: [{ acc: to, cur: c.st, amount: c.sale, note: `${fmt(c.a)} ${CUR[c.cur]} × ${c.s}` }], costs: [{ acc: from, cur: c.st, amount: c.cost, note: `${fmt(c.a)} ${CUR[c.cur]} × ${c.b}` }],
        comms: [], pays: [], note: q("note").value.trim() };
      const k = calcOp(o);
      $("#xsv", m).disabled = true;
      try {
        const id = api.newId("ops"), W = []; o.no = await api.nextNo("op");
        o.calc = { saleE: k.saleE, costE: k.costE, profit: k.profit, commT: 0, net: k.net, sale: k.sale, cost: k.cost, comms: [] };
        stampStaff(o); o.files = [];
        for (const file of q("img").files) { const fid = api.newId("accFiles"); W.push({ col: "accFiles", id: fid, data: { data: await compress(file), name: file.name, opId: id, ts: Date.now(), staffEmails: o.staffEmails } }); o.files.push({ id: fid, name: file.name }); }
        o.commIds = []; o.createdAt = o.updatedAt = Date.now(); o.createdBy = o.updatedBy = S.email;
        W.unshift({ col: "ops", id, data: o }); await api.commit(W);
        S.ops = S.ops.filter(x => x.id !== id).concat([{ id, ...o }]);
        toast(`✅ اتحفظ ${o.no} — ربح ${fmt(c.sale - c.cost)} ${CUR[c.st]}`); close(); route(true);
      } catch (e) { toast("لم يتم الحفظ: " + e.message); $("#xsv", m).disabled = false; }
    };
  });
}

/* ---------- cash exchange in the shop (صرافة كاش): customer sells/buys SAR, we keep it valued at the bank rate ---------- */
function cashFxModal() {
  const bank0 = num(SET().bankRate) || "";
  modal(`<h2>💵 صرافة كاش في المحل</h2><p class="mut" style="font-size:13px">مثال: عميل جاب 500 ريال، اديناله بالمصري بسعر 14، وسعر البنك 14.40 → الريال بيدخل الخزنة والجنيه بيخرج منها، والفرق (200 ج) ربح بينزل للموظف.</p>
  <form id="cf" autocomplete="off"><div class="grid g2">
   <div style="grid-column:1/-1"><label>العملية</label><select name="dir"><option value="buy">اشترينا ريال من العميل (دخل ريال – خرج جنيه)</option><option value="sell">بعنا ريال للعميل (خرج ريال – دخل جنيه)</option></select></div>
   <div><label>المبلغ بالريال</label><input name="amt" inputmode="decimal" placeholder="500"></div>
   <div><label>السعر مع العميل</label><input name="rate" inputmode="decimal" placeholder="14"></div>
   <div><label>سعر البنك / السوق النهارده</label><input name="bank" inputmode="decimal" placeholder="14.40" value="${bank0}"></div>
   <div><label>اسم العميل (اختياري)</label><input name="cust"></div>
   <div><label id="lsar">الريال دخل في</label>${pickerHTML("sarAcc", "", "cash,bank,custody", "الخزنة / العهدة…")}</div>
   <div><label id="legp">الجنيه خرج من</label>${pickerHTML("egpAcc", "", "cash,bank,custody", "الخزنة / العهدة…")}</div>
   <div><label>الربح لمين (موظف)</label><select name="staffId">${staffOpts(myStaff()?.id, "— الشركة —")}</select></div>
   <div><label>التاريخ</label><input type="date" name="date" value="${today()}"></div>
   <div style="grid-column:1/-1"><label>بيان</label><input name="note"></div>
  </div><div class="msum" id="cs2"></div>
  <div class="row"><button type="button" class="btn" id="csv">حفظ</button><button type="button" class="btn g" id="ccx">إلغاء</button></div></form>`, (m, close) => {
    const f = $("#cf", m), q = n => f.querySelector(`[name=${n}]`); bindPickers(f); $("#ccx", m).onclick = close;
    const calc = () => {
      const dir = q("dir").value, a = num(q("amt").value), r = num(q("rate").value), b = num(q("bank").value);
      const egp = r2(a * r), val = r2(a * b), profit = r2(dir === "buy" ? val - egp : egp - val);
      $("#lsar", m).textContent = dir === "buy" ? "الريال دخل في" : "الريال خرج من"; $("#legp", m).textContent = dir === "buy" ? "الجنيه خرج من" : "الجنيه دخل في";
      $("#cs2", m).innerHTML = `<div><span>${dir === "buy" ? "اديناله" : "أخدنا منه"}</span><b>${fmt(egp)} ج</b></div><div><span>قيمة الريال بسعر البنك</span><b>${fmt(val)} ج</b></div><div><span>الربح</span><b class="${profit < 0 ? "neg" : "pos"}">${fmt(profit)} ج</b></div>`;
      return { dir, a, r, b, egp, val, profit };
    };
    f.addEventListener("input", calc); f.addEventListener("change", calc); calc();
    $("#csv", m).onclick = async () => {
      const c = calc();
      if (!c.a || !c.r || !c.b) return toast("اكتب المبلغ والسعر مع العميل وسعر البنك");
      const sa = pid(q("sarAcc")), ea = pid(q("egpAcc"));
      if (!sa || !ea) return toast("اختار حساب الريال وحساب الجنيه من القائمة");
      const d = q("date").value || today(), cust = q("cust").value.trim(), note = q("note").value.trim();
      const sarLine = { acc: sa, cur: "SAR", amount: c.a, rate: c.b, note: `${fmt(c.a)} ريال × ${c.b} (سعر البنك)` }, egpLine = { acc: ea, cur: "EGP", amount: c.egp, note: `${fmt(c.a)} ريال × ${c.r}${cust ? " – " + cust : ""}` };
      const o = { type: "fx", date: d, customer: sa, staffId: q("staffId").value, splits: [], status: "closed", closedDate: d, cashFx: c.dir,
        details: { pax: cust, fxAmount: `${fmt(c.a)} ريال`, buyRate: String(c.dir === "buy" ? c.r : c.b), sellRate: String(c.dir === "buy" ? c.b : c.r), desc: (c.dir === "buy" ? "صرافة: اشترينا ريال" : "صرافة: بعنا ريال") + (note ? " – " + note : "") },
        saleRate: c.b, buyRate: c.b, sales: [c.dir === "buy" ? sarLine : egpLine], costs: [c.dir === "buy" ? egpLine : sarLine], comms: [], pays: [], note };
      const k = calcOp(o); $("#csv", m).disabled = true;
      try {
        const id = api.newId("ops"); o.no = await api.nextNo("op");
        o.calc = { saleE: k.saleE, costE: k.costE, profit: k.profit, commT: 0, net: k.net, sale: k.sale, cost: k.cost, comms: [] };
        stampStaff(o); o.files = []; o.commIds = []; o.createdAt = o.updatedAt = Date.now(); o.createdBy = o.updatedBy = S.email;
        await api.commit([{ col: "ops", id, data: o }]);
        S.ops = S.ops.filter(x => x.id !== id).concat([{ id, ...o }]);
        toast(`✅ اتحفظ ${o.no} — ربح ${fmt(k.net)} ج`); close(); route(true);
      } catch (e) { toast("لم يتم الحفظ: " + e.message); $("#csv", m).disabled = false; }
    };
  });
}

/* ---------- manual debit / credit entry (قيد عليه / له) ---------- */
function entryModal(t = {}) {
  modal(`<h2>📝 قيد عليه / له ${t.no ? esc(t.no) : ""}</h2><p class="mut" style="font-size:13px">من غير تحويل: تسجل إن حد عليه أو ليه مبلغ.</p>
  <form id="ef" autocomplete="off"><div class="grid g2">
   <div style="grid-column:1/-1"><label>الحساب</label>${pickerHTML("acc", t.acc || "", "", "اكتب الاسم…")}</div>
   <div><label>النوع</label><select name="side"><option value="debit">عليه (مدين)</option><option value="credit">ليه (دائن)</option></select></div>
   <div><label>المبلغ</label><input name="amount" inputmode="decimal" value="${t.amount || ""}"></div>
   <div><label>العملة</label><select name="cur"><option value="EGP">جنيه</option><option value="SAR">ريال</option></select></div>
   <div><label>التاريخ</label><input type="date" name="date" value="${t.date || today()}"></div>
   <div style="grid-column:1/-1"><label>البيان</label><input name="note" value="${esc(t.note || "")}" placeholder="مثلاً: سلفة / فرق حساب / رصيد قديم"></div>
  </div><br><div class="row"><button type="button" class="btn" id="esv">حفظ</button><button type="button" class="btn g" id="ecx">إلغاء</button></div></form>`, (m, close) => {
    const f = $("#ef", m), q = n => f.querySelector(`[name=${n}]`); bindPickers(f); $("#ecx", m).onclick = close;
    if (t.side) q("side").value = t.side; if (t.cur) q("cur").value = t.cur;
    $("#esv", m).onclick = async () => {
      if (!q("acc").value.trim()) return toast("اكتب الحساب");
      if (!num(q("amount").value)) return toast("اكتب المبلغ");
      if (!q("note").value.trim()) return toast("اكتب البيان");
      try { await createPending(f); } catch (e) { return toast(e.message); }
      const id = t.id || api.newId("transfers");
      const d = { kind: "manual", acc: pid(q("acc")), side: q("side").value, amount: num(q("amount").value), cur: q("cur").value, date: q("date").value || today(), note: q("note").value.trim(), files: t.files || [], createdAt: t.createdAt || Date.now(), by: S.email };
      try { d.no = t.no || await api.nextNo("tr"); await api.commit([{ col: "transfers", id, data: d }]); S.transfers = S.transfers.filter(x => x.id !== id).concat([{ id, ...d }]); toast(`✅ اتسجل: ${accName(d.acc)} ${d.side === "debit" ? "عليه" : "ليه"} ${fmt(d.amount)} ${CUR[d.cur]}`); close(); route(true); }
      catch (e) { toast(e.message); }
    };
  });
}

/* ================= investors, expenses & monthly closing ================= */
const SET = () => S.meta?.settings || {};
const tm = ts => ts ? new Date(ts).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }) : "";
const dtm = (d, ts) => `${esc(d || "")}${ts ? ` <small class="mut">${tm(ts)}</small>` : ""}`;
const daysIn = m => new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate();
const lastDay = m => `${m}-${String(daysIn(m)).padStart(2, "0")}`;
const monthEnded = m => lastDay(m) < today();
const nextMonth = m => { const [y, mo] = m.split("-").map(Number); const d = new Date(y, mo, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

// capital movements of an investor: + deposit, − withdrawal (transfers flagged capital)
function capMoves(id) {
  const L = [];
  S.transfers.filter(t => t.capital).forEach(t => {
    if (t.kind === "manual") { if (t.acc === id) L.push({ date: t.date, d: (t.side === "credit" ? 1 : -1) * num(t.amount) }); }
    else if (t.from === id) L.push({ date: t.date, d: num(t.amount) });
    else if (t.to === id) L.push({ date: t.date, d: -num(t.toAmount || t.amount) });
  });
  if (L.length) return L;
  // no capital transfers recorded: the investor's account balance ("له") is his capital — opening balance + deposits − withdrawals (month-close profit entries excluded)
  const a = acc(id); if (a?.openEGP) L.push({ date: "2000-01-01", d: -num(a.openEGP) });
  entries().forEach(e => { if (e.acc === id && e.cur === "EGP" && !e.mclose) L.push({ date: e.date || "2000-01-01", d: -num(e.amt) }); });
  return L;
}
// company capital: the fixed figure from the settings, or (when empty) the treasuries + banks + custodies right now
function companyCapital() {
  const st = SET(); if (num(st.companyCapital)) return num(st.companyCapital);
  const P = position(); return r2(P.cash.EGP + P.cash.SAR * (sarRate() || 0));
}
const capNow = id => r2(capMoves(id).filter(x => x.date <= today()).reduce((s, x) => s + x.d, 0));
// average capital over the month, day by day (a withdrawal counts from its date)
function capAvg(id, m, upTo) {
  const mv = capMoves(id), last = upTo || daysIn(m); let sum = 0;
  for (let d = 1; d <= last; d++) { const ds = `${m}-${String(d).padStart(2, "0")}`; sum += mv.filter(x => x.date <= ds).reduce((s, x) => s + x.d, 0); }
  return r2(sum / last);
}
function investorSplit(m, P, upTo) {
  const st = SET(), share = (num(st.invShare) || 50) / 100, capPct = (num(st.invCap) || 3) / 100, comp = companyCapital();
  const inv = S.accounts.filter(a => a.kind === "investor").map(a => ({ a, avg: capAvg(a.id, m, upTo), now: capNow(a.id) }));
  const total = comp + inv.reduce((s, x) => s + Math.max(0, x.avg), 0);
  inv.forEach(x => {
    x.frac = total ? Math.max(0, x.avg) / total : 0;
    x.raw = P > 0 ? r2(P * x.frac * share) : 0;
    x.max = r2(Math.max(0, x.avg) * capPct * (upTo ? upTo / daysIn(m) : 1));
    x.pay = r2(Math.min(x.raw, x.max));
  });
  const paid = r2(inv.reduce((s, x) => s + x.pay, 0));
  return { inv, comp, total: r2(total), paid, company: r2(P - paid), share, capPct };
}
// full month computation used by both the live estimate and the closing
function monthClose(m, upTo) {
  const E = entries().filter(e => !e.mclose || e.mclose !== m);
  const mf = monthFigures(m, E), rows = payroll(m);
  const fixed = (SET().fixed || []).filter(f => num(f.amount) && !f.off);
  const fixT = r2(fixed.reduce((s, f) => s + num(f.amount), 0));
  const sal = r2(rows.reduce((s, r) => s + r.salary, 0)), com = r2(rows.reduce((s, r) => s + r.comm, 0)), adj = r2(rows.reduce((s, r) => s + r.adjT, 0));
  const P = r2(mf.net - sal - com - adj - fixT - mf.exp);
  const iv = investorSplit(m, P, upTo);
  return { m, mf, rows, fixed, fixT, sal, com, adj, varExp: mf.exp, P, iv };
}
async function ensureAcc(name, kind) {
  const ex = S.accounts.find(a => a.name === name && a.kind === kind); if (ex) return { id: ex.id, W: [] };
  const id = api.newId("accounts"), data = { name, kind, phone: "", note: "اتعمل تلقائي", openEGP: 0, openSAR: 0, createdAt: Date.now(), by: S.email };
  S.accounts.push({ id, ...data }); return { id, W: [{ col: "accounts", id, data }] };
}
async function doMonthClose(m, auto) {
  if (!monthEnded(m)) { toast("الشهر لسه مخلصش"); return false; }
  if (!(await api.claim("accMeta", "close_" + m, { status: "closing", by: S.email, at: Date.now() }))) return false;
  try {
    const c = monthClose(m), d = lastDay(m), W = [], note = `تقفيل ${monthName(m)}`;
    const man = (accId, side, amount, txt) => { if (!accId || !r2(amount)) return; W.push({ col: "transfers", id: api.newId("transfers"), data: { kind: "manual", acc: accId, side, amount: r2(Math.abs(amount)), cur: "EGP", date: d, note: `${txt} — ${note}`, mclose: m, auto: !!auto, by: S.email, createdAt: Date.now(), files: [], no: "" } }); };
    const salE = await ensureAcc("رواتب وعمولات الموظفين", "expense"); W.push(...salE.W);
    const fixE = await ensureAcc("مصروفات ثابتة", "expense"); W.push(...fixE.W);
    const staffAcc = async (st, kind, suffix) => {
      if (st.accId && acc(st.accId)) return st.accId;
      const x = await ensureAcc(st.name + suffix, kind); W.push(...x.W); W.push({ col: "staff", id: st.id, data: { accId: x.id }, merge: true }); return x.id;
    };
    for (const r of c.rows) {
      if (r.st.scheme === "owner") continue;
      const a = await staffAcc(r.st, "partner", " (موظف)");
      if (r.salary) { man(a, "credit", r.salary, "راتب"); man(salE.id, "debit", r.salary, "راتب " + r.st.name); }
      if (r.comm) { man(a, r.comm > 0 ? "credit" : "debit", r.comm, `${r.comm < 0 ? "خصم خسارة " : ""}كوميشن ${r.pct}% على ${fmt(r.done)}${r.direct ? ` + ${fmt(r.direct)} ثابت تنفيذ تأشيرات` : ""}`); man(salE.id, r.comm > 0 ? "debit" : "credit", r.comm, "كوميشن " + r.st.name); }
      if (r.adjT) { const t = r.adjs.map(x => x.note).filter(Boolean).join("، "); man(a, r.adjT > 0 ? "credit" : "debit", r.adjT, (r.adjT > 0 ? "مكافأة" : "خصم") + (t ? ` (${t})` : "")); man(salE.id, r.adjT > 0 ? "debit" : "credit", r.adjT, (r.adjT > 0 ? "مكافأة " : "خصم ") + r.st.name); }
    }
    for (const f of c.fixed) { const x = await ensureAcc(f.name, "supplier"); W.push(...x.W); man(x.id, "credit", f.amount, "مستحق " + f.name); man(fixE.id, "debit", f.amount, f.name); }
    for (const x of c.iv.inv) if (x.pay) man(x.a.id, "credit", x.pay, `أرباح (متوسط رأس مال ${fmt(x.avg)})`);
    const own = c.rows.find(r => r.st.scheme === "owner");
    if (own) {
      const a = await staffAcc(own.st, "equity", " (المالك)");
      if (own.salary) { man(a, "credit", own.salary, "راتب المدير"); man(salE.id, "debit", own.salary, "راتب " + own.st.name); }
      if (own.adjT) { man(a, own.adjT > 0 ? "credit" : "debit", own.adjT, own.adjT > 0 ? "مكافأة" : "خصم"); man(salE.id, own.adjT > 0 ? "debit" : "credit", own.adjT, (own.adjT > 0 ? "مكافأة " : "خصم ") + own.st.name); }
      if (c.iv.company) man(a, c.iv.company > 0 ? "credit" : "debit", c.iv.company, c.iv.company > 0 ? "صافي أرباح الشركة" : "خسارة الشركة");
    }
    // every expense account goes back to zero for the new month: what it holds was just deducted from this month's profit
    // (these entries are marked mzero so no report counts them as expenses or as income)
    {
      const expIds = new Set(S.accounts.filter(a => a.kind === "expense").map(a => a.id)), sum = {};
      entries().forEach(e => { if (e.cur === "EGP" && expIds.has(e.acc) && monthOf(e.date) === m && !e.mzero && (!e.mclose || e.mclose === m)) sum[e.acc] = (sum[e.acc] || 0) + e.amt; });
      W.forEach(w => { if (w.col === "transfers" && w.data.kind === "manual" && expIds.has(w.data.acc)) sum[w.data.acc] = (sum[w.data.acc] || 0) + (w.data.side === "debit" ? 1 : -1) * w.data.amount; });
      for (const [id, v] of Object.entries(sum)) { const a = r2(v); if (!a) continue; man(id, a > 0 ? "credit" : "debit", a, "تصفير — اتخصم من أرباح الشهر"); W[W.length - 1].data.mzero = true; }
    }
    const n0 = await api.nextNo("tr"); let k = 0;
    W.forEach(w => { if (w.col === "transfers") { w.data.no = k ? `${n0}/${k}` : n0; k++; } });
    const report = clean({ ...liveReport(c), m, at: Date.now(), by: S.email, auto: !!auto, status: "done" });
    W.push({ col: "accMeta", id: "close_" + m, data: report });
    await api.commit(W);
    toast(`✅ اتقفل ${monthName(m)} واتوزعت الأرباح`); return true;
  } catch (e) { await api.commit([{ col: "accMeta", id: "close_" + m, del: true }]).catch(() => { }); toast("فشل التقفيل: " + e.message); return false; }
}
function pendingMonths() { const L = [], cur = monthOf(today()); let m = SET().closeFrom || "2026-12"; while (m < cur) { if (!S.meta?.["close_" + m]) L.push(m); m = nextMonth(m); } return L; }
// runs when the app opens: closes every month that ended and wasn't closed yet
async function autoClose() { if (S.role !== "full" || !S.staff?.length) return; for (const m of pendingMonths()) await doMonthClose(m, true); }

/* ---------- investors page ---------- */
function viewInvestors() {
  const st = SET(), m = monthOf(today()), day = +today().slice(8), B = balances();
  const c = monthClose(m, day), inv = c.iv.inv, capT = inv.reduce((s, x) => s + x.now, 0);
  const caps = S.transfers.filter(t => t.capital).sort(byNew);
  $("#view").innerHTML = `<div class="row"><h1>المستثمرين</h1><span class="sp"></span><button class="btn g" id="cm">حركة رأس مال (إيداع / سحب)</button><button class="btn o" id="ni">+ مستثمر</button></div>
  <div class="card"><h2>إعدادات التوزيع</h2><div class="grid g4">
   <div><label>رأس مال الشركة (من غير المستثمرين)</label><input id="cc" inputmode="decimal" value="${st.companyCapital || ""}" placeholder="فاضي = الخزن والبنوك والعهد (${fmt(companyCapital())})"></div>
   <div><label>نصيب المستثمر من ربح حصته %</label><input id="is" inputmode="decimal" value="${st.invShare ?? 50}"></div>
   <div><label>الحد الأقصى شهرياً من رأس ماله %</label><input id="ic" inputmode="decimal" value="${st.invCap ?? 3}"></div>
   <div style="align-self:end"><button class="btn" id="ss">حفظ</button></div></div>
   <p class="mut" style="font-size:12px">حصة المستثمر = متوسط رأس ماله اليومي في الشهر ÷ (رأس مال الشركة + رأس مال كل المستثمرين). ربح حصته = صافي ربح الشهر (بعد الرواتب والكوميشن والمصروفات) × الحصة. بياخد ${st.invShare ?? 50}% منه بحد أقصى ${st.invCap ?? 3}% من رأس ماله في الشهر، والباقي للشركة.</p></div>
  <div class="grid g4">
   <div class="stat"><span>رأس مال الشركة</span><b>${N(c.iv.comp)} ج</b></div>
   <div class="stat"><span>رأس مال المستثمرين دلوقتي</span><b>${N(capT)} ج</b></div>
   <div class="stat"><span>إجمالي رأس المال</span><b>${N(c.iv.comp + capT)} ج</b></div>
   <div class="stat"><span>صافي ربح ${monthName(m)} لحد النهارده</span><b class="${c.P < 0 ? "neg" : "pos"}">${N(c.P)} ج</b></div></div><br>
  <div class="card tw"><h2>تقدير أرباح ${monthName(m)} لحد النهارده</h2>${inv.length ? `<table><tr><th>المستثمر</th><th>رأس ماله دلوقتي</th><th>متوسط الشهر</th><th>حصته</th><th>ربح حصته × ${Math.round(c.iv.share * 100)}%</th><th>الحد الأقصى</th><th>المستحق</th><th>رصيد حسابه</th></tr>
   ${inv.map(x => `<tr class="cl" data-a="${x.a.id}"><td><b>${esc(x.a.name)}</b></td><td>${N(x.now)}</td><td>${N(x.avg)}</td><td>${(x.frac * 100).toFixed(1)}%</td><td>${N(x.raw)}</td><td>${N(x.max)}</td><td><b class="pos">${N(x.pay)}</b></td><td>${balTxt(B[x.a.id]?.EGP || 0, "investor")}</td></tr>`).join("")}
   <tr><th colspan="6">نصيب الشركة من الربح</th><th colspan="2">${N(c.iv.company)}</th></tr></table>` : `<p class="mut">لسه مفيش مستثمرين — دوس "+ مستثمر" وبعدين "حركة رأس مال"</p>`}</div>
  <div class="card"><h2>حركات رأس المال</h2>${caps.length ? `<table><tr><th>التاريخ</th><th>المستثمر</th><th>الحركة</th><th>المبلغ</th><th>بيان</th></tr>${caps.map(t => { const id = t.kind === "manual" ? t.acc : acc(t.from)?.kind === "investor" ? t.from : t.to, dep = t.kind === "manual" ? t.side === "credit" : t.from === id; return `<tr><td class="n">${dtm(t.date, t.createdAt)}</td><td>${esc(accName(id))}</td><td><span class="tag ${dep ? "closed" : "late"}">${dep ? "إيداع" : "سحب"}</span></td><td>${N(t.amount)}</td><td>${esc(t.note || "")}</td></tr>`; }).join("")}</table>` : `<p class="mut">لا يوجد</p>`}</div>`;
  bindRows();
  $("#ss").onclick = () => saveSettings({ companyCapital: num($("#cc").value), invShare: num($("#is").value) || 50, invCap: num($("#ic").value) || 3 }).then(() => { toast("اتحفظ"); viewInvestors(); });
  $("#ni").onclick = () => accountModal({ kind: "investor" });
  $("#cm").onclick = () => capitalModal();
}
function capitalModal() {
  modal(`<h2>حركة رأس مال مستثمر</h2><form id="cf" autocomplete="off"><div class="grid g2">
   <div style="grid-column:1/-1"><label>المستثمر</label>${pickerHTML("inv", "", "investor", "اسم المستثمر…")}</div>
   <div><label>النوع</label><select name="side"><option value="dep">إيداع (زيادة رأس مال)</option><option value="wd">سحب جزء من رأس المال</option></select></div>
   <div><label>المبلغ (جنيه)</label><input name="amount" inputmode="decimal"></div>
   <div><label>التاريخ (الحسبة اليومية بتبدأ منه)</label><input type="date" name="date" value="${today()}"></div>
   <div><label>الفلوس دخلت / خرجت من</label>${pickerHTML("box", "", "cash,bank", "الخزنة / البنك — سيبه فاضي لو رصيد قديم")}</div>
   <div style="grid-column:1/-1"><label>بيان</label><input name="note"></div></div><br>
   <div class="row"><button type="button" class="btn" id="csv">حفظ</button><button type="button" class="btn g" id="ccx">إلغاء</button></div></form>`, (mm, close) => {
    const f = $("#cf", mm), q = n => f.querySelector(`[name=${n}]`); bindPickers(f); $("#ccx", mm).onclick = close;
    $("#csv", mm).onclick = async () => {
      const inv = pid(q("inv")), amt = num(q("amount").value), box = pid(q("box")), dep = q("side").value === "dep";
      if (!inv || acc(inv)?.kind !== "investor") return toast("اختار مستثمر من القايمة (نوع حسابه مستثمر)");
      if (!amt) return toast("اكتب المبلغ");
      if (q("box").value.trim() && !box) return toast("اختار الخزنة من القايمة");
      const id = api.newId("transfers"), base = { capital: true, amount: amt, cur: "EGP", date: q("date").value || today(), note: q("note").value.trim() || (dep ? "إيداع رأس مال" : "سحب من رأس المال"), files: [], createdAt: Date.now(), by: S.email };
      const d = box ? { ...base, from: dep ? inv : box, to: dep ? box : inv, toCur: "", toAmount: 0 } : { ...base, kind: "manual", acc: inv, side: dep ? "credit" : "debit" };
      try { d.no = await api.nextNo("tr"); await api.commit([{ col: "transfers", id, data: d }]); toast("اتسجلت حركة رأس المال"); close(); }
      catch (e) { toast(e.message); }
    };
  });
}

/* ---------- expenses page ---------- */
let exM = null;
function viewExpenses() {
  exM = exM || monthOf(today());
  const fixed = SET().fixed || [], E = entries(), rate = sarRate();
  const expAcc = new Set(S.accounts.filter(a => a.kind === "expense").map(a => a.id));
  const vars = E.filter(e => expAcc.has(e.acc) && monthOf(e.date) === exM && e.kind !== "cost" && !e.mclose);
  const vT = r2(vars.reduce((s, e) => s + (e.cur === "SAR" ? e.amt * rate : e.amt), 0)), fT = r2(fixed.filter(f => !f.off).reduce((s, f) => s + num(f.amount), 0));
  $("#view").innerHTML = `<div class="row"><h1>المصروفات</h1><span class="sp"></span><input type="month" id="em" value="${exM}" style="width:auto"><button class="btn o" id="ne">+ إضافة مصروف</button></div>
  <div class="grid g4"><div class="stat"><span>مصروفات ثابتة شهرياً</span><b>${N(fT)} ج</b><small class="mut">بتتسجل لوحدها في تقفيل الشهر</small></div><div class="stat"><span>نثريات ${monthName(exM)}</span><b class="neg">${N(vT)} ج</b></div><div class="stat"><span>الإجمالي</span><b>${N(fT + vT)} ج</b></div></div><br>
  <div class="grid g2"><div class="card"><h2>المصروفات الثابتة</h2>${fixed.length ? `<table><tr><th>البند</th><th>المبلغ</th><th></th></tr>${fixed.map((f, i) => `<tr><td>${esc(f.name)}${f.off ? ' <small class="mut">(موقوف)</small>' : ""}</td><td>${N(f.amount)}</td><td><button class="btn g sm" data-fe="${i}">تعديل</button> <button class="btn red sm" data-fd="${i}">حذف</button></td></tr>`).join("")}</table>` : `<p class="mut">ضيف الإيجار والفواتير الثابتة من "إضافة مصروف" ← ثابت شهرياً</p>`}
   <p class="mut" style="font-size:12px">آخر الشهر كل بند بيتسجل مصروف، وبيتحط في حساب باسم البند "له". لما تدفعه اعمل تحويل من الخزنة لحساب البند.</p></div>
  <div class="card"><h2>النثريات — ${monthName(exM)}</h2>${vars.length ? `<table><tr><th>التاريخ</th><th>البند</th><th>البيان</th><th>المبلغ</th></tr>${vars.sort((a, b) => (b.date || "").localeCompare(a.date || "")).map(e => `<tr><td class="n">${esc(e.date)}</td><td>${esc(accName(e.acc))}</td><td>${esc(e.text)}</td><td>${N(e.amt)}</td></tr>`).join("")}</table>` : `<p class="mut">لا يوجد</p>`}</div></div>`;
  $("#em").onchange = e => { exM = e.target.value || monthOf(today()); viewExpenses(); };
  $("#ne").onclick = () => expenseModal();
  $$("[data-fe]").forEach(b => b.onclick = () => expenseModal({ fixedIdx: +b.dataset.fe }));
  $$("[data-fd]").forEach(b => b.onclick = () => { if (!confirm("حذف البند الثابت؟")) return; const L = [...fixed]; L.splice(+b.dataset.fd, 1); saveSettings({ fixed: L }).then(viewExpenses); });
}
function expenseModal(o = {}) {
  const fixed = SET().fixed || [], fx = o.fixedIdx !== undefined ? fixed[o.fixedIdx] : null;
  modal(`<h2>${fx ? "تعديل مصروف ثابت" : "إضافة مصروف"}</h2><form id="xf2" autocomplete="off"><div class="grid g2">
   <div><label>النوع</label><select name="type"><option value="var">نثري (اتدفع دلوقتي — إعلانات، صيانة…)</option><option value="fixed">ثابت شهرياً (إيجار، فواتير…)</option></select></div>
   <div><label>البند</label><input name="name" list="exl" value="${esc(fx?.name || "")}" placeholder="مثلاً: إعلانات فيسبوك / إيجار المكتب"><datalist id="exl">${S.accounts.filter(a => a.kind === "expense").map(a => `<option value="${esc(a.name)}">`).join("")}</datalist></div>
   <div><label>المبلغ (جنيه)</label><input name="amount" inputmode="decimal" value="${fx?.amount || ""}"></div>
   <div class="vonly"><label>اتدفع من</label>${pickerHTML("from", "", "cash,bank,custody", "الخزنة / البنك / عهدة…")}</div>
   <div class="vonly"><label>التاريخ</label><input type="date" name="date" value="${today()}"></div>
   <div class="vonly"><label>بيان</label><input name="note"></div>
   <div class="fonly"><label class="chk"><input type="checkbox" name="off" ${fx?.off ? "checked" : ""}> موقوف</label></div>
   <div class="vonly" style="grid-column:1/-1"><label>صورة الفاتورة</label><input type="file" name="img" accept="image/*,application/pdf" multiple></div></div><br>
   <div class="row"><button type="button" class="btn" id="xs2">حفظ</button><button type="button" class="btn g" id="xc2">إلغاء</button></div></form>`, (m, close) => {
    const f = $("#xf2", m), q = n => f.querySelector(`[name=${n}]`); bindPickers(f); $("#xc2", m).onclick = close;
    if (fx) { q("type").value = "fixed"; q("type").disabled = true; }
    const tg = () => { const v = q("type").value === "var"; $$(".vonly", m).forEach(x => x.style.display = v ? "" : "none"); $$(".fonly", m).forEach(x => x.style.display = v ? "none" : ""); }; q("type").onchange = tg; tg();
    $("#xs2", m).onclick = async () => {
      const name = q("name").value.trim(), amount = num(q("amount").value);
      if (!name || !amount) return toast("اكتب البند والمبلغ");
      if (q("type").value === "fixed") {
        const L = [...fixed], item = { name, amount, off: q("off").checked };
        if (fx) L[o.fixedIdx] = item; else L.push(item);
        await saveSettings({ fixed: L }); toast("اتحفظ البند الثابت"); close(); viewExpenses(); return;
      }
      try { await createPending(f); } catch (e) { return toast(e.message); }
      const from = pid(q("from")); if (!from) return toast("اختار اتدفع منين");
      const ex = await ensureAcc(name, "expense"), id = api.newId("transfers"), W = [...ex.W];
      const d = { from, to: ex.id, amount, cur: "EGP", toCur: "", toAmount: 0, date: q("date").value || today(), note: q("note").value.trim() || name, expense: "var", files: [], createdAt: Date.now(), by: S.email };
      for (const fl of q("img").files) { const fid = api.newId("accFiles"); W.push({ col: "accFiles", id: fid, data: { data: await compress(fl), name: fl.name, trId: id, ts: Date.now() } }); d.files.push({ id: fid, name: fl.name }); }
      try { d.no = await api.nextNo("tr"); W.push({ col: "transfers", id, data: d }); await api.commit(W); toast(`اتسجل مصروف ${fmt(amount)} — ${name}`); close(); route(true); }
      catch (e) { toast(e.message); }
    };
  });
}

/* ---------- month closings page ---------- */
function liveReport(c) { return { ops: c.mf.n, sale: c.mf.sale, cost: c.mf.cost, opsNet: c.mf.net, sal: c.sal, com: c.com, adj: c.adj || 0, fixT: c.fixT, varExp: c.varExp, P: c.P, fixed: c.fixed, rows: c.rows.map(r => ({ name: r.st.name, scheme: r.st.scheme, done: r.done, pct: r.pct, comm: r.comm, adjT: r.adjT || 0, salary: r.salary, total: r.total })), inv: c.iv.inv.map(x => ({ name: x.a.name, avg: x.avg, frac: x.frac, raw: x.raw, max: x.max, pay: x.pay })), comp: c.iv.comp, invPaid: c.iv.paid, company: c.iv.company }; }
function viewCloses() {
  const cur = monthOf(today()), live = monthClose(cur, +today().slice(8)), pend = pendingMonths();
  const done = Object.values(S.meta || {}).filter(x => x.id?.startsWith("close_") && x.status === "done").sort((a, b) => b.m.localeCompare(a.m));
  $("#view").innerHTML = `<h1>تقفيل الشهور</h1>
  <div class="card"><p>كل شهر بيتقفل لوحده بعد 12 بالليل آخر يوم فيه، أول ما أي حد يفتح النظام. الأرقام بتتحسب لحد آخر يوم في الشهر بالظبط:</p>
  <ul class="mut"><li>رواتب الموظفين + الكوميشن بتنزل في حساب كل موظف "له"، وبتتسجل مصروف.</li><li>المصروفات الثابتة بتتسجل، وكل بند بيتحط في حسابه "له" لحد ما تدفعه.</li><li>أرباح المستثمرين بتنزل في حساباتهم "له".</li><li>راتب المدير + صافي أرباح الشركة بينزلوا في حساب المالك.</li><li>الشهر الجديد بيبدأ من الصفر.</li></ul>
  <p class="row" style="gap:8px">التقفيل التلقائي شغال من شهر: <b>${monthName(SET().closeFrom || "2026-12")}</b>${S.email === OWNER ? ` <input type="month" id="cfm" value="${SET().closeFrom || "2026-12"}" style="width:auto"><button class="btn g sm" id="cfs">حفظ</button>` : ""}<small class="mut">الشهور اللي قبله مش بتتقفل في السيستم (اتحاسبت برا).</small></p>
  ${pend.length ? `<p class="warn">شهور خلصت ولسه متقفلتش: ${pend.map(monthName).join("، ")} <button class="btn sm" id="cnow">قفلها دلوقتي</button></p>` : ""}</div>
  <div class="card"><h2>${monthName(cur)} — تقدير لحد النهارده</h2>${closeTable(liveReport(live))}</div>
  ${done.map(r => `<div class="card"><div class="row"><h2 style="margin:0">${monthName(r.m)} ✓</h2><span class="mut">اتقفل ${new Date(r.at).toLocaleString("ar-EG")}${r.auto ? " (تلقائي)" : ""}</span><span class="sp"></span><button class="btn g sm" data-pr="${r.m}">طباعة التقرير</button></div><br>${closeTable(r)}</div>`).join("")}`;
  if ($("#cfs")) $("#cfs").onclick = () => { const v = $("#cfm").value; if (!v) return; if (!confirm(`التقفيل التلقائي هيبدأ من ${monthName(v)}؟`)) return; saveSettings({ closeFrom: v }).then(() => { toast("اتحفظ"); viewCloses(); }).catch(e => toast(e.message)); };
  if ($("#cnow")) $("#cnow").onclick = async e => { e.target.disabled = true; for (const x of pend) await doMonthClose(x, false); };
  $$("[data-pr]").forEach(b => b.onclick = () => { const r = S.meta["close_" + b.dataset.pr]; doPrint(receiptShell("تقرير تقفيل " + monthName(r.m), r.m, lastDay(r.m), closeTable(r))); });
}
function closeTable(r) {
  const own = (r.rows || []).find(x => x.scheme === "owner");
  return `<div class="grid g2"><table>
   <tr><td>عمليات مقفولة</td><td>${r.ops}</td></tr><tr><td>البيع</td><td>${N(r.sale)}</td></tr><tr><td>صافي ربح العمليات</td><td>${N(r.opsNet, "pos")}</td></tr>
   <tr><td>− الرواتب (شامل المدير)</td><td>${N(r.sal, "neg")}</td></tr><tr><td>− الكوميشن</td><td>${N(r.com, "neg")}</td></tr>${r.adj ? `<tr><td>${r.adj > 0 ? "− مكافآت" : "+ خصومات"} الموظفين</td><td>${N(-r.adj, r.adj > 0 ? "neg" : "pos")}</td></tr>` : ""}<tr><td>− المصروفات الثابتة</td><td>${N(r.fixT, "neg")}</td></tr><tr><td>− النثريات</td><td>${N(r.varExp, "neg")}</td></tr>
   <tr style="font-weight:800"><td>صافي ربح الشهر</td><td class="${r.P < 0 ? "neg" : "pos"}">${N(r.P)}</td></tr>
   <tr><td>− أرباح المستثمرين</td><td>${N(r.invPaid, "neg")}</td></tr><tr style="font-weight:800"><td>نصيب الشركة</td><td>${N(r.company)}</td></tr>
   ${own ? `<tr><td>مستحق ${esc(own.name)} (راتب + نصيب الشركة)</td><td><b>${N(own.salary + r.company)}</b></td></tr>` : ""}</table>
  <div><table><tr><th>الموظف</th><th>ربحه</th><th>النسبة</th><th>كوميشن</th><th>مكافأة/خصم</th><th>راتب</th><th>المستحق</th></tr>${(r.rows || []).filter(x => x.scheme !== "owner").map(x => `<tr><td>${esc(x.name)}</td><td>${N(x.done)}</td><td>${x.pct}%</td><td>${N(x.comm)}</td><td>${x.adjT ? N(x.adjT, x.adjT < 0 ? "neg" : "pos") : ""}</td><td>${N(x.salary)}</td><td><b>${N(x.total)}</b></td></tr>`).join("")}</table>
  ${(r.inv || []).length ? `<br><table><tr><th>المستثمر</th><th>متوسط رأس ماله</th><th>حصته</th><th>الحسبة</th><th>الحد</th><th>المستحق</th></tr>${r.inv.map(x => `<tr><td>${esc(x.name)}</td><td>${N(x.avg)}</td><td>${(x.frac * 100).toFixed(1)}%</td><td>${N(x.raw)}</td><td>${N(x.max)}</td><td><b>${N(x.pay)}</b></td></tr>`).join("")}</table>` : ""}
  ${(r.fixed || []).length ? `<br><table><tr><th>مصروف ثابت</th><th>المبلغ</th></tr>${r.fixed.map(f => `<tr><td>${esc(f.name)}</td><td>${N(f.amount)}</td></tr>`).join("")}</table>` : ""}</div></div>`;
}

boot();
if (DEMO) window.__t = { applyAI, get doMonthClose() { return doMonthClose; }, get monthClose() { return monthClose; }, S, get api() { return api; } };

/* ====================================================================================
   سجل التعديلات (audit log): every save/delete through api.commit also writes who/when/before/after
   ==================================================================================== */
const AUD = { accounts: "حساب", ops: "عملية", transfers: "تحويل / قيد", staff: "موظف", accUsers: "صلاحية دخول", closings: "تقفيل خزنة", accMeta: "الإعدادات" };
const ACT = { create: "إضافة", update: "تعديل", delete: "حذف", bulk: "حفظ مجمّع" };
function audCache(col, id) {
  if (col === "accMeta") return S.meta?.[id] || null;
  return ((col === "accUsers" ? S.users : S[col]) || []).find(x => x.id === id) || null;
}
function audLabel(col, d, id) {
  if (!d) return id;
  try {
    if (col === "accounts" || col === "staff") return d.name || id;
    if (col === "ops") return [d.no, TYPES[d.type], d.custName || (d.customer ? accName(d.customer) : ""), d.details?.pax].filter(Boolean).join(" · ");
    if (col === "transfers") return [d.no, d.kind === "manual" ? `${accName(d.acc)} ${d.side === "debit" ? "عليه" : "له"}` : `${accName(d.from)} ← ${accName(d.to)}`, `${fmt(d.amount)} ${CUR[d.cur] || ""}`].filter(Boolean).join(" · ");
    if (col === "accUsers") return `${id} (${d.role || ""})`;
    if (col === "closings") return "تقفيل يوم " + id;
  } catch (e) { }
  return id;
}
function wrapAudit(A) {
  const raw = A.commit; A.commitRaw = raw;
  A.commit = async (list, opt = {}) => {
    let L = [];
    try {
      const at = Date.now(), lg = list.filter(o => AUD[o.col] && (o.col !== "accMeta" || o.id === "settings"));
      if (lg.length > 40 || opt.label) {
        if (lg.length || opt.label) {
          const cnt = {}; lg.forEach(o => { const k = `${AUD[o.col]} — ${o.del ? "حذف" : "حفظ"}`; cnt[k] = (cnt[k] || 0) + 1; });
          L.push({ col: "accLog", id: A.newId("accLog"), data: { at, by: S.email, act: "bulk", col: "", docId: "", label: opt.label || "حفظ مجمّع", n: lg.length, counts: cnt } });
        }
      } else lg.forEach(o => {
        const b0 = audCache(o.col, o.id); let before = b0 ? (({ id, ...r }) => clean(r))(b0) : null;
        const after = o.del ? null : o.merge && before ? { ...before, ...clean(o.data) } : clean(o.data);
        let act = o.del ? "delete" : before ? "update" : "create";
        if (act === "update" && JSON.stringify(before) === JSON.stringify(after)) {
          // the app sometimes adds a new record to its cache just before saving it
          if (Date.now() - (after.createdAt || 0) < 120000) { act = "create"; before = null; } else return;
        }
        if (o.del && !before) return;
        let doc = { at, by: S.email, act, col: o.col, docId: o.id, label: audLabel(o.col, after || before, o.id), before, after };
        if (JSON.stringify(doc).length > 300000) doc = { ...doc, before: null, after: null, big: true };
        L.push({ col: "accLog", id: A.newId("accLog"), data: doc });
      });
    } catch (e) { L = []; }
    await raw(list.concat(L));
  };
}
const FLD = { name: "الاسم", phone: "الموبايل", kind: "النوع", amount: "المبلغ", cur: "العملة", toAmount: "المبلغ الواصل", toCur: "عملة الواصل", date: "التاريخ", note: "ملاحظة", sales: "البيع", costs: "التكلفة", pays: "التحويلات", comms: "العمولات", status: "الحالة", customer: "العميل", staffId: "الموظف", splits: "تقسيم الربح", from: "من", to: "إلى", acc: "الحساب", side: "عليه/له", details: "التفاصيل", salary: "الراتب", email: "الإيميل", adj: "مكافآت / خصومات", sarRate: "سعر الريال", fixed: "المصروفات الثابتة", openEGP: "رصيد افتتاحي ج", openSAR: "رصيد افتتاحي ر", role: "الصلاحية", type: "نوع العملية", settles: "سداد عمليات", saleRate: "سعر بيع الريال", buyRate: "سعر شراء الريال", closedDate: "تاريخ القفل", files: "المرفقات", scheme: "نظام العمولة", flatRate: "النسبة الثابتة", off: "موقوف", accId: "حساب العمولة", custodyIds: "العهد", no: "رقم القيد" };
const AUD_SKIP = new Set(["updatedAt", "updatedBy", "shares", "staffIds", "staffEmails", "custName", "staffName", "commIds", "calc", "createdAt", "createdBy", "by", "at"]);
function audVal(k, v) {
  if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) return "—";
  if (["customer", "from", "to", "acc", "accId"].includes(k)) return esc(accName(v));
  if (k === "staffId") return esc(staffBy(v)?.name || v);
  if (k === "status") return v === "closed" ? "مقفولة" : "مفتوحة";
  if (k === "side") return v === "debit" ? "عليه" : "له";
  if (k === "kind") return esc(KINDS[v] || v);
  if (k === "type") return esc(TYPES[v] || v);
  const one = x => typeof x === "object" && x ? Object.entries(x).filter(([, y]) => y !== "" && y != null && !(Array.isArray(y) && !y.length)).map(([kk, y]) => ["acc", "from", "to", "opId"].includes(kk) ? (kk === "opId" ? (S.ops.find(o => o.id === y)?.no || y) : accName(y)) : kk === "sid" ? (staffBy(y)?.name || y) : typeof y === "object" ? JSON.stringify(y) : y).join(" · ") : String(x);
  if (Array.isArray(v)) return v.map(x => esc(one(x))).join("<br>");
  if (typeof v === "object") return esc(one(v));
  return esc(String(v));
}
let LOGS = null, logF = { u: "", c: "", a: "", q: "" };
async function viewLog(more) {
  if (!LOGS || more === true) {
    $("#view").innerHTML = `<h1>سجل التعديلات</h1><p class="mut">جاري التحميل…</p>`;
    try { LOGS = await api.recent("accLog", "at", (more === true && LOGS ? LOGS.length : 0) + 300); } catch (e) { $("#view").innerHTML = `<h1>سجل التعديلات</h1><p class="warn">تعذر التحميل: ${esc(e.message)}</p>`; return; }
  }
  const users = [...new Set(LOGS.map(l => l.by))];
  $("#view").innerHTML = `<div class="row"><h1>سجل التعديلات</h1><span class="sp"></span><button class="btn g" id="lr">🔄 تحديث</button></div>
  <div class="card"><p class="mut" style="margin-top:0">كل إضافة أو تعديل أو حذف بيتسجل هنا: مين عمله، إمتى، وكان إيه قبل وبقى إيه بعد. محدش يقدر يمسح السجل ده.${S.email === OWNER ? " تقدر ترجّع أي حاجة اتحذفت أو اتعدلت غلط." : ""}</p>
  <div class="row"><input id="lq" style="flex:1;min-width:180px" placeholder="بحث: اسم، رقم قيد…" value="${esc(logF.q)}">
   <select id="lu" style="width:auto"><option value="">كل المستخدمين</option>${users.map(u => `<option value="${esc(u)}">${esc(staffNameOf(u))}</option>`).join("")}</select>
   <select id="lc" style="width:auto"><option value="">كل الأنواع</option>${Object.entries(AUD).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
   <select id="la" style="width:auto"><option value="">كل الحركات</option>${Object.entries(ACT).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></div></div>
  <div class="card" id="lres"></div>`;
  $("#lu").value = logF.u; $("#lc").value = logF.c; $("#la").value = logF.a;
  const run = () => {
    logF = { q: $("#lq").value.trim(), u: $("#lu").value, c: $("#lc").value, a: $("#la").value };
    const q = normAr(logF.q);
    const L = LOGS.filter(l => (!logF.u || l.by === logF.u) && (!logF.c || l.col === logF.c) && (!logF.a || l.act === logF.a) && (!q || normAr(l.label + " " + l.docId).includes(q)));
    $("#lres").innerHTML = L.length ? `<div class="tw"><table><tr><th>الوقت</th><th>المستخدم</th><th>الحركة</th><th>النوع</th><th>البيان</th><th></th></tr>${L.map((l, i) => `<tr class="cl" data-l="${LOGS.indexOf(l)}"><td class="n">${new Date(l.at).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" })}</td><td>${esc(staffNameOf(l.by))}</td><td><span class="tag ${l.act === "delete" ? "late" : l.act === "create" ? "closed" : "open"}">${ACT[l.act] || l.act}</span></td><td>${AUD[l.col] || ""}</td><td>${esc(l.label || "")}${l.n ? ` <small class="mut">(${l.n})</small>` : ""}</td><td><button class="btn g sm">تفاصيل</button></td></tr>`).join("")}</table></div>
    ${LOGS.length >= 300 ? `<br><button class="btn g" id="lm">عرض أقدم</button>` : ""}` : `<p class="mut">مفيش حركات بالفلتر ده</p>`;
    $$("#lres [data-l]").forEach(r => r.onclick = () => logModal(LOGS[+r.dataset.l]));
    if ($("#lm")) $("#lm").onclick = () => viewLog(true);
  };
  $("#lq").oninput = run; ["lu", "lc", "la"].forEach(x => $("#" + x).onchange = run); $("#lr").onclick = () => { LOGS = null; viewLog(); }; run();
}
const staffNameOf = email => (S.staff || []).find(x => (x.email || "").toLowerCase() === (email || "").toLowerCase())?.name || (email === OWNER ? "عبدالرحمن (المالك)" : (email || "").split("@")[0]);
function logModal(l) {
  let body = "";
  if (l.act === "bulk") body = `<table>${Object.entries(l.counts || {}).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join("")}</table>`;
  else if (l.big) body = `<p class="mut">البيانات كبيرة ومتسجلش تفاصيلها.</p>`;
  else {
    const b = l.before || {}, a = l.after || {};
    const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(k => !AUD_SKIP.has(k) && JSON.stringify(b[k] ?? null) !== JSON.stringify(a[k] ?? null));
    const show = l.act === "update" ? keys : [...new Set([...Object.keys(l.before || l.after || {})])].filter(k => !AUD_SKIP.has(k) && (l.before || l.after)[k] !== "" && (l.before || l.after)[k] != null);
    body = show.length ? `<div class="tw"><table><tr><th>الحقل</th>${l.act !== "create" ? "<th>قبل</th>" : ""}${l.act !== "delete" ? "<th>بعد</th>" : ""}</tr>${show.map(k => `<tr><td><b>${FLD[k] || esc(k)}</b></td>${l.act !== "create" ? `<td>${audVal(k, b[k])}</td>` : ""}${l.act !== "delete" ? `<td>${audVal(k, a[k])}</td>` : ""}</tr>`).join("")}</table></div>` : `<p class="mut">مفيش فرق ظاهر (اتغيرت حسابات داخلية بس).</p>`;
  }
  const canUndo = S.email === OWNER && !l.big && l.act !== "bulk" && l.before && (l.act === "delete" || l.act === "update");
  modal(`<h2>${ACT[l.act] || ""} ${AUD[l.col] || ""}</h2><p class="mut">${esc(l.label || "")}<br>${esc(staffNameOf(l.by))} — ${new Date(l.at).toLocaleString("ar-EG")}</p>${body}<br>
  <div class="row">${canUndo ? `<button class="btn red" id="undo">${l.act === "delete" ? "↩️ رجّع المحذوف" : "↩️ رجّع للنسخة اللي قبل التعديل"}</button>` : ""}<button class="btn g" id="cx">قفل</button></div>`, (m, close) => {
    $("#cx", m).onclick = close;
    if ($("#undo", m)) $("#undo", m).onclick = async () => {
      if (l.act === "delete" && audCache(l.col, l.docId)) return toast("الحاجة دي موجودة دلوقتي بالفعل");
      if (!confirm(l.act === "delete" ? "ترجّع الحاجة المحذوفة زي ما كانت؟" : "ترجّعها للشكل اللي كانت عليه قبل التعديل ده؟ (أي تعديل اتعمل بعده عليها هيتلغي)")) return;
      try { await api.commit([{ col: l.col, id: l.docId, data: l.before }]); toast("✅ اترجعت"); close(); LOGS = null; }
      catch (e) { toast(e.message); }
    };
  });
}

/* ====================================================================================
   النسخ الاحتياطية: a full copy every night (GitHub job) + one when the app opens, kept 30 days
   ==================================================================================== */
let SUMM = null;
const sumMod = async () => SUMM = SUMM || await import("./summary.mjs?v=8");
function backupData() { return { accounts: S.accounts, ops: S.ops, transfers: S.transfers, staff: S.staff || [], accMeta: Object.values(S.meta || {}), closings: S.closings || [] }; }
function downloadText(name, text, type = "application/json") {
  const u = URL.createObjectURL(new Blob([text], { type })), a = document.createElement("a");
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(u); a.remove(); }, 3000);
}
async function saveBackup(src = "manual") {
  const M = await sumMod(), data = backupData(), json = JSON.stringify({ v: 1, at: Date.now(), by: S.email, data });
  const parts = M.splitChunks(json), hm = new Date().toTimeString().slice(0, 5).replace(":", "");
  const id = src === "auto" ? today() : `${today()}_${hm}_${src}`;
  for (let i = 0; i < parts.length; i++) await api.commitRaw([{ col: "accBackups", id: `${id}__${i}`, data: { part: i, data: parts[i] } }]);
  await api.commitRaw([{ col: "accBackups", id, data: { meta: true, at: Date.now(), by: S.email, src, parts: parts.length, size: json.length, counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])) } }]);
  return id;
}
async function loadBackup(meta) {
  let s = ""; for (let i = 0; i < (meta.parts || 1); i++) { const p = await api.get("accBackups", `${meta.id}__${i}`); if (!p) throw new Error("جزء ناقص من النسخة"); s += p.data; }
  return s;
}
// once a day when the app opens (if the nightly job didn't run yet today) + optional download on this computer
async function autoBackup() {
  if (S.role !== "full" || !S.accounts.length) return;
  try { if (!(await api.get("accBackups", today()))) await saveBackup("auto"); } catch (e) { }
  try {
    if (localStorage.getItem("autoBk") === "1" && localStorage.getItem("autoBkLast") !== today()) {
      downloadText(`naseem-hesabat-${today()}.json`, JSON.stringify({ v: 1, at: Date.now(), by: S.email, data: backupData() }));
      localStorage.setItem("autoBkLast", today());
    }
  } catch (e) { }
}
async function restoreFrom(obj, label) {
  const d = obj?.data; if (!d || !Array.isArray(d.accounts) || !Array.isArray(d.ops)) throw new Error("الملف ده مش نسخة احتياطية من النظام");
  await saveBackup("before-restore");
  const cur = backupData(), W = [];
  for (const c of Object.keys(cur)) {
    const keep = new Set((d[c] || []).map(x => x.id));
    cur[c].forEach(x => { if (c === "accMeta" && x.id === "counters") return; if (!keep.has(x.id)) W.push({ col: c, id: x.id, del: true }); });
    (d[c] || []).forEach(x => { if (c === "accMeta" && x.id === "counters") return; const { id, ...rest } = x; W.push({ col: c, id, data: rest }); });
  }
  await api.commit(W, { label: "استرجاع نسخة احتياطية: " + label });
}
async function viewBackups() {
  $("#view").innerHTML = `<h1>النسخ الاحتياطية</h1><p class="mut">جاري التحميل…</p>`;
  let L = [];
  try { L = (await api.query("accBackups", "meta", true)).sort((a, b) => b.at - a.at); } catch (e) { $("#view").innerHTML += `<p class="warn">${esc(e.message)}</p>`; return; }
  const own = S.email === OWNER; let auto = false; try { auto = localStorage.getItem("autoBk") === "1"; } catch (e) { }
  const src = x => x.src === "auto" ? (x.by === "nightly" ? "تلقائي بالليل" : "تلقائي عند الفتح") : x.src === "before-restore" ? "قبل استرجاع" : "يدوي";
  $("#view").innerHTML = `<div class="row"><h1>النسخ الاحتياطية</h1><span class="sp"></span><button class="btn" id="bn">📦 خد نسخة دلوقتي</button><button class="btn g" id="bd">⬇️ تحميل نسخة على الجهاز</button></div>
  <div class="card"><p style="margin-top:0">كل يوم الساعة 10:40 بالليل بيتعمل نسخة كاملة من كل الحسابات والعمليات والتحويلات والموظفين والإعدادات، وبتتحفظ آخر 30 يوم. ولو أي حد فتح النظام في يوم ولسه متعملش نسخة، بتتعمل ساعتها.</p>
  <label class="chk"><input type="checkbox" id="ba" ${auto ? "checked" : ""}> نزّل نسخة على الكمبيوتر ده تلقائي مرة كل يوم (أول ما تفتح النظام) — دي نسخة برا السيستم خالص للأمان</label>
  ${own ? `<p class="mut" style="font-size:13px">الاسترجاع بيرجّع كل البيانات للحظة النسخة، وقبلها بياخد نسخة من الوضع الحالي عشان تقدر ترجع لو غيرت رأيك. الإيصالات والصور مش جوه النسخة.</p>
  <label>استرجاع من ملف على الجهاز</label><input type="file" id="bf" accept=".json,application/json">` : ""}</div>
  <div class="card">${L.length ? `<div class="tw"><table><tr><th>النسخة</th><th>الوقت</th><th>النوع</th><th>بواسطة</th><th>محتواها</th><th></th></tr>${L.map((x, i) => `<tr><td class="n">${esc(x.id)}</td><td class="n">${new Date(x.at).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" })}</td><td>${src(x)}</td><td>${esc(x.by === "nightly" ? "السيرفر" : staffNameOf(x.by))}</td><td><small class="mut">${x.counts ? `${x.counts.accounts} حساب · ${x.counts.ops} عملية · ${x.counts.transfers} تحويل` : ""}</small></td>
   <td><button class="btn g sm" data-dl="${i}">⬇️ تحميل</button>${own ? ` <button class="btn red sm" data-rs="${i}">↩️ استرجاع</button>` : ""}</td></tr>`).join("")}</table></div>` : `<p class="mut">لسه مفيش نسخ</p>`}</div>`;
  $("#ba").onchange = e => { try { localStorage.setItem("autoBk", e.target.checked ? "1" : "0"); } catch (er) { } toast(e.target.checked ? "هتنزل نسخة كل يوم على الجهاز ده" : "اتلغى التحميل التلقائي"); };
  $("#bn").onclick = async e => { e.target.disabled = true; e.target.textContent = "جاري الحفظ…"; try { await saveBackup("manual"); toast("✅ اتعملت نسخة"); } catch (er) { toast(er.message); } viewBackups(); };
  $("#bd").onclick = () => downloadText(`naseem-hesabat-${today()}.json`, JSON.stringify({ v: 1, at: Date.now(), by: S.email, data: backupData() }));
  $$("[data-dl]").forEach(b => b.onclick = async () => { const x = L[+b.dataset.dl]; b.disabled = true; try { downloadText(`naseem-hesabat-${x.id}.json`, await loadBackup(x)); } catch (e) { toast(e.message); } b.disabled = false; });
  const doRestore = async (obj, label) => {
    const c = obj?.data ? `${obj.data.accounts?.length || 0} حساب و ${obj.data.ops?.length || 0} عملية و ${obj.data.transfers?.length || 0} تحويل` : "";
    if (prompt(`هترجّع كل البيانات لنسخة ${label} (${c}).\nأي حاجة اتعملت بعدها هتتلغي (بس هيتاخد نسخة من الوضع الحالي الأول).\nاكتب كلمة: استرجاع`) !== "استرجاع") return toast("اتلغى");
    toast("جاري الاسترجاع…"); try { await restoreFrom(obj, label); toast("✅ اترجعت البيانات"); setTimeout(() => location.reload(), 1500); } catch (e) { toast("فشل: " + e.message); }
  };
  $$("[data-rs]").forEach(b => b.onclick = async () => { const x = L[+b.dataset.rs]; try { await doRestore(JSON.parse(await loadBackup(x)), x.id); } catch (e) { toast(e.message); } });
  if ($("#bf")) $("#bf").onchange = async e => { const f = e.target.files[0]; if (!f) return; try { await doRestore(JSON.parse(await f.text()), f.name); } catch (er) { toast("الملف مش صالح: " + er.message); } e.target.value = ""; };
}

/* ====================================================================================
   ملخص اليوم (the same summary is pushed to the owner's phone every night)
   ==================================================================================== */
let dayD = null;
async function viewDaily() {
  dayD = dayD || today();
  $("#view").innerHTML = `<h1>ملخص اليوم</h1><p class="mut">جاري الحساب…</p>`;
  const M = await sumMod();
  let deletes = 0, edits = 0;
  try { const from = Date.parse(dayD + "T00:00:00") ; const L = (await api.query("accLog", "at", from, ">=")).filter(l => l.at < from + DAY); deletes = L.filter(l => l.act === "delete").length; edits = L.filter(l => l.act === "update").length; } catch (e) { }
  const s = M.daySummary(dayD, { accounts: S.accounts, ops: S.ops, transfers: S.transfers, closings: S.closings || [], settings: SET(), staff: S.staff || [], deletes, edits });
  const lines = M.summaryLines(s), two = o => `${N(o.EGP)} ج${o.SAR ? `<br><small>${N(o.SAR)} ر</small>` : ""}`;
  $("#view").innerHTML = `<div class="row"><h1>ملخص يوم</h1><input type="date" id="dd" value="${dayD}" style="width:auto"><span class="sp"></span><button class="btn" id="dw" style="background:#25d366">📤 ابعته واتساب</button><button class="btn g" id="dc">نسخ</button></div>
  <div class="stat dd" data-d="profit" style="border-color:var(--b);margin-bottom:12px"><span>💰 ربح اليوم كله</span><b class="${s.profit < 0 ? "neg" : "pos"}" style="font-size:30px">${N(s.profit)} ج</b><small class="mut">عمليات اتقفلت ${fmt(s.closed.net)} + زيادة/عجز ${fmt(s.shop.net)}${s.exp ? ` − مصروفات ${fmt(s.exp)}` : ""} · مش داخل فيه ربح العمليات اللي لسه مفتوحة</small></div>
  <div class="grid g4">
   <div class="stat dd" data-d="created"><span>عمليات جديدة</span><b>${s.created.n}</b><small class="mut">بيع ${fmt(s.created.sale)} ج · ربح متوقع ${fmt(s.created.net)} ج</small></div>
   <div class="stat dd" data-d="closed"><span>عمليات اتقفلت</span><b class="pos">${N(s.closed.net)} ج</b><small class="mut">${s.closed.n} عملية · بيع ${fmt(s.closed.sale)} ج</small></div>
   <div class="stat dd" data-d="coll"><span>فلوس اتحصّلت</span><b class="pos">${two(s.coll)}</b></div>
   <div class="stat dd" data-d="paid"><span>فلوس اتدفعت (موردين وغيره)</span><b class="neg">${two(s.paid)}</b></div>
   <div class="stat dd" data-d="exp"><span>مصروفات</span><b class="neg">${N(s.exp)} ج</b></div>
   <div class="stat dd" data-d="shop"><span>زيادة / عجز</span><b class="${s.shop.net < 0 ? "neg" : "pos"}">${N(s.shop.net)} ج</b></div>
   <div class="stat dd" data-d="closing"><span>تقفيل الخزنة</span><b>${s.closing ? (s.closing.diffE || s.closing.diffS ? `<span class="${s.closing.diffE < 0 ? "neg" : "pos"}">فرق ${fmt(s.closing.diffE)} ج</span>` : "مظبوط ✅") : `<span class="neg">متعملش</span>`}</b></div>
   <div class="stat dd" data-d="month"><span>ربح الشهر لحد اليوم ده</span><b class="pos">${N(s.month.net)} ج</b><small class="mut">${s.month.n} عملية${s.month.shop ? ` + زيادة/عجز ${fmt(s.month.shop)}` : ""} · مفتوحة دلوقتي ${s.open}</small></div>
  </div><br>
  <div class="grid g2">
   <div class="card"><h2>المركز المالي آخر اليوم</h2><table><tr><td>فلوس الشركة (خزن + بنوك + عهد)</td><td>${two(s.pos.cash)}</td></tr><tr><td>لينا عند الناس</td><td class="pos">${two(s.pos.in)}</td></tr><tr><td>علينا للناس</td><td class="neg">${two(s.pos.out)}</td></tr></table></div>
   <div class="card"><h2>ربح الموظفين اليوم (مقفول)</h2>${Object.keys(s.byStaff).length ? `<table>${Object.entries(s.byStaff).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${N(v, v < 0 ? "neg" : "pos")}</td></tr>`).join("")}</table>` : `<p class="mut">مفيش</p>`}
   ${deletes || edits ? `<p><a href="#/log">📝 ${edits} تعديل و ${deletes} حذف في اليوم ده ← سجل التعديلات</a></p>` : ""}</div></div>
  <div class="card"><h2>الرسالة</h2><pre style="white-space:pre-wrap;font-family:inherit;margin:0">${esc(lines.join("\n"))}</pre>
  <p class="mut" style="font-size:12px">الملخص ده بيوصلك إشعار على الموبايل كل يوم الساعة 10:40 بالليل، على الأجهزة اللي مفعّل عليها الإشعارات في تطبيق الرحلات بإيميلك.</p></div>`;
  const text = `ملخص يوم ${dayD} — النسيم ترافل\n\n` + lines.join("\n");
  $$("#view .dd").forEach(c => { c.style.cursor = "pointer"; c.title = "اضغط للتفاصيل"; c.insertAdjacentHTML("beforeend", `<small style="color:var(--b);margin-top:4px">اضغط للتفاصيل ←</small>`); c.onclick = () => c.dataset.d === "closing" ? (location.hash = "#/close") : dayDetail(c.dataset.d, s); });
  $("#dd").onchange = e => { dayD = e.target.value || today(); viewDaily(); };
  $("#dw").onclick = () => openWA("https://wa.me/?text=" + encodeURIComponent(text));
  $("#dc").onclick = () => navigator.clipboard.writeText(text).then(() => toast("اتنسخ")).catch(() => toast("مقدرتش أنسخ"));
}

/* ====================================================================================
   أعمار الديون: how old is the money each customer owes (newest debts are paid first)
   ==================================================================================== */
const AGE_B = ["0–7 أيام", "8–30 يوم", "31–60 يوم", "61–90 يوم", "أكتر من 90 يوم"];
function aging(cur) {
  const E = entries(), B = balances(), byAcc = {}, rows = [];
  E.forEach(e => { if (e.cur === cur && e.amt > 0) (byAcc[e.acc] = byAcc[e.acc] || []).push(e); });
  S.accounts.filter(a => isPerson(a.kind)).forEach(a => {
    const bal = B[a.id]?.[cur] || 0; if (bal <= 0.009) return;
    const L = (byAcc[a.id] || []).slice().sort((x, y) => (y.date || "").localeCompare(x.date || ""));
    const op = cur === "EGP" ? (a.openEGP || 0) : (a.openSAR || 0);
    if (op > 0) L.push({ amt: op, date: /آخر حركة (\d{4}-\d{2}-\d{2})/.exec(a.note || "")?.[1] || (a.createdAt ? new Date(a.createdAt).toISOString().slice(0, 10) : ""), open: true });
    let left = bal, oldest = 0; const bk = [0, 0, 0, 0, 0];
    for (const e of L) {
      if (left <= 0.009) break;
      const take = Math.min(left, e.amt), d = daysSince(e.date) ?? 999; left -= take;
      bk[d <= 7 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : d <= 90 ? 3 : 4] += take; oldest = Math.max(oldest, d);
    }
    if (left > 0.009) { bk[4] += left; oldest = Math.max(oldest, 999); }
    rows.push({ a, bal: r2(bal), bk: bk.map(r2), oldest });
  });
  return rows.sort((x, y) => y.bk[4] - x.bk[4] || y.bk[3] - x.bk[3] || y.bk[2] - x.bk[2] || y.bal - x.bal);
}
let agCur = "EGP";
function repAging(el) {
  const rows = aging(agCur), T = [0, 0, 0, 0, 0], tot = r2(rows.reduce((s, r) => s + r.bal, 0));
  rows.forEach(r => r.bk.forEach((v, i) => T[i] += v));
  const u = agCur === "SAR" ? "ر" : "ج";
  el.innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">أعمار الديون — مين عليه فلوس ومن إمتى</h2><span class="sp"></span><div class="tabs" id="agc" style="margin:0">${[["EGP", "جنيه"], ["SAR", "ريال"]].map(([k, t]) => `<button data-c="${k}" class="${agCur === k ? "on" : ""}">${t}</button>`).join("")}</div></div>
  <p class="mut" style="font-size:13px">كل دفعة بتتحسب إنها سددت أقدم مبلغ. فالمتبقي على العميل بيتوزع على العمليات الأحدث، والأقدم هو اللي ظاهر في العمود الأخير. الأرصدة اللي اتنقلت من البرنامج القديم بتتحسب من تاريخ آخر حركة فيه.</p>
  <div class="grid g4">${AGE_B.map((t, i) => `<div class="stat" ${i >= 3 ? 'style="border-color:var(--r,#c0392b)"' : ""}><span>${t}</span><b class="${i >= 2 ? "neg" : ""}">${N(T[i])} ${u}</b><small class="mut">${tot ? Math.round(T[i] / tot * 100) : 0}% من الإجمالي</small></div>`).join("")}<div class="stat" style="border-color:var(--b)"><span>الإجمالي (${rows.length} حساب)</span><b>${N(tot)} ${u}</b></div></div><br>
  ${rows.length ? `<div class="tw"><table><tr><th>الحساب</th><th>الموبايل</th><th>عليه</th>${AGE_B.map(t => `<th>${t}</th>`).join("")}<th>أقدم مبلغ</th><th></th></tr>
  ${rows.map((r, i) => `<tr class="cl" data-a="${r.a.id}"><td><b>${esc(r.a.name)}</b></td><td class="n">${esc(r.a.phone || "")}</td><td><b>${N(r.bal, "neg")}</b></td>${r.bk.map((v, k) => `<td>${v ? N(v, k >= 2 ? "neg" : "") : ""}</td>`).join("")}<td><span class="tag ${r.oldest > 60 ? "late" : r.oldest > 30 ? "open" : "closed"}">${r.oldest >= 999 ? "قديم" : r.oldest + " يوم"}</span></td><td><button class="btn sm" style="background:#25d366" data-st="${i}">كشف واتساب</button></td></tr>`).join("")}
  <tr><th colspan="2">الإجمالي</th><th>${N(tot)}</th>${T.map(v => `<th>${N(v)}</th>`).join("")}<th colspan="2"></th></tr></table></div>` : `<p class="mut">مفيش حد عليه فلوس بال${CUR[agCur]}</p>`}</div>`;
  bindRows(el);
  $("#agc").onclick = e => { const b = e.target.closest("button"); if (!b) return; agCur = b.dataset.c; repAging(el); };
  $$("[data-st]", el).forEach(b => b.onclick = e => { e.stopPropagation(); waStatement(rows[+b.dataset.st].a); });
}

/* ====================================================================================
   كشف حساب على الواتساب
   ==================================================================================== */
function stmtText(a) {
  const E = entries().filter(e => e.acc === a.id).sort((x, y) => (x.date || "").localeCompare(y.date || "") || (x.ref || "").localeCompare(y.ref || ""));
  let bE = a.openEGP || 0, bS = a.openSAR || 0; const rows = [];
  E.forEach(e => { e.cur === "EGP" ? bE += e.amt : bS += e.amt; rows.push({ ...e, bE: r2(bE), bS: r2(bS) }); });
  let start = 0; rows.forEach((r, i) => { if (Math.abs(r.bE) < 0.01 && Math.abs(r.bS) < 0.01) start = i + 1; });
  let list = rows.slice(start), pE = start ? 0 : (a.openEGP || 0), pS = start ? 0 : (a.openSAR || 0);
  if (list.length > 20) { const c = list[list.length - 21]; pE = c.bE; pS = c.bS; list = list.slice(-20); }
  const cur = c => c === "SAR" ? "ريال" : "جنيه", side = v => v > 0 ? "عليكم" : "لكم";
  const desc = e => e.kind === "pay" ? (e.amt < 0 ? "دفعة مستلمة منكم" : "مبلغ محوّل لكم") : e.kind === "manual" ? (e.text.replace(/^قيد (عليه|له):\s*/, "") || "قيد") : e.kind === "comm" ? "عمولة" : e.text + (e.ust ? ` (${e.ust.slice(2)})` : "");
  const L = ["السلام عليكم ورحمة الله 🌹", "كشف حساب — النسيم ترافل", `حتى تاريخ ${today()}`, ""];
  if (pE || pS) L.push(`رصيد سابق: ${[pE ? `${fmt(Math.abs(pE))} جنيه ${side(pE)}` : "", pS ? `${fmt(Math.abs(pS))} ريال ${side(pS)}` : ""].filter(Boolean).join(" و ")}`);
  list.forEach(e => L.push(`▪️ ${e.date || ""} — ${desc(e)}: ${fmt(Math.abs(e.amt))} ${cur(e.cur)} ${side(e.amt)}`));
  if (!list.length && !(pE || pS)) L.push("لا توجد حركات");
  L.push("━━━━━━━━━━");
  const fE = r2(bE), fS = r2(bS);
  if (fE > 0.009 || fS > 0.009) L.push(`المطلوب سداده: ${[fE > 0.009 ? fmt(fE) + " جنيه" : "", fS > 0.009 ? fmt(fS) + " ريال" : ""].filter(Boolean).join(" و ")}`);
  if (fE < -0.009 || fS < -0.009) L.push(`رصيدكم لدينا: ${[fE < -0.009 ? fmt(-fE) + " جنيه" : "", fS < -0.009 ? fmt(-fS) + " ريال" : ""].filter(Boolean).join(" و ")}`);
  if (Math.abs(fE) < 0.01 && Math.abs(fS) < 0.01) L.push("الحساب خالص ✅");
  const um = umSummary(E); if (um.n) L.push(`⏳ منها تأشيرات عمرة لم تصدر بعد (${um.n}): ${[um.EGP ? fmt(Math.abs(um.EGP)) + " جنيه" : "", um.SAR ? fmt(Math.abs(um.SAR)) + " ريال" : ""].filter(Boolean).join(" و ")}`);
  if (fE > 0.009 || fS > 0.009) L.push("", "يمكن السداد نقداً بالمكتب أو بالتحويل.");
  L.push("", "شاكرين تعاملكم 🌹", "النسيم ترافل");
  return L.join("\n");
}
function waStatement(a) {
  const ph = a.phone || (a.name.match(/(\+?\d[\d\s]{8,})/) || [])[1] || "";
  modal(`<h2>📤 كشف حساب واتساب</h2><p class="mut" style="font-size:13px">${esc(a.name)} · بيبدأ من آخر مرة الحساب كان خالص (آخر 20 حركة بالكتير). تقدر تعدل قبل الإرسال.</p>
  <label>رقم الواتساب</label><input id="wp" inputmode="tel" value="${esc(ph)}">
  <textarea id="wt" rows="15">${esc(stmtText(a))}</textarea><br><br>
  <div class="row"><button class="btn" id="wo" style="background:#25d366">فتح واتساب بالكشف</button><button class="btn g" id="wc">إلغاء</button></div>`, (m, close) => {
    $("#wc", m).onclick = close;
    $("#wo", m).onclick = () => { const w = waLink($("#wp", m).value, $("#wt", m).value); if (!w) return toast("اكتب رقم صحيح"); openWA(w); close(); };
  });
}

/* ====================================================================================
   زيادة / عجز المحل: daily over/short found while matching the shop cash (fees, Vodafone Cash...).
   Saved as a closed operation of type "shop" → profit (or loss) in the shop manager's target.
   ==================================================================================== */
const shopMgr = () => { const v = SET().shopStaff; return v === "__co" ? "" : v || (S.staff || []).find(x => /[اأ]شرف/.test(x.name))?.id || ""; };
const shopSplitLine = (l = {}) => `<div class="row hsp" style="gap:6px;margin-top:6px;align-items:flex-start"><select name="ssid" style="flex:2;min-width:130px">${staffOpts(l.acc ? "__acc" : l.sid, "— اختار —").replace("</option>", "</option><option value=\"__acc\" " + (l.acc ? "selected" : "") + ">👤 حساب شخص / شركة…</option>")}</select><div class="hspacc" style="flex:2;min-width:150px;${l.acc ? "" : "display:none"}">${pickerHTML("hspacc", l.acc || "", "customer,company,supplier,partner", "اسم الحساب…")}</div><select name="smode" style="flex:1;min-width:110px"><option value="profit">% من المبلغ</option><option value="fixed" ${l.mode === "fixed" ? "selected" : ""}>مبلغ ثابت</option></select><input name="sval" inputmode="decimal" placeholder="القيمة" style="flex:1;min-width:80px" value="${l.value ? Math.abs(l.value) : ""}"><button type="button" class="btn red sm" data-rmsp>✕</button></div>`;
function shopModal(pre = {}) {
  const st = SET();
  modal(`<h2>⚖️ زيادة / عجز</h2><p class="mut" style="font-size:13px">أي فرق بيطلع في المطابقة (عمولات تحويلات، فودافون كاش، فروق…). الزيادة بتنزل ربح في تارجت الموظف اللي تختاره وبتزوّد كوميشنه، والعجز بيتخصم من تارجته وكوميشنه. والخزنة بتتظبط بالفرق.</p>
  <div class="grid g2">
   <div><label>التاريخ</label><input type="date" id="hd" value="${pre.date || today()}"></div>
   <div><label>النوع</label><select id="hg"><option value="1">زيادة ➕</option><option value="-1">عجز ➖</option></select></div>
   <div><label>المبلغ</label><input id="ha" inputmode="decimal" value="${pre.amount ? Math.abs(pre.amount) : ""}"></div>
   <div><label>العملة</label><select id="hc"><option value="EGP">جنيه</option><option value="SAR">ريال</option></select></div>
   <div><label>الخزنة / الحساب اللي فيه الفرق</label>${pickerHTML("hacc", pre.acc || st.shopAcc || "", "cash,bank,custody", "اكتب اسم الخزنة…")}</div>
   <div><label>تنزل في تارجت</label><select id="hs">${staffOpts(pre.staffId ?? shopMgr(), "🏢 الشركة (مش لموظف)")}</select></div>
  </div>
  <label>نصيب لحد تاني <small class="mut">(موظف ← بيروح في تارجته وكوميشنه · شخص أو شركة ← بينزل في حسابه "له" على طول، وفي العجز "عليه")</small></label><div id="hsps"></div>
  <button type="button" class="btn g sm" id="hspa" style="margin-top:6px">+ إضافة نصيب</button><div id="hspi" class="mut" style="font-size:13px;margin-top:6px"></div><label>بيان</label><input id="hn" value="${esc(pre.note || "")}" placeholder="مثلاً: عمولات فودافون كاش وفروق تحويلات">
  <label class="chk"><input type="checkbox" id="hdef" checked> احفظ الخزنة واختيار التارجت كافتراضي</label><br>
  <div class="row"><button class="btn" id="hv">حفظ</button><button class="btn g" id="hx">إلغاء</button></div>`, (m, close) => {
    if (pre.amount < 0) $("#hg", m).value = "-1"; if (pre.cur) $("#hc", m).value = pre.cur;
    $("#hx", m).onclick = close;
    const rows = sg => $$("#hsps .hsp", m).map(r => ({ sid: r.querySelector("[name=ssid]").value, acc: pid(r.querySelector("[name=hspacc]")), mode: r.querySelector("[name=smode]").value, value: num(r.querySelector("[name=sval]").value) })).filter(x => x.sid && x.value).map(x => ({ ...x, value: x.mode === "fixed" ? r2(sg * Math.abs(x.value)) : Math.abs(x.value) }));
    const readSplits = sg => rows(sg).filter(x => x.sid !== "__acc").map(({ sid, mode, value }) => ({ sid, mode, value }));
    const readComms = (sg, cur) => rows(sg).filter(x => x.sid === "__acc" && x.acc).map(x => ({ acc: x.acc, mode: x.mode, value: x.value, cur }));
    $("#hsps", m).addEventListener("change", e => { if (e.target.name === "ssid") { const r = e.target.closest(".hsp"); r.querySelector(".hspacc").style.display = e.target.value === "__acc" ? "" : "none"; } });
    const info = () => {
      const amt = num($("#ha", m).value), sg = +$("#hg", m).value, cur = $("#hc", m).value, net = r2(sg * amt * (cur === "SAR" ? sarRate() || 0 : 1));
      const cm = calcOp({ sales: [{ cur, amount: sg * amt }], costs: [], comms: readComms(sg, cur), saleRate: cur === "SAR" ? sarRate() : "" }).comms;
      const net2 = r2(net - cm.reduce((s, x) => s + x.amountEGP, 0));
      const sh = staffShares({ staffId: $("#hs", m).value, splits: readSplits(sg) }, net2);
      const main = $("#hs", m).value, other = sh.filter(x => x.split).reduce((s, x) => s + x.amount, 0);
      const parts = [...cm.map(x => `${esc(accName(x.acc))} ${fmt(x.amountEGP)} (${x.amountEGP >= 0 ? "له" : "عليه"})`), ...sh.map(x => `${esc(staffBy(x.sid)?.name || "")} ${fmt(x.amount)}`), ...(!main ? [`الشركة ${fmt(net2 - other)}`] : [])];
      $("#hspi", m).innerHTML = amt ? `التوزيع بالجنيه: ${parts.join(" · ")}` : "";
    };
    $("#hspa", m).onclick = () => { $("#hsps", m).insertAdjacentHTML("beforeend", shopSplitLine()); info(); };
    $("#hsps", m).onclick = e => { if (e.target.closest("[data-rmsp]")) { e.target.closest(".hsp").remove(); info(); } };
    m.addEventListener("input", info); m.addEventListener("change", info); (pre.splits || []).forEach(l => $("#hsps", m).insertAdjacentHTML("beforeend", shopSplitLine(l))); info();
    let busy = false;
    $("#hv", m).onclick = async () => {
      if (busy) return;
      const amt = num($("#ha", m).value), sg = +$("#hg", m).value, accId = pid($("[name=hacc]", m)), cur = $("#hc", m).value, sid = $("#hs", m).value, date = $("#hd", m).value || today();
      const note = $("#hn", m).value.trim();
      if (!amt) return toast("اكتب المبلغ"); if (!accId) return toast("اختار الخزنة من القايمة"); const splits = readSplits(sg); if (splits.some(x => x.sid === sid)) return toast("نفس الموظف متكرر في النصيب");
      if (rows(sg).some(x => x.sid === "__acc" && !x.acc)) return toast("اختار الحساب من القايمة في سطر النصيب");
      const comms = readComms(sg, cur);
      if (cur === "SAR" && !sarRate()) return toast("اكتب سعر الريال في الرئيسية الأول");
      busy = true;
      try {
        const id = api.newId("ops");
        const o = { type: "shop", date, customer: "", sales: [{ acc: accId, cur, amount: r2(sg * amt), note: (sg > 0 ? "زيادة" : "عجز") + (note ? " — " + note : "") }], costs: [], comms, pays: [], splits, staffId: sid, details: { desc: note }, note, saleRate: cur === "SAR" ? sarRate() : "", buyRate: "", files: [] };
        const c = calcOp(o);
        o.calc = { saleE: c.saleE, costE: c.costE, profit: c.profit, commT: c.commT, net: c.net, sale: c.sale, cost: c.cost, comms: c.comms };
        o.status = "closed"; o.closedDate = date; stampStaff(o);
        o.no = await api.nextNo("op"); o.createdAt = o.updatedAt = Date.now(); o.createdBy = o.updatedBy = S.email; o.commIds = [];
        const W = [{ col: "ops", id, data: o }];
        if ($("#hdef", m).checked && (st.shopAcc !== accId || st.shopStaff !== (sid || "__co"))) W.push({ col: "accMeta", id: "settings", data: { shopAcc: accId, shopStaff: sid || "__co" }, merge: true });
        await api.commit(W);
        toast(`✅ اتسجلت ${sg > 0 ? "زيادة" : "عجز"} ${fmt(amt)} ${CUR[cur]} — ${o.no}`); close(); route(true);
      } catch (e) { toast(e.message); busy = false; }
    };
  });
}
function shopCard() {
  const m = monthOf(today()), L = S.ops.filter(o => o.type === "shop" && monthOf(o.date) === m).sort(byNew), tot = r2(L.reduce((s, o) => s + (o.calc?.net || 0), 0));
  return `<div class="card"><div class="row"><h2 style="margin:0">⚖️ زيادة / عجز — ${monthName(m)}</h2><span class="sp"></span><b class="${tot < 0 ? "neg" : "pos"}">${N(tot)} ج</b><button class="btn o sm" id="shN">+ تسجيل</button></div>
  ${L.length ? `<br><div class="tw"><table><tr><th>رقم</th><th>اليوم</th><th>الخزنة</th><th>المبلغ</th><th>لمين</th><th>بيان</th></tr>${L.map(o => `<tr class="cl" data-o="${o.id}"><td class="n">${esc(o.no)}</td><td class="n">${esc(o.date)}</td><td>${esc(accName(o.sales?.[0]?.acc))}</td><td>${N(o.sales?.[0]?.amount, (o.calc?.net || 0) < 0 ? "neg" : "pos")} ${o.sales?.[0]?.cur === "SAR" ? "ر" : "ج"}</td><td>${esc([o.staffId ? staffBy(o.staffId)?.name || o.staffName : "الشركة", ...(o.splits || []).map(x => `${staffBy(x.sid)?.name || ""} ${x.mode === "fixed" ? fmt(Math.abs(x.value)) : x.value + "%"}`), ...(o.comms || []).map(x => `${accName(x.acc)} ${x.mode === "fixed" ? fmt(Math.abs(x.value)) : x.value + "%"}`)].join(" + "))}</td><td>${esc(o.note || "")}</td></tr>`).join("")}</table></div>` : `<p class="mut">لسه مفيش تسجيلات الشهر ده</p>`}</div>`;
}

/* ====================================================================================
   مكافأة / خصم لكل موظف: fixed amounts added to (or taken from) the month's commission
   ==================================================================================== */
function adjModal(st, m) {
  const closed = S.meta?.["close_" + m]?.status === "done";
  let adj = [...(st.adj || [])];
  modal(`<h2>مكافأة / خصم — ${esc(st.name)}</h2><p class="mut" style="font-size:13px">${monthName(m)} · المبلغ بيتضاف على الكوميشن أو يتخصم منه، وبيظهر في المستحق وفي تقفيل الشهر وفي صفحة الموظف.</p>
   <div id="al"></div>
   ${closed ? `<p class="warn">الشهر ده اتقفل خلاص — أي مكافأة أو خصم جديد سجّله "قيد عليه/له" على حساب الموظف.</p>` : `<div class="grid g2"><div><label>النوع</label><select id="at"><option value="1">مكافأة ➕</option><option value="-1">خصم ➖</option></select></div><div><label>المبلغ</label><input id="aa" inputmode="decimal"></div></div>
   <label>السبب</label><input id="an" placeholder="مثلاً: تأخير / شغل زيادة / تارجت إضافي"><br><br>`}
   <div class="row">${closed ? "" : `<button class="btn" id="as">إضافة</button>`}<button class="btn g" id="ax">قفل</button></div>`, (mm, close) => {
    const draw = () => {
      const L = adj.filter(x => x.m === m), t = r2(L.reduce((s, x) => s + num(x.amount), 0));
      $("#al", mm).innerHTML = L.length ? `<table><tr><th>التاريخ</th><th>النوع</th><th>المبلغ</th><th>السبب</th><th></th></tr>${L.map(x => `<tr><td class="n">${esc(x.date || "")}</td><td>${num(x.amount) >= 0 ? "مكافأة" : "خصم"}</td><td>${N(x.amount, num(x.amount) < 0 ? "neg" : "pos")}</td><td>${esc(x.note || "")}</td><td>${closed ? "" : `<button class="btn red sm" data-x="${x.id}">✕</button>`}</td></tr>`).join("")}<tr><th colspan="2">الصافي</th><th>${N(t, t < 0 ? "neg" : "pos")}</th><th colspan="2"></th></tr></table><br>` : `<p class="mut">مفيش مكافآت أو خصومات الشهر ده</p>`;
      $$("[data-x]", mm).forEach(b => b.onclick = async () => { if (!confirm("تمسح البند ده؟")) return; const keep = adj; adj = adj.filter(x => x.id !== b.dataset.x); try { await save(); } catch (e) { adj = keep; toast(e.message); } draw(); });
    };
    const save = async () => { await api.commit([{ col: "staff", id: st.id, data: { adj }, merge: true }]); st.adj = adj; };
    $("#ax", mm).onclick = close;
    if ($("#as", mm)) $("#as", mm).onclick = async () => {
      const v = num($("#aa", mm).value), note = $("#an", mm).value.trim();
      if (!v) return toast("اكتب المبلغ"); if (!note) return toast("اكتب السبب");
      const keep = adj; adj = adj.concat([{ id: Math.random().toString(36).slice(2, 10), m, amount: r2(+$("#at", mm).value * Math.abs(v)), note, date: today(), by: S.email }]);
      try { await save(); toast("اتسجل"); $("#aa", mm).value = ""; $("#an", mm).value = ""; } catch (e) { adj = keep; toast(e.message); }
      draw();
    };
    draw();
  });
}

/* ---------- ملخص اليوم: تفاصيل كل مربع ---------- */
function dayDetail(k, s) {
  const opById = id => S.ops.find(o => o.id === id);
  const opsT = (ids, title, note = "") => {
    const L = ids.map(opById).filter(Boolean).sort(byNew), tot = r2(L.reduce((a, o) => a + (o.calc?.net || 0), 0));
    return `<h3>${title} <small class="mut">(${L.length})</small></h3>${note ? `<p class="mut" style="font-size:13px">${note}</p>` : ""}${L.length ? `<div class="tw"><table><tr><th>رقم</th><th>التاريخ</th><th>النوع</th><th>العميل / الحساب</th><th>البيان</th><th>الموظف</th><th>البيع</th><th>الربح</th><th>الحالة</th></tr>${L.map(o => `<tr class="cl" data-o="${o.id}"><td class="n">${esc(o.no)}</td><td class="n">${esc(o.closedDate && o.closedDate !== o.date ? o.date + " ← " + o.closedDate : o.date)}</td><td>${TYPES[o.type] || ""}</td><td>${esc(o.type === "shop" ? accName(o.sales?.[0]?.acc) : accName(o.customer))}</td><td>${esc(o.type === "shop" ? o.note || "" : [o.details?.pax, o.details?.pnr, o.details?.hotel].filter(Boolean).join(" · "))}</td><td>${esc(o.type === "shop" && !o.staffId ? "الشركة" : staffBy(o.staffId)?.name || o.staffName || "")}</td><td>${o.type === "shop" ? "" : N(o.calc?.saleE)}</td><td>${N(o.calc?.net, (o.calc?.net || 0) < 0 ? "neg" : "pos")}</td><td><span class="tag ${o.status === "closed" ? "closed" : "open"}">${o.status === "closed" ? "مقفولة" : "مفتوحة"}</span></td></tr>`).join("")}<tr><th colspan="7">الإجمالي</th><th>${N(tot)}</th><th></th></tr></table></div>` : `<p class="mut">مفيش</p>`}`;
  };
  const movT = (L, title, inMoney) => {
    const tE = r2(L.filter(e => e.cur === "EGP").reduce((a, e) => a + Math.abs(e.amt), 0)), tS = r2(L.filter(e => e.cur === "SAR").reduce((a, e) => a + Math.abs(e.amt), 0));
    return `<h3>${title} <small class="mut">(${L.length})</small></h3>${L.length ? `<div class="tw"><table><tr><th>المرجع</th><th>${inMoney ? "من" : "من الخزنة"}</th><th>${inMoney ? "دخل في" : "راح لـ"}</th><th>المبلغ</th><th>ملاحظة</th></tr>${L.map(e => `<tr class="cl" ${e.opId ? `data-o="${e.opId}"` : `data-a="${inMoney ? e.pair : e.pair}"`}><td class="n">${esc(e.ref || "")}</td><td>${esc(accName(inMoney ? e.pair : e.acc))}</td><td>${esc(accName(inMoney ? e.acc : e.pair))}</td><td><b>${N(Math.abs(e.amt))}</b> ${e.cur === "SAR" ? "ر" : "ج"}</td><td>${esc(e.note || "")}</td></tr>`).join("")}<tr><th colspan="3">الإجمالي</th><th>${tE ? fmt(tE) + " ج" : ""}${tS ? " " + fmt(tS) + " ر" : ""}</th><th></th></tr></table></div>` : `<p class="mut">مفيش</p>`}`;
  };
  const expT = () => `<h3>المصروفات <small class="mut">(${s.det.exp.length})</small></h3>${s.det.exp.length ? `<div class="tw"><table><tr><th>المرجع</th><th>المصروف</th><th>اتدفع من</th><th>المبلغ</th><th>ملاحظة</th></tr>${s.det.exp.map(e => `<tr class="cl" data-a="${e.acc}"><td class="n">${esc(e.ref || "")}</td><td>${esc(accName(e.acc))}</td><td>${esc(e.pair ? accName(e.pair) : "—")}</td><td><b>${N(e.amt)}</b> ${e.cur === "SAR" ? "ر" : "ج"}</td><td>${esc(e.note || "")}</td></tr>`).join("")}</table></div>` : `<p class="mut">مفيش</p>`}`;
  const shopNote = "زيادة = فلوس زيادة لقيناها في الحساب (عمولة / مكسب) فبتتحسب ربح. عجز (بالسالب) = فلوس ناقصة فبتتخصم من الربح. الرقم في المربع = الزيادات ناقص العجز.";
  const B = {
    profit: ["💰 ربح اليوم كله — " + fmt(s.profit) + " ج", opsT(s.det.closed, "عمليات اتقفلت") + opsT(s.det.shop, "زيادة / عجز", shopNote) + (s.det.exp.length ? expT() : "")],
    created: ["العمليات الجديدة", opsT(s.det.created, "عمليات اتسجلت في اليوم ده", "الربح هنا متوقع، ومش بيتحسب في ربح اليوم غير لما العملية تتقفل.")],
    closed: ["العمليات اللي اتقفلت", opsT(s.det.closed, "عمليات اتقفلت في اليوم ده")],
    coll: ["الفلوس اللي اتحصّلت", movT(s.det.coll, "فلوس دخلت الخزن والبنوك والعهد من عملاء أو حسابات", true)],
    paid: ["الفلوس اللي اتدفعت", movT(s.det.paid, "فلوس خرجت من الخزن والبنوك والعهد لموردين أو حسابات", false)],
    exp: ["المصروفات", expT()],
    shop: ["زيادة / عجز — " + fmt(s.shop.net) + " ج", opsT(s.det.shop, "قيود الزيادة والعجز", shopNote)],
    month: ["ربح الشهر لحد اليوم ده — " + fmt(s.month.net) + " ج", opsT(s.det.month, "كل العمليات المقفولة وقيود الزيادة والعجز في الشهر")]
  }[k];
  if (!B) return;
  modal(`<div class="row"><h2 style="margin:0">${B[0]}</h2><span class="sp"></span><button class="btn g" id="cx">قفل</button></div><p class="mut">${esc(dayD)}</p>${B[1]}`, (m, close) => {
    m.querySelector(".card").style.maxWidth = "1100px"; m.querySelector(".card").style.width = "96vw";
    $("#cx", m).onclick = close;
    $$("tr[data-o]", m).forEach(r => r.onclick = () => { close(); location.hash = "#/op/" + r.dataset.o; });
    $$("tr[data-a]", m).forEach(r => r.onclick = () => { if (!r.dataset.a || r.dataset.a === "undefined") return; close(); location.hash = "#/acc/" + r.dataset.a; });
  });
}

/* ====================================================================================
   تأشيرة سعودي سياحية — a special operation that stays open while its costs come in over days
   costs: parts appt (حجز موعد) / enjaz (إنجاز) / barcode (باركود, optional) / other / refund (استرداد = negative)
   seller = staffId (gets the profit in his target) · executor = split (% of profit or fixed)
   ==================================================================================== */
const VPARTS = { appt: "حجز موعد / مواعيد", enjaz: "إنجاز", barcode: "باركود", other: "تكلفة تانية", refund: "↩ استرداد" };
const VSTAGES = { new: "جديدة", booked: "اتحجز الموعد", enjaz: "اتسدد إنجاز", approved: "اتقبلت ✓", rejected: "اترفضت ✗", cancelreq: "اتقدم طلب إلغاء", refunded: "اتلغت والفلوس رجعت" };
const VREJ = ["rejected", "cancelreq", "refunded", "cancelled"];
const VORD = ["new", "booked", "enjaz", "approved"];
// an operation with several visas keeps a stage per file (o.fst); o.vstage stays the summary for older screens
const fStages = o => vCount(o) > 1 ? Array.from({ length: vCount(o) }, (_, i) => (o.fst || [])[i] || o.vstage || "new") : [o.vstage || "new"];
// a file counts as refunded only while it is still marked "refunded" (a stale flag on a file moved back to rejected must not lock it)
const fRefDone = (o, f) => !!(o.fref || {})[f] && fStages(o)[f - 1] === "refunded" && (o.status === "closed" || (o.costs || []).some(l => l.part === "refund" && (num(l.file) || 1) === f) || !!(o.frefInfo || {})[f]);
// files rejected/cancelled whose refund has not been recorded yet
const rejPend = o => fStages(o).map((st, i) => ({ st, f: i + 1 })).filter(x => VREJ.includes(x.st) && !(x.st === "refunded" && (vCount(o) > 1 ? fRefDone(o, x.f) : o.status === "closed")));
const activeFiles = o => fStages(o).map((st, i) => ({ st, f: i + 1 })).filter(x => !VREJ.includes(x.st)).map(x => x.f);
function vSummary(o) {
  const F = fStages(o); if (F.length < 2) return;
  const act = F.filter(st => !VREJ.includes(st));
  o.vstage = act.length ? VORD[Math.min(...act.map(st => Math.max(0, VORD.indexOf(st))))] : (F.every(st => st === "refunded") ? "refunded" : F.includes("rejected") ? "rejected" : "cancelreq");
  o.vrej = F.length - act.length;
}
const stageTxt = o => vCount(o) > 1 && (o.fst || []).length ? fStages(o).map((st, i) => `${i + 1}: ${VSTAGES[st] || st}`).join(" · ") : (VSTAGES[o.vstage] || "");
// net profit to show for an operation: open Saudi visas show the expected profit (missing costs at their usual price)
const netOf = o => o.type === "svisa" && o.status !== "closed" ? (!activeFiles(o).length ? 0 : r2((o.calc?.net || 0) - visaMiss(o))) : (o.calc?.net || 0);
// a Saudi visa includes the barcode unless it was explicitly marked "without barcode"
const vCount = o => Math.min(5, Math.max(1, num(o.vcount) || 1));
const barN = o => o.barCount != null ? Math.max(0, num(o.barCount)) : (o.noBarcode ? 0 : vCount(o));
const hasBar = o => barN(o) > 0;
const visaDef = () => ({ base: num(SET().visaCost) || 7400, bar: num(SET().barcodeCost) || 6250 });
// cost not entered yet, at the usual price: appointment + enjaz together ≈ base (7,400); barcode ≈ bar (6,250)
function visaMiss(o) {
  const d = visaDef(), rate = num(o.buyRate) || sarRate() || 0, L = o.costs || [];
  const sumP = p => L.filter(l => l.part === p).reduce((s, l) => s + num(l.amount) * (l.cur === "SAR" ? rate : 1), 0);
  const has = p => L.some(l => l.part === p && num(l.amount));
  const act = activeFiles(o); if (!act.length) return 0;
  // rejected files cost nothing more; appointments are paid together; each file has its own enjaz and barcode
  const isAct = l => act.includes(num(l.file) || 1), n = act.length;
  const cnt = p => L.filter(l => l.part === p && num(l.amount) > 0 && isAct(l)).length;
  const sumA = p => L.filter(l => l.part === p && isAct(l)).reduce((s, l) => s + num(l.amount) * (l.cur === "SAR" ? (num(l.rate) || rate) : 1), 0);
  const visaPart = cnt("enjaz") >= n ? 0 : Math.max(0, n * d.base - sumP("appt") * n / vCount(o) - sumA("enjaz"));
  return r2(visaPart + Math.max(0, Math.min(barN(o), n) - cnt("barcode")) * d.bar);
}
function visaFig(o) {
  const c = calcOp(o), d = visaDef(), has = p => (o.costs || []).some(l => l.part === p && num(l.amount));
  // expected = real costs so far + the usual price of any main part not entered yet
  const miss = visaMiss(o);
  const B = balances(), ps = payStatus(o, B);
  return { c, exp: r2(c.net - miss), miss, paid: ps.paid, rem: ps.rem, ps, days: daysSince(o.date) ?? 0 };
}
async function saveVisa(o, msg) {
  vSummary(o); const c = calcOp(o);
  o.calc = { saleE: c.saleE, costE: c.costE, profit: c.profit, commT: c.commT, net: c.net, sale: c.sale, cost: c.cost, comms: c.comms };
  stampStaff(o); o.updatedAt = Date.now(); o.updatedBy = S.email;
  const { id, ...data } = o;
  await api.commit([{ col: "ops", id, data: clean(data) }]);
  S.ops = S.ops.filter(x => x.id !== id).concat([{ id, ...clean(data) }]);
  if (msg) toast(msg);
}
// open a visa with one field (the name); everything else can be added later
function newVisaModal() {
  modal(`<h2>🛂 تأشيرة سعودي سياحية جديدة</h2>
  <label>اسم صاحب التأشيرة *</label><input id="vn" autocomplete="off">
  <div class="grid g2"><div><label>الموبايل</label><input id="vm" inputmode="tel"></div><div><label>سعر البيع (اختياري)</label><input id="vs" inputmode="decimal"></div>
  <div><label>حساب العميل (لو غير صاحب التأشيرة)</label>${pickerHTML("vcust", "", "customer,company,supplier", "سيبه فاضي = نفس الاسم")}</div>
  <div><label>الموظف اللي باع</label><select id="vsel">${staffOpts(myStaff()?.id || "", "🏢 الشركة")}</select></div></div><br>
  <div class="row"><button class="btn" id="vok">فتح التأشيرة</button><button class="btn g" id="vx">إلغاء</button></div>`, (m, close) => {
    $("#vx", m).onclick = close; $("#vn", m).focus();
    let busy = false;
    $("#vok", m).onclick = async () => {
      if (busy) return;
      const name = $("#vn", m).value.trim(), phone = $("#vm", m).value.replace(/\s/g, ""), sale = num($("#vs", m).value);
      if (!name) return toast("اكتب الاسم");
      busy = true;
      try {
        const ci = $("[name=vcust]", m); if (!ci.value.trim()) { ci.value = name; ci.dataset.id = ""; }
        await createPending(m, () => phone);
        const cust = pid(ci), id = api.newId("ops");
        const o = { id, type: "svisa", date: today(), customer: cust, details: { pax: name, mobile: phone }, sales: sale ? [{ acc: cust, cur: "EGP", amount: sale, note: "" }] : [], costs: [], comms: [], pays: [], splits: [], staffId: $("#vsel", m).value, barcode: false, vstage: "new", status: "open", closedDate: "", saleRate: sarRate() || "", buyRate: sarRate() || "", files: [], commIds: [], createdAt: Date.now(), createdBy: S.email };
        o.no = await api.nextNo("op");
        await saveVisa(o, "✅ اتفتحت التأشيرة " + o.no); close(); location.hash = "#/visa/" + id;
      } catch (e) { toast(e.message); busy = false; }
    };
  });
}
let visF = "open";
function viewVisas() {
  const L = S.ops.filter(o => o.type === "svisa" && (visF === "all" || (visF === "open" ? o.status !== "closed" : o.status === "closed"))).sort(byNew);
  const F = L.map(o => ({ o, f: visaFig(o) }));
  const sum = k => r2(F.reduce((s, x) => s + k(x), 0));
  $("#view").innerHTML = `<div class="row"><h1>🛂 التأشيرات السعودي</h1><span class="sp"></span><div class="tabs" id="vf" style="margin:0">${[["open", "المفتوحة"], ["closed", "المقفولة"], ["all", "الكل"]].map(([k, t]) => `<button data-k="${k}" class="${visF === k ? "on" : ""}">${t}</button>`).join("")}</div><button class="btn o" id="vnew">+ تأشيرة جديدة</button></div>
  <div class="grid g4"><div class="stat"><span>العدد</span><b>${L.length}</b></div><div class="stat"><span>${visF === "closed" ? "الربح" : "الربح المتوقع"}</span><b class="pos">${N(sum(x => x.o.status === "closed" ? x.f.c.net : x.f.exp))} ج</b></div><div class="stat"><span>الباقي على العملاء</span><b class="neg">${N(sum(x => Math.max(0, x.f.rem.EGP)))} ج</b></div>
   <div class="stat"><span>متوسط التكلفة للربح المتوقع</span><div class="row" style="gap:4px;flex-wrap:nowrap"><small>تأشيرة</small><input id="vdb" inputmode="decimal" style="width:80px" value="${visaDef().base}"><small>باركود</small><input id="vdr" inputmode="decimal" style="width:80px" value="${visaDef().bar}"><button class="btn g sm" id="vdS">حفظ</button></div></div></div><br>
  ${L.length ? `<div class="tw"><table><tr><th>رقم</th><th>الاسم</th><th>المرحلة</th><th>باركود</th><th>من</th><th>البيع</th><th>التكلفة</th><th>الربح</th><th>باقي على العميل</th><th>البائع</th></tr>
  ${F.map(({ o, f }) => `<tr class="cl" data-v="${o.id}"><td class="n">${esc(o.no)}</td><td><b>${esc(o.details?.pax || accName(o.customer))}</b><br><small class="mut n">${esc(o.details?.mobile || "")}</small></td><td>${stageTxt(o)}${o.status === "closed" ? ` <span class="tag closed">مقفولة</span>` : ""}</td><td>${hasBar(o) ? "✓" : "—"}</td>
   <td>${o.status === "closed" ? "" : `<span class="tag ${f.days > 20 ? "late" : f.days > 7 ? "open" : "closed"}">${f.days} يوم</span>`}</td><td>${N(f.c.saleE)}</td><td>${N(f.c.costE)}</td><td>${o.status === "closed" ? N(f.c.net, f.c.net < 0 ? "neg" : "pos") : `<span style="color:#a35d00">${fmt(f.exp)}</span><br><small class="mut">متوقع</small>`}</td><td>${f.rem.EGP > 0.01 ? N(f.rem.EGP, "neg") : `<span class="mut">—</span>`}</td><td>${esc(staffBy(o.staffId)?.name || "الشركة")}</td></tr>`).join("")}</table></div>` : `<p class="mut">مفيش تأشيرات</p>`}`;
  $("#vnew").onclick = newVisaModal;
  $("#vdS").onclick = () => saveSettings({ visaCost: num($("#vdb").value), barcodeCost: num($("#vdr").value) }).then(() => { toast("اتحفظ"); viewVisas(); }).catch(e => toast(e.message));
  $("#vf").onclick = e => { const b = e.target.closest("button"); if (!b) return; visF = b.dataset.k; viewVisas(); };
  $$("[data-v]").forEach(r => r.onclick = () => location.hash = "#/visa/" + r.dataset.v);
}
function viewVisa(id) {
  const o0 = S.ops.find(x => x.id === id); if (!o0) { $("#view").innerHTML = `<p>التأشيرة مش موجودة. <a href="#/visas">رجوع</a></p>`; return; }
  const o = JSON.parse(JSON.stringify(o0)), f = visaFig(o), closed = o.status === "closed", d = visaDef();
  const exec = (o.splits || []).find(s => s.role === "exec") || (o.splits || [])[0] || {};
  const costRows = (o.costs || []).map((l, i) => ({ l, i })).sort((a, b) => Object.keys(VPARTS).indexOf(a.l.part || "other") - Object.keys(VPARTS).indexOf(b.l.part || "other"));
  const has = p => (o.costs || []).some(l => l.part === p);
  const sale = (o.sales || [])[0], multi = vCount(o) > 1, FS = fStages(o), allRej = !activeFiles(o).length;
  // which refund to take now: single visa → its stage; several → the first file marked "refunded" and not settled yet
  const rf = multi ? (FS.map((st, i) => ({ st, f: i + 1 })).find(x => x.st === "refunded" && !fRefDone(o, x.f)) || {}).f || 0 : (o.vstage === "refunded" ? 1 : 0);
  const fl = l => num(l.file) || 1, ofF = l => !multi || fl(l) === rf;
  $("#view").innerHTML = `<div class="row"><a href="#/ops">← العمليات</a><h1 style="margin:0 8px">🛂 ${esc(o.details?.pax || accName(o.customer))}${vCount(o) > 1 ? ` <small class="mut">(${vCount(o)} تأشيرات)</small>` : ""}</h1><span class="n mut">${esc(o.no)} · ${esc(o.details?.mobile || "")}</span>${closed ? `<span class="tag closed">مقفولة ${esc(o.closedDate)}</span>` : `<span class="tag open">مفتوحة من ${f.days} يوم</span>`}<span class="sp"></span><a class="btn" href="#/op/${o.id}/edit">✏️ تعديل الكل</a><a class="btn g sm" href="#/acc/${o.customer}">حساب العميل</a><button class="btn g sm" id="vnote">💬 منشن موظف</button></div>
  ${opNotesHTML(o.id)}
  <div class="card vcard">
   <div class="grid g4">
    <div class="stat"><span>البيع</span><b>${N(f.c.saleE)} ج</b></div>
    <div class="stat"><span>التكلفة لحد دلوقتي</span><b class="neg">${N(f.c.costE)} ج</b>${!closed && f.miss ? `<small class="mut">+ متوقع ${fmt(f.miss)} لسه متسجلش</small>` : ""}</div>
    ${!closed && allRej ? `<div class="stat"><span>الربح</span><b style="color:#a35d00;font-size:18px">بيتحدد بعد الاسترداد</b><small class="mut">التأشيرة ${VSTAGES[o.vstage] || ""} — الربح هيتحسب لما الفلوس ترجع وتحدد هترجّع للعميل كام</small></div>` : `<div class="stat"><span>${closed ? "الربح" : "الربح المتوقع"}</span><b class="${(closed ? f.c.net : f.exp) < 0 ? "neg" : "pos"}">${N(closed ? f.c.net : f.exp)} ج</b>${!closed ? `<small class="mut">الفعلي لحد دلوقتي ${fmt(f.c.net)}</small>` : ""}</div>`}
    <div class="stat"><span>العميل دفع</span><b class="pos">${N(f.paid.EGP)} ج</b>${f.rem.EGP > 0.01 ? `<small class="neg">باقي عليه ${fmt(f.rem.EGP)}</small>` : f.c.saleE ? `<small class="pos">خالص ✓</small>` : ""}</div>
   </div><br>
   <div class="grid g4">
    <div><label>المرحلة${multi ? " (لكل ملف)" : ""}</label>${multi ? FS.map((st, i) => `<div class="row" style="gap:4px;flex-wrap:nowrap;margin-bottom:4px"><small style="min-width:42px">ملف ${i + 1}</small><select class="vfst" data-f="${i + 1}" ${fRefDone(o, i + 1) ? "disabled" : ""}>${Object.entries(VSTAGES).map(([k, t]) => `<option value="${k}" ${st === k ? "selected" : ""}>${t}</option>`).join("")}</select>${fRefDone(o, i + 1) ? `<small class="pos">✓ اترد</small>` : ""}</div>`).join("") : `<select id="vst">${Object.entries(VSTAGES).map(([k, t]) => `<option value="${k}" ${o.vstage === k ? "selected" : ""}>${t}</option>`).join("")}</select>`}</div>
    <div><label>سعر البيع</label><div class="row" style="gap:4px;flex-wrap:nowrap"><input id="vsale" inputmode="decimal" value="${sale ? num(sale.amount) : ""}" placeholder="لسه متحددش"><button class="btn g sm" id="vsaleS">حفظ</button></div><div class="row" style="gap:6px;margin-top:6px;flex-wrap:nowrap"><select id="vcnt" style="width:auto">${[1, 2, 3, 4, 5].map(i => `<option value="${i}" ${vCount(o) === i ? "selected" : ""}>${i} تأشيرة</option>`).join("")}</select><select id="vbarn" style="width:auto">${[0, 1, 2, 3, 4, 5].map(i => `<option value="${i}" ${barN(o) === i ? "selected" : ""}>${i ? i + " باركود" : "من غير باركود"}</option>`).join("")}</select></div></div>
    <div><label>البائع (الربح في تارجته)</label><select id="vsel">${staffOpts(o.staffId, "🏢 الشركة")}</select></div>
    <div><label>منفذ التأشيرة ونصيبه</label><div class="row" style="gap:4px;flex-wrap:nowrap"><select id="vex" style="min-width:90px">${staffOpts(exec.sid || "", "— مفيش —")}</select><select id="vexm" style="width:auto"><option value="profit">%</option><option value="fixed" ${exec.mode === "fixed" ? "selected" : ""}>ثابت</option></select><input id="vexv" inputmode="decimal" style="width:70px" value="${exec.value ? Math.abs(exec.value) : ""}"></div></div>
   </div>
  </div>
  ${!closed && rf ? (() => { const en = (o.costs || []).find(l => l.part === "enjaz" && ofF(l)) || (o.costs || []).find(l => l.part !== "refund" && ofF(l)) || {}; const bars = (o.costs || []).filter(l => l.part === "barcode" && ofF(l)); return `<div class="card vcard" style="border:2px solid #c0392b"><h2 style="margin-top:0">↩ الاسترداد — ${multi ? `ملف ${rf} اتلغى والفلوس رجعت` : "التأشيرة اتلغت والفلوس رجعت"}</h2>
   ${bars.length ? `<p style="font-size:13px">✓ الباركود${multi ? ` بتاع ملف ${rf}` : ""} (${fmt(bars.reduce((s2, l) => s2 + num(l.amount), 0))} ج) هيترجع بالكامل على نفس الحساب اللي اتسدد منه — اكتب تحت استرداد الإنجاز بس.</p>` : ""}
   <p class="mut" style="font-size:13px">أول ما فلوس الاسترداد ترجع اكتب المبلغ اللي رجع، والمبلغ اللي هيرجع للعميل. الفرق هيبقى ربح (أو خسارة) ينزل في تارجت البائع والمنفذ بنفس النسب${multi ? "، وباقي الملفات بتكمل عادي." : "، والعملية هتتقفل."}</p>
   <div class="grid g4"><div><label>رجع كام</label><div class="row" style="gap:4px;flex-wrap:nowrap"><input id="rfa" inputmode="decimal" placeholder="مثلاً 5000"><select id="rfcur" style="width:auto"><option value="EGP">ج</option><option value="SAR" ${en.cur === "SAR" ? "selected" : ""}>ر</option></select></div>
   <div id="rfrw" style="${en.cur === "SAR" ? "" : "display:none"}"><label style="margin-top:6px">المعامل اللي رجع بيه</label><input id="rfrate" inputmode="decimal" value="${num(en.rate) || sarRate() || ""}"></div></div>
   <div><label>رجع على حساب</label>${pickerHTML("rfacc", en.acc || "", "supplier,cash,bank,custody,partner,company,customer", "")}</div>
   <div><label>هنرجّع للعميل كام</label><input id="rfc" inputmode="decimal" placeholder="مثلاً 4500"></div>
   <div><label>اتدفعله من (اختياري)</label>${pickerHTML("rfpay", "", "cash,bank,custody", "سيبها لو لسه مدفعتلوش")}</div></div>
   <div id="rfsum" class="mut" style="margin:8px 0"></div>
   <button class="btn" id="rfok" style="background:#1d7a3a">✔ الاسترداد رجع${multi ? ` — ملف ${rf}` : " — اقفل العملية"}</button></div>`; })() : ""}
  <div class="card vcard"><h2 style="margin-top:0">التكاليف</h2>
   ${costRows.length ? `<table><tr><th>البند</th><th>سددنا من / لـ</th><th>المبلغ</th><th>التاريخ</th><th></th></tr>${costRows.map(({ l, i }) => `<tr><td><b>${VPARTS[l.part] || VPARTS.other}${l.file && vCount(o) > 1 ? ` — ملف ${l.file}` : ""}</b>${l.note ? `<br><small class="mut">${esc(l.note)}</small>` : ""}</td><td>${esc(accName(l.acc))}</td><td>${N(Math.abs(num(l.amount)), l.part === "refund" ? "pos" : "")} ${l.cur === "SAR" ? `ر <small class="mut">× ${fmt(num(l.rate) || num(o.buyRate) || sarRate())} = ${fmt(Math.abs(num(l.amount)) * (num(l.rate) || num(o.buyRate) || sarRate()))} ج</small>` : "ج"}</td><td class="n">${esc(l.date || "")}</td><td>${closed ? "" : `<button class="btn red sm" data-rc="${i}">✕</button>`}</td></tr>`).join("")}</table>` : `<p class="mut">لسه مفيش تكاليف — المتوقع: تأشيرة (موعد + إنجاز) ${fmt(d.base)}${hasBar(o) ? ` + باركود ${fmt(d.bar)}` : ""}</p>`}
   ${closed ? "" : `<div class="row vadd" style="gap:6px;margin-top:10px;align-items:flex-start"><select id="cp" style="width:auto">${Object.entries(VPARTS).filter(([k]) => k !== "barcode" || hasBar(o)).map(([k, t]) => `<option value="${k}" ${k === (!has("appt") ? "appt" : (o.costs || []).filter(l => l.part === "enjaz").length < vCount(o) ? "enjaz" : (o.costs || []).filter(l => l.part === "barcode").length < barN(o) ? "barcode" : "other") ? "selected" : ""}>${t}</option>`).join("")}</select>${vCount(o) > 1 ? `<select id="cfile" style="width:auto">${Array.from({ length: vCount(o) }, (_, i) => `<option value="${i + 1}">ملف ${i + 1}</option>`).join("")}</select>` : ""}
    <div style="flex:2;min-width:160px">${pickerHTML("cacc", "", "supplier,cash,bank,custody,partner,company,customer", "سددنا من مين / لمين…")}</div><input id="ca" inputmode="decimal" placeholder="المبلغ" style="width:100px"><select id="cc" style="width:auto"><option value="EGP">ج</option><option value="SAR">ر</option></select><input id="crt" inputmode="decimal" placeholder="المعامل" title="سعر الريال بالمصري" style="width:80px;display:none" value="${sarRate() || ""}"><input id="cn" placeholder="ملاحظة" style="flex:1;min-width:90px"><button class="btn" id="cadd">+ إضافة</button></div>
   <small class="mut">اختار الخزنة أو العهدة لو اتدفعت منها، أو اسم المورد / الشخص لو هو اللي سدد عننا (بتنزل عليه "له").</small>`}
  </div>
  <div class="card vcard"><h2 style="margin-top:0">دفعات العميل</h2>
   ${(o.pays || []).length ? `<table><tr><th>من</th><th>دخلت في</th><th>المبلغ</th><th>التاريخ</th><th></th></tr>${o.pays.map((p, i) => `<tr><td>${esc(accName(p.from))}</td><td>${esc(accName(p.to))}</td><td>${N(p.amount)} ${p.cur === "SAR" ? "ر" : "ج"}</td><td class="n">${esc(p.date || o.date)}</td><td>${closed ? "" : `<button class="btn red sm" data-rp="${i}">✕</button>`}</td></tr>`).join("")}</table>` : `<p class="mut">لسه مفيش دفعات جوه العملية${f.paid.EGP ? " (فيه سداد من تحويلات منفصلة)" : ""}</p>`}
   ${closed ? "" : `<div class="row" style="gap:6px;margin-top:10px;align-items:flex-start"><div style="flex:2;min-width:160px">${pickerHTML("pto", "", "cash,bank,custody", "دخلت في أنهي خزنة / حساب…")}</div><input id="pa" inputmode="decimal" placeholder="المبلغ" style="width:110px"><button class="btn" id="padd">+ دفعة</button></div>`}
  </div>
  <div class="row">${closed ? `<button class="btn g" id="vro">إعادة فتح</button><button class="btn o" id="vref">↩ استرداد بعد القفل</button>` : `<button class="btn" id="vclose" style="background:#1d7a3a">✔ قفل العملية ونزول الربح</button>`}<span class="sp"></span><a class="btn g sm" href="#/op/${o.id}/full">عرض كعملية</a><button class="btn red sm" id="vdel">حذف</button></div>`;
  const save = (msg) => saveVisa(o, msg).then(() => viewVisa(id)).catch(e => toast(e.message));
  const reSplit = () => { const sid = $("#vex").value, v = num($("#vexv").value); o.splits = sid && v ? [{ sid, mode: $("#vexm").value, value: v, role: "exec" }] : []; };
  if ($("#vst")) $("#vst").onchange = e => { o.vstage = e.target.value; save("اتحفظت المرحلة"); };
  $$(".vfst").forEach(sel => sel.onchange = () => {
    const f = +sel.dataset.f, F = fStages(o); F[f - 1] = sel.value; o.fst = F;
    // no refund recorded yet for this file → clear any old "refunded" flag so the refund box shows up
    const hasRef = (o.costs || []).some(l => l.part === "refund" && (num(l.file) || 1) === f) || (o.pays || []).some(p => /رد للعميل/.test(p.note || "") && new RegExp("ملف " + f + "$").test(p.note || ""));
    if (o.fref && o.fref[f] && (sel.value !== "refunded" || !hasRef)) { o.fref = { ...o.fref }; delete o.fref[f]; }
    save(`اتحفظت مرحلة ملف ${f}`);
  });
  $("#vcnt").onchange = e => { const prev = vCount(o), pb = barN(o); const F = fStages(o); o.vcount = +e.target.value; o.fst = Array.from({ length: o.vcount }, (_, i) => F[i] || F[0] || "new"); o.barCount = pb === prev ? o.vcount : Math.min(pb, o.vcount); o.barcode = o.barCount > 0; o.noBarcode = !o.barcode; save("اتحفظ عدد التأشيرات"); };
  $("#vbarn").onchange = e => { o.barCount = +e.target.value; o.barcode = o.barCount > 0; o.noBarcode = !o.barcode; save("اتحفظ عدد الباركود"); };
  $("#vsel").onchange = e => { o.staffId = e.target.value; save("اتحفظ البائع"); };
  ["vex", "vexm"].forEach(x => $("#" + x).onchange = () => { reSplit(); if ($("#vex").value && !num($("#vexv").value)) return; save("اتحفظ نصيب المنفذ"); });
  $("#vexv").onchange = () => { reSplit(); save("اتحفظ نصيب المنفذ"); };
  $("#vsaleS").onclick = () => { const v = num($("#vsale").value); o.sales = v ? [{ acc: o.customer, cur: "EGP", amount: v, note: "" }] : []; save("اتحفظ سعر البيع"); };
  if ($("#cc")) $("#cc").onchange = () => { $("#crt").style.display = $("#cc").value === "SAR" ? "" : "none"; };
  if ($("#cadd")) $("#cadd").onclick = async () => {
    const part = $("#cp").value, a = num($("#ca").value), i = $("[name=cacc]"), cur = $("#cc").value, rate = num($("#crt").value);
    if (!a) return toast("اكتب المبلغ"); if (!i.value.trim()) return toast("اكتب سددنا من مين");
    if (cur === "SAR" && !rate) return toast("اكتب المعامل (سعر الريال بالمصري)");
    try { await createPending($(".vadd")); } catch (e) { return toast(e.message); }
    const acc = pid(i); if (!acc) return toast("اختار الحساب");
    const file = $("#cfile") ? +$("#cfile").value : 1;
    o.costs = (o.costs || []).concat([{ part, ...(["enjaz", "barcode"].includes(part) ? { file } : {}), acc, cur, ...(cur === "SAR" ? { rate } : {}), amount: part === "refund" ? -Math.abs(a) : Math.abs(a), note: $("#cn").value.trim(), date: today(), by: S.email }]);
    if (part === "barcode") { o.barcode = true; o.noBarcode = false; o.barCount = Math.max(barN(o), (o.costs || []).filter(l => l.part === "barcode").length); }
    save(`اتضاف ${VPARTS[part]} ${fmt(a)}`);
  };
  $$("[data-rc]").forEach(b => b.onclick = () => {
    if (!confirm("تمسح البند ده؟")) return;
    const [l] = o.costs.splice(+b.dataset.rc, 1);
    if (l && l.part === "refund") {
      // undoing a refund: unlock that file and put back what was returned to the customer
      const f = num(l.file) || 1, info = (o.frefInfo || {})[f];
      if (o.fref) { o.fref = { ...o.fref }; delete o.fref[f]; }
      if (info && info.toCust && (o.sales || [])[0]) { o.sales[0] = { ...o.sales[0], amount: r2(num(o.sales[0].amount) + info.toCust) }; o.custRefund = r2(Math.max(0, num(o.custRefund) - info.toCust)); }
      if (o.frefInfo) { o.frefInfo = { ...o.frefInfo }; delete o.frefInfo[f]; }
      if (!(o.costs || []).some(x => x.part === "refund")) { if (o.saleOrig && (o.sales || [])[0]) o.sales[0] = { ...o.sales[0], amount: o.saleOrig }; delete o.saleOrig; o.custRefund = 0; o.fref = {}; o.frefInfo = {}; }
    }
    save("اتمسح");
  });
  if ($("#padd")) $("#padd").onclick = () => {
    const a = num($("#pa").value), to = pid($("[name=pto]")); if (!a) return toast("اكتب المبلغ"); if (!to) return toast("اختار الخزنة من القايمة");
    o.pays = (o.pays || []).concat([{ from: o.customer, to, cur: "EGP", amount: a, date: today(), note: "دفعة تأشيرة" }]);
    if (SET().visaPayTo !== to) saveSettings({ visaPayTo: to }).catch(() => { });
    save(`اتسجلت دفعة ${fmt(a)}`);
  };
  $$("[data-rp]").forEach(b => b.onclick = () => { if (!confirm("تمسح الدفعة دي؟")) return; o.pays.splice(+b.dataset.rp, 1); save("اتمسحت"); });
  const barRef = () => (o.costs || []).filter(l => l.part === "barcode" && num(l.amount) && ofF(l)).map(l => ({ part: "refund", ...(multi ? { file: rf } : {}), acc: l.acc, cur: l.cur, ...(l.cur === "SAR" ? { rate: num(l.rate) || num(o.buyRate) || sarRate() } : {}), amount: -Math.abs(num(l.amount)), note: "استرداد الباركود بالكامل", date: today(), by: S.email }));
  if ($("#rfok")) {
    const calcR = () => {
      const back = num($("#rfa").value), toCust = num($("#rfc").value), saleNow = num((o.sales || [])[0]?.amount), rcur = $("#rfcur").value, rrate = num($("#rfrate").value);
      const t = JSON.parse(JSON.stringify(o)); t.sales = saleNow ? [{ acc: o.customer, cur: "EGP", amount: r2(saleNow - toCust) }] : []; t.costs = (t.costs || []).concat(back ? [{ part: "refund", acc: "x", cur: rcur, rate: rrate, amount: -back }] : [], barRef());
      const c = calcOp(t); $("#rfsum").innerHTML = `البيع بعد الرد ${fmt(saleNow - toCust)} − التكلفة بعد الاسترداد ${fmt(c.costE)} = <b class="${c.net < 0 ? "neg" : "pos"}">${c.net < 0 ? "خسارة" : "ربح"} ${fmt(Math.abs(c.net))} ج</b>`; return { back, toCust, saleNow, rcur, rrate };
    };
    $$("#rfa,#rfc,#rfrate").forEach(i => i.oninput = calcR); $("#rfcur").onchange = () => { $("#rfrw").style.display = $("#rfcur").value === "SAR" ? "" : "none"; calcR(); }; calcR();
    $("#rfok").onclick = async () => {
      const { back, toCust, saleNow, rcur, rrate } = calcR();
      if (back && rcur === "SAR" && !rrate) return toast("اكتب المعامل اللي رجع بيه الريال");
      if (!back && !confirm("مكتبتش مبلغ رجع. تكمل؟")) return;
      if (toCust > saleNow) return toast("اللي هيرجع للعميل أكبر من سعر البيع");
      try { await createPending($("#view")); } catch (e) { return toast(e.message); }
      const racc = pid($("[name=rfacc]")), pay = pid($("[name=rfpay]"));
      if (back && !racc) return toast("اختار الحساب اللي رجع عليه الاسترداد");
      const tag = multi ? ` ملف ${rf}` : "";
      o.costs = (o.costs || []).concat(back ? [{ part: "refund", ...(multi ? { file: rf } : {}), acc: racc, cur: rcur, ...(rcur === "SAR" ? { rate: rrate } : {}), amount: -back, note: "استرداد بعد الرفض" + tag, date: today(), by: S.email }] : [], barRef());
      if (toCust) { const prev = Object.keys(o.frefInfo || {}).length ? num(o.custRefund) : 0; o.saleOrig = prev ? (o.saleOrig || saleNow) : saleNow; o.custRefund = r2(prev + toCust); o.sales = [{ acc: o.customer, cur: "EGP", amount: r2(saleNow - toCust), note: `بعد رد ${fmt(o.custRefund)} للعميل` }]; }
      if (toCust && pay) o.pays = (o.pays || []).concat([{ from: pay, to: o.customer, cur: "EGP", amount: toCust, date: today(), note: "رد للعميل" + tag }]);
      if (multi) { o.fref = { ...(o.fref || {}), [rf]: true }; o.frefInfo = { ...(o.frefInfo || {}), [rf]: { back, toCust, at: Date.now() } }; }
      // close when nothing is left: single visa, or every file refunded
      const left = multi ? fStages(o).some((st, i) => !(st === "refunded" && (i + 1 === rf || fRefDone(o, i + 1)))) : false;
      if (!left) { o.status = "closed"; o.closedDate = today(); save("✅ اتسجل الاسترداد واتقفلت العملية"); }
      else save(`✅ اتسجل استرداد${tag} — باقي الملفات لسه مفتوحة`);
    };
  }
  if ($("#vclose")) $("#vclose").onclick = () => {
    const c = calcOp(o), pend = rejPend(o);
    if (pend.length && !confirm(`${multi ? `ملف ${pend.map(x => x.f).join(" و ")}` : "التأشيرة"} لسه مرفوض/مستني استرداد. تقفل العملية من غير ما تسجل الاسترداد؟`)) return;
    if (!c.saleE && !confirm("مفيش سعر بيع. تقفلها كده؟")) return;
    if (!has("appt") && !has("enjaz") && !confirm("لسه متسجلش تكلفة الموعد أو الإنجاز. تقفلها كده؟")) return;
    if (!confirm(`قفل التأشيرة بربح ${fmt(c.net)} ج${f.rem.EGP > 0.01 ? ` (والعميل لسه عليه ${fmt(f.rem.EGP)})` : ""}؟`)) return;
    o.status = "closed"; o.closedDate = today(); save("✅ اتقفلت ونزل الربح " + fmt(c.net));
  };
  if ($("#vro")) $("#vro").onclick = () => { if (!confirm("إعادة فتح التأشيرة؟ الربح هيتشال من الحسابات لحد ما تقفلها تاني.")) return; o.status = "open"; o.closedDate = ""; save("اتفتحت تاني"); };
  if ($("#vref")) $("#vref").onclick = () => shopModal({ note: `استرداد تأشيرة ${o.no} ${o.details?.pax || ""}`.trim(), staffId: o.staffId || "", splits: o.splits || [] });
  $("#vnote").onclick = () => noteModal(o); bindOpNotes();
  $("#vdel").onclick = async () => { if (!confirm(`حذف التأشيرة ${o.no}؟ (تقدر ترجعها من سجل التعديلات)`)) return; try { await api.commit([{ col: "ops", id: o.id, del: true }]); toast("اتحذفت"); location.hash = "#/ops"; } catch (e) { toast(e.message); } };
}

/* ---------- full Saudi visa form (new + edit) — opened from "عملية جديدة" when the type is تأشيرة سياحية السعودية ---------- */
function viewVisaForm(op) {
  const isNew = !op?.id;
  const o = op?.id ? JSON.parse(JSON.stringify(op)) : { type: "svisa", date: today(), details: {}, sales: [], costs: [], pays: [], splits: [], barcode: true, vstage: "new", status: "open", staffId: myStaff()?.id || "" };
  const exec = (o.splits || []).find(s => s.role === "exec") || (o.splits || [])[0] || {};
  const sale = (o.sales || [])[0];
  const costs = (o.costs || []).length ? o.costs : [{ part: "appt" }, { part: "enjaz", file: 1 }];
  const fileOpts = (n, sel) => Array.from({ length: 5 }, (_, i) => `<option value="${i + 1}" ${+sel === i + 1 ? "selected" : ""}>ملف ${i + 1}</option>`).join("");
  const d = visaDef();
  const costRow = (l = {}) => `<div class="row vcr" style="gap:6px;margin-top:6px;align-items:flex-start;flex-wrap:wrap" data-date="${esc(l.date || "")}"><select name="cpart" style="width:auto">${Object.entries(VPARTS).map(([k, t]) => `<option value="${k}" ${(l.part || "other") === k ? "selected" : ""}>${t}</option>`).join("")}</select><select name="cfile" style="width:auto;${["enjaz", "barcode"].includes(l.part) ? "" : "display:none"}">${fileOpts(5, l.file || 1)}</select>
    <div style="flex:2;min-width:170px">${pickerHTML("cacc", l.acc || "", "supplier,cash,bank,custody,partner,company,customer", "سددنا من مين…")}</div><input name="camt" inputmode="decimal" placeholder="المبلغ" style="width:110px" value="${l.amount ? Math.abs(num(l.amount)) : ""}"><select name="ccur" style="width:auto"><option value="EGP">ج</option><option value="SAR" ${l.cur === "SAR" ? "selected" : ""}>ر</option></select><input name="crate" inputmode="decimal" placeholder="المعامل" title="سعر الريال بالمصري" style="width:80px;${l.cur === "SAR" ? "" : "display:none"}" value="${num(l.rate) || (l.cur === "SAR" ? num(o.buyRate) : 0) || sarRate() || ""}"><input name="cnote" placeholder="ملاحظة" style="flex:1;min-width:90px" value="${esc(l.note || "")}"><button type="button" class="btn red sm" data-x>✕</button></div>`;
  const payRow = (p = {}) => `<div class="row vpr" style="gap:6px;margin-top:6px;align-items:flex-start;flex-wrap:wrap"><div style="flex:2;min-width:170px">${pickerHTML("pto", p.to || "", "cash,bank,custody", "دخلت في أنهي خزنة…")}</div><input name="pamt" inputmode="decimal" placeholder="المبلغ" style="width:110px" value="${p.amount ? num(p.amount) : ""}"><input name="pdate" type="date" style="width:auto" value="${esc(p.date || today())}"><button type="button" class="btn red sm" data-x>✕</button></div>`;
  $("#view").innerHTML = `<div id="dls">${datalists()}</div>
  <div class="row"><h1>${isNew ? "عملية جديدة" : "تعديل " + esc(o.no)}</h1><span class="sp"></span><a class="btn g" href="${isNew ? "#/ops" : "#/op/" + o.id}">إلغاء</a></div>
  <form id="vf" autocomplete="off" class="card">
   <div class="grid g4">
    <div><label>نوع العملية</label><select id="vtype">${Object.entries(TYPES).filter(([k]) => k !== "shop").map(([k, t]) => `<option value="${k}" ${k === "svisa" ? "selected" : ""}>${t}</option>`).join("")}</select></div>
    <div><label>التاريخ</label><input id="vdate" type="date" value="${esc(o.date)}"></div>
    <div><label>اسم صاحب التأشيرة *</label><input id="vn" value="${esc(o.details?.pax || "")}"></div>
    <div><label>الموبايل</label><input id="vm" inputmode="tel" value="${esc(o.details?.mobile || "")}"></div>
    <div><label>حساب العميل (لو غير صاحب التأشيرة)</label>${pickerHTML("vcust", o.customer || "", "customer,company,supplier", "")}</div>
    <div><label>سعر البيع (للعملية كلها)</label><input id="vs" inputmode="decimal" value="${sale ? num(sale.amount) : ""}"></div>
    <div><label>عدد التأشيرات</label><select id="vcnt">${[1, 2, 3, 4, 5].map(i => `<option value="${i}" ${vCount(o) === i ? "selected" : ""}>${i}</option>`).join("")}</select></div>
    <div><label>عدد الباركود</label><select id="vbarn">${[0, 1, 2, 3, 4, 5].map(i => `<option value="${i}" ${barN(o) === i ? "selected" : ""}>${i ? i + " باركود" : "من غير باركود"}</option>`).join("")}</select></div>
    <div><label>المرحلة</label><select id="vst">${Object.entries(VSTAGES).map(([k, t]) => `<option value="${k}" ${o.vstage === k ? "selected" : ""}>${t}</option>`).join("")}</select></div>
    <div><label>البائع (الربح في تارجته)</label><select id="vsel">${staffOpts(o.staffId, "🏢 الشركة")}</select></div>
    <div><label>منفذ التأشيرة</label><select id="vex">${staffOpts(exec.sid || "", "— مفيش —")}</select></div>
    <div><label>نصيب المنفذ</label><div class="row" style="gap:4px;flex-wrap:nowrap"><select id="vexm" style="width:auto"><option value="profit">% من الربح</option><option value="fixed" ${exec.mode === "fixed" ? "selected" : ""}>مبلغ ثابت</option></select><input id="vexv" inputmode="decimal" style="width:80px" value="${exec.value ? Math.abs(exec.value) : ""}"></div></div>
   </div>
   <h3>التكاليف <small class="mut">(أي بند تقدر تسيبه فاضي وتكمله بعدين)</small></h3><div id="vcosts">${costs.map(costRow).join("")}</div>
   <button type="button" class="btn g sm" id="vcadd" style="margin-top:6px">+ بند تكلفة</button>
   <h3>دفعات العميل</h3><div id="vpays">${(o.pays || []).map(payRow).join("")}</div>
   <button type="button" class="btn g sm" id="vpadd" style="margin-top:6px">+ دفعة</button>
   <div id="vsum" style="margin-top:14px;padding:12px 14px;border:1px solid #dfe5ef;border-radius:12px;background:#f7f9fd;font-size:15px;line-height:1.9"></div>
   <label class="chk" style="margin-top:10px"><input type="checkbox" id="vcl" ${o.status === "closed" ? "checked" : ""}> العملية خلصت — اقفلها ونزّل الربح</label>
   <br><button type="button" class="btn" id="vsave">حفظ</button>
  </form>`;
  const F = $("#vf");
  // make sure there's a row for every file's enjaz and barcode (empty rows are ignored on save)
  const addBar = () => {
    const n = +$("#vcnt").value, nb = +$("#vbarn").value;
    const have = p => $$("#vcosts [name=cpart]").filter(x => x.value === p).length;
    for (let k = have("enjaz"); k < n; k++) $("#vcosts").insertAdjacentHTML("beforeend", costRow({ part: "enjaz", file: k + 1 }));
    for (let k = have("barcode"); k < nb; k++) $("#vcosts").insertAdjacentHTML("beforeend", costRow({ part: "barcode", file: k + 1 }));
  };
  const read = () => {
    const sid = $("#vsel").value, ex = $("#vex").value, exv = num($("#vexv").value);
    const rows = $$("#vcosts .vcr").map(r => ({ part: r.querySelector("[name=cpart]").value, acc: pid(r.querySelector("[name=cacc]")), txt: r.querySelector("[name=cacc]").value.trim(), file: +r.querySelector("[name=cfile]").value || 1, amt: num(r.querySelector("[name=camt]").value), cur: r.querySelector("[name=ccur]").value, rate: num(r.querySelector("[name=crate]").value), note: r.querySelector("[name=cnote]").value.trim(), date: r.dataset.date || today() }));
    const pays = $$("#vpays .vpr").map(r => ({ to: pid(r.querySelector("[name=pto]")), txt: r.querySelector("[name=pto]").value.trim(), amount: num(r.querySelector("[name=pamt]").value), date: r.querySelector("[name=pdate]").value || today() }));
    return { sid, ex, exv, rows, pays, sale: num($("#vs").value) };
  };
  const sum = () => {
    const r = read(), tmp = { ...o, vcount: +$("#vcnt").value, barCount: +$("#vbarn").value, sales: r.sale ? [{ acc: "x", cur: "EGP", amount: r.sale }] : [], costs: r.rows.filter(x => x.amt).map(x => ({ part: x.part, file: x.file, acc: "y", cur: x.cur, ...(x.cur === "SAR" ? { rate: x.rate } : {}), amount: x.part === "refund" ? -x.amt : x.amt })), saleRate: sarRate(), buyRate: sarRate() };
    const c = calcOp(tmp), has = p => tmp.costs.some(l => l.part === p);
    tmp.vstage = $("#vst").value; const miss = visaMiss(tmp);
    const paid = r.pays.reduce((s, p) => s + p.amount, 0);
    if (VREJ.includes(tmp.vstage)) { $("#vsum").innerHTML = `<div>التأشيرة ${VSTAGES[tmp.vstage] || ""} — التكلفة المدفوعة <b>${fmt(c.costE)}</b> · الربح بيتحدد بعد الاسترداد · العميل دفع <b>${fmt(paid)}</b></div>`; return; }
    $("#vsum").innerHTML = `<div>البيع <b>${fmt(c.saleE)}</b> − التكلفة <b>${fmt(c.costE)}</b>${miss ? ` <small class="mut">(+ متوقع ${fmt(miss)} لسه متسجلش)</small>` : ""} = ${miss ? "ربح متوقع" : "الربح"} <b class="${c.net - miss < 0 ? "neg" : "pos"}">${fmt(r2(c.net - miss))} ج</b> · العميل دفع <b>${fmt(paid)}</b>${c.saleE - paid > 0.01 ? ` · باقي عليه <b class="neg">${fmt(c.saleE - paid)}</b>` : ""}</div>`;
  };
  F.addEventListener("input", () => { S.dirty = true; sum(); }); F.addEventListener("change", e => { if (e.target.name === "cpart") e.target.closest(".vcr").querySelector("[name=cfile]").style.display = ["enjaz", "barcode"].includes(e.target.value) ? "" : "none"; if (e.target.name === "ccur") { const ri = e.target.closest(".vcr").querySelector("[name=crate]"); ri.style.display = e.target.value === "SAR" ? "" : "none"; if (!ri.value) ri.value = sarRate() || ""; } sum(); });
  F.addEventListener("click", e => { const x = e.target.closest("[data-x]"); if (x) { x.closest(".row").remove(); sum(); } });
  let prevCnt = +$("#vcnt").value;
  $("#vcnt").onchange = () => { const n = +$("#vcnt").value, b = +$("#vbarn").value; if (b === prevCnt || b > n) $("#vbarn").value = Math.min(n, b === prevCnt ? n : b); prevCnt = n; addBar(); sum(); };
  $("#vbarn").onchange = () => { addBar(); sum(); };
  $("#vcadd").onclick = () => { $("#vcosts").insertAdjacentHTML("beforeend", costRow({ part: "other" })); };
  $("#vpadd").onclick = () => { $("#vpays").insertAdjacentHTML("beforeend", payRow()); };
  $("#vtype").onchange = e => { if (!isNew) { toast("نوع العملية مش بيتغير بعد الحفظ"); e.target.value = "svisa"; return; } S.draft = { type: e.target.value, date: $("#vdate").value || today(), status: "open", details: { pax: $("#vn").value.trim(), mobile: $("#vm").value.trim() }, sales: [{ cur: "EGP", amount: $("#vs").value }], costs: [{ cur: "EGP" }], comms: [], pays: [], files: [] }; S.dirty = false; viewOpForm(null); };
  addBar(); sum();
  let busy = false;
  $("#vsave").onclick = async () => {
    if (busy) return;
    const name = $("#vn").value.trim(), phone = $("#vm").value.replace(/\s/g, "");
    if (!name) return toast("اكتب اسم صاحب التأشيرة");
    let r = read();
    if (r.rows.some(x => x.amt && !x.txt)) return toast("كل تكلفة مكتوب مبلغها لازم يكون جنبها سددنا من مين");
    if (r.pays.some(p => p.amount && !p.txt)) return toast("اختار الخزنة اللي دخلت فيها الدفعة");
    busy = true; $("#vsave").textContent = "جاري الحفظ…";
    try {
      const ci = $("[name=vcust]"); if (!ci.value.trim()) { ci.value = name; ci.dataset.id = ""; }
      await createPending(F, i => i.name === "vcust" ? phone : "");
      r = read();
      if (r.pays.some(p => p.amount && !p.to)) throw new Error("اختار الخزنة من القايمة");
      const cust = pid(ci);
      o.date = $("#vdate").value || today(); o.customer = cust; o.details = { ...(o.details || {}), pax: name, mobile: phone };
      o.sales = r.sale ? [{ acc: cust, cur: "EGP", amount: r.sale, note: "" }] : [];
      if (r.rows.some(x => x.amt && x.cur === "SAR" && !x.rate)) throw new Error("اكتب المعامل لكل تكلفة بالريال");
      o.costs = r.rows.filter(x => x.amt && x.acc).map(x => ({ part: x.part, ...(["enjaz", "barcode"].includes(x.part) ? { file: x.file } : {}), acc: x.acc, cur: x.cur, ...(x.cur === "SAR" ? { rate: x.rate } : {}), amount: x.part === "refund" ? -x.amt : x.amt, note: x.note, date: x.date, by: S.email }));
      o.pays = r.pays.filter(p => p.amount && p.to).map(p => ({ from: cust, to: p.to, cur: "EGP", amount: p.amount, date: p.date, note: "دفعة تأشيرة" }));
      o.vcount = +$("#vcnt").value; o.barCount = Math.max(+$("#vbarn").value, o.costs.filter(l => l.part === "barcode" && num(l.amount) > 0).length); o.barcode = o.barCount > 0; o.noBarcode = !o.barcode; o.vstage = $("#vst").value;
      o.staffId = r.sid; o.splits = r.ex && r.exv ? [{ sid: r.ex, mode: $("#vexm").value, value: r.exv, role: "exec" }] : [];
      o.comms = o.comms || []; o.files = o.files || []; o.commIds = o.commIds || []; o.saleRate = o.saleRate || sarRate() || ""; o.buyRate = o.buyRate || sarRate() || "";
      const cl = $("#vcl").checked; o.closedDate = cl ? (o.status === "closed" && o.closedDate ? o.closedDate : today()) : ""; o.status = cl ? "closed" : "open";
      if (isNew) { o.id = api.newId("ops"); o.no = await api.nextNo("op"); o.createdAt = Date.now(); o.createdBy = S.email; }
      const to = o.pays[0]?.to; if (to && SET().visaPayTo !== to) saveSettings({ visaPayTo: to }).catch(() => { });
      await saveVisa(o, `✅ اتحفظت ${o.no}${cl ? " واتقفلت" : ""}`);
      S.dirty = false; location.hash = "#/op/" + o.id;
    } catch (e) { toast("لم يتم الحفظ: " + e.message); busy = false; $("#vsave").textContent = "حفظ"; }
  };
}

/* ---------- after a treasury closing: post every difference so the balances match what was counted ---------- */
function closeDiffModal(dif) {
  modal(`<h2>⚖️ تسجيل فروق التقفيل</h2><p class="mut" style="font-size:13px">التقفيل بيسجّل اللي اتعدّ بس. عشان رصيد كل خزنة يبقى زي الفعلي، الفرق لازم يتسجل زيادة أو عجز. اختار الفرق ده على مين (الشركة أو موظف ينزل في تارجته).</p>
  <div class="tw"><table><tr><th>الحساب</th><th>الفرق</th><th>على مين</th><th>بيان</th><th>تسجيل</th></tr>${dif.map((x, k) => `<tr data-k="${k}"><td><b>${esc(x.name)}</b></td><td>${N(x.d, x.d < 0 ? "neg" : "pos")} ${x.cur === "SAR" ? "ر" : "ج"} <small class="mut">${x.d < 0 ? "عجز" : "زيادة"}</small></td><td><select class="dsid">${staffOpts("", "🏢 الشركة")}</select></td><td><input class="dnote" value="فرق تقفيل الخزنة ${today()}"></td><td><input type="checkbox" class="don" checked></td></tr>`).join("")}</table></div><br>
  <div class="row"><button class="btn" id="dok">سجّل الفروق في الحسابات</button><button class="btn g" id="dx">مش دلوقتي</button></div>`, (m, close) => {
    $("#dx", m).onclick = () => { close(); viewClose(); };
    let busy = false;
    $("#dok", m).onclick = async () => {
      if (busy) return;
      if (dif.some(x => x.cur === "SAR") && !sarRate()) return toast("اكتب سعر الريال في الرئيسية الأول");
      busy = true; $("#dok", m).textContent = "جاري التسجيل…";
      try {
        const W = [];
        for (const r of $$("tr[data-k]", m)) {
          if (!r.querySelector(".don").checked) continue;
          const x = dif[+r.dataset.k], sid = r.querySelector(".dsid").value, note = r.querySelector(".dnote").value.trim();
          const id = api.newId("ops"), o = { type: "shop", date: today(), customer: "", sales: [{ acc: x.acc, cur: x.cur, amount: r2(x.d), note: (x.d > 0 ? "زيادة" : "عجز") + (note ? " — " + note : "") }], costs: [], comms: [], pays: [], splits: [], staffId: sid, details: { desc: note }, note, saleRate: x.cur === "SAR" ? sarRate() : "", buyRate: "", files: [] };
          const c = calcOp(o);
          o.calc = { saleE: c.saleE, costE: c.costE, profit: c.profit, commT: 0, net: c.net, sale: c.sale, cost: c.cost, comms: [] };
          o.status = "closed"; o.closedDate = today(); stampStaff(o);
          o.no = await api.nextNo("op"); o.createdAt = o.updatedAt = Date.now(); o.createdBy = o.updatedBy = S.email; o.commIds = [];
          W.push({ col: "ops", id, data: o });
        }
        if (W.length) await api.commit(W);
        toast(`✅ اتسجل ${W.length} فرق — الأرصدة اتظبطت`); close(); setTimeout(viewClose, 300);
      } catch (e) { toast(e.message); busy = false; $("#dok", m).textContent = "سجّل الفروق في الحسابات"; }
    };
  });
}

/* ====================================================================================
   💬 جروب الحسابات + المحاسب الذكي (chat.js). Staff post work like the WhatsApp group; the AI turns it into cards;
   full access (مروان / عبدالرحمن) opens a card → the normal form pre-filled → save = approved & recorded.
   Account settings (limit / priority / receiving / bank details / "needs his money") live on each account as cfg.
   ==================================================================================== */
const chatMe = () => ({ email: S.email, name: (S.role === "full" && myStaff()?.name) || S.user?.displayName || S.email.split("@")[0] });
function viewChat() {
  const v = $("#view");
  if (S.chatUI && v.querySelector(".tc")) return;
  const top = ($("#hdr")?.offsetHeight || 70) + 40;
  const mob = innerWidth < 760, hb = $("#hdr")?.getBoundingClientRect().bottom || 70;
  v.innerHTML = mob ? `<div id="chatRoot" style="position:fixed;left:0;right:0;bottom:0;top:${hb}px;z-index:15"></div>` : `<div id="chatRoot" style="--tc-top:${top}px"></div>`;
  if (mob) setTimeout(() => { const t = $("#chatRoot .tc"); if (t) { t.style.height = "100%"; t.style.minHeight = "0"; t.style.borderRadius = "0"; t.style.border = "0"; } }, 0);
  CH.markSeen(S.email); chatBadge(0);
  S.chatUI = CH.mountChat($("#chatRoot"), {
    store: api.chatStore, ai: CH.withClaude(!DEMO && CFG.claudeUrl, () => api.tokens(), (parts, opt) => api.ai(parts, opt), CFG.claudeModel || "haiku"), me: chatMe(), toast,
    canApprove: S.role === "full",
    headerBtn: S.role === "full" ? `<button data-tc-head>⚙️ إعدادات الحسابات</button>` : "",
    onHeader: chatSettings,
    onRule: async rule => {
      const cur = (S.meta?.aiRules?.text || "").trim(); if (cur.includes(rule)) return;
      const text = (cur ? cur + "\n" : "") + rule;
      await api.commit([{ col: "accMeta", id: "aiRules", data: { text, updatedAt: Date.now() }, merge: true }]);
      S.meta = { ...S.meta, aiRules: { ...(S.meta?.aiRules || {}), id: "aiRules", text } }; S.ctxSig = ""; chatCtxSoon();
    },
    approveHint: "",
    onApprove: m => {
      const att = m.img ? [{ name: "chat-" + m.id + ".jpg", data: m.img }] : [];
      S.chatFrom = m.card?.fromName || "";
      applyAI({ ...m.card.j, waId: "chat:" + m.id }, att);
    }
  });
  const onMsg = () => { if (location.hash.startsWith("#/chat")) CH.markSeen(S.email); };
  clearInterval(S.chatSeenT); S.chatSeenT = setInterval(onMsg, 5000);
}
// opened from the رحلات app: «راجع واعتمد» on a card → this opens the same card pre-filled in the form
async function viewApprove(id) {
  $("#view").innerHTML = `<p class="mut">بنفتح العملية للمراجعة…</p>`;
  try {
    const m = await api.chatStore.get(id);
    if (!m?.card) { toast("الكارت مش موجود"); location.hash = "#/chat"; return; }
    if (m.card.status !== "pending") { toast(m.card.status === "approved" ? "الكارت ده اتسجل قبل كده ✅" : "الكارت ده مش مستني اعتماد"); location.hash = "#/chat"; return; }
    const att = m.img ? [{ name: "chat-" + m.id + ".jpg", data: m.img }] : [];
    S.chatFrom = m.card.fromName || ""; S.backToRihlat = true;
    applyAI({ ...m.card.j, waId: "chat:" + m.id }, att);
  } catch (e) { $("#view").innerHTML = `<p class="warn">${esc(e.message)}</p>`; }
}
async function chatApproved(msgId, ref) {
  try { await CH.markApproved(api.chatStore, msgId, chatMe(), ref, S.chatFrom || ""); } catch (e) { toast("اتسجلت، بس الجروب ماتحدثش: " + e.message); }
  S.chatFrom = "";
  if (S.backToRihlat) { S.backToRihlat = false; setTimeout(() => { location.href = "../rihlat/#chat"; }, 1500); }
}
function chatBadge(n) { const a = $('#nav a[data-h="chat"]'); if (a) a.innerHTML = "💬 جروب الحسابات" + (n ? ` <span class="tag late">${n}</span>` : ""); }
function chatBadgeStart() {
  if (S.chatBadgeOn) return; S.chatBadgeOn = true;
  try { CH.watchUnread(api.chatStore, S.email, n => chatBadge(location.hash.startsWith("#/chat") ? 0 : n)); } catch (e) { }
}
// what staff browsers need for the AI: names only, no phones; balances only as "how full" each receiving account is
function chatCtxData() {
  const B = balances(), eg = id => B[id]?.EGP || 0;
  const accList = [...S.accounts].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)).slice(0, 350).map(a => `${a.name}|${a.kind}`);
  const det = c => ({ bank: c.bank || "", accNo: c.accNo || "", iban: c.iban || "", insta: c.insta || "" });
  const recv = S.accounts.filter(a => isMoney(a.kind) && a.cfg?.recv && num(a.cfg.limit) > 0).map(a => ({ name: a.name, pr: num(a.cfg.pr) || 5, lim: num(a.cfg.limit), fill: r2(Math.max(0, eg(a.id)) / num(a.cfg.limit)), ...det(a.cfg) }));
  const cred = S.accounts.filter(a => a.cfg?.need && eg(a.id) < 0).map(a => ({ name: a.name, owed: r2(-eg(a.id)), ...det(a.cfg) }));
  const staffEmails = {}; (S.staff || []).filter(x => x.email && !x.off).forEach(x => staffEmails[x.email.toLowerCase()] = x.name);
  const openOps = S.ops.filter(o => o.status !== "closed").sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 80).map(o => {
    const c = o.calc || calcOp(o), paid = (o.pays || []).filter(p => p.from === o.customer && (p.cur || "EGP") === "EGP").reduce((s, p) => s + num(p.amount), 0);
    return [o.no, TYPES[o.type] || "", o.details?.pax || "", accName(o.customer), r2(c.saleE || 0), r2(paid), r2((c.saleE || 0) - paid)].join("|");
  });
  const approvers = ["عبدالرحمن"].concat((S.users || []).filter(u => u.role === "full").map(u => staffBy(u.staffId)?.name || u.name || u.id.split("@")[0]));
  return { accList, recv, cred, openOps, approvers, staff: (S.staff || []).filter(x => !x.off).map(x => x.name), staffEmails, rules: (S.meta?.aiRules?.text || "").trim(), glossary: (S.meta?.aiTrain?.glossary || "").trim(), examples: (S.meta?.aiTrain?.examples || []).slice(0, 30) };
}
function chatCtxSoon() {
  if (S.role !== "full" || DEMO && !window.__ctxOn) return;
  clearTimeout(S.ctxT); S.ctxT = setTimeout(async () => {
    try { const d = chatCtxData(), sig = JSON.stringify(d); if (sig === S.ctxSig) return; await api.chatStore.saveCtx({ ...d, at: Date.now(), by: S.email }); S.ctxSig = sig; } catch (e) { console.warn("chat ctx", e); }
  }, 8000);
}
function chatSettings() {
  const B = balances(), money = S.accounts.filter(a => isMoney(a.kind)).sort((a, b) => (num(a.cfg?.pr) || 9) - (num(b.cfg?.pr) || 9) || a.name.localeCompare(b.name, "ar"));
  const others = S.accounts.filter(a => !isMoney(a.kind) && (a.cfg?.need || ["supplier", "partner", "company"].includes(a.kind) && (B[a.id]?.EGP || 0) < -1000)).sort((a, b) => (B[a.id]?.EGP || 0) - (B[b.id]?.EGP || 0)).slice(0, 60);
  const inp = (a, k, ph, w) => `<input data-a="${a.id}" data-k="${k}" value="${esc(a.cfg?.[k] ?? "")}" placeholder="${ph}" style="min-width:${w || 110}px">`;
  const det = a => `${inp(a, "bank", "البنك / المحفظة")}${inp(a, "accNo", "رقم الحساب")}${inp(a, "iban", "IBAN", 200)}${inp(a, "insta", "إنستاباي (رقم أو @)")}`;
  modal(`<h2>⚙️ إعدادات الحسابات والتحويلات</h2>
  <p class="mut" style="font-size:13px;margin-top:0">المحاسب الذكي بيقسم التحويلات على الحسابات اللي عليها ✓ «بتستقبل»، الأولوية 1 الأول، ومن غير ما حساب يعدّي الليمت، وبيحاول الحسابات تفضل متقاربة. الموظفين بيشوفوا الاسم وبيانات التحويل بس، مش الرصيد.</p>
  <div class="tw"><table><tr><th>الحساب</th><th>الرصيد</th><th>بتستقبل؟</th><th>الأولوية</th><th>الليمت (ج)</th><th>البنك</th><th>رقم الحساب</th><th>IBAN</th><th>إنستاباي</th></tr>
  ${money.map(a => `<tr><td><b>${esc(a.name)}</b><br><small class="mut">${KINDS[a.kind]}</small></td><td>${N(B[a.id]?.EGP || 0)}</td>
   <td><input type="checkbox" data-a="${a.id}" data-k="recv" ${a.cfg?.recv ? "checked" : ""} style="width:auto"></td>
   <td><select data-a="${a.id}" data-k="pr" style="width:70px">${[1, 2, 3, 4, 5].map(n => `<option ${num(a.cfg?.pr || 3) === n ? "selected" : ""}>${n}</option>`).join("")}</select></td>
   <td>${inp(a, "limit", "مثال 200000", 110)}</td><td>${inp(a, "bank", "البنك / المحفظة")}</td><td>${inp(a, "accNo", "رقم الحساب")}</td><td>${inp(a, "iban", "IBAN", 200)}</td><td>${inp(a, "insta", "إنستاباي")}</td></tr>`).join("")}
  </table></div><br>
  <h3 style="margin:6px 0">مين ليه فلوس ومحتاجها؟</h3>
  <p class="mut" style="font-size:13px;margin-top:0">علّم ✓ على المورد / الشخص اللي محتاج فلوسه، والمحاسب هيقترح على الموظفين يحولوله مباشرة (بالمبلغ اللي ليه من الحسابات). ظاهر هنا اللي ليهم أكتر من 1000 ج.</p>
  <div class="tw"><table><tr><th>الحساب</th><th>ليه عندنا</th><th>محتاج فلوسه؟</th><th>البنك</th><th>رقم الحساب</th><th>IBAN</th><th>إنستاباي</th></tr>
  ${others.map(a => `<tr><td><b>${esc(a.name)}</b></td><td>${N(Math.max(0, -(B[a.id]?.EGP || 0)))}</td><td><input type="checkbox" data-a="${a.id}" data-k="need" ${a.cfg?.need ? "checked" : ""} style="width:auto"></td><td>${inp(a, "bank", "البنك")}</td><td>${inp(a, "accNo", "رقم الحساب")}</td><td>${inp(a, "iban", "IBAN", 200)}</td><td>${inp(a, "insta", "إنستاباي")}</td></tr>`).join("") || `<tr><td colspan="7" class="mut">مفيش حد ليه أكتر من 1000 ج دلوقتي</td></tr>`}
  </table></div><br>
  <div class="row"><button class="btn" id="csv">حفظ</button><button class="btn g" id="ccx">إلغاء</button></div>`, (m, close) => {
    m.firstElementChild.style.width = "min(1250px,100%)";
    $("#ccx", m).onclick = close;
    $("#csv", m).onclick = async () => {
      const C = {};
      $$("[data-a]", m).forEach(el => { const c = C[el.dataset.a] = C[el.dataset.a] || {}; c[el.dataset.k] = el.type === "checkbox" ? el.checked : el.dataset.k === "limit" ? num(el.value) : el.dataset.k === "pr" ? num(el.value) : el.value.trim(); });
      const W = [];
      for (const [id, c] of Object.entries(C)) { const a = acc(id); if (!a) continue; const cfg = { ...(a.cfg || {}), ...c }; if (JSON.stringify(cfg) === JSON.stringify(a.cfg || {})) continue; W.push({ col: "accounts", id, data: { cfg, updatedAt: Date.now() }, merge: true }); }
      if (!W.length) return close();
      try { await api.commit(W); toast(`✅ اتحفظ (${W.length} حساب)`); close(); S.ctxSig = ""; chatCtxSoon(); } catch (e) { toast("لم يتم الحفظ: " + e.message); }
    };
  });
}
