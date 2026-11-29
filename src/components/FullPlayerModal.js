import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  Image,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const SLEEP_OPTIONS = [
  { label: '타이머 끄기', mode: 'off', minutes: 0 },
  { label: '현재 곡 끝까지', mode: 'endOfTrack', minutes: 0 },
  { label: '15분 뒤 종료', mode: 'timer', minutes: 15 },
  { label: '30분 뒤 종료', mode: 'timer', minutes: 30 },
  { label: '60분 뒤 종료', mode: 'timer', minutes: 60 },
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
}) {
  const [progressBarWidth, setProgressBarWidth] = useState(1);
  const [subView, setSubView] = useState('player'); // 'player' | 'queue' | 'sleep'

  const formatTime = (seconds) => {
    const totalSec = Math.floor(seconds || 0);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec < 10 ? '0' : ''}${sec}`;
  };

  const progressRatio = Math.min(Math.max(positionSec / Math.max(durationSec, 1), 0), 1);

  const handleBarPress = (evt) => {
    if (!durationSec) return;
    const ratio = Math.min(Math.max(evt.nativeEvent.locationX / progressBarWidth, 0), 1);
    onSeek(ratio * durationSec);
  };

  const repeatLabel =
    repeatMode === 'one' ? '1' : repeatMode === 'all' ? 'ALL' : null;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.topIconBtn}
            onPress={() => setSubView(subView === 'player' ? 'queue' : 'player')}
          >
            <Ionicons
              name={subView === 'queue' ? 'musical-note' : 'list'}
              size={24}
              color={subView === 'queue' ? '#FF2D55' : '#D1D1D6'}
            />
          </TouchableOpacity>

          <View style={styles.statusPill}>
            <View style={[styles.statusDot, { backgroundColor: isAdPlaying ? '#FF9F0A' : '#30D158' }]} />
            <Text style={styles.statusText}>
              {isAdPlaying ? '광고 스킵 중' : sleepTimerLabel ? `취침 ${sleepTimerLabel}` : '저데이터 백그라운드'}
            </Text>
          </View>

          <TouchableOpacity style={styles.topIconBtn} onPress={onClose}>
            <Ionicons name="chevron-down" size={28} color="#8E8E93" />
          </TouchableOpacity>
        </View>

        {!currentTrack ? null : subView === 'queue' ? (
          <View style={styles.subContainer}>
            <Text style={styles.subTitle}>재생 대기열 ({queue.length}곡)</Text>
            <FlatList
              data={queue}
              keyExtractor={(item, idx) => `${item.videoID}_${idx}`}
              renderItem={({ item, index }) => {
                const active = index === currentIndex;
                return (
                  <TouchableOpacity
                    style={[styles.queueRow, active && styles.queueRowActive]}
                    onPress={() => onSelectQueueIndex(index)}
                  >
                    <Image source={{ uri: item.thumbnailURL }} style={styles.queueThumb} />
                    <View style={styles.queueInfo}>
                      <Text
                        style={[styles.queueTitle, active && { color: '#FF2D55' }]}
                        numberOfLines={1}
                      >
                        {item.title}
                      </Text>
                      <Text style={styles.queueArtist} numberOfLines={1}>
                        {item.artist} • {item.durationText}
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
          <View style={styles.subContainer}>
            <Text style={styles.subTitle}>취침 타이머 설정</Text>
            {SLEEP_OPTIONS.map((opt) => (
              <TouchableOpacity
                key={opt.label}
                style={styles.sleepRow}
                onPress={() => {
                  onSetSleepTimer(opt.mode, opt.minutes);
                  setSubView('player');
                }}
              >
                <Ionicons name="moon-outline" size={20} color="#FF2D55" />
                <Text style={styles.sleepText}>{opt.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : (
          <View style={styles.playerBody}>
            <Image source={{ uri: currentTrack.thumbnailURL }} style={styles.artwork} />

            <View style={styles.titleRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.trackTitle} numberOfLines={2}>
                  {currentTrack.title}
                </Text>
                <Text style={styles.trackArtist} numberOfLines={1}>
                  {currentTrack.artist}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.actionIcon}
                onPress={() => onOpenPlaylistPicker(currentTrack)}
              >
                <Ionicons name="add-circle-outline" size={26} color="#D1D1D6" />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.actionIcon}
                onPress={() => onToggleSave(currentTrack)}
              >
                <Ionicons
                  name={isSaved ? 'heart' : 'heart-outline'}
                  size={26}
                  color={isSaved ? '#FF2D55' : '#D1D1D6'}
                />
              </TouchableOpacity>
            </View>

            <View style={styles.seekSection}>
              <TouchableOpacity
                activeOpacity={1}
                style={styles.seekHitArea}
                onLayout={(e) => setProgressBarWidth(e.nativeEvent.layout.width)}
                onPress={handleBarPress}
              >
                <View style={styles.seekBg}>
                  <View style={[styles.seekFill, { width: `${progressRatio * 100}%` }]} />
                </View>
              </TouchableOpacity>
              <View style={styles.timeRow}>
                <Text style={styles.timeText}>{formatTime(positionSec)}</Text>
                <Text style={styles.timeText}>{formatTime(durationSec)}</Text>
              </View>
            </View>

            <View style={styles.mainControls}>
              <TouchableOpacity onPress={onToggleShuffle} style={styles.sideCtrl}>
                <Ionicons
                  name="shuffle"
                  size={22}
                  color={isShuffle ? '#FF2D55' : '#8E8E93'}
                />
              </TouchableOpacity>

              <TouchableOpacity onPress={onPlayPrev}>
                <Ionicons name="play-skip-back" size={34} color="#FFF" />
              </TouchableOpacity>

              <TouchableOpacity onPress={onTogglePlayPause} style={styles.playPauseWrap}>
                {isLoadingAudio ? (
                  <ActivityIndicator size="large" color="#FF2D55" />
                ) : (
                  <Ionicons
                    name={isPlaying ? 'pause-circle' : 'play-circle'}
                    size={76}
                    color="#FFF"
                  />
                )}
              </TouchableOpacity>

              <TouchableOpacity onPress={onPlayNext}>
                <Ionicons name="play-skip-forward" size={34} color="#FFF" />
              </TouchableOpacity>

              <TouchableOpacity onPress={onCycleRepeat} style={styles.sideCtrl}>
                <Ionicons
                  name="repeat"
                  size={22}
                  color={repeatMode !== 'off' ? '#FF2D55' : '#8E8E93'}
                />
                {repeatLabel && <Text style={styles.repeatBadge}>{repeatLabel}</Text>}
              </TouchableOpacity>
            </View>

            <View style={styles.utilityBar}>
              <TouchableOpacity
                style={styles.utilBtn}
                onPress={() => setSubView('sleep')}
              >
                <Ionicons
                  name="moon-outline"
                  size={18}
                  color={sleepTimerLabel ? '#FF2D55' : '#8E8E93'}
                />
                <Text style={[styles.utilText, sleepTimerLabel && { color: '#FF2D55' }]}>
                  {sleepTimerLabel || '취침 타이머'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.utilBtn} onPress={onReloadEngine}>
                <Ionicons name="refresh" size={18} color="#8E8E93" />
                <Text style={styles.utilText}>오디오 재연결</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.utilBtn}
                onPress={() => setSubView('queue')}
              >
                <Ionicons name="list" size={18} color="#8E8E93" />
                <Text style={styles.utilText}>대기열</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#121212', paddingHorizontal: 20, paddingTop: 14 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  topIconBtn: { padding: 6 },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: '#1C1C1E',
  },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { color: '#D1D1D6', fontSize: 12, fontWeight: '600' },
  playerBody: { flex: 1, alignItems: 'center' },
  artwork: { width: 270, height: 270, borderRadius: 20, marginTop: 18, backgroundColor: '#1C1C1E' },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    marginTop: 26,
  },
  trackTitle: { color: '#FFF', fontSize: 20, fontWeight: '700' },
  trackArtist: { color: '#8E8E93', fontSize: 15, marginTop: 4 },
  actionIcon: { padding: 6, marginLeft: 4 },
  seekSection: { width: '100%', marginTop: 22 },
  seekHitArea: { paddingVertical: 10 },
  seekBg: { height: 5, backgroundColor: '#3A3A3C', borderRadius: 3, overflow: 'hidden' },
  seekFill: { height: 5, backgroundColor: '#FF2D55' },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  timeText: { color: '#8E8E93', fontSize: 12 },
  mainControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    marginTop: 24,
    paddingHorizontal: 6,
  },
  sideCtrl: { width: 36, alignItems: 'center', justifyContent: 'center' },
  repeatBadge: { color: '#FF2D55', fontSize: 9, fontWeight: '800', marginTop: -2 },
  playPauseWrap: { width: 80, height: 80, alignItems: 'center', justifyContent: 'center' },
  utilityBar: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    width: '100%',
    marginTop: 28,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#2C2C2E',
  },
  utilBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 6 },
  utilText: { color: '#8E8E93', fontSize: 13, fontWeight: '600' },
  subContainer: { flex: 1, marginTop: 10 },
  subTitle: { color: '#FFF', fontSize: 18, fontWeight: '700', marginBottom: 12 },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#2C2C2E',
  },
  queueRowActive: { backgroundColor: 'rgba(255,45,85,0.1)' },
  queueThumb: { width: 44, height: 44, borderRadius: 6 },
  queueInfo: { flex: 1, marginLeft: 10 },
  queueTitle: { color: '#FFF', fontSize: 14, fontWeight: '600' },
  queueArtist: { color: '#8E8E93', fontSize: 12, marginTop: 2 },
  removeBtn: { padding: 8 },
  sleepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#2C2C2E',
  },
  sleepText: { color: '#FFF', fontSize: 16, fontWeight: '500' },
});