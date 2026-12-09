import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exDescriptors, getExDescriptor } from '../../src/lib/cat/ex-profile';

type ManualRow = { id: string; name: string; range: string; access: string; manual_pages: string };
type ManualFixture = { provenance: string; source_record: string; menu_count: number; menus: ManualRow[] };
// Small, checked-in documentary oracle. It is included with corresponding
// source builds and is not generated from ex-profile.ts or catalog.generated.json.
const manualFixture = JSON.parse(readFileSync('tests/fixtures/ex-manual-index.json', 'utf8')) as ManualFixture;
const menuRows = manualFixture.menus.map(row => ({ ...row, number: Number(row.id.slice(2)), sources: row.manual_pages }));

describe('V03a independent FT-991A EX menu contract', () => {
  it('matches the approved manual audit for every EX identifier and excludes the legacy 154th row', () => {
    expect(manualFixture.menu_count).toBe(153);
    expect(manualFixture.provenance).toContain('OM2111A');
    expect(manualFixture.provenance).toContain('CAT1711-D');
    expect(manualFixture.provenance).toContain('WIRES1712-C');
    expect(menuRows).toHaveLength(153);
    expect(menuRows.map(row => row.number)).toEqual(Array.from({ length: 153 }, (_, i) => i + 1));
    expect(exDescriptors).toHaveLength(153);
    for (const row of menuRows) {
      const actual = getExDescriptor(row.number);
      expect(actual, `EX${String(row.number).padStart(3, '0')}`).toBeDefined();
      expect(actual?.id).toBe(row.id);
      expect(actual?.label).toBe(row.name);
      expect(row.sources).toMatch(/OM2111A|CAT1711D/);
    }
    expect(getExDescriptor(154)).toBeUndefined();
    expect(menuRows.at(-1)).toMatchObject({ number: 153, name: 'WIRES DG-ID' });
  });

  it('preserves independent domain checks across power, tuner, VOX and WIRES-X', () => {
    for (const [number, minimum, maximum] of [[137, 5, 100], [138, 5, 100], [139, 5, 50], [140, 5, 50]] as const) {
      const row = getExDescriptor(number)!;
      expect(row.min, `EX${number} lower bound`).toBe(minimum);
      expect(row.max, `EX${number} upper bound`).toBe(maximum);
      expect(row.writable).toBe(true);
    }
    expect(getExDescriptor(141)?.choices?.map(choice => choice.label)).toEqual(['OFF', 'INTERNAL', 'EXTERNAL', 'ATAS', 'LAMP']);
    expect(getExDescriptor(142)?.choices?.map(choice => choice.label)).toEqual(['MIC', 'DATA']);
    expect(getExDescriptor(153)?.choices?.[0]).toEqual({ value: '00', label: 'AUTO' });
    expect(getExDescriptor(153)?.choices).toHaveLength(100);
    expect(getExDescriptor(153)?.choices?.at(-1)).toEqual({ value: '99', label: 'DG-ID 99' });
  });

  it('keeps unresolved or documented read-only rows out of write admission', () => {
    const documentedReadOnly = menuRows.filter(row => row.access.includes('tylko odczyt'));
    expect(documentedReadOnly.map(row => row.number)).toEqual([15, 31, 32, 33, 36, 47, 55, 60, 68, 69, 71, 76, 87, 100, 108, 147, 149, 151]);
    for (const row of documentedReadOnly) expect(getExDescriptor(row.number)?.writable).toBe(false);
    expect(getExDescriptor(147)?.step).toBeUndefined();
    expect(getExDescriptor(149)?.choices?.map(choice => choice.label)).toEqual(['DISABLE', 'ENABLE']);
    expect(getExDescriptor(151)?.writable).toBe(false);
    expect(menuRows.find(row => row.number === 151)?.range).toMatch(/mapping unresolved/);
  });
});
