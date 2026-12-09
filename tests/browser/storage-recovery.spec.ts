import { installSilentRecordingDevices } from './synthetic-recording';
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

test('QSO written by the archived build survives upgrade on the same origin', async ({page}) => {
  const archive = process.env.WEBDECK_ARCHIVED_BUILD;
  test.skip(!archive, 'Provide an unpacked historical build in WEBDECK_ARCHIVED_BUILD.');
  let root = resolve(archive!);
  const mime: Record<string,string> = {'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.wasm':'application/wasm'};
  const server = createServer(async (req,res) => {
    const url = new URL(req.url!, 'http://localhost');
    const file = extname(url.pathname) ? url.pathname.slice(1) : 'index.html';
    const path = resolve(root, file);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const bytes = await readFile(path);
      res.writeHead(200, {'Content-Type':mime[extname(path)] ?? 'application/octet-stream','Cache-Control':'no-store'}).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise<void>((ok, fail) => server.once('error',fail).listen(0,'127.0.0.1',ok));
  const local = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    await page.context().route('**/*', route =>
      new URL(route.request().url()).origin === local ? route.continue() : route.abort());
    await installSilentRecordingDevices(page);
    await page.goto(local + '/audio');
    await page.getByRole('button',{name:'Odśwież urządzenia audio',exact:true}).click();
    await page.getByLabel('Wejście USB RX radia',{exact:true}).selectOption('synthetic-rx');
    await page.getByLabel('Wyjście odsłuchu operatora',{exact:true}).selectOption('silent-output');
    await page.getByRole('button',{name:'Uruchom odbiór RX',exact:true}).click();
    await expect(page.locator('.audio-badge.running')).toBeVisible();
    await page.getByRole('dialog',{name:'Ustawienia'}).getByRole('button',{name:'Zamknij',exact:true}).click();
    await page.getByRole('button',{name:'Loguj QSO',exact:true}).click();
    const panel = page.getByRole('dialog',{name:'Loguj QSO'});
    await panel.getByRole('button',{name:'Nagrywaj QSO',exact:true}).click();
    await expect(panel.locator('.recording-status.rec')).toContainText(/RX [1-9][0-9]+/);
    await panel.getByRole('button',{name:'Stop',exact:true}).click();
    await expect(panel.getByText('Nagranie zapisano. Wpisz znak, aby dodać QSO.')).toBeVisible();
    await panel.getByLabel('Znak korespondenta').fill('K1OLD');
    await panel.getByRole('button',{name:'Zapisz QSO',exact:true}).click();
    await expect(panel.getByText('Nagranie i QSO zapisano lokalnie.')).toBeVisible();
    await panel.locator('.recording-archive summary').click();
    const originalDownload = page.waitForEvent('download');
    await panel.getByRole('listitem').filter({hasText:'QSO K1OLD'}).getByRole('button',{name:'WAV RX'}).click();
    const original = await readFile(await (await originalDownload).path());
    expect(original.subarray(0,4).toString()).toBe('RIFF');

    async function verifyJournalExport() {
      await page.goto(local + '/logbook');
      await page.locator('.logger .tabs').getByRole('button',{name:/^(Dziennik QSO|QSO Log)$/}).click();
      await expect(page.getByRole('row').filter({hasText:'K1OLD'})).toBeVisible();
      const download = page.waitForEvent('download');
      await page.getByRole('button',{name:'ADIF',exact:true}).click();
      expect(await readFile(await (await download).path(),'utf8')).toContain('<CALL:5>K1OLD');
      const bundleDownload = page.waitForEvent('download');
      await page.getByRole('button',{name:'Pobierz QSO z audio K1OLD'}).click();
      const bundle = await readFile(await (await bundleDownload).path());
      expect(bundle.includes(original)).toBe(true);
    }

    for (const directory of ['build', archive!, 'build']) {
      root = resolve(directory);
      await verifyJournalExport();
    }
  } finally { server.closeAllConnections(); await new Promise<void>(ok => server.close(() => ok())); }

});

test('unrecognized journal survives attempted save', async ({page}) => {
  await page.goto('/logbook');
  const stored = async (seed: boolean) => page.evaluate(async write => {
    return await new Promise<unknown>((resolve, reject) => {
      const open = indexedDB.open('ft991a-webdeck-logbook', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('workspace');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('workspace', write ? 'readwrite' : 'readonly');
        const store = tx.objectStore('workspace');
        if (write) store.put({ unknownFormat: 42 }, 'qso-v1');
        const read = store.get('qso-v1');
        tx.oncomplete = () => { db.close(); resolve(read.result); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }, seed);
  await stored(true);
  await page.reload();
  await expect(page.getByRole('alert').filter({hasText:'Dziennik ma nierozpoznany format.'}).first()).toBeVisible();
  await page.getByLabel('Znak stacji').fill('K1NEW');
  await page.getByLabel('Data UTC').fill('2026-11-30');
  await page.getByLabel('Początek UTC').fill('16:00');
  await page.getByLabel('Koniec UTC').fill('16:02');
  await page.getByLabel('Pasmo').last().fill('20m');
  await page.getByLabel('Emisja').last().fill('USB');
  await page.getByRole('button', {name:'Zapisz QSO lokalnie'}).click();
  await expect(page.getByRole('alert').filter({hasText:'Dziennik ma nierozpoznany format.'}).first()).toBeVisible();
  expect(await stored(false)).toEqual({unknownFormat:42});
});
