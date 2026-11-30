import AsyncStorage from '@react-native-async-storage/async-storage';

const SAVED_TRACKS_KEY = '@mymusic_saved_tracks_v1';
const PLAYLISTS_KEY = '@mymusic_playlists_v1';
const RECENT_SEARCHES_KEY = '@mymusic_recent_searches_v1';
const LAST_PLAYBACK_KEY = '@mymusic_last_playback_v2';
const RECENTLY_PLAYED_KEY = '@mymusic_recently_played_v1';
const LYRICS_OFFSETS_KEY = '@mymusic_lyrics_offsets_v1';
const APP_SETTINGS_KEY = '@mymusic_app_settings_v1';

async function readJson(key, fallback) {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

async function writeJson(key, value) {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// 1. 좋아요(보관함) 곡 관리
export async function getSavedTracks() {
  const list = await readJson(SAVED_TRACKS_KEY, []);
  return Array.isArray(list) ? list.filter((t) => t && t.videoID) : [];
}

export async function toggleSavedTrack(track) {
  if (!track || !track.videoID) return getSavedTracks();
  const current = await getSavedTracks();
  const exists = current.some((t) => t.videoID === track.videoID);
  const updated = exists
    ? current.filter((t) => t.videoID !== track.videoID)
    : [track, ...current];

  const ok = await writeJson(SAVED_TRACKS_KEY, updated);
  return ok ? updated : current;
}

// 2. 커스텀 플레이리스트 관리
export async function getPlaylists() {
  const list = await readJson(PLAYLISTS_KEY, []);
  return Array.isArray(list)
    ? list.filter((p) => p && p.id && typeof p.name === 'string')
    : [];
}

export async function createPlaylist(name) {
  const trimmed = (name || '').trim();
  if (!trimmed) return getPlaylists();

  const current = await getPlaylists();
  const newPlaylist = {
    id: `pl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: trimmed,
    createdAt: Date.now(),
    tracks: [],
  };
  const updated = [newPlaylist, ...current];
  const ok = await writeJson(PLAYLISTS_KEY, updated);
  return ok ? updated : current;
}

export async function renamePlaylist(playlistId, newName) {
  const trimmed = (newName || '').trim();
  if (!playlistId || !trimmed) return getPlaylists();
  const current = await getPlaylists();
  const updated = current.map((p) => (p.id === playlistId ? { ...p, name: trimmed } : p));
  const ok = await writeJson(PLAYLISTS_KEY, updated);
  return ok ? updated : current;
}

export async function updatePlaylistTracks(playlistId, nextTracks) {
  if (!playlistId || !Array.isArray(nextTracks)) return getPlaylists();
  const current = await getPlaylists();
  const updated = current.map((p) => (p.id === playlistId ? { ...p, tracks: nextTracks } : p));
  const ok = await writeJson(PLAYLISTS_KEY, updated);
  return ok ? updated : current;
}

export async function deletePlaylist(playlistId) {
  const current = await getPlaylists();
  const updated = current.filter((p) => p.id !== playlistId);
  const ok = await writeJson(PLAYLISTS_KEY, updated);
  return ok ? updated : current;
}

export async function toggleTrackInPlaylist(playlistId, track) {
  if (!playlistId || !track?.videoID) return getPlaylists();
  const current = await getPlaylists();

  const updated = current.map((pl) => {
    if (pl.id !== playlistId) return pl;
    const tracks = Array.isArray(pl.tracks) ? pl.tracks : [];
    const exists = tracks.some((t) => t.videoID === track.videoID);
    return {
      ...pl,
      tracks: exists
        ? tracks.filter((t) => t.videoID !== track.videoID)
        : [track, ...tracks],
    };
  });

  const ok = await writeJson(PLAYLISTS_KEY, updated);
  return ok ? updated : current;
}

// 3. 최근 검색어 관리 (최대 10개)
export async function getRecentSearches() {
  const list = await readJson(RECENT_SEARCHES_KEY, []);
  return Array.isArray(list) ? list.filter((s) => typeof s === 'string') : [];
}

export async function addRecentSearch(term) {
  const trimmed = (term || '').trim();
  if (!trimmed) return getRecentSearches();
  const current = await getRecentSearches();
  const updated = [trimmed, ...current.filter((s) => s !== trimmed)].slice(0, 10);
  await writeJson(RECENT_SEARCHES_KEY, updated);
  return updated;
}

export async function removeRecentSearch(term) {
  const current = await getRecentSearches();
  const updated = current.filter((s) => s !== term);
  await writeJson(RECENT_SEARCHES_KEY, updated);
  return updated;
}

export async function clearRecentSearches() {
  await writeJson(RECENT_SEARCHES_KEY, []);
  return [];
}

// 4. 최근 들은 곡 (Quick Picks, 최대 20개)
export async function getRecentlyPlayed() {
  const list = await readJson(RECENTLY_PLAYED_KEY, []);
  return Array.isArray(list) ? list.filter((t) => t && t.videoID) : [];
}

export async function addRecentlyPlayed(track) {
  if (!track?.videoID) return getRecentlyPlayed();
  const current = await getRecentlyPlayed();
  const updated = [track, ...current.filter((t) => t.videoID !== track.videoID)].slice(0, 20);
  await writeJson(RECENTLY_PLAYED_KEY, updated);
  return updated;
}

export async function clearRecentlyPlayed() {
  await writeJson(RECENTLY_PLAYED_KEY, []);
  return [];
}

// 5. 마지막 재생 세션 저장 및 복원
export async function getLastPlaybackState() {
  const state = await readJson(LAST_PLAYBACK_KEY, null);
  if (!state || !state.track?.videoID) return null;
  return state;
}

export async function saveLastPlaybackState(
  track,
  manualQueue = [],
  autoQueue = [],
  isAutoplay = true
) {
  if (!track?.videoID) return;
  await writeJson(LAST_PLAYBACK_KEY, {
    track,
    manualQueue: Array.isArray(manualQueue) ? manualQueue.slice(0, 30) : [],
    autoQueue: Array.isArray(autoQueue) ? autoQueue.slice(0, 30) : [],
    isAutoplay: Boolean(isAutoplay),
    savedAt: Date.now(),
  });
}

// 6. 곡별 가사 싱크 미세조절 오프셋 저장/조회 (초 단위)
export async function getLyricsOffset(videoID) {
  if (!videoID) return 0;
  const map = await readJson(LYRICS_OFFSETS_KEY, {});
  const val = map?.[videoID];
  return typeof val === 'number' && isFinite(val) ? val : 0;
}

export async function saveLyricsOffset(videoID, offsetSec) {
  if (!videoID || typeof offsetSec !== 'number' || !isFinite(offsetSec)) return;
  const map = await readJson(LYRICS_OFFSETS_KEY, {});
  const next = { ...(map && typeof map === 'object' ? map : {}) };
  if (Math.abs(offsetSec) < 0.01) {
    delete next[videoID];
  } else {
    next[videoID] = Math.round(offsetSec * 10) / 10;
  }
  const keys = Object.keys(next);
  if (keys.length > 200) {
    keys.slice(0, keys.length - 200).forEach((k) => delete next[k]);
  }
  await writeJson(LYRICS_OFFSETS_KEY, next);
}

// 7. 앱 설정 저장/조회 (lyrics 자동완성 등)
export async function getAppSettings() {
  const data = await readJson(APP_SETTINGS_KEY, {});
  return {
    autoLyricsSearch: Boolean(data?.autoLyricsSearch),
  };
}

export async function saveAppSettings(patch) {
  const current = await getAppSettings();
  const next = { ...current, ...(patch || {}) };
  await writeJson(APP_SETTINGS_KEY, next);
  return next;
}