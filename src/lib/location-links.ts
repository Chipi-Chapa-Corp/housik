export type MapProvider = 'google' | 'mapy' | 'generic';

export type MapCoords = {
  lat: number;
  lng: number;
  zoom?: number;
};

export type MapTarget = {
  coords?: MapCoords;
  query?: string;
};

export type LocationLinkItem = {
  label: string;
  href: string;
  provider: MapProvider;
};

const GOOGLE_HOST = /^(?:www\.|m\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/;
const GOOGLE_MAPS_HOST = /^(?:www\.|m\.)?maps\.google\.[a-z]{2,3}(?:\.[a-z]{2})?$/;

function parseHttpUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url;
  } catch {
    return null;
  }
}

function isMapyHost(hostname: string) {
  return (
    hostname === 'mapy.cz' ||
    hostname.endsWith('.mapy.cz') ||
    hostname === 'mapy.com' ||
    hostname.endsWith('.mapy.com')
  );
}

export function detectMapProvider(rawUrl: string): MapProvider {
  const url = parseHttpUrl(rawUrl);
  if (!url) return 'generic';
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  if (isMapyHost(host)) return 'mapy';
  if (host === 'maps.app.goo.gl') return 'google';
  if (host === 'goo.gl' && (path === '/maps' || path.startsWith('/maps/'))) return 'google';
  if (GOOGLE_MAPS_HOST.test(host)) return 'google';
  if (GOOGLE_HOST.test(host) && (path === '/maps' || path.startsWith('/maps/'))) return 'google';
  return 'generic';
}

export function isShortMapUrl(rawUrl: string): boolean {
  const url = parseHttpUrl(rawUrl);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  if (host === 'maps.app.goo.gl') return path.length > 1;
  if (host === 'goo.gl') return path.startsWith('/maps/') && path.length > '/maps/'.length;
  if (isMapyHost(host)) return path.startsWith('/s/') && path.length > '/s/'.length;
  return false;
}

function validCoords(lat: number, lng: number, zoom?: number): MapCoords | undefined {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return undefined;
  const validZoom = zoom !== undefined && Number.isFinite(zoom) && zoom > 0 ? zoom : undefined;
  return validZoom !== undefined ? { lat, lng, zoom: validZoom } : { lat, lng };
}

function parseDmsPart(raw: string): { value: number; hemi: string } | null {
  const match = raw
    .trim()
    .match(/^(\d{1,3})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)["″]?\s*([NSEW])$/i);
  if (!match) return null;
  const deg = Number(match[1]);
  const min = Number(match[2]);
  const sec = Number(match[3]);
  const hemi = match[4].toUpperCase();
  const sign = hemi === 'S' || hemi === 'W' ? -1 : 1;
  return { value: sign * (deg + min / 60 + sec / 3600), hemi };
}

export function parseCoordinatePair(
  raw: string,
  order: 'lat-lng' | 'lng-lat' = 'lat-lng'
): MapCoords | undefined {
  const text = raw.trim();
  if (!text) return undefined;

  const decimal = text.match(
    /^(?:loc:)?\s*(-?\d+(?:\.\d+)?)\s*,\s*\+?(-?\d+(?:\.\d+)?)(?:\s*\(.*\))?$/i
  );
  if (decimal) {
    const a = Number(decimal[1]);
    const b = Number(decimal[2]);
    return order === 'lat-lng' ? validCoords(a, b) : validCoords(b, a);
  }

  const cardinal = text.match(/^(\d+(?:\.\d+)?)\s*([NS])[,\s]+(\d+(?:\.\d+)?)\s*([EW])$/i);
  if (cardinal) {
    const lat = Number(cardinal[1]) * (cardinal[2].toUpperCase() === 'S' ? -1 : 1);
    const lng = Number(cardinal[3]) * (cardinal[4].toUpperCase() === 'W' ? -1 : 1);
    return validCoords(lat, lng);
  }

  const dmsParts = text.split(/[,\s]+(?=\d{1,3}°)/);
  if (dmsParts.length === 2) {
    const first = parseDmsPart(dmsParts[0]);
    const second = parseDmsPart(dmsParts[1]);
    if (
      first &&
      second &&
      (first.hemi === 'N' || first.hemi === 'S') &&
      (second.hemi === 'E' || second.hemi === 'W')
    ) {
      return validCoords(first.value, second.value);
    }
  }

  return undefined;
}

function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment.replace(/\+/g, ' ')).trim();
  } catch {
    return segment.replace(/\+/g, ' ').trim();
  }
}

function extractGoogleZoom(url: URL): number | undefined {
  const viewport = url.href.match(/@-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?,(\d+(?:\.\d+)?)z/i);
  if (viewport) return Number(viewport[1]);
  const param = url.searchParams.get('z') || url.searchParams.get('zoom');
  if (param) {
    const parsed = Number(param);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function extractGoogleTarget(url: URL): MapTarget {
  const zoom = extractGoogleZoom(url);
  const full = url.href;

  const exactPins = [...full.matchAll(/!8m2!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)];
  if (exactPins.length) {
    const pin = exactPins[exactPins.length - 1];
    const coords = validCoords(Number(pin[1]), Number(pin[2]), zoom);
    if (coords) return { coords };
  }

  const dataPins = [...full.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)];
  if (dataPins.length) {
    const pin = dataPins[dataPins.length - 1];
    const coords = validCoords(Number(pin[1]), Number(pin[2]), zoom);
    if (coords) return { coords };
  }

  for (const key of ['query', 'q', 'll', 'center', 'destination', 'daddr']) {
    const value = url.searchParams.get(key);
    if (!value) continue;
    const coords = parseCoordinatePair(value, 'lat-lng');
    if (coords) return { coords: zoom ? { ...coords, zoom } : coords };
  }

  const pathMatch = url.pathname.match(/^\/maps\/(?:place|search)\/([^/]+)/i);
  const pathSegment = pathMatch ? decodeSegment(pathMatch[1]) : '';
  if (pathSegment && !pathSegment.startsWith('@')) {
    const coords = parseCoordinatePair(pathSegment, 'lat-lng');
    if (coords) return { coords: zoom ? { ...coords, zoom } : coords };
  }

  const viewport = full.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?)z)?/i);
  if (viewport) {
    const coords = validCoords(
      Number(viewport[1]),
      Number(viewport[2]),
      viewport[3] ? Number(viewport[3]) : zoom
    );
    if (coords) return { coords };
  }

  for (const key of ['query', 'q']) {
    const value = url.searchParams.get(key)?.trim();
    if (value && !/^cid:/i.test(value)) return { query: value };
  }

  if (pathSegment && !pathSegment.startsWith('@')) {
    return { query: pathSegment };
  }

  return {};
}

function extractMapyTarget(url: URL): MapTarget {
  const zParam = url.searchParams.get('z') || url.searchParams.get('zoom');
  const zoom =
    zParam && Number.isFinite(Number(zParam)) && Number(zParam) > 0 ? Number(zParam) : undefined;

  if (url.searchParams.get('source') === 'coor') {
    const id = url.searchParams.get('id');
    if (id) {
      const coords = parseCoordinatePair(id, 'lng-lat');
      if (coords) return { coords: zoom ? { ...coords, zoom } : coords };
    }
  }

  const center = url.searchParams.get('center');
  if (center) {
    const coords = parseCoordinatePair(center, 'lng-lat');
    if (coords) return { coords: zoom ? { ...coords, zoom } : coords };
  }

  const x = url.searchParams.get('x');
  const y = url.searchParams.get('y');
  if (x && y) {
    const coords = validCoords(Number(y), Number(x), zoom);
    if (coords) return { coords };
  }

  const q = url.searchParams.get('q')?.trim();
  if (q) {
    const coords = parseCoordinatePair(q, 'lat-lng');
    if (coords) return { coords: zoom ? { ...coords, zoom } : coords };
    return { query: q };
  }

  return {};
}

export function extractMapTarget(rawUrl: string, provider?: 'google' | 'mapy'): MapTarget {
  const url = parseHttpUrl(rawUrl);
  if (!url) return {};
  const detected = provider ?? detectMapProvider(rawUrl);
  if (detected === 'google') return extractGoogleTarget(url);
  if (detected === 'mapy') return extractMapyTarget(url);
  return {};
}

function formatCoord(value: number) {
  return Number(value.toFixed(7)).toString();
}

export function buildConvertedMapUrl(
  targetProvider: 'google' | 'mapy',
  target: MapTarget
): string | null {
  if (target.coords) {
    const lat = formatCoord(target.coords.lat);
    const lng = formatCoord(target.coords.lng);
    if (targetProvider === 'mapy') {
      const zoom = Math.min(20, Math.max(1, Math.round(target.coords.zoom ?? 16)));
      return `https://mapy.com/fnc/v1/showmap?center=${lng},${lat}&zoom=${zoom}&marker=true`;
    }
    return `https://www.google.com/maps/search/?api=1&query=${lat}%2C${lng}`;
  }
  if (target.query) {
    const encoded = encodeURIComponent(target.query);
    if (targetProvider === 'mapy') return `https://mapy.com/zakladni?q=${encoded}`;
    return `https://www.google.com/maps/search/?api=1&query=${encoded}`;
  }
  return null;
}

export function buildLocationLinks(
  locationUrl: string,
  resolvedUrl = '',
  address = ''
): LocationLinkItem[] {
  const href = locationUrl.trim();
  const cleanAddress = address.trim();
  if (!href) return [];

  const provider = detectMapProvider(href);
  if (provider === 'generic') {
    return [{ label: cleanAddress || 'Location link', href, provider: 'generic' }];
  }

  const primaryName = provider === 'google' ? 'Google Maps' : 'Mapy.cz';
  const primary: LocationLinkItem = {
    label: cleanAddress ? `${primaryName} (${cleanAddress})` : primaryName,
    href,
    provider
  };

  const secondaryProvider: 'google' | 'mapy' = provider === 'google' ? 'mapy' : 'google';
  const directTarget = extractMapTarget(href, provider);
  const resolvedTarget =
    !directTarget.coords && resolvedUrl.trim() ? extractMapTarget(resolvedUrl, provider) : {};

  const target: MapTarget = directTarget.coords
    ? directTarget
    : resolvedTarget.coords
      ? resolvedTarget
      : directTarget.query
        ? directTarget
        : resolvedTarget.query
          ? resolvedTarget
          : cleanAddress
            ? { query: cleanAddress }
            : {};

  const convertedHref = buildConvertedMapUrl(secondaryProvider, target);
  if (!convertedHref) return [primary];

  return [
    primary,
    {
      label: secondaryProvider === 'google' ? 'Google Maps' : 'Mapy.cz',
      href: convertedHref,
      provider: secondaryProvider
    }
  ];
}
