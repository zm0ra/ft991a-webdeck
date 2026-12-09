// SPDX-License-Identifier: GPL-3.0-only
// Usage: node scripts/bench-ftx-snr.mjs [path-to-jt9|-] [holdout]
// Set FTX_SNR_VERIFY=1 to check the held-out calibration bounds.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFtxCodec } from '../static/ftx/codec.js';

const sampleRate = 12000;
const referenceBandwidth = 2500;
const message = 'CQ K1ABC FN42';
const codec = await createFtxCodec(readFileSync(new URL('../static/ftx/codec.wasm', import.meta.url)));
const [oraclePath, split] = process.argv.slice(2);
const jt9 = oraclePath && oraclePath !== '-' && resolve(oraclePath);
const vectors = split === 'holdout' ? [[19, 721.9], [37, 1326.4], [53, 1912.1]] : [[11, 873.3], [27, 1491.7], [45, 2176.8]];
const scratch = mkdtempSync(join(tmpdir(), 'webdeck-ftx-snr-'));

function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed + 0.5) / 4294967296;
  };
}

function fixture(mode, db, hz, seed) {
  const clean = codec.encode(mode, message, hz);
  const slot = new Float32Array(mode === 'FT4' ? 90000 : 180000);
  const start = (mode === 'FT4' ? 3600 : 6000) + seed * 83;
  const uniform = randomSource(seed);
  const rms = Math.sqrt(clean.reduce((power, x) => power + x * x, 0) / clean.length);
  const sigma = 0.08 * Math.sqrt(sampleRate / (2 * referenceBandwidth)) * 10 ** (-db / 20);
  let peak = 0;
  for (let i = 0; i < slot.length; i++) {
    const noise = Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
    slot[i] = sigma * noise + 0.08 / rms * (clean[i - start] ?? 0);
    peak = Math.max(peak, Math.abs(slot[i]));
  }
  const wav = Buffer.alloc(44 + 2 * slot.length);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24); wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(slot.length * 2, 40);
  for (let i = 0; i < slot.length; i++) {
    const sample = Math.round(slot[i] * 32767 / peak);
    wav.writeInt16LE(sample, 44 + 2 * i);
    slot[i] = sample / 32768;
  }
  return { wav, slot };
}

try {
  const verify = process.env.FTX_SNR_VERIFY === '1';
  if (verify && split !== 'holdout') throw new Error('Verification needs the holdout vectors');
  console.log('mode,target_db,hz,seed,webdeck_db,wsjtx_db');
  for (const mode of ['FT8', 'FT4']) {
    const errors = [];
    for (const db of (mode === 'FT8' ? [-20, -17, -12, -6, 0, 10] : [-16, -13, -10, -6, 0, 10])) {
      for (const [seed, hz] of vectors) {
        const { wav, slot } = fixture(mode, db, hz, seed);
        const hit = codec.decode(mode, slot).find(result => result.text === message &&
          Math.abs(result.hz - hz) < (mode === 'FT4' ? 21 : 7));
        let oracle = '';
        if (jt9) {
          const path = join(scratch, '261207_120000.wav');
          writeFileSync(path, wav);
          const output = execFileSync(jt9, [mode === 'FT4' ? '-5' : '-8', '-d', '3', '-L', '50', '-H', '4500', path], {
            cwd: scratch, encoding: 'utf8', timeout: 30000
          });
          const line = output.split('\n').find(row => row.includes(message));
          oracle = line?.trim().split(/\s+/)[1] ?? '';
        }
        const report = Number.isFinite(hit?.snrDb) ? hit.snrDb : undefined;
        if (report !== undefined) errors.push(Math.abs(report - db));
        console.log([mode, db, hz, seed, report?.toFixed(2) ?? '', oracle].join(','));
      }
    }
    const meanError = errors.reduce((sum, error) => sum + error, 0) / errors.length;
    if (verify && (errors.length < 15 || meanError > 1 || Math.max(...errors) > 2)) {
      console.error(`${mode}: ${errors.length} finite reports, mean absolute error ${meanError.toFixed(2)} dB`);
      process.exitCode = 1;
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
