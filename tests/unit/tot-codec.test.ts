import { describe, it, expect } from 'vitest';
import { encodeTxTot, decodeTxTot, TX_TOT_READ_COMMAND } from '../../src/lib/cat/tot-codec';

// CAT1711D L186: EX036 P2 has two decimal digits, 00..30, 00=OFF.
// OM2111A p131 L5232-5236: nominal minutes; not measured RF cutoff.
describe('source-backed TX TOT codec', () => {
  it('ex036_uses_exact_two_decimal_digits_and_ex032_never_arms_tx', () => {
    const vectors = [[0, 'EX03600;'], [1, 'EX03601;'], [9, 'EX03609;'], [10, 'EX03610;'], [30, 'EX03630;']] as const;
    for (const [minutes, frame] of vectors) {
      expect(encodeTxTot(minutes)).toBe(frame);
      expect(decodeTxTot(frame)).toBe(minutes);
    }
    expect(() => decodeTxTot('EX0323;')).toThrow();
    expect(TX_TOT_READ_COMMAND).toBe('EX036;');
  });
  it('refuses invalid numbers and string prefixes instead of coercing them', () => {
    for (const value of [-1, 31, 1.5, NaN, Infinity, '01junk', '01', null]) {
      expect(() => encodeTxTot(value as number)).toThrow();
    }
  });
  it('requires an exact EX036 reply with no suffix or alternate menu', () => {
    for (const frame of ['EX0323;', 'EX0361;', 'EX03631;', 'EX036-1;', 'EX03601junk;', 'EX03601;\n', ' EX03601;', 'EX03601;TX1;', 'EX036;']) {
      expect(() => decodeTxTot(frame)).toThrow();
    }
  });
});
