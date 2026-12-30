// Keep browser tests independent of live exchange-rate and Telegram OIDC providers.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomUUID, sign as cryptoSign } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const calls = [];
let activeScans = 0,
  maximumScans = 0;
const fixture = process.env.HOUSIK_RECEIPT_FIXTURE === 'true';

const telegramClientId = '123456789';
const telegramClientSecret = 'fixture-telegram-secret';
const telegramKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const telegramJwk = {
  ...telegramKey.publicKey.export({ format: 'jwk' }),
  kid: 'fixture-tg-key',
  use: 'sig',
  alg: 'RS256'
};
const telegramCodes = new Map();

function signTelegramJwt(issuer, payload) {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: telegramJwk.kid })
  ).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({ iss: issuer, aud: telegramClientId, ...payload })
  ).toString('base64url');
  const signingInput = `${header}.${body}`;
  const sig = cryptoSign('RSA-SHA256', Buffer.from(signingInput), telegramKey.privateKey).toString(
    'base64url'
  );
  return `${signingInput}.${sig}`;
}

function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]
  );
}

function saveCalls() {
  if (fixture) {
    mkdirSync(process.env.HOUSIK_TEST_DIR, { recursive: true });
    writeFileSync(join(process.env.HOUSIK_TEST_DIR, 'provider-calls.json'), JSON.stringify(calls));
    writeFileSync(
      join(process.env.HOUSIK_TEST_DIR, 'provider-stats.json'),
      JSON.stringify({ activeScans, maximumScans })
    );
  }
}
saveCalls();
const provider = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  const issuer = `http://127.0.0.1:${provider.address().port}/telegram`;

  if (url.pathname === '/forecast' || url.pathname === '/archive') {
    const archive = url.pathname === '/archive';
    const start = archive
      ? Date.parse(url.searchParams.get('start_date'))
      : Date.parse(new Date().toISOString().slice(0, 10));
    const end = archive ? Date.parse(url.searchParams.get('end_date')) : start + 3 * 86400000;
    const time = Array.from(
      { length: (end - start) / 3600000 + 24 },
      (_, i) => start / 1000 + i * 3600
    );
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        timezone: 'UTC',
        hourly: {
          time,
          weather_code: time.map((_, i) => {
            if (archive) return i % 24 === 3 ? 3 : 2;
            return (i % 24 === 3 ? [0, 0, 85, 0] : [45, 71, 61, 0])[Math.floor(i / 24)];
          }),
          snowfall: time.map((_, i) => (archive && i % 24 === 3 ? 0.7 : 0)),
          apparent_temperature: time.map((_, i) => {
            if (archive) return i % 24 === 3 ? -9 : 18;
            return (i % 24 === 3 ? [-3, -6, -8, -4] : [-3, 0, 5, -9])[Math.floor(i / 24)];
          }),
          ...(archive
            ? { precipitation: time.map((_, i) => (Math.floor(i / 24) % 4 === 0 ? 1 : 0)) }
            : {
                precipitation_probability: time.map(
                  (_, i) => (i % 24 === 3 ? [5, 0, 65, null] : [5, 0, 70, 45])[Math.floor(i / 24)]
                )
              })
        }
      })
    );
    return;
  }

  if (url.pathname === '/telegram/jwks.json') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ keys: [telegramJwk] }));
    return;
  }

  if (url.pathname.startsWith('/telegram/avatar/') && request.method === 'GET') {
    const seed = Number(url.pathname.replace(/\D+/g, '')) || 1;
    const png = await sharp({
      create: {
        width: 128,
        height: 128,
        channels: 3,
        background: {
          r: 70 + (seed % 110),
          g: 90 + ((seed >> 4) % 100),
          b: 110 + ((seed >> 8) % 100)
        }
      }
    })
      .png()
      .toBuffer();
    response.writeHead(200, { 'content-type': 'image/png' });
    response.end(png);
    return;
  }

  if (url.pathname === '/telegram/auth' && request.method === 'GET') {
    const state = url.searchParams.get('state') || '';
    const redirectUri = url.searchParams.get('redirect_uri') || '';
    const nonce = url.searchParams.get('nonce') || '';
    const challenge = url.searchParams.get('code_challenge') || '';
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html>
      <html><body>
        <h1>Telegram Mock OAuth</h1>
        <form method="POST" action="/telegram/auth">
          <input type="hidden" name="state" value="${escapeHtml(state)}" />
          <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}" />
          <input type="hidden" name="nonce" value="${escapeHtml(nonce)}" />
          <input type="hidden" name="code_challenge" value="${escapeHtml(challenge)}" />
          <label>Telegram ID<input name="telegram_id" required /></label>
          <label>Display name<input name="name" required /></label>
          <button type="submit">Authorize</button>
        </form>
        <a href="${escapeHtml(`${redirectUri}?error=access_denied&state=${encodeURIComponent(state)}`)}">Cancel</a>
      </body></html>`);
    return;
  }

  if (url.pathname === '/telegram/auth' && request.method === 'POST') {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    const code = randomUUID();
    const redirectUri = form.get('redirect_uri') || '';
    const state = form.get('state') || '';
    telegramCodes.set(code, {
      redirectUri,
      nonce: form.get('nonce') || '',
      challenge: form.get('code_challenge') || '',
      telegramId: Number(form.get('telegram_id') || '100001'),
      name: form.get('name') || 'Telegram User'
    });
    const callback = new URL(redirectUri);
    callback.searchParams.set('code', code);
    callback.searchParams.set('state', state);
    response.writeHead(303, { location: callback.toString() });
    response.end();
    return;
  }

  if (url.pathname === '/telegram/token' && request.method === 'POST') {
    const expectedAuth = `Basic ${Buffer.from(`${telegramClientId}:${telegramClientSecret}`).toString('base64')}`;
    if (request.headers.authorization !== expectedAuth) {
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'invalid_client' }));
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    const entry = telegramCodes.get(form.get('code') || '');
    telegramCodes.delete(form.get('code') || '');
    const verifier = form.get('code_verifier') || '';
    const computed = createHash('sha256').update(verifier).digest('base64url');
    if (
      !entry ||
      form.get('grant_type') !== 'authorization_code' ||
      form.get('redirect_uri') !== entry.redirectUri ||
      computed !== entry.challenge
    ) {
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'invalid_grant' }));
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    const idToken = signTelegramJwt(issuer, {
      sub: `tg-sub-${entry.telegramId}`,
      iat: now,
      exp: now + 3600,
      nonce: entry.nonce,
      id: entry.telegramId,
      name: entry.name,
      picture: `${issuer}/avatar/${entry.telegramId}.png`
    });
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        access_token: randomUUID(),
        token_type: 'Bearer',
        expires_in: 3600,
        id_token: idToken
      })
    );
    return;
  }

  if (url.pathname === '/search' && request.method === 'GET' && fixture) {
    const q = url.searchParams.get('q') || '';
    const base = `http://127.0.0.1:${provider.address().port}`;
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        results: q
          ? [
              {
                img_src: `${base}/product-img/coffee.png`,
                thumbnail_src: `${base}/product-img/coffee.png`,
                resolution: '200×200'
              }
            ]
          : []
      })
    );
    return;
  }

  if (url.pathname === '/product-img/coffee.png' && request.method === 'GET' && fixture) {
    const png = await sharp({
      create: { width: 160, height: 160, channels: 3, background: { r: 120, g: 72, b: 42 } }
    })
      .png()
      .toBuffer();
    response.writeHead(200, { 'content-type': 'image/png' });
    response.end(png);
    return;
  }

  if (request.url === '/responses' && fixture) {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    calls.push(body);
    activeScans++;
    maximumScans = Math.max(maximumScans, activeScans);
    saveCalls();
    const content = body.input[0].content[0];
    const bytes = Buffer.from((content.image_url || content.file_data).split(',')[1], 'base64');
    const failed = bytes.toString().endsWith('fail');
    const empty = bytes.toString().endsWith('empty');
    await new Promise((resolve) =>
      setTimeout(resolve, failed || bytes.toString().includes('parallel-') ? 1800 : 650)
    );
    activeScans--;
    saveCalls();
    response.writeHead(failed ? 503 : 200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify(
        failed
          ? { error: 'fixture upstream unavailable' }
          : {
              output: [
                {
                  content: [
                    {
                      type: 'output_text',
                      text: JSON.stringify({
                        products: empty
                          ? []
                          : [
                              {
                                name: 'Káva zrnková 250g',
                                translated_name: 'Scanned coffee',
                                search_query: 'Kava zrnkova 250g',
                                amount: 125,
                                currency: bytes.toString().endsWith('unknown') ? null : 'EUR'
                              }
                            ]
                      })
                    }
                  ]
                }
              ]
            }
      )
    );
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ date: '2026-11-11', base: 'EUR', quote: 'CZK', rate: 25 }));
});
await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
const providerBase = `http://127.0.0.1:${provider.address().port}`;
const env = {
  ...process.env,
  ...(process.env.HOUSIK_GOOGLE_PHOTOS_FIXTURE === 'true'
    ? {
        NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import=${new URL('./google-photos-provider.mjs', import.meta.url).pathname}`
      }
    : {}),
  EXCHANGE_RATE_URL: `${providerBase}/rate`,
  FORECAST_URL: `${providerBase}/forecast`,
  WEATHER_ARCHIVE_URL: `${providerBase}/archive`,
  TELEGRAM_CLIENT_ID: telegramClientId,
  TELEGRAM_CLIENT_SECRET: telegramClientSecret,
  TELEGRAM_OAUTH_AUTH_URL: `${providerBase}/telegram/auth`,
  TELEGRAM_OAUTH_TOKEN_URL: `${providerBase}/telegram/token`,
  TELEGRAM_OAUTH_JWKS_URL: `${providerBase}/telegram/jwks.json`,
  TELEGRAM_OAUTH_ISSUER: `${providerBase}/telegram`,
  ...(fixture
    ? {
        OPENAI_API_KEY: 'fixture-key',
        OPENAI_MODEL: 'fixture-model',
        RECEIPT_OPENAI_MODEL: 'fixture-model',
        OPENAI_RESPONSES_URL: `${providerBase}/responses`,
        SEARXNG_URL: providerBase
      }
    : {})
};
let child;
function run(args) {
  return new Promise((resolve) => {
    child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', ...args], {
      env,
      stdio: 'inherit'
    });
    child.on('error', () => resolve(1));
    child.on('exit', (code) => resolve(code ?? 1));
  });
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    child?.kill(signal);
    provider.close();
  });
}
let code = 0;
const production = process.argv.includes('--production');
if (production) code = await run(['build']);
if (!code)
  code = await run([
    production ? 'preview' : 'dev',
    '--host',
    '127.0.0.1',
    '--port',
    process.env.HOUSIK_E2E_PORT || '5180',
    '--strictPort'
  ]);
provider.close();
process.exitCode = code;
