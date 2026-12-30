const jwt = require('jsonwebtoken');
const { createClient } = require('@supabase/supabase-js');

const ACCESS_TTL_SECONDS = 60 * 60;
const tokenCache = new Map();

function supabaseUrl() {
  return String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
}

function supabaseAnonKey() {
  return String(process.env.SUPABASE_ANON_KEY || '').trim();
}

function supabaseJwtSecret() {
  return String(process.env.SUPABASE_JWT_SECRET || '').trim();
}

function anonKeyAlgorithm() {
  const raw = supabaseAnonKey();
  if (!raw) return null;
  try {
    const header = JSON.parse(Buffer.from(raw.split('.')[0], 'base64url').toString('utf8'));
    return header.alg || null;
  } catch {
    return null;
  }
}

/**
 * How this project can mint a user-scoped JWT so RLS (`auth.uid()`) still applies.
 * The Express `JWT_SECRET` is not the Supabase signing key.
 */
function detectSupabaseJwtMode() {
  const alg = anonKeyAlgorithm();
  const hasHs256Secret = Boolean(supabaseJwtSecret());
  if (alg === 'HS256' && hasHs256Secret) return 'hs256';
  if (alg && alg !== 'HS256') return 'asymmetric';
  if (hasHs256Secret) return 'hs256';
  return 'auth_admin';
}

function buildAuthenticatedClaims(authUserId, email, nowSeconds = Math.floor(Date.now() / 1000)) {
  const iss = `${supabaseUrl()}/auth/v1`;
  return {
    aud: 'authenticated',
    role: 'authenticated',
    sub: String(authUserId),
    email: email ? String(email) : undefined,
    iss,
    iat: nowSeconds,
    exp: nowSeconds + ACCESS_TTL_SECONDS,
    aal: 'aal1',
  };
}

function signHs256AccessToken(authUserId, email) {
  const secret = supabaseJwtSecret();
  if (!secret) throw new Error('SUPABASE_JWT_SECRET is not set');
  return jwt.sign(buildAuthenticatedClaims(authUserId, email), secret, {
    algorithm: 'HS256',
    header: { alg: 'HS256', typ: 'JWT' },
  });
}

function cacheKey(authUserId) {
  return String(authUserId);
}

function readCachedToken(authUserId) {
  const entry = tokenCache.get(cacheKey(authUserId));
  if (!entry) return null;
  if (entry.expiresAt <= Date.now() + 30_000) {
    tokenCache.delete(cacheKey(authUserId));
    return null;
  }
  return entry.token;
}

function storeCachedToken(authUserId, token, ttlSeconds = ACCESS_TTL_SECONDS) {
  tokenCache.set(cacheKey(authUserId), {
    token,
    expiresAt: Date.now() + Math.max(60, ttlSeconds - 120) * 1000,
  });
}

async function mintViaAuthAdmin(authUserId, email) {
  const url = supabaseUrl();
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) throw new Error('Supabase admin credentials are missing');

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data, error } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: String(email || ''),
  });
  if (error) throw error;

  const hashedToken = data?.properties?.hashed_token;
  if (!hashedToken) {
    throw new Error('Auth admin did not return a hashed token');
  }

  const verify = await fetch(`${url}/auth/v1/verify`, {
    method: 'POST',
    headers: {
      apikey: supabaseAnonKey() || serviceKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ type: 'magiclink', token_hash: hashedToken }),
  });
  const payload = await verify.json().catch(() => ({}));
  if (!verify.ok || !payload.access_token) {
    throw new Error(payload.error_description || payload.msg || 'Could not mint a user session');
  }
  return payload.access_token;
}

async function mintEmployeeAccessToken(authUserId, email) {
  if (!authUserId) throw new Error('auth user id is required');
  const cached = readCachedToken(authUserId);
  if (cached) return { token: cached, mode: 'cache' };

  const mode = detectSupabaseJwtMode();
  let token;
  if (mode === 'hs256') {
    token = signHs256AccessToken(authUserId, email);
  } else {
    token = await mintViaAuthAdmin(authUserId, email);
  }
  storeCachedToken(authUserId, token);
  return { token, mode };
}

function createUserScopedClient(accessToken) {
  const url = supabaseUrl();
  const anon = supabaseAnonKey();
  if (!url || !anon) throw new Error('Supabase URL or anon key is missing');
  return createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function clearDesktopDriveTokenCache() {
  tokenCache.clear();
}

module.exports = {
  ACCESS_TTL_SECONDS,
  anonKeyAlgorithm,
  buildAuthenticatedClaims,
  clearDesktopDriveTokenCache,
  createUserScopedClient,
  detectSupabaseJwtMode,
  mintEmployeeAccessToken,
  signHs256AccessToken,
};
