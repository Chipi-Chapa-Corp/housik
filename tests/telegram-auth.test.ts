import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import Database from 'better-sqlite3';
import {
  avatarUrl,
  isAllowedAvatarUrl,
  migrateAvatars,
  readAvatarFile,
  syncUserAvatar
} from '../src/lib/server/avatars';
import {
  createTelegramOAuth,
  INITIAL_TELEGRAM_IDS,
  migrateTelegramAuth,
  sanitizeNextPath,
  TelegramAuthError
} from '../src/lib/server/telegram-auth';

function signJwt(
  alg: 'RS256' | 'ES256',
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'],
  header: Record<string, unknown>,
  payload: Record<string, unknown>
) {
  const encodedHeader = Buffer.from(JSON.stringify({ alg, typ: 'JWT', ...header })).toString(
    'base64url'
  );
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature =
    alg === 'RS256'
      ? cryptoSign('RSA-SHA256', Buffer.from(signingInput), privateKey)
      : cryptoSign('SHA256', Buffer.from(signingInput), {
          key: privateKey,
          dsaEncoding: 'ieee-p1363'
        });
  return `${signingInput}.${signature.toString('base64url')}`;
}

test('sanitizeNextPath keeps relative paths and blocks open redirects', () => {
  assert.equal(sanitizeNextPath('/trip/123'), '/trip/123');
  assert.equal(sanitizeNextPath('/trip/123?tab=home'), '/trip/123?tab=home');
  assert.equal(sanitizeNextPath('https://evil.example/trip/123'), '/');
  assert.equal(sanitizeNextPath('//evil.example/trip/123'), '/');
  assert.equal(sanitizeNextPath('/\\evil.example'), '/');
  assert.equal(sanitizeNextPath(''), '/');
});

test('migrateTelegramAuth maps all nine production users, links members, clears legacy sessions, and is idempotent', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password TEXT NOT NULL,
        name TEXT NOT NULL
      );
      CREATE TABLE trips (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        owner_id TEXT NOT NULL REFERENCES users(id)
      );
      CREATE TABLE members (
        id TEXT PRIMARY KEY,
        trip_id TEXT NOT NULL REFERENCES trips(id),
        name TEXT NOT NULL,
        username TEXT NOT NULL COLLATE NOCASE,
        color INTEGER NOT NULL DEFAULT 0,
        UNIQUE(trip_id, username)
      );
      CREATE TABLE sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id)
      );
    `);

    let index = 0;
    for (const username of Object.keys(INITIAL_TELEGRAM_IDS)) {
      index += 1;
      db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(
        `u-${index}`,
        username,
        'salt:legacyhash',
        username
      );
    }
    db.prepare('INSERT INTO trips VALUES(?,?,?)').run('trip-1', 'Domik', 'u-1');
    db.prepare('INSERT INTO members VALUES(?,?,?,?,?)').run(
      'm-1',
      'trip-1',
      'Artem (Kit)',
      'artem (kit)',
      0
    );
    db.prepare('INSERT INTO members VALUES(?,?,?,?,?)').run(
      'm-2',
      'trip-1',
      'Kseniia',
      'kseniia',
      1
    );
    db.prepare('INSERT INTO sessions VALUES(?,?)').run('old-token', 'u-1');

    migrateTelegramAuth(db);

    for (const [username, expectedTelegramId] of Object.entries(INITIAL_TELEGRAM_IDS)) {
      const row = db
        .prepare('SELECT telegram_id, password FROM users WHERE username=? COLLATE NOCASE')
        .get(username) as { telegram_id: string; password: string };
      assert.equal(row.telegram_id, expectedTelegramId);
      assert.equal(row.password, '');
    }

    assert.deepEqual(db.prepare('SELECT id, user_id FROM members ORDER BY id').all(), [
      { id: 'm-1', user_id: 'u-1' },
      { id: 'm-2', user_id: null }
    ]);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n, 0);

    db.prepare('INSERT INTO sessions VALUES(?,?)').run('new-tg-session', 'u-1');
    migrateTelegramAuth(db);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n, 1);
  } finally {
    db.close();
  }
});

test('Telegram OIDC verifies PKCE, Basic auth, RS256/ES256 signatures, claims, rotation, CSRF and replay protection', async () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE, password TEXT, name TEXT);
      CREATE TABLE members (id TEXT PRIMARY KEY, trip_id TEXT, name TEXT, username TEXT, color INTEGER);
      CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id TEXT);
    `);
    migrateTelegramAuth(db);

    const rsa1 = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const ec2 = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk1 = {
      ...rsa1.publicKey.export({ format: 'jwk' }),
      kid: 'k1',
      use: 'sig',
      alg: 'RS256'
    };
    const jwk2 = {
      ...ec2.publicKey.export({ format: 'jwk' }),
      kid: 'k2',
      use: 'sig',
      alg: 'ES256'
    };
    let activeKeys: Record<string, unknown>[] = [jwk1];
    let nowMs = 1_700_000_000_000;
    let nextIdToken = '';
    let lastChallenge = '';

    const oauth = createTelegramOAuth({
      db,
      clientId: '999000111',
      clientSecret: 'super-secret',
      authUrl: 'https://oauth.telegram.org/auth',
      tokenUrl: 'https://oauth.telegram.org/token',
      jwksUrl: 'https://oauth.telegram.org/.well-known/jwks.json',
      issuer: 'https://oauth.telegram.org',
      now: () => nowMs,
      fetcher: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/jwks.json')) {
          return new Response(JSON.stringify({ keys: activeKeys }), { status: 200 });
        }
        if (url.endsWith('/token')) {
          const headers = new Headers(init?.headers);
          assert.equal(
            headers.get('authorization'),
            `Basic ${Buffer.from('999000111:super-secret').toString('base64')}`
          );
          const form = new URLSearchParams(String(init?.body));
          assert.equal(form.get('grant_type'), 'authorization_code');
          assert.equal(form.get('client_id'), '999000111');
          assert.equal(
            createHash('sha256').update(form.get('code_verifier')!).digest('base64url'),
            lastChallenge
          );
          return new Response(JSON.stringify({ id_token: nextIdToken }), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }
    });

    const start1 = oauth.start('https://housik.example', '/trip/abc');
    const authUrl = new URL(start1.url);
    assert.equal(authUrl.origin, 'https://oauth.telegram.org');
    assert.equal(authUrl.searchParams.get('scope'), 'openid profile');
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(
      authUrl.searchParams.get('redirect_uri'),
      'https://housik.example/auth/telegram/callback'
    );
    lastChallenge = authUrl.searchParams.get('code_challenge')!;
    const state1 = authUrl.searchParams.get('state')!;
    const nonce1 = authUrl.searchParams.get('nonce')!;

    nextIdToken = signJwt(
      'RS256',
      rsa1.privateKey,
      { kid: 'k1' },
      {
        iss: 'https://oauth.telegram.org',
        aud: '999000111',
        sub: 'opaque-sub-1',
        iat: Math.floor(nowMs / 1000),
        exp: Math.floor(nowMs / 1000) + 300,
        nonce: nonce1,
        id: 849670500,
        name: 'Artem Kit',
        preferred_username: 'kitkat',
        picture: 'https://cdn4.telesco.pe/file/avatar.jpg'
      }
    );

    const callback1 = await oauth.callback({
      state: state1,
      browserToken: start1.browserToken,
      code: 'auth-code-1',
      oauthError: ''
    });
    assert.deepEqual(callback1, {
      profile: {
        telegramId: '849670500',
        name: 'Artem Kit',
        picture: 'https://cdn4.telesco.pe/file/avatar.jpg'
      },
      nextPath: '/trip/abc'
    });

    // Replay of the same state is rejected.
    await assert.rejects(
      oauth.callback({
        state: state1,
        browserToken: start1.browserToken,
        code: 'auth-code-1',
        oauthError: ''
      }),
      (err: unknown) => err instanceof TelegramAuthError && err.code === 'expired'
    );

    // Key rotation with ES256 refreshes JWKS automatically.
    activeKeys = [jwk2];
    const start2 = oauth.start('https://housik.example', '/');
    const auth2 = new URL(start2.url);
    lastChallenge = auth2.searchParams.get('code_challenge')!;
    nextIdToken = signJwt(
      'ES256',
      ec2.privateKey,
      { kid: 'k2' },
      {
        iss: 'https://oauth.telegram.org',
        aud: '999000111',
        sub: 'opaque-sub-2',
        iat: Math.floor(nowMs / 1000),
        exp: Math.floor(nowMs / 1000) + 300,
        nonce: auth2.searchParams.get('nonce')!,
        id: 393063752,
        given_name: 'Vadim',
        family_name: 'K'
      }
    );
    const callback2 = await oauth.callback({
      state: auth2.searchParams.get('state')!,
      browserToken: start2.browserToken,
      code: 'auth-code-2',
      oauthError: ''
    });
    assert.deepEqual(callback2, {
      profile: { telegramId: '393063752', name: 'Vadim K' },
      nextPath: '/'
    });

    // Wrong browser cookie rejects login CSRF.
    const start3 = oauth.start('https://housik.example', '/');
    const auth3 = new URL(start3.url);
    await assert.rejects(
      oauth.callback({
        state: auth3.searchParams.get('state')!,
        browserToken: 'wrong-browser-cookie',
        code: 'auth-code-3',
        oauthError: ''
      }),
      (err: unknown) => err instanceof TelegramAuthError && err.code === 'expired'
    );

    // User cancellation preserves nextPath.
    const start4 = oauth.start('https://housik.example', '/trip/xyz');
    const auth4 = new URL(start4.url);
    await assert.rejects(
      oauth.callback({
        state: auth4.searchParams.get('state')!,
        browserToken: start4.browserToken,
        code: '',
        oauthError: 'access_denied'
      }),
      (err: unknown) =>
        err instanceof TelegramAuthError && err.code === 'cancelled' && err.nextPath === '/trip/xyz'
    );

    // Wrong audience is rejected.
    const start5 = oauth.start('https://housik.example', '/');
    const auth5 = new URL(start5.url);
    lastChallenge = auth5.searchParams.get('code_challenge')!;
    nextIdToken = signJwt(
      'ES256',
      ec2.privateKey,
      { kid: 'k2' },
      {
        iss: 'https://oauth.telegram.org',
        aud: 'wrong-bot-id',
        sub: 'opaque',
        iat: Math.floor(nowMs / 1000),
        exp: Math.floor(nowMs / 1000) + 300,
        nonce: auth5.searchParams.get('nonce')!,
        id: 12345,
        name: 'Bad Aud'
      }
    );
    await assert.rejects(
      oauth.callback({
        state: auth5.searchParams.get('state')!,
        browserToken: start5.browserToken,
        code: 'auth-code-5',
        oauthError: ''
      }),
      (err: unknown) => err instanceof TelegramAuthError && err.code === 'failed'
    );
  } finally {
    db.close();
  }
});

test('syncUserAvatar validates Telegram hosts, resizes to 96x96 WebP, versions by hash, and clears removed avatars', async () => {
  assert.equal(isAllowedAvatarUrl('https://cdn4.telesco.pe/file/abc.jpg'), true);
  assert.equal(isAllowedAvatarUrl('https://t.me/i/userpic/320/test.jpg'), true);
  assert.equal(isAllowedAvatarUrl('http://cdn4.telesco.pe/file/abc.jpg'), false);
  assert.equal(isAllowedAvatarUrl('https://evil.example/avatar.jpg'), false);
  assert.equal(
    isAllowedAvatarUrl(
      'http://127.0.0.1:4555/telegram/avatar/1.png',
      'http://127.0.0.1:4555/telegram'
    ),
    true
  );

  const dir = mkdtempSync(join(tmpdir(), 'housik-avatars-'));
  const db = new Database(':memory:');
  try {
    db.exec(
      "CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT); INSERT INTO users VALUES ('u1', 'Artem');"
    );
    migrateAvatars(db);

    const png = await sharp({
      create: { width: 200, height: 120, channels: 3, background: { r: 64, g: 120, b: 180 } }
    })
      .png()
      .toBuffer();

    const version = await syncUserAvatar({
      db,
      dir,
      userId: 'u1',
      pictureUrl: 'https://cdn4.telesco.pe/file/artem.png',
      fetcher: async () =>
        new Response(new Uint8Array(png), { status: 200, headers: { 'content-type': 'image/png' } })
    });
    assert.match(version, /^[a-f0-9]{12}$/);
    assert.equal(avatarUrl('u1', version), `/avatar/u1?v=${version}`);

    const saved = readAvatarFile(dir, 'u1');
    assert.ok(saved);
    const meta = await sharp(saved).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, 96);
    assert.equal(meta.height, 96);

    // Unsafe URLs are ignored and keep the existing cached avatar.
    const kept = await syncUserAvatar({
      db,
      dir,
      userId: 'u1',
      pictureUrl: 'http://127.0.0.1:8080/internal.png',
      fetcher: async () => {
        throw new Error('Should not fetch disallowed URL');
      }
    });
    assert.equal(kept, version);

    // Clearing the Telegram photo removes the cached file and clears avatar_version.
    const cleared = await syncUserAvatar({ db, dir, userId: 'u1', pictureUrl: undefined });
    assert.equal(cleared, '');
    assert.equal(readAvatarFile(dir, 'u1'), null);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
