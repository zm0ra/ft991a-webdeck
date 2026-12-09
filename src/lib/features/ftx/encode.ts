// SPDX-License-Identifier: GPL-3.0-only
import type { FtMode } from './rx';

interface FtxEncoder {
  encode(mode: FtMode, text: string, toneHz: number): Float32Array<ArrayBuffer>;
}

const moduleUrl = '/ftx/codec.js';
let ready: Promise<FtxEncoder> | undefined;

/** Render just the modulation. UTC timing and PTT belong to the caller. */
export async function encodeFt(mode: FtMode, text: string, toneHz: number): Promise<AudioBuffer> {
  ready ??= import(/* @vite-ignore */ moduleUrl)
    .then(({ createFtxCodec }) => createFtxCodec() as Promise<FtxEncoder>)
    .catch((error: unknown) => { ready = undefined; throw error; });
  const encoder = await ready;
  const samples = encoder.encode(mode, text.trim().toUpperCase().replace(/ +/g, ' '), toneHz);
  const buffer = new AudioBuffer({ numberOfChannels: 1, length: samples.length, sampleRate: 12000 });
  buffer.copyToChannel(samples, 0);
  return buffer;
}
