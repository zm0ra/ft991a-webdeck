import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { radioFunctions } from '../../src/lib/radio/catalog';

type CensusRow = { id: string; name: string; kind: string; panel: string; sources: string };
type CensusFixture = {
  provenance: string;
  source_record: string;
  record_count: number;
  kind_counts: Record<string, number>;
  records: CensusRow[];
};
// Kept as a small documentary snapshot, independent of the generated runtime catalog.
const source = JSON.parse(readFileSync('tests/fixtures/function-census.json', 'utf8')) as CensusFixture;

describe('V03 function inventory census', () => {
  it('matches all 376 documented identities and kinds without count-only acceptance', () => {
    expect(source.provenance).toContain('not generated from catalog.generated.json');
    expect(source.source_record).toBe('docs/releases/1.0/results/audyt-2026-12-05-katalog.md');
    expect(source.record_count).toBe(376);
    expect(source.records).toHaveLength(376);
    expect(new Set(source.records.map(row => row.id)).size).toBe(376);
    expect(radioFunctions).toHaveLength(376);
    expect(new Set(radioFunctions.map(row => row.id)).size).toBe(376);

    const counts: Record<string, number> = {};
    for (const row of radioFunctions) {
      counts[row.kind] = (counts[row.kind] ?? 0) + 1;
    }
    expect(counts).toEqual(source.kind_counts);

    const runtimeById = new Map(radioFunctions.map(row => [row.id, row]));
    for (const expected of source.records) {
      const actual = runtimeById.get(expected.id);
      expect(actual, expected.id).toBeDefined();
      expect(actual?.name, expected.id).toBe(expected.name);
      expect(actual?.kind, expected.id).toBe(expected.kind);
      expect(expected.panel, `${expected.id} panel disposition`).not.toBe('');
      expect(actual?.catStatus, `${expected.id} capability disposition`).toBeTruthy();
      expect(actual?.location?.scope, `${expected.id} location scope`).toBeTruthy();
      if (expected.kind === 'application-operation') {
        expect(expected.sources, expected.id).toBe('');
        expect(actual?.sources, expected.id).toEqual([]);
      } else {
        expect(expected.sources, expected.id).toMatch(/OM\d{4}[A-Z0-9-]*|CAT\d{4}[A-Z0-9-]*|WIRES\d{4}[A-Z0-9-]*|GM\d{4}[A-Z0-9-]*/);
        expect(actual?.sources.length, expected.id).toBeGreaterThan(0);
      }
    }
  });

});
