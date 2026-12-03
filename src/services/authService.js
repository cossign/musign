let onUnauthorizedCallback = null;

export function setUnauthorizedHandler(fn) {
  onUnauthorizedCallback = typeof fn === 'function' ? fn : null;
}

export function notifyUnauthorized() {
  if (onUnauthorizedCallback) {
    onUnauthorizedCallback();
  }
}

export async function checkSession() {
  try {
    const res = await fetch('/api/auth', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });

    if (res.status === 403) {
      return { authenticated: false, blocked: true, error: '접근이 허용되지 않은 지역입니다.' };
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return {
        authenticated: false,
        error: data.error || '인증 서버에 연결할 수 없습니다.',
      };
    }

    const data = await res.json().catch(() => ({}));
    return {
      authenticated: Boolean(data.authenticated),
      user: data.user || null,
    };
  } catch {
    return {
      authenticated: false,
      error: '네트워크 연결을 확인해 주세요.',
    };
  }
}

export async function loginWithInvite(uid, password) {
  try {
    const res = await fetch('/api/auth', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        uid: String(uid || '').trim().toLowerCase(),
        password: String(password || '').trim(),
      }),
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok || !data.authenticated) {
      return {
        ok: false,
        status: res.status,
        error: data.error || '로그인에 실패했습니다.',
      };
    }

    return {
      ok: true,
      user: data.user || null,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: '서버와 통신할 수 없습니다. 잠시 후 다시 시도해 주세요.',
    };
  }
}

export async function logoutSession() {
  try {
    await fetch('/api/auth', {
      method: 'DELETE',
      credentials: 'same-origin',
    });
  } catch {}
  notifyUnauthorized();
}

// youtubeService.js에서 /api/youtube 호출 시 공통으로 사용할 인증 fetch 래퍼
export async function authFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    credentials: 'same-origin',
  });

  if (res.status === 401) {
    notifyUnauthorized();
  }

  return res;
}