import { open } from "node:fs/promises";

// a JPEG can hold a large thumbnail ahead of its size
const HEAD_BYTES = 512 * 1024;

type Size = { width: number; height: number };

/** Reads an image's size in pixels from its header, or undefined for a format not known here. */
export async function imageSize(path: string): Promise<Size | undefined> {
  const file = await open(path, "r");
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    const size = sizeFromHeader(buffer.subarray(0, bytesRead));
    return size && size.width > 0 && size.height > 0 ? size : undefined;
  } finally {
    await file.close();
  }
}

export function sizeFromHeader(b: Buffer): Size | undefined {
  try {
    if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) {
      return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    }
    if (b.toString("latin1", 0, 3) === "GIF") {
      return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    }
    if (b.toString("latin1", 0, 2) === "BM") {
      return { width: Math.abs(b.readInt32LE(18)), height: Math.abs(b.readInt32LE(22)) };
    }
    if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
      return webpSize(b);
    }
    if (b.length > 2 && b.readUInt16BE(0) === 0xffd8) {
      return jpegSize(b);
    }
  } catch {
    // a header cut short reads past the buffer's end
  }
  return undefined;
}

function webpSize(b: Buffer): Size | undefined {
  switch (b.toString("latin1", 12, 16)) {
    case "VP8X":
      return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    case "VP8L": {
      const bits = b.readUInt32LE(21);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    case "VP8 ":
      return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    default:
      return undefined;
  }
}

function jpegSize(b: Buffer): Size | undefined {
  let at = 2;
  let turned = false;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) {
      return undefined;
    }
    const marker = b[at + 1];
    const length = b.readUInt16BE(at + 2);
    if (marker === 0xe1 && b.toString("latin1", at + 4, at + 8) === "Exif") {
      turned = exifTurnsSideways(b.subarray(at + 10, at + 2 + length));
    }
    // the start-of-frame markers, less the three in their range that are something else
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const height = b.readUInt16BE(at + 5);
      const width = b.readUInt16BE(at + 7);
      return turned ? { width: height, height: width } : { width, height };
    }
    at += 2 + length;
  }
  return undefined;
}

/** Whether a photo's Exif data asks for a quarter turn, which a browser applies. */
function exifTurnsSideways(tiff: Buffer): boolean {
  try {
    const little = tiff.toString("latin1", 0, 2) === "II";
    const u16 = (i: number) => (little ? tiff.readUInt16LE(i) : tiff.readUInt16BE(i));
    const start = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
    for (let i = 0; i < u16(start); i++) {
      const entry = start + 2 + i * 12;
      if (u16(entry) === 0x0112) {
        return u16(entry + 8) >= 5;
      }
    }
  } catch {
    // damaged Exif data says nothing about the turn
  }
  return false;
}
