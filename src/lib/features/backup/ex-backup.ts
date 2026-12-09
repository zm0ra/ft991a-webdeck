import { canonicalExReadValue, encodeExWrite, exDescriptors } from '../../cat/ex-profile';
import { RejectedCommand, type RadioSession } from '../../radio/session';

type Port = Pick<RadioSession, 'state' | 'readEx' | 'writeEx'>;
export type BackupEntry = { number: number; raw: string } | { number: number; raw: null; status: 'rejected' };
export interface BackupChange { number: number; before: string; after: string }
export interface BackupPreview { epoch: string; changes: BackupChange[]; unchanged: number; skipped: number }
type Progress = (done: number, total: number) => void;

function check(port: Port, epoch: string, signal: AbortSignal) {
  if (signal.aborted || port.state.epoch !== epoch || port.state.status !== 'ready' || port.state.manualTx.phase !== 'idle')
    throw new Error('Przerwano operację. Sprawdź połączenie i stan radia.');
}

async function digest(entries: BackupEntry[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(entries));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
}

// A literal "?;" is a scoped CAT rejection. Transport failures and invalid
// replies must still abort the operation rather than silently losing settings.
async function readEntry(port: Port, number: number, epoch: string, signal: AbortSignal): Promise<BackupEntry> {
  try {
    const reading = await port.readEx(number);
    check(port, epoch, signal);
    if (reading.number !== number || reading.epoch !== epoch || reading.status !== 'read')
      throw new Error('Brak potwierdzonego odczytu EX' + String(number).padStart(3, '0'));
    return { number, raw: reading.raw };
  } catch (error) {
    check(port, epoch, signal);
    if (error instanceof RejectedCommand) return { number, raw: null, status: 'rejected' };
    throw error;
  }
}

export async function exportExBackup(port: Port, signal: AbortSignal, progress: Progress) {
  const epoch = port.state.epoch;
  const entries: BackupEntry[] = [];
  for (const d of exDescriptors) {
    check(port, epoch, signal);
    entries.push(await readEntry(port, d.number, epoch, signal));
    progress(entries.length, exDescriptors.length);
  }
  const format = entries.some(entry => entry.raw === null) ? 'webdeck-ex-v2' : 'webdeck-ex-v1';
  return JSON.stringify({ format, model: 'FT-991A', created: new Date().toISOString(), entries, sha256: await digest(entries) }, null, 2);
}

export async function importExBackup(text: string): Promise<BackupEntry[]> {
  if (text.length > 65536) throw new Error('Plik kopii jest za duży.');
  const doc = JSON.parse(text);
  if (!['webdeck-ex-v1', 'webdeck-ex-v2'].includes(doc?.format) || doc.model !== 'FT-991A' || !Array.isArray(doc.entries) || doc.entries.length !== exDescriptors.length)
    throw new Error('Wybierz kopię menu EX dla FT-991A.');
  const entries = exDescriptors.map((d, index): BackupEntry => {
    const e = doc.entries[index];
    if (doc.format === 'webdeck-ex-v2' && e?.number === d.number && e.raw === null && e.status === 'rejected')
      return { number: d.number, raw: null, status: 'rejected' };
    if (e?.number !== d.number || typeof e.raw !== 'string' || (!e.raw.trim() || e.raw.length > 64 || /[^\x20-\x3a\x3c-\x7e]/.test(e.raw)))
      throw new Error('Niepoprawna pozycja ' + d.id);
    return { number: d.number, raw: e.raw as string };
  });
  if (await digest(entries) !== doc.sha256) throw new Error('Suma kontrolna kopii jest niezgodna.');
  return entries;
}

// A batch restore must not reroute active CAT, alter keying lines or enable unattended TX.
const excludedFromBatch = new Set([12,15,28,29,30,31,32,33,36,39,45,47,48,55,56,60,70,71,72,74,76,77,90,96,106,108,109,141,142,143,144,145,146,147,148,149]);
export async function previewExBackup(port: Port, entries: BackupEntry[], signal: AbortSignal, progress: Progress): Promise<BackupPreview> {
  const result: BackupPreview = { epoch: port.state.epoch, changes: [], unchanged: 0, skipped: 0 };
  for (const [i, d] of exDescriptors.entries()) {
    check(port, result.epoch, signal);
    const raw = entries[i].raw;
    const after = raw === null ? null : canonicalExReadValue(d.number, raw);
    if (!d.writable || after === null || d.choices?.some(c => c.value === after && c.readOnly) || excludedFromBatch.has(d.number)) result.skipped++;
    else {
      const current = await readEntry(port, d.number, result.epoch, signal);
      const before = current.raw === null ? null : canonicalExReadValue(d.number, current.raw);
      if (current.raw === null || before === null) result.skipped++;
      else if (before === after) result.unchanged++;
      else result.changes.push({ number: d.number, before: current.raw, after });
    }
    progress(i + 1, exDescriptors.length);
  }
  return result;
}

export async function restoreExBackup(port: Port, preview: BackupPreview, signal: AbortSignal, progress: Progress) {
  const changes = preview.changes.map(c => ({ ...c }));
  const seen = new Set<number>();
  for (const c of changes) {
    if (excludedFromBatch.has(c.number) || seen.has(c.number) || canonicalExReadValue(c.number, c.before) === null)
      throw new Error('Plan przywracania zawiera niedopuszczalną pozycję.');
    encodeExWrite(c.number, c.after);
    seen.add(c.number);
  }
  let confirmed = 0;
  for (const c of changes) {
    check(port, preview.epoch, signal);
    const r = await port.writeEx(c.number, c.after, c.before);
    if (r.epoch !== preview.epoch || r.status !== 'confirmed' || canonicalExReadValue(c.number, r.raw) !== c.after)
      throw new Error('Brak potwierdzenia EX' + String(c.number).padStart(3, '0') + '. Sprawdź radio przed ponowieniem.');
    progress(++confirmed, changes.length);
  }
}
