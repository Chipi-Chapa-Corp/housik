import sharp, { type Metadata } from 'sharp';

const MAX_INPUT_PIXELS = 64_000_000;
const MAX_SINGLE_HEIGHT = 2048;
const MAX_SINGLE_ASPECT = 2.4;
const MAX_SLICE_HEIGHT = 2048;
const MIN_SLICE_HEIGHT = 1200;
const TARGET_SLICE_ASPECT = 1.8;
const MARGIN_PAD = 24;
const MIN_QUIET_RUN = 4;
const EDGE_CONTRAST = 24;
const MAX_SLICES = 12;

export type ReceiptImageSlice = {
  top: number;
  height: number;
};

export type PreparedReceiptImages = {
  images: { buffer: Buffer; mime: string }[];
  width: number | null;
  height: number | null;
  sliced: boolean;
};

function detectActiveRows(
  data: Buffer,
  width: number,
  height: number,
  channels: number
): Uint8Array {
  const active = new Uint8Array(height);
  const edgeThreshold = Math.max(2, Math.floor(width * 0.004));
  const rowStride = width * channels;
  const lumAt = (offset: number) =>
    channels >= 3
      ? (data[offset] * 77 + data[offset + 1] * 150 + data[offset + 2] * 29) >> 8
      : data[offset];

  for (let y = 0; y < height; y++) {
    const rowStart = y * rowStride;
    const prevRowStart = (y - 1) * rowStride;
    let edges = 0;
    for (let x = 2; x < width; x++) {
      const curr = lumAt(rowStart + x * channels);
      const left = lumAt(rowStart + (x - 2) * channels);
      if (Math.abs(curr - left) > EDGE_CONTRAST) {
        if (++edges > edgeThreshold) break;
      }
      if (y > 0 && (x & 1) === 0) {
        const up = lumAt(prevRowStart + x * channels);
        if (Math.abs(curr - up) > EDGE_CONTRAST) {
          if (++edges > edgeThreshold) break;
        }
      }
    }
    if (edges > edgeThreshold) active[y] = 1;
  }
  return active;
}

function findQuietCut(active: Uint8Array, from: number, to: number, target: number): number | null {
  let bestMid: number | null = null;
  let bestDist = Infinity;
  let runStart = -1;

  for (let y = from; y <= to; y++) {
    const isQuiet = y < to && active[y] === 0;
    if (isQuiet) {
      if (runStart === -1) runStart = y;
    } else if (runStart !== -1) {
      const runLen = y - runStart;
      if (runLen >= MIN_QUIET_RUN) {
        const mid = Math.floor((runStart + y) / 2);
        const dist = Math.abs(mid - target);
        if (dist < bestDist || (dist === bestDist && mid > (bestMid ?? -1))) {
          bestDist = dist;
          bestMid = mid;
        }
      }
      runStart = -1;
    }
  }
  return bestMid;
}

function findContentSegments(
  active: Uint8Array,
  height: number,
  minBlankGap: number
): ReceiptImageSlice[] {
  const segments: { start: number; end: number }[] = [];
  let segStart = -1;
  let quietStart = -1;

  for (let y = 0; y < height; y++) {
    if (active[y] === 1) {
      if (segStart === -1) segStart = y;
      quietStart = -1;
    } else if (segStart !== -1) {
      if (quietStart === -1) quietStart = y;
      if (y - quietStart + 1 >= minBlankGap) {
        segments.push({ start: segStart, end: quietStart });
        segStart = -1;
        quietStart = -1;
      }
    }
  }
  if (segStart !== -1) {
    segments.push({ start: segStart, end: quietStart === -1 ? height : quietStart });
  }
  if (!segments.length) return [];

  const padded: ReceiptImageSlice[] = [];
  for (const segment of segments) {
    const top = Math.max(0, segment.start - MARGIN_PAD);
    const bottom = Math.min(height, segment.end + MARGIN_PAD);
    const prev = padded.at(-1);
    if (prev && top <= prev.top + prev.height) {
      prev.height = Math.max(prev.top + prev.height, bottom) - prev.top;
    } else {
      padded.push({ top, height: bottom - top });
    }
  }
  return padded;
}

function sliceSegment(
  active: Uint8Array,
  segment: ReceiptImageSlice,
  targetHeight: number,
  overlap: number
): ReceiptImageSlice[] {
  const segEnd = segment.top + segment.height;
  if (segment.height <= targetHeight) return [segment];

  const searchWindow = Math.round(targetHeight * 0.25);
  const minStep = Math.max(1, Math.floor(targetHeight * 0.5));
  const slices: ReceiptImageSlice[] = [];
  let top = segment.top;

  while (top < segEnd) {
    const limit = Math.min(segEnd, top + targetHeight);
    if (limit >= segEnd) {
      slices.push({ top, height: segEnd - top });
      break;
    }

    const searchFrom = Math.max(top + minStep, limit - searchWindow);
    const cut = findQuietCut(active, searchFrom, limit, limit);
    const end = cut ?? limit;

    if (segEnd - top <= MAX_SLICE_HEIGHT && segEnd - end <= overlap + 80) {
      slices.push({ top, height: segEnd - top });
      break;
    }

    slices.push({ top, height: end - top });

    const overlapTarget = Math.max(top + minStep, end - overlap);
    const snappedNext =
      cut !== null
        ? findQuietCut(active, Math.max(top + minStep, overlapTarget - overlap), end, overlapTarget)
        : null;
    top = snappedNext !== null && snappedNext < end ? snappedNext : overlapTarget;
  }

  return slices;
}

export function planVerticalSlices(active: Uint8Array, width: number): ReceiptImageSlice[] {
  const height = active.length;
  const minBlankGap = Math.max(240, Math.round(width * 0.25));
  const segments = findContentSegments(active, height, minBlankGap);
  if (!segments.length) return [{ top: 0, height }];

  let targetHeight = Math.min(
    MAX_SLICE_HEIGHT,
    Math.max(MIN_SLICE_HEIGHT, Math.round(width * TARGET_SLICE_ASPECT))
  );
  const overlap = Math.round(Math.min(180, targetHeight * 0.08));
  let slices = segments.flatMap((segment) => sliceSegment(active, segment, targetHeight, overlap));

  if (slices.length > MAX_SLICES) {
    const totalContentHeight = segments.reduce((sum, segment) => sum + segment.height, 0);
    targetHeight = Math.ceil(totalContentHeight / MAX_SLICES) + overlap;
    slices = segments.flatMap((segment) => sliceSegment(active, segment, targetHeight, overlap));
  }

  return slices;
}

async function encodeSlice(
  raw: Buffer,
  width: number,
  height: number,
  channels: 1 | 2 | 3 | 4,
  slice: ReceiptImageSlice,
  mime: string
): Promise<Buffer> {
  const pipeline = sharp(raw, { raw: { width, height, channels } }).extract({
    left: 0,
    top: slice.top,
    width,
    height: slice.height
  });
  if (mime === 'image/jpeg') return pipeline.jpeg({ quality: 90 }).toBuffer();
  if (mime === 'image/webp') return pipeline.webp({ quality: 90 }).toBuffer();
  return pipeline.png({ compressionLevel: 6 }).toBuffer();
}

export async function prepareReceiptImages(
  buffer: Buffer,
  mime: string
): Promise<PreparedReceiptImages> {
  if (mime === 'application/pdf') {
    return { images: [{ buffer, mime }], width: null, height: null, sliced: false };
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  } catch {
    return { images: [{ buffer, mime }], width: null, height: null, sliced: false };
  }

  if (!metadata.width || !metadata.height) {
    return { images: [{ buffer, mime }], width: null, height: null, sliced: false };
  }

  const rotated = (metadata.orientation ?? 1) >= 5;
  const width = rotated ? metadata.height : metadata.width;
  const height = rotated ? metadata.width : metadata.height;

  if (height <= MAX_SINGLE_HEIGHT || height / width <= MAX_SINGLE_ASPECT) {
    return { images: [{ buffer, mime }], width, height, sliced: false };
  }

  const { data, info } = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .flatten({ background: '#ffffff' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const active = detectActiveRows(data, info.width, info.height, info.channels);
  const plan = planVerticalSlices(active, info.width);

  if (plan.length === 1 && plan[0].top === 0 && plan[0].height === info.height && !rotated) {
    return { images: [{ buffer, mime }], width: info.width, height: info.height, sliced: false };
  }

  const images = await Promise.all(
    plan.map(async (slice) => ({
      buffer: await encodeSlice(data, info.width, info.height, info.channels, slice, mime),
      mime
    }))
  );

  return { images, width: info.width, height: info.height, sliced: true };
}
