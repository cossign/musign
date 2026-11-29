import { Platform } from 'react-native';

const SEARCH_ENDPOINT = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
const SUGGEST_ENDPOINT = 'https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=ko&gl=KR&q=';
const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.private.coffee',
];
const SEARCH_TIMEOUT_MS = 8000;
const SUGGEST_TIMEOUT_MS = 3000;

function formatSeconds(sec) {
  if (!sec || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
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

async function searchViaPiped(query) {
  for (const baseUrl of PIPED_INSTANCES) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(
        `${baseUrl}/search?q=${encodeURIComponent(query)}&filter=videos`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (!res.ok) continue;

      const data = await res.json();
      const items = Array.isArray(data?.items) ? data.items : [];
      const tracks = [];
      const seen = new Set();

      for (const item of items) {
        if (item.type !== 'stream' || !item.url || !item.duration || item.duration <= 0) continue;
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
        });
      }

      if (tracks.length > 0) return tracks;
    } catch {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function searchTracks(query) {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];

  // PC 웹 브라우저는 CORS가 허용된 Piped API로 실제 유튜브 검색 수행
  if (Platform.OS === 'web') {
    const webTracks = await searchViaPiped(trimmed);
    return webTracks || getWebFallbackTracks(trimmed);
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

export async function getSearchSuggestions(query) {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];

  if (Platform.OS === 'web') {
    for (const baseUrl of PIPED_INSTANCES) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      try {
        const res = await fetch(
          `${baseUrl}/suggestions?query=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal }
        );
        clearTimeout(timer);
        if (!res.ok) continue;
        const list = await res.json();
        if (Array.isArray(list) && list.length > 0) return list.slice(0, 6);
      } catch {
        clearTimeout(timer);
      }
    }
    return [];
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), SUGGEST_TIMEOUT_MS);

  try {
    const res = await fetch(`${SUGGEST_ENDPOINT}${encodeURIComponent(trimmed)}`, {
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.[1]) ? data[1].slice(0, 6) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timeoutId);
  }
}