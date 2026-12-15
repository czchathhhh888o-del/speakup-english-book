const DEFAULT_LIVE_BACKEND_URL =
  'https://ais-pre-b72ybk6np22imhvmupgq6b-769945232374.asia-northeast1.run.app';

const STORAGE_CUSTOM_API_BASE = 'speakup_custom_api_base_v1';

export function isStandaloneApkOrigin(): boolean {
  if (typeof window === 'undefined') return false;

  const cap = (
    window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean };
    }
  ).Capacitor;

  if (cap?.isNativePlatform?.()) return true;

  const proto = window.location.protocol;
  const host = window.location.hostname;
  if (proto === 'capacitor:' || proto === 'file:') return true;

  // Capacitor Android WebView serves bundled dist/ from https://localhost (no port)
  if ((host === 'localhost' || host === '127.0.0.1') && !window.location.port) {
    return true;
  }

  return false;
}

export function getCustomApiBaseUrl(): string {
  try {
    const raw = window.localStorage.getItem(STORAGE_CUSTOM_API_BASE) || '';
    return raw.trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function setCustomApiBaseUrl(url: string): void {
  try {
    const clean = url.trim().replace(/\/+$/, '');
    if (clean) {
      window.localStorage.setItem(STORAGE_CUSTOM_API_BASE, clean);
    } else {
      window.localStorage.removeItem(STORAGE_CUSTOM_API_BASE);
    }
  } catch {
    // ignore
  }
}

export function getApiBaseUrl(): string {
  const custom = getCustomApiBaseUrl();
  if (custom) return custom;

  const envBase = (
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_API_BASE_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');

  if (envBase) return envBase;

  if (isStandaloneApkOrigin()) {
    return DEFAULT_LIVE_BACKEND_URL;
  }

  return '';
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalized}` : normalized;
}

export interface SafeJsonResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string;
  isHtmlOrUnpublished: boolean;
}

/**
 * Safely parses JSON from API routes and prevents raw `Unexpected token '<', "<!doctype "...`
 * crashes if a mobile APK hits an unpublished 404 page or offline local HTML fallback.
 */
export async function safeFetchJson<T extends { error?: string }>(
  path: string,
  init?: RequestInit
): Promise<SafeJsonResult<T>> {
  try {
    const res = await fetch(apiUrl(path), init);
    const rawText = await res.text();
    const trimmed = rawText.trim();

    if (!trimmed) {
      return {
        ok: false,
        status: res.status,
        data: null,
        error: `Server ne khaali jawab diya (${res.status}). Internet check karein.`,
        isHtmlOrUnpublished: res.status === 404,
      };
    }

    const looksLikeHtml =
      trimmed.startsWith('<!') ||
      trimmed.startsWith('<html') ||
      trimmed.startsWith('<HTML') ||
      (res.headers.get('content-type') || '').includes('text/html');

    if (looksLikeHtml) {
      return {
        ok: false,
        status: res.status,
        data: null,
        error:
          'Online AI Server abhi published nahi hai ya purani APK chal rahi hai. AI Studio mein app Publish karein aur naya GitHub APK install karein — tab tak Smart Offline Coach chal raha hai!',
        isHtmlOrUnpublished: true,
      };
    }

    const parsed = JSON.parse(trimmed) as T;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: parsed,
        error:
          typeof parsed?.error === 'string' && parsed.error.trim()
            ? parsed.error
            : `Server error (${res.status}). Dobara try karein.`,
        isHtmlOrUnpublished: res.status === 404,
      };
    }

    return {
      ok: true,
      status: res.status,
      data: parsed,
      error: '',
      isHtmlOrUnpublished: false,
    };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'Internet slow hai — server ne waqt par jawab nahi diya.'
        : 'Online server se rabta nahi ho saka — internet check karein.';
    return {
      ok: false,
      status: 0,
      data: null,
      error: msg,
      isHtmlOrUnpublished: true,
    };
  }
}
