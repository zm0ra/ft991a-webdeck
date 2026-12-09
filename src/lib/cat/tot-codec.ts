/**
 * Pure CAT1711D L186 codec: EX036 P2 is exactly 00..30 (00=OFF).
 * A reported setting is not evidence of RF cutoff, coverage or no-rekey.
 * Encoding OFF is needed to represent the manual, not permission to write it.
 */
export const TX_TOT_READ_COMMAND = 'EX036;';

export function encodeTxTot(minutes: number): string {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 30) {
    throw new Error('TX TOT requires an integer from 0 to 30');
  }
  return `EX036${String(minutes).padStart(2, '0')};`;
}

export function decodeTxTot(frame: string): number {
  // The length also rejects a trailing newline, which JavaScript $ alone allows.
  if (typeof frame !== 'string' || frame.length !== 8 || !/^EX036(?:0[0-9]|[12][0-9]|30);$/.test(frame)) {
    throw new Error('Expected an exact EX036 reply with two digits from 00 to 30');
  }
  return Number(frame.slice(5, 7));
}
