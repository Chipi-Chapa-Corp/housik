import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { foodImageStorage } from '../src/lib/server/food-image-files';
import {
  enrichReceiptProducts,
  normalizeProductQuery,
  pruneUnusedImages,
  resolveProductImage,
  searchSearxngImage
} from '../src/lib/server/product-image-search';

async function fixturePng(r = 210, g = 80, b = 40) {
  return sharp({ create: { width: 120, height: 120, channels: 3, background: { r, g, b } } })
    .png()
    .toBuffer();
}

function createDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE product_image_cache (query_key TEXT PRIMARY KEY, image TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE expenses (id TEXT PRIMARY KEY, image TEXT NOT NULL DEFAULT '');
    CREATE TABLE receipt_drafts (id TEXT PRIMARY KEY, items TEXT NOT NULL);
  `);
  return db;
}

test('enrichReceiptProducts deduplicates queries, caches results, and converts to webp', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'housik-exp-img-'));
  const store = foodImageStorage(join(dir, 'expense-images'));
  store.check();
  const db = createDb();
  const png = await fixturePng();
  let searxCalls = 0;

  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    if (url.startsWith('http://searxng:8080/search?')) {
      searxCalls++;
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('categories'), 'images');
      assert.equal(parsed.searchParams.get('format'), 'json');
      return Response.json({
        results: [
          {
            img_src: 'https://shop.example/blocked.jpg',
            thumbnail_src: 'https://tbn.example/thumb.png',
            resolution: '1200×1200'
          }
        ]
      });
    }
    if (url === 'https://shop.example/blocked.jpg') return new Response('', { status: 403 });
    if (url === 'https://tbn.example/thumb.png')
      return new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png' } });
    return new Response('', { status: 404 });
  };

  try {
    const enriched = await enrichReceiptProducts(
      db,
      store,
      [
        {
          title: 'Чипсы Bohemia пицца',
          original_title: 'Bohemia vroubky s pizza 12',
          search_query: 'Bohemia vroubky pizza 120g',
          amount: 4490,
          currency: 'CZK'
        },
        {
          title: 'Чипсы Bohemia пицца',
          original_title: 'Bohemia vroubky s pizza 12',
          search_query: '  bohemia   vroubky pizza 120g ',
          amount: 4490,
          currency: 'CZK'
        },
        {
          title: 'Охлаждённый товар',
          original_title: 'Chlazené',
          search_query: null,
          amount: 700,
          currency: 'CZK'
        }
      ],
      { baseUrl: 'http://searxng:8080', fetch: fetcher }
    );

    assert.equal(searxCalls, 1);
    assert.ok(enriched[0].image);
    assert.equal(enriched[0].image, enriched[1].image);
    assert.equal(enriched[2].image, undefined);

    const saved = await store.read(enriched[0].image!);
    const meta = await sharp(saved).metadata();
    assert.equal(meta.format, 'webp');

    const secondPass = await resolveProductImage(db, store, 'BOHEMIA VROUBKY PIZZA 120G', {
      baseUrl: 'http://searxng:8080',
      fetch: fetcher
    });
    assert.equal(secondPass, enriched[0].image);
    assert.equal(searxCalls, 1);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('searchSearxngImage blocks loopback and private URLs for non-loopback searxng hosts', async () => {
  let fetchedLocal = false;
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    if (url.startsWith('http://searxng:8080/search?')) {
      return Response.json({
        results: [
          {
            img_src: 'http://127.0.0.1:4827/secret',
            thumbnail_src: 'https://169.254.169.254/latest/meta-data'
          }
        ]
      });
    }
    fetchedLocal = true;
    return new Response('nope');
  };
  const result = await searchSearxngImage('Birell', {
    baseUrl: 'http://searxng:8080',
    fetch: fetcher
  });
  assert.equal(result, null);
  assert.equal(fetchedLocal, false);
});

test('negative cache avoids immediate retries and expires after TTL', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'housik-exp-miss-'));
  const store = foodImageStorage(join(dir, 'expense-images'));
  store.check();
  const db = createDb();
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++;
    return Response.json({ results: [] });
  };
  try {
    const t0 = 1_700_000_000_000;
    assert.equal(
      await resolveProductImage(db, store, 'Unknown item', {
        baseUrl: 'http://searxng:8080',
        fetch: fetcher,
        now: t0
      }),
      ''
    );
    assert.equal(calls, 1);
    assert.equal(
      await resolveProductImage(db, store, 'unknown item', {
        baseUrl: 'http://searxng:8080',
        fetch: fetcher,
        now: t0 + 60_000
      }),
      ''
    );
    assert.equal(calls, 1);
    assert.equal(
      await resolveProductImage(db, store, 'unknown item', {
        baseUrl: 'http://searxng:8080',
        fetch: fetcher,
        now: t0 + 8 * 24 * 60 * 60 * 1000
      }),
      ''
    );
    assert.equal(calls, 2);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('pruneUnusedImages keeps referenced files and removes orphaned files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'housik-exp-prune-'));
  const store = foodImageStorage(join(dir, 'expense-images'));
  store.check();
  const db = createDb();
  const idKeep = '11111111-1111-4111-8111-111111111111';
  const idOrphan = '22222222-2222-4222-8222-222222222222';
  const bytes = await fixturePng();
  try {
    await store.put(idKeep, bytes);
    await store.put(idOrphan, bytes);
    db.prepare('INSERT INTO expenses VALUES(?,?)').run('e1', idKeep);
    await pruneUnusedImages(db, store, [idKeep, idOrphan]);
    assert.deepEqual(await readdir(join(dir, 'expense-images')), [idKeep]);
    assert.equal(normalizeProductQuery('  A   B  '), 'a b');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
