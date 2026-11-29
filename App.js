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
  StatusBar,
  Alert,
  Platform,
  AppState,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Ionicons } from '@expo/vector-icons';
import { searchTracks } from './src/services/youtubeService';
import { getSavedTracks, toggleSavedTrack } from './src/services/storageService';

const SILENCE_ASSET = require('./assets/silence.wav');

const YOUTUBE_DOM_CONTROLLER = `
(function() {
  if (window.__myMusicInjected) return;
  window.__myMusicInjected = true;
  window.__userPaused = false;
  window.__nativeHandoffDone = false;
  window.__lastStateKey = '';

  // 1. 유튜브의 백그라운드 감지(visibilitychange) 원천 차단
  try {
    Object.defineProperty(document, 'hidden', { get: function() { return false; } });
    Object.defineProperty(document, 'visibilityState', { get: function() { return 'visible'; } });
    document.addEventListener('visibilitychange', function(e) {
      e.stopImmediatePropagation();
    }, true);
    window.addEventListener('pagehide', function(e) {
      e.stopImmediatePropagation();
    }, true);
  } catch (err) {}

  function post(payload) {
    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    }
  }

  function getCurrentVideoId() {
    try {
      return new URL(window.location.href).searchParams.get('v') || '';
    } catch (e) {
      return '';
    }
  }

  function tryExtractNativeStream(video) {
    if (window.__nativeHandoffDone) return;
    var vid = getCurrentVideoId();
    if (!vid) return;

    var candidate = null;
    try {
      var resp = window.ytInitialPlayerResponse;
      if (resp && resp.videoDetails && resp.videoDetails.videoId === vid) {
        if (resp.streamingData && resp.streamingData.hlsManifestUrl) {
          candidate = resp.streamingData.hlsManifestUrl;
        }
      }
    } catch (e) {}

    if (!candidate && video && video.currentSrc) {
      if (video.currentSrc.indexOf('http') === 0 && video.currentSrc.indexOf('blob:') !== 0) {
        candidate = video.currentSrc;
      }
    }

    if (candidate) {
      window.__nativeHandoffDone = true;
      post({ type: 'streamUrl', url: candidate, videoID: vid });
    }
  }

  window.__playerControl = function(action, value) {
    var video = document.querySelector('video');
    if (!video) return;

    if (action === 'play') {
      window.__userPaused = false;
      video.muted = false;
      video.play().catch(function(){});
    } else if (action === 'pause') {
      window.__userPaused = true;
      video.pause();
    } else if (action === 'seek') {
      video.currentTime = value;
    } else if (action === 'resumeBg') {
      if (!window.__userPaused && !video.ended && video.paused) {
        video.muted = false;
        video.play().catch(function(){});
      }
    }
  };

  function forceInstantResume(video) {
    var isAd = Boolean(document.querySelector('.ad-showing, .ad-interrupting'));
    if (window.__userPaused || video.ended || isAd) return;

    // 250ms 대기 없이 마이크로태스크(0ms) + 15ms/80ms/200ms 단위로 즉시 재개
    Promise.resolve().then(function() {
      if (!window.__userPaused && video.paused) {
        video.muted = false;
        video.play().catch(function(){});
      }
    });

    [15, 80, 200, 450].forEach(function(ms) {
      setTimeout(function() {
        if (!window.__userPaused && video.paused) {
          video.muted = false;
          video.play().catch(function(){});
        }
      }, ms);
    });
  }

  function attachVideoGuard(video) {
    if (video.__guarded) return;
    video.__guarded = true;

    video.addEventListener('pause', function() {
      forceInstantResume(video);
    });
  }

  // 홈 스와이프/전원 버튼으로 포커스가 빠지는 첫 순간(blur)을 웹뷰 내부에서 선제 방어
  window.addEventListener('blur', function() {
    var video = document.querySelector('video');
    if (video) {
      forceInstantResume(video);
    }
  });

  setInterval(function() {
    var video = document.querySelector('video');
    if (!video) return;

    attachVideoGuard(video);
    tryExtractNativeStream(video);

    var isAd = Boolean(document.querySelector('.ad-showing, .ad-interrupting'));
    if (isAd) {
      video.muted = true;
      var skipBtn = document.querySelector('.ytp-ad-skip-button, .ytp-skip-ad-button, .ytp-ad-skip-button-modern');
      if (skipBtn) skipBtn.click();
      post({ type: 'ad', isAd: true });
      return;
    } else if (video.muted && !window.__userPaused) {
      video.muted = false;
    }

    if (video.paused && video.readyState >= 2 && !window.__userPaused) {
      video.play().catch(function(){});
    }

    var playing = !video.paused && !video.ended && video.readyState > 2;
    var cur = Math.floor((video.currentTime || 0) * 2) / 2;
    var dur = (video.duration && !isNaN(video.duration)) ? video.duration : 1;
    var stateKey = playing + '|' + video.ended + '|' + cur + '|' + Math.floor(dur);

    if (stateKey !== window.__lastStateKey) {
      window.__lastStateKey = stateKey;
      post({
        type: 'status',
        playing: playing,
        ended: video.ended,
        currentTime: video.currentTime || 0,
        duration: dur
      });
    }
  }, 400);
})();
true;
`;

export default function App() {
  const [activeTab, setActiveTab] = useState('search');
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [savedTracks, setSavedTracks] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

  const [queue, setQueue] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentTrack, setCurrentTrack] = useState(null);
  const [webViewUrl, setWebViewUrl] = useState(null);
  const [webViewKey, setWebViewKey] = useState(0);

  const [engineMode, setEngineMode] = useState('webview');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [isAdPlaying, setIsAdPlaying] = useState(false);
  const [positionSec, setPositionSec] = useState(0);
  const [durationSec, setDurationSec] = useState(1);
  const [isRepeatOne, setIsRepeatOne] = useState(false);
  const [isFullPlayerOpen, setIsFullPlayerOpen] = useState(false);
  const [progressBarWidth, setProgressBarWidth] = useState(1);

  const webViewRef = useRef(null);
  const keepAlivePlayerRef = useRef(null);
  const nativePlayerRef = useRef(null);

  const queueRef = useRef([]);
  const indexRef = useRef(0);
  const repeatRef = useRef(false);
  const currentTrackRef = useRef(null);
  const engineModeRef = useRef('webview');
  const isPlayingRef = useRef(false);
  const userPausedRef = useRef(false);
  const endedLockRef = useRef(false);

  useEffect(() => {
    queueRef.current = queue;
    indexRef.current = currentIndex;
    repeatRef.current = isRepeatOne;
    currentTrackRef.current = currentTrack;
    engineModeRef.current = engineMode;
    isPlayingRef.current = isPlaying;
  }, [queue, currentIndex, isRepeatOne, currentTrack, engineMode, isPlaying]);

  useEffect(() => {
    let mounted = true;

    async function initAudio() {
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

      try {
        const nativePlayer = createAudioPlayer(null);
        nativePlayer.addListener('playbackStatusUpdate', (status) => {
          if (!mounted || engineModeRef.current !== 'native') return;

          if (status.playing) {
            setIsLoadingAudio(false);
            setIsAdPlaying(false);
          }
          setIsPlaying(Boolean(status.playing));
          setPositionSec(status.currentTime || 0);
          if (status.duration && status.duration > 1) {
            setDurationSec(status.duration);
          }

          if (status.didJustFinish && !endedLockRef.current) {
            endedLockRef.current = true;
            handleTrackEnd();
          }
        });
        nativePlayerRef.current = nativePlayer;
      } catch {}

      const saved = await getSavedTracks();
      if (mounted) setSavedTracks(saved);
    }

    initAudio();

    return () => {
      mounted = false;
      try { keepAlivePlayerRef.current?.remove(); } catch {}
      try { nativePlayerRef.current?.remove(); } catch {}
    };
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (
        (nextState === 'background' || nextState === 'inactive') &&
        engineModeRef.current === 'webview' &&
        !userPausedRef.current &&
        currentTrackRef.current
      ) {
        try { keepAlivePlayerRef.current?.play(); } catch {}

        [20, 120, 350].forEach((delay) => {
          setTimeout(() => {
            if (!userPausedRef.current && engineModeRef.current === 'webview') {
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

  const startKeepAlive = () => {
    try { keepAlivePlayerRef.current?.play(); } catch {}
  };

  const stopKeepAlive = () => {
    try { keepAlivePlayerRef.current?.pause(); } catch {}
  };

  const handleSearch = async () => {
    if (!query.trim()) return;
    setIsSearching(true);
    try {
      const results = await searchTracks(query);
      setSearchResults(results);
      if (results.length === 0) {
        Alert.alert('검색 결과 없음', '다른 키워드로 검색해 보세요.');
      }
    } catch (err) {
      Alert.alert('검색 오류', err.message || '검색 중 문제가 발생했습니다.');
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
    userPausedRef.current = false;
    setCurrentTrack(track);
    setEngineMode('webview');
    engineModeRef.current = 'webview';
    setIsLoadingAudio(true);
    setIsAdPlaying(false);
    setIsPlaying(false);
    setPositionSec(0);
    setDurationSec(1);

    try { nativePlayerRef.current?.pause(); } catch {}
    startKeepAlive();

    setWebViewUrl(`https://m.youtube.com/watch?v=${track.videoID}`);
  };

  const handoffToNative = (streamUrl, videoID) => {
    if (!nativePlayerRef.current) return;
    if (currentTrackRef.current?.videoID !== videoID) return;

    try {
      webViewRef.current?.injectJavaScript(`
        window.__userPaused = true;
        if (window.__playerControl) window.__playerControl('pause');
        true;
      `);

      setEngineMode('native');
      engineModeRef.current = 'native';
      nativePlayerRef.current.replace({ uri: streamUrl });
      nativePlayerRef.current.play();

      setTimeout(() => {
        if (
          currentTrackRef.current?.videoID === videoID &&
          engineModeRef.current === 'native' &&
          !isPlayingRef.current &&
          !userPausedRef.current
        ) {
          try { nativePlayerRef.current?.pause(); } catch {}
          setEngineMode('webview');
          engineModeRef.current = 'webview';
          webViewRef.current?.injectJavaScript(`
            if (window.__playerControl) window.__playerControl('play');
            true;
          `);
        }
      }, 4000);
    } catch {
      setEngineMode('webview');
      engineModeRef.current = 'webview';
    }
  };

  const handleWebViewMessage = (event) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);

      if (msg.type === 'streamUrl' && msg.url) {
        handoffToNative(msg.url, msg.videoID);
        return;
      }

      if (engineModeRef.current === 'native') return;

      if (msg.type === 'ad') {
        setIsAdPlaying(true);
        setIsLoadingAudio(false);
        return;
      }

      if (msg.type === 'status') {
        setIsAdPlaying(false);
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

    if (repeatRef.current) {
      endedLockRef.current = false;
      if (engineModeRef.current === 'native' && nativePlayerRef.current) {
        nativePlayerRef.current.seekTo(0);
        nativePlayerRef.current.play();
      } else if (webViewRef.current) {
        webViewRef.current.injectJavaScript(`
          window.__playerControl('seek', 0);
          window.__playerControl('play');
          true;
        `);
      }
      return;
    }

    if (q.length > 1) {
      const nextIdx = (idx + 1) % q.length;
      setCurrentIndex(nextIdx);
      loadAndPlay(q[nextIdx]);
    } else {
      setIsPlaying(false);
      stopKeepAlive();
    }
  };

  const togglePlayPause = () => {
    if (engineModeRef.current === 'native' && nativePlayerRef.current) {
      if (isPlaying) {
        userPausedRef.current = true;
        nativePlayerRef.current.pause();
        stopKeepAlive();
        setIsPlaying(false);
      } else {
        userPausedRef.current = false;
        startKeepAlive();
        nativePlayerRef.current.play();
        setIsPlaying(true);
      }
      return;
    }

    if (!webViewRef.current) return;
    if (isPlaying) {
      userPausedRef.current = true;
      webViewRef.current.injectJavaScript(`window.__playerControl('pause'); true;`);
      stopKeepAlive();
      setIsPlaying(false);
    } else {
      userPausedRef.current = false;
      startKeepAlive();
      webViewRef.current.injectJavaScript(`window.__playerControl('play'); true;`);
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
    if (positionSec > 3) {
      if (engineModeRef.current === 'native' && nativePlayerRef.current) {
        nativePlayerRef.current.seekTo(0);
      } else {
        webViewRef.current?.injectJavaScript(`window.__playerControl('seek', 0); true;`);
      }
      setPositionSec(0);
      return;
    }
    const prevIdx = (currentIndex - 1 + queue.length) % queue.length;
    setCurrentIndex(prevIdx);
    loadAndPlay(queue[prevIdx]);
  };

  const handleSeek = (evt) => {
    if (!durationSec) return;
    const touchX = evt.nativeEvent.locationX;
    const ratio = Math.min(Math.max(touchX / progressBarWidth, 0), 1);
    const targetSec = ratio * durationSec;
    setPositionSec(targetSec);

    if (engineModeRef.current === 'native' && nativePlayerRef.current) {
      nativePlayerRef.current.seekTo(targetSec);
    } else {
      webViewRef.current?.injectJavaScript(`window.__playerControl('seek', ${targetSec}); true;`);
    }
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

  const handleShouldStartLoad = (request) => {
    const url = request.url || '';
    if (url.startsWith('about:blank')) return true;
    if (!url.includes('youtube.com/watch')) return true;
    const targetId = currentTrackRef.current?.videoID;
    return !targetId || url.includes(`v=${targetId}`);
  };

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
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      {webViewUrl && (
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
              webViewRef.current?.injectJavaScript(YOUTUBE_DOM_CONTROLLER);
            }}
            onContentProcessDidTerminate={() => {
              setWebViewKey((k) => k + 1);
            }}
            onError={() => {
              setIsLoadingAudio(false);
            }}
            onMessage={handleWebViewMessage}
          />
        </View>
      )}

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
                contentContainerStyle={{ paddingBottom: 160 }}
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
                contentContainerStyle={{ paddingBottom: 160 }}
              />
            )}
          </View>
        )}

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
                    ? '광고 스킵 대기 중...'
                    : `${currentTrack.artist} • ${engineMode === 'native' ? '네이티브 오디오' : '웹뷰 모드'}`}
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

              <View style={styles.engineBadge}>
                <View
                  style={[
                    styles.engineDot,
                    { backgroundColor: engineMode === 'native' ? '#30D158' : '#FF9F0A' },
                  ]}
                />
                <Text style={styles.engineBadgeText}>
                  {engineMode === 'native'
                    ? '네이티브 백그라운드 오디오 활성'
                    : '웹뷰 Keep-Alive 백그라운드 모드'}
                </Text>
              </View>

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
    </View>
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
    paddingTop: Platform.OS === 'ios' ? 56 : 24,
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 10,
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
  fullContainer: {
    flex: 1,
    backgroundColor: '#121212',
    paddingHorizontal: 24,
    paddingTop: 16,
    alignItems: 'center',
  },
  closeModalBtn: { alignSelf: 'flex-end', marginTop: 8, padding: 4 },
  fullArt: { width: 270, height: 270, borderRadius: 20, marginTop: 16 },
  engineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 14,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: '#1C1C1E',
  },
  engineDot: { width: 8, height: 8, borderRadius: 4 },
  engineBadgeText: { color: '#D1D1D6', fontSize: 12 },
  fullTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    marginTop: 20,
    gap: 12,
  },
  fullTitle: { color: '#FFF', fontSize: 20, fontWeight: 'bold' },
  fullArtist: { color: '#8E8E93', fontSize: 15, marginTop: 4 },
  seekSection: { width: '100%', marginTop: 22 },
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
    marginTop: 24,
  },
  repeatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 24,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#1C1C1E',
  },
  repeatPillActive: { backgroundColor: 'rgba(255, 45, 85, 0.15)' },
  repeatText: { color: '#8E8E93', fontSize: 13, fontWeight: '600' },
});