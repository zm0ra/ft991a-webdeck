// FT-991A CAT manual 1711-D, SH table; operating manual OM2111A, WIDTH/NAR.
const ssbHz = [0, 200, 400, 600, 850, 1100, 1350, 1500, 1650, 1800, 1950, 2100, 2200, 2300, 2400, 2500, 2600, 2700, 2800, 2900, 3000, 3200];
const cwDataHz = [0, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 800, 1200, 1400, 1700, 2000, 2400, 3000];

export const filterWidthModes = ['LSB', 'USB', 'CW-U', 'CW-L', 'RTTY-L', 'RTTY-U', 'DATA-L', 'DATA-U'];

export function filterWidthOptions(mode: string | undefined, narrow: boolean): {index: number; hz: number}[] {
  if (!mode || !filterWidthModes.includes(mode)) return [];
  const ssb = mode === 'LSB' || mode === 'USB';
  const cw = mode === 'CW-U' || mode === 'CW-L';
  const boundary = ssb ? 9 : 10;
  const defaults = ssb ? {narrow: 1500, wide: 2400} : cw ? {narrow: 500, wide: 2400} : {narrow: 300, wide: 500};
  const defaultHz = narrow ? defaults.narrow : defaults.wide;
  return (ssb ? ssbHz : cwDataHz)
    .map((hz, index) => ({index, hz: index === 0 ? defaultHz : hz}))
    .filter(({index}) => index === 0 || (narrow ? index <= boundary : index >= boundary));
}
