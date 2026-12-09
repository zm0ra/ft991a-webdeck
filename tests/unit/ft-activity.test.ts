import { expect, it } from 'vitest';
import { ftActivitySnapshot } from '../../src/lib/features/ftx/activity';

const now = 150_000;
const frame = (text: string, utc = now - 7_500, snrDb = -5, hz = 1500) =>
  ({ text, utc, hz, snrDb, score: 100 });

it('counts distinct transmitters by latest state, keeping the best copy of each message', () => {
  const rows = [
    frame('CQ M7FSE IO94', now - 22_500),
    frame('SP1ZMO M7FSE +03', now - 7_500, -13),
    frame('SP1ZMO M7FSE +03', now - 7_500, 7, 1800),
    frame('CQ DX F4NHZ JN18'),
    frame('DE K1ABC'),
    frame('TNX 73'),
  ];
  const result = ftActivitySnapshot(rows, 'FT4', now, 'qso');
  expect(result.counts).toEqual({ all: 3, cq: 1, qso: 1, other: 1 });
  expect(result.stations).toEqual([{ call: 'M7FSE', status: 'qso', row: rows[2] }]);
  expect(result.history).toHaveLength(5);
  expect(result.history).toContain(rows[5]);
  expect(ftActivitySnapshot([...rows].reverse(), 'FT4', now, 'qso')).toEqual(result);
});

it('expires with actual elapsed slots, even with no new frames', () => {
  const rows = [frame('CQ SP1ZMO JO73', now - 30_000), frame('CQ F4NHZ JN18', now + 15_000)];
  expect(ftActivitySnapshot(rows, 'FT4', now).stations).toHaveLength(0);
  expect(ftActivitySnapshot(rows, 'FT4', now).history).toHaveLength(1);
  expect(ftActivitySnapshot(rows, 'FT8', now).stations).toHaveLength(1);
  expect(ftActivitySnapshot(rows, 'FT4', now + 90_000).history).toHaveLength(0);
});

it('limits history independently of the live station count', () => {
  const rows = Array.from({ length: 60 }, (_, i) => frame('CQ SP' + i + 'ZMO JO73'));
  const result = ftActivitySnapshot(rows, 'FT8', now);
  expect(result.counts.cq).toBe(60);
  expect(result.history).toHaveLength(24);
});
