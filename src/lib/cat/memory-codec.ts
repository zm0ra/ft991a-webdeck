/**
 * Read-only FT-991A memories, adapted from FT-991A WebControl (GPLv3).
 * Sources: shack/cat/memory.go (MT query and block), shack/radio/serial.go
 * ReadMemory (the current-MC echo quirk), and CAT1711-D, printed page 12.
 * There is intentionally no memory recall, setter or name-only query in this codec.
 */
export interface MemoryChannel {
  number: number;
  status: 'read' | 'empty' | 'rejected' | 'unknown';
  echoedNumber?: number;
  raw?: string;
  frequencyHz?: number;
  mode?: string;
  name?: string;
  toneMode?: number;
  ctcssHz?: number;
  dcsCode?: string;
  repeaterOffsetHz?: number;
  shift?: 'simplex' | '+' | '-';
  clarifierOffsetHz?: number;
  rxClarifier?: boolean;
  txClarifier?: boolean;
  error?: string;
}

const modes: Readonly<Record<string, string>> = Object.freeze({
  '1': 'LSB', '2': 'USB', '3': 'CW-U', '4': 'FM', '5': 'AM',
  '6': 'RTTY-L', '7': 'CW-L', '8': 'DATA-L', '9': 'RTTY-U',
  A: 'DATA-FM', B: 'FM-N', C: 'DATA-U', D: 'AM-N', E: 'C4FM'
});

function assertMemoryChannel(number: number): void {
  if (!Number.isInteger(number) || number < 1 || number > 117) {
    throw new Error('Memory read requires a channel from 001 to 117');
  }
}

/** MT with only P0 is a query, not the much longer MT programming command. */
export function encodeMemoryRead(number: number): string {
  assertMemoryChannel(number);
  return `MT${String(number).padStart(3, '0')};`;
}

/**
 * Decode one complete MT answer, never a query echo or a concatenated stream.
 * P1 is the radio's current MC, not reliable request correlation. The single
 * session executor must fence stale answers and supply the requested number.
 * A blank tag alone does not identify an empty memory. Only a complete block
 * reporting zero frequency is classified as empty; rejection stays separate.
 */
export function decodeMemoryReply(frame: string, requestedNumber: number): MemoryChannel {
  assertMemoryChannel(requestedNumber);
  if (typeof frame !== 'string' || frame.length !== 41) throw new Error('Invalid memory response length');
  const match = /^MT([0-9]{3})([0-9]{9})([+-][0-9]{4})([01])([01])([0-9A-E])([01])([0-4])00([0-2])0([\x20-\x3A\x3C-\x7E]{12});$/.exec(frame);
  if (!match) throw new Error('Invalid memory response fields');
  const echoedNumber = Number(match[1]);
  if (echoedNumber > 117) throw new Error('Invalid echoed memory channel');
  const frequencyHz = Number(match[2]);
  const mode = modes[match[6]];
  // Erased blocks may carry mode 0. It is never a usable operating mode.
  if (!mode && frequencyHz !== 0) throw new Error('Unknown memory operating mode');
  return {
    number: requestedNumber,
    status: frequencyHz === 0 ? 'empty' : 'read',
    echoedNumber,
    raw: frame,
    frequencyHz,
    ...(mode ? { mode } : {}),
    name: match[10].replace(/ +$/, ''),
    toneMode: Number(match[8]),
    shift: (['simplex', '+', '-'] as const)[Number(match[9])],
    clarifierOffsetHz: Number(match[3]) || 0,
    rxClarifier: match[4] === '1',
    txClarifier: match[5] === '1'
  };
}
