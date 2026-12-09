import { describe, expect, it } from 'vitest';
import { CHIRP_CSV_HEADER, exportChirpSubset } from '../../src/lib/cat/chirp-export';
import type { MemoryChannel } from '../../src/lib/cat/memory-codec';

const channel = (values: Partial<MemoryChannel>): MemoryChannel => ({
  number: 1, status: 'read', frequencyHz: 146_520_000, mode: 'FM', name: '2M CALL',
  toneMode: 0, shift: 'simplex', rxClarifier: false, txClarifier: false, ...values
});

describe('CHIRP Generic CSV subset export', () => {
  it('exports only fully represented analog readbacks with the supported Generic CSV fields', () => {
    const result = exportChirpSubset([
      channel({ number: 1, name: 'A,"B"' }),
      channel({ number: 2, mode: 'C4FM' }),
      channel({ number: 3, shift: '+' }),
      channel({ number: 4, toneMode: 2 }),
      channel({ number: 5, status: 'unknown' })
    ]);
    expect(result.csv).toBe(`${CHIRP_CSV_HEADER}\r\n"1","A,""B""","146.520000","","","FM"\r\n`);
    expect(result.exported).toEqual([1]);
    expect(result.excluded).toHaveLength(4);
    expect(result.excluded.map(row => row.number)).toEqual([2, 3, 4, 5]);
    expect(result.excluded[2]?.reason).toContain('lacks readable tone frequency/code');
  });

  it('does not substitute clarifier or repeater shift data for unavailable CHIRP values', () => {
    const result = exportChirpSubset([channel({ number: 7, shift: '-', clarifierOffsetHz: 600_000 })]);
    expect(result.exported).toEqual([]);
    expect(result.excluded[0]?.reason).toContain('offset value not present');
  });
});
