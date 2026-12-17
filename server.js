const express = require("express");
const helmet = require("helmet");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "database.json");
const IS_PROD = process.env.NODE_ENV === "production";
const COOKIE_NAME = "ezzy_session";
const SESSION_DAYS = 7;

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  console.error("ERROR: Atur SESSION_SECRET minimal 32 karakter sebelum menjalankan server.");
  process.exit(1);
}
const SESSION_SECRET = process.env.SESSION_SECRET;

fs.mkdirSync(DATA_DIR, { recursive: true });
function loadDB() {
  if (!fs.existsSync(DB_FILE)) return { users: [], sessions: [], transactions: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    return { users: parsed.users || [], sessions: parsed.sessions || [], transactions: parsed.transactions || [] };
  } catch {
    console.error("Database tidak dapat dibaca. Server dihentikan untuk mencegah kerusakan data.");
    process.exit(1);
  }
}
let db = loadDB();
let writeQueue = Promise.resolve();
function saveDB() {
  const snapshot = JSON.stringify(db, null, 2);
  writeQueue = writeQueue.then(async () => {
    const temp = DB_FILE + ".tmp";
    await fs.promises.writeFile(temp, snapshot, { mode: 0o600 });
    await fs.promises.rename(temp, DB_FILE);
  });
  return writeQueue;
}
function id() { return crypto.randomUUID(); }
function hashToken(token) { return crypto.createHash("sha256").update(token).digest("hex"); }
function sign(value) {
  return crypto.createHmac("sha256", SESSION_SECRET).update(value).digest("hex");
}
function safeEqual(a, b) {
  const aa = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function cookieOptions() {
  return { httpOnly: true, secure: IS_PROD, sameSite: "strict", path: "/", maxAge: SESSION_DAYS * 86400000 };
}
function setSession(res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = Date.now() + SESSION_DAYS * 86400000;
  db.sessions = db.sessions.filter(s => s.userId !== userId && s.expiresAt > Date.now());
  db.sessions.push({ tokenHash: hashToken(token), userId, expiresAt });
  res.cookie(COOKIE_NAME, token + "." + sign(token), cookieOptions());
}
function clearSession(req, res) {
  const raw = req.cookies?.[COOKIE_NAME];
  if (raw) {
    const token = raw.split(".")[0];
    db.sessions = db.sessions.filter(s => s.tokenHash !== hashToken(token));
  }
  res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: IS_PROD, sameSite: "strict", path: "/" });
}
function auth(req, res, next) {
  const raw = req.cookies?.[COOKIE_NAME] || "";
  const parts = raw.split(".");
  if (parts.length !== 2) return res.status(401).json({ error: "Silakan login kembali." });
  const [token, signature] = parts;
  if (!safeEqual(signature, sign(token))) return res.status(401).json({ error: "Sesi tidak valid." });
  const session = db.sessions.find(s => s.tokenHash === hashToken(token) && s.expiresAt > Date.now());
  if (!session) return res.status(401).json({ error: "Sesi berakhir. Silakan login kembali." });
  const user = db.users.find(u => u.id === session.userId);
  if (!user) return res.status(401).json({ error: "Akun tidak ditemukan." });
  req.user = user;
  next();
}
function parseRupiahAmount(value) {
  // API utama menerima integer rupiah. String "50.000" juga dibaca sebagai 50000.
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : NaN;
  if (typeof value !== "string") return NaN;
  const raw = value.trim();
  if (!raw || !/^(?:\\d+|\\d{1,3}(?:\\.\\d{3})+)$/.test(raw)) return NaN;
  const digits = raw.replace(/\\./g, "");
  const amount = Number(digits);
  return Number.isSafeInteger(amount) ? amount : NaN;
}
function validAmount(value) {
  const amount = parseRupiahAmount(value);
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 1000000000;
}
function publicUser(user) {
  return { username: user.username, balance: user.balance, target: user.target, totalIn: user.totalIn, totalOut: user.totalOut };
}
function passwordHash(password, salt) {
  return new Promise((resolve, reject) => crypto.scrypt(password, salt, 64, (err, key) => err ? reject(err) : resolve(key.toString("hex"))));
}

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: false, limit: "20kb" }));
app.use((req, res, next) => {
  // Endpoint API hanya menerima request same-origin pada browser.
  const origin = req.get("origin");
  if (origin) {
    try {
      const expected = `${req.protocol}://${req.get("host")}`;
      if (new URL(origin).host !== req.get("host")) return res.status(403).json({ error: "Origin tidak diizinkan." });
    } catch { return res.status(403).json({ error: "Origin tidak valid." }); }
  }
  next();
});
app.use((req, res, next) => {
  const cookies = req.headers.cookie || "";
  req.cookies = Object.fromEntries(cookies.split(";").map(x => x.trim()).filter(Boolean).map(x => {
    const i = x.indexOf("="); return [decodeURIComponent(x.slice(0, i)), decodeURIComponent(x.slice(i + 1))];
  }));
  next();
});
const attempts = new Map();
function loginLimit(req, res, next) {
  const key = req.ip;
  const now = Date.now();
  const item = attempts.get(key) || { count: 0, start: now };
  if (now - item.start > 15 * 60 * 1000) { item.count = 0; item.start = now; }
  item.count++;
  attempts.set(key, item);
  if (item.count > 30) return res.status(429).json({ error: "Terlalu banyak percobaan. Coba lagi nanti." });
  next();
}

app.post("/api/register", loginLimit, async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) return res.status(400).json({ error: "Nama pengguna 3–24 karakter; gunakan huruf, angka, atau underscore." });
    if (password.length < 10 || password.length > 128) return res.status(400).json({ error: "Password harus 10–128 karakter." });
    if (db.users.some(u => u.username.toLowerCase() === username.toLowerCase())) return res.status(409).json({ error: "Nama pengguna sudah digunakan." });
    const salt = crypto.randomBytes(16).toString("hex");
    const user = { id: id(), username, salt, passwordHash: await passwordHash(password, salt), balance: 0, target: 1000000, totalIn: 0, totalOut: 0, createdAt: new Date().toISOString() };
    db.users.push(user);
    setSession(res, user.id);
    await saveDB();
    res.status(201).json({ user: publicUser(user) });
  } catch (e) { console.error(e); res.status(500).json({ error: "Terjadi kesalahan server." }); }
});
app.post("/api/login", loginLimit, async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    const user = db.users.find(u => u.username.toLowerCase() === username.toLowerCase());
    const candidate = user ? await passwordHash(password, user.salt) : await passwordHash(password || "invalid-password", "00000000000000000000000000000000");
    if (!user || !safeEqual(candidate, user.passwordHash)) return res.status(401).json({ error: "Nama pengguna atau password salah." });
    setSession(res, user.id);
    await saveDB();
    res.json({ user: publicUser(user) });
  } catch (e) { console.error(e); res.status(500).json({ error: "Terjadi kesalahan server." }); }
});
app.post("/api/logout", (req, res) => { clearSession(req, res); saveDB().then(() => res.json({ ok: true })).catch(() => res.status(500).json({ error: "Gagal keluar." })); });
app.get("/api/me", auth, (req, res) => res.json({ user: publicUser(req.user), transactions: db.transactions.filter(t => t.userId === req.user.id).sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0,50) }));
app.post("/api/target", auth, async (req, res) => {
  const amount = parseRupiahAmount(req.body.amount);
  if (!validAmount(amount)) return res.status(400).json({ error: "Target harus berupa angka rupiah positif." });
  req.user.target = amount; await saveDB(); res.json({ user: publicUser(req.user) });
});
app.post("/api/transactions", auth, async (req, res) => {
  const amount = parseRupiahAmount(req.body.amount);
  const type = req.body.type;
  if (!validAmount(amount)) return res.status(400).json({ error: "Nominal harus berupa angka rupiah positif." });
  if (!["deposit", "withdraw"].includes(type)) return res.status(400).json({ error: "Jenis transaksi tidak valid." });
  if (type === "withdraw" && amount > req.user.balance) return res.status(400).json({ error: "Saldo virtual tidak mencukupi." });
  if (type === "deposit") { req.user.balance += amount; req.user.totalIn += amount; }
  else { req.user.balance -= amount; req.user.totalOut += amount; }
  const transaction = { id: id(), userId: req.user.id, type, amount, createdAt: new Date().toISOString(), note: "Catatan saldo virtual (bukan pembayaran)" };
  db.transactions.push(transaction);
  await saveDB();
  res.status(201).json({ user: publicUser(req.user), transaction });
});
app.use(express.static(path.join(__dirname, "public"), {
  etag: false,
  lastModified: false,
  setHeaders(res, filePath) {
    if (path.basename(filePath) === "index.html") {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
    }
  }
}));
app.get("*", (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.sendFile(path.join(__dirname, "public", "index.html"));
});
app.listen(PORT, HOST, () => console.log(`EZYY SAVING berjalan di http://${HOST}:${PORT}`));
