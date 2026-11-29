const SEARCH_ENDPOINT = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
const PLAYER_ENDPOINT = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
const VISITOR_ENDPOINT = 'https://www.youtube.com/sw.js_data';

let cachedVisitorData = null;

// 유튜브 정상 세션 식별자(visitorData) 발급
async function getVisitorData() {
  if (cachedVisitorData) return cachedVisitorData;
  try {
    const res = await fetch(VISITOR_ENDPOINT, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      },
    });
    const text = await res.text();
    const cleaned = text.replace(/^\)\]\}'\s*/, '');
    const json = JSON.parse(cleaned);
    const visitorData = json?.[0]?.[2]?.[0]?.[0]?.[13];
    if (visitorData) {
      cachedVisitorData = visitorData;
      return visitorData;
    }
  } catch (e) {
    // 발급 실패 시 무시하고 진행
  }
  return undefined;
}

export async function searchTracks(query) {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const visitorData = await getVisitorData();

  const response = await fetch(SEARCH_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20260101.00.00',
          hl: 'ko',
          gl: 'KR',
          ...(visitorData ? { visitorData } : {}),
        },
      },
      query: trimmed,
    }),
  });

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
}

async function fetchPlayerData(videoID, clientConfig, extraHeaders = {}, thirdParty = null) {
  const visitorData = await getVisitorData();

  const headers = {
    'Content-Type': 'application/json',
    ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {}),
    ...extraHeaders,
  };

  const body = {
    context: {
      client: {
        hl: 'ko',
        gl: 'KR',
        ...(visitorData ? { visitorData } : {}),
        ...clientConfig,
      },
      ...(thirdParty ? { thirdParty } : {}),
    },
    videoId: videoID,
    contentCheckOk: true,
    racyCheckOk: true,
  };

  const response = await fetch(PLAYER_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return response.json();
}

function pickBestAudioUrl(data) {
  const formats = data?.streamingData?.adaptiveFormats || [];
  const m4aStreams = formats
    .filter((f) => f.mimeType && f.mimeType.includes('audio/mp4') && f.url)
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

  if (m4aStreams.length > 0) {
    return m4aStreams[0].url;
  }
  if (data?.streamingData?.hlsManifestUrl) {
    return data.streamingData.hlsManifestUrl;
  }
  return null;
}

export async function extractAudioUrl(videoID) {
  // 1순위: 봇 인증 우회율이 가장 높은 임베드 전용 클라이언트
  const embedData = await fetchPlayerData(
    videoID,
    {
      clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
      clientVersion: '2.0',
    },
    {
      'X-YouTube-Client-Name': '85',
      'X-YouTube-Client-Version': '2.0',
    },
    { embedUrl: 'https://www.youtube.com/' }
  );
  const embedUrl = pickBestAudioUrl(embedData);
  if (embedUrl) return embedUrl;

  // 2순위: ANDROID_VR 클라이언트 + visitorData
  const vrData = await fetchPlayerData(
    videoID,
    {
      clientName: 'ANDROID_VR',
      clientVersion: '1.60.19',
      androidSdkVersion: 32,
      deviceMake: 'Oculus',
      deviceModel: 'Quest 3',
      osName: 'Android',
      osVersion: '12L',
    },
    {
      'User-Agent':
        'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; Quest 3 Build/SQ3A.220605.009.A1) gzip',
      'X-YouTube-Client-Name': '28',
      'X-YouTube-Client-Version': '1.60.19',
    }
  );
  const vrUrl = pickBestAudioUrl(vrData);
  if (vrUrl) return vrUrl;

  // 3순위: IOS 클라이언트 HLS(.m3u8) + visitorData
  const iosData = await fetchPlayerData(
    videoID,
    {
      clientName: 'IOS',
      clientVersion: '19.45.4',
      deviceMake: 'Apple',
      deviceModel: 'iPhone16,2',
      osName: 'iOS',
      osVersion: '18.1',
    },
    {
      'User-Agent': 'com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1 like Mac OS X)',
      'X-YouTube-Client-Name': '5',
      'X-YouTube-Client-Version': '19.45.4',
    }
  );
  const iosUrl = pickBestAudioUrl(iosData);
  if (iosUrl) return iosUrl;

  // 실패 시 캐시 초기화 후 에러 반환
  cachedVisitorData = null;
  const reason =
    embedData?.playabilityStatus?.reason ||
    vrData?.playabilityStatus?.reason ||
    iosData?.playabilityStatus?.reason ||
    '재생 가능한 오디오 스트림을 찾을 수 없습니다.';
  throw new Error(reason);
}