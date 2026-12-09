import { chromium,expect,test } from '@playwright/test';

async function installOutputs(page:import('@playwright/test').Page,hidden=false){
  await page.addInitScript((hidden:boolean)=>{
    const trace:string[]=[];
    const speaker={deviceId:'speaker',label:'Operator speakers',groupId:'local',kind:'audiooutput'};
    const headphones={deviceId:'ears',label:'Headphones',groupId:'headset',kind:'audiooutput'};
    const radio={deviceId:'radio',label:'USB Audio CODEC',groupId:'usb',kind:'audiooutput'};
    let devices=hidden?[]:[radio,headphones,speaker];
    let choices=0;
    const media=Object.assign(new EventTarget(),{
      enumerateDevices:async()=>devices,
      selectAudioOutput:async()=>{devices=[radio,headphones];return (++choices===1?radio:headphones);},
      getUserMedia:()=>{trace.push('capture');throw new Error('Forbidden');}
    });
    Object.defineProperty(navigator,'serial',{value:{getPorts:async()=>[],requestPort:()=>{trace.push('CAT');throw new Error('Forbidden');}}});
    Object.defineProperty(navigator,'mediaDevices',{value:media});
    Object.assign(window,{previewTrace:trace,removeOutput:()=>{devices=[radio,speaker];media.dispatchEvent(new Event('devicechange'));}});
    Object.defineProperty(HTMLMediaElement.prototype,'sinkId',{get(){return this.dataset.fixtureSink || '';},configurable:true});
    Object.defineProperty(HTMLMediaElement.prototype,'setSinkId',{value:async function(this:HTMLMediaElement,id:string){
      if(id!=='ears' && id!=='speaker')throw new Error('Radio sink');
      this.dataset.fixtureSink=id;trace.push('sink:'+id);
    },configurable:true});
    HTMLMediaElement.prototype.play=async function(){
      if(!['ears','speaker'].includes(this.sinkId) || !this.src.startsWith('blob:'))throw new Error('Playback without exact sink and blob');
      this.dataset.fixturePlaying='1';trace.push('start');
    };
    HTMLMediaElement.prototype.pause=function(){
      if(this.dataset.fixturePlaying==='1'){this.dataset.fixturePlaying='';trace.push('stop');}
    };
  },hidden);
}
test('local audio-file preview selects safe outputs and stops on replacement, removal and close',async({page})=>{
  await installOutputs(page);
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  const trace=()=>page.evaluate(()=>Reflect.get(window,'previewTrace') as string[]);
  await page.goto('/dashboard');
  const panel=page.locator('details.tx-file');
  await panel.locator('summary').click();
  const file=panel.getByLabel('Plik audio',{exact:true}), play=panel.getByRole('button',{name:'Odsłuchaj plik'});
  await expect(play).toBeDisabled();
  await file.setInputFiles('static/audio/eq-reference.wav');
  await play.click();
  const output=panel.getByLabel('Wyjście odsłuchu pliku');
  await expect(output.locator('option')).toHaveCount(3);
  expect(await trace()).not.toContain('start');
  await output.selectOption('ears');await play.click();
  await expect.poll(trace).toContain('sink:ears');
  await file.setInputFiles('static/audio/eq-reference.wav');
  await expect.poll(trace).toContain('stop');
  await play.click();
  await expect.poll(async()=>(await trace()).filter(e=>e==='start').length).toBe(2);
  await page.evaluate(()=>Reflect.get(window,'removeOutput')());
  await expect(play).toBeEnabled();
  await play.click();
  await expect.poll(trace).toContain('sink:speaker');
  await panel.getByRole('button',{name:'Zatrzymaj odsłuch'}).click();
  await play.click();
  await expect.poll(async()=>(await trace()).filter(e=>e==='start').length).toBe(4);
  await page.getByRole('link',{name:'Pamięci',exact:true}).first().click();
  await expect(panel).toBeHidden();
  await expect.poll(async()=>(await trace()).filter(e=>e==='stop').length).toBe(4);
  expect(await trace()).not.toContain('capture');expect(await trace()).not.toContain('CAT');
  expect(errors).toEqual([]);
});

test('a fresh output-picker gesture never accepts the radio and can reveal headphones',async({page})=>{
  await installOutputs(page,true);
  await page.goto('/dashboard');
  const panel=page.locator('details.tx-file');
  await panel.locator('summary').click();
  await panel.getByLabel('Plik audio',{exact:true}).setInputFiles('static/audio/eq-reference.wav');
  const play=panel.getByRole('button',{name:'Odsłuchaj plik'});
  await play.click();
  const picker=panel.getByRole('button',{name:'Wybierz głośniki'});
  await picker.click();
  await expect(panel.getByText('Wybierz słuchawki lub głośniki operatora.')).toBeVisible();
  expect(await page.evaluate(()=>Reflect.get(window,'previewTrace'))).not.toContain('start');
  await picker.click();
  await play.click();
  await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'previewTrace'))).toContain('sink:ears');
  await panel.getByRole('button',{name:'Zatrzymaj odsłuch'}).click();
});

test('native Chromium plays the original WAV on its virtual output until ended',async({baseURL})=>{
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--mute-audio']});
  try {
    const page=await browser.newPage({permissions:['microphone']});
    await page.addInitScript(()=>{
      const media=navigator.mediaDevices;
      const enumerate=media.enumerateDevices.bind(media);
      media.enumerateDevices=async()=>(await enumerate()).filter(d=>d.kind==='audiooutput' && /fake/i.test(d.label) && !['default','communications'].includes(d.deviceId));
      media.getUserMedia=async()=>{throw new Error('Capture is forbidden');};
      const native=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){
        const proof={time:0,ended:false,id:this.sinkId};
        Reflect.set(window,'nativePreviewProof',proof);
        this.addEventListener('timeupdate',()=>{proof.time=Math.max(proof.time,this.currentTime);});
        this.addEventListener('ended',()=>{proof.ended=true;proof.time=Math.max(proof.time,this.currentTime);});
        return native.call(this);
      };
    });
    await page.goto(baseURL+'/dashboard');
    const outputs=await page.evaluate(async()=>(await navigator.mediaDevices.enumerateDevices()).map(d=>d.deviceId));
    test.skip(!outputs.length,'This Chromium build exposes no named virtual output.');
    await page.evaluate(id=>localStorage.setItem('webdeck.device.rx.output',id),outputs[0]);
    const panel=page.locator('details.tx-file');
    await panel.locator('summary').click();
    await panel.getByLabel('Plik audio',{exact:true}).setInputFiles('static/audio/eq-reference.wav');
    await panel.getByRole('button',{name:'Odsłuchaj plik'}).click();
    const proof=()=>page.evaluate(()=>Reflect.get(window,'nativePreviewProof') as {time:number;ended:boolean;id:string}|undefined);
    await expect.poll(async()=>(await proof())?.time??0).toBeGreaterThan(0.1);
    await expect.poll(async()=>(await proof())?.ended).toBe(true);
    expect((await proof())?.id).toBe(outputs[0]);
    await expect(panel.getByRole('button',{name:'Odsłuchaj plik'})).toBeEnabled();
  } finally {await browser.close();}
});
