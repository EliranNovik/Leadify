import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { msalConfig } from './msalConfig'
import { PublicClientApplication, EventType, AuthenticationResult } from '@azure/msal-browser'
import { MsalProvider } from '@azure/msal-react'
import { supabase, sessionManager } from './lib/supabase'
import { loadRouteCacheFromStorage } from './utils/routeCache'

// Expose Supabase client globally for debugging (remove in production)
(window as any).supabase = supabase;
(window as any).sessionManager = sessionManager;

// Defer route cache hydration so first paint is not blocked by sessionStorage JSON.parse.
const deferRouteCacheLoad = () => {
  try {
    loadRouteCacheFromStorage();
  } catch {
    /* ignore */
  }
};
if (typeof window !== 'undefined') {
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(() => deferRouteCacheLoad(), { timeout: 2000 });
  } else {
    setTimeout(deferRouteCacheLoad, 0);
  }
}

// Apply saved theme preference before React mounts
const savedTheme = (() => {
  try {
    const stored = localStorage.getItem('theme');
    return stored === 'dark' || stored === 'dark2' || stored === 'alternative' ? stored : 'light';
  } catch {
    return 'light';
  }
})();
document.documentElement.setAttribute('data-theme', savedTheme);
const applyThemeClass = (theme: string) => {
  const isDark = theme === 'dark' || theme === 'dark2';
  const isAlt = theme === 'alternative';
  document.documentElement.classList.toggle('dark', isDark);
  document.body.classList.toggle('dark', isDark);
  document.getElementById('root')?.classList.toggle('dark', isDark);

  document.documentElement.classList.toggle('theme-alt', isAlt);
  document.body.classList.toggle('theme-alt', isAlt);
  document.getElementById('root')?.classList.toggle('theme-alt', isAlt);

  const isDark2 = theme === 'dark2';
  document.documentElement.classList.toggle('theme-dark2', isDark2);
  document.body.classList.toggle('theme-dark2', isDark2);
  document.getElementById('root')?.classList.toggle('theme-dark2', isDark2);
};
applyThemeClass(savedTheme);

// #region agent log
fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H1',location:'main.tsx:module',message:'app module evaluated',data:{msSinceNav:Math.round(performance.now()),path:window.location.pathname},timestamp:Date.now()})}).catch(()=>{});
let debugLongTaskCount = 0;
if (typeof PerformanceObserver !== 'undefined') {
  try {
    const longTaskObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration < 150 || debugLongTaskCount >= 60) continue;
        debugLongTaskCount += 1;
        fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H5',location:'main.tsx:longtask',message:'main thread long task',data:{ms:Math.round(entry.duration),path:window.location.pathname,name:entry.name},timestamp:Date.now()})}).catch(()=>{});
      }
    });
    longTaskObserver.observe({ type: 'longtask', buffered: true });
  } catch { /* longtask observer unsupported */ }
}
// #endregion

// Register Service Worker for PWA (production only to avoid dev caching issues)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        console.log('✅ Service Worker registered successfully:', registration.scope);
        
        // Do a single update check on load. Further update prompting is handled by
        // `PWAUpdateNotification` (no forced reloads on mobile).
        registration.update().catch((error) => {
          console.warn('⚠️ Service Worker update check failed:', error);
        });
      })
      .catch((error) => {
        console.warn('⚠️ Service Worker registration failed:', error);
      });

    // Do not force reload on controller changes; user-driven update flow is handled elsewhere.
  });
} else if ('serviceWorker' in navigator) {
  // During local development, make sure no stale workers stay registered
  navigator.serviceWorker.getRegistrations?.().then((registrations) => {
    registrations.forEach((registration) => {
      registration.unregister().then((didUnregister) => {
        if (didUnregister) {
          console.log('🧹 Unregistered service worker for local dev:', registration.scope);
        }
      });
    });
  }).catch((error) => {
    console.warn('⚠️ Failed to clean up service workers in dev:', error);
  });
}

// Initialize MSAL — cap wait so Supabase-first UI is not blocked on slow mobile networks.
const msalInstance = new PublicClientApplication(msalConfig);
const MSAL_INIT_CAP_MS = 350;

function renderApp() {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <MsalProvider instance={msalInstance}>
        <App />
      </MsalProvider>
    </React.StrictMode>,
  );
}

const msalReady = msalInstance.initialize().then(() => {
  msalInstance.addEventCallback((event) => {
    if (event.eventType === EventType.LOGIN_SUCCESS) {
      const payload = event.payload as AuthenticationResult;
      msalInstance.setActiveAccount(payload.account);
    }
  });
  msalInstance.addEventCallback((event) => {
    if (event.eventType === EventType.ACQUIRE_TOKEN_SUCCESS) {
      // Token acquired successfully
    }
  });
});

Promise.race([
  msalReady,
  new Promise<void>((resolve) => setTimeout(resolve, MSAL_INIT_CAP_MS)),
])
  .then(() => renderApp())
  .catch((error) => {
    console.error('Failed to initialize MSAL:', error);
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    );
  });
