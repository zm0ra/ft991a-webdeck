import { test, expect } from '@playwright/test';

test.beforeEach(async ({page}) => {
  await page.route('https://services.swpc.noaa.gov/**', route=>route.fulfill({json:[]}));
  await page.addInitScript(()=>{
    const blocked=()=>{throw new Error('Real device forbidden during repair tests');};
    Object.defineProperty(navigator,'serial',{configurable:true,value:{getPorts:async()=>[],requestPort:blocked}});
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{enumerateDevices:async()=>[],getUserMedia:blocked}});
  });
});

test('repair: deleting QSO requires named confirmation and cancellation preserves it', async ({page}) => {
  await page.goto('/logbook');
  await expect(page.getByRole('region',{name:'Ostatnie łączności',exact:true})).toBeVisible();
  await expect(page.locator('.workspace .sky')).toHaveCount(0);
  await page.getByLabel('Znak stacji',{exact:true}).fill('K1AUDIT');
  await page.getByLabel('Pasmo',{exact:true}).fill('20m');
  await page.getByLabel('Emisja',{exact:true}).fill('USB');
  await page.getByRole('button',{name:/^Zapisz QSO lokalnie/}).click();
  const row=page.getByRole('row').filter({hasText:'K1AUDIT'});
  await expect(row).toBeVisible();
  page.once('dialog',dialog=>{expect(dialog.message()).toMatch(/K1AUDIT.*UTC/);void dialog.dismiss();});
  await page.getByRole('button',{name:'Usuń QSO K1AUDIT',exact:true}).click();
  await expect(row).toBeVisible();
  await page.reload();
  await expect(row).toBeVisible();
  page.once('dialog',dialog=>{expect(dialog.message()).toContain('Tego działania nie można cofnąć');void dialog.accept();});
  await page.getByRole('button',{name:'Usuń QSO K1AUDIT',exact:true}).click();
  await expect(row).toHaveCount(0);
});

test('repair: first QSO uses entry time after idle and keeps manual UTC corrections', async ({page}) => {
  await page.clock.install({time:new Date('2026-12-03T22:59:00Z')});
  await page.goto('/dashboard');
  await page.clock.fastForward('01:02:00');
  await page.locator('.console-tools > a[href="/logbook"]').click();
  await expect(page.getByLabel('Data UTC',{exact:true})).toHaveValue('2026-12-04');
  await expect(page.getByLabel('Początek UTC',{exact:true})).toHaveValue('00:01');
  await page.getByLabel('Znak stacji',{exact:true}).fill('K1CLOCK');
  await page.getByLabel('Data UTC',{exact:true}).fill('2026-12-01');
  await page.getByLabel('Początek UTC',{exact:true}).fill('12:34');
  await page.getByLabel('Koniec UTC',{exact:true}).fill('12:38');
  await page.getByLabel('Pasmo',{exact:true}).fill('20m');
  await page.getByLabel('Emisja',{exact:true}).fill('USB');
  await page.clock.fastForward('00:10:00');
  await expect(page.getByLabel('Początek UTC',{exact:true})).toHaveValue('12:34');
  await page.getByRole('button',{name:/^Zapisz QSO lokalnie/}).click();
  const row=page.getByRole('row').filter({hasText:'K1CLOCK'});
  await expect(row).toContainText('2026-12-01 12:34');
  await page.getByRole('button',{name:'Edytuj QSO K1CLOCK',exact:true}).click();
  await expect(page.getByLabel('Koniec UTC',{exact:true})).toHaveValue('12:38');
});
