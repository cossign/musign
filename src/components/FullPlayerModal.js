import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  Image,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  Animated,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import SeekBar from './SeekBar';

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
  queue,
  currentIndex,
  isSaved,
  sleepTimerLabel,
  onTogglePlayPause,
  onPlayNext,
  onPlayPrev,
  onSeek,
  onCycleRepeat,
  onToggleShuffle,
  onToggleSave,
  onOpenPlaylistPicker,
  onSelectQueueIndex,
  onRemoveQueueIndex,
  onSetSleepTimer,
  onReloadEngine,
  isLoadingRelated,
  onFillRelated,
}) {
  const [subView, setSubView] = useState('player'); // 'player' | 'queue' | 'sleep'
  const artScale = useRef(new Animated.Value(isPlaying ? 1 : 0.9)).current;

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

  const repeatBadge = repeatMode === 'one' ? '1' : repeatMode === 'all' ? 'ALL' : null;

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
          {/* Apple Music 스타일 블러 아트워크 앰비언트 배경 */}
          {currentTrack?.thumbnailURL && (
            <Image
              source={{ uri: currentTrack.thumbnailURL }}
              style={styles.ambientBg}
              blurRadius={IS_WEB ? 36 : 55}
            />
          )}
          <View style={styles.ambientScrim} />

          {/* 상단 핸들 / 닫기 바 */}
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

          {!currentTrack ? null : subView === 'queue' ? (
            /* 대기열 뷰 */
            <View style={styles.subContainer}>
              <View style={styles.subHeader}>
                <Text style={styles.subTitle}>재생 대기열 · {queue.length}곡</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                  <TouchableOpacity
                    onPress={onFillRelated}
                    disabled={isLoadingRelated}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                  >
                    {isLoadingRelated ? (
                      <ActivityIndicator size="small" color="#FF2D55" />
                    ) : (
                      <Ionicons name="sparkles" size={14} color="#FF2D55" />
                    )}
                    <Text style={{ color: '#FF2D55', fontSize: 13, fontWeight: '600' }}>
                      {isLoadingRelated ? '탐색 중' : '추천곡 채우기'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setSubView('player')}>
                    <Text style={styles.doneText}>완료</Text>
                  </TouchableOpacity>
                </View>
              </View>
              {isLoadingRelated && queue.length <= 1 && (
                <Text style={{ color: 'rgba(255,255,255,0.55)', fontSize: 13, marginBottom: 10 }}>
                  비슷한 분위기의 추천곡을 대기열에 채우는 중...
                </Text>
              )}
              <FlatList
                data={queue}
                keyExtractor={(item, idx) => `${item.videoID}_${idx}`}
                showsVerticalScrollIndicator={false}
                renderItem={({ item, index }) => {
                  const active = index === currentIndex;
                  return (
                    <TouchableOpacity
                      style={[styles.queueRow, active && styles.queueRowActive]}
                      onPress={() => onSelectQueueIndex(index)}
                    >
                      <View style={styles.queueThumbFrame}>
                        <Image source={{ uri: item.thumbnailURL }} style={styles.queueThumb} />
                      </View>
                      <View style={styles.queueInfo}>
                        <Text
                          style={[styles.queueTitle, active && styles.queueTitleActive]}
                          numberOfLines={1}
                        >
                          {item.title}
                        </Text>
                        <Text style={styles.queueArtist} numberOfLines={1}>
                          {item.artist} · {item.durationText}
                        </Text>
                      </View>
                      {!active && (
                        <TouchableOpacity
                          style={styles.removeBtn}
                          onPress={() => onRemoveQueueIndex(index)}
                        >
                          <Ionicons name="close" size={18} color="#8E8E93" />
                        </TouchableOpacity>
                      )}
                    </TouchableOpacity>
                  );
                }}
              />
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
                  <Text style={styles.trackTitle} numberOfLines={1}>
                    {currentTrack.title}
                  </Text>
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

              {/* 하단 미니멀 액션 바 */}
              <View style={styles.bottomActions}>
                <TouchableOpacity
                  style={styles.bottomBtn}
                  onPress={() => setSubView('sleep')}
                >
                  <Ionicons
                    name="moon-outline"
                    size={18}
                    color={sleepTimerLabel ? '#FF2D55' : 'rgba(255,255,255,0.65)'}
                  />
                  <Text style={[styles.bottomBtnText, sleepTimerLabel && { color: '#FF2D55' }]}>
                    {sleepTimerLabel || '취침 타이머'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.bottomBtn}
                  onPress={() => setSubView('queue')}
                >
                  <Ionicons name="list" size={19} color="rgba(255,255,255,0.65)" />
                  <Text style={styles.bottomBtnText}>대기열 ({queue.length})</Text>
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
    backgroundColor: 'rgba(12, 12, 15, 0.72)',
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
    width: 290,
    height: 290,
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
    paddingHorizontal: 14,
  },
  bottomBtnText: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 13,
    fontWeight: '600',
  },
  subContainer: {
    flex: 1,
    marginTop: 12,
  },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  subTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
  },
  doneText: {
    color: '#FF2D55',
    fontSize: 15,
    fontWeight: '600',
  },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  queueRowActive: {
    backgroundColor: 'rgba(255, 45, 85, 0.14)',
  },
  queueThumbFrame: {
    width: 44,
    height: 44,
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
    marginLeft: 12,
  },
  queueTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  queueTitleActive: {
    color: '#FF2D55',
  },
  queueArtist: {
    color: 'rgba(255, 255, 255, 0.55)',
    fontSize: 12,
    marginTop: 2,
  },
  removeBtn: {
    padding: 8,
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