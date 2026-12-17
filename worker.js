/**
 * EZYY SAVING — Cloudflare Worker backend
 * Saldo yang dicatat aplikasi ini tetap SALDO VIRTUAL, bukan rekening atau uang tersimpan.
 * Requires Cloudflare D1 binding: DB and static assets binding: ASSETS.
 */
const COOKIE_NAME = "ezzy_session";
const SESSION_SECONDS = 60 * 60 * 24 * 7;
const PBKDF2_ITERATIONS = 310000;
const MAX_AMOUNT = 1_000_000_000;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}
function error(message, status = 400) { return json({ error: message }, status); }
function randomHex(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return [...data].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hmac(value, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function passwordHash(password, saltHex) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: hexToBytes(saltHex), iterations: PBKDF2_ITERATIONS, hash: "SHA-256" }, material, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function parseAmount(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : NaN;
  if (typeof value !== "string") return NaN;
  const raw = value.trim();
  if (!raw || !/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(raw)) return NaN;
  const amount = Number(raw.replace(/\./g, ""));
  return Number.isSafeInteger(amount) ? amount : NaN;
}
function validAmount(value) {
  const amount = parseAmount(value);
  return Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_AMOUNT;
}
function publicUser(user) {
  return { username: user.username, balance: Number(user.balance), target: Number(user.target), totalIn: Number(user.total_in), totalOut: Number(user.total_out) };
}
function cookie(token, signature, maxAge = SESSION_SECONDS) {
  return `${COOKIE_NAME}=${token}.${signature}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}
function readCookie(request) {
  const all = request.headers.get("Cookie") || "";
  const pair = all.split(";").map((v) => v.trim()).find((v) => v.startsWith(`${COOKIE_NAME}=`));
  return pair ? pair.slice(COOKIE_NAME.length + 1) : "";
}
async function createSession(env, userId) {
  const token = randomHex(32);
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  await env.DB.prepare("DELETE FROM sessions WHERE user_id = ? OR expires_at <= ?").bind(userId, Math.floor(Date.now() / 1000)).run();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256(token), userId, expires).run();
  return cookie(token, await hmac(token, env.SESSION_SECRET));
}
async function getUser(request, env) {
  const raw = readCookie(request);
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [token, signature] = parts;
  if (!constantTimeEqual(signature, await hmac(token, env.SESSION_SECRET))) return null;
  const now = Math.floor(Date.now() / 1000);
  return await env.DB.prepare(`SELECT u.id, u.username, u.balance, u.target, u.total_in, u.total_out
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).bind(await sha256(token), now).first();
}
async function readBody(request) {
  try { return await request.json(); } catch { return null; }
}
async function api(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (!env.DB || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return error("Konfigurasi server belum lengkap. Hubungi administrator.", 500);

  // Tolak origin asing untuk mencegah request browser lintas situs.
  const origin = request.headers.get("Origin");
  if (origin && new URL(origin).origin !== url.origin) return error("Origin tidak diizinkan.", 403);

  if (path === "/api/health" && method === "GET") return json({ ok: true, service: "EZYY SAVING API" });

  if (path === "/api/register" && method === "POST") {
    const body = await readBody(request);
    if (!body) return error("Data pendaftaran tidak valid.");
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) return error("Nama pengguna 3–24 karakter; gunakan huruf, angka, atau underscore.");
    if (password.length < 10 || password.length > 128) return error("Password harus 10–128 karakter.");
    const existing = await env.DB.prepare("SELECT id FROM users WHERE username_key = ?").bind(username.toLowerCase()).first();
    if (existing) return error("Nama pengguna sudah digunakan.", 409);
    const userId = crypto.randomUUID();
    const salt = randomHex(16);
    const digest = await passwordHash(password, salt);
    try {
      await env.DB.prepare(`INSERT INTO users (id, username, username_key, password_salt, password_hash, balance, target, total_in, total_out, created_at)
        VALUES (?, ?, ?, ?, ?, 0, 1000000, 0, 0, ?)`).bind(userId, username, username.toLowerCase(), salt, digest, new Date().toISOString()).run();
    } catch (e) {
      if (String(e).includes("UNIQUE")) return error("Nama pengguna sudah digunakan.", 409);
      throw e;
    }
    const user = await env.DB.prepare("SELECT id, username, balance, target, total_in, total_out FROM users WHERE id = ?").bind(userId).first();
    return json({ user: publicUser(user) }, 201, { "set-cookie": await createSession(env, userId) });
  }

  if (path === "/api/login" && method === "POST") {
    const body = await readBody(request);
    if (!body) return error("Data login tidak valid.");
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    if (!username || !password || password.length > 128) return error("Nama pengguna atau password salah.", 401);
    const user = await env.DB.prepare("SELECT id, username, password_salt, password_hash, balance, target, total_in, total_out FROM users WHERE username_key = ?").bind(username.toLowerCase()).first();
    // Tetap lakukan hash ketika akun tidak ditemukan agar respons lebih seragam.
    const candidate = await passwordHash(password || "invalid", user?.password_salt || "00000000000000000000000000000000");
    if (!user || !constantTimeEqual(candidate, user.password_hash)) return error("Nama pengguna atau password salah.", 401);
    return json({ user: publicUser(user) }, 200, { "set-cookie": await createSession(env, user.id) });
  }

  if (path === "/api/logout" && method === "POST") {
    const raw = readCookie(request);
    if (raw) {
      const token = raw.split(".")[0];
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    }
    return json({ ok: true }, 200, { "set-cookie": cookie("", "", 0) });
  }

  const user = await getUser(request, env);
  if (!user) return error("Silakan login kembali.", 401);

  if (path === "/api/me" && method === "GET") {
    const result = await env.DB.prepare(`SELECT id, type, amount, created_at AS createdAt, note FROM transactions
      WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`).bind(user.id).all();
    return json({ user: publicUser(user), transactions: (result.results || []).map((t) => ({ id: t.id, type: t.type, amount: Number(t.amount), createdAt: t.createdAt, note: t.note })) });
  }

  if (path === "/api/target" && method === "POST") {
    const body = await readBody(request);
    const amount = parseAmount(body?.amount);
    if (!validAmount(amount)) return error("Target harus berupa angka rupiah positif.");
    await env.DB.prepare("UPDATE users SET target = ? WHERE id = ?").bind(amount, user.id).run();
    const updated = await env.DB.prepare("SELECT id, username, balance, target, total_in, total_out FROM users WHERE id = ?").bind(user.id).first();
    return json({ user: publicUser(updated) });
  }

  if (path === "/api/transactions" && method === "POST") {
    const body = await readBody(request);
    const amount = parseAmount(body?.amount);
    const type = body?.type;
    if (!validAmount(amount)) return error("Nominal harus berupa angka rupiah positif.");
    if (!["deposit", "withdraw"].includes(type)) return error("Jenis transaksi tidak valid.");
    const current = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
    if (type === "withdraw" && amount > Number(current.balance)) return error("Saldo virtual tidak mencukupi.");
    const delta = type === "deposit" ? amount : -amount;
    const now = new Date().toISOString();
    const txId = crypto.randomUUID();
    // Conditional UPDATE mencegah saldo menjadi negatif pada permintaan bersamaan.
    const update = type === "deposit"
      ? await env.DB.prepare("UPDATE users SET balance = balance + ?, total_in = total_in + ? WHERE id = ?").bind(amount, amount, user.id).run()
      : await env.DB.prepare("UPDATE users SET balance = balance - ?, total_out = total_out + ? WHERE id = ? AND balance >= ?").bind(amount, amount, user.id, amount).run();
    if (!update.success || update.meta?.changes !== 1) return error("Saldo virtual tidak mencukupi atau transaksi gagal. Muat ulang halaman.", 409);
    await env.DB.prepare("INSERT INTO transactions (id, user_id, type, amount, created_at, note) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(txId, user.id, type, amount, now, "Catatan saldo virtual (bukan pembayaran)").run();
    const updated = await env.DB.prepare("SELECT id, username, balance, target, total_in, total_out FROM users WHERE id = ?").bind(user.id).first();
    return json({ user: publicUser(updated), transaction: { id: txId, type, amount, createdAt: now, note: "Catatan saldo virtual (bukan pembayaran)" } }, 201);
  }
  return error("Endpoint tidak ditemukan.", 404);
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname.startsWith("/api/")) return await api(request, env);
      if (env.ASSETS) return await env.ASSETS.fetch(request);
      return new Response("EZYY SAVING: static asset binding belum dikonfigurasi.", { status: 500 });
    } catch (err) {
      console.error("EZYY SAVING worker error:", err);
      return error("Terjadi kesalahan server. Coba lagi nanti.", 500);
    }
  },
};
