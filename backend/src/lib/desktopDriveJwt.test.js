const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const SECRET = 'test-supabase-jwt-secret';

test('anon key HS256 plus SUPABASE_JWT_SECRET is the minting mode', () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevAnon = process.env.SUPABASE_ANON_KEY;
  const prevSecret = process.env.SUPABASE_JWT_SECRET;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = jwt.sign({ role: 'anon', iss: 'supabase' }, SECRET, {
    algorithm: 'HS256',
  });
  process.env.SUPABASE_JWT_SECRET = SECRET;
  const { detectSupabaseJwtMode, anonKeyAlgorithm } = require('./desktopDriveJwt');
  assert.equal(anonKeyAlgorithm(), 'HS256');
  assert.equal(detectSupabaseJwtMode(), 'hs256');
  process.env.SUPABASE_URL = prevUrl;
  process.env.SUPABASE_ANON_KEY = prevAnon;
  process.env.SUPABASE_JWT_SECRET = prevSecret;
});

test('minted HS256 JWT is authenticated with the employee auth uid as sub', () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevSecret = process.env.SUPABASE_JWT_SECRET;
  process.env.SUPABASE_URL = 'https://mtccyevuosqfrcaoztzt.supabase.co';
  process.env.SUPABASE_JWT_SECRET = SECRET;
  const { signHs256AccessToken, buildAuthenticatedClaims } = require('./desktopDriveJwt');
  const uid = '11111111-1111-1111-1111-111111111111';
  const token = signHs256AccessToken(uid, 'lawyer@example.com');
  const payload = jwt.verify(token, SECRET, { algorithms: ['HS256'] });
  assert.equal(payload.role, 'authenticated');
  assert.equal(payload.aud, 'authenticated');
  assert.equal(payload.sub, uid);
  assert.equal(payload.email, 'lawyer@example.com');
  assert.equal(payload.iss, 'https://mtccyevuosqfrcaoztzt.supabase.co/auth/v1');
  assert.ok(payload.exp > payload.iat);
  const claims = buildAuthenticatedClaims(uid, 'lawyer@example.com', 1_700_000_000);
  assert.equal(claims.exp, 1_700_000_000 + 3600);
  process.env.SUPABASE_URL = prevUrl;
  process.env.SUPABASE_JWT_SECRET = prevSecret;
});

test('Express JWT_SECRET is not treated as the Supabase signing key', () => {
  const prev = process.env.SUPABASE_JWT_SECRET;
  delete process.env.SUPABASE_JWT_SECRET;
  process.env.JWT_SECRET = 'express-only';
  const { detectSupabaseJwtMode } = require('./desktopDriveJwt');
  assert.equal(detectSupabaseJwtMode(), 'auth_admin');
  process.env.SUPABASE_JWT_SECRET = prev;
});
