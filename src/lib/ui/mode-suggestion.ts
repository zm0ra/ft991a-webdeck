import { ftDial } from '../features/ftx/dial';

type SuggestedMode = 'LSB' | 'USB' | 'CW-L' | 'CW-U' | 'DATA-U' | 'RTTY-L' | 'FM';
type Segment = readonly [fromKhz: number, toKhz: number, mode: SuggestedMode];

// IARU Region 1 preferred segments. CW sideband is a WebDeck preference.
const segments: readonly Segment[] = [
  [1810, 1838, 'CW-L'], [1838, 1843, 'DATA-U'], [1843, 2000, 'LSB'],
  [3500, 3570, 'CW-L'], [3570, 3600, 'DATA-U'], [3600, 3800, 'LSB'],
  [5351.5, 5354, 'CW-U'], [5354, 5366, 'USB'], [5366, 5366.5, 'DATA-U'],
  [7000, 7040, 'CW-L'], [7040, 7060, 'DATA-U'], [7060, 7200, 'LSB'],
  [10100, 10130, 'CW-U'], [10130, 10150, 'DATA-U'],
  [14000, 14070, 'CW-U'], [14070, 14099, 'DATA-U'], [14101, 14112, 'DATA-U'], [14112, 14350, 'USB'],
  [18068, 18095, 'CW-U'], [18095, 18109, 'DATA-U'], [18111, 18120, 'DATA-U'], [18120, 18168, 'USB'],
  [21000, 21070, 'CW-U'], [21070, 21120, 'DATA-U'], [21151, 21450, 'USB'],
  [24890, 24915, 'CW-U'], [24915, 24929, 'DATA-U'], [24931, 24940, 'DATA-U'], [24940, 24990, 'USB'],
  [28000, 28070, 'CW-U'], [28070, 28150, 'DATA-U'], [28300, 28320, 'DATA-U'], [28320, 29000, 'USB'],
  [29520, 29590, 'FM'], [29600, 29601, 'FM'], [29620, 29690, 'FM'],
  [50030, 50100, 'CW-U'], [50100, 50300, 'USB'], [50300, 50400, 'DATA-U'],
  [144025, 144100, 'CW-U'], [144150, 144400, 'USB'], [145206, 145562.5, 'FM'],
  [432050, 432050.001, 'CW-U'], [432200, 432200.001, 'USB'], [433400, 433575, 'FM']
];

// Common RTTY activity within shared Region 1 digital segments.
const rttySegments = [
  [3580, 3600], [7040, 7045], [10140, 10150], [14080, 14099],
  [18101, 18109], [21080, 21120], [24920, 24929], [28080, 28150]
] as const;

export function suggestedMode(hz: number | undefined): SuggestedMode | undefined {
  if (hz === undefined) return undefined;
  if (hz === ftDial('FT8', hz) || hz === ftDial('FT4', hz)) return 'DATA-U';
  const khz = hz / 1000;
  if (rttySegments.some(([from, to]) => khz >= from && khz < to)) return 'RTTY-L';
  return segments.find(([from, to]) => khz >= from && khz < to)?.[2];
}
