const LRCLIB_SEARCH_URL = 'https://lrclib.net/api/search?q=';
const LYRICS_TIMEOUT_MS = 5000;
const lyricsCache = new Map();

function stripNoise(text) {
  if (!text) return '';
  return text
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(official|music\s*video|m\/v|mv|lyrics?|audio|live|hd|4k|ver\.?|version|topic)\b/gi, ' ')
    .replace(/\b(feat\.?|ft\.?)\s+[^-()]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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

  // 괄호 안 텍스트 추출 (예: "No matter where(어디에도)" -> "어디에도")
  const parenMatches = [...(title || '').matchAll(/\(([^)]+)\)/g)]
    .map((m) => stripNoise(m[1]))
    .filter((t) => t.length >= 2);

  const withoutParens = stripNoise((title || '').replace(/\([^)]*\)/g, ' '));

  if (withoutParens.includes(' - ')) {
    const [left, ...rest] = withoutParens.split(' - ');
    const right = rest.join(' ').trim();
    pushUnique(`${left.trim()} ${right}`);
    if (parenMatches.length > 0) {
      pushUnique(`${left.trim()} ${parenMatches[parenMatches.length - 1]}`);
    }
    pushUnique(right);
  } else {
    pushUnique(`${cleanArtist} ${withoutParens}`);
    pushUnique(withoutParens);
    if (parenMatches.length > 0) {
      pushUnique(`${cleanArtist} ${parenMatches[0]}`);
      pushUnique(parenMatches[0]);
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

function pickBestResult(candidates, durationSec) {
  if (!candidates || candidates.length === 0) return null;

  const valid = candidates.filter((c) => c && (c.syncedLyrics || c.plainLyrics));
  if (valid.length === 0) return null;

  const scored = valid.map((item) => {
    let score = 0;
    if (item.syncedLyrics) score += 50;
    if (durationSec > 10 && item.duration > 10) {
      const diff = Math.abs(item.duration - durationSec);
      if (diff <= 5) score += 30;
      else if (diff <= 15) score += 15;
      else if (diff > 60) score -= 20;
    }
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0].item;
}

export async function fetchLyrics({ videoID, title, artist, durationSec = 0, manualQuery = '' }) {
  const cacheKey = manualQuery ? `manual:${manualQuery.trim().toLowerCase()}` : videoID;
  if (cacheKey && lyricsCache.has(cacheKey)) {
    return lyricsCache.get(cacheKey);
  }

  const queries = manualQuery ? [manualQuery.trim()] : buildLyricsQueries(title, artist);
  let best = null;

  for (const q of queries) {
    const candidates = await queryLrclib(q);
    best = pickBestResult(candidates, durationSec);
    if (best?.syncedLyrics) break;
    if (best && !best.syncedLyrics) break;
  }

  if (!best) {
    const empty = { found: false, synced: false, lines: [], trackName: '', artistName: '' };
    if (cacheKey) lyricsCache.set(cacheKey, empty);
    return empty;
  }

  const syncedLines = best.syncedLyrics ? parseSyncedLrc(best.syncedLyrics) : [];
  let result;

  if (syncedLines.length > 0) {
    result = {
      found: true,
      synced: true,
      lines: syncedLines,
      trackName: best.trackName || title,
      artistName: best.artistName || artist,
    };
  } else {
    const plainLines = (best.plainLyrics || '')
      .split(/\r?\n/)
      .map((line) => ({ timeSec: null, text: line.trim() }))
      .filter((line) => line.text.length > 0);
    result = {
      found: plainLines.length > 0,
      synced: false,
      lines: plainLines,
      trackName: best.trackName || title,
      artistName: best.artistName || artist,
    };
  }

  if (cacheKey) lyricsCache.set(cacheKey, result);
  return result;
}