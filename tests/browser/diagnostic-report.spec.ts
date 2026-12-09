import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('report preview and cancel stay local; explicit export matches the preview', async ({ page }) => {
  await page.addInitScript(() => {
    const blocked = () => { throw new Error('Device access attempted'); };
    Object.defineProperty(navigator, 'serial', { value: { requestPort: blocked, getPorts: blocked } });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: blocked, enumerateDevices: blocked } });
  });
  const version = page.waitForResponse(response => new URL(response.url()).pathname === '/version.json');
  await page.goto('/system');
  await version;
  const requests: string[] = [];
  const downloads: string[] = [];
  const icon = await page.locator('link[rel="icon"]').first().getAttribute('href');
  const iconUrl = icon ? new URL(icon, page.url()).href : undefined;
  page.on('request', request => {
    // Chrome can fetch its tab icon after the version response and page load.
    if (request.method() === 'GET' && request.url() === iconUrl) return;
    requests.push(request.url());
  });
  page.on('download', download => downloads.push(download.suggestedFilename()));
  const previewButton = page.getByRole('button', { name: 'Podgląd raportu' });
  const preview = page.getByRole('region', { name: 'Podgląd raportu diagnostycznego' });

  await previewButton.click();
  await expect(preview).toContainText('"hardwareAcceptance": "not_performed"');
  await preview.getByRole('button', { name: 'Anuluj' }).click();
  await expect(preview).toHaveCount(0);
  expect(downloads).toEqual([]);

  await previewButton.click();
  const contents = await preview.locator('pre').textContent();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    preview.getByRole('button', { name: 'Pobierz raport' }).click()
  ]);
  expect(download.suggestedFilename()).toBe('webdeck-diagnostics.json');
  expect(await readFile((await download.path())!, 'utf8')).toBe(contents);
  expect(requests.filter(url => !url.startsWith('blob:'))).toEqual([]);
});
