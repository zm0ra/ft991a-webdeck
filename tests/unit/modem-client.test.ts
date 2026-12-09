import { it, expect } from 'vitest';
import { ModemClient, pcmToWav, type WorkerPeer } from '../../src/lib/modem/client';
it('rejects oversized modem input before sending it to the worker', async () => {
  const sent: unknown[] = [];
  const peer: WorkerPeer = { send: value => { sent.push(value); }, listen: () => {}, close: () => {} };
  const client = new ModemClient(peer);
  await expect(client.encodeAprs('A'.repeat(2049))).rejects.toThrow('2048');
  expect(sent).toHaveLength(0);
});

it('decodes bounded APRS PCM in indexed worker blocks and retains every TNC2 result', async () => {
  let listener: (data: unknown) => void = () => {};
  const sent: Record<string, unknown>[] = [];
  const peer: WorkerPeer = {
    listen: handler => { listener = handler; }, close: () => {},
    send: value => {
      const request = value as Record<string, unknown>; sent.push(request);
      const action = request.action;
      listener({ ...request, ok: true, status: action === 'reset' ? 'reset' : action === 'start' ? 'started' : 'decoded',
        texts: action === 'push' ? [Number(request.sampleIndex) === 0 ? 'N0CALL>APRS:>ONE' : 'N0CALL>APRS:>TWO'] : [] });
    }
  };
  const client = new ModemClient(peer);
  const result = await client.decodeAprs(new Int16Array(32769));
  expect(result).toEqual(['N0CALL>APRS:>ONE', 'N0CALL>APRS:>TWO']);
  const pushes = sent.filter(request => request.action === 'push');
  expect(pushes.map(request => [request.sampleIndex, (request.pcm as Int16Array).length])).toEqual([[0, 32768], [32768, 1]]);
  expect(sent.map(request => request.action)).toEqual(['reset', 'start', 'push', 'push', 'finish']);
  client.dispose();
});

it('exports signed mono PCM as WAV without playing it', () => {
  const bytes = pcmToWav(new Int16Array([-32768, 0, 32767]), 48000);
  const view = new DataView(bytes.buffer);
  expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('RIFF');
  expect(view.getUint32(24, true)).toBe(48000);
  expect(view.getUint32(40, true)).toBe(6);
  expect(view.getInt16(44, true)).toBe(-32768);
  expect(view.getInt16(48, true)).toBe(32767);
});

it('rejects malformed encoded replies instead of inventing success', async () => {
  let listener: (data: unknown) => void = () => {};
  const peer: WorkerPeer = {
    listen: handler => { listener = handler; }, close: () => {},
    send: value => {
      const request = value as Record<string, unknown>;
      listener({ ...request, ok: true, status: request.action === 'reset' ? 'reset' : 'encoded', format: 'pcm-s16le', samples: 999, pcm: new Int16Array([1]) });
    }
  };
  const client = new ModemClient(peer);
  await expect(client.encodeAprs('N0CALL>APRS:>TEST')).rejects.toThrow('niepoprawne');
  client.dispose();
});

it('encodes bounded SSTV PNG through the SSTV worker mode', async () => {
  let listener: (data: unknown) => void = () => {};
  const sent: Record<string, unknown>[] = [];
  const peer: WorkerPeer = {
    listen: handler => { listener = handler; }, close: () => {},
    send: value => {
      const request = value as Record<string, unknown>; sent.push(request);
      listener({ ...request, ok: true, status: request.action === 'reset' ? 'reset' : 'encoded', format: 'pcm-s16le', rate: 48000, samples: 2, pcm: new Int16Array([1, -1]) });
    }
  };
  const client = new ModemClient(peer, 'sstv');
  const result = await client.encodeSstv(new Uint8Array([1, 2, 3]), 'Martin M1');
  expect(sent.map(request => request.mode)).toEqual(['sstv', 'sstv']);
  expect(sent[1].sstvMode).toBe('Martin M1');
  expect(sent[1].bytes).toEqual(new Uint8Array([1, 2, 3]));
  expect(result.pcm).toEqual(new Int16Array([1, -1]));
  expect(result.rate).toBe(48000);
  client.dispose();
});

it('decodes bounded SSTV PCM in one indexed worker stream and returns a checked PNG', async () => {
  let listener: (data: unknown) => void = () => {};
  const sent: Record<string, unknown>[] = [];
  const png = new Uint8Array(24); png.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a],0); png.set([0x49,0x48,0x44,0x52],12); new DataView(png.buffer).setUint32(16,1); new DataView(png.buffer).setUint32(20,1);
  const peer: WorkerPeer = {
    listen: handler => { listener = handler; }, close: () => {},
    send: value => {
      const request = value as Record<string, unknown>; sent.push(request);
      const action = request.action;
      listener({ ...request, ok: true, status: action === 'reset' ? 'reset' : action === 'start' ? 'started' : action === 'push' ? 'buffered' : 'decoded',
        rate: 48000, format: action === 'finish' ? 'png' : undefined, width: action === 'finish' ? 1 : undefined, height: action === 'finish' ? 1 : undefined, bytes: action === 'finish' ? png : undefined });
    }
  };
  const client = new ModemClient(peer, 'sstv');
  const result = await client.decodeSstv(new Int16Array(32769));
  expect(result).toMatchObject({ width: 1, height: 1, samples: 32769, rate: 48000 });
  expect([...result!.png.subarray(0,8)]).toEqual([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  expect(sent.map(request => request.action)).toEqual(['reset','start','push','push','finish']);
  const pushes = sent.filter(request => request.action === 'push');
  expect(pushes.map(request => [request.sampleIndex,(request.pcm as Int16Array).length])).toEqual([[0,32768],[32768,1]]);
  client.dispose();
});

it('rejects SSTV stream gaps and stops before the 150 second buffer limit', async () => {
  let listener: (data: unknown) => void = () => {};
  const sent: Record<string, unknown>[] = [];
  const peer: WorkerPeer = { listen: handler => { listener = handler; }, close: () => {}, send: value => { const request=value as Record<string,unknown>;sent.push(request);listener({...request,ok:true,status:request.action==='reset'?'reset':request.action==='start'?'started':'buffered'}); } };
  const client = new ModemClient(peer,'sstv'); const session = await client.startSstvRx();
  await expect(session.push(new Int16Array([1]),1)).rejects.toThrow('lukę');
  await session.push(new Int16Array(32768),0);
  let index=32768;
  while(index+32768<=48000*150) { await session.push(new Int16Array(32768),index);index+=32768; }
  if(index<48000*150) await session.push(new Int16Array(48000*150-index),index);
  await expect(session.push(new Int16Array([1]),48000*150)).rejects.toThrow('150 sekund');
  expect(sent.filter(request=>request.action==='push')).toHaveLength(Math.ceil(48000*150/32768));
  await session.cancel(); client.dispose();
});

it('keeps WAV duration bounded while allowing a 150 second SSTV result', () => {
  expect(pcmToWav(new Int16Array(48000 * 61), 48000, 150)).toHaveLength(44 + 48000 * 61 * 2);
  expect(() => pcmToWav(new Int16Array(48000 * 61), 48000)).toThrow();
  expect(() => pcmToWav(new Int16Array(1), 48000, 151)).toThrow();
});

it('passes the RX tone and polarity to RTTY and requires qualified receiver status before text',async()=>{
 let listener:(data:unknown)=>void=()=>{};let qualified=true;
 const requests:Record<string,unknown>[]=[];
 const peer:WorkerPeer={listen:fn=>{listener=fn;},close:()=>{},send:value=>{
  const q=value as Record<string,unknown>;requests.push(q);
  listener({...q,ok:true,status:q.action==='reset'?'reset':q.action==='start'?'started':'decoded',texts:['CQ 59'],
   ...(qualified?{rttyStatus:{locked:true,accepted:3,rejected:0,markHz:1275,reverse:true,baud:45.45,shiftHz:170}}:{})});
 }};
 const states:unknown[]=[];const client=new ModemClient(peer,'rtty');
 const push=await client.startTextRx(true,{toneHz:1275,onRttyStatus:v=>states.push(v)});
 expect(requests.find(q=>q.action==='start')).toMatchObject({rttyTone:1275,rttyBaud:45.45,rttyShift:170,reverse:true});
 expect(await push(new Int16Array(2048))).toEqual(['CQ 59']);expect(states).toHaveLength(1);
 qualified=false;await expect(push(new Int16Array(2048))).rejects.toThrow('stanu dekodera RTTY');
 client.dispose();
});


it('passes the receive-only DWD profile and rejects unsupported RTTY profile combinations',async()=>{
 let listener:(data:unknown)=>void=()=>{};const requests:Record<string,unknown>[]=[];
 const peer:WorkerPeer={listen:fn=>{listener=fn;},close:()=>{},send:value=>{
  const q=value as Record<string,unknown>;requests.push(q);
  listener({...q,ok:true,status:q.action==='reset'?'reset':'started'});
 }};
 const client=new ModemClient(peer,'rtty');
 await client.startTextRx(false,{toneHz:1275,baud:50,shiftHz:450});
 expect(requests.find(q=>q.action==='start')).toMatchObject({rttyTone:1275,rttyBaud:50,rttyShift:450});
 await expect(client.startTextRx(false,{baud:50,shiftHz:170})).rejects.toThrow('profil');
 client.dispose();
});
