import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  FlatList,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  StatusBar,
  Alert,
  Platform,
  AppState,
  Keyboard,
} from 'react-native';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Ionicons } from '@expo/vector-icons';
import { searchTracks, getSearchSuggestions } from './src/services/youtubeService';
import {
  getSavedTracks,
  toggleSavedTrack,
  getPlaylists,
  createPlaylist,
  deletePlaylist,
  toggleTrackInPlaylist,
  getRecentSearches,
  addRecentSearch,
  removeRecentSearch,
  clearRecentSearches,
  getLastPlaybackState,
  saveLastPlaybackState,
} from './src/services/storageService';
import { YOUTUBE_DOM_CONTROLLER, toSafeJsLiteral } from './src/engine/youtubeInjectedScript';
import FullPlayerModal from './src/components/FullPlayerModal';
import PlaylistPickerModal from './src/components/PlaylistPickerModal';

const IS_WEB = Platform.OS === 'web';
const WebView = IS_WEB ? null : require('react-native-webview').WebView;
const SILENCE_ASSET = require('./assets/silence.wav');

export default function App() {
  const [activeTab, setActiveTab] = useState('search'); // 'search' | 'library' | 'playlists'
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [recentSearches, setRecentSearches] = useState([]);
  const [searchResults, setSearchResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

  const [savedTracks, setSavedTracks] = useState([]);
  const [playlists, setPlaylists] = useState([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(null);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [pickerTrack, setPickerTrack] = useState(null);

  // 플레이어 상태
  const [queue, setQueue] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentTrack, setCurrentTrack] = useState(null);
  const [webViewUrl, setWebViewUrl] = useState(null);
  const [webViewKey, setWebViewKey] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [isAdPlaying, setIsAdPlaying] = useState(false);
  const [positionSec, setPositionSec] = useState(0);
  const [durationSec, setDurationSec] = useState(1);
  const [repeatMode, setRepeatMode] = useState('all'); // 'off' | 'all' | 'one'
  const [isShuffle, setIsShuffle] = useState(false);
  const [isFullPlayerOpen, setIsFullPlayerOpen] = useState(false);

  // 취침 타이머 상태
  const [sleepMode, setSleepMode] = useState('off'); // 'off' | 'endOfTrack' | 'timer'
  const [sleepRemainSec, setSleepRemainSec] = useState(0);

  const webViewRef = useRef(null);
  const keepAlivePlayerRef = useRef(null);
  const webViewLoadedRef = useRef(false);
  const spaFallbackTimerRef = useRef(null);
  const loadWatchdogRef = useRef(null);
  const watchdogRetriedRef = useRef(false);

  const queueRef = useRef([]);
  const indexRef = useRef(0);
  const repeatRef = useRef('all');
  const sleepModeRef = useRef('off');
  const currentTrackRef = useRef(null);
  const userPausedRef = useRef(false);
  const endedLockRef = useRef(false);
  const skipNextSuggestRef = useRef(false);

  useEffect(() => {
    queueRef.current = queue;
    indexRef.current = currentIndex;
    repeatRef.current = repeatMode;
    sleepModeRef.current = sleepMode;
    currentTrackRef.current = currentTrack;
  }, [queue, currentIndex, repeatMode, sleepMode, currentTrack]);

  // 1. 초기 오디오 세션 설정 + 저장 데이터/마지막 재생 세션 복원
  useEffect(() => {
    let mounted = true;

    async function init() {
      if (!IS_WEB) {
        try {
          await setAudioModeAsync({
            playsInSilentMode: true,
            shouldPlayInBackground: true,
            interruptionMode: 'mixWithOthers',
          });
        } catch {
          try {
            await setAudioModeAsync({
              playsInSilentMode: true,
              shouldPlayInBackground: true,
            });
          } catch {}
        }

        try {
          const keepAlive = createAudioPlayer(SILENCE_ASSET);
          keepAlive.loop = true;
          keepAlive.volume = 0.01;
          keepAlivePlayerRef.current = keepAlive;
        } catch {}
      }

      const [saved, pls, recents, lastSession] = await Promise.all([
        getSavedTracks(),
        getPlaylists(),
        getRecentSearches(),
        getLastPlaybackState(),
      ]);

      if (!mounted) return;
      setSavedTracks(saved);
      setPlaylists(pls);
      setRecentSearches(recents);

      if (lastSession?.track) {
        setCurrentTrack(lastSession.track);
        setQueue(lastSession.queue || [lastSession.track]);
        setCurrentIndex(lastSession.index || 0);
        if (IS_WEB) setDurationSec(180);
      }
    }

    init();

    return () => {
      mounted = false;
      clearTimeout(spaFallbackTimerRef.current);
      clearTimeout(loadWatchdogRef.current);
      try { keepAlivePlayerRef.current?.remove(); } catch {}
    };
  }, []);

  // 2. 화면 잠금 / 백그라운드 전환 즉시 복구 (모바일 전용)
  useEffect(() => {
    if (IS_WEB) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (
        (nextState === 'background' || nextState === 'inactive') &&
        !userPausedRef.current &&
        currentTrackRef.current
      ) {
        try { keepAlivePlayerRef.current?.play(); } catch {}

        [20, 120, 350].forEach((delay) => {
          setTimeout(() => {
            if (!userPausedRef.current) {
              webViewRef.current?.injectJavaScript(`
                if (window.__playerControl) window.__playerControl('resumeBg');
                true;
              `);
            }
          }, delay);
        });
      }
    });
    return () => sub.remove();
  }, []);

  // 2-1. PC 웹 브라우저 UI 테스트용 시뮬레이션 타이머
  useEffect(() => {
    if (!IS_WEB || !isPlaying || !currentTrack) return;
    const timer = setInterval(() => {
      setPositionSec((prev) => {
        if (prev + 0.5 >= durationSec) {
          if (!endedLockRef.current) {
            endedLockRef.current = true;
            setTimeout(() => handleTrackEnd(), 0);
          }
          return durationSec;
        }
        return prev + 0.5;
      });
    }, 500);
    return () => clearInterval(timer);
  }, [isPlaying, currentTrack, durationSec]);

  // 3. 검색어 입력 디바운스 자동완성
  useEffect(() => {
    if (skipNextSuggestRef.current) {
      skipNextSuggestRef.current = false;
      return;
    }
    const trimmed = query.trim();
    if (!trimmed) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      const list = await getSearchSuggestions(trimmed);
      setSuggestions(list);
    }, 220);
    return () => clearTimeout(timer);
  }, [query]);

  // 4. 취침 타이머 카운트다운
  useEffect(() => {
    if (sleepMode !== 'timer' || sleepRemainSec <= 0) return;
    const interval = setInterval(() => {
      setSleepRemainSec((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          setSleepMode('off');
          pausePlayback();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [sleepMode, sleepRemainSec]);

  const startKeepAlive = () => {
    if (IS_WEB) return;
    try { keepAlivePlayerRef.current?.play(); } catch {}
  };

  const stopKeepAlive = () => {
    if (IS_WEB) return;
    try { keepAlivePlayerRef.current?.pause(); } catch {}
  };

  const pausePlayback = () => {
    userPausedRef.current = true;
    if (!IS_WEB) {
      webViewRef.current?.injectJavaScript(`window.__playerControl && window.__playerControl('pause'); true;`);
      stopKeepAlive();
    }
    setIsPlaying(false);
  };

  const clearTimers = () => {
    clearTimeout(spaFallbackTimerRef.current);
    clearTimeout(loadWatchdogRef.current);
  };

  const startLoadWatchdog = (track) => {
    clearTimeout(loadWatchdogRef.current);
    loadWatchdogRef.current = setTimeout(() => {
      if (currentTrackRef.current?.videoID !== track.videoID) return;
      if (!watchdogRetriedRef.current) {
        watchdogRetriedRef.current = true;
        webViewLoadedRef.current = false;
        setWebViewUrl(`https://m.youtube.com/watch?v=${track.videoID}&retry=${Date.now()}`);
        setWebViewKey((k) => k + 1);
      } else {
        setIsLoadingAudio(false);
      }
    }, 12000);
  };

  const loadAndPlay = (track, forceFullReload = false) => {
    if (!track?.videoID) return;
    clearTimers();
    endedLockRef.current = false;
    userPausedRef.current = false;
    watchdogRetriedRef.current = false;

    setCurrentTrack(track);
    saveLastPlaybackState(track, queueRef.current, indexRef.current);

    if (IS_WEB) {
      setIsLoadingAudio(false);
      setIsAdPlaying(false);
      setPositionSec(0);
      setDurationSec(180);
      setIsPlaying(true);
      return;
    }

    setIsLoadingAudio(true);
    setIsAdPlaying(false);
    setIsPlaying(false);
    setPositionSec(0);
    setDurationSec(1);

    startKeepAlive();
    startLoadWatchdog(track);

    const safeMeta = toSafeJsLiteral({
      videoID: track.videoID,
      title: track.title,
      artist: track.artist,
      thumbnailURL: track.thumbnailURL,
    });

    if (!forceFullReload && webViewUrl && webViewLoadedRef.current && webViewRef.current) {
      webViewRef.current.injectJavaScript(`
        if (window.__loadTrack) {
          window.__loadTrack(${safeMeta});
        } else {
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'spaLoadResult', ok: false, videoID: '${track.videoID}' }));
        }
        true;
      `);

      spaFallbackTimerRef.current = setTimeout(() => {
        if (currentTrackRef.current?.videoID === track.videoID) {
          webViewLoadedRef.current = false;
          setWebViewUrl(`https://m.youtube.com/watch?v=${track.videoID}`);
        }
      }, 2800);
      return;
    }

    webViewLoadedRef.current = false;
    setWebViewUrl(`https://m.youtube.com/watch?v=${track.videoID}`);
  };

  const handleSearch = async (overrideTerm) => {
    const target = (typeof overrideTerm === 'string' ? overrideTerm : query).trim();
    if (!target) return;
    Keyboard.dismiss();
    skipNextSuggestRef.current = true;
    setQuery(target);
    setSuggestions([]);
    setIsSearching(true);
    try {
      const [results, recents] = await Promise.all([
        searchTracks(target),
        addRecentSearch(target),
      ]);
      setSearchResults(results);
      setRecentSearches(recents);
      if (results.length === 0) {
        Alert.alert('검색 결과 없음', '다른 키워드로 검색해 보세요.');
      }
    } catch (err) {
      Alert.alert('검색 오류', err.message || '검색 중 문제가 발생했습니다.');
    } finally {
      setIsSearching(false);
    }
  };
  const showNotice = (title, message) => {
  if (Platform.OS === 'web') {
    window.alert(`${title}\n${message}`);
  } else {
    Alert.alert(title, message);
  }
};

  const playTrackFromList = (track, list, shuffleStart = false) => {
    let targetQueue = [...list];
    let targetIdx = targetQueue.findIndex((t) => t.videoID === track.videoID);
    if (targetIdx < 0) targetIdx = 0;

    if (shuffleStart && targetQueue.length > 1) {
      const rest = targetQueue.filter((_, i) => i !== targetIdx).sort(() => Math.random() - 0.5);
      targetQueue = [targetQueue[targetIdx], ...rest];
      targetIdx = 0;
      setIsShuffle(true);
    }

    queueRef.current = targetQueue;
    indexRef.current = targetIdx;
    setQueue(targetQueue);
    setCurrentIndex(targetIdx);
    loadAndPlay(targetQueue[targetIdx]);
  };

  const addPlayNext = (track) => {
    if (!currentTrack) {
      playTrackFromList(track, [track]);
      return;
    }
    const nextQueue = [...queue];
    nextQueue.splice(currentIndex + 1, 0, track);
    setQueue(nextQueue);
    Alert.alert('대기열 추가', `'${track.title}'이(가) 다음 곡으로 예약되었습니다.`);
  };

  const handleTrackEnd = () => {
    if (sleepModeRef.current === 'endOfTrack') {
      setSleepMode('off');
      pausePlayback();
      return;
    }

    const q = queueRef.current;
    const idx = indexRef.current;
    const mode = repeatRef.current;

    if (mode === 'one' || (mode === 'all' && q.length <= 1)) {
      endedLockRef.current = false;
      if (IS_WEB) {
        setPositionSec(0);
        setIsPlaying(true);
        return;
      }
      webViewRef.current?.injectJavaScript(`
        window.__endedNotifiedId = '';
        window.__playerControl('seek', 0);
        window.__playerControl('play');
        true;
      `);
      return;
    }

    if (idx + 1 < q.length) {
      const nextIdx = idx + 1;
      indexRef.current = nextIdx;
      setCurrentIndex(nextIdx);
      loadAndPlay(q[nextIdx]);
    } else if (mode === 'all' && q.length > 1) {
      indexRef.current = 0;
      setCurrentIndex(0);
      loadAndPlay(q[0]);
    } else {
      pausePlayback();
    }
  };

  const togglePlayPause = () => {
    if (IS_WEB) {
      if (!currentTrack) return;
      setIsPlaying((prev) => !prev);
      return;
    }
    if (!webViewUrl && currentTrack) {
      loadAndPlay(currentTrack, true);
      return;
    }
    if (!webViewRef.current) return;
    if (isPlaying) {
      pausePlayback();
    } else {
      userPausedRef.current = false;
      startKeepAlive();
      webViewRef.current.injectJavaScript(`window.__playerControl && window.__playerControl('play'); true;`);
      setIsPlaying(true);
    }
  };

  const playNext = () => {
    const q = queueRef.current;
    if (q.length === 0) return;
    const nextIdx = (indexRef.current + 1) % q.length;
    indexRef.current = nextIdx;
    setCurrentIndex(nextIdx);
    loadAndPlay(q[nextIdx]);
  };

  const playPrev = () => {
    const q = queueRef.current;
    if (q.length === 0) return;
    if (positionSec > 3) {
      if (!IS_WEB) {
        webViewRef.current?.injectJavaScript(`window.__playerControl && window.__playerControl('seek', 0); true;`);
      }
      setPositionSec(0);
      return;
    }
    const prevIdx = (indexRef.current - 1 + q.length) % q.length;
    indexRef.current = prevIdx;
    setCurrentIndex(prevIdx);
    loadAndPlay(q[prevIdx]);
  };

  const handleSeek = (targetSec) => {
    setPositionSec(targetSec);
    if (!IS_WEB) {
      webViewRef.current?.injectJavaScript(`window.__playerControl && window.__playerControl('seek', ${targetSec}); true;`);
    }
  };

  const handleCycleRepeat = () => {
    setRepeatMode((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  };

  const handleToggleShuffle = () => {
    setIsShuffle((prev) => {
      const next = !prev;
      if (next && queue.length > 2) {
        const cur = queue[currentIndex];
        const rest = queue.filter((_, i) => i !== currentIndex).sort(() => Math.random() - 0.5);
        const shuffled = [cur, ...rest];
        queueRef.current = shuffled;
        indexRef.current = 0;
        setQueue(shuffled);
        setCurrentIndex(0);
      }
      return next;
    });
  };

  const handleSetSleepTimer = (mode, minutes) => {
    setSleepMode(mode);
    setSleepRemainSec(mode === 'timer' ? minutes * 60 : 0);
  };

  const handleWebViewMessage = (event) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);

      if (msg.type === 'spaLoadResult') {
        if (!msg.ok && currentTrackRef.current?.videoID === msg.videoID) {
          clearTimeout(spaFallbackTimerRef.current);
          webViewLoadedRef.current = false;
          setWebViewUrl(`https://m.youtube.com/watch?v=${msg.videoID}`);
        }
        return;
      }

      if (msg.type === 'remoteAction') {
        if (msg.action === 'next') playNext();
        else if (msg.action === 'prev') playPrev();
        else if (msg.action === 'play') {
          userPausedRef.current = false;
          startKeepAlive();
          setIsPlaying(true);
        } else if (msg.action === 'pause') {
          userPausedRef.current = true;
          stopKeepAlive();
          setIsPlaying(false);
        } else if (msg.action === 'seek' && typeof msg.value === 'number') {
          setPositionSec(msg.value);
        }
        return;
      }

      if (msg.type === 'ad') {
        clearTimeout(spaFallbackTimerRef.current);
        clearTimeout(loadWatchdogRef.current);
        setIsAdPlaying(true);
        setIsLoadingAudio(false);
        return;
      }

      if (msg.type === 'ended') {
        if (!endedLockRef.current && msg.videoID === currentTrackRef.current?.videoID) {
          endedLockRef.current = true;
          handleTrackEnd();
        }
        return;
      }

      if (msg.type === 'status') {
        if (currentTrackRef.current && msg.videoID && msg.videoID !== currentTrackRef.current.videoID) {
          return;
        }
        clearTimeout(spaFallbackTimerRef.current);
        if (msg.playing) {
          clearTimeout(loadWatchdogRef.current);
          setIsLoadingAudio(false);
        }
        setIsAdPlaying(false);
        setIsPlaying(msg.playing);
        setPositionSec(msg.currentTime);
        if (msg.duration > 1) {
          setDurationSec(msg.duration);
        }
      }
    } catch {}
  };

  const handleShouldStartLoad = (request) => {
    const url = request.url || '';
    if (url.startsWith('about:blank')) return true;
    if (!url.includes('youtube.com/watch')) return true;
    const targetId = currentTrackRef.current?.videoID;
    return !targetId || url.includes(`v=${targetId}`);
  };

  const handleToggleSave = async (track) => {
    const updated = await toggleSavedTrack(track);
    setSavedTracks(updated);
  };

  const handleCreatePlaylist = async (name) => {
    const updated = await createPlaylist(name);
    setPlaylists(updated);
  };

  const handleDeletePlaylist = (pl) => {
    Alert.alert('플레이리스트 삭제', `'${pl.name}'을(를) 삭제하시겠습니까?`, [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
        style: 'destructive',
        onPress: async () => {
          const updated = await deletePlaylist(pl.id);
          setPlaylists(updated);
          if (selectedPlaylistId === pl.id) setSelectedPlaylistId(null);
        },
      },
    ]);
  };

  const handleToggleTrackInPlaylist = async (playlistId, track) => {
    const updated = await toggleTrackInPlaylist(playlistId, track);
    setPlaylists(updated);
  };

  const isTrackSaved = (videoID) => savedTracks.some((t) => t.videoID === videoID);

  const sleepTimerLabel =
    sleepMode === 'endOfTrack'
      ? '곡 종료 후'
      : sleepMode === 'timer' && sleepRemainSec > 0
      ? `${Math.ceil(sleepRemainSec / 60)}분`
      : null;

  const progressRatio = Math.min(Math.max(positionSec / Math.max(durationSec, 1), 0), 1);
  const activePlaylist = playlists.find((p) => p.id === selectedPlaylistId) || null;

  const renderTrackItem = ({ item }, sourceList, playlistContextId = null) => {
    const saved = isTrackSaved(item.videoID);
    const isCurrent = currentTrack?.videoID === item.videoID;

    return (
      <TouchableOpacity
        style={styles.trackRow}
        onPress={() => playTrackFromList(item, sourceList)}
        onLongPress={() => addPlayNext(item)}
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
          style={styles.iconBtn}
          onPress={() =>
            playlistContextId
              ? handleToggleTrackInPlaylist(playlistContextId, item)
              : setPickerTrack(item)
          }
        >
          <Ionicons
            name={playlistContextId ? 'trash-outline' : 'add-circle-outline'}
            size={21}
            color="#8E8E93"
          />
        </TouchableOpacity>

        <TouchableOpacity style={styles.iconBtn} onPress={() => handleToggleSave(item)}>
          <Ionicons
            name={saved ? 'heart' : 'heart-outline'}
            size={21}
            color={saved ? '#FF2D55' : '#8E8E93'}
          />
        </TouchableOpacity>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.outerShell}>
      <View style={styles.container}>
        <StatusBar barStyle="light-content" />

        {!IS_WEB && WebView && webViewUrl && (
          <View style={styles.backgroundEngine} pointerEvents="none">
            <WebView
              key={webViewKey}
              ref={webViewRef}
              source={{ uri: webViewUrl }}
              userAgent="Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
              allowsInlineMediaPlayback={true}
              allowsPictureInPictureMediaPlayback={true}
              mediaPlaybackRequiresUserAction={false}
              allowsAirPlayForMediaPlayback={true}
              javaScriptEnabled={true}
              domStorageEnabled={true}
              injectedJavaScriptBeforeContentLoaded={YOUTUBE_DOM_CONTROLLER}
              injectedJavaScript={YOUTUBE_DOM_CONTROLLER}
              onShouldStartLoadWithRequest={handleShouldStartLoad}
              onLoadEnd={() => {
                webViewLoadedRef.current = true;
                webViewRef.current?.injectJavaScript(YOUTUBE_DOM_CONTROLLER);
                if (currentTrackRef.current) {
                  const safeMeta = toSafeJsLiteral({
                    videoID: currentTrackRef.current.videoID,
                    title: currentTrackRef.current.title,
                    artist: currentTrackRef.current.artist,
                    thumbnailURL: currentTrackRef.current.thumbnailURL,
                  });
                  webViewRef.current?.injectJavaScript(
                    `window.__updateMediaMeta && window.__updateMediaMeta(${safeMeta}); true;`
                  );
                }
              }}
              onContentProcessDidTerminate={() => {
                webViewLoadedRef.current = false;
                setWebViewKey((k) => k + 1);
              }}
              onError={() => {
                clearTimers();
                setIsLoadingAudio(false);
              }}
              onMessage={handleWebViewMessage}
            />
          </View>
        )}

        <View style={styles.mainLayer}>
          {IS_WEB && (
            <View style={styles.webPreviewBanner}>
              <Text style={styles.webPreviewText}>PC 웹 UI 미리보기 모드 (시뮬레이션 재생)</Text>
            </View>
          )}

          <View style={styles.header}>
            <Text style={styles.headerTitle}>
              {activeTab === 'search'
                ? '검색'
                : activeTab === 'library'
                ? '보관함'
                : activePlaylist
                ? activePlaylist.name
                : '플레이리스트'}
            </Text>
            {activeTab === 'playlists' && activePlaylist && (
              <TouchableOpacity onPress={() => setSelectedPlaylistId(null)}>
                <Text style={styles.backText}>목록으로</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* 탭 1: 검색 */}
          {activeTab === 'search' && (
            <View style={styles.content}>
              <View style={styles.searchBar}>
              <Ionicons name="search" size={18} color="#8E8E93" />
              <TextInput
                style={styles.searchInput}
                placeholder="곡, 아티스트 검색"
                placeholderTextColor="#8E8E93"
                value={query}
                onChangeText={setQuery}
                onSubmitEditing={() => handleSearch()}
                onKeyPress={(e) => {
                  if (e.nativeEvent.key === 'Enter' && !e.nativeEvent.isComposing) {
                    handleSearch();
                  }
                }}
                returnKeyType="search"
              />
              {query.length > 0 && (
                <TouchableOpacity
                  onPress={() => {
                    setQuery('');
                    setSuggestions([]);
                  }}
                  style={{ marginRight: 6 }}
                >
                  <Ionicons name="close-circle" size={18} color="#8E8E93" />
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => handleSearch()}
                style={{
                  backgroundColor: '#FF2D55',
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 8,
                }}
              >
                <Text style={{ color: '#FFF', fontSize: 12, fontWeight: '700' }}>검색</Text>
              </TouchableOpacity>
            </View>

              {suggestions.length > 0 && (
                <View style={styles.suggestBox}>
                  {suggestions.map((sug) => (
                    <TouchableOpacity
                      key={sug}
                      style={styles.suggestRow}
                      onPress={() => handleSearch(sug)}
                    >
                      <Ionicons name="search-outline" size={15} color="#8E8E93" />
                      <Text style={styles.suggestText} numberOfLines={1}>{sug}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {!query && searchResults.length === 0 && recentSearches.length > 0 && (
                <View style={styles.recentSection}>
                  <View style={styles.recentHeader}>
                    <Text style={styles.recentTitle}>최근 검색어</Text>
                    <TouchableOpacity
                      onPress={async () => setRecentSearches(await clearRecentSearches())}
                    >
                      <Text style={styles.clearText}>전체 삭제</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.chipWrap}>
                    {recentSearches.map((term) => (
                      <View key={term} style={styles.chip}>
                        <TouchableOpacity onPress={() => handleSearch(term)}>
                          <Text style={styles.chipText}>{term}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={{ marginLeft: 6 }}
                          onPress={async () => setRecentSearches(await removeRecentSearch(term))}
                        >
                          <Ionicons name="close" size={14} color="#8E8E93" />
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {isSearching ? (
                <ActivityIndicator size="large" color="#FF2D55" style={{ marginTop: 40 }} />
              ) : (
                <FlatList
                  data={searchResults}
                  keyExtractor={(item) => item.videoID}
                  renderItem={(props) => renderTrackItem(props, searchResults)}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ paddingBottom: 170 }}
                />
              )}
            </View>
          )}

          {/* 탭 2: 보관함 (좋아요 곡) */}
          {activeTab === 'library' && (
            <View style={styles.content}>
              {savedTracks.length > 0 && (
                <View style={styles.libraryActions}>
                  <TouchableOpacity
                    style={styles.playAllBtn}
                    onPress={() => playTrackFromList(savedTracks[0], savedTracks, false)}
                  >
                    <Ionicons name="play" size={18} color="#FFF" />
                    <Text style={styles.playAllText}>전체 재생</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.shuffleBtn}
                    onPress={() => playTrackFromList(savedTracks[0], savedTracks, true)}
                  >
                    <Ionicons name="shuffle" size={18} color="#FFF" />
                    <Text style={styles.playAllText}>셔플</Text>
                  </TouchableOpacity>
                </View>
              )}

              {savedTracks.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Ionicons name="heart-outline" size={48} color="#48484A" />
                  <Text style={styles.emptyText}>하트를 눌러 곡을 보관함에 담아보세요.</Text>
                </View>
              ) : (
                <FlatList
                  data={savedTracks}
                  keyExtractor={(item) => item.videoID}
                  renderItem={(props) => renderTrackItem(props, savedTracks)}
                  contentContainerStyle={{ paddingBottom: 170 }}
                />
              )}
            </View>
          )}

          {/* 탭 3: 커스텀 플레이리스트 */}
          {activeTab === 'playlists' && (
            <View style={styles.content}>
              {!activePlaylist ? (
                <>
                  <View style={styles.createPlaylistRow}>
                    <TextInput
                      style={styles.playlistInput}
                      placeholder="새 플레이리스트 이름 (예: 운동, 드라이브)"
                      placeholderTextColor="#8E8E93"
                      value={newPlaylistName}
                      onChangeText={setNewPlaylistName}
                      onSubmitEditing={async () => {
                        if (!newPlaylistName.trim()) return;
                        await handleCreatePlaylist(newPlaylistName);
                        setNewPlaylistName('');
                      }}
                    />
                    <TouchableOpacity
                      style={styles.createPlaylistBtn}
                      onPress={async () => {
                        if (!newPlaylistName.trim()) return;
                        await handleCreatePlaylist(newPlaylistName);
                        setNewPlaylistName('');
                      }}
                    >
                      <Ionicons name="add" size={22} color="#FFF" />
                    </TouchableOpacity>
                  </View>

                  {playlists.length === 0 ? (
                    <View style={styles.emptyBox}>
                      <Ionicons name="albums-outline" size={48} color="#48484A" />
                      <Text style={styles.emptyText}>나만의 플레이리스트를 만들어 보세요.</Text>
                    </View>
                  ) : (
                    <FlatList
                      data={playlists}
                      keyExtractor={(item) => item.id}
                      contentContainerStyle={{ paddingBottom: 170 }}
                      renderItem={({ item }) => (
                        <TouchableOpacity
                          style={styles.playlistCard}
                          onPress={() => setSelectedPlaylistId(item.id)}
                        >
                          {item.tracks?.[0]?.thumbnailURL ? (
                            <Image
                              source={{ uri: item.tracks[0].thumbnailURL }}
                              style={styles.playlistThumb}
                            />
                          ) : (
                            <View style={[styles.playlistThumb, styles.playlistThumbEmpty]}>
                              <Ionicons name="musical-notes" size={22} color="#8E8E93" />
                            </View>
                          )}
                          <View style={styles.trackInfo}>
                            <Text style={styles.trackTitle} numberOfLines={1}>
                              {item.name}
                            </Text>
                            <Text style={styles.trackMeta}>{item.tracks?.length || 0}곡</Text>
                          </View>
                          <TouchableOpacity
                            style={styles.iconBtn}
                            onPress={() => handleDeletePlaylist(item)}
                          >
                            <Ionicons name="trash-outline" size={20} color="#8E8E93" />
                          </TouchableOpacity>
                        </TouchableOpacity>
                      )}
                    />
                  )}
                </>
              ) : (
                <>
                  {activePlaylist.tracks.length > 0 && (
                    <View style={styles.libraryActions}>
                      <TouchableOpacity
                        style={styles.playAllBtn}
                        onPress={() =>
                          playTrackFromList(activePlaylist.tracks[0], activePlaylist.tracks, false)
                        }
                      >
                        <Ionicons name="play" size={18} color="#FFF" />
                        <Text style={styles.playAllText}>전체 재생</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.shuffleBtn}
                        onPress={() =>
                          playTrackFromList(activePlaylist.tracks[0], activePlaylist.tracks, true)
                        }
                      >
                        <Ionicons name="shuffle" size={18} color="#FFF" />
                        <Text style={styles.playAllText}>셔플</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {activePlaylist.tracks.length === 0 ? (
                    <View style={styles.emptyBox}>
                      <Text style={styles.emptyText}>검색이나 보관함에서 (+) 버튼으로 곡을 추가하세요.</Text>
                    </View>
                  ) : (
                    <FlatList
                      data={activePlaylist.tracks}
                      keyExtractor={(item) => item.videoID}
                      renderItem={(props) =>
                        renderTrackItem(props, activePlaylist.tracks, activePlaylist.id)
                      }
                      contentContainerStyle={{ paddingBottom: 170 }}
                    />
                  )}
                </>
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
                    {isAdPlaying
                      ? '광고 스킵 가속 중...'
                      : sleepTimerLabel
                      ? `${currentTrack.artist} • 취침 ${sleepTimerLabel}`
                      : currentTrack.artist}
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

          {/* 하단 3탭 바 */}
          <View style={styles.tabBar}>
            <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('search')}>
              <Ionicons
                name="search"
                size={23}
                color={activeTab === 'search' ? '#FF2D55' : '#8E8E93'}
              />
              <Text style={[styles.tabLabel, activeTab === 'search' && { color: '#FF2D55' }]}>
                검색
              </Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('library')}>
              <Ionicons
                name="heart"
                size={23}
                color={activeTab === 'library' ? '#FF2D55' : '#8E8E93'}
              />
              <Text style={[styles.tabLabel, activeTab === 'library' && { color: '#FF2D55' }]}>
                보관함
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.tabItem}
              onPress={() => {
                setActiveTab('playlists');
                setSelectedPlaylistId(null);
              }}
            >
              <Ionicons
                name="albums"
                size={23}
                color={activeTab === 'playlists' ? '#FF2D55' : '#8E8E93'}
              />
              <Text style={[styles.tabLabel, activeTab === 'playlists' && { color: '#FF2D55' }]}>
                플레이리스트
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <FullPlayerModal
          visible={isFullPlayerOpen}
          onClose={() => setIsFullPlayerOpen(false)}
          currentTrack={currentTrack}
          isPlaying={isPlaying}
          isLoadingAudio={isLoadingAudio}
          isAdPlaying={isAdPlaying}
          positionSec={positionSec}
          durationSec={durationSec}
          repeatMode={repeatMode}
          isShuffle={isShuffle}
          queue={queue}
          currentIndex={currentIndex}
          isSaved={currentTrack ? isTrackSaved(currentTrack.videoID) : false}
          sleepTimerLabel={sleepTimerLabel}
          onTogglePlayPause={togglePlayPause}
          onPlayNext={playNext}
          onPlayPrev={playPrev}
          onSeek={handleSeek}
          onCycleRepeat={handleCycleRepeat}
          onToggleShuffle={handleToggleShuffle}
          onToggleSave={handleToggleSave}
          onOpenPlaylistPicker={(t) => setPickerTrack(t)}
          onSelectQueueIndex={(idx) => {
            indexRef.current = idx;
            setCurrentIndex(idx);
            loadAndPlay(queue[idx]);
          }}
          onRemoveQueueIndex={(idx) => {
            const nextQ = queue.filter((_, i) => i !== idx);
            const nextIdx = idx < currentIndex ? currentIndex - 1 : currentIndex;
            queueRef.current = nextQ;
            indexRef.current = nextIdx;
            setQueue(nextQ);
            setCurrentIndex(nextIdx);
          }}
          onSetSleepTimer={handleSetSleepTimer}
          onReloadEngine={() => currentTrack && loadAndPlay(currentTrack, true)}
        />

        <PlaylistPickerModal
          visible={Boolean(pickerTrack)}
          track={pickerTrack}
          playlists={playlists}
          onClose={() => setPickerTrack(null)}
          onToggleTrackInPlaylist={handleToggleTrackInPlaylist}
          onCreatePlaylist={handleCreatePlaylist}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outerShell: {
    flex: 1,
    backgroundColor: '#0A0A0A',
    alignItems: 'center',
  },
  container: {
    flex: 1,
    width: '100%',
    maxWidth: IS_WEB ? 430 : undefined,
    backgroundColor: '#000',
    borderLeftWidth: IS_WEB ? 1 : 0,
    borderRightWidth: IS_WEB ? 1 : 0,
    borderColor: '#2C2C2E',
  },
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
    paddingTop: Platform.OS === 'ios' ? 54 : IS_WEB ? 12 : (StatusBar.currentHeight || 24),
  },
  webPreviewBanner: {
    backgroundColor: 'rgba(255, 45, 85, 0.16)',
    paddingVertical: 5,
    paddingHorizontal: 12,
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  webPreviewText: { color: '#FF2D55', fontSize: 11, fontWeight: '600' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  headerTitle: { fontSize: 28, fontWeight: 'bold', color: '#FFF', flex: 1 },
  backText: { color: '#FF2D55', fontSize: 15, fontWeight: '600' },
  content: { flex: 1, paddingHorizontal: 16 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1C1C1E',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    marginBottom: 8,
  },
  searchInput: { flex: 1, color: '#FFF', fontSize: 15, marginLeft: 8 },
  suggestBox: {
    backgroundColor: '#1C1C1E',
    borderRadius: 12,
    marginBottom: 10,
    overflow: 'hidden',
  },
  suggestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#2C2C2E',
  },
  suggestText: { color: '#E5E5EA', fontSize: 14, flex: 1 },
  recentSection: { marginTop: 6, marginBottom: 12 },
  recentHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  recentTitle: { color: '#8E8E93', fontSize: 13, fontWeight: '600' },
  clearText: { color: '#FF2D55', fontSize: 12, fontWeight: '600' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1C1C1E',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
  },
  chipText: { color: '#FFF', fontSize: 13 },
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
  iconBtn: { padding: 7 },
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
  createPlaylistRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  playlistInput: {
    flex: 1,
    backgroundColor: '#1C1C1E',
    color: '#FFF',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 14,
  },
  createPlaylistBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FF2D55',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playlistCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#2C2C2E',
  },
  playlistThumb: { width: 54, height: 54, borderRadius: 10, backgroundColor: '#1C1C1E' },
  playlistThumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  emptyBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyText: { color: '#8E8E93', marginTop: 12, fontSize: 14, textAlign: 'center' },
  miniPlayer: {
    position: 'absolute',
    bottom: 84,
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
    height: 76,
    paddingBottom: 20,
    backgroundColor: '#121212',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#2C2C2E',
  },
  tabItem: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tabLabel: { fontSize: 11, color: '#8E8E93', marginTop: 2 },
});