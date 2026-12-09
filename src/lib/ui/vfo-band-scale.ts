// Display-only overview of common activity, in kHz. Adjacent uses are grouped
// for the small dial. Sources: https://www.iaru-r1.org/on-the-air/band-plans/
// and https://www.iaru-r1.org/about-us/committees-and-working-groups/vhf-uhf-shf-committee-c5/vhf-up-bandplanning/
type Segment = readonly [endKHz: number, label: string];
type Band = readonly [name: string, startKHz: number, ...segments: Segment[]];

const bands: Band[] = [
  ['2200 m', 135.7, [137.8, 'CW/DIGI']],
  ['630 m', 472, [475, 'CW'], [479, 'CW/DIGI']],
  ['160 m', 1810, [1838, 'CW'], [1840, 'DIGI'], [2000, 'SSB']],
  ['80 m', 3500, [3570, 'CW'], [3600, 'DIGI'], [3800, 'SSB']],
  ['60 m', 5351.5, [5354, 'CW/DIGI'], [5366, 'USB'], [5366.5, 'DIGI']],
  ['40 m', 7000, [7040, 'CW'], [7060, 'DIGI'], [7200, 'SSB']],
  ['30 m', 10100, [10130, 'CW'], [10150, 'DIGI']],
  ['20 m', 14000, [14070, 'CW'], [14099, 'DIGI'], [14101, 'BCN'], [14112, 'DIGI'], [14350, 'SSB']],
  ['17 m', 18068, [18095, 'CW'], [18109, 'DIGI'], [18111, 'BCN'], [18120, 'DIGI'], [18168, 'SSB']],
  ['15 m', 21000, [21070, 'CW'], [21149, 'DIGI'], [21151, 'BCN'], [21450, 'SSB']],
  ['12 m', 24890, [24915, 'CW'], [24929, 'DIGI'], [24931, 'BCN'], [24940, 'DIGI'], [24990, 'SSB']],
  ['10 m', 28000, [28070, 'CW'], [28190, 'DIGI'], [28300, 'BCN'], [28320, 'DIGI'], [29100, 'SSB/AM'], [29200, 'FM'], [29300, 'DIGI'], [29510, 'SAT'], [29520, ''], [29700, 'FM']],
  ['6 m', 50000, [50030, 'BCN'], [50100, 'CW'], [50300, 'SSB'], [50400, 'DIGI'], [50500, 'BCN'], [52000, 'MIX']],
  ['2 m', 144000, [144025, 'SAT'], [144100, 'CW'], [144150, 'CW/DIGI'], [144400, 'SSB'], [144500, 'BCN'], [144794, 'MIX'], [144975, 'DIGI'], [145806, 'FM/DV'], [146000, 'SAT']],
  ['70 cm', 430000, [432000, 'MIX'], [432100, 'CW/DIGI'], [432400, 'SSB'], [432500, 'BCN'], [433000, 'MIX'], [433600, 'FM/DV'], [435000, 'MIX'], [438000, 'SAT'], [440000, 'MIX']]
];

export function bandScale(hz: number | undefined) {
  if (hz === undefined) return;
  for (const [name, start, ...segments] of bands) {
    const end = segments[segments.length - 1][0];
    const khz = hz / 1000;
    if (khz < start || khz > end) continue;
    const position = (khz - start) / (end - start) * 100;
    const parts = segments.map(([upper, label], index) => ({
      label,
      width: upper - (index ? segments[index - 1][0] : start)
    }));
    return { name, start, end, position, parts };
  }
}
