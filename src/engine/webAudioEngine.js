let ytPlayer = null;
let isPlayerReady = false;
let pendingVideoId = null;
let progressTimer = null;
let activeCallbacks = {};
let ignoreProgressUntil = 0;
let isEngineSuspended =
  typeof window !== 'undefined' &&
  (() => {
    try {
      return window.localStorage.getItem('musign_engine_mode') === 'background';
    } catch {
      return false;
    }
  })();

export function setWebEngineSuspended(suspended) {
  isEngineSuspended = Boolean(suspended);
  if (isEngineSuspended) {
    destroyWebYouTubeEngine();
  } else if (
    typeof window !== 'undefined' &&
    !ytPlayer &&
    activeCallbacks &&
    Object.keys(activeCallbacks).length > 0
  ) {
    initWebYouTubeEngine(activeCallbacks);
  }
}

export function initWebYouTubeEngine(callbacks = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  activeCallbacks = callbacks;
  if (isEngineSuspended) return;

  if (!document.getElementById('musign-web-yt-host')) {
    const host = document.createElement('div');
    host.id = 'musign-web-yt-host';
    Object.assign(host.style, {
      position: 'fixed',
      bottom: '0px',
      right: '0px',
      width: '240px',
      height: '135px',
      opacity: '0.01',
      pointerEvents: 'none',
      zIndex: '-1',
      overflow: 'hidden',
    });

    const target = document.createElement('div');
    target.id = 'musign-web-yt-player';
    host.appendChild(target);
    document.body.appendChild(host);
  }

  const mountPlayer = () => {
    if (isEngineSuspended || ytPlayer || !window.YT || !window.YT.Player) return;

    ytPlayer = new window.YT.Player('musign-web-yt-player', {
      width: '240',
      height: '135',
      playerVars: {
        autoplay: 1,
        controls: 0,
        playsinline: 1,
        rel: 0,
        origin: window.location.origin,
      },
      events: {
        onReady: () => {
          isPlayerReady = true;
          if (pendingVideoId && !isEngineSuspended) {
            const vid = pendingVideoId;
            pendingVideoId = null;
            ytPlayer.loadVideoById(vid);
            ytPlayer.playVideo();
          }
        },
        onStateChange: (e) => {
          if (isEngineSuspended) return;
          const dur = ytPlayer?.getDuration ? ytPlayer.getDuration() || 1 : 1;
          activeCallbacks.onStateChange?.(e.data, dur);
        },
        onError: (e) => {
          if (isEngineSuspended) return;
          activeCallbacks.onError?.(e.data);
        },
      },
    });
  };

  if (window.YT && window.YT.Player) {
    mountPlayer();
  } else {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === 'function') prevReady();
      mountPlayer();
    };

    if (!document.getElementById('musign-yt-iframe-script')) {
      const script = document.createElement('script');
      script.id = 'musign-yt-iframe-script';
      script.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(script);
    }
  }

  if (progressTimer) clearInterval(progressTimer);
  progressTimer = setInterval(() => {
    if (isEngineSuspended || Date.now() < ignoreProgressUntil) return;
    if (ytPlayer && isPlayerReady && typeof ytPlayer.getPlayerState === 'function') {
      if (ytPlayer.getPlayerState() === 1) {
        const cur = ytPlayer.getCurrentTime() || 0;
        const dur = ytPlayer.getDuration() || 1;
        activeCallbacks.onProgress?.(cur, dur);
      }
    }
  }, 150);
}

export function webLoadVideo(videoID) {
  if (!videoID || isEngineSuspended) return;
  ignoreProgressUntil = 0;
  if (ytPlayer && isPlayerReady && typeof ytPlayer.loadVideoById === 'function') {
    ytPlayer.loadVideoById(videoID);
    ytPlayer.playVideo();
  } else {
    pendingVideoId = videoID;
  }
}

export function webPlay() {
  if (isEngineSuspended) return;
  if (ytPlayer && isPlayerReady && typeof ytPlayer.playVideo === 'function') {
    ytPlayer.playVideo();
  }
}

export function webPause() {
  if (ytPlayer && isPlayerReady && typeof ytPlayer.pauseVideo === 'function') {
    ytPlayer.pauseVideo();
  }
}

export function webSeek(sec) {
  if (isEngineSuspended || typeof sec !== 'number' || !isFinite(sec)) return;
  const clamped = Math.max(0, sec);
  ignoreProgressUntil = Date.now() + 850;
  if (ytPlayer && isPlayerReady && typeof ytPlayer.seekTo === 'function') {
    ytPlayer.seekTo(clamped, true);
  }
}

export function destroyWebYouTubeEngine() {
  if (progressTimer) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
  if (ytPlayer && typeof ytPlayer.destroy === 'function') {
    try {
      ytPlayer.destroy();
    } catch {}
  }
  if (typeof document !== 'undefined') {
    const host = document.getElementById('musign-web-yt-host');
    if (host && host.parentNode) {
      host.parentNode.removeChild(host);
    }
  }
  ytPlayer = null;
  isPlayerReady = false;
  pendingVideoId = null;
}