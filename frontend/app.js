// WG Finance — phone app. Plain ES module, no build step.
// Talks to the Python API in /api (see api/index.py). All money maths is done
// on the server; this file only previews shares while you edit a receipt.

const ROOMMATES = ["Shin", "Fabian", "Pierre"];
const CODE = { Shin: "A", Fabian: "B", Pierre: "C" };
const COLOR = { Shin: "var(--shin)", Fabian: "var(--fabian)", Pierre: "var(--pierre)" };
const FOR_OPTIONS = [
  ["ALL", "Everyone"], ["A", "Shin"], ["B", "Fabian"], ["C", "Pierre"],
  ["AB", "Shin+Fabian"], ["BC", "Fabian+Pierre"], ["AC", "Shin+Pierre"],
];
const CATEGORIES = ["Food", "Drink", "Toiletries", "Household", "General"];
const METHODS = ["Twint", "Bank Transfer", "Cash"];
const REFRESH_AFTER_MS = 60_000;
// Shown in Settings so you can check the phone runs the latest version.
const APP_VERSION = "19";

const S = {
  token: localStorage.getItem("wg.token"),
  name: localStorage.getItem("wg.name"),
  data: readCachedState(),
  loadedAt: 0,
  loading: false,
  offline: false,
  // who: "all", "for:<name>" (receipts with a share for that person) or "paid:<name>"
  receiptsFilter: { month: thisMonth(), search: "", who: "all" },
  statsMonth: thisMonth(),
  statsScope: null, // a roommate's name, or "all" for the household; default: me
  draft: null,
  scan: null,
};

// ------------------------------------------------------------------------- //
// Helpers                                                                    //
// ------------------------------------------------------------------------- //

const app = document.getElementById("app");
const nf = new Intl.NumberFormat("de-CH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const chf = (x) => `CHF ${nf.format(Math.abs(x) < 0.005 ? 0 : x)}`;
const signed = (x) => (x > 0.004 ? "+" : x < -0.004 ? "−" : "") + chf(Math.abs(x));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const cents = (x) => Math.round(parseMoney(x) * 100);
const money2 = (x) => (typeof x === "number" ? x.toFixed(2) : x ?? "");

function thisMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function shiftMonth(month, step) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + step, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function monthLabel(month) {
  if (month === "all") return "All time";
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function dayLabel(iso) {
  if (!iso) return "Date unknown";
  const today = todayISO();
  const y = new Date(Date.now() - 86400000);
  const yesterday = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, "0")}-${String(y.getDate()).padStart(2, "0")}`;
  if (iso === today) return "Today";
  if (iso === yesterday) return "Yesterday";
  const [yy, mm, dd] = iso.split("-").map(Number);
  return new Date(yy, mm - 1, dd).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: yy === new Date().getFullYear() ? undefined : "numeric" });
}
function parseMoney(text) {
  const cleaned = String(text ?? "").replace(/[’'\s]/g, "").replace(/CHF/i, "").replace(",", ".");
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}
function forLabel(code) {
  return (FOR_OPTIONS.find(([c]) => c === code) || FOR_OPTIONS[0])[1];
}
function avatar(name, cls = "") {
  return `<span class="avatar ${cls}" style="--c:${COLOR[name] || "var(--ink-3)"}">${esc((name || "?")[0])}</span>`;
}
function readCachedState() {
  try { return JSON.parse(localStorage.getItem("wg.state") || "null"); } catch { return null; }
}

// ------------------------------------------------------------------------- //
// API                                                                        //
// ------------------------------------------------------------------------- //

async function api(path, { method = "GET", body, form } = {}) {
  const headers = {};
  if (S.token) headers.Authorization = `Bearer ${S.token}`;
  if (body) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(path, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  } catch {
    throw Object.assign(new Error("No connection. Check your internet and try again."), { network: true });
  }
  let payload = null;
  try { payload = await res.json(); } catch { /* empty body */ }
  if (res.status === 401 && S.token && path !== "/api/login") {
    logout("Your login expired. Please log in again.");
    throw new Error("Please log in again.");
  }
  if (res.status === 401 && !S.token && path === "/api/state") {
    location.hash = "#/login"; // guest view is switched off on the server
  }
  if (!res.ok) {
    const detail = payload?.detail;
    const message = Array.isArray(detail) ? detail.map((d) => d.msg).join(", ") : detail;
    throw Object.assign(new Error(message || `Something went wrong (${res.status}).`), { status: res.status });
  }
  return payload;
}

async function load(fresh = false) {
  if (S.loading) return;
  S.loading = true;
  renderRefreshing();
  try {
    S.data = await api(`/api/state${fresh ? "?fresh=1" : ""}`);
    S.loadedAt = Date.now();
    S.offline = false;
    try { localStorage.setItem("wg.state", JSON.stringify(S.data)); } catch { /* storage full */ }
  } catch (err) {
    // Keep showing the last saved data; say why it couldn't refresh.
    S.offline = Boolean(S.data) && err.message.startsWith("No connection");
    toast(err.message, true);
  } finally {
    S.loading = false;
    render();
  }
}

// Back to the guest view (read-only).
function logout(message) {
  S.token = null; S.name = null; S.data = null;
  localStorage.removeItem("wg.token");
  localStorage.removeItem("wg.name");
  localStorage.removeItem("wg.state");
  location.hash = message ? "#/login" : "#/home";
  render();
  if (message) toast(message, true);
  load();
}

// Guests can look at everything; adding, editing and paybacks need a login.
const isGuest = () => !S.token;
const WRITE_SCREENS = new Set(["add", "scan", "editor", "edit"]);

// ------------------------------------------------------------------------- //
// Toasts & bottom sheets                                                     //
// ------------------------------------------------------------------------- //

function toast(message, error = false) {
  const root = document.getElementById("toast-root");
  const el = document.createElement("div");
  el.className = `toast${error ? " error" : ""}`;
  el.textContent = message;
  root.replaceChildren(el);
  setTimeout(() => el.remove(), error ? 5000 : 2600);
}

let lockedScrollY = null;

function sizeSheet() {
  // Cap the sheet at 90% of the *visible* screen (visualViewport follows
  // Safari's toolbars and the on-screen keyboard; vh/dvh do not reliably).
  const h = window.visualViewport?.height || window.innerHeight;
  document.documentElement.style.setProperty("--sheet-max", `${Math.round(h * 0.9)}px`);
}

function openSheet(html) {
  const root = document.getElementById("sheet-root");
  sizeSheet();
  root.innerHTML = `<div class="sheet-backdrop" data-action="close-sheet"></div>
    <div class="sheet" role="dialog" aria-modal="true"><div class="grabber"></div>
    <div class="sheet-body">${html}</div></div>`;
  if (lockedScrollY === null) {
    // Pin the page where it is; body overflow:hidden alone does not stop
    // iOS Safari from scrolling the page behind the sheet.
    lockedScrollY = window.scrollY;
    document.body.style.top = `-${lockedScrollY}px`;
    document.body.classList.add("sheet-open");
  }
}
function closeSheet() {
  document.getElementById("sheet-root").innerHTML = "";
  if (lockedScrollY !== null) {
    document.body.classList.remove("sheet-open");
    document.body.style.top = "";
    window.scrollTo(0, lockedScrollY);
    lockedScrollY = null;
  }
}

// Touch handling so only the sheet's list ever scrolls (iOS Safari would
// otherwise hand the gesture to the page, which then bounces or scrolls):
// - when the list is at its very top/bottom, nudge it 1px inside, so iOS
//   scrolls the list instead of passing the swipe on to the page;
// - swipes on the backdrop, or on a list too short to scroll, do nothing.
const sheetRoot = document.getElementById("sheet-root");
sheetRoot.addEventListener("touchstart", (e) => {
  const body = e.target.closest(".sheet-body");
  if (!body) return;
  const max = body.scrollHeight - body.clientHeight;
  if (max <= 0) return;
  if (body.scrollTop <= 0) body.scrollTop = 1;
  else if (body.scrollTop >= max) body.scrollTop = max - 1;
}, { passive: true });
sheetRoot.addEventListener("touchmove", (e) => {
  const body = e.target.closest(".sheet-body");
  if (!body || body.scrollHeight <= body.clientHeight) e.preventDefault();
}, { passive: false });
window.visualViewport?.addEventListener("resize", sizeSheet);

// ------------------------------------------------------------------------- //
// Routing & layout                                                           //
// ------------------------------------------------------------------------- //

function route() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  return { name: parts[0] || "home", arg: parts[1] };
}

function nav(active) {
  const link = (name, ico, label) =>
    `<a href="#/${name}" class="${active === name ? "active" : ""}"><span class="ico">${ico}</span>${label}</a>`;
  return `<nav class="nav">
    ${link("home", "🏠", "Home")}
    ${link("receipts", "🧾", "Receipts")}
    ${isGuest() ? `<a href="#/login" aria-label="Log in"><span class="add">🔑</span></a>`
      : `<a href="#/add" aria-label="Add"><span class="add">+</span></a>`}
    ${link("balances", "⚖️", "Balances")}
    ${link("stats", "📊", "Stats")}
  </nav>`;
}

function topbar(title, sub = "", right = "") {
  return `<div class="topbar"><div><h1>${esc(title)}</h1>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</div>${right}</div>`;
}

function render() {
  const r = route();
  if (r.name === "login" || (isGuest() && WRITE_SCREENS.has(r.name))) {
    app.innerHTML = loginScreen(r.name !== "login");
    return;
  }
  if (!S.data) { app.innerHTML = `<div class="boot"><div class="spinner"></div></div>`; return; }
  const screens = {
    home: homeScreen, receipts: receiptsScreen, receipt: () => receiptScreen(r.arg),
    add: addScreen, scan: scanScreen, editor: editorScreen, edit: () => startEdit(r.arg),
    balances: balancesScreen, stats: statsScreen, settings: settingsScreen,
  };
  const screen = (screens[r.name] || homeScreen)();
  if (screen === null) return; // the screen redirected
  const activeTab = { receipt: "receipts", scan: "add", editor: "add", edit: "receipts" }[r.name] || r.name;
  app.innerHTML = `<main class="screen">${screen}</main>${nav(activeTab)}${
    S.offline ? `<div class="offline pill warn">Offline — showing saved data</div>` : ""}`;
  if (r.name === "editor") updateCheckBar();
  if (r.name === "settings") loadBackupStatus();
}

function renderRefreshing() {
  const btn = document.querySelector("[data-action=refresh]");
  if (btn) btn.innerHTML = `<span class="spinner sm"></span>`;
}

// ------------------------------------------------------------------------- //
// Login                                                                      //
// ------------------------------------------------------------------------- //

function loginScreen(needed = false) {
  return `<form class="login" data-form="login">
    <img class="logo" src="/icons/icon.svg" alt="">
    <h1>WG Finance</h1>
    <p class="muted" style="margin:0 0 24px">${needed
      ? "Log in to add or change receipts and paybacks."
      : "Log in to add receipts, edit them and record paybacks."}</p>
    <div class="stack">
      <label class="field"><span>Username</span><input class="input" name="username" autocomplete="username" autocapitalize="none" required></label>
      <label class="field"><span>Password</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn primary" type="submit">Log in</button>
    </div>
    <p class="muted small" style="margin-top:16px">You stay logged in on this phone. Forgot your password? Ask Shin.</p>
    <a class="btn ghost" href="#/home" style="margin-top:8px">👀 Continue as guest</a>
  </form>`;
}

async function submitLogin(form) {
  const button = form.querySelector("button");
  button.disabled = true;
  button.innerHTML = `<span class="spinner sm"></span> Logging in…`;
  try {
    const res = await api("/api/login", { method: "POST", body: { username: form.username.value, password: form.password.value } });
    S.token = res.token; S.name = res.name;
    localStorage.setItem("wg.token", res.token);
    localStorage.setItem("wg.name", res.name);
    S.data = null; // reload as the logged-in person ("me", your balance)
    location.hash = "#/home";
    render();
    await load(true);
  } catch (err) {
    toast(err.message, true);
    button.disabled = false;
    button.textContent = "Log in";
  }
}

// ------------------------------------------------------------------------- //
// Home                                                                       //
// ------------------------------------------------------------------------- //

// opts.matches: item names that matched a search (shown under the store);
// opts.shareOf: show this person's share as the amount, total underneath.
function receiptRow(r, showDate = true, opts = {}) {
  const who = r.payer || "⚠ unknown";
  const share = opts.shareOf ? r.shares[opts.shareOf] || 0 : null;
  const matches = opts.matches?.length
    ? `<div class="meta match">🔎 ${esc(opts.matches.slice(0, 2).join(", "))}${opts.matches.length > 2 ? ` +${opts.matches.length - 2}` : ""}</div>` : "";
  return `<a class="list-item" href="#/receipt/${encodeURIComponent(r.id)}">
    ${r.manual ? `<span class="avatar" style="--c:var(--surface-2);color:var(--ink)">✍️</span>` : avatar(r.payer)}
    <div class="grow"><div class="title">${esc(r.store)}</div>${matches}
      <div class="meta">${showDate ? `${esc(dayLabel(r.date))} · ` : ""}paid by ${esc(who)}${r.mismatch ? " · ⚠ check items" : ""}</div></div>
    ${share === null ? `<div class="amount">${chf(r.total)}</div>`
      : `<div style="text-align:right"><div class="amount">${chf(share)}</div><div class="meta">of ${chf(r.total)}</div></div>`}</a>`;
}

function settleRows(steps, withButtons = true) {
  return steps.map((s) => `<div class="list-item" style="cursor:default">
      <span class="pair">${avatar(s.from, "sm")}${avatar(s.to, "sm")}</span>
      <div class="grow"><div class="title">${esc(s.from)} → ${esc(s.to)}</div>
        <div class="amount">${chf(s.amount)}</div></div>
      ${withButtons && !isGuest() ? `<button class="btn small outline" data-action="settle" data-from="${esc(s.from)}" data-to="${esc(s.to)}" data-amount="${s.amount}" aria-label="Record that ${esc(s.from)} paid ${esc(s.to)}">Paid…</button>` : ""}
    </div>`).join("");
}

function homeScreen() {
  const d = S.data;
  const me = d.me;
  const month = thisMonth();
  const p = d.periods[month] || { total_paid: 0, people: {}, receipts: 0 };
  const last = d.periods[shiftMonth(month, -1)];
  const change = last && last.total_paid > 0 ? Math.round(((p.total_paid - last.total_paid) / last.total_paid) * 100) : null;
  const mine = me ? p.people[me] || { share: 0, paid: 0 } : null;
  const lastMine = me && last ? last.people[me]?.share || 0 : 0;
  // How far through the month we are, so the spending number has context.
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthPct = Math.round((now.getDate() / daysInMonth) * 100);
  const monthName = now.toLocaleDateString("en-GB", { month: "long" });
  const progress = `<div class="month-progress" role="progressbar" aria-valuenow="${monthPct}" aria-valuemin="0" aria-valuemax="100">
      <div style="width:${monthPct}%"></div></div>
    <div class="hint">Day ${now.getDate()} of ${daysInMonth} · ${monthPct}% of ${esc(monthName)} has passed</div>`;
  const hero = me
    ? `<div class="hero"><div class="label">Your expenses in ${esc(monthName)}</div>
        <div class="big num">${chf(mine.share)}</div>
        <div class="hint">Your share of everything bought${lastMine ? ` · ${chf(lastMine)} last month` : ""}</div>
        ${progress}</div>`
    : `<div class="hero"><div class="label">Household spent in ${esc(monthName)}</div>
        <div class="big num">${chf(p.total_paid)}</div>${progress}</div>`;
  let balanceTile = "";
  if (me) {
    const bal = d.balances[me];
    const [cls, note] = bal > 0.004 ? ["good", "others owe you"] : bal < -0.004 ? ["bad", "you owe — settle up below"] : ["", "all square ✓"];
    balanceTile = `<a class="tile" href="#/balances" style="color:inherit"><div class="label">Your balance ›</div>
      <div class="value amount ${cls}">${chf(Math.abs(bal))}</div><div class="note">${note}</div></a>`;
  }
  const recent = d.receipts.slice(0, 5);
  return `${topbar(isGuest() ? "WG Finance" : `Hi ${S.name || ""} 👋`, new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }),
      `<div class="row" style="gap:8px"><button class="icon-btn" data-action="refresh" aria-label="Refresh">↻</button>
       <a class="icon-btn" href="#/settings" aria-label="Settings">⚙️</a></div>`)}
    ${isGuest() ? `<a class="banner info guest-banner" href="#/login">👀 Guest view — you can look around. <b>Log in</b> to add or edit receipts ›</a>` : ""}
    ${hero}
    <div class="grid-2" style="margin-top:10px">
      ${balanceTile}
      <div class="tile"><div class="label">Household spent</div><div class="value num">${chf(p.total_paid)}</div>
        <div class="note">${change === null ? `${p.receipts} receipt(s)` : `${change >= 0 ? "▲" : "▼"} ${Math.abs(change)}% vs last month`}</div></div>
      ${me ? "" : `<div class="tile"><div class="label">Receipts</div><div class="value">${p.receipts}</div><div class="note">this month</div></div>`}
    </div>
    <div class="section-title">Settle up</div>
    ${d.settle_up.length ? `<div class="list">${settleRows(d.settle_up)}</div>` : `<div class="card muted">Everyone is square 🎉</div>`}
    <div class="section-title row" style="justify-content:space-between"><span>Recent</span><a href="#/receipts" class="small" style="text-transform:none;letter-spacing:0">See all</a></div>
    ${recent.length ? `<div class="list">${recent.map((r) => receiptRow(r)).join("")}</div>`
      : `<div class="card empty"><div class="big">🧾</div>No receipts yet.${isGuest() ? "" : " Tap + to add one."}</div>`}`;
}

// ------------------------------------------------------------------------- //
// Receipts list & detail                                                     //
// ------------------------------------------------------------------------- //

function monthSwitch(value, action) {
  const now = thisMonth();
  return `<div class="month-switch">
    <button data-action="${action}" data-step="-1" aria-label="Previous month" ${value === "all" ? "disabled" : ""}>‹</button>
    <button class="label" data-action="pick-month" data-target="${action}" aria-label="Choose month">${esc(monthLabel(value))} ▾</button>
    <button data-action="${action}" data-step="1" aria-label="Next month" ${value === "all" || value >= now ? "disabled" : ""}>›</button>
    <button class="all" data-action="${action}" data-step="all">${value === "all" ? "Month" : "All"}</button>
  </div>`;
}

// Bottom sheet listing every month (newest year first) with its total spend,
// so any month is one tap away instead of several ‹ presses.
function monthPicker(target) {
  const current = target === "stats-month" ? S.statsMonth : S.receiptsFilter.month;
  const now = thisMonth();
  const known = Object.keys(S.data.periods).filter((k) => k !== "all");
  for (const r of S.data.receipts) if (r.date) known.push(r.date.slice(0, 7));
  const first = known.reduce((a, b) => (b < a ? b : a), now);
  const years = [];
  for (let y = Number(now.slice(0, 4)); y >= Number(first.slice(0, 4)); y--) years.push(y);
  // Newest first, both for years and for the months inside each year.
  // The number is the logged-in person's share (household total otherwise).
  const me = S.data.me;
  const amountFor = (month) => {
    const period = S.data.periods[month];
    return me ? period?.people[me]?.share || 0 : period?.total_paid || 0;
  };
  const cell = (month) => {
    const amount = amountFor(month);
    const name = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1).toLocaleDateString("en-GB", { month: "short" });
    return `<button class="month-cell ${month === current ? "on" : ""} ${amount ? "" : "empty-month"}"
      data-action="set-month" data-target="${target}" data-month="${month}">
      <span>${esc(name)}</span><small class="num">${amount ? Math.round(amount) : "–"}</small></button>`;
  };
  const monthsOf = (y) => Array.from({ length: 12 }, (_, i) => `${y}-${String(12 - i).padStart(2, "0")}`)
    .filter((m) => m <= now);
  openSheet(`<h2>Choose a month</h2>
    <button class="btn ${current === "all" ? "primary" : ""}" data-action="set-month" data-target="${target}" data-month="all">All time</button>
    ${years.map((y) => `<div class="section-title">${y}</div><div class="month-grid">${
      monthsOf(y).map(cell).join("")}</div>`).join("")}
    <p class="muted small" style="margin:12px 4px 0">${me
      ? `Numbers show <b>your share</b> (${esc(me)}) in CHF for each month.`
      : "Numbers show CHF spent by the household each month."}</p>`);
}

// Search text is compared without case, accents, spaces or punctuation, and
// every word must appear: "yakult", "Yakult 6x6" and "joghurt erdbeer" work.
function normalize(text) {
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function searchWords(query) {
  return query.split(/\s+/).map(normalize).filter(Boolean);
}

function tokens(text) {
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .split(/[^a-z0-9]+/).filter(Boolean);
}

// Edit distance (insert, delete, replace, or swap two neighbouring letters),
// stopping early once it is over `max`.
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      cur.push(d);
      rowMin = Math.min(rowMin, d);
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

// How many typos a search word may contain and still match.
function allowedTypos(word) {
  return word.length <= 3 ? 0 : word.length <= 7 ? 1 : 2;
}

// 2 = the word appears exactly, 1 = a word in the text is spelled nearly the
// same (e.g. "yakult" finds the misread "Vakult"), 0 = no match.
function wordScore(word, text) {
  if (normalize(text).includes(word)) return 2;
  const max = allowedTypos(word);
  if (!max) return 0;
  for (const t of tokens(text)) {
    if (editDistance(word, t, max) <= max) return 1;
    // Still typing: "vakul" should find "yakult" too.
    if (word.length >= 5 && t.length > word.length && editDistance(word, t.slice(0, word.length), max) <= max) return 1;
  }
  return 0;
}

// Every word must match; the score is the weakest word's (2 exact, 1 similar).
function matchScore(text, words) {
  let score = 2;
  for (const w of words) {
    score = Math.min(score, wordScore(w, text));
    if (!score) return 0;
  }
  return score;
}

// Returns [{ receipt, matches }]. A search looks through ALL months, so an
// item bought in September is found while December is selected.
function filteredReceipts() {
  const f = S.receiptsFilter;
  const me = S.data.me;
  const words = searchWords(f.search);
  const out = [];
  for (const r of S.data.receipts) {
    if (!words.length && f.month !== "all" && !(r.date || "").startsWith(f.month)) continue;
    if (f.who.startsWith("for:") && !((r.shares[f.who.slice(4)] || 0) > 0.004)) continue;
    if (f.who.startsWith("paid:") && r.payer !== f.who.slice(5)) continue;
    let matches = [];
    if (words.length) {
      const scored = r.items.map((i) => [i.name, matchScore(i.name, words)]).filter(([, sc]) => sc);
      // Exact item matches first; similar spellings are marked with ≈.
      scored.sort((a, b) => b[1] - a[1]);
      matches = [...new Set(scored.map(([name, sc]) => (sc === 2 ? name : `≈ ${name}`)))];
      const hit = matches.length || matchScore(`${r.store} ${r.notes}`, words)
        || matchScore(`${r.store} ${r.items.map((i) => `${i.name} ${i.category}`).join(" ")}`, words);
      if (!hit) continue;
    }
    out.push({ receipt: r, matches });
  }
  return out;
}

function receiptsListHtml() {
  const f = S.receiptsFilter;
  const me = S.data.me;
  const found = filteredReceipts();
  const searching = searchWords(f.search).length > 0;
  if (!found.length) {
    return `<div class="card empty"><div class="big">🔍</div>${searching
      ? `Nothing found for “${esc(f.search.trim())}” in any month.`
      : "No receipts here. Try another month or filter."}</div>`;
  }
  const forWho = f.who.startsWith("for:") ? f.who.slice(4) : null;
  const total = found.reduce((sum, { receipt: r }) => sum + cents(forWho ? r.shares[forWho] : r.total), 0) / 100;
  const similar = found.some(({ matches }) => matches.some((m) => m.startsWith("≈")));
  let html = `<div class="muted small" style="margin:12px 4px 0">${searching ? "Searching all months · " : ""}${found.length} receipt(s) · ${
    !forWho ? "" : forWho === me ? "your share " : `${esc(forWho)}'s share `}<b>${chf(total)}</b>${similar ? " · ≈ = similar spelling" : ""}</div>`;
  let day = null;
  let open = false;
  for (const { receipt: r, matches } of found) {
    if (r.date !== day) {
      if (open) html += `</div>`;
      day = r.date;
      html += `<div class="day-header">${esc(dayLabel(r.date))}</div><div class="list">`;
      open = true;
    }
    html += receiptRow(r, false, { matches, shareOf: forWho });
  }
  return html + (open ? `</div>` : "");
}

// Roommates with the logged-in person first.
function byMeFirst() {
  const me = S.data.me;
  return ROOMMATES.includes(me) ? [me, ...ROOMMATES.filter((n) => n !== me)] : ROOMMATES;
}

function receiptsScreen() {
  const f = S.receiptsFilter;
  return `${topbar("Receipts")}
    <div class="stack">
      ${monthSwitch(f.month, "receipts-month")}
      <input class="search" type="search" placeholder="Search store or item (all months)…" value="${esc(f.search)}" data-bind="receipts-search" enterkeyhint="search">
      <div class="chips">${[
        ["all", "All"],
        ...byMeFirst().map((n) => [`for:${n}`, n === S.data.me ? "For me" : `For ${n}`]),
        ...byMeFirst().map((n) => [`paid:${n}`, n === S.data.me ? "Paid by me" : `Paid by ${n}`]),
      ].map(([v, label]) => `<button class="chip ${f.who === v ? "on" : ""}" data-action="receipts-who" data-who="${v}">${esc(label)}</button>`).join("")}</div>
    </div>
    <div id="receipts-list">${receiptsListHtml()}</div>`;
}

function receiptScreen(id) {
  const r = S.data.receipts.find((x) => x.id === decodeURIComponent(id || ""));
  if (!r) return `<button class="back" data-action="back">‹ Back</button><div class="card empty">This receipt no longer exists.</div>`;
  return `<button class="back" data-action="back">‹ Receipts</button>
    <div class="detail-head">
      <div class="store">${r.manual ? "✍️ " : ""}${esc(r.store)}</div>
      <div class="total num">${chf(r.total)}</div>
      <div class="muted">${esc(dayLabel(r.date))} · paid by <b>${esc(r.payer || r.raw_payer || "unknown")}</b></div>
    </div>
    ${r.mismatch ? `<div class="banner warn" style="margin-top:12px">⚠ The items add up to ${chf(r.items_total)}, not ${chf(r.total)} (${signed(r.items_total - r.total)}). ${isGuest() ? "" : "Tap Edit to fix the items or the total."}</div>` : ""}
    ${!r.payer ? `<div class="banner bad" style="margin-top:12px">Payer “${esc(r.raw_payer)}” isn't a roommate, so this receipt is left out of balances. Edit it to choose who paid.</div>` : ""}
    <div class="section-title">Who pays what</div>
    <div class="card"><div class="shares">${ROOMMATES.map((n) =>
      `<span class="share" style="--c:${COLOR[n]}"><span class="dot">${n[0]}</span>${esc(n)} <b class="num">${chf(r.shares[n])}</b></span>`).join("")}</div></div>
    <div class="section-title">Items (${r.items.length})</div>
    <div class="list">${r.items.map((i) => `<div class="list-item" style="cursor:default">
        <div class="grow"><div class="title">${i.qty !== 1 ? `${+i.qty.toFixed(3)} × ` : ""}${esc(i.name)}</div>
          <div class="meta">${esc(i.category)} · for ${esc(forLabel(i.beneficiary))}</div></div>
        <div class="amount ${i.line_total < 0 ? "good" : ""}">${chf(i.line_total)}</div></div>`).join("") || `<div class="list-item muted">No items saved.</div>`}
    </div>
    ${r.header_discount ? `<div class="card" style="margin-top:10px"><div class="kv"><span class="k">Receipt discount</span><span class="num">−${chf(r.header_discount)}</span></div></div>` : ""}
    ${r.notes ? `<div class="card muted small" style="margin-top:10px">${esc(r.notes)}</div>` : ""}
    ${isGuest() ? `<a class="btn ghost" href="#/login" style="margin-top:20px">🔑 Log in to edit or delete</a>`
      : `<div class="grid-2" style="margin-top:20px">
      <a class="btn" href="#/edit/${encodeURIComponent(r.id)}">✏️ Edit</a>
      <button class="btn danger" data-action="delete" data-id="${esc(r.id)}">🗑 Delete</button>
    </div>`}`;
}

// ------------------------------------------------------------------------- //
// Add: choose, scan, manual                                                  //
// ------------------------------------------------------------------------- //

function addScreen() {
  return `${topbar("Add", "What would you like to add?")}
    <div class="stack">
      <button class="big-choice" data-action="pick-photo" data-capture="1"><span class="emoji">📷</span>
        <span><div class="t">Scan a receipt</div><div class="d">Take a photo — the items are read for you.</div></span></button>
      <button class="big-choice" data-action="pick-photo"><span class="emoji">🖼️</span>
        <span><div class="t">Choose a photo</div><div class="d">Use a receipt picture from your gallery.</div></span></button>
      <button class="big-choice" data-action="new-typed"><span class="emoji">⌨️</span>
        <span><div class="t">Type a receipt by hand</div><div class="d">Several items, each for whoever it's for.</div></span></button>
      <button class="big-choice" data-action="new-manual"><span class="emoji">✍️</span>
        <span><div class="t">Payment without receipt</div><div class="d">E.g. cutlery, a deposit, a Twint payment.</div></span></button>
      <button class="big-choice" data-action="settle"><span class="emoji">💸</span>
        <span><div class="t">Record a payback</div><div class="d">Someone paid back money they owed.</div></span></button>
    </div>
    <input type="file" accept="image/*" capture="environment" class="hidden" id="photo-camera">
    <input type="file" accept="image/*" class="hidden" id="photo-gallery">`;
}

function scanScreen() {
  const sc = S.scan;
  if (!sc) { location.hash = "#/add"; return null; }
  return `<button class="back" data-action="cancel-scan">‹ Cancel</button>
    ${topbar(sc.error ? "Couldn't read it" : "Reading receipt…")}
    <img class="photo-preview" src="${sc.preview}" alt="Receipt photo">
    ${sc.error
      ? `<div class="banner bad" style="margin-top:12px">${esc(sc.error)}</div>
         <div class="grid-2" style="margin-top:12px"><button class="btn primary" data-action="retry-scan">Try again</button>
         <button class="btn" data-action="scan-to-manual">Type it in</button></div>`
      : `<div class="progress"><div></div></div>
         <p class="muted small" style="text-align:center">This usually takes 5–20 seconds. You can check and fix everything afterwards.</p>`}`;
}

async function compressImage(file) {
  // Phone photos are often 4–10 MB; the server accepts at most ~4 MB per request.
  const maxSide = 2400, maxPixels = 5_000_000;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    bitmap = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("This photo format isn't supported. Try a JPEG or PNG."));
      img.src = URL.createObjectURL(file);
    });
  }
  const w0 = bitmap.width, h0 = bitmap.height;
  const scale = Math.min(1, maxSide / Math.max(w0, h0), Math.sqrt(maxPixels / (w0 * h0)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w0 * scale);
  canvas.height = Math.round(h0 * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.88, 0.8, 0.7, 0.6]) {
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", quality));
    if (blob && blob.size < 3_500_000) return blob;
  }
  throw new Error("The photo is too large. Try again with a closer, simpler shot.");
}

// Right after the camera or photo picker closes, iPhones often drop the
// first request ("Load failed"), and the server or receipt reader can have a
// passing hiccup (502/503/504). Try up to 3 times before showing an error.
async function uploadForParsing(blob, file) {
  const waits = [800, 2000];
  for (let attempt = 0; ; attempt++) {
    const form = new FormData();
    form.append("file", blob, "receipt.jpg");
    try {
      return await api("/api/parse", { method: "POST", form });
    } catch (err) {
      const passing = err.network || [502, 503, 504].includes(err.status);
      if (!passing || attempt >= waits.length || !S.scan || S.scan.file !== file) throw err;
      await new Promise((resolve) => setTimeout(resolve, waits[attempt]));
      if (!S.scan || S.scan.file !== file) throw err; // cancelled meanwhile
    }
  }
}

async function startScan(file) {
  S.scan = { file, preview: URL.createObjectURL(file), error: null };
  location.hash = "#/scan";
  render();
  try {
    const blob = await compressImage(file);
    const parsed = await uploadForParsing(blob, file);
    if (!S.scan || S.scan.file !== file) return; // cancelled meanwhile
    S.draft = {
      mode: "receipt", id: null, store: parsed.store || "", date: parsed.date || todayISO(),
      payer: S.data.me || ROOMMATES[0], total: parsed.total || 0, header_discount: parsed.header_discount || 0, notes: "",
      items: parsed.items.length ? parsed.items : [{ name: "", category: "General", qty: 1, line_total: 0, beneficiary: "ALL" }],
      fromScan: true,
    };
    S.scan = null;
    location.hash = "#/editor";
  } catch (err) {
    if (!S.scan || S.scan.file !== file) return;
    S.scan.error = err.message;
    render();
  }
}

// A receipt typed in by hand: as many items as needed, each with its own
// "for whom". The total adds itself up from the items until it is edited.
function newTypedDraft(firstItem) {
  return {
    mode: "receipt", id: null, store: "", date: todayISO(), payer: S.data.me || ROOMMATES[0],
    total: 0, header_discount: 0, notes: "", manual: true, typed: true, autoTotal: true,
    items: [firstItem || { name: "", category: "General", qty: 1, line_total: "", beneficiary: "ALL" }],
  };
}

function syncAutoTotal() {
  const d = S.draft;
  if (!d || !d.autoTotal) return;
  const sum = d.items.reduce((acc, i) => acc + cents(i.line_total), 0) - cents(d.header_discount);
  d.total = (sum / 100).toFixed(2);
  const input = document.querySelector('[data-draft="total"]');
  if (input && document.activeElement !== input) input.value = d.total;
}

function newManualDraft() {
  return {
    mode: "manual", id: null, store: "", date: todayISO(), payer: S.data.me || ROOMMATES[0],
    total: 0, header_discount: 0, notes: "", category: "Household", beneficiary: "ALL", items: [],
  };
}

function startEdit(id) {
  const r = S.data.receipts.find((x) => x.id === decodeURIComponent(id || ""));
  if (!r) { location.hash = "#/receipts"; return null; }
  S.draft = {
    mode: "receipt", id: r.id, store: r.store, date: r.date || todayISO(),
    payer: r.payer || S.data.me || ROOMMATES[0], total: r.total, header_discount: r.header_discount,
    notes: r.notes, manual: r.manual, items: r.items.map((i) => ({ ...i })),
  };
  location.replace("#/editor");
  return null;
}

// ------------------------------------------------------------------------- //
// Editor (receipt or manual payment)                                         //
// ------------------------------------------------------------------------- //

function segButtons(name, options, value) {
  return `<div class="seg">${options.map(([v, label]) =>
    `<button type="button" class="${v === value ? "on" : ""}" data-action="seg" data-name="${name}" data-value="${esc(v)}">${esc(label)}</button>`).join("")}</div>`;
}

function selectHtml(attrs, options, value) {
  return `<select class="select" ${attrs}>${options.map(([v, label]) =>
    `<option value="${esc(v)}" ${v === value ? "selected" : ""}>${esc(label)}</option>`).join("")}</select>`;
}

function editorScreen() {
  const d = S.draft;
  if (!d) { location.hash = "#/add"; return null; }
  const payer = segButtons("payer", ROOMMATES.map((n) => [n, n]), d.payer);
  if (d.mode === "manual") {
    return `<button class="back" data-action="cancel-edit">‹ Cancel</button>
      ${topbar("Payment without receipt")}
      <div class="stack">
        <label class="field"><span>What was it for?</span><input class="input" data-draft="store" value="${esc(d.store)}" placeholder="e.g. Cutlery — plates, forks, knives"></label>
        <div class="grid-2">
          <label class="field"><span>Amount (CHF)</span><input class="input money" inputmode="decimal" data-draft="total" value="${d.total ? d.total : ""}" placeholder="0.00"></label>
          <label class="field"><span>Date</span><input class="input" type="date" data-draft="date" value="${esc(d.date)}"></label>
        </div>
        <div class="field"><span>Paid by</span>${payer}</div>
        <label class="field"><span>Shared between</span>${selectHtml('data-draft="beneficiary"', FOR_OPTIONS, d.beneficiary)}</label>
        <label class="field"><span>Category</span>${selectHtml('data-draft="category"', CATEGORIES.map((c) => [c, c]), d.category)}</label>
        <label class="field"><span>Note (optional)</span><input class="input" data-draft="notes" value="${esc(d.notes)}"></label>
        <button class="btn ghost" type="button" data-action="manual-to-items">+ Split into several items (e.g. some for me, some for others)</button>
      </div>
      <div class="check-bar" id="check-bar"></div>`;
  }
  return `<button class="back" data-action="cancel-edit">‹ Cancel</button>
    ${topbar(d.id ? "Edit receipt" : d.typed ? "New receipt" : "Check receipt",
      d.fromScan ? "Read from your photo — please check the amounts."
        : d.typed ? "Add each item and choose who it's for." : "")}
    <div class="stack">
      <label class="field"><span>Store</span><input class="input" data-draft="store" value="${esc(d.store)}"></label>
      <div class="grid-2">
        <label class="field"><span>Date</span><input class="input" type="date" data-draft="date" value="${esc(d.date)}"></label>
        <label class="field"><span>${d.autoTotal ? "Total (adds up itself)" : "Total on receipt"}</span><input class="input money" inputmode="decimal" data-draft="total" value="${esc(money2(d.total))}"></label>
      </div>
      <div class="field"><span>Paid by</span>${payer}</div>
    </div>
    <div class="section-title">Items (<span id="item-count">${d.items.length}</span>)</div>
    <div id="items">${d.items.map(itemCard).join("")}</div>
    <button class="btn ghost" data-action="add-item" style="margin-top:6px">+ Add item</button>
    <details class="card" style="margin-top:10px"><summary class="muted">More: receipt discount & note</summary>
      <div class="stack" style="margin-top:10px">
        <label class="field"><span>Receipt-wide discount (CHF, not already in the items)</span><input class="input money" inputmode="decimal" data-draft="header_discount" value="${d.header_discount || ""}" placeholder="0.00"></label>
        <label class="field"><span>Note</span><input class="input" data-draft="notes" value="${esc(d.notes)}"></label>
      </div></details>
    <div class="check-bar" id="check-bar"></div>`;
}

function itemCard(item, i) {
  return `<div class="item-card" data-index="${i}">
    <div class="top">
      <input class="input" data-item="${i}" data-field="name" value="${esc(item.name)}" placeholder="Item name">
      <input class="input money" inputmode="decimal" data-item="${i}" data-field="line_total" value="${esc(money2(item.line_total))}" placeholder="0.00" aria-label="Amount in CHF">
    </div>
    <div class="bottom">
      ${selectHtml(`data-item="${i}" data-field="beneficiary" aria-label="Who is it for"`, FOR_OPTIONS, item.beneficiary)}
      ${selectHtml(`data-item="${i}" data-field="category" aria-label="Category"`, CATEGORIES.map((c) => [c, c]), item.category)}
      <button class="remove" data-action="remove-item" data-index="${i}" aria-label="Remove item">✕</button>
    </div></div>`;
}

function draftItems(d) {
  if (d.mode === "manual") {
    return [{ name: d.store, category: d.category, qty: 1, line_total: d.total, beneficiary: d.beneficiary }];
  }
  return d.items;
}

// Preview only — the server recomputes the exact split when saving.
function previewShares(items, headerDiscount) {
  const exact = { A: 0, B: 0, C: 0 };
  for (const item of items) {
    const code = item.beneficiary === "ALL" ? "ABC" : item.beneficiary;
    for (const c of code) exact[c] += cents(item.line_total) / code.length;
  }
  const disc = cents(headerDiscount);
  if (disc) {
    const w = Object.fromEntries(Object.entries(exact).map(([k, v]) => [k, Math.max(0, v)]));
    const total = w.A + w.B + w.C || 3;
    for (const c of "ABC") exact[c] -= (disc * (w.A + w.B + w.C ? w[c] : 1)) / total;
  }
  return Object.fromEntries(ROOMMATES.map((n) => [n, Math.round(exact[CODE[n]]) / 100]));
}

function updateCheckBar() {
  const bar = document.getElementById("check-bar");
  const d = S.draft;
  if (!bar || !d) return;
  const count = document.getElementById("item-count");
  if (count) count.textContent = d.items.length;
  const items = draftItems(d);
  const itemsCents = items.reduce((s, i) => s + cents(i.line_total), 0) - cents(d.header_discount);
  const gap = itemsCents - cents(d.total);
  const shares = previewShares(items, d.header_discount);
  const status = d.mode === "manual"
    ? `<div class="status muted">Split:</div>`
    : Math.abs(gap) <= 1
      ? `<div class="status good">✓ Items match the total (${chf(itemsCents / 100)})</div>`
      : `<div class="status warn">⚠ Items add up to ${chf(itemsCents / 100)} — ${chf(Math.abs(gap) / 100)} ${gap > 0 ? "more" : "less"} than the total</div>`;
  bar.innerHTML = `${status}
    <div class="shares" style="margin-bottom:10px">${ROOMMATES.filter((n) => Math.abs(shares[n]) > 0.004).map((n) =>
      `<span class="share" style="--c:${COLOR[n]}"><span class="dot">${n[0]}</span><b class="num">${chf(shares[n])}</b></span>`).join("") || `<span class="muted small">Enter an amount</span>`}</div>
    <button class="btn primary" data-action="save-draft">${d.id ? "Save changes" : "Save"}</button>`;
}

async function saveDraft(button) {
  const d = S.draft;
  const items = draftItems(d)
    .map((i) => ({ ...i, line_total: parseMoney(i.line_total), qty: Number(i.qty) || 1 }))
    .filter((i) => i.name.trim() || i.line_total !== 0); // skip untouched blank rows
  if (!d.store.trim()) return toast(d.mode === "manual" ? "Say what it was for." : "Enter the store name.", true);
  if (d.mode === "manual" && !(parseMoney(d.total) > 0)) return toast("Enter an amount above 0.", true);
  if (!items.length) return toast("Add at least one item.", true);
  const body = {
    date: d.date || todayISO(), store: d.store.trim(), payer: d.payer, total: parseMoney(d.total),
    header_discount: parseMoney(d.header_discount), notes: d.notes || "", manual: d.mode === "manual" || !!d.manual, items,
  };
  button.disabled = true;
  button.innerHTML = `<span class="spinner sm"></span> Saving…`;
  try {
    if (d.id) await api(`/api/receipts/${encodeURIComponent(d.id)}`, { method: "PUT", body });
    else await api("/api/receipts", { method: "POST", body });
    toast(d.id ? "Changes saved ✓" : `Saved ${chf(body.total)} — paid by ${body.payer} ✓`);
    const wasEdit = d.id;
    S.draft = null;
    location.hash = wasEdit ? `#/receipt/${encodeURIComponent(wasEdit)}` : "#/home";
    await load(true);
  } catch (err) {
    toast(err.message, true);
    button.disabled = false;
    button.textContent = d.id ? "Save changes" : "Save";
  }
}

// ------------------------------------------------------------------------- //
// Balances                                                                   //
// ------------------------------------------------------------------------- //

function balancesScreen() {
  const d = S.data;
  const cards = ROOMMATES.map((n) => {
    const b = d.balances[n];
    const pill = b > 0.004 ? `<span class="pill good">▲ is owed</span>` : b < -0.004 ? `<span class="pill bad">▼ owes</span>` : `<span class="pill">● square</span>`;
    return `<div class="list-item" style="cursor:default">${avatar(n)}
      <div class="grow"><div class="title">${esc(n)}${n === d.me ? ` <span class="muted small">(you)</span>` : ""}</div>${pill}</div>
      <div class="amount ${b > 0.004 ? "good" : b < -0.004 ? "bad" : ""}">${chf(Math.abs(b))}</div></div>`;
  }).join("");
  const parts = ROOMMATES.map((n) => {
    const p = d.balance_parts[n];
    return `<div class="card"><div class="row">${avatar(n, "sm")}<b>${esc(n)}</b></div>
      <div class="kv small"><span class="k">Paid at the till</span><span class="num">${chf(p.paid)}</span></div>
      <div class="kv small"><span class="k">− Their share of items</span><span class="num">${chf(p.share)}</span></div>
      <div class="kv small"><span class="k">+ Paybacks sent</span><span class="num">${chf(p.settlements_paid)}</span></div>
      <div class="kv small"><span class="k">− Paybacks received</span><span class="num">${chf(p.settlements_received)}</span></div>
      <div class="kv"><span class="k"><b>= Balance</b></span><b class="num">${signed(d.balances[n])}</b></div></div>`;
  }).join("");
  return `${topbar("Balances", "Who owes whom right now", `<button class="icon-btn" data-action="refresh" aria-label="Refresh">↻</button>`)}
    ${Math.abs(d.unallocated) > 0.009 ? `<button class="banner warn banner-btn" data-action="receipts-sheet" data-period="all" data-mismatch="1" style="margin-bottom:10px">⚠ ${((n) => n === 1 ? "1 receipt doesn't" : `${n} receipts don't`)(d.receipts.filter((r) => r.mismatch).length)} add up to the total (${chf(Math.abs(d.unallocated))} unassigned). <b>${isGuest() ? "Tap to see" : "Tap to fix"} ›</b></button>` : ""}
    <div class="list">${cards}</div>
    <div class="section-title">Settle up</div>
    ${d.settle_up.length ? `<div class="list">${settleRows(d.settle_up)}</div><p class="muted small" style="margin:8px 4px">${isGuest() ? "Log in to record a payback." : "Tap “Paid” after sending the money — it's recorded and balances update."}</p>`
      : `<div class="card muted">Everyone is square 🎉</div>`}
    ${isGuest() ? "" : `<button class="btn" data-action="settle" style="margin-top:10px">💸 Record another payback</button>`}
    <div class="section-title">Payback history</div>
    ${d.settlements.length ? `<div class="list">${d.settlements.slice(0, 30).map((s) => `<div class="list-item" style="cursor:default">
        <span class="pair">${avatar(s.from, "sm")}${avatar(s.to, "sm")}</span>
        <div class="grow"><div class="title">${esc(s.from)} → ${esc(s.to)}</div><div class="meta">${esc(dayLabel(s.date))} · ${esc(s.method)}</div></div>
        <div class="amount">${chf(s.amount)}</div></div>`).join("")}</div>` : `<div class="card muted">No paybacks yet.</div>`}
    <details style="margin-top:16px"><summary class="section-title" style="display:list-item;cursor:pointer">How is this calculated?</summary>
      <div class="stack">${parts}</div>
      <p class="muted small" style="margin:8px 4px">Each item is split evenly between the people it's for. Receipt-wide discounts are shared in proportion to what each person bought.</p>
    </details>`;
}

function settleSheet({ from, to, amount, method } = {}) {
  const me = S.data.me;
  from = from || me || ROOMMATES[1];
  to = to || ROOMMATES.find((n) => n !== from);
  openSheet(`<h2>Record a payback</h2>
    <form class="stack" data-form="settle">
      <div class="field"><span>Who paid?</span>${segButtons("settle-from", ROOMMATES.map((n) => [n, n]), from)}</div>
      <div class="field"><span>To whom?</span>${segButtons("settle-to", ROOMMATES.map((n) => [n, n]), to)}</div>
      <label class="field"><span>Amount (CHF)</span><input class="input money" name="amount" inputmode="decimal" value="${amount ? amount.toFixed(2) : ""}" placeholder="0.00" required></label>
      <div class="field"><span>How?</span>${segButtons("settle-method", METHODS.map((m) => [m, m === "Bank Transfer" ? "Bank" : m]), method || "Twint")}</div>
      <button class="btn primary" type="submit" disabled data-arm>Continue</button>
      <button class="btn" type="button" data-action="close-sheet">Cancel</button>
    </form>`);
  armButtons();
}

// Buttons marked data-arm only become tappable a moment after they appear,
// so the tap that opened a sheet (or a quick double-tap) can't press them.
function armButtons(delay = 600) {
  setTimeout(() => document.querySelectorAll(".sheet [data-arm]").forEach((b) => { b.disabled = false; }), delay);
}

// Step 2 of recording a payback: nothing is saved until this is confirmed.
function confirmSettleSheet(body) {
  S.pendingSettle = body;
  openSheet(`<h2>Confirm payback</h2>
    <div class="card row" style="gap:12px">
      <span class="pair">${avatar(body.from_roommate, "sm")}${avatar(body.to_roommate, "sm")}</span>
      <div class="grow"><b>${esc(body.from_roommate)} paid ${esc(body.to_roommate)}</b>
        <div class="muted small">via ${esc(body.method)}</div></div>
      <div class="amount" style="font-size:1.2rem">${chf(body.amount)}</div>
    </div>
    <p class="muted small" style="margin:10px 4px 14px">This is saved to the Google Sheet and changes everyone's balances.</p>
    <div class="stack">
      <button class="btn primary" data-action="confirm-settle" disabled data-arm>Yes, record ${chf(body.amount)}</button>
      <button class="btn" data-action="settle-back">Back</button>
    </div>`);
  armButtons(1000);
}

function submitSettle(form) {
  const sheet = form.closest(".sheet");
  const val = (name) => sheet.querySelector(`.seg button.on[data-name="${name}"]`)?.dataset.value;
  const body = { from_roommate: val("settle-from"), to_roommate: val("settle-to"), amount: parseMoney(form.amount.value), method: val("settle-method") };
  if (body.from_roommate === body.to_roommate) return toast("Choose two different people.", true);
  if (!(body.amount > 0)) return toast("Enter an amount above 0.", true);
  confirmSettleSheet(body);
}

async function saveSettlement(button) {
  const body = S.pendingSettle;
  if (!body) return;
  button.disabled = true;
  button.innerHTML = `<span class="spinner sm"></span> Saving…`;
  try {
    await api("/api/settlements", { method: "POST", body });
    S.pendingSettle = null;
    closeSheet();
    toast(`${body.from_roommate} paid ${body.to_roommate} ${chf(body.amount)} ✓`);
    await load(true);
  } catch (err) {
    toast(err.message, true);
    button.disabled = false;
    button.textContent = `Yes, record ${chf(body.amount)}`;
  }
}

// ------------------------------------------------------------------------- //
// Stats                                                                      //
// ------------------------------------------------------------------------- //

// tap: optional (row) => data-* attributes, making each bar a tappable button.
function bars(rows, color, tap) {
  const max = Math.max(...rows.map((r) => r.amount), 0.01);
  return rows.map((r) => {
    const inner = `<span class="name">${esc(r.name)}</span>
    <div class="bar"><div style="width:${(r.amount / max) * 100}%;--c:${color}"></div></div>
    <span class="num small">${nf.format(r.amount)}${tap ? ` <span class="chev">›</span>` : ""}</span>`;
    return tap ? `<button class="bar-row bar-btn" ${tap(r)}>${inner}</button>` : `<div class="bar-row">${inner}</div>`;
  }).join("");
}

// Who an item is for, as roommate names.
function itemPeople(item) {
  const code = item.beneficiary === "ALL" ? "ABC" : item.beneficiary || "ABC";
  return ROOMMATES.filter((n) => code.includes(CODE[n]));
}

// Bottom sheet: every product bought in one category in a period, grouped by
// product name. For a person, only items they share in, at their part of
// the price; for the household, the full line totals.
function categorySheet(category, period, person) {
  const groups = new Map();
  let anyDiscount = false;
  for (const r of S.data.receipts) {
    if (period !== "all" && !(r.date || "").startsWith(period)) continue;
    for (const item of r.items) {
      if ((item.category || "General") !== category) continue;
      const people = itemPeople(item);
      if (person && !people.includes(person)) continue;
      const amount = person ? item.line_total / people.length : item.line_total;
      if (r.header_discount) anyDiscount = true;
      const key = normalize(item.name) || "?";
      const g = groups.get(key) || { name: item.name || "(no name)", amount: 0, buys: [] };
      g.amount += amount;
      g.buys.push({ r, amount, qty: item.qty });
      groups.set(key, g);
    }
  }
  const list = [...groups.values()].sort((a, b) => b.amount - a.amount);
  const total = list.reduce((sum, g) => sum + g.amount, 0);
  const rows = list.map((g) => `<details class="product">
      <summary class="list-item"><div class="grow"><div class="title">${esc(g.name)}</div>
        <div class="meta">${g.buys.length}× · last ${esc(dayLabel(g.buys[0].r.date))}</div></div>
        <div class="amount">${chf(g.amount)}</div></summary>
      ${g.buys.map((b) => `<a class="buy" href="#/receipt/${encodeURIComponent(b.r.id)}">
        <span>${esc(dayLabel(b.r.date))} · ${esc(b.r.store)}${b.qty !== 1 ? ` · ${+(+b.qty).toFixed(3)}×` : ""}</span>
        <span class="num">${chf(b.amount)} ›</span></a>`).join("")}
    </details>`).join("");
  const whose = !person ? "household" : person === S.data.me ? "your share" : `${person}'s share`;
  openSheet(`<h2>${esc(category)} · ${esc(monthLabel(period))}</h2>
    <p class="muted" style="margin:-6px 0 12px">${list.length} product(s) · ${esc(whose)} <b>${chf(total)}</b></p>
    ${list.length ? `<div class="list">${rows}</div>` : `<div class="card empty">Nothing in this category.</div>`}
    ${anyDiscount ? `<p class="muted small" style="margin:8px 4px 0">Prices before receipt-wide discounts, so the total can be a little higher than the bar.</p>` : ""}
    <button class="btn" data-action="close-sheet" style="margin-top:12px">Close</button>`);
}

function trendChart(endMonth, person = null) {
  // person set: only that roommate's share per month; otherwise everyone stacked.
  const who = person ? [person] : ROOMMATES;
  const months = [];
  let m = endMonth === "all" ? thisMonth() : endMonth;
  for (let i = 0; i < 6; i++) { months.unshift(m); m = shiftMonth(m, -1); }
  const totals = months.map((mo) => {
    const p = S.data.periods[mo];
    return person ? p?.people[person]?.share || 0 : p?.total_share || 0;
  });
  const max = Math.max(...totals, 1);
  return `<div class="trend">${months.map((mo, i) => {
      const p = S.data.periods[mo];
      // Pixel heights (the tallest month gets BAR_MAX px) leave room for the
      // amount, which sits directly on top of each bar.
      const BAR_MAX = 104;
      const segs = who.slice().reverse().map((n) => {
        const v = p?.people[n]?.share || 0;
        return v > 0 ? `<div class="seg-bar" style="height:${Math.max(2, Math.round((v / max) * BAR_MAX))}px;background:${COLOR[n]}" title="${esc(n)} ${chf(v)}"></div>` : "";
      }).join("");
      const [y, mm] = mo.split("-").map(Number);
      return `<div class="month-col">
        <div class="col">
          ${totals[i] ? `<div class="tot num">${Math.round(totals[i])}</div>` : ""}
          <div class="bar-stack">${segs}</div>
        </div>
        <div class="lbl">${new Date(y, mm - 1, 1).toLocaleDateString("en-GB", { month: "short" })}</div></div>`;
    }).join("")}</div>
    <div class="legend">${who.map((n) => `<span><i style="--c:${COLOR[n]}"></i>${esc(!person ? n : n === S.data.me ? `Your share (${n})` : `${n}'s share`)}</span>`).join("")}</div>`;
}

// Bottom sheet listing every receipt in a period (optionally one payer's),
// newest first; each row opens the receipt, the pencil opens the editor.
function receiptsSheet(period, payer, onlyMismatched = false) {
  const list = S.data.receipts.filter((r) =>
    (period === "all" || (r.date || "").startsWith(period)) && (!payer || r.payer === payer) &&
    (!onlyMismatched || r.mismatch || !r.payer));
  const total = list.reduce((sum, r) => sum + cents(r.total), 0) / 100;
  const rows = list.map((r) => `<div class="list-item">
      <a class="row grow" href="#/receipt/${encodeURIComponent(r.id)}" style="color:inherit;gap:12px;min-width:0">
        ${r.manual ? `<span class="avatar" style="--c:var(--surface-2);color:var(--ink)">✍️</span>` : avatar(r.payer)}
        <div class="grow"><div class="title">${esc(r.store)}</div>
          <div class="meta">${esc(dayLabel(r.date))} · ${esc(r.payer || "⚠ unknown")}${r.mismatch ? " · ⚠" : ""}</div></div>
        <div class="amount">${chf(r.total)}</div></a>
      ${isGuest() ? "" : `<a class="icon-btn" href="#/edit/${encodeURIComponent(r.id)}" aria-label="Edit ${esc(r.store)}">✏️</a>`}
    </div>`).join("");
  openSheet(`<h2>${onlyMismatched ? "Receipts to fix · " : payer ? `Paid by ${esc(payer)} · ` : "Receipts · "}${esc(monthLabel(period))}</h2>
    ${onlyMismatched ? `<p class="small muted" style="margin:-6px 0 8px">Their items don't add up to the printed total (or the payer is unknown). ${isGuest() ? "" : "Tap ✏️ to fix the items or the total."}</p>` : ""}
    <p class="muted" style="margin:-6px 0 12px">${list.length} receipt(s) · <b>${chf(total)}</b></p>
    ${list.length ? `<div class="list">${rows}</div>` : `<div class="card empty">No receipts in this period.</div>`}
    <button class="btn" data-action="close-sheet" style="margin-top:12px">Close</button>`);
}

function statsScreen() {
  const month = S.statsMonth;
  const p = S.data.periods[month] || { receipts: 0, total_paid: 0, total_share: 0, people: {}, categories: [], people_categories: {}, stores: [], mismatched: [] };
  const me = S.data.me;
  const scope = S.statsScope || me || "all";
  const person = scope === "all" ? null : scope;
  const personal = Boolean(person);
  const whose = !person ? "household" : person === me ? "your share" : `${person}'s share`;
  const categories = personal ? p.people_categories?.[person] || [] : p.categories;
  const scopeOptions = [
    ...(me ? [[me, "Me"]] : []),
    ...ROOMMATES.filter((n) => n !== me).map((n) => [n, n]),
    ["all", "Everyone"],
  ];
  const people = ROOMMATES.map((n) => {
    const x = p.people[n] || { paid: 0, share: 0, receipts_paid: 0 };
    const diff = x.paid - x.share;
    const pill = diff > 0.004 ? `<span class="pill good">fronted ${chf(diff)} for others</span>`
      : diff < -0.004 ? `<span class="pill bad">used ${chf(-diff)} more than paid</span>` : `<span class="pill">even</span>`;
    const pct = p.total_share ? Math.round((x.share / p.total_share) * 100) : 0;
    return `<div class="card"><div class="row">${avatar(n)}<div class="grow"><b>${esc(n)}</b><div>${pill}</div></div></div>
      <div class="grid-2" style="margin-top:10px">
        <div><div class="muted small">Paid at the till</div><div class="amount" style="font-size:1.15rem">${chf(x.paid)}</div><button class="link small" data-action="receipts-sheet" data-period="${month}" data-payer="${n}">${x.receipts_paid} receipt(s) ›</button></div>
        <div><div class="muted small">Their share</div><div class="amount" style="font-size:1.15rem">${chf(x.share)}</div><div class="muted small">${pct}% of the total</div></div>
      </div></div>`;
  }).join("");
  return `${topbar("Stats")}
    ${monthSwitch(month, "stats-month")}
    <div class="grid-3" style="margin-top:10px">
      <div class="tile"><div class="label">Spent</div><div class="value num">${chf(p.total_paid)}</div></div>
      <button class="tile tile-btn" data-action="receipts-sheet" data-period="${month}" aria-label="Show all receipts">
        <div class="label">Receipts</div><div class="value">${p.receipts} <span class="chev">›</span></div></button>
      <div class="tile"><div class="label">Ø per person</div><div class="value num">${chf(p.total_share / 3)}</div></div>
    </div>
    ${p.mismatched.length ? `<button class="banner warn banner-btn" data-action="receipts-sheet" data-period="${month}" data-mismatch="1" style="margin-top:10px">⚠ ${p.mismatched.length} receipt(s) here don't add up — “paid” and “share” totals differ. <b>${isGuest() ? "Tap to see" : "Tap to fix"} ›</b></button>` : ""}
    <div class="section-title">Who spent how much</div>
    <div class="stack">${people}</div>
    <div class="scope-switch">${segButtons("stats-scope", scopeOptions, scope)}</div>
    <div class="section-title">Last 6 months · ${person ? esc(whose) : "everyone's shares"}</div>
    <div class="card">${trendChart(month, person)}</div>
    <div class="section-title">Categories · ${esc(whose)}</div>
    <div class="card">${categories.length
      ? bars(categories, person ? COLOR[person] : "#6250d6", (c) => `data-action="category-sheet" data-category="${esc(c.name)}"`)
      : `<span class="muted">Nothing yet.</span>`}</div>
    ${categories.length ? `<p class="muted small" style="margin:6px 4px 0">Tap a category to see its products.</p>` : ""}
    <div class="section-title">Top stores · household</div>
    <div class="card">${p.stores.length ? bars(p.stores, "#6250d6") : `<span class="muted">Nothing yet.</span>`}</div>`;
}

// ------------------------------------------------------------------------- //
// Settings                                                                   //
// ------------------------------------------------------------------------- //

function backupLabel(title) {
  if (!title) return "none yet";
  const iso = title.replace("Backup ", "");
  return dayLabel(iso);
}

async function loadBackupStatus() {
  const el = document.getElementById("backup-status");
  if (!el) return;
  try {
    const res = await api("/api/backup");
    el.innerHTML = `Latest backup: <b>${esc(backupLabel(res.backups[0]))}</b>` +
      ` · <a href="${esc(res.sheet_url)}" target="_blank" rel="noopener">open backups</a>`;
  } catch (err) {
    el.textContent = err.message;
  }
}

function settingsScreen() {
  if (isGuest()) {
    return `<button class="back" data-action="back">‹ Back</button>
    ${topbar("Settings")}
    <div class="card row"><span class="avatar" style="--c:var(--surface-2);color:var(--ink)">👀</span>
      <div class="grow"><b>Guest</b><div class="muted small">You can look at everything but not change it</div></div></div>
    <a class="btn primary" href="#/login" style="margin-top:12px">🔑 Log in</a>
    <div class="section-title">Data</div>
    <p class="muted small" style="margin:0 4px 8px">App version ${APP_VERSION}</p>
    <button class="btn" data-action="refresh-now">↻ Reload from Google Sheets</button>`;
  }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  return `<button class="back" data-action="back">‹ Back</button>
    ${topbar("Settings")}
    <div class="card row">${avatar(S.name)}<div class="grow"><b>${esc(S.name)}</b><div class="muted small">Logged in on this phone</div></div></div>
    ${standalone ? "" : `<div class="section-title">Install the app</div><div class="card small">${ios
      ? "In Safari, tap the Share button <b>⎋</b>, then <b>Add to Home Screen</b>."
      : "In Chrome, open the ⋮ menu and tap <b>Install app</b> (or <b>Add to Home screen</b>)."}
      It then opens full-screen like a normal app.</div>`}
    <div class="section-title">Change password</div>
    <form class="card stack" data-form="password">
      <input class="input" type="password" name="old" placeholder="Current password" autocomplete="current-password" required>
      <input class="input" type="password" name="new" placeholder="New password (min. 6 characters)" autocomplete="new-password" minlength="6" required>
      <button class="btn" type="submit">Update password</button>
    </form>
    <div class="section-title">Backups</div>
    <div class="card stack" id="backup-card">
      <div class="small">Every week a full copy of all receipts, items and paybacks is saved to the
        Google Sheet <b>wg-finance-backups</b> (the last 8 weeks are kept).</div>
      <div class="small muted" id="backup-status">Checking the latest backup…</div>
      <button class="btn" data-action="backup-now">💾 Back up now</button>
    </div>
    <div class="section-title">Data</div>
    <p class="muted small" style="margin:0 4px 8px">App version ${APP_VERSION}</p>
    <button class="btn" data-action="refresh-now">↻ Reload from Google Sheets</button>
    <button class="btn danger" data-action="logout" style="margin-top:10px">Log out</button>`;
}

// ------------------------------------------------------------------------- //
// Events                                                                     //
// ------------------------------------------------------------------------- //

document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const a = el.dataset.action;
  if (a === "back") { history.length > 1 ? history.back() : (location.hash = "#/home"); }
  else if (a === "refresh") { load(true); }
  else if (a === "refresh-now") { await load(true); toast("Up to date ✓"); }
  else if (a === "logout") { logout(); }
  else if (a === "backup-now") {
    el.disabled = true;
    el.innerHTML = `<span class="spinner sm"></span> Backing up…`;
    try {
      const res = await api("/api/backup", { method: "POST" });
      const c = res.counts || {};
      toast(`Backup saved ✓ (${c.Receipts ?? 0} receipts, ${c.Settlements ?? 0} paybacks)`);
      loadBackupStatus();
    } catch (err) { toast(err.message, true); }
    el.disabled = false;
    el.textContent = "💾 Back up now";
  }
  else if (a === "close-sheet") { closeSheet(); S.pendingSettle = null; }
  else if (a === "confirm-settle") { saveSettlement(el); }
  else if (a === "settle-back") {
    const b = S.pendingSettle;
    settleSheet({ from: b?.from_roommate, to: b?.to_roommate, amount: b?.amount, method: b?.method });
  }
  else if (a === "settle") { settleSheet({ from: el.dataset.from, to: el.dataset.to, amount: el.dataset.amount ? Number(el.dataset.amount) : undefined }); }
  else if (a === "receipts-month" || a === "stats-month") {
    const key = a === "stats-month" ? "statsMonth" : null;
    const cur = key ? S.statsMonth : S.receiptsFilter.month;
    const step = el.dataset.step;
    const next = step === "all" ? (cur === "all" ? thisMonth() : "all") : shiftMonth(cur, Number(step));
    if (key) S.statsMonth = next; else S.receiptsFilter.month = next;
    render();
  }
  else if (a === "receipts-sheet") { receiptsSheet(el.dataset.period, el.dataset.payer, el.dataset.mismatch === "1"); }
  else if (a === "pick-month") { monthPicker(el.dataset.target); }
  else if (a === "set-month") {
    if (el.dataset.target === "stats-month") S.statsMonth = el.dataset.month;
    else S.receiptsFilter.month = el.dataset.month;
    closeSheet();
    render();
  }
  else if (a === "category-sheet") {
    const scope = S.statsScope || S.data.me || "all";
    categorySheet(el.dataset.category, S.statsMonth, scope === "all" ? null : scope);
  }
  else if (a === "receipts-who") { S.receiptsFilter.who = el.dataset.who; render(); }
  else if (a === "pick-photo") { document.getElementById(el.dataset.capture ? "photo-camera" : "photo-gallery").click(); }
  else if (a === "cancel-scan") { S.scan = null; location.hash = "#/add"; }
  else if (a === "retry-scan") { if (S.scan) startScan(S.scan.file); }
  else if (a === "scan-to-manual") { S.scan = null; S.draft = newTypedDraft(); location.hash = "#/editor"; }
  else if (a === "new-typed") { S.draft = newTypedDraft(); location.hash = "#/editor"; }
  else if (a === "manual-to-items") {
    // Keep what was typed in the single-payment form as the first item.
    const d = S.draft;
    const draft = newTypedDraft({ name: d.store, category: d.category, qty: 1, line_total: d.total || "", beneficiary: d.beneficiary });
    Object.assign(draft, { store: d.store, date: d.date, payer: d.payer, notes: d.notes });
    S.draft = draft;
    syncAutoTotal();
    render();
  }
  else if (a === "new-manual") { S.draft = newManualDraft(); location.hash = "#/editor"; }
  else if (a === "cancel-edit") { S.draft = null; history.length > 1 ? history.back() : (location.hash = "#/home"); }
  else if (a === "seg") {
    el.parentElement.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === el));
    if (el.dataset.name === "payer" && S.draft) S.draft.payer = el.dataset.value;
    if (el.dataset.name === "stats-scope") { S.statsScope = el.dataset.value; render(); }
  }
  else if (a === "add-item") {
    S.draft.items.push({ name: "", category: "General", qty: 1, line_total: "", beneficiary: "ALL" });
    document.getElementById("items").insertAdjacentHTML("beforeend", itemCard(S.draft.items.at(-1), S.draft.items.length - 1));
    document.querySelector(`[data-item="${S.draft.items.length - 1}"][data-field="name"]`)?.focus();
    syncAutoTotal();
    updateCheckBar();
  }
  else if (a === "remove-item") {
    S.draft.items.splice(Number(el.dataset.index), 1);
    document.getElementById("items").innerHTML = S.draft.items.map(itemCard).join("");
    syncAutoTotal();
    updateCheckBar();
  }
  else if (a === "save-draft") { saveDraft(el); }
  else if (a === "delete") {
    openSheet(`<h2>Delete this receipt?</h2><p class="muted">It is removed from the Google Sheet with all its items, and balances update.</p>
      <div class="stack"><button class="btn danger" data-action="confirm-delete" data-id="${esc(el.dataset.id)}">Delete</button>
      <button class="btn" data-action="close-sheet">Cancel</button></div>`);
  }
  else if (a === "confirm-delete") {
    el.disabled = true;
    try {
      await api(`/api/receipts/${encodeURIComponent(el.dataset.id)}`, { method: "DELETE" });
      closeSheet();
      toast("Receipt deleted");
      location.hash = "#/receipts";
      await load(true);
    } catch (err) { toast(err.message, true); el.disabled = false; }
  }
});

document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.dataset.bind === "receipts-search") {
    S.receiptsFilter.search = t.value;
    document.getElementById("receipts-list").innerHTML = receiptsListHtml();
    return;
  }
  if (!S.draft) return;
  if (t.dataset.draft) {
    S.draft[t.dataset.draft] = t.value;
    if (t.dataset.draft === "total") S.draft.autoTotal = false; // typed by hand: stop auto-summing
    if (t.dataset.draft === "header_discount") syncAutoTotal();
    updateCheckBar();
  } else if (t.dataset.item !== undefined) {
    S.draft.items[Number(t.dataset.item)][t.dataset.field] = t.value;
    if (t.dataset.field === "line_total") syncAutoTotal();
    updateCheckBar();
  }
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "photo-camera" || t.id === "photo-gallery") {
    const file = t.files?.[0];
    t.value = "";
    if (file) startScan(file);
    return;
  }
  // <select> fires change (and input) — reuse the input handler.
  if (t.tagName === "SELECT") t.dispatchEvent(new Event("input", { bubbles: true }));
});

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("[data-form]");
  if (!form) return;
  e.preventDefault();
  if (form.dataset.form === "login") submitLogin(form);
  else if (form.dataset.form === "settle") submitSettle(form);
  else if (form.dataset.form === "password") {
    try {
      await api("/api/password", { method: "POST", body: { old_password: form.old.value, new_password: form.new.value } });
      form.reset();
      toast("Password updated ✓");
    } catch (err) { toast(err.message, true); }
  }
});

window.addEventListener("hashchange", () => { closeSheet(); render(); window.scrollTo(0, 0); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - S.loadedAt > REFRESH_AFTER_MS) load();
});

if ("serviceWorker" in navigator) {
  // When an updated service worker takes over, reload once so the new
  // version is used right away (not only on the next launch).
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

render();
load();
