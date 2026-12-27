import type Database from 'better-sqlite3';
import { departureDate } from '#lib/dates.ts';
import { extractMapTarget, parseCoordinatePair } from '#lib/location-links.ts';
import type { Trip } from './db';

export type WeatherTrip = Pick<
  Trip,
  'start' | 'nights' | 'location_url' | 'location_resolved_url' | 'address'
>;
export type WeatherDayReading = {
  date: string;
  historical: ('temperature' | 'chance' | 'sky')[];
  temperature: number | null;
  chance: number | null;
  sky: Sky | null;
  snow: boolean;
};
export type WeatherReport =
  null | 'location' | { days: WeatherDayReading[]; nights: WeatherDayReading[]; lastYear: number };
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

type Reading = {
  temperature: number | null;
  chance: number | null;
  sky: Sky | null;
  snow: boolean;
};
type Readings = Record<string, Reading>;
type WeatherData = { timezone: string; days: Readings; nights: Readings };
const emptyWeather: WeatherData = { timezone: 'UTC', days: {}, nights: {} };
const day = 86_400_000;
const forecastDays = 16;
const calendar = Array.from({ length: 366 }, (_, i) => departureDate('2000-01-01', i).slice(5));

function localTime(timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' });
}

function precipitationChance(amount: unknown, historical: boolean) {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return null;
  if (historical) return amount > 0.1 ? 100 : 0;
  return amount <= 100 ? amount : null;
}

function localWeather(body: unknown, historical: boolean): WeatherData {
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
  const { time } = hourly;
  if (!Array.isArray(time)) throw new Error('Invalid hourly weather');
  function series(name: string): unknown[] {
    const values = hourly[name];
    return Array.isArray(values) ? values : [];
  }
  const temperatures = series('apparent_temperature');
  const precipitation = series(historical ? 'precipitation' : 'precipitation_probability');
  const codes = series('weather_code');
  const snowfall = series('snowfall');
  const air = series('temperature_2m');

  const local = localTime(body.timezone);
  const days: Readings = {},
    nights: Readings = {};
  let next = -Infinity;
  for (const [i, timestamp] of time.entries()) {
    if (!Number.isFinite(timestamp) || timestamp < next) continue;
    const [date, clock] = local.format(timestamp * 1000).split(' ');
    if (clock !== '12:00' && clock !== '03:00') continue;
    next = timestamp + (clock === '12:00' ? 13 : 7) * 3600;
    const readings = clock === '12:00' ? days : nights;
    const temperature = temperatures[i],
      amount = precipitation[i],
      flakes = snowfall[i],
      actual = air[i];
    const conditions = typeof flakes === 'number' && flakes > 0 ? 'Snow' : sky(codes[i]);
    const snow =
      conditions === 'Snow' ||
      (conditions !== 'Rain' &&
        conditions !== 'Thunderstorm' &&
        typeof actual === 'number' &&
        actual <= 0);
    readings[date] = {
      temperature:
        typeof temperature === 'number' && Number.isFinite(temperature) ? temperature : null,
      chance: precipitationChance(amount, historical),
      sky: conditions,
      snow
    };
  }
  return {
    timezone: body.timezone,
    days: historical ? climate(days) : days,
    nights: historical ? climate(nights) : nights
  };
}

function climate(readings: Readings): Readings {
  const totals = new Map(calendar.map((date) => [date, [] as Reading[]]));
  for (const [date, reading] of Object.entries(readings)) {
    totals.get(date.slice(5))!.push(reading);
  }
  const averages: Readings = {};
  for (const [i, date] of calendar.entries()) {
    let temperature = 0,
      chance = 0,
      count = 0,
      snowy = 0;
    const counts = new Map<Sky, number>();
    for (let offset = -7; offset <= 7; offset++) {
      const key = calendar[(i + offset + calendar.length) % calendar.length];
      for (const sample of totals.get(key)!) {
        if (sample.temperature === null || sample.chance === null) continue;
        temperature += sample.temperature;
        chance += sample.chance;
        if (sample.snow) snowy += sample.chance;
        count++;
        if (sample.sky) counts.set(sample.sky, (counts.get(sample.sky) ?? 0) + 1);
      }
    }
    const common = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (count < 100) continue;
    const snow = snowy > chance / 2 || common?.[0] === 'Snow';
    const conditions = common ? common[0] : null;
    averages[date] = {
      temperature: temperature / count,
      chance: chance / count,
      sky: snow && conditions === 'Overcast' ? 'Snow' : conditions,
      snow
    };
  }
  return averages;
}

function complete(reading: Reading | undefined) {
  return reading && reading.temperature !== null && reading.chance !== null && reading.sky !== null;
}

function combine(date: string, forecast: Readings, averages: Readings) {
  const prediction = forecast[date],
    average = averages[date.slice(5)];
  const historical = (['temperature', 'chance', 'sky'] as const).filter(
    (field) => prediction?.[field] == null && average?.[field] != null
  );
  const temperature = prediction?.temperature ?? average?.temperature;
  const chance = prediction?.chance ?? average?.chance;
  const conditions = prediction?.sky ? prediction : average;
  return {
    date,
    historical,
    temperature: temperature == null ? null : Math.round(temperature),
    chance: chance == null ? null : Math.round(chance),
    sky: conditions?.sky ?? null,
    snow: conditions?.snow ?? false
  };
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
    let data = emptyWeather;
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      data = localWeather(await response.json(), historical);
    } catch (error) {
      console.warn('Weather unavailable:', error instanceof Error ? error.message : error);
    }
    const ttl = Object.values(data.days).some(complete)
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
    let forecast = emptyWeather,
      averages = emptyWeather;
    let beforeThree = false;
    if (trip.start <= departureDate(today, forecastDays)) {
      const url = new URL(forecastUrl);
      url.search = new URLSearchParams({
        ...query,
        hourly:
          'apparent_temperature,precipitation_probability,weather_code,snowfall,temperature_2m',
        forecast_days: String(forecastDays)
      }).toString();
      forecast = await cachedRequest(url, false);
      const [date, clock] = localTime(forecast.timezone).format(now).split(' ');
      today = date;
      beforeThree = clock < '03:00';
      if (end < today) return null;
    }
    const dates = Array.from({ length: trip.nights + 1 }, (_, i) =>
      departureDate(trip.start, i)
    ).filter((date) => date >= today);
    const mornings = beforeThree && trip.start < today ? dates : dates.slice(1);
    if (
      dates.some((date) => !complete(forecast.days[date])) ||
      mornings.some((date) => !complete(forecast.nights[date]))
    ) {
      const url = new URL(archiveUrl);
      url.search = new URLSearchParams({
        ...query,
        hourly: 'apparent_temperature,precipitation,weather_code,snowfall',
        models: 'era5_seamless',
        start_date: `${lastYear - 9}-01-01`,
        end_date: `${lastYear}-12-31`
      }).toString();
      averages = await cachedRequest(url, true);
    }
    const days = dates.map((date) => combine(date, forecast.days, averages.days));
    const nights = mornings.map((date) => ({
      ...combine(date, forecast.nights, averages.nights),
      date: departureDate(date, -1)
    }));
    return { days, nights, lastYear };
  };
}
