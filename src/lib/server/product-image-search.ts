import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { MAX_FOOD_IMAGE_BYTES, prepareFoodImage } from './food-image-files';
import type { ReceiptProduct } from '../receipts';

const MISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SEARCH_CONCURRENCY = 4;
const TOTAL_ENRICH_TIMEOUT_MS = 12_000;
const DIRECT_FETCH_TIMEOUT_MS = 3_500;
const THUMB_FETCH_TIMEOUT_MS = 4_000;

export type ProductImageCandidate = {
  img_src?: string;
  thumbnail_src?: string;
  resolution?: string;
};

export type ImageStore = {
  put: (id: string, bytes: Buffer) => Promise<void>;
  read: (id: string) => Promise<Buffer>;
  remove: (id: string) => Promise<void>;
};

export function normalizeProductQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
}

function isAllowedImageUrl(raw: string, allowLoopback: boolean): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && !(allowLoopback && parsed.protocol === 'http:')) return false;
  const host = parsed.hostname.toLowerCase();
  if (allowLoopback && (host === '127.0.0.1' || host === 'localhost' || host === '[::1]')) {
    return true;
  }
  if (
    host === 'localhost' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^0\./.test(host) ||
    /^\[?(fc|fd|fe80)/i.test(host)
  ) {
    return false;
  }
  return true;
}

function hasReasonableAspect(candidate: ProductImageCandidate): boolean {
  if (!candidate.resolution) return true;
  const match = candidate.resolution.match(/(\d+)\s*[x×]\s*(\d+)/i);
  if (!match) return true;
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!w || !h) return true;
  const ratio = w / h;
  return ratio >= 0.25 && ratio <= 4;
}

async function readBoundedBytes(response: Response): Promise<Buffer> {
  const length = Number(response.headers.get('content-length') || 0);
  if (length > MAX_FOOD_IMAGE_BYTES) throw new Error('Image too large.');
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MAX_FOOD_IMAGE_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error('Image too large.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

async function downloadAndPrepare(
  url: string,
  timeoutMs: number,
  allowLoopback: boolean,
  fetcher: typeof fetch,
  signal?: AbortSignal
): Promise<Buffer | null> {
  if (!isAllowedImageUrl(url, allowLoopback)) return null;
  if (/\.svg(\?|$)/i.test(url)) return null;
  try {
    const response = await fetcher(url, {
      redirect: 'follow',
      headers: { Accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8' },
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])])
    });
    if (!response.ok) return null;
    if (!isAllowedImageUrl(response.url || url, allowLoopback)) return null;
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.startsWith('image/') && !contentType.includes('octet-stream')) {
      return null;
    }
    const raw = await readBoundedBytes(response);
    if (!raw.length) return null;
    return await prepareFoodImage(raw);
  } catch {
    return null;
  }
}

export async function searchSearxngImage(
  query: string,
  options: {
    baseUrl: string;
    fetch?: typeof fetch;
    signal?: AbortSignal;
  }
): Promise<Buffer | null> {
  const base = options.baseUrl.replace(/\/+$/, '');
  if (!base) return null;
  const fetcher = options.fetch ?? fetch;
  const allowLoopback = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(base);
  const endpoint = `${base}/search?q=${encodeURIComponent(query)}&categories=images&language=cs-CZ&format=json`;
  let candidates: ProductImageCandidate[] = [];
  try {
    const response = await fetcher(endpoint, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.any([
        AbortSignal.timeout(6_000),
        ...(options.signal ? [options.signal] : [])
      ])
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { results?: ProductImageCandidate[] };
    if (Array.isArray(payload.results)) candidates = payload.results;
  } catch {
    return null;
  }

  for (const candidate of candidates.filter(hasReasonableAspect).slice(0, 3)) {
    if (options.signal?.aborted) return null;
    if (candidate.img_src) {
      const prepared = await downloadAndPrepare(
        candidate.img_src,
        DIRECT_FETCH_TIMEOUT_MS,
        allowLoopback,
        fetcher,
        options.signal
      );
      if (prepared) return prepared;
    }
    if (candidate.thumbnail_src) {
      const prepared = await downloadAndPrepare(
        candidate.thumbnail_src,
        THUMB_FETCH_TIMEOUT_MS,
        allowLoopback,
        fetcher,
        options.signal
      );
      if (prepared) return prepared;
    }
  }
  return null;
}

export async function resolveProductImage(
  db: Database.Database,
  store: ImageStore,
  query: string,
  options: {
    baseUrl: string;
    fetch?: typeof fetch;
    signal?: AbortSignal;
    now?: number;
  }
): Promise<string> {
  const key = normalizeProductQuery(query);
  if (!key) return '';
  const now = options.now ?? Date.now();
  const cached = db
    .prepare('SELECT image, created FROM product_image_cache WHERE query_key=?')
    .get(key) as { image: string; created: number } | undefined;
  if (cached) {
    if (cached.image) return cached.image;
    if (now - cached.created < MISS_TTL_MS) return '';
  }
  if (!options.baseUrl) return '';
  const prepared = await searchSearxngImage(query, options);
  if (!prepared) {
    db.prepare(
      'INSERT INTO product_image_cache(query_key, image, created) VALUES(?,?,?) ON CONFLICT(query_key) DO UPDATE SET image=excluded.image, created=excluded.created'
    ).run(key, '', now);
    return '';
  }
  const imageId = randomUUID();
  await store.put(imageId, prepared);
  try {
    db.prepare(
      'INSERT INTO product_image_cache(query_key, image, created) VALUES(?,?,?) ON CONFLICT(query_key) DO UPDATE SET image=excluded.image, created=excluded.created'
    ).run(key, imageId, now);
  } catch (cause) {
    await store.remove(imageId).catch(() => {});
    throw cause;
  }
  return imageId;
}

export async function enrichReceiptProducts(
  db: Database.Database,
  store: ImageStore,
  products: ReceiptProduct[],
  options: {
    baseUrl: string;
    fetch?: typeof fetch;
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<ReceiptProduct[]> {
  if (!options.baseUrl || !products.length) return products;
  const uniqueQueries = new Map<string, string>();
  for (const product of products) {
    if (!product.search_query) continue;
    const key = normalizeProductQuery(product.search_query);
    if (key && !uniqueQueries.has(key)) uniqueQueries.set(key, product.search_query);
  }
  if (!uniqueQueries.size) return products;

  const budgetSignal = AbortSignal.any([
    AbortSignal.timeout(options.timeoutMs ?? TOTAL_ENRICH_TIMEOUT_MS),
    ...(options.signal ? [options.signal] : [])
  ]);
  const entries = [...uniqueQueries.entries()];
  const resolved = new Map<string, string>();
  let index = 0;

  await Promise.all(
    Array.from({ length: Math.min(SEARCH_CONCURRENCY, entries.length) }, async () => {
      while (index < entries.length && !budgetSignal.aborted) {
        const [key, rawQuery] = entries[index++];
        try {
          const imageId = await resolveProductImage(db, store, rawQuery, {
            ...options,
            signal: budgetSignal
          });
          if (imageId) resolved.set(key, imageId);
        } catch {
          // Image enrichment is best-effort; never fail a receipt scan.
        }
      }
    })
  );

  return products.map((product) => {
    const key = product.search_query ? normalizeProductQuery(product.search_query) : '';
    const image = key ? resolved.get(key) : undefined;
    return image ? { ...product, image } : product;
  });
}

export async function pruneUnusedImages(
  db: Database.Database,
  store: ImageStore,
  imageIds: string[]
) {
  const unique = [...new Set(imageIds.filter(Boolean))];
  if (!unique.length) return;
  const referencedInDrafts = new Set<string>();
  const drafts = db.prepare('SELECT items FROM receipt_drafts').all() as { items: string }[];
  for (const draft of drafts) {
    try {
      const items = JSON.parse(draft.items) as { image?: string }[];
      for (const item of items) if (item?.image) referencedInDrafts.add(item.image);
    } catch {
      // Ignore malformed draft payloads.
    }
  }
  await Promise.all(
    unique.map(async (imageId) => {
      if (referencedInDrafts.has(imageId)) return;
      const inExpense = db.prepare('SELECT 1 FROM expenses WHERE image=? LIMIT 1').get(imageId);
      if (inExpense) return;
      const inCache = db
        .prepare('SELECT 1 FROM product_image_cache WHERE image=? LIMIT 1')
        .get(imageId);
      if (inCache) return;
      await store.remove(imageId).catch(() => {});
    })
  );
}
