import type { MemoryChannel } from './memory-codec';

/** Canonical analog CHIRP Generic CSV columns, excluding the FT-991A-free DV fields. */
export const CHIRP_CSV_HEADER = 'Location,Name,Frequency,Duplex,Offset,Mode';

export interface ChirpExportResult {
  csv: string;
  exported: number[];
  excluded: { number: number; reason: string }[];
}

const modeTokens: Readonly<Record<string, string>> = {
  FM: 'FM', 'FM-N': 'NFM', AM: 'AM', USB: 'USB', LSB: 'LSB', 'CW-U': 'CW'
};

function csvCell(value: string): string { return `"${value.replaceAll('"', '""')}"`; }

/** Export only rows whose available CAT readback maps losslessly to generic CHIRP. */
export function exportChirpSubset(channels: readonly MemoryChannel[]): ChirpExportResult {
  const rows: string[][] = [];
  const exported: number[] = [];
  const excluded: ChirpExportResult['excluded'] = [];
  for (const channel of channels) {
    const fail = (reason: string) => excluded.push({ number: channel.number, reason });
    if (channel.status !== 'read' || channel.frequencyHz === undefined || !channel.mode) { fail(`readback status is ${channel.status}`); continue; }
    const mode = modeTokens[channel.mode];
    if (!mode) { fail(`mode ${channel.mode} has no generic CHIRP equivalent`); continue; }
    if (channel.shift !== 'simplex') { fail(`shift ${channel.shift ?? 'unknown'} requires an offset value not present in MT readback`); continue; }
    if (channel.toneMode !== 0) { fail(`tone mode ${channel.toneMode ?? 'unknown'} lacks readable tone frequency/code`); continue; }
    if (channel.rxClarifier || channel.txClarifier) { fail('clarifier is enabled and changes the effective frequency'); continue; }
    if (!Number.isInteger(channel.number) || channel.number < 1 || channel.number > 99) { fail('channel location is outside 1-99'); continue; }
    const name = channel.name ?? '';
    if (name.length > 12 || /[^\x20-\x7e]/.test(name) || /^[=+@]|^-/.test(name)) { fail('name is not safe printable CHIRP text'); continue; }
    const frequency = channel.frequencyHz;
    if (!Number.isSafeInteger(frequency) || frequency <= 0) { fail('frequency is not a positive integer number of hertz'); continue; }
    const row = [String(channel.number), name, (frequency / 1_000_000).toFixed(6), '', '', mode];
    rows.push(row); exported.push(channel.number);
  }
  const csv = [CHIRP_CSV_HEADER, ...rows.map(row => row.map(csvCell).join(','))].join('\r\n') + '\r\n';
  return { csv, exported, excluded };
}
