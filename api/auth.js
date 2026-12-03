const {
  sleep,
  setSecurityHeaders,
  isAllowedCountry,
  isValidSameOrigin,
  getUsersMap,
  getAuthSecret,
  verifyPassword,
  runDummyScrypt,
  checkAndConsumeIpLimit,
  isAccountLocked,
  recordAccountFailure,
  clearAccountFailures,
  signSessionToken,
  buildSessionCookie,
  buildClearCookie,
  authenticateRequest,
} = require('../lib/security');

const MAX_BODY_BYTES = 2048;
const UID_WHITELIST_RE = /^[a-z0-9_]{3,24}$/;
const PASSWORD_SAFE_RE = /^[\x21-\x7E]{8,128}$/; // 공백·제어문자·널바이트 제외 출력 가능 ASCII만 허용
const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'prototype',
  'constructor',
  'tostring',
  'valueof',
  'hasownproperty',
]);

const GENERIC_AUTH_ERROR = '로그인에 실패했습니다. (5회 오류 시 계정이 잠깁니다)';

function isPlainObject(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

// 인젝션·타입혼동·대용량 바디 방어 파서
function parseSafeLoginBody(req) {
  let raw = req.body;

  if (typeof raw === 'string') {
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) return null;
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  } else if (raw && typeof raw === 'object') {
    try {
      if (Buffer.byteLength(JSON.stringify(raw), 'utf8') > MAX_BODY_BYTES) return null;
    } catch {
      return null;
    }
  }

  if (!isPlainObject(raw)) return null;

  // 허용된 필드(uid, password) 외 불필요한 인젝션 필드 포함 시 거부
  const keys = Object.keys(raw);
  if (keys.length === 0 || keys.length > 2) return null;
  for (const k of keys) {
    if (k !== 'uid' && k !== 'password') return null;
  }

  // NoSQL/타입 혼동 차단: 문자열 외 객체·배열·불리언 전면 거부
  if (typeof raw.uid !== 'string' || typeof raw.password !== 'string') return null;

  const uid = raw.uid.trim().toLowerCase();
  const password = raw.password;

  if (!UID_WHITELIST_RE.test(uid)) return null;
  if (FORBIDDEN_KEYS.has(uid)) return null;
  if (!PASSWORD_SAFE_RE.test(password)) return null;

  return { uid, password };
}

module.exports = async function handler(req, res) {
  setSecurityHeaders(res);

  // 1계층: 한국(KR) 외 IP 전면 차단
  if (!isAllowedCountry(req)) {
    return res.status(403).json({ error: '접근이 허용되지 않은 지역입니다.' });
  }

  // 허용 메서드 외 차단 (CORS * 프리플라이트 미허용)
  if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'DELETE') {
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ error: '허용되지 않은 요청 방식입니다.' });
  }

  // GET /api/auth : 현재 로그인 세션 확인
  if (req.method === 'GET') {
    if (!getAuthSecret()) {
      return res.status(503).json({ authenticated: false, error: '인증 서버 설정이 필요합니다.' });
    }
    const session = authenticateRequest(req);
    if (!session) {
      return res.status(200).json({ authenticated: false });
    }
    return res.status(200).json({
      authenticated: true,
      user: { uid: session.uid, label: session.label },
    });
  }

  // 상태 변경 요청(POST/DELETE)은 동일 출처(Same-Origin) 검증으로 CSRF 차단
  if (!isValidSameOrigin(req)) {
    return res.status(403).json({ error: '허용되지 않은 출처의 요청입니다.' });
  }

  // DELETE /api/auth : 로그아웃 (쿠키 즉시 폐기)
  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', buildClearCookie(req));
    return res.status(200).json({ authenticated: false });
  }

  // POST /api/auth : 초대장 아이디·비밀번호 로그인
  if (!getAuthSecret()) {
    return res.status(503).json({ error: '서버 보안 키가 설정되지 않았습니다.' });
  }

  // Content-Type 검증 (비정상 폼 전송 차단)
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return res.status(415).json({ error: 'JSON 형식 요청만 허용됩니다.' });
  }

  // IP 단위 무차별 대입 속도 제한
  const ipCheck = checkAndConsumeIpLimit(req);
  if (!ipCheck.allowed) {
    res.setHeader('Retry-After', String(ipCheck.retryAfterSec || 900));
    await sleep(1500);
    return res.status(429).json({ error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
  }

  // 인젝션·형식 검증 (실패해도 더미 연산 + 지연 후 동일 에러 반환하여 핑거프린팅 차단)
  const parsed = parseSafeLoginBody(req);
  if (!parsed) {
    runDummyScrypt('invalid_input');
    await sleep(1500);
    return res.status(401).json({ error: GENERIC_AUTH_ERROR });
  }

  const { uid, password } = parsed;
  const users = getUsersMap();

  // 프로토타입 체인 조회 원천 차단 (hasOwnProperty)
  const userExists = Object.prototype.hasOwnProperty.call(users, uid);
  const user = userExists ? users[uid] : null;

  // 없는 아이디거나 이미 5회 실패로 잠긴 계정: 더미 연산 + 동일 시간 지연 + 동일 메시지
  if (!user || typeof user.hash !== 'string' || isAccountLocked(uid)) {
    runDummyScrypt(password);
    await sleep(1500);
    return res.status(401).json({ error: GENERIC_AUTH_ERROR });
  }

  // scrypt + timingSafeEqual 상수 시간 비밀번호 검증
  const isValid = verifyPassword(password, user.hash);
  if (!isValid) {
    recordAccountFailure(uid);
    await sleep(1500);
    return res.status(401).json({ error: GENERIC_AUTH_ERROR });
  }

  // 인증 성공: 실패 카운트 초기화 및 90일 유지 HttpOnly 보안 쿠키 발급
  clearAccountFailures(uid);
  const token = signSessionToken({ uid, ver: Number(user.ver || 1) });
  res.setHeader('Set-Cookie', buildSessionCookie(req, token));

  return res.status(200).json({
    authenticated: true,
    user: { uid, label: user.label || '' },
  });
};