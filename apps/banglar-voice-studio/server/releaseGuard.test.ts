import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkAssistantRateLimit,
  hashStaffPasscode,
  issueStaffSessionToken,
  timingSafeTokenEqual,
  verifyStaffPasscode,
  verifyStaffSessionToken,
} from './auth.ts';
import {
  decryptVaultSecret,
  encryptVaultSecret,
  isValidYoutubeVideoId,
  resolveDbBackendMode,
} from './db.ts';

test('resolveDbBackendMode selects postgres, supabase_rest, or sqlite_local deterministically', () => {
  assert.equal(resolveDbBackendMode({} as NodeJS.ProcessEnv), 'sqlite_local');
  assert.equal(
    resolveDbBackendMode({
      SUPABASE_URL: 'https://demo.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
    } as NodeJS.ProcessEnv),
    'supabase_rest',
  );
  assert.equal(
    resolveDbBackendMode({
      DATABASE_URL: 'postgres://user:pass@db.example.com:5432/postgres',
      SUPABASE_URL: 'https://demo.supabase.co',
    } as NodeJS.ProcessEnv),
    'postgres',
  );
});

test('YouTube-only video ID validation rejects arbitrary URLs or non-11-char IDs', () => {
  assert.equal(isValidYoutubeVideoId('dQw4w9WgXcQ'), true);
  assert.equal(isValidYoutubeVideoId('aqzKEbpKQ01'), true);
  assert.equal(isValidYoutubeVideoId('https://youtube.com/watch?v=dQw4w9WgXcQ'), false);
  assert.equal(isValidYoutubeVideoId('short'), false);
});

test('AES-256-GCM vault round-trips AI provider keys without exposing plaintext in hint', () => {
  const secret = 'AIzaSyDemoSecretKeyForTesting9999';
  const enc = encryptVaultSecret(secret);
  assert.notEqual(enc.encryptedKeyB64, secret);
  assert.equal(enc.keyHint.includes('DemoSecretKey'), false);
  assert.equal(
    decryptVaultSecret({
      encryptedKeyB64: enc.encryptedKeyB64,
      ivB64: enc.ivB64,
      authTagB64: enc.authTagB64,
    }),
    secret,
  );
});

test('Staff token timing-safe verification, scrypt hashing, and HMAC session tokens enforce authority', () => {
  assert.equal(timingSafeTokenEqual('bvai-prod-secret', 'bvai-prod-secret'), true);
  assert.equal(timingSafeTokenEqual('bvai-wrong', 'bvai-prod-secret'), false);

  const { hashHex, saltHex } = hashStaffPasscode('EditorialDesk#2026');
  assert.equal(verifyStaffPasscode('EditorialDesk#2026', hashHex, saltHex), true);
  assert.equal(verifyStaffPasscode('WrongPasscode', hashHex, saltHex), false);

  const jwt = issueStaffSessionToken('Field Reporter');
  const claims = verifyStaffSessionToken(jwt);
  assert.equal(claims?.role, 'Field Reporter');

  // Tampered payload rejected
  const parts = jwt.split('.');
  const fakePayload = Buffer.from(
    JSON.stringify({ role: 'Editor-in-Chief', iat: Date.now(), exp: Date.now() + 99999 }),
  ).toString('base64url');
  assert.equal(verifyStaffSessionToken(`${fakePayload}.${parts[1]}`), null);
});

test('Public AI Assistant enforces strict per-client rate cap', () => {
  const client = `test_client_${Date.now()}`;
  for (let i = 0; i < 5; i++) {
    assert.equal(checkAssistantRateLimit(client, 5, 60_000).allowed, true);
  }
  const blocked = checkAssistantRateLimit(client, 5, 60_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
});
