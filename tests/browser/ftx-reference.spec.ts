import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

type FtMode = 'FT8' | 'FT4';
type Hit = { text: string; hz: number; timeSec: number; score: number; snrDb: number };

function samples(wav: Buffer, mode: FtMode): Buffer {
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Expected WAV');
  let formatOk = false;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const tag = wav.toString('ascii', offset, offset + 4);
    const length = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + length > wav.length) throw new Error('Truncated WAV chunk');
    if (tag === 'fmt ') formatOk = wav.readUInt16LE(start) === 1 && wav.readUInt16LE(start + 2) === 1 &&
      wav.readUInt32LE(start + 4) === 12000 && wav.readUInt16LE(start + 14) === 16;
    if (tag === 'data' && formatOk) {
      const result = Buffer.alloc((mode === 'FT4' ? 90000 : 180000) * 2);
      if (length % 2 || length > result.length) throw new Error('Invalid slot length');
      wav.copy(result, 0, start, start + length);
      return result;
    }
    offset = start + length + (length % 2);
  }
  throw new Error('Expected mono 12 kHz PCM16');
}

for (const mode of ['FT8', 'FT4'] as const) {
  test(`synthetic WSJT-X multi-signal vector: ${mode}`, async ({ page }, testInfo) => {
    await page.route('http://127.0.0.1/bench/', route => route.fulfill({ contentType: 'text/html', body: '<title>Offline FT benchmark</title>' }));
    for (const [file, type] of [['codec.js', 'text/javascript'], ['codec.wasm', 'application/wasm']]) {
      await page.route('http://127.0.0.1/bench/' + file, route => route.fulfill({ path: join('static/ftx', file), contentType: type }));
    }
    await page.goto('http://127.0.0.1/bench/');
    const fixtures = [{ kind: 'synthetic', file: join('tests/fixtures/ftx', mode.toLowerCase() + '-wsjt-multi.wav') }];
    const results = [];
    for (const fixture of fixtures) {
      const pcm = samples(await readFile(fixture.file), mode);
      const data = await page.evaluate(async ({ pcm64, mode }) => {
        const path = './codec.js';
        const { createFtxCodec } = await import(path);
        const codec = await createFtxCodec();
        const raw = Uint8Array.from(atob(pcm64), c => c.charCodeAt(0));
        const values = Float32Array.from(new Int16Array(raw.buffer), v => v / 32768);
        let hits: Hit[] = [];
        const timesMs: number[] = [];
        for (let i = 0; i < 11; i++) {
          const start = performance.now();
          hits = codec.decode(mode, values);
          if (i) timesMs.push(performance.now() - start);
        }
        return { hits, timesMs, userAgent: navigator.userAgent };
      }, { pcm64: pcm.toString('base64'), mode });
      if (fixture.kind === 'synthetic') {
        expect(data.hits.map(hit => hit.text).sort()).toEqual(['CQ K1ABC FN42', 'CQ W9XYZ EN37']);
        for (const [text, hz] of [['CQ K1ABC FN42', 870], ['CQ W9XYZ EN37', 1790]] as const) {
          const hit = data.hits.find(hit => hit.text === text)!;
          // WSJT-X 3.0.2, jt9 depth 3 on these same PCM samples.
          const referenceDb = hz === 1790 ? -7 : mode === 'FT8' ? -9 : -10;
          expect(Math.abs(hit.snrDb - referenceDb)).toBeLessThan(3);
          expect(Math.abs(hit.hz - hz)).toBeLessThan(mode === 'FT8' ? 6.25 : 20.84);
        }
      }
      results.push({ mode, kind: fixture.kind, ...data });
    }
    await testInfo.attach('decoder-benchmark', { body: JSON.stringify(results), contentType: 'application/json' });
    if (process.env.WEBDECK_BENCH_DIR) await writeFile(join(process.env.WEBDECK_BENCH_DIR, mode + '-browser.json'), JSON.stringify(results));
  });
}
