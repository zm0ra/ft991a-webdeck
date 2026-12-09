import { expect, test } from '@playwright/test';

test('custom hue follows presets and survives reload', async ({ page }) => {
  await page.goto('/settings?section=Theme');
  const panel = page.getByRole('dialog');
  await panel.getByRole('button',{name:'Błękitny',exact:true}).click();
  await panel.getByRole('button',{name:'Kolor paneli i kontrolek'}).click();
  await panel.getByRole('button',{name:'90°',exact:true}).click();
  await expect(page.locator('html')).toHaveCSS('--data-hue','205');
  await page.reload();
  await expect(panel.getByRole('button',{name:'Własny',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('html')).toHaveCSS('--theme-hue','90');
});

for (const width of [1440, 900, 390]) {
  test('settings header stays in reach at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/settings?section=Theme');
    const dialog = page.getByRole('dialog', { name: 'Ustawienia' });
    await expect(dialog.getByRole('button', { name: 'Własny', exact: true })).toBeVisible();
    const short = await dialog.boundingBox();
    expect(short!.height).toBeLessThan(400);
    if (width === 1440) {
      const tabs = dialog.locator('.nav-item');
      if (await tabs.first().isVisible()) {
        const rows = await tabs.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
        expect(new Set(rows).size).toBe(1);
        expect(await dialog.locator('nav').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await dialog.getByRole('button', { name: 'Połączenie' }).click();
      } else {
        await dialog.getByLabel('Sekcja ustawień').selectOption('Connection');
      }
    }
    else await dialog.getByLabel('Sekcja ustawień').selectOption('Connection');
    await dialog.locator('.content').evaluate(el => { el.scrollTop = el.scrollHeight; });
    const close = dialog.getByRole('button', { name: 'Zamknij' });
    await expect(close).toBeInViewport();
    await close.click();
    await expect(dialog).toBeHidden();
  });
}
