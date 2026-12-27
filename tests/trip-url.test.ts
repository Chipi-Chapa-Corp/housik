import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTripUrl,
  DEFAULT_TRIP_ROUTE,
  fullTripUrl,
  normalizeTripRoute,
  parseTripUrl,
  sanitizeTripRedirect,
  tripNextPath,
  type TripRouteState
} from '../src/lib/trip-url.ts';

function roundTrip(partial: Partial<TripRouteState>) {
  const normalized = normalizeTripRoute(partial);
  const href = buildTripUrl('trip-1', normalized);
  const parsed = parseTripUrl(new URL(href, 'http://localhost').searchParams);
  assert.deepEqual(parsed, normalized);
  return { href, parsed };
}

test('home URL stays clean with no query parameters', () => {
  const { href, parsed } = roundTrip({});
  assert.equal(href, '/trip/trip-1');
  assert.deepEqual(parsed, DEFAULT_TRIP_ROUTE);
});

test('home photo, note and settings round-trip cleanly', () => {
  assert.equal(roundTrip({ photo: 'p1' }).href, '/trip/trip-1?photo=p1');
  assert.equal(roundTrip({ modal: 'settings' }).href, '/trip/trip-1?modal=settings');
  assert.equal(roundTrip({ photo: 'p1', modal: 'settings' }).href, '/trip/trip-1?photo=p1');
  assert.equal(roundTrip({ note: 'n1' }).href, '/trip/trip-1?note=n1');
  assert.equal(roundTrip({ note: 'n1', modal: 'settings' }).href, '/trip/trip-1?modal=settings');
});

test('lists, specific shopping lists, recipes/items, and views round-trip', () => {
  assert.equal(roundTrip({ tab: 'lists' }).href, '/trip/trip-1?tab=lists');
  assert.equal(roundTrip({ list: 'groceries' }).href, '/trip/trip-1?tab=lists&list=groceries');
  assert.equal(
    roundTrip({ list: 'groceries', item: 'salad' }).href,
    '/trip/trip-1?tab=lists&list=groceries&item=salad'
  );
  assert.equal(
    roundTrip({ list: 'groceries', item: 'salad', itemView: 'edit' }).href,
    '/trip/trip-1?tab=lists&list=groceries&item=salad&view=edit'
  );
  assert.equal(
    roundTrip({ tab: 'lists', mode: 'consumption' }).href,
    '/trip/trip-1?tab=lists&mode=consumption'
  );
  assert.equal(roundTrip({ mode: 'consumption' }).href, '/trip/trip-1?tab=lists&mode=consumption');
  assert.equal(
    roundTrip({ tab: 'lists', hideBought: true }).href,
    '/trip/trip-1?tab=lists&bought=hide'
  );
});

test('polls and links to one poll round-trip', () => {
  assert.equal(roundTrip({ tab: 'polls' }).href, '/trip/trip-1?tab=polls');
  assert.equal(roundTrip({ poll: 'p1' }).href, '/trip/trip-1?tab=polls&poll=p1');
  assert.equal(roundTrip({ tab: 'lists', poll: 'p1' }).href, '/trip/trip-1?tab=lists');
});

test('to-bring mode, person lists, and bring items round-trip', () => {
  assert.equal(
    roundTrip({ tab: 'lists', mode: 'bring' }).href,
    '/trip/trip-1?tab=lists&mode=bring'
  );
  assert.equal(
    roundTrip({ tab: 'lists', mode: 'bring', bringFilter: 'unassigned' }).href,
    '/trip/trip-1?tab=lists&mode=bring&who=unassigned'
  );
  assert.equal(
    roundTrip({ tab: 'lists', mode: 'bring', person: 'm1' }).href,
    '/trip/trip-1?tab=lists&mode=bring&person=m1'
  );
  assert.equal(
    roundTrip({ tab: 'lists', mode: 'bring', bring: 'b1' }).href,
    '/trip/trip-1?tab=lists&mode=bring&bring=b1'
  );
  assert.equal(
    roundTrip({ tab: 'lists', mode: 'bring', bring: 'b1', bringEdit: true }).href,
    '/trip/trip-1?tab=lists&mode=bring&bring=b1&view=edit'
  );
});

test('expenses, filters, search, receipts, people, and settle round-trip', () => {
  assert.equal(
    roundTrip({
      tab: 'expenses',
      filter: 'product',
      grouped: true,
      search: 'oat milk'
    }).href,
    '/trip/trip-1?tab=expenses&filter=product&grouped=1&q=oat+milk'
  );
  assert.equal(roundTrip({ expense: 'e1' }).href, '/trip/trip-1?tab=expenses&expense=e1');
  assert.equal(roundTrip({ modal: 'tags' }).href, '/trip/trip-1?tab=expenses&modal=tags');
  assert.equal(roundTrip({ receipt: 'r1' }).href, '/trip/trip-1?tab=receipts&receipt=r1');
  assert.equal(
    roundTrip({ tab: 'receipts', receipt: 'r1', expense: 'e2' }).href,
    '/trip/trip-1?tab=receipts&receipt=r1&expense=e2'
  );
  assert.equal(
    roundTrip({ tab: 'receipts', receipt: 'r1', receiptImage: true }).href,
    '/trip/trip-1?tab=receipts&receipt=r1&view=image'
  );
  assert.equal(
    roundTrip({ tab: 'expenses', grouped: true, receipt: 'r1' }).href,
    '/trip/trip-1?tab=expenses&grouped=1&receipt=r1'
  );
  assert.equal(roundTrip({ person: 'm2' }).href, '/trip/trip-1?tab=people&person=m2');
  assert.equal(roundTrip({ modal: 'invite' }).href, '/trip/trip-1?tab=people&modal=invite');
  assert.equal(roundTrip({ payment: 'pay-1' }).href, '/trip/trip-1?tab=settle&payment=pay-1');
  assert.equal(
    fullTripUrl('https://housik.app', 'trip-1', { receipt: 'r1' }),
    'https://housik.app/trip/trip-1?tab=receipts&receipt=r1'
  );
});

test('unknown or stale query parameters fall back safely without crashing', () => {
  const parsed = parseTripUrl(
    new URLSearchParams('tab=unknown&filter=nope&who=bad&view=weird&modal=nope')
  );
  assert.deepEqual(parsed, DEFAULT_TRIP_ROUTE);
});

test('tripNextPath and sanitizeTripRedirect preserve deep links and reject open redirects', () => {
  assert.equal(
    tripNextPath(new URL('https://housik.app/trip/abc?tab=lists&list=l1&auth_error=cancelled')),
    '/trip/abc?tab=lists&list=l1'
  );
  assert.equal(
    sanitizeTripRedirect('/trip/abc?tab=receipts&receipt=r1&auth_error=expired', 'abc'),
    '/trip/abc?tab=receipts&receipt=r1'
  );
  assert.equal(sanitizeTripRedirect('/trip/other?tab=lists', 'abc'), '/trip/abc');
  assert.equal(sanitizeTripRedirect('//evil.example/trip/abc', 'abc'), '/trip/abc');
  assert.equal(sanitizeTripRedirect('https://evil.example/trip/abc', 'abc'), '/trip/abc');
  assert.equal(sanitizeTripRedirect('', 'abc'), '/trip/abc');
});
