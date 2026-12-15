import type Database from 'better-sqlite3';
import { departureDate } from '#lib/dates.ts';
import { extractMapTarget, parseCoordinatePair } from '#lib/location-links.ts';
import type { Trip } from './db';

type WeatherTrip = Pick<
  Trip,
  'start' | 'nights' | 'location_url' | 'location_resolved_url' | 'address'
>;
export type Sky = 'Clear' | 'Partly cloudy' | 'Overcast' | 'Fog' | 'Snow' | 'Thunderstorm' | 'Rain';

function sky(code: unknown): Sky | null {
  if (typeof code !== 'number') return null;
  if (code === 0 || code === 1) return 'Clear';
  if (code === 2) return 'Partly cloudy';
  if (code === 3) return 'Overcast';
  if (code === 45 || code === 48) return 'Fog';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'Snow';
  if (code >= 95) return 'Thunderstorm';
  if (code >= 51 && code <= 82) return 'Rain';
  return null;
}

type Reading = { temperature: number; chance: number; sky: Sky | null };
type Readings = Record<string, Reading>;
type WeatherData = { timezone: string; readings: Readings };
const day = 86_400_000;
const forecastDays = 16;
const calendar = Array.from({ length: 366 }, (_, i) => departureDate('2000-01-01', i).slice(5));

function localNoons(body: unknown, historical: boolean): WeatherData {
  if (
    !body ||
    typeof body !== 'object' ||
    !('timezone' in body) ||
    typeof body.timezone !== 'string' ||
    !('hourly' in body) ||
    !body.hourly ||
    typeof body.hourly !== 'object'
  )
    throw new Error('Missing hourly weather');
  const hourly = body.hourly as Record<string, unknown>;
  const { time, apparent_temperature: temperatures, weather_code: codes } = hourly;
  const rain = historical ? hourly.precipitation : hourly.precipitation_probability;
  if (
    !Array.isArray(time) ||
    !Array.isArray(temperatures) ||
    !Array.isArray(rain) ||
    !Array.isArray(codes)
  )
    throw new Error('Invalid hourly weather');

  const local = new Intl.DateTimeFormat('sv-SE', {
    timeZone: body.timezone,
    dateStyle: 'short',
    timeStyle: 'short'
  });
  const readings: Readings = {};
  let next = -Infinity;
  for (const [i, timestamp] of time.entries()) {
    if (!Number.isFinite(timestamp) || timestamp < next) continue;
    const [date, clock] = local.format(timestamp * 1000).split(' ');
    if (clock !== '12:00') continue;
    next = timestamp + 22 * 3600;
    const temperature = temperatures[i],
      amount = rain[i];
    if (
      Number.isFinite(temperature) &&
      Number.isFinite(amount) &&
      amount >= 0 &&
      (historical || amount <= 100)
    ) {
      readings[date] = {
        temperature,
        chance: historical ? Number(amount > 0.1) * 100 : amount,
        sky: sky(codes[i])
      };
    }
  }
  return { timezone: body.timezone, readings: historical ? climate(readings) : readings };
}

function climate(noons: Readings): Readings {
  const totals = new Map(calendar.map((date) => [date, [] as Reading[]]));
  for (const [date, reading] of Object.entries(noons)) {
    totals.get(date.slice(5))!.push(reading);
  }
  const averages: Readings = {};
  for (const [i, date] of calendar.entries()) {
    let temperature = 0,
      chance = 0,
      count = 0;
    const counts = new Map<Sky, number>();
    for (let offset = -7; offset <= 7; offset++) {
      const key = calendar[(i + offset + calendar.length) % calendar.length];
      for (const sample of totals.get(key)!) {
        temperature += sample.temperature;
        chance += sample.chance;
        count++;
        if (sample.sky) counts.set(sample.sky, (counts.get(sample.sky) ?? 0) + 1);
      }
    }
    const common = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (count >= 100)
      averages[date] = {
        temperature: temperature / count,
        chance: chance / count,
        sky: common ? common[0] : null
      };
  }
  return averages;
}

export function createWeatherStore(
  db: Database.Database,
  forecastUrl: string,
  archiveUrl: string,
  fetcher = fetch
) {
  db.exec(`CREATE TABLE IF NOT EXISTS weather_cache (
    url TEXT PRIMARY KEY, expires INTEGER NOT NULL, readings TEXT NOT NULL
  )`);
  const pending = new Map<string, Promise<WeatherData>>();

  async function load(url: string, historical: boolean): Promise<WeatherData> {
    const cached = db
      .prepare('SELECT readings FROM weather_cache WHERE url=? AND expires>?')
      .get(url, Date.now()) as { readings: string } | undefined;
    if (cached) return JSON.parse(cached.readings);
    let data: WeatherData = { timezone: 'UTC', readings: {} };
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      data = localNoons(await response.json(), historical);
    } catch (error) {
      console.warn('Weather unavailable:', error instanceof Error ? error.message : error);
    }
    const ttl = Object.keys(data.readings).length
      ? historical
        ? 365 * day
        : 30 * 60_000
      : 5 * 60_000;
    db.prepare('DELETE FROM weather_cache WHERE expires<=?').run(Date.now());
    db.prepare('INSERT OR REPLACE INTO weather_cache VALUES(?,?,?)').run(
      url,
      Date.now() + ttl,
      JSON.stringify(data)
    );
    return data;
  }

  function cachedRequest(url: URL, historical: boolean) {
    const key = url.href;
    const existing = pending.get(key);
    if (existing) return existing;
    const request = load(key, historical).finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  }

  return async function weather(trip: WeatherTrip, now = Date.now()) {
    const end = departureDate(trip.start, trip.nights);
    let today = new Date(now).toISOString().slice(0, 10);
    if (end < departureDate(today, -1)) return null;
    const coords =
      extractMapTarget(trip.location_url).coords ??
      extractMapTarget(trip.location_resolved_url).coords ??
      parseCoordinatePair(trip.address);
    if (!coords) return end < today ? null : ('location' as const);
    const query = {
      latitude: coords.lat.toFixed(2),
      longitude: coords.lng.toFixed(2),
      timezone: 'auto',
      timeformat: 'unixtime'
    };
    const lastYear = new Date(now - 7 * day).getUTCFullYear() - 1;
    let forecast: Readings = {},
      averages: Readings = {};
    if (trip.start <= departureDate(today, forecastDays)) {
      const url = new URL(forecastUrl);
      url.search = new URLSearchParams({
        ...query,
        hourly: 'apparent_temperature,precipitation_probability,weather_code',
        forecast_days: String(forecastDays)
      }).toString();
      const data = await cachedRequest(url, false);
      forecast = data.readings;
      today = new Intl.DateTimeFormat('sv-SE', { timeZone: data.timezone }).format(now);
      if (end < today) return null;
    }
    const dates = Array.from({ length: trip.nights + 1 }, (_, i) =>
      departureDate(trip.start, i)
    ).filter((date) => date >= today);
    if (dates.some((date) => !forecast[date])) {
      const url = new URL(archiveUrl);
      url.search = new URLSearchParams({
        ...query,
        hourly: 'apparent_temperature,precipitation,weather_code',
        models: 'era5_seamless',
        start_date: `${lastYear - 9}-01-01`,
        end_date: `${lastYear}-12-31`
      }).toString();
      averages = (await cachedRequest(url, true)).readings;
    }
    const days = dates.map((date) => {
      const reading = forecast[date] ?? averages[date.slice(5)];
      return {
        date,
        historical: !forecast[date] && !!reading,
        sky: reading ? reading.sky : null,
        temperature: reading ? Math.round(reading.temperature) : null,
        chance: reading ? Math.round(reading.chance) : null
      };
    });
    return { days, lastYear };
  };
}
