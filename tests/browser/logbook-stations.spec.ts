import { test, expect } from '@playwright/test';

test('explicit station lookups fill the local editor and persist through ADI export', async ({ page }) => {
  let requests = 0;
  await page.route('**/lookup/hamdb/K1ABC', async route => {
    requests++;
    await route.fulfill({ json: { hamdb: { messages: { status: 'OK' }, callsign: { call: 'K1ABC', fname: 'Ada', addr2: 'Hartford', grid: 'FN31' } } } });
  });
  await page.route('**/lookup/qrz', async route => {
    requests++;
    expect(route.request().method()).toBe('POST');
    expect(route.request().headers()['x-qrz-session']).toBe('example');
    expect(route.request().headers()['x-station-call']).toBe('K1ABC');
    expect(route.request().url()).not.toContain('example');
    await route.fulfill({ contentType: 'application/xml', body: '<QRZDatabase xmlns="http://xmldata.qrz.com"><Callsign><call>K1ABC</call><fname>Ada</fname><name>Test</name><land>United States</land></Callsign></QRZDatabase>' });
  });
  await page.goto('/logbook');
  await page.getByLabel('Znak stacji').fill('K1ABC');
  await page.getByText('Dane stacji i pomiary', { exact: true }).click();
  expect(requests).toBe(0);
  await page.getByRole('button', { name: 'Pobierz z HamDB' }).click();
  await expect(page.getByLabel('QTH', { exact: true })).toHaveValue('Hartford');
  await page.getByLabel('Klucz sesji QRZ XML').fill('example');
  await page.getByRole('button', { name: 'Pobierz z QRZ' }).click();
  await expect(page.getByLabel('Kraj', { exact: true })).toHaveValue('United States');
  await page.getByRole('button', { name: 'Zapisz QSO lokalnie' }).click();
  await page.getByRole('button', {name: 'Edytuj QSO K1ABC'}).click();
  await page.getByText('Dane stacji i pomiary', { exact: true }).click();
  await expect(page.getByLabel('Imię i nazwisko')).toHaveValue('Ada Test');
  await page.getByLabel('QTH', {exact:true}).fill('Boston');
  await page.getByRole('button', {name: 'Zapisz zmiany'}).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', {name:'ADIF',exact:true}).click();
  const stream = await (await pending).createReadStream();
  let exported = '';
  for await (const bytes of stream!) exported += bytes.toString();
  expect(exported).toContain('<QTH:6>Boston');
  expect(exported).not.toContain('example');
  expect(requests).toBe(2);
});
