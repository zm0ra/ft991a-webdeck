import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test, expect } from '@playwright/test';

const cases = ['clean-12', 'fast-28', 'offset-1100', 'noise', 'fade', 'adjacent', 'noise-only'];
const expected = 'CQ TEST DE K1ABC K1ABC';

function edits(left: string, right: string) {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    const next = [i];
    for (let j = 1; j <= right.length; j++) {
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(left[i - 1] !== right[j - 1])));
    }
    row = next;
  }
  return row[right.length];
}

test('Chrome benchmark on the shared YWC and DeepCW QSB WAV set', async ({ page }) => {
  test.setTimeout(240_000);
  const directory = await mkdtemp(join(tmpdir(), 'webdeck-cw-chrome-'));
  const generator = resolve('docs/releases/1.0/results/cw-ywc-dev221/benchmark.py');
  const generated = spawnSync('python3', [generator, '--generate-only', '--fixtures-dir', directory], { encoding: 'utf8' });
  expect(generated.status, generated.stderr).toBe(0);
  const manifest = generated.stdout.trim().split('\n').map(line => JSON.parse(line) as { fixture: string; sha256: string });
  await page.addInitScript(() => {
    const forbidden = () => { throw new Error('Physical devices are forbidden in this test'); };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: { requestPort: forbidden } });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: forbidden } });
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const measurements: Array<{ fixture: string; sha256: string; elapsedMs: number; words: string; edits: number; status: string }> = [];
  try {
    await page.goto('/cw');
    for (const name of cases) {
      const fixture = manifest.find(entry => entry.fixture === name);
      expect(fixture, name).toBeTruthy();
      const wav = await readFile(join(directory, `${name}.wav`));
      expect(createHash('sha256').update(wav).digest('hex')).toBe(fixture!.sha256);
      await page.getByLabel('Lokalny plik WAV CW').setInputFiles({ name: `${name}.wav`, mimeType: 'audio/wav', buffer: wav });
      const started = Date.now();
      await page.getByRole('button', { name: 'Dekoduj WAV CW', exact: true }).click();
      const status = page.getByRole('status').filter({ hasText: /Offline, bez odtwarzania\./ });
      await expect(status).toHaveCount(1, { timeout: 90_000 });
      const statusText = (await status.textContent())?.trim() ?? '';
      const words = (await page.getByRole('list', { name: 'Zdekodowane słowa CW' }).locator('li code').allTextContents())
        .join(' ').replace(/\s+/g, ' ').trim().toUpperCase();
      measurements.push({
        fixture: name,
        sha256: fixture!.sha256,
        elapsedMs: Date.now() - started,
        words,
        edits: edits(expected, words),
        status: statusText
      });
    }
    expect(errors).toEqual([]);
    expect(measurements).toHaveLength(cases.length);
    console.log('CW_CHROME_SHARED_WAV_BENCHMARK', JSON.stringify({ browser: await page.evaluate(() => navigator.userAgent), measurements }));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
