import type { Qso } from '../logbook/model';
import type { RecordingTrackName } from './archive';

/** Append RIFF INFO/ICMT to the downloadable copy; the archive stays reusable. */
export async function qsoWavDownload(audio: Blob, qso: Qso | undefined, id: string, track: RecordingTrackName) {
  const identity = qso ? [qso.call, qso.date, qso.timeOn, qso.frequencyMHz, qso.mode].join('-') : id;
  const filename = `webdeck-${identity.replace(/[^a-zA-Z0-9._-]+/g, '-')}-${track}.wav`;
  if (!qso) return { filename, blob: audio };
  const comment = new TextEncoder().encode(JSON.stringify({ qso, track }) + '\0');
  const info = new Uint8Array(20 + comment.length + comment.length % 2);
  const view = new DataView(info.buffer);
  const encoder = new TextEncoder();
  info.set(encoder.encode('LIST'), 0);
  view.setUint32(4, info.length - 8, true);
  info.set(encoder.encode('INFOICMT'), 8);
  view.setUint32(16, comment.length, true);
  info.set(comment, 20);
  const header = await audio.slice(0, 8).arrayBuffer();
  new DataView(header).setUint32(4, audio.size + info.length - 8, true);
  return { filename, blob: new Blob([header, audio.slice(8), info], { type: 'audio/wav' }) };
}
