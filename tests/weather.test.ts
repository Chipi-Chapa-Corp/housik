import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { createWeatherStore } from '../src/lib/server/weather';

const forecast = 'https://weather.test/forecast';
const archive = 'https://weather.test/archive';
const now = Date.parse('2026-03-26T14:00:00Z');
const historical = ['temperature', 'chance', 'sky'];
const trip = {
  start: '2026-03-28',
  nights: 1,
  address: 'Private address',
  location_url: 'https://mapy.com/s/abc',
  location_resolved_url: 'https://mapy.com/zakladni?source=coor&id=14.4378,50.0755'
};

function history() {
  const start = Date.parse('2016-01-01');
  const time = Array.from({ length: 3653 * 24 }, (_, i) => start / 1000 + i * 3600);
  return Response.json({
    timezone: 'UTC',
    hourly: {
      time,
      weather_code: time.map((_, i) => (i % 24 === 12 ? 2 : 3)),
      snowfall: time.map((_, i) => (i % 24 === 3 && Math.floor(i / 24) % 4 === 0 ? 0.7 : 0)),
      apparent_temperature: time.map((_, i) => (i % 24 === 12 ? 12.6 : -20)),
      precipitation: time.map((t, i) => {
        if (i % 24 !== 12) return Math.floor(i / 24) % 4 === 0 ? 1 : 0;
        const month = new Date(t * 1000).getUTCMonth();
        return month === 11 ? 0.2 : 0.1;
      })
    }
  });
}

test('selects destination noon across DST and shares requests across visits', async () => {
  const db = new Database(':memory:');
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    calls.push(String(input));
    const time = Array.from({ length: 48 }, (_, i) => Date.parse('2026-03-28') / 1000 + i * 3600);
    return Response.json({
      timezone: 'Europe/Prague',
      hourly: {
        time,
        weather_code: time.map((_, i) => (i === 11 ? 71 : i === 25 ? 61 : 0)),
        apparent_temperature: time.map((_, i) =>
          i === 11 ? -4.7 : i === 34 ? 0 : i === 25 ? -3 : 99
        ),
        precipitation_probability: time.map((_, i) => (i === 11 ? 0 : i === 34 ? 100 : 50)),
        temperature_2m: time.map(() => -1)
      }
    });
  };
  const weather = createWeatherStore(db, forecast, archive, fetcher);
  const [result, other] = await Promise.all([weather(trip, now), weather(trip, now)]);
  assert.deepEqual(result, other);
  assert.deepEqual(result, {
    lastYear: 2025,
    days: [
      { date: '2026-03-28', historical: [], temperature: -5, chance: 0, sky: 'Snow', snow: true },
      { date: '2026-03-29', historical: [], temperature: 0, chance: 100, sky: 'Clear', snow: true }
    ],
    nights: [
      { date: '2026-03-28', historical: [], temperature: -3, chance: 50, sky: 'Rain', snow: false }
    ]
  });
  assert.deepEqual(await createWeatherStore(db, forecast, archive, fetcher)(trip, now), result);
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.fromEntries(new URL(calls[0]).searchParams), {
    latitude: '50.08',
    longitude: '14.44',
    timezone: 'auto',
    timeformat: 'unixtime',
    hourly: 'apparent_temperature,precipitation_probability,weather_code,snowfall,temperature_2m',
    forecast_days: '16'
  });
});

test('averages ten years around each date, wrapping New Year and covering leap days', async () => {
  const calls: string[] = [];
  const weather = createWeatherStore(new Database(':memory:'), forecast, archive, async (input) => {
    calls.push(String(input));
    return history();
  });
  const winter = await weather({ ...trip, start: '2026-12-31' }, now);
  assert.ok(winter && winter !== 'location');
  assert.deepEqual(winter.days, [
    {
      date: '2026-12-31',
      historical,
      temperature: 13,
      chance: 53,
      sky: 'Partly cloudy',
      snow: false
    },
    {
      date: '2027-01-01',
      historical,
      temperature: 13,
      chance: 47,
      sky: 'Partly cloudy',
      snow: false
    }
  ]);
  assert.equal(winter.nights[0].temperature, -20);
  assert.equal(winter.nights[0].sky, 'Snow');
  assert.equal(winter.nights[0].snow, true);
  const leap = await weather({ ...trip, start: '2028-02-28' }, now);
  assert.ok(leap && leap !== 'location');
  assert.deepEqual(leap.days[1], {
    date: '2028-02-29',
    historical,
    snow: false,
    temperature: 13,
    chance: 0,
    sky: 'Partly cloudy'
  });
  assert.equal(calls.length, 1);
  const url = new URL(calls[0]);
  assert.equal(url.pathname, '/archive');
  assert.equal(url.searchParams.get('start_date'), '2016-01-01');
  assert.equal(url.searchParams.get('end_date'), '2025-12-31');
  assert.equal(url.searchParams.get('models'), 'era5_seamless');
});

test('only missing values use history and the forecast takes over when available', async () => {
  let chance: number | null = null;
  const db = new Database(':memory:');
  const weather = createWeatherStore(db, forecast, archive, async (input) =>
    String(input).startsWith(archive)
      ? history()
      : Response.json({
          timezone: 'UTC',
          hourly: {
            time: [Date.parse('2026-03-28T12:00Z') / 1000, Date.parse('2026-03-29T12:00Z') / 1000],
            apparent_temperature: [null, 3],
            precipitation_probability: [44, chance],
            weather_code: [95, 3],
            snowfall: [0, 0.7]
          }
        })
  );
  const result = await weather(trip, now);
  assert.ok(result && result !== 'location');
  assert.deepEqual(result.days, [
    {
      date: '2026-03-28',
      historical: ['temperature'],
      temperature: 13,
      chance: 44,
      sky: 'Thunderstorm',
      snow: false
    },
    {
      date: '2026-03-29',
      historical: ['chance'],
      temperature: 3,
      chance: 0,
      sky: 'Snow',
      snow: true
    }
  ]);
  chance = 65;
  db.prepare('UPDATE weather_cache SET expires=0 WHERE url LIKE ?').run(forecast + '%');
  const refreshed = await weather(trip, now);
  assert.ok(refreshed && refreshed !== 'location');
  assert.deepEqual(refreshed.days[1], {
    date: '2026-03-29',
    historical: [],
    temperature: 3,
    chance: 65,
    sky: 'Snow',
    snow: true
  });
});

test('partial forecasts survive an archive outage, including zero and missing values', async () => {
  const weather = createWeatherStore(new Database(':memory:'), forecast, archive, async (input) =>
    String(input).startsWith(archive)
      ? new Response(null, { status: 503 })
      : Response.json({
          timezone: 'UTC',
          hourly: {
            time: [Date.parse('2026-03-28T12:00Z') / 1000, Date.parse('2026-03-29T12:00Z') / 1000],
            apparent_temperature: [0, null],
            precipitation_probability: [null, 0],
            weather_code: [86, 51]
          }
        })
  );
  const report = await weather(trip, now);
  assert.ok(report && report !== 'location');
  assert.deepEqual(report.days, [
    { date: '2026-03-28', historical: [], temperature: 0, chance: null, sky: 'Snow', snow: true },
    { date: '2026-03-29', historical: [], temperature: null, chance: 0, sky: 'Rain', snow: false }
  ]);
});

test('keeps the departure day until midnight at the destination', async () => {
  const weather = createWeatherStore(new Database(':memory:'), forecast, archive, async () =>
    Response.json({
      timezone: 'America/Los_Angeles',
      hourly: {
        time: [Date.parse('2026-03-29T10:00Z') / 1000, Date.parse('2026-03-29T19:00Z') / 1000],
        apparent_temperature: [-7, 14],
        precipitation_probability: [33, 20],
        weather_code: [85, 3]
      }
    })
  );
  const early = await weather(trip, Date.parse('2026-03-29T09:30Z'));
  assert.ok(early && early !== 'location');
  assert.deepEqual(early.nights, [
    { date: '2026-03-28', temperature: -7, chance: 33, sky: 'Snow', snow: true, historical: [] }
  ]);
  const report = await weather(trip, Date.parse('2026-03-30T06:59Z'));
  assert.ok(report && report !== 'location');
  assert.equal(report.nights.length, 0);
  assert.deepEqual(
    report.days.map((d) => d.date),
    ['2026-03-29']
  );
  assert.equal(await weather(trip, Date.parse('2026-03-30T07:00Z')), null);
});

test('no external lookup for missing pins or finished trips and no invented data during outages', async () => {
  let requests = 0;
  const weather = createWeatherStore(new Database(':memory:'), forecast, archive, async () => {
    requests++;
    return Response.json({ hourly: null });
  });
  assert.equal(await weather({ ...trip, location_resolved_url: '' }, now), 'location');
  assert.equal(await weather({ ...trip, start: '2025-01-01' }, now), null);
  assert.equal(requests, 0);
  const report = await weather(trip, now);
  assert.ok(report && report !== 'location');
  assert.ok(report.days.every((d) => d.chance === null && d.temperature === null));
  assert.equal(requests, 2);
});
