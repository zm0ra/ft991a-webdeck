// SPDX-License-Identifier: GPL-3.0-only
export const SSTV_IMAGE_LIMITS = { maxBytes: 8 * 1024 * 1024, maxWidth: 4096, maxHeight: 4096, maxPixels: 4_194_304 } as const;

export function imageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) return null;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) return null;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      if (length < 7) return null;
      return { height: (bytes[offset + 3] << 8) | bytes[offset + 4], width: (bytes[offset + 5] << 8) | bytes[offset + 6] };
    }
    offset += length;
  }
  return null;
}

export function validateSstvImageHeader(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 1 || bytes.length > SSTV_IMAGE_LIMITS.maxBytes) throw new Error('Plik przekracza limit 8 MiB.');
  const dimensions = imageDimensions(bytes);
  if (!dimensions) throw new Error('Obsługiwane są obrazy PNG i JPEG.');
  const { width, height } = dimensions;
  if (!width || !height || width > SSTV_IMAGE_LIMITS.maxWidth || height > SSTV_IMAGE_LIMITS.maxHeight || width * height > SSTV_IMAGE_LIMITS.maxPixels) {
    throw new Error('Obraz przekracza limit 4096 x 4096 i 4 megapiksele.');
  }
  return dimensions;
}
