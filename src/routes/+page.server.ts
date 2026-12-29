import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { db, id, tripData } from '#lib/server/db.ts';
import { balances } from '#lib/money.ts';
import { tripNights } from '#lib/dates.ts';
import { waitsForPick } from '#lib/food.ts';
import {
  getSession,
  postingUrl,
  locationUrl,
  rateLimit,
  text,
  validDate,
  logout
} from '#lib/server/auth.ts';
import { resolveMapLocationUrl } from '#lib/server/trip-location.ts';
import { telegramOAuth } from '#lib/server/telegram.ts';
import { authErrorMessage } from '#lib/server/telegram-auth.ts';

export const load: PageServerLoad = (event) => {
  const user = getSession(event);
  const rawTrips = user
    ? (db
        .prepare(
          `SELECT DISTINCT t.id,t.name,t.house,t.start,t.nights,t.currency,
    (SELECT COUNT(*) FROM members WHERE trip_id=t.id) AS people,
    (SELECT COALESCE(SUM(amount),0) FROM expenses WHERE trip_id=t.id) AS total,
    CASE WHEN t.owner_id=? THEN 'owner' ELSE 'guest' END AS role
    FROM trips t LEFT JOIN members m ON m.trip_id=t.id WHERE t.owner_id=? OR m.user_id=? ORDER BY t.created DESC,t.rowid DESC`
        )
        .all(user.id, user.id, user.id) as {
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
  const trips = user
    ? rawTrips.map((trip) => {
        const data = tripData(trip.id);
        const myMember = db
          .prepare('SELECT id FROM members WHERE trip_id=? AND user_id=?')
          .get(trip.id, user.id) as { id: string } | undefined;
        const ledger = balances(data.members, data.expenses, data.tags, data.payments);
        const net = myMember ? (ledger.find((r) => r.id === myMember.id)?.net ?? 0) : 0;
        return {
          ...trip,
          net,
          foodToPick:
            !data.trip.food_locked &&
            waitsForPick(myMember?.id, data.shoppingLists, data.foodPicks),
          members: data.members.slice(0, 6)
        };
      })
    : [];
  return {
    user: user || null,
    trips,
    telegramConfigured: telegramOAuth.configured,
    authError: authErrorMessage(event.url.searchParams.get('auth_error'))
  };
};
export const actions: Actions = {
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
        db.prepare(
          'INSERT INTO members(id,trip_id,name,username,color,user_id) VALUES(?,?,?,?,0,?)'
        ).run(id(), tripId, user.name, user.username, user.id);
      })();
      return { tripId };
    } catch (e) {
      return fail(400, { error: e instanceof Error ? e.message : 'Could not create trip.' });
    }
  }
};
