import type { BrowserAudioSnapshot } from '../../audio/browser-audio';
import { readingIsFresh, type Reading, type RadioSnapshot } from '../../radio/session-types';

interface ReportInput {
  radio: RadioSnapshot;
  audio: BrowserAudioSnapshot;
  capabilities: { secure: boolean; serial: boolean; audio: boolean; worklet: boolean };
  version: string;
  sourceHash: string;
  now: number;
}

export function diagnosticSnapshot({ radio, audio, capabilities, version, sourceHash, now }: ReportInput) {
  function observation<T>(reading: Reading<T> | undefined) {
    if (!readingIsFresh(radio, reading, now)) return { source: 'CAT', status: 'unknown' } as const;
    return { source: 'CAT', status: 'current-session', ageMs: Math.round(now - reading.at) } as const;
  }

  return {
    schemaVersion: 1,
    build: {
      version: /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-dev\.\d{1,6})?$/.test(version) ? version : null,
      sourceSha256: /^[0-9a-f]{64}$/.test(sourceHash) ? sourceHash : null
    },
    capabilities: {
      secureContext: capabilities.secure,
      webSerial: capabilities.serial,
      webAudio: capabilities.audio,
      audioWorklet: capabilities.worklet
    },
    cat: {
      status: radio.status,
      submittedFrames: radio.sent,
      receivedFrames: radio.received,
      hasError: Boolean(radio.error),
      identity: observation(radio.identity),
      tx: { ...observation(radio.tx), value: readingIsFresh(radio, radio.tx, now) ? radio.tx.value ? 'TX' : 'RX' : 'unknown' },
      vox: { ...observation(radio.vox), value: readingIsFresh(radio, radio.vox, now) ? radio.vox.value ? 'on' : 'off' : 'unknown' },
      manualPtt: { phase: radio.manualTx.phase, hasError: Boolean(radio.manualTx.error) },
      mutationPending: radio.settingBusy === true
    },
    audio: { rxStatus: audio.status, sampleRate: audio.sampleRate, hasError: Boolean(audio.error) },
    hardwareAcceptance: 'not_performed'
  };
}
