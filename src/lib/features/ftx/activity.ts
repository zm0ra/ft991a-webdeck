import { slotSeconds, type FtMessage, type FtMode } from './rx';
import { ftSender } from './station';

export type FtStationStatus = 'cq' | 'qso' | 'other';
export type FtActivityFilter = 'all' | FtStationStatus;
type Decode = Pick<FtMessage, 'text' | 'hz' | 'score' | 'snrDb'> & { utc?: number };
type LiveStation<T> = { call: string; status: FtStationStatus; row: T };

const liveSlots = 4;
const historySlots = 8;
const historyLimit = 24;

function signalOrder(a: Decode, b: Decode) {
  return (b.snrDb ?? -Infinity) - (a.snrDb ?? -Infinity)
    || b.score - a.score || a.hz - b.hz || a.text.localeCompare(b.text);
}

export function ftActivitySnapshot<T extends Decode>(
  rows: readonly T[], mode: FtMode, nowUtc: number, filter: FtActivityFilter = 'all',
) {
  const period = slotSeconds(mode) * 1000;
  const frames = new Map<string, T>();
  for (const row of rows) {
    if (row.utc === undefined || !Number.isFinite(row.utc)) continue;
    const age = nowUtc - row.utc;
    if (age < 0 || age >= historySlots * period) continue;
    const normalized = row.text.trim().toUpperCase().replace(/\s+/g, ' ');
    const key = row.utc + ':' + normalized;
    const previous = frames.get(key);
    if (!previous || signalOrder(row, previous) < 0) frames.set(key, row);
  }

  const sorted = [...frames.values()].sort((a, b) => b.utc! - a.utc! || signalOrder(a, b));
  const counts = { all: 0, cq: 0, qso: 0, other: 0 };
  const seen = new Set<string>();
  const stations: LiveStation<T>[] = [];
  for (const row of sorted) {
    if (nowUtc - row.utc! >= liveSlots * period) break;
    const sender = ftSender(row.text);
    if (!sender || seen.has(sender.call)) continue;
    const to = row.text.trim().split(/\s+/, 1)[0].toUpperCase();
    const status = to === 'CQ' || to === 'QRZ' ? 'cq' : to === 'DE' ? 'other' : 'qso';
    seen.add(sender.call);
    counts.all++;
    counts[status]++;
    if (filter === 'all' || filter === status) stations.push({ call: sender.call, status, row });
  }
  return { stations, counts, history: sorted.slice(0, historyLimit) };
}
