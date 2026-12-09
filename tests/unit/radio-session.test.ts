import { describe, expect, it, vi } from 'vitest';
import { RadioSession, type BrowserPort, type BrowserSerial } from '../../src/lib/radio/session';
import { memoryTxFrequency } from '../../src/lib/cat/memory-details';
import { readingIsFresh, type RadioSnapshot } from '../../src/lib/radio/session-types';
import { admitGeneratedTx, supportsModemMode, type GeneratedTxAdmission } from '../../src/lib/features/transmit/generated-path';
import type { TxProfile } from '../../src/lib/safety/tx-profile';
import { radioSessionSweep } from '../../src/lib/features/measurements/radio-session-sweep';
import { runTxSweep } from '../../src/lib/features/measurements/tx-sweep';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
function memoryFrame(number: number, empty = false): string {
  return ['MT', '007', String(empty ? 0 : 145000000 + number * 1000).padStart(9, '0'),
    '+0000', '0', '0', empty ? '0' : '4', '0', '0', '00', '0', '0',
    `CH${String(number).padStart(3, '0')}`.padEnd(12, ' '), ';'].join('');
}
function fixture(options: { sweepSupport?:boolean; automaticSwr?:boolean; txDropsAfterRm6?:boolean; txOriginAfterRm6?:'rx'|'external'; externalTxAfterSetter?: boolean; breakInOff?:boolean; cwEndMs?:number; displayRestore?: 'normal' | 'ack' | 'word' | 'colour'; holdSpwAck?:boolean; semiShift?: number; id?: string; vendor?: number; malformed?: boolean; silent?: string; vox?: boolean; tx?: boolean; ignoreSetter?: boolean; setterEcho?:boolean; reject?: string; staleEx?: boolean; portOpenError?: unknown; txOrigin?: 'rx' | 'cat' | 'external'; tot?: string; mic?: string; mode?: string; memoryMode?: number; activeMemory?: number; operatingFrequency?: number; vfoFrequency?: number; hold?: string; ignoreStop?: boolean; ignoreOn?: boolean; delayMs?: number; queryTimeoutMs?: number; commandGapMs?: number; replies?: Record<string, string>; failMemoryWrite?:boolean; changedToneOnWrite?:boolean; flipMemoryOnWrite?: boolean; ignoreVm?: boolean; memoryReplies?: Record<number, string>; fullImage?: boolean; corruptSpr?: boolean; holdSpr?: boolean } = {}) {
  const writes: string[] = [];
  const controlReplies:Record<string,string>={};
  const memoryWritten:Record<number,string>={};
  let memoryMode=options.memoryMode ?? 0,activeMemory=options.activeMemory ?? 0,ifTone=0,rit=false,xit=false;
  let scanMode='SC0;';
  let tunerAction = options.automaticSwr ? 1 : 0;
  let voxEnabled=options.vox??false;
  const ports: { source: ReadableStreamDefaultController<Uint8Array>; opened: number; closed: number; uart?: unknown }[] = [];
  const ex = new Map([[6, '0'], [8, '08'], [26, '050'], [33, '0'], [36, options.tot ?? '01'], [74, options.mic ?? '0'], [77, '1'], [108, options.mic ?? '0'], [111, '1'], [112, '0'], [82, '0600'], [83, '07600']]);
  if(options.automaticSwr)ex.set(141,'1');
  let displayByte = 0x12;
  if (options.displayRestore) ex.set(6, '1');
  let txOrigin = options.txOrigin ?? (options.tx ? 'cat' : 'rx');
  let heldCommand=options.hold;
  let txChangeArmed=false;
  let ignoreVoxOff=false;
  const held: (() => void)[] = [];
  const events: string[] = [];
  let choices = 0;
  const states: RadioSnapshot[] = [];
  const serial: BrowserSerial = { requestPort: async () => {
    choices++;
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const calls = { source: undefined as unknown as ReadableStreamDefaultController<Uint8Array>, opened: 0, closed: 0, uart: undefined as unknown };
    const send = (frame: string) => { const deliver = () => { if (!calls.closed) { source.enqueue(encoder.encode(frame.slice(0, 2))); source.enqueue(encoder.encode(frame.slice(2))); } }; if (options.delayMs) setTimeout(deliver, options.delayMs); else deliver(); };
    const port: BrowserPort = {
      getInfo: () => ({ usbVendorId: options.vendor ?? 0x10c4, usbProductId: 0xea70 }),
      readable: new ReadableStream({ start(s) { source = s; calls.source = s; } }),
      writable: new WritableStream({ write(data) {
        const command = decoder.decode(data); writes.push(command); events.push(command);
        if (options.displayRestore && data[2] === 87 && command.startsWith('SPW')) {
          expect([...data]).toEqual([83, 80, 87, 1, 226, 2, 50, 17, 59]);
          if (options.displayRestore !== 'word') displayByte = 2;
          if (options.displayRestore !== 'colour') ex.set(6, '0');
          const ack = () => source.enqueue(Uint8Array.of(65, options.displayRestore === 'ack' ? 0 : 59));
          if (options.holdSpwAck) held.push(ack); else ack();
          return;
        }
        if (data[0] === 83 && data[1] === 80 && data[2] === 82) {
          expect([...data]).toHaveLength(7);
          expect(data[5]).toBe(data.slice(0, 5).reduce((sum, byte) => sum + byte, 0) & 255);
          const address = data[3] * 256 + data[4];
          if (options.displayRestore) expect(address).toBe(0x01e2);
          else if (!options.fullImage) expect([0x324b, 0x328f, 0x32ab, 0x32ef]).toContain(address);
          const reply = Uint8Array.of(...data.slice(0, 5), address === 0x324b || address === 0x32ab ? 59 : 8,
            address === 0x324b ? 8 : address === 0x32ab ? 32 : 0, 0, 59);
          if (options.displayRestore) reply.set([displayByte, 0x32], 5);
          reply[7] = reply.slice(0, 7).reduce((sum, byte) => sum + byte, 0) & 255;
          if (options.corruptSpr) reply[7] ^= 1;
          const deliver = () => { source.enqueue(reply.slice(0, 6)); source.enqueue(reply.slice(6)); };
          if (options.holdSpr) held.push(deliver);
          else deliver();
          return;
        }
        if (options.silent === command) return;
        if (options.reject === command) { send('?;'); return; }
        const known: Record<string, string> = {
          'SC;':scanMode, 'VX;':voxEnabled?'VX1;':'VX0;', 'KR;':'KR0;', 'CS;':'CS0;', 'CO02;':'CO020000;', 'CO03;':'CO030025;', 'SH0;':'SH010;', 'MS;':'MS3;',
          'SD;':'SD0030;','KP;':'KP40;','BI;':options.breakInOff?'BI0;':'BI1;','KS;':'KS020;','KM5;':'KM5;','ID;': `ID${options.id ?? '0670'};`, 'TX;': txOrigin === 'rx' ? 'TX0;' : txOrigin === 'cat' ? 'TX1;' : 'TX2;',
          'FA;': options.malformed ? 'FA014oops00;' : `FA${String(options.vfoFrequency ?? 14074000).padStart(9,'0')};`, 'FB;': 'FB145500000;', 'MD0;': `MD0${options.mode ?? '2'};`,
          'IF;': `IF${String(activeMemory).padStart(3,'0')}${String(options.sweepSupport ? controlReplies['FA;']?.slice(2, -1) ?? options.operatingFrequency ?? options.vfoFrequency ?? 14074000 : options.operatingFrequency ?? controlReplies['FA;']?.slice(2, -1) ?? 14074000).padStart(9,'0')}+0000${Number(rit)}${Number(xit)}${options.mode ?? '2'}${memoryMode}${ifTone}000;`, 'RT;': `RT${Number(rit)};`, 'XT;': `XT${Number(xit)};`, 'FT;': 'FT0;', 'SM0;': 'SM0007;', 'PC;': 'PC010;', 'AG0;': 'AG0030;', 'RG0;': 'RG0128;', 'SQ0;': 'SQ0000;', 'MG;': 'MG050;', 'GT0;': 'GT01;',
          'RM6;': 'RM6000;', 'RM5;': 'RM5000;', 'RM4;': 'RM4000;', 'RM8;': 'RM8123;',
          'PL;': 'PL075;', 'ML1;': 'ML1025;', 'ML0;': 'ML0001;',
          'DT0;':'DT020200229;', 'DT1;':'DT1235959;', 'DT2;':'DT2-0330;', 'PR0;':'PR01;', 'PR1;':'PR11;',
          'CT0;': 'CT01;', 'CN00;': 'CN00008;', 'CN01;': 'CN01000;', 'OS0;': 'OS01;',
          'NB0;':'NB00;','NR0;':'NR00;','RL0;':'RL001;','BC0;':'BC00;','BP00;':'BP00000;','BP01;':'BP01100;',
          'CO00;':'CO000000;','CO01;':'CO011000;','IS0;':'IS0+0000;','RA0;':'RA00;','PA0;':'PA00;','NA0;':'NA00;',
          ...(options.sweepSupport?{'XT;':xit?'XT1;':'XT0;','FT;':'FT0;','PC;':'PC005;','RM6;':'RM6065;','RM5;':'RM5050;'}:{}),...controlReplies,...options.replies
        };
        if (options.automaticSwr) {
          const hz = controlReplies['FA;']?.slice(2, -1) ?? '003650000';
          const mode = controlReplies['MD0;']?.[3] ?? '4';
          const shift = mode === '4' ? controlReplies['OS0;']?.[3] ?? '2' : '2';
          known['PC;'] = controlReplies['PC;'] ?? (mode === '3' ? 'PC020;' : 'PC010;');
          if (/^MD0[34];$/.test(command)) delete controlReplies['PC;'];
          known['IF;'] = `IF000${hz}+0000${Number(rit)}${Number(xit)}${mode}0000${shift};`;
          known['AC;'] = `AC00${tunerAction};`;
          known['FT;'] = controlReplies['FT;'] ?? 'FT1;';
          known['OI;'] = 'OI000003700000+000000200000;';
          known['OS0;'] = controlReplies['OS0;'] ?? 'OS02;';
          if (/^AC00[012];$/.test(command)) {
            tunerAction = Number(command[4]);
            if (tunerAction === 2) txOrigin = 'cat';
            return;
          }
          if (command === 'AC;' && tunerAction === 2) {
            send(known['AC;']);
            tunerAction = 1;
            txOrigin = 'rx';
            return;
          }
          if (/^FT[01];$/.test(command)) {
            controlReplies['FT;'] = command;
            return;
          }
        }
        if (options.semiShift !== undefined) {
          const hz = controlReplies['FA;']?.slice(2, -1) ?? String(options.vfoFrequency).padStart(9, '0');
          known['IF;'] = 'IF000' + hz + '+000000B0000' + options.semiShift + ';';
        }
        const memory = /^MT(\d{3});$/.exec(command);
        if (memory) known[command] = memoryWritten[Number(memory[1])] ?? options.memoryReplies?.[Number(memory[1])] ?? memoryFrame(Number(memory[1]));
        const memorySetter=/^MT([0-9]{3})(.{35});$/.exec(command);
        if(memorySetter){if(!options.ignoreSetter){memoryWritten[Number(memorySetter[1])]='MT007'+memorySetter[2]+';';if(options.flipMemoryOnWrite)memoryMode=1;if(options.changedToneOnWrite)ifTone=1;}if(options.failMemoryWrite)throw new Error('MT writer failed after possible SET');return;}
        const recall = /^MC(\d{3});$/.exec(command);
        if (recall) { if (!options.ignoreSetter) {memoryMode = 1; activeMemory = Number(recall[1]);} return; }
        if(command==='VM;'){if(!options.ignoreVm){memoryMode=memoryMode === 0 || memoryMode === 2 ? 1 : 0; if(memoryMode === 1 && !activeMemory)activeMemory=1;}return;}
        const controlSetter=/^(SH0|SD|DT[012]|PR[01]|FA|FB|MD0|RT|XT|CT0|CN0[01]|OS0|AG0|RG0|SQ0|MG|PC|PL|ML[01]|GT0|NB0|NR0|RL0|BC0|BP0[01]|CO0[0-3]|IS0|RA0|PA0|NA0)([^;]+);$/.exec(command);
        if(controlSetter){if(options.externalTxAfterSetter)txOrigin='external';if(options.setterEcho)send(command);if(!options.ignoreSetter){controlReplies[controlSetter[1]+';']=command;if(controlSetter[1]==='RT')rit=controlSetter[2]==='1';if(controlSetter[1]==='XT')xit=controlSetter[2]==='1';}return;}
        if(command==='KYA;'){txOrigin='cat';if(options.cwEndMs)setTimeout(()=>txOrigin='rx',options.cwEndMs);return;}
        if(/^SC[012];$/.test(command)){scanMode=command;return;}
        if(command==='VX1;'){if(!options.ignoreSetter)voxEnabled=true;return;}
        if(command==='VX0;'){if(!options.ignoreSetter&&!ignoreVoxOff)voxEnabled=false;return;}
        if(command==='BI1;'){controlReplies['BI;']='BI1;';return;}
        if(command==='BI0;'){txOrigin='rx';controlReplies['BI;']='BI0;';return;}
        if(/^KM5.+;$/.test(command)||/^KS[0-9]{3};$/.test(command)){if(!options.ignoreSetter)controlReplies[command.startsWith('KM')?'KM5;':'KS;']=command;return;}
        if (command === 'TX1;') { if (!options.ignoreOn) txOrigin = 'cat'; return; }
        if (command === 'TX0;') { if (!options.ignoreStop && txOrigin !== 'external') txOrigin = 'rx'; return; }
        if ((heldCommand ?? options.hold) === command) { held.push(() => send(known[command])); return; }
        const query = /^EX(\d{3});$/.exec(command);
        const setter = /^EX(\d{3})([^;]+);$/.exec(command);
        if (query) { const number = Number(query[1]); send(`EX${query[1]}${options.staleEx ? '1' : ex.get(number) ?? '0'};`); }
        else if (setter) { if (options.setterEcho) send(command); if (!options.ignoreSetter) ex.set(Number(setter[1]), setter[2]); }
        else if (known[command]) { send(known[command]); if(command==='RM6;'&&txChangeArmed){txChangeArmed=false;if(options.txDropsAfterRm6)txOrigin='rx';else if(options.txOriginAfterRm6)txOrigin=options.txOriginAfterRm6;} }
        else throw new Error('Unexpected wire command: ' + command);
      } }),
      open: async uart => { calls.opened++; calls.uart = uart; if (options.portOpenError) throw options.portOpenError; }, close: async () => { events.push('close'); calls.closed++; }
    };
    ports.push(calls);
    return port;
  } };
  const session = new RadioSession({ serial, commandGapMs: options.commandGapMs ?? 0, onState: state => states.push(state), hasUserGesture: () => true, queryTimeoutMs: options.queryTimeoutMs ?? 40, pollIntervalMs: 0 });
  return { session, writes, ports, states, ex, events, releaseHeld: () => { held.shift()?.(); }, setHold:(value:string|undefined)=>{heldCommand=value;options.hold=value;}, setAfterRm6TxChange:()=>{txChangeArmed=true;}, setIgnoreVoxOff:(value:boolean)=>{ignoreVoxOff=value;}, setOrigin: (value: 'rx' | 'cat' | 'external') => { txOrigin = value; }, setVoxState:(value:boolean)=>{voxEnabled=value;}, setMemoryState:(mode:number,channel:number,scan='SC0;')=>{memoryMode=mode;activeMemory=channel;scanMode=scan;}, choices: () => choices };
}
const connectOptions = { baudRate: 4800, flowControl: 'hardware' as const };

it('holds and releases PTT on a recalled channel without changing radio settings', async () => {
  const f = fixture({mode: 'B', replies: {'FA;': 'FA145550000;', 'IF;': 'IF003145550000+000000B10000;'}});
  try {
    await f.session.connect(connectOptions);
    f.writes.length = 0;
    await expect(f.session.checkManualPtt()).resolves.toMatchObject({mode: 'FM-N', frequencyHz: 145550000, memoryMode: 1, memoryChannel: 3});
    expect(f.writes.every(command => /^(?:ID|TX|VX|IF);$/.test(command))).toBe(true);
    f.writes.length = 0;
    await f.session.startManualTx();
    expect(f.session.state.manualTx.phase).toBe('on');
    expect(f.writes.some(command => /^EX\d{3};$/.test(command))).toBe(false);
    await f.session.stopManualTx();
    expect(f.session.state.manualTx.phase).toBe('idle');
    expect(f.writes.filter(command => /^TX[01];$/.test(command))).toEqual(['TX1;', 'TX0;']);
    expect(f.writes.some(command => /^(?:FA\d|MC\d|MT\d|VM;)/.test(command))).toBe(false);
  } finally { await f.session.disconnect(); }
});

it('blocks manual PTT when the operator starts PMS on the radio after WebDeck connected', async () => {
  const f=fixture();
  try{
    await f.session.connect(connectOptions);
    f.setMemoryState(5,100,'SC1;');
    f.writes.length=0;
    await expect(f.session.startManualTx()).rejects.toThrow('skan PMS');
    expect(f.writes).toContain('SC;');
    expect(f.writes).not.toContain('TX1;');
    expect(f.session.state.pmsScan?.value).toBe('active');
  }finally{await f.session.disconnect();}
});

it('runs a bounded two point SWR sweep through the fake RadioSession only with a confirmed H04 profile', async () => {
  const f=fixture({sweepSupport:true,mode:'4',vfoFrequency:145550000,commandGapMs:25});
  const binding={model:'FT-991A' as const,firmware:'fake',os:'test',browser:'vitest',usbMapping:'enhanced-0',catProfile:'fake'};
  const profile:TxProfile={binding,status:'accepted',maxObservationAgeMs:6000,paths:{swr:{status:'accepted',noRekey:'pass',cutoffMs:2000,evidenceHash:'fake-h04-swr',audio:'none',swrPolicy:'accepted',allowedModes:['FM'],txRangesHz:[[145500000,145600000]],maxPowerW:5}}};
  try {
    await f.session.connect(connectOptions);
    const token=f.session.reserveTxSweep();
    const io=radioSessionSweep(f.session,{binding,profile,confirmed:true,inhibited:false,now:Date.now},token);
    const controller=new AbortController();
    const result=await runTxSweep(io,{frequenciesHz:[145550000,145551000],allowedRangesHz:[[145500000,145600000]],allowedModes:['FM'],maxPowerW:5,maxSWR:2,maxObservationAgeMs:6000,maxTxOnMs:2000,stopTimeoutMs:500,signal:controller.signal},Date.now);
    f.session.releaseTxSweep(token);
    expect(result.samples.map(sample=>sample.frequencyHz)).toEqual([145550000,145551000]);
    expect(f.writes.filter(command=>command==='TX1;')).toHaveLength(2);
    expect(f.writes.filter(command=>command==='TX0;')).toHaveLength(2);
  } finally { await f.session.disconnect(); }
},15000);

it('refuses SWR keying with the uncommissioned profile-based authority', async () => {
  const f=fixture({sweepSupport:true,mode:'4',vfoFrequency:145550000});
  const binding={model:'FT-991A' as const,firmware:'fake',os:'test',browser:'vitest',usbMapping:'enhanced-0',catProfile:'fake'};
  try {
    await f.session.connect(connectOptions);
    const token=f.session.reserveTxSweep();
    const io=radioSessionSweep(f.session,{binding,profile:null,confirmed:false,inhibited:false,now:Date.now},token);
    await expect(runTxSweep(io,{frequenciesHz:[145550000,145551000],allowedRangesHz:[[145500000,145600000]],allowedModes:['FM'],maxPowerW:5,maxSWR:2,maxObservationAgeMs:6000,maxTxOnMs:2000,stopTimeoutMs:500,signal:new AbortController().signal},Date.now)).rejects.toThrow('TX SWR zablokowany');
    expect(f.writes).not.toContain('TX1;');
    f.session.releaseTxSweep(token);
  } finally { await f.session.disconnect(); }
});

it('does not key or STOP a foreign manual PTT while a SWR series is reserved', async () => {
  const f=fixture({sweepSupport:true,mode:'4',vfoFrequency:145550000,txOrigin:'external'});
  try {
    await f.session.connect(connectOptions);
    const token=f.session.reserveTxSweep();
    await expect(f.session.keySweep(token,()=>true)).rejects.toThrow();
    expect(f.writes).not.toContain('TX1;');
    const count=f.writes.filter(command=>command==='TX0;').length;
    await f.session.stopSweep(f.session.state.epoch,token);
    expect(f.writes.filter(command=>command==='TX0;')).toHaveLength(count);
  } finally { await f.session.disconnect(); }
});

it('fences a SWR reservation and STOP to its original connection epoch', async () => {
  const f=fixture({sweepSupport:true,mode:'4',vfoFrequency:145550000});
  try {
    await f.session.connect(connectOptions);
    const token=f.session.reserveTxSweep(), oldEpoch=f.session.state.epoch;
    await f.session.disconnect();
    await f.session.connect(connectOptions);
    expect(f.session.state.epoch).not.toBe(oldEpoch);
    const writes=f.writes.filter(command=>command==='TX0;').length;
    await expect(f.session.stopSweep(oldEpoch,token)).rejects.toThrow('obcej serii');
    expect(f.writes.filter(command=>command==='TX0;')).toHaveLength(writes);
    const next=f.session.reserveTxSweep();
    f.session.releaseTxSweep(next);
  } finally { await f.session.disconnect(); }
});

it('keeps PTT active on a recalled channel when VFO A is tuned to another frequency', async () => {
  const f = fixture({ mode: 'B', memoryMode: 1, activeMemory: 3, operatingFrequency: 439000000, vfoFrequency: 145550000 });
  try {
    await f.session.connect(connectOptions);
    f.writes.length = 0;
    await f.session.startManualTx();
    expect(f.writes).toContain('TX1;');
    expect(f.session.state.manualTx.phase).toBe('on');
    await f.session.stopManualTx();
    expect(f.writes.filter(command => /^TX[01];$/.test(command))).toEqual(['TX1;', 'TX0;']);
  } finally { await f.session.disconnect(); }
});

it('keys a recalled FM-N repeater channel using its current radio frequency and offset settings', async () => {
  const f = fixture({ mode: 'B', replies: { 'FA;': 'FA439000000;', 'IF;': 'IF003439000000+000000B10002;', 'EX083;': 'EX08307600;' } });
  try {
    await f.session.connect(connectOptions);
    f.writes.length = 0;
    await expect(f.session.checkManualPtt()).resolves.toMatchObject({ receiveFrequencyHz: 439000000, frequencyHz: 439000000 });
    await f.session.startManualTx();
    expect(f.writes).toContain('TX1;');
    expect(f.session.state.manualTx.phase).toBe('on');
    await new Promise(resolve => setTimeout(resolve, 450));
    expect(f.session.state.swrRaw?.value).toBe(0);
    expect(f.session.state.powerOutputRaw?.value).toBe(0);
    expect(f.session.state.alcRaw?.value).toBe(0);
    await f.session.stopManualTx();
    expect(f.session.state.manualTx.phase).toBe('idle');
  } finally { await f.session.disconnect(); }
});

it('recalls a channel and returns to VFO with readback and no keying', async () => {
  const f = fixture();
  try {
    await f.session.connect(connectOptions);
    f.writes.length = 0;
    await f.session.selectOperatingPosition(7);
    expect(f.session.state.memoryChannel?.value).toBe(7);
    expect(f.session.state.vfoMode?.value).toBe(1);
    await f.session.selectOperatingPosition();
    expect(f.session.state.vfoMode?.value).toBe(0);
    expect(f.session.state.memoryChannel).toBeUndefined();
    expect(f.writes.filter(command => /^(?:MC|VM|TX[01])/.test(command))).toEqual(['MC007;', 'VM;']);
  } finally { await f.session.disconnect(); }
});

it('switches between VFO and MEM and steps over rejected and empty memories', async () => {
  const f = fixture({memoryReplies: {2: '?;', 3: memoryFrame(3, true)}});
  try {
    await f.session.connect(connectOptions);
    f.writes.length = 0;
    await f.session.selectOperatingPosition('mem');
    expect(f.session.state.memoryChannel?.value).toBe(1);
    await f.session.selectOperatingPosition('next');
    expect(f.session.state.memoryChannel?.value).toBe(4);
    await f.session.selectOperatingPosition('previous');
    expect(f.session.state.memoryChannel?.value).toBe(1);
    await f.session.selectOperatingPosition('previous');
    expect(f.session.state.memoryChannel?.value).toBe(99);
    await f.session.selectOperatingPosition();
    expect(f.session.state.vfoMode?.value).toBe(0);
    expect(f.writes.filter(command => /^(?:MC|VM|TX[01]|FA[0-9])/.test(command)))
      .toEqual(['VM;', 'MC004;', 'MC001;', 'MC099;', 'VM;']);
  } finally { await f.session.disconnect(); }
});

it('reports a recalled channel as unconfirmed when the radio ignores the command', async () => {
  const f = fixture({ignoreSetter: true});
  try {
    await f.session.connect(connectOptions);
    await expect(f.session.selectOperatingPosition(7)).rejects.toThrow('nie potwierdziło');
    expect(f.session.state.memoryChannel).toBeUndefined();
    expect(f.writes).not.toContain('TX1;');
  } finally { await f.session.disconnect(); }
});

describe('configuration-only radio session', () => {
  it('does nothing until the operator asks, identifies the rig and publishes real decoded readings', async () => {
    const f = fixture(); expect(f.choices()).toBe(0); expect(f.writes).toEqual([]);
    await f.session.connect(connectOptions);
    expect(f.session.state.status).toBe('ready');
    expect(f.session.state.identity?.value).toBe('0670');
    expect(f.session.state.frequencyA?.value).toBe(14074000);
    expect(f.session.state.frequencyB?.value).toBe(145500000);
    expect(f.session.state.mode?.value).toBe('USB');
    expect(f.session.state.sMeter?.value).toBe(7);
    expect(f.ports[0].uart).toEqual({ baudRate: 4800, dataBits: 8, stopBits: 2, parity: 'none', flowControl: 'hardware' });
    expect(f.writes.some(frame => /^(TX[012]|MX|KY|VX[01]|AC|PB|LM|FA[0-9]|FB[0-9])/.test(frame))).toBe(false);
    await f.session.disconnect(); expect(f.ports[0].closed).toBe(1);
  });
  it('rejects an unrelated USB device before opening it', async () => {
    const f = fixture({ vendor: 123 });
    await expect(f.session.connect(connectOptions)).rejects.toBeDefined();
    expect(f.ports[0].opened).toBe(0); expect(f.writes).toEqual([]);
  });
  it('does not poll an unconfirmed radio identity', async () => {
    const f = fixture({ id: '0570' });
    await expect(f.session.connect(connectOptions)).rejects.toThrow('FT-991A');
    expect(f.writes).toEqual(['ID;']); expect(f.session.state.status).toBe('error');
  });
  it('rejects unsafe EX and injection before any additional wire traffic', async () => {
    const f = fixture(); await f.session.connect(connectOptions); const count = f.writes.length;
    for (const number of [31, 33, 36, 60, 71, 108]) expect(() => f.session.writeEx(number, '1', '0')).toThrow();
    expect(() => f.session.writeEx(6, '1;TX1;', '0')).toThrow();
    expect(f.writes).toHaveLength(count); await f.session.disconnect();
  });
  it('writes a cosmetic EX only after RX, VOX and original-value checks and a separate readback', async () => {
    const f = fixture(); await f.session.connect(connectOptions); await f.session.readEx(6); f.writes.length = 0;
    const result = await f.session.writeEx(6, '2', '0');
    expect(f.writes).toEqual(['IF;','TX;', 'VX;', 'EX006;', 'EX0062;', 'TX;', 'EX006;']);
    expect(result.status).toBe('confirmed'); expect(result.raw).toBe('2');
    await f.session.disconnect();
  });
  it('does not mistake a setter echo for readback when the rig ignores the change', async () => {
    const f = fixture({ setterEcho: true, ignoreSetter: true }); await f.session.connect(connectOptions);
    const result = await f.session.writeEx(6, '2', '0');
    expect(result.status).toBe('mismatch'); expect(result.raw).toBe('0');
    await f.session.disconnect();
  });
  it.each([{ tx: true }, { vox: true }])('refuses EX writes while TX or VOX is active: %j', async options => {
    const f = fixture(options); await f.session.connect(connectOptions); f.writes.length = 0;
    await expect(f.session.writeEx(6, '2', '0')).rejects.toThrow('RX');
    expect(f.writes).not.toContain('EX0062;'); await f.session.disconnect();
  });
  it('refuses to overwrite an EX value changed on the front panel', async () => {
    const f = fixture({ staleEx: true }); await f.session.connect(connectOptions);
    await expect(f.session.writeEx(6, '2', '0')).rejects.toThrow('zmieniła');
    expect(f.writes).not.toContain('EX0062;'); await f.session.disconnect();
  });
  it('shows unsupported fields as unknown without fabricating a default or killing the valid connection', async () => {
    const f = fixture({ reject: 'GT0;' }); await f.session.connect(connectOptions);
    expect(f.session.state.status).toBe('ready'); expect(f.session.state.agc).toBeUndefined();
    await f.session.disconnect();
  });
  it('invalidates the connection on a truncated or corrupted numeric reply', async () => {
    const f = fixture({ malformed: true }); await expect(f.session.connect(connectOptions)).rejects.toBeDefined();
    expect(f.session.state.status).toBe('error'); expect(f.session.state.frequencyA).toBeUndefined();
    await f.session.disconnect();
  });
  it('does not retry or auto reconnect after an unanswered command', async () => {
    const f = fixture({ silent: 'FA;' }); await expect(f.session.connect(connectOptions)).rejects.toBeDefined();
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(f.writes.filter(frame => frame === 'FA;')).toHaveLength(1); expect(f.choices()).toBe(1); expect(f.session.state.status).toBe('error');
    await f.session.disconnect();
  });
  it('reconnect requires a new chooser and discards old EX readings', async () => {
    const f = fixture(); await f.session.connect(connectOptions); await f.session.readEx(6);
    const oldReading = f.session.state.frequencyA;
    const oldEpoch = f.session.state.epoch;
    await f.session.disconnect();
    await f.session.connect(connectOptions);
    expect(f.choices()).toBe(2); expect(f.session.state.ex).toEqual({});
    expect(f.session.state.epoch).not.toBe(oldEpoch);
    expect(readingIsFresh(f.session.state, oldReading)).toBe(false);
    await f.session.disconnect();
  });
  it('shows a safe browser error name without exposing the native error message or device path', async () => {
    const f = fixture({ portOpenError: new DOMException('private-device-path-or-message', 'NetworkError') });
    await expect(f.session.connect(connectOptions)).rejects.toThrow('(NetworkError)');
    expect(f.session.state.error).toContain('NetworkError');
    expect(f.session.state.error).not.toContain('private-device-path-or-message');
  });

});


const settle = async () => { for (let i = 0; i < 1000; i++) await Promise.resolve(); };
describe('manual commissioning PTT ownership and cancellation', () => {
  it('keeps the connection when a held PTT interrupts the paced initial state refresh', async () => {
    const f = fixture({ commandGapMs: 25, queryTimeoutMs: 1000 });
    const connecting = f.session.connect(connectOptions).then(() => null, error => error);
    try {
      await vi.waitFor(() => expect(f.session.state.status).toBe('ready'));
      const starting = f.session.startManualTx().then(() => null, error => error);
      expect(await connecting).toBeNull();
      expect(await starting).toBeNull();
      expect(f.session.state.status).toBe('ready');
      expect(f.session.state.manualTx.phase).toBe('on');
      await f.session.stopManualTx();
      expect(f.session.state.txOrigin?.value).toBe('rx');
    } finally { await f.session.disconnect(); }
  });

  it('does a fresh radio-state proof for each intent and confirms both ON and STOP by reads', async () => {
    const f = fixture(); await f.session.connect(connectOptions); f.writes.length = 0;
    await f.session.startManualTx();
    expect(f.session.state.manualTx.phase).toBe('on'); expect(f.session.state.txOrigin?.value).toBe('cat');
    expect(f.writes.filter(frame => frame === 'ID;').length).toBeGreaterThanOrEqual(2);
    expect(f.writes.filter(frame => frame === 'IF;').length).toBeGreaterThanOrEqual(2);
    expect(f.writes.some(frame => /^EX\d{3};$/.test(frame))).toBe(false);
    expect(f.writes.filter(frame => frame === 'TX1;')).toHaveLength(1);
    await f.session.stopManualTx();
    expect(f.writes.slice(-3)).toEqual(['TX0;', 'ID;', 'TX;']);
    expect(f.session.state.manualTx.phase).toBe('idle'); expect(f.session.state.txOrigin?.value).toBe('rx');
    await f.session.disconnect();
  });
  it.each(['aprs','sstv'] as const)('checks the split %s transmitter at the CAT writer', async path => {
    const valid = path === 'aprs' ? '4' : '2';
    const replies = {'FT;':'FT1;', 'OI;':'OI000145500000+000000300000;'};
    const f = fixture({mode:valid, replies});
    f.ex.set(106,'1'); f.ex.set(109,'1');
    const start = () => f.session.startManualTx({source:'file', ready:()=>true,
      beforeKey:proof=>proof.frequencyHz===145500000 && supportsModemMode(path,proof.mode)});
    await f.session.connect(connectOptions);
    try {
      await expect(start()).rejects.toThrow();
      expect(f.writes).not.toContain('TX1;');
      replies['OI;']='OI000145500000+000000'+valid+'00000;';
      await f.session.setControl('mode','CW-U');
      await start();
      await f.session.stopManualTx();
      expect(f.writes.filter(command=>command==='TX1;')).toHaveLength(1);
      expect(f.writes).toContain('TX0;');
    } finally { await f.session.disconnect(); }
  });

  it.each(['6','9'])('native FSK split checks B mode %s and STOP returns RX',async mode=>{
    const replies={'FT;':'FT1;','OI;':'OI000014080000+000000200000;'};
    const f=fixture({mode,replies});
    f.ex.set(47,'0');f.ex.set(71,'0');f.ex.set(76,'0');f.ex.set(108,'0');f.ex.set(60,'0');f.ex.set(96,'1');f.ex.set(98,'0');f.ex.set(100,'0');f.ex.set(101,'1');
    await f.session.connect(connectOptions);
    try{
      const grant=f.session.armFtTx();
      await expect(f.session.startFskTx(grant,()=>true,()=>true)).rejects.toThrow();
      expect(f.writes).not.toContain('TX1;');
      await f.session.setControl('mode','USB');
      replies['OI;']='OI000014080000+000000'+mode+'00000;';
      await f.session.startFskTx(grant,()=>true,proof=>proof.frequencyHz===14080000);
      expect(f.session.state.manualTx.phase).toBe('on');
      await f.session.stopManualTx(true);
      expect(f.session.state.manualTx.phase).toBe('idle');
      expect(f.writes.filter(command=>command==='TX1;')).toHaveLength(1);
      expect(f.writes).toContain('TX0;');
    }finally{await f.session.disconnect();}
  });
  it('admits USB PTT with the live audio readiness fence', async () => {
    const f = fixture(); f.ex.set(108, '1'); f.ex.set(111, '1'); await f.session.connect(connectOptions); f.writes.length = 0;
    let ready = true;
    await f.session.startManualTx({ source: 'usb', ready: () => ready });
    expect(f.session.state.manualTx.phase).toBe('on');
    expect(f.writes.some(frame => /^EX\d{3};$/.test(frame))).toBe(false);
    expect(f.writes.filter(frame => frame === 'TX1;')).toHaveLength(1);
    await f.session.stopManualTx(); await f.session.disconnect();
  });
  it.each(['aprs','sstv'] as const)('keys one generated %s emission with synthetic admission, STOPs, and never replays after reconnect', async path => {
    const f = fixture({mode:path === 'aprs' ? '4' : '2'});
    if (path === 'sstv') { f.ex.set(106, '1'); f.ex.set(109, '1'); }
    const binding = {model:'FT-991A' as const,firmware:'1.XX',os:'test',browser:'Chrome',usbMapping:'USB',catProfile:'test'};
    const generatorPath = {
      status:'accepted',noRekey:'pass',cutoffMs:1200,evidenceHash:'sha256:synthetic',audio:'generator',
      swrPolicy:'accepted',allowedModes:[path === 'aprs' ? 'FM' : 'USB'],
      txRangesHz:[path === 'aprs' ? [144_000_000,148_000_000] : [14_000_000,15_000_000]],maxPowerW:5
    } as const;
    const profile: TxProfile = {binding,status:'accepted',maxObservationAgeMs:5000,paths:{[path]:generatorPath}};
    let beforeKeyCalls = 0;
    const syntheticAdmission: GeneratedTxAdmission = {
      connected:true,owner:true,epoch:'synthetic-epoch',binding,profile,profileConfirmed:true,
      radio:{epoch:'synthetic-epoch',queryId:'readback-1',receivedAtMs:1000,ptt:false,vox:false,
        effectiveTxHz:path === 'aprs' ? 145_000_000 : 14_230_000,mode:path === 'aprs' ? 'FM' : 'USB',powerW:3},
      audio:{microphone:false,txOutput:true,generator:true},inhibited:false,stopUnconfirmed:false,busy:false,now:1001
    };
    await f.session.connect(connectOptions);
    f.writes.length = 0;
    try {
      await f.session.startManualTx({source:'file',ready:() => true,beforeKey:() => {
        beforeKeyCalls++;
        return admitGeneratedTx(syntheticAdmission,path).allowed;
      }});
      expect(beforeKeyCalls).toBe(1);
      expect(f.writes.filter(command => command === 'TX1;')).toHaveLength(1);
      await f.session.stopManualTx();
      expect(f.writes.filter(command => command === 'TX0;')).toHaveLength(1);
      await f.session.disconnect();
      f.writes.length = 0;
      await f.session.connect(connectOptions);
      expect(f.writes).not.toContain('TX1;');
      expect(f.session.state.manualTx.phase).toBe('idle');
    } finally { await f.session.disconnect(); }
  });
  it('handles CAT stream loss during accepted generated TX and does not replay after recovery', async () => {
    const f = fixture({mode:'4'});
    const binding = {model:'FT-991A' as const,firmware:'1.XX',os:'test',browser:'Chrome',usbMapping:'USB',catProfile:'test'};
    const profile: TxProfile = {binding,status:'accepted',maxObservationAgeMs:5000,paths:{aprs:{
      status:'accepted',noRekey:'pass',cutoffMs:1200,evidenceHash:'sha256:synthetic',audio:'generator',
      swrPolicy:'accepted',allowedModes:['FM'],txRangesHz:[[144_000_000,148_000_000]],maxPowerW:5
    }}};
    const syntheticAdmission: GeneratedTxAdmission = {
      connected:true,owner:true,epoch:'synthetic-epoch',binding,profile,profileConfirmed:true,
      radio:{epoch:'synthetic-epoch',queryId:'readback-1',receivedAtMs:1000,ptt:false,vox:false,effectiveTxHz:145_000_000,mode:'FM',powerW:3},
      audio:{microphone:false,txOutput:true,generator:true},inhibited:false,stopUnconfirmed:false,busy:false,now:1001
    };
    await f.session.connect(connectOptions); f.writes.length = 0;
    try {
      await f.session.startManualTx({source:'file',ready:() => true,beforeKey:() => admitGeneratedTx(syntheticAdmission,'aprs').allowed});
      expect(f.writes.filter(command => command === 'TX1;')).toHaveLength(1);
      f.ports[0]!.source.error(new Error('synthetic CAT stream loss'));
      await vi.waitFor(() => expect(f.session.state.status).toBe('error'));
      expect(f.writes.filter(command => command === 'TX1;')).toHaveLength(1);
      await f.session.connect(connectOptions);
      expect(f.writes.filter(command => command === 'TX1;')).toHaveLength(1);
      expect(f.session.state.manualTx.phase).toBe('unknown');
    } finally { await f.session.disconnect(); }
  });
  it.each(['1','2'])('requires fresh REAR and USB before file PTT in SSB mode %s', async mode => {
    const f = fixture({mode});
    await f.session.connect(connectOptions);
    const start = () => f.session.startManualTx({ source: 'file', ready: () => true });
    try {
      for (const [mic, port] of [['0','1'], ['1','0'], ['1','2']]) {
        f.ex.set(106, mic); f.ex.set(109, port);
        f.writes.length = 0;
        await expect(start()).rejects.toThrow('SSB MIC SELECT = REAR');
        expect(f.writes).toContain('EX106;');
        expect(f.writes).toContain('EX109;');
        expect(f.writes).not.toContain('TX1;');
      }
      f.ex.set(109, '1');
      f.writes.length = 0;
      await start();
      expect(f.writes.indexOf('TX1;')).toBeGreaterThan(f.writes.indexOf('EX109;'));
      expect(f.session.state.manualTx.phase).toBe('on');
      await f.session.stopManualTx();
    } finally { await f.session.disconnect(); }
  });

  it('checks the opposite VFO mode for split file PTT', async () => {
    const replies = { 'FT;': 'FT1;', 'OI;': 'OI000144325000+000000200000;' };
    const f = fixture({mode:'4', replies});
    await f.session.connect(connectOptions);
    try {
      f.writes.length = 0;
      await expect(f.session.startManualTx({source:'file', ready:() => true})).rejects.toThrow('SSB MIC SELECT');
      expect(f.writes).not.toContain('TX1;');
      replies['OI;'] = 'OI000433512500+000000B00000;';
      f.writes.length = 0;
      await f.session.startManualTx({source:'file', ready:() => true});
      expect(f.writes).not.toContain('EX106;');
      expect(f.session.state.manualTx.phase).toBe('on');
      await f.session.stopManualTx();
    } finally { await f.session.disconnect(); }
  });
  it('keys one FT slot only with the armed epoch, matching dial and confirmed DATA-U USB route', async () => {
    const f = fixture({mode:'C'});
    await f.session.connect(connectOptions);
    const key = f.session.armFtTx();
    f.ex.set(70,'1');
    f.ex.set(72,'1');
    try {
      await expect(f.session.startFtTx(Symbol(), 14074000, () => true, () => true)).rejects.toThrow();
      await expect(f.session.startFtTx(key, 14080000, () => true, () => true)).rejects.toThrow();
      await expect(f.session.startFtTx(key, 14074000, () => true, () => false)).rejects.toThrow();
      f.ex.set(72,'2');
      await expect(f.session.startFtTx(key, 14074000, () => true, () => true)).rejects.toThrow('EX070/EX072');
      expect(f.writes).not.toContain('TX1;');
      f.ex.set(72,'1');
      await f.session.startFtTx(key, 14074000, () => true, () => true);
      expect(f.session.state.manualTx.phase).toBe('on');
      await f.session.stopManualTx(true);
      await expect(f.session.startFtTx(key, 14074000, () => true, () => true)).rejects.toThrow();
      expect(f.writes.filter(command => command === 'TX1;')).toHaveLength(1);
    } finally { await f.session.disconnect(); }
  });
  it('rejects a USB start when routing is not ready before CAT submission', async () => {
    const f = fixture(); f.ex.set(108, '1'); f.ex.set(111, '1'); await f.session.connect(connectOptions); f.writes.length = 0;
    await expect(f.session.startManualTx({ source: 'usb', ready: () => false })).rejects.toThrow('USB');
    expect(f.writes).not.toContain('TX1;'); expect(f.writes).not.toContain('TX0;');
    await f.session.disconnect();
  });
  it('stops USB TX if the live readiness fence drops during post-ON proof', async () => {
    const f = fixture(); f.ex.set(108, '1'); f.ex.set(111, '1'); await f.session.connect(connectOptions); f.writes.length = 0;
    let checks = 0;
    await expect(f.session.startManualTx({ source: 'usb', ready: () => ++checks < 4 })).rejects.toThrow('USB');
    expect(f.writes.filter(frame => frame === 'TX1;')).toHaveLength(1);
    expect(f.writes).toContain('TX0;'); expect(f.session.state.manualTx.phase).toBe('idle');
    await f.session.disconnect();
  });
  it('keeps the USB readiness fence active during periodic CAT TX proof', async () => {
    vi.useFakeTimers(); const f = fixture(); f.ex.set(108, '1'); f.ex.set(111, '1');
    try {
      await f.session.connect(connectOptions); let ready = true;
      await f.session.startManualTx({ source: 'usb', ready: () => ready }); ready = false;
      await vi.advanceTimersByTimeAsync(250);
      expect(f.writes).toContain('TX0;'); expect(f.session.state.manualTx.phase).toBe('idle');
      expect(f.writes.filter(frame => frame === 'TX1;')).toHaveLength(1);
    } finally { await f.session.disconnect(); vi.useRealTimers(); }
  });
  it.each([{ vox: true }])('refuses ON while native VOX is armed: %j', async options => {
    const f = fixture(options); await f.session.connect(connectOptions);
    await expect(f.session.startManualTx()).rejects.toBeDefined();
    expect(f.writes).not.toContain('TX1;'); expect(f.writes).not.toContain('TX0;');
    await f.session.disconnect();
  });
  it('owns native VOX only after a click and disarms it through a fresh CAT barrier', async()=>{
    const f=fixture();
    try{
      await f.session.connect(connectOptions); f.writes.length=0;
      await f.session.armNativeVox(()=>true);
      expect(f.writes).toContain('VX1;');
      expect(f.session.state.nativeVoxSession?.value).toBe('armed-rx');
      f.writes.length=0;
      await f.session.stopNativeVox();
      expect(f.writes).toEqual(['VX0;','ID;','VX;','TX;']);
      expect(f.session.state.nativeVoxSession?.value).toBe('disarmed');
    }finally{await f.session.disconnect();}
  });
  it('admits only one pending native VOX arm intent',async()=>{
    const f=fixture();
    try{
      await f.session.connect(connectOptions); f.writes.length=0;
      const first=f.session.armNativeVox(()=>true);
      await expect(f.session.armNativeVox(()=>true)).rejects.toThrow(/VOX/);
      await first;
      expect(f.writes.filter(command=>command==='VX1;')).toHaveLength(1);
      await f.session.stopNativeVox();
    }finally{await f.session.disconnect();}
  });
  it('clears an undispatched VOX arm on disconnect and permits a later session mutation',async()=>{
    const f=fixture();
    try{
      await f.session.connect(connectOptions); f.setHold('IF;');
      const arm=f.session.armNativeVox(()=>true);
      await new Promise(resolve=>setTimeout(resolve,0));
      expect(f.writes).toContain('IF;');
      await f.session.disconnect();
      await expect(arm).rejects.toBeDefined();
      expect(f.writes).not.toContain('VX1;');
      f.setHold(undefined);
      await f.session.connect(connectOptions);
      await expect(f.session.setControl('afGain',31)).resolves.toBeUndefined();
    }finally{await f.session.disconnect();}
  });
  it('blocks manual PTT when the operator arms VX on the radio after connect',async()=>{
    const f=fixture();
    try{
      await f.session.connect(connectOptions); f.setVoxState(true); f.writes.length=0;
      await expect(f.session.startManualTx()).rejects.toThrow(/VOX/);
      expect(f.writes).not.toContain('TX1;');
    }finally{await f.session.disconnect();}
  });
  it('keeps native VOX recovery unknown after a failed STOP and later poll',async()=>{
    const f=fixture();
    try{
      await f.session.connect(connectOptions);
      await f.session.armNativeVox(()=>true);
      f.setIgnoreVoxOff(true);
      await expect(f.session.stopNativeVox()).rejects.toThrow(/STOP VOX/);
      expect(f.session.state.nativeVoxSession?.value).toBe('stop-unconfirmed');
      await f.session.refresh();
      expect(f.session.state.nativeVoxSession?.value).toBe('stop-unconfirmed');
    }finally{await f.session.disconnect();}
  });
  it('keys manual PTT from C4FM memory at a radio-selected frequency without app mode or band limits', async () => {
    const f = fixture({ mode: 'E', memoryMode: 1, activeMemory: 8, operatingFrequency: 999999999 });
    try {
      await f.session.connect(connectOptions);
      f.writes.length = 0;
      await f.session.startManualTx();
      expect(f.writes).toContain('TX1;');
      expect(f.session.state.manualTx.phase).toBe('on');
      await f.session.stopManualTx();
      expect(f.writes.filter(frame => /^TX[01];$/.test(frame))).toEqual(['TX1;', 'TX0;']);
    } finally { await f.session.disconnect(); }
  });
  it('release before preflight finishes cancels ON without keying or taking over radio TX', async () => {
    const options: { hold?: string } = {}; const f = fixture(options); await f.session.connect(connectOptions); options.hold = 'IF;';
    const starting = f.session.startManualTx().catch(error => error); await settle();
    expect(f.session.state.manualTx.phase).toBe('checking');
    await f.session.stopManualTx(); f.releaseHeld(); await starting;
    expect(f.writes).not.toContain('TX1;'); expect(f.writes).not.toContain('TX0;');
    expect(f.session.state.manualTx.phase).toBe('idle'); await f.session.disconnect();
  });
  it('never automatically sends STOP for foreign TX, but explicit emergency STOP is observable', async () => {
    const f = fixture({ txOrigin: 'external' }); await f.session.connect(connectOptions);
    await expect(f.session.startManualTx()).rejects.toBeDefined(); await f.session.stopManualTx();
    expect(f.writes).not.toContain('TX1;'); expect(f.writes).not.toContain('TX0;');
    await expect(f.session.stopManualTx(true)).rejects.toBeDefined();
    expect(f.writes).toContain('TX0;'); expect(f.session.state.manualTx.phase).toBe('unknown');
    f.setOrigin('rx'); await f.session.stopManualTx(true); expect(f.session.state.manualTx.phase).toBe('idle');
    await f.session.disconnect();
  });
  it('keeps an unconfirmed STOP unknown and never replays ON', async () => {
    const f = fixture({ ignoreStop: true }); await f.session.connect(connectOptions); await f.session.startManualTx();
    await expect(f.session.stopManualTx()).rejects.toBeDefined(); expect(f.session.state.manualTx.phase).toBe('unknown');
    await expect(f.session.startManualTx()).rejects.toBeDefined();
    expect(f.writes.filter(frame => frame === 'TX1;')).toHaveLength(1);
    f.setOrigin('rx'); await f.session.stopManualTx(true); await f.session.disconnect();
  });
  it('refuses EX setters during own ON and sends STOP before disconnect closes the port', async () => {
    const f = fixture(); await f.session.connect(connectOptions); await f.session.startManualTx();
    await expect(f.session.writeEx(6, '2', '0')).rejects.toThrow('EX'); expect(f.writes).not.toContain('EX0062;');
    await f.session.disconnect(); expect(f.events.indexOf('TX0;')).toBeLessThan(f.events.indexOf('close'));
    expect(f.session.state.manualTx.phase).toBe('idle');
  });
  it('prioritizes STOP over a held monitor read instead of waiting for its response timeout', async () => {
    vi.useFakeTimers(); const options: { hold?: string } = {}; const f = fixture(options);
    try {
      await f.session.connect(connectOptions); await f.session.startManualTx(); options.hold = 'IF;';
      await vi.advanceTimersByTimeAsync(250); expect(f.writes.at(-1)).toBe('IF;');
      await f.session.stopManualTx();
      expect(f.session.state.manualTx.phase).toBe('idle'); expect(f.writes.slice(-3)).toEqual(['TX0;', 'ID;', 'TX;']);
      f.releaseHeld(); await settle();
    } finally { await f.session.disconnect(); vi.useRealTimers(); }
  });
  it('chooses a different fence when STOP interrupts a pending ID reply', async () => {
    vi.useFakeTimers(); const options: { hold?: string } = {}; const f = fixture(options);
    try {
      await f.session.connect(connectOptions); await f.session.startManualTx(); options.hold = 'ID;';
      await vi.advanceTimersByTimeAsync(250); expect(f.writes.at(-1)).toBe('ID;');
      const stopping = f.session.stopManualTx(); f.releaseHeld(); await stopping;
      expect(f.writes.slice(-3)).toEqual(['TX0;', 'EX033;', 'TX;']);
      expect(f.session.state.manualTx.phase).toBe('idle');
    } finally { await f.session.disconnect(); vi.useRealTimers(); }
  });
  it('does not add a software duration limit to operator-held PTT', async () => {
    vi.useFakeTimers(); const f = fixture();
    try {
      await f.session.connect(connectOptions); await f.session.startManualTx();
      await vi.advanceTimersByTimeAsync(20000);
      expect(f.session.state.manualTx.phase).toBe('on'); expect(f.writes).not.toContain('TX0;');
      expect(f.writes.filter(frame => frame === 'TX1;')).toHaveLength(1);
      await f.session.stopManualTx();
      expect(f.writes.filter(frame => /^TX[01];$/.test(frame))).toEqual(['TX1;', 'TX0;']);
    } finally { await f.session.disconnect(); vi.useRealTimers(); }
  });
  it('attempts STOP before closing when a monitor response is lost', async () => {
    vi.useFakeTimers(); const options: { silent?: string } = {}; const f = fixture(options);
    try {
      await f.session.connect(connectOptions); await f.session.startManualTx(); options.silent = 'IF;';
      await vi.advanceTimersByTimeAsync(350);
      expect(f.writes).toContain('TX0;'); expect(f.events.indexOf('TX0;')).toBeLessThan(f.events.indexOf('close'));
      expect(f.session.state.status).toBe('error'); expect(f.writes.filter(frame => frame === 'TX1;')).toHaveLength(1);
    } finally { await f.session.disconnect(); vi.useRealTimers(); }
  });
  it('never transfers old uncertain TX ownership to a new connection with external TX', async () => {
    const f = fixture({ ignoreStop: true }); await f.session.connect(connectOptions); await f.session.startManualTx();
    await expect(f.session.stopManualTx()).rejects.toBeDefined(); await f.session.disconnect();
    f.setOrigin('external'); await f.session.connect(connectOptions); f.writes.length = 0;
    expect(f.session.state.manualTx.phase).toBe('unknown');
    await f.session.disconnect(); expect(f.writes).not.toContain('TX0;'); expect(f.writes).not.toContain('TX1;');
  });
  it('treats a CAT stream failure during confirmed TX as unknown and never replays ON after reconnect', async () => {
    const f = fixture();
    try {
      await f.session.connect(connectOptions);
      await f.session.startManualTx();
      expect(f.session.state.manualTx.phase).toBe('on');
      const onCount = f.writes.filter(frame => frame === 'TX1;').length;

      // This models loss of the CAT input stream. It cannot prove the radio's
      // RF cutoff or the physical state after the port disappears.
      f.ports.at(-1)!.source.error(new DOMException('synthetic USB removal', 'NetworkError'));
      await vi.waitFor(() => {
        expect(f.session.state.status).toBe('error');
        expect(f.session.state.manualTx.phase).toBe('unknown');
      });

      const beforeReconnect = f.writes.length;
      await f.session.connect(connectOptions);
      expect(f.session.state.manualTx.phase).toBe('unknown');
      expect(f.writes.slice(beforeReconnect)).not.toContain('TX1;');
      await expect(f.session.startManualTx()).rejects.toBeDefined();
      expect(f.writes.filter(frame => frame === 'TX1;')).toHaveLength(onCount);
      expect(onCount).toBe(1);
    } finally { await f.session.disconnect(); }
  });
  it('expires a complete proof independently of a slow stream of individually timely replies', async () => {
    vi.useFakeTimers(); const options = { delayMs: 0, queryTimeoutMs: 1800 }; const f = fixture(options);
    try {
      await f.session.connect(connectOptions); await f.session.startManualTx(); options.delayMs = 1500;
      await vi.advanceTimersByTimeAsync(5750);
      expect(f.writes).not.toContain('TX0;'); expect(f.session.state.manualTx.phase).toBe('on');
      options.delayMs = 0; await vi.advanceTimersByTimeAsync(251);
      expect(f.writes).toContain('TX0;'); expect(f.session.state.manualTx.phase).toBe('idle');
      expect(f.writes.filter(frame => frame === 'TX1;')).toHaveLength(1);
    } finally { await f.session.disconnect(); vi.clearAllTimers(); vi.useRealTimers(); }
  });

});


describe('integrated read-only telemetry and memory runtime', () => {
  it('cancels an MT queued during the command gap before its physical submission', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const f = fixture({ commandGapMs: 25, queryTimeoutMs: 1000 });
    try {
      const connecting = f.session.connect(connectOptions);
      await settle(); await vi.runAllTimersAsync(); await connecting; await settle();
      f.writes.length = 0;
      const scan = f.session.readMemories(); await settle();
      await vi.advanceTimersByTimeAsync(75); await settle();
      expect(f.writes).toEqual(['ID;', 'TX;', 'VX;']);
      expect(f.session.state.memories.status).toBe('reading');
      f.session.cancelMemoryRead();
      await vi.advanceTimersByTimeAsync(25); await scan;
      expect(f.session.state.memories.status).toBe('cancelled');
      expect(f.session.state.memories.completed).toBe(0);
      expect(f.session.state.status).toBe('ready');
      expect(f.writes.filter(command => command.startsWith('MT'))).toEqual([]);
    } finally { await f.session.disconnect(); vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('publishes fresh raw meters, monitor, tone and composite IF fields without setters', async () => {
    const f = fixture({ mode: 'B', replies: { 'FA;': 'FA145550000;', 'IF;': 'IF003145550000-025011B11001;' } });
    try {
      await f.session.connect(connectOptions);
      expect(f.session.state.status).toBe('ready');
      expect(f.session.state.swrRaw).toBeUndefined();
      expect(f.session.state.powerOutputRaw).toBeUndefined();
      expect(f.session.state.alcRaw).toBeUndefined();
      expect(f.session.state.vddRaw?.value).toBe(123);
      expect(f.session.state.processorLevel?.value).toBe(75);
      expect(f.session.state.monitorLevel?.value).toBe(25);
      expect(f.session.state.monitorEnabled?.value).toBe(true);
      expect(f.session.state.ctcssHz?.value).toBe(88.5);
      expect(f.session.state.dcsCode?.value).toBe('023');
      expect(f.session.state.shiftDirection?.value).toBe('+');
      expect(f.session.state.clarifierHz?.value).toBe(-250);
      expect(f.session.state.ritEnabled?.value).toBe(true);
      expect(f.session.state.xitEnabled?.value).toBe(true);
      expect(f.session.state.vfoMode?.value).toBe(1);
      expect(readingIsFresh(f.session.state, f.session.state.sMeter)).toBe(true);
      expect(f.writes.filter(x => !/^(?:ID|TX|VX|FA|FB|MD0|FT|SM0|PC|AG0|RG0|SQ0|MG|GT0|RM[4568]|PL|ML[01]|CT0|CN0[01]|OS0|IF|RT|XT|NB0|NR0|RL0|BC0|BP0[01]|CO0[01]|IS0|RA0|PA0|NA0|MS);$/.test(x))).toEqual([]);
    } finally { await f.session.disconnect(); }
  });

  it('does not replace remembered TX meters with zero samples reported during RX', async () => {
    const f = fixture();
    try {
      await f.session.connect(connectOptions);
      expect(f.session.state.swrRaw).toBeUndefined();
      expect(f.session.state.powerOutputRaw).toBeUndefined();
      expect(f.session.state.alcRaw).toBeUndefined();
      expect(f.session.state.vddRaw?.value).toBe(123);
    } finally { await f.session.disconnect(); }
  });

  it('clears live meters on a new TX and retains the last measured SWR', async () => {
    const replies = { 'RM6;': 'RM6065;', 'RM5;': 'RM5050;', 'RM4;': 'RM4025;' };
    const f = fixture({ replies });
    try {
      await f.session.connect(connectOptions);
      f.setOrigin('external');
      for (let round = 0; round < 3; round++) await f.session.refresh();
      expect(f.session.state.swrRaw?.value).toBe(65);
      expect(f.session.state.powerOutputRaw?.value).toBe(50);
      expect(f.session.state.alcRaw?.value).toBe(25);

      f.setOrigin('rx');
      await f.session.refresh();
      f.setOrigin('external');
      await f.session.refresh();
      expect(f.session.state.tx?.value).toBe(true);
      expect(f.session.state.swrRaw).toBeUndefined();
      expect(f.session.state.powerOutputRaw).toBeUndefined();
      expect(f.session.state.alcRaw).toBeUndefined();
      expect(f.session.state.lastSwrRaw?.value).toBe(65);

      replies['RM6;'] = 'RM6030;';
      replies['RM5;'] = 'RM5000;';
      replies['RM4;'] = 'RM4010;';
      await f.session.refresh();
      expect(f.session.state.swrRaw?.value).toBe(30);
      expect(f.session.state.lastSwrRaw?.value).toBe(30);
      expect(f.session.state.powerOutputRaw?.value).toBe(0);
      expect(f.session.state.alcRaw?.value).toBe(10);

      f.setOrigin('rx');
      await f.session.refresh();
      f.setOrigin('external');
      await f.session.refresh();
      expect(f.session.state.swrRaw).toBeUndefined();
      f.setOrigin('rx');
      await f.session.refresh();
      expect(f.session.state.tx?.value).toBe(false);
      expect(f.session.state.lastSwrRaw?.value).toBe(30);
    } finally { await f.session.disconnect(); }
  });

  it('keeps malformed supplementary telemetry unknown and retries rejected tones only in a different mode', async () => {
    const options = { mode: '4', reject: 'CT0;', replies: { 'RM6;': 'RM6999;' } };
    const f = fixture(options);
    try {
      await f.session.connect(connectOptions);
      expect(f.session.state.status).toBe('ready');
      expect(f.session.state.swrRaw).toBeUndefined();
      expect(f.session.state.toneMode).toBeUndefined();
      expect(f.session.state.ctcssHz?.value).toBe(88.5);
      await f.session.refresh(); await f.session.refresh(); await f.session.refresh();
      expect(f.writes.filter(x => x === 'CT0;')).toHaveLength(1);
      options.mode = 'B';
      await f.session.refresh(); await f.session.refresh(); await f.session.refresh();
      expect(f.writes.filter(x => x === 'CT0;')).toHaveLength(2);
      expect(f.session.state.status).toBe('ready');
    } finally { await f.session.disconnect(); }
  });

  it('maps all 99 MT replies by requested channel despite the same MC echo and separates empty, rejected and malformed', async () => {
    const f = fixture({ memoryReplies: { 2: memoryFrame(2, true), 3: '?;', 4: 'MTbroken;' } });
    try {
      await f.session.connect(connectOptions); f.writes.length = 0;
      await f.session.readMemories();
      const memory = f.session.state.memories;
      expect(memory.status).toBe('complete'); expect(memory.completed).toBe(99);
      expect(memory.scanCounts).toEqual({ read: 96, empty: 1, rejected: 1, unknown: 1 });
      expect(memory.epoch).toBe(f.session.state.epoch);
      expect(memory.channels.map(x => x.number)).toEqual(Array.from({ length: 99 }, (_, i) => i + 1));
      expect(memory.channels.slice(0, 4).map(x => x.status)).toEqual(['read', 'empty', 'rejected', 'unknown']);
      expect(memory.channels[0]).toMatchObject({ number: 1, echoedNumber: 7, frequencyHz: 145001000, name: 'CH001' });
      expect(memory.channels[98]).toMatchObject({ number: 99, echoedNumber: 7, frequencyHz: 145099000, name: 'CH099' });
      expect(f.writes.filter(x => x.startsWith('MT'))).toEqual(Array.from({ length: 99 }, (_, i) => `MT${String(i + 1).padStart(3, '0')};`));
      expect(f.writes.every(x => /^(?:ID|TX|VX);$|^MT(?:00[1-9]|0[1-9][0-9]);$/.test(x))).toBe(true);
      expect(f.session.state.status).toBe('ready');
    } finally { await f.session.disconnect(); }
  });

  it('preserves the previous bank when a new scan cannot confirm any channels', async () => {
    const options = { memoryMode: 2, activeMemory: 47, memoryReplies: Object.fromEntries(
      Array.from({ length: 50 }, (_, index) => [index + 50, memoryFrame(index + 50, true)])
    ) };
    const f = fixture(options);
    try {
      await f.session.connect(connectOptions);
      await f.session.readMemories(false);
      const previous = f.session.state.memories.channels;
      for (let number = 1; number <= 99; number++) options.memoryReplies[number] = '?;';
      f.writes.length = 0;
      await expect(f.session.readMemories(false)).rejects.toThrow('Radio nie potwierdziło żadnego zapisanego kanału');
      expect(previous.filter(channel => channel.status === 'read')).toHaveLength(49);
      expect(f.session.state.memories).toMatchObject({
        status: 'error', completed: 99, channels: previous,
        scanCounts: { read: 0, empty: 0, rejected: 99, unknown: 0 }
      });
      expect(f.session.state.memoryChannel?.value).toBe(47);
      expect(f.writes.every(command => /^(?:ID|TX|VX);$|^MT\d{3};$/.test(command))).toBe(true);
    } finally { await f.session.disconnect(); }
  });

  it('enriches repeater channels from live EX and fragmented binary tone replies without retuning', async () => {
    const toned = (hz: string, mode: string) => {
      const raw = memoryFrame(1);
      return raw.slice(0, 5) + hz + raw.slice(14, 23) + mode + '002' + raw.slice(27);
    };
    const f = fixture({ memoryReplies: { 1: toned('439000000', '2'), 2: toned('439075000', '3') } });
    try {
      await f.session.connect(connectOptions);
      f.writes.length = 0;
      await f.session.readMemories();
      const [first, second] = f.session.state.memories.channels;
      expect(first).toMatchObject({ number: 1, toneMode: 2, ctcssHz: 88.5, shift: '-', repeaterOffsetHz: 7_600_000 });
      expect(second).toMatchObject({ number: 2, toneMode: 3, dcsCode: '023', repeaterOffsetHz: 7_600_000 });
      expect(memoryTxFrequency(first)).toBe(431_400_000);
      expect(f.writes.filter(x => x === 'EX083;')).toHaveLength(1);
      expect(f.session.state.memories.tones).toEqual({ completed: 2, total: 2 });
      expect(f.writes.slice(f.writes.indexOf('EX083;') + 1).map(command => command.startsWith('SPR') ? 'SPR' : command))
        .toEqual(['TX;', 'VX;', 'SPR', 'SPR', 'TX;', 'VX;', 'SPR', 'SPR']);
      expect(f.writes.filter(x => x.startsWith('SPR'))).toHaveLength(4);
      expect(f.writes.every(x => /^(?:ID|VX|TX|EX083);$|^MT\d{3};$|^SPR/.test(x))).toBe(true);
      expect(f.session.state.memories.status).toBe('complete');
    } finally { await f.session.disconnect(); }
  });

  it('identifies a change to CAT TX before reading channel 073', async () => {
    const f = fixture({ hold: 'MT072;' });
    try {
      await f.session.connect(connectOptions);
      const scan = f.session.readMemories(false);
      await vi.waitFor(() => expect(f.writes).toContain('MT072;'), { interval: 1 });
      f.setOrigin('cat');
      f.releaseHeld();
      await scan;
      expect(f.session.state.memories).toMatchObject({ status: 'cancelled', completed: 72 });
      expect(f.session.state.memories.error).toContain('Kanał 073: radio zgłosiło TX1 (CAT). Odczyt pamięci wymaga RX.');
      expect(f.writes).not.toContain('MT073;');
    } finally { await f.session.disconnect(); }
  });

  it.each(['TX2', 'VX1'])('reports %s on the next toned channel and keeps the finished base scan', async (guard) => {
    const raw = memoryFrame(1);
    const toned = raw.slice(0, 23) + '2' + raw.slice(24);
    const options = { holdSpr: true, queryTimeoutMs: 1000, memoryReplies: { 1: toned, 2: toned } };
    const f = fixture(options);
    try {
      await f.session.connect(connectOptions);
      const scan = f.session.readMemories();
      await vi.waitFor(() => expect(f.writes.some(command => command.startsWith('SPR'))).toBe(true));
      if (guard === 'TX2') f.setOrigin('external');
      else f.setVoxState(true);
      options.holdSpr = false;
      f.releaseHeld();
      await scan;
      expect(f.session.state.memories).toMatchObject({ status: 'cancelled', completed: 99, tones: { completed: 1, total: 2 } });
      expect(f.session.state.memories.error).toContain(`Kanał 002: radio zgłosiło ${guard}`);
      expect(f.writes.filter(command => command.startsWith('SPR'))).toHaveLength(2);
    } finally { await f.session.disconnect(); }
  });

  it('preserves the MT row and closes the CAT session on a corrupt SPR reply', async () => {
    const raw = memoryFrame(1);
    const f = fixture({ corruptSpr: true, memoryReplies: { 1: raw.slice(0, 23) + '2' + raw.slice(24) } });
    await f.session.connect(connectOptions);
    f.writes.length = 0;
    await expect(f.session.readMemories()).rejects.toThrow('SPR');
    expect(f.session.state.memories.channels[0]).toMatchObject({number: 1, status: 'read', toneMode: 2});
    expect(f.session.state.status).toBe('error');
    expect(f.writes.filter(x => x.startsWith('SPR'))).toHaveLength(1);
    expect(f.session.state.memories.completed).toBe(99);
    expect(f.writes.at(-1)?.startsWith('SPR')).toBe(true);
    await f.session.disconnect();
  });

  it('waits for the in-flight SPR word before explicit STOP and drops the rest of the scan', async () => {
    const raw = memoryFrame(1);
    const f = fixture({ holdSpr: true, queryTimeoutMs: 200,
      memoryReplies: { 1: raw.slice(0, 23) + '2' + raw.slice(24) } });
    try {
      await f.session.connect(connectOptions);
      f.writes.length = 0;
      const scan = f.session.readMemories();
      await vi.waitFor(() => expect(f.writes.filter(x => x.startsWith('SPR'))).toHaveLength(1));
      const stop = f.session.stopManualTx(true);
      expect(f.writes).not.toContain('TX0;');
      f.releaseHeld();
      await Promise.all([stop, scan]);
      expect(f.writes).toContain('TX0;');
      expect(f.writes.filter(x => x.startsWith('SPR'))).toHaveLength(1);
      expect(f.writes.findLastIndex(x => /^MT/.test(x))).toBeLessThan(f.writes.findIndex(x => x.startsWith('SPR')));
      expect(f.session.state.memories.status).toBe('cancelled');
    } finally { await f.session.disconnect(); }
  });

  it('cancels an unanswered MT and fences its different late contents before a new scan', async () => {
    const options: { hold?: string; memoryReplies: Record<number, string> } = { memoryReplies: { 1: memoryFrame(55) } };
    const f = fixture(options);
    try {
      await f.session.connect(connectOptions); f.writes.length = 0; options.hold = 'MT001;';
      const first = f.session.readMemories(); await settle();
      expect(f.writes.at(-1)).toBe('MT001;');
      f.session.cancelMemoryRead(); await first;
      expect(f.session.state.memories.status).toBe('cancelled'); expect(f.session.state.memories.channels).toEqual([]);
      options.hold = 'ID;'; options.memoryReplies[1] = memoryFrame(1); const boundary = f.writes.length;
      const second = f.session.readMemories(); await settle();
      expect(f.writes[boundary]).toBe('ID;');
      f.releaseHeld(); await settle();
      expect(f.writes.at(-1)).toBe('ID;'); expect(f.session.state.memories.completed).toBe(0);
      options.hold = undefined; f.releaseHeld(); await second;
      expect(f.session.state.memories.status).toBe('complete');
      expect(f.session.state.memories.channels[0]).toMatchObject({ number: 1, name: 'CH001', frequencyHz: 145001000 });
    } finally { await f.session.disconnect(); }
  });

  it('discards old scan results and a pending old-epoch MT after reconnect', async () => {
    const options: { hold?: string } = {}; const f = fixture(options);
    try {
      await f.session.connect(connectOptions); options.hold = 'MT002;';
      const scan = f.session.readMemories().catch(error => error); await settle();
      expect(f.session.state.memories.completed).toBe(1);
      const epoch = f.session.state.epoch;
      await f.session.disconnect(); await scan;
      options.hold = undefined; await f.session.connect(connectOptions);
      f.releaseHeld(); await settle();
      expect(f.session.state.epoch).not.toBe(epoch);
      expect(f.session.state.memories.status).toBe('idle');
      expect(f.session.state.memories.channels).toEqual([]);
      expect(f.session.state.memories.epoch).not.toBe(epoch);
      expect(f.session.state.status).toBe('ready');
    } finally { await f.session.disconnect(); }
  });

  it('preempts a held memory response with explicit emergency STOP without recalling or writing memories', async () => {
    const options: { hold?: string } = {}; const f = fixture(options);
    try {
      await f.session.connect(connectOptions); f.writes.length = 0; options.hold = 'MT001;';
      const scan = f.session.readMemories(); await settle();
      expect(f.writes.at(-1)).toBe('MT001;');
      await f.session.stopManualTx(true); await scan;
      expect(f.writes.slice(-3)).toEqual(['TX0;', 'ID;', 'TX;']);
      expect(f.session.state.memories.status).toBe('cancelled');
      expect(f.session.state.manualTx.phase).toBe('idle');
      expect(f.writes.some(x => /^(?:MR|MC|VM)/.test(x) || /^MT\d{3}[^;]/.test(x))).toBe(false);
      f.releaseHeld(); await settle();
      expect(f.session.state.memories.channels).toEqual([]);
    } finally { await f.session.disconnect(); }
  });
});


describe('EX read robustness',()=>{
  it('preserves all previous readings and CAT after the real EX153 variable-width answer',async()=>{
    const f=fixture();await f.session.connect(connectOptions);f.ex.set(153,'000');
    await f.session.readEx(6);
    const result=await f.session.readEx(153);
    expect(result.raw).toBe('000');expect(f.session.state.status).toBe('ready');
    expect(f.session.state.ex[6].status).toBe('read');
    await f.session.refresh();expect(f.session.state.status).toBe('ready');
    await f.session.disconnect();
  });
  it('reports a malformed EX item without closing a valid CAT connection',async()=>{
    const f=fixture();await f.session.connect(connectOptions);f.ex.set(153,'');
    await expect(f.session.readEx(153)).rejects.toBeDefined();
    expect(f.session.state.status).toBe('ready');expect(f.session.state.ex[153].status).toBe('error');
    expect((await f.session.readEx(8)).raw).toBe('08');await f.session.disconnect();
  });
  it('compares canonical numeric EX answers without replacing their received raw value',async()=>{
    const f=fixture();await f.session.connect(connectOptions);f.ex.set(1,'300');
    await f.session.readEx(1);
    const result=await f.session.writeEx(1,'0320','0300');
    expect(result.status).toBe('confirmed');expect(result.raw).toBe('0320');
    await f.session.disconnect();
  });
});


describe('operator CAT controls',()=>{
  it('sets CAT1711-D tone modes and repeater shift with RX guards and exact readbacks',async()=>{
    const f=fixture({mode:'4'});await f.session.connect(connectOptions);f.writes.length=0;
    await f.session.setControl('toneMode','DCS');
    expect(f.writes).toEqual(['IF;','TX;','VX;','MD0;','CT03;','TX;','CT0;']);
    expect(f.session.state.toneMode?.value).toBe('DCS');
    await f.session.setControl('shiftDirection','-');
    expect(f.writes.slice(-7)).toEqual(['IF;','TX;','VX;','MD0;','OS02;','TX;','OS0;']);
    expect(f.session.state.shiftDirection?.value).toBe('-');
    await f.session.disconnect();
  });
  it('selects only source-table CTCSS frequencies and DCS codes via CN00/CN01',async()=>{
    const f=fixture({mode:'4'});await f.session.connect(connectOptions);f.writes.length=0;
    await f.session.setControl('ctcssHz',100.0);
    expect(f.writes).toEqual(['IF;','TX;','VX;','MD0;','CN00012;','TX;','CN00;']);
    expect(f.session.state.ctcssHz?.value).toBe(100.0);
    await f.session.setControl('dcsCode','754');
    expect(f.writes.slice(-7)).toEqual(['IF;','TX;','VX;','MD0;','CN01103;','TX;','CN01;']);
    expect(f.session.state.dcsCode?.value).toBe('754');
    await f.session.disconnect();
  });
  it('rejects unsupported CTCSS/DCS modes before sending selection setters',async()=>{
    const f=fixture({mode:'2'});await f.session.connect(connectOptions);f.writes.length=0;
    await expect(f.session.setControl('ctcssHz',100.0)).rejects.toThrow('FM, FM-N lub C4FM');
    await expect(f.session.setControl('dcsCode','023')).rejects.toThrow('FM, FM-N lub C4FM');
    expect(f.writes).not.toContain('CN00012;');expect(f.writes).not.toContain('CN01000;');
    await f.session.disconnect();
  });
  it('allows CT mode in FM-N but blocks repeater direction outside exact FM',async()=>{
    const f=fixture({mode:'B'});await f.session.connect(connectOptions);f.writes.length=0;
    await f.session.setControl('toneMode','TONE');
    await expect(f.session.setControl('shiftDirection','+')).rejects.toThrow('trybu FM');
    expect(f.writes).toContain('CT02;');expect(f.writes).not.toContain('OS01;');
    await f.session.disconnect();
  });
  it.each(['3','7'])('sets APF offset in CW mode %s and reads it back', async mode => {
    const f = fixture({mode});
    await f.session.connect(connectOptions);
    f.writes.length = 0;
    await f.session.setControl('cwApfOffsetHz', -120, 0);
    expect(f.writes).toContain('CO030013;');
    expect(f.writes.slice(f.writes.indexOf('CO030013;') + 1)).toContain('CO03;');
    expect(f.session.state.cwApfOffsetHz?.value).toBe(-120);
    await f.session.disconnect();
  });
  it('refuses APF offset outside CW and reports an unconfirmed write', async () => {
    for (const mode of ['2','3']) {
      const f = fixture({mode, ignoreSetter:true});
      await f.session.connect(connectOptions);
      await expect(f.session.setControl('cwApfOffsetHz', 80)).rejects.toThrow(mode === '2' ? 'CW-U' : 'nie potwierdziło');
      expect(f.writes.includes('CO030033;')).toBe(mode === '3');
      await f.session.disconnect();
    }
  });
  it.each([
    ['1',false,21], ['2',true,1], ['6',false,17], ['9',true,10],
    ['8',true,1], ['C',false,17]
  ] as const)('sets WIDTH by SH and verifies the radio reply in mode %s, NAR=%s', async (mode,narrow,index) => {
    const f=fixture({mode,replies:{'NA0;':narrow?'NA01;':'NA00;'}});
    await f.session.connect(connectOptions);
    f.writes.length=0;
    await f.session.setControl('cwWidth',index);
    const setter='SH0'+String(index).padStart(2,'0')+';';
    expect(f.writes).toContain(setter);
    expect(f.writes.slice(f.writes.indexOf(setter)+1)).toContain('SH0;');
    expect(f.session.state.cwWidth?.value).toBe(index);
    await f.session.disconnect();
  });
  it.each([
    ['2',false,8], ['2',true,10], ['6',false,21], ['C',false,1], ['4',false,10], ['A',false,10]
  ] as const)('rejects unavailable WIDTH index for mode %s and NAR=%s', async (mode,narrow,index) => {
    const f=fixture({mode,replies:{'NA0;':narrow?'NA01;':'NA00;'}});
    await f.session.connect(connectOptions);
    f.writes.length=0;
    await expect(f.session.setControl('cwWidth',index)).rejects.toThrow();
    expect(f.writes.some(command=>/^SH0\d{2};$/.test(command))).toBe(false);
    await f.session.disconnect();
  });
  it.each([
    ['2',true,7], ['1',false,14], ['3',true,10], ['3',false,16],
    ['6',false,10], ['9',true,6], ['8',true,6], ['C',false,0]
  ] as const)('accepts and retains the radio default WIDTH readback in mode %s, NAR=%s, SH=%s', async (mode,narrow,index) => {
    const f=fixture({mode,replies:{'NA0;':narrow?'NA01;':'NA00;', 'SH0;':'SH0'+String(index).padStart(2,'0')+';'}});
    await f.session.connect(connectOptions);
    await f.session.setControl('cwWidth',0);
    expect(f.writes).toContain('SH000;');
    expect(f.session.state.cwWidth?.value).toBe(index);
    await f.session.disconnect();
  });
  it.each([[0,6], [7,0]] as const)('rejects a mismatched SSB NAR WIDTH readback for request %s and reply %s', async (requested,actual) => {
    const f=fixture({mode:'2',replies:{'NA0;':'NA01;', 'SH0;':'SH0'+String(actual).padStart(2,'0')+';'}});
    await f.session.connect(connectOptions);
    await expect(f.session.setControl('cwWidth',requested)).rejects.toThrow('Radio nie potwierdziło');
    expect(f.session.state.cwWidth?.value).toBe(actual);
    await f.session.disconnect();
  });
  it('blocks WIDTH when the panel and radio mode tables no longer match',async()=>{
    const replies:Record<string,string>={'NA0;':'NA00;'};
    const f=fixture({mode:'2',replies});
    await f.session.connect(connectOptions);
    await f.session.refresh();
    replies['MD0;']='MD0C;';
    f.writes.length=0;
    await expect(f.session.setControl('cwWidth',14)).rejects.toThrow('zmienił');
    expect(f.writes).not.toContain('SH014;');
    await f.session.disconnect();
  });
  it('sets RIT and XIT only through RX guarded CAT commands with explicit readback',async()=>{
    const f=fixture();await f.session.connect(connectOptions);f.writes.length=0;
    await f.session.setControl('ritEnabled',true);
    expect(f.writes).toEqual(['IF;','TX;','VX;','RT1;','TX;','RT;']);
    expect(f.session.state.ritEnabled?.value).toBe(true);
    await f.session.setControl('xitEnabled',true);
    expect(f.writes.slice(-6)).toEqual(['IF;','TX;','VX;','XT1;','TX;','XT;']);
    expect(f.session.state.xitEnabled?.value).toBe(true);
    await f.session.disconnect();
  });
  it.each(['ritEnabled','xitEnabled'] as const)('blocks %s changes when TX or VOX is active',async key=>{
    for(const options of [{tx:true},{vox:true}]){
      const f=fixture(options);await f.session.connect(connectOptions);f.writes.length=0;
      await expect(f.session.setControl(key,true)).rejects.toThrow('RX');
      expect(f.writes).not.toContain(key==='ritEnabled'?'RT1;':'XT1;');await f.session.disconnect();
    }
  });
  it('serializes frequency, mode and gain changes with RX guards and separate readbacks',async()=>{
    const f=fixture({setterEcho:true});await f.session.connect(connectOptions);f.writes.length=0;
    await f.session.setControl('frequencyA',7100000);
    expect(f.writes).toEqual(['IF;','TX;','VX;','IF;','FA007100000;','TX;','FA;']);
    expect(f.session.state.frequencyA?.value).toBe(7100000);
    await f.session.setControl('mode','LSB');expect(f.session.state.mode?.value).toBe('LSB');
    await f.session.setControl('afGain',50);expect(f.session.state.afGain?.value).toBe(50);
    expect(f.writes.some(c=>/^(TX[012]|VX[01]|KY|AC|VM|MC|MR)/.test(c))).toBe(false);
    await f.session.disconnect();
  });
  it('uses the radio readback when a delayed old slider reply and a physical knob change accompany the write',async()=>{
    const replies:Record<string,string>={};
    const f=fixture({replies});
    await f.session.connect(connectOptions);
    const change=f.session.setControl('afGain',50);
    f.ports[0].source.enqueue(encoder.encode('AG0030;'));
    replies['AG0;']='AG0061;';
    await expect(change).rejects.toThrow('nie potwierdziło');
    expect(f.session.state.afGain?.value).toBe(61);
    expect(f.writes.filter(command=>command==='AG0050;')).toHaveLength(1);
    await f.session.disconnect();
  });
  it.each([{tx:true},{vox:true}])('refuses changes before any setting write under TX or VOX: %j',async options=>{
    const f=fixture(options);await f.session.connect(connectOptions);f.writes.length=0;
    await expect(f.session.setControl('afGain',50)).rejects.toThrow('RX');
    expect(f.writes).not.toContain('AG0050;');await f.session.disconnect();
  });
  it('marks a submitted setting unknown when the radio rejects readback', async () => {
    const replies: Record<string, string> = {};
    const f = fixture({ replies });
    await f.session.connect(connectOptions);
    expect(f.session.state.afGain?.value).toBe(30);
    expect(f.session.state.panelMeter?.value).toBe('SWR');
    replies['AG0;'] = '?;';
    await expect(f.session.setControl('afGain', 50)).rejects.toThrow();
    expect(f.writes).toContain('AG0050;');
    expect(f.session.state.afGain).toBeUndefined();
    await f.session.disconnect();
  });
  it('invalidates the old setting when external TX preempts readback', async () => {
    const f = fixture({ externalTxAfterSetter: true });
    await f.session.connect(connectOptions);
    expect(f.session.state.afGain?.value).toBe(30);
    f.writes.length = 0;
    await expect(f.session.setControl('afGain', 50)).rejects.toThrow('Radio rozpoczęło TX');
    expect(f.writes.slice(-2)).toEqual(['AG0050;', 'TX;']);
    expect(f.session.state.afGain).toBeUndefined();
    await f.session.disconnect();
  });
  it('reports the actual unchanged value on mismatch and never retries a setter',async()=>{
    const f=fixture({ignoreSetter:true});await f.session.connect(connectOptions);f.writes.length=0;
    await expect(f.session.setControl('afGain',50)).rejects.toThrow('nie potwierdziło');
    expect(f.session.state.afGain?.value).toBe(30);
    expect(f.writes.filter(x=>x==='AG0050;')).toHaveLength(1);await f.session.disconnect();
  });
  it('rejects invalid values before any serial traffic and confirms manual-width DSP setters',async()=>{
    const f=fixture();await f.session.connect(connectOptions);f.writes.length=0;
    expect(()=>f.session.setControl('frequencyA',70000000)).toThrow();expect(f.writes).toEqual([]);
    await f.session.setControl('manualNotch',true);expect(f.writes).toContain('BP00001;');expect(f.session.state.manualNotch?.value).toBe(true);
    await f.session.setControl('contour',true);expect(f.writes).toContain('CO000001;');expect(f.session.state.contour?.value).toBe(true);
    await f.session.disconnect();
  });
});


describe('confirmed memory edits',()=>{
  it('writes only an edited channel and restores VFO once if MT selects memory',async()=>{
    const f=fixture({flipMemoryOnWrite:true});await f.session.connect(connectOptions);await f.session.readMemories();
    const before=f.session.state.memories.channels[0];f.writes.length=0;
    await f.session.writeMemory(1,{name:'TEST'},before.raw!);
    expect(f.session.state.memories.channels[0].name).toBe('TEST');
    expect(f.writes.filter(x=>x==='VM;')).toHaveLength(1);
    expect(f.writes.filter(x=>/^MT[0-9]{3}.{35};$/.test(x))).toHaveLength(1);
    expect(f.writes.some(x=>/^(TX[012]|VX[01]|MC|MR|KY)/.test(x))).toBe(false);
    await f.session.disconnect();
  });
  it('refuses to overwrite a memory changed since the operator edited it',async()=>{
    const options={memoryReplies:{} as Record<number,string>};const f=fixture(options);await f.session.connect(connectOptions);await f.session.readMemories();
    const before=f.session.state.memories.channels[0];options.memoryReplies[1]=memoryFrame(1).replace('CH001','CH999');f.writes.length=0;
    await expect(f.session.writeMemory(1,{name:'TEST'},before.raw!)).rejects.toThrow('zmienił');
    expect(f.writes.filter(x=>/^MT[0-9]{3}.{35};$/.test(x))).toEqual([]);await f.session.disconnect();
  });
  it('marks the write unknown and does not replay VM when restoration is unconfirmed',async()=>{
    const f=fixture({flipMemoryOnWrite:true,ignoreVm:true});await f.session.connect(connectOptions);await f.session.readMemories();
    const before=f.session.state.memories.channels[0];f.writes.length=0;
    await expect(f.session.writeMemory(1,{name:'TEST'},before.raw!)).rejects.toThrow('powrotu');
    expect(f.session.state.memories.channels[0].status).toBe('unknown');
    expect(f.writes.filter(x=>x==='VM;')).toHaveLength(1);await f.session.disconnect();
  });
});


describe('memory write uncertainty',()=>{
  it('invalidates a possibly written channel when the MT writer rejects after SET',async()=>{
    const f=fixture({failMemoryWrite:true});await f.session.connect(connectOptions);await f.session.readMemories();const before=f.session.state.memories.channels[0];
    await expect(f.session.writeMemory(1,{name:'TEST'},before.raw!)).rejects.toBeDefined();
    expect(f.session.state.memories.channels[0].status).toBe('unknown');expect(f.session.state.status).toBe('error');
    await f.session.disconnect();
  });
  it('rejects a restore proof that changed the IF tone field',async()=>{
    const f=fixture({changedToneOnWrite:true});await f.session.connect(connectOptions);await f.session.readMemories();const before=f.session.state.memories.channels[0];
    await expect(f.session.writeMemory(1,{name:'TEST'},before.raw!)).rejects.toThrow('powrotu');
    expect(f.session.state.memories.channels[0].status).toBe('unknown');await f.session.disconnect();
  });
});


it('does not preempt an in-flight setting write with a new PTT intent',async()=>{
  const options:{hold?:string;queryTimeoutMs:number}={queryTimeoutMs:1000};const f=fixture(options);await f.session.connect(connectOptions);options.hold='TX;';f.writes.length=0;
  const change=f.session.setControl('afGain',50);
  void change.catch(()=>undefined);
  await vi.waitFor(()=>expect(f.session.state.settingBusy).toBe(true),{interval:1,timeout:100});
  await expect(f.session.startManualTx()).rejects.toThrow('nastaw');
  expect(f.session.state.manualTx.phase).toBe('idle');expect(f.writes).not.toContain('TX1;');
  options.hold=undefined;f.releaseHeld();await change;expect(f.session.state.afGain?.value).toBe(50);await f.session.disconnect();
});

it('backs up all 32768 bytes using only addressed SPR reads', async () => {
  const f = fixture({fullImage:true});
  try {
    await f.session.connect(connectOptions);
    const image = await f.session.readBackupImage(new AbortController().signal, () => {});
    expect(image).toHaveLength(32768);
    expect(image[0x324b - 1]).toBe(8);
    expect(f.writes.filter(command => command.startsWith('SPR'))).toHaveLength(16384);
    expect(f.writes.some(command => command.startsWith('SPW') || command === 'TX1;')).toBe(false);
  } finally { await f.session.disconnect(); }
}, 30000);

it('cancels the image after a complete word without exporting a partial backup', async () => {
  const f = fixture({fullImage:true,holdSpr:true});
  const signal = new AbortController();
  try {
    await f.session.connect(connectOptions);
    const image = f.session.readBackupImage(signal.signal, () => {});
    await vi.waitFor(() => expect(f.writes.some(command => command.startsWith('SPR'))).toBe(true), { interval: 1 });
    signal.abort();
    f.releaseHeld();
    await expect(image).rejects.toThrow('Przerwano');
    expect(f.writes.filter(command => command.startsWith('SPR'))).toHaveLength(1);
  } finally { await f.session.disconnect(); }
});


describe('operator station settings', () => {
  it('reads and verifies UTC date, time and the signed local offset with setter echoes', async () => {
    const f = fixture({ setterEcho:true });
    try {
      await f.session.connect(connectOptions);
      await expect(f.session.readClock()).resolves.toEqual({ date:'2020-02-29', time:'23:59:59', zone:'-03:30' });
      await f.session.syncClock();
      expect(f.session.state.radioClock?.value.date).toBe(new Date().toISOString().slice(0,10));
      expect(f.writes.some(wire => /^DT2[+-]\d{4};$/.test(wire))).toBe(true);
      expect(f.writes).not.toContain('TX1;');
    } finally { await f.session.disconnect(); }
  });

  it('rejects invalid date readback and does not send clock or processor setters while VOX is armed', async () => {
    const f = fixture({ vox:true });
    try {
      await f.session.connect(connectOptions);
      await expect(f.session.syncClock()).rejects.toThrow(/VOX/);
      await expect(f.session.setProcessor('speechProcessor',true,false)).rejects.toThrow(/VOX/);
      expect(f.writes.filter(command => /^(?:DT[012].+|PR[01][12]);$/.test(command))).toEqual([]);
    } finally { await f.session.disconnect(); }
    const invalid = fixture({ replies:{ 'DT0;':'DT020230229;' } });
    try {
      await invalid.session.connect(connectOptions);
      await expect(invalid.session.readClock()).rejects.toThrow(/zakresem/);
    } finally { await invalid.session.disconnect(); }
  });

  it('verifies distinct microphone EQ and speech processor CAT selectors and rejects ignored writes', async () => {
    for (const ignoreSetter of [false,true]) {
      const f = fixture({ ignoreSetter, setterEcho:true });
      try {
        await f.session.connect(connectOptions);
        const change = f.session.setProcessor('microphoneEq',true,false);
        if (ignoreSetter) await expect(change).rejects.toThrow(/nie potwierdziło/); else await change;
        expect(f.session.state.microphoneEq?.value).toBe(!ignoreSetter);
        expect(f.writes).toContain('PR12;');
        await expect(f.session.readProcessor('speechProcessor')).resolves.toBe(false);
      } finally { await f.session.disconnect(); }
    }
  });

  it('tunes the actual repeater input, guards PTT, and restores the verified origin on explicit release', async () => {
    const f = fixture({ mode:'B', vfoFrequency:439000000, semiShift:2 });
    try {
      await f.session.connect(connectOptions);
      f.ex.set(83,'7600');
      await f.session.setSemiRev(true);
      expect(f.session.state.semiRev).toMatchObject({ originHz:439000000,inputHz:431400000,confirmed:true });
      await expect(f.session.startManualTx()).rejects.toThrow(/Semi-REV/);
      await f.session.setSemiRev(false);
      expect(f.session.state.semiRev).toBeUndefined();
      expect(f.writes.filter(command => /^FA\d+;/.test(command))).toEqual(['FA431400000;','FA439000000;']);
      expect(f.writes).not.toContain('TX1;');
    } finally { await f.session.disconnect(); }
  });

  it('leaves a changed manual VFO untouched when asked to restore a Semi-REV session', async () => {
    const f = fixture({ mode:'B', vfoFrequency:145000000, semiShift:1 });
    try {
      await f.session.connect(connectOptions);
      await f.session.setSemiRev(true);
      await f.session.setControl('frequencyA',145500000);
      await expect(f.session.setSemiRev(false)).rejects.toThrow(/zmieniło się/);
      expect(f.writes).not.toContain('FA145000000;');
    } finally { await f.session.disconnect(); }
  });
});


it('retains an interrupted Semi-REV intent after reconnect without replaying a retune or enabling PTT', async () => {
  const f = fixture({ mode:'B', vfoFrequency:439000000, semiShift:2 });
  try {
    await f.session.connect(connectOptions);
    await f.session.setSemiRev(true);
    await f.session.disconnect();
    f.writes.length = 0;
    await f.session.connect(connectOptions);
    expect(f.session.state.semiRev).toMatchObject({ recovery:true, confirmed:false });
    await expect(f.session.startManualTx()).rejects.toThrow(/Semi-REV/);
    await expect(f.session.setSemiRev(false)).rejects.toThrow(/ręcznie/);
    expect(f.writes.filter(command => /^FA\d+;/.test(command))).toEqual([]);
    await f.session.setControl('frequencyA',439000000);
    await f.session.setSemiRev(false);
    expect(f.session.state.semiRev).toBeUndefined();
  } finally { await f.session.disconnect(); }
});

describe('binary EX006 restore', () => {
  const gray = Uint8Array.of(0x12, 0x32), blue = Uint8Array.of(2, 0x32);
  it.each(['normal', 'ack', 'word', 'colour'] as const)('checks SPW once with %s result', async displayRestore => {
    const f = fixture({ displayRestore });
    try {
      await f.session.connect(connectOptions);
      f.writes.length = 0;
      const operation = f.session.restoreDisplayColorWord(f.session.state.epoch, gray, blue, new AbortController().signal);
      if (displayRestore === 'normal') {
        await operation;
        expect(f.writes.map(command => command.startsWith('SP') ? command.slice(0, 3) : command))
          .toEqual(['IF;','TX;', 'VX;', 'SPR', 'EX006;', 'SPW', 'SPR', 'EX006;']);
      } else {
        await expect(operation).rejects.toThrow();
        expect(f.session.state.ex[6].status).toBe('unknown');
      }
      expect(f.writes.filter(command => command.startsWith('SPW'))).toHaveLength(1);
    } finally { await f.session.disconnect(); }
  });
  it('rejects reverse direction, altered neighbour, stale epoch, cancelled intent, changed CAT and TX before SPW', async () => {
    const f = fixture({ displayRestore: 'normal' });
    try {
      await f.session.connect(connectOptions);
      const epoch = f.session.state.epoch, signal = new AbortController().signal;
      for (const [before, after] of [[blue, gray], [gray, Uint8Array.of(2, 0x33)]]) {
        await expect(f.session.restoreDisplayColorWord(epoch, before, after, signal)).rejects.toThrow();
      }
      await expect(f.session.restoreDisplayColorWord('old', gray, blue, signal)).rejects.toThrow();
      await expect(f.session.restoreDisplayColorWord(epoch, gray, blue, AbortSignal.abort())).rejects.toThrow();
      f.ex.set(6, '0');
      await expect(f.session.restoreDisplayColorWord(epoch, gray, blue, signal)).rejects.toThrow('CAT EX006');
      f.setOrigin('external');
      await expect(f.session.restoreDisplayColorWord(epoch, gray, blue, signal)).rejects.toThrow('RX');
      expect(f.writes.some(command => command.startsWith('SPW'))).toBe(false);
    } finally { await f.session.disconnect(); }
  });
  it('keeps a submitted but interrupted SPW write unknown and never reports restore', async () => {
    const f = fixture({ displayRestore: 'normal', holdSpwAck: true, queryTimeoutMs: 1000 });
    const controller = new AbortController();
    try {
      await f.session.connect(connectOptions);
      f.writes.length = 0;
      const operation = f.session.restoreDisplayColorWord(f.session.state.epoch, gray, blue, controller.signal);
      await vi.waitFor(() => expect(f.writes.some(command => command.startsWith('SPW'))).toBe(true));
      controller.abort();
      f.releaseHeld();
      await expect(operation).rejects.toThrow('Przerwano');
      expect(f.writes.filter(command => command.startsWith('SPW'))).toHaveLength(1);
      expect(f.writes.filter(command => command.startsWith('SPR'))).toHaveLength(1);
      expect(f.session.state.ex[6]).toMatchObject({ status: 'unknown' });
    } finally { await f.session.disconnect(); }
  });
});

it('CW keyer logs the actual split TX frequency and refuses non-CW B',async()=>{
  const replies={'FT;':'FT1;', 'OI;':'OI000144325000+000000700000;'};
  const f=fixture({mode:'2',cwEndMs:200,replies});
  try {
    await f.session.connect(connectOptions);
    const sent:number[]=[];
    await f.session.sendCwText('E',40,1,3,new AbortController().signal,()=>{},hz=>sent.push(hz));
    expect(sent).toEqual([144325000]);
    replies['OI;']='OI000144325000+000000200000;';
    const last=f.writes.length;
    await expect(f.session.sendCwText('E',40,1,3,new AbortController().signal,()=>{})).rejects.toThrow('Ustaw CW');
    expect(f.writes.slice(last).filter(cmd=>/^(?:KYA;|BI1;|KM5[^;])/.test(cmd))).toEqual([]);
  } finally {await f.session.disconnect();}
});

it('CW keyer reads back the typed text, triggers once and disarms on stop',async()=>{
  const f=fixture({mode:'3'}), stop=new AbortController();
  try{
    await f.session.connect(connectOptions);
    await expect(f.session.sendCwText('CQ SP1ZMO',16,3,5,stop.signal,message=>{
      if(message.startsWith('Uruchomiono'))stop.abort();
    })).rejects.toThrow('Przerwano');
    expect(f.writes).toContain('KM5CQ SP1ZMO};');
    expect(f.writes).toContain('SD0600;');
    expect(f.writes).toContain('SD0030;');
    expect(f.writes).not.toContain('KY5;');
    expect(f.writes.filter(command=>command==='KYA;')).toHaveLength(1);
    expect(f.writes).toContain('BI0;');
    expect(f.writes).not.toContain('TX1;');
  }finally{await f.session.disconnect();}
});
it('CW keyer rejects mismatched memory readback before RF',async()=>{
  const f=fixture({mode:'3',ignoreSetter:true});
  try{
    await f.session.connect(connectOptions);
    await expect(f.session.sendCwText('CQ',20,1,5,new AbortController().signal,()=>{})).rejects.toThrow('potwierdziło');
    expect(f.writes).not.toContain('KYA;');
  }finally{await f.session.disconnect();}
});

it('CW keyer accepts exact text padded in memory without a front-panel end marker',async()=>{
  const f=fixture({mode:'3',replies:{'KM5;':'KM5'+'CQ SP1ZMO'.padEnd(50)+';'}}), stop=new AbortController();
  try{
    await f.session.connect(connectOptions);
    await expect(f.session.sendCwText('CQ SP1ZMO',20,1,5,stop.signal,message=>{
      if(message.startsWith('Uruchomiono'))stop.abort();
    })).rejects.toThrow('Przerwano');
    expect(f.writes).not.toContain('KM5CQ SP1ZMO};');
    expect(f.writes.filter(command=>command==='KYA;')).toHaveLength(1);
    expect(f.writes).not.toContain('KY5;');
  }finally{await f.session.disconnect();}
});

it('CW keyer reports the rejected CAT operation and never plays unverified text',async()=>{
  const f=fixture({mode:'3',reject:'KM5;'});
  try{
    await f.session.connect(connectOptions);
    await expect(f.session.sendCwText('CQ',20,1,5,new AbortController().signal,()=>{})).rejects.toThrow('odczycie KM5;');
    expect(f.writes.some(command=>command.startsWith('KY'))).toBe(false);
  }finally{await f.session.disconnect();}
});

it('CW keyer restores BK-IN OFF when the radio rejects message playback', async () => {
  const f = fixture({mode:'7', breakInOff:true, reject:'KYA;'});
  try {
    await f.session.connect(connectOptions);
    await expect(f.session.sendCwText('CQ',16,3,5,new AbortController().signal,()=>{})).rejects.toThrow('KYA;');
    expect(f.writes.filter(command=>['BI1;','KYA;','BI0;'].includes(command))).toEqual(['BI1;','KYA;','BI0;']);
    expect(f.writes).not.toContain('KY5;');
    expect(f.writes).not.toContain('KR1;');
  } finally { await f.session.disconnect(); }
});

it('CW keyer allows the second call only after RX and the listening pause',async()=>{
  const f=fixture({mode:'3',cwEndMs:200});
  try{
    await f.session.connect(connectOptions);
    const messages:string[]=[];
    await f.session.sendCwText('E',40,2,3,new AbortController().signal,s=>messages.push(s));
    expect(f.writes.filter(command=>command==='KYA;')).toHaveLength(2);
    expect(messages).toContain('Odbiór przez 3 s.');
    expect(messages.at(-1)).toContain('potwierdziło RX');
  }finally{await f.session.disconnect();}
},15000);

describe('CW waterfall tuning', () => {
  it.each([['3','CW-U',14074042],['7','CW-L',14073958]] as const)(
    'confirms relative tuning in mode %s', async (mode, label, target) => {
      const f = fixture({mode});
      try {
        await f.session.connect(connectOptions);
        await f.session.refresh();
        expect(f.session.state.cwPitchHz?.value).toBe(700);
        const origin = {epoch:f.session.state.epoch, mode:label, vfoHz:14074000, pitchHz:700};
        f.writes.length = 0;
        await f.session.tuneCwTrace(origin,742);
        expect(f.session.state.frequencyA?.value).toBe(target);
        expect(f.writes.filter(command => /^FA\d|^TX\d|^KY/.test(command))).toEqual(['FA0'+target+';']);
      } finally { await f.session.disconnect(); }
    }
  );

  it('retunes before one operator reply and reports the observed TX frequency', async () => {
    const f=fixture({mode:'3'}), stop=new AbortController();
    try {
      await f.session.connect(connectOptions);
      const started:number[]=[];
      await expect(f.session.replyCwTrace({epoch:f.session.state.epoch,mode:'CW-U',vfoHz:14074000,pitchHz:700},742,
        'SP2ABC DE SP1ZMO K',20,stop.signal,()=>{},hz=>{started.push(hz);stop.abort();})).rejects.toThrow('Przerwano');
      expect(started).toEqual([14074042]);
      expect(f.writes.filter(command=>/^FA[0-9]|^KYA;/.test(command))).toEqual(['FA014074042;','KYA;']);
    } finally { await f.session.disconnect(); }
  });

  it('rejects a reply from an old VFO without touching the keyer', async () => {
    const f=fixture({mode:'3'});
    try {
      await f.session.connect(connectOptions);
      await expect(f.session.replyCwTrace({epoch:f.session.state.epoch,mode:'CW-U',vfoHz:7100000,pitchHz:700},742,
        'SP2ABC DE SP1ZMO K',20,new AbortController().signal,()=>{},()=>{})).rejects.toThrow();
      expect(f.writes).not.toContain('KYA;');
    } finally { await f.session.disconnect(); }
  });

  const blocked: NonNullable<Parameters<typeof fixture>[0]>[] = [
    {vox:true}, {tx:true}, {replies:{'FT;':'FT1;', 'OI;':'OI000144325000+000000300000;'}}, {replies:{'KP;':'KP45;'}},
    {memoryMode:1}, {vfoFrequency:14075000}, {replies:{'KP;':'KP99;'}},
    {replies:{'IF;':'IF000014074000+000010300000;'}}
  ];
  it.each(blocked)(
    'rejects changed radio state before a CW retune %j', async options => {
      const f = fixture({mode:'3', ...options});
      try {
        await f.session.connect(connectOptions);
        f.writes.length = 0;
        await expect(f.session.tuneCwTrace({epoch:f.session.state.epoch, mode:'CW-U', vfoHz:14074000, pitchHz:700},742)).rejects.toThrow();
        expect(f.writes.filter(command => /^FA\d|^TX\d|^KY/.test(command))).toEqual([]);
      } finally { await f.session.disconnect(); }
    }
  );
});

it('CW keyer cancels the queued repeat after a physical mode change', async () => {
  const options = {mode:'3', cwEndMs:200};
  const f = fixture(options);
  try {
    await f.session.connect(connectOptions);
    const run = f.session.sendCwText('E',40,2,3,new AbortController().signal,message => {
      if (message.startsWith('Odbiór przez')) options.mode = 'C';
    });
    await expect(run).rejects.toThrow('Ustaw CW');
    expect(f.writes.filter(command => command === 'KYA;')).toHaveLength(1);
  } finally { await f.session.disconnect(); }
},12000);


it('prepares split and repeater shift for automatic SWR, then runs native TUNE and restores', async () => {
  const f = fixture({ automaticSwr: true, vfoFrequency: 3_650_000, mode: '4' });
  try {
    await f.session.connect(connectOptions);
    const token = f.session.reserveTxSweep();
    const restore = await f.session.prepareAutomaticSwr(token, 'CW-U', 3_650_000);
    await f.session.setAutomaticSwrTuner(token, false);
    await f.session.tuneAutomaticSwr(token, new AbortController().signal, () => true, 2000);
    await restore();
    f.session.releaseTxSweep(token);
    const setters = f.writes.filter(command => /^(?:FT[01]|PC[0-9]+|MD0[0-9A-F]|OS0[012]|AC00[012]);$/.test(command));
    expect(setters).toEqual(['FT0;', 'OS00;', 'MD03;', 'PC005;', 'AC000;', 'AC002;', 'PC020;', 'MD04;', 'OS02;', 'FT1;']);
    expect(f.session.state.tx?.value).toBe(false);
  } finally { await f.session.disconnect(); }
});

it('brackets each CAT-only SWR meter read with fresh TX-origin observations', async () => {
  const f=fixture({vfoFrequency:3_650_000,mode:'4',replies:{'RM6;':'RM6065;','RM5;':'RM5050;'}});
  try {
    await f.session.connect(connectOptions);
    const token=f.session.reserveTxSweep();
    await f.session.keySweep(token,()=>true);
    f.setAfterRm6TxChange();
    f.writes.length=0;
    const sample=await f.session.readSweepMeter(f.session.state.epoch);
    expect(sample.ptt).toBe(true);
    expect(f.writes).toEqual(['TX;','RM5;','TX;','RM6;','TX;','RM5;','TX;','FA;']);
    await f.session.stopSweep(sample.epoch,token);
    f.session.releaseTxSweep(token);
  } finally { await f.session.disconnect(); }
});

it('rejects a CAT-only SWR point when TX drops during the RM6 read window', async () => {
  const f=fixture({txDropsAfterRm6:true,vfoFrequency:3_650_000,mode:'4',replies:{'RM6;':'RM6065;','RM5;':'RM5050;'}});
  try {
    await f.session.connect(connectOptions);
    const token=f.session.reserveTxSweep();
    await f.session.keySweep(token,()=>true);
    f.setAfterRm6TxChange();
    f.writes.length=0;
    await expect(f.session.readSweepMeter(f.session.state.epoch)).rejects.toThrow('Radio nie potwierdziło TX dla pomiaru SWR.');
    expect(f.writes).toEqual(['TX;','RM5;','TX;','RM6;','TX;']);
    await f.session.stopSweep(f.session.state.epoch,token);
    f.session.releaseTxSweep(token);
  } finally { await f.session.disconnect(); }
});

it('rejects a CAT-only SWR point if external PTT replaces CAT TX between meters', async () => {
  const f=fixture({txOriginAfterRm6:'external',vfoFrequency:3_650_000,mode:'4',replies:{'RM6;':'RM6065;','RM5;':'RM5050;'}});
  try {
    await f.session.connect(connectOptions);
    const token=f.session.reserveTxSweep();
    await f.session.keySweep(token,()=>true);
    f.setAfterRm6TxChange();
    f.writes.length=0;
    await expect(f.session.readSweepMeter(f.session.state.epoch)).rejects.toThrow('TX SWR zanikł lub zmienił źródło');
    expect(f.writes).toEqual(['TX;','RM5;','TX;','RM6;','TX;']);
    f.setOrigin('rx'); // End the injected external TX before exercising owned STOP.
    await f.session.stopSweep(f.session.state.epoch,token);
  } finally { await f.session.disconnect(); }
});
