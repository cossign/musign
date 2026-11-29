import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  FlatList,
  TouchableOpacity,
  Image,
  Modal,
  ActivityIndicator,
  SafeAreaView,
  StatusBar,
  Alert,
  Platform,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { setAudioModeAsync } from 'expo-audio';
import { Ionicons } from '@expo/vector-icons';
import { searchTracks } from './src/services/youtubeService';
import { getSavedTracks, toggleSavedTrack } from './src/services/storageService';

// m.youtube.com 페이지 내부의 <video> 태그를 제어하고 상태를 RN으로 전달하는 주입 스크립트
const YOUTUBE_DOM_CONTROLLER = `
(function() {
  if (window.__myMusicInjected) return;
  window.__myMusicInjected = true;

  function post(payload) {
    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    }
  }

  // 외부에서 호출할 플레이어 제어 함수
  window.__playerControl = function(action, value) {
    var video = document.querySelector('video');
    if (!video) return;
    if (action === 'play') {
      video.muted = false;
      video.play().catch(function(){});
    } else if (action === 'pause') {
      video.pause();
    } else if (action === 'seek') {
      video.currentTime = value;
    }
  };

  setInterval(function() {
    var video = document.querySelector('video');
    if (!video) return;

    // 광고 재생 중일 경우 스킵 버튼 자동 클릭 및 음소거 처리
    var isAd = document.querySelector('.ad-showing, .ad-interrupting');
    if (isAd) {
      video.muted = true;
      var skipBtn = document.querySelector('.ytp-ad-skip-button, .ytp-skip-ad-button, .ytp-ad-skip-button-modern');
      if (skipBtn) skipBtn.click();
      return;
    } else if (video.muted) {
      video.muted = false;
    }

    // 자동 재생이 멈춰있고 초기 로드 직후라면 재생 유도
    if (video.paused && video.readyState >= 2 && !window.__userPaused) {
      video.play().catch(function(){});
    }

    post({
      type: 'status',
      playing: !video.paused && !video.ended && video.readyState > 2,
      ended: video.ended,
      currentTime: video.currentTime || 0,
      duration: (video.duration && !isNaN(video.duration)) ? video.duration : 1
    });
  }, 500);
})();
true;
`;

export default function App() {
  const [activeTab, setActiveTab] = useState('search');
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [savedTracks, setSavedTracks] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

  // 플레이어 상태
  const [queue, setQueue] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentTrack, setCurrentTrack] = useState(null);
  const [webViewUrl, setWebViewUrl] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [positionSec, setPositionSec] = useState(0);
  const [durationSec, setDurationSec] = useState(1);
  const [isRepeatOne, setIsRepeatOne] = useState(false);
  const [isFullPlayerOpen, setIsFullPlayerOpen] = useState(false);
  const [progressBarWidth, setProgressBarWidth] = useState(1);

  const webViewRef = useRef(null);
  const queueRef = useRef([]);
  const indexRef = useRef(0);
  const repeatRef = useRef(false);
  const endedLockRef = useRef(false);

  useEffect(() => {
    queueRef.current = queue;
    indexRef.current = currentIndex;
    repeatRef.current = isRepeatOne;
  }, [queue, currentIndex, isRepeatOne]);

  // iOS 백그라운드 오디오 세션 활성화 및 보관함 로드
  useEffect(() => {
    setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
    }).catch(() => {});

    getSavedTracks().then(setSavedTracks);
  }, []);

  const handleSearch = async () => {
    if (!query.trim()) return;
    setIsSearching(true);
    try {
      const results = await searchTracks(query);
      setSearchResults(results);
    } catch (err) {
      Alert.alert('검색 오류', err.message);
    } finally {
      setIsSearching(false);
    }
  };

  const playTrackFromList = (track, list) => {
    const idx = list.findIndex((t) => t.videoID === track.videoID);
    setQueue(list);
    setCurrentIndex(idx >= 0 ? idx : 0);
    loadAndPlay(track);
  };

  const loadAndPlay = (track) => {
    endedLockRef.current = false;
    setCurrentTrack(track);
    setIsLoadingAudio(true);
    setIsPlaying(false);
    setPositionSec(0);
    setDurationSec(1);
    // 모바일 유튜브 시청 페이지 직접 로드
    setWebViewUrl(`https://m.youtube.com/watch?v=${track.videoID}`);
  };

  const handleWebViewMessage = (event) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === 'status') {
        if (msg.playing) {
          setIsLoadingAudio(false);
        }
        setIsPlaying(msg.playing);
        setPositionSec(msg.currentTime);
        if (msg.duration > 1) {
          setDurationSec(msg.duration);
        }

        if (msg.ended && !endedLockRef.current) {
          endedLockRef.current = true;
          handleTrackEnd();
        }
      }
    } catch {}
  };

  const handleTrackEnd = () => {
    const q = queueRef.current;
    const idx = indexRef.current;

    if (repeatRef.current && webViewRef.current) {
      endedLockRef.current = false;
      webViewRef.current.injectJavaScript(`
        window.__userPaused = false;
        window.__playerControl('seek', 0);
        window.__playerControl('play');
        true;
      `);
      return;
    }

    if (q.length > 1) {
      const nextIdx = (idx + 1) % q.length;
      setCurrentIndex(nextIdx);
      loadAndPlay(q[nextIdx]);
    } else {
      setIsPlaying(false);
    }
  };

  const togglePlayPause = () => {
    if (!webViewRef.current) return;
    if (isPlaying) {
      webViewRef.current.injectJavaScript(`
        window.__userPaused = true;
        window.__playerControl('pause');
        true;
      `);
      setIsPlaying(false);
    } else {
      webViewRef.current.injectJavaScript(`
        window.__userPaused = false;
        window.__playerControl('play');
        true;
      `);
      setIsPlaying(true);
    }
  };

  const playNext = () => {
    if (queue.length === 0) return;
    const nextIdx = (currentIndex + 1) % queue.length;
    setCurrentIndex(nextIdx);
    loadAndPlay(queue[nextIdx]);
  };

  const playPrev = () => {
    if (queue.length === 0) return;
    if (positionSec > 3 && webViewRef.current) {
      webViewRef.current.injectJavaScript(`window.__playerControl('seek', 0); true;`);
      setPositionSec(0);
      return;
    }
    const prevIdx = (currentIndex - 1 + queue.length) % queue.length;
    setCurrentIndex(prevIdx);
    loadAndPlay(queue[prevIdx]);
  };

  const handleSeek = (evt) => {
    if (!webViewRef.current || !durationSec) return;
    const touchX = evt.nativeEvent.locationX;
    const ratio = Math.min(Math.max(touchX / progressBarWidth, 0), 1);
    const targetSec = ratio * durationSec;
    setPositionSec(targetSec);
    webViewRef.current.injectJavaScript(`window.__playerControl('seek', ${targetSec}); true;`);
  };

  const handleToggleSave = async (track) => {
    const updated = await toggleSavedTrack(track);
    setSavedTracks(updated);
  };

  const formatTime = (seconds) => {
    const totalSec = Math.floor(seconds || 0);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec < 10 ? '0' : ''}${sec}`;
  };

  const isTrackSaved = (videoID) => savedTracks.some((t) => t.videoID === videoID);

  const renderTrackItem = ({ item }, sourceList) => {
    const saved = isTrackSaved(item.videoID);
    const isCurrent = currentTrack?.videoID === item.videoID;

    return (
      <TouchableOpacity
        style={styles.trackRow}
        onPress={() => playTrackFromList(item, sourceList)}
      >
        <Image source={{ uri: item.thumbnailURL }} style={styles.thumbnail} />
        <View style={styles.trackInfo}>
          <Text
            style={[styles.trackTitle, isCurrent && { color: '#FF2D55' }]}
            numberOfLines={2}
          >
            {item.title}
          </Text>
          <Text style={styles.trackMeta} numberOfLines={1}>
            {item.artist} • {item.durationText}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.heartBtn}
          onPress={() => handleToggleSave(item)}
        >
          <Ionicons
            name={saved ? 'heart' : 'heart-outline'}
            size={22}
            color={saved ? '#FF2D55' : '#8E8E93'}
          />
        </TouchableOpacity>
      </TouchableOpacity>
    );
  };

  const progressRatio = Math.min(Math.max(positionSec / durationSec, 0), 1);

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" />

      {/* 화면 뒤쪽(zIndex: -1)에 정상 크기로 배치된 모바일 유튜브 WebView 엔진 */}
      {webViewUrl && (
        <View style={styles.backgroundEngine} pointerEvents="none">
          <WebView
            ref={webViewRef}
            source={{ uri: webViewUrl }}
            userAgent="Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
            allowsInlineMediaPlayback={true}
            mediaPlaybackRequiresUserAction={false}
            allowsAirPlayForMediaPlayback={true}
            javaScriptEnabled={true}
            domStorageEnabled={true}
            injectedJavaScript={YOUTUBE_DOM_CONTROLLER}
            onLoadEnd={() => {
              webViewRef.current?.injectJavaScript(YOUTUBE_DOM_CONTROLLER);
            }}
            onMessage={handleWebViewMessage}
          />
        </View>
      )}

      {/* 불투명 메인 화면 레이어 */}
      <View style={styles.mainLayer}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>
            {activeTab === 'search' ? '검색' : '보관함'}
          </Text>
        </View>

        {activeTab === 'search' ? (
          <View style={styles.content}>
            <View style={styles.searchBar}>
              <Ionicons name="search" size={18} color="#8E8E93" />
              <TextInput
                style={styles.searchInput}
                placeholder="곡, 아티스트 검색"
                placeholderTextColor="#8E8E93"
                value={query}
                onChangeText={setQuery}
                onSubmitEditing={handleSearch}
                returnKeyType="search"
              />
              {query.length > 0 && (
                <TouchableOpacity onPress={() => setQuery('')}>
                  <Ionicons name="close-circle" size={18} color="#8E8E93" />
                </TouchableOpacity>
              )}
            </View>

            {isSearching ? (
              <ActivityIndicator size="large" color="#FF2D55" style={{ marginTop: 40 }} />
            ) : (
              <FlatList
                data={searchResults}
                keyExtractor={(item) => item.videoID}
                renderItem={(props) => renderTrackItem(props, searchResults)}
                contentContainerStyle={{ paddingBottom: 140 }}
              />
            )}
          </View>
        ) : (
          <View style={styles.content}>
            {savedTracks.length > 0 && (
              <View style={styles.libraryActions}>
                <TouchableOpacity
                  style={styles.playAllBtn}
                  onPress={() => playTrackFromList(savedTracks[0], savedTracks)}
                >
                  <Ionicons name="play" size={18} color="#FFF" />
                  <Text style={styles.playAllText}>전체 재생</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.shuffleBtn}
                  onPress={() => {
                    const shuffled = [...savedTracks].sort(() => Math.random() - 0.5);
                    playTrackFromList(shuffled[0], shuffled);
                  }}
                >
                  <Ionicons name="shuffle" size={18} color="#FFF" />
                  <Text style={styles.playAllText}>셔플</Text>
                </TouchableOpacity>
              </View>
            )}

            {savedTracks.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="musical-notes-outline" size={48} color="#48484A" />
                <Text style={styles.emptyText}>보관함이 비어 있습니다.</Text>
              </View>
            ) : (
              <FlatList
                data={savedTracks}
                keyExtractor={(item) => item.videoID}
                renderItem={(props) => renderTrackItem(props, savedTracks)}
                contentContainerStyle={{ paddingBottom: 140 }}
              />
            )}
          </View>
        )}

        {/* 하단 미니 플레이어 */}
        {currentTrack && (
          <TouchableOpacity
            style={styles.miniPlayer}
            activeOpacity={0.9}
            onPress={() => setIsFullPlayerOpen(true)}
          >
            <View style={styles.miniTop}>
              <Image source={{ uri: currentTrack.thumbnailURL }} style={styles.miniThumb} />
              <View style={styles.miniInfo}>
                <Text style={styles.miniTitle} numberOfLines={1}>
                  {currentTrack.title}
                </Text>
                <Text style={styles.miniArtist} numberOfLines={1}>
                  {currentTrack.artist}
                </Text>
              </View>
              {isLoadingAudio ? (
                <ActivityIndicator color="#FF2D55" style={{ marginRight: 12 }} />
              ) : (
                <View style={styles.miniControls}>
                  <TouchableOpacity onPress={togglePlayPause} style={styles.miniBtn}>
                    <Ionicons name={isPlaying ? 'pause' : 'play'} size={24} color="#FFF" />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={playNext} style={styles.miniBtn}>
                    <Ionicons name="play-forward" size={22} color="#FFF" />
                  </TouchableOpacity>
                </View>
              )}
            </View>
            <View style={styles.miniProgressBg}>
              <View style={[styles.miniProgressFill, { width: `${progressRatio * 100}%` }]} />
            </View>
          </TouchableOpacity>
        )}

        {/* 하단 탭 바 */}
        <View style={styles.tabBar}>
          <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('search')}>
            <Ionicons
              name="search"
              size={24}
              color={activeTab === 'search' ? '#FF2D55' : '#8E8E93'}
            />
            <Text style={[styles.tabLabel, activeTab === 'search' && { color: '#FF2D55' }]}>
              검색
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('library')}>
            <Ionicons
              name="library"
              size={24}
              color={activeTab === 'library' ? '#FF2D55' : '#8E8E93'}
            />
            <Text style={[styles.tabLabel, activeTab === 'library' && { color: '#FF2D55' }]}>
              보관함
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 풀스크린 플레이어 모달 */}
      <Modal visible={isFullPlayerOpen} animationType="slide" presentationStyle="pageSheet">
        <View style={styles.fullContainer}>
          <TouchableOpacity
            style={styles.closeModalBtn}
            onPress={() => setIsFullPlayerOpen(false)}
          >
            <Ionicons name="chevron-down" size={30} color="#8E8E93" />
          </TouchableOpacity>

          {currentTrack && (
            <>
              <Image source={{ uri: currentTrack.thumbnailURL }} style={styles.fullArt} />

              <View style={styles.fullTitleRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fullTitle} numberOfLines={2}>
                    {currentTrack.title}
                  </Text>
                  <Text style={styles.fullArtist} numberOfLines={1}>
                    {currentTrack.artist}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => handleToggleSave(currentTrack)}>
                  <Ionicons
                    name={isTrackSaved(currentTrack.videoID) ? 'heart' : 'heart-outline'}
                    size={28}
                    color={isTrackSaved(currentTrack.videoID) ? '#FF2D55' : '#8E8E93'}
                  />
                </TouchableOpacity>
              </View>

              <View style={styles.seekSection}>
                <TouchableOpacity
                  activeOpacity={1}
                  style={styles.seekBarHitArea}
                  onLayout={(e) => setProgressBarWidth(e.nativeEvent.layout.width)}
                  onPress={handleSeek}
                >
                  <View style={styles.seekBarBg}>
                    <View style={[styles.seekBarFill, { width: `${progressRatio * 100}%` }]} />
                  </View>
                </TouchableOpacity>
                <View style={styles.timeRow}>
                  <Text style={styles.timeText}>{formatTime(positionSec)}</Text>
                  <Text style={styles.timeText}>{formatTime(durationSec)}</Text>
                </View>
              </View>

              <View style={styles.fullControls}>
                <TouchableOpacity onPress={playPrev}>
                  <Ionicons name="play-skip-back" size={36} color="#FFF" />
                </TouchableOpacity>
                <TouchableOpacity onPress={togglePlayPause}>
                  <Ionicons
                    name={isPlaying ? 'pause-circle' : 'play-circle'}
                    size={76}
                    color="#FFF"
                  />
                </TouchableOpacity>
                <TouchableOpacity onPress={playNext}>
                  <Ionicons name="play-skip-forward" size={36} color="#FFF" />
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={[styles.repeatPill, isRepeatOne && styles.repeatPillActive]}
                onPress={() => setIsRepeatOne(!isRepeatOne)}
              >
                <Ionicons
                  name="repeat"
                  size={16}
                  color={isRepeatOne ? '#FF2D55' : '#8E8E93'}
                />
                <Text style={[styles.repeatText, isRepeatOne && { color: '#FF2D55' }]}>
                  {isRepeatOne ? '한 곡 반복 켜짐' : '한 곡 반복'}
                </Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  backgroundEngine: {
    position: 'absolute',
    top: 40,
    left: 0,
    width: 320,
    height: 200,
    zIndex: -1,
  },
  mainLayer: {
    flex: 1,
    backgroundColor: '#000',
    zIndex: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 16 : 8,
    paddingBottom: 8,
  },
  headerTitle: { fontSize: 28, fontWeight: 'bold', color: '#FFF' },
  content: { flex: 1, paddingHorizontal: 16 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1C1C1E',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    marginBottom: 12,
  },
  searchInput: { flex: 1, color: '#FFF', fontSize: 16, marginLeft: 8 },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#2C2C2E',
  },
  thumbnail: { width: 54, height: 54, borderRadius: 8, backgroundColor: '#2C2C2E' },
  trackInfo: { flex: 1, marginLeft: 12 },
  trackTitle: { color: '#FFF', fontSize: 15, fontWeight: '600' },
  trackMeta: { color: '#8E8E93', fontSize: 12, marginTop: 4 },
  heartBtn: { padding: 8 },
  libraryActions: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  playAllBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FF2D55',
    paddingVertical: 10,
    borderRadius: 10,
    gap: 6,
  },
  shuffleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1C1C1E',
    paddingVertical: 10,
    borderRadius: 10,
    gap: 6,
  },
  playAllText: { color: '#FFF', fontWeight: '600', fontSize: 15 },
  emptyBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyText: { color: '#8E8E93', marginTop: 12, fontSize: 15 },
  miniPlayer: {
    position: 'absolute',
    bottom: 62,
    left: 10,
    right: 10,
    backgroundColor: '#1C1C1E',
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#2C2C2E',
  },
  miniTop: { flexDirection: 'row', alignItems: 'center', padding: 8 },
  miniThumb: { width: 42, height: 42, borderRadius: 8 },
  miniInfo: { flex: 1, marginLeft: 10 },
  miniTitle: { color: '#FFF', fontSize: 14, fontWeight: '600' },
  miniArtist: { color: '#8E8E93', fontSize: 12, marginTop: 2 },
  miniControls: { flexDirection: 'row', alignItems: 'center' },
  miniBtn: { padding: 8 },
  miniProgressBg: { height: 2, backgroundColor: '#3A3A3C' },
  miniProgressFill: { height: 2, backgroundColor: '#FF2D55' },
  tabBar: {
    flexDirection: 'row',
    height: 56,
    backgroundColor: '#121212',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#2C2C2E',
  },
  tabItem: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tabLabel: { fontSize: 11, color: '#8E8E93', marginTop: 2 },
  fullContainer: {
    flex: 1,
    backgroundColor: '#121212',
    paddingHorizontal: 24,
    alignItems: 'center',
  },
  closeModalBtn: { alignSelf: 'flex-end', marginTop: 16, padding: 4 },
  fullArt: { width: 280, height: 280, borderRadius: 20, marginTop: 20 },
  fullTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    marginTop: 28,
    gap: 12,
  },
  fullTitle: { color: '#FFF', fontSize: 20, fontWeight: 'bold' },
  fullArtist: { color: '#8E8E93', fontSize: 15, marginTop: 4 },
  seekSection: { width: '100%', marginTop: 24 },
  seekBarHitArea: { paddingVertical: 10 },
  seekBarBg: { height: 5, backgroundColor: '#3A3A3C', borderRadius: 3, overflow: 'hidden' },
  seekBarFill: { height: 5, backgroundColor: '#FF2D55' },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  timeText: { color: '#8E8E93', fontSize: 12 },
  fullControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 44,
    marginTop: 28,
  },
  repeatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 28,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#1C1C1E',
  },
  repeatPillActive: { backgroundColor: 'rgba(255, 45, 85, 0.15)' },
  repeatText: { color: '#8E8E93', fontSize: 13, fontWeight: '600' },
});