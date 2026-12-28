import React, { useEffect, useMemo, useRef } from 'react';
import { Platform, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const IS_WEB = Platform.OS === 'web';
const MAX_EMBED_PLAYLIST_IDS = 35;

let bgLayerEl = null;
let bgIframeEl = null;
let bgCurrentKey = '';
let bgGotDelivery = false;
let bgRetryTimers = [];
let bgMessageBound = false;
let bgLastRectKey = '';
let bgCallbacks = {
  onSyncTrackId: null,
  onSyncPlaybackState: null,
};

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

function clearBgRetryTimers() {
  bgRetryTimers.forEach((id) => clearTimeout(id));
  bgRetryTimers = [];
}

export function sendBgEmbedCommand(func, args = []) {
  const win = bgIframeEl?.contentWindow;
  if (!win || !func) return;
  win.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
}

function sendBgListening() {
  const win = bgIframeEl?.contentWindow;
  if (!win) return;
  win.postMessage(
    JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }),
    '*'
  );
  sendBgEmbedCommand('addEventListener', ['onStateChange']);
}

function handleBgWindowMessage(event) {
  if (
    !event.origin ||
    !/^https:\/\/(www\.)?youtube(-nocookie)?\.com$/i.test(event.origin)
  ) {
    return;
  }
  if (
    bgIframeEl?.contentWindow &&
    event.source &&
    event.source !== bgIframeEl.contentWindow
  ) {
    return;
  }

  let payload;
  try {
    payload = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
  } catch {
    return;
  }
  if (!payload || typeof payload !== 'object') return;

  if (payload.event === 'infoDelivery' || payload.event === 'initialDelivery') {
    bgGotDelivery = true;
    clearBgRetryTimers();
    const info = payload.info || {};
    const nextId = info?.videoData?.video_id;
    if (nextId && bgCallbacks.onSyncTrackId) {
      bgCallbacks.onSyncTrackId(nextId);
    }
    const patch = {};
    if (typeof info.playerState === 'number') patch.playerState = info.playerState;
    if (typeof info.currentTime === 'number') patch.currentTime = info.currentTime;
    if (typeof info.duration === 'number') patch.duration = info.duration;
    if (Object.keys(patch).length > 0 && bgCallbacks.onSyncPlaybackState) {
      bgCallbacks.onSyncPlaybackState(patch);
    }
  } else if (payload.event === 'onStateChange' && typeof payload.info === 'number') {
    if (bgCallbacks.onSyncPlaybackState) {
      bgCallbacks.onSyncPlaybackState({ playerState: payload.info });
    }
  }
}

function ensureBgMessageListener() {
  if (!IS_WEB || typeof window === 'undefined' || bgMessageBound) return;
  window.addEventListener('message', handleBgWindowMessage);
  bgMessageBound = true;
}

function parkBgLayer() {
  if (!bgLayerEl) return;
  const key = 'parked';
  if (bgLastRectKey === key) return;
  bgLastRectKey = key;
  bgLayerEl.style.opacity = '0.01';
  bgLayerEl.style.pointerEvents = 'none';
  bgLayerEl.style.zIndex = '-1';
}

function syncBgLayerPosition({ activeSlotId, elevated, borderRadius }) {
  if (!IS_WEB || typeof document === 'undefined' || !bgLayerEl) return;
  if (document.fullscreenElement || document.webkitFullscreenElement) return;

  if (!activeSlotId) {
    parkBgLayer();
    return;
  }

  const slot = document.getElementById(activeSlotId);
  if (!slot) {
    parkBgLayer();
    return;
  }

  const rect = slot.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) {
    parkBgLayer();
    return;
  }

  const left = Math.round(rect.left);
  const top = Math.round(rect.top);
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  const radius = Math.round(borderRadius ?? 12);
  const zIndex = elevated ? '2147483000' : '40';
  const key = `${left}|${top}|${width}|${height}|${radius}|${zIndex}`;
  if (bgLastRectKey === key) return;
  bgLastRectKey = key;

  bgLayerEl.style.left = `${left}px`;
  bgLayerEl.style.top = `${top}px`;
  bgLayerEl.style.width = `${width}px`;
  bgLayerEl.style.height = `${height}px`;
  bgLayerEl.style.borderRadius = `${radius}px`;
  bgLayerEl.style.opacity = '1';
  bgLayerEl.style.pointerEvents = 'auto';
  bgLayerEl.style.zIndex = zIndex;
}

function ensureBgIframe(sessionKey, embedUrl) {
  if (!IS_WEB || typeof document === 'undefined') return;
  if (!embedUrl) {
    destroyBgEmbedLayer();
    return;
  }

  ensureBgMessageListener();

  if (!bgLayerEl || !document.body.contains(bgLayerEl)) {
    bgLayerEl = document.createElement('div');
    bgLayerEl.id = 'musign-bg-yt-layer';
    Object.assign(bgLayerEl.style, {
      position: 'fixed',
      left: '0px',
      top: '0px',
      width: '240px',
      height: '135px',
      opacity: '0.01',
      pointerEvents: 'none',
      zIndex: '-1',
      overflow: 'hidden',
      backgroundColor: '#000',
      borderRadius: '12px',
    });
    document.body.appendChild(bgLayerEl);
    bgLastRectKey = '';
  }

  if (!bgIframeEl || bgCurrentKey !== sessionKey) {
    clearBgRetryTimers();
    if (bgIframeEl && bgIframeEl.parentNode) {
      bgIframeEl.parentNode.removeChild(bgIframeEl);
    }
    bgGotDelivery = false;
    bgCurrentKey = sessionKey;

    const iframe = document.createElement('iframe');
    iframe.id = 'musign-bg-yt-iframe';
    iframe.src = embedUrl;
    iframe.title = 'Musign Background Player';
    iframe.setAttribute(
      'allow',
      'autoplay; encrypted-media; picture-in-picture; fullscreen'
    );
    iframe.setAttribute('allowfullscreen', '');
    Object.assign(iframe.style, {
      width: '100%',
      height: '100%',
      border: '0',
      backgroundColor: '#000',
      display: 'block',
    });
    iframe.onload = () => {
      clearBgRetryTimers();
      sendBgListening();
      [700, 1800].forEach((ms) => {
        const tid = setTimeout(() => {
          if (!bgGotDelivery) sendBgListening();
        }, ms);
        bgRetryTimers.push(tid);
      });
    };

    bgIframeEl = iframe;
    bgLayerEl.appendChild(iframe);
  }
}

export function destroyBgEmbedLayer() {
  clearBgRetryTimers();
  if (bgLayerEl && bgLayerEl.parentNode) {
    bgLayerEl.parentNode.removeChild(bgLayerEl);
  }
  bgLayerEl = null;
  bgIframeEl = null;
  bgCurrentKey = '';
  bgGotDelivery = false;
  bgLastRectKey = '';
}

export default function BackgroundEmbedPlayer({
  session,
  queueDirty,
  hasTrack,
  activeSlotId = 'musign-bg-slot-main',
  elevated = false,
  borderRadius = 12,
  onSyncTrackId,
  onSyncPlaybackState,
  onRefreshQueue,
  onOpenFullPlayer,
}) {
  bgCallbacks.onSyncTrackId = onSyncTrackId;
  bgCallbacks.onSyncPlaybackState = onSyncPlaybackState;

  const targetRef = useRef({ activeSlotId, elevated, borderRadius });
  targetRef.current = { activeSlotId, elevated, borderRadius };

  const sessionKey = session?.firstVideoId
    ? `${session.sessionId}:${session.firstVideoId}`
    : '';

  const embedUrl = useMemo(() => {
    if (!session?.firstVideoId) return '';
    return buildBackgroundEmbedUrl({
      firstVideoId: session.firstVideoId,
      upcomingIds: session.upcomingIds,
    });
  }, [session?.sessionId, session?.firstVideoId]);

  useEffect(() => {
    if (!IS_WEB) return undefined;
    ensureBgIframe(sessionKey, embedUrl);
    syncBgLayerPosition(targetRef.current);
    return undefined;
  }, [sessionKey, embedUrl]);

  useEffect(() => {
    if (!IS_WEB || typeof window === 'undefined') return undefined;

    let rafId = null;
    let trackUntil = 0;

    const tick = () => {
      syncBgLayerPosition(targetRef.current);
      if (Date.now() < trackUntil) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    const scheduleTrack = (ms = 420) => {
      trackUntil = Math.max(trackUntil, Date.now() + ms);
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onViewportEvent = () => scheduleTrack(260);
    const onPointerMove = (e) => {
      if (e.buttons > 0) scheduleTrack(240);
    };
    const onTouchEnd = () => scheduleTrack(420);

    scheduleTrack(650);

    window.addEventListener('resize', onViewportEvent);
    window.addEventListener('scroll', onViewportEvent, { capture: true, passive: true });
    window.addEventListener('touchmove', onViewportEvent, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onTouchEnd, { passive: true });
    document.addEventListener('fullscreenchange', onViewportEvent);
    document.addEventListener('webkitfullscreenchange', onViewportEvent);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onViewportEvent);
      window.removeEventListener('scroll', onViewportEvent, true);
      window.removeEventListener('touchmove', onViewportEvent);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onTouchEnd);
      document.removeEventListener('fullscreenchange', onViewportEvent);
      document.removeEventListener('webkitfullscreenchange', onViewportEvent);
    };
  }, [activeSlotId, elevated, borderRadius, embedUrl]);

  useEffect(() => {
    if (!IS_WEB) return undefined;
    return () => {
      destroyBgEmbedLayer();
    };
  }, []);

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
        <div
          id="musign-bg-slot-main"
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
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
    position: 'relative',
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
