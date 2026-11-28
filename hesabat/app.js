// نظام حسابات النسيم - إبتاح ترافيل
// Firestore collections: accUsers, accounts, ops, transfers, accFiles, comms, accMeta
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
const KINDS = { cash: "خزينة نقدية", bank: "بنك / محفظة", custody: "عهدة مع موظف", customer: "عميل فرد", company: "عميل شركة", supplier: "مورد / شركة (بنشتري ونبيع لها)", partner: "موظف / شريك (عمولة)", expense: "مصروفات" };
const TYPES = { ticket: "تذكرة طيران", visa: "تأشيرة", hotel: "فندق", umrah: "عمرة / برنامج", other: "أخرى" };
const MODES = { profit: "% من الربح", sale: "% من البيع", fixed: "مبلغ ثابت" };
const DETAILS = {
  ticket: [["pax", "اسم المسافر"], ["mobile", "موبايل المسافر"], ["pnr", "PNR"], ["route", "خط السير"], ["airline", "شركة الطيران"], ["travelDate", "تاريخ السفر", "date"]],
  visa: [["pax", "الاسم"], ["mobile", "الموبايل"], ["visaType", "نوع التأشيرة"], ["passport", "رقم الطلب / المرجع"]],
  hotel: [["pax", "اسم النزيل"], ["mobile", "الموبايل"], ["hotel", "الفندق"], ["city", "المدينة"], ["checkIn", "دخول", "date"], ["checkOut", "خروج", "date"]],
  umrah: [["pax", "الاسم"], ["mobile", "الموبايل"], ["program", "البرنامج"], ["travelDate", "تاريخ السفر", "date"]],
  other: [["pax", "الاسم"], ["mobile", "الموبايل"], ["desc", "الوصف"]]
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
  if (CFG.recaptchaKey) try { AC.initializeAppCheck(app, { provider: new AC.ReCaptchaEnterpriseProvider(CFG.recaptchaKey), isTokenAutoRefreshEnabled: true }); } catch (e) { }
  const auth = A.getAuth(app);
  let db;
  try { db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) }); }
  catch (e) { db = F.initializeFirestore(app, { localCache: F.memoryLocalCache() }); }
  return {
    onAuth: cb => A.onAuthStateChanged(auth, cb),
    login: async () => {
      const p = new A.GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" });
      try { await A.signInWithPopup(auth, p); } catch (e) { if (/popup/.test(e.code || "")) await A.signInWithRedirect(auth, p); else throw e; }
    },
    logout: () => A.signOut(auth),
    watch: (col, cb) => F.onSnapshot(F.collection(db, col), s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), e => toast("خطأ صلاحيات: " + col)),
    newId: col => F.doc(F.collection(db, col)).id,
    get: async (col, id) => { const s = await F.getDoc(F.doc(db, col, id)); return s.exists() ? { id: s.id, ...s.data() } : null; },
    commit: async list => {
      for (let i = 0; i < list.length; i += 400) {
        const b = F.writeBatch(db);
        for (const o of list.slice(i, i + 400)) { const r = F.doc(db, o.col, o.id); o.del ? b.delete(r) : b.set(r, clean(o.data), { merge: !!o.merge }); }
        await b.commit();
      }
    },
    nextNo: key => F.runTransaction(db, async tx => {
      const r = F.doc(db, "accMeta", "counters"); const s = await tx.get(r); const d = s.exists() ? s.data() : {};
      const y = new Date().getFullYear(); const n = (d[key + "Y"] === y ? d[key] || 0 : 0) + 1;
      tx.set(r, { [key]: n, [key + "Y"]: y }, { merge: true });
      return `${key === "tr" ? "T-" : ""}${y}-${String(n).padStart(4, "0")}`;
    }),
    ai: async parts => {
      AIM = AIM || await SDK("ai");
      const names = CFG.aiModels || ["gemini-flash-lite-latest", "gemini-flash-latest"];
      let last;
      for (const name of names.slice().reverse()) { // stronger model first for accuracy
        for (let k = 0; k < 2; k++) {
          try {
            const ai = AIM.getAI(app, { backend: new AIM.GoogleAIBackend() });
            const m = AIM.getGenerativeModel(ai, { model: name, generationConfig: { responseMimeType: "application/json", temperature: 0 } }, { timeout: 60000 });
            const r = await m.generateContent(parts); return r.response.text();
          } catch (e) { last = e; const msg = String(e?.message || ""); if (/\[(429|500|503)|overloaded|unavailable|high demand/i.test(msg)) { await new Promise(r => setTimeout(r, 1500 * (k + 1))); continue; } break; }
        }
      }
      throw last;
    },
    myComms: async email => (await F.getDocs(F.query(F.collection(db, "comms"), F.where("email", "==", email)))).docs.map(d => d.data())
  };
}
function demoApi() {
  const mem = { accounts: {}, ops: {}, transfers: {}, accUsers: {}, accFiles: {}, comms: {}, accMeta: {} }, L = {};
  const fire = col => (L[col] || []).forEach(cb => cb(Object.entries(mem[col]).map(([id, d]) => ({ id, ...d }))));
  let seq = 0, cnt = { op: 0, tr: 0 };
  const seed = [["c1", "الخزينة - كاش", "cash"], ["b1", "إنستاباي / بنك", "bank"], ["s1", "مصر للطيران", "supplier"], ["s2", "وكيل التأشيرات - الرياض", "supplier"], ["p1", "أحمد (موظف)", "partner"], ["u1", "عهدة أحمد", "custody"], ["k1", "محمد علي", "customer", "01001234567"], ["k2", "شركة الأمل للمقاولات", "company", "0225551234"]];
  seed.forEach(([id, name, kind, phone]) => mem.accounts[id] = { name, kind, phone: phone || "", createdAt: Date.now() });
  return {
    onAuth: cb => setTimeout(() => cb({ email: OWNER || "demo@x", displayName: "تجربة" }), 50),
    login: async () => { }, logout: async () => location.reload(),
    watch: (col, cb) => { (L[col] = L[col] || []).push(cb); setTimeout(() => fire(col), 10); },
    newId: () => "d" + (++seq) + Math.random().toString(36).slice(2, 6),
    get: async (col, id) => mem[col][id] ? { id, ...mem[col][id] } : null,
    commit: async list => { const cs = new Set(); list.forEach(o => { o.del ? delete mem[o.col][o.id] : mem[o.col][o.id] = o.merge ? { ...mem[o.col][o.id], ...clean(o.data) } : clean(o.data); cs.add(o.col); }); cs.forEach(fire); },
    nextNo: async key => `${key === "tr" ? "T-" : ""}${new Date().getFullYear()}-${String(++cnt[key]).padStart(4, "0")}`,
    myComms: async email => Object.values(mem.comms).filter(c => c.email === email),
    ai: async () => { throw new Error("الذكاء الاصطناعي مش شغال في نسخة التجربة"); }
  };
}

/* ---------- accounting core ---------- */
function calcOp(op) {
  const sr = num(op.saleRate), br = num(op.buyRate);
  const sale = { EGP: 0, SAR: 0 }, cost = { EGP: 0, SAR: 0 };
  (op.sales || []).forEach(l => sale[l.cur] += num(l.amount));
  (op.costs || []).forEach(l => cost[l.cur] += num(l.amount));
  const saleE = sale.EGP + sale.SAR * sr, costE = cost.EGP + cost.SAR * br, profit = saleE - costE;
  const comms = (op.comms || []).map(c => {
    const v = num(c.value);
    const amountEGP = c.mode === "profit" ? profit * v / 100 : c.mode === "sale" ? saleE * v / 100 : (c.cur === "SAR" ? v * sr : v);
    return { acc: c.acc, mode: c.mode, value: v, cur: c.cur || "EGP", amountEGP: r2(amountEGP) };
  });
  const commT = comms.reduce((s, c) => s + c.amountEGP, 0);
  const warn = [];
  if (sale.SAR && !sr) warn.push("في بيع بالريال: اكتب سعر الريال للبيع");
  if (cost.SAR && !br) warn.push("في تكلفة بالريال: اكتب سعر الريال للشراء");
  (op.comms || []).forEach(c => { if (c.mode === "fixed" && c.cur === "SAR" && !sr) warn.push("عمولة بالريال تحتاج سعر البيع"); });
  return { sale, cost, saleE: r2(saleE), costE: r2(costE), profit: r2(profit), comms, commT: r2(commT), net: r2(profit - commT), warn };
}
// All ledger movements. amt > 0 = مدين (عليه لنا / فلوس داخلة للخزينة), amt < 0 = دائن (له عندنا / فلوس خارجة)
function entries() {
  const E = [];
  for (const op of S.ops) {
    const ref = op.no, opId = op.id, date = op.date, who = op.details?.pax || "";
    (op.sales || []).forEach(l => l.acc && E.push({ acc: l.acc, cur: l.cur, amt: num(l.amount), date, ref, opId, kind: "sale", text: `${TYPES[op.type] || ""} ${who} ${l.note || ""}`.trim() }));
    (op.costs || []).forEach(l => l.acc && E.push({ acc: l.acc, cur: l.cur, amt: -num(l.amount), date, ref, opId, kind: "cost", text: `تكلفة ${TYPES[op.type] || ""} ${who} ${l.note || ""}`.trim() }));
    (op.pays || []).forEach(p => pushMove(E, p, date, ref, opId));
    if (op.status === "closed") (op.calc?.comms || []).forEach(c => c.acc && E.push({ acc: c.acc, cur: "EGP", amt: -c.amountEGP, date: op.closedDate || date, ref, opId, kind: "comm", text: `عمولة ${TYPES[op.type] || ""} ${who}` }));
  }
  for (const t of S.transfers) pushMove(E, t, t.date, t.no, null, t.id);
  return E;
}
function pushMove(E, p, date, ref, opId, trId) {
  if (!p.from || !p.to) return;
  const a = num(p.amount), toCur = p.toCur || p.cur, toA = p.toCur && p.toCur !== p.cur ? num(p.toAmount) : a;
  const note = p.note ? ` - ${p.note}` : "";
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
  try { api = DEMO ? demoApi() : await firebaseApi(); }
  catch (e) { $("#view").innerHTML = `<div class="login card"><p>تعذر تحميل النظام. تأكد من الإنترنت وحدث الصفحة.</p></div>`; return; }
  api.onAuth(async u => {
    S.user = u; S.email = (u?.email || "").toLowerCase();
    if (!u) return showLogin();
    if (DEMO || S.email === OWNER) S.role = "full";
    else {
      try { const d = await api.get("accUsers", S.email); S.role = d?.role || null; S.myAcc = d?.accountId || null; }
      catch (e) { S.role = null; }
    }
    if (!S.role) return showLogin(`الحساب ${esc(S.email)} ليس له صلاحية على نظام الحسابات. اطلب من الإدارة إضافتك.`);
    $("#hdr").style.display = ""; $("#who").textContent = u.displayName || S.email;
    if (S.role === "full") {
      ["accounts", "ops", "transfers"].forEach(c => api.watch(c, d => { S[c] = d; S.ready[c] = 1; refresh(); }));
      if (S.email === OWNER) api.watch("accUsers", d => { S.users = d; refresh(); });
    }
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
    ? [["home", "الرئيسية"], ["ops", "العمليات"], ["op/new", "+ عملية جديدة"], ["accounts", "الحسابات والعملاء"], ["transfers", "التحويلات"], ["reports", "التقارير"]].concat(S.email === OWNER ? [["users", "المستخدمين"]] : [])
    : [["mine", "عمولتي"]];
  $("#nav").innerHTML = items.map(([h, t]) => `<a href="#/${h}" data-h="${h}">${t}</a>`).join("");
}
function refresh() {
  // re-render read-only pages when data changes; never wipe an open form
  if (!(S.ready.accounts && S.ready.ops && S.ready.transfers)) return;
  if (!S.loaded) { S.loaded = true; return route(); }
  if (S.dirty || /\/(new|edit)$/.test(location.hash)) return refreshPickers();
  route(true);
}
function route() {
  const h = location.hash.replace(/^#\/?/, "") || (S.role === "full" ? "home" : "mine");
  $$("#nav a").forEach(a => a.classList.toggle("on", h === a.dataset.h || h.startsWith(a.dataset.h + "/") && a.dataset.h !== "op/new"));
  const [p, id, sub] = h.split("/");
  if (S.role !== "full") return viewMine();
  if (!(S.ready.accounts && S.ready.ops && S.ready.transfers)) { $("#view").innerHTML = `<p class="mut">جاري تحميل البيانات…</p>`; return; }
  const y = scrollY;
  if (p === "home") viewHome();
  else if (p === "ops") viewOps();
  else if (p === "op" && id === "new") viewOpForm(null);
  else if (p === "op" && sub === "edit") viewOpForm(S.ops.find(o => o.id === id));
  else if (p === "op") viewOp(id);
  else if (p === "accounts") viewAccounts();
  else if (p === "acc") viewAcc(id);
  else if (p === "transfers") viewTransfers();
  else if (p === "reports") viewReports();
  else if (p === "users") viewUsers();
  else viewHome();
  if (arguments[0]) scrollTo(0, y);
}

/* ---------- account picker ---------- */
const accLabel = a => `${a.name}${a.phone ? " — " + a.phone : ""}`;
function pickerHTML(name, val, kinds, ph = "اختر حساب…") {
  const a = acc(val), nw = !a && typeof val === "string" && val.startsWith("new:") ? val.slice(4) : "";
  return `<div class="pk" data-kinds="${kinds || ""}" ${nw ? "data-new" : ""}><input name="${name}" list="dl-${kinds || "all"}" data-id="${a ? a.id : ""}" value="${a ? esc(accLabel(a)) : esc(nw)}" placeholder="${ph}" autocomplete="off"></div>`;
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
function monthOf(d) { return (d || "").slice(0, 7); }
function viewHome() {
  const B = balances(), m = monthOf(today());
  const closedM = S.ops.filter(o => o.status === "closed" && monthOf(o.closedDate || o.date) === m);
  const open = S.ops.filter(o => o.status !== "closed");
  const sumF = (arr, f) => r2(arr.reduce((s, o) => s + (o.calc?.[f] || 0), 0));
  const money = S.accounts.filter(a => isMoney(a.kind));
  const bal = (id, c) => B[id]?.[c] || 0;
  const owe = S.accounts.filter(a => !isMoney(a.kind) && a.kind !== "expense" && (bal(a.id, "EGP") > 0 || bal(a.id, "SAR") > 0));
  const P = { cash: { EGP: 0, SAR: 0 }, in: { EGP: 0, SAR: 0 }, out: { EGP: 0, SAR: 0 } };
  for (const a of S.accounts) for (const c of ["EGP", "SAR"]) { const v = bal(a.id, c); if (isMoney(a.kind)) P.cash[c] += v; else if (a.kind !== "expense") { if (v > 0) P.in[c] += v; else P.out[c] -= v; } }
  const two = o => `${N(o.EGP)} ج${o.SAR ? `<br>${N(o.SAR)} ر` : ""}`;
  $("#view").innerHTML = `<div class="row"><h1>الرئيسية</h1><span class="sp"></span><button class="btn" id="aiH">✨ إدخال بالكلام</button><a class="btn o" href="#/op/new">+ عملية جديدة</a><button class="btn g" id="nt">تحويل جديد</button></div>
  <div class="grid g4">
   <div class="stat"><span>صافي ربح الشهر (عمليات مقفولة)</span><b class="pos">${N(sumF(closedM, "net"))} ج</b></div>
   <div class="stat"><span>إجمالي ربح الشهر قبل العمولات</span><b>${N(sumF(closedM, "profit"))} ج</b></div>
   <div class="stat"><span>عمليات مفتوحة (${open.length}) - ربح متوقع</span><b style="color:#a35d00">${N(sumF(open, "net"))} ج</b></div>
   <div class="stat"><span>حسابات عليها فلوس لينا</span><b>${owe.length}</b></div>
  </div><br>
  <div class="card"><h2>المركز المالي للشركة</h2><div class="grid g4">
   <div class="stat"><span>فلوس الشركة (خزن + بنوك + عهد موظفين)</span><b>${two(P.cash)}</b></div>
   <div class="stat"><span>لينا عند الناس (عملاء/موردين/موظفين)</span><b class="pos">${two(P.in)}</b></div>
   <div class="stat"><span>علينا للناس (موردين/عمولات/مقدمات)</span><b class="neg">${two(P.out)}</b></div>
   <div class="stat"><span>الصافي (فلوسنا + لينا − علينا)</span><b>${two({ EGP: r2(P.cash.EGP + P.in.EGP - P.out.EGP), SAR: r2(P.cash.SAR + P.in.SAR - P.out.SAR) })}</b></div>
  </div></div>
  <div class="grid g2">
   <div class="card"><h2>الخزن والبنوك والعهد</h2>${money.length ? `<table><tr><th>الحساب</th><th>النوع</th><th>جنيه</th><th>ريال</th></tr>${money.map(a => `<tr class="cl" data-a="${a.id}"><td>${esc(a.name)}</td><td class="mut">${KINDS[a.kind]}</td><td>${N(bal(a.id, "EGP"))}</td><td>${N(bal(a.id, "SAR"))}</td></tr>`).join("")}<tr><th colspan="2">الإجمالي</th><th>${N(P.cash.EGP)}</th><th>${N(P.cash.SAR)}</th></tr></table>` : `<p class="mut">اعمل حساب خزينة أو بنك من صفحة الحسابات</p>`}</div>
   <div class="card"><h2>عمليات مفتوحة</h2>${opsTable(open.slice(0, 8))}</div>
  </div>
  <div class="card"><h2>آخر العمليات</h2>${opsTable([...S.ops].sort(byNew).slice(0, 10))}</div>`;
  bindRows(); $("#nt").onclick = () => transferModal(); $("#aiH").onclick = () => aiModal();
}
const byNew = (a, b) => (b.date || "").localeCompare(a.date || "") || (b.no || "").localeCompare(a.no || "");
function opsTable(list) {
  if (!list.length) return `<p class="mut">لا توجد عمليات</p>`;
  return `<div class="tw"><table><tr><th>رقم القيد</th><th>التاريخ</th><th>النوع</th><th>العميل</th><th>التفاصيل</th><th>البيع ج</th><th>صافي الربح</th><th>الحالة</th></tr>
  ${list.map(o => `<tr class="cl" data-o="${o.id}"><td><b class="n">${esc(o.no)}</b></td><td class="n">${esc(o.date)}</td><td>${TYPES[o.type] || ""}</td><td>${esc(accName(o.customer))}</td>
  <td>${esc([o.details?.pax, o.details?.pnr, o.details?.hotel].filter(Boolean).join(" · "))}</td><td>${N(o.calc?.saleE)}</td><td>${N(o.calc?.net, o.calc?.net < 0 ? "neg" : "pos")}</td>
  <td><span class="tag ${o.status === "closed" ? "closed" : "open"}">${o.status === "closed" ? "مقفولة" : "مفتوحة"}</span></td></tr>`).join("")}</table></div>`;
}
function bindRows(root = document) {
  $$("tr[data-o]", root).forEach(r => r.onclick = () => location.hash = "#/op/" + r.dataset.o);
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
  const isNew = !op;
  if (!op && S.draft) { op = S.draft; S.draft = null; }
  op = op ? structuredClone(op) : { type: "ticket", date: today(), status: "open", details: {}, sales: [{ cur: "EGP" }], costs: [{ cur: "EGP" }], comms: [], pays: [], files: [] };
  const newFiles = []; let removed = [];
  let closedChk = op.status === "closed" || !!op.aiClosed; delete op.aiClosed;
  const v = $("#view");
  v.innerHTML = `<div id="dls">${datalists()}</div>
  <div class="row"><h1>${isNew ? "عملية جديدة" : "تعديل عملية " + esc(op.no)}</h1><span class="sp"></span>${isNew ? `<button type="button" class="btn o" id="aiB">✨ اكتب العملية بالكلام</button>` : ""}<a class="btn g" href="${isNew ? "#/ops" : "#/op/" + op.id}">إلغاء</a></div>
  <form id="fm" class="layout" autocomplete="off"><div>
   <div class="card"><div class="grid g4">
    <div><label>نوع العملية</label><select name="type">${Object.entries(TYPES).map(([k, t]) => `<option value="${k}" ${op.type === k ? "selected" : ""}>${t}</option>`).join("")}</select></div>
    <div><label>التاريخ</label><input type="date" name="date" value="${esc(op.date)}"></div>
    <div style="grid-column:span 2"><label>العميل (اسم أو موبايل) — مش موجود؟ اكتب الاسم وهيتعمل حساب</label>${pickerHTML("customer", op.customer, "customer,company,supplier", "ابحث باسم العميل أو رقمه…")}</div>
   </div><br><div class="grid g4" id="det"></div></div>
   <div class="card"><div class="grid g4">
    <div><label>سعر الريال للبيع (معامل البيع)</label><input name="saleRate" inputmode="decimal" value="${op.saleRate || ""}" placeholder="مثلاً 13.25"></div>
    <div><label>سعر الريال للشراء (معامل الشراء)</label><input name="buyRate" inputmode="decimal" value="${op.buyRate || ""}" placeholder="مثلاً 13.10"></div>
   </div></div>
   <div class="lines"><h3>سعر البيع <button type="button" class="add" data-add="sales">+</button><small class="mut">على مين — عملة — مبلغ</small></h3><div id="sales"></div></div>
   <div class="lines"><h3>التكلفة <button type="button" class="add" data-add="costs">+</button><small class="mut">من مين (مورد/طيران/وكيل) — عملة — مبلغ</small></h3><div id="costs"></div></div>
   <div class="lines"><h3>العمولات <button type="button" class="add" data-add="comms">+</button><small class="mut">موظف/شريك/شركة — نوع العمولة — القيمة</small></h3><div id="comms"></div></div>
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
    if (k === "comms") return `<div class="ln c" data-k="comms"><div><label>لمين</label>${pickerHTML("acc", l.acc, "partner,company,supplier,customer")}</div><div><label>نوع العمولة</label><select name="mode">${Object.entries(MODES).map(([m, t]) => `<option value="${m}" ${(l.mode || "profit") === m ? "selected" : ""}>${t}</option>`).join("")}</select></div><div><label>القيمة (% أو مبلغ)</label><input name="value" inputmode="decimal" value="${l.value ?? ""}"></div>${cur("cur")}<div><label>= بالجنيه</label><input name="calc" disabled></div>${X}</div>`;
    return `<div class="ln p" data-k="pays"><div><label>من حساب</label>${pickerHTML("from", l.from || pid(Q("customer")) || (Q("customer")?.value ? "new:" + Q("customer").value : ""), "")}</div><div><label>إلى حساب</label>${pickerHTML("to", l.to, "")}</div>${cur("cur")}<div><label>المبلغ</label><input name="amount" inputmode="decimal" value="${l.amount ?? ""}"></div>
     <div><label>يوصل بعملة</label><select name="toCur"><option value="">نفس العملة</option>${["EGP", "SAR"].map(c => `<option value="${c}" ${l.toCur === c ? "selected" : ""}>${CUR[c]}</option>`).join("")}</select></div><div><label>المبلغ الواصل</label><input name="toAmount" inputmode="decimal" value="${l.toAmount || ""}" placeholder="لو عملة مختلفة"></div>${X}</div>`;
  };
  const addLine = (k, l) => { $("#" + k).insertAdjacentHTML("beforeend", lineHTML(k, l)); };
  ["sales", "costs", "comms", "pays"].forEach(k => (op[k] || []).forEach(l => addLine(k, l)));
  const drawDet = () => { const t = Q("type").value; const old = readDet(); $("#det").innerHTML = DETAILS[t].map(([k, lb, ty]) => `<div><label>${lb}</label><input name="d_${k}" type="${ty || "text"}" value="${esc(old[k] ?? op.details?.[k] ?? "")}"></div>`).join(""); };
  const readDet = () => Object.fromEntries($$("[name^=d_]", fm).map(i => [i.name.slice(2), i.value.trim()]).filter(([, v]) => v));
  drawDet();
  Q("type").onchange = drawDet;
  const read = () => {
    const rows = k => $$(`#${k} .ln`).map(r => {
      const g = n => r.querySelector(`[name=${n}]`);
      if (k === "pays") return { from: pid(g("from")), to: pid(g("to")), cur: g("cur").value, amount: num(g("amount").value), toCur: g("toCur").value || "", toAmount: num(g("toAmount").value) };
      if (k === "comms") return { acc: pid(g("acc")), mode: g("mode").value, value: num(g("value").value), cur: g("cur").value };
      return { acc: pid(g("acc")), cur: g("cur").value, amount: num(g("amount").value), note: g("note").value.trim() };
    });
    return { ...op, type: Q("type").value, date: Q("date").value || today(), customer: pid(Q("customer")), details: readDet(), saleRate: num(Q("saleRate").value), buyRate: num(Q("buyRate").value), note: Q("opnote").value.trim(), sales: rows("sales"), costs: rows("costs"), comms: rows("comms"), pays: rows("pays") };
  };
  const drawSum = () => {
    const o = read(), c = calcOp(o);
    $$("#comms .ln").forEach((r, i) => r.querySelector("[name=calc]").value = fmt(c.comms[i]?.amountEGP || 0));
    $$("#comms .ln").forEach(r => r.querySelector("[name=cur]").parentElement.style.visibility = r.querySelector("[name=mode]").value === "fixed" ? "" : "hidden");
    const paid = { EGP: 0, SAR: 0 }; o.pays.forEach(p => { if (p.from && p.from === o.customer) paid[p.cur] += p.amount; });
    $("#sum").innerHTML = `<h2>ملخص العملية</h2>
     <div><span>البيع جنيه</span>${N(c.sale.EGP)}</div><div><span>البيع ريال</span>${N(c.sale.SAR)}</div>
     <div><span>التكلفة جنيه</span>${N(c.cost.EGP)}</div><div><span>التكلفة ريال</span>${N(c.cost.SAR)}</div>
     <div><span>إجمالي البيع بالجنيه</span><b>${N(c.saleE)}</b></div><div><span>إجمالي التكلفة بالجنيه</span><b>${N(c.costE)}</b></div>
     <div class="big"><span>الربح</span>${N(c.profit, c.profit < 0 ? "neg" : "pos")}</div>
     <div><span>العمولات</span>${N(c.commT)}</div>
     <div class="big"><span>صافي الربح</span>${N(c.net, c.net < 0 ? "neg" : "pos")}</div>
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
    if (!o.customer) return toast("اختار العميل");
    if (!o.sales.length) return toast("اكتب سعر البيع");
    if (o.sales.some(l => !l.acc) || o.costs.some(l => !l.acc)) return toast("كل سطر بيع/تكلفة لازم يكون عليه حساب");
    if (o.pays.some(p => !p.from || !p.to || p.from === p.to)) return toast("التحويل لازم يكون من حساب إلى حساب مختلف");
    if (o.pays.some(p => p.toCur && p.toCur !== p.cur && !p.toAmount)) return toast("اكتب المبلغ الواصل بالعملة التانية");
    const c = calcOp(o); if (c.warn.length) return toast(c.warn[0]);
    busy = true; $("#save").textContent = "جاري الحفظ…";
    try {
      const id = op.id || api.newId("ops");
      if (!o.no) o.no = await api.nextNo("op");
      const closed = $("#cls").checked;
      o.status = closed ? "closed" : "open";
      o.closedDate = closed ? (op.status === "closed" && op.closedDate ? op.closedDate : today()) : "";
      o.calc = { saleE: c.saleE, costE: c.costE, profit: c.profit, commT: c.commT, net: c.net, sale: c.sale, cost: c.cost, comms: c.comms };
      const W = [];
      const files = (op.files || []).filter(f => !removed.includes(f.id));
      removed.forEach(fid => W.push({ col: "accFiles", id: fid, del: true }));
      for (const f of newFiles) { const fid = api.newId("accFiles"); files.push({ id: fid, name: f.name }); W.push({ col: "accFiles", id: fid, data: { data: f.data, name: f.name, opId: id, ts: Date.now() } }); }
      o.files = files;
      (op.commIds || []).forEach(cid => W.push({ col: "comms", id: cid, del: true }));
      o.commIds = c.comms.map((cm, i) => `${id}_${i}`);
      c.comms.forEach((cm, i) => W.push({ col: "comms", id: `${id}_${i}`, data: commMirror(o, cm, id) }));
      o.updatedAt = Date.now(); o.updatedBy = S.email; o.createdAt = op.createdAt || Date.now(); o.createdBy = op.createdBy || S.email;
      delete o.id;
      W.unshift({ col: "ops", id, data: o });
      await api.commit(W);
      S.dirty = false; toast(`تم حفظ العملية ${o.no}`);
      const saved = { id, ...o }; S.ops = S.ops.filter(x => x.id !== id).concat([saved]);
      location.hash = "#/op/" + id;
      if (print) setTimeout(() => printOpReceipt(saved), 300);
    } catch (e) { toast("لم يتم الحفظ: " + e.message); }
    busy = false; if ($("#save")) $("#save").textContent = "حفظ العملية";
  }
}
function commMirror(o, cm, id) {
  const a = acc(cm.acc) || {};
  return { email: (a.email || "").toLowerCase(), acc: cm.acc, accName: a.name || "", opId: id, opNo: o.no, type: o.type, date: o.date, amountEGP: cm.amountEGP, mode: cm.mode, value: cm.value, status: o.status, closedDate: o.closedDate || "" };
}
async function compress(file) {
  if (file.type === "application/pdf") {
    if (file.size > 700000) throw new Error("ملف PDF أكبر من 700KB — ارفعه كصورة");
    return await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
  }
  const img = await createImageBitmap(file); let w = img.width, h = img.height; const M = 1600;
  if (Math.max(w, h) > M) { const k = M / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const x = cv.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
  let q = .82, d; do { d = cv.toDataURL("image/jpeg", q); q -= .12; } while (d.length > 850000 && q > .2);
  if (d.length > 950000) throw new Error("الصورة كبيرة جداً");
  return d;
}

/* ---------- op view ---------- */
function viewOp(id) {
  const o = S.ops.find(x => x.id === id);
  if (!o) { $("#view").innerHTML = `<p>العملية غير موجودة. <a href="#/ops">رجوع</a></p>`; return; }
  const c = calcOp(o), cust = acc(o.customer) || {};
  const dl = DETAILS[o.type] || [];
  const lines = (arr, who) => arr?.length ? `<table><tr><th>${who}</th><th>العملة</th><th>المبلغ</th><th>بيان</th></tr>${arr.map(l => `<tr><td><a href="#/acc/${l.acc}">${esc(accName(l.acc))}</a></td><td>${CUR[l.cur]}</td><td>${N(l.amount)}</td><td>${esc(l.note || "")}</td></tr>`).join("")}</table>` : `<p class="mut">—</p>`;
  $("#view").innerHTML = `<div class="row"><h1>عملية ${esc(o.no)} — ${TYPES[o.type]}</h1><span class="tag ${o.status === "closed" ? "closed" : "open"}">${o.status === "closed" ? "مقفولة " + esc(o.closedDate || "") : "مفتوحة"}</span><span class="sp"></span>
   <a class="btn" href="#/op/${o.id}/edit">تعديل</a><button class="btn o" id="tg">${o.status === "closed" ? "إعادة فتح" : "قفل العملية ونزول الربح"}</button><button class="btn g" id="pr">طباعة إيصال</button><button class="btn red" id="dl">حذف</button></div>
  <div class="layout"><div>
   <div class="card"><div class="kv"><div><span>التاريخ</span>${esc(o.date)}</div><div><span>العميل</span><a href="#/acc/${o.customer}">${esc(cust.name || "—")}</a></div><div><span>موبايل العميل</span><span class="n">${esc(cust.phone || "")}</span></div>
   ${dl.filter(([k]) => o.details?.[k]).map(([k, lb]) => `<div><span>${lb}</span><b>${esc(o.details[k])}</b></div>`).join("")}
   <div><span>سعر بيع الريال</span>${o.saleRate || "—"}</div><div><span>سعر شراء الريال</span>${o.buyRate || "—"}</div></div>${o.note ? `<p class="mut">ملاحظات: ${esc(o.note)}</p>` : ""}</div>
   <div class="card"><h2>البيع</h2>${lines(o.sales, "على حساب")}</div>
   <div class="card"><h2>التكلفة</h2>${lines(o.costs, "المورد")}</div>
   <div class="card"><h2>العمولات</h2>${c.comms.length ? `<table><tr><th>لمين</th><th>النوع</th><th>القيمة</th><th>بالجنيه</th></tr>${c.comms.map(cm => `<tr><td>${esc(accName(cm.acc))}</td><td>${MODES[cm.mode]}</td><td>${cm.value}${cm.mode === "fixed" ? " " + CUR[cm.cur] : "%"}</td><td>${N(cm.amountEGP)}</td></tr>`).join("")}</table>` : `<p class="mut">لا يوجد</p>`}</div>
   <div class="card"><h2>تحويلات العملية</h2>${o.pays?.length ? `<table><tr><th>من</th><th>إلى</th><th>المبلغ</th></tr>${o.pays.map(p => `<tr><td>${esc(accName(p.from))}</td><td>${esc(accName(p.to))}</td><td>${N(p.amount)} ${CUR[p.cur]}${p.toCur && p.toCur !== p.cur ? ` ← ${fmt(p.toAmount)} ${CUR[p.toCur]}` : ""}</td></tr>`).join("")}</table>` : `<p class="mut">لا يوجد</p>`}</div>
   <div class="card"><h2>المرفقات</h2><div class="thumbs" id="fs">${(o.files || []).map(f => `<div class="t" data-f="${f.id}">⏳ ${esc(f.name)}</div>`).join("") || `<p class="mut">لا يوجد</p>`}</div></div>
  </div><div><div class="card sum"><h2>الحساب</h2>
   <div><span>إجمالي البيع ج</span>${N(c.saleE)}</div><div><span>إجمالي التكلفة ج</span>${N(c.costE)}</div>
   <div class="big"><span>الربح</span>${N(c.profit, c.profit < 0 ? "neg" : "pos")}</div><div><span>العمولات</span>${N(c.commT)}</div>
   <div class="big"><span>صافي الربح</span>${N(c.net, c.net < 0 ? "neg" : "pos")}</div>
   <p class="mut" style="font-size:12px">${o.status === "closed" ? "الربح والعمولات نزلت في الحسابات" : "الربح متوقع — هينزل لما تقفل العملية"}</p>
   <p class="mut" style="font-size:12px">أنشأها ${esc(o.createdBy || "")}${o.updatedBy && o.updatedBy !== o.createdBy ? " · عدلها " + esc(o.updatedBy) : ""}</p></div></div></div>`;
  $("#pr").onclick = () => printOpReceipt(o);
  $("#tg").onclick = async () => {
    const closed = o.status !== "closed"; const d = { ...o, status: closed ? "closed" : "open", closedDate: closed ? today() : "" }; delete d.id;
    const W = [{ col: "ops", id: o.id, data: d }];
    (o.calc?.comms || []).forEach((cm, i) => W.push({ col: "comms", id: `${o.id}_${i}`, data: commMirror(d, cm, o.id) }));
    await api.commit(W).then(() => toast(closed ? "تم قفل العملية" : "تم إعادة الفتح")).catch(e => toast(e.message));
  };
  $("#dl").onclick = async () => {
    if (!confirm(`حذف العملية ${o.no} نهائياً؟`)) return;
    const W = [{ col: "ops", id: o.id, del: true }, ...(o.commIds || []).map(cid => ({ col: "comms", id: cid, del: true })), ...(o.files || []).map(f => ({ col: "accFiles", id: f.id, del: true }))];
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
  const body = `<table><tr><th>من</th><td>${esc(accName(t.from))}</td></tr><tr><th>إلى</th><td>${esc(accName(t.to))}</td></tr>
   <tr><th>المبلغ</th><td class="tot">${N(t.amount)} ${CUR[t.cur]}${t.toCur && t.toCur !== t.cur ? ` (يعادل ${fmt(t.toAmount)} ${CUR[t.toCur]})` : ""}</td></tr>${t.note ? `<tr><th>البيان</th><td>${esc(t.note)}</td></tr>` : ""}</table>`;
  const k = acc(t.from)?.kind, title = (k === "customer" || k === "company") ? "سند قبض" : (isMoney(k) ? "سند صرف" : "سند تحويل");
  doPrint(receiptShell(title, t.no, t.date, body));
}
function printStatement(a, rows, bal) {
  const body = `<p><b>${esc(a.name)}</b> ${a.phone ? " — " + esc(a.phone) : ""} (${KINDS[a.kind]})</p>
  <table><tr><th>التاريخ</th><th>المرجع</th><th>البيان</th><th>جنيه</th><th>ريال</th><th>رصيد ج</th><th>رصيد ر</th></tr>${rows.map(r => `<tr><td class="n">${esc(r.date)}</td><td class="n">${esc(r.ref || "")}</td><td>${esc(r.text)}</td><td>${r.cur === "EGP" ? N(r.amt) : ""}</td><td>${r.cur === "SAR" ? N(r.amt) : ""}</td><td>${N(r.bE)}</td><td>${N(r.bS)}</td></tr>`).join("")}
  <tr class="tot"><td colspan="5">الرصيد النهائي (موجب = عليه / سالب = له)</td><td>${N(bal.EGP)}</td><td>${N(bal.SAR)}</td></tr></table>`;
  doPrint(receiptShell("كشف حساب", a.name, today(), body));
}

/* ---------- accounts ---------- */
let accF = { k: "customer", q: "" };
function viewAccounts() {
  const B = balances();
  $("#view").innerHTML = `<div class="row"><h1>الحسابات والعملاء</h1><span class="sp"></span><button class="btn o" id="na">+ حساب جديد</button></div>
  <div class="tabs" id="tb">${[["", "الكل"], ...Object.entries(KINDS)].map(([k, t]) => `<button data-k="${k}" class="${accF.k === k ? "on" : ""}">${t}</button>`).join("")}</div>
  <div class="card"><input id="q" placeholder="ابحث بالاسم أو رقم الموبايل…" value="${esc(accF.q)}"></div><div id="res"></div>`;
  const run = () => {
    accF.q = $("#q").value.trim(); const q = accF.q.toLowerCase();
    const list = S.accounts.filter(a => (!accF.k || a.kind === accF.k) && (!q || (a.name + " " + (a.phone || "")).toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name, "ar"));
    $("#res").innerHTML = list.length ? `<div class="tw"><table><tr><th>الاسم</th><th>الموبايل</th><th>النوع</th><th>رصيد جنيه</th><th>رصيد ريال</th><th>عمليات</th></tr>
    ${list.map(a => { const b = B[a.id] || {}; return `<tr class="cl" data-a="${a.id}"><td><b>${esc(a.name)}</b></td><td class="n">${esc(a.phone || "")}</td><td>${KINDS[a.kind]}</td><td>${balTxt(b.EGP || 0, a.kind)}</td><td>${balTxt(b.SAR || 0, a.kind)}</td><td>${S.ops.filter(o => o.customer === a.id).length || ""}</td></tr>`; }).join("")}</table></div>` : `<p class="mut">لا توجد نتائج</p>`;
    bindRows($("#res"));
  };
  $("#tb").onclick = e => { if (e.target.dataset.k === undefined) return; accF.k = e.target.dataset.k; $$("#tb button").forEach(b => b.classList.toggle("on", b === e.target)); run(); };
  $("#q").oninput = run; $("#na").onclick = () => accountModal({ kind: accF.k || "customer" }); run();
}
function viewAcc(id) {
  const a = acc(id); if (!a) { $("#view").innerHTML = `<p>الحساب غير موجود</p>`; return; }
  const E = entries().filter(e => e.acc === id).sort((x, y) => (x.date || "").localeCompare(y.date || "") || (x.ref || "").localeCompare(y.ref || ""));
  let bE = a.openEGP || 0, bS = a.openSAR || 0;
  const rows = [];
  if (bE || bS) rows.push({ date: "", ref: "", text: "رصيد افتتاحي", cur: bE ? "EGP" : "SAR", amt: bE || bS, bE, bS });
  if (bE && bS) rows.push({ date: "", ref: "", text: "رصيد افتتاحي", cur: "SAR", amt: bS, bE, bS });
  E.forEach(e => { e.cur === "EGP" ? bE += e.amt : bS += e.amt; rows.push({ ...e, bE: r2(bE), bS: r2(bS) }); });
  const myOps = S.ops.filter(o => o.customer === id).sort(byNew);
  const sum = (k, f) => r2(E.filter(f).reduce((s, e) => s + (e.cur === k ? Math.abs(e.amt) : 0), 0));
  const isC = a.kind === "customer" || a.kind === "company" || a.kind === "supplier";
  const spent = myOps.reduce((s, o) => (s.EGP += o.calc?.cost?.EGP || 0, s.SAR += o.calc?.cost?.SAR || 0, s), { EGP: 0, SAR: 0 });
  $("#view").innerHTML = `<div class="row"><h1>${esc(a.name)}</h1><span class="tag open">${KINDS[a.kind]}</span><span class="n mut">${esc(a.phone || "")}</span><span class="sp"></span>
   <button class="btn g" id="ed">تعديل</button><button class="btn" id="nt">تحويل</button>${isC ? `<a class="btn o" href="#/op/new" id="no">+ عملية لهذا العميل</a>` : ""}<button class="btn g" id="ps">طباعة كشف حساب</button></div>
  <div class="grid g4">
   <div class="stat"><span>الرصيد جنيه</span><b>${balTxt(r2(bE), a.kind)}</b></div><div class="stat"><span>الرصيد ريال</span><b>${balTxt(r2(bS), a.kind)}</b></div>
   ${isC ? `<div class="stat"><span>إجمالي عملياته (بيع)</span><b>${N(sum("EGP", e => e.kind === "sale"))} ج ${sum("SAR", e => e.kind === "sale") ? " / " + fmt(sum("SAR", e => e.kind === "sale")) + " ر" : ""}</b></div>
   <div class="stat"><span>إجمالي اللي حوّله / دفعه</span><b class="pos">${N(sum("EGP", e => e.kind === "pay" && e.amt < 0))} ج ${sum("SAR", e => e.kind === "pay" && e.amt < 0) ? " / " + fmt(sum("SAR", e => e.kind === "pay" && e.amt < 0)) + " ر" : ""}</b></div>
   <div class="stat"><span>إجمالي اللي صرفناه على عملياته</span><b>${N(spent.EGP)} ج ${spent.SAR ? " / " + fmt(spent.SAR) + " ر" : ""}</b></div>
   <div class="stat"><span>عدد العمليات</span><b>${myOps.length} <small class="mut">(${myOps.filter(o => o.status !== "closed").length} مفتوحة)</small></b></div>` : ""}
  </div><br>
  ${isC ? `<div class="card"><h2>عملياته</h2>${opsTable(myOps)}</div>` : ""}
  <div class="card"><h2>كشف الحساب</h2><p class="mut" style="font-size:13px">موجب = عليه لنا (أو فلوس داخلة للخزينة) · سالب = له عندنا (أو فلوس خارجة)</p>
  ${rows.length ? `<div class="tw"><table><tr><th>التاريخ</th><th>المرجع</th><th>البيان</th><th>جنيه</th><th>ريال</th><th>رصيد ج</th><th>رصيد ر</th></tr>
  ${rows.map(r => `<tr ${r.opId ? `class="cl" data-o="${r.opId}"` : ""}><td class="n">${esc(r.date)}</td><td class="n">${esc(r.ref || "")}</td><td>${esc(r.text)}</td><td>${r.cur === "EGP" ? N(r.amt, r.amt < 0 ? "neg" : "") : ""}</td><td>${r.cur === "SAR" ? N(r.amt, r.amt < 0 ? "neg" : "") : ""}</td><td>${N(r.bE)}</td><td>${N(r.bS)}</td></tr>`).join("")}</table></div>` : `<p class="mut">لا توجد حركات</p>`}</div>`;
  bindRows();
  $("#ed").onclick = () => accountModal(a);
  $("#ps").onclick = () => printStatement(a, rows, { EGP: r2(bE), SAR: r2(bS) });
  $("#nt").onclick = () => transferModal(isC ? { from: id } : { to: id });
  if ($("#no")) $("#no").onclick = e => { e.preventDefault(); location.hash = "#/op/new"; setTimeout(() => { const i = $("[name=customer]"); if (i) { i.value = accLabel(a); i.dispatchEvent(new Event("change", { bubbles: true })); } }, 50); };
}

/* ---------- AI entry ---------- */
function aiModal() {
  modal(`<h2>✨ إدخال بالكلام</h2>
  <p class="mut" style="font-size:13px">اكتب العملية أو التحويل زي ما بتقولها، أو ارفع صورة إيصال/تذكرة. مثال:<br>
  «تذكرة القاهرة جدة لمحمد أحمد 01012345678 PNR KX7P2Q، بعناها 950 ريال بسعر 13.4، اشتريناها من مصر للطيران بـ 11800 جنيه، أحمد ليه 10% من الربح، ودفع 5000 كاش»<br>
  «حوّل 20000 من البنك لوكيل التأشيرات»</p>
  <textarea id="aiT" rows="6" placeholder="اكتب هنا…"></textarea><br><br>
  <label>صورة (اختياري)</label><input type="file" id="aiF" accept="image/*,application/pdf"><br><br>
  <div class="row"><button class="btn" id="aiGo">املأ البيانات</button><button class="btn g" id="aiX">إلغاء</button><span id="aiS" class="mut"></span></div>`, (m, close) => {
    $("#aiX", m).onclick = close; $("#aiT", m).focus();
    $("#aiGo", m).onclick = async () => {
      const text = $("#aiT", m).value.trim(), file = $("#aiF", m).files[0];
      if (!text && !file) return toast("اكتب العملية أو ارفع صورة");
      $("#aiGo", m).disabled = true; $("#aiS", m).textContent = "⏳ جاري القراءة…";
      try {
        const parts = [{ text: aiPrompt(text) }];
        if (file) { const d = await compress(file); parts.push({ inlineData: { mimeType: d.slice(5, d.indexOf(";")), data: d.split(",")[1] } }); }
        const raw = await api.ai(parts);
        const j = JSON.parse(raw.replace(/^```(json)?|```$/g, "").trim());
        close(); applyAI(j);
      } catch (e) { $("#aiS", m).textContent = "❌ " + (e.message || "فشل"); $("#aiGo", m).disabled = false; }
    };
  });
}
function aiPrompt(text) {
  const list = S.accounts.slice(0, 600).map(a => `${a.name}|${a.phone || ""}|${a.kind}`).join("\n");
  return `You are the data-entry assistant of an Egyptian travel agency accounting system (النسيم - إبتاح ترافيل). Today is ${today()}.
Read the user's Arabic (Egyptian) message and/or the attached image (ticket, visa, hotel voucher, bank/InstaPay receipt) and return ONLY JSON.
Currencies: "EGP" (جنيه/ج/مصري) or "SAR" (ريال/ر/سعودي). Numbers in western digits.
Existing accounts (name|phone|kind). When a person/company/treasury in the message matches one of these, use EXACTLY that name; otherwise write the new name as said:
${list || "(none yet)"}
Kinds: cash=treasury, bank=bank/wallet, custody=money held by an employee, customer, company=corporate customer, supplier, partner=commission earner, expense.
Return one of:
{"kind":"op","type":"ticket|visa|hotel|umrah|other","date":"YYYY-MM-DD","customer":{"name":"","phone":""},
 "details":{"pax":"","mobile":"","pnr":"","route":"","airline":"","travelDate":"","visaType":"","passport":"","hotel":"","city":"","checkIn":"","checkOut":"","program":"","desc":""},
 "saleRate":0,"buyRate":0,
 "sales":[{"account":"<who pays us, default the customer>","cur":"EGP|SAR","amount":0,"note":""}],
 "costs":[{"account":"<supplier we buy from>","cur":"EGP|SAR","amount":0,"note":""}],
 "comms":[{"account":"<who gets commission>","mode":"profit|sale|fixed","value":0,"cur":"EGP|SAR"}],
 "pays":[{"from":"<account money leaves>","to":"<account money goes to>","cur":"EGP|SAR","amount":0,"toCur":"","toAmount":0}],
 "closed":false,"note":"","unclear":"<Arabic note about anything missing or guessed, empty if none>"}
or {"kind":"transfer","date":"YYYY-MM-DD","from":"","to":"","amount":0,"cur":"EGP|SAR","toCur":"","toAmount":0,"note":"","unclear":""}
Rules: "بعنا/سعر البيع" = sales; "اشترينا/التكلفة/من المورد" = costs; "دفع/حوّل/استلمنا منه" by the customer = pays from customer to the named treasury (default the first cash account in the list). Rate words: "بسعر/المعامل" for SAR: sale rate vs purchase rate; if only one rate is given use it for both. "ليه X%" = commission mode profit unless "من البيع". "خلصت/اتقفلت" = closed true. Omit empty fields and empty arrays.
Message:
${text || "(see image)"}`;
}
function applyAI(j) {
  const ref = (name, phone) => { if (!name) return ""; const a = findAcc(name, phone); return a ? a.id : "new:" + String(name).trim(); };
  const cur = c => c === "SAR" ? "SAR" : "EGP";
  if (j.kind === "transfer") {
    const t = { from: ref(j.from), to: ref(j.to), amount: num(j.amount), cur: cur(j.cur), toCur: j.toCur && j.toCur !== j.cur ? cur(j.toCur) : "", toAmount: num(j.toAmount), date: j.date || today(), note: j.note || "" };
    transferModal(t); if (j.unclear) toast(j.unclear); return;
  }
  const custName = j.customer?.name || j.details?.pax || "", custId = ref(custName, j.customer?.phone || j.details?.mobile);
  const det = {}; Object.entries(j.details || {}).forEach(([k, v]) => { if (v) det[k] = String(v); });
  if (!det.pax && custName) det.pax = custName; if (!det.mobile && j.customer?.phone) det.mobile = j.customer.phone;
  S.draft = {
    type: TYPES[j.type] ? j.type : "other", date: j.date || today(), status: "open", customer: custId, details: det,
    saleRate: num(j.saleRate) || num(j.buyRate) || "", buyRate: num(j.buyRate) || num(j.saleRate) || "",
    sales: (j.sales || []).map(l => ({ acc: ref(l.account) || custId, cur: cur(l.cur), amount: num(l.amount), note: l.note || "" })),
    costs: (j.costs || []).map(l => ({ acc: ref(l.account), cur: cur(l.cur), amount: num(l.amount), note: l.note || "" })),
    comms: (j.comms || []).map(l => ({ acc: ref(l.account), mode: MODES[l.mode] ? l.mode : "profit", value: num(l.value), cur: cur(l.cur) })),
    pays: (j.pays || []).map(p => ({ from: ref(p.from) || custId, to: ref(p.to), cur: cur(p.cur), amount: num(p.amount), toCur: p.toCur && p.toCur !== p.cur ? cur(p.toCur) : "", toAmount: num(p.toAmount) })),
    files: [], note: j.note || "", aiNote: j.unclear || true, aiClosed: !!j.closed
  };
  if (!S.draft.sales.length) S.draft.sales = [{ acc: custId, cur: "EGP" }];
  if (!S.draft.costs.length) S.draft.costs = [{ cur: "EGP" }];
  S.dirty = false;
  if (location.hash === "#/op/new") route(); else location.hash = "#/op/new";
}

/* ---------- transfers ---------- */
function transferModal(t = {}) {
  modal(`<h2>${t.id ? "تعديل تحويل " + esc(t.no) : "تحويل بين حسابات"}</h2><div id="dls">${datalists()}</div>
  <form id="tf" autocomplete="off"><div class="grid g2">
   <div><label>من حساب *</label>${pickerHTML("from", t.from, "")}</div><div><label>إلى حساب *</label>${pickerHTML("to", t.to, "")}</div>
   <div><label>المبلغ *</label><input name="amount" inputmode="decimal" value="${t.amount || ""}"></div>
   <div><label>العملة</label><select name="cur">${["EGP", "SAR"].map(c => `<option value="${c}" ${t.cur === c ? "selected" : ""}>${CUR[c]}</option>`).join("")}</select></div>
   <div><label>يوصل بعملة (لو مختلفة)</label><select name="toCur"><option value="">نفس العملة</option>${["EGP", "SAR"].map(c => `<option value="${c}" ${t.toCur === c ? "selected" : ""}>${CUR[c]}</option>`).join("")}</select></div>
   <div><label>المبلغ الواصل</label><input name="toAmount" inputmode="decimal" value="${t.toAmount || ""}"></div>
   <div><label>التاريخ</label><input type="date" name="date" value="${t.date || today()}"></div>
   <div><label>بيان</label><input name="note" value="${esc(t.note || "")}"></div>
   <div style="grid-column:1/-1"><label>صورة الإيصال</label><input type="file" name="img" accept="image/*,application/pdf"></div>
  </div><br><div class="row"><button type="button" class="btn" id="sv">حفظ</button><button type="button" class="btn g" id="svp">حفظ وطباعة سند</button><button type="button" class="btn g" id="cx">إلغاء</button></div></form>`, (m, close) => {
    const f = $("#tf", m); bindPickers(f); $("#cx", m).onclick = close;
    const save = async print => {
      try { await createPending(f); } catch (e) { return toast("تعذر إنشاء الحساب: " + e.message); }
      const d = { from: pid(f.from), to: pid(f.to), amount: num(f.amount.value), cur: f.cur.value, toCur: f.toCur.value, toAmount: num(f.toAmount.value), date: f.date.value || today(), note: f.note.value.trim() };
      if (!d.from || !d.to || d.from === d.to) return toast("اكتب حسابين مختلفين");
      if (!d.amount) return toast("اكتب المبلغ");
      if (d.toCur && d.toCur !== d.cur && !d.toAmount) return toast("اكتب المبلغ الواصل");
      try {
        const id = t.id || api.newId("transfers"); const W = [];
        d.no = t.no || await api.nextNo("tr"); d.files = t.files || [];
        if (f.img.files[0]) { const fid = api.newId("accFiles"); W.push({ col: "accFiles", id: fid, data: { data: await compress(f.img.files[0]), name: f.img.files[0].name, trId: id, ts: Date.now() } }); d.files.push({ id: fid, name: f.img.files[0].name }); }
        d.createdAt = t.createdAt || Date.now(); d.by = S.email;
        W.unshift({ col: "transfers", id, data: d }); await api.commit(W);
        toast("تم حفظ التحويل " + d.no); close(); if (print) printTransfer({ id, ...d });
      } catch (e) { toast("لم يتم الحفظ: " + e.message); }
    };
    $("#sv", m).onclick = () => save(false); $("#svp", m).onclick = () => save(true);
  });
}
function viewTransfers() {
  $("#view").innerHTML = `<div class="row"><h1>التحويلات</h1><span class="sp"></span><button class="btn o" id="nt">+ تحويل جديد</button></div>
  <div class="card"><input id="q" placeholder="بحث بالاسم أو الرقم…"></div><div id="res"></div>`;
  const run = () => {
    const q = $("#q").value.trim().toLowerCase();
    const list = S.transfers.filter(t => !q || [t.no, accName(t.from), accName(t.to), t.note].join(" ").toLowerCase().includes(q)).sort(byNew);
    $("#res").innerHTML = list.length ? `<div class="tw"><table><tr><th>الرقم</th><th>التاريخ</th><th>من</th><th>إلى</th><th>المبلغ</th><th>بيان</th><th></th></tr>
    ${list.map(t => `<tr><td class="n">${esc(t.no)}</td><td class="n">${esc(t.date)}</td><td><a href="#/acc/${t.from}">${esc(accName(t.from))}</a></td><td><a href="#/acc/${t.to}">${esc(accName(t.to))}</a></td>
    <td>${N(t.amount)} ${CUR[t.cur]}${t.toCur && t.toCur !== t.cur ? ` ← ${fmt(t.toAmount)} ${CUR[t.toCur]}` : ""}</td><td>${esc(t.note || "")}</td>
    <td style="white-space:nowrap">${(t.files || []).map(f => `<button class="btn g sm" data-img="${f.id}">📎</button>`).join("")} <button class="btn g sm" data-p="${t.id}">طباعة</button> <button class="btn g sm" data-e="${t.id}">تعديل</button> <button class="btn red sm" data-d="${t.id}">حذف</button></td></tr>`).join("")}</table></div>` : `<p class="mut">لا توجد تحويلات</p>`;
  };
  $("#res").onclick = async e => {
    const b = e.target.closest("button"); if (!b) return; const t = S.transfers.find(x => x.id === (b.dataset.p || b.dataset.e || b.dataset.d));
    if (b.dataset.img) { const d = await api.get("accFiles", b.dataset.img); d && openData(d.data); }
    else if (b.dataset.p) printTransfer(t);
    else if (b.dataset.e) transferModal(t);
    else if (b.dataset.d && confirm(`حذف التحويل ${t.no}؟`)) api.commit([{ col: "transfers", id: t.id, del: true }, ...(t.files || []).map(f => ({ col: "accFiles", id: f.id, del: true }))]).then(() => toast("تم الحذف"));
  };
  $("#q").oninput = run; $("#nt").onclick = () => transferModal(); run();
}

/* ---------- reports ---------- */
let repF = null;
function viewReports() {
  const d = new Date(); repF = repF || { from: today().slice(0, 8) + "01", to: today() };
  $("#view").innerHTML = `<h1>التقارير</h1><div class="card row"><div><label>من</label><input type="date" id="fr" value="${repF.from}"></div><div><label>إلى</label><input type="date" id="to" value="${repF.to}"></div><span class="sp"></span><button class="btn g" id="csv">تحميل Excel (CSV)</button></div><div id="res"></div>`;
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
    const h = ["رقم القيد", "التاريخ", "تاريخ القفل", "النوع", "العميل", "الاسم", "الموبايل", "PNR", "بيع جنيه", "بيع ريال", "تكلفة جنيه", "تكلفة ريال", "سعر بيع الريال", "سعر شراء الريال", "إجمالي البيع ج", "إجمالي التكلفة ج", "الربح", "العمولات", "الصافي"];
    const rows = cur.map(o => [o.no, o.date, o.closedDate, TYPES[o.type], accName(o.customer), o.details?.pax, o.details?.mobile, o.details?.pnr, o.calc?.sale?.EGP, o.calc?.sale?.SAR, o.calc?.cost?.EGP, o.calc?.cost?.SAR, o.saleRate, o.buyRate, o.calc?.saleE, o.calc?.costE, o.calc?.profit, o.calc?.commT, o.calc?.net]);
    const csv = "﻿" + [h, ...rows].map(r => r.map(x => `"${String(x ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `تقرير-${repF.from}-${repF.to}.csv`; a.click();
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

boot();
if (DEMO) window.__t = { applyAI };
