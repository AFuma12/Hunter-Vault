{
const CFG = window.HV_CONFIG || {};
const ROOT = "https://www.bungie.net";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const status = (t, err) => { $("status").textContent = t; $("status").className = err ? "err" : ""; };

// ---- constants ----
const STATS = ["Weapons", "Health", "Class", "Grenade", "Super", "Melee"];
const STAT_HASH = [2996146975, 392767087, 1943323491, 1735777505, 144602215, 4244567218];
const BUCKET = { 1498876634: "Kinetic", 2465295065: "Energy", 953998645: "Power", 3448274439: "Helmet", 3551918588: "Arms", 14239492: "Chest", 20886954: "Legs", 1585787867: "Class item" };
const ARMOR_SLOTS = ["Helmet", "Arms", "Chest", "Legs", "Class item"];
const CLASS = ["Titan", "Hunter", "Warlock"];
const DMG = { 3373582085: "Kinetic", 2303181850: "Arc", 1847026933: "Solar", 3454344768: "Void", 151347233: "Stasis", 3949783978: "Strand" };
const EL = { Kinetic: "#d9d6cf", Solar: "#f0782a", Arc: "#7ad7f0", Void: "#b18cf0", Stasis: "#5b8cff", Strand: "#3fd77a" };
const SKIP_PLUG = /shader|masterwork|mod|tracker|ornament|skin|empty|crafting|memento|catalyst|v400|v300|deepsight|enhancements|level|origin_trait_empty/i;

// ---- storage helpers ----
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

// ---- auth ----
let token = store.get("hv-token");
function login() {
  const st = Math.random().toString(36).slice(2);
  try { sessionStorage.setItem("hv-state", st); } catch (e) {}
  location.href = `${ROOT}/en/OAuth/Authorize?client_id=${encodeURIComponent(CFG.clientId)}&response_type=code&state=${st}`;
}
async function finishLogin() {
  const p = new URLSearchParams(location.search);
  const code = p.get("code");
  if (!code) return;
  history.replaceState(null, "", location.pathname + location.hash);
  let saved = null; try { saved = sessionStorage.getItem("hv-state"); } catch (e) {}
  if (saved && p.get("state") !== saved) throw new Error("Sign-in check failed. Try signing in again.");
  status("Finishing sign-in…");
  const r = await fetch(`${ROOT}/Platform/App/OAuth/Token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "X-API-Key": CFG.apiKey },
    body: `grant_type=authorization_code&code=${encodeURIComponent(code)}&client_id=${encodeURIComponent(CFG.clientId)}`
  });
  const j = await r.json();
  if (!j.access_token) throw new Error("Bungie didn't accept the sign-in: " + (j.error_description || j.error || r.status));
  token = { t: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
  store.set("hv-token", token);
}
const signedIn = () => token && token.exp > Date.now();
function showLogin(msg) {
  $("login").hidden = false; $("tabs").hidden = true;
  document.querySelectorAll(".view").forEach(v => v.classList.remove("on"));
  status(msg || "Sign in to load your vault.");
}

// ---- api ----
async function api(path, body) {
  const r = await fetch(ROOT + "/Platform" + path, {
    method: body ? "POST" : "GET",
    headers: Object.assign({ "X-API-Key": CFG.apiKey }, token ? { Authorization: "Bearer " + token.t } : {}, body ? { "Content-Type": "application/json" } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  if (r.status === 401) { token = null; store.set("hv-token", null); throw Object.assign(new Error("Signed out"), { auth: true }); }
  const j = await r.json();
  if (j.ErrorCode !== 1) throw new Error(j.Message || j.ErrorStatus || "Bungie error");
  return j.Response;
}

// ---- definitions (cached per manifest version) ----
let defs = {};
async function loadDefs(hashes, label) {
  const ver = store.get("hv-ver");
  if (!defs.__v) { const c = store.get("hv-defs4"); defs = c && c.__v === ver ? c : { __v: ver }; }
  const need = [...new Set(hashes)].filter(h => !(h in defs));
  let done = 0;
  const work = async () => {
    while (need.length) {
      const h = need.pop();
      try {
        const d = await api(`/Destiny2/Manifest/DestinyInventoryItemDefinition/${h}/`);
        defs[h] = { n: d.displayProperties?.name || "", i: d.displayProperties?.icon || "", b: d.inventory?.bucketTypeHash, t: d.inventory?.tierType, it: d.itemType, c: d.classType, tn: d.itemTypeDisplayName || "", pc: d.plug?.plugCategoryIdentifier || "", s: d.screenshot || "", e: d.secondaryIcon || "", h: d.displayProperties?.highResIcon || "" };
      } catch (e) { defs[h] = { n: "", i: "", it: 0 }; }
      done++; if (done % 10 === 0) status(`${label}: ${done} new items looked up…`);
    }
  };
  if (need.length) { await Promise.all(Array.from({ length: 8 }, work)); store.set("hv-defs4", defs); }
}

// ---- profile ----
let P = null; // {mt, mid, chars:[], items:[]}
async function loadProfile() {
  status("Loading your inventory…");
  const man = await api("/Destiny2/Manifest/");
  if (store.get("hv-ver") !== man.version) { store.set("hv-ver", man.version); defs = {}; }
  let m = store.get("hv-member");
  if (!m) {
    const mem = await api("/User/GetMembershipsForCurrentUser/");
    const list = mem.destinyMemberships;
    const pick = list.find(x => x.membershipId === mem.primaryMembershipId) || list.find(x => x.crossSaveOverride === x.membershipType || !x.crossSaveOverride) || list[0];
    m = { mt: pick.membershipType, mid: pick.membershipId, name: pick.bungieGlobalDisplayName || pick.displayName };
    store.set("hv-member", m);
  }
  const pr = await api(`/Destiny2/${m.mt}/Profile/${m.mid}/?components=100,102,200,201,205,300,304,305`);
  const chars = Object.values(pr.characters.data).sort((a, b) => b.light - a.light).map(c => ({ id: c.characterId, cls: c.classType, light: c.light }));
  const raw = [];
  for (const it of pr.profileInventory.data.items) raw.push([it, "vault", false]);
  for (const c of chars) {
    for (const it of pr.characterInventories.data[c.id].items) raw.push([it, c.id, false]);
    for (const it of pr.characterEquipment.data[c.id].items) raw.push([it, c.id, true]);
  }
  const gear = raw.filter(([it]) => it.itemInstanceId);
  await loadDefs(gear.map(([it]) => it.itemHash), "First load");
  const ic = pr.itemComponents;
  const items = [];
  const plugHashes = [];
  for (const [it, owner, eq] of gear) {
    const d = defs[it.itemHash]; if (!d || (d.it !== 2 && d.it !== 3)) continue;
    const slot = BUCKET[d.b]; if (!slot) continue;
    const id = it.itemInstanceId, inst = ic.instances.data[id] || {};
    const o = { id, hash: it.itemHash, name: d.n, icon: d.i, slot, armor: d.it === 2, ex: d.t === 6, cls: d.c, tn: d.tn, pow: inst.primaryStat?.value || 0, owner, eq, lock: !!(it.state & 1), el: DMG[inst.damageTypeHash] || "" };
    if (o.armor) {
      const s = ic.stats.data[id]?.stats || {};
      o.st = STAT_HASH.map(h => s[h]?.value || 0); o.tot = o.st.reduce((a, b) => a + b, 0);
    } else {
      o.sockets = (ic.sockets.data[id]?.sockets || []).filter(s => s.plugHash && s.isVisible !== false).map(s => s.plugHash);
      plugHashes.push(...o.sockets);
    }
    items.push(o);
  }
  await loadDefs(plugHashes, "Loading perks");
  for (const w of items.filter(x => !x.armor)) {
    const ps = w.sockets.map(h => defs[h]).filter(p => p && p.n && !SKIP_PLUG.test(p.pc) && !/Tracker|Shader|Ornament|Flair|Timelost/i.test(p.tn + " " + p.n));
    w.frame = ps[0]?.n || ""; w.perks = ps.slice(1, 7).map(p => p.n);
  }
  const COS = { ship: 284967655, ghost: 4023194814, sparrow: 2025709351, emblem: 4274335291 };
  for (const c of chars) {
    c.cos = {};
    for (const [k, b] of Object.entries(COS)) {
      const it = pr.characterEquipment.data[c.id].items.find(x => defs[x.itemHash]?.b === b);
      if (it) c.cos[k] = { ...defs[it.itemHash], id: it.itemInstanceId, hash: it.itemHash };
    }
  }
  // shaders on ships/ghosts/sparrows (the API image never shows them, so we read and display them ourselves)
  const cosPlugs = [];
  for (const c of chars) for (const k of ["ship", "ghost", "sparrow"]) { const x = c.cos[k]; if (x) { x.plugs = (ic.sockets.data[x.id]?.sockets || []).map(s => s.plugHash).filter(Boolean); cosPlugs.push(...x.plugs); } }
  await loadDefs(cosPlugs, "Loading shaders");
  for (const c of chars) for (const k of ["ship", "ghost", "sparrow"]) {
    const x = c.cos[k]; if (!x) continue;
    const sh = (x.plugs || []).map(h => defs[h]).find(p => p && /shader/i.test(p.pc + " " + p.tn) && p.n && !/default/i.test(p.n));
    const orn = (x.plugs || []).map(h => defs[h]).find(p => p && /skin|ornament/i.test(p.pc + " " + p.tn) && p.n && !/default/i.test(p.n));
    if (sh) x.shader = { n: sh.n, i: sh.i };
    if (orn) { x.orn = { n: orn.n, i: orn.i, s: orn.s }; }
  }
  P = { ...m, chars, items };
  status(`Live as of ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · ${items.length} items`);
  $("acct").innerHTML = `<span class="why">${esc(m.name || "")}</span> <button class="btn" id="refresh">Refresh</button>`;
  $("refresh").onclick = () => run(loadProfile);
  renderAll();
}
const cLabel = c => CLASS[c.cls] + (P.chars.filter(x => x.cls === c.cls).length > 1 ? " " + c.light : "");
const charName = id => { if (id === "vault") return "Vault"; const c = P.chars.find(c => c.id === id); return c ? cLabel(c) : "?"; };
const icon = (it, cls = "ic") => `<span class="${cls}${it.ex ? " E" : ""}" style="background-image:url('${ROOT}${esc(it.icon)}')"></span>`;

// ---- actions ----
async function moveTo(it, dest) { // dest: char id or "vault"
  if (it.owner === dest) return;
  if (it.eq) throw new Error(`${it.name} is equipped on your ${charName(it.owner)}. Swap it off first.`);
  const base = { itemReferenceHash: it.hash, stackSize: 1, itemId: it.id, membershipType: P.mt };
  if (it.owner !== "vault") { await api("/Destiny2/Actions/Items/TransferItem/", { ...base, transferToVault: true, characterId: it.owner }); it.owner = "vault"; }
  if (dest !== "vault") { await api("/Destiny2/Actions/Items/TransferItem/", { ...base, transferToVault: false, characterId: dest }); it.owner = dest; }
}
async function equip(it, cid) {
  if (it.eq && it.owner === cid) return;
  await moveTo(it, cid);
  await api("/Destiny2/Actions/Items/EquipItem/", { itemId: it.id, characterId: cid, membershipType: P.mt });
}
let busy = false;
async function run(fn) {
  if (busy) return; busy = true;
  try { await fn(); }
  catch (e) { if (e.auth) showLogin("Your Bungie sign-in expired. Sign in again (it's quick)."); else status(e.message, true); }
  finally { busy = false; }
}
async function act(fn, msg) {
  await run(async () => { status(msg); await fn(); await loadProfile(); });
}

// ---- custom ship pictures (IndexedDB, this browser only) ----
const imgDB = { db: null,
  open() { return this.db || (this.db = new Promise((res, rej) => { const r = indexedDB.open("hv-img", 1); r.onupgradeneeded = () => r.result.createObjectStore("ships"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
  async get(k) { try { const db = await this.open(); return await new Promise(res => { const q = db.transaction("ships").objectStore("ships").get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch (e) { return null; } },
  async set(k, v) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction("ships", "readwrite"); v ? t.objectStore("ships").put(v, k) : t.objectStore("ships").delete(k); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
};
const customURL = {};
async function loadCustom(hash) { if (hash in customURL) return customURL[hash]; const b = await imgDB.get(String(hash)); customURL[hash] = b ? URL.createObjectURL(b) : null; return customURL[hash]; }

// ---- hangar (first tab) ----
function setShip(img, n) { $("bg").style.backgroundImage = `url('${ROOT}${img}')`; $("bg").classList.add("on"); $("shipName").textContent = n; }
{ const s = store.get("hv-ship"); if (s) setShip(s.img, s.n); }
let heroCid = store.get("hv-hero");
const ORDER = ["Kinetic", "Energy", "Power", ...ARMOR_SLOTS];
function tile(it, big) {
  return `<div class="kt${it.ex ? " E" : ""}${big ? " big" : ""}"><span class="ic${it.ex ? " E" : ""}" style="background-image:url('${ROOT}${esc(it.icon)}')"></span><div class="kt-t"><b>${esc(it.name)}</b><small>${it.slot} · ${it.armor ? it.tot + " stats" : (it.el ? `<span style="color:${EL[it.el]}">${it.el}</span>` : "")} · ${it.pow}</small></div></div>`;
}
function renderChars() {
  const c = P.chars.find(x => x.id === heroCid) || P.chars[0]; heroCid = c.id;
  const eq = P.items.filter(i => i.owner === c.id && i.eq);
  const W = ["Kinetic", "Energy", "Power"].map(s => eq.find(i => i.slot === s)).filter(Boolean);
  const Ar = ARMOR_SLOTS.map(s => eq.find(i => i.slot === s)).filter(Boolean);
  const ship = c.cos.ship;
  const art = ship ? (ship.h || ship.i) : "";
  const render = ship ? ((ship.orn && ship.orn.s) || ship.s || "") : "";
  const custom = ship ? customURL[ship.hash] : null;
  if (ship && !(ship.hash in customURL)) loadCustom(ship.hash).then(u => { if (u) renderChars(); });
  const mode = custom ? "custom" : render && store.get("hv-shipmode") !== "art" ? "render" : "art"; // studio render is the default again
  const img = mode === "render" ? render : art;
  const auto = ship && /taken/i.test((ship.shader?.n || "") + " " + (ship.orn?.n || "") + " " + ship.n);
  const pref = store.get("hv-taken"); // null = follow shader, true/false = user override
  const fx = mode === "render" && (pref === null ? auto : pref) ? " taken" : "";
  const cos = ["ship", "ghost", "sparrow"].filter(k => c.cos[k]).map(k => `<div class="cos"><span class="ic" style="background-image:url('${ROOT}${esc(c.cos[k].i)}')"></span><div><small>${k[0].toUpperCase() + k.slice(1)}</small><b>${esc(c.cos[k].n)}</b>${c.cos[k].shader ? `<small class="shn">${esc(c.cos[k].shader.n)}</small>` : ""}</div></div>`).join("");
  const emb = c.cos.emblem?.e ? `<div class="emb" style="background-image:url('${ROOT}${esc(c.cos.emblem.e)}')"><span>${CLASS[c.cls]}</span><b class="num">${c.light}</b></div>` : `<div class="emb plain"><span>${CLASS[c.cls]}</span><b class="num">${c.light}</b></div>`;
  $("hero").innerHTML = `
    <div class="stage">
      ${mode === "custom" ? `<div class="hero-img" style="background-image:url('${custom}')"></div>` : mode === "art" && art ? `<div class="hero-amb" style="background-image:url('${ROOT}${esc(art)}')"></div><img class="hero-art" src="${ROOT}${esc(art)}" alt="">` : `<div class="hero-img${fx}" style="${img ? `background-image:url('${ROOT}${esc(img)}')` : ""}"></div>`}
      <div class="hero-shade"></div>
      <div class="fxbar">${ship ? `<label class="fxbtn" for="shipFile">${custom ? "Change picture" : "Use my screenshot"}</label><input type="file" id="shipFile" accept="image/*" hidden>${custom ? `<button class="fxbtn" data-clear>Reset</button>` : ""}` : ""}${!custom && render ? `<button class="fxbtn" data-mode="${mode === "art" ? "render" : "art"}">${mode === "art" ? "Studio render" : "Item art"}</button>` : ""}${mode === "render" ? `<button class="fxbtn" data-fx aria-pressed="${!!fx}">Taken look</button>` : ""}</div>
      <div class="pills">${P.chars.map(x => `<button data-hc="${x.id}" aria-pressed="${x.id === c.id}">${esc(cLabel(x))}</button>`).join("")}</div>
      <div class="hero-title"><small>Ship</small><h2>${esc(ship ? ship.n : "No ship equipped")}</h2>${ship && (ship.shader || ship.orn) ? `<div class="shchips">${ship.orn ? `<span class="shc"><i style="background-image:url('${ROOT}${esc(ship.orn.i)}')"></i>${esc(ship.orn.n)}</span>` : ""}${ship.shader ? `<span class="shc"><i style="background-image:url('${ROOT}${esc(ship.shader.i)}')"></i>${esc(ship.shader.n)}</span>` : ""}</div>` : ""}</div>${fx ? '<div class="takenfx"></div>' : ""}
    </div>
    <div class="kitbar"><div class="cosrow">${emb}${cos}</div></div>
    <div class="kit">
      <h3>Weapons</h3><div class="krow">${W.map(i => tile(i, true)).join("")}</div>
      <h3>Armor</h3><div class="krow">${Ar.map(i => tile(i)).join("")}</div>
    </div>`;
  const others = P.chars.filter(x => x.id !== c.id);
  $("charList").innerHTML = others.map(o => {
    const e2 = P.items.filter(i => i.owner === o.id && i.eq);
    return `<div class="panel char"><h2>${esc(cLabel(o))} <span class="num" style="color:var(--acc)">${o.light}</span></h2>${o.cos.ship ? `<div class="mini-ship" style="background-image:url('${ROOT}${esc(o.cos.ship.s || o.cos.ship.i)}')"><span>${esc(o.cos.ship.n)}</span></div>` : ""}` +
      ORDER.map(s => { const it = e2.find(i => i.slot === s); return it ? `<div class="slotrow">${icon(it)}<div><b>${esc(it.name)}</b><small>${s} · ${it.pow}</small></div></div>` : ""; }).join("") + `</div>`;
  }).join("");
  // page background follows the showcased ship
  if (img && mode !== "custom") { setShip(img, ship.n); store.set("hv-ship", { img, n: ship.n }); }
}
$("hero").addEventListener("change", async e => {
  if (e.target.id !== "shipFile" || !e.target.files[0]) return;
  const c = P.chars.find(x => x.id === heroCid) || P.chars[0], ship = c.cos.ship; if (!ship) return;
  try { await imgDB.set(String(ship.hash), e.target.files[0]); delete customURL[ship.hash]; await loadCustom(ship.hash); renderChars(); }
  catch (err) { status("Couldn't save that picture in this browser.", true); }
});
$("hero").addEventListener("click", async e => { if (e.target.closest("[data-clear]")) { const c = P.chars.find(x => x.id === heroCid) || P.chars[0]; await imgDB.set(String(c.cos.ship.hash), null); delete customURL[c.cos.ship.hash]; renderChars(); return; } const md = e.target.closest("[data-mode]"); if (md) { store.set("hv-shipmode", md.dataset.mode); renderChars(); return; } if (e.target.closest("[data-fx]")) { store.set("hv-taken", e.target.closest("[data-fx]").getAttribute("aria-pressed") !== "true"); renderChars(); return; } const b = e.target.closest("[data-hc]"); if (b) { heroCid = b.dataset.hc; store.set("hv-hero", heroCid); renderChars(); } });

// ---- planner ----
let plan = store.get("hv-plan") || { t: [100, 30, 50, 150, 50, 100], exo: "any", onC: false, cid: "" };
const PRESETS = { Grenade: [60, 30, 50, 180, 50, 80], Melee: [60, 50, 50, 80, 30, 180], Super: [60, 50, 50, 100, 180, 50], Gunplay: [180, 80, 50, 60, 40, 60], Balanced: [100, 100, 100, 100, 100, 100] };
$("presets").innerHTML = Object.keys(PRESETS).map(k => `<button class="btn" data-p="${k}">${k}</button>`).join("");
$("ctls").innerHTML = STATS.map((s, i) => `<div class="ctl"><label for="s${i}">${s}</label><input type="range" id="s${i}" min="0" max="200" step="10"><output id="o${i}"></output></div>`).join("");
let results = [], pick = 0;
const planChar = () => P.chars.find(c => c.id === plan.cid) || P.chars.find(c => c.cls === 1) || P.chars[0];
function renderPlanControls() {
  const pc = planChar(); plan.cid = pc.id;
  $("pchar").innerHTML = P.chars.map(c => `<option value="${c.id}">${cLabel(c)}</option>`).join("");
  $("pchar").value = pc.id;
  const exos = [...new Set(P.items.filter(a => a.armor && a.ex && a.cls === pc.cls).map(a => a.name))].sort();
  if (plan.exo !== "any" && plan.exo !== "none" && !exos.includes(plan.exo)) plan.exo = "any";
  $("exo").innerHTML = `<option value="any">Best of any (max one)</option><option value="none">No exotic</option>` + exos.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join("");
  $("exo").value = plan.exo; $("onChar").checked = plan.onC;
  STATS.forEach((s, i) => { $("s" + i).value = plan.t[i]; $("o" + i).textContent = plan.t[i]; });
}
function solve() {
  const pc = planChar();
  const pool = ARMOR_SLOTS.map(s => P.items.filter(a => a.armor && a.slot === s && a.cls === pc.cls && (!plan.onC || a.owner === pc.id) && (plan.exo === "any" || (plan.exo === "none" ? !a.ex : (!a.ex || a.name === plan.exo)))));
  const t = plan.t, need = plan.exo !== "any" && plan.exo !== "none", top = [], s = [0, 0, 0, 0, 0, 0];
  const score = s => { let v = 0; for (let k = 0; k < 6; k++) v += Math.min(s[k], t[k]) * 10 + s[k] * .05; return v; };
  const [P0, P1, P2, P3, P4] = pool;
  for (const a of P0) for (const b of P1) { const e2 = a.ex + b.ex; if (e2 > 1) continue;
    for (const c of P2) { const e3 = e2 + c.ex; if (e3 > 1) continue;
      for (const d of P3) { const e4 = e3 + d.ex; if (e4 > 1) continue;
        for (const f of P4) { const e5 = e4 + f.ex; if (e5 > 1 || (need && e5 !== 1)) continue;
          for (let k = 0; k < 6; k++) s[k] = a.st[k] + b.st[k] + c.st[k] + d.st[k] + f.st[k];
          const v = score(s);
          if (top.length < 5 || v > top[top.length - 1].v) { top.push({ v, set: [a, b, c, d, f], s: s.slice() }); top.sort((x, y) => y.v - x.v); if (top.length > 5) top.pop(); }
        } } } }
  results = top; pick = 0; drawPlan(); store.set("hv-plan", plan);
}
function drawPlan() {
  const r = results[pick];
  $("equipMsg").textContent = "";
  if (!r) { $("bars").innerHTML = `<p class="why">No full set fits these filters.</p>`; $("pieces").innerHTML = $("alt").innerHTML = ""; $("tot").textContent = "–"; $("equipSet").disabled = true; return; }
  $("equipSet").disabled = false;
  $("tot").textContent = r.s.reduce((x, y) => x + y, 0);
  $("bars").innerHTML = STATS.map((n, k) => { const v = r.s[k], t = plan.t[k]; return `<div class="bar"><span>${n}</span><div class="track"><div class="fill${v < t ? " short" : ""}" style="width:${Math.min(v, 200) / 2}%"></div><div class="tgt" style="left:calc(${t / 2}% - 1px)"></div></div><span class="num">${v}</span></div>`; }).join("");
  $("pieces").innerHTML = r.set.map(a => `<div class="piece">${icon(a)}<div><b>${esc(a.name)}</b><small>${a.slot} · ${charName(a.owner)}${a.eq ? " · equipped" : ""}</small></div></div>`).join("");
  $("alt").innerHTML = results.length > 1 ? `<div>Close alternatives</div>` + results.map((x, j) => `<button data-j="${j}" aria-current="${j === pick}">#${j + 1} · ${x.s.join(" / ")} · ${esc(x.set.filter(a => a.ex).map(a => a.name).join("") || "no exotic")}</button>`).join("") : "";
}
let tm; const later = () => { clearTimeout(tm); tm = setTimeout(solve, 60); };
STATS.forEach((s, i) => $("s" + i).addEventListener("input", e => { plan.t[i] = +e.target.value; $("o" + i).textContent = plan.t[i]; later(); }));
$("presets").addEventListener("click", e => { const p = e.target.dataset.p; if (!p) return; plan.t = PRESETS[p].slice(); renderPlanControls(); later(); });
$("pchar").addEventListener("change", e => { plan.cid = e.target.value; renderPlanControls(); later(); });
$("exo").addEventListener("change", e => { plan.exo = e.target.value; later(); });
$("onChar").addEventListener("change", e => { plan.onC = e.target.checked; later(); });
$("alt").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { pick = +b.dataset.j; drawPlan(); } });
$("equipSet").addEventListener("click", () => {
  const r = results[pick]; if (!r) return; const cid = planChar().id;
  const order = [...r.set].sort((a, b) => a.ex - b.ex); // legendaries first so the old exotic gets replaced before the new one goes on
  act(async () => { for (const it of order) { status(`Equipping ${it.name}…`); await equip(it, cid); } }, "Equipping set…");
});

// ---- armor table ----
let asort = { k: "tot", d: -1 };
const ACOLS = [["name", "Name"], ["slot", "Slot"], ["pow", "Power", 1], ...STATS.map((s, k) => ["s" + k, s.slice(0, 3), 1]), ["tot", "Total", 1], ["owner", "Where"]];
$("aslot").innerHTML = `<option value="">All slots</option>` + ARMOR_SLOTS.map(s => `<option>${s}</option>`).join("");
function renderArmor() {
  if (!$("acls").options.length) { $("acls").innerHTML = [...new Set(P.chars.map(c => c.cls))].map(c => `<option value="${c}">${CLASS[c]}</option>`).join(""); $("acls").value = planChar().cls; }
  const q = $("aq").value.toLowerCase(), sl = $("aslot").value, cl = +$("acls").value;
  const val = (a, k) => k[0] === "s" && k.length === 2 ? a.st[+k[1]] : k === "owner" ? charName(a.owner) : a[k];
  const rows = P.items.filter(a => a.armor && a.cls === cl && (!sl || a.slot === sl) && (!q || a.name.toLowerCase().includes(q))).sort((x, y) => { const a = val(x, asort.k), b = val(y, asort.k); return (a > b ? 1 : a < b ? -1 : 0) * asort.d; });
  $("atab").innerHTML = `<thead><tr>${ACOLS.map(c => `<th class="${c[2] ? "n" : ""}" data-k="${c[0]}">${c[1]}${asort.k === c[0] ? (asort.d > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>` +
    rows.map(a => { const mx = Math.max(...a.st); return `<tr><td>${icon(a)}${esc(a.name)}${a.eq ? '<span class="tag eq">equipped</span>' : ""}${a.lock ? '<span class="tag">locked</span>' : ""}</td><td>${a.slot}</td><td class="n">${a.pow}</td>${a.st.map(v => `<td class="n${v === mx && v > 0 ? " hi" : ""}">${v || ""}</td>`).join("")}<td class="n">${a.tot}</td><td>${charName(a.owner)}</td></tr>`; }).join("") + `</tbody>`;
}
$("atab").addEventListener("click", e => { const k = e.target.dataset?.k; if (!k) return; asort = asort.k === k ? { k, d: -asort.d } : { k, d: ["name", "slot", "owner"].includes(k) ? 1 : -1 }; renderArmor(); });
["aq", "aslot", "acls"].forEach(id => $(id).addEventListener("input", renderArmor));

// ---- weapons ----
$("wel").innerHTML = `<option value="">All elements</option>` + Object.keys(EL).map(e => `<option>${e}</option>`).join("");
function renderWeps() {
  const prev = $("wown").value;
  $("wown").innerHTML = `<option value="">Anywhere</option>` + P.chars.map(c => `<option value="${c.id}">${cLabel(c)}</option>`).join("") + `<option value="vault">Vault</option>`;
  $("wown").value = prev;
  const q = $("wq").value.toLowerCase(), el = $("wel").value, ow = $("wown").value;
  const list = P.items.filter(w => !w.armor && (!el || w.el === el) && (!ow || w.owner === ow) && (!q || (w.name + " " + w.tn + " " + w.frame + " " + w.perks.join(" ")).toLowerCase().includes(q)));
  $("wlist").innerHTML = ["Kinetic", "Energy", "Power"].map(s => {
    const g = list.filter(w => w.slot === s).sort((a, b) => b.eq - a.eq || b.pow - a.pow); if (!g.length) return "";
    return `<h2 class="slothead">${s} <span class="why" style="font-size:18px">${g.length}</span></h2><div class="wgrid">` + g.map(w =>
      `<article class="wc"><div class="hd">${icon(w)}<div><h3>${esc(w.name)}</h3><div class="meta"><span style="color:${EL[w.el] || "#ccc"};font-weight:600">${w.el}</span> · ${esc(w.tn)} · ${w.pow} · ${charName(w.owner)}${w.eq ? ' <span class="tag eq">equipped</span>' : ""}${w.lock ? ' <span class="tag">locked</span>' : ""}</div></div></div>` +
      `<div class="perks"><b>${esc(w.frame)}</b><br>${w.perks.map(esc).join(" · ")}</div>` +
      `<div class="acts">${P.chars.map(c => w.eq && w.owner === c.id ? "" : `<button class="btn" data-eq="${w.id}" data-c="${c.id}">Equip on ${cLabel(c)}</button>`).join("")}${w.owner !== "vault" && !w.eq ? `<button class="btn" data-vault="${w.id}">To vault</button>` : ""}</div></article>`).join("") + `</div>`;
  }).join("") || `<p class="why">Nothing matches.</p>`;
}
$("wlist").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  const it = P.items.find(i => i.id === (b.dataset.eq || b.dataset.vault)); if (!it) return;
  if (b.dataset.eq) act(() => equip(it, b.dataset.c), `Equipping ${it.name}…`);
  else act(() => moveTo(it, "vault"), `Moving ${it.name} to vault…`);
});
["wq", "wel", "wown"].forEach(id => $(id).addEventListener("input", renderWeps));

// ---- cleanup ----
function renderClean() {
  const arm = P.items.filter(a => a.armor);
  const shard = arm.filter(a => !a.ex && !a.lock && !a.eq).map(a => { const b = arm.find(o => o !== a && o.slot === a.slot && o.cls === a.cls && !o.ex && o.st.every((v, k) => v >= a.st[k])); return b ? { a, b } : null; }).filter(Boolean);
  $("shard").innerHTML = shard.length ? shard.map(({ a, b }) => `<li><b>${esc(a.name)}</b> <span class="why">(${CLASS[a.cls] || ""} ${a.slot}, ${a.tot} total, ${charName(a.owner)})</span><br><span class="why">covered by ${esc(b.name)}, ${b.tot} total</span></li>`).join("") : "<li>Nothing strictly beaten.</li>";
  const by = {}; P.items.filter(w => !w.armor).forEach(w => (by[w.name.replace(/ \((Timelost|Adept)\)$/, "")] ??= []).push(w));
  $("dupes").innerHTML = Object.entries(by).filter(([, v]) => v.length > 1).map(([n, v]) => `<li><b>${esc(n)}</b> ×${v.length}<br><span class="why">${v.sort((a, b) => b.pow - a.pow).map(w => `${w.pow} ${charName(w.owner)}${w.lock ? " (locked)" : ""}: ${esc(w.perks.slice(0, 3).join(", "))}`).join("<br>")}</span></li>`).join("") || "<li>No duplicates.</li>";
}

function renderAll() {
  $("login").hidden = true; $("tabs").hidden = false;
  const cur = document.querySelector(".tabs [aria-selected=true]").dataset.v; show(cur);
  renderChars(); renderPlanControls(); solve(); renderArmor(); renderWeps(); renderClean();
}

// ---- tabs ----
const tabs = document.querySelectorAll(".tabs button");
function show(v) { document.documentElement.dataset.tab = v; tabs.forEach(b => b.setAttribute("aria-selected", b.dataset.v === v)); document.querySelectorAll(".view").forEach(s => s.classList.toggle("on", s.id === v)); }
tabs.forEach(b => b.addEventListener("click", () => { show(b.dataset.v); history.replaceState(null, "", "#" + b.dataset.v); }));
const h = location.hash.slice(1); if (["plan", "armor", "weap", "clean"].includes(h)) show(h);
$("loginBtn").onclick = login;

// ---- looks (same set as Digital Agenda) ----
const LOOKS = [["destiny", "Destiny"], ["paper", "Spotlight"], ["dash", "Midnight"], ["pixel", "Cyber"], ["scan", "Phosphor"], ["sumi", "Sumi"], ["blueprint", "Blueprint"], ["notebook", "Field notebook"], ["skyrim", "Skyrim"]];
function setLook(k) { document.documentElement.dataset.look = k; store.set("hv-look", k); document.querySelectorAll("#looks button").forEach(b => b.setAttribute("aria-pressed", b.dataset.k === k)); }
$("looks").innerHTML = LOOKS.map(([k, n]) => `<button class="lk-${k}" data-k="${k}" title="${n}" aria-label="${n} look"></button>`).join("");
$("looks").addEventListener("click", e => { const k = e.target.dataset.k; if (k) setLook(k); });
setLook(store.get("hv-look") || "destiny");

// ---- start ----
(async () => {
  if (!CFG.apiKey || CFG.apiKey.startsWith("PASTE")) { showLogin("Add your Bungie API key and client id to config.js."); $("loginBtn").disabled = true; return; }
  try { await finishLogin(); } catch (e) { showLogin(e.message); return; }
  if (!signedIn()) { showLogin(); return; }
  await run(loadProfile);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && P && signedIn()) run(loadProfile); });
})();
}
