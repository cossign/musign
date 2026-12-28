import React, { useEffect, useMemo, useRef } from 'react';
import { Platform, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const IS_WEB = Platform.OS === 'web';
const MAX_EMBED_PLAYLIST_IDS = 35;

export function buildBackgroundEmbedUrl({
  firstVideoId,
  upcomingIds = [],
  useNoCookie = false,
}) {
  if (!firstVideoId) return '';

  const seen = new Set([firstVideoId]);
  const deduped = [];
  for (const id of upcomingIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    deduped.push(id);
    if (deduped.length >= MAX_EMBED_PLAYLIST_IDS) break;
  }

  const host = useNoCookie
    ? 'https://www.youtube-nocookie.com'
    : 'https://www.youtube.com';
  const origin =
    IS_WEB && typeof window !== 'undefined'
      ? window.location.origin
      : 'https://musign-yp6l.vercel.app';

  const params = new URLSearchParams({
    autoplay: '1',
    fs: '1',
    playsinline: '1',
    rel: '0',
    enablejsapi: '1',
    origin,
  });

  if (deduped.length > 0) {
    params.set('playlist', deduped.join(','));
  }

  return `${host}/embed/${firstVideoId}?${params.toString()}`;
}

export default function BackgroundEmbedPlayer({
  session,
  queueDirty,
  hasTrack,
  onSyncTrackId,
  onRefreshQueue,
  onOpenFullPlayer,
}) {
  const iframeRef = useRef(null);

  // upcomingIds 변경만으로 iframe이 재로딩되지 않도록 sessionId 기준으로만 재생성
  const embedUrl = useMemo(() => {
    if (!session?.firstVideoId) return '';
    return buildBackgroundEmbedUrl({
      firstVideoId: session.firstVideoId,
      upcomingIds: session.upcomingIds,
    });
  }, [session?.sessionId, session?.firstVideoId]);

  useEffect(() => {
    if (!IS_WEB || !embedUrl) return undefined;

    const handleMessage = (event) => {
      if (
        !event.origin ||
        !/^https:\/\/(www\.)?youtube(-nocookie)?\.com$/i.test(event.origin)
      ) {
        return;
      }
      let payload;
      try {
        payload =
          typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      const nextId = payload?.info?.videoData?.video_id;
      if (payload?.event === 'infoDelivery' && nextId && onSyncTrackId) {
        onSyncTrackId(nextId);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [embedUrl, onSyncTrackId]);

  const handleIframeLoad = () => {
    iframeRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }),
      '*'
    );
  };

  if (!IS_WEB || !embedUrl) {
    return (
      <View style={styles.emptyBox}>
        <Text style={styles.emptyText}>
          곡을 선택하면 For background 유튜브 플레이어가 표시됩니다.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.wrapper}>
      <View style={styles.playerBox}>
        <iframe
          key={session.sessionId}
          ref={iframeRef}
          src={embedUrl}
          onLoad={handleIframeLoad}
          title="Musign Background Player"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          style={{
            width: '100%',
            height: '100%',
            border: 0,
            backgroundColor: '#000',
          }}
        />
      </View>

      <View style={styles.helperBar}>
        <Text style={styles.helperText} numberOfLines={1}>
          전체화면(⛶) → 홈 → PiP 닫기 → 제어센터 재생
        </Text>
        <View style={styles.helperActions}>
          {queueDirty && (
            <TouchableOpacity style={styles.syncBtn} onPress={onRefreshQueue}>
              <Text style={styles.syncBtnText}>대기열 반영</Text>
            </TouchableOpacity>
          )}
          {hasTrack && onOpenFullPlayer && (
            <TouchableOpacity style={styles.subBtn} onPress={onOpenFullPlayer}>
              <Ionicons name="musical-notes-outline" size={13} color="#E4E4E7" />
              <Text style={styles.subBtnText}>가사·대기열</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    backgroundColor: '#0A0A0C',
    paddingHorizontal: 14,
    paddingBottom: 10,
  },
  playerBox: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#000',
    borderWidth: 1,
    borderColor: '#222226',
  },
  helperBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 7,
    gap: 8,
  },
  helperText: {
    flex: 1,
    color: 'rgba(255,255,255,0.62)',
    fontSize: 11,
  },
  helperActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  syncBtn: {
    backgroundColor: '#FF2D55',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  syncBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  subBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#1E1E22',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 12,
  },
  subBtnText: {
    color: '#E4E4E7',
    fontSize: 11,
    fontWeight: '600',
  },
  emptyBox: {
    marginHorizontal: 14,
    marginBottom: 10,
    paddingVertical: 18,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    alignItems: 'center',
  },
  emptyText: {
    color: 'rgba(255,255,255,0.68)',
    fontSize: 12,
    textAlign: 'center',
  },
});
