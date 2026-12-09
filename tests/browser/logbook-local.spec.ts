import { installSilentRecordingDevices } from './synthetic-recording';
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('logbook persists locally and imports and exports ADIF while lookups are unavailable', async ({ page }) => {
  const external: string[] = [];
  await page.route('https://services.swpc.noaa.gov/**', route => route.abort());
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && !['localhost', '127.0.0.1'].includes(url.hostname)) external.push(url.hostname);
  });
  await page.goto('/logbook');
  await page.getByLabel('Znak stacji').fill('K1ABC');
  await page.getByLabel('Data UTC').fill('2026-11-30');
  await page.getByLabel('Początek UTC').fill('16:00');
  await page.getByLabel('Koniec UTC').fill('16:02');
  await page.getByLabel('Raport nadany').last().fill('59');
  await page.getByLabel('Raport odebrany').last().fill('57');
  await page.getByLabel('Pasmo').last().fill('20m');
  await page.getByLabel('Emisja').last().fill('USB');
  await page.getByRole('button', { name: 'Zapisz QSO lokalnie' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'K1ABC' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: 'K1ABC' })).toBeVisible();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ADIF', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('webdeck-log.adi');
  const exported = await readFile(await download.path(), 'utf8');
  expect(exported).toContain('<CALL:5>K1ABC');
  expect(exported).toContain('<MODE:3>SSB');
  expect(exported).toContain('<SUBMODE:3>USB');
  expect(exported).not.toMatch(/[^\x00-\x7f]/);

  await page.locator('input[type=file][accept=".adi,.adif"]').setInputFiles({ name: 'import.adi', mimeType: 'text/plain', buffer: Buffer.from('Generated test\n<EOH><CALL:5>K1DEF<QSO_DATE:8>20261130<TIME_ON:4>1700<TIME_OFF:4>1701<BAND:3>40m<MODE:3>USB<RST_SENT:2>59<RST_RCVD:2>59<EOR>') });
  await expect(page.getByRole('row').filter({ hasText: 'K1DEF' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: 'K1ABC' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'K1DEF' })).toBeVisible();
  const migratedExportPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ADIF', exact: true }).click();
  const migratedExport = await migratedExportPromise;
  const migratedBytes = await readFile(await migratedExport.path(), 'utf8');
  expect(migratedBytes).toContain('<CALL:5>K1DEF');
  expect(migratedBytes).toContain('<QSO_DATE:8>20261130');
  expect([...new Set(external)]).toEqual(['services.swpc.noaa.gov']);
});

test('dashboard explains that a callsign is required before logging a QSO', async ({ page }) => {
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Loguj QSO', exact: true }).click();
  const callsign = page.getByLabel('Znak korespondenta');
  await callsign.fill('');
  await page.locator('.qso-actions .open-logbook').click();
  await expect(page.getByRole('alert')).toContainText('Wpisz znak korespondenta');
  await expect(callsign).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Loguj QSO');
  const profiles = page.getByRole('navigation', {name:'Profile stacji'});
  await expect(profiles.getByRole('link')).toHaveCount(0);
  await callsign.fill('w1aw');
  await expect(profiles.getByRole('link')).toHaveCount(3);
  const qrz = profiles.getByRole('link', {name:/^QRZ ·/});
  await expect(qrz).toHaveAttribute('href','https://www.qrz.com/db/W1AW');
  await page.context().route('https://www.qrz.com/**', route => route.fulfill({body:'Fixture'}));
  const opened = page.waitForEvent('popup');
  await qrz.click();
  const profile = await opened;
  await expect(profile).toHaveURL('https://www.qrz.com/db/W1AW');
  await profile.close();
  await expect(callsign).toHaveValue('W1AW');
  await callsign.fill('sp0test');
  await callsign.press('Tab');
  await expect(page.getByText('Brak wcześniejszych łączności.')).toBeVisible();
  await expect(callsign).toHaveValue('SP0TEST');
  await callsign.press('Enter');
  await expect(page.getByText('Zapisano QSO SP0TEST.')).toBeVisible();
  await page.getByRole('button', { name: 'Otwórz dziennik' }).click();
  await expect(page).toHaveURL(/\/logbook$/);
  await page.locator('.logger .tabs').getByRole('button', {name:'Dziennik QSO', exact:true}).click();
  const row = page.getByRole('row').filter({hasText:'SP0TEST'});
  await expect(row).toBeVisible();
  await expect(row).not.toContainText('59');
  await page.goto('/dashboard');
  await page.getByRole('button', {name:'Loguj QSO',exact:true}).click();
  await callsign.fill('sp0test');
  await callsign.press('Tab');
  await expect(page.getByRole('table',{name:'Wcześniejsze łączności z SP0TEST'}).locator('tbody tr')).toHaveCount(1);
  await expect(page.getByRole('table',{name:'Wcześniejsze łączności z SP0TEST'})).toContainText(/20\d\d-\d\d-\d\d/);
});

test('synthetic RX is recovered after reload as a playable WAV', async ({ page }) => {
  await page.addInitScript(() => {
    const taps: AudioWorkletNode[] = [];
    let controlled = false;
    Object.defineProperty(window, 'AudioWorkletNode', { value: class extends AudioWorkletNode {
      constructor(context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) {
        super(context, name, options);
        if (name !== 'ft991a-pcm-tap') return;
        taps.push(this);
        if (controlled) this.port.addEventListener('message', event => event.stopImmediatePropagation());
      }
    }});
    Object.assign(window, {
      tapCount: () => taps.length,
      breakTap: () => {
        controlled = true;
        taps.at(-1)!.dispatchEvent(new Event('processorerror'));
      },
      breakPort: () => taps.at(-1)!.port.dispatchEvent(new MessageEvent('messageerror')),
      feedTap: (frame: number) => {
        const port = taps.at(-1)!.port;
        port.onmessage!.call(port, new MessageEvent('message', {data: {frame, rate: 48000, pcm: new Int16Array(2048).fill(123)}}));
      }
    });

  });
  await installSilentRecordingDevices(page);
  await page.goto('/audio');
  await page.getByRole('button', { name: 'Odśwież urządzenia audio', exact: true }).click();
  await page.getByLabel('Wejście USB RX radia', { exact: true }).selectOption('synthetic-rx');
  await page.getByLabel('Wyjście odsłuchu operatora', { exact: true }).selectOption('silent-output');
  await page.getByRole('button', { name: 'Uruchom odbiór RX', exact: true }).click();
  await expect(page.locator('.audio-badge.running')).toBeVisible();
  await page.getByRole('dialog', { name: 'Ustawienia' }).getByRole('button', { name: 'Zamknij', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 812 });
  await page.getByRole('button', { name: 'Loguj QSO', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Loguj QSO' });
  expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const buttonBoxes = await Promise.all(['Zapisz QSO','Otwórz dziennik','Nagrywaj QSO'].map(name => panel.getByRole('button', {name,exact:true}).boundingBox()));
  expect(buttonBoxes.every(box => box && box.x >= 0 && box.x + box.width <= 320)).toBe(true);
  expect(buttonBoxes.map(box => box!.height)).toEqual([44,44,44]);
  expect(new Set(buttonBoxes.map(box => box!.y)).size).toBe(1);
  const tapCount = () => page.evaluate(() => Reflect.get(window, 'tapCount')() as number);
  const initial = await tapCount();
  expect(initial).toBeGreaterThan(0);
  await page.evaluate(() => Reflect.get(window, 'breakTap')());
  await expect.poll(tapCount).toBe(initial + 1);
  await page.evaluate(() => Reflect.get(window, 'breakPort')());
  await expect.poll(tapCount).toBe(initial + 2);
  await page.evaluate(() => Reflect.get(window, 'feedTap')(0));
  await panel.getByRole('button', { name: 'Nagrywaj QSO', exact: true }).click();
  await expect(panel.getByRole('button',{name:'Pauza',exact:true})).toBeEnabled();
  await page.evaluate(() => Reflect.get(window, 'feedTap')(2048));
  await expect(panel.locator('.recording-status.rec')).toContainText('RX 4096');
  await expect(panel.getByText(/Bufor RX w nagraniu/)).toContainText('<0,1 s');
  await panel.getByRole('button', { name: 'Pauza', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Wznów', exact: true })).toBeVisible();
  await expect(panel.locator('.recording-status')).toContainText(/pauza/i);
  await panel.getByRole('button', { name: 'Wznów', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Pauza', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(panel.getByText('Nagranie zapisano. Wpisz znak, aby dodać QSO.')).toBeVisible();
  await panel.getByLabel('Znak korespondenta').fill('SP0AUDIO');
  await panel.getByRole('button', { name: 'Zapisz QSO', exact: true }).click();
  await expect(panel.getByText('Nagranie i QSO zapisano lokalnie.')).toBeVisible();
  await panel.locator('.recording-archive summary').click();
  const linked = panel.getByRole('listitem').filter({ hasText: 'QSO SP0AUDIO' });
  const saved = page.waitForEvent('download');
  await linked.getByRole('button', { name: 'WAV RX', exact: true }).click();
  const savedWav = await saved;
  expect(savedWav.suggestedFilename()).toContain('SP0AUDIO');
  expect((await readFile(await savedWav.path())).includes(Buffer.from('"call":"SP0AUDIO"'))).toBe(true);
  await panel.getByRole('button', { name: 'Nowe QSO', exact: true }).click();
  await panel.getByRole('button', { name: 'Nagrywaj QSO', exact: true }).click();
  await expect(panel.getByRole('button',{name:'Pauza',exact:true})).toBeEnabled();
  await page.evaluate(() => Reflect.get(window, 'feedTap')(4096));
  await expect(panel.locator('.recording-status.rec')).toContainText(/RX [1-9][0-9]+/);
  await page.reload();
  await page.getByRole('button', { name: 'Loguj QSO', exact: true }).click();
  await page.locator('.recording-archive summary').click();
  const recovered = page.getByRole('listitem').filter({hasText: 'Odzyskane częściowo'});
  await expect(recovered).toBeVisible();
  await expect(recovered.getByRole('button', { name: 'WAV TX', exact: true })).toHaveCount(0);
  const pending = page.waitForEvent('download');
  await recovered.getByRole('button', { name: 'WAV RX', exact: true }).click();
  const wav = await readFile(await (await pending).path());
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
  expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
  expect(wav.readUInt32LE(24)).toBe(48000);
  expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
  expect(wav.subarray(44).some(byte => byte !== 0)).toBe(true);

  page.once('dialog', dialog => { expect(dialog.message()).toContain('Tego działania nie można cofnąć'); void dialog.dismiss(); });
  await recovered.getByRole('button', { name: 'Usuń', exact: true }).click();
  await expect(recovered).toBeVisible();

  await page.getByRole('button', { name: 'Otwórz dziennik' }).click();
  await expect(page).toHaveURL(/\/logbook$/);
  await page.locator('.logger .tabs').getByRole('button', { name: 'Dziennik QSO', exact: true }).click();
  const bundleDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Pobierz QSO z audio SP0AUDIO' }).click();
  const bundle = await bundleDownload;
  expect(bundle.suggestedFilename()).toMatch(/^SP0AUDIO_.*\.zip$/);
  const bytes = await readFile(await bundle.path());
  expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
  expect(bytes.includes(Buffer.from('<CALL:8>SP0AUDIO'))).toBe(true);
  expect(bytes.includes(Buffer.from('WAVE'))).toBe(true);
  expect(bytes.includes(Buffer.from('_1_rx.wav'))).toBe(true);
});
