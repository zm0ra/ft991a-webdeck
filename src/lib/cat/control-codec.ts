/**
 * Canonical receive/settings controls, adapted from FT-991A WebControl (GPLv3)
 * shack/cat/{codec,controls,rxdsp}.go. No transport or TX admission lives here.
 * Checked against Yaesu CAT1711-D, printed pages 4-5,9-15,17.
 * BP00 is three digits and CO00 four digits, correcting the legacy shortcuts.
 * RX ranges: Yaesu FT-991A Operating Manual p148 and official specifications:
 * https://www.yaesu.com/jp/amateur_index/product/ft-991a/spec.html
 */
import { CTCSS_TONES_HZ, DCS_CODES, type CatObservation } from './state-codec';
export type ControlValue = string | number | boolean;
const MODES = { LSB: '1', USB: '2', 'CW-U': '3', FM: '4', AM: '5', 'RTTY-L': '6', 'CW-L': '7', 'DATA-L': '8', 'RTTY-U': '9', 'DATA-FM': 'A', 'FM-N': 'B', 'DATA-U': 'C', 'AM-N': 'D', C4FM: 'E' } as const;
interface Definition {
  prefix: string;
  width: number;
  kind: 'number' | 'boolean' | 'enum' | 'signed' | 'table-number' | 'table-string';
  min?: number;
  max?: number;
  step?: number;
  scale?: number;
  choices?: Readonly<Record<string, string>>;
  answerChoices?: Readonly<Record<string, string>>;
  table?: readonly (string | number)[];
}
const definitions = {
  frequencyA: { prefix: 'FA', width: 9, kind: 'number', min: 30000, max: 470000000 },
  frequencyB: { prefix: 'FB', width: 9, kind: 'number', min: 30000, max: 470000000 },
  mode: { prefix: 'MD0', width: 1, kind: 'enum', choices: MODES },
  // CAT1711-D: CT Set/Answer uses P1=0 and P2=0..4; CAT value is the mode index.
  toneMode: { prefix: 'CT0', width: 1, kind: 'enum', choices: { OFF: '0', TSQL: '1', TONE: '2', DCS: '3', 'DCS-ENC': '4' } },
  // CAT1711-D p6 confirms CN selectors and indexes; values reuse decoded tone/code tables.
  ctcssHz: { prefix: 'CN00', width: 3, kind: 'table-number', table: CTCSS_TONES_HZ },
  dcsCode: { prefix: 'CN01', width: 3, kind: 'table-string', table: DCS_CODES },
  // CAT1711-D p13: OS Set/Answer P1=0, P2=0 simplex / 1 plus / 2 minus; FM only.
  shiftDirection: { prefix: 'OS0', width: 1, kind: 'enum', choices: { SIMPLEX: '0', '+': '1', '-': '2' } },
  ritEnabled: { prefix: 'RT', width: 1, kind: 'boolean' },
  xitEnabled: { prefix: 'XT', width: 1, kind: 'boolean' },
  afGain: { prefix: 'AG0', width: 3, kind: 'number', min: 0, max: 255 },
  rfGain: { prefix: 'RG0', width: 3, kind: 'number', min: 0, max: 255 },
  squelch: { prefix: 'SQ0', width: 3, kind: 'number', min: 0, max: 255 },
  micGain: { prefix: 'MG', width: 3, kind: 'number', min: 0, max: 100 },
  rfPower: { prefix: 'PC', width: 3, kind: 'number', min: 5, max: 100 },
  processorLevel: { prefix: 'PL', width: 3, kind: 'number', min: 0, max: 100 },
  monitorLevel: { prefix: 'ML1', width: 3, kind: 'number', min: 0, max: 100 },
  monitorEnabled: { prefix: 'ML0', width: 3, kind: 'boolean' },
  agc: { prefix: 'GT0', width: 1, kind: 'enum', choices: { OFF: '0', FAST: '1', MID: '2', SLOW: '3', AUTO: '4' }, answerChoices: { '0': 'OFF', '1': 'FAST', '2': 'MID', '3': 'SLOW', '4': 'AUTO-FAST', '5': 'AUTO-MID', '6': 'AUTO-SLOW' } },
  noiseBlanker: { prefix: 'NB0', width: 1, kind: 'boolean' },
  noiseReduction: { prefix: 'NR0', width: 1, kind: 'boolean' },
  noiseReductionLevel: { prefix: 'RL0', width: 2, kind: 'number', min: 1, max: 15 },
  autoNotch: { prefix: 'BC0', width: 1, kind: 'boolean' },
  manualNotch: { prefix: 'BP00', width: 3, kind: 'boolean' },
  notchFrequency: { prefix: 'BP01', width: 3, kind: 'number', min: 10, max: 3200, step: 10, scale: 10 },
  contour: { prefix: 'CO00', width: 4, kind: 'boolean' },
  contourFrequency: { prefix: 'CO01', width: 4, kind: 'number', min: 10, max: 3200 },
  ifShift: { prefix: 'IS0', width: 5, kind: 'signed', min: -1000, max: 1000, step: 20 },
  attenuator: { prefix: 'RA0', width: 1, kind: 'boolean' },
  preamp: { prefix: 'PA0', width: 1, kind: 'enum', choices: { IPO: '0', AMP1: '1', AMP2: '2' } },
  cwScan: { prefix:'SC', width:1, kind:'enum', choices:{OFF:'0',UP:'1',DOWN:'2'} },
  cwSpeed: { prefix: 'KS', width: 3, kind: 'number', min: 4, max: 60 },
  cwPitchHz: { prefix: 'KP', width: 2, kind: 'table-number', table: Array.from({length:76}, (_,i)=>300+i*10) },
  cwKeyer: { prefix: 'KR', width: 1, kind: 'boolean' },
  cwSpot: { prefix: 'CS', width: 1, kind: 'boolean' },
  cwBreakIn: { prefix: 'BI', width: 1, kind: 'boolean' },
  cwApf: { prefix: 'CO02', width: 4, kind: 'boolean' },
  narrow: { prefix: 'NA0', width: 1, kind: 'boolean' },
  cwApfOffsetHz: { prefix: 'CO03', width: 4, kind: 'table-number', table: Array.from({length: 51}, (_, index) => (index - 25) * 10) },
  cwWidth: { prefix: 'SH0', width: 2, kind: 'number', min: 0, max: 21 },
  panelMeter: { prefix: 'MS', width: 1, kind: 'enum', choices: {COMP:'0',ALC:'1',PO:'2',SWR:'3',ID:'4',VDD:'5'} },

} as const satisfies Record<string, Definition>;
export type ControlKey = keyof typeof definitions;
export const CONTROL_KEYS: readonly ControlKey[] = Object.freeze(Object.keys(definitions) as ControlKey[]);
export const CONTROL_READ_COMMANDS: readonly string[] = Object.freeze(CONTROL_KEYS.map(key => `${definitions[key].prefix};`));
function definition(key: ControlKey): Definition {
  if (!Object.prototype.hasOwnProperty.call(definitions, key)) throw new Error('Unsupported CAT control');
  return definitions[key];
}
export function controlReadCommand(key: ControlKey): string { return `${definition(key).prefix};`; }
export function controlResponseMatches(key: ControlKey, frame: string): boolean {
  return typeof frame === 'string' && frame.startsWith(definition(key).prefix);
}
function numeric(key: ControlKey, value: unknown, spec: Definition): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < spec.min! || value > spec.max! || value % (spec.step ?? 1) !== 0) throw new Error('CAT control value out of range');
  if ((key === 'frequencyA' || key === 'frequencyB') && ![[30000, 56000000], [118000000, 164000000], [420000000, 470000000]].some(([lo, hi]) => value >= lo && value <= hi)) throw new Error('Frequency is outside FT-991A receive ranges');
  return Object.is(value, -0) ? 0 : value;
}
export function controlExpectedValue(key: ControlKey, value: unknown): ControlValue {
  const spec = definition(key);
  if (spec.kind === 'boolean') { if (typeof value !== 'boolean') throw new Error('CAT control requires a boolean'); return value; }
  if (spec.kind === 'enum') {
    if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(spec.choices, value)) throw new Error('Unknown CAT control choice');
    return value;
  }
  if (spec.kind === 'table-number' || spec.kind === 'table-string') {
    if ((spec.kind === 'table-number' && typeof value !== 'number') || (spec.kind === 'table-string' && typeof value !== 'string') || !spec.table!.includes(value as string | number)) throw new Error('CAT control value is not in the documented table');
    return value as ControlValue;
  }
  return numeric(key, value, spec);
}
export function encodeControl(key: ControlKey, value: unknown): string {
  const spec = definition(key);
  const expected = controlExpectedValue(key, value);
  let raw: string;
  if (spec.kind === 'boolean') raw = String(expected ? 1 : 0).padStart(spec.width, '0');
  else if (spec.kind === 'enum') raw = spec.choices![expected as string];
  else if (spec.kind === 'table-number' || spec.kind === 'table-string') raw = String(spec.table!.indexOf(expected as string | number)).padStart(spec.width, '0');
  else if (spec.kind === 'signed') raw = `${Number(expected) < 0 ? '-' : '+'}${String(Math.abs(Number(expected))).padStart(spec.width - 1, '0')}`;
  else raw = String(Number(expected) / (spec.scale ?? 1)).padStart(spec.width, '0');
  return `${spec.prefix}${raw};`;
}
export function decodeControlObservation(key: ControlKey, frame: string): CatObservation {
  const spec = definition(key);
  if (typeof frame !== 'string' || !frame.startsWith(spec.prefix) || frame.length !== spec.prefix.length + spec.width + 1 || frame.at(-1) !== ';') throw new Error('Invalid CAT control response');
  const raw = frame.slice(spec.prefix.length, -1);
  if (spec.kind === 'boolean') {
    if (raw !== '0'.repeat(spec.width) && raw !== '1'.padStart(spec.width, '0')) throw new Error('Invalid CAT boolean response');
    return { key, value: raw.endsWith('1') };
  }
  if (spec.kind === 'enum') {
    const answer = spec.answerChoices ?? Object.fromEntries(Object.entries(spec.choices!).map(([value, wire]) => [wire, value]));
    if (!Object.prototype.hasOwnProperty.call(answer, raw)) throw new Error('Unknown CAT control response');
    return { key, value: answer[raw] };
  }
  if (spec.kind === 'table-number' || spec.kind === 'table-string') {
    if (!/^[0-9]+$/.test(raw)) throw new Error('Invalid CAT table response');
    const value = spec.table![Number(raw)];
    if (value === undefined) throw new Error('Unknown CAT table response');
    return { key, value };
  }
  if (!(spec.kind === 'signed' ? /^[+-][0-9]{4}$/ : /^[0-9]+$/).test(raw)) throw new Error('Invalid CAT numeric response');
  return { key, value: numeric(key, Number(raw) * (spec.scale ?? 1), spec) };
}
/** A radio reports AUTO's selected time constant, not the setter's plain AUTO. */
export function controlValuesMatch(key: ControlKey, expected: ControlValue, observed: ControlValue): boolean {
  if (key === 'agc' && expected === 'AUTO') return ['AUTO-FAST', 'AUTO-MID', 'AUTO-SLOW'].includes(String(observed));
  return expected === observed;
}
