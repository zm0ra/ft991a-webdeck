import { expect, it } from 'vitest';
import { parseChirpProposals } from '../../src/lib/cat/chirp-import';
import { CHIRP_CSV_HEADER } from '../../src/lib/cat/chirp-export';

it('imports an exact analog simplex proposal with a quoted name and no radio baseline', () => {
  const csv = `\uFEFF${CHIRP_CSV_HEADER}\r\n1,"A,""B""",145.500001,,0,NFM\r\n`;
  expect(parseChirpProposals(csv).drafts).toEqual([
    { number: 1, patch: { frequencyHz: 145500001, name: 'A,"B"', mode: 'FM-N' }, source: 'file' }
  ]);
});
it.each([
  '1,A,145.5,+,0.6,FM',
  '100,A,145.5,,,FM',
  '1,A,145.5,,,C4FM',
  '1,"broken,145.5,,,FM',
  '1,A,145.5,,,FM\n001,B,146.0,,,FM'
])('rejects unsupported or malformed input as a whole: %s', row => {
  expect(() => parseChirpProposals(`${CHIRP_CSV_HEADER}\n${row}`)).toThrow(/CHIRP wiersz/);
});
