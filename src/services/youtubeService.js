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
const WEB_RACE_TIMEOUT_MS = 2800;

const searchCache = new Map();
const relatedRawCache = new Map();
const suggestCache = new Map();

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

export function extractCoreSongTitle(title) {
  if (!title) return '';
  let cleaned = title
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(official|music\s*video|mv|m\/v|lyrics?|audio|live|ver\.?|feat\.?.*|ft\.?.*)\b/g, ' ');
  if (cleaned.includes(' - ')) {
    cleaned = cleaned.split(' - ').slice(1).join(' ');
  }
  return cleaned.replace(/[^a-z0-9가-힣]/g, '').trim();
}

function isSameSong(seedTitle, candidateTitle) {
  const a = extractCoreSongTitle(seedTitle);
  const b = extractCoreSongTitle(candidateTitle);
  if (a.length < 3 || b.length < 3) return false;
  return a === b || a.includes(b) || b.includes(a);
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
      const res = await fetch(`${baseUrl}/search?q=${encoded}&filter=videos`, { signal });
      if (!res.ok) return null;
      const data = await res.json();
      return normalizePipedItems(data?.items);
    }),
    ...INVIDIOUS_INSTANCES.map((baseUrl) => async (signal) => {
      const res = await fetch(`${baseUrl}/api/v1/search?q=${encoded}&type=video`, { signal });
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
    const response = await fetch(SEARCH_ENDPOINT, {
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
    const tasks = [
      ...PIPED_INSTANCES.map((baseUrl) => async (signal) => {
        const res = await fetch(`${baseUrl}/streams/${vid}`, { signal });
        if (!res.ok) return null;
        const data = await res.json();
        return normalizePipedItems(data?.relatedStreams);
      }),
      ...INVIDIOUS_INSTANCES.map((baseUrl) => async (signal) => {
        const res = await fetch(`${baseUrl}/api/v1/videos/${vid}`, { signal });
        if (!res.ok) return null;
        const data = await res.json();
        return normalizeInvidiousItems(data?.recommendedVideos);
      }),
    ];

    rawCandidates = await raceFirstSuccess(tasks, 3200);
  } else {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6500);
    try {
      const response = await fetch(NEXT_ENDPOINT, {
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
                artist: r.shortBylineText?.runs?.[0]?.text || r.longBylineText?.runs?.[0]?.text || '알 수 없는 아티스트',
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
                artist: r.shortBylineText?.runs?.[0]?.text || r.longBylineText?.runs?.[0]?.text || '알 수 없는 아티스트',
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

function filterRelatedCandidates(candidates, seedTrack, limit, excludeIds = new Set()) {
  const seen = new Set([seedTrack.videoID, ...excludeIds]);
  const seenTitles = new Set();
  const seedCore = extractCoreSongTitle(seedTrack.title);
  if (seedCore.length >= 3) seenTitles.add(seedCore);

  const primary = [];
  const secondary = [];

  for (const item of candidates) {
    if (!item?.videoID || seen.has(item.videoID)) continue;
    seen.add(item.videoID);

    const core = extractCoreSongTitle(item.title);
    if (isSameSong(seedTrack.title, item.title)) continue;
    if (core.length >= 3 && seenTitles.has(core)) continue;
    if (core.length >= 3) seenTitles.add(core);

    const durSec = item.durationSec || parseDurationToSeconds(item.durationText);
    const isLong = durSec > 1200;

    if (!isLong) {
      primary.push(item);
    } else {
      secondary.push(item);
    }
  }

  return [...primary, ...secondary].slice(0, limit);
}

// 다중 홉(Multi-hop) 추천곡 조회: 1차 결과가 기존 대기열과 겹쳐 부족해도 2차 연관 곡으로 병렬 확장
export async function getRelatedTracks(
  seedTrack,
  limit = 25,
  excludeIds = new Set(),
  { preferFresh = false } = {}
) {
  if (!seedTrack?.videoID || seedTrack.videoID.startsWith('offline_')) return [];

  const firstRaw = await fetchRawRelatedForVideo(seedTrack.videoID);
  let collected = filterRelatedCandidates(firstRaw, seedTrack, limit, excludeIds);

  // 1차 결과가 부족하거나 새로고침(preferFresh)이면 1차 후보/원본에서 시드 3곡을 뽑아 2차 병렬 확장
  if (collected.length < limit || preferFresh) {
    const seedPool = collected.length > 0 ? collected : firstRaw;
    const shuffledPool = [...seedPool]
      .filter((t) => t?.videoID && t.videoID !== seedTrack.videoID)
      .sort(() => Math.random() - 0.5);

    const hopSeeds = [];
    for (const cand of shuffledPool) {
      if (hopSeeds.length >= 3) break;
      if (!hopSeeds.some((x) => x.videoID === cand.videoID)) {
        hopSeeds.push(cand);
      }
    }

    if (hopSeeds.length > 0) {
      const hopRawLists = await Promise.all(
        hopSeeds.map((t) => fetchRawRelatedForVideo(t.videoID))
      );
      const hopFlattened = hopRawLists.flat();
      // 새로고침일 때는 2차 확장 곡들을 앞쪽으로 섞어 완전히 새로운 구성 우선 배치
      const mergedRaw = preferFresh
        ? [...hopFlattened.sort(() => Math.random() - 0.5), ...firstRaw]
        : [...firstRaw, ...hopFlattened];
      collected = filterRelatedCandidates(mergedRaw, seedTrack, limit, excludeIds);
    }
  }

  // 그래도 부족할 경우 아티스트 기반 음악 검색으로 보충
  if (collected.length < limit && seedTrack.artist) {
    const cleanArtist = seedTrack.artist.replace(/ - Topic$/i, '').trim();
    if (cleanArtist && cleanArtist !== '알 수 없는 아티스트') {
      const artistTracks = await searchTracks(`${cleanArtist} music`).catch(() => []);
      const combined = [...collected, ...artistTracks];
      collected = filterRelatedCandidates(combined, seedTrack, limit, excludeIds);
    }
  }

  return collected.slice(0, limit);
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
    const tasks = PIPED_INSTANCES.map((baseUrl) => async (signal) => {
      const res = await fetch(`${baseUrl}/suggestions?query=${encoded}`, { signal });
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
    const res = await fetch(`${SUGGEST_ENDPOINT}${encodeURIComponent(trimmed)}`, {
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