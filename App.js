import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import AuthGate from './src/components/LoginGate';
import BackgroundEmbedPlayer, { sendBgEmbedCommand } from './src/components/BackgroundEmbedPlayer';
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
  PanResponder,
} from 'react-native';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Ionicons } from '@expo/vector-icons';
import {
  searchTracks,
  getSearchSuggestions,
  getRelatedTracks,
  extractCoreSongTitle,
  isSameCoreTitle,
} from './src/services/youtubeService';
import {
  getSavedTracks,
  toggleSavedTrack,
  getPlaylists,
  createPlaylist,
  renamePlaylist,
  updatePlaylistTracks,
  deletePlaylist,
  toggleTrackInPlaylist,
  getRecentSearches,
  addRecentSearch,
  removeRecentSearch,
  clearRecentSearches,
  getRecentlyPlayed,
  addRecentlyPlayed,
  clearRecentlyPlayed,
  getLastPlaybackState,
  saveLastPlaybackState,
  getAppSettings,
  saveAppSettings,
} from './src/services/storageService';
import { YOUTUBE_DOM_CONTROLLER, toSafeJsLiteral } from './src/engine/youtubeInjectedScript';
import {
  initWebYouTubeEngine,
  destroyWebYouTubeEngine,
  webLoadVideo,
  webPlay,
  webPause,
  webSeek,
  setWebEngineSuspended,
} from './src/engine/webAudioEngine';
import TrackRow from './src/components/TrackRow';
import MarqueeText from './src/components/MarqueeText';
import FullPlayerModal from './src/components/FullPlayerModal';
import PlaylistPickerModal from './src/components/PlaylistPickerModal';
import PlaylistSettingsModal from './src/components/PlaylistSettingsModal';

const IS_WEB = Platform.OS === 'web';
const ENGINE_MODE_KEY = 'musign_engine_mode';
const MAX_BG_QUEUE_IDS = 35;

function readSavedEngineMode() {
  if (!IS_WEB || typeof window === 'undefined') return 'webview';
  try {
    return window.localStorage.getItem(ENGINE_MODE_KEY) === 'background'
      ? 'background'
      : 'webview';
  } catch {
    return 'webview';
  }
}

function saveEngineMode(mode) {
  if (!IS_WEB || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ENGINE_MODE_KEY, mode);
  } catch {}
}

function buildUpcomingIds(firstVideoId, tracks = []) {
  const seen = new Set(firstVideoId ? [firstVideoId] : []);
  const ids = [];
  for (const t of tracks) {
    const vid = t?.videoID;
    if (!vid || seen.has(vid)) continue;
    seen.add(vid);
    ids.push(vid);
    if (ids.length >= MAX_BG_QUEUE_IDS) break;
  }
  return ids;
}
const WebView = IS_WEB ? null : require('react-native-webview').WebView;
const SILENCE_ASSET = require('./assets/silence.wav');
const TARGET_AUTO_COUNT = 20;

function formatSleepLabel(sleepMode, sleepRemainSec) {
  if (sleepMode === 'endOfTrack') return '곡 종료 후';
  if (sleepMode !== 'timer' || sleepRemainSec <= 0) return null;
  if (sleepRemainSec < 60) return `${sleepRemainSec}초`;
  const totalMin = Math.ceil(sleepRemainSec / 60);
  if (totalMin < 60) return `${totalMin}분`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
}

function MainApp() {
  const [activeTab, setActiveTab] = useState('search'); // 'search' | 'library' | 'playlists'
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [recentSearches, setRecentSearches] = useState([]);
  const [recentlyPlayed, setRecentlyPlayed] = useState([]);
  const [searchResults, setSearchResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

  const [savedTracks, setSavedTracks] = useState([]);
  const [playlists, setPlaylists] = useState([]);
  const [playlistSortMode, setPlaylistSortMode] = useState('newest'); // 'newest' | 'name' | 'count'
  const [isPlaylistSettingsOpen, setIsPlaylistSettingsOpen] = useState(false);
  const [autoLyricsSearch, setAutoLyricsSearch] = useState(false);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(null);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [pickerTrack, setPickerTrack] = useState(null);
  const [toastText, setToastText] = useState('');

  // 스포티파이식 3단 큐 상태
  const [currentTrack, setCurrentTrack] = useState(null);
  const [manualQueue, setManualQueue] = useState([]);
  const [autoQueue, setAutoQueue] = useState([]);
  const [engineMode, setEngineMode] = useState(() => readSavedEngineMode()); // 'webview' | 'background'
  const engineModeRef = useRef(engineMode);
  engineModeRef.current = engineMode;
  const [bgSession, setBgSession] = useState(null);
  const bgSessionRef = useRef(bgSession);
  bgSessionRef.current = bgSession;
  const [fullPlayerSubView, setFullPlayerSubView] = useState('player');
  const [bgQueueDirty, setBgQueueDirty] = useState(false);
  const bgSessionSeqRef = useRef(0);
  const bgQueueBaselineRef = useRef('');

  const currentQueueSig = useMemo(
    () =>
      [...manualQueue, ...autoQueue]
        .map((t) => t?.videoID)
        .filter(Boolean)
        .join(','),
    [manualQueue, autoQueue]
  );

  useEffect(() => {
    if (!IS_WEB) return;
    setWebEngineSuspended(engineMode === 'background');
  }, [engineMode]);

  useEffect(() => {
    if (engineMode !== 'background' || !bgSession) {
      setBgQueueDirty(false);
      return;
    }
    if (currentQueueSig !== bgQueueBaselineRef.current) {
      setBgQueueDirty(true);
    }
  }, [engineMode, bgSession, currentQueueSig]);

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

  const playHistoryRef = useRef([]);
  const relatedPoolRef = useRef([]);
  const seenRadioIdsRef = useRef(new Set());
  const seenRadioTitlesRef = useRef(new Set());
  const pendingRefillTrackIdRef = useRef(null);
  const isRefillingRef = useRef(false);

  const currentTrackRef = useRef(null);
  const manualQueueRef = useRef([]);
  const autoQueueRef = useRef([]);
  const repeatRef = useRef('all');
  const autoplayRef = useRef(true);
  const sleepModeRef = useRef('off');
  const positionRef = useRef(0);
  const durationRef = useRef(1);
  const userPausedRef = useRef(false);
  const endedLockRef = useRef(false);
  const skipNextSuggestRef = useRef(false);
  const autoLyricsSearchRef = useRef(false);

  const actionsRef = useRef({});

  useEffect(() => {
    currentTrackRef.current = currentTrack;
    manualQueueRef.current = manualQueue;
    autoQueueRef.current = autoQueue;
    repeatRef.current = repeatMode;
    autoplayRef.current = isAutoplay;
    sleepModeRef.current = sleepMode;
    positionRef.current = positionSec;
    durationRef.current = durationSec;
  }, [currentTrack, manualQueue, autoQueue, repeatMode, isAutoplay, sleepMode, positionSec, durationSec]);

  const showToast = useCallback((message) => {
    clearTimeout(toastTimerRef.current);
    setToastText(message);
    toastTimerRef.current = setTimeout(() => setToastText(''), 2200);
  }, []);

  const savedIdSet = useMemo(
    () => new Set(savedTracks.map((t) => t.videoID)),
    [savedTracks]
  );

  const sortedPlaylists = useMemo(() => {
    const copy = [...playlists];
    if (playlistSortMode === 'name') {
      copy.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
    } else if (playlistSortMode === 'count') {
      copy.sort((a, b) => (b.tracks?.length || 0) - (a.tracks?.length || 0));
    } else {
      copy.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }
    return copy;
  }, [playlists, playlistSortMode]);

  const markSeenRadioId = (videoID, title = '') => {
    if (videoID) {
      if (seenRadioIdsRef.current.size > 180) {
        const oldest = Array.from(seenRadioIdsRef.current).slice(0, 60);
        oldest.forEach((id) => seenRadioIdsRef.current.delete(id));
      }
      seenRadioIdsRef.current.add(videoID);
    }
    const core = extractCoreSongTitle(title);
    if (core && core.length >= 2) {
      if (seenRadioTitlesRef.current.size > 180) {
        const oldestTitles = Array.from(seenRadioTitlesRef.current).slice(0, 60);
        oldestTitles.forEach((t) => seenRadioTitlesRef.current.delete(t));
      }
      seenRadioTitlesRef.current.add(core);
    }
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

      const [saved, pls, recents, played, lastSession, settings] = await Promise.all([
        getSavedTracks(),
        getPlaylists(),
        getRecentSearches(),
        getRecentlyPlayed(),
        getLastPlaybackState(),
        getAppSettings(),
      ]);

      if (!mounted) return;
      setSavedTracks(saved);
      setPlaylists(pls);
      setRecentSearches(recents);
      setRecentlyPlayed(played);
      autoLyricsSearchRef.current = Boolean(settings?.autoLyricsSearch);
      setAutoLyricsSearch(Boolean(settings?.autoLyricsSearch));

      if (lastSession?.track) {
        setCurrentTrack(lastSession.track);
        setManualQueue(lastSession.manualQueue || []);
        setAutoQueue(lastSession.autoQueue || []);
        setIsAutoplay(lastSession.isAutoplay !== false);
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
        if (engineModeRef.current === 'background') return;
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
        if (engineModeRef.current === 'background') return;
        if (Date.now() < seekLockUntilRef.current) return;
        setPositionSec(cur);
        if (dur > 1) setDurationSec(dur);
      },
      onError: (code) => {
        if (engineModeRef.current === 'background') return;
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
      if (engineModeRef.current === 'background') {
        sendBgEmbedCommand('pauseVideo');
      } else {
        webPause();
      }
    } else {
      webViewRef.current?.injectJavaScript(`window.__playerControl && window.__playerControl('pause'); true;`);
      stopKeepAlive();
    }
    setIsPlaying(false);
  };

  const openBackgroundSession = useCallback((track, upcomingTracks) => {
    if (!track?.videoID) return;
    const list = Array.isArray(upcomingTracks)
      ? upcomingTracks
      : [...manualQueueRef.current, ...autoQueueRef.current];
    bgSessionSeqRef.current += 1;
    bgQueueBaselineRef.current = list
      .map((t) => t?.videoID)
      .filter(Boolean)
      .join(',');
    setBgQueueDirty(false);
    setBgSession({
      sessionId: bgSessionSeqRef.current,
      firstVideoId: track.videoID,
      upcomingIds: buildUpcomingIds(track.videoID, list),
    });
  }, []);

  const refreshBackgroundQueue = useCallback(() => {
    if (!currentTrackRef.current?.videoID) return;
    openBackgroundSession(currentTrackRef.current, [
      ...manualQueueRef.current,
      ...autoQueueRef.current,
    ]);
  }, [openBackgroundSession]);

  const syncBackgroundTrackId = useCallback(
    (videoId) => {
      if (!videoId || currentTrackRef.current?.videoID === videoId) return;

      const prevTrack = currentTrackRef.current;
      const manualList = manualQueueRef.current;
      const autoList = autoQueueRef.current;
      const mIdx = manualList.findIndex((t) => t?.videoID === videoId);
      const aIdx = mIdx < 0 ? autoList.findIndex((t) => t?.videoID === videoId) : -1;

      let matched = null;

      if (mIdx >= 0) {
        matched = manualList[mIdx];
        const passed = [
          ...(prevTrack ? [prevTrack] : []),
          ...manualList.slice(0, mIdx),
        ];
        if (passed.length > 0) {
          playHistoryRef.current = [...playHistoryRef.current, ...passed].slice(-30);
        }
        const nextManual = manualList.slice(mIdx + 1);
        manualQueueRef.current = nextManual;
        setManualQueue(nextManual);

        const baseArr = bgQueueBaselineRef.current
          ? bgQueueBaselineRef.current.split(',')
          : [];
        const bIdx = baseArr.indexOf(videoId);
        if (bIdx >= 0) {
          bgQueueBaselineRef.current = baseArr.slice(bIdx + 1).join(',');
        }
        const nextSig = [...nextManual, ...autoList]
          .map((t) => t?.videoID)
          .filter(Boolean)
          .join(',');
        if (nextSig === bgQueueBaselineRef.current) setBgQueueDirty(false);
      } else if (aIdx >= 0) {
        matched = autoList[aIdx];
        const passed = [
          ...(prevTrack ? [prevTrack] : []),
          ...manualList,
          ...autoList.slice(0, aIdx),
        ];
        if (passed.length > 0) {
          playHistoryRef.current = [...playHistoryRef.current, ...passed].slice(-30);
        }
        const nextAuto = autoList.slice(aIdx + 1);
        manualQueueRef.current = [];
        autoQueueRef.current = nextAuto;
        setManualQueue([]);
        setAutoQueue(nextAuto);

        const baseArr = bgQueueBaselineRef.current
          ? bgQueueBaselineRef.current.split(',')
          : [];
        const bIdx = baseArr.indexOf(videoId);
        if (bIdx >= 0) {
          bgQueueBaselineRef.current = baseArr.slice(bIdx + 1).join(',');
        }
        const nextSig = nextAuto
          .map((t) => t?.videoID)
          .filter(Boolean)
          .join(',');
        if (nextSig === bgQueueBaselineRef.current) setBgQueueDirty(false);
      } else {
        const pool = [...playHistoryRef.current, ...recentlyPlayed, ...savedTracks];
        matched = pool.find((t) => t?.videoID === videoId) || null;
      }

      if (matched) {
        currentTrackRef.current = matched;
        setCurrentTrack(matched);
        setPositionSec(0);
        addRecentlyPlayed(matched).then(setRecentlyPlayed);
        saveLastPlaybackState(
          matched,
          manualQueueRef.current,
          autoQueueRef.current,
          autoplayRef.current
        );
      }
    },
    [recentlyPlayed, savedTracks]
  );

  const syncBackgroundPlaybackState = useCallback(
    ({ playerState, currentTime, duration }) => {
      if (engineModeRef.current !== 'background') return;
      if (typeof playerState === 'number') {
        if (playerState === 1) {
          setIsPlaying(true);
          setIsLoadingAudio(false);
        } else if (playerState === 2 || playerState === 0 || playerState === -1) {
          setIsPlaying(false);
          setIsLoadingAudio(false);
          if (playerState === 0 && sleepModeRef.current === 'endOfTrack') {
            setSleepMode('off');
            userPausedRef.current = true;
            sendBgEmbedCommand('pauseVideo');
          }
        } else if (playerState === 3) {
          setIsLoadingAudio(true);
        }
      }
      if (
        typeof currentTime === 'number' &&
        isFinite(currentTime) &&
        currentTime >= 0 &&
        Date.now() >= seekLockUntilRef.current
      ) {
        setPositionSec(currentTime);
      }
      if (typeof duration === 'number' && isFinite(duration) && duration > 0) {
        setDurationSec(duration);
      }
    },
    []
  );

  const handleChangeEngineMode = (nextMode) => {
    if (nextMode !== 'webview' && nextMode !== 'background') return;
    if (nextMode === engineModeRef.current) return;

    saveEngineMode(nextMode);
    engineModeRef.current = nextMode;
    setEngineMode(nextMode);

    if (nextMode === 'background') {
      setWebEngineSuspended(true);
      pausePlayback();
      setWebViewUrl(null);
      setIsFullPlayerOpen(false);
      if (currentTrackRef.current?.videoID) {
        openBackgroundSession(currentTrackRef.current, [
          ...manualQueueRef.current,
          ...autoQueueRef.current,
        ]);
      }
      showToast('For background 엔진 켜짐');
    } else {
      setBgSession(null);
      setBgQueueDirty(false);
      setWebEngineSuspended(false);
      if (currentTrackRef.current?.videoID) {
        loadAndPlay(currentTrackRef.current);
      }
      showToast('Web View 엔진 켜짐');
    }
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

  const refillAutoQueue = useCallback(async ({ forceReset = false, silent = true } = {}) => {
    if (!autoplayRef.current && !forceReset) return;
    if (isRefillingRef.current) return;

    const current = currentTrackRef.current;
    if (!current?.videoID) return;

    const prevAuto = [...autoQueueRef.current];
    if (!forceReset && prevAuto.length >= TARGET_AUTO_COUNT) return;

    isRefillingRef.current = true;
    setIsLoadingRelated(true);
    if (forceReset && !silent) {
      showToast('새로운 추천곡을 찾는 중...');
    }

    try {
      // forceReset 시에도 기존 대기열을 먼저 지우지 않고, 새 추천곡이 확보된 뒤 한 번에 교체(Atomic Swap)
      const baseAuto = forceReset ? [] : [...autoQueueRef.current];
      const needed = TARGET_AUTO_COUNT - baseAuto.length;
      if (needed <= 0) return;

      const prevAutoIds = prevAuto.map((t) => t?.videoID).filter(Boolean);
      const prevAutoTitles = prevAuto
        .map((t) => extractCoreSongTitle(t?.title))
        .filter(Boolean);

      const hardExcludeIds = new Set([
        current.videoID,
        ...manualQueueRef.current.map((t) => t.videoID),
        ...(forceReset ? prevAutoIds : baseAuto.map((t) => t.videoID)),
      ]);

      const excludeIds = new Set([...seenRadioIdsRef.current, ...hardExcludeIds]);

      const excludeTitles = new Set([
        ...seenRadioTitlesRef.current,
        extractCoreSongTitle(current.title),
        ...manualQueueRef.current.map((t) => extractCoreSongTitle(t.title)),
        ...(forceReset ? prevAutoTitles : baseAuto.map((t) => extractCoreSongTitle(t.title))),
      ]);
      excludeTitles.delete('');

      const hasDupTitle = (title) => {
        const core = extractCoreSongTitle(title);
        if (!core) return false;
        for (const ex of excludeTitles) {
          if (isSameCoreTitle(core, ex)) return true;
        }
        return false;
      };

      const additions = [];

      if (forceReset) {
        relatedPoolRef.current = [];
      } else if (relatedPoolRef.current.length > 0) {
        const restPool = [];
        for (const cand of relatedPoolRef.current) {
          const dup = excludeIds.has(cand.videoID) || hasDupTitle(cand.title);
          if (!dup && additions.length < needed) {
            additions.push(cand);
            excludeIds.add(cand.videoID);
            const core = extractCoreSongTitle(cand.title);
            if (core) excludeTitles.add(core);
          } else if (!dup) {
            restPool.push(cand);
          }
        }
        relatedPoolRef.current = restPool;
      }

      if (additions.length < needed) {
        const fetched = await getRelatedTracks(current, 28, excludeIds, {
          preferFresh: forceReset,
          excludeTitles,
          hardExcludeIds,
        });

        // 조회하는 사이 사용자가 다른 곡으로 이동했다면 반영 중단
        if (currentTrackRef.current?.videoID !== current.videoID) return;

        const overflow = [];
        const addedIds = new Set(additions.map((t) => t.videoID));
        const addedCores = additions.map((t) => extractCoreSongTitle(t.title)).filter(Boolean);

        for (const t of fetched) {
          if (!t?.videoID || addedIds.has(t.videoID)) continue;
          const c = extractCoreSongTitle(t.title);
          if (c && addedCores.some((ex) => isSameCoreTitle(c, ex))) continue;

          addedIds.add(t.videoID);
          if (c) addedCores.push(c);

          if (additions.length < needed) {
            additions.push(t);
          } else {
            overflow.push(t);
          }
        }

        if (overflow.length > 0) {
          relatedPoolRef.current = [...relatedPoolRef.current, ...overflow].slice(0, 35);
        }
      }

      if (additions.length > 0) {
        if (forceReset) {
          prevAuto.forEach((t) => markSeenRadioId(t?.videoID, t?.title));
        }

        const latestBase = forceReset ? [] : [...autoQueueRef.current];
        const latestIds = new Set(latestBase.map((t) => t.videoID));
        const latestCores = latestBase
          .map((t) => extractCoreSongTitle(t.title))
          .filter(Boolean);

        const dedupedAdditions = additions.filter((t) => {
          if (latestIds.has(t.videoID)) return false;
          const c = extractCoreSongTitle(t.title);
          if (c && latestCores.some((ex) => isSameCoreTitle(c, ex))) return false;
          latestIds.add(t.videoID);
          if (c) latestCores.push(c);
          return true;
        });

        const nextAuto = [...latestBase, ...dedupedAdditions].slice(0, TARGET_AUTO_COUNT);
        autoQueueRef.current = nextAuto;
        setAutoQueue(nextAuto);
        saveLastPlaybackState(
          currentTrackRef.current,
          manualQueueRef.current,
          nextAuto,
          autoplayRef.current
        );

        if (!silent) {
          showToast(`새로운 추천곡 ${nextAuto.length}곡으로 변경됨`);
        }
      } else if (!silent) {
        showToast('새로운 추천곡을 불러오지 못했습니다 (기존 목록 유지)');
      }
    } catch (err) {
      console.warn('[RadioRefill]', err);
      if (!silent) showToast('추천곡을 불러오지 못했습니다');
    } finally {
      isRefillingRef.current = false;
      setIsLoadingRelated(false);
    }
  }, [showToast]);
  
  const onPlaybackStarted = () => {
    const activeId = currentTrackRef.current?.videoID;
    if (!activeId || pendingRefillTrackIdRef.current !== activeId) return;

    pendingRefillTrackIdRef.current = null;
    clearTimeout(refillFallbackTimerRef.current);
    clearTimeout(refillTimerRef.current);

    refillTimerRef.current = setTimeout(() => {
      refillAutoQueue({ forceReset: false, silent: true });
    }, 450);
  };

  const scheduleRefillAfterPlayback = (trackId) => {
    cancelScheduledRefill();
    if (!autoplayRef.current) return;
    if (autoQueueRef.current.length >= TARGET_AUTO_COUNT) return;

    pendingRefillTrackIdRef.current = trackId;
    refillFallbackTimerRef.current = setTimeout(() => {
      if (pendingRefillTrackIdRef.current === trackId) {
        pendingRefillTrackIdRef.current = null;
        refillAutoQueue({ forceReset: false, silent: true });
      }
    }, 3500);
  };

  const startLoadWatchdog = (track) => {
    clearTimeout(loadWatchdogRef.current);
    loadWatchdogRef.current = setTimeout(() => {
      if (currentTrackRef.current?.videoID !== track.videoID) return;
      if (!watchdogRetriedRef.current) {
        watchdogRetriedRef.current = true;
        webViewLoadedRef.current = false;
        setWebViewUrl(`[https://m.youtube.com/watch?v=$](https://m.youtube.com/watch?v=$){track.videoID}&retry=${Date.now()}`);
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

    markSeenRadioId(track.videoID, track.title);
    setCurrentTrack(track);
    currentTrackRef.current = track;

    addRecentlyPlayed(track).then(setRecentlyPlayed);
    saveLastPlaybackState(
      track,
      manualQueueRef.current,
      autoQueueRef.current,
      autoplayRef.current
    );

    scheduleRefillAfterPlayback(track.videoID);

    if (IS_WEB && engineModeRef.current === 'background') {
      setWebEngineSuspended(true);
      setIsLoadingAudio(false);
      setIsAdPlaying(false);
      setIsPlaying(false);
      setPositionSec(0);
      setDurationSec(1);
      openBackgroundSession(track, [
        ...manualQueueRef.current,
        ...autoQueueRef.current,
      ]);
      return;
    }

    if (IS_WEB) {
      setWebEngineSuspended(false);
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
          setWebViewUrl(`[https://m.youtube.com/watch?v=$](https://m.youtube.com/watch?v=$){track.videoID}`);
        }
      }, 2800);
      return;
    }

    webViewLoadedRef.current = false;
    setWebViewUrl(`[https://m.youtube.com/watch?v=$](https://m.youtube.com/watch?v=$){track.videoID}`);
  };

  const advanceToNextTrack = () => {
    if (currentTrackRef.current) {
      playHistoryRef.current = [...playHistoryRef.current, currentTrackRef.current].slice(-30);
    }

    if (manualQueueRef.current.length > 0) {
      const [nextManual, ...restManual] = manualQueueRef.current;
      manualQueueRef.current = restManual;
      setManualQueue(restManual);
      loadAndPlay(nextManual);
      return true;
    }

    if (autoQueueRef.current.length > 0) {
      const [nextAuto, ...restAuto] = autoQueueRef.current;
      const updatedAuto =
        !autoplayRef.current && repeatRef.current === 'all' && currentTrackRef.current
          ? [...restAuto, currentTrackRef.current]
          : restAuto;

      autoQueueRef.current = updatedAuto;
      setAutoQueue(updatedAuto);
      loadAndPlay(nextAuto);
      return true;
    }

    return false;
  };

  const jumpInAutoQueue = (idx) => {
    const q = autoQueueRef.current;
    if (idx < 0 || idx >= q.length) return;

    if (currentTrackRef.current) {
      playHistoryRef.current = [...playHistoryRef.current, currentTrackRef.current].slice(-30);
    }
    for (let i = 0; i < idx; i += 1) {
      markSeenRadioId(q[i]?.videoID, q[i]?.title);
    }

    const picked = q[idx];
    const skipped = q.slice(0, idx);
    const rest = q.slice(idx + 1);
    const updatedAuto =
      !autoplayRef.current && repeatRef.current === 'all'
        ? [...rest, ...(currentTrackRef.current ? [currentTrackRef.current] : []), ...skipped]
        : rest;

    autoQueueRef.current = updatedAuto;
    setAutoQueue(updatedAuto);
    loadAndPlay(picked);
  };

  const jumpInManualQueue = (idx) => {
    const q = manualQueueRef.current;
    if (idx < 0 || idx >= q.length) return;

    if (currentTrackRef.current) {
      playHistoryRef.current = [...playHistoryRef.current, currentTrackRef.current].slice(-30);
    }
    const picked = q[idx];
    const rest = q.slice(idx + 1);
    manualQueueRef.current = rest;
    setManualQueue(rest);
    loadAndPlay(picked);
  };

  const handleSearch = async (overrideTerm) => {
    const target = (typeof overrideTerm === 'string' ? overrideTerm : query).trim();
    if (!target) return;
    Keyboard.dismiss();
    skipNextSuggestRef.current = true;
    setQuery(target);
    setSuggestions([]);
    setIsSearching(true);
    const searchQuery =
      autoLyricsSearchRef.current && !/\blyrics\b/i.test(target)
        ? `${target} lyrics`
        : target;
    try {
      const [results, recents] = await Promise.all([
        searchTracks(searchQuery),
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

  const playTrackFromList = useCallback((track, list, shuffleStart = false) => {
    let targetList = [...list];
    let targetIdx = targetList.findIndex((t) => t.videoID === track.videoID);
    if (targetIdx < 0) targetIdx = 0;

    let upcoming;
    if (shuffleStart && targetList.length > 1) {
      upcoming = targetList.filter((_, i) => i !== targetIdx).sort(() => Math.random() - 0.5);
      setIsShuffle(true);
    } else {
      upcoming = [...targetList.slice(targetIdx + 1), ...targetList.slice(0, targetIdx)];
    }

    autoplayRef.current = false;
    setIsAutoplay(false);
    autoQueueRef.current = upcoming;
    setAutoQueue(upcoming);
    loadAndPlay(targetList[targetIdx]);
  }, []);

  const playTrackWithRadio = useCallback((track) => {
    if (currentTrackRef.current && currentTrackRef.current.videoID !== track.videoID) {
      playHistoryRef.current = [...playHistoryRef.current, currentTrackRef.current].slice(-30);
    }
    // 새 곡으로 라디오를 시작할 때 이전 곡에서 스킵했던 제외 기록은 초기화하고 최근 들은 곡만 유지
    seenRadioIdsRef.current = new Set(playHistoryRef.current.slice(-15).map((t) => t.videoID));
    seenRadioTitlesRef.current = new Set(
      playHistoryRef.current.slice(-15).map((t) => extractCoreSongTitle(t.title)).filter(Boolean)
    );
    relatedPoolRef.current = [];
    autoplayRef.current = true;
    setIsAutoplay(true);
    setIsShuffle(false);

    autoQueueRef.current = [];
    setAutoQueue([]);
    loadAndPlay(track);
  }, []);

  const addToManualQueue = useCallback((track) => {
    if (!currentTrackRef.current) {
      playTrackWithRadio(track);
      return;
    }
    const nextManual = [...manualQueueRef.current, track];
    manualQueueRef.current = nextManual;
    setManualQueue(nextManual);
    saveLastPlaybackState(
      currentTrackRef.current,
      nextManual,
      autoQueueRef.current,
      autoplayRef.current
    );
    showToast(
      nextManual.length === 1
        ? '다음 재생 목록에 추가됨 (바로 다음 곡)'
        : `다음 재생 목록에 추가됨 (${nextManual.length}번째)`
    );
  }, [playTrackWithRadio, showToast]);

  const handleTrackEnd = () => {
    if (sleepModeRef.current === 'endOfTrack') {
      setSleepMode('off');
      pausePlayback();
      return;
    }

    if (repeatRef.current === 'one') {
      endedLockRef.current = false;
      if (IS_WEB) {
        if (engineModeRef.current === 'background') {
          sendBgEmbedCommand('seekTo', [0, true]);
          sendBgEmbedCommand('playVideo');
          setPositionSec(0);
          setIsPlaying(true);
          return;
        }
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

    const moved = advanceToNextTrack();
    if (!moved) {
      if (autoplayRef.current) {
        refillAutoQueue({ forceReset: false, silent: true }).then(() => {
          if (!advanceToNextTrack()) pausePlayback();
        });
      } else {
        pausePlayback();
      }
    }
  };

  const togglePlayPause = () => {
    if (IS_WEB) {
      if (!currentTrackRef.current) return;
      if (engineModeRef.current === 'background') {
        if (!bgSessionRef.current?.firstVideoId) {
          openBackgroundSession(currentTrackRef.current, [
            ...manualQueueRef.current,
            ...autoQueueRef.current,
          ]);
          return;
        }
        if (isPlaying) {
          pausePlayback();
        } else {
          userPausedRef.current = false;
          sendBgEmbedCommand('playVideo');
          setIsPlaying(true);
        }
        return;
      }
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
    if (!currentTrackRef.current) return;
    const moved = advanceToNextTrack();
    if (!moved && autoplayRef.current) {
      showToast('추천곡을 불러오는 중입니다');
      refillAutoQueue({ forceReset: false, silent: true });
    }
  };

  const playPrev = () => {
    if (!currentTrackRef.current) return;
    if (positionRef.current > 3) {
      handleSeek(0);
      return;
    }

    const history = playHistoryRef.current;
    if (history.length > 0) {
      const prevTrack = history[history.length - 1];
      playHistoryRef.current = history.slice(0, -1);

      if (manualQueueRef.current.length > 0) {
        const nextManual = [currentTrackRef.current, ...manualQueueRef.current];
        manualQueueRef.current = nextManual;
        setManualQueue(nextManual);
      } else {
        const nextAuto = [currentTrackRef.current, ...autoQueueRef.current].slice(
          0,
          TARGET_AUTO_COUNT
        );
        autoQueueRef.current = nextAuto;
        setAutoQueue(nextAuto);
      }

      loadAndPlay(prevTrack);
    } else {
      handleSeek(0);
    }
  };

  const handleSeek = (targetSec) => {
    if (typeof targetSec !== 'number' || !isFinite(targetSec)) return;
    const clamped = Math.min(Math.max(targetSec, 0), Math.max(durationRef.current, 1));
    seekLockUntilRef.current = Date.now() + 900;
    setPositionSec(clamped);

    if (IS_WEB) {
      if (engineModeRef.current === 'background') {
        sendBgEmbedCommand('seekTo', [clamped, true]);
      } else {
        webSeek(clamped);
      }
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
      if (next && autoQueueRef.current.length > 1) {
        const shuffled = [...autoQueueRef.current].sort(() => Math.random() - 0.5);
        autoQueueRef.current = shuffled;
        setAutoQueue(shuffled);
      }
      return next;
    });
  };

  const handleToggleAutoplay = () => {
    const next = !autoplayRef.current;
    autoplayRef.current = next;
    setIsAutoplay(next);

    if (next && currentTrackRef.current) {
      showToast('자동 추천 대기열(20곡) 켜짐');
      if (autoQueueRef.current.length < TARGET_AUTO_COUNT) {
        refillAutoQueue({ forceReset: false, silent: true });
      }
    } else {
      cancelScheduledRefill();
      showToast('자동 추천 꺼짐');
    }
  };

  const handleRemoveAutoIndex = (idx) => {
    const removed = autoQueueRef.current[idx];
    if (removed) markSeenRadioId(removed.videoID, removed.title);

    const nextAuto = autoQueueRef.current.filter((_, i) => i !== idx);
    autoQueueRef.current = nextAuto;
    setAutoQueue(nextAuto);

    if (autoplayRef.current && nextAuto.length < TARGET_AUTO_COUNT) {
      clearTimeout(refillTimerRef.current);
      refillTimerRef.current = setTimeout(() => {
        refillAutoQueue({ forceReset: false, silent: true });
      }, 350);
    }
  };

  const handlePromoteAutoToManual = (idx) => {
    const picked = autoQueueRef.current[idx];
    if (!picked) return;

    const nextAuto = autoQueueRef.current.filter((_, i) => i !== idx);
    autoQueueRef.current = nextAuto;
    setAutoQueue(nextAuto);

    const nextManual = [...manualQueueRef.current, picked];
    manualQueueRef.current = nextManual;
    setManualQueue(nextManual);
    showToast('다음 재생 목록으로 이동됨');

    if (autoplayRef.current && nextAuto.length < TARGET_AUTO_COUNT) {
      clearTimeout(refillTimerRef.current);
      refillTimerRef.current = setTimeout(() => {
        refillAutoQueue({ forceReset: false, silent: true });
      }, 350);
    }
  };

  const handleSetSleepTimer = (mode, minutes) => {
    setSleepMode(mode);
    const totalSec = mode === 'timer' ? Math.max(1, Math.round(minutes)) * 60 : 0;
    setSleepRemainSec(totalSec);
    if (mode === 'off') showToast('취침 타이머 해제');
    else if (mode === 'endOfTrack') showToast('현재 곡이 끝나면 정지됩니다');
    else showToast(`${formatSleepLabel('timer', totalSec)} 뒤 재생이 종료됩니다`);
  };

  const handleAdjustSleepTimer = (deltaMinutes) => {
    setSleepRemainSec((prev) => {
      const next = prev + deltaMinutes * 60;
      if (next <= 0) {
        setSleepMode('off');
        showToast('취침 타이머 해제');
        return 0;
      }
      return Math.min(next, 24 * 3600);
    });
  };

  const handleWebViewMessage = (event) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);

      if (msg.type === 'spaLoadResult') {
        if (!msg.ok && currentTrackRef.current?.videoID === msg.videoID) {
          clearTimeout(spaFallbackTimerRef.current);
          webViewLoadedRef.current = false;
          setWebViewUrl(`[https://m.youtube.com/watch?v=$](https://m.youtube.com/watch?v=$){msg.videoID}`);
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
    if (!url.includes('[youtube.com/watch](https://youtube.com/watch)')) return true;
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

  const handleRenamePlaylist = async (playlistId, newName) => {
    const updated = await renamePlaylist(playlistId, newName);
    setPlaylists(updated);
    showToast('플레이리스트 이름이 변경되었습니다');
  };

  const handleShuffleSavePlaylist = async (pl) => {
    if (!pl?.tracks || pl.tracks.length < 2) return;
    const shuffled = [...pl.tracks].sort(() => Math.random() - 0.5);
    const updated = await updatePlaylistTracks(pl.id, shuffled);
    setPlaylists(updated);
    showToast('곡 순서를 섞어 저장했습니다');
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

  const sleepTimerLabel = formatSleepLabel(sleepMode, sleepRemainSec);
  const progressRatio = Math.min(Math.max(positionSec / Math.max(durationSec, 1), 0), 1);
  const activePlaylist = playlists.find((p) => p.id === selectedPlaylistId) || null;
  const backSwipeStateRef = useRef({ canGoBack: false, onBack: null });
  backSwipeStateRef.current = {
    canGoBack: activeTab === "playlists" && Boolean(selectedPlaylistId),
    onBack: () => setSelectedPlaylistId(null),
  };
  const backSwipeResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gs) =>
        backSwipeStateRef.current.canGoBack &&
        gs.x0 <= 90 &&
        gs.dx > 22 &&
        gs.dx > Math.abs(gs.dy) * 1.8,
      onPanResponderRelease: (_, gs) => {
        if (
          backSwipeStateRef.current.canGoBack &&
          gs.dx >= 120 &&
          gs.dx > Math.abs(gs.dy) * 1.5
        ) {
          backSwipeStateRef.current.onBack?.();
        }
      },
    })
  ).current;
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
          onLongPress={addToManualQueue}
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

        <View
          style={[
            styles.mainLayer,
            IS_WEB && activeTab === "playlists" && activePlaylist
              ? { touchAction: "pan-y" }
              : null,
          ]}
          {...backSwipeResponder.panHandlers}
        >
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

            {/* 플레이리스트 상단 설정 버튼 */}
            {activeTab === 'playlists' && (
              <TouchableOpacity
                style={styles.headerIconBtn}
                onPress={() => setIsPlaylistSettingsOpen(true)}
              >
                <Ionicons name="settings-outline" size={23} color="#E4E4E7" />
              </TouchableOpacity>
            )}
          </View>

          {IS_WEB && engineMode === 'background' && (
            <BackgroundEmbedPlayer
              session={bgSession}
              queueDirty={bgQueueDirty}
              hasTrack={Boolean(currentTrack)}
              activeSlotId={
                isPlaylistSettingsOpen || Boolean(pickerTrack)
                  ? null
                  : isFullPlayerOpen
                  ? fullPlayerSubView === 'player'
                    ? 'musign-bg-slot-modal-player'
                    : fullPlayerSubView === 'queue'
                    ? 'musign-bg-slot-modal-queue'
                    : null
                  : 'musign-bg-slot-main'
              }
              elevated={isFullPlayerOpen && !isPlaylistSettingsOpen && !pickerTrack}
              borderRadius={isFullPlayerOpen && fullPlayerSubView === 'player' ? 14 : 12}
              onSyncTrackId={syncBackgroundTrackId}
              onSyncPlaybackState={syncBackgroundPlaybackState}
              onRefreshQueue={refreshBackgroundQueue}
              onOpenFullPlayer={() => setIsFullPlayerOpen(true)}
            />
          )}

          {/* 탭 1: 검색 & 최근 들은 곡 */}
          {activeTab === 'search' && (
            <View style={styles.content}>
              <View style={styles.searchBar}>
                <Ionicons name="search" size={18} color="#8E8E93" />
                <TextInput
                  style={styles.searchInput}
                  placeholder="곡, 아티스트 검색 (길게 눌러 다음 재생)"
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
                            onLongPress={() => addToManualQueue(item)}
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

                  {sortedPlaylists.length === 0 ? (
                    <View style={styles.emptyBox}>
                      <Ionicons name="albums-outline" size={44} color="#3A3A3C" />
                      <Text style={styles.emptyText}>나만의 플레이리스트를 만들어 보세요</Text>
                    </View>
                  ) : (
                    <FlatList
                      data={sortedPlaylists}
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
          {currentTrack && !(IS_WEB && engineMode === 'background') && (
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
                  <MarqueeText
                    text={currentTrack.title}
                    style={styles.miniTitle}
                    speed={28}
                  />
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
          onClose={() => {
            setIsFullPlayerOpen(false);
            setFullPlayerSubView('player');
          }}
          currentTrack={currentTrack}
          isPlaying={isPlaying}
          isLoadingAudio={isLoadingAudio}
          isAdPlaying={isAdPlaying}
          positionSec={positionSec}
          durationSec={durationSec}
          repeatMode={repeatMode}
          isShuffle={isShuffle}
          isAutoplay={isAutoplay}
          manualQueue={manualQueue}
          autoQueue={autoQueue}
          isSaved={currentTrack ? savedIdSet.has(currentTrack.videoID) : false}
          sleepMode={sleepMode}
          sleepRemainSec={sleepRemainSec}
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
          onSelectManualIndex={jumpInManualQueue}
          onRemoveManualIndex={(idx) => {
            const nextManual = manualQueueRef.current.filter((_, i) => i !== idx);
            manualQueueRef.current = nextManual;
            setManualQueue(nextManual);
          }}
          onMoveManualUp={(idx) => {
            if (idx <= 0) return;
            const nextManual = [...manualQueueRef.current];
            const [picked] = nextManual.splice(idx, 1);
            nextManual.unshift(picked);
            manualQueueRef.current = nextManual;
            setManualQueue(nextManual);
            showToast('다음 재생 목록 맨 위로 이동됨');
          }}
          onClearManualQueue={() => {
            manualQueueRef.current = [];
            setManualQueue([]);
            showToast('다음 재생 목록을 비웠습니다');
          }}
          onSelectAutoIndex={jumpInAutoQueue}
          onRemoveAutoIndex={handleRemoveAutoIndex}
          onPromoteAutoToManual={handlePromoteAutoToManual}
          onSetSleepTimer={handleSetSleepTimer}
          onAdjustSleepTimer={handleAdjustSleepTimer}
          onReloadEngine={() => {
            if (currentTrack) {
              loadAndPlay(currentTrack, true);
              showToast(
                engineModeRef.current === 'background'
                  ? '영상과 대기열을 다시 연결합니다'
                  : '오디오를 다시 연결합니다'
              );
            }
          }}
          isBgMode={IS_WEB && engineMode === 'background' && Boolean(bgSession?.firstVideoId)}
          bgQueueDirty={bgQueueDirty}
          onRefreshBgQueue={refreshBackgroundQueue}
          onSubViewChange={setFullPlayerSubView}
          onFillRelated={() => {
            autoplayRef.current = true;
            setIsAutoplay(true);
            refillAutoQueue({ forceReset: true, silent: false });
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

        <PlaylistSettingsModal
          visible={isPlaylistSettingsOpen}
          activePlaylist={activePlaylist}
          sortMode={playlistSortMode}
          autoLyricsSearch={autoLyricsSearch}
          engineMode={engineMode}
          onChangeEngineMode={handleChangeEngineMode}
          onToggleAutoLyricsSearch={async () => {
            const next = !autoLyricsSearchRef.current;
            autoLyricsSearchRef.current = next;
            setAutoLyricsSearch(next);
            await saveAppSettings({ autoLyricsSearch: next });
            showToast(next ? 'lyrics 자동완성 켜짐' : 'lyrics 자동완성 꺼짐');
          }}
          onChangeSortMode={(mode) => {
            setPlaylistSortMode(mode);
            showToast('정렬 기준이 변경되었습니다');
          }}
          onRenamePlaylist={handleRenamePlaylist}
          onShuffleSavePlaylist={handleShuffleSavePlaylist}
          onDeletePlaylist={handleDeletePlaylist}
          onClearRecentSearches={async () => {
            setRecentSearches(await clearRecentSearches());
            showToast('최근 검색어를 비웠습니다');
          }}
          onClearRecentlyPlayed={async () => {
            setRecentlyPlayed(await clearRecentlyPlayed());
            showToast('다시 듣기 기록을 비웠습니다');
          }}
          onClose={() => setIsPlaylistSettingsOpen(false)}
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
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginLeft: -6,
    marginRight: 8,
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
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#18181B',
    alignItems: 'center',
    justifyContent: 'center',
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
  miniInfo: { flex: 1, marginLeft: 10, overflow: 'hidden' },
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

export default function App() {
  return (
    <AuthGate>
      <MainApp />
    </AuthGate>
  );
}