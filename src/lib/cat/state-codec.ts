/**
 * Read-only FT-991A CAT observations, adapted from FT-991A WebControl (GPLv3).
 * Wire facts: Yaesu CAT Operation Reference 1711-D, as recorded by the original
 * codec.go, controls.go, ctcss.go and rxdsp.go. No setter, PTT action or calibration lives
 * here. Exact framing is deliberate: a partial/echo/wrong-selector answer must
 * remain unknown rather than produce a plausible numeric fallback.
 */
export const READ_COMMANDS = Object.freeze([
  'ID;', 'TX;', 'VX;', 'FA;', 'FB;', 'MD0;', 'FT;',
  'SM0;', 'PC;', 'AG0;', 'RG0;', 'SQ0;', 'MG;', 'GT0;',
  'RM6;', 'RM5;', 'RM4;', 'RM8;', 'PL;', 'ML1;', 'ML0;'
] as const);

/** These mode-sensitive reads need an explicit supported-mode guard in the caller. */
export const OPTIONAL_READ_COMMANDS = Object.freeze(['CT0;', 'CN00;', 'CN01;', 'OS0;'] as const);
export type ReadCommand = (typeof READ_COMMANDS)[number] | (typeof OPTIONAL_READ_COMMANDS)[number];
export type CatObservation = { key: string; value: string | number | boolean };

interface Definition {
  prefix: string;
  key: string;
  width: number;
  min?: number;
  max?: number;
  choices?: Readonly<Record<string, string | number | boolean>>;
  text?: boolean;
}

const MODES: Readonly<Record<string, string>> = Object.freeze({
  '1': 'LSB', '2': 'USB', '3': 'CW-U', '4': 'FM', '5': 'AM',
  '6': 'RTTY-L', '7': 'CW-L', '8': 'DATA-L', '9': 'RTTY-U',
  A: 'DATA-FM', B: 'FM-N', C: 'DATA-U', D: 'AM-N', E: 'C4FM'
});

// Standard index tables adapted from GPLv3 shack/cat/ctcss.go; no RF calibration.
export const CTCSS_TONES_HZ: readonly number[] = Object.freeze([
  67.0, 69.3, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5,
  94.8, 97.4, 100.0, 103.5, 107.2, 110.9, 114.8, 118.8, 123.0, 127.3,
  131.8, 136.5, 141.3, 146.2, 151.4, 156.7, 159.8, 162.2, 165.5, 167.9,
  171.3, 173.8, 177.3, 179.9, 183.5, 186.2, 189.9, 192.8, 196.6, 199.5,
  203.5, 206.5, 210.7, 218.1, 225.7, 229.1, 233.6, 241.8, 250.3, 254.1,
]);
export const DCS_CODES: readonly string[] = Object.freeze([
  '023', '025', '026', '031', '032', '036', '043', '047', '051', '053', '054', '065', '071',
  '072', '073', '074', '114', '115', '116', '122', '125', '131', '132', '134', '143', '145',
  '152', '155', '156', '162', '165', '172', '174', '205', '212', '223', '225', '226', '243',
  '244', '245', '246', '251', '252', '255', '261', '263', '265', '266', '271', '274', '306',
  '311', '315', '325', '331', '332', '343', '346', '351', '356', '364', '365', '371', '411',
  '412', '413', '423', '431', '432', '445', '446', '452', '454', '455', '462', '464', '465',
  '466', '503', '506', '516', '523', '526', '532', '546', '565', '606', '612', '624', '627',
  '631', '632', '654', '662', '664', '703', '712', '723', '731', '732', '734', '743', '754',
]);
function indexedChoices(values: readonly (string | number)[]): Readonly<Record<string, string | number>> {
  return Object.freeze(Object.fromEntries(values.map((value, index) => [String(index).padStart(3, '0'), value])));
}

const definitions: Readonly<Record<ReadCommand, Definition>> = Object.freeze({
  'ID;': { prefix: 'ID', key: 'identity', width: 4, text: true },
  'TX;': { prefix: 'TX', key: 'tx', width: 1, choices: { '0': false, '1': true, '2': true } },
  'VX;': { prefix: 'VX', key: 'vox', width: 1, choices: { '0': false, '1': true } },
  // These are wire bounds, not the radio's receive-band or transmit-band plan.
  'FA;': { prefix: 'FA', key: 'frequencyA', width: 9, min: 0, max: 999999999 },
  'FB;': { prefix: 'FB', key: 'frequencyB', width: 9, min: 0, max: 999999999 },
  'MD0;': { prefix: 'MD0', key: 'mode', width: 1, choices: MODES },
  // CAT1711-D FT answer is 0=A / 1=B; setter codes 2/3 are different.
  'FT;': { prefix: 'FT', key: 'txVfo', width: 1, choices: { '0': 'A', '1': 'B' } },
  'SM0;': { prefix: 'SM0', key: 'sMeter', width: 3, min: 0, max: 255 },
  'PC;': { prefix: 'PC', key: 'rfPower', width: 3, min: 0, max: 100 },
  'AG0;': { prefix: 'AG0', key: 'afGain', width: 3, min: 0, max: 255 },
  'RG0;': { prefix: 'RG0', key: 'rfGain', width: 3, min: 0, max: 255 },
  'SQ0;': { prefix: 'SQ0', key: 'squelch', width: 3, min: 0, max: 255 },
  'MG;': { prefix: 'MG', key: 'micGain', width: 3, min: 0, max: 100 },
  'RM6;': { prefix: 'RM6', key: 'swrRaw', width: 3, min: 0, max: 255 },
  'RM5;': { prefix: 'RM5', key: 'powerOutputRaw', width: 3, min: 0, max: 255 },
  'RM4;': { prefix: 'RM4', key: 'alcRaw', width: 3, min: 0, max: 255 },
  'RM8;': { prefix: 'RM8', key: 'vddRaw', width: 3, min: 0, max: 255 },
  'PL;': { prefix: 'PL', key: 'processorLevel', width: 3, min: 0, max: 100 },
  'ML1;': { prefix: 'ML1', key: 'monitorLevel', width: 3, min: 0, max: 100 },
  'ML0;': { prefix: 'ML0', key: 'monitorEnabled', width: 3, choices: { '000': false, '001': true } },
  'CT0;': { prefix: 'CT0', key: 'toneMode', width: 1, choices: { '0': 'OFF', '1': 'TSQL', '2': 'TONE', '3': 'DCS', '4': 'DCS-ENC' } },
  'CN00;': { prefix: 'CN00', key: 'ctcssHz', width: 3, choices: indexedChoices(CTCSS_TONES_HZ) },
  'CN01;': { prefix: 'CN01', key: 'dcsCode', width: 3, choices: indexedChoices(DCS_CODES) },
  'OS0;': { prefix: 'OS0', key: 'shiftDirection', width: 1, choices: { '0': 'SIMPLEX', '1': '+', '2': '-' } },
  'GT0;': { prefix: 'GT0', key: 'agc', width: 1, choices: {
    '0': 'OFF', '1': 'FAST', '2': 'MID', '3': 'SLOW',
    '4': 'AUTO-FAST', '5': 'AUTO-MID', '6': 'AUTO-SLOW'
  } }
});

function definitionFor(command: string): Definition | undefined {
  return Object.prototype.hasOwnProperty.call(definitions, command)
    ? definitions[command as ReadCommand] : undefined;
}

/** Route by command family and receiver selector; validation belongs to decode. */
export function responseMatches(command: string, frame: string): boolean {
  const definition = definitionFor(command);
  return Boolean(definition && typeof frame === 'string' && frame.startsWith(definition.prefix));
}

export function decodeObservation(command: string, frame: string): CatObservation {
  const definition = definitionFor(command);
  if (!definition) throw new Error('Unsupported CAT read command');
  if (typeof frame !== 'string' || !responseMatches(command, frame) ||
      frame.length !== definition.prefix.length + definition.width + 1 ||
      frame.at(-1) !== ';') {
    throw new Error('Invalid CAT response framing');
  }
  const raw = frame.slice(definition.prefix.length, -1);
  if (definition.choices) {
    if (!Object.prototype.hasOwnProperty.call(definition.choices, raw)) {
      throw new Error('Unknown CAT response value');
    }
    return { key: definition.key, value: definition.choices[raw] };
  }
  if (!/^[0-9]+$/.test(raw)) throw new Error('Invalid CAT numeric field');
  if (definition.text) return { key: definition.key, value: raw };
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < definition.min! || value > definition.max!) {
    throw new Error('CAT response value out of range');
  }
  return { key: definition.key, value };
}

/** TX origin is an observation only; it never grants authority over external TX. */
export function parseTxOrigin(frame: string): 'rx' | 'cat' | 'external' {
  if (typeof frame !== 'string' || frame.length !== 4 || !/^TX[012];$/.test(frame)) {
    throw new Error('Invalid TX origin response');
  }
  return frame[2] === '0' ? 'rx' : frame[2] === '1' ? 'cat' : 'external';
}

/** The key can be cleared when a supplementary reply cannot be decoded. */
export function observationKey(command: string): string | undefined { return definitionFor(command)?.key; }
