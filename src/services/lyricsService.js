const LRCLIB_GET_URL = 'https://lrclib.net/api/get';
const LRCLIB_SEARCH_URL = 'https://lrclib.net/api/search';
const LYRICS_TIMEOUT_MS = 5000;
const lyricsCache = new Map();

const HANGUL_RE = /[가-힣]/g;
const KANA_RE = /[ぁ-んァ-ヶー]/g;
const LATIN_RE = /[a-zA-Z]/g;

const JP_VERSION_RE = /(japanese\s*ver|jpn?\s*ver|日本語|일본어|jap\.?\s*ver)/i;
const KR_CHANNEL_HINT_RE = /(1thek|stone\s*music|music&new|smtown|hybe|jyp|yg\s*ent|starship|cube|genie|bugs|melon|dingo|mnet|kbs|sbs|mbc|jaeguchi|lemoring|zaty\s*farhani|원더케이|스톤뮤직|딩고)/i;
const NON_ARTIST_CHANNEL_RE = /(jaeguchi|lemoring|zaty\s*farhani|color\s*coded|1thek|stone\s*music|music&new|smtown|hybe\s*labels?|jyp\s*entertainment|yg\s*entertainment|starship|cube|genie\s*music|bugs|melon|dingo|mnet|kbs|sbs|mbc|the\s*k-?pop|studio\s*choom|it'?s\s*live|lyrics?\s*channel|music\s*archive|official\s*lyrics|vevo|원더케이|스톤뮤직|딩고|뮤직앤뉴|가사|자막)/i;
const NOISE_PAREN_RE = /(official|music\s*video|m\/v|mv|color\s*coded|han\s*\/?\s*rom|rom\s*\/?\s*eng|eng\s*\/?\s*han|lyrics?|lyric\s*video|audio|hd|4k|1080p|cc|sub|가사|자막|해석|발음|병음|뮤비|뮤직비디오|teaser|티저)/i;
const VERSION_VARIANT_RE = /\b(remix|sped\s*up|speed\s*up|slowed|reverb|nightcore|instrumental|inst\.?|karaoke|mr\b|acoustic|live|unplugged|8d\s*audio|cover|mashup|orchestra|piano\s*ver|ver\.?\s*2)\b/i;

function parseDurationTextToSec(text) {
  if (!text || typeof text !== 'string') return 0;
  const parts = text.split(':').map((n) => parseInt(n, 10));
  if (parts.some((n) => isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function stripNoiseTokens(text) {
  if (!text) return '';
  return text
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/\b(official\s*music\s*video|official\s*video|official\s*audio|official\s*mv|official\s*m\/v|lyric\s*video|color\s*coded\s*lyrics?|han\/rom\/eng|music\s*video|m\/v|mv|lyrics?|audio|hd|4k|topic)\b/gi, ' ')
    .replace(/\b(feat\.?|ft\.?|prod\.?)\s+[^-()'"|]+/gi, ' ')
    .replace(/(가사|발음|해석|자막|뮤직비디오|뮤비|공식)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeForCompare(str) {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(official|mv|m\/v|lyrics?|audio|ver\.?|version|feat\.?|ft\.?)\b/g, ' ')
    .replace(/[^a-z0-9가-힣ぁ-んァ-ヶー]/g, '')
    .trim();
}

function normalizeKeepParenContent(str) {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/[^a-z0-9가-힣ぁ-んァ-ヶー]/g, '')
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

function diceBigramSim(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const bigramsA = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const cnt = bigramsA.get(bg) || 0;
    if (cnt > 0) {
      overlap += 1;
      bigramsA.set(bg, cnt - 1);
    }
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

function pairSimilarity(rawA, rawB) {
  const a = normalizeKeepParenContent(rawA);
  const b = normalizeKeepParenContent(rawB);
  if (!a || !b) return 0;
  if (a === b) return 1;

  // 짧은 제목(2~3글자) 포함 매칭 보호
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length >= 2 && longer.includes(shorter)) {
    const lenRatio = shorter.length / longer.length;
    if (lenRatio >= 0.45) return Math.max(0.84, lenRatio);
  }

  const maxLen = Math.max(a.length, b.length);
  const levSim = Math.max(0, 1 - levenshtein(a, b) / maxLen);
  const diceSim = diceBigramSim(a, b);
  return Math.max(levSim, diceSim);
}

function computeBestTitleSimilarity(candTrackName, titleCandidates) {
  if (!candTrackName || !titleCandidates || titleCandidates.length === 0) return 0;
  // 후보 제목에서도 괄호 안/밖 모두 비교 (예: "Tick-Tack" vs "체포하겠어 (Tick-Tack)")
  const candVariants = [candTrackName];
  const parenRemoved = candTrackName.replace(/\([^)]*\)/g, ' ').trim();
  if (parenRemoved && parenRemoved !== candTrackName) candVariants.push(parenRemoved);
  for (const m of candTrackName.matchAll(/\(([^)]+)\)/g)) {
    const inner = m[1].trim();
    if (inner.length >= 2 && !NOISE_PAREN_RE.test(inner)) candVariants.push(inner);
  }

  let best = 0;
  for (const t of titleCandidates) {
    for (const c of candVariants) {
      const sim = pairSimilarity(t, c);
      if (sim > best) best = sim;
    }
  }
  return best;
}

function computeBestArtistSimilarity(candArtistName, artistCandidates) {
  if (!candArtistName || !artistCandidates || artistCandidates.length === 0) return 0;
  const candParts = candArtistName
    .split(/[,&/×x·]+|\band\b|\bfeat\.?\b|\bft\.?\b/i)
    .map((s) => s.trim())
    .filter(Boolean);
  const allCand = [candArtistName, ...candParts];

  let best = 0;
  for (const a of artistCandidates) {
    for (const c of allCand) {
      const sim = pairSimilarity(a, c);
      if (sim > best) best = sim;
    }
  }
  return best;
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
  if (/[가-힣]/.test(combined)) return true;
  return KR_CHANNEL_HINT_RE.test(combined);
}

function wantsJapaneseTrack(title, artist) {
  const combined = `${title || ''} ${artist || ''}`;
  if (JP_VERSION_RE.test(combined)) return true;
  const kanaCount = (combined.match(KANA_RE) || []).length;
  return kanaCount >= 2;
}

function extractBilingualVariants(raw) {
  const results = [];
  const push = (v) => {
    const s = (v || '').replace(/^['"`‘’“”\-_|:]+|['"`‘’“”\-_|:]+$/g, '').trim();
    if (s.length >= 1 && !results.includes(s)) results.push(s);
  };

  if (!raw) return results;

  // 괄호 안 의미 있는 텍스트와 밖 텍스트 분리 (예: "ILLIT (아일릿)" -> "ILLIT", "아일릿")
  const parenContents = [];
  const stripped = raw.replace(/\(([^)]+)\)/g, (_m, inner) => {
    const cleanedInner = stripNoiseTokens(inner);
    if (cleanedInner && !NOISE_PAREN_RE.test(inner)) {
      parenContents.push(cleanedInner);
    }
    return ' ';
  });

  const mainClean = stripNoiseTokens(stripped);
  if (mainClean) push(mainClean);
  parenContents.forEach((p) => push(p));

  // "aespa 에스파"처럼 공백으로 영문과 한글이 나란히 붙은 경우 각각 분리
  if (mainClean && /[a-zA-Z]/.test(mainClean) && /[가-힣]/.test(mainClean)) {
    const latinOnly = mainClean.replace(/[가-힣]+/g, ' ').replace(/\s+/g, ' ').trim();
    const hangulOnly = mainClean.replace(/[a-zA-Z]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (latinOnly.length >= 2) push(latinOnly);
    if (hangulOnly.length >= 2) push(hangulOnly);
  }

  return results;
}

// 유튜브 제목/채널명에서 실제 아티스트 후보와 곡 제목 후보를 정교하게 추출
export function parseYoutubeMetadata(rawTitle = '', rawChannel = '') {
  // 1. 먼저 노이즈 괄호/대괄호 제거 (예: [MV], (Color Coded Lyrics), (Han/Rom/Eng))
  const preCleaned = (rawTitle || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/\(([^)]+)\)/g, (full, inner) => (NOISE_PAREN_RE.test(inner) ? ' ' : full))
    .replace(/\s+/g, ' ')
    .trim();

  let artistPart = '';
  let titlePart = '';

  // 패턴 A: 따옴표/꺾쇠로 곡명이 감싸진 K-POP 공식/가사 영상 형식
  // 예: ILLIT (아일릿) '체포하겠어 (Tick-Tack)' / aespa 에스파 'Supernova' / DAY6 "Welcome to the Show"
  const quoteMatch =
    preCleaned.match(/^(.*?)\s*['‘]([^'’]{2,})['’](.*)$/) ||
    preCleaned.match(/^(.*?)\s*["“]([^"”]{2,})["”](.*)$/) ||
    preCleaned.match(/^(.*?)\s*[「『]([^」』]{2,})[」』](.*)$/);

  if (quoteMatch && quoteMatch[2]) {
    artistPart = quoteMatch[1].trim();
    titlePart = quoteMatch[2].trim();
  } else {
    // 패턴 B: "아티스트 - 곡명", "아티스트 _ 곡명", "아티스트 | 곡명"
    const sepMatch = preCleaned.match(/^(.+?)\s+(?:-|–|—|_|\||｜)\s+(.+)$/);
    if (sepMatch) {
      artistPart = sepMatch[1].trim();
      titlePart = sepMatch[2].trim();
    } else {
      titlePart = preCleaned;
    }
  }

  const artistCandidates = [];
  const pushArtist = (val) => {
    const clean = (val || '').trim();
    if (!clean || clean.length < 1) return;
    if (NON_ARTIST_CHANNEL_RE.test(clean)) return;
    if (!artistCandidates.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      artistCandidates.push(clean);
    }
  };

  if (artistPart) {
    extractBilingualVariants(artistPart).forEach(pushArtist);
  }

  // 채널명 처리: "IU - Topic" 같은 공식 토픽 채널이나 실제 아티스트 채널만 허용 (Jaeguchi, 1theK 등 배제)
  const cleanChannel = (rawChannel || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*Official$/i, '')
    .trim();
  if (cleanChannel && cleanChannel !== '알 수 없는 아티스트' && !NON_ARTIST_CHANNEL_RE.test(cleanChannel)) {
    extractBilingualVariants(cleanChannel).forEach(pushArtist);
  }

  const titleCandidates = [];
  const pushTitle = (val) => {
    const clean = (val || '').trim();
    if (!clean || clean.length < 1) return;
    if (!titleCandidates.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      titleCandidates.push(clean);
    }
  };

  // 제목 후보 추출: 괄호 밖 본제목 + 괄호 안 부제(한글/영문) + 원본 형태
  const cleanedTitleFull = stripNoiseTokens(titlePart);
  extractBilingualVariants(titlePart).forEach(pushTitle);
  if (cleanedTitleFull) pushTitle(cleanedTitleFull);

  // 만약 제목 후보가 비었으면 원문 정제값 사용
  if (titleCandidates.length === 0) {
    pushTitle(stripNoiseTokens(preCleaned) || rawTitle);
  }

  return {
    artistCandidates: artistCandidates.slice(0, 4),
    titleCandidates: titleCandidates.slice(0, 4),
    suggestedManualQuery:
      artistCandidates[0] && titleCandidates[0]
        ? `${artistCandidates[0]} ${titleCandidates[0]}`
        : titleCandidates[0] || '',
  };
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

async function fetchJsonWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LYRICS_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function queryLrclibGet(trackName, artistName, durationSec) {
  if (!trackName || !artistName) return null;
  const params = new URLSearchParams({
    track_name: trackName,
    artist_name: artistName,
  });
  if (durationSec > 10 && durationSec < 3600) {
    params.set('duration', String(Math.round(durationSec)));
  }
  const data = await fetchJsonWithTimeout(`${LRCLIB_GET_URL}?${params.toString()}`);
  return data && (data.syncedLyrics || data.plainLyrics) ? data : null;
}

async function queryLrclibSearch({ q, trackName, artistName }) {
  const params = new URLSearchParams();
  if (q) {
    params.set('q', q);
  } else if (trackName) {
    params.set('track_name', trackName);
    if (artistName) params.set('artist_name', artistName);
  } else {
    return [];
  }
  const data = await fetchJsonWithTimeout(`${LRCLIB_SEARCH_URL}?${params.toString()}`);
  return Array.isArray(data) ? data : [];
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

function scoreAndRankCandidates(
  candidates,
  { title, artist, durationSec, parsedMeta, isManual }
) {
  const likelyKorean = !isManual && isLikelyKoreanTrack(title, artist);
  const wantsJapanese = wantsJapaneseTrack(title, artist);
  const sourceHasVariant = VERSION_VARIANT_RE.test(title || '');

  const deduped = [];
  const seenIds = new Set();

  for (const item of candidates) {
    if (!item || item.instrumental || (!item.syncedLyrics && !item.plainLyrics)) continue;
    const key = item.id ?? `${item.trackName}|${item.artistName}|${item.duration}`;
    if (seenIds.has(key)) continue;
    seenIds.add(key);

    const sampleText = item.syncedLyrics || item.plainLyrics || '';
    const lang = detectLyricsLang(sampleText);
    const candMetaText = `${item.trackName || ''} ${item.albumName || ''}`;
    const isJpMeta = JP_VERSION_RE.test(candMetaText);
    const candHasVariant = VERSION_VARIANT_RE.test(candMetaText);

    const titleSim = isManual
      ? 1
      : computeBestTitleSimilarity(item.trackName, parsedMeta.titleCandidates);
    const artistSim = isManual
      ? 1
      : computeBestArtistSimilarity(item.artistName, parsedMeta.artistCandidates);

    let score = 0;

    // 1. 제목 유사도 (가장 핵심 — 다른 곡 오매칭 원천 차단)
    if (!isManual) {
      if (titleSim >= 0.85) score += 130;
      else if (titleSim >= 0.65) score += 90;
      else if (titleSim >= 0.45) score += 45;
      else score -= 220; // 제목이 다르면 같은 가수·한국어·싱크여도 자동 선택 불가
    }

    // 2. 아티스트 유사도
    if (!isManual && parsedMeta.artistCandidates.length > 0) {
      if (artistSim >= 0.75) score += 50;
      else if (artistSim >= 0.45) score += 20;
      else score -= 35;
    }

    // 3. 리믹스 / 배속 / 라이브 / MR 버전 불일치 감점
    if (!isManual && !sourceHasVariant && candHasVariant) {
      score -= 85;
    }

    // 4. 싱크 지원 보너스
    if (item.syncedLyrics) score += 35;

    // 5. 언어 정합성 점수제 (한국곡 일본어 오매칭 차단 + 로마자보다 원문 우대)
    if (wantsJapanese) {
      if (lang === '일본어') score += 70;
    } else if (likelyKorean) {
      if (lang === '한국어') score += 70;
      else if (lang === '일본어' || isJpMeta) score -= 120;
      else if (lang === '영어') score -= 10;
    } else if (lang === '일본어' || isJpMeta) {
      score -= 60;
    }

    // 6. 곡 길이 일치도 (MV 인트로를 감안해 25초 이내 허용, 50초 이상 강감점)
    if (durationSec > 10 && item.duration > 10) {
      const diff = Math.abs(item.duration - durationSec);
      if (diff <= 3) score += 35;
      else if (diff <= 8) score += 22;
      else if (diff <= 18) score += 10;
      else if (diff > 55) score -= 35;
      else if (diff > 90) score -= 60;
    }

    const isTitleMatch = isManual || titleSim >= 0.45;

    deduped.push({
      id: key,
      trackName: item.trackName || title || '제목 없음',
      artistName: item.artistName || artist || '알 수 없는 아티스트',
      lang: lang || '기타',
      synced: Boolean(item.syncedLyrics),
      duration: item.duration || 0,
      titleSim,
      artistSim,
      isTitleMatch,
      score,
      raw: item,
    });
  }

  deduped.sort((a, b) => b.score - a.score);
  return deduped;
}

export async function fetchLyrics({
  videoID,
  title,
  artist,
  durationSec = 0,
  durationText = '',
  manualQuery = '',
}) {
  const isManual = Boolean(manualQuery && manualQuery.trim());
  const effectiveDuration =
    durationSec > 5 ? durationSec : parseDurationTextToSec(durationText);

  const cacheKey = isManual
    ? `manual_v3:${manualQuery.trim().toLowerCase()}`
    : videoID
    ? `auto_v3:${videoID}`
    : null;

  if (cacheKey && lyricsCache.has(cacheKey)) {
    return lyricsCache.get(cacheKey);
  }

  const parsedMeta = parseYoutubeMetadata(title, artist);
  const allRaw = [];

  if (isManual) {
    const manualResults = await queryLrclibSearch({ q: manualQuery.trim() });
    allRaw.push(...manualResults);
  } else {
    const primaryTitles = parsedMeta.titleCandidates.slice(0, 2);
    const primaryArtist = parsedMeta.artistCandidates[0] || '';
    const secondaryArtist = parsedMeta.artistCandidates[1] || '';

    // 1단계: LRCLIB 공식 정밀 조회(/api/get) + 구조화 검색(track_name + artist_name) 병렬 실행
    const stage1Tasks = [];

    if (primaryTitles[0] && primaryArtist) {
      stage1Tasks.push(
        queryLrclibGet(primaryTitles[0], primaryArtist, effectiveDuration).then((item) =>
          item ? [item] : []
        )
      );
    }

    for (const t of primaryTitles) {
      if (primaryArtist) {
        stage1Tasks.push(queryLrclibSearch({ trackName: t, artistName: primaryArtist }));
      } else {
        stage1Tasks.push(queryLrclibSearch({ trackName: t }));
      }
    }

    // 한글/영문 이중 아티스트명(예: ILLIT / 아일릿) 보조 조회
    if (primaryTitles[0] && secondaryArtist) {
      stage1Tasks.push(
        queryLrclibSearch({ trackName: primaryTitles[0], artistName: secondaryArtist })
      );
    }

    const stage1Lists = await Promise.all(stage1Tasks);
    stage1Lists.forEach((list) => {
      if (Array.isArray(list) && list.length > 0) allRaw.push(...list);
    });

    // 2단계: 1단계에서 제목이 실제로 일치하는 후보가 없다면 track_name 단독 검색 (아티스트 표기 불일치 구제)
    const quickCheck = scoreAndRankCandidates(allRaw, {
      title,
      artist,
      durationSec: effectiveDuration,
      parsedMeta,
      isManual: false,
    });

    if (!quickCheck.some((c) => c.isTitleMatch)) {
      const stage2Tasks = parsedMeta.titleCandidates
        .slice(0, 2)
        .map((t) => queryLrclibSearch({ trackName: t }));
      const stage2Lists = await Promise.all(stage2Tasks);
      stage2Lists.forEach((list) => {
        if (Array.isArray(list) && list.length > 0) allRaw.push(...list);
      });
    }
  }

  const ranked = scoreAndRankCandidates(allRaw, {
    title,
    artist,
    durationSec: effectiveDuration,
    parsedMeta,
    isManual,
  });

  // 자동 매칭에서는 제목 유사도 게이트(isTitleMatch)를 통과한 후보만 자동 채택
  const validMatches = isManual ? ranked : ranked.filter((c) => c.isTitleMatch);

  if (validMatches.length === 0) {
    const empty = {
      found: false,
      synced: false,
      lines: [],
      lang: '',
      selectedId: null,
      candidates: ranked.slice(0, 6),
      suggestedQuery: parsedMeta.suggestedManualQuery,
      trackName: '',
      artistName: '',
    };
    if (cacheKey) lyricsCache.set(cacheKey, empty);
    return empty;
  }

  const top = validMatches[0];
  const bestFormatted = formatCandidateLyrics(top.raw, title, artist);
  const result = {
    ...bestFormatted,
    selectedId: top.id,
    candidates: validMatches.slice(0, 8),
    suggestedQuery: parsedMeta.suggestedManualQuery,
  };

  if (cacheKey) lyricsCache.set(cacheKey, result);
  return result;
}