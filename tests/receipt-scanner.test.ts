import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import {
  fileMime,
  scanProducts,
  receiptPrompt,
  ReceiptError,
  type ReceiptScanCall
} from '../src/lib/server/receipt-scanner';
import { prepareReceiptImages, planVerticalSlices } from '../src/lib/server/receipt-images';
import { variables as envVariables } from '../src/env';
import { reasoningEffort } from '../src/lib/llm-usage';
const bytes = Buffer.from('receipt bytes');
const result = (products: unknown[]) =>
  Response.json({
    output: [{ content: [{ type: 'output_text', text: JSON.stringify({ products }) }] }]
  });
const product = {
  name: 'Mléko 1l',
  translated_name: 'Milk',
  search_query: 'Mleko 1l',
  amount: 125,
  currency: 'EUR'
};

test('live comparison pins the exact production prompt before any paid calls', async () => {
  const pinned = await readFile(new URL('./llm/fixtures/prompt.txt', import.meta.url), 'utf8');
  assert.equal(receiptPrompt, pinned.trimEnd());
});

test('one receipt produces one attached-image request with strict product-array output', async () => {
  let requests = 0;
  const products = await scanProducts(bytes, 'image/png', {
    key: 'fixture-key',
    model: 'fixture-model',
    reasoning: 'low',
    fetch: async (_url, init) => {
      requests++;
      const body = JSON.parse(String(init?.body));
      assert.equal(body.instructions, receiptPrompt);
      assert.equal(body.store, false);
      assert.deepEqual(body.reasoning, { effort: 'low' });
      assert.equal(body.input.length, 1);
      assert.deepEqual(body.input[0].content, [
        {
          type: 'input_image',
          image_url: `data:image/png;base64,${bytes.toString('base64')}`,
          detail: 'high'
        }
      ]);
      assert.equal(body.text.format.strict, true);
      assert.equal(body.text.format.schema.properties.products.type, 'array');
      assert.deepEqual(body.text.format.schema.properties.products.items.required, [
        'name',
        'translated_name',
        'search_query',
        'amount',
        'currency'
      ]);
      assert.deepEqual(body.text.format.schema.properties.products.items.properties.currency.enum, [
        'EUR',
        'CZK',
        null
      ]);
      return result([product]);
    }
  });
  assert.equal(requests, 1);
  assert.deepEqual(products, [
    {
      title: 'Milk',
      original_title: 'Mléko 1l',
      search_query: 'Mleko 1l',
      amount: 125,
      currency: 'EUR'
    }
  ]);
});

test('undetected currencies default to CZK without changing printed amounts', async () => {
  const products = await scanProducts(bytes, 'image/png', {
    key: 'fixture',
    model: 'fixture',
    fetch: async () =>
      result([
        { name: 'Unknown currency', amount: 125, currency: null },
        { name: 'Czech item', amount: 350, currency: 'CZK' },
        { name: 'Euro item', amount: 200, currency: 'EUR' }
      ])
  });
  assert.deepEqual(
    products.map(({ amount, currency }) => ({ amount, currency })),
    [
      { amount: 125, currency: 'CZK' },
      { amount: 350, currency: 'CZK' },
      { amount: 200, currency: 'EUR' }
    ]
  );
});

test('PDF is attached as a file; invalid products are excluded from a best-effort result', async () => {
  const products = await scanProducts(bytes, 'application/pdf', {
    key: 'fixture',
    model: 'fixture',
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.input[0].content[0].type, 'input_file');
      assert.equal(
        body.input[0].content[0].file_data,
        `data:application/pdf;base64,${bytes.toString('base64')}`
      );
      return result([
        product,
        { name: '', amount: 10, currency: 'EUR' },
        { name: 'Bad', amount: -1, currency: 'CZK' }
      ]);
    }
  });
  assert.equal(products.length, 1);
});

test('failures and empty extraction request manual review instead of invented products', async () => {
  for (const response of [
    new Response('secret upstream error', { status: 503 }),
    result([]),
    Response.json({ status: 'incomplete' })
  ]) {
    await assert.rejects(
      scanProducts(bytes, 'image/png', {
        key: 'fixture',
        model: 'fixture',
        fetch: async () => response
      }),
      ReceiptError
    );
  }
  assert.equal(fileMime(Buffer.from('%PDF-1.4')), 'application/pdf');
  assert.throws(() => fileMime(Buffer.from('<html>not an image</html>')), /Use a JPG/);
});

test('provider concurrency is bounded for a multi-receipt batch', async () => {
  let running = 0,
    maximum = 0;
  const fetcher: typeof fetch = async () => {
    running++;
    maximum = Math.max(maximum, running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running--;
    return result([product]);
  };
  await Promise.all(
    Array.from({ length: 6 }, () =>
      scanProducts(bytes, 'image/png', { key: 'fixture', model: 'fixture', fetch: fetcher })
    )
  );
  assert.equal(maximum, 5);
});

test('one usage record is emitted for success and for an HTTP failure', async () => {
  const calls: ReceiptScanCall[] = [];
  await scanProducts(bytes, 'image/png', {
    key: 'fixture',
    model: 'gpt-6-luna',
    reasoning: 'low',
    onCall: (call) => {
      calls.push(call);
    },
    fetch: async () =>
      Response.json({
        id: 'fixture-response',
        usage: {
          input_tokens: 100,
          output_tokens: 20,
          total_tokens: 120,
          output_tokens_details: { reasoning_tokens: 10 }
        },
        output: [
          { content: [{ type: 'output_text', text: JSON.stringify({ products: [product] }) }] }
        ]
      })
  });
  await assert.rejects(
    scanProducts(bytes, 'image/png', {
      key: 'fixture',
      model: 'gpt-6-luna',
      onCall: (call) => {
        calls.push(call);
      },
      fetch: async () => new Response('', { status: 503 })
    })
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[0].responseId, 'fixture-response');
  assert.equal(calls[0].totalTokens, 120);
  assert.equal(calls[0].reasoningTokens, 10);
  assert.equal(calls[0].tileCount, 1);
  assert.equal(calls[0].productCount, 1);
  assert.equal(calls[1].httpStatus, 503);
  assert.equal(calls[1].costUsd, null);
  assert.equal(calls[1].productCount, null);
});

async function makeStripedPng(
  width: number,
  height: number,
  activeRanges: [number, number][]
): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3, 255);
  for (const [start, end] of activeRanges) {
    for (let y = start; y < end; y++) {
      for (let x = 40; x < width - 40; x += 6) {
        const offset = (y * width + x) * 3;
        raw[offset] = 20;
        raw[offset + 1] = 20;
        raw[offset + 2] = 20;
      }
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

test('normal aspect receipt images pass through unmodified', async () => {
  const normal = await makeStripedPng(960, 1280, [[100, 1100]]);
  const prepared = await prepareReceiptImages(normal, 'image/png');
  assert.equal(prepared.sliced, false);
  assert.equal(prepared.width, 960);
  assert.equal(prepared.height, 1280);
  assert.equal(prepared.images.length, 1);
  assert.equal(Buffer.compare(prepared.images[0].buffer, normal), 0);
});

test('tall receipt images are sliced on whitespace gaps, dropping large blank regions', async () => {
  const activeRanges: [number, number][] = [];
  for (let y = 350; y < 3200; y += 44) activeRanges.push([y, y + 24]);
  for (let y = 4400; y < 4800; y += 44) activeRanges.push([y, y + 24]);
  const tall = await makeStripedPng(800, 5000, activeRanges);

  const prepared = await prepareReceiptImages(tall, 'image/png');
  assert.equal(prepared.sliced, true);
  assert.equal(prepared.width, 800);
  assert.equal(prepared.height, 5000);
  assert.ok(prepared.images.length >= 3);

  let totalHeight = 0;
  for (const slice of prepared.images) {
    const meta = await sharp(slice.buffer).metadata();
    assert.equal(meta.width, 800);
    assert.ok(meta.height! <= 2048);
    totalHeight += meta.height!;
  }
  assert.ok(totalHeight < 4200, `expected blank gap to be skipped, got totalHeight=${totalHeight}`);

  const calls: ReceiptScanCall[] = [];
  let sentContent: { type: string; detail?: string }[] = [];
  await scanProducts(tall, 'image/png', {
    key: 'fixture',
    model: 'gpt-6-luna',
    onCall: (call) => {
      calls.push(call);
    },
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      sentContent = body.input[0].content;
      return result([product]);
    }
  });
  assert.equal(sentContent.length, prepared.images.length);
  for (const part of sentContent) {
    assert.equal(part.type, 'input_image');
    assert.equal(part.detail, 'high');
  }
  assert.equal(calls[0].imageWidth, 800);
  assert.equal(calls[0].imageHeight, 5000);
  assert.equal(calls[0].tileCount, prepared.images.length);
  assert.equal(calls[0].productCount, 1);
});

test('dense tall images without quiet gaps still slice with overlap and bounded tile count', () => {
  const dense = new Uint8Array(9000).fill(1);
  const slices = planVerticalSlices(dense, 800);
  assert.ok(slices.length > 1 && slices.length <= 12);
  assert.equal(slices[0].top, 0);
  assert.equal(slices.at(-1)!.top + slices.at(-1)!.height, 9000);
  for (let i = 1; i < slices.length; i++) {
    assert.ok(slices[i].top > slices[i - 1].top);
    assert.ok(slices[i].top < slices[i - 1].top + slices[i - 1].height);
  }
});

test('EXIF-rotated tall images are normalized upright before slicing', async () => {
  const width = 4000;
  const height = 800;
  const raw = Buffer.alloc(width * height * 3, 255);
  for (let x = 200; x < 3800; x += 48) {
    for (let dx = 0; dx < 24; dx++) {
      for (let y = 40; y < height - 40; y += 6) {
        const offset = (y * width + (x + dx)) * 3;
        raw[offset] = 20;
        raw[offset + 1] = 20;
        raw[offset + 2] = 20;
      }
    }
  }
  const rotatedJpeg = await sharp(raw, { raw: { width, height, channels: 3 } })
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 90 })
    .toBuffer();

  const prepared = await prepareReceiptImages(rotatedJpeg, 'image/jpeg');
  assert.equal(prepared.sliced, true);
  assert.equal(prepared.width, 800);
  assert.equal(prepared.height, 4000);
  assert.ok(prepared.images.length >= 2);
  for (const slice of prepared.images) {
    const meta = await sharp(slice.buffer).metadata();
    assert.equal(meta.width, 800);
    assert.ok(meta.height! <= 2048);
  }
});

test('completely blank tall images stay a single untouched image', async () => {
  const blank = await makeStripedPng(800, 4000, []);
  const prepared = await prepareReceiptImages(blank, 'image/png');
  assert.equal(prepared.sliced, false);
  assert.equal(prepared.images.length, 1);
  assert.equal(Buffer.compare(prepared.images[0].buffer, blank), 0);
});

test('receipt scanning model and reasoning default to gpt-6.2-sol high independently of OPENAI_MODEL', async () => {
  const parse = async (
    entry: (typeof envVariables)[keyof typeof envVariables],
    value: string | undefined
  ) => {
    const validated = await entry.schema['~standard'].validate(value);
    assert.ok(!validated.issues);
    return validated.value;
  };
  assert.equal(await parse(envVariables.RECEIPT_OPENAI_MODEL, undefined), 'gpt-6.2-sol');
  assert.equal(await parse(envVariables.RECEIPT_OPENAI_MODEL, ''), 'gpt-6.2-sol');
  assert.equal(
    await parse(envVariables.RECEIPT_OPENAI_MODEL, 'custom-receipt-model'),
    'custom-receipt-model'
  );
  assert.equal(await parse(envVariables.RECEIPT_OPENAI_REASONING_EFFORT, undefined), 'high');
  assert.equal(
    reasoningEffort(await parse(envVariables.RECEIPT_OPENAI_REASONING_EFFORT, '')),
    undefined
  );
  assert.equal(await parse(envVariables.OPENAI_MODEL, undefined), 'gpt-6.1-sol');
  assert.equal(await parse(envVariables.OPENAI_REASONING_EFFORT, undefined), 'low');
});
