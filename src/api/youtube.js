const SEARCH_ENDPOINT = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
const NEXT_ENDPOINT = 'https://www.youtube.com/youtubei/v1/next?prettyPrint=false';
const SUGGEST_ENDPOINT =
  'https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=ko&gl=KR&q=';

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
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  const { action = '', q = '', videoId = '' } = req.query || {};

  try {
    if (action === 'search') {
      const query = String(q).trim();
      if (!query) return res.status(400).json({ tracks: [] });

      const ytRes = await fetch(SEARCH_ENDPOINT, {
        method: 'POST',
        headers: YT_HEADERS,
        body: JSON.stringify({ context: YT_CONTEXT, query }),
      });
      if (!ytRes.ok) return res.status(502).json({ tracks: [] });

      const data = await ytRes.json();
      const tracks = parseSearchTracks(data);
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
      return res.status(200).json({ tracks });
    }

    if (action === 'related') {
      const vid = String(videoId).trim();
      if (!vid) return res.status(400).json({ tracks: [] });

      const ytRes = await fetch(NEXT_ENDPOINT, {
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
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
      return res.status(200).json({ tracks });
    }

    if (action === 'suggest') {
      const query = String(q).trim();
      if (!query) return res.status(200).json({ suggestions: [] });

      const sgRes = await fetch(`${SUGGEST_ENDPOINT}${encodeURIComponent(query)}`);
      if (!sgRes.ok) return res.status(200).json({ suggestions: [] });

      const data = await sgRes.json();
      const suggestions = Array.isArray(data?.[1]) ? data[1].slice(0, 6) : [];
      res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=1200');
      return res.status(200).json({ suggestions });
    }

    return res.status(400).json({ error: 'Invalid action' });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Server error', tracks: [] });
  }
};