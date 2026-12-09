import { documentedExChoices, getExMetadata, type ExMetadataSource } from './ex-metadata';

/**
 * FT-991A CAT1711-D, EX table on printed pages 7-9. Menu IDs are exactly 001-153.
 * Raw P2 widths are independent of the operator-manual display units.
 * Every operator write requires a fresh RX / VOX OFF guard and readback.
 */
export interface ExChoice { readonly value: string; readonly label: string; readonly readOnly?: boolean }

export interface ExDescriptor {
  readonly number: number;
  readonly id: string;
  readonly label: string;
  readonly width: number | null;
  readonly description: string;
  readonly tradeoffs: string;
  readonly factoryDefault: string | null;
  readonly factoryDefaultRaw?: string;
  readonly factoryDefaultNote?: string;
  readonly sources: readonly ExMetadataSource[];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly choices?: readonly ExChoice[];
  readonly writable: boolean;
  readonly reason?: string;
  readonly unit?: string;
}

type Definition = Pick<ExDescriptor, 'min' | 'max' | 'step' | 'choices' | 'unit'>;
const choices = (values: readonly string[], width = 1, offset = 0) =>
  values.map((label, i) => ({ value: String(i + offset).padStart(width, '0'), label }));
const colors = ['BLUE', 'GRAY', 'GREEN', 'ORANGE', 'PURPLE', 'RED', 'SKY BLUE'];
// These are display/control wire domains. Write admission is separate below.
const displayDomains: Readonly<Record<number, Definition>> = Object.freeze({
  1: { min: 20, max: 4000, step: 20, unit: 'ms' },
  2: { min: 20, max: 4000, step: 20, unit: 'ms' },
  3: { min: 20, max: 4000, step: 20, unit: 'ms' },
  4: { choices: choices(['SCOPE', 'FUNCTION']) },
  5: { choices: choices(['OFF', '1 s', '2 s', '3 s', '4 s', '5 s']) },
  6: { choices: choices(colors) },
  7: { choices: choices(['1', '2']) },
  8: { min: 0, max: 15, step: 1 },
  9: { choices: choices(['OFF', '0.5 s', '1.0 s', '2.0 s']) },
  10: { min: 0, max: 100, step: 1 },
  23: { choices: choices(['1 ms', '3 ms', '10 ms']) },
  24: { choices: choices(['10 dB', '30 dB', '50 dB']) },
  25: { min: 0, max: 10, step: 1 },
  26: { min: 0, max: 100, step: 1 },
  115: { choices: choices(['SPECTRUM', 'WATER FALL']) },
  116: { choices: choices(['50 kHz', '100 kHz', '200 kHz', '500 kHz', '1000 kHz'], 2, 3) },
  117: { choices: choices(colors) },
  118: { choices: choices([...colors, 'MULTI']) }
});

// Read validation does not authorize writes. Uncertain rows 068/069/087 and the
// duplicate code in the manual's RTTY SHIFT FREQ row deliberately have no domain.
const readDomains: Readonly<Record<number, Definition>> = Object.freeze({
  11: { min: 0, max: 100 },
  12: { choices: choices(['OFF', 'BUG', 'ELEKEY-A', 'ELEKEY-B', 'ELEKEY-Y', 'ACS']) },
  13: { choices: choices(['NORMAL', 'REVERSE']) },
  14: { min: 25, max: 45 },
  // OM2111A p.92: after 240 seconds the front panel advances in 30-second steps.
  15: { choices: Array.from({ length: 256 }, (_, i) => {
    const seconds = i <= 240 ? i : 240 + (i - 240) * 30;
    return { value: String(seconds).padStart(3, '0'), label: seconds ? `${seconds} s` : 'OFF' };
  }) },
  16: { min: 0, max: 6 }, 17: { min: 0, max: 9999 },
  18: { choices: choices(['TEXT', 'MESSAGE']) }, 19: { choices: choices(['TEXT', 'MESSAGE']) },
  20: { choices: choices(['TEXT', 'MESSAGE']) }, 21: { choices: choices(['TEXT', 'MESSAGE']) },
  22: { choices: choices(['TEXT', 'MESSAGE']) },
  // OM2111A p.130 gives half-hour increments; +0200 was observed for +02:00.
  27: { choices: Array.from({ length: 53 }, (_, index) => {
    const halfHours = index - 24;
    const sign = halfHours < 0 ? '-' : '+';
    const hours = String(Math.floor(Math.abs(halfHours) / 2)).padStart(2, '0');
    const minutes = Math.abs(halfHours) % 2 ? '30' : '00';
    return { value: sign + hours + minutes, label: halfHours === 0 ? '0:00' : `${sign}${hours}:${minutes}` };
  }) },
  28: { choices: [{ value: '0', label: 'GPS1' }, { value: '1', label: 'GPS2' }, { value: '3', label: 'RS232C' }] },
  29: { choices: choices(['4800 bps', '9600 bps', '19200 bps', '38400 bps']) },
  30: { choices: choices(['10 ms', '100 ms', '1000 ms', '3000 ms']) },
  31: { choices: choices(['4800 bps', '9600 bps', '19200 bps', '38400 bps']) },
  32: { choices: choices(['10 ms', '100 ms', '1000 ms', '3000 ms']) },
  33: { choices: choices(['DISABLE', 'ENABLE']) }, 34: { min: 0, max: 1 },
  35: { min: -20, max: 20, unit: 'kHz' },
  36: { choices: choices(['OFF', ...Array.from({ length: 30 }, (_, i) => `${i + 1} min`)], 2) },
  37: { min: 0, max: 1 }, 38: { min: 0, max: 1 }, 39: { min: -25, max: 25 },
  40: { choices: choices(['RX', 'TX', 'TRX']) },
  41: { min: 0, max: 19 }, 42: { min: 0, max: 1 }, 43: { min: 0, max: 67 },
  44: { min: 0, max: 1 }, 45: { min: 0, max: 1 }, 46: { min: 0, max: 100 },
  47: { choices: choices(['DAKY', 'RTS', 'DTR']) }, 48: { min: 0, max: 1 },
  49: { min: 0, max: 100 }, 50: { min: 0, max: 19 }, 51: { min: 0, max: 1 },
  52: { min: 0, max: 67 }, 53: { min: 0, max: 1 }, 54: { min: 0, max: 100 },
  55: { min: 0, max: 2 }, 56: { min: 0, max: 1 }, 57: { min: 30, max: 3000, step: 10, unit: 'ms' },
  58: { min: 0, max: 3 }, 59: { min: 0, max: 1 },
  60: { choices: choices(['OFF', 'DAKY', 'RTS', 'DTR']) },
  61: { min: 0, max: 3 }, 62: { min: 0, max: 1 }, 63: { min: 0, max: 2 },
  64: { min: -3000, max: 3000, step: 10, unit: 'Hz' }, 65: { min: -3000, max: 3000, step: 10, unit: 'Hz' },
  66: { min: 0, max: 19 }, 67: { min: 0, max: 1 }, 70: { min: 0, max: 1 },
  71: { choices: choices(['DAKY', 'RTS', 'DTR']) },
  // Station-verified DATA PORT SELECT uses 0 for DATA and 1 for USB.
  72: { choices: choices(['DATA', 'USB']) },
  73: { min: 0, max: 100 }, 74: { min: 0, max: 1 }, 75: { min: 0, max: 100 },
  76: { choices: choices(['DAKY', 'RTS', 'DTR']) },
  77: { choices: choices(['DATA', 'USB']) }, 78: { min: 0, max: 100 },
  79: { min: 0, max: 1 }, 80: { min: 0, max: 1000, step: 10, unit: 'kHz' },
  81: { min: 0, max: 4000, step: 10, unit: 'kHz' }, 82: { min: 0, max: 4000, step: 10, unit: 'kHz' },
  83: { min: 0, max: 10000, step: 10, unit: 'kHz' }, 84: { min: 0, max: 1 }, 85: { min: 0, max: 1 },
  86: { min: 0, max: 3 }, 88: { min: 0, max: 1 }, 89: { min: 0, max: 1 },
  90: { min: 0, max: 4 }, 91: { min: 0, max: 1 }, 92: { min: 0, max: 19 },
  93: { min: 0, max: 1 }, 94: { min: 0, max: 67 }, 95: { min: 0, max: 1 },
  96: { min: 0, max: 2 }, 97: { min: 0, max: 1 }, 98: { min: 0, max: 1 },
  99: { min: 0, max: 100 }, 101: { min: 1, max: 2 }, 102: { min: 0, max: 19 },
  103: { min: 0, max: 1 }, 104: { min: 0, max: 67 }, 105: { min: 0, max: 1 },
  106: { min: 0, max: 1 }, 107: { min: 0, max: 100 },
  108: { choices: choices(['DAKY', 'RTS', 'DTR']) }, 109: { min: 0, max: 1 },
  110: { min: 0, max: 4 }, 111: { min: 0, max: 2 }, 112: { min: -40, max: 20 },
  113: { min: 1, max: 11 }, 114: { min: 0, max: 1 },
  119: { min: 0, max: 7 }, 120: { min: -20, max: 10 }, 121: { min: 1, max: 10 },
  122: { min: 0, max: 9 }, 123: { min: -20, max: 10 }, 124: { min: 1, max: 10 },
  125: { min: 0, max: 18 }, 126: { min: -20, max: 10 }, 127: { min: 1, max: 10 },
  128: { min: 0, max: 7 }, 129: { min: -20, max: 10 }, 130: { min: 1, max: 10 },
  131: { min: 0, max: 9 }, 132: { min: -20, max: 10 }, 133: { min: 1, max: 10 },
  134: { min: 0, max: 18 }, 135: { min: -20, max: 10 }, 136: { min: 1, max: 10 },
  137: { min: 5, max: 100 }, 138: { min: 5, max: 100 },
  139: { min: 5, max: 50 }, 140: { min: 5, max: 50 },
  141: { choices: choices(['OFF', 'INTERNAL', 'EXTERNAL', 'ATAS', 'LAMP']) }, 142: { min: 0, max: 1 }, 143: { min: 0, max: 100 },
  144: { min: 30, max: 3000, step: 10, unit: 'ms' }, 145: { min: 0, max: 100 },
  146: { min: 0, max: 100 }, 147: { min: 30, max: 3000, unit: 'ms' }, 148: { min: 0, max: 100 },
  149: { min: 0, max: 1 }, 150: { min: 0, max: 1 },
  151: { min: 30000, max: 47000000 }, 152: { min: 0, max: 1 }, 153: { min: 0, max: 99 }
});

const menuTable: readonly (readonly [number, string, number | null])[] = [
  [1, "AGC FAST DELAY", 4],
  [2, "AGC MID DELAY", 4],
  [3, "AGC SLOW DELAY", 4],
  [4, "HOME FUNCTION", 1],
  [5, "MY CALL INDICATION", 1],
  [6, "DISPLAY COLOR", 1],
  [7, "DIMMER LED", 1],
  [8, "DIMMER TFT", 2],
  [9, "BAR MTR PEAK HOLD", 1],
  [10, "DVS RX OUT LEVEL", 3],
  [11, "DVS TX OUT LEVEL", 3],
  [12, "KEYER TYPE", 1],
  [13, "KEYER DOT/DASH", 1],
  [14, "CW WEIGHT", 2],
  [15, "BEACON INTERVAL", 3],
  [16, "NUMBER STYLE", 1],
  [17, "CONTEST NUMBER", 4],
  [18, "CW MEMORY 1", 1],
  [19, "CW MEMORY 2", 1],
  [20, "CW MEMORY 3", 1],
  [21, "CW MEMORY 4", 1],
  [22, "CW MEMORY 5", 1],
  [23, "NB WIDTH", 1],
  [24, "NB REJECTION", 1],
  [25, "NB LEVEL", 2],
  [26, "BEEP LEVEL", 3],
  [27, "TIME ZONE", 5],
  [28, "GPS/232C SELECT", 1],
  [29, "232C RATE", 1],
  [30, "232C TOT", 1],
  [31, "CAT RATE", 1],
  [32, "CAT TOT", 1],
  [33, "CAT RTS", 1],
  [34, "MEM GROUP", 1],
  [35, "QUICK SPLIT FREQ", 3],
  [36, "TX TOT", 2],
  [37, "MIC SCAN", 1],
  [38, "MIC SCAN RESUME", 1],
  [39, "REF FREQ ADJ", 3],
  [40, "CLAR MODE SELECT", 1],
  [41, "AM LCUT FREQ", 2],
  [42, "AM LCUT SLOPE", 1],
  [43, "AM HCUT FREQ", 2],
  [44, "AM HCUT SLOPE", 1],
  [45, "AM MIC SELECT", 1],
  [46, "AM OUT LEVEL", 3],
  [47, "AM PTT SELECT", 1],
  [48, "AM PORT SELECT", 1],
  [49, "AM DATA GAIN", 3],
  [50, "CW LCUT FREQ", 2],
  [51, "CW LCUT SLOPE", 1],
  [52, "CW HCUT FREQ", 2],
  [53, "CW HCUT SLOPE", 1],
  [54, "CW OUT LEVEL", 3],
  [55, "CW AUTO MODE", 1],
  [56, "CW BK-IN TYPE", 1],
  [57, "CW BK-IN DELAY", 4],
  [58, "CW WAVE SHAPE", 1],
  [59, "CW FREQ DISPLAY", 1],
  [60, "PC KEYING", 1],
  [61, "QSK DELAY TIME", 1],
  [62, "DATA MODE", 1],
  [63, "PSK TONE", 1],
  [64, "OTHER DISP (SSB)", 5],
  [65, "OTHER SHIFT (SSB)", 5],
  [66, "DATA LCUT FREQ", 2],
  [67, "DATA LCUT SLOPE", 1],
  [68, "DATA HCUT FREQ", null],
  [69, "DATA HCUT SLOPE", null],
  [70, "DATA IN SELECT", 1],
  [71, "DATA PTT SELECT", 1],
  [72, "DATA PORT SELECT", 1],
  [73, "DATA OUT LEVEL", 3],
  [74, "FM MIC SELECT", 1],
  [75, "FM OUT LEVEL", 3],
  [76, "FM PKT PTT SELECT", 1],
  [77, "FM PKT PORT SELECT", 1],
  [78, "FM PKT TX GAIN", 3],
  [79, "FM PKT MODE", 1],
  [80, "RPT SHIFT 28MHz", 4],
  [81, "RPT SHIFT 50MHz", 4],
  [82, "RPT SHIFT 144MHz", 4],
  [83, "RPT SHIFT 430MHz", 5],
  [84, "ARS 144MHz", 1],
  [85, "ARS 430MHz", 1],
  [86, "DCS POLARITY", 1],
  [87, "RADIO ID", null],
  [88, "GM DISPLY", 1],
  [89, "DISTANCE", 1],
  [90, "AMS TX MODE", 1],
  [91, "STANDBY BEEP", 1],
  [92, "RTTY LCUT FREQ", 2],
  [93, "RTTY LCUT SLOPE", 1],
  [94, "RTTY HCUT FREQ", 2],
  [95, "RTTY HCUT SLOPE", 1],
  [96, "RTTY SHIFT PORT", 1],
  [97, "RTTY POLARITY-RX", 1],
  [98, "RTTY POLARITY-TX", 1],
  [99, "RTTY OUT LEVEL", 3],
  [100, "RTTY SHIFT FREQ", 1],
  [101, "RTTY MARK FREQ", 1],
  [102, "SSB LCUT FREQ", 2],
  [103, "SSB LCUT SLOPE", 1],
  [104, "SSB HCUT FREQ", 2],
  [105, "SSB HCUT SLOPE", 1],
  [106, "SSB MIC SELECT", 1],
  [107, "SSB OUT LEVEL", 3],
  [108, "SSB PTT SELECT", 1],
  [109, "SSB PORT SELECT", 1],
  [110, "SSB TX BPF", 1],
  [111, "APF WIDTH", 1],
  [112, "CONTOUR LEVEL", 3],
  [113, "CONTOUR WIDTH", 2],
  [114, "IF NOTCH WIDTH", 1],
  [115, "SCP DISPLAY MODE", 1],
  [116, "SCP SPAN FREQ", 2],
  [117, "SPECTRUM COLOR", 1],
  [118, "WATER FALL COLOR", 1],
  [119, "PRMTRC EQ1 FREQ", 2],
  [120, "PRMTRC EQ1 LEVEL", 3],
  [121, "PRMTRC EQ1 BWTH", 2],
  [122, "PRMTRC EQ2 FREQ", 2],
  [123, "PRMTRC EQ2 LEVEL", 3],
  [124, "PRMTRC EQ2 BWTH", 2],
  [125, "PRMTRC EQ3 FREQ", 2],
  [126, "PRMTRC EQ3 LEVEL", 3],
  [127, "PRMTRC EQ3 BWTH", 2],
  [128, "P-PRMTRC EQ1 FREQ", 2],
  [129, "P-PRMTRC EQ1 LEVEL", 3],
  [130, "P-PRMTRC EQ1 BWTH", 2],
  [131, "P-PRMTRC EQ2 FREQ", 2],
  [132, "P-PRMTRC EQ2 LEVEL", 3],
  [133, "P-PRMTRC EQ2 BWTH", 2],
  [134, "P-PRMTRC EQ3 FREQ", 2],
  [135, "P-PRMTRC EQ3 LEVEL", 3],
  [136, "P-PRMTRC EQ3 BWTH", 2],
  [137, "HF TX MAX POWER", 3],
  [138, "50M TX MAX POWER", 3],
  [139, "144M TX MAX POWER", 3],
  [140, "430M TX MAX POWER", 3],
  [141, "TUNER SELECT", 1],
  [142, "VOX SELECT", 1],
  [143, "VOX GAIN", 3],
  [144, "VOX DELAY", 4],
  [145, "ANTI VOX GAIN", 3],
  [146, "DATA VOX GAIN", 3],
  [147, "DATA VOX DELAY", 4],
  [148, "ANTI DVOX GAIN", 3],
  [149, "EMERGENCY FREQ TX", 1],
  [150, "RPT/WIRES FREQ", 1],
  [151, "PRESET FREQUENCY", 8],
  [152, "SEARCH SETUP", 1],
  [153, "WIRES DG-ID", 2],
];

// CAT1711D pp.7-9: only explicit, reviewed configuration setters. GPS/232C
// configures the rear DE-9 connector, separate from WebDeck's USB CAT link.
// Selecting an already-asserted external PTT/keying line is not a passive setting.
const writableMenus = new Set([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 22,
  23, 24, 25, 26, 27, 28, 29, 30, 34, 35, 37, 38, 39, 40,
  41, 42, 43, 44, 45, 46, 48, 49, 50, 51, 52, 53, 54, 56, 57, 58, 59,
  61, 62, 63, 64, 65, 66, 67, 70, 72, 73, 74, 75, 77, 78, 79,
  80, 81, 82, 83, 84, 85, 86, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99,
  101, 102, 103, 104, 105, 106, 107, 109, 110, 111, 112, 113, 114, 115, 116,
  117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131,
  132, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146,
  148, 150, 152, 153
]);

const signedMenus = new Set([27, 35, 39, 64, 65, 112, 120, 123, 126, 129, 132, 135]);
const linkReason = 'Ta pozycja zmienia parametry aktywnego połączenia USB CAT. Ustaw ją na panelu radia.';
const keyingReason = 'Wybór aktywnej linii PTT lub KEY może od razu włączyć nadawanie. Ustaw źródło na panelu radia.';
const readOnlyReasons: Readonly<Record<number, string>> = Object.freeze({
  15: 'Odstęp dla automatycznych powtórzeń CW ustaw na panelu radia.',
  31: linkReason, 32: linkReason, 33: linkReason,
  36: 'Limit czasu nadawania ustaw na panelu radia.',
  47: keyingReason, 55: keyingReason, 60: keyingReason, 71: keyingReason, 76: keyingReason, 108: keyingReason,
  68: 'Instrukcja CAT podaje sprzeczne szerokości pola częstotliwości DATA HCUT.',
  69: 'Instrukcja CAT podaje sprzeczne szerokości pola nachylenia DATA HCUT.',
  87: 'Fabryczny identyfikator tego radia jest stały.',
  100: 'Instrukcja CAT przypisuje ten sam kod częstotliwościom 170 i 200 Hz.',
  101: 'Radio odrzuca kod 2 podany w instrukcji CAT. Ton dla kodów 0 i 1 wymaga potwierdzenia na panelu radia.',
  147: 'Instrukcja podaje granice czasu DATA VOX bez kroku nastawy.',
  149: 'Pozycja dotyczy wersji USA. Region tego radia pozostaje niepotwierdzony.',
  151: 'Zakres częstotliwości w instrukcji WIRES-X zależy od regionu i nie daje jednoznacznego mapowania na kod CAT.'
});

function numberWire(number:number,width:number,signed:boolean):string {
  return signed ? `${number<0?'-':'+'}${String(Math.abs(number)).padStart(width-1,'0')}` : String(number).padStart(width,'0');
}
function normalizeLabel(value:string):string {
  return value.toUpperCase().replace(/MSEC/g,'MS').replace(/SEC/g,'S').replace(/\s/g,'');
}
function defaultWire(descriptor:ExDescriptor):string|undefined {
  const value=descriptor.factoryDefault;
  if (value===null || descriptor.factoryDefaultNote || descriptor.width===null) return;
  const aliases:Readonly<Record<string,string>>={NOR:'NORMAL',SEMI:'SEMI BREAK-IN','PITCH OFFSE':'PITCH OFFSET'};
  const expected=normalizeLabel(aliases[value]??value);
  // These operator-manual default cells omit Hz. Match the displayed frequency,
  // never reinterpret the number in the cell as a CAT choice index.
  const labelledHz = [110, 128, 131, 134].includes(descriptor.number);
  const matched = descriptor.choices?.find(choice => {
    const label = normalizeLabel(choice.label);
    return label === expected || (labelledHz && label === expected + 'HZ');
  });
  if (matched) return matched.value;
  if (descriptor.number===15 && value==='OFF') return '000';
  if (descriptor.number===14) return canonicalRead(descriptor,String(Math.round(Number(value)*10)))??undefined;
  const numeric=value.replace(/(?:msec|ms|sec|s|kHz|Hz|bps|dB)$/i,'').trim();
  if (!/^[+-]?[0-9]+$/.test(numeric)) return;
  return canonicalRead(descriptor,numberWire(Number(numeric),descriptor.width,signedMenus.has(descriptor.number)))??undefined;
}
const choiceIndexes = new WeakMap<readonly ExChoice[], ReadonlyMap<string, ExChoice>>();
function wireChoice(descriptor: ExDescriptor, raw: string): ExChoice | undefined {
  const values = descriptor.choices;
  if (!values) return;
  let index = choiceIndexes.get(values);
  if (!index) {
    index = new Map(values.map(choice => [choice.value, choice]));
    choiceIndexes.set(values, index);
  }
  return index.get(raw);
}

export const exDescriptors: readonly ExDescriptor[] = Object.freeze(menuTable.map(([number,label,width])=>{
  const writable = writableMenus.has(number) && number !== 101;
  const metadata=getExMetadata(number)!;
  const definition=number===101?{min:0,max:1}:displayDomains[number]??readDomains[number];
  // On the audited FT-991A, EX0771 is USB and EX0772 is rejected.
  // Keep the CAT manual table intact and use the observed profile for this menu.
  let values: readonly ExChoice[] | undefined = number === 77
    ? definition?.choices
    : documentedExChoices[number] ?? definition?.choices;
  if (number === 101) values = ['0','1'].map(value=>({value,label:`Kod ${value} (ton niepotwierdzony)`,readOnly:true}));
  // Only present options common to the operator manual and CAT reference.
  // Keep the remaining firmware-dependent readings raw.
  if (number === 58) values = values?.filter(choice => choice.value === '1' || choice.value === '2');
  if (number === 110) values = values?.map(choice => choice.value === '0'
    ? { value: '0', label: 'Kod 0 (50 lub 100 do 3000 Hz)', readOnly: true }
    : choice);
  if (!values && width!==null && definition?.min!==undefined && definition.max!==undefined) {
    const step=definition.step??1;
    const count=(definition.max-definition.min)/step+1;
    // EX151 has conflicting scales. The panel increment for EX147 is unspecified.
    if (Number.isInteger(count) && (count <= 1001 || number === 17)) values=Array.from({length:count},(_,i)=>{
      const value=definition.min!+i*step;
      return {value:numberWire(value,width,signedMenus.has(number)),label:number===14?(value/10).toFixed(1):`${value}${definition.unit?' '+definition.unit:''}`};
    });
  }
  const frozenChoices=values&&Object.freeze(values.map(choice=>Object.freeze({...choice})));
  const descriptor:ExDescriptor={number,id:`EX${String(number).padStart(3,'0')}`,label,width,...metadata,
    ...(definition??{}),...(frozenChoices?{choices:frozenChoices}:{}),writable,
    ...(writable?{}:{reason:readOnlyReasons[number]??'Pozycja tylko do odczytu.'})};
  const factoryDefaultRaw=defaultWire(descriptor);
  return Object.freeze({...descriptor,...(factoryDefaultRaw!==undefined?{factoryDefaultRaw}:{})});
}));
const descriptorsByNumber = new Map(exDescriptors.map(row => [row.number, row]));

export function getExDescriptor(number: number): ExDescriptor | undefined {
  return Number.isSafeInteger(number) ? descriptorsByNumber.get(number) : undefined;
}

function requireDescriptor(number: number): ExDescriptor {
  const descriptor = getExDescriptor(number);
  if (!descriptor) throw new Error('EX menu number must be an integer from 1 to 153');
  return descriptor;
}

export function encodeExRead(number: number): string {
  return requireDescriptor(number).id + ';';
}

function validateReadPayload(raw:string):void {
  if (typeof raw!=='string' || !raw.trim().length || raw.length>64 || /[^\x20-\x3a\x3c-\x7e]/.test(raw)) throw new Error('EX P2 must be bounded printable ASCII without a terminator');
}
function validateRaw(descriptor: ExDescriptor, raw: string): void {
  if (typeof raw !== 'string' || !raw.length || raw.length > 64 || /[^\x20-\x3a\x3c-\x7e]/.test(raw)) {
    throw new Error('EX P2 must be bounded printable ASCII without a terminator');
  }
  if (descriptor.width === null) return;
  const pattern = signedMenus.has(descriptor.number) ? /^[+-][0-9]+$/ : /^[0-9]+$/;
  if (raw.length !== descriptor.width || !pattern.test(raw)) throw new Error('EX P2 has an invalid wire width or format');
  if (descriptor.choices && !wireChoice(descriptor,raw)) throw new Error('EX choice is outside the documented domain');
  const value = Number(raw);
  if (descriptor.min !== undefined && (value < descriptor.min || value > descriptor.max! ||
      (descriptor.step !== undefined && (value - descriptor.min) % descriptor.step !== 0))) {
    throw new Error('EX value is outside the documented range or step');
  }
}

/** Returns the exact P2, never a coerced/factory/default value. Query echo has no P2. */
export function decodeExReply(frame: string, expectedNumber: number): { number: number; raw: string } {
  const descriptor = requireDescriptor(expectedNumber);
  if (typeof frame !== 'string' || frame.length < 7 || frame.length > 70 || !frame.startsWith(descriptor.id) || frame.at(-1) !== ';') {
    throw new Error('Expected an exact reply for the requested EX item');
  }
  const raw = frame.slice(descriptor.id.length, -1);
  validateReadPayload(raw);
  return { number: expectedNumber, raw };
}

/** Only canonical source-backed configuration setters from the reviewed allowlist. */
export function encodeExWrite(number: number, raw: string): string {
  const descriptor = requireDescriptor(number);
  if (!descriptor.writable) throw new Error(descriptor.reason ?? 'EX item is read-only');
  validateRaw(descriptor, raw);
  if (wireChoice(descriptor, raw)?.readOnly) throw new Error('Sprzeczne mapowanie wartości w instrukcjach OM i CAT. Wybierz inną opcję.');
  return descriptor.id + raw + ';';
}

/** Known scalar read values may be shorter than the setter width. Never alter raw. */
function canonicalRead(descriptor:ExDescriptor,raw:string):string|null {
  if (descriptor.width===null || (!descriptor.choices && descriptor.min===undefined)) return null;
  if (descriptor.number === 27 && !/^[+-][0-9]{4}$/.test(raw)) return null;
  const signed=signedMenus.has(descriptor.number);
  if (!(signed?/^[+-]?[0-9]+$/:/^[0-9]+$/).test(raw) || raw.length>descriptor.width) return null;
  const value=Number(raw);
  if (!Number.isSafeInteger(value)) return null;
  const canonical=numberWire(value,descriptor.width,signed);
  try {validateRaw(descriptor,canonical);return canonical;} catch {return null;}
}
export function canonicalExReadValue(number:number,raw:string):string|null {
  const descriptor=requireDescriptor(number);
  try {validateReadPayload(raw);} catch {return null;}
  return canonicalRead(descriptor,raw);
}
export function compareExFactoryDefault(number:number,raw:string):'same'|'different'|'unknown' {
  const descriptor=requireDescriptor(number);
  const canonical=canonicalExReadValue(number,raw);
  return canonical===null || descriptor.factoryDefaultRaw===undefined ? 'unknown' : canonical===descriptor.factoryDefaultRaw?'same':'different';
}
/** A display formatter is never a write validator; unfamiliar read values remain raw. */
export function formatExValue(number: number, raw: string): string {
  const descriptor=requireDescriptor(number);
  validateReadPayload(raw);
  const canonical=canonicalRead(descriptor,raw);
  if (canonical===null) return raw;
  const choice=wireChoice(descriptor,canonical);
  if (choice) return choice.label;
  const value=String(Number(canonical));
  return descriptor.unit?`${value} ${descriptor.unit}`:value;
}
