import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
  buildLocationLinks,
  detectMapProvider,
  extractMapTarget,
  isShortMapUrl
} from '../src/lib/location-links';
import { migrateTripLocation, resolveMapLocationUrl } from '../src/lib/server/trip-location';

test('detectMapProvider classifies Google Maps, Mapy.cz/Mapy.com, and generic links', () => {
  assert.equal(
    detectMapProvider('https://www.google.com/maps/place/Prague/@50.0755,14.4378,15z'),
    'google'
  );
  assert.equal(detectMapProvider('https://google.cz/maps/@50.0755,14.4378,15z'), 'google');
  assert.equal(detectMapProvider('https://maps.google.co.uk/?q=50.0755,14.4378'), 'google');
  assert.equal(detectMapProvider('https://maps.app.goo.gl/AbCdEf123'), 'google');
  assert.equal(detectMapProvider('https://goo.gl/maps/AbCdEf123'), 'google');

  assert.equal(detectMapProvider('https://mapy.cz/turisticka?x=14.4378&y=50.0755&z=16'), 'mapy');
  assert.equal(detectMapProvider('https://en.mapy.cz/zakladni?x=14.4378&y=50.0755&z=16'), 'mapy');
  assert.equal(
    detectMapProvider('https://mapy.com/cs/turisticka?x=14.4378&y=50.0755&z=16'),
    'mapy'
  );
  assert.equal(detectMapProvider('https://mapy.com/s/buhajukumu'), 'mapy');

  assert.equal(detectMapProvider('https://maps.example.com/pine-house'), 'generic');
  assert.equal(detectMapProvider('https://www.google.com/search?q=maps'), 'generic');
  assert.equal(detectMapProvider('https://fakemapy.cz/place'), 'generic');
  assert.equal(detectMapProvider('not-a-url'), 'generic');
});

test('isShortMapUrl matches only Google Maps and Mapy short links', () => {
  assert.equal(isShortMapUrl('https://maps.app.goo.gl/AbCdEf123'), true);
  assert.equal(isShortMapUrl('https://goo.gl/maps/AbCdEf123'), true);
  assert.equal(isShortMapUrl('https://mapy.cz/s/buhajukumu'), true);
  assert.equal(isShortMapUrl('https://mapy.com/s/buhajukumu'), true);

  assert.equal(isShortMapUrl('https://www.google.com/maps/@50.0755,14.4378,15z'), false);
  assert.equal(isShortMapUrl('https://mapy.cz/turisticka?x=14.4378&y=50.0755&z=16'), false);
  assert.equal(isShortMapUrl('https://maps.example.com/s/abc'), false);
});

test('extractMapTarget prefers exact pin coordinates over viewport center for both providers', () => {
  const googlePlace =
    'https://www.google.com/maps/place/Charles+Bridge/@50.0864771,14.4088699,17z/data=!3m1!4b1!4m6!3m5!1s0x470b94e5e58eb59f:0x75209738d1d3b126!8m2!3d50.0864771!4d14.4114374!16zL20vMDFsMzF5';
  assert.deepEqual(extractMapTarget(googlePlace, 'google'), {
    coords: { lat: 50.0864771, lng: 14.4114374, zoom: 17 }
  });

  const googleDms = "https://www.google.com/maps/place/50%C2%B004'31.9%22N+14%C2%B026'16.1%22E";
  const dms = extractMapTarget(googleDms, 'google');
  assert.ok(dms.coords);
  assert.ok(Math.abs(dms.coords.lat - 50.0755278) < 1e-4);
  assert.ok(Math.abs(dms.coords.lng - 14.4378056) < 1e-4);

  const mapyPin =
    'https://mapy.cz/zakladni?source=coor&id=14.4378005%2C50.0755381&x=14.4000&y=50.0000&z=15';
  assert.deepEqual(extractMapTarget(mapyPin, 'mapy'), {
    coords: { lat: 50.0755381, lng: 14.4378005, zoom: 15 }
  });

  const mapyCardinal = 'https://mapy.cz/zakladni?q=50.0755N%2C%2014.4378E';
  assert.deepEqual(extractMapTarget(mapyCardinal, 'mapy'), {
    coords: { lat: 50.0755, lng: 14.4378 }
  });
});

test('buildLocationLinks formats generic, Google Maps, and Mapy.cz links and attaches address only to the primary link', () => {
  assert.deepEqual(buildLocationLinks('https://osm.org/go/0J0a'), [
    { label: 'Location link', href: 'https://osm.org/go/0J0a', provider: 'generic' }
  ]);

  assert.deepEqual(buildLocationLinks('https://osm.org/go/0J0a', '', 'Šumavská 12, Sušice'), [
    { label: 'Šumavská 12, Sušice', href: 'https://osm.org/go/0J0a', provider: 'generic' }
  ]);

  const googleUrl = 'https://www.google.com/maps/@50.0755381,14.4378005,17z';
  assert.deepEqual(buildLocationLinks(googleUrl, '', 'Šumavská 12'), [
    { label: 'Google Maps (Šumavská 12)', href: googleUrl, provider: 'google' },
    {
      label: 'Mapy.cz',
      href: 'https://mapy.com/fnc/v1/showmap?center=14.4378005,50.0755381&zoom=17&marker=true',
      provider: 'mapy'
    }
  ]);

  const mapyUrl = 'https://mapy.cz/turisticka?x=14.4378005&y=50.0755381&z=16';
  assert.deepEqual(buildLocationLinks(mapyUrl, '', 'Šumavská 12'), [
    { label: 'Mapy.cz (Šumavská 12)', href: mapyUrl, provider: 'mapy' },
    {
      label: 'Google Maps',
      href: 'https://www.google.com/maps/search/?api=1&query=50.0755381%2C14.4378005',
      provider: 'google'
    }
  ]);

  assert.deepEqual(buildLocationLinks(mapyUrl), [
    { label: 'Mapy.cz', href: mapyUrl, provider: 'mapy' },
    {
      label: 'Google Maps',
      href: 'https://www.google.com/maps/search/?api=1&query=50.0755381%2C14.4378005',
      provider: 'google'
    }
  ]);

  const shortGoogle = 'https://maps.app.goo.gl/xyz';
  assert.deepEqual(buildLocationLinks(shortGoogle, googleUrl, 'Cabin 7'), [
    { label: 'Google Maps (Cabin 7)', href: shortGoogle, provider: 'google' },
    {
      label: 'Mapy.cz',
      href: 'https://mapy.com/fnc/v1/showmap?center=14.4378005,50.0755381&zoom=17&marker=true',
      provider: 'mapy'
    }
  ]);

  assert.deepEqual(buildLocationLinks('https://maps.app.goo.gl/unresolved'), [
    { label: 'Google Maps', href: 'https://maps.app.goo.gl/unresolved', provider: 'google' }
  ]);
});

test('migrateTripLocation moves existing location_url into posting_url and stays idempotent', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE trips (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        location_url TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO trips VALUES ('t1', 'Domik', 'https://www.e-chalupy.cz/chata-o5588');
      INSERT INTO trips VALUES ('t2', 'Empty', '');
    `);

    migrateTripLocation(db);

    assert.deepEqual(
      db
        .prepare(
          'SELECT id,posting_url,location_url,location_resolved_url,address FROM trips ORDER BY id'
        )
        .all(),
      [
        {
          id: 't1',
          posting_url: 'https://www.e-chalupy.cz/chata-o5588',
          location_url: '',
          location_resolved_url: '',
          address: ''
        },
        {
          id: 't2',
          posting_url: '',
          location_url: '',
          location_resolved_url: '',
          address: ''
        }
      ]
    );

    db.prepare('UPDATE trips SET location_url=?, address=? WHERE id=?').run(
      'https://mapy.cz/turisticka?x=14.4&y=50.0&z=16',
      'Červená Voda 12',
      't1'
    );

    migrateTripLocation(db);

    assert.deepEqual(
      db.prepare('SELECT posting_url,location_url,address FROM trips WHERE id=?').get('t1'),
      {
        posting_url: 'https://www.e-chalupy.cz/chata-o5588',
        location_url: 'https://mapy.cz/turisticka?x=14.4&y=50.0&z=16',
        address: 'Červená Voda 12'
      }
    );
  } finally {
    db.close();
  }
});

test('resolveMapLocationUrl unwraps Google consent redirects, follows Mapy hops, and blocks unsafe hosts', async () => {
  const googleDest =
    'https://www.google.com/maps/place/Cabin/@50.0755,14.4378,16z/data=!8m2!3d50.0755!4d14.4378';
  const consentUrl = `https://consent.google.com/m?continue=${encodeURIComponent(googleDest)}`;

  const googleResolved = await resolveMapLocationUrl(
    'https://maps.app.goo.gl/short1',
    async () => new Response(null, { status: 302, headers: { location: consentUrl } })
  );
  assert.equal(googleResolved, googleDest);

  let hops = 0;
  const mapyResolved = await resolveMapLocationUrl(
    'https://mapy.cz/s/buhajukumu',
    async (input) => {
      hops += 1;
      if (String(input) === 'https://mapy.cz/s/buhajukumu') {
        return new Response(null, {
          status: 301,
          headers: { location: 'https://mapy.com/s/buhajukumu' }
        });
      }
      return new Response(null, {
        status: 302,
        headers: { location: 'https://mapy.com/zakladni?x=14.4378&y=50.0755&z=16' }
      });
    }
  );
  assert.equal(hops, 2);
  assert.equal(mapyResolved, 'https://mapy.com/zakladni?x=14.4378&y=50.0755&z=16');

  const fetched: string[] = [];
  const blocked = await resolveMapLocationUrl('https://maps.app.goo.gl/evil', async (input) => {
    fetched.push(String(input));
    return new Response(null, {
      status: 302,
      headers: { location: 'http://127.0.0.1:8080/admin' }
    });
  });
  assert.equal(blocked, '');
  assert.deepEqual(fetched, ['https://maps.app.goo.gl/evil']);

  let called = false;
  const skipped = await resolveMapLocationUrl(
    'https://mapy.cz/turisticka?x=14.4&y=50.0&z=16',
    async () => {
      called = true;
      return new Response(null, { status: 200 });
    }
  );
  assert.equal(called, false);
  assert.equal(skipped, '');
});
