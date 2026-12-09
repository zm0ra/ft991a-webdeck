import { it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { imageDimensions, validateSstvImageHeader } from '../../src/lib/features/sstv/image';

it('reads PNG dimensions before browser decode and enforces the pixel budget', async () => {
  const fixture = new Uint8Array(await readFile('core/testdata/red-1x1.png'));
  expect(imageDimensions(fixture)).toEqual({ width: 1, height: 1 });
  expect(validateSstvImageHeader(fixture)).toEqual({ width: 1, height: 1 });
  const oversized = fixture.slice();
  new DataView(oversized.buffer).setUint32(16, 4097);
  expect(() => validateSstvImageHeader(oversized)).toThrow('4096');
  expect(() => validateSstvImageHeader(new Uint8Array([1, 2, 3]))).toThrow('PNG i JPEG');
});
