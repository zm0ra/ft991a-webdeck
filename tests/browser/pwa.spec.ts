import { expect, test } from '@playwright/test';

test('desktop manifest and explicit application update', async ({ page, request }) => {
  const manifestResponse = await request.get('/manifest.webmanifest');
  expect(manifestResponse.ok()).toBe(true);
  const manifest = await manifestResponse.json();
  expect(manifest).toMatchObject({ name: 'WebDeck 991A', start_url: '/', display: 'standalone' });
  for (const icon of manifest.icons) {
    const response = await request.get(icon.src);
    expect(response.ok()).toBe(true);
    expect(response.headers()['content-type']).toContain('image/png');
  }

  const release = await (await request.get('/version.json')).json();
  let publishedVersion = release.version;
  await page.route('**/version.json', route => route.fulfill({ json: { version: publishedVersion } }));
  await page.goto('/');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  const check = page.getByRole('button', { name: 'Sprawdź aktualizacje' });
  await check.click();
  await expect(page.getByText('Masz aktualną wersję.')).toBeVisible();

  publishedVersion = '99.0.0-a1b2c3d4e5f6';
  await check.click();
  const update = page.getByRole('button', { name: 'Aktualizuj do 99.0.0-a1b2c3d4e5f6' });
  await expect(update).toBeEnabled();
  await Promise.all([page.waitForEvent('load'), update.click()]);
  await expect(update).toBeVisible();
});
