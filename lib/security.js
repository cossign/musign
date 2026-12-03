const crypto = require('crypto');

const COOKIE_NAME = 'musign_session';
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 90; // 90일 (iOS Safari PWA 장기 유지)
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 1000 * 60 * 60 * 24; // 인메모리 24시간 잠금 (서버 재시작 전까지 유지)
const IP_WINDOW_MS = 1000 * 60 * 15; // 15분 윈도우
const IP_MAX_ATTEMPTS = 15; // 동일 IP 15분당 최대 로그인 시도 15회

const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const DUMMY_SALT = '00112233445566778899aabbccddeeff';

// 서버리스 인스턴스 내 인메모리 상태 (방식 B)
const accountLockMap = new Map(); // uid -> { count, lockedUntil }
const ipRateMap = new Map(); // ip -> { count, resetAt }

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return String(req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown');
}

// 한국(KR) IP 전용 접근 제어 (로컬 개발 환경만 예외 허용)
function isAllowedCountry(req) {
  if (process.env.ALLOW_NON_KR === 'true') return true;

  const isVercel = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
  const country = String(req.headers['x-vercel-ip-country'] || '').toUpperCase();

  if (!isVercel && !country) {
    return true; // 로컬 개발 환경
  }
  return country === 'KR';
}

// CSRF 차단: 외부 사이트에서 넘어온 교차 출처 요청 거부
function isValidSameOrigin(req) {
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false;
  }

  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost !== String(host).toLowerCase()) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

// Vercel 환경변수 AUTH_USERS_JSON 파싱
// 형식: { "ms_7k9a2b": { "hash": "<salt>:<key>", "ver": 1, "label": "본인" } }
function getUsersMap() {
  const raw = process.env.AUTH_USERS_JSON;
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function getAuthSecret() {
  const secret = process.env.AUTH_SECRET || '';
  return secret.length >= 32 ? secret : '';
}

function hashPassword(password, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto
    .scryptSync(String(password), saltHex, SCRYPT_KEYLEN, SCRYPT_PARAMS)
    .toString('hex');
  return `${saltHex}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [saltHex, keyHex] = parts;
  if (!saltHex || !keyHex) return false;

  try {
    const expected = Buffer.from(keyHex, 'hex');
    const actual = crypto.scryptSync(password, saltHex, expected.length, SCRYPT_PARAMS);
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// 없는 아이디 요청 시에도 동일한 연산 시간을 소모해 아이디 존재 여부 은닉
function runDummyScrypt(password) {
  try {
    crypto.scryptSync(String(password || 'dummy'), DUMMY_SALT, SCRYPT_KEYLEN, SCRYPT_PARAMS);
  } catch {}
}

// IP 단위 속도 제한 (랜덤 ID 무작위 대입 방어)
function checkAndConsumeIpLimit(req) {
  const ip = getClientIp(req);
  const now = Date.now();

  // 메모리 폭주 방지 상한선
  if (ipRateMap.size > 1000) {
    for (const [k, v] of ipRateMap.entries()) {
      if (v.resetAt <= now) ipRateMap.delete(k);
    }
    if (ipRateMap.size > 1000) ipRateMap.clear();
  }

  const entry = ipRateMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    ipRateMap.set(ip, { count: 1, resetAt: now + IP_WINDOW_MS });
    return { allowed: true };
  }

  entry.count += 1;
  if (entry.count > IP_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

// 5회 실패 시 해당 ID 잠금 체크 (실제 등록된 ID에 대해서만 기록해 메모리 공격 차단)
function isAccountLocked(uid) {
  const rec = accountLockMap.get(uid);
  if (!rec) return false;
  if (rec.lockedUntil && Date.now() < rec.lockedUntil) {
    return true;
  }
  if (rec.lockedUntil && Date.now() >= rec.lockedUntil) {
    accountLockMap.delete(uid);
  }
  return false;
}

function recordAccountFailure(uid) {
  const rec = accountLockMap.get(uid) || { count: 0, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= MAX_FAILED_ATTEMPTS) {
    rec.lockedUntil = Date.now() + LOCKOUT_MS;
  }
  accountLockMap.set(uid, rec);
  return rec;
}

function clearAccountFailures(uid) {
  accountLockMap.delete(uid);
}

// HMAC-SHA256 단일 고정 알고리즘 세션 토큰 발급
function signSessionToken({ uid, ver }) {
  const secret = getAuthSecret();
  if (!secret) throw new Error('AUTH_SECRET is not configured');

  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    uid,
    ver,
    iat: nowSec,
    exp: nowSec + SESSION_MAX_AGE_SEC,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');

  return `${payloadB64}.${sigB64}`;
}

// 토큰 서명 + 만료 + 개별 킬 스위치(ver) 검증
function verifySessionToken(token) {
  const secret = getAuthSecret();
  if (!secret || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(payloadB64)
      .digest();
    const providedSig = Buffer.from(sigB64, 'base64url');

    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload?.uid || typeof payload.exp !== 'number') return null;
    if (Math.floor(Date.now() / 1000) >= payload.exp) return null;

    // 개별 킬 스위치: 삭제된 유저이거나 ver 번호가 변경되었으면 즉시 무효화
    const users = getUsersMap();
    const user = Object.prototype.hasOwnProperty.call(users, payload.uid)
      ? users[payload.uid]
      : null;
    if (!user || Number(user.ver) !== Number(payload.ver)) return null;

    return {
      uid: payload.uid,
      ver: Number(user.ver),
      label: user.label || '',
    };
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  header.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx < 0) return;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  });
  return cookies;
}

function isSecureCookieContext(req) {
  if (process.env.VERCEL === '1' || process.env.NODE_ENV === 'production') return true;
  const proto = String(req.headers['x-forwarded-proto'] || '');
  return proto === 'https';
}

function buildSessionCookie(req, token) {
  const attrs = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${SESSION_MAX_AGE_SEC}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isSecureCookieContext(req)) attrs.push('Secure');
  return attrs.join('; ');
}

function buildClearCookie(req) {
  const attrs = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isSecureCookieContext(req)) attrs.push('Secure');
  return attrs.join('; ');
}

function authenticateRequest(req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  return verifySessionToken(token);
}

module.exports = {
  COOKIE_NAME,
  MAX_FAILED_ATTEMPTS,
  sleep,
  setSecurityHeaders,
  isAllowedCountry,
  isValidSameOrigin,
  getUsersMap,
  getAuthSecret,
  hashPassword,
  verifyPassword,
  runDummyScrypt,
  checkAndConsumeIpLimit,
  isAccountLocked,
  recordAccountFailure,
  clearAccountFailures,
  signSessionToken,
  verifySessionToken,
  buildSessionCookie,
  buildClearCookie,
  authenticateRequest,
};