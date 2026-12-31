import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getOrCreatePaymentLinkToken } from './proformaPaymentLink';
import { getMobileAwareCacheTtlMs } from './mobileCache';
import {
  buildClockInGateBlockedResponse,
  isClockInGateRestRequestAllowed,
} from './clockInGateFetchPolicy';
import { hasAnySupabaseAuthKey, noteSharedAuthRefresh } from './authBootstrap';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
const DEBUG_AUTH = String(import.meta.env.VITE_DEBUG_AUTH || '').toLowerCase() === 'true';
const DEBUG_AUTH_START_MS = typeof performance !== 'undefined' ? performance.now() : Date.now();
let DEBUG_AUTH_401_COUNT = 0;
let DEBUG_AUTH_403_COUNT = 0;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables');
}

/**
 * Native fetch used as the innermost layer. Supabase wraps this with `fetchWithAuth`
 * for REST/Storage/Functions; Auth uses this fetch directly (see below).
 */
const baseFetch: typeof fetch = (...args) => fetch(...args);
const REST_GET_CACHE_TTL_MS = getMobileAwareCacheTtlMs(15000, 6000);
const REST_GET_CACHE_MAX_BODY_BYTES = 1024 * 1024; // 1 MB safety cap

type CachedHttpResponse = {
  status: number;
  statusText: string;
  headers: [string, string][];
  bodyText: string;
  cachedAt: number;
};

const restGetResponseCache = new Map<string, CachedHttpResponse>();
const restGetInFlightRequests = new Map<string, Promise<Response>>();

const clearGlobalResponseCache = () => {
  restGetResponseCache.clear();
  restGetInFlightRequests.clear();
};

function getRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  if (typeof Request !== 'undefined' && input instanceof Request) return input.url;
  return String(input);
}

function getRequestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  const initMethod = init?.method;
  if (initMethod) return initMethod.toUpperCase();
  if (typeof Request !== 'undefined' && input instanceof Request) {
    return input.method.toUpperCase();
  }
  return 'GET';
}

function buildRestGetCacheKey(url: string, headers: Headers): string {
  // Scope by bearer token to avoid cross-user cache bleed in shared tabs.
  const bearer = (headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const scope = bearer ? bearer.slice(0, 24) : 'anon';
  return `rest-get:${scope}:${url}`;
}

function responseFromCachedEntry(cached: CachedHttpResponse): Response {
  return new Response(cached.bodyText, {
    status: cached.status,
    statusText: cached.statusText,
    headers: new Headers(cached.headers),
  });
}

function readRestGetCache(cacheKey: string): Response | null {
  const cached = restGetResponseCache.get(cacheKey);
  if (!cached) return null;
  if (Date.now() - cached.cachedAt > REST_GET_CACHE_TTL_MS) {
    restGetResponseCache.delete(cacheKey);
    return null;
  }
  return responseFromCachedEntry(cached);
}

async function maybeStoreRestGetCache(cacheKey: string, response: Response): Promise<void> {
  if (!response.ok) return;
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) return;

  const clone = response.clone();
  const bodyText = await clone.text();
  if (!bodyText || bodyText.length > REST_GET_CACHE_MAX_BODY_BYTES) return;

  const headers: [string, string][] = [];
  clone.headers.forEach((value, key) => {
    headers.push([key, value]);
  });

  restGetResponseCache.set(cacheKey, {
    status: clone.status,
    statusText: clone.statusText,
    headers,
    bodyText,
    cachedAt: Date.now(),
  });
}

/** Set after `createClient` — used only by the global fetch wrapper */
let supabaseForFetch: SupabaseClient | null = null;
/** Assigned after `handleSessionExpiration` is defined */
let handleSessionExpiredForFetch: (() => Promise<void>) | null = null;

/** Coalesce parallel refresh attempts (e.g. many 401s on tab resume). */
let refreshSessionInFlight: Promise<boolean> | null = null;
/** Avoid stampeding wipe+redirect when several 401 recoveries fail together. */
let lastForcedSignOutAttemptAt = 0;
const FORCE_SIGNOUT_COOLDOWN_MS = 45_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function authErrorText(error: unknown): string {
  if (!error) return '';
  if (typeof error === 'string') return error;
  const anyErr = error as { message?: unknown; code?: unknown; name?: unknown; error_description?: unknown };
  return [anyErr.message, anyErr.code, anyErr.name, anyErr.error_description]
    .filter((v) => v != null && String(v).length > 0)
    .join(' ');
}

/**
 * Refresh-token rotation race: another tab / autoRefresh / our own coalesced call already
 * rotated the token. The loser sees "already used" even though storage may already hold the
 * winner's new session — must NOT wipe localStorage or force /login.
 */
export function isRefreshTokenReuseRaceError(error: unknown): boolean {
  if (!error) return false;
  const msg = authErrorText(error).toLowerCase();
  return (
    msg.includes('already used') ||
    msg.includes('refresh_token_already_used') ||
    msg.includes('token has already been used')
  );
}

/** Refresh token is gone for good (expired / not found) — not a reuse race, not network. */
export function isDefinitiveRefreshTokenDead(error: unknown): boolean {
  if (!error || isNetworkError(error) || isRefreshTokenReuseRaceError(error)) return false;
  return isExpectedNoSessionError(error);
}

async function readSessionUserAfterSettle(settleMs = 400): Promise<boolean> {
  if (settleMs > 0) await sleep(settleMs);
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user) return true;
  // Storage may have been updated by the winning refresh before GoTrue rehydrated memory.
  const cached = hasAnySupabaseAuthKey();
  if (!cached) return false;
  const { data: { session: again } } = await supabase.auth.getSession();
  return !!again?.user;
}

async function coalescedRefreshSession(): Promise<boolean> {
  if (refreshSessionInFlight) return refreshSessionInFlight;

  refreshSessionInFlight = (async () => {
    try {
      const { data: { session }, error } = await supabase.auth.refreshSession();
      if (!error && session?.access_token) {
        noteSharedAuthRefresh();
        return true;
      }

      // Winner of a rotation race may already have written the new session.
      if (isRefreshTokenReuseRaceError(error)) {
        if (DEBUG_AUTH) console.log('[AUTH-DEBUG] refresh already_used — waiting for winner session');
        if (await readSessionUserAfterSettle(500)) return true;
        if (await readSessionUserAfterSettle(800)) return true;
        // Keys still present: keep treating as recoverable (do not force logout from here).
        return hasAnySupabaseAuthKey();
      }

      if (error && (isNetworkError(error) || !isExpectedNoSessionError(error))) {
        // Transient or unknown — don't treat as hard logout while tokens may still exist.
        return hasAnySupabaseAuthKey();
      }

      // Definitive invalid/expired — still give storage one beat (autoRefresh may have won).
      if (await readSessionUserAfterSettle(300)) return true;
      return false;
    } catch (e) {
      if (isRefreshTokenReuseRaceError(e)) {
        if (await readSessionUserAfterSettle(500)) return true;
        return hasAnySupabaseAuthKey();
      }
      if (isNetworkError(e)) return hasAnySupabaseAuthKey();
      return false;
    } finally {
      refreshSessionInFlight = null;
    }
  })();

  return refreshSessionInFlight;
}

/**
 * Only force sign-out when we are sure the refresh token cannot be recovered.
 * Reuse races, network blips, and "keys still in storage" must not wipe the phone session.
 */
async function shouldForceSignOutAfterRefreshFailure(): Promise<boolean> {
  if (!hasAnySupabaseAuthKey()) return true;

  if (await readSessionUserAfterSettle(350)) return false;

  try {
    const { data: { session }, error } = await supabase.auth.refreshSession();
    if (!error && session?.user) return false;
    if (isRefreshTokenReuseRaceError(error)) {
      if (await readSessionUserAfterSettle(800)) return false;
      if (await readSessionUserAfterSettle(1200)) return false;
      // Another tab already rotated this token. Wiping storage here deletes that
      // tab's new session and signs every tab out. Keep the keys.
      if (hasAnySupabaseAuthKey()) return false;
      return true;
    }
    if (isNetworkError(error)) return false;
    if (!isDefinitiveRefreshTokenDead(error)) {
      // Unknown / transient with keys still present — keep the user signed in.
      return false;
    }
  } catch (e) {
    if (isRefreshTokenReuseRaceError(e)) {
      if (await readSessionUserAfterSettle(800)) return false;
      if (hasAnySupabaseAuthKey()) return false;
    }
    if (isNetworkError(e)) return false;
  }

  // Final gate: if auth keys vanished, sign out; otherwise require empty session.
  if (!hasAnySupabaseAuthKey()) return true;
  const { data: { session: last } } = await supabase.auth.getSession();
  return !last?.user;
}

/**
 * Global fetch for all Supabase HTTP traffic:
 * - On 401 from REST/Storage/Functions (user JWT), refresh once and retry with new access token.
 * - If refresh fails, sign out only after confirmed unrecoverable auth (not reuse races / network).
 * - `/auth/v1/*` passes through untouched so refresh/token calls cannot recurse into this logic.
 */
const supabaseGlobalFetch: typeof fetch = async (input, init) => {
  const url = getRequestUrl(input as RequestInfo);

  if (url.includes('/auth/v1/')) {
    return baseFetch(input as RequestInfo, init);
  }

  const projectOrigin = new URL(supabaseUrl).origin;
  let requestUrl: URL;
  try {
    requestUrl = new URL(url, projectOrigin);
  } catch {
    return baseFetch(input as RequestInfo, init);
  }

  if (requestUrl.origin !== projectOrigin) {
    return baseFetch(input as RequestInfo, init);
  }

  const method = getRequestMethod(input as RequestInfo, init);
  const isRestRequest = requestUrl.pathname.startsWith('/rest/v1/');
  if (isRestRequest && !isClockInGateRestRequestAllowed(requestUrl.pathname)) {
    return buildClockInGateBlockedResponse();
  }

  const requestHeaders = new Headers(init?.headers as HeadersInit | undefined);
  const canUseRestGetCache = isRestRequest && method === 'GET';

  if (isRestRequest && method !== 'GET') {
    // Mutation happened; drop stale cached reads globally.
    clearGlobalResponseCache();
  }

  let cacheKey: string | null = null;
  if (canUseRestGetCache) {
    cacheKey = buildRestGetCacheKey(requestUrl.href, requestHeaders);
    const cachedResponse = readRestGetCache(cacheKey);
    if (cachedResponse) {
      return cachedResponse;
    }
    const existingInFlight = restGetInFlightRequests.get(cacheKey);
    if (existingInFlight) {
      const sharedResponse = await existingInFlight;
      return sharedResponse.clone();
    }
  }

  const clonedForRetry =
    typeof Request !== 'undefined' && input instanceof Request ? input.clone() : null;

  const performNetworkRequest = async (): Promise<Response> => {
    // #region agent log
    const __agentCallerStack = new Error().stack || '';
    // #endregion
    let response = await baseFetch(input as RequestInfo, init);

    // #region agent log
    if (isRestRequest && response.status >= 400 && response.status !== 401) {
      void (async () => {
        try {
          const redact = (text: string) =>
            text
              .replace(/[\w.+-]+%40[\w.-]+/gi, '<email>')
              .replace(/[\w.+-]+@[\w.-]+/g, '<email>')
              .replace(/\d{7,}/g, '<num>');
          const body = await response.clone().json().catch(() => ({} as any));
          let bodyKeys: string[] = [];
          if (method !== 'GET' && typeof init?.body === 'string') {
            try {
              const parsed = JSON.parse(init.body);
              const first = Array.isArray(parsed) ? parsed[0] : parsed;
              bodyKeys = first && typeof first === 'object' ? Object.keys(first) : [];
            } catch { /* non-JSON body */ }
          }
          const appFrames = __agentCallerStack
            .split('\n')
            .filter((line) => /\/src\/|\.tsx|\.ts:/.test(line) && !/lib\/supabase\.ts/.test(line))
            .slice(0, 6)
            .map((line) => line.trim());
          await fetch('http://127.0.0.1:7270/ingest/eeb50a38-afe4-4c94-8d17-bf7f20d90d0c', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': '0da584' },
            body: JSON.stringify({
              sessionId: '0da584',
              runId: 'supabase-errors',
              hypothesisId: 'rest-error',
              location: 'src/lib/supabase.ts:performNetworkRequest',
              message: `PostgREST ${response.status} ${body?.code || ''} on ${requestUrl.pathname.replace('/rest/v1/', '')}`,
              data: {
                method,
                table: requestUrl.pathname.replace('/rest/v1/', ''),
                query: redact(decodeURIComponent(requestUrl.search)).slice(0, 700),
                pgCode: body?.code ?? null,
                pgMessage: redact(String(body?.message ?? '')).slice(0, 300),
                pgDetails: redact(String(body?.details ?? '')).slice(0, 300),
                bodyKeys,
                appFrames,
              },
              timestamp: Date.now(),
            }),
          }).catch(() => {});
        } catch { /* instrumentation must never break the request */ }
      })();
    }
    // #endregion

    if (DEBUG_AUTH) {
      const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - DEBUG_AUTH_START_MS;
      if (elapsedMs <= 5000 && (response.status === 401 || response.status === 403)) {
        if (response.status === 401) DEBUG_AUTH_401_COUNT += 1;
        if (response.status === 403) DEBUG_AUTH_403_COUNT += 1;
        const hdrs = new Headers(init?.headers as HeadersInit | undefined);
        const bearer = (hdrs.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
        const authKind = !bearer || bearer === supabaseAnonKey ? 'anon_or_missing' : 'user_bearer';
        console.log(
          `[AUTH-DEBUG] ${response.status} within first 5s (${authKind}) ` +
            `401s=${DEBUG_AUTH_401_COUNT} 403s=${DEBUG_AUTH_403_COUNT} ` +
            `method=${getRequestMethod(input as RequestInfo, init)} path=${requestUrl.pathname}`
        );
      }
    }

    if (response.status !== 401) {
      return response;
    }

    const client = supabaseForFetch;
    if (!client) {
      return response;
    }

    const hdrs = new Headers(init?.headers as HeadersInit | undefined);
    const bearer = (hdrs.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!bearer || bearer === supabaseAnonKey) {
      return response;
    }

    try {
      const refreshed = await coalescedRefreshSession();
      if (refreshed) {
        const { data: { session } } = await client.auth.getSession();
        const token = session?.access_token;
        if (token) {
          const retryHeaders = new Headers(init?.headers as HeadersInit | undefined);
          retryHeaders.set('Authorization', `Bearer ${token}`);
          const retryInput = clonedForRetry ?? input;
          return baseFetch(retryInput as RequestInfo, { ...init, headers: retryHeaders });
        }
      }

      if (await shouldForceSignOutAfterRefreshFailure()) {
        await handleSessionExpiredForFetch?.();
      }
      return response;
    } catch (e) {
      console.warn('Supabase global fetch: recovery after 401 failed', e);
      if (!isNetworkError(e) && (await shouldForceSignOutAfterRefreshFailure())) {
        await handleSessionExpiredForFetch?.();
      }
      return response;
    }
  };

  if (!cacheKey) {
    return performNetworkRequest();
  }

  const networkPromise = performNetworkRequest();
  restGetInFlightRequests.set(cacheKey, networkPromise.then((res) => res.clone()));
  try {
    const response = await networkPromise;
    await maybeStoreRestGetCache(cacheKey, response);
    return response;
  } finally {
    restGetInFlightRequests.delete(cacheKey);
  }
};

// Reuse the same client across Vite HMR so two GoTrue instances do not fight
// for Navigator LockManager key lock:sb-…-auth-token.
const supabaseGlobal = globalThis as typeof globalThis & { __leadifySupabase?: SupabaseClient };

/**
 * One tab at a time may refresh the rotating token.
 * Matches GoTrue's navigatorLock semantics (timeout 0 → try immediately),
 * but caps "wait forever" (-1) so a frozen/long-lived tab cannot block new tabs.
 *
 * On timeout we still run `fn()` under an in-tab queue instead of throwing: a stuck
 * cross-tab lock used to fail every getSession/getUser and cascade into Header /
 * mailbox / profile fetch errors. Skipping the exclusive cross-tab lock is safer
 * than leaving the whole CRM unauthenticated for that load.
 */
class NavigatorLockAcquireTimeoutError extends Error {
  isAcquireTimeout = true;
  constructor(message: string) {
    super(message);
    this.name = 'NavigatorLockAcquireTimeoutError';
  }
}

/** Hard ceiling even when GoTrue asks to wait indefinitely (-1). */
const AUTH_LOCK_MAX_WAIT_MS = 8000;

/** Serialize auth work inside this JS realm (HMR-safe via globalThis). */
const authLockGlobal = globalThis as typeof globalThis & {
  __leadifyAuthLockChain?: Promise<unknown>;
};
authLockGlobal.__leadifyAuthLockChain =
  authLockGlobal.__leadifyAuthLockChain ?? Promise.resolve();

function enqueueAuthLockWork<T>(fn: () => Promise<T>): Promise<T> {
  const run = authLockGlobal.__leadifyAuthLockChain!.then(fn, fn);
  authLockGlobal.__leadifyAuthLockChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function requestNavigatorAuthLock<T>(
  name: string,
  timeoutMs: number,
  fn: () => Promise<T>,
): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks?.request) return fn();

  if (timeoutMs === 0) {
    return locks.request(name, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
      if (!lock) {
        throw new NavigatorLockAcquireTimeoutError(
          `Acquiring an exclusive Navigator LockManager lock "${name}" immediately failed`,
        );
      }
      return fn();
    });
  }

  const abortController = new AbortController();
  const timer = window.setTimeout(() => abortController.abort(), timeoutMs);
  try {
    return await locks.request(
      name,
      { mode: 'exclusive', signal: abortController.signal },
      async (lock) => {
        if (!lock) {
          throw new NavigatorLockAcquireTimeoutError(
            `Acquiring an exclusive Navigator LockManager lock "${name}" timed out`,
          );
        }
        return fn();
      },
    );
  } catch (err) {
    if (
      abortController.signal.aborted ||
      (err instanceof DOMException && err.name === 'AbortError')
    ) {
      throw new NavigatorLockAcquireTimeoutError(
        `Acquiring an exclusive Navigator LockManager lock "${name}" timed out`,
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

async function supabaseAuthLock<T>(name: string, acquireTimeout: number, fn: () => Promise<T>): Promise<T> {
  const timeoutMs =
    acquireTimeout < 0
      ? AUTH_LOCK_MAX_WAIT_MS
      : acquireTimeout === 0
        ? 0
        : Math.min(acquireTimeout, AUTH_LOCK_MAX_WAIT_MS);

  return enqueueAuthLockWork(async () => {
    try {
      return await requestNavigatorAuthLock(name, timeoutMs, fn);
    } catch (err) {
      if (err instanceof NavigatorLockAcquireTimeoutError || (err as { isAcquireTimeout?: boolean })?.isAcquireTimeout) {
        if (DEBUG_AUTH) {
          console.warn(
            '[supabase auth] navigator lock timed out; continuing with in-tab serialization only',
            name,
          );
        }
        return fn();
      }
      throw err;
    }
  });
}

export const supabase =
  supabaseGlobal.__leadifySupabase ??
  createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    // Enable auto refresh tokens - Supabase handles this automatically
    autoRefreshToken: true,
    // Persist session in localStorage (shared across tabs)
    persistSession: true,
    // Detect session in URL (for magic links, etc.)
    detectSessionInUrl: true,
    // Flow type for authentication
    flowType: 'pkce',
    // Storage key for session - use default to ensure consistency
    storage: typeof window !== 'undefined' ? window.localStorage : undefined,
    // Disable debug mode to reduce console noise
    debug: false,
    lock: supabaseAuthLock,
  },
  // Global headers + fetch: 401 recovery for all PostgREST/Storage/Functions calls
  global: {
    fetch: supabaseGlobalFetch,
    headers: {
      'X-Client-Info': 'leadify-crm',
    },
  },
});
supabaseGlobal.__leadifySupabase = supabase;

// For reads that can run before the tab has a hydrated JWT, pair queries with AuthContext:
// `useRefetchOnSupabaseSession` (hooks/useRefetchOnSupabaseSession.ts) or depend on
// `supabaseSessionReady` + `sessionRefreshNonce` from useAuthContext().

supabaseForFetch = supabase;

// Sync session across tabs - Supabase handles this automatically via localStorage
// No additional listeners needed - Supabase's built-in session management handles multi-tab scenarios

// Expose supabase client globally for debugging (remove in production)
if (typeof window !== 'undefined') {
  (window as any).supabase = supabase;
}

// Storage key for cross-tab coordination
const REDIRECTING_KEY = 'supabase_auth_redirecting';
const REDIRECTING_TIMEOUT = 8000;

/**
 * Try to recover session via refresh; only redirect to login if refresh is unrecoverable.
 * Use this instead of handleSessionExpiration() when you get an auth error so the user
 * isn't logged out on a transient failure, reuse race, or while refresh is in progress.
 * @returns true if session was recovered (caller can retry), false if we're redirecting / session is gone
 */
export const tryRefreshThenExpire = async (): Promise<boolean> => {
  try {
    const recovered = await coalescedRefreshSession();
    if (recovered) {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) return true;
    }
    if (!(await shouldForceSignOutAfterRefreshFailure())) {
      return hasAnySupabaseAuthKey();
    }
  } catch (e) {
    console.warn('Refresh session failed in tryRefreshThenExpire:', e);
    if (isNetworkError(e) || isRefreshTokenReuseRaceError(e)) {
      if (await readSessionUserAfterSettle(500)) return true;
      return hasAnySupabaseAuthKey();
    }
  }
  await handleSessionExpiration();
  return false;
};

// Function to handle session expiration and redirect
export const handleSessionExpiration = async () => {
  if (typeof window === 'undefined') return;

  // Check if another tab is already redirecting
  const redirectingUntil = localStorage.getItem(REDIRECTING_KEY);
  if (redirectingUntil) {
    const until = parseInt(redirectingUntil, 10);
    if (Date.now() < until) {
      // Another tab is redirecting, don't do anything
      console.log('Another tab is handling redirect');
      return;
    } else {
      // Stale flag, clear it
      localStorage.removeItem(REDIRECTING_KEY);
    }
  }

  // Last-chance recovery before wiping phone/desktop sessions.
  if (hasAnySupabaseAuthKey()) {
    if (await readSessionUserAfterSettle(400)) {
      if (DEBUG_AUTH) console.log('[AUTH-DEBUG] handleSessionExpiration aborted — session present');
      return;
    }
    try {
      const { data: { session }, error } = await supabase.auth.refreshSession();
      if (!error && session?.user) return;
      if (isRefreshTokenReuseRaceError(error)) {
        if (await readSessionUserAfterSettle(800)) return;
        if (hasAnySupabaseAuthKey()) return;
      }
      if (isNetworkError(error)) {
        console.warn('Skipping forced sign-out after network error during session check');
        return;
      }
      if (error && !isDefinitiveRefreshTokenDead(error) && !isRefreshTokenReuseRaceError(error)) {
        console.warn('Skipping forced sign-out; refresh failed transiently with auth keys still present');
        return;
      }
    } catch (e) {
      if (isNetworkError(e)) {
        console.warn('Skipping forced sign-out after network error', e);
        return;
      }
      if (isRefreshTokenReuseRaceError(e)) {
        if (await readSessionUserAfterSettle(800)) return;
        if (hasAnySupabaseAuthKey()) return;
      }
    }
  }

  const now = Date.now();
  if (now - lastForcedSignOutAttemptAt < FORCE_SIGNOUT_COOLDOWN_MS) {
    if (DEBUG_AUTH) console.log('[AUTH-DEBUG] handleSessionExpiration cooldown — skip duplicate wipe');
    return;
  }
  lastForcedSignOutAttemptAt = now;

  clearGlobalResponseCache();

  // Hold the flag long enough for the other tabs to see it. Removing it
  // immediately let every tab run its own wipe.
  const redirectUntil = Date.now() + REDIRECTING_TIMEOUT;
  localStorage.setItem(REDIRECTING_KEY, redirectUntil.toString());
  
  try {
    console.log('Session expired - signing out and redirecting to login');
    // Local only. A global sign-out revokes the refresh token on the server,
    // which also signs out every other tab that still had a valid session.
    await supabase.auth.signOut({ scope: 'local' });
    
    // Clear any cached session data (both key patterns Supabase may use)
    Object.keys(localStorage).forEach(key => {
      if (key && (key.includes('supabase.auth.token') || (key.startsWith('sb-') && key.includes('-auth-token')))) {
        localStorage.removeItem(key);
      }
    });
    
    // Only redirect if we're not already on login page
    if (window.location.pathname !== '/login') {
      window.location.href = '/login';
    }
  } catch (error) {
    console.error('Error during session expiration handling:', error);
    if (window.location.pathname !== '/login') {
      window.location.href = '/login';
    }
  }
};

export async function probePersistedAuthSession(): Promise<{
  hasAuthKeys: boolean;
  hasSessionUser: boolean;
  refreshOk: boolean;
  refreshError: string | null;
}> {
  const hasAuthKeys = hasAnySupabaseAuthKey();
  const { data: { session } } = await supabase.auth.getSession();
  let refreshOk = false;
  let refreshError: string | null = null;
  try {
    const { data: { session: refreshed }, error } = await supabase.auth.refreshSession();
    refreshOk = !error && !!refreshed?.user;
    if (error) refreshError = authErrorText(error);
  } catch (e) {
    refreshError = authErrorText(e);
  }
  return {
    hasAuthKeys,
    hasSessionUser: !!session?.user,
    refreshOk,
    refreshError,
  };
}

if (typeof window !== 'undefined' && DEBUG_AUTH) {
  (window as any).probePersistedAuthSession = probePersistedAuthSession;
}

/** Wire global fetch 401 handler to the same sign-out flow */
handleSessionExpiredForFetch = handleSessionExpiration;

// Helper function to check if an error is an authentication error
// IMPORTANT: This should NOT return true for network errors
export const isAuthError = (error: any): boolean => {
  if (!error) return false;
  
  // First check if it's a network error - these are NOT auth errors
  if (isNetworkError(error)) {
    return false;
  }
  
  // Check for Supabase auth errors
  if (error.message) {
    const errorMsg = error.message.toLowerCase();
    // Exclude network-related messages that might contain "token" or "session"
    if (
      !errorMsg.includes('network') &&
      !errorMsg.includes('timeout') &&
      !errorMsg.includes('fetch') &&
      !errorMsg.includes('connection') &&
      (
        errorMsg.includes('jwt') ||
        errorMsg.includes('token expired') ||
        errorMsg.includes('token invalid') ||
        errorMsg.includes('unauthorized') ||
        errorMsg.includes('authentication failed') ||
        errorMsg.includes('session expired') ||
        errorMsg.includes('invalid session')
      )
    ) {
      return true;
    }
  }
  
  // Check for HTTP status codes (but not network errors with status 0)
  if (error.status === 401 || error.status === 403) {
    // Double-check it's not a network error
    if (error.status !== 0) {
      return true;
    }
  }
  
  // Check for Supabase error codes
  if (error.code === 'PGRST301' || error.code === 'PGRST116') {
    return true;
  }
  
  return false;
};

/**
 * True when the auth error is "expected" when no one is signed in (e.g. session missing, invalid/expired refresh token).
 * Use this to avoid logging these as errors in the console on deployed/production.
 */
export const isExpectedNoSessionError = (error: any): boolean => {
  if (!error) return false;
  const msg = authErrorText(error).toLowerCase();
  const name = String((error as { name?: string }).name || '').toLowerCase();
  return (
    name.includes('authsessionmissing') ||
    name.includes('auth_session_missing') ||
    msg.includes('auth session missing') ||
    msg.includes('session missing') ||
    msg.includes('invalid refresh token') ||
    msg.includes('refresh token not found') ||
    msg.includes('refresh token expired') ||
    isRefreshTokenReuseRaceError(error)
  );
};

// Wrapper function for Supabase queries that automatically handles auth errors
// LESS AGGRESSIVE - only redirects on confirmed auth failures, not network errors
export const safeSupabaseQuery = async <T>(
  queryFn: () => Promise<{ data: T | null; error: any }>,
  retryCount = 0
): Promise<{ data: T | null; error: any }> => {
  const MAX_RETRIES = 2;
  
  try {
    const result = await queryFn();
    
    // Check if the error is an authentication error
    if (result.error) {
      // If it's a network error, retry before treating as auth failure
      if (isNetworkError(result.error) && retryCount < MAX_RETRIES) {
        console.warn(`Network error in query, retrying (${retryCount + 1}/${MAX_RETRIES}):`, result.error);
        await new Promise(resolve => setTimeout(resolve, 1000 * (retryCount + 1)));
        return safeSupabaseQuery(queryFn, retryCount + 1);
      }
      
      // Only handle expiration for confirmed auth errors (not network errors)
      if (isAuthError(result.error) && !isNetworkError(result.error)) {
        console.error('Authentication error detected in query:', result.error);
        // Don't immediately redirect - let the component handle it
        // This prevents false positives from transient errors
        return { data: null, error: result.error };
      }
      
      // Network errors - return error but don't redirect
      return result;
    }
    
    return result;
  } catch (error: any) {
    // If it's a network error, retry before treating as auth failure
    if (isNetworkError(error) && retryCount < MAX_RETRIES) {
      console.warn(`Network error in query catch, retrying (${retryCount + 1}/${MAX_RETRIES}):`, error);
      await new Promise(resolve => setTimeout(resolve, 1000 * (retryCount + 1)));
      return safeSupabaseQuery(queryFn, retryCount + 1);
    }
    
    // Check if the caught error is an authentication error
    if (isAuthError(error) && !isNetworkError(error)) {
      console.error('Authentication error caught in query:', error);
      // Don't immediately redirect - let the component handle it
      return { data: null, error };
    }
    
    // Re-throw non-auth errors
    throw error;
  }
};

/**
 * Retry a Supabase query once when it fails due to auth (401/403/JWT), after attempting
 * a lightweight session refresh. This is intended to recover from cold-start hydration
 * races on mobile (UI has cached user, but first requests can still go out as anon/stale).
 *
 * Important: this does NOT redirect to /login; it returns the final error to the caller.
 */
export async function authRetryQueryOnce<T>(
  queryFn: () => PromiseLike<{ data: T | null; error: any }>
): Promise<{ data: T | null; error: any }> {
  const first = await queryFn();
  if (!first.error) return first;

  // Network errors: let safeSupabaseQuery handle backoff; do not refresh tokens.
  if (isNetworkError(first.error)) {
    return first;
  }

  if (!isAuthError(first.error)) {
    return first;
  }

  try {
    // Only refresh when there is no session; avoid extra network on every auth retry.
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) {
      await supabase.auth.refreshSession().catch(() => {});
    }
  } catch {
    // ignore: we return the original error if retry doesn't help
  }

  return await queryFn();
}

// Helper to check if error is a network/transient error (not a real auth failure)
export const isNetworkError = (error: any): boolean => {
  if (!error) return false;
  const errorMsg = String(error.message || error).toLowerCase();
  return (
    errorMsg.includes('network') ||
    errorMsg.includes('timeout') ||
    errorMsg.includes('fetch') ||
    errorMsg.includes('connection') ||
    errorMsg.includes('failed to fetch') ||
    error.status === 0 || // Network error status
    error.code === 'ECONNABORTED' ||
    error.code === 'ETIMEDOUT'
  );
};

// Simplified session manager - let Supabase handle auto-refresh
export const sessionManager = {
  async getSession(retryCount = 0): Promise<any> {
    const MAX_RETRIES = 2;
    
    try {
      // Simply get the session - Supabase handles refresh automatically
      const { data: { session }, error } = await supabase.auth.getSession();
      
      if (error) {
        // If it's a network error, retry before giving up
        if (isNetworkError(error) && retryCount < MAX_RETRIES) {
          console.warn(`Network error getting session, retrying (${retryCount + 1}/${MAX_RETRIES}):`, error);
          await new Promise(resolve => setTimeout(resolve, 500 * (retryCount + 1))); // Exponential backoff
          return this.getSession(retryCount + 1);
        }
        
        console.error('Error getting session:', error);
        
        // Only handle expiration for confirmed auth errors (not network errors)
        // Don't immediately redirect - let the caller decide
        if (isAuthError(error) && !isNetworkError(error)) {
          // This is a real auth error, but don't redirect here - let checkAndHandleExpiration decide
          return null;
        }
        
        // For network errors, return null but don't treat as auth failure
        return null;
      }
      
      return session;
    } catch (error) {
      // If it's a network error, retry before giving up
      if (isNetworkError(error) && retryCount < MAX_RETRIES) {
        console.warn(`Network error in getSession catch, retrying (${retryCount + 1}/${MAX_RETRIES}):`, error);
        await new Promise(resolve => setTimeout(resolve, 1000 * (retryCount + 1)));
        return this.getSession(retryCount + 1);
      }
      
      console.error('Error getting session:', error);
      
      // Only treat as auth error if it's confirmed (not network error)
      if (isAuthError(error) && !isNetworkError(error)) {
        return null;
      }
      
      // Network errors - return null but don't treat as auth failure
      return null;
    }
  },

  isSessionExpired(session: any): boolean {
    // Trust Supabase's auto-refresh mechanism
    // Don't manually check expiration - Supabase handles this
    // Only return true if session is explicitly null/undefined
    if (!session || !session.user) {
      return true;
    }
    
    // If Supabase says the session exists, trust it
    // Supabase will automatically refresh tokens before they expire
    // Manual expiration checks can cause false positives
    return false;
  },
  
  // Check session and handle expiration - LESS AGGRESSIVE
  async checkAndHandleExpiration(): Promise<boolean> {
    try {
      // Check if another tab is redirecting
      if (typeof window !== 'undefined') {
        const redirectingUntil = localStorage.getItem(REDIRECTING_KEY);
        if (redirectingUntil) {
          const until = parseInt(redirectingUntil, 10);
          if (Date.now() < until) {
            // Another tab is redirecting, don't do anything
            return false; // Don't treat as expired - another tab is handling it
          } else {
            // Stale flag, clear it
            localStorage.removeItem(REDIRECTING_KEY);
          }
        }
      }
      
      // Get session with retry logic for network errors
      const session = await this.getSession();
      
      // If no session, check if there's a stored session in localStorage
      // This helps with mobile browsers that might have cleared session but still have tokens
      if (!session && typeof window !== 'undefined') {
        try {
          // Check if there are any Supabase auth tokens in localStorage
          let hasStoredTokens = false;
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && (key.includes('supabase.auth.token') || (key.includes('sb-') && key.includes('-auth-token')))) {
              hasStoredTokens = true;
              break;
            }
          }
          
          // If we have stored tokens but no session, try to refresh
          // This helps with mobile persistence issues
          if (hasStoredTokens) {
            console.log('Found stored tokens but no session, attempting to refresh...');
            // Give Supabase a chance to restore the session
            // Don't immediately redirect - let Supabase's auto-refresh handle it
            return false; // Don't treat as expired yet
          }
        } catch (e) {
          // localStorage access failed (might be private mode or disabled)
          console.warn('Could not check localStorage for tokens:', e);
        }
      }
      
      // If we have a session, it's valid (Supabase handles expiration)
      if (session?.user) {
        return false; // Session is valid
      }
      
      // No session and no stored tokens - only then consider expired
      // But don't immediately redirect - let AuthContext handle it more gracefully
      return true; // Session expired, but let caller decide what to do
    } catch (e) {
      console.error('Error in checkAndHandleExpiration:', e);
      
      // For network errors, don't treat as expired
      if (isNetworkError(e)) {
        return false; // Network error, don't treat as expired
      }
      
      // Only redirect if it's a confirmed auth error and we're not on login page
      if (isAuthError(e) && !isNetworkError(e) && typeof window !== 'undefined' && window.location.pathname !== '/login') {
        // Real auth error - but still let caller decide
        return true;
      }
      
      return false; // Non-auth error, don't treat as expired
    }
  }
};

// Types for our database tables
export interface Lead {
  id: string;
  lead_number: string;
  name: string;
  email?: string;
  phone?: string;
  mobile?: string;
  additional_contacts?: any[];
  source: string;
  language: string;
  topic: string;
  facts: string;
  special_notes: string;
  tags?: string;
  anchor?: string;
  probability?: number;
  /** Case probability factors (new leads: bigint) */
  legal_potential?: number | null;
  seriousness?: number | null;
  financial_ability?: number | null;
  general_notes?: string;
  scheduler?: string;
  manager?: string;
  helper?: string;
  expert?: string;
  closer?: string;
  created_at: string;
  status: 'new' | 'in_progress' | 'qualified' | 'not_qualified';
  stage: 'created' | 'scheduler_assigned' | 'meeting_scheduled' | 'meeting_paid' | 'unactivated' | 'communication_started' | 'another_meeting' | 'revised_offer' | 'offer_sent' | 'waiting_for_mtng_sum' | 'client_signed' | 'client_declined' | 'lead_summary' | 'meeting_rescheduled' | 'meeting_ended' | 'Mtng sum+Agreement sent' | 'Client signed agreement' | 'payment_request_sent' | 'finances_and_payments_plan';
  teams_meeting_url?: string;
  meeting_date?: string;
  meeting_time?: string;
  meeting_manager?: string;
  meeting_location?: string;
  meeting_brief?: string;
  meeting_currency?: string;
  meeting_amount?: number;
  follow_up_date?: string;
  onedrive_folder_link?: string;
  manual_interactions?: any[];
  number_of_applicants_meeting?: number;
  potential_applicants_meeting?: number;
  proposal_total?: number;
  proposal_currency?: string;
  proposal_text?: string;
  proposal_versions?: unknown;
  balance?: number;
  balance_currency?: string;
  next_followup?: string;
  category?: string;
  /** German authority Aktenzeichen from Ermittlungsschreiben. */
  reference_number?: string | null;
  date_signed?: string;
  /** Last WhatsApp send from a partner / external firm. */
  whatsapp_timestamp?: string | null;
  /** When the WhatsApp 24h reply window closes (written by PEX). */
  wa_window_expires_at?: string | null;
  /** Date the case must be submitted / dealt with */
  case_deadline?: string | null;
  /** Optional note shown when hovering the deadline badge */
  case_deadline_note?: string | null;
}

export interface Meeting {
  id: number;
  created_at: string;
  meeting_date: string;
  meeting_time: string;
  /** Meeting length in minutes (end = start + duration). */
  duration?: number | null;
  meeting_manager: string;
  meeting_location: string;
  meeting_brief: string;
  meeting_currency: string;
  meeting_amount: number;
  status: 'scheduled' | 'completed' | 'canceled';
  lead_id: string; // Foreign key to leads table
}

// Helper function to search leads
export async function searchLeads(query: string) {
  if (!query.trim()) return [];

  const searchQuery = query.trim();

  // Build a dynamic 'or' filter
  const orFilters = [
    `name.ilike.%${searchQuery}%`,
    `email.ilike.%${searchQuery}%`,
    `phone.ilike.%${searchQuery}%`,
    `mobile.ilike.%${searchQuery}%`,
    `lead_number.ilike.%${searchQuery}%` // for 'L12' finding 'L123' or '123' finding 'L123'
  ];

  // If the query is purely numeric, add a specific check for 'L' + number for better accuracy
  if (/^\d+$/.test(searchQuery)) {
    orFilters.push(`lead_number.eq.L${searchQuery}`);
  }

  const { data, error } = await supabase
    .from('leads')
    .select()
    .or(orFilters.join(','))
    .order('created_at', { ascending: false })
    .limit(5);

  if (error) {
    console.error('Error searching leads:', error);
    throw error;
  }

  return data || [];
}

export async function createPaymentLink({ 
  paymentPlanId, 
  clientId, 
  value, 
  valueVat, 
  currency, 
  order, 
  clientName, 
  leadNumber,
  leadType,
  isLegacyPaymentPlan,
  planContactId,
}: {
  paymentPlanId: string;
  clientId: string;
  value: number;
  valueVat: number;
  currency: string;
  order: string;
  clientName: string;
  leadNumber: string;
  leadType?: string | null;
  isLegacyPaymentPlan?: boolean;
  planContactId?: number | null;
}) {
  const planRowId = Number(paymentPlanId);
  if (!Number.isFinite(planRowId)) {
    throw new Error('Invalid payment plan id');
  }

  const secureToken = await getOrCreatePaymentLinkToken({
    paymentPlanId: planRowId,
    leadClientId: clientId,
    leadType,
    isLegacyPaymentPlan,
    planContactId: planContactId ?? null,
    value,
    valueVat,
    currency: currency || '₪',
    order,
    clientName,
    leadNumber,
  });
  if (!secureToken) {
    throw new Error('Failed to create payment link');
  }
  return `${window.location.origin}/payment/${secureToken}`;
} 