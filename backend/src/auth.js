// Login and permissions. No extra packages: Node's crypto does the work.
//   - passwords are stored as salted scrypt hashes, never as plain text
//   - a login gives a signed cookie (HttpOnly, so page scripts can't read it)
//   - tenants can only see their own room, the landlord sees everything
const crypto = require('crypto');
const config = require('./config');

// ---- passwords ----
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [kind, saltHex, hashHex] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// Used when the username doesn't exist, so a wrong username takes as long as a wrong password
const DUMMY_HASH = hashPassword('not-a-real-password');

// ---- signed tokens ----
const b64 = (buf) => Buffer.from(buf).toString('base64url');

function signToken(payload, secret = config.SESSION_SECRET, hours = config.SESSION_HOURS) {
  const body = b64(JSON.stringify({ ...payload, exp: Date.now() + hours * 3600 * 1000 }));
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token, secret = config.SESSION_SECRET) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    return payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

// ---- cookies ----
function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
const COOKIE = 'session';
const setSessionCookie = (res, token) =>
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${config.SESSION_HOURS * 3600}`);
const clearSessionCookie = (res) =>
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);

// ---- slow down password guessing: 5 tries per minute for each IP + username ----
const attempts = new Map();
function tooManyAttempts(key) {
  const now = Date.now();
  const recent = (attempts.get(key) || []).filter((t) => now - t < 60 * 1000);
  attempts.set(key, recent);
  return recent.length >= 5;
}
const recordFailure = (key) => attempts.set(key, [...(attempts.get(key) || []), Date.now()]);
const clearFailures = (key) => attempts.delete(key);

module.exports = {
  hashPassword, verifyPassword, DUMMY_HASH, signToken, verifyToken,
  readCookie, COOKIE, setSessionCookie, clearSessionCookie,
  tooManyAttempts, recordFailure, clearFailures,
};
