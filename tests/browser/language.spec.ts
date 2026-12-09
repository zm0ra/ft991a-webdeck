import {expect, test} from '@playwright/test';

test('flag selector switches all eleven languages and persists across navigation',async({page})=>{
  await page.goto('/dashboard');
  const picker=page.locator('.picker select');
  const labels={pl:'Ustawienia',en:'Settings',de:'Einstellungen',fr:'Réglages',es:'Ajustes',it:'Impostazioni',pt:'Definições',nl:'Instellingen',ru:'Настройки',zh:'设置',ja:'設定'};
  await expect(picker.locator('option')).toHaveCount(11);
  for(const [code,label] of Object.entries(labels)){
    await picker.selectOption(code);
    await expect(page.locator('html')).toHaveAttribute('lang',code);
    await expect(page.locator('.console-tools > a[href="/settings"]')).toHaveText(label);
  }
  await page.goto('/settings?section=Theme');
  await expect(page.getByRole('dialog').getByRole('button',{name:'カスタム'})).toHaveCount(1);
  await page.reload();
  await expect(picker).toHaveValue('ja');
  await page.setViewportSize({width:390,height:844});
  await page.keyboard.press('Escape');
  await expect(picker).toBeInViewport();
});

test('Chinese dashboard and custom theme palette',async({page})=>{
  await page.goto('/dashboard');
  await page.locator('.picker select').selectOption('zh');
  await expect(page.locator('.vfo-empty').first()).toHaveText('暂无读数');
  await expect(page.locator('.ptt-hint')).toContainText('按住发射');
  await expect(page.locator('.plot .empty').first()).toHaveText('接收音频已关闭');
  const open = page.getByRole('button',{name:'切换主题'});
  await open.click();
  const popup = page.locator('.popup:popover-open');
  expect((await popup.innerText()).trim()).toBe('');
  await expect(popup.locator('.presets button')).toHaveCount(12);
  await popup.getByRole('button',{name:'面板与控件颜色'}).click();
  await expect(popup.locator('.colors button')).toHaveCount(16);
  await popup.getByRole('button',{name:'90°',exact:true}).click();
  await popup.getByRole('button',{name:'读数与图表颜色'}).click();
  await popup.getByRole('button',{name:'270°',exact:true}).click();
  await page.reload();
  await expect(page.locator('html')).toHaveCSS('--theme-hue','90');
  await expect(page.locator('html')).toHaveCSS('--data-hue','270');
});

test('language applies to the views menu, memories, settings and built-in help', async ({page}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('webdeck.language')) localStorage.setItem('webdeck.language', 'en');
    const deny = () => { throw new Error('Localization must not open a device'); };
    Object.defineProperty(navigator, 'serial', {
      configurable: true, value: { getPorts: deny, requestPort: deny }
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true, value: { getUserMedia: deny, enumerateDevices: deny, addEventListener() {}, removeEventListener() {} }
    });
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/dashboard');
  const menu = page.locator('.console-menu');
  await menu.locator('summary').click();
  await expect(menu.getByRole('link', {name: 'SWR map', exact: true})).toBeVisible();
  await expect(menu.getByRole('link', {name: 'Digital modes', exact: true})).toBeVisible();

  await page.goto('/memory');
  await expect(page.getByRole('region', {name: 'Memory channels', exact: true})).toBeVisible();
  await page.goto('/settings');
  const settings = page.getByRole('dialog', {name: 'Settings', exact: true});
  await expect(settings).toBeVisible();
  await settings.getByRole('button', {name: 'Radio menu', exact: true}).click();
  await expect(settings.getByText('Menu radia', {exact: true})).toHaveCount(0);
  await expect(settings.getByLabel('New value EX006', {exact: true})).toBeVisible();

  await page.goto('/atlas');
  await expect(page.getByRole('dialog').getByRole('heading', {name: /FT-991A/}).first()).toBeVisible();
  await expect(page.getByText(/Atlas jest pomocą tylko do odczytu/)).toHaveCount(0);
  const helpSearch = page.getByRole('searchbox', {name: 'Search', exact: true});
  await helpSearch.fill('physical RF path');
  await page.getByRole('button', {name: /\bOP99\b/}).click();
  await expect(page.locator('.function-panel').getByRole('heading', {name:'HI-SWR', exact:true})).toBeVisible();
  await expect(page.locator('.function-panel')).toContainText('stop transmitting and inspect the physical RF path');

  await page.goto('/dashboard');
  await page.locator('.picker select').selectOption('de');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await page.goto('/atlas');
  await page.getByRole('searchbox', {name: 'Suchen', exact: true}).fill('physischen HF-Pfad');
  await page.getByRole('button', {name: /\bOP99\b/}).click();
  await expect(page.locator('.function-panel')).toContainText('Senden beenden und den physischen HF-Pfad prüfen');
  expect(errors).toEqual([]);
});

test('Atlas translates technical help fields without changing limits or protected channel numbers', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('webdeck.language', 'en');
    const deny = () => { throw new Error('Atlas must not open a device'); };
    Object.defineProperty(navigator, 'serial', {
      configurable: true, value: { getPorts: deny, requestPort: deny }
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true, value: { getUserMedia: deny, enumerateDevices: deny, addEventListener() {}, removeEventListener() {} }
    });
  });
  await page.goto('/atlas');
  const search = page.getByRole('searchbox', {name: 'Search', exact: true});
  const help = page.locator('.function-panel');
  await search.fill('OP60');
  await page.getByRole('button', {name: /\bOP60\b/}).click();
  await expect(help).toContainText('13.8 V ±15%, about 23 A, 25 A fuse.');
  await search.fill('OP56');
  await page.getByRole('button', {name: /\bOP56\b/}).click();
  await expect(help).toContainText('Keeps channel 01 and US channels 5-01 through 5-10.');
  await search.fill('OP75');
  await page.getByRole('button', {name: /\bOP75\b/}).click();
  await expect(help).toContainText('maximum of 3 min of continuous TX');
});

test('French and Spanish memory and QSO screens use localized operator labels', async ({page}) => {
  for (const [code, file, dwell, threshold, qso, callsign, band] of [
    ['fr', 'Charger un fichier', 'Temps d’écoute par canal (ms)', 'Seuil du S-mètre (valeur brute)', 'Nouveau QSO', 'Indicatif', 'Bande'],
    ['es', 'Cargar archivo', 'Tiempo de escucha por canal (ms)', 'Umbral del medidor S (valor bruto)', 'Nuevo QSO', 'Indicativo', 'Banda']
  ]) {
    await page.goto('/dashboard');
    await page.locator('.picker select').selectOption(code);
    await expect(page.locator('html')).toHaveAttribute('lang', code);
    await page.setViewportSize({width: 1470, height: 900});
    await page.goto('/memory');
    await expect(page.getByRole('button', {name: file, exact: true})).toBeVisible();
    await page.setViewportSize({width: 1200, height: 900});
    await page.locator('.files-summary').click();
    await expect(page.getByRole('button', {name: file, exact: true})).toBeVisible();
    await expect(page.getByLabel(dwell, {exact: true})).toHaveValue('750');
    await expect(page.getByLabel(threshold, {exact: true})).toHaveValue('60');
    await expect(page.locator('.pms-note')).toContainText('SC0');
    await page.goto('/logbook');
    await expect(page.getByRole('button', {name: qso, exact: true})).toBeVisible();
    await expect(page.getByLabel(callsign, {exact: true})).toBeVisible();
    await expect(page.getByLabel(band, {exact: true})).toBeVisible();
  }
});
