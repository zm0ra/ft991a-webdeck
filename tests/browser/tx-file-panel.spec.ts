import {expect,test} from '@playwright/test';

test('prepares local file TX offline and leaves RF controls disabled without radio',async({page})=>{
  await page.addInitScript(()=>{
    const blocked=()=>{throw new Error('Unexpected access to a real device');};
    Object.defineProperty(navigator,'serial',{value:{requestPort:blocked,getPorts:blocked}});
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:blocked,enumerateDevices:blocked}});
    HTMLMediaElement.prototype.play=blocked;
  });
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/dashboard');
  const panel=page.locator('details.tx-file');
  await panel.locator('summary').click();
  await expect(panel.getByText('Brak połączenia CAT z radiem.',{exact:true})).toBeVisible();
  await expect(panel.getByRole('button',{name:'Połącz radio',exact:true})).toBeVisible();
  const wav=Buffer.alloc(44+16000);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);
  wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(16000,40);
  await panel.getByLabel('Plik audio',{exact:true}).setInputFiles({name:'lokalny.wav',mimeType:'audio/wav',buffer:wav});
  const chosen=panel.getByLabel('Nagranie do nadania');
  await expect(chosen.locator('option:checked')).toHaveText('lokalny.wav · 1 s');
  await panel.getByLabel('Plik audio',{exact:true}).setInputFiles({name:'drugie.wav',mimeType:'audio/wav',buffer:wav});
  await expect(chosen.locator('option:checked')).toHaveText('drugie.wav · 1 s');
  await chosen.selectOption({label:'lokalny.wav · 1 s'});
  await expect(panel.getByLabel('Plik audio',{exact:true})).toBeEnabled();
  await page.reload();await panel.locator('summary').click();
  await expect(chosen.locator('option:checked')).toHaveText('lokalny.wav · 1 s');
  await expect(chosen.locator('optgroup[label="Własne pliki"] option')).toHaveCount(2);
  await panel.getByLabel('Odtwarzanie').selectOption({label:'W pętli'});
  await expect(panel.getByText(/podczas jednej sesji PTT/)).toBeVisible();
  await expect(panel.getByRole('button',{name:'Nadaj plik'})).toHaveCount(0);
  await panel.getByRole('button',{name:'Wybierz z nagrań dziennika'}).click();
  await expect(panel.getByText('Brak zapisanych ścieżek w archiwum.')).toBeVisible();
  await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>((ok,fail)=>{const r=indexedDB.open('ft991a-webdeck-recordings');r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error);});
    const tx=db.transaction(['recordings','chunks'],'readwrite');
    const id='synthetic-qso';
    tx.objectStore('recordings').put({id,createdAt:1700000000000,updatedAt:1700000000000,status:'complete',bytes:32044,
      tracks:{tx:{rate:8000,samples:16000,firstFrame:0,lastFrame:15999}}});
    for(const [index,length] of [44,32000].entries())tx.objectStore('chunks').put({recordingId:id,track:'tx',index,bytes:new ArrayBuffer(length)});
    await new Promise<void>((ok,fail)=>{tx.oncomplete=()=>ok();tx.onerror=()=>fail(tx.error);});db.close();
  });
  await panel.getByRole('button',{name:'Odśwież listę nagrań'}).click();
  await chosen.selectOption('qso:synthetic-qso:tx');
  await expect(chosen.locator('option:checked')).toContainText('TX · 2 s');
  await panel.getByLabel('Plik audio',{exact:true}).setInputFiles({name:'invalid.wav',mimeType:'audio/wav',buffer:Buffer.from('bad')});
  await expect(panel.getByRole('alert')).toContainText('Nie można odczytać');
  await expect(chosen).toHaveValue('');
  await expect(panel.getByRole('button',{name:'Nadaj plik'})).toHaveCount(0);
  expect(errors).toEqual([]);
});
