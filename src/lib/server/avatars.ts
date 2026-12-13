import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import sharp from 'sharp';
import type Database from 'better-sqlite3';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const AVATAR_TIMEOUT_MS = 5000;
const AVATAR_SIZE = 96;

const TELEGRAM_AVATAR_HOSTS = [
  /^(?:[a-z0-9-]+\.)?telesco\.pe$/,
  /^(?:[a-z0-9-]+\.)?t\.me$/,
  /^(?:[a-z0-9-]+\.)?telegram\.org$/,
  /^(?:[a-z0-9-]+\.)?telegram-cdn\.org$/
];

export function avatarUrl(userId: string | null | undefined, version: string | null | undefined) {
  return userId && version ? `/avatar/${userId}?v=${version}` : '';
}

export function avatarDirectory(databasePath: string) {
  return join(dirname(resolve(databasePath)), 'avatars');
}

export function isAllowedAvatarUrl(rawUrl: string, extraOrigin?: string) {
  try {
    const url = new URL(rawUrl.trim());
    if (extraOrigin) {
      try {
        const allowed = new URL(extraOrigin);
        if (
          url.origin === allowed.origin &&
          (url.protocol === 'http:' || url.protocol === 'https:')
        ) {
          return true;
        }
      } catch {
        // Ignore invalid override origin.
      }
    }
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return TELEGRAM_AVATAR_HOSTS.some((pattern) => pattern.test(host));
  } catch {
    return false;
  }
}

export function migrateAvatars(db: Database.Database) {
  const columns = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  if (!columns.some((column) => column.name === 'avatar_version')) {
    db.exec("ALTER TABLE users ADD COLUMN avatar_version TEXT NOT NULL DEFAULT ''");
  }
}

async function readBoundedBytes(response: Response): Promise<Buffer | null> {
  const lengthHeader = Number(response.headers.get('content-length'));
  if (Number.isFinite(lengthHeader) && lengthHeader > MAX_AVATAR_BYTES) return null;
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_AVATAR_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function syncUserAvatar(options: {
  db: Database.Database;
  dir: string;
  userId: string;
  pictureUrl?: string;
  extraOrigin?: string;
  fetcher?: typeof fetch;
}): Promise<string> {
  const { db, dir, userId, pictureUrl, extraOrigin } = options;
  const fetcher = options.fetcher || fetch;
  const filePath = join(dir, `${userId}.webp`);

  if (!pictureUrl) {
    db.prepare("UPDATE users SET avatar_version='' WHERE id=?").run(userId);
    rmSync(filePath, { force: true });
    return '';
  }

  if (!isAllowedAvatarUrl(pictureUrl, extraOrigin)) {
    return (
      (
        db.prepare('SELECT avatar_version FROM users WHERE id=?').get(userId) as
          { avatar_version: string } | undefined
      )?.avatar_version || ''
    );
  }

  try {
    const response = await fetcher(pictureUrl, {
      signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS),
      headers: { 'user-agent': 'Housik/1.0' }
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.startsWith('image/')) {
      throw new Error('Unexpected avatar content type.');
    }
    const raw = await readBoundedBytes(response);
    if (!raw || !raw.length) throw new Error('Empty avatar.');
    const webp = await sharp(raw)
      .rotate()
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: 'cover' })
      .webp({ quality: 82 })
      .toBuffer();
    const version = createHash('sha256').update(webp).digest('hex').slice(0, 12);

    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tempPath, webp, { mode: 0o600 });
    renameSync(tempPath, filePath);
    chmodSync(filePath, 0o600);
    db.prepare('UPDATE users SET avatar_version=? WHERE id=?').run(version, userId);
    return version;
  } catch {
    return (
      (
        db.prepare('SELECT avatar_version FROM users WHERE id=?').get(userId) as
          { avatar_version: string } | undefined
      )?.avatar_version || ''
    );
  }
}

export function readAvatarFile(dir: string, userId: string): Buffer | null {
  if (!/^[a-z0-9-]+$/i.test(userId)) return null;
  const filePath = join(dir, `${userId}.webp`);
  if (!existsSync(filePath)) return null;
  return readFileSync(filePath);
}
