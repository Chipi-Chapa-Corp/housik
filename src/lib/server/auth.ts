import { randomBytes, createHash } from 'node:crypto';
import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import { db, id } from './db';
import { avatarUrl } from './avatars';
import type { TelegramProfile } from './telegram-auth';
export type User = {
  id: string;
  username: string;
  name: string;
  telegram_id: string | null;
  avatar: string;
};
export type Session = {
  trip_id: string;
  member_id: string | null;
  role: 'owner' | 'guest';
  user: User;
};
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export function getSession(event: RequestEvent): User | undefined {
  const token = event.cookies.get('housik');
  if (!token) return;
  const row = db
    .prepare(
      'SELECT u.id,u.username,u.name,u.telegram_id,u.avatar_version FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?'
    )
    .get(digest(token)) as
    | {
        id: string;
        username: string;
        name: string;
        telegram_id: string | null;
        avatar_version: string | null;
      }
    | undefined;
  if (!row) return;
  setCookie(event, token);
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    telegram_id: row.telegram_id,
    avatar: avatarUrl(row.id, row.avatar_version)
  };
}
function setCookie(event: RequestEvent, token: string) {
  event.cookies.set('housik', token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: event.url.protocol === 'https:',
    maxAge: 60 * 60 * 24 * 400
  });
}
export function createSession(event: RequestEvent, userId: string) {
  const token = randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token,user_id) VALUES(?,?)').run(digest(token), userId);
  setCookie(event, token);
}
export function signInWithTelegram(event: RequestEvent, profile: TelegramProfile): User {
  const telegramId = profile.telegramId;
  const username = `tg:${telegramId}`;
  const name = profile.name.trim().slice(0, 60) || `Telegram ${telegramId}`;
  const user = db.transaction(() => {
    const existing = db
      .prepare('SELECT id,avatar_version FROM users WHERE telegram_id=?')
      .get(telegramId) as { id: string; avatar_version: string } | undefined;
    if (existing) {
      db.prepare('UPDATE users SET name=?,username=? WHERE id=?').run(name, username, existing.id);
      db.prepare('UPDATE members SET name=?,username=? WHERE user_id=?').run(
        name,
        username,
        existing.id
      );
      return {
        id: existing.id,
        username,
        name,
        telegram_id: telegramId,
        avatar: avatarUrl(existing.id, existing.avatar_version)
      };
    }
    const userId = id();
    db.prepare('INSERT INTO users(id,username,password,name,telegram_id) VALUES(?,?,?,?,?)').run(
      userId,
      username,
      '',
      name,
      telegramId
    );
    return { id: userId, username, name, telegram_id: telegramId, avatar: '' };
  })();
  createSession(event, user.id);
  return user;
}

export function joinTrip(tripId: string, user: User) {
  db.transaction(() => {
    if (!db.prepare('SELECT 1 FROM trips WHERE id=?').get(tripId)) error(404, 'Trip not found.');
    if (db.prepare('SELECT 1 FROM members WHERE trip_id=? AND user_id=?').get(tripId, user.id))
      return;
    const count = db.prepare('SELECT COUNT(*) AS n FROM members WHERE trip_id=?').get(tripId) as {
      n: number;
    };
    db.prepare(
      'INSERT INTO members(id,trip_id,name,username,color,user_id) VALUES(?,?,?,?,?,?)'
    ).run(id(), tripId, user.name, user.username, count.n % 6, user.id);
  })();
}
export function logout(event: RequestEvent) {
  const token = event.cookies.get('housik');
  if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(digest(token));
  event.cookies.delete('housik', { path: '/' });
}
export function requireSession(event: RequestEvent): Session {
  const user = getSession(event);
  if (!user) redirect(303, '/');
  const tripId = event.params.id || '';
  const trip = db.prepare('SELECT owner_id FROM trips WHERE id=?').get(tripId) as
    { owner_id: string } | undefined;
  if (!trip) error(404, 'Trip not found.');
  const member = db
    .prepare('SELECT id FROM members WHERE trip_id=? AND user_id=?')
    .get(tripId, user.id) as { id: string } | undefined;
  const role = trip.owner_id === user.id ? 'owner' : 'guest';
  if (role === 'guest' && !member) error(403, 'This trip is private.');
  return { trip_id: tripId, member_id: member?.id || null, role, user };
}
export function rateLimit(key: string) {
  const now = Date.now();
  db.prepare('DELETE FROM login_limits WHERE reset<?').run(now);
  const row = db.prepare('SELECT attempts FROM login_limits WHERE key=?').get(key) as
    { attempts: number } | undefined;
  if (row && row.attempts >= 15) error(429, 'Too many attempts. Try again in 15 minutes.');
  db.prepare(
    'INSERT INTO login_limits(key,attempts,reset) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=attempts+1'
  ).run(key, now + 15 * 60_000);
}
export function text(form: FormData, name: string, max = 100) {
  const value = String(form.get(name) ?? '').trim();
  if (!value || value.length > max) throw new Error(`Check ${name}.`);
  return value;
}
export function optionalUrl(form: FormData, field: string, label: string) {
  const value = String(form.get(field) || '').trim();
  if (value.length > 2048) throw new Error(`${label} is too long.`);
  if (value) {
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
    } catch {
      throw new Error(`Enter an http or https ${label.toLowerCase()}.`);
    }
  }
  return value;
}
export function postingUrl(form: FormData) {
  return optionalUrl(form, 'posting_url', 'Posting link');
}
export function locationUrl(form: FormData) {
  return optionalUrl(form, 'location_url', 'Location link');
}
export { validDate } from '#lib/dates.ts';
