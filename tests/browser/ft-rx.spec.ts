import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

for (const mode of ['FT8','FT4'] as const) {
  test(mode+' decodes an uploaded PCM file in the offline operator view', async ({page})=>{
    const buffer = await readFile('tests/fixtures/ftx/'+mode.toLowerCase()+'-wsjt-multi.wav');
    await page.goto('/dashboard');
    await page.locator('summary').filter({hasText:'Widoki'}).click();
    await page.getByRole('link',{name:'Emisje cyfrowe'}).click();
    const desk = page.getByRole('region',{name:'Stanowisko DATA'});
    await expect(desk.getByRole('button',{name:'Start USB RX'})).toHaveCount(0);
    await desk.getByRole('button',{name:mode,exact:true}).click();
    await desk.getByRole('button',{name:'Dekoduj plik WAV'}).click();
    await desk.getByLabel('Plik WAV FT').setInputFiles({name:'slot.wav',mimeType:'audio/wav',buffer});
    const decodeButton = desk.getByRole('button',{name:'Dekoduj WAV'});
    await decodeButton.focus();
    await decodeButton.press('Enter');
    const decoded = desk.getByRole('row').filter({hasText:'CQ K1ABC FN42'});
    await expect(decoded).toContainText('+0.0 s');
    await expect(decoded.getByRole('link',{name:'K1ABC',exact:true})).toHaveAttribute('href','https://www.qrz.com/db/K1ABC');
    await expect(decoded.getByRole('cell',{name:'FN42',exact:true})).toBeVisible();
    await expect(decoded).toContainText('🇺🇸');
    await decoded.locator('summary').click();
    await expect(decoded.getByRole('link',{name:'HamQTH'})).toHaveAttribute('href','https://www.hamqth.com/K1ABC');
    await decoded.locator('summary').click();
    await decodeButton.focus();
    await expect(desk.getByRole('row').filter({hasText:'CQ W9XYZ EN37'})).toContainText('+0.0 s');
    await expect(desk.getByRole('status')).toContainText(/sloty: 1 · od kliknięcia: \d+ ms/);
    await expect(decodeButton).toBeFocused();
  });
}
