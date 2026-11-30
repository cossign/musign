// RN -> WebView 안전 인자 직렬화 (따옴표/줄바꿈 이스케이프)
export function toSafeJsLiteral(value) {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export const YOUTUBE_DOM_CONTROLLER = `
(function() {
  if (window.__myMusicInjected) return;
  window.__myMusicInjected = true;
  window.__userPaused = false;
  window.__lastStateKey = '';
  window.__endedNotifiedId = '';
  window.__qualityLockedId = '';
  window.__currentMeta = null;

  // 1. 유튜브의 화면 잠금(백그라운드 전환) 감지 원천 차단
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

  function getMoviePlayer() {
    return document.getElementById('movie_player') || document.querySelector('.html5-video-player');
  }

  function getActiveVideoId() {
    try {
      var mp = getMoviePlayer();
      if (mp && typeof mp.getVideoData === 'function') {
        var data = mp.getVideoData();
        if (data && data.video_id) return data.video_id;
      }
    } catch (e) {}
    try {
      return new URL(window.location.href).searchParams.get('v') || '';
    } catch (e) {
      return '';
    }
  }

  // 2. 잠금 화면 / 제어 센터 / 에어팟 리모컨(MediaSession) 연동
  function setupMediaSessionHandlers() {
    if (!('mediaSession' in navigator) || window.__mediaSessionBound) return;
    window.__mediaSessionBound = true;

    var bind = function(action, handler) {
      try { navigator.mediaSession.setActionHandler(action, handler); } catch (e) {}
    };

    bind('play', function() {
      window.__playerControl('play');
      post({ type: 'remoteAction', action: 'play' });
    });
    bind('pause', function() {
      window.__playerControl('pause');
      post({ type: 'remoteAction', action: 'pause' });
    });
    bind('nexttrack', function() {
      post({ type: 'remoteAction', action: 'next' });
    });
    bind('previoustrack', function() {
      post({ type: 'remoteAction', action: 'prev' });
    });
    bind('seekto', function(details) {
      if (details && typeof details.seekTime === 'number') {
        window.__playerControl('seek', details.seekTime);
        post({ type: 'remoteAction', action: 'seek', value: details.seekTime });
      }
    });
  }

  window.__updateMediaMeta = function(meta) {
    if (!meta) return;
    window.__currentMeta = meta;
    setupMediaSessionHandlers();
    if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: meta.title || 'Musign',
          artist: meta.artist || 'YouTube Audio',
          album: 'Musign',
          artwork: meta.thumbnailURL
            ? [{ src: meta.thumbnailURL, sizes: '480x360', type: 'image/jpeg' }]
            : []
        });
      } catch (e) {}
    }
  };

  function syncMediaPosition(video) {
    if (!('mediaSession' in navigator) || !video) return;
    try {
      navigator.mediaSession.playbackState = video.paused ? 'paused' : 'playing';
      if (typeof navigator.mediaSession.setPositionState === 'function' && video.duration > 1 && isFinite(video.duration)) {
        navigator.mediaSession.setPositionState({
          duration: video.duration,
          playbackRate: video.playbackRate || 1,
          position: Math.min(video.currentTime || 0, video.duration)
        });
      }
    } catch (e) {}
  }

  // 3. 저데이터 모드: 오디오 품질은 유지하면서 영상 화질만 최소(144p/240p)로 제한
  function enforceLowVideoQuality(vid) {
    if (!vid || window.__qualityLockedId === vid) return;
    try {
      var mp = getMoviePlayer();
      if (mp) {
        if (typeof mp.setPlaybackQualityRange === 'function') {
          mp.setPlaybackQualityRange('tiny', 'small');
        }
        if (typeof mp.setPlaybackQuality === 'function') {
          mp.setPlaybackQuality('small');
        }
        window.__qualityLockedId = vid;
      }
    } catch (e) {}
  }

  // 4. 백그라운드 안전 SPA 곡 전환 (페이지 전체 새로고침 없이 기존 <video> 재사용)
  window.__loadTrack = function(meta) {
    if (!meta || !meta.videoID) return;
    window.__userPaused = false;
    window.__endedNotifiedId = '';
    window.__qualityLockedId = '';
    window.__updateMediaMeta(meta);

    var mp = getMoviePlayer();
    if (mp && typeof mp.loadVideoById === 'function') {
      try {
        mp.loadVideoById(meta.videoID);
        if (typeof mp.playVideo === 'function') mp.playVideo();
        post({ type: 'spaLoadResult', ok: true, videoID: meta.videoID });
        return;
      } catch (e) {}
    }
    post({ type: 'spaLoadResult', ok: false, videoID: meta.videoID });
  };

  window.__playerControl = function(action, value) {
    var video = document.querySelector('video');
    if (!video) return;

    if (action === 'play') {
      window.__userPaused = false;
      video.muted = false;
      video.playbackRate = 1;
      video.play().catch(function(){});
    } else if (action === 'pause') {
      window.__userPaused = true;
      video.pause();
    } else if (action === 'seek') {
      if (typeof value === 'number' && isFinite(value)) {
        video.currentTime = value;
      }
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

    Promise.resolve().then(function() {
      if (!window.__userPaused && video.paused) {
        video.muted = false;
        video.play().catch(function(){});
      }
    });

    [15, 70, 180, 420].forEach(function(ms) {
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

  window.addEventListener('blur', function() {
    var video = document.querySelector('video');
    if (video) forceInstantResume(video);
  });

  setupMediaSessionHandlers();

  setInterval(function() {
    var video = document.querySelector('video');
    if (!video) return;

    attachVideoGuard(video);
    var activeId = getActiveVideoId();

    // 광고 감지: 음소거 + 배속 가속 + 스킵 버튼 자동 클릭
    var isAd = Boolean(document.querySelector('.ad-showing, .ad-interrupting'));
    if (isAd) {
      video.muted = true;
      try {
        if (video.playbackRate < 8) video.playbackRate = 16;
        if (isFinite(video.duration) && video.duration > 1 && video.currentTime < video.duration - 0.2) {
          video.currentTime = video.duration - 0.1;
        }
      } catch (e) {}
      var skipBtn = document.querySelector('.ytp-ad-skip-button, .ytp-skip-ad-button, .ytp-ad-skip-button-modern');
      if (skipBtn) skipBtn.click();
      post({ type: 'ad', isAd: true, videoID: activeId });
      return;
    } else {
      if (video.playbackRate !== 1) video.playbackRate = 1;
      if (video.muted && !window.__userPaused) video.muted = false;
    }

    if (video.readyState >= 2) {
      enforceLowVideoQuality(activeId);
    }

    if (video.paused && video.readyState >= 2 && !window.__userPaused) {
      video.play().catch(function(){});
    }

    var dur = (video.duration && isFinite(video.duration)) ? video.duration : 1;
    var cur = video.currentTime || 0;

    // 유튜브 자체 '다음 추천 영상' 자동재생 개입 전에 곡 종료 선제 인터셉트
    var nearEnd = dur > 8 && cur >= dur - 0.45;
    if ((video.ended || nearEnd) && activeId && window.__endedNotifiedId !== activeId) {
      window.__endedNotifiedId = activeId;
      video.pause();
      post({ type: 'ended', videoID: activeId });
      return;
    }

    var playing = !video.paused && !video.ended && video.readyState > 2;
    if (playing && window.__currentMeta) {
      window.__updateMediaMeta(window.__currentMeta);
    }
    syncMediaPosition(video);

    var roundedCur = Math.floor(cur * 10) / 10;
    var stateKey = activeId + '|' + playing + '|' + roundedCur + '|' + Math.floor(dur);

    if (stateKey !== window.__lastStateKey) {
      window.__lastStateKey = stateKey;
      post({
        type: 'status',
        videoID: activeId,
        playing: playing,
        currentTime: cur,
        duration: dur
      });
    }
  }, 200);
})();
true;
`;