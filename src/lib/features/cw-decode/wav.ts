// SPDX-License-Identifier: GPL-3.0-only
import { MONO_WAV_MAX_BYTES, parseMono48kWav } from '../../audio/pcm-wav';
import { CW_RX_MAX_OFFLINE_SAMPLES } from './worker-client';

export function parseCwWav(buffer: ArrayBuffer): Int16Array {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength > MONO_WAV_MAX_BYTES) throw new Error('WAV przekracza limit rozmiaru.');
  const pcm = parseMono48kWav(buffer);
  if (pcm.length < 1 || pcm.length > CW_RX_MAX_OFFLINE_SAMPLES) throw new Error('CW WAV musi zawierać od 1 do 150 sekund próbek.');
  return pcm;
}
