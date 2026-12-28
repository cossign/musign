import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  Image,
  TouchableOpacity,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Animated,
  Dimensions,
  PanResponder,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import SeekBar from './SeekBar';
import MarqueeText from './MarqueeText';
import { fetchLyrics, formatCandidateLyrics } from '../services/lyricsService';
import { getLyricsOffset, saveLyricsOffset } from '../services/storageService';

const IS_WEB = Platform.OS === 'web';
const DRAG_CLOSE_MIN_Y = 150;
const DRAG_BACK_MIN_X = 120;
const EDGE_START_MAX_X = 90;

function getWebSafeAreaInsets() {
  if (!IS_WEB || typeof window === "undefined" || typeof document === "undefined") {
    return { top: 0, bottom: 0, isMobileViewport: false };
  }
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
    "padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);";
  document.body.appendChild(probe);
  const computed = window.getComputedStyle(probe);
  const measuredTop = parseFloat(computed.paddingTop) || 0;
  const measuredBottom = parseFloat(computed.paddingBottom) || 0;
  document.body.removeChild(probe);

  const ua = window.navigator?.userAgent || "";
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isStandalone =
    window.navigator?.standalone === true ||
    window.matchMedia?.("(display-mode: standalone)")?.matches === true;
  const isMobileViewport = window.innerWidth <= 500;

  return {
    top: isIOS && isStandalone ? Math.max(measuredTop, 54) : measuredTop,
    bottom: isIOS && isStandalone ? Math.max(measuredBottom, 20) : measuredBottom,
    isMobileViewport,
  };
}

const SLEEP_SHORTCUTS = [
  { label: '타이머 끄기', mode: 'off', minutes: 0, icon: 'close-circle-outline' },
  { label: '현재 곡 끝까지', mode: 'endOfTrack', minutes: 0, icon: 'musical-note-outline' },
  { label: '15분 뒤', mode: 'timer', minutes: 15, icon: 'moon-outline' },
  { label: '30분 뒤', mode: 'timer', minutes: 30, icon: 'moon-outline' },
  { label: '60분 뒤', mode: 'timer', minutes: 60, icon: 'moon-outline' },
  { label: '2시간 뒤', mode: 'timer', minutes: 120, icon: 'moon-outline' },
  { label: '4시간 뒤', mode: 'timer', minutes: 240, icon: 'moon-outline' },
  { label: '6시간 뒤', mode: 'timer', minutes: 360, icon: 'moon-outline' },
  { label: '8시간 뒤', mode: 'timer', minutes: 480, icon: 'moon-outline' },
  { label: '10시간 뒤', mode: 'timer', minutes: 600, icon: 'moon-outline' },
  { label: '12시간 뒤', mode: 'timer', minutes: 720, icon: 'moon-outline' },
];

function formatCountdown(sec) {
  const safe = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}시간 ${m}분 ${s < 10 ? '0' : ''}${s}초 남음`;
  return `${m}분 ${s < 10 ? '0' : ''}${s}초 남음`;
}

function formatOffsetLabel(offset) {
  const rounded = Math.round((offset || 0) * 10) / 10;
  if (rounded === 0) return '0.0s';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}s`;
}

export default function FullPlayerModal({
  visible,
  onClose,
  currentTrack,
  isPlaying,
  isLoadingAudio,
  isAdPlaying,
  positionSec,
  durationSec,
  repeatMode,
  isShuffle,
  isAutoplay,
  manualQueue,
  autoQueue,
  isSaved,
  sleepMode,
  sleepRemainSec,
  sleepTimerLabel,
  isLoadingRelated,
  onTogglePlayPause,
  onPlayNext,
  onPlayPrev,
  onSeek,
  onCycleRepeat,
  onToggleShuffle,
  onToggleAutoplay,
  onToggleSave,
  onOpenPlaylistPicker,
  onSelectManualIndex,
  onRemoveManualIndex,
  onMoveManualUp,
  onClearManualQueue,
  onSelectAutoIndex,
  onRemoveAutoIndex,
  onPromoteAutoToManual,
  onSetSleepTimer,
  onAdjustSleepTimer,
  onReloadEngine,
  onFillRelated,
  isBgMode = false,
  bgQueueDirty = false,
  onRefreshBgQueue,
  onSubViewChange,
}) {
  const [subView, setSubView] = useState('player'); // 'player' | 'lyrics' | 'queue' | 'sleep'
  const [lyricsState, setLyricsState] = useState({
    loading: false,
    found: false,
    synced: false,
    lines: [],
    lang: '',
    selectedId: null,
    candidates: [],
    suggestedQuery: '',
  });
  const [showLyricsPicker, setShowLyricsPicker] = useState(false);
  const [manualLyricsQuery, setManualLyricsQuery] = useState('');
  const [syncOffsetSec, setSyncOffsetSec] = useState(0);

  // 취침 타이머 수동 입력 상태
  const [customHours, setCustomHours] = useState('');
  const [customMinutes, setCustomMinutes] = useState('');

  // 스포티파이식 가사 자동 고정 상태: 'auto' | 'manual_away' | 'manual_in_view'
  const [lyricFollowMode, setLyricFollowMode] = useState('auto');
  const followModeRef = useRef('auto');
  const lyricsScrollRef = useRef(null);
  const lineLayoutMapRef = useRef({});
  const scrollYRef = useRef(0);
  const viewportHeightRef = useRef(0);
  const programmaticScrollUntilRef = useRef(0);

  const artScale = useRef(new Animated.Value(isPlaying ? 1 : 0.9)).current;
  const [safeInsets, setSafeInsets] = useState(() => getWebSafeAreaInsets());
  const dragY = useRef(new Animated.Value(0)).current;
  const dragX = useRef(new Animated.Value(0)).current;
  const gestureAxisRef = useRef(null);
  const gestureCtxRef = useRef({ subView, onClose });
  gestureCtxRef.current = { subView, onClose };

  useEffect(() => {
    if (!IS_WEB || typeof window === "undefined") return;
    const syncInsets = () => setSafeInsets(getWebSafeAreaInsets());
    syncInsets();
    window.addEventListener("resize", syncInsets);
    return () => window.removeEventListener("resize", syncInsets);
  }, [visible]);

  const resetDrag = () => {
    Animated.parallel([
      Animated.spring(dragY, { toValue: 0, friction: 8, tension: 80, useNativeDriver: !IS_WEB }),
      Animated.spring(dragX, { toValue: 0, friction: 8, tension: 80, useNativeDriver: !IS_WEB }),
    ]).start();
  };

  const finishCloseByDragY = () => {
    Animated.timing(dragY, {
      toValue: 360,
      duration: 160,
      useNativeDriver: !IS_WEB,
    }).start(() => {
      dragY.setValue(0);
      dragX.setValue(0);
      gestureCtxRef.current.onClose?.();
    });
  };

  const finishCloseByDragX = () => {
    Animated.timing(dragX, {
      toValue: 260,
      duration: 150,
      useNativeDriver: !IS_WEB,
    }).start(() => {
      dragY.setValue(0);
      dragX.setValue(0);
      gestureCtxRef.current.onClose?.();
    });
  };

  const topBarPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gs) =>
        gs.dy > 16 && gs.dy > Math.abs(gs.dx) * 1.5,
      onPanResponderGrant: () => {
        gestureAxisRef.current = "y";
      },
      onPanResponderMove: (_, gs) => {
        dragY.setValue(Math.max(0, gs.dy));
      },
      onPanResponderRelease: (_, gs) => {
        gestureAxisRef.current = null;
        if (gs.dy >= DRAG_CLOSE_MIN_Y && gs.dy > Math.abs(gs.dx) * 1.35) {
          finishCloseByDragY();
        } else {
          resetDrag();
        }
      },
      onPanResponderTerminate: () => {
        gestureAxisRef.current = null;
        resetDrag();
      },
    })
  ).current;

  const cardPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gs) => {
        const curSub = gestureCtxRef.current.subView;
        const winH = Dimensions.get("window").height || 800;

        // 1) 플레이어 화면: 세로 아래로 확실히 당겼을 때
        if (curSub === "player" && gs.dy > 20 && gs.dy > Math.abs(gs.dx) * 1.7) {
          gestureAxisRef.current = "y";
          return true;
        }
        // 2) 왼쪽 끝(90px 이내)에서 오른쪽으로 확실히 밀었을 때 (플레이어 화면은 시크바 위쪽 영역만)
        const allowEdgeRight = curSub !== "player" || gs.y0 < winH * 0.56;
        if (
          allowEdgeRight &&
          gs.x0 <= EDGE_START_MAX_X &&
          gs.dx > 22 &&
          gs.dx > Math.abs(gs.dy) * 1.8
        ) {
          gestureAxisRef.current = "x";
          return true;
        }
        return false;
      },
      onPanResponderMove: (_, gs) => {
        if (gestureAxisRef.current === "y") {
          dragY.setValue(Math.max(0, gs.dy));
        } else if (gestureAxisRef.current === "x") {
          dragX.setValue(Math.max(0, gs.dx * 0.65));
        }
      },
      onPanResponderRelease: (_, gs) => {
        const axis = gestureAxisRef.current;
        gestureAxisRef.current = null;
        if (axis === "y") {
          if (gs.dy >= DRAG_CLOSE_MIN_Y && gs.dy > Math.abs(gs.dx) * 1.4) {
            finishCloseByDragY();
          } else {
            resetDrag();
          }
          return;
        }
        if (axis === "x") {
          if (gs.dx >= DRAG_BACK_MIN_X && gs.dx > Math.abs(gs.dy) * 1.5) {
            if (gestureCtxRef.current.subView !== "player") {
              dragX.setValue(0);
              dragY.setValue(0);
              setSubView("player");
            } else {
              finishCloseByDragX();
            }
          } else {
            resetDrag();
          }
          return;
        }
        resetDrag();
      },
      onPanResponderTerminate: () => {
        gestureAxisRef.current = null;
        resetDrag();
      },
    })
  ).current;

  const dragOpacity = dragY.interpolate({
    inputRange: [0, 320],
    outputRange: [1, 0.75],
    extrapolate: "clamp",
  });

  const dynamicCardStyle = IS_WEB
    ? {
        paddingTop:
          safeInsets.top > 0
            ? safeInsets.top + 14
            : safeInsets.isMobileViewport
            ? 22
            : 14,
        paddingBottom: safeInsets.bottom > 0 ? safeInsets.bottom + 10 : 20,
        ...(safeInsets.isMobileViewport
          ? { maxWidth: "100%", maxHeight: "100%", borderRadius: 0, borderWidth: 0 }
          : {}),
        touchAction: subView === "player" ? "none" : "pan-y",
      }
    : null;

  const updateFollowMode = (nextMode) => {
    if (followModeRef.current !== nextMode) {
      followModeRef.current = nextMode;
      setLyricFollowMode(nextMode);
    }
  };

  useEffect(() => {
    Animated.spring(artScale, {
      toValue: isPlaying ? 1 : 0.9,
      friction: 7,
      tension: 90,
      useNativeDriver: !IS_WEB,
    }).start();
  }, [isPlaying, artScale]);

  useEffect(() => {
    if (!visible) {
      dragY.setValue(0);
      dragX.setValue(0);
      gestureAxisRef.current = null;
      setSubView('player');
      setShowLyricsPicker(false);
    }
  }, [visible]);

  useEffect(() => {
    onSubViewChange?.(subView);
  }, [subView, onSubViewChange]);

  // 가사 + 곡별 저장된 싱크 오프셋 로드
  useEffect(() => {
    if (!visible || subView !== 'lyrics' || !currentTrack?.videoID) return;
    let active = true;
    lineLayoutMapRef.current = {};
    scrollYRef.current = 0;
    setShowLyricsPicker(false);
    updateFollowMode('auto');
    setLyricsState((prev) => ({ ...prev, loading: true }));

    Promise.all([
      fetchLyrics({
        videoID: currentTrack.videoID,
        title: currentTrack.title,
        artist: currentTrack.artist,
        durationSec,
        durationText: currentTrack.durationText || '',
      }),
      getLyricsOffset(currentTrack.videoID),
    ]).then(([res, savedOffset]) => {
      if (!active) return;
      setLyricsState({ loading: false, ...res });
      setSyncOffsetSec(savedOffset);
      if (res.suggestedQuery) {
        setManualLyricsQuery(res.suggestedQuery);
      }
    });

    return () => {
      active = false;
    };
  }, [visible, subView, currentTrack?.videoID]);

  const handleAdjustSyncOffset = (delta) => {
    if (!currentTrack?.videoID) return;
    setSyncOffsetSec((prev) => {
      const next = delta === 0 ? 0 : Math.max(-30, Math.min(30, Math.round((prev + delta) * 10) / 10));
      saveLyricsOffset(currentTrack.videoID, next);
      return next;
    });
  };

  const handleManualLyricsSearch = async () => {
    const q = manualLyricsQuery.trim();
    if (!q || !currentTrack) return;
    lineLayoutMapRef.current = {};
    scrollYRef.current = 0;
    updateFollowMode('auto');
    setLyricsState((prev) => ({ ...prev, loading: true }));
    const res = await fetchLyrics({
      videoID: currentTrack.videoID,
      title: currentTrack.title,
      artist: currentTrack.artist,
      durationSec,
      durationText: currentTrack.durationText || '',
      manualQuery: q,
    });
    setLyricsState({ loading: false, ...res });
    if (res.found) setShowLyricsPicker(false);
  };

  const handleSelectLyricsCandidate = (cand) => {
    if (!cand?.raw || !currentTrack) return;
    lineLayoutMapRef.current = {};
    scrollYRef.current = 0;
    updateFollowMode('auto');
    const formatted = formatCandidateLyrics(cand.raw, currentTrack.title, currentTrack.artist);
    setLyricsState((prev) => ({
      ...prev,
      ...formatted,
    }));
    setShowLyricsPicker(false);
  };

  // 폴링 가속(150~200ms) + 곡별 오프셋 반영 (양수 = 가사를 더 빠르게 표시, 음수 = 가사를 더 늦게 표시)
  const activeLyricIndex = useMemo(() => {
    if (!lyricsState.synced || lyricsState.lines.length === 0) return -1;
    const effectiveTime = positionSec + syncOffsetSec + 0.15;
    let idx = -1;
    for (let i = 0; i < lyricsState.lines.length; i += 1) {
      if (lyricsState.lines[i].timeSec <= effectiveTime) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [lyricsState.synced, lyricsState.lines, positionSec, syncOffsetSec]);

  const scrollToLyricIndex = (idx, animated = true) => {
    const layout = lineLayoutMapRef.current[idx];
    if (!layout || !lyricsScrollRef.current?.scrollTo) return;
    const vh = viewportHeightRef.current || 380;
    const targetY = Math.max(0, layout.y - vh * 0.36);
    programmaticScrollUntilRef.current = Date.now() + 650;
    lyricsScrollRef.current.scrollTo({ y: targetY, animated });
  };

  const isLyricInViewport = (idx, padding = 16) => {
    const layout = lineLayoutMapRef.current[idx];
    const vh = viewportHeightRef.current;
    if (!layout || vh <= 0) return true;
    const top = scrollYRef.current;
    const bottom = top + vh;
    const lineTop = layout.y;
    const lineBottom = layout.y + (layout.height || 36);
    return lineBottom >= top + padding && lineTop <= bottom - padding;
  };

  useEffect(() => {
    if (subView !== 'lyrics' || showLyricsPicker || activeLyricIndex < 0) return;

    if (followModeRef.current === 'auto') {
      scrollToLyricIndex(activeLyricIndex, true);
      return;
    }

    if (followModeRef.current === 'manual_in_view') {
      if (!isLyricInViewport(activeLyricIndex, 36)) {
        updateFollowMode('auto');
        scrollToLyricIndex(activeLyricIndex, true);
      }
    }
  }, [activeLyricIndex, subView, showLyricsPicker]);

  const handleLyricsScroll = (e) => {
    const y = e.nativeEvent.contentOffset.y;
    scrollYRef.current = y;

    if (Date.now() < programmaticScrollUntilRef.current) return;
    if (!lyricsState.synced || activeLyricIndex < 0) return;

    const inView = isLyricInViewport(activeLyricIndex, 14);
    if (inView) {
      if (followModeRef.current !== 'auto') {
        updateFollowMode('manual_in_view');
      }
    } else {
      updateFollowMode('manual_away');
    }
  };

  const handleUserScrollInterrupt = () => {
    programmaticScrollUntilRef.current = 0;
  };

  const handleApplyCustomSleep = () => {
    const h = parseInt(customHours || '0', 10) || 0;
    const m = parseInt(customMinutes || '0', 10) || 0;
    const totalMin = Math.min(h * 60 + m, 1440);
    if (totalMin <= 0) return;
    onSetSleepTimer('timer', totalMin);
    setCustomHours('');
    setCustomMinutes('');
    setSubView('player');
  };

  const repeatBadge = repeatMode === 'one' ? '1' : repeatMode === 'all' ? 'ALL' : null;
  const totalUpcomingCount = manualQueue.length + autoQueue.length;

  return (
    <Modal
      visible={visible}
      animationType={IS_WEB ? 'fade' : 'slide'}
      transparent={IS_WEB}
      presentationStyle={IS_WEB ? undefined : 'pageSheet'}
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <Animated.View
          style={[
            styles.card,
            dynamicCardStyle,
            { transform: [{ translateY: dragY }, { translateX: dragX }], opacity: dragOpacity },
          ]}
          {...cardPanResponder.panHandlers}
        >
          {currentTrack?.thumbnailURL && (
            <Image
              source={{ uri: currentTrack.thumbnailURL }}
              style={styles.ambientBg}
              blurRadius={IS_WEB ? 36 : 55}
            />
          )}
          <View style={styles.ambientScrim} />

          {/* 상단 바 */}
          <View
            style={[styles.topBar, IS_WEB ? { touchAction: "none" } : null]}
            {...topBarPanResponder.panHandlers}
          >
            <TouchableOpacity style={styles.topBtn} onPress={onClose} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
              <Ionicons name="chevron-down" size={26} color="rgba(255,255,255,0.85)" />
            </TouchableOpacity>

            <View style={styles.topCenter}>
              {isAdPlaying ? (
                <Text style={styles.topStatusWarn}>광고 스킵 중</Text>
              ) : sleepTimerLabel ? (
                <Text style={styles.topStatusAccent}>취침 {sleepTimerLabel}</Text>
              ) : (
                <View style={styles.grabber} />
              )}
            </View>

            <TouchableOpacity style={styles.topBtn} onPress={onReloadEngine} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
              <Ionicons name="refresh" size={20} color="rgba(255,255,255,0.65)" />
            </TouchableOpacity>
          </View>

          {!currentTrack ? null : subView === 'lyrics' ? (
            /* 실시간 싱크 가사 뷰 */
            <View style={styles.subContainer}>
              <View style={styles.subHeader}>
                <View style={{ flex: 1, marginRight: 10, overflow: 'hidden' }}>
                  <MarqueeText
                    text={currentTrack.title}
                    style={styles.subTitle}
                    delay={500}
                    speed={30}
                  />
                  <Text style={styles.subSubtitle} numberOfLines={1}>
                    {lyricsState.found && lyricsState.trackName
                      ? `${lyricsState.trackName} · ${lyricsState.artistName}`
                      : currentTrack.artist}
                    {lyricsState.synced ? ' · 싱크' : ''}
                    {lyricsState.lang ? ` · ${lyricsState.lang}` : ''}
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.lyricSwitchBtn}
                  onPress={() => setShowLyricsPicker((prev) => !prev)}
                >
                  <Ionicons name="swap-horizontal" size={14} color="#E4E4E7" />
                  <Text style={styles.lyricSwitchText}>
                    {showLyricsPicker ? '가사 보기' : '변경'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity onPress={() => setSubView('player')} style={{ marginLeft: 10 }}>
                  <Text style={styles.doneText}>닫기</Text>
                </TouchableOpacity>
              </View>

              {lyricsState.loading ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator size="large" color="#FF2D55" />
                  <Text style={styles.centerHint}>가사를 불러오는 중...</Text>
                </View>
              ) : showLyricsPicker || !lyricsState.found ? (
                /* 가사 수동 검색 및 후보 선택 화면 */
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ paddingBottom: 24 }}
                >
                  {!lyricsState.found && (
                    <Text style={[styles.centerHint, { marginTop: 6, marginBottom: 12 }]}>
                      곡 제목과 정확히 일치하는 가사를 찾지 못했습니다.{"\n"}
                      가수명과 곡명을 다듬어 직접 검색해 보세요.
                    </Text>
                  )}

                  <View style={styles.manualLyricBar}>
                    <TextInput
                      style={styles.manualLyricInput}
                      placeholder="가수명 + 곡제목 (예: ILLIT Tick-Tack)"
                      placeholderTextColor="#8E8E93"
                      value={manualLyricsQuery}
                      onChangeText={setManualLyricsQuery}
                      onSubmitEditing={handleManualLyricsSearch}
                    />
                    <TouchableOpacity
                      style={styles.manualLyricBtn}
                      onPress={handleManualLyricsSearch}
                    >
                      <Text style={styles.manualLyricBtnText}>검색</Text>
                    </TouchableOpacity>
                  </View>

                  {lyricsState.candidates?.length > 0 && (
                    <View style={{ marginTop: 18 }}>
                      <Text style={styles.queueSectionHeader}>
                        검색된 가사 후보 ({lyricsState.candidates.length})
                      </Text>
                      {lyricsState.candidates.map((cand, i) => {
                        const selected = cand.id === lyricsState.selectedId;
                        return (
                          <TouchableOpacity
                            key={`${cand.id}_${i}`}
                            style={[styles.candRow, selected && styles.candRowActive]}
                            onPress={() => handleSelectLyricsCandidate(cand)}
                          >
                            <View style={{ flex: 1 }}>
                              <Text style={styles.candTitle} numberOfLines={1}>
                                {cand.trackName}
                              </Text>
                              <Text style={styles.candMeta} numberOfLines={1}>
                                {cand.artistName} · {cand.lang}
                                {cand.synced ? ' · 싱크' : ' · 일반'}
                              </Text>
                            </View>
                            {selected && (
                              <Ionicons name="checkmark-circle" size={20} color="#FF2D55" />
                            )}
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}
                </ScrollView>
              ) : (
                <View
                  style={{ flex: 1, position: 'relative' }}
                  {...(IS_WEB ? { onWheel: handleUserScrollInterrupt } : {})}
                >
                  <ScrollView
                    ref={lyricsScrollRef}
                    showsVerticalScrollIndicator={false}
                    scrollEventThrottle={16}
                    onLayout={(e) => {
                      viewportHeightRef.current = e.nativeEvent.layout.height;
                    }}
                    onScrollBeginDrag={handleUserScrollInterrupt}
                    onScroll={handleLyricsScroll}
                    contentContainerStyle={{ paddingVertical: 20, paddingBottom: 140 }}
                  >
                    {lyricsState.lines.map((line, i) => {
                      const isActive = lyricsState.synced && i === activeLyricIndex;
                      const isPast = lyricsState.synced && i < activeLyricIndex;
                      return (
                        <TouchableOpacity
                          key={`${i}_${line.timeSec}`}
                          activeOpacity={lyricsState.synced ? 0.6 : 1}
                          onLayout={(e) => {
                            lineLayoutMapRef.current[i] = {
                              y: e.nativeEvent.layout.y,
                              height: e.nativeEvent.layout.height,
                            };
                          }}
                          onPress={() => {
                            if (lyricsState.synced && typeof line.timeSec === 'number') {
                              updateFollowMode('auto');
                              onSeek(Math.max(0, line.timeSec - syncOffsetSec));
                            }
                          }}
                          style={styles.lyricLineWrap}
                        >
                          <Text
                            style={[
                              styles.lyricLineText,
                              isActive && styles.lyricLineActive,
                              isPast && styles.lyricLinePast,
                            ]}
                          >
                            {line.text}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>

                  {lyricsState.synced && lyricFollowMode === 'manual_away' && activeLyricIndex >= 0 && (
                    <TouchableOpacity
                      style={styles.resyncFab}
                      activeOpacity={0.85}
                      onPress={() => {
                        updateFollowMode('auto');
                        scrollToLyricIndex(activeLyricIndex, true);
                      }}
                    >
                      <Ionicons name="locate" size={15} color="#FFFFFF" />
                      <Text style={styles.resyncFabText}>현재 가사로</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}

              {/* 곡별 싱크 미세조절 바 (MV 인트로 등 타이밍 차이 즉시 보정 & 자동 저장) */}
              {lyricsState.found && lyricsState.synced && !showLyricsPicker && (
                <View style={styles.syncBar}>
                  <Text style={styles.syncLabel}>싱크 조절</Text>
                  <View style={styles.syncBtnGroup}>
                    <TouchableOpacity
                      style={styles.syncStepBtn}
                      onPress={() => handleAdjustSyncOffset(-0.5)}
                    >
                      <Text style={styles.syncStepText}>-0.5s</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.syncValueBtn}
                      onPress={() => handleAdjustSyncOffset(0)}
                    >
                      <Text
                        style={[
                          styles.syncValueText,
                          syncOffsetSec !== 0 && styles.syncValueActive,
                        ]}
                      >
                        {formatOffsetLabel(syncOffsetSec)}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.syncStepBtn}
                      onPress={() => handleAdjustSyncOffset(0.5)}
                    >
                      <Text style={styles.syncStepText}>+0.5s</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              <View style={styles.miniLyricFooter}>
                <TouchableOpacity onPress={onPlayPrev} style={styles.footerCtrlBtn}>
                  <Ionicons name="play-skip-back" size={24} color="#FFF" />
                </TouchableOpacity>
                <TouchableOpacity onPress={onTogglePlayPause} style={styles.footerPlayBtn}>
                  <Ionicons
                    name={isPlaying ? 'pause' : 'play'}
                    size={22}
                    color="#000"
                    style={!isPlaying && { marginLeft: 2 }}
                  />
                </TouchableOpacity>
                <TouchableOpacity onPress={onPlayNext} style={styles.footerCtrlBtn}>
                  <Ionicons name="play-skip-forward" size={24} color="#FFF" />
                </TouchableOpacity>
              </View>
            </View>
          ) : subView === 'queue' ? (
            /* 스포티파이식 3단 분리 대기열 뷰 */
            <View style={styles.subContainer}>
              <View style={styles.subHeader}>
                <Text style={styles.subTitle}>재생 대기열</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  {IS_WEB && isBgMode && bgQueueDirty && onRefreshBgQueue && (
                    <TouchableOpacity style={styles.bgQueueSyncPill} onPress={onRefreshBgQueue}>
                      <Text style={styles.bgQueueSyncPillText}>대기열 반영</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity onPress={() => setSubView('player')}>
                    <Text style={styles.doneText}>완료</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {IS_WEB && isBgMode && (
                <View style={styles.bgVideoSlotQueue}>
                  <div
                    id="musign-bg-slot-modal-queue"
                    style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
                  />
                </View>
              )}

              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: 32 }}
              >
                <Text style={styles.queueSectionHeader}>지금 재생 중</Text>
                <View style={styles.nowPlayingCard}>
                  <View style={styles.queueThumbFrame}>
                    <Image source={{ uri: currentTrack.thumbnailURL }} style={styles.queueThumb} />
                  </View>
                  <View style={styles.queueInfo}>
                    <MarqueeText
                      text={currentTrack.title}
                      style={styles.queueTitleActive}
                      delay={500}
                      speed={28}
                    />
                    <Text style={styles.queueArtist} numberOfLines={1}>
                      {currentTrack.artist}
                    </Text>
                  </View>
                  <Ionicons
                    name={isPlaying ? 'volume-high' : 'pause'}
                    size={18}
                    color="#FF2D55"
                    style={{ marginLeft: 8 }}
                  />
                </View>

                {manualQueue.length > 0 && (
                  <View style={styles.queueSectionBlock}>
                    <View style={styles.queueSectionHeaderRow}>
                      <Text style={styles.queueSectionHeader}>
                        다음 재생 목록 · {manualQueue.length}곡
                      </Text>
                      <TouchableOpacity onPress={onClearManualQueue}>
                        <Text style={styles.clearQueueText}>비우기</Text>
                      </TouchableOpacity>
                    </View>

                    {manualQueue.map((item, idx) => (
                      <TouchableOpacity
                        key={`manual_${item.videoID}_${idx}`}
                        style={styles.queueRow}
                        onPress={() => onSelectManualIndex(idx)}
                      >
                        <Text style={styles.manualBadgeNum}>{idx + 1}</Text>
                        <View style={styles.queueThumbFrame}>
                          <Image source={{ uri: item.thumbnailURL }} style={styles.queueThumb} />
                        </View>
                        <View style={styles.queueInfo}>
                          <MarqueeText
                            text={item.title}
                            style={styles.queueTitle}
                            delay={500}
                            speed={28}
                          />
                          <Text style={styles.queueArtist} numberOfLines={1}>
                            {item.artist} · {item.durationText}
                          </Text>
                        </View>
                        {idx > 0 && (
                          <TouchableOpacity
                            style={styles.queueIconBtn}
                            onPress={() => onMoveManualUp(idx)}
                          >
                            <Ionicons name="arrow-up" size={16} color="rgba(255,255,255,0.65)" />
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={styles.queueIconBtn}
                          onPress={() => onRemoveManualIndex(idx)}
                        >
                          <Ionicons name="close" size={17} color="#8E8E93" />
                        </TouchableOpacity>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                <View style={styles.queueSectionBlock}>
                  <View style={styles.queueSectionHeaderRow}>
                    <Text style={styles.queueSectionHeader}>
                      {isAutoplay
                        ? `추천 대기열 · ${autoQueue.length}곡`
                        : `다음 목록 · ${autoQueue.length}곡`}
                    </Text>

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <TouchableOpacity
                        style={[styles.toolPill, isAutoplay && styles.toolPillActive]}
                        onPress={onToggleAutoplay}
                      >
                        <Ionicons
                          name="infinite"
                          size={14}
                          color={isAutoplay ? '#FF2D55' : 'rgba(255,255,255,0.65)'}
                        />
                        <Text style={[styles.toolPillText, isAutoplay && styles.toolPillTextActive]}>
                          {isAutoplay ? '자동 추천' : '일반 목록'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.toolRefreshBtn}
                        onPress={onFillRelated}
                        disabled={isLoadingRelated}
                      >
                        {isLoadingRelated ? (
                          <ActivityIndicator size="small" color="#FF2D55" />
                        ) : (
                          <Ionicons name="sparkles" size={14} color="#FF2D55" />
                        )}
                      </TouchableOpacity>
                    </View>
                  </View>

                  {autoQueue.length === 0 ? (
                    <Text style={styles.emptyQueueText}>
                      {isLoadingRelated
                        ? '비슷한 분위기의 추천곡 20곡을 채우는 중...'
                        : '추천 대기열이 비어 있습니다'}
                    </Text>
                  ) : (
                    autoQueue.map((item, idx) => (
                      <TouchableOpacity
                        key={`auto_${item.videoID}_${idx}`}
                        style={styles.queueRow}
                        onPress={() => onSelectAutoIndex(idx)}
                      >
                        <Text style={styles.queueNum}>{idx + 1}</Text>
                        <View style={styles.queueThumbFrame}>
                          <Image source={{ uri: item.thumbnailURL }} style={styles.queueThumb} />
                        </View>
                        <View style={styles.queueInfo}>
                          <MarqueeText
                            text={item.title}
                            style={styles.queueTitle}
                            delay={500}
                            speed={28}
                          />
                          <Text style={styles.queueArtist} numberOfLines={1}>
                            {item.artist} · {item.durationText}
                          </Text>
                        </View>

                        <TouchableOpacity
                          style={styles.queueIconBtn}
                          onPress={() => onPromoteAutoToManual(idx)}
                        >
                          <Ionicons name="arrow-up" size={16} color="rgba(255,255,255,0.6)" />
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.queueIconBtn}
                          onPress={() => onRemoveAutoIndex(idx)}
                        >
                          <Ionicons name="close" size={17} color="#8E8E93" />
                        </TouchableOpacity>
                      </TouchableOpacity>
                    ))
                  )}
                </View>
              </ScrollView>
            </View>
          ) : subView === 'sleep' ? (
            /* 취침 타이머 뷰 */
            <View style={styles.subContainer}>
              <View style={styles.subHeader}>
                <Text style={styles.subTitle}>취침 타이머</Text>
                <TouchableOpacity onPress={() => setSubView('player')}>
                  <Text style={styles.doneText}>닫기</Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingBottom: 28 }}
              >
                {sleepMode === 'timer' && sleepRemainSec > 0 && (
                  <View style={styles.activeSleepCard}>
                    <Text style={styles.activeSleepTime}>{formatCountdown(sleepRemainSec)}</Text>
                    <View style={styles.sleepAdjustRow}>
                      <TouchableOpacity
                        style={styles.adjustBtn}
                        onPress={() => onAdjustSleepTimer(-10)}
                      >
                        <Text style={styles.adjustBtnText}>-10분</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.adjustBtn}
                        onPress={() => onAdjustSleepTimer(10)}
                      >
                        <Text style={styles.adjustBtnText}>+10분</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.adjustBtn, styles.adjustOffBtn]}
                        onPress={() => onSetSleepTimer('off', 0)}
                      >
                        <Text style={[styles.adjustBtnText, { color: '#FF453A' }]}>해제</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}

                <Text style={styles.queueSectionHeader}>직접 시간 설정</Text>
                <View style={styles.customSleepRow}>
                  <TextInput
                    style={styles.sleepNumInput}
                    placeholder="0"
                    placeholderTextColor="#6E6E73"
                    keyboardType="number-pad"
                    maxLength={2}
                    value={customHours}
                    onChangeText={(t) => setCustomHours(t.replace(/[^0-9]/g, ''))}
                  />
                  <Text style={styles.sleepUnitText}>시간</Text>

                  <TextInput
                    style={styles.sleepNumInput}
                    placeholder="30"
                    placeholderTextColor="#6E6E73"
                    keyboardType="number-pad"
                    maxLength={3}
                    value={customMinutes}
                    onChangeText={(t) => setCustomMinutes(t.replace(/[^0-9]/g, ''))}
                    onSubmitEditing={handleApplyCustomSleep}
                  />
                  <Text style={styles.sleepUnitText}>분</Text>

                  <TouchableOpacity style={styles.sleepApplyBtn} onPress={handleApplyCustomSleep}>
                    <Text style={styles.sleepApplyText}>적용</Text>
                  </TouchableOpacity>
                </View>

                <Text style={[styles.queueSectionHeader, { marginTop: 18 }]}>단축 설정</Text>
                <View style={styles.sleepGrid}>
                  {SLEEP_SHORTCUTS.map((opt) => (
                    <TouchableOpacity
                      key={opt.label}
                      style={[
                        styles.sleepChip,
                        opt.mode === 'off' && styles.sleepChipMuted,
                      ]}
                      onPress={() => {
                        onSetSleepTimer(opt.mode, opt.minutes);
                        setSubView('player');
                      }}
                    >
                      <Ionicons
                        name={opt.icon}
                        size={16}
                        color={opt.mode === 'off' ? '#8E8E93' : '#FF2D55'}
                      />
                      <Text style={styles.sleepChipText}>{opt.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>
            </View>
          ) : (
            /* 메인 플레이어 뷰 */
            <View style={styles.playerBody}>
              <View style={styles.artStage}>
                {IS_WEB && isBgMode ? (
                  <View style={styles.bgVideoSlotPlayer}>
                    <div
                      id="musign-bg-slot-modal-player"
                      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
                    />
                  </View>
                ) : (
                  <Animated.View style={[styles.artworkShadow, { transform: [{ scale: artScale }] }]}>
                    <View style={styles.artworkFrame}>
                      <Image source={{ uri: currentTrack.thumbnailURL }} style={styles.artworkImage} />
                    </View>
                  </Animated.View>
                )}
              </View>

              <View style={styles.metaRow}>
                <View style={{ flex: 1, marginRight: 10 }}>
                  <MarqueeText text={currentTrack.title} style={styles.trackTitle} />
                  <Text style={styles.trackArtist} numberOfLines={1}>
                    {currentTrack.artist}
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.metaIconBtn}
                  onPress={() => onOpenPlaylistPicker(currentTrack)}
                >
                  <Ionicons name="add-circle-outline" size={25} color="rgba(255,255,255,0.8)" />
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.metaIconBtn}
                  onPress={() => onToggleSave(currentTrack)}
                >
                  <Ionicons
                    name={isSaved ? 'heart' : 'heart-outline'}
                    size={24}
                    color={isSaved ? '#FF2D55' : 'rgba(255,255,255,0.8)'}
                  />
                </TouchableOpacity>
              </View>

              <View style={styles.seekWrap}>
                <SeekBar
                  positionSec={positionSec}
                  durationSec={durationSec}
                  onSeek={onSeek}
                />
              </View>

              <View style={styles.controlsRow}>
                <TouchableOpacity onPress={onToggleShuffle} style={styles.sideCtrl}>
                  <Ionicons
                    name="shuffle"
                    size={22}
                    color={isShuffle ? '#FF2D55' : 'rgba(255,255,255,0.55)'}
                  />
                </TouchableOpacity>

                <TouchableOpacity onPress={onPlayPrev} style={styles.skipBtn}>
                  <Ionicons name="play-skip-back" size={32} color="#FFFFFF" />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={onTogglePlayPause}
                  activeOpacity={0.85}
                  style={styles.playButton}
                >
                  {isLoadingAudio ? (
                    <ActivityIndicator size="small" color="#000000" />
                  ) : (
                    <Ionicons
                      name={isPlaying ? 'pause' : 'play'}
                      size={34}
                      color="#000000"
                      style={!isPlaying && { marginLeft: 3 }}
                    />
                  )}
                </TouchableOpacity>

                <TouchableOpacity onPress={onPlayNext} style={styles.skipBtn}>
                  <Ionicons name="play-skip-forward" size={32} color="#FFFFFF" />
                </TouchableOpacity>

                <TouchableOpacity onPress={onCycleRepeat} style={styles.sideCtrl}>
                  <Ionicons
                    name="repeat"
                    size={22}
                    color={repeatMode !== 'off' ? '#FF2D55' : 'rgba(255,255,255,0.55)'}
                  />
                  {repeatBadge && <Text style={styles.repeatBadge}>{repeatBadge}</Text>}
                </TouchableOpacity>
              </View>

              <View style={styles.bottomActions}>
                <TouchableOpacity
                  style={styles.bottomBtn}
                  onPress={() => setSubView('lyrics')}
                >
                  <Ionicons name="chatbox-ellipses-outline" size={18} color="rgba(255,255,255,0.72)" />
                  <Text style={styles.bottomBtnText}>가사</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.bottomBtn}
                  onPress={() => setSubView('sleep')}
                >
                  <Ionicons
                    name="moon-outline"
                    size={18}
                    color={sleepTimerLabel ? '#FF2D55' : 'rgba(255,255,255,0.72)'}
                  />
                  <Text style={[styles.bottomBtnText, sleepTimerLabel && { color: '#FF2D55' }]}>
                    {sleepTimerLabel || '취침'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.bottomBtn}
                  onPress={() => setSubView('queue')}
                >
                  <Ionicons name="list" size={19} color="rgba(255,255,255,0.72)" />
                  <Text style={styles.bottomBtnText}>대기열 ({totalUpcomingCount})</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: IS_WEB ? 'rgba(0, 0, 0, 0.84)' : '#0B0B0D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    flex: 1,
    width: '100%',
    maxWidth: IS_WEB ? 430 : undefined,
    maxHeight: IS_WEB ? 860 : undefined,
    borderRadius: IS_WEB ? 24 : 0,
    overflow: 'hidden',
    backgroundColor: '#121214',
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'ios' ? 16 : 14,
    paddingBottom: Platform.OS === 'ios' ? 28 : 20,
    borderWidth: IS_WEB ? 1 : 0,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  ambientBg: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.45,
    transform: [{ scale: 1.5 }],
  },
  ambientScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(12, 12, 15, 0.74)',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 48,
    marginBottom: 4,
  },
  topBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCenter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabber: {
    width: 42,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.32)',
  },
  topStatusWarn: { color: '#FF9F0A', fontSize: 12, fontWeight: '700' },
  topStatusAccent: { color: '#FF2D55', fontSize: 12, fontWeight: '700' },
  playerBody: {
    flex: 1,
    justifyContent: 'space-between',
  },
  bgVideoSlotPlayer: {
    position: 'relative',
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#000',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  bgVideoSlotQueue: {
    position: 'relative',
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#000',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    marginBottom: 12,
  },
  bgQueueSyncPill: {
    backgroundColor: '#FF2D55',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  bgQueueSyncPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  artStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
  },
  artworkShadow: {
    shadowColor: '#000',
    shadowOpacity: 0.55,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 14 },
    elevation: 16,
  },
  artworkFrame: {
    width: 288,
    height: 288,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#1C1C1E',
  },
  artworkImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
    transform: [{ scale: 1.36 }],
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 18,
  },
  trackTitle: {
    color: '#FFFFFF',
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  trackArtist: {
    color: 'rgba(255, 255, 255, 0.65)',
    fontSize: 15,
    marginTop: 4,
  },
  metaIconBtn: {
    padding: 6,
    marginLeft: 2,
  },
  seekWrap: {
    marginBottom: 20,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
    paddingHorizontal: 4,
  },
  sideCtrl: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  repeatBadge: {
    color: '#FF2D55',
    fontSize: 9,
    fontWeight: '800',
    marginTop: -2,
  },
  skipBtn: {
    padding: 8,
  },
  playButton: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomActions: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255, 255, 255, 0.12)',
  },
  bottomBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  bottomBtnText: {
    color: 'rgba(255, 255, 255, 0.78)',
    fontSize: 13,
    fontWeight: '600',
  },
  subContainer: {
    flex: 1,
    marginTop: 10,
  },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  subTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
  },
  subSubtitle: {
    color: 'rgba(255, 255, 255, 0.55)',
    fontSize: 12,
    marginTop: 2,
  },
  doneText: {
    color: '#FF2D55',
    fontSize: 15,
    fontWeight: '600',
  },
  lyricSwitchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 12,
  },
  lyricSwitchText: {
    color: '#E4E4E7',
    fontSize: 12,
    fontWeight: '600',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  centerHint: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 13,
    lineHeight: 20,
    marginTop: 12,
    textAlign: 'center',
  },
  manualLyricBar: {
    flexDirection: 'row',
    width: '100%',
    gap: 8,
    marginTop: 6,
  },
  manualLyricInput: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.1)',
    color: '#FFF',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
    fontSize: 14,
    ...(IS_WEB ? { outlineStyle: 'none' } : {}),
  },
  manualLyricBtn: {
    backgroundColor: '#FF2D55',
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  manualLyricBtnText: { color: '#FFF', fontWeight: '700', fontSize: 13 },
  candRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  candRowActive: {
    backgroundColor: 'rgba(255, 45, 85, 0.14)',
  },
  candTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  candMeta: { color: 'rgba(255,255,255,0.55)', fontSize: 12, marginTop: 2 },
  lyricLineWrap: {
    paddingVertical: 9,
  },
  lyricLineText: {
    color: 'rgba(255, 255, 255, 0.5)',
    fontSize: 20,
    fontWeight: '700',
    lineHeight: 28,
    letterSpacing: -0.3,
  },
  lyricLineActive: {
    color: '#FFFFFF',
    fontSize: 22,
  },
  lyricLinePast: {
    color: 'rgba(255, 255, 255, 0.3)',
  },
  resyncFab: {
    position: 'absolute',
    right: 6,
    bottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 45, 85, 0.92)',
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 18,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  resyncFabText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  syncBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  syncLabel: {
    color: 'rgba(255,255,255,0.55)',
    fontSize: 12,
    fontWeight: '600',
  },
  syncBtnGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  syncStepBtn: {
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  syncStepText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  syncValueBtn: {
    minWidth: 52,
    alignItems: 'center',
    paddingVertical: 5,
  },
  syncValueText: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  syncValueActive: {
    color: '#FF2D55',
  },
  miniLyricFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 32,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.12)',
  },
  footerCtrlBtn: { padding: 8 },
  footerPlayBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueSectionBlock: {
    marginTop: 16,
  },
  queueSectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  queueSectionHeader: {
    color: 'rgba(255, 255, 255, 0.6)',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.2,
    marginBottom: 8,
  },
  clearQueueText: {
    color: '#FF2D55',
    fontSize: 12,
    fontWeight: '600',
  },
  nowPlayingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 45, 85, 0.14)',
  },
  toolPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  toolPillActive: {
    backgroundColor: 'rgba(255, 45, 85, 0.18)',
  },
  toolPillText: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 11,
    fontWeight: '600',
  },
  toolPillTextActive: {
    color: '#FF2D55',
  },
  toolRefreshBtn: {
    padding: 6,
  },
  emptyQueueText: {
    color: 'rgba(255,255,255,0.5)',
    textAlign: 'center',
    marginTop: 28,
    fontSize: 13,
  },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderRadius: 10,
  },
  queueNum: {
    width: 22,
    color: 'rgba(255,255,255,0.4)',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    marginRight: 6,
    fontVariant: ['tabular-nums'],
  },
  manualBadgeNum: {
    width: 22,
    color: '#FF2D55',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
    marginRight: 6,
    fontVariant: ['tabular-nums'],
  },
  queueThumbFrame: {
    width: 42,
    height: 42,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: '#1C1C1E',
  },
  queueThumb: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
    transform: [{ scale: 1.36 }],
  },
  queueInfo: {
    flex: 1,
    marginLeft: 10,
    overflow: 'hidden',
  },
  queueTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  queueTitleActive: {
    color: '#FF2D55',
    fontSize: 14,
    fontWeight: '700',
  },
  queueArtist: {
    color: 'rgba(255, 255, 255, 0.55)',
    fontSize: 12,
    marginTop: 2,
  },
  queueIconBtn: {
    padding: 7,
  },
  activeSleepCard: {
    backgroundColor: 'rgba(255, 45, 85, 0.14)',
    borderRadius: 14,
    padding: 14,
    marginBottom: 18,
    alignItems: 'center',
  },
  activeSleepTime: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginBottom: 10,
  },
  sleepAdjustRow: {
    flexDirection: 'row',
    gap: 8,
  },
  adjustBtn: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
  },
  adjustOffBtn: {
    backgroundColor: 'rgba(255, 69, 58, 0.16)',
  },
  adjustBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  customSleepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sleepNumInput: {
    width: 60,
    height: 42,
    backgroundColor: 'rgba(255,255,255,0.1)',
    color: '#FFFFFF',
    borderRadius: 10,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
    ...(IS_WEB ? { outlineStyle: 'none' } : {}),
  },
  sleepUnitText: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 14,
    fontWeight: '600',
  },
  sleepApplyBtn: {
    marginLeft: 'auto',
    backgroundColor: '#FF2D55',
    paddingHorizontal: 16,
    height: 42,
    borderRadius: 10,
    justifyContent: 'center',
  },
  sleepApplyText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  sleepGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  sleepChip: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
    paddingVertical: 13,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  sleepChipMuted: {
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  sleepChipText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
});