import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  FlatList,
  ScrollView,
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
import {
  searchTracks,
  getSearchSuggestions,
  getRelatedTracks,
} from './src/services/youtubeService';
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
  getRecentlyPlayed,
  addRecentlyPlayed,
  getLastPlaybackState,
  saveLastPlaybackState,
} from './src/services/storageService';
import { YOUTUBE_DOM_CONTROLLER, toSafeJsLiteral } from './src/engine/youtubeInjectedScript';
import {
  initWebYouTubeEngine,
  destroyWebYouTubeEngine,
  webLoadVideo,
  webPlay,
  webPause,
  webSeek,
} from './src/engine/webAudioEngine';
import TrackRow from './src/components/TrackRow';
import FullPlayerModal from './src/components/FullPlayerModal';
import PlaylistPickerModal from './src/components/PlaylistPickerModal';

const IS_WEB = Platform.OS === 'web';
const WebView = IS_WEB ? null : require('react-native-webview').WebView;
const SILENCE_ASSET = require('./assets/silence.wav');
const TARGET_UPCOMING_COUNT = 20;

export default function App() {
  const [activeTab, setActiveTab] = useState('search'); // 'search' | 'library' | 'playlists'
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [recentSearches, setRecentSearches] = useState([]);
  const [recentlyPlayed, setRecentlyPlayed] = useState([]);
  const [searchResults, setSearchResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

  const [savedTracks, setSavedTracks] = useState([]);
  const [playlists, setPlaylists] = useState([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(null);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [pickerTrack, setPickerTrack] = useState(null);
  const [toastText, setToastText] = useState('');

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
  const [isAutoplay, setIsAutoplay] = useState(true);
  const [isFullPlayerOpen, setIsFullPlayerOpen] = useState(false);
  const [isLoadingRelated, setIsLoadingRelated] = useState(false);

  // 취침 타이머
  const [sleepMode, setSleepMode] = useState('off'); // 'off' | 'endOfTrack' | 'timer'
  const [sleepRemainSec, setSleepRemainSec] = useState(0);

  const webViewRef = useRef(null);
  const keepAlivePlayerRef = useRef(null);
  const webViewLoadedRef = useRef(false);
  const spaFallbackTimerRef = useRef(null);
  const loadWatchdogRef = useRef(null);
  const toastTimerRef = useRef(null);
  const refillTimerRef = useRef(null);
  const refillFallbackTimerRef = useRef(null);
  const watchdogRetriedRef = useRef(false);
  const seekLockUntilRef = useRef(0);

  // 슬라이딩 무한 대기열 전용 refs
  const playHistoryRef = useRef([]); // 이전 곡 복귀용 스택
  const relatedPoolRef = useRef([]); // 추천곡 예비 버퍼 (네트워크 호출 최소화)
  const seenRadioIdsRef = useRef(new Set()); // 이미 들었거나 스킵한 곡 중복 방지
  const pendingRefillTrackIdRef = useRef(null); // 오디오 재생 시작 후 보충 트리거용
  const isRefillingRef = useRef(false);

  const queueRef = useRef([]);
  const indexRef = useRef(0);
  const repeatRef = useRef('all');
  const autoplayRef = useRef(true);
  const sleepModeRef = useRef('off');
  const currentTrackRef = useRef(null);
  const positionRef = useRef(0);
  const durationRef = useRef(1);
  const userPausedRef = useRef(false);
  const endedLockRef = useRef(false);
  const skipNextSuggestRef = useRef(false);

  const actionsRef = useRef({});

  useEffect(() => {
    queueRef.current = queue;
    indexRef.current = currentIndex;
    repeatRef.current = repeatMode;
    autoplayRef.current = isAutoplay;
    sleepModeRef.current = sleepMode;
    currentTrackRef.current = currentTrack;
    positionRef.current = positionSec;
    durationRef.current = durationSec;
  }, [queue, currentIndex, repeatMode, isAutoplay, sleepMode, currentTrack, positionSec, durationSec]);

  const showToast = useCallback((message) => {
    clearTimeout(toastTimerRef.current);
    setToastText(message);
    toastTimerRef.current = setTimeout(() => setToastText(''), 2200);
  }, []);

  const savedIdSet = useMemo(
    () => new Set(savedTracks.map((t) => t.videoID)),
    [savedTracks]
  );

  const markSeenRadioId = (videoID) => {
    if (!videoID) return;
    if (seenRadioIdsRef.current.size > 160) {
      const oldest = Array.from(seenRadioIdsRef.current).slice(0, 60);
      oldest.forEach((id) => seenRadioIdsRef.current.delete(id));
    }
    seenRadioIdsRef.current.add(videoID);
  };

  // 1. 초기 오디오 세션 + 로컬 데이터/마지막 세션 복원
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

      const [saved, pls, recents, played, lastSession] = await Promise.all([
        getSavedTracks(),
        getPlaylists(),
        getRecentSearches(),
        getRecentlyPlayed(),
        getLastPlaybackState(),
      ]);

      if (!mounted) return;
      setSavedTracks(saved);
      setPlaylists(pls);
      setRecentSearches(recents);
      setRecentlyPlayed(played);

      if (lastSession?.track) {
        setCurrentTrack(lastSession.track);
        setQueue(lastSession.queue || [lastSession.track]);
        setCurrentIndex(lastSession.index || 0);
        setIsAutoplay(Boolean(lastSession.isAutoplay));
      }
    }

    init();

    return () => {
      mounted = false;
      clearTimeout(spaFallbackTimerRef.current);
      clearTimeout(loadWatchdogRef.current);
      clearTimeout(toastTimerRef.current);
      clearTimeout(refillTimerRef.current);
      clearTimeout(refillFallbackTimerRef.current);
      try { keepAlivePlayerRef.current?.remove(); } catch {}
    };
  }, []);

  // 2. 모바일 백그라운드 전환 즉시 복구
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

  // 2-1. PC 웹 YouTube IFrame 오디오 엔진 초기화 + 키보드 단축키
  useEffect(() => {
    if (!IS_WEB) return;

    initWebYouTubeEngine({
      onStateChange: (state, duration) => {
        if (state === 1) {
          setIsLoadingAudio(false);
          setIsPlaying(true);
          if (duration > 1) setDurationSec(duration);
          actionsRef.current.onPlaybackStarted?.();
        } else if (state === 2) {
          setIsPlaying(false);
        } else if (state === 0) {
          if (!endedLockRef.current) {
            endedLockRef.current = true;
            actionsRef.current.handleTrackEnd?.();
          }
        }
      },
      onProgress: (cur, dur) => {
        if (Date.now() < seekLockUntilRef.current) return;
        setPositionSec(cur);
        if (dur > 1) setDurationSec(dur);
      },
      onError: (code) => {
        setIsLoadingAudio(false);
        setIsPlaying(false);
        if (code === 101 || code === 150 || code === 152) {
          showToast('웹 임베드가 제한된 곡입니다 (모바일 앱에서 재생 가능)');
        }
      },
    });

    const handleKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (!currentTrackRef.current) return;

      if (e.code === 'Space') {
        e.preventDefault();
        actionsRef.current.togglePlayPause?.();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        const nextPos = Math.min(positionRef.current + 5, durationRef.current);
        actionsRef.current.handleSeek?.(nextPos);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        const prevPos = Math.max(positionRef.current - 5, 0);
        actionsRef.current.handleSeek?.(prevPos);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      destroyWebYouTubeEngine();
    };
  }, [showToast]);

  // 3. 검색어 디바운스 자동완성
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
    }, 240);
    return () => clearTimeout(timer);
  }, [query]);

  // 4. 취침 타이머
  useEffect(() => {
    if (sleepMode !== 'timer' || sleepRemainSec <= 0) return;
    const interval = setInterval(() => {
      setSleepRemainSec((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          setSleepMode('off');
          actionsRef.current.pausePlayback?.();
          showToast('취침 타이머로 재생이 종료되었습니다');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [sleepMode, sleepRemainSec, showToast]);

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
    if (IS_WEB) {
      webPause();
    } else {
      webViewRef.current?.injectJavaScript(`window.__playerControl && window.__playerControl('pause'); true;`);
      stopKeepAlive();
    }
    setIsPlaying(false);
  };

  const clearTimers = () => {
    clearTimeout(spaFallbackTimerRef.current);
    clearTimeout(loadWatchdogRef.current);
  };

  const cancelScheduledRefill = () => {
    clearTimeout(refillTimerRef.current);
    clearTimeout(refillFallbackTimerRef.current);
    pendingRefillTrackIdRef.current = null;
  };

  // 슬라이딩 대기열 보충 (항상 TARGET_UPCOMING_COUNT = 20곡 유지, 재생 로딩에 간섭 없이 후순위 실행)
  const refillSlidingQueue = useCallback(async ({ forceReset = false, silent = true } = {}) => {
    if (!autoplayRef.current && !forceReset) return;
    if (isRefillingRef.current) return;

    const current = currentTrackRef.current;
    if (!current?.videoID) return;

    let baseQueue = forceReset ? [current] : [...queueRef.current];
    if (baseQueue.length === 0) baseQueue = [current];

    const upcomingCount = Math.max(baseQueue.length - 1, 0);
    let needed = TARGET_UPCOMING_COUNT - upcomingCount;
    if (needed <= 0 && !forceReset) return;

    isRefillingRef.current = true;
    setIsLoadingRelated(true);

    try {
      const existingIds = new Set(baseQueue.map((t) => t.videoID));
      const excludeIds = new Set([...seenRadioIdsRef.current, ...existingIds]);
      const additions = [];

      // 1단계: 메모리 추천 버퍼(relatedPool)에서 네트워크 요청 없이 즉시 꺼내 채우기
      if (!forceReset && relatedPoolRef.current.length > 0) {
        const remainingPool = [];
        for (const candidate of relatedPoolRef.current) {
          if (additions.length < needed && !excludeIds.has(candidate.videoID)) {
            additions.push(candidate);
            excludeIds.add(candidate.videoID);
          } else if (!excludeIds.has(candidate.videoID)) {
            remainingPool.push(candidate);
          }
        }
        relatedPoolRef.current = remainingPool;
      } else if (forceReset) {
        relatedPoolRef.current = [];
      }

      // 2단계: 부족한 개수만큼 대기열 끝 곡(또는 현재 곡) 기준으로 새 추천곡 비동기 조회
      if (additions.length < needed) {
        const seedTrack =
          !forceReset && baseQueue.length > 1
            ? baseQueue[baseQueue.length - 1]
            : current;

        const fetched = await getRelatedTracks(seedTrack, 28, excludeIds);
        // 조회하는 동안 모드가 꺼졌거나 곡이 바뀌어 강제 리셋 대상이 달라졌으면 중단
        if (!autoplayRef.current && !forceReset) return;
        if (forceReset && currentTrackRef.current?.videoID !== current.videoID) return;

        // 최신 queueRef 기준으로 다시 중복 체크 후 반영
        const latestBase = forceReset ? [current] : [...queueRef.current];
        const latestIds = new Set(latestBase.map((t) => t.videoID));
        const stillNeeded = Math.max(TARGET_UPCOMING_COUNT - Math.max(latestBase.length - 1, 0), 0);

        const freshAdditions = [];
        for (const t of additions) {
          if (!latestIds.has(t.videoID) && freshAdditions.length < stillNeeded) {
            freshAdditions.push(t);
            latestIds.add(t.videoID);
          }
        }

        const overflowPool = [];
        for (const t of fetched) {
          if (latestIds.has(t.videoID)) continue;
          if (freshAdditions.length < stillNeeded) {
            freshAdditions.push(t);
            latestIds.add(t.videoID);
          } else {
            overflowPool.push(t);
          }
        }

        if (overflowPool.length > 0) {
          relatedPoolRef.current = [...relatedPoolRef.current, ...overflowPool].slice(0, 30);
        }

        if (freshAdditions.length > 0 || forceReset) {
          const nextQueue = [...latestBase, ...freshAdditions];
          queueRef.current = nextQueue;
          indexRef.current = 0;
          setQueue(nextQueue);
          setCurrentIndex(0);
          saveLastPlaybackState(latestBase[0], nextQueue, 0, true);
          if (!silent) showToast(`추천곡 ${Math.max(nextQueue.length - 1, 0)}곡으로 대기열을 채웠습니다`);
        } else if (!silent) {
          showToast('새로운 추천곡을 불러오지 못했습니다');
        }
      } else {
        // 버퍼만으로 20곡 충족 완료 (네트워크 요청 0회)
        const nextQueue = [...baseQueue, ...additions];
        queueRef.current = nextQueue;
        indexRef.current = 0;
        setQueue(nextQueue);
        setCurrentIndex(0);
        saveLastPlaybackState(baseQueue[0], nextQueue, 0, true);
      }
    } catch {
      if (!silent) showToast('추천곡을 불러오지 못했습니다');
    } finally {
      isRefillingRef.current = false;
      setIsLoadingRelated(false);
    }
  }, [showToast]);

  // 오디오 재생이 실제로 시작된 직후에 대기열 보충 실행 (재생 로딩 최우선 보장)
  const onPlaybackStarted = () => {
    const activeId = currentTrackRef.current?.videoID;
    if (!activeId || pendingRefillTrackIdRef.current !== activeId) return;

    pendingRefillTrackIdRef.current = null;
    clearTimeout(refillFallbackTimerRef.current);
    clearTimeout(refillTimerRef.current);

    refillTimerRef.current = setTimeout(() => {
      refillSlidingQueue({ forceReset: false, silent: true });
    }, 500);
  };

  const scheduleRefillAfterPlayback = (trackId) => {
    cancelScheduledRefill();
    if (!autoplayRef.current) return;

    const upcomingCount = Math.max(queueRef.current.length - 1, 0);
    if (upcomingCount >= TARGET_UPCOMING_COUNT) return;

    pendingRefillTrackIdRef.current = trackId;
    // 혹시 일시정지 상태이거나 로딩이 길어져도 3.8초 뒤에는 안전하게 보충 수행
    refillFallbackTimerRef.current = setTimeout(() => {
      if (pendingRefillTrackIdRef.current === trackId) {
        pendingRefillTrackIdRef.current = null;
        refillSlidingQueue({ forceReset: false, silent: true });
      }
    }, 3800);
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
    seekLockUntilRef.current = 0;

    markSeenRadioId(track.videoID);
    setCurrentTrack(track);
    currentTrackRef.current = track;

    // 최근 들은 곡 저장 & 마지막 세션 저장
    addRecentlyPlayed(track).then(setRecentlyPlayed);
    saveLastPlaybackState(track, queueRef.current, indexRef.current, autoplayRef.current);

    // 대기열 보충은 오디오 로딩이 끝난 뒤 실행되도록 예약만 걸어둠
    scheduleRefillAfterPlayback(track.videoID);

    if (IS_WEB) {
      setIsLoadingAudio(true);
      setIsAdPlaying(false);
      setIsPlaying(false);
      setPositionSec(0);
      setDurationSec(1);
      webLoadVideo(track.videoID);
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

  // 슬라이딩 모드에서 대기열의 특정 인덱스(1번, 5번 등)로 점프할 때 앞선 곡들을 제거하고 재생
  const jumpInSlidingQueue = (targetIdx) => {
    const q = queueRef.current;
    if (targetIdx <= 0 || targetIdx >= q.length) return;

    // 직전 재생 곡은 이전 곡 버튼(◀◀)으로 돌아갈 수 있도록 히스토리에 보관
    if (q[0]) {
      playHistoryRef.current = [...playHistoryRef.current, q[0]].slice(-30);
    }
    // 건너뛴 중간 곡들(1 ~ targetIdx-1)도 중복 추천되지 않도록 기록
    for (let i = 1; i < targetIdx; i += 1) {
      markSeenRadioId(q[i]?.videoID);
    }

    // 선택한 곡이 0번(지금 재생 중)이 되고, 나머지 곡들이 1번부터 당겨짐 (예: 5번 선택 시 5곡 제거 -> 15곡 남음 -> 재생 시작 후 5곡 자동 보충)
    const nextQueue = q.slice(targetIdx);
    queueRef.current = nextQueue;
    indexRef.current = 0;
    setQueue(nextQueue);
    setCurrentIndex(0);
    loadAndPlay(nextQueue[0]);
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
        showToast('검색 결과가 없습니다');
      }
    } catch (err) {
      showToast(err.message || '검색 중 오류가 발생했습니다');
    } finally {
      setIsSearching(false);
    }
  };

  // 보관함/플레이리스트 재생: 원본 순서 보존 (무한 추천 기본 OFF)
  const playTrackFromList = useCallback((track, list, shuffleStart = false) => {
    let targetQueue = [...list];
    let targetIdx = targetQueue.findIndex((t) => t.videoID === track.videoID);
    if (targetIdx < 0) targetIdx = 0;

    if (shuffleStart && targetQueue.length > 1) {
      const rest = targetQueue.filter((_, i) => i !== targetIdx).sort(() => Math.random() - 0.5);
      targetQueue = [targetQueue[targetIdx], ...rest];
      targetIdx = 0;
      setIsShuffle(true);
    }

    autoplayRef.current = false;
    setIsAutoplay(false);
    queueRef.current = targetQueue;
    indexRef.current = targetIdx;
    setQueue(targetQueue);
    setCurrentIndex(targetIdx);
    loadAndPlay(targetQueue[targetIdx]);
  }, []);

  // 검색/최근 재생 클릭: 무한 추천 ON + 즉시 재생 시작 -> 재생 시작 후 20곡 추천 채우기
  const playTrackWithRadio = useCallback((track) => {
    if (currentTrackRef.current && currentTrackRef.current.videoID !== track.videoID) {
      playHistoryRef.current = [...playHistoryRef.current, currentTrackRef.current].slice(-30);
    }
    relatedPoolRef.current = [];
    autoplayRef.current = true;
    setIsAutoplay(true);
    setIsShuffle(false);

    const initialQueue = [track];
    queueRef.current = initialQueue;
    indexRef.current = 0;
    setQueue(initialQueue);
    setCurrentIndex(0);
    loadAndPlay(track);
  }, []);

  const addPlayNext = useCallback((track) => {
    if (!currentTrackRef.current) {
      playTrackWithRadio(track);
      return;
    }
    const nextQueue = [...queueRef.current];
    const insertPos = indexRef.current + 1;
    // 이미 대기열에 있으면 중복 제거 후 바로 다음 위치로 이동
    const existingIdx = nextQueue.findIndex(
      (t, idx) => idx > indexRef.current && t.videoID === track.videoID
    );
    if (existingIdx >= 0) nextQueue.splice(existingIdx, 1);
    nextQueue.splice(insertPos, 0, track);

    queueRef.current = nextQueue;
    setQueue(nextQueue);
    showToast('다음 곡으로 예약됨');
  }, [playTrackWithRadio, showToast]);

  const handleTrackEnd = () => {
    if (sleepModeRef.current === 'endOfTrack') {
      setSleepMode('off');
      pausePlayback();
      return;
    }

    const q = queueRef.current;
    const idx = indexRef.current;
    const mode = repeatRef.current;

    if (mode === 'one') {
      endedLockRef.current = false;
      if (IS_WEB) {
        webSeek(0);
        webPlay();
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

    // 슬라이딩 무한 대기열 모드: 1번 곡을 재생하고 앞 곡을 제거 + 끝에 1곡 자동 보충
    if (autoplayRef.current) {
      if (q.length > 1) {
        jumpInSlidingQueue(1);
      } else {
        refillSlidingQueue({ forceReset: false, silent: true }).then(() => {
          if (queueRef.current.length > 1) jumpInSlidingQueue(1);
          else pausePlayback();
        });
      }
      return;
    }

    if (idx + 1 < q.length) {
      const nextIdx = idx + 1;
      indexRef.current = nextIdx;
      setCurrentIndex(nextIdx);
      loadAndPlay(q[nextIdx]);
    } else if (mode === 'all' && q.length > 0) {
      indexRef.current = 0;
      setCurrentIndex(0);
      loadAndPlay(q[0]);
    } else {
      pausePlayback();
    }
  };

  const togglePlayPause = () => {
    if (IS_WEB) {
      if (!currentTrackRef.current) return;
      if (durationRef.current <= 1 && !isPlaying) {
        loadAndPlay(currentTrackRef.current, true);
        return;
      }
      if (isPlaying) {
        pausePlayback();
      } else {
        userPausedRef.current = false;
        webPlay();
        setIsPlaying(true);
      }
      return;
    }
    if (!webViewUrl && currentTrackRef.current) {
      loadAndPlay(currentTrackRef.current, true);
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

    if (autoplayRef.current) {
      if (q.length > 1) {
        jumpInSlidingQueue(1);
      } else {
        showToast('추천곡을 불러오는 중입니다');
        refillSlidingQueue({ forceReset: false, silent: true });
      }
      return;
    }

    const nextIdx = (indexRef.current + 1) % q.length;
    indexRef.current = nextIdx;
    setCurrentIndex(nextIdx);
    loadAndPlay(q[nextIdx]);
  };

  const playPrev = () => {
    const q = queueRef.current;
    if (q.length === 0) return;
    if (positionRef.current > 3) {
      handleSeek(0);
      return;
    }

    if (autoplayRef.current) {
      const history = playHistoryRef.current;
      if (history.length > 0) {
        const prevTrack = history[history.length - 1];
        playHistoryRef.current = history.slice(0, -1);
        const nextQueue = [prevTrack, ...q].slice(0, TARGET_UPCOMING_COUNT + 1);
        queueRef.current = nextQueue;
        indexRef.current = 0;
        setQueue(nextQueue);
        setCurrentIndex(0);
        loadAndPlay(prevTrack);
      } else {
        handleSeek(0);
      }
      return;
    }

    const prevIdx = (indexRef.current - 1 + q.length) % q.length;
    indexRef.current = prevIdx;
    setCurrentIndex(prevIdx);
    loadAndPlay(q[prevIdx]);
  };

  const handleSeek = (targetSec) => {
    if (typeof targetSec !== 'number' || !isFinite(targetSec)) return;
    const clamped = Math.min(Math.max(targetSec, 0), Math.max(durationRef.current, 1));
    seekLockUntilRef.current = Date.now() + 900;
    setPositionSec(clamped);

    if (IS_WEB) {
      webSeek(clamped);
    } else {
      webViewRef.current?.injectJavaScript(`window.__playerControl && window.__playerControl('seek', ${clamped}); true;`);
    }
  };

  actionsRef.current = {
    handleTrackEnd,
    togglePlayPause,
    handleSeek,
    pausePlayback,
    onPlaybackStarted,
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

  const handleToggleAutoplay = () => {
    const next = !autoplayRef.current;
    autoplayRef.current = next;
    setIsAutoplay(next);

    if (next && currentTrackRef.current) {
      // 슬라이딩 모드로 전환: 현재 재생 곡을 0번으로 정렬하고 20곡 미만이면 보충
      const upcoming = queueRef.current.slice(indexRef.current + 1);
      const normalized = [currentTrackRef.current, ...upcoming].slice(0, TARGET_UPCOMING_COUNT + 1);
      queueRef.current = normalized;
      indexRef.current = 0;
      setQueue(normalized);
      setCurrentIndex(0);
      showToast('무한 추천 대기열(20곡) 켜짐');
      if (upcoming.length < TARGET_UPCOMING_COUNT) {
        refillSlidingQueue({ forceReset: false, silent: true });
      }
    } else {
      cancelScheduledRefill();
      showToast('무한 추천 꺼짐');
    }
  };

  const handleSelectQueueIndex = (idx) => {
    if (autoplayRef.current) {
      if (idx > 0) jumpInSlidingQueue(idx);
      return;
    }
    indexRef.current = idx;
    setCurrentIndex(idx);
    loadAndPlay(queueRef.current[idx]);
  };

  const handleRemoveQueueIndex = (idx) => {
    const removed = queueRef.current[idx];
    if (removed) markSeenRadioId(removed.videoID);

    const nextQ = queueRef.current.filter((_, i) => i !== idx);
    const nextIdx = idx < indexRef.current ? indexRef.current - 1 : indexRef.current;
    queueRef.current = nextQ;
    indexRef.current = nextIdx;
    setQueue(nextQ);
    setCurrentIndex(nextIdx);

    if (autoplayRef.current && Math.max(nextQ.length - 1, 0) < TARGET_UPCOMING_COUNT) {
      clearTimeout(refillTimerRef.current);
      refillTimerRef.current = setTimeout(() => {
        refillSlidingQueue({ forceReset: false, silent: true });
      }, 400);
    }
  };

  const handleMoveQueueToNext = (idx) => {
    const targetPos = indexRef.current + 1;
    if (idx <= targetPos || idx >= queueRef.current.length) return;
    const nextQ = [...queueRef.current];
    const [picked] = nextQ.splice(idx, 1);
    nextQ.splice(targetPos, 0, picked);
    queueRef.current = nextQ;
    setQueue(nextQ);
    showToast('바로 다음 곡으로 이동됨');
  };

  const handleSetSleepTimer = (mode, minutes) => {
    setSleepMode(mode);
    setSleepRemainSec(mode === 'timer' ? minutes * 60 : 0);
    if (mode === 'off') showToast('취침 타이머 해제');
    else if (mode === 'endOfTrack') showToast('현재 곡이 끝나면 정지됩니다');
    else showToast(`${minutes}분 뒤 재생이 종료됩니다`);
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
          actionsRef.current.onPlaybackStarted?.();
        }
        setIsAdPlaying(false);
        setIsPlaying(msg.playing);
        if (Date.now() >= seekLockUntilRef.current) {
          setPositionSec(msg.currentTime);
        }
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

  const handleToggleSave = useCallback(async (track) => {
    const existed = savedIdSet.has(track.videoID);
    const updated = await toggleSavedTrack(track);
    setSavedTracks(updated);
    showToast(existed ? '보관함에서 삭제됨' : '보관함에 저장됨');
  }, [savedIdSet, showToast]);

  const handleCreatePlaylist = async (name) => {
    const updated = await createPlaylist(name);
    setPlaylists(updated);
    showToast(`'${name.trim()}' 생성됨`);
  };

  const handleDeletePlaylist = (pl) => {
    const runDelete = async () => {
      const updated = await deletePlaylist(pl.id);
      setPlaylists(updated);
      if (selectedPlaylistId === pl.id) setSelectedPlaylistId(null);
      showToast('플레이리스트 삭제됨');
    };

    if (IS_WEB) {
      if (window.confirm(`'${pl.name}' 플레이리스트를 삭제할까요?`)) {
        runDelete();
      }
      return;
    }

    Alert.alert('플레이리스트 삭제', `'${pl.name}'을(를) 삭제하시겠습니까?`, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: runDelete },
    ]);
  };

  const handleToggleTrackInPlaylist = useCallback(async (playlistId, track) => {
    const updated = await toggleTrackInPlaylist(playlistId, track);
    setPlaylists(updated);
  }, []);

  const handleTrackAction = useCallback((track, playlistContextId) => {
    if (playlistContextId) {
      handleToggleTrackInPlaylist(playlistContextId, track);
      showToast('목록에서 제거됨');
    } else {
      setPickerTrack(track);
    }
  }, [handleToggleTrackInPlaylist, showToast]);

  const sleepTimerLabel =
    sleepMode === 'endOfTrack'
      ? '곡 종료 후'
      : sleepMode === 'timer' && sleepRemainSec > 0
      ? `${Math.ceil(sleepRemainSec / 60)}분`
      : null;

  const progressRatio = Math.min(Math.max(positionSec / Math.max(durationSec, 1), 0), 1);
  const activePlaylist = playlists.find((p) => p.id === selectedPlaylistId) || null;
  const currentVideoID = currentTrack?.videoID || null;

  const renderTrackList = (data, playlistContextId = null, isSearchList = false) => (
    <FlatList
      data={data}
      keyExtractor={(item) => item.videoID}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      initialNumToRender={10}
      windowSize={7}
      contentContainerStyle={{ paddingBottom: currentTrack ? 168 : 96 }}
      renderItem={({ item }) => (
        <TrackRow
          item={item}
          isCurrent={currentVideoID === item.videoID}
          isPlaying={isPlaying}
          isSaved={savedIdSet.has(item.videoID)}
          playlistContextId={playlistContextId}
          onPress={(t) =>
            isSearchList ? playTrackWithRadio(t) : playTrackFromList(t, data)
          }
          onLongPress={addPlayNext}
          onActionPress={handleTrackAction}
          onSavePress={handleToggleSave}
        />
      )}
    />
  );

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
          {/* 상단 헤더 */}
          <View style={styles.header}>
            {activeTab === 'playlists' && activePlaylist ? (
              <TouchableOpacity
                style={styles.backRow}
                onPress={() => setSelectedPlaylistId(null)}
              >
                <Ionicons name="chevron-back" size={24} color="#FF2D55" />
                <Text style={styles.headerTitle} numberOfLines={1}>
                  {activePlaylist.name}
                </Text>
              </TouchableOpacity>
            ) : (
              <Text style={styles.headerTitle}>
                {activeTab === 'search'
                  ? '검색'
                  : activeTab === 'library'
                  ? '보관함'
                  : '플레이리스트'}
              </Text>
            )}

            {activeTab === 'library' && savedTracks.length > 0 && (
              <Text style={styles.headerCount}>{savedTracks.length}곡</Text>
            )}
          </View>

          {/* 탭 1: 검색 & 최근 들은 곡 */}
          {activeTab === 'search' && (
            <View style={styles.content}>
              <View style={styles.searchBar}>
                <Ionicons name="search" size={18} color="#8E8E93" />
                <TextInput
                  style={styles.searchInput}
                  placeholder="곡, 아티스트 검색"
                  placeholderTextColor="#6E6E73"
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
                      setSearchResults([]);
                    }}
                    style={styles.clearSearchBtn}
                  >
                    <Ionicons name="close-circle" size={18} color="#6E6E73" />
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  onPress={() => handleSearch()}
                  style={styles.searchSubmitBtn}
                >
                  <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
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

              {isSearching ? (
                <ActivityIndicator size="large" color="#FF2D55" style={{ marginTop: 48 }} />
              ) : searchResults.length > 0 ? (
                renderTrackList(searchResults, null, true)
              ) : (
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ paddingBottom: currentTrack ? 170 : 100 }}
                >
                  {/* 최근 검색어 */}
                  {recentSearches.length > 0 && (
                    <View style={styles.recentSection}>
                      <View style={styles.recentHeader}>
                        <Text style={styles.sectionLabel}>최근 검색</Text>
                        <TouchableOpacity
                          onPress={async () => setRecentSearches(await clearRecentSearches())}
                        >
                          <Text style={styles.clearText}>지우기</Text>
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
                              <Ionicons name="close" size={13} color="#8E8E93" />
                            </TouchableOpacity>
                          </View>
                        ))}
                      </View>
                    </View>
                  )}

                  {/* 최근 들은 곡 (Spotify / YouTube Music Quick Picks) */}
                  {recentlyPlayed.length > 0 && (
                    <View style={styles.quickPickSection}>
                      <Text style={styles.sectionLabel}>다시 듣기</Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={{ gap: 12, paddingTop: 10 }}
                      >
                        {recentlyPlayed.slice(0, 12).map((item) => (
                          <TouchableOpacity
                            key={item.videoID}
                            style={styles.quickCard}
                            activeOpacity={0.8}
                            onPress={() => playTrackWithRadio(item)}
                            onLongPress={() => addPlayNext(item)}
                          >
                            <View style={styles.quickThumbFrame}>
                              <Image source={{ uri: item.thumbnailURL }} style={styles.quickThumbImg} />
                            </View>
                            <Text style={styles.quickTitle} numberOfLines={1}>
                              {item.title}
                            </Text>
                            <Text style={styles.quickArtist} numberOfLines={1}>
                              {item.artist}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </View>
                  )}

                  {recentSearches.length === 0 && recentlyPlayed.length === 0 && (
                    <View style={styles.emptyBox}>
                      <Ionicons name="musical-notes-outline" size={44} color="#3A3A3C" />
                      <Text style={styles.emptyText}>듣고 싶은 곡이나 아티스트를 검색해 보세요</Text>
                    </View>
                  )}
                </ScrollView>
              )}
            </View>
          )}

          {/* 탭 2: 보관함 */}
          {activeTab === 'library' && (
            <View style={styles.content}>
              {savedTracks.length > 0 && (
                <View style={styles.libraryActions}>
                  <TouchableOpacity
                    style={styles.playAllBtn}
                    onPress={() => playTrackFromList(savedTracks[0], savedTracks, false)}
                  >
                    <Ionicons name="play" size={17} color="#000" />
                    <Text style={styles.playAllDarkText}>재생</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.shuffleBtn}
                    onPress={() => playTrackFromList(savedTracks[0], savedTracks, true)}
                  >
                    <Ionicons name="shuffle" size={17} color="#FFF" />
                    <Text style={styles.shuffleText}>셔플</Text>
                  </TouchableOpacity>
                </View>
              )}

              {savedTracks.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Ionicons name="heart-outline" size={44} color="#3A3A3C" />
                  <Text style={styles.emptyText}>하트를 눌러 좋아하는 곡을 모아보세요</Text>
                </View>
              ) : (
                renderTrackList(savedTracks)
              )}
            </View>
          )}

          {/* 탭 3: 플레이리스트 */}
          {activeTab === 'playlists' && (
            <View style={styles.content}>
              {!activePlaylist ? (
                <>
                  <View style={styles.createPlaylistRow}>
                    <TextInput
                      style={styles.playlistInput}
                      placeholder="새 플레이리스트 만들기"
                      placeholderTextColor="#6E6E73"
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
                      <Ionicons name="albums-outline" size={44} color="#3A3A3C" />
                      <Text style={styles.emptyText}>나만의 플레이리스트를 만들어 보세요</Text>
                    </View>
                  ) : (
                    <FlatList
                      data={playlists}
                      keyExtractor={(item) => item.id}
                      showsVerticalScrollIndicator={false}
                      contentContainerStyle={{ paddingBottom: currentTrack ? 168 : 96 }}
                      renderItem={({ item }) => (
                        <TouchableOpacity
                          style={styles.playlistCard}
                          activeOpacity={0.75}
                          onPress={() => setSelectedPlaylistId(item.id)}
                        >
                          <View style={styles.playlistThumbFrame}>
                            {item.tracks?.[0]?.thumbnailURL ? (
                              <Image
                                source={{ uri: item.tracks[0].thumbnailURL }}
                                style={styles.playlistThumbImg}
                              />
                            ) : (
                              <Ionicons name="musical-notes" size={22} color="#6E6E73" />
                            )}
                          </View>
                          <View style={styles.playlistInfo}>
                            <Text style={styles.playlistName} numberOfLines={1}>
                              {item.name}
                            </Text>
                            <Text style={styles.playlistCount}>{item.tracks?.length || 0}곡</Text>
                          </View>
                          <TouchableOpacity
                            style={styles.iconBtn}
                            onPress={() => handleDeletePlaylist(item)}
                          >
                            <Ionicons name="trash-outline" size={19} color="#6E6E73" />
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
                        <Ionicons name="play" size={17} color="#000" />
                        <Text style={styles.playAllDarkText}>재생</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.shuffleBtn}
                        onPress={() =>
                          playTrackFromList(activePlaylist.tracks[0], activePlaylist.tracks, true)
                        }
                      >
                        <Ionicons name="shuffle" size={17} color="#FFF" />
                        <Text style={styles.shuffleText}>셔플</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {activePlaylist.tracks.length === 0 ? (
                    <View style={styles.emptyBox}>
                      <Text style={styles.emptyText}>곡 옆의 (+) 버튼으로 음악을 추가해 보세요</Text>
                    </View>
                  ) : (
                    renderTrackList(activePlaylist.tracks, activePlaylist.id)
                  )}
                </>
              )}
            </View>
          )}

          {/* 토스트 알림 */}
          {toastText ? (
            <View pointerEvents="none" style={[styles.toastWrap, !currentTrack && { bottom: 90 }]}>
              <View style={styles.toastPill}>
                <Text style={styles.toastText}>{toastText}</Text>
              </View>
            </View>
          ) : null}

          {/* 하단 플로팅 미니 플레이어 */}
          {currentTrack && (
            <TouchableOpacity
              style={styles.miniPlayer}
              activeOpacity={0.92}
              onPress={() => setIsFullPlayerOpen(true)}
            >
              <View style={styles.miniTop}>
                <View style={styles.miniThumbFrame}>
                  <Image source={{ uri: currentTrack.thumbnailURL }} style={styles.miniThumbImg} />
                </View>
                <View style={styles.miniInfo}>
                  <Text style={styles.miniTitle} numberOfLines={1}>
                    {currentTrack.title}
                  </Text>
                  <Text style={styles.miniArtist} numberOfLines={1}>
                    {isAdPlaying ? '광고 스킵 중...' : currentTrack.artist}
                  </Text>
                </View>
                {isLoadingAudio ? (
                  <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 14 }} />
                ) : (
                  <View style={styles.miniControls}>
                    <TouchableOpacity onPress={togglePlayPause} style={styles.miniBtn}>
                      <Ionicons name={isPlaying ? 'pause' : 'play'} size={23} color="#FFFFFF" />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={playNext} style={styles.miniBtn}>
                      <Ionicons name="play-forward" size={21} color="rgba(255,255,255,0.85)" />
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
                name={activeTab === 'search' ? 'search' : 'search-outline'}
                size={23}
                color={activeTab === 'search' ? '#FFFFFF' : '#6E6E73'}
              />
              <Text style={[styles.tabLabel, activeTab === 'search' && styles.tabLabelActive]}>
                검색
              </Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('library')}>
              <Ionicons
                name={activeTab === 'library' ? 'heart' : 'heart-outline'}
                size={23}
                color={activeTab === 'library' ? '#FFFFFF' : '#6E6E73'}
              />
              <Text style={[styles.tabLabel, activeTab === 'library' && styles.tabLabelActive]}>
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
                name={activeTab === 'playlists' ? 'albums' : 'albums-outline'}
                size={23}
                color={activeTab === 'playlists' ? '#FFFFFF' : '#6E6E73'}
              />
              <Text style={[styles.tabLabel, activeTab === 'playlists' && styles.tabLabelActive]}>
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
          isAutoplay={isAutoplay}
          queue={queue}
          currentIndex={currentIndex}
          isSaved={currentTrack ? savedIdSet.has(currentTrack.videoID) : false}
          sleepTimerLabel={sleepTimerLabel}
          isLoadingRelated={isLoadingRelated}
          onTogglePlayPause={togglePlayPause}
          onPlayNext={playNext}
          onPlayPrev={playPrev}
          onSeek={handleSeek}
          onCycleRepeat={handleCycleRepeat}
          onToggleShuffle={handleToggleShuffle}
          onToggleAutoplay={handleToggleAutoplay}
          onToggleSave={handleToggleSave}
          onOpenPlaylistPicker={(t) => setPickerTrack(t)}
          onSelectQueueIndex={handleSelectQueueIndex}
          onRemoveQueueIndex={handleRemoveQueueIndex}
          onMoveQueueToNext={handleMoveQueueToNext}
          onSetSleepTimer={handleSetSleepTimer}
          onReloadEngine={() => {
            if (currentTrack) {
              loadAndPlay(currentTrack, true);
              showToast('오디오를 다시 연결합니다');
            }
          }}
          onFillRelated={() => {
            autoplayRef.current = true;
            setIsAutoplay(true);
            refillSlidingQueue({ forceReset: true, silent: false });
          }}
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
    backgroundColor: '#050507',
    alignItems: 'center',
  },
  container: {
    flex: 1,
    width: '100%',
    maxWidth: IS_WEB ? 430 : undefined,
    backgroundColor: '#0A0A0C',
    borderLeftWidth: IS_WEB ? 1 : 0,
    borderRightWidth: IS_WEB ? 1 : 0,
    borderColor: '#1E1E22',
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
    backgroundColor: '#0A0A0C',
    zIndex: 1,
    paddingTop: Platform.OS === 'ios' ? 54 : IS_WEB ? 18 : (StatusBar.currentHeight || 24),
  },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginLeft: -6,
  },
  headerTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.6,
    flexShrink: 1,
  },
  headerCount: {
    color: '#6E6E73',
    fontSize: 13,
    fontWeight: '600',
  },
  content: { flex: 1, paddingHorizontal: 14 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    borderRadius: 12,
    paddingLeft: 12,
    paddingRight: 6,
    height: 44,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 15,
    marginLeft: 8,
    ...(IS_WEB ? { outlineStyle: 'none' } : {}),
  },
  clearSearchBtn: { padding: 6 },
  searchSubmitBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: '#FF2D55',
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestBox: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    marginBottom: 10,
    overflow: 'hidden',
  },
  suggestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#27272A',
  },
  suggestText: { color: '#E4E4E7', fontSize: 14, flex: 1 },
  recentSection: { marginTop: 6, marginBottom: 18, paddingHorizontal: 4 },
  recentHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  sectionLabel: { color: '#A1A1AA', fontSize: 14, fontWeight: '700' },
  clearText: { color: '#FF2D55', fontSize: 12, fontWeight: '600' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
  },
  chipText: { color: '#E4E4E7', fontSize: 13 },
  quickPickSection: { marginTop: 4, marginBottom: 16, paddingHorizontal: 4 },
  quickCard: { width: 124 },
  quickThumbFrame: {
    width: 124,
    height: 124,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#18181B',
  },
  quickThumbImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
    transform: [{ scale: 1.36 }],
  },
  quickTitle: {
    color: '#F4F4F5',
    fontSize: 13,
    fontWeight: '600',
    marginTop: 7,
  },
  quickArtist: {
    color: '#71717A',
    fontSize: 12,
    marginTop: 2,
  },
  libraryActions: { flexDirection: 'row', gap: 10, marginBottom: 12, paddingHorizontal: 2 },
  playAllBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    paddingVertical: 11,
    borderRadius: 24,
    gap: 6,
  },
  playAllDarkText: { color: '#000000', fontWeight: '700', fontSize: 15 },
  shuffleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1C1C20',
    paddingVertical: 11,
    borderRadius: 24,
    gap: 6,
  },
  shuffleText: { color: '#FFFFFF', fontWeight: '600', fontSize: 15 },
  createPlaylistRow: { flexDirection: 'row', gap: 8, marginBottom: 14, paddingHorizontal: 2 },
  playlistInput: {
    flex: 1,
    backgroundColor: '#18181B',
    color: '#FFF',
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 44,
    fontSize: 14,
    ...(IS_WEB ? { outlineStyle: 'none' } : {}),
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
    paddingHorizontal: 6,
    borderRadius: 12,
  },
  playlistThumbFrame: {
    width: 56,
    height: 56,
    borderRadius: 10,
    backgroundColor: '#18181B',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playlistThumbImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
    transform: [{ scale: 1.36 }],
  },
  playlistInfo: { flex: 1, marginLeft: 14 },
  playlistName: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  playlistCount: { color: '#8E8E93', fontSize: 13, marginTop: 3 },
  iconBtn: { padding: 8 },
  emptyBox: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 90 },
  emptyText: { color: '#6E6E73', marginTop: 12, fontSize: 14, textAlign: 'center' },
  toastWrap: {
    position: 'absolute',
    bottom: 156,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 20,
  },
  toastPill: {
    backgroundColor: 'rgba(38, 38, 42, 0.95)',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  toastText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  miniPlayer: {
    position: 'absolute',
    bottom: IS_WEB ? 72 : 84,
    left: 10,
    right: 10,
    backgroundColor: '#1C1C20',
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.1)',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  miniTop: { flexDirection: 'row', alignItems: 'center', padding: 8 },
  miniThumbFrame: {
    width: 44,
    height: 44,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#27272A',
  },
  miniThumbImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
    transform: [{ scale: 1.36 }],
  },
  miniInfo: { flex: 1, marginLeft: 10 },
  miniTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  miniArtist: { color: '#A1A1AA', fontSize: 12, marginTop: 2 },
  miniControls: { flexDirection: 'row', alignItems: 'center' },
  miniBtn: { padding: 8 },
  miniProgressBg: { height: 2, backgroundColor: 'rgba(255,255,255,0.12)' },
  miniProgressFill: { height: 2, backgroundColor: '#FFFFFF' },
  tabBar: {
    flexDirection: 'row',
    height: IS_WEB ? 64 : 78,
    paddingBottom: IS_WEB ? 6 : 20,
    backgroundColor: '#0E0E11',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  tabItem: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tabLabel: { fontSize: 11, color: '#6E6E73', marginTop: 3, fontWeight: '500' },
  tabLabelActive: { color: '#FFFFFF', fontWeight: '600' },
});