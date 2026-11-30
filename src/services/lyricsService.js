const LRCLIB_SEARCH_URL = 'https://lrclib.net/api/search?q=';
const LYRICS_TIMEOUT_MS = 5000;
const lyricsCache = new Map();

const HANGUL_RE = /[가-힣]/g;
const KANA_RE = /[ぁ-んァ-ヶー]/g;
const LATIN_RE = /[a-zA-Z]/g;
const JP_VERSION_RE = /(japanese\s*ver|jpn?\s*ver|日本語|일본어|jap\.?\s*ver)/i;
const KR_CHANNEL_HINT_RE = /(1thek|stone\s*music|music&new|smtown|hybe|jyp|yg\s*ent|starship|cube|genie|bugs|melon|dingo|mnet|kbs|sbs|mbc|원더케이|스톤뮤직|딩고)/i;

function stripNoise(text) {
  if (!text) return '';
  return text
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(official|music\s*video|m\/v|mv|lyrics?|audio|live|hd|4k|ver\.?|version|topic)\b/gi, ' ')
    .replace(/\b(feat\.?|ft\.?)\s+[^-()]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectLyricsLang(text) {
  if (!text || typeof text !== 'string') return '';
  const plain = text.replace(/\[[^\]]+\]/g, ' ');
  const hangulCount = (plain.match(HANGUL_RE) || []).length;
  const kanaCount = (plain.match(KANA_RE) || []).length;
  const latinCount = (plain.match(LATIN_RE) || []).length;

  if (kanaCount >= 6 && kanaCount > hangulCount) return '일본어';
  if (hangulCount >= 6) return '한국어';
  if (latinCount >= 20) return '영어';
  return '기타';
}

function isLikelyKoreanTrack(title, artist) {
  const combined = `${title || ''} ${artist || ''}`;
  if (HANGUL_RE.test(combined)) {
    HANGUL_RE.lastIndex = 0;
    return true;
  }
  return KR_CHANNEL_HINT_RE.test(combined);
}

function wantsJapaneseTrack(title, artist) {
  const combined = `${title || ''} ${artist || ''}`;
  if (JP_VERSION_RE.test(combined)) return true;
  const kanaCount = (combined.match(KANA_RE) || []).length;
  return kanaCount >= 2;
}

function buildLyricsQueries(title, artist) {
  const queries = [];
  const pushUnique = (q) => {
    const cleaned = (q || '').replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 2 && !queries.includes(cleaned)) {
      queries.push(cleaned);
    }
  };

  const cleanArtist = (artist || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\b(official|vevo|entertainment|music|records|channel)\b/gi, '')
    .trim();

  const parenMatches = [...(title || '').matchAll(/\(([^)]+)\)/g)]
    .map((m) => stripNoise(m[1]))
    .filter((t) => t.length >= 2);

  // 괄호 안에 한글 제목이 있으면 최우선 검색어로 배치 (예: "No matter where(어디에도)")
  const koreanParens = parenMatches.filter((t) => /[가-힣]/.test(t));
  const withoutParens = stripNoise((title || '').replace(/\([^)]*\)/g, ' '));

  if (withoutParens.includes(' - ')) {
    const [left, ...rest] = withoutParens.split(' - ');
    const artistPart = left.trim();
    const songPart = rest.join(' ').trim();

    if (koreanParens.length > 0) {
      pushUnique(`${artistPart} ${koreanParens[koreanParens.length - 1]}`);
    }
    pushUnique(`${artistPart} ${songPart}`);
    if (parenMatches.length > 0) {
      pushUnique(`${artistPart} ${parenMatches[parenMatches.length - 1]}`);
    }
    pushUnique(songPart);
  } else {
    if (koreanParens.length > 0) {
      pushUnique(`${cleanArtist} ${koreanParens[0]}`);
      pushUnique(koreanParens[0]);
    }
    pushUnique(`${cleanArtist} ${withoutParens}`);
    pushUnique(withoutParens);
    if (parenMatches.length > 0) {
      pushUnique(`${cleanArtist} ${parenMatches[0]}`);
    }
  }

  return queries.slice(0, 3);
}

export function parseSyncedLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const lines = [];
  const rawLines = lrcText.split(/\r?\n/);

  for (const raw of rawLines) {
    const matches = [...raw.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    if (matches.length === 0) continue;
    const text = raw.replace(/\[[^\]]+\]/g, '').trim();
    if (!text) continue;

    for (const m of matches) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const msRaw = m[3] || '0';
      const frac = parseInt(msRaw.padEnd(3, '0').slice(0, 3), 10) / 1000;
      lines.push({ timeSec: min * 60 + sec + frac, text });
    }
  }

  return lines.sort((a, b) => a.timeSec - b.timeSec);
}

async function queryLrclib(query) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LYRICS_TIMEOUT_MS);
  try {
    const res = await fetch(`${LRCLIB_SEARCH_URL}${encodeURIComponent(query)}`, {
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export function formatCandidateLyrics(rawItem, fallbackTitle = '', fallbackArtist = '') {
  if (!rawItem) {
    return {
      found: false,
      synced: false,
      lines: [],
      lang: '',
      selectedId: null,
      trackName: fallbackTitle,
      artistName: fallbackArtist,
    };
  }

  const rawText = rawItem.syncedLyrics || rawItem.plainLyrics || '';
  const lang = detectLyricsLang(rawText);
  const syncedLines = rawItem.syncedLyrics ? parseSyncedLrc(rawItem.syncedLyrics) : [];

  if (syncedLines.length > 0) {
    return {
      found: true,
      synced: true,
      lines: syncedLines,
      lang,
      selectedId: rawItem.id ?? null,
      trackName: rawItem.trackName || fallbackTitle,
      artistName: rawItem.artistName || fallbackArtist,
    };
  }

  const plainLines = (rawItem.plainLyrics || '')
    .split(/\r?\n/)
    .map((line) => ({ timeSec: null, text: line.trim() }))
    .filter((line) => line.text.length > 0);

  return {
    found: plainLines.length > 0,
    synced: false,
    lines: plainLines,
    lang,
    selectedId: rawItem.id ?? null,
    trackName: rawItem.trackName || fallbackTitle,
    artistName: rawItem.artistName || fallbackArtist,
  };
}

function scoreAndRankCandidates(candidates, { title, artist, durationSec, isManual }) {
  const likelyKorean = !isManual && isLikelyKoreanTrack(title, artist);
  const wantsJapanese = wantsJapaneseTrack(title, artist);
  const normSource = `${title || ''} ${artist || ''}`.toLowerCase();

  const deduped = [];
  const seenIds = new Set();

  for (const item of candidates) {
    if (!item || (!item.syncedLyrics && !item.plainLyrics)) continue;
    const key = item.id ?? `${item.trackName}|${item.artistName}|${item.duration}`;
    if (seenIds.has(key)) continue;
    seenIds.add(key);

    const sampleText = item.syncedLyrics || item.plainLyrics || '';
    const lang = detectLyricsLang(sampleText);
    const metaText = `${item.trackName || ''} ${item.albumName || ''}`;
    const isJpMeta = JP_VERSION_RE.test(metaText);

    let score = 0;

    // 1. 싱크 가사 우대
    if (item.syncedLyrics) score += 45;

    // 2. 언어 정합성 보정 (한국곡에 일본어 버전/가사가 뜨는 오매칭 차단)
    if (wantsJapanese) {
      if (lang === '일본어') score += 70;
    } else {
      if (likelyKorean) {
        if (lang === '한국어') score += 90;
        else if (lang === '일본어' || isJpMeta) score -= 110;
        else if (lang === '영어') score -= 15;
      } else {
        // 영문 제목 곡이라도 명시적 일본어 버전이 아니면 일본어 가사 후순위 배치
        if (lang === '일본어' || isJpMeta) score -= 60;
      }
    }

    // 3. 곡 길이 일치도
    if (durationSec > 10 && item.duration > 10) {
      const diff = Math.abs(item.duration - durationSec);
      if (diff <= 5) score += 30;
      else if (diff <= 15) score += 15;
      else if (diff > 60) score -= 25;
    }

    // 4. 아티스트/제목 포함 보너스
    const candTrack = (item.trackName || '').toLowerCase().trim();
    const candArtist = (item.artistName || '').toLowerCase().trim();
    if (candTrack.length >= 2 && normSource.includes(candTrack)) score += 20;
    if (candArtist.length >= 2 && normSource.includes(candArtist)) score += 15;

    deduped.push({
      id: key,
      trackName: item.trackName || title || '제목 없음',
      artistName: item.artistName || artist || '알 수 없는 아티스트',
      lang: lang || '기타',
      synced: Boolean(item.syncedLyrics),
      score,
      raw: item,
    });
  }

  deduped.sort((a, b) => b.score - a.score);
  return deduped;
}

export async function fetchLyrics({ videoID, title, artist, durationSec = 0, manualQuery = '' }) {
  const isManual = Boolean(manualQuery && manualQuery.trim());
  const cacheKey = isManual
    ? `manual:${manualQuery.trim().toLowerCase()}`
    : videoID
    ? `v2:${videoID}`
    : null;

  if (cacheKey && lyricsCache.has(cacheKey)) {
    return lyricsCache.get(cacheKey);
  }

  const queries = isManual ? [manualQuery.trim()] : buildLyricsQueries(title, artist);
  const allRaw = [];

  for (const q of queries) {
    const list = await queryLrclib(q);
    if (list.length > 0) allRaw.push(...list);

    // 한국곡인데 이미 높은 점수의 한국어 싱크 가사를 확보했다면 불필요한 추가 요청 생략
    if (!isManual && allRaw.length > 0) {
      const quickRanked = scoreAndRankCandidates(allRaw, {
        title,
        artist,
        durationSec,
        isManual: false,
      });
      const top = quickRanked[0];
      if (top && top.synced && (!isLikelyKoreanTrack(title, artist) || top.lang === '한국어')) {
        break;
      }
    }
  }

  const ranked = scoreAndRankCandidates(allRaw, {
    title,
    artist,
    durationSec,
    isManual,
  });

  if (ranked.length === 0) {
    const empty = {
      found: false,
      synced: false,
      lines: [],
      lang: '',
      selectedId: null,
      candidates: [],
      trackName: '',
      artistName: '',
    };
    if (cacheKey) lyricsCache.set(cacheKey, empty);
    return empty;
  }

  const bestFormatted = formatCandidateLyrics(ranked[0].raw, title, artist);
  const result = {
    ...bestFormatted,
    selectedId: ranked[0].id,
    candidates: ranked.slice(0, 8),
  };

  if (cacheKey) lyricsCache.set(cacheKey, result);
  return result;
}