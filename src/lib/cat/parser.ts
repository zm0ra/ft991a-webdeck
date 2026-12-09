export type CatFrame = { kind: 'ascii'; frame: string } | { kind: 'clone'; bytes: Uint8Array };
export interface ParserLimits { maxAsciiBytes: number; maxCloneBytes: number }

/** Byte boundaries are explicit. Clone size must come from a verified transaction profile. */
export class CatByteParser {
  private ascii: number[] = [];
  private clone: Uint8Array | null = null;
  private cloneOffset = 0;
  private faulted = false;

  constructor(private readonly limits: ParserLimits) {
    if (!Number.isSafeInteger(limits.maxAsciiBytes) || limits.maxAsciiBytes < 1 ||
      !Number.isSafeInteger(limits.maxCloneBytes) || limits.maxCloneBytes < 1) throw new Error('Invalid CAT parser limits');
  }

  beginClone(byteLength: number): void {
    this.assertHealthy();
    if (this.clone || this.ascii.length || !Number.isSafeInteger(byteLength) ||
      byteLength < 1 || byteLength > this.limits.maxCloneBytes) this.fail();
    this.clone = new Uint8Array(byteLength);
    this.cloneOffset = 0;
  }

  push(bytes: Uint8Array): CatFrame[] {
    this.assertHealthy();
    if (bytes.length > this.limits.maxCloneBytes + this.limits.maxAsciiBytes) this.fail();
    const frames: CatFrame[] = [];
    for (const byte of bytes) {
      if (this.clone) {
        this.clone[this.cloneOffset++] = byte;
        if (this.cloneOffset === this.clone.length) {
          frames.push({ kind: 'clone', bytes: this.clone });
          this.clone = null;
          this.cloneOffset = 0;
        }
        continue;
      }
      if (byte < 32 || byte > 126 || this.ascii.length >= this.limits.maxAsciiBytes) this.fail();
      this.ascii.push(byte);
      if (byte === 59) {
        frames.push({ kind: 'ascii', frame: String.fromCharCode(...this.ascii) });
        this.ascii = [];
      }
    }
    return frames;
  }

  finish(): void {
    this.assertHealthy();
    if (this.clone || this.ascii.length) this.fail();
  }

  /** Reset is explicit and belongs to connection/transaction recovery, never automatic resync. */
  reset(): void { this.ascii = []; this.clone = null; this.cloneOffset = 0; this.faulted = false; }

  private assertHealthy(): void { if (this.faulted) throw new Error('CAT parser requires explicit reset'); }
  private fail(): never { this.faulted = true; throw new Error('Invalid or incomplete CAT byte stream'); }
}
