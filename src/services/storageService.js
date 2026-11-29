import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = '@mymusic_saved_tracks_v1';

export async function getSavedTracks() {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((t) => t && t.videoID) : [];
  } catch {
    return [];
  }
}

export async function toggleSavedTrack(track) {
  if (!track || !track.videoID) return getSavedTracks();

  const current = await getSavedTracks();
  const exists = current.some((t) => t.videoID === track.videoID);

  const updated = exists
    ? current.filter((t) => t.videoID !== track.videoID)
    : [track, ...current];

  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // 저장 실패 시 기존 상태 유지
    return current;
  }
  return updated;
}