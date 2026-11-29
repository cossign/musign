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
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import SeekBar from './SeekBar';
import MarqueeText from './MarqueeText';
import { fetchLyrics } from '../services/lyricsService';

const IS_WEB = Platform.OS === 'web';

const SLEEP_OPTIONS = [
  { label: '타이머 끄기', mode: 'off', minutes: 0, icon: 'close-circle-outline' },
  { label: '현재 곡 끝까지', mode: 'endOfTrack', minutes: 0, icon: 'musical-note-outline' },
  { label: '15분 뒤 종료', mode: 'timer', minutes: 15, icon: 'moon-outline' },
  { label: '30분 뒤 종료', mode: 'timer', minutes: 30, icon: 'moon-outline' },
  { label: '60분 뒤 종료', mode: 'timer', minutes: 60, icon: 'moon-outline' },
];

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
  onReloadEngine,
  onFillRelated,
}) {
  const [subView, setSubView] = useState('player'); // 'player' | 'lyrics' | 'queue' | 'sleep'
  const [lyricsState, setLyricsState] = useState({
    loading: false,
    found: false,
    synced: false,
    lines: [],
  });
  const [manualLyricsQuery, setManualLyricsQuery] = useState('');

  const artScale = useRef(new Animated.Value(isPlaying ? 1 : 0.9)).current;
  const lyricsScrollRef = useRef(null);
  const lineYMapRef = useRef({});
  const userScrollingUntilRef = useRef(0);

  useEffect(() => {
    Animated.spring(artScale, {
      toValue: isPlaying ? 1 : 0.9,
      friction: 7,
      tension: 90,
      useNativeDriver: !IS_WEB,
    }).start();
  }, [isPlaying, artScale]);

  useEffect(() => {
    if (!visible) setSubView('player');
  }, [visible]);

  useEffect(() => {
    if (!visible || subView !== 'lyrics' || !currentTrack?.videoID) return;
    let active = true;
    lineYMapRef.current = {};
    setLyricsState((prev) => ({ ...prev, loading: true }));

    fetchLyrics({
      videoID: currentTrack.videoID,
      title: currentTrack.title,
      artist: currentTrack.artist,
      durationSec,
    }).then((res) => {
      if (!active) return;
      setLyricsState({ loading: false, ...res });
    });

    return () => {
      active = false;
    };
  }, [visible, subView, currentTrack?.videoID]);

  const handleManualLyricsSearch = async () => {
    const q = manualLyricsQuery.trim();
    if (!q || !currentTrack) return;
    lineYMapRef.current = {};
    setLyricsState((prev) => ({ ...prev, loading: true }));
    const res = await fetchLyrics({
      videoID: currentTrack.videoID,
      title: currentTrack.title,
      artist: currentTrack.artist,
      durationSec,
      manualQuery: q,
    });
    setLyricsState({ loading: false, ...res });
  };

  const activeLyricIndex = useMemo(() => {
    if (!lyricsState.synced || lyricsState.lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lyricsState.lines.length; i += 1) {
      if (lyricsState.lines[i].timeSec <= positionSec + 0.35) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [lyricsState.synced, lyricsState.lines, positionSec]);

  useEffect(() => {
    if (subView !== 'lyrics' || activeLyricIndex < 0) return;
    if (Date.now() < userScrollingUntilRef.current) return;
    const y = lineYMapRef.current[activeLyricIndex];
    if (typeof y === 'number' && lyricsScrollRef.current?.scrollTo) {
      lyricsScrollRef.current.scrollTo({ y: Math.max(0, y - 150), animated: true });
    }
  }, [activeLyricIndex, subView]);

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
        <View style={styles.card}>
          {currentTrack?.thumbnailURL && (
            <Image
              source={{ uri: currentTrack.thumbnailURL }}
              style={styles.ambientBg}
              blurRadius={IS_WEB ? 36 : 55}
            />
          )}
          <View style={styles.ambientScrim} />

          {/* 상단 바 */}
          <View style={styles.topBar}>
            <TouchableOpacity style={styles.topBtn} onPress={onClose}>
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

            <TouchableOpacity style={styles.topBtn} onPress={onReloadEngine}>
              <Ionicons name="refresh" size={20} color="rgba(255,255,255,0.65)" />
            </TouchableOpacity>
          </View>

          {!currentTrack ? null : subView === 'lyrics' ? (
            /* 실시간 싱크 가사 뷰 */
            <View style={styles.subContainer}>
              <View style={styles.subHeader}>
                <View style={{ flex: 1, marginRight: 10 }}>
                  <Text style={styles.subTitle} numberOfLines={1}>
                    {currentTrack.title}
                  </Text>
                  <Text style={styles.subSubtitle} numberOfLines={1}>
                    {currentTrack.artist}
                    {lyricsState.synced ? ' · 실시간 싱크' : ''}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setSubView('player')}>
                  <Text style={styles.doneText}>닫기</Text>
                </TouchableOpacity>
              </View>

              {lyricsState.loading ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator size="large" color="#FF2D55" />
                  <Text style={styles.centerHint}>가사를 불러오는 중...</Text>
                </View>
              ) : !lyricsState.found ? (
                <View style={styles.centerBox}>
                  <Ionicons name="document-text-outline" size={40} color="rgba(255,255,255,0.3)" />
                  <Text style={styles.centerHint}>자동 매칭된 가사를 찾지 못했습니다</Text>
                  <View style={styles.manualLyricBar}>
                    <TextInput
                      style={styles.manualLyricInput}
                      placeholder="가수명 + 곡제목 직접 입력"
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
                </View>
              ) : (
                <ScrollView
                  ref={lyricsScrollRef}
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={{ paddingVertical: 20, paddingBottom: 140 }}
                  onScrollBeginDrag={() => {
                    userScrollingUntilRef.current = Date.now() + 4500;
                  }}
                >
                  {lyricsState.lines.map((line, i) => {
                    const isActive = lyricsState.synced && i === activeLyricIndex;
                    const isPast = lyricsState.synced && i < activeLyricIndex;
                    return (
                      <TouchableOpacity
                        key={`${i}_${line.timeSec}`}
                        activeOpacity={lyricsState.synced ? 0.6 : 1}
                        onLayout={(e) => {
                          lineYMapRef.current[i] = e.nativeEvent.layout.y;
                        }}
                        onPress={() => {
                          if (lyricsState.synced && typeof line.timeSec === 'number') {
                            userScrollingUntilRef.current = 0;
                            onSeek(line.timeSec);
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
                <TouchableOpacity onPress={() => setSubView('player')}>
                  <Text style={styles.doneText}>완료</Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: 32 }}
              >
                {/* 1. 지금 재생 중 */}
                <Text style={styles.queueSectionHeader}>지금 재생 중</Text>
                <View style={styles.nowPlayingCard}>
                  <View style={styles.queueThumbFrame}>
                    <Image source={{ uri: currentTrack.thumbnailURL }} style={styles.queueThumb} />
                  </View>
                  <View style={styles.queueInfo}>
                    <Text style={styles.queueTitleActive} numberOfLines={1}>
                      {currentTrack.title}
                    </Text>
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

                {/* 2. 다음 재생 목록 (수동 예약 우선순위 큐) */}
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
                          <Text style={styles.queueTitle} numberOfLines={1}>
                            {item.title}
                          </Text>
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

                {/* 3. 추천 대기열 (자동 추천 20곡 또는 일반 목록) */}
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
                          <Text style={styles.queueTitle} numberOfLines={1}>
                            {item.title}
                          </Text>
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
              {SLEEP_OPTIONS.map((opt) => (
                <TouchableOpacity
                  key={opt.label}
                  style={styles.sleepRow}
                  onPress={() => {
                    onSetSleepTimer(opt.mode, opt.minutes);
                    setSubView('player');
                  }}
                >
                  <Ionicons name={opt.icon} size={20} color="#FF2D55" />
                  <Text style={styles.sleepText}>{opt.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : (
            /* 메인 플레이어 뷰 */
            <View style={styles.playerBody}>
              <View style={styles.artStage}>
                <Animated.View style={[styles.artworkShadow, { transform: [{ scale: artScale }] }]}>
                  <View style={styles.artworkFrame}>
                    <Image source={{ uri: currentTrack.thumbnailURL }} style={styles.artworkImage} />
                  </View>
                </Animated.View>
              </View>

              <View style={styles.metaRow}>
                <View style={{ flex: 1, marginRight: 10 }}>
                  <MarqueeText
                    text={currentTrack.title}
                    style={styles.trackTitle}
                  />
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

              {/* 하단 3단 유틸리티 바 */}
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
                  <Text style={styles.bottomBtnText}>
                    대기열 ({totalUpcomingCount})
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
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
    height: 40,
  },
  topBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCenter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
  },
  topStatusWarn: { color: '#FF9F0A', fontSize: 12, fontWeight: '700' },
  topStatusAccent: { color: '#FF2D55', fontSize: 12, fontWeight: '700' },
  playerBody: {
    flex: 1,
    justifyContent: 'space-between',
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
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  centerHint: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 14,
    marginTop: 12,
    textAlign: 'center',
  },
  manualLyricBar: {
    flexDirection: 'row',
    width: '100%',
    gap: 8,
    marginTop: 18,
  },
  manualLyricInput: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.1)',
    color: '#FFF',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
    fontSize: 14,
  },
  manualLyricBtn: {
    backgroundColor: '#FF2D55',
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  manualLyricBtnText: { color: '#FFF', fontWeight: '700', fontSize: 13 },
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
  miniLyricFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 32,
    paddingTop: 12,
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
    marginBottom: 6,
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
  sleepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  sleepText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '500',
  },
});