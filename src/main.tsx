import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

import { isStandaloneApkOrigin } from './lib/apiBase';

if ('serviceWorker' in navigator && !isStandaloneApkOrigin()) {
  registerSW({
    immediate: true,
    onNeedReload() {
      // Let new service worker take effect cleanly on next launch without interrupting calls/login
    },
    onRegisterError() {
      // Ignore registration restrictions in embedded previews or unsupported WebViews
    },
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
