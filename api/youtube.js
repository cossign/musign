const {
  setSecurityHeaders,
  isAllowedCountry,
  isValidSameOrigin,
  getAuthSecret,
  authenticateRequest,
} = require('../lib/security');

const SEARCH_ENDPOINT = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
const NEXT_ENDPOINT = 'https://www.youtube.com/youtubei/v1/next?prettyPrint=false';
const SUGGEST_ENDPOINT =
  'https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=ko&gl=KR&q=';

const UPSTREAM_TIMEOUT_MS = 6500;
const USER_RATE_WINDOW_MS = 60 * 1000; // 1분
const USER_MAX_REQ_PER_MIN = 120; // 정상 청취(2-hop 포함)는 여유롭게 허용, 봇 스크래핑 차단
const userRateMap = new Map();

const ALLOWED_ACTIONS = new Set(['search', 'related', 'suggest']);
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const CONTROL_CHAR_RE = /[\x00-\x1F\x7F]/;
const MAX_QUERY_LEN = 80;

const YT_HEADERS = {
  'Content-Type': 'application/json',
  'Accept-Language': 'ko-KR,ko;q=0.9',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const YT_CONTEXT = {
  client: {
    clientName: 'WEB',
    clientVersion: '2.20260201.00.00',
    hl: 'ko',
    gl: 'KR',
  },
};

function checkUserApiRateLimit(uid) {
  const now = Date.now();
  if (userRateMap.size > 500) {
    for (const [k, v] of userRateMap.entries()) {
      if (v.resetAt <= now) userRateMap.delete(k);
    }
    if (userRateMap.size > 500) userRateMap.clear();
  }

  const rec = userRateMap.get(uid);
  if (!rec || rec.resetAt <= now) {
    userRateMap.set(uid, { count: 1, resetAt: now + USER_RATE_WINDOW_MS });
    return true;
  }
  rec.count += 1;
  return rec.count <= USER_MAX_REQ_PER_MIN;
}

// HTTP 파라미터 오염(HPP: 중복 쿼리 배열) 차단용 단일 문자열 추출기
function readSingleQueryParam(queryObj, key) {
  if (!queryObj || !Object.prototype.hasOwnProperty.call(queryObj, key)) {
    return '';
  }
  const val = queryObj[key];
  if (typeof val !== 'string') return null; // 배열 등 비정상 타입 즉시 거부
  return val;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function parseSearchTracks(data) {
  const tracks = [];
  const seen = new Set();

  function traverse(node) {
    if (!node || typeof node !== 'object') return;
    if (node.videoRenderer) {
      const r = node.videoRenderer;
      const videoID = r.videoId;
      const durationText = r.lengthText?.simpleText;
      if (videoID && durationText && !seen.has(videoID)) {
        seen.add(videoID);
        tracks.push({
          videoID,
          title: r.title?.runs?.[0]?.text || '제목 없음',
          artist: r.ownerText?.runs?.[0]?.text || '알 수 없는 아티스트',
          thumbnailURL: `https://i.ytimg.com/vi/${videoID}/hqdefault.jpg`,
          durationText,
        });
      }
      return;
    }
    if (Array.isArray(node)) node.forEach(traverse);
    else Object.values(node).forEach(traverse);
  }

  traverse(data);
  return tracks;
}

function parseRelatedTracks(data) {
  const mixTracks = [];
  const compactTracks = [];
  const seen = new Set();

  function traverse(node) {
    if (!node || typeof node !== 'object') return;

    if (node.playlistPanelVideoRenderer) {
      const r = node.playlistPanelVideoRenderer;
      const videoID = r.videoId;
      const durationText = r.lengthText?.simpleText;
      if (videoID && durationText && !seen.has(videoID)) {
        seen.add(videoID);
        mixTracks.push({
          videoID,
          title: r.title?.simpleText || r.title?.runs?.[0]?.text || '제목 없음',
          artist:
            r.shortBylineText?.runs?.[0]?.text ||
            r.longBylineText?.runs?.[0]?.text ||
            '알 수 없는 아티스트',
          thumbnailURL: `https://i.ytimg.com/vi/${videoID}/hqdefault.jpg`,
          durationText,
        });
      }
      return;
    }

    if (node.compactVideoRenderer) {
      const r = node.compactVideoRenderer;
      const videoID = r.videoId;
      const durationText = r.lengthText?.simpleText;
      if (videoID && durationText && !seen.has(videoID)) {
        seen.add(videoID);
        compactTracks.push({
          videoID,
          title: r.title?.simpleText || r.title?.runs?.[0]?.text || '제목 없음',
          artist:
            r.shortBylineText?.runs?.[0]?.text ||
            r.longBylineText?.runs?.[0]?.text ||
            '알 수 없는 아티스트',
          thumbnailURL: `https://i.ytimg.com/vi/${videoID}/hqdefault.jpg`,
          durationText,
        });
      }
      return;
    }

    if (Array.isArray(node)) node.forEach(traverse);
    else Object.values(node).forEach(traverse);
  }

  traverse(data);
  return mixTracks.length >= 5
    ? [...mixTracks, ...compactTracks]
    : [...compactTracks, ...mixTracks];
}

module.exports = async function handler(req, res) {
  // 보안 응답 헤더 + private, no-store 강제 (CDN 캐시 인증 우회 원천 차단)
  setSecurityHeaders(res);

  // 1계층: 한국(KR) 외 IP 전면 차단
  if (!isAllowedCountry(req)) {
    return res.status(403).json({ error: '접근이 허용되지 않은 지역입니다.' });
  }

  // GET 메서드만 허용 (CORS * 및 프리플라이트 전면 제거)
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: '허용되지 않은 요청 방식입니다.' });
  }

  // 2계층: 동일 출처 검증 (외부 사이트 CSRF 및 무단 임베드 차단)
  if (!isValidSameOrigin(req)) {
    return res.status(403).json({ error: '허용되지 않은 출처의 요청입니다.' });
  }

  // 3계층: 서버 보안 키 미설정 시 안전 중단 (Fail-Closed)
  if (!getAuthSecret()) {
    return res.status(503).json({ error: '인증 서버 설정이 필요합니다.' });
  }

  // 4계층: HttpOnly 서명 쿠키 + 개별 킬 스위치(ver) 검증
  const session = authenticateRequest(req);
  if (!session) {
    return res.status(401).json({ error: '로그인이 필요합니다.', code: 'UNAUTHORIZED' });
  }

  // 5계층: 계정별 분당 요청 상한 (세션 유출 시 대량 스크래핑 방어)
  if (!checkUserApiRateLimit(session.uid)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
  }

  // 6계층: 엄격한 입력 파라미터 화이트리스트 검증
  const action = readSingleQueryParam(req.query, 'action');
  if (!action || !ALLOWED_ACTIONS.has(action)) {
    return res.status(400).json({ error: '유효하지 않은 요청입니다.' });
  }

  try {
    if (action === 'search') {
      const rawQ = readSingleQueryParam(req.query, 'q');
      if (rawQ === null || CONTROL_CHAR_RE.test(rawQ)) {
        return res.status(400).json({ error: '잘못된 검색어 형식입니다.' });
      }
      const query = rawQ.trim();
      if (!query || query.length > MAX_QUERY_LEN) {
        return res.status(400).json({ error: '검색어는 1~80자 이내여야 합니다.' });
      }

      const ytRes = await fetchWithTimeout(SEARCH_ENDPOINT, {
        method: 'POST',
        headers: YT_HEADERS,
        body: JSON.stringify({ context: YT_CONTEXT, query }),
      });
      if (!ytRes.ok) return res.status(502).json({ tracks: [] });

      const data = await ytRes.json();
      const tracks = parseSearchTracks(data);
      return res.status(200).json({ tracks });
    }

    if (action === 'related') {
      const rawVid = readSingleQueryParam(req.query, 'videoId');
      if (rawVid === null) {
        return res.status(400).json({ error: '잘못된 요청입니다.' });
      }
      const vid = rawVid.trim();
      if (!VIDEO_ID_RE.test(vid)) {
        return res.status(400).json({ error: '유효하지 않은 영상 ID입니다.' });
      }

      const ytRes = await fetchWithTimeout(NEXT_ENDPOINT, {
        method: 'POST',
        headers: YT_HEADERS,
        body: JSON.stringify({
          context: YT_CONTEXT,
          videoId: vid,
          playlistId: `RD${vid}`,
        }),
      });
      if (!ytRes.ok) return res.status(502).json({ tracks: [] });

      const data = await ytRes.json();
      const tracks = parseRelatedTracks(data);
      return res.status(200).json({ tracks });
    }

    if (action === 'suggest') {
      const rawQ = readSingleQueryParam(req.query, 'q');
      if (rawQ === null || CONTROL_CHAR_RE.test(rawQ)) {
        return res.status(400).json({ error: '잘못된 검색어 형식입니다.' });
      }
      const query = rawQ.trim();
      if (!query) return res.status(200).json({ suggestions: [] });
      if (query.length > MAX_QUERY_LEN) {
        return res.status(400).json({ error: '검색어가 너무 깁니다.' });
      }

      const sgRes = await fetchWithTimeout(
        `${SUGGEST_ENDPOINT}${encodeURIComponent(query)}`,
        { method: 'GET' },
        3500
      );
      if (!sgRes.ok) return res.status(200).json({ suggestions: [] });

      const data = await sgRes.json();
      const suggestions = Array.isArray(data?.[1]) ? data[1].slice(0, 6) : [];
      return res.status(200).json({ suggestions });
    }

    return res.status(400).json({ error: '유효하지 않은 요청입니다.' });
  } catch {
    return res.status(502).json({ error: '데이터를 불러오지 못했습니다.', tracks: [] });
  }
};