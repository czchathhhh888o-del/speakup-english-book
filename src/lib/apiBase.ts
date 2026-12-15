const DEFAULT_LIVE_BACKEND_URL =
  'https://ais-pre-b72ybk6np22imhvmupgq6b-769945232374.asia-northeast1.run.app';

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

export function getApiBaseUrl(): string {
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
