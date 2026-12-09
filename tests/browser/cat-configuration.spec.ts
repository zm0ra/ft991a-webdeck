import { test, expect } from '@playwright/test';
import { prepareCwWav } from '../../src/lib/features/cw-decode/prepare-wav';
import { readFile } from 'node:fs/promises';
declare global { interface Window { __catRequests: number; __catOpens: number; __catWire: string[]; __catTimes: number[]; __ftE2Ems?:number[]; __setSmeter:(raw:string)=>void; __setMeterTx:(power:number,swr:number,alc:number)=>void; __setMeterRx:(raw:string)=>void; __runHeldFileDrain?:()=>void; __heldFileDrain?:boolean } }

test.afterEach(async ({page}, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || page.isClosed()) return;
  const wire = await page.evaluate(() => window.__catWire?.slice(-100)).catch(() => undefined);
  if (wire) await testInfo.attach('synthetic-cat-wire', {body:JSON.stringify(wire), contentType:'application/json'});
  const ft = await page.evaluate(() => {
    const starts = Reflect.get(window, '__ftStarts');
    const captured = Reflect.get(window, '__ftCaptured');
    const rows = typeof captured === 'function' ? (captured as () => string[][])() : null;
    const commands = window.__catWire ?? [];
    return {
      txWire: commands.filter(command => /^TX[012];$/.test(command)),
      ftWire: commands.filter(command => /^(FT|EX070|EX072);$/.test(command)),
      starts: Array.isArray(starts) ? starts : null,
      capturedUnique: rows?.map(messages => [...new Set(messages)]) ?? null,
      statuses: [...document.querySelectorAll('[role="status"]')]
        .map(element => element.textContent?.trim() ?? '').filter(Boolean)
    };
  }).catch(() => undefined);
  if (ft?.starts) await testInfo.attach('synthetic-ft-diagnostics', {body:JSON.stringify(ft), contentType:'application/json'});
});

async function installRadio(page: import('@playwright/test').Page, settings: { automaticSwr?: boolean; tunerType?: string; automaticSwrNoTxTune?: boolean; showAudioSetup?: boolean; windowsCat?: boolean; firefoxCat?: boolean; linuxCat?: 'enhanced' | 'unverified'; nativeFsk?:boolean; ftUsbTx?: boolean; cwKeyer?: boolean; followVfoMode?: boolean; binaryColorBackup?: boolean; semiRevVfo?: boolean; ignoreSetter?: boolean; vox?: boolean; tx?: boolean; tot?: string; txVfo?: string; splitMode?: string; mic?: string; openError?: boolean; wrongFirstPort?: boolean; failSilentOpen?: boolean; grantPort?: boolean; precedingWrongGrants?: number; memoryReply?: string; usbRoute?: string; cancelChooser?: boolean; emptySlot?: string; lastProgrammed?: number; fmMemory?: boolean; c4fmMemory?: boolean; startInMemory?: boolean; cbMemoryMode?: 1 | 2; repeater?: boolean; smeter?: string; sql?: string } = {}) {
  await page.addInitScript((settings) => {
    // CAT-only scenarios explicitly skip onboarding. Audio onboarding tests opt in.
    if (!settings.showAudioSetup) {
      new MutationObserver(() => {
        const dialog = document.querySelector('dialog[open][aria-label="Konfiguracja audio"]');
        const skip = [...(dialog?.querySelectorAll('button') ?? [])].find(button => button.textContent?.trim() === 'Pomiń na tę sesję');
        skip?.click();
      }).observe(document, {subtree:true, childList:true, attributes:true, attributeFilter:['open','aria-label']});
    }
    if (settings.linuxCat || settings.windowsCat) Object.defineProperty(navigator, 'userAgentData', { value: { platform: settings.windowsCat ? 'Windows' : 'Linux' } });
    if (settings.firefoxCat) Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 Firefox/161.0' });
    else if (settings.windowsCat) Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0' });
    const encoder = new TextEncoder();
    const image = new Uint8Array(32768);
    if (settings.binaryColorBackup) {
      image.set([0x12, 0x32], 0x1e2);
      image[0x126] = 2;
      // Advance the fake transport's monotonic clock past each inter-command gap.
      let elapsed = performance.now();
      Object.defineProperty(performance, 'now', { value: () => (elapsed += 30) });
    }
    window.__setSmeter=raw=>{settings.smeter=raw;};
    Reflect.set(window,'fixtureSetSplitMode',(mode:string)=>{settings.splitMode=mode;});
    const decoder = new TextDecoder();
    const wire: string[] = [];
    const controlReplies:Record<string,string>={};
    Reflect.set(window,'fixtureSetRxPosition',(reply: string) => {
      controlReplies['IF;'] = reply;
    });
    Reflect.set(window,'fixtureSetRxFilter',(command: 'SH0;' | 'IS0;', reply: string) => {
      controlReplies[command] = reply;
    });
    const memoryWritten:Record<string,string>={};
    const times: number[] = [];
    let requests = 0;
    let opens = 0;
    let grantedPort: object | undefined;
    const grantedPorts: object[] = [];
    let cbCorrectionHz = 0;
    let activeMemory = settings.startInMemory || settings.c4fmMemory ? 1 : 0;
    let lastMemory = 1;
    let tx = settings.tx ? 1 : 0;
    let atu = 1;
    let lateTuneEcho = false;
    let vox = settings.vox ? 1 : 0;
    let scanMode = Number(sessionStorage.getItem('test.cat.scan-mode') ?? 0);
    window.__setMeterRx=raw=>{tx=0;settings.smeter=raw;};
    window.__setMeterTx=(power,swr,alc)=>{
      // Only the simulated incoming observation changes. No CAT setter is sent.
      tx=2;
      for(const [command,raw] of [['RM5',power],['RM6',swr],['RM4',alc]] as const)
        controlReplies[command+';']=command+String(raw).padStart(3,'0')+';';
    };
    if (settings.startInMemory) activeMemory = lastMemory;
    const storedPms = Number(sessionStorage.getItem('test.cat.pms-channel'));
    if (storedPms >= 100 && storedPms <= 117) activeMemory = lastMemory = storedPms;
    const ex: Record<string, string> = { ...(settings.nativeFsk?{'047':'0','060':'0','071':'0','076':'0','108':'0','096':'1','098':'0','100':'0','101':'1'}:{}), ...(settings.ftUsbTx ? {'070':'1', '072':'1'} : {}), '001': '0300', '027': '+0200', '028': '0', '006': '0', '008': '08', '031': '3', '033': '0', '036': settings.tot ?? '10', '082': '0600', '083': settings.repeater ? '07600' : '00000', '074': settings.mic ?? '0', '077': settings.usbRoute ?? '1', '106': settings.mic ?? '0', '109': settings.usbRoute ?? '1', '108': settings.mic ?? '0', '111': settings.usbRoute ?? '1', '112': '0', '141': settings.tunerType ?? '1', '153':'000' };
    if (settings.binaryColorBackup) ex['006'] = '1';
    Object.defineProperty(window, '__catWire', { get: () => wire });
    Object.defineProperty(window, '__catTimes', { get: () => times });
    Object.defineProperty(window, '__catRequests', { get: () => requests });
    Object.defineProperty(window, '__catOpens', { get: () => opens });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => { throw new Error('Real media blocked'); }, enumerateDevices: () => { throw new Error('Real media blocked'); } }, configurable: true });
        let source!: ReadableStreamDefaultController<Uint8Array>;
        const send = (text: string) => { source.enqueue(encoder.encode(text.slice(0, 3))); source.enqueue(encoder.encode(text.slice(3))); };
        const port = {
          getInfo: () => settings.linuxCat === 'enhanced' ? { usbVendorId: 0xffff, usbProductId: 0x991a } : { usbVendorId: 0x10c4, usbProductId: 0xea70 },
          close: async () => { port.readable = null; port.writable = null; },
          readable: null as ReadableStream<Uint8Array> | null,
          writable: null as WritableStream<Uint8Array> | null,
          open: async () => {
            opens++;
            if (settings.openError) throw new DOMException('Failed to open serial port.', 'NetworkError');
            if (settings.failSilentOpen && requests === 0) throw new DOMException('Previously granted port is busy.', 'NetworkError');
            port.readable = new ReadableStream({ start(controller) { source = controller; } });
            port.writable = new WritableStream({ write(bytes) {
              const command = decoder.decode(bytes); wire.push(command); times.push(performance.now());
              if (settings.binaryColorBackup && command.startsWith('SP')) {
                const addr = (bytes[3] << 8) | bytes[4];
                const checksum = (data: Uint8Array) => data.reduce((sum,b) => sum+b,0)&255;
                if (bytes.at(-1)!==59 || bytes.at(-2)!==checksum(bytes.slice(0,-2))) throw new Error('Bad clone frame');
                if (command.startsWith('SPR') && bytes.length===7 && addr<image.length-1) {
                  const reply = Uint8Array.of(...bytes.slice(0,5),image[addr],image[addr+1],0,59);
                  reply[7]=checksum(reply.slice(0,7));
                  source.enqueue(reply);
                } else if (command.startsWith('SPW') && addr===0x1e2 && bytes.length===9 && bytes[5]===2 && bytes[6]===0x32) {
                  image.set(bytes.slice(5,7),addr);
                  ex['006']='0';
                  image[0x126]=0; // Reproduce the extra differing byte observed on the radio.
                  send('A;');
                } else throw new Error('Unexpected clone operation');
                return;
              }
              if (command.startsWith('SPR')) {
                if (bytes.length !== 7 || bytes[3] !== 0x32 || ![0x4b, 0x8f].includes(bytes[4]) ||
                    bytes[5] !== (bytes.slice(0, 5).reduce((sum, byte) => sum + byte, 0) & 255)) {
                  throw new Error('Unexpected SPR word');
                }
                const reply = Uint8Array.of(...bytes.slice(0, 5), bytes[4] === 0x4b ? 59 : 8,
                  bytes[4] === 0x4b ? 16 : 0, 0, 59);
                reply[7] = reply.slice(0, 7).reduce((sum, byte) => sum + byte, 0) & 255;
                source.enqueue(reply.slice(0, 6));
                source.enqueue(reply.slice(6));
                return;
              }
          const replies: Record<string, string> = { 'ID;': 'ID0670;', 'TX;': `TX${tx};`, 'VX;': `VX${vox};`, 'FA;': settings.c4fmMemory ? 'FA439150000;' : settings.repeater ? 'FA439000000;' : settings.fmMemory ? 'FA145550000;' : 'FA014074000;', 'FB;': 'FB145500000;', 'MD0;': settings.c4fmMemory ? 'MD0E;' : settings.fmMemory ? 'MD0B;' : 'MD02;', 'FT;': settings.txVfo ?? 'FT0;', 'IF;': activeMemory>=100 ? `IF${String(activeMemory).padStart(3,'0')}145000000+000000B50000;` : settings.c4fmMemory ? `IF${String(activeMemory).padStart(3,'0')}439150000+000000E10000;` : settings.repeater ? `IF${String(activeMemory || 3).padStart(3,'0')}439000000+000000B10002;` : activeMemory ? `IF${String(activeMemory).padStart(3,'0')}145550000+000000B10000;` : settings.fmMemory ? 'IF003145550000+000000B10000;' : 'IF000014074000+0000'+(controlReplies['RT;']?.[2]??'0')+(controlReplies['XT;']?.[2]??'0')+'200000;', 'RT;': 'RT0;', 'XT;': 'XT0;', 'SM0;': `SM0${settings.smeter ?? '042'};`, 'PC;': 'PC010;', 'AG0;': 'AG0030;', 'RG0;': 'RG0128;', 'SQ0;': settings.sql ?? 'SQ0000;', 'MG;': 'MG050;', 'GT0;': 'GT01;', 'RM6;': 'RM6000;', 'RM5;': 'RM5000;', 'RM4;': 'RM4000;', 'RM8;': 'RM8123;', 'PL;': 'PL075;', 'ML1;': 'ML1025;', 'ML0;': 'ML0001;', 'CT0;': 'CT01;', 'CN00;': 'CN00008;', 'CN01;': 'CN01000;', 'OS0;': 'OS01;', 'NB0;':'NB00;','NR0;':'NR00;','RL0;':'RL001;','BC0;':'BC00;','BP00;':'BP00000;','BP01;':'BP01100;','CO00;':'CO000000;','CO01;':'CO011000;','IS0;':'IS0+0000;','RA0;':'RA00;','PA0;':'PA00;','NA0;':'NA00;','SH0;':'SH014;','MS;':'MS2;','KM1;':'KM1TEST;',...controlReplies };
              Object.assign(replies, {
                'SC;':`SC${scanMode};`, 'DT0;':controlReplies['DT0;'] ?? 'DT020200229;', 'DT1;':controlReplies['DT1;'] ?? 'DT1235959;',
                'DT2;':controlReplies['DT2;'] ?? 'DT2-0330;', 'PR0;':controlReplies['PR0;'] ?? 'PR01;', 'PR1;':controlReplies['PR1;'] ?? 'PR11;'
              });
              if (settings.automaticSwr) {
                replies['AC;'] = `AC00${atu};`;
                if (replies['MD0;'] === 'MD03;') {
                  replies['PC;'] = controlReplies['PC;'] ?? 'PC020;';
                }
                if (/^MD0[23];$/.test(command)) delete controlReplies['PC;'];
                replies['RM5;'] = 'RM5050;';
                const hz = Number(replies['FA;'].slice(2, -1));
                const atLimit = atu === 1 ? hz >= 14_250_000 && hz < 14_290_000 : hz >= 14_070_000 && hz < 14_100_000;
                replies['RM6;'] = atLimit ? 'RM6242;' : atu === 1 && hz > 14_010_000 ? 'RM6089;' : atu === 1 ? 'RM6040;' : 'RM6065;';
                if (settings.automaticSwrNoTxTune) replies['RM6;'] = 'RM6012;';
                if (/^AC00[012];$/.test(command)) {
                  atu = Number(command[4]);
                  if (atu === 2 && settings.automaticSwrNoTxTune) { atu = 1; lateTuneEcho = true; }
                  else if (atu === 2) tx = 1;
                  return;
                }
                if (command === 'AC;' && atu === 2) {
                  send('AC002;');
                  atu = 1;
                  tx = 0;
                  return;
                }
              }
              if (settings.cbMemoryMode) {
                replies['MD0;'] = controlReplies['MD0;'] ?? 'MD05;';
                const tuned = String(controlReplies['MD0;'] ? 27279300 + cbCorrectionHz : 27280000).padStart(9, '0');
                replies['IF;'] = 'IF047' + tuned + '+000000' + replies['MD0;'][3] + (controlReplies['MD0;'] ? '2' : settings.cbMemoryMode) + '0000;';
              }
              if (settings.semiRevVfo) {
                replies['FA;'] = controlReplies['FA;'] ?? 'FA439000000;';
                replies['IF;'] = 'IF000' + replies['FA;'].slice(2, -1) + '+000000B00002;';
                replies['MD0;'] = 'MD0B;';
                ex['083'] = '07600';
              }
              if (settings.splitMode) replies['OI;'] = 'OI000145500000+000000'+(sessionStorage.getItem('test.cw.split-mode') ?? settings.splitMode)+'00000;';
              if (settings.followVfoMode) {
                replies['IF;'] = controlReplies['IF;'] ?? ('IF000' + replies['FA;'].slice(2, -1) + '+000000' + replies['MD0;'][3] + (settings.automaticSwr && replies['MD0;'] === 'MD03;' ? '00002;' : '00000;'));
                Object.assign(replies, {'KS;':'KS020;', 'KR;':'KR0;', 'CS;':'CS0;', 'BI;':'BI0;', 'CO02;':'CO020000;', 'KP;':'KP40;'}, controlReplies);
                replies['CO03;'] = controlReplies['CO03;'] ?? 'CO030025;';
                replies['SH0;'] = controlReplies['SH0;'] ?? 'SH000;';
              }
              if (settings.cwKeyer) {
                Object.assign(replies, {'BI;':'BI0;', 'KS;':'KS020;', 'KM5;':'KM5;', 'SD;':'SD0600;'}, controlReplies);
                const keyerSetting = /^(BI|KS|KM5|SD)([^;]+);$/.exec(command);
                if (keyerSetting) {
                  controlReplies[keyerSetting[1]+';'] = command;
                  if (command === 'BI0;') tx=0;
                  return;
                }
                if (command === 'KYA;') {
                  tx=1;
                  setTimeout(()=>{tx=0;},1000);
                  return;
                }
              }
              const query = /^EX(\d{3});$/.exec(command);
              const setter = /^EX(\d{3})([^;]+);$/.exec(command);
              const encoderStep = /^E([UD])0(\d{2});$/.exec(command);
              if (settings.cbMemoryMode && encoderStep) {
                cbCorrectionHz += (encoderStep[1] === 'U' ? 1 : -1) * Number(encoderStep[2]) * (settings.cbMemoryMode === 1 ? 10 : 5);
                return;
              }
              const control=/^(SH0|MS|DT[012]|PR[01]|FA|FB|MD0|AG0|RG0|SQ0|MG|PC|PL|ML[01]|GT0|NB0|NR0|RL0|BC0|BP0[01]|CO0[013]|IS0|RA0|PA0|NA0|RT|XT|OS0|CT0|CN0[01])([^;]+);$/.exec(command);
              if(control){if(!settings.ignoreSetter)controlReplies[control[1]+';']=command;return;}
              if (/^MC\d{3};$/.test(command)) { activeMemory = lastMemory = Number(command.slice(2, 5));
                if (activeMemory >= 100) sessionStorage.setItem('test.cat.pms-channel',String(activeMemory));
                else sessionStorage.removeItem('test.cat.pms-channel');
                return; }
              if (/^SC[012];$/.test(command)) { scanMode=Number(command[2]);sessionStorage.setItem('test.cat.scan-mode',String(scanMode));return; }
              if (command === 'VM;') { activeMemory = activeMemory ? 0 : lastMemory;
                if (activeMemory >= 100) sessionStorage.setItem('test.cat.pms-channel',String(activeMemory));
                else sessionStorage.removeItem('test.cat.pms-channel');
                return; }
              if (command === 'VX0;') vox=0;
              else if (command === 'VX1;') vox=1;
              else if (command === 'TX1;') tx = 1;
              else if (command === 'TX0;') tx = 0;
              else if (/^MT[0-9]{3};$/.test(command)) {
                if (sessionStorage.getItem('test.cat.hold-memory-001') === '1' && command === 'MT001;') return;
              const requested=Number(command.slice(2,5));
                if(requested>=100&&requested<=117){const pair=Math.floor((requested-100)/2)+1;const lower=(requested-100)%2===0;const frequency=145000000+(pair-1)*1000000+(lower?0:1000000);send(`MT007${String(frequency).padStart(9,'0')}+000000B000000P-${pair}${lower?'L':'U'}        ;`);}
                else send(command.slice(2,5) === settings.emptySlot || requested > (settings.lastProgrammed ?? 99) ? '?;' : memoryWritten[command.slice(2,5)]??settings.memoryReply??(command === 'MT001;' ? 'MT007145500000+0000004010020VHF RPT     ;' : 'MT007145550000+0000004000000SIMPLEX     ;'));
              }
              else if (/^MT[0-9]{3}.{35};$/.test(command)) memoryWritten[command.slice(2,5)]='MT007'+command.slice(5);
              else if (command === 'TX;' && settings.automaticSwrNoTxTune && lateTuneEcho) { send('TX0;'); send('AC002;'); lateTuneEcho = false; }
              else if (query) send(`EX${query[1]}${ex[query[1]] ?? (query[1] === '083' && settings.repeater ? '07600' : '0')};`);
              else if (setter) { send(command); if (!settings.ignoreSetter) ex[setter[1]] = setter[2]; }
              else if (replies[command]) send(replies[command]);
              else throw new Error('Forbidden or unknown CAT command: ' + command);
            } });
          }
        };
    const wrongGrants = Array.from({ length: settings.wrongFirstPort ? 1 : settings.precedingWrongGrants ?? 0 }, () => ({
      getInfo: () => ({ usbVendorId: 0x10c4, usbProductId: 0xea70 }),
      readable: null,
      writable: null,
      open: async () => { opens++; throw new DOMException('Wrong CP2105 interface.', 'NetworkError'); },
      close: async () => {}
    }));
    if (settings.grantPort || sessionStorage.getItem('test.cat.granted')) {
      grantedPort = port;
      grantedPorts.push(...wrongGrants, port);
    }
    Object.defineProperty(navigator, 'serial', { value: {
      async getPorts() { return grantedPort ? grantedPorts : []; },
      async requestPort(options: { filters: unknown[] }) {
        Reflect.set(window, 'catFilters', options.filters);
        requests++;
        if (!navigator.userActivation.isActive) throw new Error('Missing user activation');
        if (settings.cancelChooser) throw new DOMException('Cancelled', 'NotFoundError');
        if (settings.wrongFirstPort && requests === 1) return wrongGrants[0];
        sessionStorage.setItem('test.cat.granted', '1');
        grantedPort = port;
        if (!grantedPorts.includes(port)) grantedPorts.push(port);
        return port;
      }
    }, configurable: true });
  }, settings);
}

test('header connects directly from Memory, detects CAT, and reuses the confirmed port', async ({page}) => {
  await installRadio(page);
  await page.goto('/memory');
  const connectButton = page.getByRole('button', {name: 'Połącz radio', exact: true});
  const disconnectButton = page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true});
  await connectButton.click();
  await expect(disconnectButton).toBeEnabled();
  await expect(page).toHaveURL(/\/memory$/);
  expect(await page.evaluate(() => window.__catRequests)).toBe(1);
  expect(await page.evaluate(() => window.__catOpens)).toBe(2);
  await disconnectButton.click();
  await expect(connectButton).toBeVisible();
  await connectButton.click();
  await expect(disconnectButton).toBeEnabled();
  await expect(page).toHaveURL(/\/memory$/);
  expect(await page.evaluate(() => window.__catRequests)).toBe(1);
  expect(await page.evaluate(() => window.__catOpens)).toBe(3);
  expect(await page.evaluate(() => window.__catWire.some(command => /^(TX[012]|VX[01]|KY)/.test(command)))).toBe(false);
});

test('CAT requires an explicit selection after reload', async ({page}) => {
  await installRadio(page);
  await page.goto('/memory');
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  await page.reload();
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  expect(await page.evaluate(() => [window.__catRequests, window.__catOpens])).toEqual([1,2]);
  expect(await page.evaluate(() => window.__catWire.some(x => /^TX[01];$/.test(x)))).toBe(false);
});

test('a sole unverified CAT grant still requires explicit selection', async ({page}) => {
  await installRadio(page, {grantPort: true});
  await page.goto('/memory');
  await expect(page.getByRole('button', {name:'Połącz radio',exact:true})).toBeVisible();
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  expect(await page.evaluate(() => [window.__catRequests, window.__catOpens])).toEqual([1,2]);
});

test('Diagnostics requests explicit selection of an unverified port', async ({page}) => {
  await installRadio(page, {grantPort: true});
  await page.goto('/system');
  await page.getByRole('button', {name:'Wybierz port CAT i połącz',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  expect(await page.evaluate(() => [window.__catRequests, window.__catOpens])).toEqual([1,2]);
});

test('multiple previously granted CP2105 ports are never probed', async ({page}) => {
  await installRadio(page, {grantPort: true, precedingWrongGrants: 2});
  await page.goto('/system');
  await page.getByRole('button', {name: 'Wybierz port CAT i połącz',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  expect(await page.evaluate(() => [window.__catRequests, window.__catOpens])).toEqual([1,2]);
});

test('a previously granted port is never opened before the chooser', async ({page}) => {
  await installRadio(page, {grantPort: true, failSilentOpen: true});
  await page.goto('/memory');
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  expect(await page.evaluate(() => window.__catRequests)).toBe(1);
});

test('Linux CAT proves Enhanced from metadata even when Standard has a grant', async ({page}) => {
  await installRadio(page, { linuxCat: 'enhanced', grantPort: true, precedingWrongGrants: 1 });
  await page.goto('/memory');
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  expect(await page.evaluate(() => [window.__catRequests, window.__catOpens])).toEqual([0,2]);
});

test('Linux CAT can explicitly open a manually identified port without extra probes', async ({page}) => {
  await installRadio(page, { linuxCat: 'unverified', grantPort: true, precedingWrongGrants: 1 });
  await page.goto('/memory');
  const dialog = page.waitForEvent('dialog');
  const click = page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  const confirmation = await dialog;
  expect(confirmation.message()).toContain('Przeglądarka nie podała roli');
  await confirmation.accept();
  await click;
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  expect(await page.evaluate(() => [window.__catRequests, window.__catOpens])).toEqual([1,1]);
});

test('Linux CAT leaves the selected port closed when the operator cancels', async ({page}) => {
  await installRadio(page, { linuxCat: 'unverified', grantPort: true });
  await page.goto('/memory');
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.cat-connect-alert')).toContainText('Port CAT pozostał zamknięty');
  expect(await page.evaluate(() => [window.__catRequests, window.__catOpens, window.__catWire])).toEqual([1,0,[]]);
});

test('Windows Chrome CAT opens the selected Enhanced port without another prompt', async ({page}) => {
  await installRadio(page, { windowsCat: true, grantPort: true, precedingWrongGrants: 1 });
  await page.goto('/memory');
  const dialogs: string[] = [];
  page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss(); });
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  expect(dialogs).toEqual([]);
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  expect(await page.evaluate(() => [window.__catRequests, window.__catOpens])).toEqual([1,1]);
});

test('Windows Firefox CAT guides COM selection and opens only the affirmed port', async ({page}) => {
  await installRadio(page, { windowsCat: true, firefoxCat: true, grantPort: true, precedingWrongGrants: 1 });
  await page.goto('/system');
  await expect(page.getByText('W Menedżerze urządzeń rozwiń', {exact:false})).toBeVisible();
  await expect(page.getByText('Firefox może poprosić', {exact:false})).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', {name:'Wybierz port CAT i połącz',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  expect(await page.evaluate(() => [window.__catRequests, window.__catOpens])).toEqual([1,1]);
});

test('Dashboard MEM steps through programmed channels and VFO edits frequency', async ({page}) => {
  await installRadio(page, {emptySlot:'002'});
  await connect(page);
  await page.getByRole('link',{name:'FT-991A WebDeck, strona główna',exact:true}).click();
  await page.locator('.vfo-heading').getByRole('button',{name:'MEM',exact:true}).click();
  await expect(page.locator('.vfo-heading')).toContainText('MEM 001');
  await expect(page.getByLabel('Krok strojenia')).toHaveCount(0);
  await expect(page.getByRole('group',{name:'Kanały pamięci'})).toBeVisible();
  await page.getByRole('searchbox',{name:'Szukaj kanałów pamięci'}).fill('003');
  await expect(page.getByRole('group',{name:'Kanały pamięci'}).getByRole('button',{name:/03 SIMPLEX/})).toBeVisible();
  await page.getByRole('button',{name:'Następny zapisany kanał',exact:true}).click();
  await expect(page.locator('.vfo-heading')).toContainText('MEM 003');
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole('button',{name:'VFO',exact:true}).click();
  await expect(page.getByLabel('Krok strojenia')).toBeEnabled();
  await page.getByRole('button',{name:/VFO A: .* Hz, edytuj/}).click();
  await page.getByRole('textbox',{name:'Częstotliwość VFO A w Hz'}).fill('014075000');
  await page.getByRole('textbox',{name:'Częstotliwość VFO A w Hz'}).press('Enter');
  await expect(page.getByRole('button',{name:/VFO A: 14075000 Hz/})).toBeVisible();
  expect(await page.evaluate(() => window.__catWire.filter(x => /^(?:VM|MC|FA[0-9]|TX[01])/.test(x))))
    .toEqual(['VM;', 'MC003;', 'VM;', 'FA014075000;']);
});

test('memory and PMS scans use confirmed CAT readback, fresh RX meter, and explicit STOP', async ({page}) => {
  await installRadio(page, {memoryReply:'MT007145550000+000000B000000SIMPLEX     ;', smeter:'100'});
  await connect(page);
  await page.getByRole('link',{name:'Pamięci',exact:true}).click();
  await page.getByRole('button',{name:'Odczytaj z radia',exact:true}).click();
  await expect(page.locator('.memory-status[role="status"]')).toContainText('99/99',{timeout:20000});
  const scan=page.getByRole('region',{name:'Skan pamięci RX'});
  await expect(scan.getByRole('button',{name:'Start skanu'})).toBeEnabled();
  await expect(scan.getByRole('button',{name:'Start PMS',exact:true})).toBeDisabled();
  await scan.getByRole('button',{name:'Odczytaj 18 granic PMS'}).click();
  await expect(scan.getByText('Odczytano 18/18 granic PMS.')).toBeVisible();
  await expect(scan.getByRole('button',{name:'Start PMS',exact:true})).toBeEnabled();
  const pms=await scan.locator('.pms-controls').getByText(/145000000/).textContent();
  expect(pms).toContain('146000000');
  await scan.getByRole('button',{name:'Start skanu'}).click();
  await expect(scan.getByRole('status')).toContainText('Skan CH001',{timeout:10000});
  await expect(scan.getByRole('status')).toContainText('Sygnał CH001 · S-metr 100');
  const scanWire = await page.evaluate(() => {
    const recall = window.__catWire.indexOf('MC001;');
    return recall < 0 ? [] : window.__catWire.slice(recall);
  });
  expect(scanWire[0]).toBe('MC001;');
  expect(scanWire).toContain('SM0;');
  expect(scanWire).not.toContain('MC002;');
  await scan.getByRole('button',{name:'STOP skan'}).click();
  await expect(scan.getByRole('status')).toContainText('Odbiorczy skan programowych pamięci');
  expect(await scan.locator('.pms-controls').textContent()).toContain('145000000 / 146000000 Hz');
  await scan.getByRole('button',{name:'Start PMS'}).click();
  await expect(scan.locator('.pms-note')).toContainText('Radio potwierdziło PMS P-1 UP');
  expect(await page.evaluate(()=>window.__catWire)).toContain('MC100;');
  expect(await page.evaluate(()=>window.__catWire)).toContain('SC1;');
  await page.reload();
  await connect(page);
  await page.getByRole('link',{name:'Pamięci',exact:true}).click();
  const recovered=page.getByRole('region',{name:'Skan pamięci RX'});
  await expect(recovered.getByRole('button',{name:'STOP PMS'})).toBeVisible();
  expect(await page.evaluate(()=>window.__catWire)).toContain('SC;');
  await recovered.getByRole('button',{name:'STOP PMS'}).click();
  await expect(recovered.locator('.pms-note')).toContainText('Radio potwierdziło SC0');
  expect(await page.evaluate(()=>window.__catWire.filter(command=>/^(TX[12]|VX1|KY|MX)/.test(command)))).toEqual([]);
});

for (const cbMemoryMode of [1,2] as const) test(`MODE changes AM to USB at 27.280 MHz from memory mode ${cbMemoryMode} without storing or transmitting`, async ({page}) => {
  await installRadio(page, {cbMemoryMode});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(page.getByText('27.280.000',{exact:true}).first()).toBeVisible();
  const usb=page.getByRole('button',{name:'USB',exact:true});
  await expect(usb).toBeEnabled();
  await usb.click();
  await expect(usb).toHaveAttribute('aria-pressed','true');
  await expect(page.getByText('MEM TUNE 047',{exact:true})).toBeVisible();
  await expect(page.getByText('27.280.000',{exact:true}).first()).toBeVisible();
  const wire=await page.evaluate(() => window.__catWire);
  expect(wire.filter(command=>/^MD0[^;]+;|^(?:E[UD]0|VM;|FA\d|MC\d|MW|TX[012];)/.test(command))).toEqual(
    cbMemoryMode === 1 ? ['MD02;', 'EU001;', 'EU069;'] : ['MD02;', 'EU001;', 'EU099;', 'EU040;']
  );
});

test('manual dashboard memory read checks live RX and scans all 99 slots including 50 rejected slots', async ({page}) => {
  await installRadio(page, { startInMemory: true, tx: true, lastProgrammed: 49 });
  await page.addInitScript(() => {
    localStorage.setItem('webdeck.device.memory.channels.v1', JSON.stringify(
      Array.from({length: 49}, (_, i) => ({ number: i + 1, raw: 'MT007145550000+0000004000000CACHED      ;' }))
    ));
  });
  await page.goto('/dashboard');
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  const read = page.getByRole('button', {name:'Odczytaj kanały',exact:true});
  await expect(read).toBeEnabled();
  await expect(page.locator('.memory-count')).toContainText('Z poprzedniego odczytu: 49');
  await read.click();
  await expect(page.getByRole('status').filter({hasText:'Odczyt pamięci wymaga RX'})).toBeVisible();
  expect(await page.evaluate(() => window.__catWire.filter(command => /^MT/.test(command)))).toEqual([]);
  await page.evaluate(() => window.__setMeterRx('042'));
  await read.click();
  await expect(page.locator('.memory-count')).toHaveText('Kanał 1 z 49', {timeout: 30000});
  expect(await page.evaluate(() => window.__catWire.filter(command => /^MT/.test(command)))).toEqual(
    Array.from({length: 99}, (_, i) => 'MT' + String(i + 1).padStart(3, '0') + ';')
  );
  expect(await page.evaluate(() => window.__catWire.filter(command => /^(?:VM;|MC[0-9]|TX[0-9]|VX[0-9])/.test(command)))).toEqual([]);
});

test('the last verified memory names remain visible immediately after reconnect', async ({page}) => {
  await installRadio(page, {grantPort: true, startInMemory: true});
  await page.goto('/dashboard');
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  await page.waitForFunction(() => window.__catWire.filter(command => /^MT\d{3};$/.test(command)).length === 99);
  await expect(page.getByRole('group', {name:'Kanały pamięci'})).toContainText('VHF RPT');
  await expect(page.locator('.vfo-main .dash-current-memory')).toContainText('VHF RPT');
  await page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true}).click();
  await page.evaluate(() => sessionStorage.setItem('test.cat.hold-memory-001', '1'));
  await page.reload();
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  await expect(page.getByRole('group', {name:'Kanały pamięci'})).toContainText('VHF RPT');
  await expect(page.locator('.vfo-main .dash-current-memory')).toContainText('VHF RPT');
});

test('cancelling the native chooser leaves the current view usable', async ({page}) => {
  await installRadio(page, {cancelChooser: true});
  await page.goto('/logbook');
  const connectButton = page.getByRole('button', {name: 'Połącz radio', exact: true});
  await connectButton.click();
  await expect(page.getByText(/Nie wybrano portu CAT/)).toBeVisible();
  await expect(page).toHaveURL(/\/logbook$/);
  await expect(connectButton).toBeEnabled();
  expect(await page.evaluate(() => window.__catWire)).toEqual([]);
});
async function connect(page: import('@playwright/test').Page) {
  await page.goto('/system');
  expect(await page.evaluate(() => window.__catRequests)).toBe(0);
  await page.getByRole('checkbox', { name: 'Automatycznie wykryj profil CAT' }).uncheck();
  await page.getByRole('button', { name: 'Wybierz port CAT i połącz' }).click();
  await expect(page.getByRole('button', { name: 'Rozłącz', exact: true })).toBeVisible();
  await expect(page.getByText('0670', { exact: true })).toBeVisible();
}
async function selectEx(page: import('@playwright/test').Page, name: string) {
  const id = name.split(' ')[0];
  const dialog = page.getByRole('dialog',{name:'Ustawienia'});
  if (!await dialog.isVisible()) await page.getByRole('link',{name:'Ustawienia',exact:true}).click();
  await dialog.getByRole('button',{name:'Menu radia',exact:true}).click();
  await dialog.getByRole('searchbox',{name:'Szukaj w menu radia'}).fill(id);
  await dialog.getByRole('button',{name:'Odczytaj '+id,exact:true}).click();
  await expect(dialog.locator('.exe-status')).toContainText('Odczytano');
}

test('Web Serial updates real-style readings, writes safe EX with readback without implicit TX', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await installRadio(page); await connect(page);
  await page.getByRole('link', { name: 'FT-991A WebDeck, strona główna', exact: true }).click();
  await expect(page.getByRole('button',{name:'VFO A: 14074000 Hz, edytuj',exact:true})).toBeVisible();
  await expect(page.locator('button.ptt')).not.toHaveAttribute('aria-pressed','true');
  await selectEx(page, 'EX006 DISPLAY COLOR');
  await page.getByLabel('Nowa wartość EX006', { exact: true }).selectOption('2');
  await page.getByRole('button', { name: 'Zapisz (1)', exact:true }).click();
  await expect(page.locator('.exe-status')).toContainText('Potwierdzono');
  const wire = await page.evaluate(() => window.__catWire);
  expect(wire).toContain('EX0062;'); expect(wire.filter(command => /^(TX[012]|VX[01]|KY|MX|AC|PB|LM)/.test(command))).toEqual([]);
  await page.getByRole('dialog',{name:'Ustawienia'}).getByRole('button',{name:'Zamknij',exact:true}).click();
  await page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true}).click();
  await expect(page.getByRole('button', { name: 'Połącz radio', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a DIMMER TFT choice sends its two-digit CAT value and leaves TX settings protected', async ({ page }) => {
  await installRadio(page); await connect(page); await selectEx(page, 'EX008 DIMMER TFT');
  await page.getByLabel('Nowa wartość EX008', { exact: true }).selectOption('09');
  await page.getByRole('button', { name: 'Zapisz (1)', exact:true }).click();
  await expect(page.locator('.exe-status')).toContainText('Potwierdzono');
  const wire = await page.evaluate(() => window.__catWire);
  expect(wire).toContain('EX00809;');
  await selectEx(page, 'EX036 TX TOT');
  await expect(page.getByLabel('Nowa wartość EX036',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Zapisz',exact:true})).toBeDisabled();
});

test('an ignored setter is shown as a mismatch instead of confirmed', async ({ page }) => {
  await installRadio(page, { ignoreSetter: true }); await connect(page); await selectEx(page, 'EX006 DISPLAY COLOR');
  await page.getByLabel('Nowa wartość EX006', { exact: true }).selectOption('2');
  await page.getByRole('button', { name: 'Zapisz (1)', exact:true }).click();
  await expect(page.locator('.exe-status')).toContainText('Niezgodny odczyt');
});

test('operator can prepare SWR points but cannot key an uncommissioned station', async ({page}) => {
  await installRadio(page);
  await connect(page);
  await page.locator('.console-menu summary').click();
  await page.locator('.console-menu').getByRole('link',{name:'Pomiar SWR'}).click();
  await page.getByLabel('Częstotliwości w Hz').fill('145550000 145562500');
  const panel = page.getByRole('region',{name:'Pomiar SWR'});
  await expect(panel.getByRole('status')).toContainText('H04');
  await expect(panel.getByRole('button',{name:'Rozpocznij pomiar SWR'})).toBeDisabled();
  await expect(panel.getByRole('button',{name:'STOP SWR'})).toBeDisabled();
  expect(await page.evaluate(()=>window.__catWire.filter(command=>/^(?:TX[012];|FA[0-9]|VX[01];)/.test(command)))).toEqual([]);
});

test('native VOX prevents EX writes even though the application never enables TX', async ({ page }) => {
  await installRadio(page, { vox: true }); await connect(page); await selectEx(page, 'EX006 DISPLAY COLOR');
  await page.getByLabel('Nowa wartość EX006', { exact: true }).selectOption('2');
  await expect(page.getByRole('button', { name: 'Zapisz (1)', exact:true })).toBeDisabled();
});

for (const source of ['mic','usb']) test('TX audio controls follow the radio mode for '+source,async({page})=>{
  await page.addInitScript(source=>localStorage.setItem('webdeck.device.tx.source',source),source);
  await installRadio(page,{followVfoMode:true});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  for (const [mode,voice,file] of [
    ['USB',true,true],['AM-N',true,true],['FM',true,true],['CW-U',false,false],
    ['DATA-U',false,true],['DATA-FM',false,true],['RTTY-L',false,false],['C4FM',true,false]
  ] as const) {
    const key=page.getByRole('button',{name:mode,exact:true});
    await key.click();
    await expect(key).toHaveAttribute('aria-pressed','true');
    await expect(page.getByRole('slider',{name:'MIC GAIN',exact:true})).toHaveCount(Number(voice && source==='mic'));
    await expect(page.locator('details.tx-file')).toHaveCount(Number(file));
    await expect(page.getByRole('button',{name:'VOX',exact:true})).toHaveCount(0);
  }
  expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
});

for (const [splitMode, voice] of [['3',false],['4',true]] as const) test('split TX uses mode '+splitMode+' of B while RX stays USB',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('webdeck.device.tx.source','mic'));
  await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.__catWire.includes('OI;'))).toBe(true);
  await expect(page.locator('details.tx-file')).toHaveCount(Number(voice));
  await expect(page.getByRole('slider',{name:'MIC GAIN',exact:true})).toHaveCount(Number(voice));
});

for (const [modeB,proc,monitor] of [
  ['1',true,true], ['5',false,true], ['3',false,true], ['4',false,false], ['C',false,false], ['?',false,false]
] as const) test('split PROC and monitor follow B: '+modeB, async ({page})=>{
  await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:modeB});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.__catWire.includes('OI;'))).toBe(true);
  for (const rx of ['USB','FM']) {
    const key=page.getByRole('button',{name:rx,exact:true});
    await key.click();
    await expect(key).toHaveAttribute('aria-pressed','true');
    await expect(page.getByRole('slider',{name:'PROC LEVEL',exact:true})).toHaveCount(Number(proc));
    await expect(page.getByRole('slider',{name:'MONITOR',exact:true})).toHaveCount(Number(monitor));
    await expect(page.getByRole('button',{name:/^TX MONITOR:/})).toHaveCount(Number(monitor));
  }
  expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
});

test('split CW TX on B uses its speed and validates B again before keying',async({page})=>{
  await installRadio(page,{followVfoMode:true,cwKeyer:true,txVfo:'FT1;',splitMode:'3'});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(page.getByRole('region',{name:'Dekoder CW'})).toHaveCount(0);
  const speed=page.getByRole('slider',{name:'SPEED',exact:true});
  await expect(speed).toBeEnabled();
  await speed.focus(); await speed.press('ArrowRight');
  await expect.poll(()=>page.evaluate(()=>window.__catWire.includes('KS021;'))).toBe(true);
  await page.getByRole('button',{name:'Klucz CW',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Klucz CW'});
  await expect(dialog.getByRole('button',{name:'Rozpocznij odbiór CW'})).toHaveCount(0);
  await dialog.getByLabel('Wiadomość CW').fill('E');
  await dialog.getByRole('button',{name:'Nadaj CW'}).click();
  await expect.poll(()=>page.evaluate(()=>window.__catWire.includes('KYA;'))).toBe(true);
  await expect(dialog.getByText('Radio potwierdziło RX po wywołaniu.')).toBeVisible({timeout:10000});
  expect(await page.evaluate(()=>window.__catWire.filter(c=>/^KS[0-9]+;/.test(c)))).toEqual(['KS021;']);
  await page.evaluate(()=>sessionStorage.setItem('test.cw.split-mode','2'));
  await dialog.getByRole('button',{name:'Nadaj CW'}).click();
  await expect.poll(async()=>await dialog.getByText(/Ustaw CW na VFO nadawczym/).isVisible() ||
    !await dialog.getByRole('button',{name:'Nadaj CW'}).count()).toBe(true);
  expect(await page.evaluate(()=>window.__catWire.filter(c=>c==='KYA;'))).toHaveLength(1);
});

test('split CW RX on A shows decoder without speed or keyer for USB TX on B',async({page})=>{
  await installRadio(page,{followVfoMode:true,cwKeyer:true,txVfo:'FT1;',splitMode:'2'});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'CW-L',exact:true}).click();
  await expect(page.getByRole('region',{name:'Dekoder CW'})).toBeVisible();
  await expect(page.getByRole('slider',{name:'SPEED',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Nadaj CW'})).toHaveCount(0);
  await page.getByRole('button',{name:'Filtry radia'}).click();
  await expect(page.getByLabel('Przesunięcie środka APF',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:/^(KEYER|BK-IN)/})).toHaveCount(0);
  expect(await page.evaluate(()=>window.__catWire.includes('KYA;'))).toBe(false);
});

test('native VOX panel blocks Arm without H04 and can STOP a pre-existing VX1',async({page})=>{
  await installRadio(page,{vox:true});
  await connect(page);
  await page.getByRole('link',{name:'FT-991A WebDeck, strona główna',exact:true}).click();
  await page.getByRole('button',{name:'VOX',exact:true}).click();
  const panel=page.getByRole('region',{name:'Natywny VOX radia'});
  await expect(panel.getByRole('button',{name:'Arm VOX'})).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'STOP VOX'})).toBeEnabled();
  await expect(panel.getByRole('status')).toContainText('niepotwierdzony');
  await panel.getByRole('button',{name:'STOP VOX'}).click();
  await expect(panel.getByRole('status')).toContainText('VX OFF potwierdzony');
  const wire=await page.evaluate(()=>window.__catWire);
  expect(wire).toContain('VX0;');
  const stop=wire.lastIndexOf('VX0;');
  expect(wire.slice(stop+1,stop+4)).toEqual(['ID;','VX;','TX;']);
  expect(wire).not.toContain('VX1;');
});

async function setPttSource(page: import('@playwright/test').Page, source: 'mic' | 'usb') {
  await page.bringToFront();
  await page.getByRole('link', { name: 'Ustawienia', exact: true }).click();
  await openSettingsSection(page, 'Audio');
  await page.getByLabel('Źródło mikrofonu PTT', { exact: true }).selectOption(source);
  await page.getByRole('button', { name: 'Zamknij', exact: true }).click();
  await page.getByRole('link', { name: 'FT-991A WebDeck, strona główna', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Praca z radiem', exact: true })).toBeVisible();
}

async function openSettingsSection(page: import('@playwright/test').Page, section: string) {
  const nav = page.locator('.settings .nav');
  const select = nav.getByLabel('Sekcja ustawień');
  const tab = nav.getByRole('button', { name: section, exact: true });
  await expect.poll(async () => await select.isVisible() || await tab.isVisible()).toBe(true);
  if (await select.isVisible()) await select.selectOption(section);
  else await tab.click();
}

async function enableManualPtt(page: import('@playwright/test').Page) {
  await page.bringToFront();
  await page.getByRole('link', { name: 'FT-991A WebDeck, strona główna', exact: true }).click();
  await setPttSource(page, 'mic');
  const ptt = page.locator('button.ptt');
  await expect(page.getByText('Zezwalam na ręczne PTT')).toHaveCount(0);
  await expect(ptt).toBeEnabled();
  return ptt;
}

test('computer microphone USB is default and PTT prepares it only on operator action', async ({page}) => {
  await installRadio(page); await connect(page);
  await page.getByRole('link', {name:'FT-991A WebDeck, strona główna', exact:true}).click();
  await page.getByRole('link', { name: 'Ustawienia', exact: true }).click();
  await openSettingsSection(page, 'Audio');
  await expect(page.getByLabel('Źródło mikrofonu PTT', {exact:true})).toHaveValue('usb');
  await page.getByRole('button', { name: 'Zamknij', exact: true }).click();
  await page.getByRole('link', { name: 'FT-991A WebDeck, strona główna', exact: true }).click();
  await expect(page.getByText('Warunki i sprawdzenie PTT')).toHaveCount(0);
  await expect(page.getByText('Sprawdź połączenie i blokady')).toHaveCount(0);
  await expect(page.locator('button.ptt')).toBeEnabled();
  expect(await page.evaluate(() => window.__catWire)).not.toContain('TX1;');
  await expect(page.getByText('Zezwalam na ręczne PTT')).toHaveCount(0);
  await page.locator('button.ptt').click();
  await expect(page.getByRole('status').filter({hasText:'Real media blocked'})).toBeVisible();
  expect(await page.evaluate(() => window.__catWire)).not.toContain('TX1;');
});

test('manual PTT is available after connection and release confirms RX with no automatic restart', async ({ page }) => {
  await installRadio(page); await connect(page);
  const ptt = await enableManualPtt(page);
  await ptt.focus(); await page.keyboard.down('Space');
  await page.waitForTimeout(260);
  await expect.poll(() => page.evaluate(() => window.__catWire.filter(x => x === 'TX1;').length)).toBe(1);
  await page.keyboard.up('Space');
  await expect.poll(() => page.evaluate(() => window.__catWire.filter(x => x === 'TX0;').length)).toBe(1);
  await expect(ptt).toBeEnabled();
  await page.locator('.console-footer').getByRole('button', { name: 'Rozłącz', exact: true }).click();
  await page.getByRole('link', { name: 'FT-991A WebDeck, strona główna', exact: true }).click();
  await expect(page.getByText('Zezwalam na ręczne PTT')).toHaveCount(0);
  expect(await page.evaluate(() => window.__catWire.filter(x => x === 'TX1;').length)).toBe(1);
});

test('a short PTT click latches manual TX and a second click releases it', async ({ page }) => {
  await installRadio(page); await connect(page);
  const ptt = await enableManualPtt(page);
  await ptt.click();
  await expect.poll(() => page.evaluate(() => window.__catWire.filter(x => x === 'TX1;').length)).toBe(1);
  await expect(ptt).toHaveAttribute('aria-label', 'PTT włączone, kliknij aby zakończyć');
  await ptt.click();
  await expect.poll(() => page.evaluate(() => window.__catWire.filter(x => x === 'TX0;').length)).toBe(1);
  expect(await page.evaluate(() => window.__catWire.filter(x => x === 'TX1;').length)).toBe(1);
});

test('a short global Space press latches manual TX and a second press releases it', async ({ page }) => {
  await installRadio(page); await connect(page);
  await page.getByRole('link', { name: 'FT-991A WebDeck, strona główna', exact: true }).click();
  await setPttSource(page, 'mic');
  await expect(page.locator('button.ptt')).toBeEnabled();
  await page.bringToFront();
  await page.locator('#main-content').focus();
  await expect(page.locator('#main-content')).toBeFocused();
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__catWire.filter(x => x === 'TX1;').length)).toBe(1);
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__catWire.filter(x => x === 'TX0;').length)).toBe(1);
});

test('Space activates a focused spectrum control without keying PTT or scrolling', async ({page}) => {
  await installRadio(page); await connect(page);
  await page.getByRole('link', {name:'FT-991A WebDeck, strona główna', exact:true}).click();
  await setPttSource(page, 'mic');
  await expect(page.locator('button.ptt')).toBeEnabled();
  const spectrum = page.getByRole('button', {name:'Linia', exact:true});
  await page.bringToFront();
  await spectrum.focus();
  await expect(spectrum).toBeFocused();
  const before = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('Space');
  await expect(spectrum).toHaveClass(/chosen/);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  expect(await page.evaluate(() => window.__catWire.filter(command => /^TX[01];$/.test(command)))).toEqual([]);
});

test('operator PTT keys on a shifted FM-N repeater memory using the receive VFO frequency', async ({page}) => {
  await installRadio(page, {fmMemory: true, repeater: true});
  await connect(page);
  const ptt = await enableManualPtt(page);
  await expect(page.getByText('niedostępne przez CAT')).toHaveCount(0);
  await expect(page.getByText('NOISE', {exact:true})).toHaveCount(0);
  await expect(page.getByText('TEMP', {exact:true})).toHaveCount(0);
  await expect(ptt).toBeEnabled();
  await ptt.focus();
  await page.keyboard.down('Space');
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('TX1;'))).toBe(true);
  await expect(ptt).toContainText('NADAWANIE CAT');
  await page.keyboard.up('Space');
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('TX0;'))).toBe(true);
});

test('operator PTT on a recalled FM-N memory keys and releases the synthetic radio', async ({page}) => {
  await installRadio(page, {fmMemory: true});
  await connect(page);
  const ptt = await enableManualPtt(page);
  await expect(page.locator('.vfo-heading')).toContainText('MEM');
  await expect(page.locator('.vfo-heading')).toContainText('FM-N');
  await ptt.focus();
  await page.keyboard.down('Space');
  await page.waitForTimeout(260);
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('TX1;'))).toBe(true);
  await expect(ptt).toContainText('NADAWANIE CAT');
  await page.keyboard.up('Space');
  await expect(ptt).toBeEnabled();
  const wire = await page.evaluate(() => window.__catWire);
  expect(wire.filter(command => /^TX[01];$/.test(command))).toEqual(['TX1;', 'TX0;']);
  expect(wire.some(command => /^EX\d{3};$/.test(command))).toBe(false);
  expect(wire.some(command => /^(FA[0-9]|MT|MC|VM;)/.test(command))).toBe(false);
});

test('manual PTT keys on a C4FM memory channel using the radio settings', async ({page}) => {
  await installRadio(page, {c4fmMemory:true}); await connect(page);
  const ptt = await enableManualPtt(page);
  await expect(page.locator('.vfo-heading')).toContainText('MEM');
  await expect(page.locator('.vfo-heading')).toContainText('C4FM');
  await ptt.focus(); await page.keyboard.down('Space');
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('TX1;'))).toBe(true);
  await expect(ptt).toContainText('NADAWANIE CAT');
  await page.keyboard.up('Space');
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('TX0;'))).toBe(true);
});

test('Escape ends the held manual PTT intent and key repeat cannot rekey', async ({ page }) => {
  await installRadio(page); await connect(page); const ptt = await enableManualPtt(page);
  await ptt.focus(); await page.keyboard.down('Space');
  await page.waitForTimeout(260);
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('TX1;'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('TX0;'))).toBe(true);
  await page.keyboard.down('Space'); await page.keyboard.up('Space');
  expect(await page.evaluate(() => window.__catWire.filter(x => x === 'TX1;').length)).toBe(1);
});

test('pagehide stops the synthetic manual PTT and pageshow does not replay it', async ({ page }) => {
  await installRadio(page); await connect(page);
  await setPttSource(page, 'mic');
  const ptt = page.locator('button.ptt'); await expect(ptt).toBeEnabled();
  await page.bringToFront(); await ptt.focus(); await expect(ptt).toBeFocused(); await page.keyboard.down('Space');
  await expect.poll(() => page.evaluate(() => window.__catWire.filter(x => x === 'TX1;').length)).toBe(1);

  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect.poll(() => page.evaluate(() => window.__catWire.filter(x => x === 'TX0;').length)).toBe(1);
  await expect(ptt).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__catWire.filter(x => x === 'TX1;').length)).toBe(1);
  expect(await page.evaluate(() => window.__catWire.filter(x => x === 'TX0;').length)).toBe(1);
  await page.keyboard.up('Space');
});

test('manual PTT follows radio settings without requiring the application TX TOT or mode profiles', async ({ page }) => {
  await installRadio(page, { tot: '00' }); await connect(page); const ptt = await enableManualPtt(page);
  await page.bringToFront(); await ptt.focus(); await expect(ptt).toBeFocused(); await page.keyboard.down('Space');
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('TX1;'))).toBe(true);
  await page.keyboard.up('Space');
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('TX0;'))).toBe(true);
  const wire = await page.evaluate(() => window.__catWire);
  expect(wire.filter(x => /^TX[01];$/.test(x))).toEqual(['TX1;', 'TX0;']);
  expect(wire.some(x => /^EX\d{3};$/.test(x))).toBe(false);
});

test('autodetection probes only ID before opening the confirmed profile and never sends TX', async ({ page }) => {
  await installRadio(page); await page.goto('/system');
  await expect(page.getByRole('checkbox', { name: 'Automatycznie wykryj profil CAT' })).toBeChecked();
  await page.getByRole('button', { name: 'Wybierz port CAT i połącz' }).click();
  await expect(page.getByText('0670', { exact: true })).toBeVisible();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeVisible();
  const wire = await page.evaluate(() => window.__catWire);
  expect(wire.slice(0, 2)).toEqual(['ID;', 'ID;']);
  const times = await page.evaluate(() => window.__catTimes);
  expect(times.length).toBeGreaterThan(3);
  for (let index = 2; index < times.length; index++) expect(times[index] - times[index - 1]).toBeGreaterThanOrEqual(24);
  expect(wire).not.toContain('TX1;');
  expect(await page.evaluate(() => window.__catRequests)).toBe(1);
});

test('foreign TX is not stopped by navigation; only explicit emergency STOP sends TX0', async ({ page }) => {
  await installRadio(page, { tx: true }); await connect(page);
  await page.getByRole('link', { name: 'FT-991A WebDeck, strona główna', exact: true }).click();
  await expect(page.locator('button.ptt')).toBeDisabled();
  expect(await page.evaluate(() => window.__catWire.includes('TX0;'))).toBe(false);
  await page.getByRole('button', { name: 'STOP TX', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('TX0;'))).toBe(true);
  expect(await page.evaluate(() => window.__catWire.includes('TX1;'))).toBe(false);
});

test('wrong first CAT port shows a prominent retry and a fresh chooser', async ({page}) => {
  await installRadio(page, {wrongFirstPort:true});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  const alert = page.locator('.cat-connect-alert');
  await expect(alert).toContainText('NetworkError');
  expect(await page.evaluate(() => window.__catWire)).toEqual([]);
  expect(await page.evaluate(() => window.__catRequests)).toBe(1);
  await alert.getByRole('button',{name:'Wybierz port Enhanced CAT'}).click();
  await expect(page.locator('.console-footer')).toContainText('CAT · RX');
  await expect(alert).toHaveCount(0);
  expect(await page.evaluate(() => window.__catRequests)).toBe(2);
});

test('port opening errors expose the browser error type without claiming CAT replies', async ({ page }) => {
  await installRadio(page, { openError: true }); await page.goto('/system');
  await page.getByRole('checkbox', { name: 'Automatycznie wykryj profil CAT' }).uncheck();
  await page.getByRole('button', { name: 'Wybierz port CAT i połącz' }).click();
  await expect(page.getByRole('status').filter({hasText:'NetworkError'})).toBeVisible();
  expect(await page.evaluate(() => window.__catWire)).toEqual([]);
});


test('original Settings and Memory views use live browser CAT without the custom atlas layout', async ({ page }) => {
  test.setTimeout(75000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await installRadio(page, {emptySlot: '050'});
  await page.setViewportSize({width:1440,height:900});
  await connect(page);
  await page.getByRole('link', {name:'Ustawienia',exact:true}).click();
  await expect(page.getByRole('button', {name:'Menu radia',exact:true})).toBeVisible();
  await expect(page.getByRole('button', {name:'Korektor TX',exact:true})).toBeVisible();
  await page.getByRole('button', {name:'Menu radia',exact:true}).click();
  for (const name of ['Nazwa','Zakres','Odczyt','Nowa','Stan']) await expect(page.getByRole('columnheader',{name,exact:true})).toBeVisible();
  await expect(page.getByText('EKRAN RADIA', {exact:true})).toHaveCount(0);
  await expect(page.locator('.development-banner')).toHaveCount(0);
  await expect(page.getByRole('dialog',{name:'Ustawienia'}).locator('footer.console-footer')).toHaveCount(0);
  await page.getByRole('searchbox', {name:'Szukaj w menu radia'}).fill('EX006');
  const row=page.getByRole('row').filter({has:page.getByRole('button',{name:'EX006 DISPLAY COLOR',exact:true})});
  await page.getByRole('button',{name:'Odczytaj EX006',exact:true}).click();
  await expect(row).toContainText('BLUE');
  await page.getByRole('button',{name:'EX006 DISPLAY COLOR',exact:true}).click();
  await page.getByLabel('Nowa wartość EX006',{exact:true}).selectOption('2');
  await page.getByRole('button',{name:'Zapisz (1)',exact:true}).click();
  await expect(row).toContainText('GREEN');
  await expect(row).toContainText('Potwierdzono');
  await page.getByRole('button', {name:'Zamknij',exact:true}).click();
  await page.getByRole('link',{name:'Pamięci',exact:true}).click();
  await expect(page.getByRole('button',{name:'Odczytaj z radia',exact:true})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Zapisz w radiu',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Odczytaj z radia',exact:true}).click();
  await expect(page.locator('.memory-status[role="status"]')).toContainText('99/99',{timeout:20000});
  await expect(page.locator('.mem-table tbody tr')).toHaveCount(99);
  const empty = page.getByRole('row').filter({has: page.getByRole('rowheader', {name:'50',exact:true})});
  await expect(empty).toHaveText('50');
  const repeater = page.getByRole('row').filter({ has: page.getByRole('rowheader', {name:'01',exact:true}) });
  await expect(repeater.getByRole('cell').nth(3)).toHaveText('144.900.000');
  await expect(repeater.getByRole('cell', {name:'- 0.600 MHz',exact:true})).toBeVisible();
  await expect(repeater.getByRole('cell', {name:'88.5',exact:true})).toHaveCount(2);
  await page.getByRole('searchbox',{name:'Szukaj kanałów'}).fill('99');
  await expect(page.getByRole('rowheader',{name:'99',exact:true})).toBeVisible();
  const wire=await page.evaluate(()=>window.__catWire);
  expect(wire.filter(x=>/^MT[0-9]{3};$/.test(x))).toHaveLength(99);
  expect(wire.some(x=>/^(?:MR|MC|VM|TX[012]|VX[01]|FA[0-9]|FB[0-9])/.test(x))).toBe(false);
  expect(await page.evaluate(()=>window.__catRequests)).toBe(1);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
  await page.locator('.console-menu summary').click();
  await page.locator('.console-menu a[href="/settings"]').click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
  expect(errors).toEqual([]);
  await page.getByRole('button', {name:'Zamknij',exact:true}).click();
  await expect(page.getByRole('searchbox',{name:'Szukaj kanałów'})).toBeVisible();
  await page.getByRole('searchbox',{name:'Szukaj kanałów'}).fill('');
  await page.getByRole('button',{name:'Wybierz kanał 002',exact:true}).click();
  await page.getByRole('button',{name:'Przywołaj kanał',exact:true}).click();
  await expect(page.getByText('Radio potwierdziło kanał 002.',{exact:true})).toBeVisible();
  await page.getByRole('link',{name:'FT-991A WebDeck, strona główna',exact:true}).click();
  await expect(page.locator('.vfo-heading')).toContainText('MEM 002');
  await page.getByRole('button',{name:'VFO',exact:true}).click();
  await expect(page.locator('.vfo-heading')).not.toContainText('MEM 002');
  expect(await page.evaluate(()=>window.__catWire.filter(command=>/^(?:MC|VM|TX[01];)/.test(command)))).toEqual(['MC002;', 'VM;']);

});


async function openExMenu(page: import('@playwright/test').Page) {
  await page.goto('/settings');
  await page.getByRole('checkbox', { name: 'Automatycznie wykryj profil CAT' }).uncheck();
  await page.getByRole('button', { name: 'Wybierz port CAT i połącz' }).click();
  await expect(page.getByText('0670', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Menu radia', exact: true }).click();
}

test('EX menu stops a batch on mismatch and keeps the remaining draft unsent', async ({ page }) => {
  await installRadio(page, { ignoreSetter: true });
  await openExMenu(page);
  const filter = page.getByRole('searchbox', { name: 'Szukaj w menu radia' });
  for (const [id, value] of [['EX006', '2'], ['EX008', '09']]) {
    await filter.fill(id);
    await page.getByRole('button', { name: 'Odczytaj ' + id, exact: true }).click();
    await page.getByRole('combobox', { name: 'Nowa wartość ' + id, exact: true }).selectOption(value);
  }
  await page.getByRole('button', { name: 'Zapisz (2)', exact: true }).click();
  await filter.fill('EX006');
  await expect(page.locator('#ex-status-6')).toContainText('Niezgodny odczyt');
  const wire = await page.evaluate(() => window.__catWire);
  expect(wire).toContain('EX0062;');
  expect(wire).not.toContain('EX00809;');
});

test('original operator tab layouts render without opening devices or overflowing the page', async ({ page }) => {
  const errors:string[]=[];
  const externalRequests:string[]=[];
  await page.route('https://services.swpc.noaa.gov/**', route=>route.fulfill({contentType:'application/json',body:'[]'}));
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{const url=new URL(request.url());if(url.protocol.startsWith('http')&&!['localhost','127.0.0.1'].includes(url.hostname))externalRequests.push(url.hostname);});
  await installRadio(page);
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/dashboard');
  await page.setViewportSize({width:390,height:844});
  for(const [path,selector] of [['logbook','.logger'],['cw','.view-digital'],['system','.sysview']]) {
    await page.locator('.console-menu summary').click();
    await page.locator('.console-menu a[href="/'+path+'"]').click();
    await expect(page.locator(selector).filter({visible:true}).first()).toBeVisible();
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:844});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),path).toBe(false);
    }
  }
  expect(await page.evaluate(()=>window.__catRequests)).toBe(0);
  expect(externalRequests.filter(host=>host!=='services.swpc.noaa.gov')).toEqual([]);
  expect(errors).toEqual([]);
});


test('EX menu renders every row, describes each setting and fits the dialog', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await installRadio(page);
  await openExMenu(page);
  const dialog = page.getByRole('dialog', { name: 'Ustawienia' });
  const rows = dialog.locator('.exe-table tbody tr');
  await expect(rows).toHaveCount(153);
  const descriptors = await rows.evaluateAll(elements => elements.map(row => {
    const name = row.querySelector('button[aria-describedby]');
    const help = document.getElementById(name?.getAttribute('aria-describedby') ?? '');
    return {
      id: name?.getAttribute('aria-label')?.slice(0, 5),
      help: help?.getAttribute('role') === 'tooltip' && !!help.querySelector('p')?.textContent?.trim(),
      hasAction: !!row.querySelector('select, .readonly')
    };
  }));
  expect(descriptors).toEqual(Array.from({ length: 153 }, (_, i) => ({
    id: 'EX' + String(i + 1).padStart(3, '0'), help: true, hasAction: true
  })));
  await expect(rows.locator('input')).toHaveCount(0);
  await page.getByRole('button', { name: 'Odczytaj wszystkie pozycje EX' }).click();
  await expect(dialog.locator('.batch-progress')).toContainText(/153\s*\/\s*153/, { timeout: 25000 });
  const exReads = await page.evaluate(() => window.__catWire.filter(command => /^EX\d{3};$/.test(command)));
  for (const { id } of descriptors) expect(exReads).toContain(id + ';');
  const color = rows.filter({ has: page.getByRole('button', { name: 'EX006 DISPLAY COLOR' }) });
  await expect(color.locator('.current.factory-same')).toContainText('BLUE');
  await expect(dialog.getByText(/zgodn[ae] z default|różni się od default/i)).toHaveCount(0);
  const dimmer = page.getByLabel('Nowa wartość EX008', { exact: true });
  await expect(dimmer).toBeEnabled();
  await dimmer.selectOption('09');
  await expect(dimmer).toHaveClass(/factory-different/);
  const previewModel = dialog.locator('.preview-row');
  await expect(previewModel).toBeVisible();
  await previewModel.getByRole('button', { name: 'Zamknij podgląd panelu', exact: true }).click();
  await page.getByRole('button', { name: 'Zapisz (1)' }).click();
  await expect(dialog.locator('#ex-status-8')).toContainText('Potwierdzono');
  await expect(dimmer.locator('xpath=ancestor::tr').locator('.current.factory-different')).toBeVisible();
  await dialog.getByRole('button', { name: 'Pokaż opcje EX108 (tylko odczyt)' }).click();
  const preview = dialog.getByRole('dialog', { name: 'SSB PTT SELECT' });
  await expect(preview.getByRole('listitem')).toHaveText(['DAKY', 'RTS', 'DTR']);
  await preview.getByRole('button', { name: 'Zamknij listę' }).click();
  await expect(preview).toBeHidden();
  const first = dialog.getByRole('button', { name: 'EX001 AGC FAST DELAY' });
  await first.hover();
  await expect(dialog.getByRole('tooltip')).toContainText('AGC FAST DELAY');
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('tooltip')).toHaveCount(0);
  await expect(dialog).toBeVisible();

  for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    const overflow = await dialog.evaluate(element =>
      [element, ...element.querySelectorAll('*')].filter(el => el.clientWidth > 0 &&
        /^(auto|scroll)$/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1
      ).map(el => el.tagName + '.' + el.className));
    expect(overflow, 'horizontal scroll containers at ' + width).toEqual([]);
    const overlaps = await dialog.locator('.ds-card-header').evaluate(header => {
      const count = header.querySelector('.ds-card-meta')!.getBoundingClientRect();
      const actions = header.querySelector('.ds-card-actions')!.getBoundingClientRect();
      return count.left < actions.right && count.right > actions.left &&
        count.top < actions.bottom && count.bottom > actions.top;
    });
    expect(overlaps, 'counter overlaps actions at ' + width).toBe(false);
    const outside = await rows.evaluateAll(elements => elements.flatMap(row =>
      [...row.querySelectorAll('button,select')].filter(el => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && (box.left < 0 || box.right > innerWidth + 1);
      }).map(el => el.getAttribute('aria-label'))));
    expect(outside, 'offscreen row controls at ' + width).toEqual([]);
    await expect(dialog.getByRole('button', { name: 'Zamknij', exact: true })).toBeInViewport();
    if (width === 1440 || width === 390) {
      await first.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('menu-' + width + '.png') });
    }
  }
  await page.getByRole('combobox', { name: 'Kategoria menu EX' }).selectOption('CW');
  await expect(rows.first()).not.toContainText('AGC FAST DELAY');
  expect(await page.evaluate(() => window.__catWire.filter(command => /^EX\d{3}.+;$/.test(command)))).toEqual(['EX00809;']);
  expect(pageErrors).toEqual([]);
});

test('dashboard controls confirm actual values', async ({ page }) => {
  await installRadio(page);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Połącz radio', exact: true }).click();
  const gain = page.getByRole('slider',{name:'AF GAIN',exact:true});
  await expect(gain).toBeEnabled();
  await expect(gain).toHaveValue('12');
  await gain.press('ArrowRight');
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('AG0033;'))).toBe(true);
  await expect(gain).toHaveValue('13');
  await page.getByRole('button',{name:'LSB',exact:true}).click();
  await expect(page.getByRole('button',{name:'LSB',exact:true})).toHaveAttribute('aria-pressed','true');
  const wire=await page.evaluate(()=>window.__catWire);
  expect(wire).toContain('AG0033;');expect(wire).toContain('MD01;');
  expect(wire.some(c=>/^(TX[012]|VX[01]|AC|KY)/.test(c))).toBe(false);
});

test('selected synthetic USB RX drives monitor and spectrum and mutes without stopping shared capture',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await installRadio(page);
  await page.addInitScript(()=>{
    const counts={captures:0,stops:0,sinks:[] as string[]}; let granted=false;Object.defineProperty(window,'__audioProof',{value:counts});
    class Track extends EventTarget {kind='audio';readyState='live';muted=false;getSettings(){return{deviceId:'usb-rx'};}stop(){this.readyState='ended';counts.stops++;}}
    class Devices extends EventTarget {async enumerateDevices(){if(!granted)return[];return[{kind:'audioinput',deviceId:'usb-rx',groupId:'radio',label:'USB Audio CODEC test'},{kind:'audiooutput',deviceId:'headphones',groupId:'headphones',label:'Test headphones'}];}async getUserMedia(options:MediaStreamConstraints){if(options.audio===true)granted=true;if((options.audio as MediaTrackConstraints).deviceId && JSON.stringify((options.audio as MediaTrackConstraints).deviceId)!==JSON.stringify({exact:'usb-rx'}))throw new Error('Unexpected input');counts.captures++;const track=new Track();return{getTracks:()=>[track],getAudioTracks:()=>[track],getVideoTracks:()=>[]};}}
    class Context extends EventTarget {state='suspended';sampleRate=48000;sinkId='';currentTime=0;destination={};async resume(){this.state='running';this.dispatchEvent(new Event('statechange'));}async close(){this.state='closed';}async setSinkId(id:string){this.sinkId=id;counts.sinks.push(id);}createBiquadFilter(){return {frequency:{setTargetAtTime(){}},connect(){},disconnect(){}};} createWaveShaper(){return {curve:null,connect(){},disconnect(){}};} createMediaStreamSource(){return{connect(){},disconnect(){}};}createGain(){return{gain:{value:1,setTargetAtTime(){},cancelAndHoldAtTime(){},linearRampToValueAtTime(){}},connect(){},disconnect(){}};}createAnalyser(){return{context:this,frequencyBinCount:1024,fftSize:2048,minDecibels:-100,maxDecibels:0,smoothingTimeConstant:0,connect(){},disconnect(){},getFloatTimeDomainData(data:Float32Array){data.fill(.01);},getFloatFrequencyData(data:Float32Array){data.fill(-90);data[20]=-30;}};}}
    Object.defineProperty(navigator,'mediaDevices',{value:new Devices(),configurable:true});
    Object.defineProperty(window,'AudioContext',{value:Context,configurable:true});
  });
  await page.goto('/audio');
  await expect(page.getByRole('option',{name:'USB Audio CODEC test'})).toHaveCount(0);
  await page.getByRole('button',{name:'Zezwól na wykrywanie audio',exact:true}).click();
  await expect(page.getByLabel('Wejście USB RX radia',{exact:true})).toHaveValue('usb-rx');
  expect(await page.evaluate(()=>Reflect.get(window,'__audioProof'))).toEqual({captures:1,stops:1,sinks:[]});
  await page.getByLabel('Wyjście odsłuchu operatora',{exact:true}).selectOption('headphones');
  await page.getByRole('button',{name:'Uruchom odbiór RX',exact:true}).click();
  await expect(page.locator('.audio-badge.running')).toBeVisible();
  await page.getByRole('dialog',{name:'Ustawienia'}).getByRole('button',{name:'Zamknij',exact:true}).click();
  await expect(page.getByRole('img',{name:'Widmo audio RX',exact:true})).toBeVisible();
  await page.locator('.volume button.mute').click();
  await expect(page.locator('.volume button.mute')).toHaveAttribute('aria-pressed','false');
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(await page.evaluate(()=>Reflect.get(window,'__audioProof'))).toEqual({captures:2,stops:1,sinks:['headphones']});
  await page.goto('/audio');
  await page.getByRole('button',{name:'Zezwól na wykrywanie audio',exact:true}).click();
  await expect(page.getByLabel('Wejście USB RX radia',{exact:true})).toHaveValue('usb-rx');
  await expect(page.getByLabel('Wyjście odsłuchu operatora',{exact:true})).toHaveValue('headphones');
  await expect(page.getByRole('button',{name:'Uruchom odbiór RX',exact:true})).toBeEnabled();
  await page.getByRole('dialog',{name:'Ustawienia'}).getByRole('button',{name:'Zamknij',exact:true}).click();
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  await expect(page.locator('.volume button.mute')).toHaveAttribute('aria-pressed','true');
  expect(await page.evaluate(()=>Reflect.get(window,'__audioProof'))).toEqual({captures:2,stops:1,sinks:['headphones']});
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(errors).toEqual([]);
});

test('CAT connection opens audio setup once and allows explicit skip without capture or TX', async ({page}) => {
  await installRadio(page, {showAudioSetup:true});
  await page.addInitScript(() => {
    Reflect.set(window, 'fixtureCaptureCount', 0);
    Object.defineProperty(navigator, 'mediaDevices', {configurable:true, value:Object.assign(new EventTarget(), {
      enumerateDevices:async () => [], getUserMedia:async () => {
        Reflect.set(window, 'fixtureCaptureCount', Reflect.get(window, 'fixtureCaptureCount') + 1);
        throw new Error('Unexpected capture');
      }
    })});
  });
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  const setup = page.getByRole('dialog',{name:'Konfiguracja audio'});
  await expect(setup).toBeVisible();
  await expect(setup.getByLabel('Wejście USB RX radia')).toBeVisible();
  await expect(setup.getByLabel('Wyjście USB TX radia')).toBeVisible();
  for (const [width, height] of [[1366,768],[1470,830]]) {
    await page.setViewportSize({width,height});
    expect(await setup.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1)).toBe(true);
  }
  await setup.getByRole('button',{name:'Gotowe',exact:true}).click();
  await expect(setup.getByRole('alert')).toContainText('Wybierz wejście radia');
  await setup.getByRole('button',{name:'Pomiń na tę sesję'}).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(setup).toHaveCount(0);
  await expect(page.locator('.console-footer')).toContainText('CAT · RX');
  expect(await page.evaluate(() => Reflect.get(window, 'fixtureCaptureCount'))).toBe(0);
  expect(await page.evaluate(() => window.__catWire.filter(command => /^(?:TX[12]|VX1);$/.test(command)))).toEqual([]);
});

test('audio setup fills the recognized USB pair and the sole monitor without opening media', async ({page}) => {
  await installRadio(page, {showAudioSetup:true});
  await page.addInitScript(() => {
    Reflect.set(window,'fixtureCaptureCount',0);
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:Object.assign(new EventTarget(),{
      enumerateDevices:async () => [
        {kind:'audioinput',deviceId:'radio-in',groupId:'radio',label:'USB Audio CODEC'},
        {kind:'audiooutput',deviceId:'radio-out',groupId:'radio',label:'USB Audio CODEC'},
        {kind:'audioinput',deviceId:'mic',groupId:'operator',label:'Microphone'},
        {kind:'audiooutput',deviceId:'monitor',groupId:'operator',label:'Headphones'}
      ],
      getUserMedia:async () => { Reflect.set(window,'fixtureCaptureCount',1); throw new Error('Unexpected capture'); }
    })});
  });
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  const setup=page.getByRole('dialog',{name:'Konfiguracja audio'});
  await expect(setup.getByLabel('Wejście USB RX radia')).toHaveValue('radio-in');
  await expect(setup.getByLabel('Wyjście odsłuchu operatora')).toHaveValue('monitor');
  await expect(setup.getByLabel('Wyjście USB TX radia')).toHaveValue('radio-out');
  await expect(setup.getByLabel('Bufor RX przed nagraniem QSO')).toHaveCount(0);
  await setup.getByLabel('Mikrofon TX',{exact:true}).selectOption('mic');
  await setup.getByRole('button',{name:'Gotowe',exact:true}).click();
  await expect(setup).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('webdeck.device.tx.output'))).toBe('radio-out');
  expect(await page.evaluate(() => Reflect.get(window,'fixtureCaptureCount'))).toBe(0);
});

for (const staleInput of [false, true]) {
test(staleInput ? 'audio setup recovers a missing saved USB input and clears the footer without reload' : 'connecting CAT starts the saved exact RX audio route from the same user gesture', async ({page}) => {
  await installRadio(page, {showAudioSetup:true});
  await page.addInitScript(staleInput => {
    localStorage.setItem('webdeck.device.tx.source', 'mic');
    localStorage.setItem('webdeck.device.rx.input', staleInput ? 'old-rx' : 'usb-rx');
    localStorage.setItem('webdeck.device.rx.output', 'headphones');
    class Track extends EventTarget { readyState='live'; muted=false; getSettings(){return {deviceId:'usb-rx'};} stop(){this.readyState='ended';} }
    class Devices extends EventTarget {
      async enumerateDevices(){return [{kind:'audioinput',deviceId:'usb-rx',groupId:'radio',label:'USB Audio CODEC'},{kind:'audiooutput',deviceId:'headphones',groupId:'headphones',label:'Operator headphones'}];}
      async getUserMedia(options:MediaStreamConstraints){if(JSON.stringify((options.audio as MediaTrackConstraints).deviceId)!==JSON.stringify({exact:'usb-rx'})||options.video!==false)throw new DOMException('Missing device','NotFoundError');const track=new Track();return {getTracks:()=>[track],getAudioTracks:()=>[track],getVideoTracks:()=>[]};}
    }
    class Context extends EventTarget {
      state='suspended';sampleRate=48000;sinkId='';currentTime=0;destination={};
      async resume(){this.state='running';} async close(){this.state='closed';} async setSinkId(id:string){this.sinkId=id;}
      createBiquadFilter(){return {frequency:{setTargetAtTime(){}},connect(){},disconnect(){}};} createWaveShaper(){return {curve:null,connect(){},disconnect(){}};} createMediaStreamSource(){return {connect(){},disconnect(){}};} createGain(){return {gain:{value:1,setTargetAtTime(){},cancelAndHoldAtTime(){},linearRampToValueAtTime(){}},connect(){},disconnect(){}};}
      createAnalyser(){return {frequencyBinCount:1024,fftSize:2048,smoothingTimeConstant:0,connect(){},disconnect(){},getFloatTimeDomainData(data:Float32Array){data.fill(0);}};}
    }
    Object.defineProperty(navigator,'mediaDevices',{value:new Devices(),configurable:true});
    Object.defineProperty(window,'AudioContext',{value:Context,configurable:true});
  }, staleInput);
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.console-footer').getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  const setup = page.getByRole('dialog',{name:'Konfiguracja audio'});
  if (staleInput) {
    await expect(setup).toBeVisible();
    await expect(page.locator('.console-footer .notice')).toContainText('Wybrane urządzenie audio nie jest dostępne');
    await expect(setup.getByLabel('Wejście USB RX radia')).toHaveValue('usb-rx');
    await setup.getByRole('button',{name:'Uruchom odbiór RX',exact:true}).click();
    await expect(setup.locator('.audio-badge.running')).toBeVisible();
    await expect(page.locator('.console-footer .notice')).toHaveCount(0);
    await setup.getByRole('button',{name:'Gotowe',exact:true}).click();
  }
  await expect(setup).toHaveCount(0);
  await expect(page.locator('.volume button.mute')).toHaveAttribute('aria-pressed','true');
});
}

test('global Space PTT works without an extra checkbox and releases on keyup', async ({page}) => {
  await installRadio(page); await connect(page);
  await page.getByRole('link', {name:'FT-991A WebDeck, strona główna', exact:true}).click();
  const ptt = page.locator('button.ptt');
  await expect(ptt).toBeEnabled();
  await expect(page.getByText('Zezwalam na ręczne PTT')).toHaveCount(0);
  await page.locator('body').press('Space');
  expect((await page.evaluate(()=>window.__catWire)).some(command=>command==='TX1;')).toBe(false);
  await setPttSource(page, 'mic');
  await page.evaluate(()=> (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.down('Space');
  await page.waitForTimeout(260);
  await expect(ptt).toHaveAttribute('class', /held/);
  await expect.poll(async()=> (await page.evaluate(()=>window.__catWire)).includes('TX1;')).toBe(true);
  await page.keyboard.up('Space');
  await expect.poll(async()=> (await page.evaluate(()=>window.__catWire)).filter(command=>command==='TX0;').length).toBeGreaterThan(0);
});

test('a failed MT refresh distinguishes the retained bank from current replies', async ({page}) => {
  await installRadio(page, {lastProgrammed: 49, memoryReply: 'MT007145550000+0000004000000SIMPLEX     ;'});
  await page.setViewportSize({width: 1440, height: 900});
  await connect(page);
  await page.getByRole('link', {name: 'Pamięci', exact: true}).click();
  const read = page.getByRole('button', {name: 'Odczytaj z radia', exact: true});
  const status = page.locator('.memory-status[role="status"]');
  await read.click();
  await expect(status).toContainText('Odczyt zakończony. Pozycje 99/99. Potwierdzone: 49', {timeout: 20000});
  await page.evaluate(() => sessionStorage.setItem('test.cat.reject-memories', '1'));
  await read.click();
  await expect(status).toContainText('Błąd odczytu. Pozycje 99/99. Potwierdzone: 0', {timeout: 20000});
  await expect(status).toContainText('odrzucone (?;): 99');
  await expect(status).toContainText('Poprzednia lista: 49 kanałów.');
  await expect(page.getByRole('row').filter({has: page.getByRole('rowheader', {name: '01', exact: true})})).toContainText('SIMPLEX');
});

test('memory edit is staged separately then written with readback and exported locally',async({page})=>{
  await installRadio(page);await page.setViewportSize({width:1600,height:950});await connect(page);
  await page.getByRole('link',{name:'Pamięci',exact:true}).click();
  await page.getByRole('button',{name:'Odczytaj z radia',exact:true}).click();
  await expect(page.locator('.memory-status[role="status"]')).toContainText('99/99',{timeout:20000});
  await page.getByRole('button',{name:'Edytuj kanał 001',exact:true}).click();
  await page.getByLabel('Nazwa',{exact:true}).fill('NEW NAME');
  await page.getByRole('button',{name:'Zachowaj szkic',exact:true}).click();
  let wire=await page.evaluate(()=>window.__catWire);expect(wire.filter(x=>/^MT[0-9]{3}.{35};$/.test(x))).toHaveLength(0);
  await page.getByRole('button',{name:'Zapisz w radiu (1)',exact:true}).click();
  await expect(page.getByRole('button',{name:'Zapisz w radiu (1)',exact:true})).toHaveCount(0);
  const row=page.getByRole('row').filter({has:page.getByRole('rowheader',{name:'01',exact:true})});
  await expect(row).toContainText('NEW NAME');
  wire=await page.evaluate(()=>window.__catWire);expect(wire.filter(x=>/^MT[0-9]{3}.{35};$/.test(x))).toHaveLength(1);
  const downloading=page.waitForEvent('download');await page.getByRole('button',{name:'Eksport CSV',exact:true}).click();const download=await downloading;
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  expect(wire.some(x=>/^(TX[012]|VX[01]|MC|MR|KY)/.test(x))).toBe(false);
});

test('CHIRP export uses the current readback and excludes staged memory changes',async({page})=>{
  await page.setViewportSize({width:1280,height:900});
  await installRadio(page,{memoryReply:'MT007145500000+0000004000000LIVE READ   ;'});
  await connect(page);
  await page.getByRole('link',{name:'Pamięci',exact:true}).click();
  const filesMenu=page.locator('summary.files-summary');
  await filesMenu.click();
  const chirpExport=page.getByRole('button',{name:'Eksport CHIRP CSV',exact:true});
  await expect(chirpExport).toBeDisabled();
  await page.getByRole('button',{name:'Odczytaj z radia',exact:true}).click();
  await expect(page.locator('.memory-status[role="status"]')).toContainText('99/99',{timeout:20000});
  await expect(chirpExport).toBeEnabled();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button',{name:'Import',exact:true}).click()
  ]);
  await chooser.setFiles({ name: 'fixture.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Location,Name,Frequency,Duplex,Offset,Mode\n1,STAGED NAME,145.500000,,,FM\n') });
  await filesMenu.click();
  await page.getByRole('button',{name:'Utwórz szkice zgodnych kanałów',exact:true}).click();
  await expect(page.getByText(/Lokalne szkice: 1/)).toBeVisible();
  await filesMenu.click();
  const downloading=page.waitForEvent('download');
  await chirpExport.click();
  const download=await downloading;
  expect(download.suggestedFilename()).toMatch(/\.chirp\.csv$/);
  const stream=await download.createReadStream();
  let content='';
  for await (const chunk of stream ?? []) content+=chunk.toString();
  const rows=content.trimEnd().split(/\r?\n/);
  expect(rows[0]).toBe('Location,Name,Frequency,Duplex,Offset,Mode');
  expect(rows).toContain('"1","LIVE READ","145.500000","","","FM"');
  expect(content).not.toContain('STAGED NAME');
  await expect(page.getByRole('status').filter({hasText:'CHIRP CSV zawiera 99 kanałów'})).toBeVisible();
  const wire=await page.evaluate(()=>window.__catWire);
  expect(wire.filter(x=>/^MT[0-9]{3};$/.test(x))).toHaveLength(99);
  expect(wire.filter(x=>/^MT[0-9]{3}.{35};$/.test(x))).toHaveLength(0);
  expect(wire.some(x=>/^(TX[012]|VX[01]|MC|MR|KY)/.test(x))).toBe(false);
});

async function installUsbAudio(page: import('@playwright/test').Page, elementOutput: 'open' | 'deny' | '' = '', options: {holdFileDrain?:boolean} = {}) {
  await page.addInitScript(({elementOutput,holdFileDrain}) => {
    const mediaDestination = { stream: { getTracks: () => [{ stop: () => record('output-track-stop') }] } };
    const NativeAudioWorkletNode = window.AudioWorkletNode;
    const events: { name: string; wire: string[]; at: number }[] = [];
    const record = (name: string) => events.push({ name, wire: [...window.__catWire], at: performance.now() });
    Object.defineProperty(window, '__voiceEvents', { value: events });
    if (holdFileDrain) {
      const nativeSetTimeout = window.setTimeout.bind(window);
      const nativeClearTimeout = window.clearTimeout.bind(window);
      const heldId = 987654321;
      let held: (() => void) | null = null;
      let cancelled = false;
      Object.defineProperty(window, '__heldFileDrain', { get: () => held !== null && !cancelled });
      Object.defineProperty(window, '__runHeldFileDrain', { value: () => {
        const run = held;
        held = null;
        if (run && !cancelled) run();
      }});
      window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
        if (delay === 350 && typeof callback === 'function') {
          held = () => callback(...args);
          cancelled = false;
          return heldId;
        }
        return nativeSetTimeout(callback, delay, ...args);
      }) as typeof window.setTimeout;
      window.clearTimeout = ((id?: number) => {
        if (id === heldId) cancelled = true;
        else nativeClearTimeout(id);
      }) as typeof window.clearTimeout;
    }
    class Track extends EventTarget {
      readyState = 'live';
      muted = false;
      getSettings() { return { deviceId: 'fixture-mic' }; }
      stop() { this.readyState = 'ended'; record('track-stop'); }
    }
    class Devices extends EventTarget {
      async enumerateDevices() {
        return [
          { kind: 'audioinput', deviceId: 'default', groupId: '', label: '' },
          { kind: 'audioinput', deviceId: 'fixture-mic', groupId: 'operator', label: 'Synthetic microphone' },
          { kind: 'audiooutput', deviceId: 'fixture-tx', groupId: 'radio', label: 'Line Out (USB PnP Sound Device)' }
        ];
      }
      async selectAudioOutput() {
        record('output-picker');
        return (await this.enumerateDevices()).find(device => device.deviceId === 'fixture-tx');
      }
      async getUserMedia(options: MediaStreamConstraints) {
        if (options.video !== false || JSON.stringify((options.audio as MediaTrackConstraints).deviceId) !== '{"exact":"default"}') throw new Error('Unexpected capture');
        record('capture');
        const track = new Track();
        return { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] };
      }
    }
    const defaultSink = {};
    class Context extends EventTarget {
      state = 'suspended';
      currentTime = 0;
      sampleRate = 48000;
      sinkId = '';
      destination = defaultSink;
      constructor(options: AudioContextOptions & { sinkId?: { type: string } | string }) {
        super();
        if (elementOutput) Object.defineProperty(this, 'setSinkId', { value: undefined });
        if (options.sinkId === 'fixture-tx') this.sinkId = 'fixture-tx';
        else if (options.sampleRate !== undefined || typeof options.sinkId === 'string' || options.sinkId?.type !== 'none') throw new Error('Unexpected initial audio graph routing');
      }
      audioWorklet = { addModule: async (url: string | URL) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error('Worklet asset unavailable');
        const code = await response.text();
        if (!code.includes('registerProcessor') || code.includes('declare abstract class AudioWorkletProcessor')) throw new Error('Worklet is not bundled JavaScript');
        const offline = new OfflineAudioContext(1, 256, 48000);
        await offline.audioWorklet.addModule(url);
        const nativeGate = new NativeAudioWorkletNode(offline, 'ft991a-tx-gate', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        const source = offline.createConstantSource();
        source.connect(nativeGate);
        nativeGate.connect(offline.destination);
        source.start();
        const rendered = await offline.startRendering();
        if (rendered.getChannelData(0).some(sample => sample !== 0)) throw new Error('Unarmed worklet passed a signal');
        record('module');
      }};
      async setSinkId(id: string) {
        if (id !== 'fixture-tx') throw new Error('Unexpected sink');
        this.sinkId = id;
        record('sink-ack');
      }
      async resume() { this.state = 'running'; }
      async close() { this.state = 'closed'; }
      createBufferSource() {
        let timer = 0;
        return {
          buffer:null as AudioBuffer|null, loop:false, onended:null as (()=>void)|null,
          connect() { record('file-link'); }, disconnect() { record('file-disconnect'); },
          start(when:number, offset:number) {
            if (when !== 0 || offset !== 0 || !this.buffer) throw new Error('Invalid start of file');
            record(this.loop ? 'loop-start' : 'file-start');
            if (!this.loop) timer = window.setTimeout(() => {record('file-eof'); this.onended?.();}, this.buffer.duration*1000);
          },
          stop() { clearTimeout(timer); record('file-stop'); }
        };
      }
      createMediaStreamSource() { return { connect() { record('source-link'); }, disconnect() {} }; }
      createMediaStreamDestination() { return mediaDestination; }
      createGain() {
        return { gain: { value: 0, setValueAtTime(value: number) { record('gain:' + value); } }, connect(target: unknown) { if (elementOutput && target === mediaDestination) record('element-link'); else if (elementOutput && target === defaultSink) throw new Error('Default sink used'); }, disconnect() {} };
      }
    }
    class Worklet extends EventTarget {
      timer: number;
      port = {
        onmessage: null as ((event: { data: unknown }) => void) | null,
        onmessageerror: null,
        postMessage: (message: { type: string; requestId?: number; epoch?: number; generation?: number; percent?: number }) => {
          record(message.type);
          if (message.type === 'ping') {
            queueMicrotask(() => this.port.onmessage?.({ data: { type: 'ready' } }));
            this.heartbeat();
          }
          const target = { epoch: message.epoch, generation: message.generation };
          queueMicrotask(() => this.port.onmessage?.({ data: { type: 'ack', commandType: message.type,
            requestId: message.requestId, target, accepted: true, gainPercent: message.percent, snapshot: { active: target } } }));
        }
      };
      constructor() { super(); this.timer = window.setInterval(() => this.heartbeat(), 50); }
      heartbeat() {
        const frame = Math.round(performance.now() * 48);
        const meter = Reflect.get(window,'fixtureTxMeter') ?? {peak:0.25,clipping:false};
        this.port.onmessage?.({ data: { type: 'heartbeat', frame } });
        this.port.onmessage?.({ data: { type: 'meter', frame, ...meter } });
      }
      connect() {}
      disconnect() { clearInterval(this.timer); }
    }
    if (elementOutput) {
      class Output extends EventTarget {
        sinkId = '';
        paused = true;
        error = null;
        srcObject: unknown = null;
        set muted(value: boolean) { record(value ? 'element-muted' : 'element-audible'); }
        async setSinkId(id: string) {
          if (id !== 'fixture-tx' || this.srcObject !== null) throw new Error('Unexpected element routing');
          if (elementOutput === 'deny') {
            record('element-sink-denied');
            throw new DOMException('Odmówiono dostępu do wyjścia testowego.', 'NotAllowedError');
          }
          this.sinkId = id;
          record('element-sink-ack');
        }
        async play() {
          if (this.sinkId !== 'fixture-tx' || this.srcObject !== mediaDestination.stream) throw new Error('Output not pinned before playback');
          this.paused = false;
          record('element-play');
        }
        pause() { this.paused = true; record('element-pause'); }
      }
      const createElement = document.createElement.bind(document);
      Object.defineProperty(document, 'createElement', { value: (tag: string, options?: ElementCreationOptions) =>
        tag === 'audio' ? new Output() : createElement(tag, options) });
    }
    Object.defineProperty(navigator, 'mediaDevices', { value: new Devices(), configurable: true });
    Object.defineProperty(window, 'AudioContext', { value: Context, configurable: true });
    Object.defineProperty(window, 'AudioWorkletNode', { value: Worklet, configurable: true });
  }, {elementOutput,holdFileDrain:options.holdFileDrain ?? false});
  await page.addInitScript(() => localStorage.setItem('webdeck.device.tx.output', 'fixture-tx'));
}

test('microphone meter holds post-gain peaks and clipping without TX', async ({page}) => {
  await installRadio(page, {mic:'1', usbRoute:'1', showAudioSetup:true});
  await installUsbAudio(page, '');
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  const setup = page.getByRole('dialog',{name:'Konfiguracja audio'});
  await setup.getByRole('button',{name:'Pomiń na tę sesję'}).click();
  await expect(setup).toHaveCount(0);
  await page.getByRole('link',{name:'Ustawienia',exact:true}).click();
  const settings = page.getByRole('dialog',{name:'Ustawienia'});
  await settings.getByRole('button',{name:'Audio',exact:true}).click();
  await settings.getByText('Mikrofon i wyjście USB do nadawania',{exact:true}).click();
  await settings.getByRole('button',{name:'Przygotuj tor głosu'}).click();
  await expect(page.getByText('Poziom -12 dBFS · Szczyt -12 dBFS')).toBeVisible();
  await page.evaluate(()=>Reflect.set(window,'fixtureTxMeter',{peak:1,clipping:true}));
  await expect(page.getByText('Przesterowanie mikrofonu')).toBeVisible();
  await page.evaluate(()=>Reflect.set(window,'fixtureTxMeter',{peak:0.125,clipping:false}));
  await expect(page.getByText('Poziom -18 dBFS · Szczyt 0 dBFS')).toBeVisible();
  await expect(page.getByText('Poziom -18 dBFS · Szczyt -18 dBFS')).toBeVisible();
  await expect(page.getByText('Przesterowanie mikrofonu')).toHaveCount(0);
  await settings.getByRole('button',{name:'Zamknij tor głosu'}).click();
  await expect(settings.getByRole('meter',{name:'Poziom mikrofonu po wzmocnieniu w dBFS'})).toHaveCount(0);
  expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
});

for (const transport of ['', 'open'] as const) test('held PTT prepares the computer microphone and opens voice after CAT proof ' + (transport ? 'on a pinned media element' : 'on direct Web Audio'), async ({ page }) => {
  await installRadio(page, { mic: '1', usbRoute: '1' });
  await installUsbAudio(page, transport);
  const proof = () => page.evaluate(() => Reflect.get(window, '__voiceEvents') as { name: string; wire: string[] }[]);
  await connect(page);
  await page.getByRole('link', { name: 'FT-991A WebDeck, strona główna' }).click();
  const ptt = page.locator('button.ptt');
  await page.evaluate(() => localStorage.removeItem('webdeck.device.tx.output'));
  await page.getByRole('link', { name: 'Ustawienia', exact: true }).click();
  await openSettingsSection(page, 'Audio');
  await expect(page.getByLabel('Źródło mikrofonu PTT', { exact: true })).toHaveValue('usb');
  await page.getByText('Mikrofon i wyjście USB do nadawania', { exact: true }).click();
  const output = page.getByLabel('Wyjście USB TX radia');
  await expect(output.getByRole('option', { name: 'Line Out (USB PnP Sound Device)' })).toBeAttached();
  if (transport) await page.getByRole('button', {name:'Wybierz wyjście TX w przeglądarce'}).click();
  else await output.selectOption('fixture-tx');
  await expect(output).toHaveValue('fixture-tx');
  await page.getByRole('dialog',{name:'Ustawienia'}).getByRole('button',{name:'Zamknij',exact:true}).click();
  await expect(ptt).toBeEnabled();
  expect((await proof()).some(event => event.name === 'capture')).toBe(false);
  await ptt.focus();
  await page.keyboard.down('Space');
  await page.waitForTimeout(260);
  await expect.poll(async () => (await proof()).some(event => event.name === 'grant')).toBe(true);
  const grant = (await proof()).find(event => event.name === 'grant')!;
  expect(grant.wire).toContain('TX1;');
  const afterOn = grant.wire.slice(grant.wire.indexOf('TX1;') + 1);
  expect(afterOn).toEqual(expect.arrayContaining(['TX;','VX;','ID;','IF;']));
  await expect.poll(async () => (await proof()).some(event => event.name === 'gain:1')).toBe(true);
  await page.keyboard.up('Space');
  await expect.poll(() => page.evaluate(() => window.__catWire.includes('TX0;'))).toBe(true);
  const events = await proof();
  if (transport) {
    const names = events.map(event => event.name);
    expect(names.indexOf('element-sink-ack')).toBeLessThan(names.indexOf('element-play'));
    expect(names).toContain('element-link');
    expect(events.find(event => event.name === 'element-audible')?.wire).toContain('TX1;');
    const audible = names.indexOf('element-audible');
    expect(events.slice(audible + 1).find(event => event.name === 'element-muted')?.wire).not.toContain('TX0;');
  }
  const stop = events.find(event => event.name === 'stop')!;
  expect(stop.wire).not.toContain('TX0;');
  expect(events.findIndex(event => event.name === 'gain:0')).toBeLessThan(events.findIndex(event => event === stop));
  expect((await page.evaluate(() => window.__catWire)).filter(command => command === 'TX1;')).toHaveLength(1);
});

test('media element output refusal cannot key CAT PTT', async ({page}) => {
  await installRadio(page, {mic:'1', usbRoute:'1'});
  await installUsbAudio(page, 'deny');
  await connect(page);
  await page.getByRole('link', {name:'FT-991A WebDeck, strona główna'}).click();
  await page.getByRole('link', {name:'Ustawienia', exact:true}).click();
  await openSettingsSection(page, 'Audio');
  await expect(page.getByLabel('Źródło mikrofonu PTT', {exact:true})).toHaveValue('usb');
  await page.getByRole('dialog',{name:'Ustawienia'}).getByRole('button',{name:'Zamknij',exact:true}).click();
  const ptt = page.locator('button.ptt');
  await expect(ptt).toBeEnabled();
  await ptt.focus();
  await page.keyboard.down('Space');
  await expect.poll(() => page.evaluate(() => Reflect.get(window, '__voiceEvents').some((event: {name:string}) => event.name === 'element-sink-denied'))).toBe(true);
  await expect(page.getByText('Odmówiono dostępu do wyjścia testowego.', {exact:true})).toBeVisible();
  await page.keyboard.up('Space');
  expect(await page.evaluate(() => window.__catWire.includes('TX1;'))).toBe(false);
  expect(await page.evaluate(() => Reflect.get(window, '__voiceEvents').map((event: {name:string}) => event.name))).not.toContain('element-play');
});

for (const loop of [false,true]) test('file PTT with synthetic USB: ' + (loop?'loop and manual STOP':'EOF returns to RX'),async({page})=>{
  await installRadio(page,{mic:'1',usbRoute:'1'});
  await installUsbAudio(page);
  await connect(page);
  await page.getByRole('link', {name:'FT-991A WebDeck, strona główna'}).click();
  const panel=page.locator('details.tx-file');
  await panel.locator('summary').click();
  await panel.getByLabel('Plik audio').setInputFiles('static/audio/eq-reference.wav');
  if(loop) await panel.getByLabel('Odtwarzanie').selectOption({label:'W pętli'});
  const events=()=>page.evaluate(()=>Reflect.get(window,'__voiceEvents') as {name:string;wire:string[]}[]);
  const wire=()=>page.evaluate(()=>window.__catWire);
  await panel.getByRole('button',{name:'Nadaj plik',exact:true}).click();
  const started=loop?'loop-start':'file-start';
  await expect.poll(async()=>(await events()).some(e=>e.name===started)).toBe(true);
  const proof=await events();
  const grant=proof.find(e=>e.name==='grant')!;
  expect(proof.findIndex(e=>e===grant)).toBeLessThan(proof.findIndex(e=>e.name===started));
  const keyed=grant.wire.indexOf('TX1;');
  expect(keyed).toBeGreaterThanOrEqual(0);
  expect(grant.wire.slice(0,keyed)).toEqual(expect.arrayContaining(['EX106;', 'EX109;']));
  expect(grant.wire.slice(keyed+1)).toEqual(expect.arrayContaining(['TX;','VX;','ID;','IF;']));
  if(loop) {
    await expect.poll(async()=>(await events()).some(e=>e.name==='renew')).toBe(true);
    expect(await wire()).not.toContain('TX0;');
    await panel.getByRole('button',{name:'Zatrzymaj nadawanie pliku'}).click();
  }
  await expect.poll(async()=>(await wire()).filter(c=>c==='TX0;').length).toBe(1);
  await expect(panel.getByRole('button',{name:'Nadaj plik',exact:true})).toBeEnabled();
  const final=await events();
  expect(final.filter(e=>e.name===started)).toHaveLength(1);
  expect(final.filter(e=>e.name==='file-eof')).toHaveLength(loop?0:1);
  expect(final.some(e=>e.name==='capture')).toBe(false);
  expect(final.find(e=>e.name==='file-stop')!.wire).not.toContain('TX0;');
  expect((await wire()).filter(c=>c==='TX1;')).toHaveLength(1);
});

test('Firefox-like MediaOutput file PTT keeps CAT keyed through the EOF drain', async ({page}) => {
  await installRadio(page, {mic:'1', usbRoute:'1'});
  await installUsbAudio(page, 'open');
  await connect(page);
  await page.getByRole('link', {name:'FT-991A WebDeck, strona główna'}).click();
  const panel = page.locator('details.tx-file');
  await panel.locator('summary').click();
  await panel.getByLabel('Plik audio').setInputFiles('static/audio/eq-reference.wav');
  const events = () => page.evaluate(() => Reflect.get(window, '__voiceEvents') as {name:string;wire:string[];at:number}[]);
  const wire = () => page.evaluate(() => window.__catWire);
  await panel.getByRole('button', {name:'Nadaj plik',exact:true}).click();
  await expect.poll(async () => (await events()).some(event => event.name === 'file-start')).toBe(true);
  await expect.poll(async () => (await events()).some(event => event.name === 'element-audible')).toBe(true);
  const opened = await events();
  const grant = opened.findIndex(event => event.name === 'grant');
  const audible = opened.findIndex(event => event.name === 'element-audible');
  expect(grant).toBeGreaterThanOrEqual(0);
  expect(audible).toBeGreaterThan(grant);
  expect(opened[grant].wire).toContain('TX1;');
  expect(opened[audible].wire).toContain('TX1;');
  await expect.poll(async () => (await events()).some(event => event.name === 'file-eof'), {timeout: 10000}).toBe(true);
  const eofEvents = await events();
  const eofIndex = eofEvents.findIndex(event => event.name === 'file-eof');
  const eof = eofEvents[eofIndex];
  expect(eof.wire).not.toContain('TX0;');
  await expect.poll(async () => (await events()).some((event, index, list) => event.name === 'element-muted' && index > list.findIndex(item => item.name === 'file-eof'))).toBe(true);
  const stopped = await events();
  const stoppedEofIndex = stopped.findIndex(event => event.name === 'file-eof');
  const mutedIndex = stopped.findIndex((event, index) => index > stoppedEofIndex && event.name === 'element-muted');
  expect(stoppedEofIndex).toBeGreaterThanOrEqual(0);
  expect(mutedIndex).toBeGreaterThan(stoppedEofIndex);
  expect(stopped[mutedIndex].at - eof.at).toBeGreaterThanOrEqual(300);
  expect(stopped[mutedIndex].wire).not.toContain('TX0;');
  await expect.poll(async () => (await wire()).filter(command => command === 'TX0;')).toHaveLength(1);
  expect((await wire()).filter(command => command === 'TX1;')).toHaveLength(1);
});

test('Firefox-like MediaOutput file STOP cancels the held EOF drain exactly once', async ({page}) => {
  await installRadio(page, {mic:'1', usbRoute:'1'});
  await installUsbAudio(page, 'open', {holdFileDrain:true});
  await connect(page);
  await page.getByRole('link', {name:'FT-991A WebDeck, strona główna'}).click();
  const panel = page.locator('details.tx-file');
  await panel.locator('summary').click();
  await panel.getByLabel('Plik audio').setInputFiles('static/audio/eq-reference.wav');
  const events = () => page.evaluate(() => Reflect.get(window, '__voiceEvents') as {name:string;wire:string[]}[]);
  const wire = () => page.evaluate(() => window.__catWire);
  await panel.getByRole('button', {name:'Nadaj plik',exact:true}).click();
  await expect.poll(async () => (await events()).some(event => event.name === 'element-audible')).toBe(true);
  await expect.poll(async () => (await events()).some(event => event.name === 'file-eof'), {timeout:10000}).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__heldFileDrain === true)).toBe(true);

  // Keep the 350ms renderer drain pending so STOP is deterministically in the EOF window.
  await panel.getByRole('button', {name:'Zatrzymaj nadawanie pliku'}).click();
  await expect.poll(async () => (await wire()).filter(command => command === 'TX0;')).toHaveLength(1);
  const stopped = await events();
  const eof = stopped.findIndex(event => event.name === 'file-eof');
  const muted = stopped.findIndex((event,index) => index > eof && event.name === 'element-muted');
  const fileStop = stopped.findIndex((event,index) => index > muted && event.name === 'file-stop');
  expect(eof).toBeGreaterThanOrEqual(0);
  expect(muted).toBeGreaterThan(eof);
  expect(fileStop).toBeGreaterThan(muted);
  expect(stopped[muted].wire).not.toContain('TX0;');

  // Releasing the canceled fake timer must not trigger the EOF callback or another CAT transition.
  await page.evaluate(() => window.__runHeldFileDrain?.());
  await expect.poll(async () => (await wire()).filter(command => command === 'TX0;')).toHaveLength(1);
  const finalEvents = await events();
  expect(finalEvents.filter(event => event.name === 'element-audible')).toHaveLength(1);
  expect((await wire()).filter(command => command === 'TX1;')).toHaveLength(1);
});

test('Firefox-like MediaOutput file PTT manually STOPs after muting the selected output', async ({page}) => {
  await installRadio(page, {mic:'1', usbRoute:'1'});
  await installUsbAudio(page, 'open');
  await connect(page);
  await page.getByRole('link', {name:'FT-991A WebDeck, strona główna'}).click();
  const panel = page.locator('details.tx-file');
  await panel.locator('summary').click();
  await panel.getByLabel('Plik audio').setInputFiles('static/audio/eq-reference.wav');
  const events = () => page.evaluate(() => Reflect.get(window, '__voiceEvents') as {name:string;wire:string[]}[]);
  const wire = () => page.evaluate(() => window.__catWire);
  await panel.getByRole('button', {name:'Nadaj plik',exact:true}).click();
  await expect.poll(async () => (await events()).some(event => event.name === 'element-audible')).toBe(true);
  expect((await events()).find(event => event.name === 'element-audible')!.wire).toContain('TX1;');
  await panel.getByRole('button', {name:'Zatrzymaj nadawanie pliku'}).click();
  await expect.poll(async () => (await wire()).filter(command => command === 'TX0;')).toHaveLength(1);
  const stopped = await events();
  const audible = stopped.findIndex(event => event.name === 'element-audible');
  const muted = stopped.findIndex((event, index) => index > audible && event.name === 'element-muted');
  expect(muted).toBeGreaterThanOrEqual(0);
  expect(stopped[muted].wire).not.toContain('TX0;');
  expect(stopped.some((event, index) => index > muted && event.name === 'file-stop')).toBe(true);
  expect((await wire()).filter(command => command === 'TX1;')).toHaveLength(1);
  expect(stopped.some(event => event.name === 'file-eof')).toBe(false);
});

test('RIT and XIT toggle through CAT and report the radio readback without TX', async ({ page }) => {
  await installRadio(page);
  await connect(page);
  await page.getByRole('link', { name: 'FT-991A WebDeck, strona główna', exact: true }).click();
  await page.getByRole('button', { name: 'RIT OFF', exact: true }).click();
  await expect(page.getByRole('button', { name: 'RIT ON', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'XIT OFF', exact: true }).click();
  await expect(page.getByRole('button', { name: 'XIT ON', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const wire = await page.evaluate(() => window.__catWire);
  expect(wire.slice(wire.indexOf('RT1;') + 1)).toContain('RT;');
  expect(wire.slice(wire.indexOf('XT1;') + 1)).toContain('XT;');
  expect(wire).toEqual(expect.arrayContaining(['RT1;', 'XT1;']));
  expect(wire).not.toContain('TX1;');
});

test('FM repeater shift and tone mode update only after CAT readback', async ({ page }) => {
  await installRadio(page);
  await connect(page);
  await page.getByRole('link', { name: 'FT-991A WebDeck, strona główna', exact: true }).click();
  await expect(page.getByRole('button', { name: '− DUP', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'FM', exact: true }).click();
  await page.getByRole('button', { name: '− DUP', exact: true }).click();
  await expect(page.getByRole('button', { name: '− DUP', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Tryb tonu', { exact: true }).selectOption('TONE');
  await expect(page.getByLabel('Tryb tonu', { exact: true })).toHaveValue('TONE');
  await page.getByLabel('Częstotliwość CTCSS', { exact: true }).selectOption('69.3');
  await expect(page.getByLabel('Częstotliwość CTCSS', { exact: true })).toHaveValue('69.3');
  await page.getByLabel('Kod DCS', { exact: true }).selectOption('025');
  await expect(page.getByLabel('Kod DCS', { exact: true })).toHaveValue('025');
  const wire = await page.evaluate(() => window.__catWire);
  expect(wire).toEqual(expect.arrayContaining(['OS02;', 'CT02;', 'CN00001;', 'CN01001;']));
  expect(wire.slice(wire.indexOf('OS02;') + 1)).toContain('OS0;');
  expect(wire.slice(wire.indexOf('CT02;') + 1)).toContain('CT0;');
  expect(wire).not.toContain('TX1;');
});

test('rail sliders preview drag locally and send one CAT setter on release', async ({page}) => {
  await installRadio(page);
  await page.goto('/dashboard');
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  for (const [label, pattern] of [['AF GAIN', '^AG0[0-9]{3};$'], ['IF-SHIFT', '^IS0[+-][0-9]{4};$']] as const) {
    const slider = page.getByRole('slider', {name:label, exact:true});
    await expect(slider).toBeEnabled();
    const box = (await slider.boundingBox())!;
    const setters = () => page.evaluate(regex => window.__catWire.filter(cmd => new RegExp(regex).test(cmd)), pattern);
    await page.mouse.move(box.x + box.width * .4, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .77, box.y + box.height / 2, {steps:5});
    const draft = await slider.inputValue();
    await expect(slider.locator('..').locator('output')).toHaveText(draft);
    expect(await setters()).toHaveLength(0);
    await page.mouse.up();
    await expect.poll(setters).toHaveLength(1);
    await expect(slider).toBeEnabled();
    await expect(slider).toHaveValue(draft);
  }
});

test('Virtual SQL takes control of speaker and squelch only after ON and restores on OFF', async ({page}) => {
  await installRadio(page, {sql: 'SQ0042;'});
  await page.goto('/dashboard');
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  const speaker = page.getByRole('slider', {name:'AF GAIN',exact:true});
  const squelch = page.getByRole('slider', {name:'SQUELCH',exact:true});
  const writes = () => page.evaluate(() => window.__catWire.filter(cmd => /^(?:AG0|SQ0)[0-9]{3};$/.test(cmd)));
  await expect(speaker).toBeEnabled();
  await expect(squelch).toHaveValue('42');
  expect(await writes()).toEqual([]);
  await page.getByRole('button', {name:'VSQL ON',exact:true}).click();
  await expect(speaker).toHaveValue('0');
  await expect(squelch).toHaveValue('0');
  await expect(speaker).toBeDisabled();
  await expect(squelch).toBeDisabled();
  await page.getByRole('button', {name:'VSQL OFF',exact:true}).click();
  await expect(speaker).toHaveValue('12');
  await expect(squelch).toHaveValue('42');
  await expect(speaker).toBeEnabled();
  expect(await writes()).toEqual(['AG0000;', 'SQ0000;', 'SQ0042;', 'AG0030;']);
});

test('Virtual SQL keeps physical squelch closed when the speaker mute is not confirmed', async ({page}) => {
  await installRadio(page, {sql: 'SQ0042;', ignoreSetter: true});
  await page.goto('/dashboard');
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  const on = page.getByRole('button', {name:'VSQL ON',exact:true});
  await on.click();
  await expect(page.getByRole('status', {name:'Stan VSQL: BŁĄD CAT'})).toBeVisible();
  expect(await page.evaluate(() => window.__catWire.filter(cmd => /^(?:AG0|SQ0)[0-9]{3};$/.test(cmd)))).toEqual(['AG0000;']);
  await expect(on).toHaveAttribute('aria-pressed','false');
});

async function installSyntheticAudio(page: import('@playwright/test').Page, frequencies: number[]) {
  await page.evaluate((frequencies) => {
    localStorage.setItem('webdeck.device.rx.input', 'fixture-rx');
    localStorage.setItem('webdeck.device.rx.output', 'fixture-sink');
    const Native = window.AudioContext;
    class QuietContext extends Native {
      private selectedSink = 'fixture-sink';
      constructor(options?:AudioContextOptions & {sinkId?:string}) {
        super({sampleRate:48000, sinkId:{type:'none'}} as unknown as AudioContextOptions);
        if (typeof options?.sinkId==='string') this.selectedSink=options.sinkId;
        Object.defineProperty(this, 'sinkId', {get: () => this.selectedSink});
        Object.defineProperty(this, 'setSinkId', {value: async (id:string) => { this.selectedSink = id; }});
      }
    }
    Object.defineProperty(window,'AudioContext',{value:QuietContext,configurable:true});
    const devices = Object.assign(new EventTarget(), {
      enumerateDevices: async () => [
        {kind:'audioinput',label:'Fixture RX',deviceId:'fixture-rx',groupId:'rig'},
        {kind:'audiooutput',label:'Fixture sink',deviceId:'fixture-sink',groupId:'headset'},
        {kind:'audiooutput',label:'USB Audio CODEC synthetic',deviceId:'fixture-tx',groupId:'rig'}
      ],
      async getUserMedia(options:MediaStreamConstraints) {
        Reflect.set(window,'fixtureCaptureCount',(Reflect.get(window,'fixtureCaptureCount') ?? 0)+1);
        if (JSON.stringify((options.audio as MediaTrackConstraints).deviceId) !== '{"exact":"fixture-rx"}') throw Error('Unexpected capture');
        const context = new QuietContext();
        const streamOut = context.createMediaStreamDestination();
        Reflect.set(window,'fixtureRtty',(lower=2125,reverse=false,baud=45.454545,shift=170,repetitions=1,symbols=[31,14,23,4,27,16,24])=>{
          const oscillator=context.createOscillator(), gain=context.createGain();
          gain.gain.value=.18;oscillator.connect(gain).connect(streamOut);
          let at=context.currentTime+.05;
          function bit(mark:boolean,seconds:number){oscillator.frequency.setValueAtTime(mark!==reverse?lower:lower+shift,at);at+=seconds;}
          bit(true,.3);
          for (let cycle=0;cycle<repetitions;cycle++) for(const symbol of symbols){
            bit(false,1/baud);
            for(let i=0;i<5;i++)bit(Boolean(symbol & (1<<i)),1/baud);
            bit(true,1.5/baud);
          }
          bit(true,.2);oscillator.start();oscillator.stop(at);
        });
        const voice = context.createGain();
        voice.gain.value = 0;
        voice.connect(streamOut);
        Reflect.set(window,'fixtureReceiverNoise', async (center=960,seconds=12) => {
          const noise=context.createBufferSource();
          const buffer=context.createBuffer(1,context.sampleRate*seconds,context.sampleRate);
          const pcm=buffer.getChannelData(0);
          let seed=101;
          for(let i=0;i<pcm.length;i++) {
            seed=(Math.imul(seed,1664525)+1013904223)>>>0;
            pcm[i]=(seed/2147483648-1)*0.4;
          }
          noise.buffer=buffer;
          const filter=context.createBiquadFilter();
          filter.type='bandpass';filter.frequency.value=center;filter.Q.value=4;
          noise.connect(filter).connect(streamOut);
          await new Promise<void>(resolve=>{noise.onended=()=>resolve();noise.start();});
          noise.disconnect();filter.disconnect();
        });
        for (const hz of frequencies) {
          const tone = context.createOscillator();
          tone.frequency.value = hz;
          tone.connect(voice);
          tone.start();
          if (frequencies.length === 1) {
            Reflect.set(window, 'fixtureTone', (hz:number) => { tone.frequency.value = hz; });
          }
        }
        Reflect.set(window, 'fixtureMorse', (morse:string, wpm:number) => {
          const unit = 1.2 / wpm, gain = voice.gain;
          let time = context.currentTime + 0.1;
          gain.cancelScheduledValues(context.currentTime);
          gain.setValueAtTime(0, context.currentTime);
          for (const word of morse.split(' / ')) {
            for (const letter of word.split(' ')) {
              for (const mark of letter) {
                gain.setValueAtTime(0, time);
                gain.linearRampToValueAtTime(0.25, time + 0.005);
                time += unit * (mark === '-' ? 3 : 1);
                gain.setValueAtTime(0.25, time - 0.005);
                gain.linearRampToValueAtTime(0, time);
                time += unit;
              }
              time += 2 * unit;
            }
            time += 4 * unit;
          }
        });
        Reflect.set(window,'fixtureVoice', (level:number) => {voice.gain.value = level;});
        await context.resume();
        const track = streamOut.stream.getAudioTracks()[0];
        track.getSettings = () => ({deviceId:'fixture-rx'});
        Reflect.set(window,'fixtureEndRx', () => track.dispatchEvent(new Event('ended')));
        return streamOut.stream;
      }
    });
    Object.defineProperty(navigator,'mediaDevices',{value:devices,configurable:true});
  }, frequencies);
}

test('Virtual SQL processes USB speech without animation frames and mutes silence', async ({page}) => {
  await installRadio(page);
  await page.goto('/dashboard');
  await installSyntheticAudio(page, [480,960,1440]);
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'VSQL ON',exact:true}).click();
  await expect(page.getByRole('status',{name:'Stan VSQL: MUTED'})).toBeVisible();
  await page.evaluate(() => {
    Reflect.set(window,'fixtureRaf',window.requestAnimationFrame);
    window.requestAnimationFrame = () => 0;
    Reflect.get(window,'fixtureVoice')(0.05);
  });
  await expect(page.getByRole('status',{name:'Stan VSQL: OPEN'})).toBeVisible();
  await page.evaluate(() => Reflect.get(window,'fixtureVoice')(0));
  await expect(page.getByRole('status',{name:'Stan VSQL: MUTED'})).toBeVisible();
  await page.evaluate(() => {window.requestAnimationFrame = Reflect.get(window,'fixtureRaf');});
  await page.getByLabel('Próg VSQL').selectOption({label:'0 · Ciągłe odszumianie'});
  await expect(page.getByRole('status',{name:'Stan VSQL: DSP CIĄGŁY'})).toBeVisible();
  await page.getByLabel('Próg VSQL').selectOption({label:'3 · Standard'});
  await expect(page.getByRole('status',{name:'Stan VSQL: MUTED'})).toBeVisible();
});

test('quick QSO exports fresh CAT after the first readings expire', async ({page}) => {
  test.setTimeout(60000);
  await installRadio(page, { grantPort: true, smeter: '130' });
  await page.goto('/');
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  await expect(page.getByRole('button', {name:'Rozłącz',exact:true})).toBeEnabled();
  await expect.poll(() => page.evaluate(() => {
    const times = window.__catTimes.filter((_, i) => window.__catWire[i] === 'PC;');
    return times.length > 1 ? times.at(-1)! - times[0] : 0;
  }), {timeout: 20000}).toBeGreaterThan(6000);
  await page.getByRole('button', {name:'Loguj QSO',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Loguj QSO'});
  await expect(dialog).toContainText('14.074000 MHz');
  await expect(dialog).toContainText('20m / USB');
  await expect(dialog).toContainText('10 W');
  await expect(dialog).toContainText('S9');
  await dialog.getByLabel('Znak korespondenta').fill('SP0TEST');
  await dialog.getByRole('button',{name:'Zapisz QSO',exact:true}).click();
  await expect(dialog).toContainText('Zapisano QSO SP0TEST.');
  await dialog.getByRole('button',{name:'Otwórz dziennik'}).click();
  await page.locator('.logger .tabs').getByRole('button',{name:'Dziennik QSO',exact:true}).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'ADIF',exact:true}).click();
  const adi = await readFile(await (await download).path(), 'utf8');
  for (const tag of ['<FREQ:9>14.074000','<FREQ_RX:9>14.074000','<BAND:3>20m','<MODE:3>SSB','<SUBMODE:3>USB','<TX_PWR:2>10','<APP_WEBDECK_SMETER_RAW:3>130']) expect(adi).toContain(tag);
  expect(adi).not.toContain('RST_');
  expect(await page.evaluate(() => window.__catWire.some(x => /^TX[012];$/.test(x)))).toBe(false);
});


test('station settings operate clock, tone, EQ and repeater input on synthetic CAT', async ({page}) => {
  await installRadio(page, { semiRevVfo:true });
  await openExMenu(page);
  const dialog = page.getByRole('dialog',{ name:'Ustawienia' });
  await dialog.getByRole('button',{name:'Stanowisko i czas'}).click();
  await dialog.getByRole('button',{name:'Odczytaj zegar'}).click();
  await expect(dialog.getByText('2020-02-29 23:59:59')).toBeVisible();
  await dialog.getByRole('button',{name:'Ustaw czas komputera'}).click();
  await expect(dialog.getByRole('status')).toContainText('Radio potwierdziło datę');
  await dialog.getByLabel('Znak wywoławczy').fill('N0CALL');
  await dialog.getByLabel('Lokator Maidenhead').fill('AA00AA');
  await dialog.getByRole('button',{name:'Zapisz dane stanowiska'}).click();
  await expect(dialog.getByRole('status')).toContainText('Zapisano dane stanowiska');

  await dialog.getByRole('button',{name:'Koder tonów',exact:true}).click();
  await dialog.getByRole('button',{name:'Odczytaj koder'}).click();
  await dialog.getByLabel('Tryb kodera').selectOption('TONE');
  await expect(dialog.getByRole('status')).toContainText('Potwierdzono ustawienie tonów');
  await expect(dialog.getByLabel('Tryb kodera')).toHaveValue('TONE');

  await dialog.getByRole('button',{name:'Korektor TX',exact:true}).click();
  await dialog.getByRole('button',{name:'Odczytaj korektor'}).click();
  await expect(dialog.getByRole('status')).toContainText('Odczytano korektor');
  await dialog.getByLabel('Korektor mikrofonu',{exact:true}).selectOption('true');
  await expect(dialog.getByRole('status')).toContainText('potwierdziło przełączenie');
  await dialog.getByRole('combobox',{name:'EX119 PRMTRC EQ1 FREQ',exact:true}).selectOption('02');
  await dialog.getByRole('button',{name:'Zapisz zmiany w radiu'}).click();
  await expect(dialog.getByRole('status')).toContainText('potwierdziło zmiany korektora');

  await dialog.getByRole('button',{name:'Odbiór bezpośredni (Semi-REV)',exact:true}).click();
  await dialog.getByRole('button',{name:'Słuchaj rozmówcy bezpośrednio'}).click();
  await expect(dialog.getByRole('status')).toContainText('Potwierdzono VFO na wejściu');
  await dialog.getByRole('button',{name:'Wróć do odbioru przez przemiennik'}).click();
  await expect(dialog.getByRole('status')).toContainText('Potwierdzono powrót');
  const wire = await page.evaluate(() => window.__catWire);
  for (const command of ['CT02;','PR12;','EX11902;','FA431400000;','FA439000000;']) expect(wire).toContain(command);
  expect(wire).not.toContain('TX1;');
});

test('settings back up EX, change GPS, then compare and restore a display setting', async ({page}) => {
  test.setTimeout(75000);
  await installRadio(page);
  await openExMenu(page);
  const dialog = page.getByRole('dialog',{name:'Ustawienia'});
  const section = (name:string) => dialog.getByRole('button',{name,exact:true}).click();
  await section('Kopia zapasowa');
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button',{name:'Pobierz kopię menu EX'}).click();
  const file = await downloading;
  const path = await file.path();
  if (!path) throw new Error('Nie pobrano kopii EX');
  const contents = await readFile(path);
  const backup = JSON.parse(contents.toString());
  expect(backup.entries).toHaveLength(153);
  expect(backup.entries[26].raw).toBe('+0200');
  await section('Menu radia');
  const filter = dialog.getByRole('searchbox',{name:'Szukaj w menu radia'});
  await filter.fill('EX027');
  await expect(dialog.locator('.current')).toContainText('+02:00');
  for (const [id,raw] of [['EX028','1'],['EX006','3']]) {
    await filter.fill(id);
    await dialog.getByRole('combobox',{name:'Nowa wartość '+id}).selectOption(raw);
    await dialog.getByRole('button',{name:'Zapisz (1)'}).click();
    await expect(dialog.locator('.exe-status')).toContainText('Potwierdzono');
  }
  await section('Kopia zapasowa');
  await dialog.getByLabel('Porównaj kopię z radiem',{exact:true}).setInputFiles({name:file.suggestedFilename(),mimeType:'application/json',buffer:contents});
  await expect(dialog.getByText('Porównano plik z radiem.',{exact:false})).toBeVisible({timeout:25000});
  await expect(dialog.locator('li')).toHaveCount(1);
  await expect(dialog.locator('li')).toContainText('DISPLAY COLOR');
  const before = await page.evaluate(()=>window.__catWire.length);
  await dialog.getByRole('button',{name:'Przywróć zmiany w radiu (1)'}).click();
  await expect(dialog.getByRole('status')).toContainText('Radio potwierdziło');
  const writes = await page.evaluate(before=>window.__catWire.slice(before).filter(command=>/^EX\d{3}[^;]+;/.test(command)),before);
  expect(writes).toEqual(['EX0060;']);
  await section('Audio');
  await expect(dialog.getByRole('combobox',{name:'Wejście USB RX radia'})).toBeVisible();
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:844});
    expect(await dialog.evaluate(el=>el.scrollWidth <= el.clientWidth+1)).toBe(true);
  }
  expect(await page.evaluate(()=>window.__catWire.filter(command=>/^TX[12];/.test(command)))).toEqual([]);
});

test('binary backup restores one confirmed display word and reports a separate remaining difference', async ({page}) => {
  test.setTimeout(240000);
  await installRadio(page,{binaryColorBackup:true});
  await openExMenu(page);
  const dialog=page.getByRole('dialog',{name:'Ustawienia'});
  await dialog.getByRole('button',{name:'Kopia zapasowa',exact:true}).click();
  await dialog.getByText('Pełny obraz pamięci (32 KiB)',{exact:true}).click();
  const original=Buffer.alloc(32768);
  original[0x126]=2;
  original.set([2,0x32],0x1e2);
  await dialog.getByLabel('Porównaj obraz binarny z radiem').setInputFiles({name:'fixture.bin',mimeType:'application/octet-stream',buffer:original});
  const restore=dialog.getByRole('button',{name:'Przywróć słowo koloru i sprawdź cały obraz'});
  await expect(dialog.getByText(/Podgląd clone: 1 zmienionych słów/)).toBeVisible({timeout:120000});
  await expect(restore).toBeVisible({timeout:120000});
  await expect(restore).toBeDisabled();
  await expect(dialog.getByRole('row').filter({hasText:'0x01E2'})).toContainText('Słowo koloru');
  expect(await page.evaluate(()=>window.__catWire.filter(c=>c.startsWith('SPW')))).toHaveLength(0);
  await dialog.getByRole('checkbox',{name:/Zezwalam na zapis słowa/}).check();
  await restore.click();
  await expect(dialog.getByText('Ponowny odczyt potwierdził przywrócenie słowa koloru.')).toBeVisible({timeout:120000});
  await expect(dialog.getByRole('row').filter({hasText:'0x0126'})).toContainText('Bez zapisu');
  await expect(dialog.getByText('Bajty różniące się od pliku: 1 / 32768.')).toBeVisible();
  expect(await page.evaluate(()=>window.__catWire.filter(c=>c.startsWith('SPW')))).toHaveLength(1);
  expect(await page.evaluate(()=>window.__catWire.filter(c=>/^TX[12];$/.test(c)))).toEqual([]);
});

test('radio filter panel selects without writes and confirms contour tuning', async ({page}) => {
  await installRadio(page);
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'Filtry radia',exact:true}).click();
  const panel = page.getByRole('dialog',{name:'Filtry odbiornika FT-991A'});
  await expect(page.locator('.vfo-section').filter({has:page.locator('.mode-grid')}).getByRole('button',{name:/NAR|AGC/})).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'WIDE',exact:true})).toBeEnabled();
  await expect(panel.getByRole('button',{name:/^AGC /})).toBeEnabled();
  await panel.getByRole('button',{name:'DNR Szum tła'}).click();
  await expect(panel.getByRole('slider',{name:'Algorytm DNR'})).toHaveValue('1');
  await panel.getByRole('button',{name:'CONTOUR Barwa mowy'}).click();
  const dial = panel.getByRole('slider',{name:'Środek CONTOUR'});
  await expect(dial).toHaveValue('1000');
  const setters = () => page.evaluate(() => window.__catWire.filter(command => /^(?:CO0[01]|NR0|RL0)\d+;$/.test(command)));
  expect(await setters()).toEqual([]);
  await panel.getByRole('button',{name:'Przełącz CONTOUR'}).click();
  await expect(panel.getByRole('button',{name:'Przełącz CONTOUR'})).toHaveAttribute('aria-pressed','true');
  await panel.getByRole('button',{name:'+100 Hz',exact:true}).click();
  await expect(dial).toHaveValue('1100');
  expect(await setters()).toContain('CO011100;');
});

test('dashboard S-meter shows fresh RX samples, hover statistics and CSV without a manual recorder', async ({page})=>{
  await installRadio(page,{smeter:'100'});
  await page.goto('/dashboard');
  const anchor=page.getByRole('button',{name:'Historia S-metru RX'});
  const dialog=page.getByRole('dialog',{name:'Historia S-metru RX'});
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  // Collect two distinct readings before the operator first touches the history.
  const sValue=page.locator('.meter-bars .row').filter({has:anchor}).locator('output');
  await expect(sValue).toContainText('S7',{timeout:15000});
  await page.evaluate(()=>window.__setSmeter('140'));
  await expect(sValue).toContainText('S9+',{timeout:15000});
  await expect(dialog).toBeHidden();
  await anchor.hover();
  const stat=(name:string)=>dialog.locator('dl div').filter({has:page.getByText(name,{exact:true})}).locator('dd');
  await expect(stat('Maksimum')).toHaveText('S9+4,8 dB',{timeout:15000});
  await expect(dialog.getByRole('img')).toBeVisible();
  await expect(stat('Minimum')).toHaveText('S7');
  const [count,average] = await dialog.evaluate(el => {
    const values=Array.from(el.querySelectorAll('dd'),n=>n.textContent);
    return [parseInt(values[3]),parseFloat(values[2].replace(',','.'))];
  });
  expect(count).toBeGreaterThanOrEqual(2);
  expect(average).toBeGreaterThan(100);expect(average).toBeLessThan(140);
  await anchor.click();
  const download=page.waitForEvent('download');
  await dialog.getByRole('button',{name:'Zapisz próbki do CSV'}).click();
  const csv=await download;
  expect(csv.suggestedFilename()).toMatch(/^FT991A-SM0-.*\.csv$/);
  const bytes=await readFile((await csv.path())!,'utf8');
  const [header,...rows]=bytes.trim().split(/\r?\n/);
  expect(header).toBe('utc,sm0_raw,frequency_hz,mode');
  const readings=rows.map(row=>Number(row.split(',')[1]));
  expect(new Set(readings)).toEqual(new Set([100,140]));
  const sampled=readings.slice(0,count);
  expect(average).toBeCloseTo(sampled.reduce((sum,n)=>sum+n,0)/sampled.length,1);
  await dialog.getByRole('button',{name:/Zamknij/}).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(()=>window.__catWire.filter(c=>/^TX[12]/.test(c)))).toEqual([]);
});

test('desktop meter rows retain separate PO SWR ALC histories from simulated external TX',async({page})=>{
  test.setTimeout(45000);
  await installRadio(page);
  await page.goto('/dashboard');
  const bank=page.locator('.meter-bars');
  const names=['Historia mocy PO','Historia SWR','Historia ALC'];
  await expect(bank.getByRole('button')).toHaveCount(4);
  await expect(bank.getByText('COMP',{exact:true})).toBeVisible();
  for(const name of names){
    await bank.getByRole('button',{name,exact:true}).hover();
    const popup=page.getByRole('dialog',{name,exact:true});
    await expect(popup.getByText(/Brak próbek/)).toBeVisible();
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.__catWire.includes('RM4;'))).toBe(true);
  await page.evaluate(()=>window.__setMeterTx(50,65,51));
  for(const [i,name] of names.entries()){
    const expected=[8,1.5,20][i];
    const row=bank.getByRole('button',{name,exact:true});
    await row.hover();await row.click();
    const popup=page.getByRole('dialog',{name,exact:true});
    await expect(popup.getByRole('img')).toBeVisible({timeout:18000});
    const pending=page.waitForEvent('download');
    await popup.getByRole('button',{name:'Zapisz próbki do CSV'}).click();
    const csv=await pending;
    const rows=(await readFile((await csv.path())!,'utf8')).trim().split(/\r?\n/);
    expect(rows.length).toBeGreaterThan(1);
    expect(rows[0]).toBe(['utc,power_w','utc,swr_ratio','utc,alc_percent'][i]);
    expect(new Set(rows.slice(1).map(r=>Number(r.split(',')[1])))).toEqual(new Set([expected]));
    await page.keyboard.press('Escape');await expect(popup).toBeHidden();
  }
  // An SM0 answer observed in TX cannot enter the RX trace at the direction change.
  const before=await page.evaluate(()=>{window.__setSmeter('220');return window.__catWire.filter(c=>c==='SM0;').length;});
  await expect.poll(()=>page.evaluate(()=>window.__catWire.filter(c=>c==='SM0;').length),{timeout:10000}).toBeGreaterThan(before);
  await page.evaluate(()=>window.__setMeterRx('100'));
  const signal=bank.getByRole('button',{name:'Historia S-metru RX'});
  await expect(bank.locator('.row').filter({has:page.getByRole('button',{name:'Historia S-metru RX'})}).locator('output')).toHaveText('S7',{timeout:10000});
  const lastSwr = bank.locator('.row').filter({ has: page.getByRole('button', { name: 'Historia SWR', exact: true }) }).locator('output');
  await expect(lastSwr).toContainText('Ostatni pomiar');
  await expect(lastSwr).toHaveAttribute('title', /^Ostatni pomiar SWR/);
  await signal.click();
  const rxPopup=page.getByRole('dialog',{name:'Historia S-metru RX'});
  const exportRx=page.waitForEvent('download');
  await rxPopup.getByRole('button',{name:'Zapisz próbki do CSV'}).click();
  const rxCsv=await exportRx;
  const rxRows=(await readFile((await rxCsv.path())!,'utf8')).trim().split(/\r?\n/).slice(1);
  const rxRaw=rxRows.map(r=>Number(r.split(',')[1]));
  expect(rxRaw).toContain(100);expect(rxRaw).not.toContain(220);
  expect(await page.evaluate(()=>window.__catWire.filter(c=>/^TX[12];$/.test(c)))).toEqual([]);
});

test.describe('touch meter histories',()=>{
  test.use({hasTouch:true,viewport:{width:390,height:844}});
  test('tapping a meter opens only its own pinned history',async({page})=>{
    await installRadio(page);
    await page.goto('/dashboard');
    const bank=page.locator('.meter-bars');
    for(const name of ['Historia S-metru RX','Historia mocy PO','Historia SWR','Historia ALC']){
      await bank.getByRole('button',{name,exact:true}).tap();
      const popup=page.getByRole('dialog',{name,exact:true});
      await expect(popup).toBeVisible();
      const box=await popup.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.x+box!.width).toBeLessThanOrEqual(390);
      await popup.getByRole('button',{name:/Zamknij/}).tap();
      await expect(popup).toBeHidden();
    }
  });
});

test('CW radio changes VFO A only after an operator selects a band', async ({page})=>{
  await installRadio(page, {followVfoMode:true});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  await page.getByRole('button',{name:'Telegrafia CW',exact:true}).click();
  const bands=page.getByLabel('Pasmo CW');
  await expect(bands).toBeEnabled();
  await bands.selectOption('7040000');
  await expect(page.getByText('VFO A · 7040.000 kHz', {exact:false})).toBeVisible();
  expect(await page.evaluate(()=>window.__catWire.includes('FA007040000;'))).toBe(true);
  expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
});

test('digit arrows tune VFO A by place value', async ({page}) => {
  await installRadio(page);
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  const dial = page.getByRole('button',{name:/VFO A: .* Hz, edytuj/});
  await dial.press('Enter');
  const editor = page.getByRole('textbox',{name:'Częstotliwość VFO A w Hz'});
  await editor.pressSequentially('007030000');
  await expect(editor).toHaveValue('007.030.000');
  await editor.press('End');
  await editor.press('ArrowUp');
  await expect(editor).toHaveValue('007.030.001');
  await editor.press('ArrowDown');
  await expect(editor).toHaveValue('007.030.000');
  await expect(page.getByRole('button',{name:/VFO B: .* Hz, edytuj/})).toBeVisible();
  expect(await page.evaluate(() => window.__catWire.filter(x => /^FA\d/.test(x)))).toEqual([]);
  await editor.press('Enter');
  await expect(dial).toHaveText('007.030.000');
  const box = (await dial.boundingBox())!;
  await dial.click({position:{x:box.width*4.5/11,y:box.height/2}});
  await editor.pressSequentially('1');
  await expect(editor).toHaveValue('007.130.000');
  await editor.press('Escape');
  await expect(dial).toHaveText('007.030.000');
  await dial.click({position:{x:1,y:2}});
  await editor.pressSequentially('007100700');
  await editor.press('Enter');
  for (const [direction, expected] of [['zwiększ','007.200.700'], ['zmniejsz','007.100.700'], ['zmniejsz','007.000.700']]) {
    await page.getByRole('button',{name:`VFO A: ${direction} o 100000 Hz`,exact:true}).click();
    await expect(page.getByRole('button',{name:/VFO A: .* Hz, edytuj/})).toHaveText(expected);
  }
});

test('dashboard CW shortcut follows the selected mode', async ({page}) => {
  await installRadio(page, {followVfoMode:true});
  await page.goto('/dashboard');
  const shortcut = page.getByRole('button',{name:'Telegrafia CW',exact:true});
  await expect(shortcut).toHaveCount(0);
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  for (const mode of ['LSB','CW-U','USB','CW-L','DATA-U']) {
    await page.getByRole('button',{name:mode,exact:true}).click();
    await expect(page.getByRole('button',{name:mode,exact:true})).toHaveAttribute('aria-pressed','true');
    if (mode.startsWith('CW-')) await expect(shortcut).toBeVisible();
    else await expect(shortcut).toHaveCount(0);
  }
});

test('dashboard follows confirmed CW and DATA, preserving the CW and QSO drafts', async ({page}) => {
  await installRadio(page, {followVfoMode:true});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  const mode = (name:string) => page.getByRole('button',{name,exact:true});
  await mode('CW-U').click();
  const cw = page.getByRole('region',{name:'Stanowisko CW'});
  const log = cw.getByRole('region',{name:'Dziennik CW'});
  await expect(cw.getByRole('button',{name:'Rozpocznij odbiór CW',exact:true})).toBeEnabled();
  await expect(cw.getByRole('button',{name:'Zatrzymaj odbiór CW',exact:true})).toBeDisabled();
  await expect(page.getByRole('heading',{name:'AF-FFT',exact:true})).toHaveCount(0);
  await cw.getByLabel('Wiadomość CW').fill('CQ');
  await cw.getByLabel('Wiadomość CW').press('Space');
  await expect(cw.getByLabel('Wiadomość CW')).toHaveValue('CQ ');
  await cw.getByLabel('Wiadomość CW').fill('CQ TEST');
  await log.getByLabel('Znak korespondenta').fill('SP1ABC');
  await log.getByLabel('RST nadany').fill('599');
  await mode('DATA-L').click();
  const data = page.getByRole('region',{name:'Stanowisko DATA'});
  await expect(cw).toHaveCount(0);
  await expect(data.getByRole('button',{name:'Wybór DATA'})).toHaveAttribute('aria-pressed','true');
  await expect(data.getByRole('heading', {name:'Odbiór FT8'})).toHaveCount(0);
  await data.getByRole('button',{name:'FT4'}).click();
  await data.getByRole('button',{name:'Nasłuch USB'}).click();
  await expect(data.getByRole('heading', {name:'Odbiór FT4'})).toBeVisible();
  for (const [width,height] of [[1366,768],[1470,830]]) {
    await page.setViewportSize({width,height});
    await expect(data.getByLabel('Plik WAV FT')).toHaveCount(0);
    await expect(data.getByRole('button',{name:'Start USB RX'})).toHaveCount(0);
    await expect(data.getByRole('heading', {name:'Odbiór FT4'})).toBeInViewport({ratio:1});
    const overflow = await page.locator('.desk-center').evaluate(el=>el.scrollHeight-el.clientHeight);
    expect(overflow).toBeLessThanOrEqual(1);
  }
  await mode('DATA-FM').click();
  await expect(page.getByRole('region',{name:'Stanowisko DATA'})).toHaveCount(0);
  await mode('CW-L').click();
  await expect(cw.getByLabel('Wiadomość CW')).toHaveValue('CQ TEST');
  await expect(log.getByLabel('RST nadany')).toHaveValue('599');
  await log.getByRole('button',{name:'Zapisz QSO'}).click();
  await expect(log.getByRole('row').filter({hasText:'SP1ABC'})).toContainText('CW-U');
  await mode('USB').click();
  await expect(page.getByRole('heading',{name:'AF-FFT',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.__catWire.filter(c=>/^(TX[12];|KY[1-9A];|BI1;)/.test(c)))).toEqual([]);
});

test('clicking the synthetic 742 Hz CW trace tunes VFO A and identifies the sending station', async ({page}) => {
  test.setTimeout(80000);
  const external:string[]=[];
  await page.context().route(/^https:\/\/www\.(?:qrz|qrzcq|hamqth)\.com\//, async route=>{
    external.push(route.request().url());
    await route.fulfill({contentType:'text/html',body:'<title>Profil testowy</title>'});
  });
  await installRadio(page, {followVfoMode:true});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(page.getByRole('button',{name:'CW-U',exact:true})).toBeEnabled();
  // Only CW entry can open this exact named fake input; CAT connected earlier.
  await installSyntheticAudio(page, [742]);
  await page.getByRole('button',{name:'Włącz odsłuch',exact:true}).click();
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  await expect(page.getByText('Dekoder nasłuchuje USB RX.', {exact:false})).toBeVisible({timeout:15000});
  expect(await page.evaluate(()=>Reflect.get(window,'fixtureCaptureCount'))).toBe(1);
  await page.evaluate(()=>Reflect.get(window,'fixtureVoice')(0.15));
  const trace = page.getByRole('button',{name:'Dostrój VFO do śladu CW'});
  await expect(trace).toBeEnabled({timeout:15000});
  const canvas = trace.locator('canvas');
  await canvas.scrollIntoViewIfNeeded();
  const fraction = (742 - 300) / (2500 - 300);
  await expect.poll(() => canvas.evaluate((el, fraction) => {
    const canvas = el as HTMLCanvasElement;
    const pixel = canvas.getContext('2d')!.getImageData(Math.round(canvas.width*fraction),1,1,1).data;
    return pixel[1];
  }, fraction)).toBeGreaterThan(100);
  const rect = await canvas.boundingBox();
  await trace.click({position:{x:Math.round(rect!.width*fraction)+Math.round(rect!.width*30/2200),y:1}});
  await expect.poll(()=>page.evaluate(()=>window.__catWire.filter(c=>/^FA[0-9]+;/.test(c)))).toEqual(['FA014074042;']);
  await expect(page.getByRole('button',{name:'VFO A: 14074042 Hz, edytuj'})).toBeVisible();
  await page.evaluate(()=>Reflect.get(window,'fixtureTone')(700));
  await expect(page.getByTestId('cw-residual')).toContainText('odchyłka od PITCH 0 Hz');
  await page.evaluate(()=>Reflect.get(window,'fixtureVoice')(0));
  await expect(page.getByText('Dekoder nasłuchuje USB RX.', {exact:false})).toBeVisible({timeout:15000});
  const wpm = 18;
  const {morse} = prepareCwWav('CQ SP2ABC DE SP1ZMO SP1ZMO K', wpm, 700);
  await page.evaluate(({morse,wpm})=>Reflect.get(window,'fixtureMorse')(morse,wpm), {morse,wpm});
  const station=page.locator('.cw-trace .station');
  await expect(station).toHaveText('SP1ZMO', {timeout:40000});
  await station.click();
  const senderProfiles=page.getByRole('dialog',{name:'Profile stacji SP1ZMO'});
  await expect(senderProfiles.getByRole('link')).toHaveCount(3);
  await expect(senderProfiles.getByRole('link',{name:/QRZ ·/})).toHaveAttribute('href','https://www.qrz.com/db/SP1ZMO');
  await expect(senderProfiles.getByRole('link',{name:/QRZCQ/})).toHaveAttribute('href','https://www.qrzcq.com/call/SP1ZMO');
  await senderProfiles.getByRole('button',{name:'Zamknij'}).click();
  const activity=page.getByRole('region',{name:'Aktywność CW'});
  const selectedBefore=await activity.locator('tbody tr.chosen').count();
  await activity.getByRole('button',{name:'Profile stacji SP2ABC',exact:true}).first().click();
  const receiverProfiles=page.getByRole('dialog',{name:'Profile stacji SP2ABC'});
  const hamQth=receiverProfiles.getByRole('link',{name:/HamQTH/});
  await expect(hamQth).toHaveAttribute('rel','noopener noreferrer');
  expect(external).toEqual([]);
  const popupPromise=page.waitForEvent('popup');
  await hamQth.click();
  const popup=await popupPromise;
  await expect(popup).toHaveURL('https://www.hamqth.com/SP2ABC');
  await popup.close();
  await receiverProfiles.getByRole('button',{name:'Zamknij'}).click();
  expect(await activity.locator('tbody tr.chosen').count()).toBe(selectedBefore);
  expect(await page.evaluate(()=>window.__catWire.filter(c=>/^FA[0-9]+;/.test(c)))).toEqual(['FA014074042;']);
  await expect(page.getByRole('button',{name:'Zatrzymaj odbiór CW'})).toBeEnabled();
  await page.getByRole('button',{name:'USB',exact:true}).click();
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  await expect(page.getByText('Dekoder nasłuchuje USB RX.', {exact:false})).toBeVisible();
  expect(await page.evaluate(()=>Reflect.get(window,'fixtureCaptureCount'))).toBe(1);
  expect(await page.evaluate(()=>window.__catWire.filter(c=>/^(TX[12];|KY[1-9A];|BI1;)/.test(c)))).toEqual([]);
});

test('CW copies live decoded signs and reports to a draft without TX or an automatic save', async ({page}) => {
  test.setTimeout(50000);
  await installRadio(page,{followVfoMode:true});
  await page.addInitScript(()=>localStorage.setItem('webdeck.device.station.callsign','SP1ZMO'));
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await installSyntheticAudio(page,[700]);
  await page.getByRole('button',{name:'Włącz odsłuch',exact:true}).click();
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  await expect(page.getByRole('button',{name:'Zatrzymaj odbiór CW',exact:true})).toBeEnabled({timeout:15000});
  const {morse}=prepareCwWav('SP1ZMO DE SP2ABC RST 5NN K',18,700);
  await page.evaluate(m=>Reflect.get(window,'fixtureMorse')(m,18),morse);
  const words = page.getByLabel('Tekst transmisji');
  await words.getByRole('button',{name:'SP2ABC',exact:true}).dblclick({timeout:20000});
  await words.getByRole('button',{name:'5NN',exact:true}).press('Enter',{timeout:20000});
  await expect(words.getByRole('button',{name:'SP1ZMO',exact:true})).toHaveCount(0);
  const log = page.getByRole('region',{name:'Dziennik CW'});
  await expect(log.getByLabel('Znak korespondenta')).toHaveValue('SP2ABC');
  await expect(log.getByLabel('RST odebrany')).toHaveValue('599');
  await expect(log.getByText('Zapisano QSO.')).toHaveCount(0);
  expect(await page.evaluate(()=>window.__catWire.filter(c=>/^(TX[12];|KY[1-9A];|BI1;)/.test(c)))).toEqual([]);
});

test('CW operator controls fit the dashboard at desktop sizes', async ({page},testInfo) => {
  await installRadio(page, {followVfoMode:true});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  const panel = page.getByRole('region',{name:'Stanowisko CW'});
  await panel.getByLabel('Wstaw skrót CW').selectOption('QTH');
  await expect(panel.getByLabel('Wiadomość CW')).toHaveValue(/QTH$/);
  await expect(panel).toBeVisible();
  const log = panel.getByRole('region',{name:'Dziennik CW'});
  await log.getByLabel('Znak korespondenta').fill('SP1ABC');
  await log.getByRole('button',{name:'Zapisz QSO'}).click();
  await expect(log.getByRole('row').filter({hasText:'SP1ABC'})).toBeVisible();
  for (const [width,height] of [[1470,830],[1280,720]]) {
    await page.setViewportSize({width,height});
    await page.screenshot({path:testInfo.outputPath('cw-'+width+'.png')});
    const qsoBox = await log.boundingBox();
    const activityBox = await panel.getByRole('region',{name:'Aktywność CW'}).boundingBox();
    expect(qsoBox!.y + qsoBox!.height).toBeLessThanOrEqual(activityBox!.y);
    const layout = await panel.evaluate(panel=>{
      const viewport = document.querySelector('.content')!.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      const clipped = [...panel.querySelectorAll('button,input,textarea,.cw-empty,.cw-log-history')].filter(el=>{
        if (!el.getClientRects().length) return false;
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return r.top < viewport.top || r.bottom > viewport.bottom+1 ||
          r.left < bounds.left-1 || r.right > bounds.right+1 || (!el.matches(':disabled') && !el.contains(hit));
      }).map(el=>el.getAttribute('aria-label')||el.textContent?.trim()||el.tagName);
      return {scroll:panel.scrollHeight,height:panel.clientHeight,clipped};
    });
    expect(layout.scroll).toBeLessThanOrEqual(layout.height+1);
    expect(layout.clipped).toEqual([]);
  }
  await panel.getByRole('button',{name:'Opcje CW'}).click();
  const options = page.getByRole('dialog',{name:'Opcje CW'});
  await expect(options.getByLabel('Ton odbioru')).toBeVisible();
  await options.getByRole('button',{name:'Zamknij'}).click();
  await expect(options).toBeHidden();
});

test('CW activity creates a QSO only after an operator reply and saves the observed contact', async ({page}) => {
  test.setTimeout(110000);
  await installRadio(page,{followVfoMode:true,cwKeyer:true});
  await page.addInitScript(() => localStorage.setItem('webdeck.device.station.callsign','SP1ZMO'));
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await installSyntheticAudio(page,[742]);
  await page.getByRole('button',{name:'Włącz odsłuch',exact:true}).click();
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  await expect(page.getByText('Dekoder nasłuchuje USB RX.',{exact:false})).toBeVisible({timeout:15000});
  const sendAudio = async (text:string) => {
    const {morse}=prepareCwWav(text,18,742);
    await page.evaluate(m=>Reflect.get(window,'fixtureMorse')(m,18),morse);
  };
  await sendAudio('CQ CQ DE SP2ABC SP2ABC K');
  const table=page.getByRole('region',{name:'Aktywność CW'});
  const row=table.getByRole('row').filter({has:page.getByRole('button',{name:'Pokaż ślad SP2ABC',exact:true})}).first();
  const reply=row.getByRole('button',{name:'Odpowiedz'});
  await expect(reply).toBeEnabled({timeout:40000});
  await row.getByRole('button',{name:'Dodaj do kolejki'}).or(row.getByTitle('Dodaj do kolejki')).first().click();
  const bar=page.getByRole('region',{name:'Dziennik CW'});
  await expect(bar.getByLabel('Znak korespondenta')).toHaveValue('');
  expect(await page.evaluate(()=>window.__catWire.includes('KYA;'))).toBe(false);
  await reply.click();
  await expect(bar.getByLabel('Znak korespondenta')).toHaveValue('SP2ABC',{timeout:15000});
  expect(await page.evaluate(()=>window.__catWire.filter(c=>c==='KYA;' || c.startsWith('KM5SP')))).toEqual(['KM5SP2ABC DE SP1ZMO K};','KYA;']);
  const target=await page.evaluate(()=>Number(window.__catWire.findLast(c=>/^FA\d+;$/.test(c))?.slice(2,-1)));
  expect(Math.abs(target-14074042)).toBeLessThan(12);
  await expect(bar).toContainText((target/1e6).toFixed(6));
  // A counterpart starts after our call ends and the radio confirms RX.
  await expect(page.getByText('Radio potwierdziło RX po wywołaniu.',{exact:false})).toBeVisible({timeout:30000});
  await page.evaluate(()=>Reflect.get(window,'fixtureTone')(700));
  await sendAudio('SP1ZMO DE SP2ABC RST 5NN K');
  await expect(bar.getByLabel('RST odebrany')).toHaveValue('599',{timeout:45000});
  await bar.getByRole('button',{name:'Zapisz QSO'}).click();
  await expect(bar.getByRole('row')).toContainText('SP2ABC');
  await expect(table.getByText('Zrobiony').first()).toBeVisible();
});

test('band-limited receiver noise produces no CW text or activity', async ({page})=>{
  test.setTimeout(40000);
  await installRadio(page,{followVfoMode:true});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await installSyntheticAudio(page,[]);
  await page.getByRole('button',{name:'Włącz odsłuch',exact:true}).click();
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  await expect(page.getByText('Dekoder nasłuchuje USB RX.',{exact:false})).toBeVisible({timeout:15000});
  await page.evaluate(()=>Reflect.get(window,'fixtureReceiverNoise')());
  await expect(page.getByText(/Przetworzono (1[3-9]|[2-9][0-9]) s/)).toBeVisible();
  await expect(page.getByText('Brak odebranych znaków CW')).toBeVisible();
  await expect(page.getByRole('region',{name:'Aktywność CW'})).toContainText('Oczekiwanie na sygnały CW');
});

test('wide CW waterfall tunes a USB audio tone above 3 kHz', async ({page})=>{
  await installRadio(page,{followVfoMode:true});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await installSyntheticAudio(page,[3242]);
  await page.getByRole('button',{name:'Włącz odsłuch',exact:true}).click();
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  await expect(page.getByText('Dekoder nasłuchuje USB RX.',{exact:false})).toBeVisible({timeout:15000});
  const range=page.getByLabel('Zakres wodospadu CW');
  await range.selectOption('4000');
  await page.evaluate(()=>Reflect.get(window,'fixtureVoice')(0.15));
  const trace=page.getByRole('button',{name:'Dostrój VFO do śladu CW'});
  const canvas=trace.locator('canvas');
  await expect(trace).toBeEnabled();
  await canvas.scrollIntoViewIfNeeded();
  const fraction=(3242-300)/(4000-300);
  await expect.poll(()=>canvas.evaluate((el,f)=>{const c=el as HTMLCanvasElement;return c.getContext('2d')!.getImageData(Math.round(c.width*f),16,1,1).data[1]},fraction)).toBeGreaterThan(100);
  const rect=(await canvas.boundingBox())!;
  await trace.click({position:{x:Math.round(rect.width*fraction),y:1}});
  await expect.poll(()=>page.evaluate(()=>window.__catWire.filter(c=>/^FA[0-9]+;/.test(c)))).toEqual(['FA014076542;']);
  expect(await page.evaluate(()=>window.__catWire.includes('KYA;'))).toBe(false);
});

test('CW receive envelope measures keyed USB audio on the dashboard and the full CW view', async ({page})=>{
  await installRadio(page,{followVfoMode:true});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await installSyntheticAudio(page,[700]);
  await page.getByRole('button',{name:'Włącz odsłuch',exact:true}).click();
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  const figure = page.locator('figure').filter({hasText:'Obwiednia RX'});
  await expect(figure).toContainText('PITCH 700 Hz',{timeout:15000});
  const level = async () => {
    const raw = await figure.locator('span').innerText();
    return raw.includes('≤') ? -80 : Number.parseInt(raw,10);
  };
  await expect.poll(level).toBe(-80);
  await page.evaluate(()=>Reflect.get(window,'fixtureVoice')(.25));
  await expect.poll(level).toBeGreaterThan(-25);
  const canvas = figure.locator('canvas');
  await expect.poll(()=>canvas.evaluate(el=>{
    const canvas=el as HTMLCanvasElement;
    const pixels=canvas.getContext('2d')!.getImageData(canvas.width-8,0,8,canvas.height/2).data;
    for(let i=0;i<pixels.length;i+=4) if(pixels[i+1]>180 && pixels[i]<150) return true;
    return false;
  })).toBe(true);
  await page.evaluate(()=>Reflect.get(window,'fixtureVoice')(0));
  await expect.poll(level).toBe(-80);
  await page.getByRole('button',{name:'Telegrafia CW',exact:true}).click();
  await expect(figure).toContainText('PITCH 700 Hz');
  await page.getByRole('button',{name:'Zatrzymaj odbiór CW'}).click();
  await expect(figure).toContainText('Brak pomiaru');
  expect(await page.evaluate(()=>window.__catWire.filter(c=>/^(TX[12];|KYA;|BI1;)$/.test(c)))).toEqual([]);
});

test('band scales tune their VFO with readback and stay disabled without RX permission', async ({page}) => {
  await installRadio(page);
  await page.goto('/dashboard');
  const a = page.getByRole('slider', {name:'Strojenie paskiem VFO A', exact:true});
  const b = page.getByRole('slider', {name:'Strojenie paskiem VFO B', exact:true});
  await expect(a).toHaveCount(0);
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(a).toBeEnabled();
  for (const [slider, prefix] of [[a, 'FA'], [b, 'FB']] as const) {
    const before = await page.evaluate(() => window.__catWire.filter(x => /^(FA|FB)\d/.test(x)).length);
    const min = Number(await slider.getAttribute('min'));
    const max = Number(await slider.getAttribute('max'));
    const box = (await slider.boundingBox())!;
    await slider.click({position:{x:box.width*0.7,y:box.height/2}});
    await expect.poll(async () => page.evaluate(() => window.__catWire.filter(x => /^(FA|FB)\d/.test(x)).length)).toBe(before+1);
    const command = await page.evaluate(() => window.__catWire.filter(x => /^(FA|FB)\d/.test(x)).at(-1)!);
    expect(command.startsWith(prefix)).toBe(true);
    expect(Math.abs(Number(command.slice(2,-1)) - (min+(max-min)*0.7))).toBeLessThan((max-min)*0.03);
    await expect(slider).toBeEnabled();
    await expect(slider).toHaveValue(String(Number(command.slice(2,-1))));
  }
  await b.focus();
  const previous = Number(await b.inputValue());
  await b.press('ArrowRight');
  await expect(b).toHaveValue(String(previous+1));
  expect(await page.evaluate(() => window.__catWire.includes('TX1;'))).toBe(false);
});


test('band scale cannot retune when native VOX is on', async ({page}) => {
  await installRadio(page, {vox:true});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(page.getByRole('slider',{name:'Strojenie paskiem VFO A',exact:true})).toBeDisabled();
  await expect(page.getByRole('slider',{name:'Strojenie paskiem VFO B',exact:true})).toBeDisabled();
  expect(await page.evaluate(() => window.__catWire.filter(x => /^(FA|FB)\d/.test(x)))).toEqual([]);
});

test('propagation replaces the globe with timestamped NOAA observations and keeps last data after refresh failure', async ({page}) => {
  await installRadio(page);
  let fail = false;
  const time = new Date(Date.now()-3600000).toISOString().slice(0,19);
  await page.route('https://services.swpc.noaa.gov/**', async route => {
    if (fail) return route.fulfill({status:503,body:'unavailable'});
    const data = route.request().url().includes('f107')
      ? [{time_tag:time,frequency:2800,flux:114}]
      : [{time_tag:time,Kp:5,a_running:48}];
    await route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto('/dashboard');
  const panel = page.getByRole('region',{name:'Propagacja i warunki jonosferyczne'});
  await expect(panel).toContainText('114');
  await expect(panel).toContainText('5.00');
  await expect(panel).toContainText('UTC');
  await expect(panel).toContainText('Burza geomagnetyczna');
  await expect(panel.getByRole('img',{name:/Globus/})).toHaveCount(0);
  fail = true;
  await panel.getByRole('button',{name:'Odśwież',exact:true}).click();
  await expect(panel.getByRole('status')).toContainText('ostatnie odebrane');
  await expect(panel).toContainText('114');
  expect(await page.evaluate(() => window.__catOpens)).toBe(0);
});

test('repair: memory drafts and imported proposals survive settings without radio replay', async ({page}) => {
  test.setTimeout(60000);
  await installRadio(page);
  await page.goto('/memory');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(page.getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Odczytaj z radia',exact:true}).click();
  await expect(page.getByText(/Odczyt zakończony\. 99\/99/)).toBeVisible({timeout:30000});
  for (const [index,name] of [[0,'DRAFTONE'],[1,'DRAFTTWO']] as const) {
    await page.locator('.edit-hint').nth(index).click();
    await page.getByLabel('Nazwa',{exact:true}).fill(name);
    await page.getByRole('button',{name:'Zachowaj szkic',exact:true}).scrollIntoViewIfNeeded();
    await page.getByRole('button',{name:'Zachowaj szkic',exact:true}).click();
  }
  await expect(page.locator('.ds-badge.local')).toHaveText('2 SZKICE LOKALNE');
  await page.getByLabel('Plik pamięci',{exact:true}).setInputFiles({name:'proposals.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({schema:'ft991a-webdeck-memory',version:1,channels:[{number:3,status:'read',name:'FROMFILE',frequencyHz:145550000,mode:'FM'}]}))});
  await expect(page.getByText('proposals.json',{exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Ustawienia',exact:true}).click();
  await page.getByRole('dialog',{name:'Ustawienia',exact:true}).getByRole('button',{name:'Zamknij',exact:true}).click();
  await expect(page.locator('.ds-badge.local')).toHaveText('2 SZKICE LOKALNE');
  await expect(page.getByText('proposals.json',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Rozłącz',exact:true}).click();
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(page.getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Zapisz w radiu (2)',exact:true})).toBeDisabled();
  expect((await page.evaluate(() => window.__catWire)).filter(command=>/^MT\d{3}[^;]/.test(command))).toEqual([]);
  await page.getByRole('button',{name:'Odczytaj z radia',exact:true}).click();
  await expect(page.getByText(/Odczyt zakończony\. 99\/99/)).toBeVisible({timeout:30000});
  await expect(page.getByRole('button',{name:'Zapisz w radiu (2)',exact:true})).toBeDisabled();
  for (const [index,name] of [[0,'DRAFTONE'],[1,'DRAFTTWO']] as const) {
    await page.locator('.edit-hint').nth(index).click();
    await expect(page.getByLabel('Nazwa',{exact:true})).toHaveValue(name);
    await page.getByRole('button',{name:'Zachowaj szkic',exact:true}).click();
  }
  await expect(page.getByRole('button',{name:'Zapisz w radiu (2)',exact:true})).toBeEnabled();
  expect((await page.evaluate(() => window.__catWire)).filter(command=>/^MT\d{3}[^;]/.test(command))).toEqual([]);
});

test('VFO and MEM keep meter position and align both dials',async({page})=>{
  await installRadio(page,{grantPort:true,emptySlot:'002'});
  await page.setViewportSize({width:1470,height:830});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  const header = page.locator('.vfo-heading');
  const mem = header.getByRole('button',{name:'MEM',exact:true});
  await expect(mem).toBeEnabled();
  const dials=page.locator('.frequency-trigger');
  const first=await dials.nth(0).boundingBox(),second=await dials.nth(1).boundingBox();
  expect(first!.width).toBeCloseTo(second!.width,0);
  expect(first!.y).toBeCloseTo(second!.y,0);
  const meter=page.locator('.meter-panel');
  const before=await meter.boundingBox();
  const actions=await page.locator('.vfo-card .frequency-actions').boundingBox();
  const gap = before!.y - actions!.y - actions!.height;
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(16);
  await mem.click();
  const channels=page.getByRole('group',{name:'Kanały pamięci'});
  await expect(channels.getByRole('button').first()).toContainText('001');
  await expect.poll(()=>channels.getByRole('button').count(),{timeout:20000}).toBeGreaterThanOrEqual(24);
  const clipped=await channels.getByRole('button').evaluateAll(rows=>rows.filter(row=>{
    const box=row.getBoundingClientRect();
    return [...row.children].some(child=>child.getBoundingClientRect().bottom>box.bottom);
  }).length);
  expect(clipped).toBe(0);
  await page.screenshot({path:'output/playwright/memory-layout-120.png'});
  const buttons=channels.getByRole('button');
  expect((await buttons.nth(1).boundingBox())!.x).toBeGreaterThan((await buttons.first().boundingBox())!.x);
  expect((await meter.boundingBox())!.y).toBeCloseTo(before!.y,0);
  const counter=page.locator('.memory-count');
  await expect(counter).toHaveText('Kanał 1 z 98',{timeout:30000});
  await channels.getByRole('button',{name:/003 SIMPLEX/}).click();
  await expect(counter).toHaveText('Kanał 2 z 98');
  await page.getByRole('searchbox',{name:'Szukaj kanałów pamięci'}).fill('001');
  await expect(counter).toHaveText('Kanał poza filtrem · Pasujące: 1 · Wszystkie: 98');
  const next=page.getByRole('button',{name:'Następny zapisany kanał',exact:true});
  const previous=page.getByRole('button',{name:'Poprzedni zapisany kanał',exact:true});
  await next.click();
  const filter=page.getByRole('searchbox',{name:'Szukaj kanałów pamięci'});
  await expect(counter).toHaveText('W filtrze 1 z 1 · Wszystkie: 98');
  await expect(filter).toHaveValue('001');
  await expect(next).toBeDisabled();
  await filter.fill('NO MATCH');
  await expect(previous).toBeDisabled();
  await expect(counter).toHaveText('Brak wyników · Wszystkie: 98');
  await filter.fill('0');
  await channels.getByRole('button',{name:/050 SIMPLEX/}).click();
  async function checkStep(button:typeof next, start:number, number:string) {
    await channels.evaluate((list,offset)=>{list.scrollTop=offset;},start);
    await button.click();
    const marked=channels.locator('[aria-current="true"]');
    await expect(marked).toContainText(number);
    await expect.poll(()=>marked.evaluate(row=>{
      const list=row.parentElement!;
      const top=list.getBoundingClientRect().top+list.clientTop;
      const bounds=row.getBoundingClientRect();
      return bounds.top>=top-1 && bounds.bottom<=top+list.clientHeight+1;
    })).toBe(true);
    expect(await page.evaluate(()=>window.scrollY)).toBe(0);
    expect((await meter.boundingBox())!.y).toBeCloseTo(before!.y,0);
  }
  await checkStep(next,0,'051');
  await checkStep(previous,10000,'050');
  await filter.fill('7');
  await checkStep(next,0,'057');
  await checkStep(previous,10000,'047');
  await expect(filter).toHaveValue('7');
  await expect(counter).toHaveText('W filtrze 5 z 19 · Wszystkie: 98');
  await filter.fill('');
  await expect(counter).toHaveText('Kanał 46 z 98');
  await header.getByRole('button',{name:'VFO',exact:true}).click();
  await expect(dials.first()).toBeVisible();
  expect((await meter.boundingBox())!.y).toBeCloseTo(before!.y,0);
});

for (const scenario of [{mode:'FT4',stop:false,split:true},{mode:'FT8',stop:false,split:true},{mode:'FT4',stop:false},{mode:'FT8',stop:false},{mode:'FT4',stop:true},{mode:'FT8',stop:false,selectionOnly:true}] as const) {
test(`named synthetic USB ${scenario.mode} ${'split' in scenario ? 'split frame uses B and returns to RX' : 'crowded' in scenario ? 'audit weak reply schedules RR73 end to end' : 'selectionOnly' in scenario ? 'selection confirms readiness without TX' : scenario.stop ? 'contact honors STOP before its slot' : 'contact answers only the selected station and exports one QSO'}`, async ({page},testInfo) => {
  const {mode,stop}=scenario;
  const period=mode==='FT8'?15000:7500;
  const crowded='crowded' in scenario;
  test.setTimeout(14*period+25000);
  const cpu=crowded?await page.context().newCDPSession(page):undefined;
  if(cpu) await cpu.send('Emulation.setCPUThrottlingRate',{rate:2});
  const split = 'split' in scenario;
  await installRadio(page, {followVfoMode:true, ftUsbTx:true, ...(split ? {txVfo:'FT1;',splitMode:'C'} : {})});
  if(!split) await page.route('**/__test/ftx-tx-decoder.js',route=>route.fulfill({contentType:'text/javascript',body:`import {createFtxCodec} from '/ftx/codec.js';const codec=await createFtxCodec();self.postMessage({fixtureReady:true});self.onmessage=({data})=>{try{const rows=codec.decode(data.mode,new Float32Array(data.pcm));self.postMessage({fixtureTx:true,id:data.id,rows});}catch(error){self.postMessage({fixtureTx:true,id:data.id,error:error instanceof Error?error.message:'TX fixture decode failed'});}};`}));
  let auditPcmBase64='';
  if(crowded) {
  } else {
    await page.route('**/test-live-ft.wav', route => route.fulfill({
      path:'tests/fixtures/ftx/'+mode.toLowerCase()+'-wsjt-multi.wav', contentType:'audio/wav'
    }));
  }
  await page.addInitScript(({mode,period,split,crowded,auditPcmBase64}) => {
    localStorage.setItem('webdeck.device.station.callsign',crowded?'HK4LGH':'N0ABC');
    localStorage.setItem('webdeck.device.station.locator','JO94AA');
    if (split) localStorage.setItem('webdeck.device.tx.output','ft-radio-tx');
    const Native = window.AudioContext;
    const silent = () => new Native({sinkId:{type:'none'}, sampleRate:48000} as unknown as AudioContextOptions);
    const captures:Float32Array[][] = [];
    const starts:number[]=[];
    Object.defineProperty(window,'__ftStarts',{value:starts});
    const txPayloads:string[][]=[];
    Object.defineProperty(window,'__ftTxPayloads',{value:txPayloads});
    let cqStopped=false;
    const priorities:boolean[]=[];
    Object.defineProperty(window,'__ftPriorities',{value:priorities});
    const fakeReplies:string[]=[];
    Object.defineProperty(window,'__ftFakeReplies',{value:fakeReplies});
    const replyStarts=new WeakMap<Worker,number>();
    Object.defineProperty(window,'__ftE2Ems',{value:[]});
    Object.defineProperty(window,'__ftDecodePlanMs',{value:[]});
    const inputStats:{length:number;first:number;last:number}[]=[];
    Object.defineProperty(window,'__ftInputStats',{value:inputStats});
    const activeInputs:{pcm:Int16Array;rate:number;hz?:number;priority:boolean}[]=[];
    Object.defineProperty(window,'__ftActiveInputs',{value:activeInputs});
    const submittedInputs:{utc:number;at:number;expected?:number;priority:boolean}[]=[];
    Object.defineProperty(window,'__ftSubmittedInputs',{value:submittedInputs});
    const activeRows:{rows:{text:string;hz:number}[];slots:number;utc?:number}[]=[];
    const replyHzs:number[]=[];
    const auditBytes=Uint8Array.from(atob(auditPcmBase64),character=>character.charCodeAt(0));
    const auditSamples=new Int16Array(auditBytes.buffer);
    let expectedReplySlot:number|undefined;
    Object.defineProperty(window,'__ftExpectedReplySlot',{get:()=>expectedReplySlot});
    Object.defineProperty(window,'__ftReplyHzs',{value:replyHzs});
    Object.defineProperty(window,'__ftActiveRows',{value:activeRows});
    const workerErrors:string[]=[];
    Object.defineProperty(window,'__ftWorkerErrors',{value:workerErrors});
    let activeReplyStarted:number|undefined;
    let txDecoder:Worker|undefined,txSequence=0,exchangePhase:'grid'|'report'|'final'='grid',auditScheduled=false;
    const txStartUtc:number[]=[];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(...args: [message: {mode?:string; pcm?:unknown; rate?:number; replyPriority?:boolean; replyHz?:number} | undefined, transfer?: Transferable[] | StructuredSerializeOptions]) {
      const [message]=args;
      let forwarded=args;
      if (message?.mode===mode && message.pcm instanceof Int16Array) {
        const submittedAt=Date.now();
        const nextSlot=Math.ceil(submittedAt/period)*period;
        submittedInputs.push({utc:nextSlot,at:submittedAt,expected:expectedReplySlot,priority:message.replyPriority===true});
        priorities.push(message.replyPriority===true);
        if(crowded || mode==='FT4') {
          const first=message.pcm.findIndex(value=>value!==0),last=message.pcm.findLastIndex(value=>value!==0);
          inputStats.push({length:message.pcm.length,first,last});
          activeInputs.push({pcm:message.pcm.slice(),rate:message.rate??48000,hz:message.replyHz,priority:message.replyPriority===true});
          if(message.replyPriority===true) replyHzs.push(message.replyHz??NaN);
        }
        if(crowded && message.replyPriority===true) {activeReplyStarted=performance.now();replyStarts.set(this,activeReplyStarted);}
      }
      Reflect.apply(post,this,forwarded);
    };
    const onmessage=Object.getOwnPropertyDescriptor(Worker.prototype,'onmessage');
    if(onmessage?.get && onmessage.set) Object.defineProperty(Worker.prototype,'onmessage',{
      configurable:true,enumerable:onmessage.enumerable,get(){return onmessage.get!.call(this);},
      set(handler:((event:MessageEvent)=>void)|null){
        if(typeof handler!=='function'){onmessage.set!.call(this,handler);return;}
        const worker=this as Worker;
        onmessage.set!.call(worker,function(event:MessageEvent){
          const result=event.data as {rows?:{text:string}[]};
          if((event.data as {error?:string}).error) workerErrors.push((event.data as {error:string}).error);
          if((crowded || mode==='FT4')&&result.rows&&!(event.data as {fixtureTx?:boolean}).fixtureTx) {
            const submitted=submittedInputs.shift();
            activeRows.push({rows:result.rows as {text:string;hz:number}[],slots:(event.data as {slots:number}).slots,utc:submitted?.utc});
          }
          const hasAuditReply=crowded && result.rows?.some(row=>row.text==='HK4LGH AK4XT R-01');
          const started=hasAuditReply?replyStarts.get(worker):undefined;
          handler.call(worker,event);
          if(crowded)Reflect.set(window,'__ftWorkerMessages',Number(Reflect.get(window,'__ftWorkerMessages')??0)+1);
          if(started!==undefined){(Reflect.get(window,'__ftDecodePlanMs') as number[]).push(performance.now()-started);replyStarts.delete(worker);}
        });
      }
    });

    let pcmTapUrl='';
    let incoming:AudioContext, radioRx:MediaStreamAudioDestinationNode, cq:AudioBufferSourceNode;
    const codecUrl = '/ftx/codec.js';
    type Codec = {
      encode(mode:string, text:string, hz:number): Float32Array<ArrayBuffer>;
      decode(mode:string, pcm:Float32Array, replyPriority?:boolean, replyHz?:number): {text:string;hz:number}[];
    };
    let codec:Codec;
    function answer(slot:number, text:string, hz:number) {
      fakeReplies.push(text+'@'+slot);
      const samples=codec.encode(mode,text,hz);
      const source=incoming.createBufferSource();
      source.buffer=new AudioBuffer({numberOfChannels:1,sampleRate:12000,length:samples.length});
      source.buffer.copyToChannel(samples,0);
      source.connect(radioRx);
      source.start(incoming.currentTime+(slot+500-Date.now())/1000);
    }
    function answerAudit(slot:number) {
      fakeReplies.push('audit-rx-pcm@'+slot);
      const source=incoming.createBufferSource(),audio=new AudioBuffer({numberOfChannels:1,sampleRate:12000,length:auditSamples.length});
      const pcm=new Float32Array(auditSamples.length);
      for(let index=0;index<pcm.length;index++)pcm[index]=auditSamples[index]!/32768;
      audio.copyToChannel(pcm,0);source.buffer=audio;source.connect(radioRx);
      source.start(incoming.currentTime+(slot-Date.now())/1000);
    }
    function startTxDecoder() {
      if(txDecoder)return;
      txDecoder=new Worker('/__test/ftx-tx-decoder.js',{type:'module'});
      txDecoder.addEventListener('error',event=>workerErrors.push('TX fixture worker: '+event.message));
      txDecoder.addEventListener('message',event=>{
        const result=event.data as {fixtureReady?:boolean;fixtureTx?:boolean;id:number;rows?:{text:string}[];error?:string};
        if(result.fixtureReady){Reflect.set(window,'__ftTxWorkerReady',true);return;}
        if(result.fixtureTx!==true)return;
        if(result.error){workerErrors.push(result.error);return;}
        const sent=[...new Set((result.rows??[]).map(row=>row.text))];
        txPayloads[result.id]=sent;
        const slot=Math.floor(txStartUtc[result.id]!/period)*period+period;
        const message=sent[0]??'',lastToken=message.split(/\s+/).at(-1)??'';
        if(crowded&&!auditScheduled&&/^AK4XT HK4LGH [+-]\d{2}$/.test(message)){
          auditScheduled=true;cqStopped=true;cq.stop();expectedReplySlot=slot;
          fakeReplies.push('waiting-audit-rx@'+slot);answerAudit(slot);
        }else if(!crowded&&exchangePhase==='grid'&&/^[A-R]{2}\d{2}$/.test(lastToken)){
          exchangePhase='report';answer(slot,'N0ABC W9XYZ -12',1790);answer(slot,'N0ABC K1ABC -23',870);
        }else if(!crowded&&exchangePhase==='report'&&/^R[+-]\d{2}$/.test(lastToken)){
          exchangePhase='final';answer(slot,'N0ABC W9XYZ RR73',1790);answer(slot,'N0ABC K1ABC 73',870);
        }
      });
    }
    Object.defineProperty(window,'__ftCaptured',{value:()=>{
      return captures.map(blocks=>{
        // Decode the final USB sink samples after the real TX gate and gain.
        const rendered=new Float32Array(blocks.length*2048);
        blocks.forEach((block,index)=>rendered.set(block,index*2048));
        const first=rendered.findIndex(value=>Math.abs(value)>0.001);
        const pcm=new Float32Array(period*12);
        for(let i=0;first>=0 && i<(mode==='FT8'?151680:60480) && first+i*4<rendered.length;i++)
          pcm[6000+i]=rendered[first+i*4];
        return codec.decode(mode,pcm).map(row=>row.text);
      });
    }});
    Object.defineProperty(window,'__ftCaptureStats',{value:()=>captures.map(blocks=>({blocks:blocks.length,samples:blocks.length*2048,first:blocks[0]?.findIndex(value=>Math.abs(value)>0.001)??-1,last:blocks.at(-1)?.findLastIndex(value=>Math.abs(value)>0.001)??-1}))});
    Object.defineProperty(window,'AudioContext',{configurable:true,value:function (options?:AudioContextOptions & {sinkId?:string}) {
      const ctx=silent();
      let sink=options?.sinkId ?? 'silent-ft';
      Object.defineProperties(ctx,{ sinkId:{get:()=>sink},setSinkId:{value:async(id:string)=>{
        if (!['silent-ft','ft-radio-tx'].includes(id)) throw Error('Unexpected non-silent sink');
        sink=id;
      }},getOutputTimestamp:{value:()=>({contextTime:ctx.currentTime,performanceTime:performance.now()})}});
      const addModule=ctx.audioWorklet.addModule.bind(ctx.audioWorklet);
      ctx.audioWorklet.addModule=async(...args)=>{
        if(String(args[0]).includes('pcm-tap')) pcmTapUrl=String(args[0]);
        if(!split && sink==='ft-radio-tx') await addModule(pcmTapUrl);
        return addModule(...args);
      };
      const createGain=ctx.createGain.bind(ctx);
      ctx.createGain=()=>{
        const gain=createGain();
        if(!split && sink==='ft-radio-tx'){
          const blocks:Float32Array[]=[];
          captures.push(blocks);
          const recorder=new AudioWorkletNode(ctx,'ft991a-pcm-tap');
          recorder.port.onmessage=e=>{
            blocks.push(Float32Array.from(e.data.pcm as Int16Array,x=>x/32768));
            recorder.port.postMessage('ack');
          };
          gain.connect(recorder);
          recorder.connect(ctx.destination);
        }
        return gain;
      };
      const createSource=ctx.createBufferSource.bind(ctx);
      ctx.createBufferSource=()=>{
        const node=createSource(), start=node.start.bind(node);
        node.start=(when=0,offset=0,...duration:[]|[number])=>{
          start(when,offset,...duration);
          if(sink!=='ft-radio-tx') return;
          const startUtc=Date.now()+(when-ctx.currentTime)*1000;
          starts.push(startUtc);
          const samples=new Float32Array(period*12), rendered=node.buffer?.getChannelData(0);
          if(rendered) samples.set(rendered.subarray(0,samples.length-6000),6000);
          if(crowded&&captures.length===2&&activeReplyStarted!==undefined){(Reflect.get(window,'__ftE2Ems') as number[]).push(performance.now()-activeReplyStarted);activeReplyStarted=undefined;}
          if (split) return;
          const id=txSequence++;
          txPayloads[id]=[];txStartUtc[id]=startUtc;
          const transferable=samples.slice();
          txDecoder?.postMessage({fixtureTx:true,id,mode,pcm:transferable.buffer},[transferable.buffer]);
        };
        return node;
      };
      return ctx;
    }});
    Object.setPrototypeOf(window.AudioContext.prototype, Native.prototype);
    const devices = Object.assign(new EventTarget(), {
      enumerateDevices:async()=>[
        {kind:'audioinput',label:'Synthetic radio RX',deviceId:'ft-rx',groupId:'radio'},
        {kind:'audiooutput',label:'Silent playback',deviceId:'silent-ft',groupId:'operator'},
        {kind:'audiooutput',label:'USB Audio CODEC test sink',deviceId:'ft-radio-tx',groupId:'radio'}
      ],
      async getUserMedia(constraints:MediaStreamConstraints) {
        if (JSON.stringify((constraints.audio as MediaTrackConstraints).deviceId)!=='{"exact":"ft-rx"}') throw Error('Unexpected capture');
        codec=await (await import(/* @vite-ignore */ codecUrl)).createFtxCodec();
        startTxDecoder();
        if(crowded || mode==='FT4') Reflect.set(window,'__ftDiagnosticDecode',()=>activeInputs.map(input=>{
          const sampleCount=period*12, ratio=input.rate/12000, available=Math.min(sampleCount*ratio,input.pcm.length), samples=new Float32Array(sampleCount);
          for(let i=0;i<samples.length&&i*ratio<available;i++){
            const lo=i*ratio,hi=Math.min((i+1)*ratio,available);let sum=0;
            for(let k=Math.floor(lo);k<hi;k++)sum+=input.pcm[k]!*(Math.min(k+1,hi)-Math.max(k,lo));
            samples[i]=sum/(ratio*32768);
          }
          return {hz:input.hz,priority:input.priority,rows:codec.decode(mode,samples,input.priority,input.hz)};
        }));
        const ctx=incoming=silent();
        const target=radioRx=ctx.createMediaStreamDestination();
        const source=cq=ctx.createBufferSource();
        if(crowded){
          const initial=new Float32Array(period*12), signal=codec.encode(mode,'HK4LGH AK4XT FN42',804.6875);
          initial.set(signal);
          source.buffer=new AudioBuffer({numberOfChannels:1,sampleRate:12000,length:initial.length});
          source.buffer.copyToChannel(initial,0);
          Reflect.set(window,'fixtureStopCq',()=>cq.stop());
        }else source.buffer = await ctx.decodeAudioData(await (await fetch('/test-live-ft.wav')).arrayBuffer());
        source.loop = true;
        source.connect(target);
        await ctx.resume();
        source.start(ctx.currentTime + (period - Date.now()%period)/1000);
        const track = target.stream.getAudioTracks()[0];
        const stop = track.stop.bind(track);
        track.getSettings = ()=>({deviceId:'ft-rx'});
        track.stop = ()=>{stop(); void ctx.close();};
        return target.stream;
      }
    });
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:devices});
  }, {mode,period,split,crowded,auditPcmBase64});
  if (split) {
    await page.goto('/dashboard');
    await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
    await page.getByRole('button',{name:'TX FT4 / FT8'}).click();
    await page.getByRole('button',{name:mode,exact:true}).click();
    await expect(page.getByRole('button',{name:'Nasłuch USB'})).toHaveCount(0);
    await page.getByLabel('Wiadomość '+mode).fill('CQ N0ABC JO94');
    await page.getByRole('button',{name:'Nadaj jedną ramkę '+mode+' na B'}).click();
    await expect(page.getByRole('status').filter({hasText:'Wysłano ramkę '+mode})).toBeVisible({timeout:40000});
    const wire = await page.evaluate(()=>window.__catWire);
    expect(wire.filter(c=>c==='TX1;' || c==='TX0;')).toEqual(['TX1;','TX0;']);
    expect(wire.some(c=>/^MD0[^;]|^FA[0-9]/.test(c))).toBe(false);
    return;
  }
  await page.goto('/');
  await page.getByRole('link',{name:'Ustawienia',exact:true}).first().click();
  await openSettingsSection(page, 'Audio');
  await page.getByRole('button',{name:'Odśwież urządzenia audio',exact:true}).click();
  await page.getByLabel('Wejście USB RX radia',{exact:true}).selectOption('ft-rx');
  await page.getByLabel('Wyjście odsłuchu operatora',{exact:true}).selectOption('silent-ft');
  await page.getByRole('button',{name:'Uruchom odbiór RX',exact:true}).click();
  await expect(page.locator('.audio-badge.running')).toBeVisible();
  await page.getByRole('dialog',{name:'Ustawienia'}).getByRole('button',{name:'Zamknij',exact:true}).click();
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'DATA-U',exact:true}).click();
  const panel = page.getByRole('region',{name:'Stanowisko DATA'});
  await panel.getByRole('button',{name:mode,exact:true}).click();
  await panel.getByRole('button',{name:mode==='FT8' ? 'Nasłuch USB' : 'Pojedyncze QSO',exact:true}).click();
  await expect(panel.getByRole('status').filter({hasText:'MHz'})).toContainText(mode==='FT4' ? '14.080000 MHz' : '14.074000 MHz');
  await expect(panel.getByLabel('Własny znak FT')).toHaveCount(0);
  const liveMessages=crowded?['HK4LGH AK4XT FN42']:['CQ K1ABC FN42','CQ W9XYZ EN37'];
  for (const message of liveMessages) {
    await expect(panel.getByRole('row').filter({hasText:message}).first()).toBeVisible({timeout:3*period+8000});
  }
  expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);

  if ('selectionOnly' in scenario) {
    await panel.getByRole('button',{name:'Wybierz W9XYZ',exact:true}).first().click();
    await expect(panel.getByRole('button',{name:'Wybrano W9XYZ',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(panel.getByRole('status').filter({hasText:'Wybrano W9XYZ'})).toContainText('Naciśnij Rozpocznij QSO');
    await expect(panel.getByRole('button',{name:'Rozpocznij QSO W9XYZ',exact:true})).toBeEnabled();
    expect(await page.evaluate(()=>window.__catWire.filter(command=>/^TX[12];$/.test(command)))).toEqual([]);
    return;
  }
  const peer=crowded?'AK4XT':'W9XYZ';
  if(crowded) await page.evaluate(()=>Reflect.get(window,'fixtureStopCq')());
  if(!crowded) await panel.getByRole('button',{name:'Do kolejki K1ABC',exact:true}).first().click();
  await panel.getByRole('button',{name:'Do kolejki '+peer,exact:true}).first().click();
  await panel.getByText('Kolejka ('+(crowded?'1':'2')+')',{exact:true}).click();
  await panel.getByRole('button',{name:'Wybierz '+peer+' z kolejki',exact:true}).click();
  await expect(panel.getByRole('button',{name:'Wybrano '+peer,exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(panel.getByRole('status').filter({hasText:'Wybrano '+peer})).toContainText('Naciśnij Rozpocznij QSO');
  expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
  await panel.getByRole('button',{name:'Rozpocznij QSO '+peer,exact:true}).click();
  if(stop) {
    await expect(panel.getByRole('button',{name:'Przerwij QSO'})).toBeVisible();
    await page.getByRole('button',{name:'STOP TX',exact:true}).click();
    await expect(panel.getByRole('button',{name:'Przerwij QSO'})).toHaveCount(0);
    // Observe both parities after STOP, including the originally reserved slot.
    await page.waitForTimeout(2*period+800);
    expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
    await expect(panel.getByRole('button',{name:'Pobierz .adi'})).toHaveCount(0);
    await page.getByRole('link',{name:'Dziennik QSO',exact:true}).click();
    await page.getByRole('navigation',{name:'Widok loggera'}).getByRole('button',{name:'Dziennik QSO',exact:true}).click();
    await expect(page.getByRole('row').filter({hasText:'W9XYZ'})).toHaveCount(0);
    return;
  }
  if(crowded) {
    try {await expect.poll(()=>page.evaluate(()=>((Reflect.get(window,'__ftTxPayloads') as string[][])??[]).some(messages=>messages.length>0)),{timeout:40000}).toBe(true);}
    catch(error) {console.log('tx-fixture-decoder',JSON.stringify(await page.evaluate(()=>({ready:Reflect.get(window,'__ftTxWorkerReady'),payloads:Reflect.get(window,'__ftTxPayloads'),errors:Reflect.get(window,'__ftWorkerErrors'),starts:Reflect.get(window,'__ftStarts'),answers:Reflect.get(window,'__ftFakeReplies'),activeRows:Reflect.get(window,'__ftActiveRows'),capture:Reflect.get(window,'__ftCaptureStats')&&(Reflect.get(window,'__ftCaptureStats') as ()=>unknown[])(),wire:window.__catWire.filter(command=>/^TX[012];$/.test(command)),statuses:[...document.querySelectorAll('[role="status"]')].map(element=>element.textContent?.trim()).filter(Boolean),body:document.body.innerText.slice(-1200)}))));throw error;}
  }
  const download=panel.getByRole('button',{name:'Pobierz .adi',exact:true});
  try {await expect(download).toBeEnabled({timeout:9*period+5000});}
  catch(error) {
    if(crowded || mode==='FT4') console.log('ftx-ui-diagnostics',JSON.stringify(await page.evaluate(()=>({
      starts:Reflect.get(window,'__ftStarts'),priorities:Reflect.get(window,'__ftPriorities'),expectedReplySlot:Reflect.get(window,'__ftExpectedReplySlot'),
      submittedInputs:Reflect.get(window,'__ftSubmittedInputs'),
      answers:Reflect.get(window,'__ftFakeReplies'),e2e:window.__ftE2Ems,input:Reflect.get(window,'__ftInputStats'),wire:window.__catWire.filter(command=>/^TX[012];$/.test(command)),
      replyHz:Reflect.get(window,'__ftReplyHzs'),workerErrors:Reflect.get(window,'__ftWorkerErrors'),txPayloads:Reflect.get(window,'__ftTxPayloads'),workerRows:(Reflect.get(window,'__ftActiveRows') as {rows:{text:string;hz:number}[];slots:number;utc?:number}[]).map(result=>({slots:result.slots,utc:result.utc,rows:result.rows})),
      directRows:(Reflect.get(window,'__ftDiagnosticDecode') as (()=>{hz:number;priority:boolean;rows:{text:string;hz:number}[]}[])|undefined)?.().map(result=>({hz:result.hz,priority:result.priority,rows:result.rows})),
      capture:Reflect.get(window,'__ftCaptureStats')&& (Reflect.get(window,'__ftCaptureStats') as ()=>unknown[])(),
      statuses:[...document.querySelectorAll('[role="status"]')].map(element=>element.textContent?.trim()).filter(Boolean),
      rows:[...document.querySelectorAll('tr')].map(row=>row.textContent?.trim()).filter(text=>text?.includes('AK4XT')||text?.includes('R-01'))
    }))));
    throw error;
  }
  await expect(panel.getByRole('status').filter({hasText:'zapisano QSO'})).toBeVisible();
  if(crowded) await expect(panel.getByRole('button',{name:'Wybierz AK4XT z kolejki',exact:true})).toHaveCount(0);
  else await expect(panel.getByText('Kolejka (1)',{exact:true})).toBeVisible();
  const captured=await page.evaluate(()=>(window as unknown as {__ftCaptured:()=>string[][]}).__ftCaptured());
  const txPayloads=await page.evaluate(()=>(window as unknown as {__ftTxPayloads:string[][]}).__ftTxPayloads);
  expect(captured).toHaveLength(crowded?2:3);
  if(mode==='FT4') {
    expect(txPayloads).toHaveLength(3);
    expect(txPayloads[0]?.[0]).toMatch(/^W9XYZ N0ABC [A-R]{2}\d{2}$/);
    expect(txPayloads[1]?.[0]).toMatch(/^W9XYZ N0ABC R[+-]\d{2}$/);
    expect(txPayloads[2]?.[0]).toBe('W9XYZ N0ABC 73');
    console.log('ft4-qso-end-to-end',JSON.stringify(await page.evaluate(period=>{
      const workerRows=Reflect.get(window,'__ftActiveRows') as {rows:{text:string;hz:number}[];utc?:number}[];
      return {
        txPayloads:Reflect.get(window,'__ftTxPayloads'),
        txStartUtc:Reflect.get(window,'__ftStarts'),
        txSlotUtc:(Reflect.get(window,'__ftStarts') as number[]).map(at=>Math.floor(at/period)*period),
        scheduledReplies:Reflect.get(window,'__ftFakeReplies'),
        cqSlotUtc:workerRows.filter(result=>result.rows.some(row=>row.text==='CQ W9XYZ EN37')).map(result=>result.utc),
        workerSlots:workerRows.map(result=>({utc:result.utc,rows:result.rows.filter(row=>row.text==='N0ABC W9XYZ -12'||row.text==='N0ABC W9XYZ RR73')})).filter(result=>result.rows.length>0),
        captured:(Reflect.get(window,'__ftCaptured') as ()=>string[][])().map(messages=>[...new Set(messages)])
      };
    },period)));
  }
  const sent=captured.map(messages=>[...new Set(messages)]);
  if(crowded) {
    expect(sent[0]![0]).toMatch(/^AK4XT HK4LGH [+-]\d{2}$/);
    expect(sent[1]).toEqual(['AK4XT HK4LGH RR73']);
  }
  else expect(sent).toEqual([['W9XYZ N0ABC JO94'],[expect.stringMatching(/^W9XYZ N0ABC R[+-]\d{2}$/)],['W9XYZ N0ABC 73']]);
  const starts=await page.evaluate(()=>(window as unknown as {__ftStarts:number[]}).__ftStarts);
  expect(starts).toHaveLength(crowded?2:3);
  const priorities=await page.evaluate(()=>(window as unknown as {__ftPriorities:boolean[]}).__ftPriorities);
  expect(priorities[0]).toBe(false);
  expect(priorities.filter(Boolean).length).toBeGreaterThanOrEqual(2);
  if(crowded){
    const replyHz=await page.evaluate(()=>Reflect.get(window,'__ftReplyHzs') as number[]);
    expect(replyHz.some(hz=>Math.abs(hz-804.6875)<50)).toBe(true);
    const elapsed=await page.evaluate(()=>Reflect.get(window,'__ftDecodePlanMs') as number[]);
    const replyStart=await page.evaluate(()=>window.__ftE2Ems??[]);
    expect(elapsed).toHaveLength(1);
    expect(elapsed[0]).toBeLessThan(650);
    const input=await page.evaluate(()=>Reflect.get(window,'__ftActiveInputs') as {pcm:Int16Array;rate:number;hz:number}[]);
    expect(await page.evaluate(()=>((Reflect.get(window,'__ftFakeReplies') as string[]).some(row=>row.startsWith('audit-rx-pcm@'))))).toBe(true);
    expect(input.some(slot=>slot.rate===48000&&slot.pcm.length>=Math.floor(13.6*48000)&&slot.pcm.length<=Math.ceil(13.7*48000)&&Math.abs((slot.hz??0)-804.6875)<50)).toBe(true);
    const lastInput=input.at(-1);
    const report={workerToQsoPlanMs:elapsed[0],workerToReplyAudioMs:replyStart[0],workerInput:lastInput?{rate:lastInput.rate,length:lastInput.pcm.length,hz:lastInput.hz}:undefined,replyHz,planned:'AK4XT HK4LGH RR73'};
    console.log('crowded-audit-end-to-end',JSON.stringify(report));
    await testInfo.attach('crowded-audit-end-to-end',{body:JSON.stringify(report),contentType:'application/json'});
  }
  if (mode==='FT8') {
    for (let i=1;i<starts.length;i++) expect(Math.abs(starts[i]-starts[i-1]-2*period)).toBeLessThan(150);
  }
  const parity=Math.floor(starts[0]/period)%2;
  for(const start of starts) {
    expect(Math.floor(start/period)%2).toBe(parity);
    expect(Math.abs(start%period-500)).toBeLessThan(150);
  }
  const wire=await page.evaluate(()=>window.__catWire.filter(c=>/^TX[01];$/.test(c)));
  expect(wire).toEqual(crowded?['TX1;','TX0;','TX1;','TX0;']:['TX1;','TX0;','TX1;','TX0;','TX1;','TX0;']);
  const downloaded=page.waitForEvent('download');
  await download.click();
  const file=await downloaded;
  const adi=await readFile((await file.path())!, 'utf8');
  expect(adi).toMatch(new RegExp('<CALL:'+peer.length+'>'+peer,'i'));
  if(mode==='FT4') expect(adi).toMatch(/<SUBMODE:3>FT4/i);
  else expect(adi).toMatch(/<MODE:3>FT8/i);
  expect(adi).toContain('<RST_SENT:3>'+sent[crowded?0:1]![0]!.slice(-3));
  expect(adi).toContain('<MY_GRIDSQUARE:6>JO94AA');
  expect(adi).toMatch(crowded?/<RST_RCVD:3>-01/i:/<RST_RCVD:3>-12/i);
  expect(adi.match(/<EOR>/gi)).toHaveLength(1);
  await page.getByRole('link',{name:'Dziennik QSO',exact:true}).click();
    await page.getByRole('navigation',{name:'Widok loggera'}).getByRole('button',{name:'Dziennik QSO',exact:true}).click();
  const record=page.getByRole('row').filter({hasText:peer});
  await expect(record).toHaveCount(1);
  await expect(record).toContainText(mode);
  await expect(record).toContainText('-12');
});
}

test('split FT decoder follows DATA-U on A with USB on B', async ({page})=>{
  await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:'2'});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'DATA-U',exact:true}).click();
  const panel=page.getByRole('region',{name:'Stanowisko DATA'});
  for (const mode of ['FT4','FT8']) {
    await panel.getByRole('button',{name:mode,exact:true}).click();
    await expect(panel.getByRole('button',{name:'Pojedyncze QSO'})).toHaveCount(0);
    await panel.getByRole('button',{name:'Nasłuch USB'}).click();
    await expect(panel.getByRole('heading',{name:'Odbiór '+mode})).toBeVisible();
    await panel.getByRole('button',{name:'Wybór DATA'}).click();
  }
  expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
});

for (const [modeA, byteB] of [['DATA-FM','2'],['USB','A'],['CW-U','2'],['USB','3']] as const) {
  test('split APRS and SSTV '+modeA+' / '+byteB, async ({page})=>{
    await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:byteB});
    await page.goto('/dashboard');
    await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
    await page.getByRole('button',{name:modeA,exact:true}).click();
    await page.locator('details.console-menu summary').filter({hasText:'Widoki'}).click();
    await page.locator('a[href="/data"]').first().click();
    for (const path of ['APRS','SSTV']) {
      await page.getByRole('navigation',{name:'Wybór emisji cyfrowej'}).getByRole('link',{name:path,exact:true}).click();
      const rx = modeA==='DATA-FM' || (path==='SSTV' && modeA==='USB');
      const txMode = byteB==='A' || (path==='SSTV' && byteB==='2');
      await expect(page.getByRole('button',{name:path==='APRS'?'Rozpocznij odbiór APRS':'Rozpocznij odbiór na żywo',exact:true})).toHaveCount(Number(rx));
      const tx=page.getByRole('button',{name:'Nadaj '+path,exact:true});
      await expect(tx).toHaveCount(Number(txMode));
      if (txMode) await expect(tx).toBeDisabled();
    }
    expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
  });
}

test('FT band buttons tune the selected protocol dial and preserve DATA-U',async({page})=>{
  await installRadio(page,{followVfoMode:true});
  await page.goto('/dashboard');
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  await button('Połącz radio').click();
  await button('DATA-U').click();
  for(const [mode,forty,twenty] of [['FT4','007047500','014080000'],['FT8','007074000','014074000']]) {
    await button(mode).click();
    await expect(button(mode)).toHaveAttribute('aria-pressed','true');
    await expect(button('20m')).toBeEnabled();
    if(mode==='FT4') {
      const start=await page.evaluate(()=>window.__catWire.length);
      await button('160m').click();
      await expect(page.getByText('Brak częstotliwości FT4 dla pasma 160m.',{exact:true})).toBeVisible();
      expect(await page.evaluate(n=>window.__catWire.slice(n).some(c=>/^FA[0-9]/.test(c)),start)).toBe(false);
    }
    for(const [band,hz] of [['40m',forty],['20m',twenty]]) {
      const start=await page.evaluate(()=>window.__catWire.length);
      await button(band).click();
      await expect.poll(()=>page.evaluate(n=>window.__catWire.slice(n),start)).toContain('FA'+hz+';');
      await expect(button('DATA-U')).toHaveAttribute('aria-pressed','true');
    }
  }
  await button('RTTY-L').click();
  await expect(page.getByRole('region',{name:'Terminal RTTY'})).toBeVisible();
  expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
});

test('RTTY uses the audio spectrum to tune its decoder and copies selected text to the QSO draft', async ({page})=>{
  await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:'2'});
  await page.goto('/dashboard');
  await installSyntheticAudio(page,[]);
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'RTTY-L',exact:true}).click();
  const panel = page.getByRole('region',{name:'Terminal RTTY'});
  const scale = panel.getByRole('slider',{name:'Strojenie tonów audio RTTY'});
  await expect(scale).toHaveAttribute('aria-disabled','false');
  const box = (await scale.boundingBox())!;
  const y = box.y + box.height/2;
  const tone = panel.getByLabel('Dolny ton RX (Hz)');
  const wireAt = await page.evaluate(()=>window.__catWire.length);
  await page.mouse.click(box.x + box.width*1250/4000,y);
  await expect(tone).toHaveValue('1250');
  await expect(scale).toHaveAttribute('aria-disabled','false');
  await page.mouse.move(box.x + box.width*1420/4000,y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width*1440/4000,y,{steps:4});
  await expect(tone).toHaveValue('1250');
  await page.mouse.up();
  await expect(tone).toHaveValue('1270');
  await expect(scale).toHaveAttribute('aria-disabled','false');
  await page.mouse.wheel(0,-100);
  await expect(tone).toHaveValue('1275');
  await expect(scale).toHaveAttribute('aria-valuetext','1275/1445 Hz');
  const received = panel.getByLabel('Odebrany tekst RTTY');
  await expect(async()=>{
    await page.evaluate(()=>Reflect.get(window,'fixtureRtty')(1275,false,45.454545,170,1,[31,5,22,27,23,31,3,25,14,4,27,16,24,24,4]));
    await expect(received.getByRole('button',{name:'SP1ABC',exact:true}).first()).toBeVisible({timeout:2600});
    await expect(received.getByRole('button',{name:'599',exact:true}).first()).toBeVisible({timeout:2600});
  }).toPass({timeout:10000});
  const qso = panel.getByRole('region',{name:'Dziennik RTTY'});
  await received.getByRole('button',{name:'SP1ABC',exact:true}).first().dblclick();
  await received.getByRole('button',{name:'599',exact:true}).first().press('Enter');
  await expect(qso.getByLabel('Znak korespondenta')).toHaveValue('SP1ABC');
  await expect(qso.getByLabel('RST odebrany')).toHaveValue('599');
  await expect(qso.getByText('Zapisano QSO.')).toHaveCount(0);
  expect(await page.evaluate(n=>window.__catWire.slice(n).filter(c=>/^(?:F[AB]\d|TX1;)/.test(c)),wireAt)).toEqual([]);
  await qso.getByRole('button',{name:'Zapisz QSO'}).click();
  await expect(qso.getByText('Zapisano QSO.')).toBeVisible();
  const dial=page.getByRole('button',{name:/VFO A: zwiększ o 100000 Hz/});
  await dial.click();
  await expect(received.getByRole('button',{name:'SP1ABC',exact:true})).toHaveCount(0);
  await expect(received).toContainText('SP1ABC');
});

for(const rxMode of ['RTTY-L','RTTY-U'])test('RTTY automatically reads USB on '+rxMode+' A while B is USB voice',async({page})=>{
  await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:'2'});
  await page.goto('/dashboard');
  await installSyntheticAudio(page,[]);
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:rxMode,exact:true}).click();
  const panel=page.getByRole('region',{name:'Terminal RTTY'});
  await expect(panel.getByRole('button',{name:'Nadaj RTTY'})).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'Nadaj FSK'})).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'Rozpocznij odbiór RTTY'})).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'Zatrzymaj odbiór RTTY'})).toBeVisible();
  const polarity=panel.getByLabel('Odwróć MARK/SPACE RX',{exact:true});
  await expect(polarity).toBeChecked({checked:rxMode==='RTTY-U'});
  await expect.poll(()=>page.evaluate(()=>typeof Reflect.get(window,'fixtureRtty'))).toBe('function');
  await expect(async()=>{await page.evaluate(reverse=>Reflect.get(window,'fixtureRtty')(2125,reverse),rxMode==='RTTY-U');await expect(panel.getByLabel('Odebrany tekst RTTY')).toContainText('CQ 59',{timeout:2400});}).toPass({timeout:10000});
  await page.getByRole('button',{name:rxMode==='RTTY-L'?'RTTY-U':'RTTY-L',exact:true}).click();
  await expect(panel.getByRole('button',{name:'Zatrzymaj odbiór RTTY'})).toBeVisible();
  await expect(polarity).toBeChecked({checked:rxMode!=='RTTY-U'});
  await panel.getByRole('button',{name:'Wyczyść tekst',exact:true}).click();
  await expect(async()=>{await page.evaluate(reverse=>Reflect.get(window,'fixtureRtty')(2125,reverse),rxMode!=='RTTY-U');await expect(panel.getByLabel('Odebrany tekst RTTY')).toContainText('CQ 59',{timeout:2400});}).toPass({timeout:10000});
  await panel.getByRole('button',{name:'Zatrzymaj odbiór RTTY'}).click();
  await expect(panel.getByRole('button',{name:'Wznów odbiór RTTY'})).toBeVisible();
  await page.getByRole('button',{name:'USB',exact:true}).click();
  await page.getByRole('button',{name:rxMode,exact:true}).click();
  await expect(panel.getByRole('button',{name:'Zatrzymaj odbiór RTTY'})).toBeVisible();
  expect(await page.evaluate(()=>Reflect.get(window,'fixtureCaptureCount'))).toBe(1);
  expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
});
for (const route of ['direct','element'] as const) test(`RTTY split transmits a single USB frame on DATA B with A in USB via ${route} output`,async({page})=>{
  await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:'C',ftUsbTx:true,mic:'1',usbRoute:'1'});
  if(route==='element') await installUsbAudio(page,'open');
  await page.goto('/dashboard');
  if(route==='direct') await installSyntheticAudio(page,[]);
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'Terminal RTTY',exact:true}).click();
  const panel=page.getByRole('region',{name:'Terminal RTTY'});
  await expect(panel.getByRole('button',{name:'Rozpocznij odbiór RTTY'})).toHaveCount(0);
  const captures=await page.evaluate(()=>Reflect.get(window,'fixtureCaptureCount'));
  await panel.getByLabel('Tekst do nadania').fill('CQ TEST 599');
  await panel.getByRole('button',{name:'Przygotuj RTTY'}).click();
  await expect(panel.getByRole('button',{name:'Nadaj RTTY'})).toBeEnabled();
  expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
  await panel.getByRole('button',{name:'Nadaj RTTY'}).click();
  await expect.poll(()=>page.evaluate(()=>window.__catWire.filter(c=>c==='TX0;'||c==='TX1;'))).toEqual(['TX1;','TX0;']);
  const wire=await page.evaluate(()=>window.__catWire);
  expect(wire.slice(0,wire.indexOf('TX1;'))).toEqual(expect.arrayContaining(['OI;','EX070;','EX072;']));
  expect(await page.evaluate(()=>Reflect.get(window,'fixtureCaptureCount'))).toBe(captures);
  if(route==='element') {
    const events=await page.evaluate(()=>Reflect.get(window,'__voiceEvents') as {name:string;wire:string[]}[]);
    const names=events.map(event=>event.name);
    expect(names).toContain('element-link');
    expect(names.indexOf('element-sink-ack')).toBeLessThan(names.indexOf('element-play'));
    const grant=events.findIndex(event=>event.name==='grant');
    const audible=events.findIndex(event=>event.name==='element-audible');
    expect(grant).toBeGreaterThanOrEqual(0);
    expect(audible).toBeGreaterThan(grant);
    expect(events[audible].wire).toContain('TX1;');
    expect(events.some(event=>event.name==='capture')).toBe(false);
  }
  await panel.getByLabel('Tekst do nadania').fill('CQ TEST '.repeat(12));
  await panel.getByRole('button',{name:'Przygotuj RTTY'}).click();
  await panel.getByRole('button',{name:'Nadaj RTTY'}).click();
  await expect.poll(()=>page.evaluate(()=>window.__catWire.filter(c=>c==='TX1;').length)).toBe(2);
  await panel.getByRole('button',{name:'STOP TX RTTY'}).click();
  await expect.poll(()=>page.evaluate(()=>window.__catWire.filter(c=>c==='TX0;').length)).toBe(2);
});

for(const mode of ['6','9'])test('native FSK terminal split B '+mode+' supports terminal and header STOP',async({page})=>{
 await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:mode,nativeFsk:true});
 await page.goto('/dashboard');
 await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
 await page.getByRole('button',{name:'Terminal RTTY',exact:true}).click();
 const panel=page.getByRole('region',{name:'Terminal RTTY'});
 await expect(panel.locator('.rx-pane')).toHaveCount(0);
 await expect(panel.getByText(/^Dekoder RX:/)).toHaveCount(0);
 await expect(panel.getByText('Nadawanie: ITA2 · 45,45 Bd · 170 Hz',{exact:true})).toBeVisible();
 await expect(panel.getByRole('button',{name:'Rozpocznij odbiór RTTY'})).toHaveCount(0);
 let workerLoaded=false;
 await page.route('**/standard-worker-*.js',async route=>{
  const response=await route.fetch();
  const fixture="Object.defineProperty(navigator,'serial',{value:{getPorts:async()=>[{readable:null,getInfo:()=>({usbVendorId:0x10c4,usbProductId:0xea70}),open:async()=>{},close:async()=>{},setSignals:async()=>{}}]}});";
  workerLoaded=true;
  await route.fulfill({response,body:fixture+await response.text()});
 });
 await page.evaluate(()=>{Object.assign(Reflect.get(navigator,'serial'),{requestPort:async()=>({})});});
 await panel.getByRole('button',{name:'Połącz port Standard USB',exact:true}).click();
 await panel.getByRole('button',{name:'Połącz udostępniony port USB 1',exact:true}).click();
 await panel.getByLabel('Tekst do nadania FSK').fill('RYRYRY CQ TEST 599');
 await expect(panel.getByRole('button',{name:'Nadaj FSK'})).toBeEnabled();
 expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
 await panel.getByRole('button',{name:'Nadaj FSK'}).click();
 await expect.poll(()=>page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(true);
 await expect(page.getByText('CAT · TX',{exact:true})).toBeVisible();
 await panel.getByRole('button',{name:'STOP TX RTTY'}).click();
 await expect.poll(()=>page.evaluate(()=>window.__catWire.includes('TX0;'))).toBe(true);
 await expect(panel.getByRole('button',{name:'Nadaj FSK'})).toBeEnabled();
 await expect(panel.getByRole('status').filter({hasText:'Nadawanie zatrzymane.'})).toBeVisible();
 await panel.getByLabel('Tekst do nadania FSK').fill('RYRY CQ TEST 599 '.repeat(6));
 await panel.getByRole('button',{name:'Nadaj FSK'}).click();
 await expect(page.getByText('CAT · TX',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'STOP TX',exact:true}).click();
 await expect(page.getByText('CAT · RX',{exact:true})).toBeVisible();
 await expect(panel.getByRole('status').filter({hasText:'Nadawanie zatrzymane.'})).toBeVisible();
 await expect(panel.getByRole('status').filter({hasText:/Error:|Przekroczono czas SHIFT/})).toHaveCount(0);
 await expect(panel.getByRole('button',{name:'Nadaj FSK'})).toBeEnabled();
 expect(workerLoaded).toBe(true);
});

for(const [width,height] of [[1366,768],[1470,830]])test(`RTTY dashboard fits RX and FSK controls at ${width}x${height}`,async({page})=>{
 await page.setViewportSize({width,height});
 await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:'9',nativeFsk:true});
 await page.goto('/dashboard');
 await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
 await page.getByRole('button',{name:'RTTY-L',exact:true}).click();
 const panel=page.getByRole('region',{name:'Terminal RTTY'});
 await expect(panel.getByRole('button',{name:'Ustawienia audio'})).toBeVisible();
 await expect(panel.getByRole('button',{name:'Nadaj FSK'})).toBeVisible();
 const geometry=await panel.evaluate(el=>{
  const box=el.getBoundingClientRect();const checkbox=el.querySelector('input[type=checkbox]')!.getBoundingClientRect();
  const footer=document.querySelector('.console-footer')!.getBoundingClientRect();
  return {bottom:box.bottom,footer:footer.top,checkboxWidth:checkbox.width,checkboxHeight:checkbox.height,spectrumBottom:el.querySelector('.rx-spectrum .plot')!.getBoundingClientRect().bottom,transcriptTop:el.querySelector('pre')!.getBoundingClientRect().top,scroll:document.documentElement.scrollHeight,viewport:innerHeight};
 });
 expect(geometry.bottom).toBeLessThanOrEqual(geometry.footer+1);
 expect(geometry.scroll).toBeLessThanOrEqual(geometry.viewport+1);
 expect(geometry.spectrumBottom).toBeLessThanOrEqual(geometry.transcriptTop);
 expect(geometry.checkboxWidth).toBeLessThanOrEqual(18);expect(geometry.checkboxHeight).toBeLessThanOrEqual(18);
 await page.screenshot({path:`/tmp/rtty201/layout-${width}.png`});
});

test('RTTY rejects band noise and decodes a retuned reverse tone pair',async({page})=>{
 await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:'2'});
 await page.goto('/dashboard');await installSyntheticAudio(page,[]);
 await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
 await page.getByRole('button',{name:'RTTY-U',exact:true}).click();
 const panel=page.getByRole('region',{name:'Terminal RTTY'});
 await expect.poll(()=>page.evaluate(()=>typeof Reflect.get(window,'fixtureRtty'))).toBe('function');
 await page.evaluate(()=>Reflect.get(window,'fixtureReceiverNoise')(2200,2));
 await expect(panel.getByLabel('Odebrany tekst RTTY')).toHaveText('');
 await expect(panel.locator('.rx-quality')).toContainText('Brak rozróżnialnych tonów');
 await expect(panel.getByLabel('Korekta częstotliwości dekodera RTTY')).toHaveCount(0);
 await expect(panel.getByRole('meter',{name:'SPACE 2125 Hz'})).toBeVisible();
 await expect(panel.getByRole('meter',{name:'MARK 2295 Hz'})).toBeVisible();
 await panel.getByLabel('Dolny ton RX (Hz)',{exact:true}).fill('1275');
 await panel.getByLabel('Odwróć MARK/SPACE RX',{exact:true}).check();
 await expect(async()=>{await page.evaluate(()=>Reflect.get(window,'fixtureRtty')(1293,true,45.454545,170,3));await expect(panel.getByLabel('Odebrany tekst RTTY')).toContainText('CQ 59',{timeout:4400});await expect(panel.getByLabel('Korekta częstotliwości dekodera RTTY')).toContainText(/\+1[4-9] Hz/, {timeout:4400});}).toPass({timeout:10000});
 expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
});


test('RTTY switches receive profiles without changing the transmitter',async({page})=>{
 await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:'2'});
 await page.goto('/dashboard');await installSyntheticAudio(page,[]);
 await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
 await page.getByRole('button',{name:'RTTY-U',exact:true}).click();
 const panel=page.getByRole('region',{name:'Terminal RTTY'});
 await expect.poll(()=>page.evaluate(()=>typeof Reflect.get(window,'fixtureRtty'))).toBe('function');
 await panel.getByLabel('Odwróć MARK/SPACE RX',{exact:true}).uncheck();
 await panel.getByLabel('Profil odbioru',{exact:true}).selectOption('dwd');
 await panel.getByLabel('Dolny ton RX (Hz)',{exact:true}).fill('1275');
 await expect(async()=>{await page.evaluate(()=>Reflect.get(window,'fixtureRtty')(1275,false,50,450));await expect(panel.getByLabel('Odebrany tekst RTTY')).toContainText('CQ 59',{timeout:2400});}).toPass({timeout:10000});
 await panel.getByRole('button',{name:'Wyczyść tekst',exact:true}).click();
 await panel.getByLabel('Profil odbioru',{exact:true}).selectOption('ham');
 await expect(async()=>{await page.evaluate(()=>Reflect.get(window,'fixtureRtty')(1275,false));await expect(panel.getByLabel('Odebrany tekst RTTY')).toContainText('CQ 59',{timeout:2400});}).toPass({timeout:10000});
 expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
});


test('RTTY manual RX polarity survives tone profile and B-only mode changes',async({page})=>{
 await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:'2'});
 await page.goto('/dashboard');await installSyntheticAudio(page,[]);
 await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
 await page.getByRole('button',{name:'RTTY-U',exact:true}).click();
 const panel=page.getByRole('region',{name:'Terminal RTTY'});
 const polarity=panel.getByLabel('Odwróć MARK/SPACE RX',{exact:true});
 await expect(polarity).toBeChecked();
 await polarity.uncheck();
 await panel.getByLabel('Dolny ton RX (Hz)',{exact:true}).fill('1275');
 await expect(polarity).not.toBeChecked();
 await panel.getByLabel('Profil odbioru',{exact:true}).selectOption('dwd');
 await expect(polarity).not.toBeChecked();
 await panel.getByLabel('Profil odbioru',{exact:true}).selectOption('ham');
 await expect(polarity).not.toBeChecked();
 await expect.poll(()=>page.evaluate(()=>typeof Reflect.get(window,'fixtureRtty'))).toBe('function');
 await expect(async()=>{await page.evaluate(()=>Reflect.get(window,'fixtureRtty')(1275,false));await expect(panel.getByLabel('Odebrany tekst RTTY')).toContainText('CQ 59',{timeout:2400});}).toPass({timeout:10000});
 const count=async()=>Number((await panel.locator('.rx-quality').textContent())?.match(/Ramki: (\d+)/)?.[1]);
 const accepted=await count();expect(accepted).toBeGreaterThan(0);
 await page.evaluate(()=>Reflect.get(window,'fixtureSetSplitMode')('9'));
 await expect(panel.getByLabel('Tekst do nadania FSK',{exact:true})).toBeVisible();
 await expect(polarity).not.toBeChecked();
 await expect(panel.getByLabel('Dolny ton RX (Hz)',{exact:true})).toHaveValue('1275');
 expect(await count()).toBeGreaterThanOrEqual(accepted);
 await expect(panel.getByLabel('Odebrany tekst RTTY')).toContainText('CQ 59');
 await page.getByRole('button',{name:'RTTY-L',exact:true}).click();
 await expect(polarity).not.toBeChecked();
 await page.getByRole('button',{name:'RTTY-U',exact:true}).click();
 await expect(polarity).toBeChecked();
 expect(await page.evaluate(()=>window.__catWire.includes('TX1;'))).toBe(false);
});

test('Auto RTTY declines silence and proposes a framed pair without changing RX until applied', async ({page}) => {
  test.setTimeout(45000);
  await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:'2'});
  await page.goto('/dashboard');
  await installSyntheticAudio(page,[]);
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  const beforeMode = await page.evaluate(() => window.__catWire.length);
  await page.getByRole('button',{name:'RTTY-L',exact:true}).click();
  await expect.poll(() => page.evaluate(start => window.__catWire.slice(start).includes('SH0;'), beforeMode), {timeout:10000}).toBe(true);
  const panel = page.getByRole('region',{name:'Terminal RTTY'});
  const auto = panel.getByRole('button',{name:'Auto RTTY',exact:true});
  const tone = panel.getByLabel('Dolny ton RX (Hz)',{exact:true});
  await auto.click();
  await expect(panel.getByText('Brak jednoznacznego profilu RTTY.')).toBeVisible({timeout:15000});
  await expect(tone).toHaveValue('2125');

  await auto.click();
  await page.evaluate(() => Reflect.get(window,'fixtureRtty')(1380,true,50,450,3));
  const apply = panel.getByRole('button',{name:/Zastosuj 13\d\d\/18\d\d Hz · 50 Bd · odwrócona/});
  await expect(apply).toBeVisible({timeout:15000});
  await expect(tone).toHaveValue('2125');

  await page.evaluate(() => Reflect.get(window,'fixtureSetRxFilter')('SH0;', 'SH003;'));
  await expect(apply).toHaveCount(0, {timeout:9000});

  await auto.click();
  const shift = page.getByRole('slider',{name:'IF-SHIFT',exact:true});
  await shift.press('ArrowRight');
  await expect(panel.getByText('Zmieniły się ustawienia odbioru. Uruchom Auto RTTY ponownie.')).toBeVisible();
  await expect(shift).toHaveValue('20');
  await expect(panel.getByText('Analiza 3 sekund audio RX.')).toHaveCount(0);

  await auto.click();
  await page.evaluate(() => Reflect.get(window,'fixtureRtty')(1380,true,50,450,3));
  await expect(apply).toBeVisible({timeout:15000});
  await apply.click();
  expect(Math.abs(Number(await tone.inputValue()) - 1380)).toBeLessThanOrEqual(10);
  await expect(panel.getByLabel('Profil odbioru')).toHaveValue('dwd');
  await expect(panel.getByLabel('Odwróć MARK/SPACE RX')).toBeChecked();
  const wire = await page.evaluate(() => window.__catWire);
  expect(wire.some(command => /^TX[12];|^FA\d+;/.test(command))).toBe(false);
});

test('Auto RTTY invalidates when CAT IF reports RIT or memory despite unchanged FA', async ({page}) => {
  test.setTimeout(45000);
  await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:'2'});
  await page.goto('/dashboard');
  await installSyntheticAudio(page,[]);
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'RTTY-L',exact:true}).click();
  const panel = page.getByRole('region',{name:'Terminal RTTY'});
  const auto = panel.getByRole('button',{name:'Auto RTTY',exact:true});
  await expect(auto).toBeEnabled({timeout:15000});
  await auto.focus();
  await expect(auto).toBeFocused();
  await auto.press('Enter');
  await page.evaluate(() => Reflect.get(window,'fixtureRtty')(1380,true,50,450,3));
  const apply = panel.getByRole('button',{name:/Zastosuj 13\d\d\/18\d\d Hz · 50 Bd · odwrócona/});
  await expect(apply).toBeVisible({timeout:15000});
  await apply.focus();
  await expect(apply).toBeFocused();

  await page.evaluate(() => Reflect.get(window,'fixtureSetRxPosition')('IF000014074000+017010600000;'));
  const invalidated = panel.getByText('Zmieniły się ustawienia odbioru. Uruchom Auto RTTY ponownie.');
  await expect(invalidated).toBeVisible({timeout:6000});
  await expect(apply).toHaveCount(0);
  await expect(panel.getByLabel('Dolny ton RX (Hz)',{exact:true})).toBeFocused();

  await auto.press('Enter');
  await expect(panel.getByText('Analiza 3 sekund audio RX.')).toBeVisible();
  await page.evaluate(() => Reflect.get(window,'fixtureSetRxPosition')('IF002014075000+017010610000;'));
  await expect(invalidated).toBeVisible({timeout:4500});
  await expect(panel.getByLabel('Dolny ton RX (Hz)',{exact:true})).toHaveValue('2125');
  expect(await page.evaluate(() => window.__catWire.some(command => /^TX[12];|^FA\d+;/.test(command)))).toBe(false);
});

test('Auto RTTY restores focus to the tone field when USB RX ends with Apply focused', async ({page}) => {
  test.setTimeout(45000);
  await installRadio(page,{followVfoMode:true,txVfo:'FT1;',splitMode:'2'});
  await page.goto('/dashboard');
  await installSyntheticAudio(page,[]);
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'RTTY-L',exact:true}).click();
  const panel = page.getByRole('region',{name:'Terminal RTTY'});
  const auto = panel.getByRole('button',{name:'Auto RTTY',exact:true});
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window,'fixtureRtty'))).toBe('function');
  await page.evaluate(() => Reflect.get(window,'fixtureRtty')(1380,true,50,450,3));
  await expect(auto).toBeEnabled({timeout:15000});
  await auto.click();
  await page.evaluate(() => Reflect.get(window,'fixtureRtty')(1380,true,50,450,3));
  const apply = panel.getByRole('button',{name:/Zastosuj 13\d\d\/18\d\d Hz · 50 Bd · odwrócona/});
  await expect(apply).toBeVisible({timeout:15000});
  await apply.focus();
  await expect(apply).toBeFocused();
  await page.evaluate(() => Reflect.get(window,'fixtureEndRx')());
  await expect(panel.getByLabel('Dolny ton RX (Hz)',{exact:true})).toBeFocused();
  await expect(apply).toHaveCount(0);
  await expect(panel.getByRole('status').filter({hasText:'Błąd odbioru'})).toBeVisible();
  expect(await page.evaluate(() => window.__catWire.some(command => /^TX[12];/.test(command)))).toBe(false);
});

test('MODE follows dial activity without selecting or blocking a mode', async ({page}) => {
  await installRadio(page);
  await page.goto('/dashboard');
  const modeGrid = page.locator('.mode-grid');
  await expect(modeGrid.locator('.suggested-mode')).toHaveCount(0);
  await page.getByRole('button', {name:'Połącz radio', exact:true}).click();
  const dial = page.getByRole('button', {name:/VFO A: .* Hz, edytuj/});
  await expect(dial).toBeEnabled();

  await expect(modeGrid.getByRole('button',{name:'RTTY-U',exact:true})).toBeEnabled();
  const activeMode = await modeGrid.locator('[aria-pressed=true]').textContent();
  const cases = [
    {hz:'003700000', mode:'LSB'},
    {hz:'003560000', mode:'CW-L'},
    {hz:'003573000', mode:'DATA-U'},
    {hz:'003575000', mode:'DATA-U'},
    {hz:'003590000', mode:'RTTY-L'},
    {hz:'007042000', mode:'RTTY-L'},
    {hz:'014080000', mode:'DATA-U'},
    {hz:'014086000', mode:'RTTY-L'},
    {hz:'007074000', mode:'DATA-U'},
    {hz:'014020000', mode:'CW-U'},
    {hz:'014200000', mode:'USB'},
    {hz:'027280000', mode:undefined}
  ];
  for (const {hz,mode} of cases) {
    await dial.press('Enter');
    const editor = page.getByRole('textbox',{name:'Częstotliwość VFO A w Hz'});
    await editor.fill(hz);
    await editor.press('Enter');
    await expect(dial).toHaveText(hz.replace(/(\d{3})(\d{3})(\d{3})/, '$1.$2.$3'));
    if (mode) await expect(modeGrid.locator('.suggested-mode')).toHaveText(mode);
    else await expect(modeGrid.locator('.suggested-mode')).toHaveCount(0);
    await expect(modeGrid.locator('[aria-pressed=true]')).toHaveText(activeMode!);
  }
  expect(await page.evaluate(() => window.__catWire.filter(command => /^(MD0[0-9A-E]|TX[12]);$/.test(command)))).toEqual([]);
  await modeGrid.getByRole('button',{name:'AM',exact:true}).click();
  await expect(modeGrid.getByRole('button',{name:'AM',exact:true})).toHaveAttribute('aria-pressed','true');
});

test('VFO scale wheel tunes slowly and accelerates a fast burst', async ({page}) => {
  await installRadio(page, {followVfoMode:true});
  await page.setViewportSize({width:1366,height:768});
  await page.goto('/dashboard');
  const scale = page.getByRole('slider',{name:'Strojenie paskiem VFO A',exact:true});
  await expect(scale).toHaveCount(0);
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(scale).toBeEnabled();
  const start = Number(await scale.inputValue());
  const outside = await page.evaluate(() => window.__catWire.length);
  const rotate = (directions: number[]) => scale.evaluate((input, deltas) => deltas.every(deltaY =>
    !input.dispatchEvent(new WheelEvent('wheel',{deltaY,bubbles:true,cancelable:true}))), directions);
  expect(await rotate([-100])).toBe(true);
  await expect(scale).toHaveValue(String(start + 100));
  await expect(scale).toBeEnabled();

  expect(await rotate([100,100])).toBe(true);
  await expect(scale).toHaveValue(String(start - 500));
  await expect(scale).toBeEnabled();

  expect(await rotate([-100,-100,-100])).toBe(true);
  await expect(scale).toHaveValue(String(start + 1100));
  await expect(scale).toBeEnabled();

  expect(await rotate([100])).toBe(true);
  await expect(scale).toHaveValue(String(start + 1000));
  expect(await page.evaluate(n => window.__catWire.slice(n).filter(c => /^(?:FB\d|TX[12];)/.test(c)), outside)).toEqual([]);
});

test('optional 50 W measures a qualified point and charts it with both 5 W traces', async ({page}) => {
  test.setTimeout(120000);
  await installRadio(page, { automaticSwr: true, followVfoMode: true });
  await page.goto('/swr');
  await page.getByRole('button', { name: 'Połącz radio', exact: true }).click();
  const start = page.getByRole('button', { name: 'Zmierz 20 m' });
  await expect(start).toBeEnabled();
  await page.getByLabel('Dokładność').selectOption('coarse');
  await page.getByRole('checkbox', { name: 'Sprawdź też przy 50 W' }).check();
  for (const name of ['Pomiar ręczny', 'Ustaw punkt', 'Pomiń punkt', 'Odczytaj SWR']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  expect(await page.evaluate(() => window.__catWire.some(command => /^TX[12];|^AC002;/.test(command)))).toBe(false);
  await start.click();
  await expect(page.getByText(/50 W · ATU ON: zapisano odczyty \(1\)/)).toBeVisible({ timeout: 95000 });
  const commands = await page.evaluate(() => window.__catWire);
  const transmit = commands.filter(command => /^(?:TX[01]|AC002);$/.test(command));
  const trace = Array.from({ length: 10 }, () => ['TX1;', 'TX0;']).flat();
  expect(transmit).toEqual([...trace, 'AC002;', ...trace, 'TX1;', 'TX0;']);
  const highPower = commands.lastIndexOf('PC050;');
  expect(highPower).toBeGreaterThan(commands.lastIndexOf('AC002;'));
  expect(commands.lastIndexOf('PC005;')).toBeGreaterThan(commands.lastIndexOf('TX0;'));
  await expect(page.locator('svg .power-result')).toHaveCount(1);
  await expect(page.getByRole('slider', { name: 'Punkt pomiarowy' })).toHaveAttribute('aria-valuetext', /50 W 1.36/);
  expect(commands).toContain('FA014074000;');
  expect(commands).toContain('MD02;');
  expect(commands.indexOf('PC005;')).toBeGreaterThan(commands.indexOf('MD03;'));
  const restoredMode = commands.lastIndexOf('MD02;');
  expect(restoredMode).toBeGreaterThan(commands.lastIndexOf('TX0;'));
  await expect(page.getByRole('slider', { name: 'Punkt pomiarowy' })).toHaveAttribute('aria-valuetext', /ATU OFF [\d.]+, ATU ON [\d.]+/);
});

test('automatic SWR records exact 5 W OFF and ON readings around one TUNE and checks the internal tuner type', async ({page}) => {
  test.setTimeout(120000);
  await installRadio(page, { automaticSwr: true, followVfoMode: true });
  await page.goto('/swr');
  await page.getByRole('button', { name: 'Połącz radio', exact: true }).click();
  await page.getByLabel('Dokładność').selectOption('coarse');
  const start = page.getByRole('button', { name: 'Zmierz 20 m' });
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.getByText(/Obie serie 5 W zakończone/)).toBeVisible({ timeout: 95000 });
  await expect(page.locator('.tune-result')).toContainText('TUNE rzeczywisty 14.175000 MHz');
  await expect(page.locator('.tune-result')).toContainText(/OFF 5 W [\d.]+ · ON 5 W [\d.]+ · Δ ON-OFF [+-]?[\d.]+/);
  await expect(page.locator('svg .tune-point-off')).toHaveCount(1);
  await expect(page.locator('svg .tune-point-on')).toHaveCount(1);
  expect(await page.locator('svg .result-line').first().getAttribute('d')).toMatch(/ C /);
  const commands = await page.evaluate(() => window.__catWire);
  expect(commands.filter(command => command === 'AC002;')).toHaveLength(1);
  const tune = commands.indexOf('AC002;');
  const txBeforeTune = commands.slice(0, tune).filter(command => command === 'TX1;').length;
  const txAfterTune = commands.slice(tune + 1).filter(command => command === 'TX1;').length;
  expect(txBeforeTune).toBeGreaterThan(10);
  expect(txAfterTune).toBeGreaterThan(10);
  expect(commands.indexOf('EX141;')).toBeLessThan(commands.indexOf('TX1;'));
  for (let index = 0; index < commands.length; index++) {
    if (commands[index] === 'TX1;') {
      const lastAtuRead = commands.lastIndexOf('AC;', index);
      expect(lastAtuRead).toBeGreaterThan(commands.lastIndexOf('AC000;', index));
      expect(commands.slice(lastAtuRead + 1, index)).not.toContain('AC000;');
    }
  }
});

test('automatic SWR refuses external tuner selection before any TX or TUNE', async ({page}) => {
  await installRadio(page, { automaticSwr: true, followVfoMode: true, tunerType: '2' });
  await page.goto('/swr');
  await page.getByRole('button', { name: 'Połącz radio', exact: true }).click();
  await page.getByLabel('Dokładność').selectOption('coarse');
  const start = page.getByRole('button', { name: 'Zmierz 20 m' });
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.getByText('Automatyczny pomiar SWR wymaga potwierdzonego wyboru INTERNAL w menu 141 TUNER SELECT.')).toBeVisible();
  const commands = await page.evaluate(() => window.__catWire);
  expect(commands).toContain('EX141;');
  expect(commands.some(command => command === 'TX1;' || command === 'AC002;')).toBe(false);
});

test('a late AC002 echo and ON state cannot confirm TUNE without observed transmitter activity', async ({page}) => {
  test.setTimeout(90000);
  await installRadio(page, { automaticSwr: true, followVfoMode: true, automaticSwrNoTxTune: true });
  await page.goto('/swr');
  await page.getByRole('button', { name: 'Połącz radio', exact: true }).click();
  await page.getByLabel('Dokładność').selectOption('coarse');
  const start = page.getByRole('button', { name: 'Zmierz 20 m' });
  await expect(start).toBeEnabled();
  await start.click();
  await expect.poll(async () => (await page.evaluate(() => window.__catWire)).filter(command => command === 'AC002;').length, { timeout: 60000 }).toBe(1);
  await expect(page.locator('.workspace p[role="status"]')).toContainText('Nie potwierdzono zakończenia cyklu TUNE.', { timeout: 15000 });
  const commands = await page.evaluate(() => window.__catWire);
  expect(commands.filter(command => command === 'AC002;')).toHaveLength(1);
  expect(commands.filter(command => command === 'TX1;')).toHaveLength(11);
  expect(commands.slice(commands.indexOf('AC002;') + 1)).not.toContain('TX1;');
});

test('ordinary blur keeps automatic SWR running while hidden document aborts before another key', async ({page}) => {
  test.setTimeout(30000);
  await installRadio(page, { automaticSwr: true, followVfoMode: true });
  await page.goto('/swr');
  await page.getByRole('button', { name: 'Połącz radio', exact: true }).click();
  await page.getByLabel('Dokładność').selectOption('coarse');
  const start = page.getByRole('button', { name: 'Zmierz 20 m' });
  await expect(start).toBeEnabled();
  await start.click();
  const txCount = () => page.evaluate(() => window.__catWire.filter(command => command === 'TX1;').length);
  await expect.poll(txCount).toBeGreaterThan(0);
  const beforeBlur = await txCount();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect.poll(txCount).toBeGreaterThan(beforeBlur);
  const wireBeforeHide = await page.evaluate(() => window.__catWire.length);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByText('Przemiatanie SWR przerwane.', { exact: true })).toBeVisible();
  const afterHide = await page.evaluate(index => window.__catWire.slice(index), wireBeforeHide);
  expect(afterHide).not.toContain('TX1;');
});







