// Wasla secure server - Cloudflare Worker (formerly LiwaLoop)
// The ONLY thing allowed to read or write the LiwaLoop Firebase database.
// The website and the stations ask this Worker; the Worker checks who they are first.
//
// Cloudflare > Worker > Settings > Variables and Secrets:
//   FIREBASE_SA     (Secret)  the whole service-account JSON file from Firebase
//   SESSION_SECRET  (Secret)  a long random text (signs logins and makes station keys)
//   GROQ_API_KEY    (Secret)  your Groq key (for the assistant)
//   ALLOWED_ORIGIN  (Text)    https://wasla-tgnv.onrender.com
//   FIREBASE_DB     (Text, optional) default https://liwaloop-default-rtdb.firebaseio.com
//   MODEL           (Text, optional) default llama-3.3-70b-versatile

const DEFAULT_DB = "https://liwaloop-default-rtdb.firebaseio.com";
const ITER = 10000;              // password hashing rounds (kept small for the free plan's CPU limit)
const MAX_TRIES = 10, LOCK_MIN = 0.5;   // 10 wrong passwords in a row -> a short 30-second pause (no more 15-minute lock)
const enc = new TextEncoder();

class ApiError extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
const bad = code => new ApiError(400, code);

// ---------- small helpers ----------
const b64u = buf => { let s = ""; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const b64uStr = s => b64u(enc.encode(s));
const fromB64u = s => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, "0")).join("");
function safeEq(a, b) { a = String(a); b = String(b); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const ID = s => String(s || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
const CARD = s => String(s || "").replace(/[^0-9a-f]/gi, "").toUpperCase().slice(0, 20);
const ST = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
const KEY = s => String(s || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
const emailKey = e => String(e).trim().toLowerCase().replace(/\./g, ",").replace(/[#$\[\]\/]/g, "_");
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length < 120;
const str = (v, n) => String(v ?? "").trim().slice(0, n);
const uaeNow = () => new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 19);   // UAE = UTC+4, no daylight saving
const pushKey = () => Date.now().toString(36).padStart(9, "0") + Math.random().toString(36).slice(2, 8);
const ref = card => String(card).slice(-6);    // sellers only ever get the last 6 characters of a wristband
function safeLink(u) {
  u = String(u || "").trim(); if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) && x.hostname.includes(".") ? x.href.slice(0, 300) : ""; } catch { return ""; }
}

// ---------- Firebase (service account -> Google access token) ----------
let gTok = null, gTokExp = 0;
async function googleToken(env) {
  if (gTok && Date.now() < gTokExp - 120000) return gTok;
  if (!env.FIREBASE_SA) throw new ApiError(500, "setup");
  let sa; try { sa = JSON.parse(env.FIREBASE_SA); } catch { throw new ApiError(500, "dbauth"); }
  if (!sa || !sa.private_key || !sa.client_email) throw new ApiError(500, "dbauth");
  const now = Math.floor(Date.now() / 1000);
  const head = b64uStr(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64uStr(JSON.stringify({ iss: sa.client_email, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
    scope: "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email" }));
  let der; try { der = Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s/g, "")), c => c.charCodeAt(0)); } catch { throw new ApiError(500, "dbauth"); }
  let key; try { key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]); } catch { throw new ApiError(500, "dbauth"); }
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(head + "." + claim));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + head + "." + claim + "." + b64u(sig) });
  const j = await r.json();
  if (!j.access_token) throw new ApiError(500, "dbauth");
  gTok = j.access_token; gTokExp = Date.now() + (j.expires_in || 3600) * 1000;
  return gTok;
}
async function fb(env, path, method = "GET", body) {
  const tok = await googleToken(env);
  const r = await fetch(`${env.FIREBASE_DB || DEFAULT_DB}/${path}.json?access_token=${tok}`, {
    method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new ApiError(502, "db");
  return r.json();
}
const fbMulti = (env, updates) => fb(env, "", "PATCH", updates);   // several paths in one write (null = delete)

// ---------- passwords, PINs, lockouts ----------
async function pbkdf2(secret, salt, iter) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: iter }, k, 256));
}
async function makeHash(secret) { const salt = hex(crypto.getRandomValues(new Uint8Array(16))); return `p2$${ITER}$${salt}$${await pbkdf2(secret, salt, ITER)}`; }
async function checkHash(stored, secret) {
  if (!stored) return false;
  if (stored.startsWith("p2$")) { const [, it, salt, h] = stored.split("$"); return safeEq(await pbkdf2(secret, salt, +it), h); }
  return safeEq(hex(await crypto.subtle.digest("SHA-256", enc.encode("liwaloop:" + secret))), stored);   // old website format
}
async function getLock(env, key) {
  const l = await fb(env, `locks/${key}`);
  if (l && l.until > Date.now()) throw new ApiError(429, "locked");
  return l;
}
async function failed(env, key, l) {
  const n = (l && l.until && l.until <= Date.now()) ? 1 : ((l && l.n) || 0) + 1;
  await fb(env, `locks/${key}`, "PUT", { n, until: n >= MAX_TRIES ? Date.now() + LOCK_MIN * 60000 : 0 });
}

// ---------- logins (signed tokens) ----------
async function hmac(env, s) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) throw new ApiError(500, "setup");
  const k = await crypto.subtle.importKey("raw", enc.encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", k, enc.encode(s)));
}
async function makeToken(env, t, id, days) { const p = b64uStr(JSON.stringify({ t, id, exp: Date.now() + days * 864e5 })); return p + "." + await hmac(env, p); }
async function who(env, req, type) {
  const [p, s] = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").split(".");
  if (!p || !s || !safeEq(await hmac(env, p), s)) throw new ApiError(401, "auth");
  let d; try { d = JSON.parse(new TextDecoder().decode(fromB64u(p))); } catch { throw new ApiError(401, "auth"); }
  if (!d.exp || d.exp < Date.now() || d.t !== type) throw new ApiError(401, "auth");
  return d.id;
}
const sha = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const PAIR_MIN = 10;   // a pair code shown on a station screen works for 10 minutes

// ---------- shared reads ----------
function tapsOf(S) {
  let taps = Object.values(S.taps || {}).filter(x => x && x.time && x.card);
  if (!taps.length) taps = Object.entries(S.fans || {}).map(([card, time]) => ({ card, time }));
  return taps;
}
function cleanProfile(p) {
  p = p || {};
  const o = {};
  for (const k of ["nameEn", "nameAr", "aboutEn", "aboutAr", "placeEn", "placeAr", "photo"]) o[k] = str(p[k], k.startsWith("about") ? 600 : 200);
  o.whatsapp = String(p.whatsapp || "").replace(/\D/g, "").slice(0, 15);
  o.contactEmail = validEmail(String(p.contactEmail || "").trim().toLowerCase()) ? String(p.contactEmail).trim().toLowerCase() : "";
  o.website = safeLink(p.website);
  o.links = (Array.isArray(p.links) ? p.links : []).map(safeLink).filter(Boolean).slice(0, 5);   // Instagram, shop, menu, maps... (read by the AI)
  o.storyEn = str(p.storyEn, 2000); o.storyAr = str(p.storyAr, 2000);                              // the seller's story / history
  o.videos = (Array.isArray(p.videos) ? p.videos : []).map(safeLink).filter(Boolean).slice(0, 8);  // uploaded videos + YouTube, Instagram, TikTok links
  o.gallery = (Array.isArray(p.gallery) ? p.gallery : []).map(x => str(x, 300)).filter(Boolean).slice(0, 12);
  return o;
}
function cleanProduct(p) {
  p = p || {};
  return { type: p.type === "service" ? "service" : "product", nameEn: str(p.nameEn, 80), nameAr: str(p.nameAr, 80), descEn: str(p.descEn, 400), descAr: str(p.descAr, 400), info: str(p.info, 1500),   // info = details for the station's offline AI
           price: str(p.price, 12), size: str(p.size, 20), photo: str(p.photo, 300),
           video: /^https:\/\/[^\s"'<>]+\/vid\/[A-Za-z0-9_-]{1,40}\/[A-Za-z0-9_-]{1,40}\.(mp4|mov|webm)$/.test(String(p.video || "")) ? String(p.video) : "" };
}
async function sellerCardFromRef(env, sellerId, r) {
  r = CARD(r); if (r.length < 4) throw bad("bad");
  const allowed = await fb(env, `chatAllow/${sellerId}`) || {};
  let card = Object.keys(allowed).find(c => c.endsWith(r));
  if (!card) {                                   // investors are always open to messages from the stalls they tapped
    const fans = await fb(env, `sellers/${sellerId}/fans`) || {};
    const c = Object.keys(fans).find(x => x.endsWith(r));
    if (c && await fb(env, `cards/${c}/investor`)) card = c;
  }
  if (!card) throw new ApiError(403, "notallowed");
  return card;
}
const msgsOf = c => Object.values((c && c.msgs) || {}).filter(m => m && m.text).sort((a, b) => String(a.time).localeCompare(String(b.time))).slice(-100);

// ================= ACTIONS =================
const A = {};

// ----- visitor -----
A["v.login"] = async (env, b) => {
  const code = CARD(b.code), pin = String(b.pin || "");
  if (code.length < 4 || !/^\d{4,8}$/.test(pin)) throw bad("fill");
  const card = await fb(env, `cards/${code}`);
  if (!card) throw new ApiError(404, "nocard");
  const lk = `v_${code}`, l = await getLock(env, lk);
  if (!card.pinHash) {                                 // first login: the visitor chooses a PIN
    if (!/^\d{6}$/.test(pin)) throw bad("pin6");
    await fb(env, `cards/${code}/pinHash`, "PUT", await makeHash(code + pin));
  } else if (!(await checkHash(card.pinHash, code + pin))) { await failed(env, lk, l); throw new ApiError(403, "pin"); }
  else if (!card.pinHash.startsWith("p2$")) await fb(env, `cards/${code}/pinHash`, "PUT", await makeHash(code + pin));
  if (l) await fb(env, `locks/${lk}`, "DELETE");
  return { token: await makeToken(env, "v", code, 30), code };
};
// ----- the shared demo seller: anyone can open it from the login page with one click (no sign-up) -----
const DEMO_SELLER_ID = "arow", DEMO_SELLER_PASS = "12345678";
async function ensureDemoSeller(env) {               // made once, the first time someone opens it (an existing arowcafe account is left as it is)
  if (await fb(env, `sellers/${DEMO_SELLER_ID}/passHash`)) return;
  const P = (nameEn, price, descEn, size) => ({ type: "product", nameEn, nameAr: "", descEn, descAr: "", price, size, photo: "", video: "" });
  await fbMulti(env, {
    [`sellers/${DEMO_SELLER_ID}/passHash`]: await makeHash(DEMO_SELLER_ID + DEMO_SELLER_PASS),
    [`sellers/${DEMO_SELLER_ID}/demo`]: true,
    [`sellers/${DEMO_SELLER_ID}/profile`]: { nameEn: "Arow", nameAr: "أرو", placeEn: "Demo stall", aboutEn: "A small Emirati cafe: karak tea, Arabic coffee with dates, and fresh luqaimat. This is the Wasla demo seller account." },
    [`sellers/${DEMO_SELLER_ID}/products/demo-karak`]: P("Karak tea", "5", "Strong black tea with milk, cardamom and saffron, made fresh at the stall.", "Cup"),
    [`sellers/${DEMO_SELLER_ID}/products/demo-gahwa`]: P("Arabic coffee with dates", "12", "Light-roast coffee with cardamom, served with three Khalas dates.", "Pot for 2"),
    [`sellers/${DEMO_SELLER_ID}/products/demo-luqaimat`]: P("Luqaimat", "15", "Sweet dumplings with date syrup and sesame, cooked to order.", "Box of 10"),
  });
}
const isDemoSellerId = id => id === DEMO_SELLER_ID;
A["s.login"] = async (env, b) => {
  const login = String(b.login || "").trim(), pass = String(b.password || "");
  if (!login || !pass) throw bad("seller");
  const id = login.includes("@") ? ID(await fb(env, `emails/${emailKey(login)}`)) : ID(login);
  if (!id) throw new ApiError(404, "noseller");
  if (isDemoSellerId(id) && pass === DEMO_SELLER_PASS) await ensureDemoSeller(env);
  const stored = await fb(env, `sellers/${id}/passHash`);
  if (!stored) throw new ApiError(404, "noseller");
  if (isDemoSellerId(id)) {                             // the demo: the demo password always opens it, and it is never locked
    if (pass !== DEMO_SELLER_PASS && !(await checkHash(stored, id + pass))) throw new ApiError(403, "pass");
    return { token: await makeToken(env, "s", id, 1), id };
  }
  const lk = `s_${id}`, l = await getLock(env, lk);
  if (!(await checkHash(stored, id + pass))) { await failed(env, lk, l); throw new ApiError(403, "pass"); }
  if (await fb(env, `banned/${id}`)) throw new ApiError(403, "banned");          // banned by Wasla for fraud
  if (!stored.startsWith("p2$")) await fb(env, `sellers/${id}/passHash`, "PUT", await makeHash(id + pass));
  if (l) await fb(env, `locks/${lk}`, "DELETE");
  return { token: await makeToken(env, "s", id, 30), id };
};
A["s.register"] = async (env, b) => {
  if (b.username !== undefined) {                       // the simple sign-up: username + password
    const id = ID(b.username), pass = String(b.password || "");
    if (id.length < 3 || !/^[a-z0-9]/.test(id)) throw bad("username");
    if (pass.length < 8) throw bad("passShort");
    if (await fb(env, `sellers/${id}/passHash`)) throw new ApiError(409, "exists");
    await fbMulti(env, { [`sellers/${id}/passHash`]: await makeHash(id + pass) });
    return { token: await makeToken(env, "s", id, 30), id };
  }
  const email = String(b.email || "").trim().toLowerCase(), pass = String(b.password || ""), name = str(b.name, 80);   // the station is connected later, with its pair code
  if (!validEmail(email)) throw bad("email");
  if (pass.length < 8) throw bad("passShort");
  if (await fb(env, `emails/${emailKey(email)}`)) throw new ApiError(409, "exists");
  const base = ID((/[a-z]/i.test(name) ? name : email.split("@")[0]).replace(/\s+/g, "-")).slice(0, 14) || "seller";
  let id = "";
  for (let i = 0; i < 5 && !id; i++) { const c = `${base}-${Math.floor(1000 + Math.random() * 9000)}`; if (!(await fb(env, `sellers/${c}/passHash`))) id = c; }
  if (!id) id = `seller-${Date.now()}`;
  const up = { [`sellers/${id}/passHash`]: await makeHash(id + pass), [`sellers/${id}/email`]: email, [`emails/${emailKey(email)}`]: id };
  if (name) up[`sellers/${id}/profile`] = /[\u0600-\u06FF]/.test(name) ? { nameAr: name } : { nameEn: name };
  await fbMulti(env, up);
  return { token: await makeToken(env, "s", id, 30), id };
};
// simple numbers for the seller: people near the stall (ultrasonic sensor) and wristband saves (taps)
function metricsOf(S) {
  const today = uaeNow().slice(0, 10), stats = S.stats || {}, taps = tapsOf(S);
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.parse(today + "T12:00:00Z") - i * 864e5).toISOString().slice(0, 10), st = stats[d] || {};
    days.push({ day: d, near: st.near || 0, stops: st.stops || 0, saves: taps.filter(t => String(t.time).slice(0, 10) === d).length });
  }
  const t = stats[today] || {}, savesToday = days[6].saves, hours = t.hours || {};
  const busiest = Object.entries(hours).sort((a, c) => c[1] - a[1])[0];
  return { today: { near: t.near || 0, stops: t.stops || 0, avgStaySec: t.stops ? Math.round((t.dwell || 0) / t.stops) : 0, saves: savesToday,
                    savedPct: t.stops ? Math.min(100, Math.round(savesToday / t.stops * 100)) : 0, busiestHour: busiest ? +busiest[0] : null, hours },
           week: days, fans: Object.keys(S.fans || {}).length };
}
// one broken old record must never stop the whole dashboard: each part falls back to an empty value
const safe = async (what, fn, dflt) => { try { return await fn(); } catch (e) { if (e instanceof ApiError && e.code !== "db") throw e; console.log("s.home part failed:", what, e && (e.stack || e.message)); return dflt; } };
A["s.home"] = async (env, b, req) => {
  const id = await who(env, req, "s");
  const S0 = await fb(env, `sellers/${id}`);
  const S = S0 && typeof S0 === "object" ? S0 : {};
  const prods = await safe("products", () => Object.fromEntries(Object.entries(S.products && typeof S.products === "object" ? S.products : {})
    .filter(([, p]) => p && typeof p === "object").map(([k, p]) => [k, { ...cleanProduct(p), tags: Object.fromEntries(Object.keys((p && p.tags) || {}).slice(0, 10).map(u => [u, true])) }])), {});
  return { id, email: S.email || "", station: typeof S.station === "string" ? S.station : "", returnPending: false,
           profile: await safe("profile", () => cleanProfile(S.profile && typeof S.profile === "object" ? S.profile : {}), cleanProfile({})),
           investors: [], leads: [], aiLeads: null, products: prods,
           qCounts: await safe("qcounts", async () => (await fb(env, `prodQn/${id}`)) || {}, {}),
           views: await safe("views", async () => { const v = (await fb(env, `prodViews/${id}`)) || {}, from = new Date(Date.parse(uaeNow().slice(0, 10) + "T12:00:00Z") - 6 * 864e5).toISOString().slice(0, 10);
             return Object.fromEntries(Object.entries(v).map(([k, d]) => [k, Object.fromEntries(Object.entries(d || {}).filter(([day]) => day >= from))])); }, {}),   // NFC tag taps per product, last 7 days
           fans: await safe("fans", () => Object.keys(S.fans || {}).length, 0),
           taps: await safe("taps", () => tapsOf(S).map(x => ({ card: ref(x.card), time: x.time })), []), allowed: {}, unread: {},
           metrics: await safe("metrics", () => metricsOf(S), null),
           contacts: await safe("contacts", () => contactsOf(S), []), contactsAI: S.contactsAI || null,
           pro: await safe("pro", () => sellerPro(env, id, S), false), demo: await safe("demo", () => isDemoSeller(id, S), false), coach: S.coach || null,
           subAsked: await safe("sub", async () => !!(await fb(env, `subRequests/seller_${id}`)), false), videoMaxMB: Math.round(vidMax(env) / 1048576),
           stationVids: S.stationVids && typeof S.stationVids === "object" ? S.stationVids : {},
           stationPhotos: S.stationPhotos && typeof S.stationPhotos === "object" ? S.stationPhotos : {} };
};
A["s.profile"] = async (env, b, req) => {
  const id = await who(env, req, "s"), p = b.profile || {};
  if (str(p.website, 300) && !safeLink(p.website)) throw bad("web");
  if ([...(Array.isArray(p.links) ? p.links : []), ...(Array.isArray(p.videos) ? p.videos : [])].some(u => str(u, 300) && !safeLink(u))) throw bad("web");
  const prof = cleanProfile(p);
  if (!prof.nameEn && !prof.nameAr) throw bad("name");
  await fb(env, `sellers/${id}/profile`, "PUT", prof);
  return {};
};
A["s.addProduct"] = async (env, b, req) => {
  const id = await who(env, req, "s"), p = cleanProduct(b.product);
  if (!(p.nameEn || p.nameAr)) throw bad("product");
  const existing = await fb(env, `sellers/${id}/products`) || {};
  if (Object.keys(existing).length >= 30) throw bad("product");
  const key = pushKey();
  await fb(env, `sellers/${id}/products/${key}`, "PUT", p);
  return { key, link: `?ps=${encodeURIComponent(id)}&pk=${encodeURIComponent(key)}` };
};
// UPDATE a product: same key, so its NFC stickers, questions and taps stay linked to it
A["s.updateProduct"] = async (env, b, req) => {
  const id = await who(env, req, "s"), k = KEY(b.key); if (!k) throw bad("bad");
  const old = await fb(env, `sellers/${id}/products/${k}`);
  if (!old) throw new ApiError(404, "noproduct");
  const p = cleanProduct(b.product);
  if (!(p.nameEn || p.nameAr)) throw bad("product");
  const oldVid = vidIdOf(old.video, id, "mp4|mov|webm");
  if (oldVid && vidIdOf(p.video, id, "mp4|mov|webm") !== oldVid) await dropVideo(env, id, oldVid);   // the old video was replaced or removed
  await fb(env, `sellers/${id}/products/${k}`, "PUT", { ...old, ...p });                              // keeps the sticker links (tags)
  return { key: k };
};
A["s.delProduct"] = async (env, b, req) => {
  const id = await who(env, req, "s"), k = KEY(b.key); if (!k) throw bad("bad");
  const old = await fb(env, `sellers/${id}/products/${k}`);
  const vm = String((old && old.video) || "").match(/\/vid\/([A-Za-z0-9_-]{1,40})\/([A-Za-z0-9_-]{1,40})\./);
  if (vm && vm[1] === id) await dropVideo(env, id, vm[2]);
  await fb(env, `sellers/${id}/products/${k}`, "DELETE");
  return {};
};
A["s.pair"] = async (env, b, req) => {          // the seller types the 6-digit code shown on their new station: no staff needed
  const id = await who(env, req, "s"), code = String(b.code || "").replace(/\D/g, "");
  if (isDemoSellerId(id) && String(env.DEMO_LOCK || "on") !== "off") throw new ApiError(403, "demo");   // visitors in the shared demo can't take or move a station (owner: set DEMO_LOCK = off for a minute to connect one)
  if (!/^\d{6}$/.test(code)) throw new ApiError(404, "nocode");
  const l = await getLock(env, "pair_" + id);
  if (await fb(env, `banned/${id}`)) throw new ApiError(403, "banned");
  const owner = ID(await fb(env, `stations/ST${code}/seller`) || "");   // FRAUD CHECK: is this station already someone else's?
  if (owner && owner !== id) {
    await failed(env, "pair_" + id, l);
    const me = await fb(env, `sellers/${id}`) || {}, ow = await fb(env, `sellers/${owner}`) || {}, mp = me.profile || {}, op = ow.profile || {};
    const tries = ((await fb(env, `fraudCount/${id}`)) || 0) + 1;
    await fbMulti(env, { [`fraudAlerts/${pushKey()}`]: { station: "ST" + code, time: new Date().toISOString(), tries,
      attacker: { id, email: str(me.email, 80), name: str(mp.nameEn || mp.nameAr, 60), since: str(me.since || "", 30) },
      owner: { id: owner, email: str(ow.email, 80), name: str(op.nameEn || op.nameAr, 60) }, status: "new" },
      [`fraudCount/${id}`]: tries });
    throw new ApiError(409, "fraud");
  }
  const rc = await regCheck(env, "ST" + code);                // is this a real Wasla station? not blocked?
  if (rc === "notlisted") { await failed(env, "pair_" + id, l); throw new ApiError(404, "invalidstation"); }
  if (rc === "blocked") { await failed(env, "pair_" + id, l); throw new ApiError(403, "blocked"); }
  const p = await fb(env, `pairing/${code}`);
  if (!p || p.exp < Date.now() || p.station) { await failed(env, "pair_" + id, l); throw new ApiError(404, "nocode"); }
  const old = await fb(env, `sellers/${id}/station`);
  const n = ((await fb(env, "stationCounter")) || 100) + 1;
  const st = p.fixed ? "ST" + code : "ST" + n;              // stations with an ID printed on the back keep that ID
  if (p.fixed) { const taken = await fb(env, `stations/${st}/seller`); if (taken && taken !== id) { await failed(env, "pair_" + id, l); throw new ApiError(409, "stationtaken"); } }
  await fbMulti(env, { ...(p.fixed ? {} : { stationCounter: n }), [`stationKeys/${st}`]: p.keyHash, [`pairing/${code}/station`]: st, [`pairing/${code}/exp`]: Date.now() + PAIR_MIN * 60000,
    [`stations/${st}`]: { seller: id, since: new Date().toISOString() }, [`sellers/${id}/station`]: st,
    ...(old ? { [`stationKeys/${ST(old)}`]: null, [`stations/${ST(old)}`]: null } : {}) });          // one station per seller: the old one stops
  const reg = await fb(env, `registry/${st}`);
  if (reg) await fbMulti(env, { [`registry/${st}/status`]: "sold", [`registry/${st}/seller`]: id, ...(reg.soldAt ? {} : { [`registry/${st}/soldAt`]: new Date().toISOString() }) });
  return { station: st };
};
// The cable: the seller's phone/laptop sends the shop to the station through its USB cable ("Send data to station" on the website).
// No code to type and no station number to see: this gives the station its own login (made here, invisible to the seller),
// so it can later use the internet for the AI (Groq), sticker taps and contacts. One station per seller: an older one stops.
A["s.cableStation"] = async (env, b, req) => {
  const id = await who(env, req, "s");
  if (isDemoSellerId(id) && String(env.DEMO_LOCK || "on") !== "off") throw new ApiError(403, "demo");
  if (await fb(env, `banned/${id}`)) throw new ApiError(403, "banned");
  let st = ST(await fb(env, `sellers/${id}/station`) || "");
  if (st && (await fb(env, `registry/${st}`) || {}).status === "blocked") st = "";
  const key = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, "0")).join("");
  if (!st) {
    const n = ((await fb(env, "stationCounter")) || 100) + 1;
    st = "ST" + n;
    await fbMulti(env, { stationCounter: n, [`stations/${st}`]: { seller: id, since: new Date().toISOString(), cable: true }, [`sellers/${id}/station`]: st });
  }
  await fb(env, `stationKeys/${st}`, "PUT", await sha(key));
  const info = await stationApi(env, { action: "info", station: st }, new Request("https://x/", { headers: { "X-Station-Key": key } }));
  return { station: st, key, info };
};
A["s.unpair"] = async (env, b, req) => {        // lost, sold or stolen station: it stops working at once
  const id = await who(env, req, "s"), st = await fb(env, `sellers/${id}/station`);
  if (isDemoSellerId(id) && String(env.DEMO_LOCK || "on") !== "off") throw new ApiError(403, "demo");   // visitors in the shared demo can't switch the real station off
  if (st) await fbMulti(env, { [`stationKeys/${ST(st)}`]: null, [`stations/${ST(st)}`]: null, [`sellers/${id}/station`]: null });
  return {};
};
A["s.chat"] = async (env, b, req) => {
  const id = await who(env, req, "s"), card = await sellerCardFromRef(env, id, b.ref);
  const c = await fb(env, `chats/${id}__${card}`);
  const msgs = msgsOf(c), last = msgs[msgs.length - 1];
  if (last && last.from === "v" && String(last.time) > String((c && c.readS) || "")) await fb(env, `chats/${id}__${card}/readS`, "PUT", uaeNow());
  return { msgs };
};
A["s.send"] = async (env, b, req) => {
  const id = await who(env, req, "s"), card = await sellerCardFromRef(env, id, b.ref), text = str(b.text, 1000);
  if (!text) throw bad("bad");
  await fb(env, `chats/${id}__${card}/msgs/${pushKey()}`, "PUT", { from: "s", text, time: uaeNow() });
  return {};
};
A["ai"] = async (env, b, req) => {
  await who(env, req, "s");                      // only logged-in sellers can use your Groq credits
  if (!env.GROQ_API_KEY) throw new ApiError(500, "setup");
  const question = str(b.question, 1000), facts = str(b.facts, 8000), lang = b.lang === "ar" ? "ar" : "en";
  if (!question) throw bad("bad");
  // earlier turns of this chat (so follow-up questions like "and yesterday?" work)
  const history = (Array.isArray(b.history) ? b.history : []).slice(-8)
    .map(m => ({ role: m && m.role === "assistant" ? "assistant" : "user", content: str(m && m.content, 600) })).filter(m => m.content);
  const system =
    "You are Noor, the friendly AI assistant inside Wasla, an app for small sellers at festivals, markets and events in the UAE. " +
    "Talk like a warm, helpful friend, not like a report. Have a normal conversation. " +
    "LANGUAGE: always reply in the language the seller writes in. If the seller asks you to speak Arabic (or any language), switch to it at once " +
    "and keep using it for the rest of the chat until they ask to change. Use simple Gulf-friendly Arabic when speaking Arabic. " +
    "You can help with ANYTHING: greetings and small talk, questions about yourself, business ideas, prices, marketing, Instagram or WhatsApp posts, " +
    "replies to customers, product descriptions, translations, maths, the festival, Al Dhafra, UAE culture, dates and heritage, and general knowledge. " +
    "About yourself: you are Noor, Wasla's AI helper; you can chat, give ideas, write texts, and read this seller's stall numbers (taps, visitors who saved the shop, people the station sensor counted). " +
    "STALL NUMBERS: only talk about the seller's visitors, sales, sensor counts or messages when the seller asks about them. " +
    "Then use ONLY the FACTS below and never invent numbers; if a number is not in the FACTS, say so kindly in one short sentence. " +
    "Do NOT add suggestions about visitor numbers to answers that are not about the stall. Never reply 'I don't have that information' to a general or personal question - just answer it. " +
    "Visitors are anonymous (wristband codes only): never guess who a visitor is. " +
    "Keep answers short (1-4 sentences or a short list) unless the seller asks for more or for a longer text. " +
    "For medical, legal or money decisions give general guidance only and suggest a professional. " +
    (lang === "ar" ? "The seller's app is set to Arabic." : "The seller's app is set to English.");
  const messages = [{ role: "system", content: system + "\n\nFACTS about this seller (UAE time):\n" + facts }, ...history, { role: "user", content: question }];
  // try the chosen model first, then smaller backup models (Groq sometimes retires or limits a model)
  const models = [...new Set([env.MODEL, "llama-3.3-70b-versatile", "llama-3.1-8b-instant", "openai/gpt-oss-20b"].filter(Boolean))];
  let lastErr = "ai";
  for (const model of models) {
    let r;
    try {
      r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST", headers: { "Authorization": `Bearer ${env.GROQ_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, temperature: 0.5, max_tokens: 700, messages }) });
    } catch (e) { lastErr = "ai_net"; continue; }
    if (r.status === 401 || r.status === 403) throw new ApiError(502, "ai_key");      // the Groq key in Cloudflare is wrong or was replaced
    if (!r.ok) { console.log("groq", model, r.status, (await r.text()).slice(0, 200)); lastErr = r.status === 429 ? "ai_busy" : "ai"; continue; }
    const data = await r.json();
    const answer = (data?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    if (answer) return { answer };
  }
  throw new ApiError(502, lastErr);
};

// ----- voice: Groq Whisper understands speech (Arabic or English, detected automatically),
//       Groq Orpheus speaks the answer (Arabic voice "noura", English voice "autumn") -----
async function voiceQuota(env, sid, kind, max) {
  const k = `aiVoice/${uaeNow().slice(0, 10)}/${sid}/${kind}`, n = (await fb(env, k)) || 0;
  if (n >= max) throw new ApiError(429, "ai_busy");
  await fb(env, k, "PUT", n + 1);
}
async function hearAudio(env, b) {                 // Groq Whisper: speech -> text (English, Arabic, Hindi and 99+ more)
  if (!env.GROQ_API_KEY) throw new ApiError(500, "setup");
  const audio = String(b.audio || ""), mime = String(b.mime || "audio/webm").split(";")[0].slice(0, 40);
  if (!audio || audio.length > 2900000) throw bad("bad");
  const bytes = Uint8Array.from(atob(audio), c => c.charCodeAt(0));
  const ext = /mp4|m4a|aac/.test(mime) ? "m4a" : /ogg/.test(mime) ? "ogg" : /wav/.test(mime) ? "wav" : /mpeg|mp3/.test(mime) ? "mp3" : "webm";
  const fd = new FormData();
  fd.append("file", new Blob([bytes], { type: mime }), "speech." + ext);
  fd.append("model", env.STT_MODEL || "whisper-large-v3");
  fd.append("response_format", "verbose_json");
  fd.append("temperature", "0");
  fd.append("prompt", "Wasla, وصلة, Liwa, Al Dhafra, الظفرة, ليوا, honey, dates, gmail.com, hotmail.com");
  if (["ar", "en", "hi"].includes(b.lang)) fd.append("language", b.lang);
  const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` }, body: fd });
  if (r.status === 401 || r.status === 403) throw new ApiError(502, "ai_key");
  if (!r.ok) { console.log("stt", r.status, (await r.text()).slice(0, 200)); throw new ApiError(502, r.status === 429 ? "ai_busy" : "ai"); }
  const j = await r.json();
  return { text: String(j.text || "").trim().slice(0, 1000), language: j.language || "" };
}
A["ai.hear"] = async (env, b, req) => { const sid = await who(env, req, "s"); await voiceQuota(env, sid, "hear", 400); return hearAudio(env, b); };
// the voice sign-up: before the seller has an account (limited per internet address)
A["v.hear"] = async (env, b, req) => {
  const ip = req.headers.get("CF-Connecting-IP") || "x";
  const k = hex(await crypto.subtle.digest("SHA-256", enc.encode("ip|" + ip))).slice(0, 16);
  await voiceQuota(env, "ip" + k, "hear", 40);
  return hearAudio(env, b);
};

// ================= VOICE SET-UP: the seller just talks; the AI fills the profile and adds the products =================
const VOICE_LANG = { en: "English", ar: "Arabic (Gulf, simple)", hi: "Hindi" };
const VOICE_AGENT = `You are Wasla's friendly voice assistant. You help a small seller at UAE festivals and markets set up their Wasla page just by talking.
Be short and warm: ONE question at a time, max 2 short sentences. Reply ONLY in {LANG}.
Ask ONLY these important things, in this order, and skip any you already have:
1) Shop name and what they sell (one question).
2) Where they are based: they SAY their town or area, or tap the "Share my location" button (set ask_location true). Never ask them to type it.
   If their message starts with "[GPS]" it is their location from the phone: use it for placeEn/placeAr.
3) Their WhatsApp number.
4) A photo of their shop (ask_photo "shop").
5) Products: ask them to TYPE the product name in the box (set ask_text "product_name"). A message starting with "[TYPED NAME]" is the exact product name: use it exactly as nameEn (translate for nameAr).
   Then ask only the price. When you have name and price, put the product in "product" (write a short descEn/descAr from what you know) and ask for its photo (ask_photo "product").
   Then ask: "Another product?" If yes, ask for the name again (ask_text "product_name"). If they also want to add a product at any time, do the same.
6) When they have no more products, say their page is ready and set done true.
Do NOT ask about family story, how they make products, size, or anything else. If they tell you such things anyway, save them (story/about).
Use what they already told you; never ask again for something you already have (see CURRENT PROFILE and PRODUCTS). If they answer in another language, still understand it.
Fill "profile" ONLY with new or corrected information from their LAST message. The page is shown in ENGLISH: always fill the English fields (translate if they spoke Arabic or Hindi), and also give the Arabic version. about = 1-2 sentences on what they sell; story = their family story and how they produce, in their words, cleaned up.
Answer ONLY with JSON:
{"reply":"what you say next, in {LANG}",
 "profile":{"nameEn":"","nameAr":"","aboutEn":"","aboutAr":"","storyEn":"","storyAr":"","placeEn":"","placeAr":"","whatsapp":"digits with 971, or empty"},
 "product":null or {"nameEn":"","nameAr":"","descEn":"","descAr":"","price":"e.g. 45 AED","size":"e.g. 500 g"},
 "ask_photo":null or "shop" or "product",
 "ask_location":false,
 "ask_text":null or "product_name",
 "done":false}`;
A["s.voice"] = async (env, b, req) => {
  const id = await who(env, req, "s");
  await voiceQuota(env, id, "agent", 300);
  const lang = VOICE_LANG[b.lang] ? b.lang : "en", msg = str(b.msg, 1200);
  const [prof, prods] = await Promise.all([fb(env, `sellers/${id}/profile`), fb(env, `sellers/${id}/products`)]);
  const p0 = prof || {}, plist = Object.values(prods || {}).map(x => ({ name: x.nameEn || x.nameAr, price: x.price, hasPhoto: !!x.photo }));
  const hist = (Array.isArray(b.history) ? b.history : []).slice(-10).map(m => `${m && m.role === "ai" ? "Assistant" : "Seller"}: ${str(m && m.text, 400)}`).join("\n");
  const known = { nameEn: p0.nameEn || "", nameAr: p0.nameAr || "", about: p0.aboutEn || p0.aboutAr || "", story: (p0.storyEn || p0.storyAr || "").slice(0, 300),
    place: p0.placeEn || p0.placeAr || "", whatsapp: p0.whatsapp || "", shopPhoto: !!p0.photo };
  const out = await groqJson(env, VOICE_AGENT.replaceAll("{LANG}", VOICE_LANG[lang]),
    `CURRENT PROFILE: ${JSON.stringify(known)}\nPRODUCTS (${plist.length}): ${JSON.stringify(plist)}\n\n${hist ? "CONVERSATION SO FAR:\n" + hist + "\n\n" : ""}SELLER'S LAST MESSAGE: ${msg || "(they just opened the assistant: greet them and ask the first missing thing)"}`);
  // save what the AI understood: profile fields are merged, a complete product is added
  const P = out && typeof out.profile === "object" && out.profile ? out.profile : {};
  const merged = { ...p0 };
  for (const k of ["nameEn", "nameAr", "aboutEn", "aboutAr", "storyEn", "storyAr", "placeEn", "placeAr"]) if (str(P[k], 2000)) merged[k] = str(P[k], 2000);
  const wa = String(P.whatsapp || "").replace(/\D/g, ""); if (wa.length >= 9) merged.whatsapp = wa.startsWith("0") ? "971" + wa.slice(1) : wa;
  let saved = false;
  if (JSON.stringify(merged) !== JSON.stringify(p0) && (merged.nameEn || merged.nameAr)) { await fb(env, `sellers/${id}/profile`, "PUT", { ...p0, ...cleanProfile(merged), photo: p0.photo || "", gallery: p0.gallery || [], videos: p0.videos || [], links: p0.links || [] }); saved = true; }
  let productKey = null, product = null;
  if (out && out.product && typeof out.product === "object") {
    const pr = cleanProduct(out.product);
    if ((pr.nameEn || pr.nameAr) && Object.keys(prods || {}).length < 30) { productKey = pushKey(); await fb(env, `sellers/${id}/products/${productKey}`, "PUT", pr); product = pr; }
  }
  return { reply: str(out && out.reply, 600), askPhoto: ["shop", "product"].includes(out && out.ask_photo) ? out.ask_photo : null, askLocation: !!(out && out.ask_location), askText: out && out.ask_text === "product_name" ? "product_name" : null, done: !!(out && out.done),
           saved, productKey, product, profile: { nameEn: merged.nameEn || "", nameAr: merged.nameAr || "" } };
};
A["s.setPhoto"] = async (env, b, req) => {          // a photo the voice assistant asked for: the shop, or one product
  const id = await who(env, req, "s"), url = String(b.url || "");
  if (!new RegExp(`^https://[^/\\s]+/img/${id.replace(/[-]/g, "\\-")}/[A-Za-z0-9_-]+\\.jpg$`).test(url)) throw bad("photo");
  if (b.target === "shop") {
    const p = await fb(env, `sellers/${id}/profile`) || {};
    await fb(env, `sellers/${id}/profile/photo`, "PUT", url);
    if (p.photo) { const g = Array.isArray(p.gallery) ? p.gallery : []; if (!g.includes(p.photo) && g.length < 12) await fb(env, `sellers/${id}/profile/gallery`, "PUT", [...g, p.photo]); }
    return {};
  }
  const k = KEY(b.key); if (!k || !(await fb(env, `sellers/${id}/products/${k}`))) throw bad("product");
  await fb(env, `sellers/${id}/products/${k}/photo`, "PUT", url);
  return {};
};
A["ai.say"] = async (env, b, req) => {
  const sid = await who(env, req, "s");
  if (!env.GROQ_API_KEY) throw new ApiError(500, "setup");
  const text = str(b.text, 200); if (!text) throw bad("bad");
  await voiceQuota(env, sid, "say", 1500);
  const ar = b.lang === "ar";
  const r = await fetch("https://api.groq.com/openai/v1/audio/speech", {
    method: "POST", headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: ar ? "canopylabs/orpheus-arabic-saudi" : "canopylabs/orpheus-v1-english",
      voice: ar ? (env.VOICE_AR || "noura") : (env.VOICE_EN || "autumn"), input: text, response_format: "wav" }) });
  if (r.status === 401 || r.status === 403) throw new ApiError(502, "ai_key");
  if (!r.ok) { console.log("tts", r.status, (await r.text()).slice(0, 200)); throw new ApiError(502, r.status === 429 ? "ai_busy" : "tts"); }
  const buf = new Uint8Array(await r.arrayBuffer());
  let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return { audio: btoa(bin), mime: "audio/wav" };
};




// ================= INVESTOR + AI AGENT (Groq) =================
// An investor wears a wristband like any visitor and taps the stalls they like.
// The AI agent then works in steps; after every step it STOPS and waits for the investor (human in the loop):
//   1 plan  -> 2 read the sellers (photos, details, website, stall numbers) -> 3 market demand and gaps
//   -> 4 match with the investor and cooperation ideas -> 5 draft intro messages (the investor edits and sends them).
const VISION_MODELS = ["meta-llama/llama-4-scout-17b-16e-instruct", "meta-llama/llama-4-maverick-17b-128e-instruct"];
const TEXT_MODELS = env => [...new Set([env.MODEL, "llama-3.3-70b-versatile", "openai/gpt-oss-120b", "llama-3.1-8b-instant"].filter(Boolean))];
async function groqJson(env, system, user, images = []) {
  if (!env.GROQ_API_KEY) throw new ApiError(500, "setup");
  const content = images.length ? [{ type: "text", text: user }, ...images.map(u => ({ type: "image_url", image_url: { url: u } }))] : user;
  const models = images.length ? VISION_MODELS : TEXT_MODELS(env);
  let lastErr = "ai";
  for (const model of models) {
    let r;
    try { r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST",
      headers: { "Authorization": `Bearer ${env.GROQ_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, temperature: 0.3, max_tokens: 1800, response_format: { type: "json_object" },
        messages: [{ role: "system", content: system + "\nAnswer ONLY with one JSON object." }, { role: "user", content }] }) }); }
    catch { lastErr = "ai_net"; continue; }
    if (r.status === 401 || r.status === 403) throw new ApiError(502, "ai_key");
    if (!r.ok) { console.log("groq", model, r.status, (await r.text()).slice(0, 200)); lastErr = r.status === 429 ? "ai_busy" : "ai"; continue; }
    const txt = ((await r.json())?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "");
    try { return JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1)); } catch { lastErr = "ai"; }
  }
  if (images.length) return null;                 // photos could not be read: the caller goes on with text only
  throw new ApiError(502, lastErr);
}
async function agentQuota(env, code) {
  const k = `aiAgent/${uaeNow().slice(0, 10)}/${code}`, n = (await fb(env, k)) || 0;
  if (n >= 80) throw new ApiError(429, "ai_busy");
  await fb(env, k, "PUT", n + 1);
}
const publicHost = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) && !/^(localhost|[\d.]+|\[.*\])$/i.test(x.hostname) && x.hostname.includes(".") ? x : null; } catch { return null; } };
async function fetchLimited(url, maxBytes, ms) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: "follow", headers: { "User-Agent": "Wasla-Agent/1.0 (event investor research)" } });
    if (!r.ok || !r.body) return null;
    const reader = r.body.getReader(), parts = []; let n = 0;
    while (true) { const { done, value } = await reader.read(); if (done) break; parts.push(value); n += value.length; if (n > maxBytes) { ctl.abort(); break; } }
    const all = new Uint8Array(Math.min(n, maxBytes)); let o = 0; for (const p of parts) { const take = Math.min(p.length, all.length - o); all.set(p.subarray(0, take), o); o += take; if (o >= all.length) break; }
    return { type: r.headers.get("content-type") || "", bytes: all, cut: n > maxBytes };
  } catch { return null; } finally { clearTimeout(t); }
}
async function readWebsite(url) {                       // the seller's own website, as plain text
  if (!publicHost(url)) return null;
  const r = await fetchLimited(url, 400000, 6000); if (!r || !/html|text/.test(r.type)) return null;
  const html = new TextDecoder().decode(r.bytes);
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "";
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#?\w+;/g, " ").replace(/\s+/g, " ").trim();
  return { title: title.replace(/\s+/g, " ").trim().slice(0, 120), text: text.slice(0, 3500) };
}
async function photoData(url) {                         // a seller photo as a data URL, so the vision model can see it
  if (!url) return null;
  const m = String(url).match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]+)/);
  if (m) url = `https://drive.google.com/thumbnail?id=${m[1]}&sz=w640`;
  if (/commons\.wikimedia\.org\/wiki\/Special:FilePath/.test(url)) url = url.replace(/width=\d+/, "width=640");
  if (!publicHost(url)) return null;
  const r = await fetchLimited(url, 1500000, 7000); if (!r || r.cut || !/^image\/(jpeg|png|webp)/.test(r.type)) return null;
  let bin = ""; for (let i = 0; i < r.bytes.length; i += 8192) bin += String.fromCharCode(...r.bytes.subarray(i, i + 8192));
  return `data:${r.type.split(";")[0]};base64,${btoa(bin)}`;
}
function sellerFacts(id, S) {
  const p = cleanProfile(S.profile), m = metricsOf(S);
  const week = m.week.reduce((a, d) => ({ near: a.near + d.near, stops: a.stops + d.stops, saves: a.saves + d.saves }), { near: 0, stops: 0, saves: 0 });
  return { id, name: p.nameEn || p.nameAr || id, nameAr: p.nameAr, about: p.aboutEn || p.aboutAr, place: p.placeEn || p.placeAr, website: p.website, photo: p.photo,
    products: Object.values(S.products || {}).map(cleanProduct).map(x => ({ name: x.nameEn || x.nameAr, price: x.price, size: x.size, desc: x.descEn || x.descAr, photo: x.photo })),
    stall: { wristbandSavesTotal: m.fans, last7days: week } };
}
const cleanInvestor = p => ({ name: str(p && p.name, 80), company: str(p && p.company, 80), sectors: (Array.isArray(p && p.sectors) ? p.sectors : []).map(x => str(x, 30)).filter(Boolean).slice(0, 10),
  ticket: str(p && p.ticket, 40), goals: str(p && p.goals, 600), region: str(p && p.region, 80),
  email: validEmail(String(p && p.email || "").trim().toLowerCase()) ? String(p.email).trim().toLowerCase() : "",
  phone: (d => d.length >= 8 && d.length <= 15 ? (d.startsWith("05") && d.length === 10 ? "971" + d.slice(1) : d) : "")(String(p && p.phone || "").replace(/\D/g, "").replace(/^00/, "")) });

// ----- the demo investor (works for anyone, with three demo stalls) -----
const DEMO_INV = "DE1110";
const FP = f => `https://commons.wikimedia.org/wiki/Special:FilePath/${f}?width=640`;
const DEMO_SELLERS = {
  "demo-liwa-dates": { profile: { storyEn: "My father planted our first 40 palms in Liwa in 1985. Today we have 600 palms and my brothers and I pick, sort and pack every box by hand. Our Khalas won second place at the Liwa Date Festival in 2023.", gallery: [FP("Emirati_Ajwa_date.jpg")], nameEn: "Liwa Date Farm", nameAr: "مزرعة ليوا للتمور", placeEn: "Stall 3 · Liwa festival", aboutEn: "Family farm in Liwa since 1985. Khalas, Fard and Ajwa dates, date paste and gift boxes for Eid and weddings.", photo: FP("Emirati_Ajwa_date.jpg"), website: "https://en.wikipedia.org/wiki/Liwa_Date_Festival" },
    products: { a: { nameEn: "Khalas dates box (1 kg)", price: "45", photo: FP("Emirati_Ajwa_date.jpg") }, b: { nameEn: "Ajwa gift box", price: "120", size: "750 g" }, c: { nameEn: "Date paste jar", price: "25", size: "400 g" } } },
  "demo-sadu-corner": { profile: { storyEn: "Three generations of women in our family weave Al Sadu on the ground loom, the way our grandmothers did in the desert. We use wool and goat hair and the old red, black and white patterns. Each cushion takes about a week.", nameEn: "Sadu Weaving Corner", nameAr: "ركن السدو", placeEn: "Stall 7 · Heritage area", aboutEn: "Hand-woven Al Sadu cushions, straps and wall pieces made by women from Al Dhafra. Custom colours on order.", photo: FP("Liwa_International_Festival.jpg") },
    products: { a: { nameEn: "Sadu cushion cover", price: "150" }, b: { nameEn: "Sadu camera strap", price: "60" }, c: { nameEn: "Wall hanging (large)", price: "450" } } },
  "demo-oasis-cafe": { profile: { storyEn: "We started with one camel and a thermos of karak at the Al Dhafra Festival in 2019. Now we serve 300 cups a night at festivals and want a small shop in Madinat Zayed.", nameEn: "Oasis Camel Milk Café", nameAr: "مقهى الواحة لحليب الإبل", placeEn: "Stall 12 · Food court", aboutEn: "Camel-milk karak, date smoothies and luqaimat. Busy in the evenings after the races.", photo: FP("Palm_trees_around_Dhafeer_Fort,_Liwa_01.jpg") },
    products: { a: { nameEn: "Camel milk karak", price: "12" }, b: { nameEn: "Date smoothie", price: "18" }, c: { nameEn: "Luqaimat (10 pcs)", price: "15" } } } };
async function ensureDemoInvestor(env) {
  if (await fb(env, `cards/${DEMO_INV}/demo`)) {                     // older demo data: make sure the stalls know the investor tapped them
    if (!(await fb(env, `sellers/demo-liwa-dates/fans/${DEMO_INV}`))) await fbMulti(env, Object.fromEntries(Object.keys(DEMO_SELLERS).map(id => [`sellers/${id}/fans/${DEMO_INV}`, uaeNow()])));
    if (!(await fb(env, `sellers/demo-liwa-dates/profile/storyEn`))) await fbMulti(env, Object.fromEntries(Object.entries(DEMO_SELLERS).flatMap(([id, d]) => [[`sellers/${id}/profile/storyEn`, d.profile.storyEn], ...(d.profile.gallery ? [[`sellers/${id}/profile/gallery`, d.profile.gallery]] : [])])));
    if (!(await fb(env, `cards/${DEMO_INV}/investor/phone`))) await fbMulti(env, { [`cards/${DEMO_INV}/investor/email`]: "demo.investor@example.com", [`cards/${DEMO_INV}/investor/phone`]: "971500000000" });
    return;
  }
  const up = {}, today = uaeNow().slice(0, 10);
  Object.entries(DEMO_SELLERS).forEach(([id, S], k) => {
    up[`sellers/${id}/profile`] = S.profile; up[`sellers/${id}/products`] = S.products; up[`sellers/${id}/demo`] = true;
    for (let i = 0; i < 4; i++) {
      const d = new Date(Date.parse(today + "T12:00:00Z") - i * 864e5).toISOString().slice(0, 10), near = [420, 260, 380][k] - i * 30, stops = [140, 95, 170][k] - i * 12;
      up[`sellers/${id}/stats/${d}`] = { near, stops, dwell: stops * [75, 140, 210][k], hours: { 17: Math.round(stops * .3), 19: Math.round(stops * .45), 21: Math.round(stops * .25) } };
      for (let j = 0; j < [9, 5, 12][k] - i; j++) { const c = "DE" + (1000 + k * 100 + i * 20 + j); up[`sellers/${id}/taps/d${k}${i}${j}`] = { card: c, time: `${d}T${17 + (j % 5)}:${String(10 + j).slice(-2)}:00` }; up[`sellers/${id}/fans/${c}`] = `${d}T18:00:00`; }
    }
    up[`cards/${DEMO_INV}/saved/${id}`] = `${today}T1${7 + k}:20:00`; up[`sellers/${id}/fans/${DEMO_INV}`] = `${today}T1${7 + k}:20:00`;
  });
  up[`cards/${DEMO_INV}/demo`] = true;
  up[`cards/${DEMO_INV}/investor`] = { name: "Demo investor", company: "Gulf Heritage Ventures", sectors: ["food & dates", "handicrafts", "tourism"], ticket: "50,000 – 250,000 AED", goals: "Find local brands I can help grow into hotel, airport and online sales across the UAE and the GCC.", region: "UAE + GCC", email: "demo.investor@example.com", phone: "971500000000" };
  await fbMulti(env, up);
}
A["s.leadsAI"] = async (env, b, req) => {
  const id = await who(env, req, "s"), S = await fb(env, `sellers/${id}`) || {};
  await agentQuota(env, "s_" + id);
  const f = sellerFacts(id, S), lang = b.lang === "ar" ? "Arabic" : "English";
  const cards = Object.keys(S.fans || {}).slice(0, 200);
  const invs = (await Promise.all(cards.map(async c => { const p = await fb(env, `cards/${c}/investor`); if (!p || !p.name) return null;
    const ret = (S.returns || {})[c] || {}, ch = await fb(env, `chats/${id}__${c}`), wrote = msgsOf(ch || {}).filter(m => m.from === "v").length;
    const ip = cleanInvestor(p); return { ref: ref(c), company: ip.company, sectors: ip.sectors, ticket: ip.ticket, goals: ip.goals, region: ip.region, visits: 1 + (ret.n || 0), messagesToYou: wrote, tapped: S.fans[c] }; }))).filter(Boolean).slice(0, 20);
  if (!invs.length) return { list: [], time: uaeNow() };
  const links = [f.website, ...((cleanProfile(S.profile).links) || [])].filter(Boolean).slice(0, 2);
  const sites = (await Promise.all(links.map(readWebsite))).filter(Boolean).map(x => `${x.title}: ${x.text.slice(0, 1200)}`);
  const r = await groqJson(env, `You help a small festival seller see which investors and buyers who tapped their stall are most likely to buy from them or invest. Write all text in ${lang}. Be short and concrete. Never invent facts about the investors.`,
    `SELLER:\n${JSON.stringify({ ...f, photo: undefined, products: f.products.map(x => ({ ...x, photo: undefined })) })}\n\nSELLER LINKS (read):\n${sites.join("\n\n") || "none"}\n\nINVESTORS WHO TAPPED (visits = taps on different visits):\n${JSON.stringify(invs)}\n\n` +
    `Return {"list":[{"ref":"","fit":0-100,"type":"buyer | investor | partner","why":"1 sentence","pitch":"what to offer or say to them, 1 sentence"}]} for EVERY investor, best fit first.`);
  const list = (Array.isArray(r.list) ? r.list : []).filter(x => invs.some(i => i.ref === x.ref)).map(x => ({ ref: x.ref, fit: Math.max(0, Math.min(100, Math.round(+x.fit || 0))), type: str(x.type, 20), why: str(x.why, 300), pitch: str(x.pitch, 300) }));
  const out = { list, time: uaeNow() };
  await fb(env, `sellers/${id}/aiLeads`, "PUT", out);
  return out;
};
A["inv.demo"] = async (env) => { await ensureDemoInvestor(env); return { token: await makeToken(env, "v", DEMO_INV, 7), code: DEMO_INV, demo: true }; };
A["inv.home"] = async (env, b, req) => {
  const code = await who(env, req, "v"), card = await fb(env, `cards/${code}`) || {};
  const saved = card.saved || {}, ids = Object.keys(saved).sort((x, y) => String(saved[y]).localeCompare(String(saved[x]))).slice(0, 30);
  const sellers = (await Promise.all(ids.map(async id => { const S = await fb(env, `sellers/${id}`); if (!S) return null;
    const f = sellerFacts(id, S); return { id, name: f.name, nameAr: f.nameAr || "", place: f.place, photo: f.photo, products: f.products.length, saves: f.stall.wristbandSavesTotal, week: f.stall.last7days, tappedAt: saved[id], website: !!f.website, chat: !!(card.allow || {})[id], ...sellerContact(S) }; }))).filter(Boolean);
  const prof = cleanInvestor(card.investor);
  return { code, demo: !!card.demo, email: card.email || "", profile: prof, needsSetup: false, bands: Object.keys(card.bands || {}), username: card.username || prof.name || "", sellers };
};
A["inv.profile"] = async (env, b, req) => {           // creates (or updates) the investor account on the wristband
  const code = await who(env, req, "v"), p = cleanInvestor(b.profile);
  if (!p.name) throw bad("name");
  if (!p.email) throw bad("email");
  if (!p.phone) throw bad("phone");
  if (!(await fb(env, `cards/${code}/investor/since`))) p.since = uaeNow(); else p.since = await fb(env, `cards/${code}/investor/since`);
  await fb(env, `cards/${code}/investor`, "PUT", p); return {};
};
A["inv.agent"] = async (env, b, req) => {
  const code = await who(env, req, "v"), card = await fb(env, `cards/${code}`) || {};
  const inv = cleanInvestor(card.investor), lang = b.lang === "ar" ? "Arabic" : "English", step = String(b.step || "");
  const ids = (Array.isArray(b.sellers) ? b.sellers : []).map(ID).filter(id => id && (card.saved || {})[id]).slice(0, 6);
  if (!ids.length) throw bad("pick");
  await agentQuota(env, code);
  const note = str(b.note, 800), prev = b.prev && typeof b.prev === "object" ? JSON.stringify(b.prev).slice(0, 14000) : "{}";
  const L = `Write all text values in ${lang}. Be concrete and short. Never invent numbers: use the given numbers or say "estimate".`;
  const log = [];
  if (step === "read") {
    const out = [];
    for (const id of ids) {
      const S = await fb(env, `sellers/${id}`); if (!S) continue;
      const f = sellerFacts(id, S);
      const links = [f.website, ...(cleanProfile(S.profile).links || [])].filter(Boolean).slice(0, 3);
      const [sitesRead, ...pics] = await Promise.all([Promise.all(links.map(readWebsite)), ...[f.photo, ...f.products.map(x => x.photo)].filter(Boolean).slice(0, 3).map(u => photoOf(env, u))]);
      const okSites = sitesRead.filter(Boolean), site = okSites.length ? { title: okSites.map(x => x.title).join(" | "), text: okSites.map(x => x.text.slice(0, 1800)).join("\n---\n") } : null;
      const images = pics.filter(Boolean);
      log.push({ seller: f.name, photos: images.length, website: links.length ? (site ? "read" : "could not open") : "none", links: okSites.length, stall: true });
      const user = `SELLER DETAILS:\n${JSON.stringify({ ...f, photo: undefined, products: f.products.map(x => ({ ...x, photo: undefined })) })}\n\n` +
        (site ? `THEIR WEBSITE (${site.title}):\n${site.text}\n\n` : "") + (images.length ? `The ${images.length} photo(s) attached are the seller's own stall/product photos.\n` : "") +
        `Return {"category":"","summary":"2 sentences","products":"what they sell and price range in AED","photoNotes":"what the photos show about quality, packaging and brand (or 'no photos')","websiteNotes":"what the website adds (or 'no website')","traction":"what the stall numbers say","strengths":["",""],"weaknesses":["",""],"stage":"hobby | small business | growing brand"}`;
      const sys = `You are an investment analyst agent at a festival or market in the UAE (any festival: Liwa, Al Dhafra, Sheikh Zayed, Dubai, Sharjah or others). Read one small seller's details, photos and website. ${L}`;
      let r = images.length ? await groqJson(env, sys, user, images) : null;
      if (!r) r = await groqJson(env, sys, user.replace(/The \d photo\(s\) attached[^\n]*\n/, ""));
      out.push({ id, name: f.name, ...r });
    }
    return { step, log, result: { sellers: out } };
  }
  if (step === "market") {
    const all = await fb(env, "sellers") || {};                               // festival-wide demand from the wristband taps and the stall sensors
    const rows = Object.entries(all).slice(0, 80).map(([id, S]) => { const f = sellerFacts(id, S || {}); return { name: f.name, about: str(f.about, 120), saves: f.stall.wristbandSavesTotal, stops7d: f.stall.last7days.stops, products: f.products.slice(0, 4).map(x => `${x.name} ${x.price}AED`).join(", ") }; })
      .sort((a, b) => b.saves - a.saves).slice(0, 40);
    log.push({ festivalSellers: Object.keys(all).length, used: rows.length });
    const r = await groqJson(env, `You are a market analyst agent for the Liwa festival (Al Dhafra, UAE). ${L}`,
      `INVESTOR:\n${JSON.stringify(inv)}\n\nINVESTOR NOTE: ${note || "-"}\n\nSELLERS THE INVESTOR TAPPED (step 2 result):\n${prev}\n\nFESTIVAL DATA (wristband saves = visitors who liked a stall; stops = people who stopped, from the stall sensor):\n${JSON.stringify(rows)}\n\n` +
      `Use the festival data plus general knowledge of UAE/GCC consumer demand (tourism, gifting, heritage, food, online shopping). Return {"demand":[{"signal":"","evidence":"","strength":"high|medium|low"}],"gaps":[{"gap":"","why":"","who":"which tapped seller could fill it"}],"trends":["",""],"summary":"3 sentences"}`);
    return { step, log, result: r };
  }
  if (step === "match") {
    const r = await groqJson(env, `You are an investment matching agent. Match an investor with small festival sellers and design realistic cooperation. ${L}`,
      `INVESTOR:\n${JSON.stringify(inv)}\n\nINVESTOR NOTE: ${note || "-"}\n\nEARLIER STEPS (sellers + market):\n${prev}\n\n` +
      `Return {"matches":[{"id":"seller id","name":"","fit":0-100,"why":"","cooperation":[{"model":"e.g. equity, supply deal, co-branding, hotel/airport retail, e-commerce, export","idea":"","size":"rough AED or 'small'"}],"risks":["",""],"firstStep":""}],"portfolio":"2-3 sentences on how the sellers could work together","nextQuestions":["questions the investor should ask the sellers"]}. Sort matches by fit, best first.`);
    return { step, log, result: r };
  }
  if (step === "draft") {
    const r = await groqJson(env, `You write short, polite first messages from an investor to a small seller at the Liwa festival. ${L}`,
      `INVESTOR:\n${JSON.stringify(inv)}\n\nINVESTOR NOTE: ${note || "-"}\n\nMATCHES:\n${prev}\n\nFor each chosen seller id (${ids.join(", ")}) return {"messages":[{"id":"","name":"","text":"4-6 sentences: who I am, what I liked at their stall, the cooperation idea, ask for a short meeting at the festival"}]}`);
    return { step, log, result: r };
  }
  throw bad("bad");
};
A["inv.threads"] = async (env, b, req) => {
  const code = await who(env, req, "v"), saved = await fb(env, `cards/${code}/saved`) || {}, threads = {};
  await Promise.all(Object.keys(saved).slice(0, 30).map(async sid => {
    const c = await fb(env, `chats/${sid}__${code}`); threads[sid] = msgsOf(c);
    const last = threads[sid][threads[sid].length - 1];
    if (last && last.from === "s" && String(last.time) > String((c && c.readV) || "")) await fb(env, `chats/${sid}__${code}/readV`, "PUT", uaeNow());
  }));
  return { threads };
};
A["inv.send"] = async (env, b, req) => {
  const code = await who(env, req, "v"), sid = ID(b.seller), text = str(b.text, 1000);
  if (!text) throw bad("bad");
  if (!(await fb(env, `cards/${code}/saved/${sid}`))) throw bad("bad");
  const v = uaeNow();
  await fbMulti(env, { [`cards/${code}/allow/${sid}`]: v, [`chatAllow/${sid}/${code}`]: v, [`chats/${sid}__${code}/msgs/${pushKey()}`]: { from: "v", text, time: v } });
  return {};
};
A["inv.contact"] = async (env, b, req) => {          // the investor approved and sends the message (opens the chat with this seller)
  const code = await who(env, req, "v"), sid = ID(b.seller), text = str(b.text, 1000);
  if (!text) throw bad("bad");
  if (!(await fb(env, `cards/${code}/saved/${sid}`))) throw bad("bad");
  const v = uaeNow();
  await fbMulti(env, { [`cards/${code}/allow/${sid}`]: v, [`chatAllow/${sid}/${code}`]: v, [`chats/${sid}__${code}/msgs/${pushKey()}`]: { from: "v", text: "💼 " + text, time: v } });
  return {};
};

// ================= SELLER PRO: AI festival coach (subscription; free for demo sellers and when FREE_AI=1) =================
// To give a seller Pro: in Firebase set  sellers/<id>/plan = "pro"  and  sellers/<id>/planUntil = "2027-12-31"
const isDemoSeller = (id, S) => !!S.demo || String(S.email || "").includes("demo");
const sellerPro = () => true;                     // the AI coach is free for every seller
A["s.subscribe"] = async (env, b, req) => {
  const id = await who(env, req, "s"), S = await fb(env, `sellers/${id}`) || {}, p = cleanProfile(S.profile);
  await fb(env, `subRequests/seller_${id}`, "PUT", { time: uaeNow(), seller: id, name: p.nameEn || p.nameAr || id, email: S.email || "", whatsapp: p.whatsapp || "" });
  return {};
};
// one-click seller demo for judges: opens the demo date farm (its buyers include the demo investor)
A["s.demo"] = async (env) => {
  if (String(env.SELLER_DEMO || "off") !== "on") throw new ApiError(403, "nodemo");      // no demo seller (turn on only with SELLER_DEMO = on)
  await ensureDemoInvestor(env);
  if (!(await fb(env, "sellers/demo-liwa-dates/contacts"))) {            // a few example investors for judges to look at
    const t = Date.now(), up = {};
    DEMO_CONTACTS.forEach((c, i) => { up[`sellers/demo-liwa-dates/contacts/demo${i}`] = { ...c, time: new Date(t - (i * 37 + 12) * 60000).toISOString(), station: "ST1", demo: true }; });
    await fbMulti(env, up);
  }
  return { token: await makeToken(env, "s", "demo-liwa-dates", 1), id: "demo-liwa-dates" };
};
const DEMO_CONTACTS = [
  { name: "Omar Al Mansoori", company: "Heritage Foods Fund", role: "Investment manager", phone: "971501234567", email: "omar@example.com", interest: "invest", note: "Looking for UAE date brands to grow into export.", verified: true },
  { name: "Sara Haddad", company: "Desert Rose Hotels", role: "Purchasing", phone: "971551112233", email: "sara@example.com", interest: "buy", note: "Gift boxes for 3 hotels, about 300 boxes a month.", verified: true },
  { name: "Khalid Rahman", company: "GulfMart", role: "Category buyer", phone: "", email: "khalid@example.com", interest: "distribute", note: "", verified: false, source: "card" }];

// ================= PRODUCT TAGS (NFC sticker under the product) =================
// The seller's website writes  <site>/?ps=<seller>&pk=<product>  onto a small NFC sticker. An investor taps the product with their phone:
// the product page opens, with an AI chat (Groq) that answers questions about THIS product.
async function productOf(env, b) {
  const sid = ID(b.ps), pk = KEY(b.pk); if (!sid || !pk) throw bad("product");
  const S = await fb(env, `sellers/${sid}`); const raw = S && S.products && S.products[pk]; if (!raw) throw new ApiError(404, "noproduct");
  const p = cleanProduct(raw), sp = cleanProfile(S.profile);
  return { sid, pk, S, p, sp, view: { seller: sid, key: pk, type: p.type, name: p.nameEn || p.nameAr, nameAr: p.nameAr, desc: p.descEn || p.descAr, descAr: p.descAr, info: p.info || "", price: p.price, size: p.size, photo: p.photo, video: p.video || "",
    shop: sp.nameEn || sp.nameAr || sid, shopAr: sp.nameAr, place: sp.placeEn || sp.placeAr, shopPhoto: sp.photo, station: S.station || "", ...sellerContact(S),
    others: Object.entries(S.products || {}).filter(([k]) => k !== pk).slice(0, 6).map(([k, x]) => ({ key: k, name: cleanProduct(x).nameEn || cleanProduct(x).nameAr, photo: cleanProduct(x).photo })) } };
}
// the seller's own page link (<site>/?seller=<id>): investors open it at home from their dashboard or email
A["seller.page"] = async (env, b) => {
  const sid = ID(b.seller), S = sid ? await fb(env, `sellers/${sid}`) : null; if (!S) throw new ApiError(404, "nostall");
  const pg = sellerPage(sid, S, true); Object.assign(pg, sellerContact(S));
  pg.products = Object.entries(S.products || {}).slice(0, 30).map(([k, x]) => { const c = cleanProduct(x); return { key: k, type: c.type, name: c.nameEn || c.nameAr, desc: c.descEn || c.descAr, price: c.price, size: c.size, photo: c.photo }; });
  return pg;
};
A["prod.info"] = async (env, b, req) => {
  const { sid, pk, view } = await productOf(env, b);
  try {                                                     // a signed-in investor looked at it: the seller sees the interest
    const card = await who(env, req, "v");
    await fbMulti(env, { [`sellers/${sid}/views/${card}/${pk}`]: uaeNow(), [`sellers/${sid}/fans/${card}`]: (await fb(env, `sellers/${sid}/fans/${card}`)) || uaeNow(), [`cards/${card}/saved/${sid}`]: (await fb(env, `cards/${card}/saved/${sid}`)) || uaeNow() });
  } catch (e) {}
  const today = uaeNow().slice(0, 10), k = `prodViews/${sid}/${pk}/${today}`;
  await fb(env, k, "PUT", ((await fb(env, k)) || 0) + 1);
  if (view.station) await fb(env, `stationFocus/${view.station}`, "PUT", { pk, t: Date.now() });   // the station screen shows this product too
  return view;
};
// ----- every question buyers ask is saved under its product, so the seller sees what people want to know -----
async function logQuestion(env, sid, pk, q, src, lang) {
  const k = `prodQn/${sid}/${pk}`;
  await fbMulti(env, { [`prodQs/${sid}/${pk}/${pushKey()}`]: { q: str(q, 300), t: uaeNow(), src, lang }, [k]: ((await fb(env, k)) || 0) + 1 });
}
A["s.questions"] = async (env, b, req) => {           // the questions asked about one product (newest first), plus an AI summary
  const id = await who(env, req, "s"), pk = b.pk === "_general" ? "_general" : KEY(b.pk); if (!pk) throw bad("bad");
  const all = Object.values(await fb(env, `prodQs/${id}/${pk}`) || {}).filter(x => x && x.q).sort((a, c) => String(c.t).localeCompare(String(a.t)));
  const list = all.slice(0, 60).map(x => ({ q: x.q, t: x.t, src: x.src || "" }));
  let summary = null;
  if (b.summary && all.length) {
    const pr = pk === "_general" ? null : await fb(env, `sellers/${id}/products/${pk}`), name = pr ? (pr.nameEn || pr.nameAr || "this product") : "the stall in general";
    summary = await groqJson(env, `You help a small seller at UAE festivals understand what buyers ask about "${name}". You get the buyers' questions.
Group them into the main topics (like price, ingredients, delivery, quality, origin, market, how it is made). Answer ONLY with JSON:
{"headline":"one sentence: what buyers want to know most","topics":[{"topic":"short name","count":number of questions about it,"example":"one real question from the list"}],"tip":"one practical tip for the seller, e.g. what to put on the product card or say at the stall","lang":"en"}
Use at most 5 topics, biggest first. Write in English; keep Arabic examples as they are.`, JSON.stringify(all.slice(0, 120).map(x => x.q))).catch(() => null);
  }
  return { pk, total: all.length, list, summary };
};
A["prod.ask"] = async (env, b) => productAnswer(env, b, false);
// the same AI, asked on the STATION's touch screen (plain English letters only: the screen font has no Arabic or emoji)
async function productAnswer(env, b, screen) {
  // with a product (pk): the product is the topic. Without one: a general assistant at this seller's stall.
  const sid = ID(b.ps), S = sid ? await fb(env, `sellers/${sid}`) : null; if (!S) throw new ApiError(404, "noproduct");
  let view = null; if (b.pk) view = (await productOf(env, b)).view;
  const sp = cleanProfile(S.profile);
  const q = str(b.q, 300); if (!q) throw bad("fill");
  const today = uaeNow().slice(0, 10), k = `prodAsk/${sid}/${today}`, n = (await fb(env, k)) || 0;
  if (n >= 600) throw new ApiError(429, "ai_busy");
  await fb(env, k, "PUT", n + 1);
  const hist = (Array.isArray(b.history) ? b.history : []).slice(-6).map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: str(m.content, 600) })).filter(m => m.content);
  const lang = screen ? "English" : b.lang === "ar" ? "Arabic" : "English";
  const allProducts = Object.values(S.products || {}).map(cleanProduct).slice(0, 15).map(x => ({ name: x.nameEn || x.nameAr, type: x.type, price_aed: x.price || "", description: x.descEn || x.descAr, ...(x.info ? { details: x.info } : {}) }));
  const facts = { seller: sp.nameEn || sp.nameAr || sid, place: sp.placeEn || sp.placeAr, about: sp.aboutEn || sp.aboutAr, story: str(sp.storyEn || sp.storyAr, 500), products: allProducts,
    ...(view ? { product_in_focus: { name: view.name, kind: view.type, description: view.desc, price_aed: view.price || "ask the seller", size: view.size, ...(view.info ? { details: view.info } : {}) } } : {}) };
  const system = `${screen ? "You are Wasla, a smart AI sales assistant on a station at a seller's stall at a festival, market or event in the UAE. Visitors and investors ask you questions on the station." : "You are Wasla, the friendly AI assistant of this seller. A buyer or investor tapped the NFC sticker on one of the seller's products and opened the seller's page on their phone. They ask you about the seller, the products the seller has now, and the market."}
Answer ANY question they ask, like a normal helpful AI: general knowledge, business and investment, MARKET OPPORTUNITIES (demand, buyers, export, trends, pricing in the UAE and GCC), how things are made, culture and heritage, the UAE, anything.
${view ? `They are looking at "${view.name}" right now: when the question is about "it" or "this", it means that product.` : ""}
When the question is about this seller or their products, use the SELLER FACTS. Never invent facts about this seller (prices, stock, awards, certificates, delivery): say "ask the seller" instead.
If they seem interested in buying or investing, end with a short tip to ${screen ? "press CONNECT WITH SELLER" : "tap WhatsApp, Call or Email at the top of the page"}.
The products listed in SELLER FACTS are the products the seller has in stock now.
Answer in ${lang}, in ${screen ? "2-4 short sentences, at most 380 characters, plain text only (no emoji, no lists, no markdown)" : "2-6 short sentences"}.
SELLER FACTS: ${JSON.stringify(facts)}`;
  const messages = [{ role: "system", content: system }, ...hist, { role: "user", content: q }];
  for (const model of [env.MODEL || "llama-3.3-70b-versatile", "openai/gpt-oss-120b", "llama-3.1-8b-instant"]) {
    try {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { "Authorization": `Bearer ${env.GROQ_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, temperature: 0.5, max_tokens: 450, messages }) });
      if (r.status === 401 || r.status === 403) throw new ApiError(502, "ai_key");
      if (!r.ok) continue;
      const a = ((await r.json())?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      if (a) { await logQuestion(env, sid, b.pk && view ? KEY(b.pk) : "_general", q, screen ? "station" : "phone", b.lang === "ar" ? "ar" : "en").catch(() => {});
               return { answer: screen ? asciiText(a).slice(0, 500) : a.slice(0, 1800) }; }
    } catch (e) { if (e instanceof ApiError) throw e; }
  }
  throw new ApiError(503, "ai_busy");
}
const asciiText = t => String(t || "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...")
  .replace(/[*_#`>]/g, "").replace(/[^\x20-\x7E\n]/g, "").replace(/\s+/g, " ").trim();

// ================= PRODUCT TAGS ON THE STATION (RFID reader) =================
// The same small NFC sticker works two ways: a phone reads the link written on it, the station reads its chip number (UID).
// Linking once: on the website the seller presses "Link a station tag" on a product, then taps the sticker on the station (2 minutes).
A["s.tagLink"] = async (env, b, req) => {
  const id = await who(env, req, "s"), pk = KEY(b.pk);
  if (!pk || !(await fb(env, `sellers/${id}/products/${pk}`))) throw bad("product");
  await fb(env, `sellers/${id}/tagLink`, "PUT", { pk, exp: Date.now() + 120000 });
  return { seconds: 120 };
};
A["s.tagUnlink"] = async (env, b, req) => {
  const id = await who(env, req, "s"), uid = String(b.uid || "").toUpperCase().replace(/[^0-9A-F]/g, "").slice(0, 20), T = await fb(env, `tags/${uid}`);
  if (!T || T.seller !== id) throw bad("bad");
  await fbMulti(env, { [`tags/${uid}`]: null, [`sellers/${id}/products/${T.pk}/tags/${uid}`]: null });
  return {};
};
async function stationProductTap(env, seller, uid) {
  const T = await fb(env, `tags/${uid}`);
  if (T && T.seller === seller) {
    if (!(await fb(env, `sellers/${seller}/products/${T.pk}/nameEn`)) && !(await fb(env, `sellers/${seller}/products/${T.pk}/nameAr`))) return { result: "unknown" };
    const k = `prodTaps/${seller}/${T.pk}/${uaeNow().slice(0, 10)}`; await fb(env, k, "PUT", ((await fb(env, k)) || 0) + 1);
    return { result: "product", pk: T.pk };
  }
  const L = await fb(env, `sellers/${seller}/tagLink`);
  if (L && L.exp > Date.now()) {                               // the seller is linking this sticker right now
    if (T && T.seller) await fb(env, `sellers/${T.seller}/products/${T.pk}/tags/${uid}`, "DELETE");
    await fbMulti(env, { [`tags/${uid}`]: { seller, pk: L.pk, time: uaeNow() }, [`sellers/${seller}/products/${L.pk}/tags/${uid}`]: true, [`sellers/${seller}/tagLink`]: null });
    return { result: "linked", pk: L.pk };
  }
  return { result: T ? "other" : "unknown" };
}

// ================= SELLER-ONLY LEADS =================
// No investor accounts. An investor scans the QR on the station screen, sees the seller's page and leaves their details in a short form.
// The QR changes every 10 seconds and is signed by the station, so a "✅ met at your stall" lead proves the person stood at the stall.
// (A printed sign or NFC sticker uses a fixed link: those leads are marked "from your link".)
async function qrKeyOf(env, st) { return (await hmac(env, "qr:" + st)).slice(0, 32); }
async function qrSig(key, msg) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)))].map(x => x.toString(16).padStart(2, "0")).join("").slice(0, 10);
}
const QR_STEP = 10, QR_WINDOW = 12;          // a new code every 10 s; a code works for 2 minutes (phone camera + clock drift)
async function checkQr(env, st, t, k) {
  t = Math.floor(+t); if (!t || !/^[0-9a-f]{10}$/.test(String(k || ""))) return false;
  if (Math.abs(Math.floor(Date.now() / 1000 / QR_STEP) - t) > QR_WINDOW) return false;
  return safeEq(await qrSig(await qrKeyOf(env, st), `${st}:${t}`), String(k));
}
async function readTok(env, tok, type) {
  const [p, sg] = String(tok || "").split(".");
  if (!p || !sg || !safeEq(await hmac(env, p), sg)) throw new ApiError(401, "expired");
  let d; try { d = JSON.parse(new TextDecoder().decode(fromB64u(p))); } catch { throw new ApiError(401, "expired"); }
  if (!d.exp || d.exp < Date.now() || d.t !== type) throw new ApiError(401, "expired");
  return d.id;
}
const contactsOf = S => Object.entries(S.contacts || {}).filter(([, c]) => c && c.name).map(([id, c]) => ({ id, ...c }))
  .sort((a, b) => String(b.time).localeCompare(String(a.time))).slice(0, 300);
const INTERESTS = ["buy", "invest", "partner", "distribute", "other"];
function cleanContact(c) {
  const phone = String(c.phone || "").replace(/[^\d+]/g, "").replace(/^\+/, "").replace(/^00/, "").replace(/^0(5\d{8})$/, "971$1").slice(0, 16);
  const email = str(c.email, 120).toLowerCase();
  return { name: str(c.name, 80), company: str(c.company, 100), role: str(c.role, 80), phone: phone.length >= 8 ? phone : "",
    email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email : "", website: safeLink(c.website) || "", interest: INTERESTS.includes(c.interest) ? c.interest : "other", note: str(c.note, 400) };
}
// the investor's phone opens the scan page
A["lead.open"] = async (env, b) => {
  let st = ST(b.s || b.station), verified = false;
  if (!/^ST\d+$/.test(st)) throw bad("station");
  if (b.t || b.k) { verified = await checkQr(env, st, b.t, b.k); if (!verified) throw new ApiError(410, "qrold"); }
  const seller = ID(await fb(env, `stations/${st}/seller`)); if (!seller) throw new ApiError(404, "nostall");
  const S0 = await fb(env, `sellers/${seller}`) || {}, pg = sellerPage(seller, S0, true); Object.assign(pg, sellerContact(S0));
  return { ...pg, station: st, verified, pass: await makeToken(env, "p", `${st}|${verified ? 1 : 0}|${hex(crypto.getRandomValues(new Uint8Array(6)))}`, 1 / 24) };   // 1 hour to fill the form
};
// the investor sends their details (no account): they go to the seller only
A["lead.send"] = async (env, b) => {
  const [st, v, nonce] = String(await readTok(env, b.pass, "p")).split("|");
  const seller = ID(await fb(env, `stations/${st}/seller`)); if (!seller) throw new ApiError(404, "nostall");
  const c = cleanContact(b.contact || {});
  if (!c.name) throw bad("name"); if (!c.phone && !c.email) throw bad("reach");
  if (!b.consent) throw bad("consent");
  const today = uaeNow().slice(0, 10), n = (await fb(env, `leadCount/${seller}/${today}`)) || 0;
  if (n > 400) throw new ApiError(429, "busy");
  const lid = "L" + nonce;                                            // sending the form again updates the same lead
  const old = await fb(env, `sellers/${seller}/contacts/${lid}`);
  await fbMulti(env, { [`sellers/${seller}/contacts/${lid}`]: { ...c, verified: v === "1", station: st, time: (old && old.time) || uaeNow(), source: "scan" },
    ...(old ? {} : { [`leadCount/${seller}/${today}`]: n + 1 }) });
  return { sent: true };
};
// a buyer opened a product by tapping its NFC sticker (no station QR) and sent hi: save them for the seller too
A["prod.contact"] = async (env, b) => {
  const seller = ID(b.ps), pk = KEY(b.pk);
  const pr = seller && pk ? await fb(env, `sellers/${seller}/products/${pk}`) : null; if (!pr) throw new ApiError(404, "noproduct");
  const c = cleanContact(b.contact || {});
  if (!c.name) throw bad("name"); if (!c.phone && !c.email) throw bad("reach");
  if (!b.consent) throw bad("consent");
  const today = uaeNow().slice(0, 10), n = (await fb(env, `leadCount/${seller}/${today}`)) || 0;
  if (n > 400) throw new ApiError(429, "busy");
  const h = hex(await crypto.subtle.digest("SHA-256", enc.encode(seller + "|" + (c.email || c.phone)))).slice(0, 16);
  const lid = "P" + h;                                                // the same person sending again updates the same contact
  const old = await fb(env, `sellers/${seller}/contacts/${lid}`);
  await fbMulti(env, { [`sellers/${seller}/contacts/${lid}`]: { ...c, verified: false, source: "product", product: str(pr.nameEn || pr.nameAr, 80), time: (old && old.time) || uaeNow() },
    ...(old ? {} : { [`leadCount/${seller}/${today}`]: n + 1 }) });
  return { sent: true };
};
// the seller adds a contact by hand, or from a business card photo (AI reads it)
A["s.contactAdd"] = async (env, b, req) => {
  const id = await who(env, req, "s"), c = cleanContact(b.contact || {});
  if (!c.name) throw bad("name"); if (!c.phone && !c.email) throw bad("reach");
  const lid = b.id && /^[A-Za-z0-9_-]{2,30}$/.test(b.id) ? b.id : "M" + hex(crypto.getRandomValues(new Uint8Array(6)));
  const old = await fb(env, `sellers/${id}/contacts/${lid}`);
  await fb(env, `sellers/${id}/contacts/${lid}`, "PUT", { ...c, verified: !!(old && old.verified), station: (old && old.station) || "", time: (old && old.time) || uaeNow(), source: (old && old.source) || (b.source === "card" ? "card" : "hand") });
  return { id: lid };
};
A["s.contactDel"] = async (env, b, req) => {
  const id = await who(env, req, "s"), lid = String(b.id || "");
  if (!/^[A-Za-z0-9_-]{2,30}$/.test(lid)) throw bad("bad");
  await fb(env, `sellers/${id}/contacts/${lid}`, "DELETE");
  return {};
};
A["s.cardScan"] = async (env, b, req) => {                // photo of a business card -> contact fields
  const id = await who(env, req, "s"), S = await fb(env, `sellers/${id}`) || {};
  if (!sellerPro(env, id, S)) throw new ApiError(402, "subscribe");
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(String(b.data || "")) || b.data.length > 320000) throw bad("photo");
  await agentQuota(env, "s_" + id);
  const r = await groqJson(env, "You read business cards. Copy only what is printed on the card, never invent. Return {\"name\":\"\",\"company\":\"\",\"role\":\"\",\"phone\":\"\",\"email\":\"\",\"website\":\"\"} (empty string if not on the card).", "Read this business card.", [b.data]);
  return cleanContact(r || {});
};
// AI: which contacts are the best buyers or investors for this seller, and what to say to each
A["s.contactsAI"] = async (env, b, req) => {
  const id = await who(env, req, "s"), S = await fb(env, `sellers/${id}`) || {};
  if (!sellerPro(env, id, S)) throw new ApiError(402, "subscribe");
  await agentQuota(env, "s_" + id);
  const list0 = contactsOf(S).slice(0, 60); if (!list0.length) return { list: [], time: uaeNow() };
  const lang = b.lang === "ar" ? "Arabic" : "English", f = sellerFacts(id, S);
  const r = await groqJson(env, `You help a small seller at a UAE festival or market see which people who left their details are most likely to buy from them or invest. Write all text in ${lang}. Short and concrete. Never invent facts about people.`,
    `SELLER:\n${JSON.stringify({ name: f.name, about: f.about, place: f.place, products: f.products.map(x => ({ name: x.name, price: x.price })) })}\n\nPEOPLE (verified = they scanned the QR at the stall):\n${JSON.stringify(list0.map(c => ({ id: c.id, company: c.company, role: c.role, interest: c.interest, note: c.note, verified: !!c.verified })))}\n\n` +
    `Return {"list":[{"id":"","fit":0-100,"type":"buyer | investor | partner | distributor","why":"1 sentence","next":"the best next step, 1 sentence"}]} for EVERY person, best first.`);
  const list = (Array.isArray(r.list) ? r.list : []).filter(x => list0.some(c => c.id === x.id)).map(x => ({ id: x.id, fit: Math.max(0, Math.min(100, Math.round(+x.fit || 0))), type: str(x.type, 20), why: str(x.why, 200), next: str(x.next, 200) }));
  const out = { list, time: uaeNow() };
  await fb(env, `sellers/${id}/contactsAI`, "PUT", out);
  return out;
};
// AI: a ready follow-up message for one contact (the seller sends it on WhatsApp or email)
A["s.followup"] = async (env, b, req) => {
  const id = await who(env, req, "s"), S = await fb(env, `sellers/${id}`) || {};
  if (!sellerPro(env, id, S)) throw new ApiError(402, "subscribe");
  const c = (S.contacts || {})[String(b.id || "")]; if (!c) throw bad("bad");
  await agentQuota(env, "s_" + id);
  const f = sellerFacts(id, S), lang = b.lang === "ar" ? "Arabic" : "English";
  const r = await groqJson(env, `Write a short, warm follow-up message from a small seller to a person they met at a festival in the UAE. Write in ${lang}. Max 70 words, no hashtags, no invented numbers. Sign with the seller's name.`,
    `SELLER: ${JSON.stringify({ name: f.name, about: f.about, products: f.products.slice(0, 5).map(x => x.name) })}\nPERSON: ${JSON.stringify({ name: c.name, company: c.company, role: c.role, interest: c.interest, note: c.note })}\nReturn {"text":""}`);
  return { text: str(r && r.text, 700) };
};
const COACH_KEYS = '{"opportunities":[{"title":"","why":"","action":"what to do this week"}],"trends":["what buyers and investors want now for this kind of product in the UAE / GCC"],"pitch30":"a 30-second pitch to say at the stall","pitchInvestor":"a short pitch for an investor: traction, what you need, what they get","openers":["first lines to say when someone stops"],"booth":["tips to attract investors at the stall"],"offer":"a festival offer idea","post":"an Instagram caption for today","followUp":"a message to send investors who saved the stall","answer":"answer to the seller question, or empty","sources":["links you used, if any"]}';
A["s.coach"] = async (env, b, req) => {
  const id = await who(env, req, "s"), S = await fb(env, `sellers/${id}`) || {};
  if (!sellerPro(env, id, S)) throw new ApiError(402, "subscribe");
  await agentQuota(env, "s_" + id);
  const lang = b.lang === "ar" ? "Arabic" : "English", q = str(b.question, 500), pg = sellerPage(id, S, true);
  const invs = (await Promise.all(Object.keys(S.fans || {}).slice(-15).map(c => fb(env, `cards/${c}/investor`)))).filter(Boolean).map(cleanInvestor).map(x => ({ company: x.company, sectors: x.sectors, ticket: x.ticket, goals: x.goals }));
  const sites = (await Promise.all([pg.website, ...(pg.links || [])].filter(Boolean).slice(0, 2).map(readWebsite))).filter(Boolean);
  const user = `MY STALL:\n${JSON.stringify({ ...pg, photo: undefined, gallery: undefined, whatsapp: undefined, products: pg.products.map(x => ({ ...x, photo: undefined })) })}\n\nINVESTORS WHO SAVED MY STALL: ${JSON.stringify(invs)}\n\nMY WEBSITE/LINKS:\n${sites.map(x => x.title + ": " + x.text.slice(0, 1200)).join("\n\n") || "none"}\n\n` +
    `${q ? "MY QUESTION: " + q + "\n\n" : ""}Find the market opportunities available NOW for my kind of product in the UAE and GCC (search the web for current trends if you can) and coach me to get more investors' and buyers' attention at the festival. Return ${COACH_KEYS}`;
  const r = await groqWeb(env, `You are a friendly sales and market coach for a small seller at a festival or market in the UAE (it can be any festival). Write all text in ${lang}, simple and practical. Never invent numbers or sources.`, user);
  const out = { ...r, question: q, time: uaeNow() };
  await fb(env, `sellers/${id}/coach`, "PUT", out);
  return out;
};

// ================= PHOTO UPLOADS =================
// The website shrinks each photo (max 1024 px JPEG, under ~220 KB) and sends it here. It is kept in the database
// and served at  <worker>/img/<seller>/<id>.jpg  so the website AND the station can show it like any link.
const MAX_PHOTOS = 40;
A["s.upload"] = async (env, b, req) => {
  const id = await who(env, req, "s");
  const m = String(b.data || "").match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  if (!m || m[1].length > 300000) throw bad("photo");
  const station = !!b.station, idx = station ? "stationPhotoIndex" : "photoIndex";   // station copies (small, for the ESP32) have their own limit
  const list = await fb(env, `${idx}/${id}`) || {};
  if (Object.keys(list).length >= (station ? 200 : MAX_PHOTOS)) throw bad("tooMany");
  const key = pushKey().replace(/[^A-Za-z0-9_-]/g, "");
  await fbMulti(env, { [`uploads/${id}/${key}`]: m[1], [`${idx}/${id}/${key}`]: uaeNow() });
  return { url: `${new URL(req.url).origin}/img/${id}/${key}.jpg` };
};
// ================= PRODUCT VIDEOS: uploaded straight from the phone, kept in the database in 512 KB pieces =================
// With a Cloudflare R2 bucket bound as MEDIA, videos go there (10 GB free). Without it, they go to Firebase.
const VID_CHUNK = 512 * 1024, vidMax = env => (env.MEDIA ? 60 : 25) * 1024 * 1024, vidPerSeller = env => env.MEDIA ? 60 : 15;
const r2key = (seller, vid, n) => `v/${seller}/${vid}/${n}`;
const VID_TYPES = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/x-motion-jpeg": "mjpeg" };
// "mjpeg" = the STATION COPY of a video: the seller's browser turns each uploaded video into small JPG pictures (320 px, 10 a second)
// that the ESP32 station can play. Station copies don't count toward the seller's video limit.
const isStationType = type => type === "video/x-motion-jpeg";
A["s.vidStart"] = async (env, b, req) => {
  const id = await who(env, req, "s"), size = Math.floor(Number(b.size) || 0), type = String(b.type || "").toLowerCase();
  if (!VID_TYPES[type]) throw bad("videoType");
  const station = isStationType(type);
  if (!(size > 0) || size > (station ? 20 * 1048576 : vidMax(env))) throw bad("videoBig");
  const list = await fb(env, `${station ? "stationVidIndex" : "videoIndex"}/${id}`) || {};
  if (Object.keys(list).length >= (station ? 40 : vidPerSeller(env))) throw bad("tooMany");
  const vid = pushKey().replace(/[^A-Za-z0-9_-]/g, ""), chunks = Math.ceil(size / VID_CHUNK);
  await fbMulti(env, { [`media/${id}/${vid}/meta`]: { size, type, chunks, done: false, t: Date.now(), store: env.MEDIA ? "r2" : "fb" }, [`${station ? "stationVidIndex" : "videoIndex"}/${id}/${vid}`]: uaeNow() });
  return { vid, chunk: VID_CHUNK, chunks };
};
A["s.vidChunk"] = async (env, b, req) => {
  const id = await who(env, req, "s"), vid = KEY(b.vid), n = Math.floor(Number(b.n));
  const meta = vid && await fb(env, `media/${id}/${vid}/meta`);
  if (!meta || meta.done) throw bad("bad");
  if (!(n >= 0 && n < meta.chunks)) throw bad("bad");
  const data = String(b.data || "");
  const want = n < meta.chunks - 1 ? VID_CHUNK : meta.size - VID_CHUNK * (meta.chunks - 1);
  const got = Math.floor(data.length * 3 / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || got !== want) throw bad("bad");
  if (meta.store === "r2") { if (!env.MEDIA) throw new ApiError(500, "setup"); await env.MEDIA.put(r2key(id, vid, n), b64bytes(data), { httpMetadata: { contentType: "application/octet-stream" } }); }
  else await fb(env, `media/${id}/${vid}/c/${n}`, "PUT", data);
  return {};
};
A["s.vidDone"] = async (env, b, req) => {
  const id = await who(env, req, "s"), vid = KEY(b.vid);
  const meta = vid && await fb(env, `media/${id}/${vid}/meta`);
  if (!meta) throw bad("bad");
  const [first, last] = meta.store === "r2" && env.MEDIA ? await Promise.all([env.MEDIA.head(r2key(id, vid, 0)), env.MEDIA.head(r2key(id, vid, meta.chunks - 1))])
    : await Promise.all([fb(env, `media/${id}/${vid}/c/0`), fb(env, `media/${id}/${vid}/c/${meta.chunks - 1}`)]);
  if (!first || !last) throw bad("videoMissing");
  await fb(env, `media/${id}/${vid}/meta/done`, "PUT", true);
  return { url: `${new URL(req.url).origin}/vid/${id}/${vid}.${VID_TYPES[meta.type] || "mp4"}` };
};
async function dropVideo(env, id, vid, alsoCopy = true) {   // removes the pieces (R2 or Firebase) and the record (and its station copy)
  const meta = await fb(env, `media/${id}/${vid}/meta`);
  if (meta && meta.store === "r2" && env.MEDIA) await env.MEDIA.delete(Array.from({ length: meta.chunks }, (_, n) => r2key(id, vid, n)));
  await fbMulti(env, { [`media/${id}/${vid}`]: null, [`videoIndex/${id}/${vid}`]: null, [`stationVidIndex/${id}/${vid}`]: null });
  if (alsoCopy) {
    const copy = vidIdOf(await fb(env, `sellers/${id}/stationVids/${vid}`), id);
    if (copy) { await dropVideo(env, id, copy, false); await fb(env, `sellers/${id}/stationVids/${vid}`, "DELETE"); }
  }
}
// "<worker>/vid/<seller>/<vid>.mp4" -> "<vid>" (only this seller's own uploads)
function vidIdOf(u, seller, exts = "mp4|mov|webm|mjpeg") {
  const m = String(u || "").match(new RegExp(`/vid/([A-Za-z0-9_-]{1,40})/([A-Za-z0-9_-]{1,40})\\.(${exts})$`));
  return m && (!seller || m[1] === seller) ? m[2] : "";
}
// "<worker>/img/<seller>/<key>.jpg" -> "<key>" (only this seller's own uploads)
function imgKeyOf(u, seller) { const m = String(u || "").match(/\/img\/([A-Za-z0-9_-]{1,40})\/([A-Za-z0-9_-]{1,40})\.jpg$/); return m && (!seller || m[1] === seller) ? m[2] : ""; }
// the website made a small STATION COPY of a photo (480 px, ~40 KB instead of ~220 KB): the station downloads it 5x faster
A["s.stationPhoto"] = async (env, b, req) => {
  const id = await who(env, req, "s"), src = imgKeyOf(b.src, id), copy = imgKeyOf(b.url, id);
  if (!src || !copy || !(await fb(env, `stationPhotoIndex/${id}/${copy}`))) throw bad("bad");
  const old = imgKeyOf(await fb(env, `sellers/${id}/stationPhotos/${src}`), id);
  if (old && old !== copy) await fbMulti(env, { [`uploads/${id}/${old}`]: null, [`stationPhotoIndex/${id}/${old}`]: null });
  await fb(env, `sellers/${id}/stationPhotos/${src}`, "PUT", String(b.url));
  return {};
};
// the website made a station copy of one of the seller's videos: remember which video it belongs to
A["s.stationVid"] = async (env, b, req) => {
  const id = await who(env, req, "s"), src = vidIdOf(b.src, id, "mp4|mov|webm"), copy = vidIdOf(b.url, id, "mjpeg");
  if (!src || !copy) throw bad("bad");
  const [srcMeta, copyMeta] = await Promise.all([fb(env, `media/${id}/${src}/meta`), fb(env, `media/${id}/${copy}/meta`)]);
  if (!srcMeta || !copyMeta || !copyMeta.done || !isStationType(copyMeta.type)) throw bad("bad");
  const old = vidIdOf(await fb(env, `sellers/${id}/stationVids/${src}`), id);
  if (old && old !== copy) await dropVideo(env, id, old, false);
  await fb(env, `sellers/${id}/stationVids/${src}`, "PUT", String(b.url));
  return {};
};
A["s.vidDelete"] = async (env, b, req) => {
  const id = await who(env, req, "s"), vid = KEY(b.vid); if (!vid) throw bad("bad");
  await dropVideo(env, id, vid); return {};
};
function b64bytes(b64) { const bin = atob(b64), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
async function videoPiece(env, seller, vid, n, base, meta) {    // one 512 KB piece (R2, or Firebase + Cloudflare's cache)
  if (meta && meta.store === "r2") { const o = env.MEDIA && await env.MEDIA.get(r2key(seller, vid, n)); return o ? new Uint8Array(await o.arrayBuffer()) : null; }
  const cache = typeof caches !== "undefined" ? caches.default : null, key = `${base}/__vidpiece/${seller}/${vid}/${n}`;
  const hit = cache && await cache.match(key); if (hit) return new Uint8Array(await hit.arrayBuffer());
  const b64 = await fb(env, `media/${seller}/${vid}/c/${n}`); if (!b64) return null;
  const bytes = b64bytes(b64);
  if (cache) await cache.put(key, new Response(bytes, { headers: { "Cache-Control": "public, max-age=31536000" } }));
  return bytes;
}
async function serveVideo(env, request, url) {           // phones ask for a part ("Range") at a time: we answer one piece at a time
  const m = url.pathname.match(/^\/vid\/([A-Za-z0-9_-]{1,40})\/([A-Za-z0-9_-]{1,40})\.(mp4|mov|webm|mjpeg)$/); if (!m) return null;
  const meta = await fb(env, `media/${m[1]}/${m[2]}/meta`); if (!meta || !meta.done) return null;
  const size = meta.size, rg = (request.headers.get("Range") || "").match(/bytes=(\d*)-(\d*)/);
  let a = rg && rg[1] !== "" ? Number(rg[1]) : 0, z = rg && rg[2] !== "" ? Number(rg[2]) : size - 1;
  if (rg && rg[1] === "" && rg[2] !== "") { a = Math.max(0, size - Number(rg[2])); z = size - 1; }   // "the last N bytes"
  if (a >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}`, "Access-Control-Allow-Origin": "*" } });
  // one 512 KB piece per answer. Only station copies kept in Cloudflare R2 send 4 pieces at once: pieces kept in Firebase must be
  // decoded from text, and 4 at once could pass the free plan's 10 ms CPU limit per request (the download would then fail).
  const n = Math.floor(a / VID_CHUNK), per = m[3] === "mjpeg" && meta.store === "r2" ? 4 : 1;
  z = Math.min(z, size - 1, (n + per) * VID_CHUNK - 1);
  const pieces = [];
  for (let k = n; k * VID_CHUNK <= z; k++) { const pc = await videoPiece(env, m[1], m[2], k, url.origin, meta); if (!pc) return null; pieces.push(pc); }
  const all = pieces.length === 1 ? pieces[0] : (() => { const out = new Uint8Array(pieces.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of pieces) { out.set(x, o); o += x.length; } return out; })();
  const body = all.subarray(a - n * VID_CHUNK, z - n * VID_CHUNK + 1);
  return new Response(body, { status: 206, headers: { "Content-Type": meta.type, "Content-Length": String(body.length), "Content-Range": `bytes ${a}-${z}/${size}`,
    "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" } });
}
async function photoOf(env, url) {                   // our own uploads are read straight from the database
  const m = String(url || "").match(/\/img\/([A-Za-z0-9_-]{1,40})\/([A-Za-z0-9_-]{1,40})\.jpg$/);
  if (m) { const b64 = await fb(env, `uploads/${m[1]}/${m[2]}`); return b64 ? "data:image/jpeg;base64," + b64 : null; }
  return photoData(url);
}
async function serveImage(env, path) {
  const m = path.match(/^\/img\/([A-Za-z0-9_-]{1,40})\/([A-Za-z0-9_-]{1,40})\.jpg$/); if (!m) return null;
  const b64 = await fb(env, `uploads/${m[1]}/${m[2]}`); if (!b64) return null;
  const bin = atob(b64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable", "Access-Control-Allow-Origin": "*" } });
}

// ================= ONE TAP (wristband on the station, or a phone on the station's NFC sticker / QR) =================
async function recordTap(env, card, seller, st, time) {
  const [since, inv, ret] = await Promise.all([fb(env, `cards/${card}/saved/${seller}`), fb(env, `cards/${card}/investor/name`), fb(env, `sellers/${seller}/returns/${card}`)]);
  const investor = !!inv;
  if (since) {                                              // already saved: count it as a RETURN visit (at most one per 30 minutes)
    let n = (ret && ret.n) || 0;
    const lastT = Date.parse(((ret && ret.last) || since) + "Z"), nowT = Date.parse(time + "Z");
    if (!(nowT - lastT < 30 * 60e3)) { n++; await fb(env, `sellers/${seller}/returns/${card}`, "PUT", { n, last: time }); }
    return { result: 2, since, seller, visit: n + 1, investor };
  }
  await fbMulti(env, {
    [`visits/${pushKey()}`]: { card, seller, station: st, time },
    [`cards/${card}/saved/${seller}`]: time,
    [`sellers/${seller}/fans/${card}`]: time,
    [`sellers/${seller}/taps/${pushKey()}`]: { card, time } });
  return { result: 1, seller, visit: 1, investor };
}
// the seller's public contact: WhatsApp from the profile, email = "contact email" or the account email
function sellerContact(S) {
  const p = cleanProfile(S && S.profile); let w = p.whatsapp.replace(/^00/, "");
  if (/^05\d{8}$/.test(w)) w = "971" + w.slice(1);
  return { whatsapp: w.length >= 8 ? w : "", email: p.contactEmail || (S && S.email) || "" };
}
function sellerPage(seller, S, full) {
  const p = cleanProfile(S.profile), f = sellerFacts(seller, S);
  return { seller, station: S.station || "", name: p.nameEn || p.nameAr || seller, nameAr: p.nameAr, about: p.aboutEn || p.aboutAr, aboutAr: p.aboutAr, place: p.placeEn || p.placeAr, photo: p.photo,
    products: Object.values(S.products || {}).map(cleanProduct).slice(0, full ? 30 : 6).map(x => ({ name: x.nameEn || x.nameAr, desc: x.descEn || x.descAr, price: x.price, size: x.size, photo: x.photo })),
    ...(full ? { story: p.storyEn || p.storyAr, storyAr: p.storyAr, videos: p.videos, gallery: p.gallery, website: p.website, links: p.links, whatsapp: p.whatsapp,
      stats: { saves: f.stall.wristbandSavesTotal, week: f.stall.last7days } } : {}) };
}
// the page a phone opens from the station's QR (or NFC sticker):  <site>/?stall=ST101
A["stall.info"] = async (env, b) => {
  const st = ST(b.station); if (!/^ST\d+$/.test(st)) throw bad("station");
  const seller = ID(await fb(env, `stations/${st}/seller`)); if (!seller) throw new ApiError(404, "nostall");
  const S0 = await fb(env, `sellers/${seller}`) || {}, pg = sellerPage(seller, S0, true); Object.assign(pg, sellerContact(S0));   // story, photos, videos, products: contacts stay for saved investors
  return { station: st, ...pg };
};
// first contact: the investor says hi (this also saves the stall to their account)
A["inv.hi"] = async (env, b, req) => {
  const card = await who(env, req, "v"), st = ST(b.station);
  if (!/^ST\d+$/.test(st)) throw bad("station");
  const seller = ID(await fb(env, `stations/${st}/seller`)); if (!seller) throw new ApiError(404, "nostall");
  const r = await recordTap(env, card, seller, st, uaeNow()), v = uaeNow();
  const p = cleanInvestor(await fb(env, `cards/${card}/investor`));
  const text = str(b.text, 300) || `👋 Hi! I just scanned your stall${p.company ? " — " + p.company : ""}. I'd like to know more.`;
  await fbMulti(env, { [`cards/${card}/allow/${seller}`]: v, [`chatAllow/${seller}/${card}`]: v, [`chats/${seller}__${card}/msgs/${pushKey()}`]: { from: "v", text, time: v } });
  return { ...r, seller };
};
// the full seller page for an investor who saved the stall
A["inv.seller"] = async (env, b, req) => {
  const card = await who(env, req, "v"), seller = ID(b.seller);
  if (!(await fb(env, `cards/${card}/saved/${seller}`))) throw bad("bad");
  const S = await fb(env, `sellers/${seller}`); if (!S) throw bad("bad");
  return { page: sellerPage(seller, S, true), analysis: await fb(env, `cards/${card}/analyses/${seller}`) || null, pro: await hasPro(env, card), demo: card === DEMO_INV, asked: !!(await fb(env, `subRequests/${card}`)) };
};
// ----- subscription: the strong AI analysis is a paid feature. The demo investor (and FREE_AI=1 during judging) get it free.
// To give an investor the subscription: in Firebase set  cards/<their code>/plan = "pro"  and  cards/<code>/planUntil = "2027-12-31"
async function hasPro(env, card) {
  if (env.FREE_AI === "1" || card === DEMO_INV) return true;
  const c = await fb(env, `cards/${card}`) || {};
  return c.plan === "pro" && (!c.planUntil || String(c.planUntil) >= uaeNow().slice(0, 10));
}
A["inv.subscribe"] = async (env, b, req) => {          // the investor asks to subscribe; you contact them to take payment
  const card = await who(env, req, "v"), p = cleanInvestor(await fb(env, `cards/${card}/investor`));
  await fb(env, `subRequests/${card}`, "PUT", { time: uaeNow(), name: p.name, company: p.company, email: p.email || await fb(env, `cards/${card}/email`) || "", phone: p.phone });
  return {};
};
// ----- powerful AI: market opportunity for THIS seller's kind of product, with live web search when available -----
const ANALYZE_KEYS = '{"product":"what they sell, in one line","category":"","marketNow":["what is happening in this market now in the UAE / GCC"],"demand":"high | medium | low, and why","opportunities":[{"title":"","why":"","size":"rough size or \'estimate\'"}],"buyers":["who would buy: hotels, airports, online, export..."],"channels":["where to sell"],"pricing":"how their prices compare and what to change","competition":["similar brands or substitutes"],"risks":["",""],"deal":"the cooperation or investment you recommend, 2 sentences","score":0-100,"sources":["links you used, if any"]}';
async function groqWeb(env, system, user) {           // Groq Compound searches the web for current facts; falls back to the normal models
  for (const model of ["groq/compound", "groq/compound-mini"]) {
    try {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { "Authorization": `Bearer ${env.GROQ_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, temperature: 0.3, max_tokens: 2500, messages: [{ role: "system", content: system + "\nAnswer ONLY with one JSON object, no other text." }, { role: "user", content: user }] }) });
      if (r.status === 401 || r.status === 403) throw new ApiError(502, "ai_key");
      if (!r.ok) { console.log("compound", model, r.status); continue; }
      const txt = ((await r.json())?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "");
      const j = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
      return { ...j, web: true };
    } catch (e) { if (e instanceof ApiError) throw e; }
  }
  return { ...(await groqJson(env, system, user)), web: false };
}
A["inv.analyze"] = async (env, b, req) => {
  const card = await who(env, req, "v"), seller = ID(b.seller), lang = b.lang === "ar" ? "Arabic" : "English";
  if (!(await fb(env, `cards/${card}/saved/${seller}`))) throw bad("bad");
  const S = await fb(env, `sellers/${seller}`); if (!S) throw bad("bad");
  if (!(await hasPro(env, card))) throw new ApiError(402, "subscribe");
  await agentQuota(env, card);
  const pg = sellerPage(seller, S, true), inv = cleanInvestor(await fb(env, `cards/${card}/investor`));
  const sites = (await Promise.all([pg.website, ...(pg.links || [])].filter(Boolean).slice(0, 3).map(readWebsite))).filter(Boolean);
  const pics = (await Promise.all([pg.photo, ...(pg.gallery || []), ...pg.products.map(x => x.photo)].filter(Boolean).slice(0, 3).map(u => photoOf(env, u)))).filter(Boolean);
  let look = "";
  if (pics.length) { const v = await groqJson(env, "Describe these product photos for a market analyst: product type, quality, packaging, branding, price level. Return {\"notes\":\"\"}.", `Seller: ${pg.name}. ${pg.about}`, pics).catch(() => null); look = v && v.notes || ""; }
  const user = `SELLER PAGE:\n${JSON.stringify({ ...pg, photo: undefined, gallery: undefined, products: pg.products.map(x => ({ ...x, photo: undefined })) })}\n\nWHAT THE PHOTOS SHOW: ${look || "no photos"}\n\nSELLER WEBSITES/LINKS:\n${sites.map(x => x.title + ": " + x.text.slice(0, 1500)).join("\n\n") || "none"}\n\nINVESTOR:\n${JSON.stringify(inv)}\n\n` +
    `Find the market opportunities that exist NOW for this kind of product in the UAE and the GCC (search the web for current trends, demand, prices and competitors if you can). Return ${ANALYZE_KEYS}`;
  const r = await groqWeb(env, `You are a senior market analyst helping an investor who met this seller at a festival or market in the UAE (it can be any festival). Write all text in ${lang}. Be concrete. Never invent numbers or sources: say "estimate" when you are not sure.`, user);
  const out = { ...r, photos: pics.length, links: sites.length, time: uaeNow() };
  await fb(env, `cards/${card}/analyses/${seller}`, "PUT", out);
  return out;
};
A["inv.save"] = async (env, b, req) => {            // "Save this stall" from the investor's phone
  const card = await who(env, req, "v"), st = ST(b.station);
  if (!/^ST\d+$/.test(st)) throw bad("station");
  const seller = ID(await fb(env, `stations/${st}/seller`)); if (!seller) throw new ApiError(404, "nostall");
  return await recordTap(env, card, seller, st, uaeNow());
};
// investor accounts: username + password, linked to the Wasla wristband (its ID shows on the station when tapped)
const UKEY = u => String(u || "").trim().toLowerCase().replace(/[.#$\[\]\/\s]/g, "_");
async function linkBand(env, code, band) {               // a wristband joins an account: what it saved before comes along
  if (band.length < 6) throw bad("band");
  const owner = await fb(env, `bandOf/${band}`);
  if ((owner && owner !== code) || (band !== code && await fb(env, `cards/${band}/passHash`))) throw new ApiError(409, "bandtaken");
  const old = (band !== code && await fb(env, `cards/${band}/saved`)) || {}, ups = { [`bandOf/${band}`]: code, [`cards/${code}/bands/${band}`]: uaeNow() };
  for (const [sid, t] of Object.entries(old)) { ups[`cards/${code}/saved/${sid}`] = t; ups[`sellers/${sid}/fans/${code}`] = t; }
  await fbMulti(env, ups);
}
A["inv.register"] = async (env, b) => {
  const user = String(b.username || "").trim(), pass = String(b.password || ""), band = CARD(b.band), uk = UKEY(user);
  if (!/^[\p{L}\p{N}_. -]{3,24}$/u.test(user)) throw bad("username");
  if (pass.length < 8) throw bad("passShort");
  if (await fb(env, `invUsers/${uk}`)) throw new ApiError(409, "usertaken");
  const code = "FA" + hex(crypto.getRandomValues(new Uint8Array(7))).toUpperCase();
  if (band) { const owner = await fb(env, `bandOf/${band}`); if (owner || await fb(env, `cards/${band}/passHash`)) throw new ApiError(409, "bandtaken"); }
  await fbMulti(env, { [`cards/${code}/username`]: user, [`cards/${code}/passHash`]: await makeHash(code + pass), [`cards/${code}/since`]: uaeNow(),
    [`cards/${code}/investor`]: { name: user, since: uaeNow() }, [`invUsers/${uk}`]: code });
  if (band) await linkBand(env, code, band);
  return { token: await makeToken(env, "v", code, 60), code, username: user };
};
A["inv.login"] = async (env, b) => {
  const user = String(b.username || b.email || "").trim(), pass = String(b.password || ""), lk = "ilog_" + UKEY(user).slice(0, 40), l = await getLock(env, lk);
  let code = await fb(env, `invUsers/${UKEY(user)}`);
  if (!code && validEmail(user.toLowerCase())) code = await fb(env, `invEmails/${emailKey(user.toLowerCase())}`);
  const card = code ? await fb(env, `cards/${code}`) : null;
  if (!card || !card.passHash || !(await checkHash(card.passHash, code + pass))) { await failed(env, lk, l); throw new ApiError(403, "login"); }
  if (l) await fb(env, `locks/${lk}`, "DELETE");
  return { token: await makeToken(env, "v", code, 60), code };
};
A["inv.band"] = async (env, b, req) => {            // add a wristband to my account (its ID shows on the station when tapped)
  const code = await who(env, req, "v"); await linkBand(env, code, CARD(b.band)); return {};
};

// ================= STATIONS (ESP32) =================
async function stationApi(env, b, req) {
  // ---- pairing: a new station shows a 6-digit code, its owner (the seller) types it on their seller page ----
  if (b.action === "pairStart" || b.action === "pairCheck") {
    const code = String(b.code || ""), key = String(b.key || "");
    if (!/^\d{6}$/.test(code) || !/^[0-9a-f]{32}$/i.test(key)) throw bad("bad");
    const p = await fb(env, `pairing/${code}`), keyHash = await sha(key.toLowerCase());
    if (b.action === "pairStart") {
      if (b.fixed) { const rc = await regCheck(env, "ST" + code); if (rc === "blocked") throw new ApiError(403, "blocked"); if (rc === "notlisted") throw new ApiError(403, "notlisted"); }
      if (p && p.exp > Date.now() && !safeEq(p.keyHash, keyHash)) throw new ApiError(409, "retry");   // code in use by another device
      await fb(env, `pairing/${code}`, "PUT", { keyHash, exp: Date.now() + PAIR_MIN * 60000, ...(b.fixed ? { fixed: true } : {}) });
      return { waiting: true };
    }
    if (!p || p.exp < Date.now()) throw new ApiError(404, "expired");
    if (!safeEq(p.keyHash, keyHash)) throw new ApiError(403, "auth");
    if (!p.station) return { waiting: true };
    await fb(env, `pairing/${code}`, "DELETE");
    return { station: p.station };
  }
  // ---- every other station request must carry the station's own key ----
  const st = ST(b.station);
  if (!/^ST\d+$/.test(st)) throw new ApiError(401, "unpaired");
  const regx = await fb(env, `registry/${st}`); if (regx && regx.status === "blocked") throw new ApiError(403, "blocked");   // terminated station
  const stored = await fb(env, `stationKeys/${st}`);
  if (!stored || !safeEq(stored, await sha(String(req.headers.get("X-Station-Key") || "").toLowerCase()))) throw new ApiError(401, "unpaired");
  const seller = ID(await fb(env, `stations/${st}/seller`));
  if (b.action === "info") {
    if (!seller) return { seller: "" };
    const S = await fb(env, `sellers/${seller}`) || {}, p = S.profile || {}, SV = S.stationVids && typeof S.stationVids === "object" ? S.stationVids : {};
    const SP = S.stationPhotos && typeof S.stationPhotos === "object" ? S.stationPhotos : {}, small = u => SP[imgKeyOf(u, seller)] || u;   // the small station copy if there is one
    const QS = await fb(env, `prodQs/${seller}`).catch(() => null) || {};
    const faqOf = k => { const c = {}; for (const x of Object.values(QS[k] || {})) { const q = String(x && x.q || "").replace(/[^\x20-\x7E]/g, "").trim(); if (q.length > 3) { const n = q.toLowerCase().replace(/[?.!\s]+$/, ""); c[n] = c[n] || [q.slice(0, 70), 0]; c[n][1]++; } }
      return Object.values(c).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]); };
    return { seller, ...sellerContact(S), qrKey: await qrKeyOf(env, st), qrStep: QR_STEP, leadsToday: (await fb(env, `leadCount/${seller}/${uaeNow().slice(0, 10)}`)) || 0, nameEn: str(p.nameEn, 60), placeEn: str(p.placeEn, 60), aboutEn: str(p.aboutEn, 200), photo: str(small(p.photo), 300),
      visitors: Object.keys(S.fans || {}).length,
      products: Object.entries(S.products || {}).slice(0, 16).map(([k, x]) => ({ key: k, type: x.type === "service" ? "service" : "product", name: str(x.nameEn || x.nameAr, 40) || "Product",
        price: str(x.price, 12), size: str(x.size, 20), desc: str(x.descEn || x.descAr, 160), photo: str(small(x.photo), 300), faq: faqOf(k),
        svid: str(SV[vidIdOf(x.video, seller, "mp4|mov|webm")] || "", 300) })),
      gallery: (Array.isArray(p.gallery) ? p.gallery : []).filter(u => /^https:\/\//.test(String(u || "")) && u !== p.photo).map(u => str(small(u), 300)).slice(0, 12),   // shop photos for the station's SD card
      videos: (Array.isArray(p.videos) ? p.videos : []).map(u => SV[vidIdOf(u, seller, "mp4|mov|webm")]).filter(Boolean).map(u => str(u, 300)).slice(0, 8),   // station copies of the shop videos
      // uploaded videos that have NO station copy yet (the website makes them when the seller opens their page): the station tells the seller
      vidWaiting: [...(Array.isArray(p.videos) ? p.videos : []), ...Object.values(S.products || {}).map(x => x && x.video)].filter(u => { const v = vidIdOf(u, seller, "mp4|mov|webm"); return v && !SV[v]; }).length };
  }
  if (b.action === "ptap") {                                // a product sticker tapped on the station's RFID reader
    if (!seller) return { result: "noseller" };
    const uid = String(b.uid || "").toUpperCase().replace(/[^0-9A-F]/g, "").slice(0, 20);
    if (uid.length < 8) throw bad("bad");
    const lpk = KEY(b.pk);                                   // the sticker carried the product link (written with NFC Tools)
    if (lpk && (await fb(env, `sellers/${seller}/products/${lpk}`))) { const k = `prodTaps/${seller}/${lpk}/${uaeNow().slice(0, 10)}`; await fb(env, k, "PUT", ((await fb(env, k)) || 0) + 1); return { result: "product", pk: lpk }; }
    return await stationProductTap(env, seller, uid);
  }
  if (b.action === "ask") {                                 // the touch screen: AI answer about one of this seller's products
    if (!seller) throw bad("noseller");
    const hist = (Array.isArray(b.hist) ? b.hist : []).slice(-2).flatMap(h => [{ role: "user", content: str(h.q, 200) }, { role: "assistant", content: str(h.a, 500) }]);
    return await productAnswer(env, { ps: seller, pk: KEY(b.pk) || "", q: b.q, history: hist }, true);   // no pk = ask anything
  }
  if (b.action === "pulse") {                               // every 20 s: how many contacts today (the station flashes on a new one)
    if (!seller) return { leads: 0 };
    const f = await fb(env, `stationFocus/${st}`);
    return { leads: (await fb(env, `leadCount/${seller}/${uaeNow().slice(0, 10)}`)) || 0, focus: f && Date.now() - f.t < 45000 ? f.pk : "", focusT: f ? f.t : 0 };
  }
  if (b.action === "tap") {
    const card = CARD(b.card);
    if (card.length < 4) throw bad("bad");
    const time = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(b.time || "") ? b.time : uaeNow();
    if (!seller) return { result: 0, reason: "noseller" };
    const acct = CARD(await fb(env, `bandOf/${card}`) || "") || card;          // the investor account this wristband belongs to
    const r = await recordTap(env, acct, seller, st, time);
    r.registered = !!(await fb(env, `cards/${acct}/passHash`)); r.band = card;
    return r;
  }
  if (b.action === "stats") {                               // people counted by the ultrasonic sensor (sent every few minutes)
    if (!seller) return { ok: 1 };
    const n = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
    const near = n(b.near, 5000), stops = n(b.stops, 5000), dwell = n(b.dwell, 500000);
    const dayKey = /^\d{4}-\d\d-\d\d$/.test(b.day || "") ? b.day : uaeNow().slice(0, 10);
    const path = `sellers/${seller}/stats/${dayKey}`, old = await fb(env, path) || {};
    const hours = { ...(old.hours || {}) };
    for (const [h, v] of Object.entries(b.hours || {})) if (/^\d{1,2}$/.test(h) && +h < 24) hours[h] = (hours[h] || 0) + n(v, 5000);
    await fb(env, path, "PUT", { near: (old.near || 0) + near, stops: (old.stops || 0) + stops, dwell: (old.dwell || 0) + dwell, hours, last: uaeNow() });
    return { ok: 1 };
  }
  throw bad("bad");
}


// ================= STATION LIST + BLOCKING + ADMIN AI AGENT =================
// registry/<STxxxxxx> = { status: "ready" | "sold" | "blocked", added, seller?, buyer?, note?, blockedAt?, blockReason? }
// Once the list has at least one station, ONLY stations on the list can connect (set STATION_LIST = off to stop checking).
const STID = s => { const m = String(s || "").toUpperCase().replace(/[\s-]/g, "").match(/^(?:ST)?(\d{6})$/); return m ? "ST" + m[1] : ""; };
async function listOn(env) {
  if (String(env.STATION_LIST || "on").toLowerCase() === "off") return false;
  try { const r = await fetch(`${env.FIREBASE_DB || DEFAULT_DB}/registry.json?shallow=true&access_token=${await googleToken(env)}`); const j = r.ok ? await r.json() : null; return !!(j && Object.keys(j).length); }
  catch { return false; }
}
async function regCheck(env, st) {                // "ok" | "notlisted" | "blocked"
  const r = await fb(env, `registry/${st}`);
  if (r && r.status === "blocked") return "blocked";
  if (!r && await listOn(env)) return "notlisted";
  return "ok";
}
async function blockStation(env, st, reason, by) {  // terminate: the station stops at once and can't be connected again
  const seller = ID(await fb(env, `stations/${st}/seller`));
  const old = await fb(env, `registry/${st}`) || {};
  await fbMulti(env, { [`registry/${st}`]: { ...old, status: "blocked", blockedAt: new Date().toISOString(), blockReason: str(reason, 120), blockedBy: str(by, 40), added: old.added || new Date().toISOString() },
    [`stationKeys/${st}`]: null, [`stations/${st}`]: null, ...(seller ? { [`sellers/${seller}/station`]: null } : {}) });
  return seller;
}

// ----- the seller reports their station (lost / stolen / broken): the agent checks it and blocks it -----
const REPORT_WHY = { lost: "Lost", stolen: "Stolen", broken: "Broken", other: "Other" };
A["s.blockReport"] = async (env, b, req) => {
  const id = await who(env, req, "s");
  const why = REPORT_WHY[b.why] ? b.why : "other", note = str(b.note, 200);
  const mine = ST(await fb(env, `sellers/${id}/station`) || "");
  const st = STID(b.station) || mine;
  if (!st) throw bad("nostation");
  const l = await getLock(env, "rep_" + id);
  const reg = await fb(env, `registry/${st}`);
  const checks = [];
  const owner = !!mine && mine === st;
  checks.push({ name: "Reporter owns this station", ok: owner });
  const listed = !!reg || !(await listOn(env));
  checks.push({ name: "Station is a real Wasla station (on the list)", ok: listed });
  const already = !!reg && reg.status === "blocked";
  checks.push({ name: "Not already blocked", ok: !already });
  let decision, reply;
  if (!listed) { await failed(env, "rep_" + id, l); throw new ApiError(404, "invalidstation"); }
  if (already) { decision = "already"; reply = "This station is already blocked."; }
  else if (owner) { await blockStation(env, st, `${REPORT_WHY[why]} – reported by its owner${note ? ": " + note : ""}`, "agent"); decision = "blocked"; reply = `${st} is now blocked. It has stopped working and nobody can connect it again.`; }
  else { decision = "review"; reply = "Thanks. This station is not yours, so the Wasla team will check it before blocking."; }
  const rid = pushKey();
  await fb(env, `blockReports/${rid}`, "PUT", { station: st, seller: id, why, note, time: new Date().toISOString(), decision, checks, by: "agent" });
  return { station: st, decision, reply, checks };
};

// ----- admin (you): log in with the ADMIN_CODE secret -----
// Station controller code = ADMIN_CODE (full control). Demo code = ADMIN_DEMO_CODE (default "wasla2026", "off" to close it):
// the demo can do everything (blocking and banning too). Seller emails are hidden in the demo.
const adminDemoCode = env => { const c = String(env.ADMIN_DEMO_CODE || "wasla2026"); return c.toLowerCase() === "off" ? "" : c; };
A["a.login"] = async (env, b) => {
  const l = await getLock(env, "admin"), code = String(b.code || "");
  if (env.ADMIN_CODE && safeEq(code, env.ADMIN_CODE)) return { token: await makeToken(env, "a", "admin", 1) };
  const dc = adminDemoCode(env);
  if (dc && safeEq(code, dc)) return { token: await makeToken(env, "a", "demo", 1), demo: true };
  await failed(env, "admin", l); throw new ApiError(403, "login");
};
async function realAdmin(env, req) { await who(env, req, "a"); }   // the demo can do everything too (turn it off after the hackathon: ADMIN_DEMO_CODE = off)
const maskMail = e => { const [u, d] = String(e || "").split("@"); return d ? (u.slice(0, 1) + "***@" + d) : ""; };
function demoView(d) {                        // the demo never shows real sellers' emails or names
  return { ...d, demo: true, frauds: (d.frauds || []).map(f => ({ ...f, attacker: { name: "Seller (hidden in demo)", email: maskMail(f.attacker && f.attacker.email) }, owner: { name: "Seller (hidden in demo)", email: maskMail(f.owner && f.owner.email) } })),
    stations: (d.stations || []).map(x => ({ ...x, buyer: x.buyer ? "(hidden in demo)" : "", seller: x.seller ? "hidden" : "" })), reports: (d.reports || []).map(r => ({ ...r, seller: "" })) };
}
async function adminData(env) {
  const [R, P, F] = await Promise.all([fb(env, "registry"), fb(env, "blockReports"), fb(env, "fraudAlerts")]);
  const frauds = Object.entries(F || {}).map(([id, x]) => ({ id, ...x })).sort((a, c) => String(c.time).localeCompare(String(a.time))).slice(0, 60);
  const stations = Object.entries(R || {}).map(([id, x]) => ({ id, ...x })).sort((a, c) => a.id.localeCompare(c.id));
  const reports = Object.entries(P || {}).map(([id, x]) => ({ id, ...x })).sort((a, c) => String(c.time).localeCompare(String(a.time))).slice(0, 60);
  const count = k => stations.filter(x => x.status === k).length;
  return { stations, reports, frauds, stats: { total: stations.length, ready: count("ready"), sold: count("sold"), blocked: count("blocked"), pending: reports.filter(r => r.decision === "review").length,
    fraud: frauds.filter(f => f.status === "new").length }, listOn: await listOn(env) };
}
A["a.overview"] = async (env, b, req) => { const me = await who(env, req, "a"); const d = await adminData(env); return me === "demo" ? demoView(d) : d; };
async function newStations(env, count, note) {       // random, unique station numbers (ST + 6 digits), added to the list
  const made = [];
  for (let tries = 0; made.length < Math.max(1, Math.min(20, count || 1)) && tries < 200; tries++) {
    const r = crypto.getRandomValues(new Uint32Array(1))[0], st = "ST" + (100000 + (r % 900000));
    if (made.includes(st) || await fb(env, `registry/${st}`)) continue;
    await fb(env, `registry/${st}`, "PUT", { status: "ready", added: new Date().toISOString(), made: "random", ...(note ? { note: str(note, 120) } : {}) });
    made.push(st);
  }
  return made;
}
async function applyAdmin(env, op, ids, extra = {}) {   // the only changes the admin page or the agent can make
  const done = [];
  for (const st of [...new Set(ids.map(STID).filter(Boolean))].slice(0, 200)) {
    const old = await fb(env, `registry/${st}`);
    if (op === "add") { if (!old) { await fb(env, `registry/${st}`, "PUT", { status: "ready", added: new Date().toISOString(), ...(extra.note ? { note: str(extra.note, 120) } : {}) }); done.push(`➕ ${st}`); } }
    else if (op === "block") { if (!old || old.status !== "blocked") { await blockStation(env, st, extra.reason || "Blocked by admin", "admin"); done.push(`⛔ ${st}`); } }
    else if (op === "unblock") { if (old && old.status === "blocked") { await fb(env, `registry/${st}`, "PUT", { ...old, status: old.buyer ? "sold" : "ready", blockedAt: null, blockReason: null, blockedBy: null }); done.push(`✅ ${st}`); } }
    else if (op === "sold") { if (old && old.status !== "blocked") { await fb(env, `registry/${st}`, "PUT", { ...old, status: "sold", soldAt: new Date().toISOString(), ...(extra.buyer ? { buyer: str(extra.buyer, 60) } : {}) }); done.push(`💰 ${st}`); } }
    else if (op === "remove") { if (old) { await fb(env, `registry/${st}`, "DELETE"); done.push(`🗑️ ${st}`); } }
  }
  return done;
}
A["a.stations"] = async (env, b, req) => {
  const me = await who(env, req, "a");
  const op = String(b.op || ""); if (!["add", "new", "block", "unblock", "sold", "remove"].includes(op)) throw bad("bad");
     // demo: add station numbers (and print labels) only
  if (op === "new") { const created = await newStations(env, Number(b.count) || 1, b.note); const d = await adminData(env); return { done: created.map(x => "➕ " + x), created, ...(me === "demo" ? demoView(d) : d) }; }
  const ids = (Array.isArray(b.ids) ? b.ids : String(b.ids || "").split(/[\s,;]+/));
  const done = await applyAdmin(env, op, ids, { reason: b.reason, buyer: b.buyer, note: b.note }), d = await adminData(env);
  return { done, ...(me === "demo" ? demoView(d) : d) };
};
A["a.report"] = async (env, b, req) => {           // a report the agent sent to you: block it or reject it
  await realAdmin(env, req);
  const rid = KEY(b.id), r = await fb(env, `blockReports/${rid}`); if (!r) throw bad("bad");
  if (b.decision === "block") { await blockStation(env, r.station, `${REPORT_WHY[r.why] || "Reported"} – checked by admin`, "admin"); await fb(env, `blockReports/${rid}/decision`, "PUT", "blocked"); }
  else await fb(env, `blockReports/${rid}/decision`, "PUT", "rejected");
  return adminData(env);
};
A["a.fraud"] = async (env, b, req) => {             // a fraud alert: mark it checked, or ban the account that tried it
  await realAdmin(env, req);
  const fid = KEY(b.id), f = await fb(env, `fraudAlerts/${fid}`); if (!f) throw bad("bad");
  if (b.decision === "ban" && f.attacker && f.attacker.id) { await fbMulti(env, { [`banned/${ID(f.attacker.id)}`]: { time: new Date().toISOString(), why: "Tried to take station " + f.station }, [`fraudAlerts/${fid}/status`]: "banned" }); }
  else await fb(env, `fraudAlerts/${fid}/status`, "PUT", "checked");
  return (await who(env, req, "a")) === "demo" ? demoView(await adminData(env)) : adminData(env);
};
const ADMIN_AGENT = `You are the AI helper on the Wasla station controller page. Wasla sells small sales-assistant stations (IDs like ST482913) to sellers at UAE festivals.
What this page does: it makes new station numbers with a QR code, shows every AVAILABLE station with its QR code on this same page (section "Available stations"), has a "Sold" button next to each QR code, a "Print" button for each label, and shows FRAUD ALERTS (someone typed another seller's station ID).
Answer ONLY with JSON: {"reply":"short, clear answer (1-3 sentences)","actions":[...]}
Actions:
 {"op":"new","count":1}  = make NEW random station numbers with QR codes (use this whenever the admin asks for a label, a QR code, a new station or a new number; count = how many, max 20)
 {"op":"sold","ids":["ST123456"]}  = mark stations as sold (only IDs in the data)
 {"op":"fraud","id":"<fraud alert id>","decision":"ban|checked"}  (only when the admin asks)
Rules: never invent places, people, offices, mail or delivery. Labels are never stored anywhere physical: they appear on this page under "Available stations" and the admin prints them with the Print button.
When you make new numbers, say: "Done: your new QR code is under Available stations below." If something is unclear, ask one short question.`;
A["a.agent"] = async (env, b, req) => {
  const demo = (await who(env, req, "a")) === "demo";
  const msg = str(b.msg, 600); if (!msg) throw bad("bad");
  const d0 = await adminData(env), d = demo ? demoView(d0) : d0;
  const hist = (Array.isArray(b.history) ? b.history : []).slice(-6).map(m => `${m && m.role === "bot" ? "Agent" : "Admin"}: ${str(m && m.text, 300)}`).join("\n");
  const data = { stats: d.stats, stations: d.stations.slice(0, 150).map(x => ({ id: x.id, status: x.status, buyer: x.buyer || "", reason: x.blockReason || "" })),
    reports: d.reports.slice(0, 30).map(r => ({ id: r.id, station: r.station, why: r.why, note: r.note || "", decision: r.decision, ownerReport: !!(r.checks || []).find(c => c.name.startsWith("Reporter owns") && c.ok), time: r.time })),
    frauds: d.frauds.slice(0, 30).map(f => ({ id: f.id, station: f.station, time: f.time, status: f.status, tries: f.tries, attacker: f.attacker && (f.attacker.name || f.attacker.email), owner: f.owner && (f.owner.name || f.owner.email) })) };
  const out = await groqJson(env, ADMIN_AGENT, `DATA:\n${JSON.stringify(data)}\n\n${hist ? "EARLIER:\n" + hist + "\n\n" : ""}ADMIN: ${msg}`);
  const done = [], created = [];
  for (const a of (Array.isArray(out.actions) ? out.actions : [])) if (a && a.op === "new") { const c = await newStations(env, Number(a.count) || 1); created.push(...c); done.push(...c.map(x => "➕ " + x)); }
  for (const a of (Array.isArray(out.actions) ? out.actions : []).slice(0, 20)) {
    if (!a || typeof a !== "object") continue;
    if (a.op === "report") { const rid = KEY(a.id), r = rid && await fb(env, `blockReports/${rid}`); if (!r || r.decision !== "review") continue;
      if (a.decision === "block") { await blockStation(env, r.station, `${REPORT_WHY[r.why] || "Reported"} – checked by the agent`, "agent"); await fb(env, `blockReports/${rid}/decision`, "PUT", "blocked"); done.push(`⛔ ${r.station}`); }
      else if (a.decision === "reject") { await fb(env, `blockReports/${rid}/decision`, "PUT", "rejected"); done.push(`✖️ report ${r.station}`); } }
    else if (a.op === "fraud") { const fid = KEY(a.id), f = fid && await fb(env, `fraudAlerts/${fid}`); if (!f) continue;
      if (a.decision === "ban" && f.attacker && f.attacker.id) { await fbMulti(env, { [`banned/${ID(f.attacker.id)}`]: { time: new Date().toISOString(), why: "Tried to take station " + f.station }, [`fraudAlerts/${fid}/status`]: "banned" }); done.push(`🚫 ${f.attacker.email || f.attacker.id}`); }
      else { await fb(env, `fraudAlerts/${fid}/status`, "PUT", "checked"); done.push(`✔️ fraud alert ${f.station}`); } }
    else if (["add", "block", "unblock", "sold"].includes(a.op) && Array.isArray(a.ids)) done.push(...await applyAdmin(env, a.op, a.ids, { reason: a.reason, buyer: a.buyer }));
  }
  return { reply: str(out.reply, 1200) || (done.length ? "Done." : "I didn't understand. Try: “give me a label for a new station”."), done, created, ...(demo ? demoView(await adminData(env)) : await adminData(env)) };
};

// ================= ROUTER =================
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGIN || "").split(",").map(s => s.trim()).filter(Boolean);
    const okOrigin = !origin || allowed.length === 0 || allowed.includes(origin) || /^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(origin);
    const cors = { "Access-Control-Allow-Origin": origin && okOrigin ? origin : (allowed[0] || "*"),
      "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Station-Key", "Vary": "Origin" };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method === "GET" && url.pathname.startsWith("/img/")) return (await serveImage(env, url.pathname)) || new Response("not found", { status: 404 });
    if ((request.method === "GET" || request.method === "HEAD") && url.pathname.startsWith("/vid/")) return (await serveVideo(env, request, url)) || new Response("not found", { status: 404 });
    if (request.method !== "POST") return new Response("Wasla secure server is running ✓", { headers: cors });
    try {
      if (!okOrigin) throw new ApiError(403, "origin");
      const raw = await request.text();
      if (raw.length > ((raw.startsWith('{"action":"ai.hear"') || raw.startsWith('{"action":"v.hear"')) ? 3000000 : raw.startsWith('{"action":"inv.') ? 120000 : raw.startsWith('{"action":"s.vidChunk"') ? 760000 : raw.startsWith('{"action":"s.upload"') || raw.startsWith('{"action":"s.cardScan"') ? 340000 : 20000)) throw bad("bad");   // voice clips and agent steps may be bigger
      let b; try { b = JSON.parse(raw || "{}"); } catch { throw bad("bad"); }
      let out;
      if (url.pathname === "/station") out = await stationApi(env, b, request);
      else {
        const fn = Object.hasOwn(A, b.action) ? A[b.action] : null;
        if (!fn) throw bad("bad");
        out = await fn(env, b, request);
      }
      return json({ ok: true, ...out }, 200, cors);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 500;
      if (!(e instanceof ApiError)) console.log("error", e && e.stack);
      return json({ ok: false, error: e instanceof ApiError ? e.code : "server", ...(e instanceof ApiError ? {} : { detail: String((e && e.name) || "Error") + ": " + String((e && e.message) || "").slice(0, 140) }) }, status, cors);
    }
  },
};
function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, "Content-Type": "application/json" } });
}
