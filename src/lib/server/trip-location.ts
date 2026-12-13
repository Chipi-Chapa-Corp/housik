import type Database from 'better-sqlite3';
import { detectMapProvider, extractMapTarget, isShortMapUrl } from '#lib/location-links.ts';

const MAX_HOPS = 5;
const RESOLVE_TIMEOUT_MS = 3000;

const ALLOWED_REDIRECT_HOSTS = [
  /^maps\.app\.goo\.gl$/,
  /^goo\.gl$/,
  /^(?:[a-z0-9-]+\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/,
  /^(?:[a-z0-9-]+\.)?mapy\.(?:cz|com)$/
];

function isAllowedRedirectUrl(rawUrl: string): URL | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase();
    if (!ALLOWED_REDIRECT_HOSTS.some((pattern) => pattern.test(host))) return null;
    return url;
  } catch {
    return null;
  }
}

function unwrapConsentUrl(url: URL): string | null {
  if (!/^consent\.google\.[a-z]{2,3}(?:\.[a-z]{2})?$/i.test(url.hostname)) return null;
  const target = url.searchParams.get('continue');
  if (!target) return null;
  return isAllowedRedirectUrl(target) ? target : null;
}

export function migrateTripLocation(db: Database.Database) {
  const columns = db.prepare('PRAGMA table_info(trips)').all() as { name: string }[];
  const has = (name: string) => columns.some((column) => column.name === name);
  const hadLocation = has('location_url');
  const needsMigration =
    !hadLocation || !has('posting_url') || !has('location_resolved_url') || !has('address');
  if (!needsMigration) return;

  db.transaction(() => {
    if (!hadLocation) {
      db.exec("ALTER TABLE trips ADD COLUMN location_url TEXT NOT NULL DEFAULT ''");
    }
    if (!has('posting_url')) {
      db.exec("ALTER TABLE trips ADD COLUMN posting_url TEXT NOT NULL DEFAULT ''");
      if (hadLocation) {
        db.exec("UPDATE trips SET posting_url = location_url, location_url = ''");
      }
    }
    if (!has('location_resolved_url')) {
      db.exec("ALTER TABLE trips ADD COLUMN location_resolved_url TEXT NOT NULL DEFAULT ''");
    }
    if (!has('address')) {
      db.exec("ALTER TABLE trips ADD COLUMN address TEXT NOT NULL DEFAULT ''");
    }
  })();
}

export async function resolveMapLocationUrl(
  rawUrl: string,
  fetcher: typeof fetch = fetch
): Promise<string> {
  if (!isShortMapUrl(rawUrl)) return '';

  const provider = detectMapProvider(rawUrl);
  if (provider === 'generic') return '';

  let current = rawUrl.trim();
  let bestResolved = '';

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const parsed = isAllowedRedirectUrl(current);
    if (!parsed) break;

    const unwrapped = unwrapConsentUrl(parsed);
    if (unwrapped) {
      current = unwrapped;
      const target = extractMapTarget(current, provider);
      if (target.coords) return current;
      if (target.query) bestResolved = current;
      continue;
    }

    let response: Response;
    try {
      response = await fetcher(current, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
        headers: { 'user-agent': 'Housik/1.0' }
      });
    } catch {
      break;
    }

    const location = response.headers.get('location');
    await response.body?.cancel().catch(() => {});
    if (response.status < 300 || response.status >= 400 || !location) break;

    let next: string;
    try {
      next = new URL(location, current).toString();
    } catch {
      break;
    }

    const nextParsed = isAllowedRedirectUrl(next);
    if (!nextParsed) break;

    const candidate = unwrapConsentUrl(nextParsed) || next;
    current = candidate;

    const target = extractMapTarget(candidate, provider);
    if (target.coords) return candidate;
    if (target.query || detectMapProvider(candidate) === provider) {
      bestResolved = candidate;
    }
  }

  return bestResolved;
}
