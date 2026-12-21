import zlib from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Pure Node.js PNG decoder supporting 8-bit non-interlaced PNGs (color types 0, 2, 4, 6).
 * Returns { width, height, rgba: Uint8Array } where rgba length is width * height * 4.
 */
export function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    buffer = Buffer.from(buffer);
  }
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks = [];

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) {
      throw new Error(`Truncated PNG chunk: ${type}`);
    }
    const data = buffer.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0) {
    throw new Error('PNG missing valid IHDR dimensions');
  }
  if (bitDepth !== 8) {
    throw new Error(`Unsupported PNG bit depth: ${bitDepth}`);
  }
  if (interlace !== 0) {
    throw new Error('Interlaced PNG is not supported');
  }

  const channelsMap = { 0: 1, 2: 3, 4: 2, 6: 4 };
  const bpp = channelsMap[colorType];
  if (!bpp) {
    throw new Error(`Unsupported PNG color type: ${colorType}`);
  }

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const expectedLen = height * (1 + stride);
  if (inflated.length < expectedLen) {
    throw new Error(`PNG IDAT shorter than expected (${inflated.length} < ${expectedLen})`);
  }

  const raw = new Uint8Array(height * stride);
  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = inflated[src++];
    const rowStart = y * stride;
    const prevStart = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const val = inflated[src++];
      const a = x >= bpp ? raw[rowStart + x - bpp] : 0;
      const b = y > 0 ? raw[prevStart + x] : 0;
      const c = y > 0 && x >= bpp ? raw[prevStart + x - bpp] : 0;
      let recon;
      switch (filter) {
        case 0:
          recon = val;
          break;
        case 1:
          recon = (val + a) & 0xff;
          break;
        case 2:
          recon = (val + b) & 0xff;
          break;
        case 3:
          recon = (val + ((a + b) >> 1)) & 0xff;
          break;
        case 4:
          recon = (val + paethPredictor(a, b, c)) & 0xff;
          break;
        default:
          throw new Error(`Invalid PNG filter byte: ${filter}`);
      }
      raw[rowStart + x] = recon;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * bpp;
    const d = i * 4;
    if (colorType === 6) {
      rgba[d] = raw[s];
      rgba[d + 1] = raw[s + 1];
      rgba[d + 2] = raw[s + 2];
      rgba[d + 3] = raw[s + 3];
    } else if (colorType === 2) {
      rgba[d] = raw[s];
      rgba[d + 1] = raw[s + 1];
      rgba[d + 2] = raw[s + 2];
      rgba[d + 3] = 255;
    } else if (colorType === 0) {
      rgba[d] = raw[s];
      rgba[d + 1] = raw[s];
      rgba[d + 2] = raw[s];
      rgba[d + 3] = 255;
    } else if (colorType === 4) {
      rgba[d] = raw[s];
      rgba[d + 1] = raw[s];
      rgba[d + 2] = raw[s];
      rgba[d + 3] = raw[s + 1];
    }
  }

  return { width, height, rgba };
}

/** Encode an RGBA buffer as a valid 8-bit PNG (used by selftest for synthetic blank/non-blank fixtures). */
export function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + stride)] = 0; // filter None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (1 + stride) + 1);
  }
  const idat = zlib.deflateSync(raw);

  function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc ^= buf[i];
      for (let j = 0; j < 8; j++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function chunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Analyze pixel statistics over a normalized region { x0, y0, x1, y1 } in [0, 1].
 * Returns { meanLuma, stddevLuma, nonWhiteRatio, nonUniformRatio, sampleCount }.
 */
export function analyzeRegion(img, region = { x0: 0, y0: 0, x1: 1, y1: 1 }) {
  const xStart = Math.max(0, Math.floor(img.width * region.x0));
  const xEnd = Math.min(img.width, Math.ceil(img.width * region.x1));
  const yStart = Math.max(0, Math.floor(img.height * region.y0));
  const yEnd = Math.min(img.height, Math.ceil(img.height * region.y1));

  // Subsample large screenshots for fast verification without losing fidelity.
  const stepX = Math.max(1, Math.floor((xEnd - xStart) / 200));
  const stepY = Math.max(1, Math.floor((yEnd - yStart) / 200));

  let sum = 0;
  let sumSq = 0;
  let nonWhite = 0;
  let count = 0;
  let r0 = -1;
  let g0 = -1;
  let b0 = -1;
  let diffFromFirst = 0;

  for (let y = yStart; y < yEnd; y += stepY) {
    for (let x = xStart; x < xEnd; x += stepX) {
      const idx = (y * img.width + x) * 4;
      const r = img.rgba[idx];
      const g = img.rgba[idx + 1];
      const b = img.rgba[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      sum += luma;
      sumSq += luma * luma;
      if (r < 245 || g < 245 || b < 245) {
        nonWhite++;
      }
      if (r0 === -1) {
        r0 = r;
        g0 = g;
        b0 = b;
      } else if (Math.abs(r - r0) + Math.abs(g - g0) + Math.abs(b - b0) > 12) {
        diffFromFirst++;
      }
      count++;
    }
  }

  if (count === 0) {
    return { meanLuma: 255, stddevLuma: 0, nonWhiteRatio: 0, nonUniformRatio: 0, sampleCount: 0 };
  }
  const mean = sum / count;
  const variance = Math.max(0, sumSq / count - mean * mean);
  return {
    meanLuma: mean,
    stddevLuma: Math.sqrt(variance),
    nonWhiteRatio: nonWhite / count,
    nonUniformRatio: diffFromFirst / count,
    sampleCount: count,
  };
}

/** Compute fraction of sampled pixels that differ by > threshold in RGB sum between two images. */
export function imageDiffRatio(imgA, imgB, region = { x0: 0, y0: 0.12, x1: 1, y1: 0.9 }, threshold = 24) {
  if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
    return 1; // Different dimensions definitely differ.
  }
  const xStart = Math.max(0, Math.floor(imgA.width * region.x0));
  const xEnd = Math.min(imgA.width, Math.ceil(imgA.width * region.x1));
  const yStart = Math.max(0, Math.floor(imgA.height * region.y0));
  const yEnd = Math.min(imgA.height, Math.ceil(imgA.height * region.y1));

  const stepX = Math.max(1, Math.floor((xEnd - xStart) / 200));
  const stepY = Math.max(1, Math.floor((yEnd - yStart) / 200));

  let diff = 0;
  let total = 0;
  for (let y = yStart; y < yEnd; y += stepY) {
    for (let x = xStart; x < xEnd; x += stepX) {
      const idx = (y * imgA.width + x) * 4;
      const d =
        Math.abs(imgA.rgba[idx] - imgB.rgba[idx]) +
        Math.abs(imgA.rgba[idx + 1] - imgB.rgba[idx + 1]) +
        Math.abs(imgA.rgba[idx + 2] - imgB.rgba[idx + 2]);
      if (d > threshold) diff++;
      total++;
    }
  }
  return total === 0 ? 0 : diff / total;
}
