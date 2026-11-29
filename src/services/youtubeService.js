const SEARCH_ENDPOINT = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
const REQUEST_TIMEOUT_MS = 10000;

export async function searchTracks(query) {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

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

        // 라이브 스트리밍 및 중복 ID 제외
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