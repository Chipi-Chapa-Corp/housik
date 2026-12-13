import { fail, isHttpError, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { db, id } from '#lib/server/db.ts';
import { tripNights } from '#lib/dates.ts';
import {
  getSession,
  signIn,
  postingUrl,
  locationUrl,
  rateLimit,
  text,
  validDate,
  logout
} from '#lib/server/auth.ts';
import { resolveMapLocationUrl } from '#lib/server/trip-location.ts';

export const load: PageServerLoad = (event) => {
  const user = getSession(event);
  const trips = user
    ? (db
        .prepare(
          `SELECT DISTINCT t.id,t.name,t.house,t.start,t.nights,t.currency,
    (SELECT COUNT(*) FROM members WHERE trip_id=t.id) AS people,
    (SELECT COALESCE(SUM(amount),0) FROM expenses WHERE trip_id=t.id) AS total,
    CASE WHEN t.owner_id=? THEN 'owner' ELSE 'guest' END AS role
    FROM trips t LEFT JOIN members m ON m.trip_id=t.id WHERE t.owner_id=? OR m.username=? COLLATE NOCASE ORDER BY t.created DESC,t.rowid DESC`
        )
        .all(user.id, user.id, user.username) as {
        id: string;
        name: string;
        house: string;
        start: string;
        nights: number;
        currency: string;
        people: number;
        total: number;
        role: string;
      }[])
    : [];
  return { user: user || null, trips };
};
export const actions: Actions = {
  login: async (event) => {
    const f = await event.request.formData();
    try {
      signIn(event, f);
      return { success: true };
    } catch (e) {
      if (isHttpError(e)) throw e;
      return fail(400, { error: e instanceof Error ? e.message : 'Could not sign in.' });
    }
  },
  logout: (event) => {
    logout(event);
    redirect(303, '/');
  },
  create: async (event) => {
    const user = getSession(event);
    if (!user) redirect(303, '/');
    const f = await event.request.formData();
    try {
      rateLimit(`create:${user.id}`);
      const name = text(f, 'trip', 60),
        start = validDate(text(f, 'start')),
        nights = tripNights(start, text(f, 'departure'));
      const currency = 'CZK';
      const posting = postingUrl(f);
      const location = locationUrl(f);
      const address = String(f.get('address') || '')
        .trim()
        .slice(0, 300);
      if (db.prepare('SELECT 1 FROM trips WHERE name=? COLLATE NOCASE').get(name))
        throw new Error('That trip name is taken.');
      const resolvedLocation = location ? await resolveMapLocationUrl(location) : '';
      const tripId = id();
      db.transaction(() => {
        db.prepare(
          'INSERT INTO trips(id,name,owner_id,house,start,nights,currency,posting_url,location_url,location_resolved_url,address) VALUES(?,?,?,?,?,?,?,?,?,?,?)'
        ).run(
          tripId,
          name,
          user.id,
          String(f.get('house') || '')
            .trim()
            .slice(0, 100),
          start,
          nights,
          currency,
          posting,
          location,
          resolvedLocation,
          address
        );
        db.prepare('INSERT INTO members VALUES(?,?,?,?,0)').run(
          id(),
          tripId,
          user.name,
          user.username
        );
      })();
      return { tripId };
    } catch (e) {
      return fail(400, { error: e instanceof Error ? e.message : 'Could not create trip.' });
    }
  }
};
