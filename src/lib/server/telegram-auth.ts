import {
  createHash,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify as cryptoVerify,
  type JsonWebKey
} from 'node:crypto';
import type Database from 'better-sqlite3';

export const INITIAL_TELEGRAM_IDS: Record<string, string> = {
  'artem (kit)': '849670500',
  vadimchik: '393063752',
  hanna: '485198265',
  inessa: '788162323',
  ilia: '956658357',
  daria: '300050401',
  'яўгеній звяздоў': '451151806',
  grigorii: '278204147',
  azat: '844314802'
};

export const AUTH_ERRORS: Record<string, string> = {
  cancelled: 'Telegram sign-in was cancelled.',
  expired: 'Sign-in expired. Try again.',
  failed: 'Could not sign in with Telegram. Try again.',
  not_configured: 'Telegram sign-in is not configured.'
};

export type TelegramProfile = {
  telegramId: string;
  name: string;
  picture?: string;
};

export class TelegramAuthError extends Error {
  code: keyof typeof AUTH_ERRORS;
  nextPath: string;
  constructor(code: keyof typeof AUTH_ERRORS, message?: string, nextPath = '/') {
    super(message || AUTH_ERRORS[code]);
    this.code = code;
    this.nextPath = sanitizeNextPath(nextPath);
  }
}

export type TelegramOAuthConfig = {
  db: Database.Database;
  clientId: string;
  clientSecret: string;
  authUrl?: string;
  tokenUrl?: string;
  jwksUrl?: string;
  issuer?: string;
  fetcher?: typeof fetch;
  now?: () => number;
};

const STATE_TTL_MS = 10 * 60_000;
const JWKS_TTL_MS = 60 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const CLOCK_SKEW_SECONDS = 60;

const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');
const sha256Base64Url = (value: string) => createHash('sha256').update(value).digest('base64url');

function safeEqualHex(a: string, b: string) {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

export function sanitizeNextPath(raw: string | null | undefined) {
  const value = (raw || '').trim();
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return '/';
  }
  return value;
}

export function authErrorMessage(code: string | null | undefined) {
  if (!code) return '';
  return AUTH_ERRORS[code] || '';
}

export function migrateTelegramAuth(db: Database.Database) {
  const userColumns = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  const memberColumns = db.prepare('PRAGMA table_info(members)').all() as { name: string }[];
  const hasTelegramId = userColumns.some((column) => column.name === 'telegram_id');
  const hasMemberUserId = memberColumns.some((column) => column.name === 'user_id');

  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS telegram_oauth_states (
        state_hash TEXT PRIMARY KEY,
        browser_hash TEXT NOT NULL,
        verifier TEXT NOT NULL,
        nonce TEXT NOT NULL,
        next_path TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
    `);

    if (!hasTelegramId) {
      db.exec('ALTER TABLE users ADD COLUMN telegram_id TEXT');
      db.exec(
        'CREATE UNIQUE INDEX IF NOT EXISTS users_telegram_id ON users(telegram_id) WHERE telegram_id IS NOT NULL'
      );
      const mapUser = db.prepare(
        `UPDATE users SET telegram_id=? WHERE username=? COLLATE NOCASE AND telegram_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM users WHERE telegram_id=?)`
      );
      for (const [legacyUsername, telegramId] of Object.entries(INITIAL_TELEGRAM_IDS)) {
        mapUser.run(telegramId, legacyUsername, telegramId);
      }
      db.exec("UPDATE users SET password=''");
      db.exec('DELETE FROM sessions');
    } else {
      db.exec(
        'CREATE UNIQUE INDEX IF NOT EXISTS users_telegram_id ON users(telegram_id) WHERE telegram_id IS NOT NULL'
      );
    }

    if (!hasMemberUserId) {
      db.exec('ALTER TABLE members ADD COLUMN user_id TEXT REFERENCES users(id)');
      db.exec(
        `UPDATE members
         SET user_id = (SELECT u.id FROM users u WHERE u.username = members.username COLLATE NOCASE)
         WHERE user_id IS NULL`
      );
    }
    db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS members_trip_user ON members(trip_id, user_id) WHERE user_id IS NOT NULL'
    );
  })();
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch {
    throw new TelegramAuthError('failed', 'Invalid Telegram ID token.');
  }
}

function extractTelegramName(payload: Record<string, unknown>, telegramId: string) {
  const direct = typeof payload.name === 'string' ? payload.name.trim() : '';
  if (direct) return direct.slice(0, 60);
  const combined = [payload.given_name, payload.family_name]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map((value) => value.trim())
    .join(' ');
  if (combined) return combined.slice(0, 60);
  const preferred =
    typeof payload.preferred_username === 'string' ? payload.preferred_username.trim() : '';
  if (preferred) return preferred.slice(0, 60);
  return `Telegram ${telegramId}`;
}

function extractTelegramId(payload: Record<string, unknown>) {
  const raw = payload.id;
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return String(raw);
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return raw.trim();
  throw new TelegramAuthError('failed', 'Telegram ID token did not include a user ID.');
}

function verifyJwtSignature(
  alg: string,
  signingInput: string,
  signature: Buffer,
  jwk: JsonWebKey
): boolean {
  const key = createPublicKey({ key: jwk, format: 'jwk' });
  const data = Buffer.from(signingInput, 'utf8');
  if (alg === 'RS256') {
    return cryptoVerify('RSA-SHA256', data, key, signature);
  }
  if (alg === 'ES256') {
    return cryptoVerify('SHA256', data, { key, dsaEncoding: 'ieee-p1363' }, signature);
  }
  return false;
}

export function createTelegramOAuth(config: TelegramOAuthConfig) {
  const authUrl = (config.authUrl || 'https://oauth.telegram.org/auth').trim();
  const tokenUrl = (config.tokenUrl || 'https://oauth.telegram.org/token').trim();
  const jwksUrl = (config.jwksUrl || 'https://oauth.telegram.org/.well-known/jwks.json').trim();
  const issuer = (config.issuer || 'https://oauth.telegram.org').trim();
  const fetcher = config.fetcher || fetch;
  const now = config.now || (() => Date.now());
  const clientId = config.clientId.trim();
  const clientSecret = config.clientSecret.trim();

  let cachedJwks: {
    keys: (JsonWebKey & { kid?: string; use?: string })[];
    expiresAt: number;
  } | null = null;

  async function loadJwks(forceRefresh = false) {
    if (!forceRefresh && cachedJwks && cachedJwks.expiresAt > now()) {
      return cachedJwks.keys;
    }
    let response: Response;
    try {
      response = await fetcher(jwksUrl, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch {
      throw new TelegramAuthError('failed', 'Could not reach Telegram signing keys.');
    }
    if (!response.ok) {
      throw new TelegramAuthError('failed', 'Could not load Telegram signing keys.');
    }
    const body = (await response.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys)) {
      throw new TelegramAuthError('failed', 'Invalid Telegram JWKS response.');
    }
    const keys = body.keys.filter(
      (item): item is JsonWebKey & { kid?: string; use?: string } =>
        !!item && typeof item === 'object'
    );
    cachedJwks = { keys, expiresAt: now() + JWKS_TTL_MS };
    return keys;
  }

  async function verifyIdToken(idToken: string, expectedNonce: string): Promise<TelegramProfile> {
    const parts = idToken.split('.');
    if (parts.length !== 3) throw new TelegramAuthError('failed', 'Malformed Telegram ID token.');

    const header = decodeBase64UrlJson(parts[0]);
    const payload = decodeBase64UrlJson(parts[1]);
    const alg = typeof header.alg === 'string' ? header.alg : '';
    if (alg !== 'RS256' && alg !== 'ES256') {
      throw new TelegramAuthError('failed', 'Unsupported Telegram token signature algorithm.');
    }

    const kid = typeof header.kid === 'string' ? header.kid : undefined;
    let keys = await loadJwks(false);
    let candidates = kid ? keys.filter((key) => key.kid === kid) : keys;
    if (!candidates.length && kid) {
      keys = await loadJwks(true);
      candidates = keys.filter((key) => key.kid === kid);
    }
    if (!candidates.length) {
      throw new TelegramAuthError('failed', 'No matching Telegram signing key found.');
    }

    const signingInput = `${parts[0]}.${parts[1]}`;
    const signature = Buffer.from(parts[2], 'base64url');
    const valid = candidates.some((jwk) => {
      try {
        return verifyJwtSignature(alg, signingInput, signature, jwk);
      } catch {
        return false;
      }
    });
    if (!valid) throw new TelegramAuthError('failed', 'Invalid Telegram ID token signature.');

    if (payload.iss !== issuer) {
      throw new TelegramAuthError('failed', 'Unexpected Telegram token issuer.');
    }
    const aud = payload.aud;
    const audValid =
      aud === clientId || (Array.isArray(aud) && aud.some((entry) => entry === clientId));
    if (!audValid) {
      throw new TelegramAuthError('failed', 'Unexpected Telegram token audience.');
    }

    const nowSeconds = Math.floor(now() / 1000);
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
      throw new TelegramAuthError('failed', 'Missing Telegram token expiration.');
    }
    if (payload.exp + CLOCK_SKEW_SECONDS <= nowSeconds) {
      throw new TelegramAuthError('expired', 'Telegram sign-in token expired.');
    }
    if (
      typeof payload.iat === 'number' &&
      Number.isFinite(payload.iat) &&
      payload.iat - CLOCK_SKEW_SECONDS > nowSeconds
    ) {
      throw new TelegramAuthError('failed', 'Telegram token issued in the future.');
    }
    if (payload.nonce !== undefined && payload.nonce !== expectedNonce) {
      throw new TelegramAuthError('failed', 'Telegram token nonce mismatch.');
    }

    const telegramId = extractTelegramId(payload);
    const picture =
      typeof payload.picture === 'string' && payload.picture.trim()
        ? payload.picture.trim()
        : undefined;
    return {
      telegramId,
      name: extractTelegramName(payload, telegramId),
      ...(picture ? { picture } : {})
    };
  }

  return {
    configured: Boolean(clientId && clientSecret),
    start(origin: string, nextPathRaw?: string | null) {
      if (!clientId || !clientSecret) {
        throw new TelegramAuthError('not_configured');
      }
      const nextPath = sanitizeNextPath(nextPathRaw);
      const redirectUri = new URL('/auth/telegram/callback', origin).toString();
      const state = randomBytes(32).toString('base64url');
      const nonce = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const browserToken = randomBytes(32).toString('hex');
      const currentTime = now();

      config.db.transaction(() => {
        config.db
          .prepare('DELETE FROM telegram_oauth_states WHERE expires_at <= ?')
          .run(currentTime);
        config.db
          .prepare(
            'INSERT INTO telegram_oauth_states(state_hash,browser_hash,verifier,nonce,next_path,redirect_uri,expires_at) VALUES(?,?,?,?,?,?,?)'
          )
          .run(
            sha256Hex(state),
            sha256Hex(browserToken),
            verifier,
            nonce,
            nextPath,
            redirectUri,
            currentTime + STATE_TTL_MS
          );
      })();

      const url = new URL(authUrl);
      url.searchParams.set('client_id', clientId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', 'openid profile');
      url.searchParams.set('state', state);
      url.searchParams.set('nonce', nonce);
      url.searchParams.set('code_challenge', sha256Base64Url(verifier));
      url.searchParams.set('code_challenge_method', 'S256');

      return { url: url.toString(), browserToken };
    },
    async callback(params: {
      state: string;
      browserToken: string;
      code: string;
      oauthError: string;
    }): Promise<{ profile: TelegramProfile; nextPath: string }> {
      if (!clientId || !clientSecret) {
        throw new TelegramAuthError('not_configured');
      }
      if (!params.state || !params.browserToken) {
        throw new TelegramAuthError('expired');
      }
      const stateHash = sha256Hex(params.state);
      const row = config.db.transaction(() => {
        const saved = config.db
          .prepare(
            'SELECT browser_hash,verifier,nonce,next_path,redirect_uri,expires_at FROM telegram_oauth_states WHERE state_hash=?'
          )
          .get(stateHash) as
          | {
              browser_hash: string;
              verifier: string;
              nonce: string;
              next_path: string;
              redirect_uri: string;
              expires_at: number;
            }
          | undefined;
        if (saved) {
          config.db.prepare('DELETE FROM telegram_oauth_states WHERE state_hash=?').run(stateHash);
        }
        return saved;
      })();

      if (!row || row.expires_at <= now()) {
        throw new TelegramAuthError('expired');
      }
      if (!safeEqualHex(row.browser_hash, sha256Hex(params.browserToken))) {
        throw new TelegramAuthError('expired');
      }
      if (params.oauthError) {
        throw new TelegramAuthError(
          params.oauthError === 'access_denied' ? 'cancelled' : 'failed',
          undefined,
          row.next_path
        );
      }
      if (!params.code) {
        throw new TelegramAuthError('failed', undefined, row.next_path);
      }

      const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.code,
        redirect_uri: row.redirect_uri,
        client_id: clientId,
        code_verifier: row.verifier
      });

      let response: Response;
      try {
        response = await fetcher(tokenUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            authorization: `Basic ${basicAuth}`
          },
          body,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
      } catch {
        throw new TelegramAuthError('failed', 'Could not reach Telegram token endpoint.');
      }

      if (!response.ok) {
        throw new TelegramAuthError('failed', 'Telegram rejected the authorization code.');
      }

      const tokenBody = (await response.json()) as { id_token?: unknown };
      if (typeof tokenBody.id_token !== 'string' || !tokenBody.id_token) {
        throw new TelegramAuthError('failed', 'Telegram response did not include an ID token.');
      }

      const profile = await verifyIdToken(tokenBody.id_token, row.nonce);
      return { profile, nextPath: sanitizeNextPath(row.next_path) };
    }
  };
}
