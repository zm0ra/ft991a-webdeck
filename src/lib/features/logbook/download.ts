// SPDX-License-Identifier: GPL-3.0-only
import { listRecordings, readRecordingTrack } from '../recording/archive';
import { qsoWavDownload } from '../recording/qso-wav';
import { exportAdif } from './formats';
import type { Qso } from './model';

interface Member { name: string; data: Blob }

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});

async function checksum(blob: Blob): Promise<number> {
  const reader = blob.stream().getReader();
  let crc = 0xffffffff;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return (crc ^ 0xffffffff) >>> 0;
      for (const byte of value) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
    }
  } finally { reader.releaseLock(); }
}

// ZIP STORE uses separate headers for streaming readers and the final directory.
// Keep WAV payloads as Blobs so the browser can reuse their backing storage.
export async function makeQsoZip(files: Member[]): Promise<Blob> {
  const parts: BlobPart[] = [], directory: BlobPart[] = [];
  let offset = 0, directorySize = 0;
  if (files.length >= 65535) throw new Error('Zbyt wiele plików w archiwum ZIP.');
  for (const file of files) {
    const name = new TextEncoder().encode(file.name);
    const crc = await checksum(file.data);
    const local = new DataView(new ArrayBuffer(30));
    const central = new DataView(new ArrayBuffer(46));
    const size = file.data.size;
    if (offset + size + 30 + name.length >= 0xffffffff) throw new Error('Archiwum ZIP przekracza 4 GiB.');
    local.setUint32(0, 0x04034b50, true);
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    for (const [view, shift] of [[local, 0], [central, 2]] as const) {
      view.setUint16(4 + shift, 20, true);
      view.setUint16(12 + shift, 33, true); // DOS date, 1980-01-01.
      view.setUint32(14 + shift, crc, true);
      view.setUint32(18 + shift, size, true);
      view.setUint32(22 + shift, size, true);
      view.setUint16(26 + shift, name.length, true);
    }
    central.setUint32(42, offset, true);
    parts.push(local.buffer, name, file.data);
    directory.push(central.buffer, name);
    offset += 30 + name.length + size;
    directorySize += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end.buffer], { type: 'application/zip' });
}

export async function downloadQsoFiles(qso: Qso): Promise<void> {
  const stem = [qso.call, qso.date, qso.timeOn.replace(':', '') + 'Z'].join('_').replace(/[^a-z0-9_-]/gi, '_');
  const files: Member[] = [];
  const recordings = (await listRecordings()).filter(record => record.qsoId === qso.id);
  for (const [index, recording] of recordings.entries()) {
    if (recording.status === 'active') throw new Error('Zatrzymaj nagrywanie przed pobraniem QSO.');
    for (const track of ['rx', 'tx'] as const) {
      if (!recording.tracks[track]?.samples) continue;
      const data = await readRecordingTrack(recording.id, track);
      if (!data) throw new Error('Nie można odczytać zapisanej ścieżki ' + track.toUpperCase() + '.');
      const { blob } = await qsoWavDownload(data, qso, recording.id, track);
      const partial = recording.status === 'incomplete' ? '_fragment' : '';
      files.push({ name: stem + '_' + (index + 1) + '_' + track + partial + '.wav', data: blob });
    }
  }
  const adif = exportAdif([{ ...qso, audioFilename: files[0]?.name ?? qso.audioFilename }]);
  files.unshift({ name: stem + '.adi', data: new Blob([adif.content]) });
  // JSON preserves the local record including Unicode notes and station details.
  files.push({ name: stem + '.json', data: new Blob([JSON.stringify(qso, null, 2)]) });
  const url = URL.createObjectURL(await makeQsoZip(files));
  const link = document.createElement('a');
  link.href = url; link.download = stem + '.zip'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
