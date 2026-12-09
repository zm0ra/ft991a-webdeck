export const cloneImageSize = 32 * 1024;

export interface CloneImage {
  bytes: Uint8Array<ArrayBuffer>;
}

/** The current radio backup contract is a raw FT-991A 32 KiB SPR image. */
export function parseCloneImage(input: Uint8Array): CloneImage {
  if (input.length !== cloneImageSize) throw new Error('Obraz clone musi zawierać dokładnie 32 KiB.');
  return {bytes: Uint8Array.from(input)};
}

export function serializeCloneImage(image: CloneImage): Uint8Array<ArrayBuffer> {
  if (image.bytes.length !== cloneImageSize) throw new Error('Obraz clone musi zawierać dokładnie 32 KiB.');
  return image.bytes.slice();
}
