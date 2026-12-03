import { authFetch } from './authService';
import { Platform } from 'react-native';

const SEARCH_ENDPOINT = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
const NEXT_ENDPOINT = 'https://www.youtube.com/youtubei/v1/next?prettyPrint=false';
const SUGGEST_ENDPOINT = 'https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=ko&gl=KR&q=';

const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.private.coffee',
  'https://pipedapi.leptons.xyz',
];

const INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://yewtu.be',
  'https://invidious.nerdvpn.de',
];

const SEARCH_TIMEOUT_MS = 8000;
const WEB_RACE_TIMEOUT_MS = 3200;

const searchCache = new Map();
const relatedRawCache = new Map();
const suggestCache = new Map();
let moodRotationCursor = 0;

const HANGUL_RE = /[가-힣]/;
const KANA_RE = /[ぁ-んァ-ヶー]/;

// 가사/모음/유통사 등 실제 아티스트가 아닌 중계 채널 패턴
const AGGREGATOR_CHANNEL_RE = /(nn\s*music|jaeguchi|shadowbyyoongi|lemoring|zaty\s*farhani|behind\s*the\s*prestige|color\s*coded|1thek|stone\s*music|music&new|smtown|hybe|jyp|yg\s*ent|starship|cube|genie|bugs|melon|dingo|mnet|kbs|sbs|mbc|the\s*k-?pop|studio\s*choom|it'?s\s*live|lyrics?|lyric\s*video|official\s*lyrics|vevo|clouds|records|entertainment|원더케이|스톤뮤직|딩고|가사|자막|플리|플레이리스트|모음|노래)/i;

// 음악 라디오에서 제외할 비음악/모음집/티저 패턴
const NON_TRACK_TITLE_RE = /\b(teaser|trailer|reaction|interview|behind\s*the\s*scenes|making\s*film|shorts|playlist|compilation|megamix|medley|1\s*hour|2\s*hours)\b|(티저|예고|리액션|인터뷰|비하인드|메이킹|플레이리스트|플리|모음|메들리|노동요|1시간|2시간)/i;
const LIVE_OR_VARIANT_RE = /\b(live|performance|remix|sped\s*up|slowed|reverb|cover|karaoke|instrumental|inst\.?|mr\b|acoustic|fancam)\b|(라이브|직캠|커버|리믹스|반주|노래방)/i;

// 언어·분위기별 순환 발견 쿼리 (별 버튼 새로고침 시마다 새로운 유사 분위기 곡 확보)
const KO_BALLAD_INDIE_QUERIES = [
  '한국 인디 감성 노래 lyrics',
  '잔잔한 한국 발라드 가사',
  '새벽 감성 한국 노래 가사',
  '국내 인디 밴드 노래 가사',
  '한국 감성 R&B 노래 가사',
  '서정적인 한국 노래 가사',
];

const KO_POP_QUERIES = [
  '케이팝 인기곡 color coded lyrics',
  '최신 한국 노래 가사 lyrics',
  'kpop lyrics 가사',
  '트렌디 한국 팝 노래 가사',
];

const JA_MOOD_QUERIES = [
  'jpop lyrics 가사',
  '일본 감성 노래 가사',
  'j-rock lyrics',
  'japanese indie song lyrics',
];

const EN_MOOD_QUERIES = [
  'indie pop lyrics',
  'chill pop songs lyrics',
  'pop music official lyrics',
  'r&b soul lyrics',
];

const KO_BALLAD_HINT_RE = /(어른|밤|새벽|이별|사랑|꿈|기억|하루|겨울|가을|비|혼자|마음|위로|눈물|그리|발라드|인디|어쿠스틱)/;

function formatSeconds(sec) {
  if (!sec || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function parseDurationToSeconds(text) {
  if (!text || typeof text !== 'string') return 0;
  const parts = text.split(':').map((n) => parseInt(n, 10));
  if (parts.some((n) => isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function detectTrackLang(track) {
  const combined = `${track?.title || ''} ${track?.artist || ''}`;
  if (HANGUL_RE.test(combined)) return 'ko';
  if (KANA_RE.test(combined)) return 'ja';
  if (/[a-zA-Z]{3,}/.test(combined)) return 'en';
  return 'other';
}

export function extractCanonicalArtist(title = '', channelName = '') {
  const cleanedTitle = (title || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let extracted = '';

  const dashMatch = cleanedTitle.match(/^(.+?)\s+(?:-|–|—|_)\s+.+$/);
  if (dashMatch && dashMatch[1]) {
    extracted = dashMatch[1];
  } else {
    const quoteMatch =
      cleanedTitle.match(/^([^'‘"“]{2,40}?)\s*['‘][^'’]{2,}['’]/) ||
      cleanedTitle.match(/^([^'‘"“]{2,40}?)\s*["“][^"”]{2,}["”]/);
    if (quoteMatch && quoteMatch[1]) {
      extracted = quoteMatch[1];
    }
  }

  if (extracted) {
    const cleanExtracted = extracted
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\b(official|mv|m\/v|live|video|audio|full\s*song|cover|watch)\b/gi, ' ')
      .replace(/[^a-zA-Z0-9가-힣ぁ-んァ-ヶー\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    if (
      cleanExtracted.length >= 2 &&
      cleanExtracted.length <= 26 &&
      !AGGREGATOR_CHANNEL_RE.test(cleanExtracted)
    ) {
      return cleanExtracted;
    }
  }

  const cleanChannel = (channelName || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*Official$/i, '')
    .replace(/\s*VEVO$/i, '')
    .trim();

  if (
    !cleanChannel ||
    cleanChannel === '알 수 없는 아티스트' ||
    AGGREGATOR_CHANNEL_RE.test(cleanChannel)
  ) {
    return '';
  }

  return cleanChannel
    .toLowerCase()
    .replace(/[^a-z0-9가-힣ぁ-んァ-ヶー\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDisplayArtist(title = '', channelName = '') {
  const cleanedTitle = (title || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const dashMatch = cleanedTitle.match(/^(.+?)\s+(?:-|–|—|_)\s+.+$/);
  if (dashMatch?.[1]) {
    const cand = dashMatch[1].replace(/\([^)]*\)/g, '').trim();
    if (cand.length >= 2 && cand.length <= 26 && !AGGREGATOR_CHANNEL_RE.test(cand)) {
      return cand;
    }
  }

  const quoteMatch =
    cleanedTitle.match(/^([^'‘"“]{2,35}?)\s*['‘][^'’]{2,}['’]/) ||
    cleanedTitle.match(/^([^'‘"“]{2,35}?)\s*["“][^"”]{2,}["”]/);
  if (quoteMatch?.[1]) {
    const cand = quoteMatch[1].replace(/\([^)]*\)/g, '').trim();
    if (cand.length >= 2 && cand.length <= 26 && !AGGREGATOR_CHANNEL_RE.test(cand)) {
      return cand;
    }
  }

  const cleanChannel = (channelName || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*Official$/i, '')
    .replace(/\s*VEVO$/i, '')
    .trim();

  if (
    cleanChannel &&
    cleanChannel !== '알 수 없는 아티스트' &&
    !AGGREGATOR_CHANNEL_RE.test(cleanChannel)
  ) {
    return cleanChannel;
  }
  return '';
}

export function extractCoreSongTitle(title) {
  if (!title) return '';
  let cleaned = title
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/\([^)]*\)/g, ' ');

  const slashParts = cleaned.split(/\s*(?:\||｜|\/)\s*/).filter(Boolean);
  if (slashParts.length > 1) {
    cleaned =
      slashParts.find(
        (p) =>
          !/^(lyrics?|가사|자막|발음|해석|official|mv|m\/v|live|audio|vevo|color\s*coded)$/i.test(
            p.trim()
          )
      ) || slashParts[0];
  }

  const quoteMatch =
    cleaned.match(/['‘]([^'’]{2,})['’]/) || cleaned.match(/["“]([^"”]{2,})["”]/);
  if (quoteMatch?.[1]) {
    cleaned = quoteMatch[1];
  } else if (cleaned.includes(' - ')) {
    const parts = cleaned.split(/\s+-\s+/);
    const right = parts.slice(1).join(' ').trim();
    if (
      right &&
      !/^(official|music\s*video|mv|m\/v|lyrics?|audio|live|performance|visualizer)$/i.test(right)
    ) {
      cleaned = right;
    } else {
      cleaned = parts[0];
    }
  }

  cleaned = cleaned
    .toLowerCase()
    .replace(/\b(feat\.?|ft\.?|prod\.?)\b.*$/g, ' ')
    .replace(
      /\b(official|music\s*video|video|mv|m\/v|lyrics?|lyric|visualizer|audio|live|performance|session|acoustic|ver\.?|version|hd|4k|color\s*coded|full\s*song|remix|sped\s*up|slowed)\b/g,
      ' '
    )
    .replace(/(가사|발음|해석|자막|뮤비|뮤직비디오|라이브|직캠|공식)/g, ' ');

  return cleaned.replace(/[^a-z0-9가-힣ぁ-んァ-ヶー]/g, '').trim();
}

function diceSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const map = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const cnt = map.get(bg) || 0;
    if (cnt > 0) {
      overlap += 1;
      map.set(bg, cnt - 1);
    }
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

export function isSameCoreTitle(coreA, coreB) {
  if (!coreA || !coreB) return false;
  if (coreA === coreB) return true;

  const shorter = coreA.length <= coreB.length ? coreA : coreB;
  const longer = coreA.length <= coreB.length ? coreB : coreA;
  const ratio = shorter.length / longer.length;

  const hasHangul = HANGUL_RE.test(shorter);
  if (hasHangul && shorter.length >= 4 && longer.includes(shorter) && ratio >= 0.65) {
    return true;
  }
  if (!hasHangul && shorter.length >= 5 && longer.includes(shorter) && ratio >= 0.6) {
    return true;
  }
  if (shorter.length >= 5 && diceSimilarity(coreA, coreB) >= 0.84) {
    return true;
  }
  return false;
}

function isTitleInExcludedList(coreTitle, excludedCoreList) {
  if (!coreTitle || coreTitle.length < 2) return false;
  for (const ex of excludedCoreList) {
    if (isSameCoreTitle(coreTitle, ex)) return true;
  }
  return false;
}

function raceFirstSuccess(tasks, timeoutMs = WEB_RACE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    if (!tasks || tasks.length === 0) {
      resolve(null);
      return;
    }

    let settled = false;
    let remaining = tasks.length;
    const controllers = tasks.map(() => new AbortController());

    tasks.forEach((taskFn, idx) => {
      const controller = controllers[idx];
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      Promise.resolve()
        .then(() => taskFn(controller.signal))
        .then((res) => {
          clearTimeout(timer);
          if (!settled && Array.isArray(res) && res.length > 0) {
            settled = true;
            controllers.forEach((c, i) => {
              if (i !== idx) c.abort();
            });
            resolve(res);
            return;
          }
          remaining -= 1;
          if (!settled && remaining === 0) resolve(null);
        })
        .catch(() => {
          clearTimeout(timer);
          remaining -= 1;
          if (!settled && remaining === 0) resolve(null);
        });
    });
  });
}

function normalizePipedItems(items) {
  if (!Array.isArray(items)) return [];
  const tracks = [];
  const seen = new Set();

  for (const item of items) {
    if (item.type && item.type !== 'stream') continue;
    if (!item.url || !item.duration || item.duration <= 0) continue;
    const match = item.url.match(/[?&]v=([^&]+)/);
    const videoID = match ? match[1] : null;
    if (!videoID || seen.has(videoID)) continue;

    seen.add(videoID);
    tracks.push({
      videoID,
      title: item.title || '제목 없음',
      artist: item.uploaderName || '알 수 없는 아티스트',
      thumbnailURL: `https://i.ytimg.com/vi/${videoID}/hqdefault.jpg`,
      durationText: formatSeconds(item.duration),
      durationSec: item.duration,
    });
  }
  return tracks;
}

function normalizeInvidiousItems(items) {
  if (!Array.isArray(items)) return [];
  const tracks = [];
  const seen = new Set();

  for (const item of items) {
    if (item.type && item.type !== 'video') continue;
    const videoID = item.videoId;
    const dur = item.lengthSeconds || 0;
    if (!videoID || dur <= 0 || seen.has(videoID)) continue;

    seen.add(videoID);
    tracks.push({
      videoID,
      title: item.title || '제목 없음',
      artist: item.author || '알 수 없는 아티스트',
      thumbnailURL: `https://i.ytimg.com/vi/${videoID}/hqdefault.jpg`,
      durationText: formatSeconds(dur),
      durationSec: dur,
    });
  }
  return tracks;
}

async function searchWebParallel(query) {
  const encoded = encodeURIComponent(query);

  const tasks = [
    ...PIPED_INSTANCES.map((baseUrl) => async (signal) => {
      const res = await authfetch(`${baseUrl}/search?q=${encoded}&filter=videos`, { signal });
      if (!res.ok) return null;
      const data = await res.json();
      return normalizePipedItems(data?.items);
    }),
    ...INVIDIOUS_INSTANCES.map((baseUrl) => async (signal) => {
      const res = await authfetch(`${baseUrl}/api/v1/search?q=${encoded}&type=video`, { signal });
      if (!res.ok) return null;
      const data = await res.json();
      return normalizeInvidiousItems(data);
    }),
  ];

  return raceFirstSuccess(tasks, WEB_RACE_TIMEOUT_MS);
}

function getWebFallbackTracks(query) {
  const encoded = encodeURIComponent(query);
  return [1, 2, 3, 4, 5].map((num) => ({
    videoID: `offline_${encoded}_${num}`,
    title: `[오프라인 샘플 ${num}] ${query}`,
    artist: '네트워크 확인 필요',
    thumbnailURL: `https://picsum.photos/seed/${encoded}_${num}/320/180`,
    durationText: `3:${10 + num}`,
  }));
}

export async function searchTracks(query) {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];

  const cacheKey = trimmed.toLowerCase();
  if (searchCache.has(cacheKey)) {
    return searchCache.get(cacheKey);
  }

  if (Platform.OS === 'web') {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const apiRes = await authfetch(
        `/api/youtube?action=search&q=${encodeURIComponent(trimmed)}`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (apiRes.ok) {
        const data = await apiRes.json();
        if (Array.isArray(data?.tracks) && data.tracks.length > 0) {
          searchCache.set(cacheKey, data.tracks);
          return data.tracks;
        }
      }
    } catch {}

    const webTracks = await searchWebParallel(trimmed);
    if (webTracks && webTracks.length > 0) {
      searchCache.set(cacheKey, webTracks);
      return webTracks;
    }
    return getWebFallbackTracks(trimmed);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);

  try {
    const response = await authfetch(SEARCH_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': 'ko-KR,ko;q=0.9',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20260201.00.00',
            hl: 'ko',
            gl: 'KR',
          },
        },
        query: trimmed,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`유튜브 검색 서버 응답 오류 (HTTP ${response.status})`);
    }

    const data = await response.json();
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

      if (Array.isArray(node)) {
        node.forEach(traverse);
      } else {
        Object.values(node).forEach(traverse);
      }
    }

    traverse(data);
    if (tracks.length > 0) {
      searchCache.set(cacheKey, tracks);
    }
    return tracks;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('검색 시간이 초과되었습니다. 네트워크 상태를 확인해 주세요.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchRawRelatedForVideo(videoID) {
  if (!videoID || videoID.startsWith('offline_')) return [];
  if (relatedRawCache.has(videoID)) {
    return relatedRawCache.get(videoID);
  }

  let rawCandidates = null;

  if (Platform.OS === 'web') {
    const vid = encodeURIComponent(videoID);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const apiRes = await authfetch(`/api/youtube?action=related&videoId=${vid}`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (apiRes.ok) {
        const data = await apiRes.json();
        if (Array.isArray(data?.tracks) && data.tracks.length > 0) {
          rawCandidates = data.tracks;
        }
      }
    } catch {}

    if (!rawCandidates) {
      const tasks = [
        ...PIPED_INSTANCES.map((baseUrl) => async (signal) => {
          const res = await authfetch(`${baseUrl}/streams/${vid}`, { signal });
          if (!res.ok) return null;
          const data = await res.json();
          return normalizePipedItems(data?.relatedStreams);
        }),
        ...INVIDIOUS_INSTANCES.map((baseUrl) => async (signal) => {
          const res = await authfetch(`${baseUrl}/api/v1/videos/${vid}`, { signal });
          if (!res.ok) return null;
          const data = await res.json();
          return normalizeInvidiousItems(data?.recommendedVideos);
        }),
      ];

      rawCandidates = await raceFirstSuccess(tasks, 3600);
    }
  } else {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6500);
    try {
      const response = await authfetch(NEXT_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept-Language': 'ko-KR,ko;q=0.9',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'WEB',
              clientVersion: '2.20260201.00.00',
              hl: 'ko',
              gl: 'KR',
            },
          },
          videoId: videoID,
          playlistId: `RD${videoID}`,
        }),
        signal: controller.signal,
      });

      if (response.ok) {
        const data = await response.json();
        const mixTracks = [];
        const compactTracks = [];

        function traverse(node) {
          if (!node || typeof node !== 'object') return;

          if (node.playlistPanelVideoRenderer) {
            const r = node.playlistPanelVideoRenderer;
            const vid = r.videoId;
            const durationText = r.lengthText?.simpleText;
            if (vid && durationText) {
              mixTracks.push({
                videoID: vid,
                title: r.title?.simpleText || r.title?.runs?.[0]?.text || '제목 없음',
                artist:
                  r.shortBylineText?.runs?.[0]?.text ||
                  r.longBylineText?.runs?.[0]?.text ||
                  '알 수 없는 아티스트',
                thumbnailURL: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
                durationText,
              });
            }
            return;
          }

          if (node.compactVideoRenderer) {
            const r = node.compactVideoRenderer;
            const vid = r.videoId;
            const durationText = r.lengthText?.simpleText;
            if (vid && durationText) {
              compactTracks.push({
                videoID: vid,
                title: r.title?.simpleText || r.title?.runs?.[0]?.text || '제목 없음',
                artist:
                  r.shortBylineText?.runs?.[0]?.text ||
                  r.longBylineText?.runs?.[0]?.text ||
                  '알 수 없는 아티스트',
                thumbnailURL: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
                durationText,
              });
            }
            return;
          }

          if (Array.isArray(node)) {
            node.forEach(traverse);
          } else {
            Object.values(node).forEach(traverse);
          }
        }

        traverse(data);
        rawCandidates =
          mixTracks.length >= 5
            ? [...mixTracks, ...compactTracks]
            : [...compactTracks, ...mixTracks];
      }
    } catch {
      rawCandidates = null;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  if (rawCandidates && rawCandidates.length > 0) {
    relatedRawCache.set(videoID, rawCandidates);
    return rawCandidates;
  }
  return [];
}

function interleaveByArtist(entries) {
  const remaining = [...entries];
  const result = [];
  let lastArtist = '';

  while (remaining.length > 0) {
    let pickIdx = remaining.findIndex((e) => !e.artistKey || e.artistKey !== lastArtist);
    if (pickIdx < 0) pickIdx = 0;
    const [picked] = remaining.splice(pickIdx, 1);
    result.push(picked.track);
    lastArtist = picked.artistKey || '';
  }
  return result;
}

function curateDiverseCandidates(
  rawCandidates,
  anchorTrack,
  limit,
  excludeIds = new Set(),
  excludeTitles = new Set(),
  { preferFresh = false, maxPerArtist = 2 } = {}
) {
  const anchorLang = detectTrackLang(anchorTrack);
  const anchorIsVariant = LIVE_OR_VARIANT_RE.test(anchorTrack?.title || '');
  const anchorCore = extractCoreSongTitle(anchorTrack?.title || '');
  const anchorArtistKey = extractCanonicalArtist(anchorTrack?.title, anchorTrack?.artist);

  const seenIds = new Set([anchorTrack.videoID, ...excludeIds]);
  const excludedCoreList = [
    ...(anchorCore ? [anchorCore] : []),
    ...Array.from(excludeTitles).filter((t) => typeof t === 'string' && t.length >= 2),
  ];

  const scored = [];
  for (let idx = 0; idx < rawCandidates.length; idx += 1) {
    const item = rawCandidates[idx];
    if (!item?.videoID || item.videoID.startsWith('offline_') || seenIds.has(item.videoID)) {
      continue;
    }
    seenIds.add(item.videoID);

    const durSec = item.durationSec || parseDurationToSeconds(item.durationText);
    if ((durSec > 0 && durSec < 55) || durSec > 660) continue;
    if (NON_TRACK_TITLE_RE.test(item.title || '')) continue;

    const coreTitle = extractCoreSongTitle(item.title);
    if (isTitleInExcludedList(coreTitle, excludedCoreList)) continue;

    const itemLang = detectTrackLang(item);
    const artistKey = extractCanonicalArtist(item.title, item.artist);
    const isVariant = LIVE_OR_VARIANT_RE.test(item.title || '');

    let score = 100 - Math.min(idx, 60) * 0.35;

    if (anchorLang === 'ko') {
      if (itemLang === 'ko') score += 55;
      else if (itemLang === 'en') score -= 32;
      else if (itemLang === 'ja') score -= 20;
    } else if (anchorLang === 'ja') {
      if (itemLang === 'ja') score += 50;
      else if (itemLang === 'ko') score -= 10;
    } else if (anchorLang === 'en') {
      if (itemLang === 'en') score += 25;
    }

    if (!anchorIsVariant && isVariant) score -= 22;
    if (anchorArtistKey && artistKey && artistKey === anchorArtistKey) score -= 10;

    score += Math.random() * (preferFresh ? 30 : 12);

    scored.push({ track: item, coreTitle, artistKey, score });
  }

  scored.sort((a, b) => b.score - a.score);

  const accepted = [];
  const overflowByArtist = [];
  const acceptedCoreTitles = [...excludedCoreList];
  const artistCounts = new Map();

  for (const entry of scored) {
    if (isTitleInExcludedList(entry.coreTitle, acceptedCoreTitles)) continue;

    const curArtistCount = entry.artistKey ? artistCounts.get(entry.artistKey) || 0 : 0;
    if (entry.artistKey && curArtistCount >= maxPerArtist) {
      overflowByArtist.push(entry);
      continue;
    }

    if (entry.coreTitle) acceptedCoreTitles.push(entry.coreTitle);
    if (entry.artistKey) artistCounts.set(entry.artistKey, curArtistCount + 1);
    accepted.push(entry);

    if (accepted.length >= limit) break;
  }

  if (accepted.length < limit && overflowByArtist.length > 0) {
    for (const entry of overflowByArtist) {
      if (accepted.length >= limit) break;
      if (isTitleInExcludedList(entry.coreTitle, acceptedCoreTitles)) continue;
      const curCount = entry.artistKey ? artistCounts.get(entry.artistKey) || 0 : 0;
      if (entry.artistKey && curCount >= maxPerArtist + 1) continue;

      if (entry.coreTitle) acceptedCoreTitles.push(entry.coreTitle);
      if (entry.artistKey) artistCounts.set(entry.artistKey, curCount + 1);
      accepted.push(entry);
    }
  }

  return interleaveByArtist(accepted);
}

function pickDiverseHopSeeds(pool, anchorTrack, maxSeeds = 2, preferFresh = false) {
  const anchorLang = detectTrackLang(anchorTrack);
  const valid = pool.filter((t) => {
    if (!t?.videoID || t.videoID === anchorTrack.videoID || t.videoID.startsWith('offline_')) {
      return false;
    }
    const dur = t.durationSec || parseDurationToSeconds(t.durationText);
    if ((dur > 0 && dur < 55) || dur > 660) return false;
    if (NON_TRACK_TITLE_RE.test(t.title || '')) return false;
    return true;
  });

  const sameLang = valid.filter((t) => detectTrackLang(t) === anchorLang);
  const otherLang = valid.filter((t) => detectTrackLang(t) !== anchorLang);
  const shuffle = (arr) => [...arr].sort(() => Math.random() - 0.5);
  const ordered = preferFresh
    ? [...shuffle(sameLang), ...shuffle(otherLang)]
    : [...sameLang, ...otherLang];

  const seeds = [];
  const usedIds = new Set();
  const usedArtists = new Set();

  for (const cand of ordered) {
    if (seeds.length >= maxSeeds) break;
    if (usedIds.has(cand.videoID)) continue;
    const aKey = extractCanonicalArtist(cand.title, cand.artist);
    if (aKey && usedArtists.has(aKey)) continue;

    usedIds.add(cand.videoID);
    if (aKey) usedArtists.add(aKey);
    seeds.push(cand);
  }
  return seeds;
}

function pickRotatingMoodQueries(anchorTrack, anchorLang, count = 2) {
  let pool;
  if (anchorLang === 'ko') {
    pool = KO_BALLAD_HINT_RE.test(anchorTrack?.title || '')
      ? KO_BALLAD_INDIE_QUERIES
      : [...KO_POP_QUERIES, ...KO_BALLAD_INDIE_QUERIES];
  } else if (anchorLang === 'ja') {
    pool = JA_MOOD_QUERIES;
  } else {
    pool = EN_MOOD_QUERIES;
  }

  const picked = [];
  for (let i = 0; i < count; i += 1) {
    const q = pool[(moodRotationCursor + i) % pool.length];
    if (q && !picked.includes(q)) picked.push(q);
  }
  moodRotationCursor = (moodRotationCursor + 1) % pool.length;
  return picked;
}

// 앵커 고정 + 저부하 2-hop + 분위기 순환 폴백 + 완화 보장 (0곡 방지)
export async function getRelatedTracks(
  anchorTrack,
  limit = 25,
  excludeIds = new Set(),
  { preferFresh = false, excludeTitles = new Set(), hardExcludeIds = new Set() } = {}
) {
  if (!anchorTrack?.videoID || anchorTrack.videoID.startsWith('offline_')) return [];

  const anchorLang = detectTrackLang(anchorTrack);
  const firstRaw = await fetchRawRelatedForVideo(anchorTrack.videoID);
  const combinedRaw = [];

  // 1단계: 공개 서버 과부하를 막기 위해 2-hop 시드는 최대 2곡만 병렬 확장
  const hopSeeds = pickDiverseHopSeeds(firstRaw, anchorTrack, 2, preferFresh);
  let hopRaw = [];
  if (hopSeeds.length > 0) {
    const hopLists = await Promise.all(hopSeeds.map((t) => fetchRawRelatedForVideo(t.videoID)));
    hopRaw = hopLists.flat();
  }

  if (preferFresh) {
    combinedRaw.push(...hopRaw, ...firstRaw);
  } else {
    combinedRaw.push(...firstRaw, ...hopRaw);
  }

  let curated = curateDiverseCandidates(
    combinedRaw,
    anchorTrack,
    limit,
    excludeIds,
    excludeTitles,
    { preferFresh, maxPerArtist: 2 }
  );

  // 2단계: 목표 수량(20곡)에 미달하면 [유사 아티스트 + 언어/분위기 순환 쿼리]를 함께 검색해 고갈 원천 차단
  if (curated.length < limit) {
    const querySet = [];
    const pushQ = (q) => {
      if (q && !querySet.includes(q)) querySet.push(q);
    };

    // 1-hop/2-hop에서 발견된 앵커와 다른 유사 아티스트 1명 + 앵커 아티스트 1명
    const discoveredArtists = [];
    const seenArtistNorm = new Set();
    const registerArtist = (track) => {
      if (!track) return;
      if (anchorLang === 'ko' && detectTrackLang(track) !== 'ko') return;
      const disp = extractDisplayArtist(track.title, track.artist);
      const norm = disp.toLowerCase();
      if (disp && !seenArtistNorm.has(norm)) {
        seenArtistNorm.add(norm);
        discoveredArtists.push(disp);
      }
    };

    [...firstRaw, ...hopRaw].sort(() => Math.random() - 0.5).forEach(registerArtist);
    registerArtist(anchorTrack);

    if (discoveredArtists[0]) {
      pushQ(
        anchorLang === 'ko'
          ? `${discoveredArtists[0]} lyrics`
          : `${discoveredArtists[0]} audio`
      );
    }

    // 아티스트 곡이 적거나 새로고침일 때도 항상 새 곡이 채워지도록 분위기 순환 쿼리 2개 추가
    pickRotatingMoodQueries(anchorTrack, anchorLang, 2).forEach(pushQ);

    const fallbackLists = await Promise.all(
      querySet.slice(0, 3).map((q) => searchTracks(q).catch(() => []))
    );
    combinedRaw.push(...fallbackLists.flat());

    curated = curateDiverseCandidates(
      combinedRaw,
      anchorTrack,
      limit,
      excludeIds,
      excludeTitles,
      { preferFresh: true, maxPerArtist: 2 }
    );
  }

  // 3단계: 과거 스킵 이력 누적 때문에 여전히 부족할 경우, 방금 지운 대기열(hardExcludeIds)만 제외하고 재선별
  if (curated.length < Math.min(limit, 12) && combinedRaw.length > 0) {
    const relaxedIds = new Set([anchorTrack.videoID, ...hardExcludeIds]);
    const relaxed = curateDiverseCandidates(
      combinedRaw,
      anchorTrack,
      limit,
      relaxedIds,
      new Set([extractCoreSongTitle(anchorTrack.title)].filter(Boolean)),
      { preferFresh: true, maxPerArtist: 2 }
    );
    if (relaxed.length > curated.length) {
      curated = relaxed;
    }
  }

  return curated.slice(0, limit);
}

export async function getSearchSuggestions(query) {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];

  const cacheKey = trimmed.toLowerCase();
  if (suggestCache.has(cacheKey)) {
    return suggestCache.get(cacheKey);
  }

  if (Platform.OS === 'web') {
    const encoded = encodeURIComponent(trimmed);
    try {
      const apiRes = await authfetch(`/api/youtube?action=suggest&q=${encoded}`);
      if (apiRes.ok) {
        const data = await apiRes.json();
        if (Array.isArray(data?.suggestions) && data.suggestions.length > 0) {
          suggestCache.set(cacheKey, data.suggestions);
          return data.suggestions;
        }
      }
    } catch {}

    const tasks = PIPED_INSTANCES.map((baseUrl) => async (signal) => {
      const res = await authfetch(`${baseUrl}/suggestions?query=${encoded}`, { signal });
      if (!res.ok) return null;
      const list = await res.json();
      return Array.isArray(list) ? list.slice(0, 6) : null;
    });

    const result = await raceFirstSuccess(tasks, 1800);
    if (result) {
      suggestCache.set(cacheKey, result);
      return result;
    }
    return [];
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);

  try {
    const res = await authfetch(`${SUGGEST_ENDPOINT}${encodeURIComponent(trimmed)}`, {
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data?.[1]) ? data[1].slice(0, 6) : [];
    if (list.length > 0) suggestCache.set(cacheKey, list);
    return list;
  } catch {
    return [];
  } finally {
    clearTimeout(timeoutId);
  }
}