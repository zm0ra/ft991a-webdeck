import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

test('decodes an independent synthetic CQ WAV without opening media or CAT', async ({ page }) => {
  await page.addInitScript(() => {
    const forbidden = () => { throw new Error('Physical devices are forbidden in this test'); };
    Object.defineProperty(navigator, 'serial', { value: { requestPort: forbidden }, configurable: true });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: forbidden }, configurable: true });
  });
  const rate = 48000;
  const unit = rate * 0.06;
  const durations = [-3, 3, -1, 1, -1, 3, -1, 1, -3, 3, -1, 3, -1, 1, -1, 3, -10];
  const sampleCount = durations.reduce((sum, length) => sum + Math.abs(length) * unit, 0);
  const wav = Buffer.alloc(44 + sampleCount * 2);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(sampleCount * 2, 40);
  let frame = 0;
  for (const duration of durations) {
    const end = frame + Math.abs(duration) * unit;
    for (; frame < end; frame++) {
      if (duration > 0) wav.writeInt16LE(Math.round(12000 * Math.sin(2 * Math.PI * 700 * frame / rate)), 44 + frame * 2);
    }
  }
  await page.goto('/cw');
  await page.getByLabel('Lokalny plik WAV CW').setInputFiles({name: 'cq.wav', mimeType: 'audio/wav', buffer: wav});
  await page.getByRole('button', { name: 'Dekoduj WAV CW', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Zdekodowane słowa CW' })).toContainText('CQ');
});

test('prepares a CW file and decodes its message without any device', async ({page})=>{
  await page.addInitScript(()=>{
    const forbidden=()=>{throw new Error('Unexpected physical device access');};
    Object.defineProperty(navigator,'serial',{value:{requestPort:forbidden}});
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:forbidden}});
  });
  await page.goto('/cw');
  const text=page.getByLabel('Wiadomość CW');
  await text.fill('CQ TEST');
  await page.getByRole('button',{name:'Przygotuj WAV CW'}).click();
  await expect(page.getByText('-.-. --.- / - . ... -',{exact:true})).toBeVisible();
  const pending=page.waitForEvent('download');
  await page.getByRole('link',{name:/Pobierz WAV CW/}).click();
  const file=await pending, buffer=await readFile((await file.path())!);
  expect(file.suggestedFilename()).toBe('ft991a-cw.wav');
  expect(buffer.readUInt32LE(24)).toBe(48000);
  await page.getByLabel('Lokalny plik WAV CW').setInputFiles({name:'training.wav',mimeType:'audio/wav',buffer});
  await page.getByRole('button',{name:'Dekoduj WAV CW'}).click();
  const result=page.getByRole('list',{name:'Zdekodowane słowa CW'});
  await expect(result).toContainText('CQ');await expect(result).toContainText('TEST');
  await text.fill('CQ 🐈');
  await expect(page.getByRole('link',{name:/Pobierz WAV CW/})).toHaveCount(0);
  await page.getByRole('button',{name:'Przygotuj WAV CW'}).click();
  await expect(page.getByRole('alert')).toContainText('Nieobsługiwany znak');
});

test('decodes the prepared SP1ZMO call from its actual WAV', async ({page})=>{
  await page.addInitScript(() => localStorage.setItem('webdeck.device.station.callsign', 'SP1ZMO'));
  await page.goto('/cw');
  await page.getByRole('button',{name:'Wstaw wywołanie SP1ZMO'}).click();
  await page.getByRole('button',{name:'Przygotuj WAV CW'}).click();
  await page.getByRole('button',{name:'Dekoduj własny WAV'}).click();
  await expect(page.getByLabel('Tekst transmisji')).toHaveText('CQ CQ CQ DE SP1ZMO SP1ZMO K');
  await expect(page.getByLabel('Pasmo CW')).toBeDisabled();
});
