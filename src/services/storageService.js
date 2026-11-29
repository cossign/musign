import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = '@mymusic_saved_tracks_v1';

export async function getSavedTracks() {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function toggleSavedTrack(track) {
  const current = await getSavedTracks();
  const exists = current.some((t) => t.videoID === track.videoID);

  const updated = exists
    ? current.filter((t) => t.videoID !== track.videoID)
    : [track, ...current];

  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  return updated;
}