import { describe, expect, it } from 'vitest';
import { decodeMemoryReply } from '../../src/lib/cat/memory-codec';
import { diffMemoryPatch, encodeMemoryPatch, MEMORY_MODES, memoryRepliesEquivalent, normalizeMemoryReply, parseMemoryBackup, parseMemoryMHz, serializeMemoryCsv, serializeMemoryJson } from '../../src/lib/cat/memory-edit';

const raw='MT007145500000+1234114110020VHF RPT     ;';
const channel=()=>decodeMemoryReply(raw,99);

describe('existing memory edits',()=>{
  it('uses the requested slot and preserves clarifier, tone and shift bytes while setting protocol P7=0',()=>{
    const result=encodeMemoryPatch(channel(),{name:'NEW NAME'});
    expect(result).toHaveLength(41);
    expect(result).toBe('MT099145500000+1234114010020NEW NAME    ;');
    expect(result.slice(14,22)).toBe(raw.slice(14,22));
    expect(result.slice(23,28)).toBe(raw.slice(23,28));
    expect(decodeMemoryReply(result,99)).toMatchObject({name:'NEW NAME',frequencyHz:145500000,mode:'FM',clarifierOffsetHz:1234,rxClarifier:true,txClarifier:true,toneMode:1,shift:'-'});
  });
  it('changes only requested fields and never writes a new channel or hidden tone parameters',()=>{
    const result=encodeMemoryPatch(channel(),{frequencyHz:439100000,mode:'FM-N'});
    expect(result.slice(28)).toBe(raw.slice(28));
    expect(decodeMemoryReply(result,99)).toMatchObject({frequencyHz:439100000,mode:'FM-N',name:'VHF RPT',toneMode:1,shift:'-'});
    expect(diffMemoryPatch(channel(),{frequencyHz:145500000,name:'VHF RPT',mode:'FM'})).toEqual({});
    expect(()=>encodeMemoryPatch(channel(),{})).toThrow('No memory fields changed');
    expect(()=>encodeMemoryPatch(channel(),{name:'VHF RPT '})).toThrow('No memory fields changed');
    expect(()=>encodeMemoryPatch({...channel(),number:100},{name:'TEST'})).toThrow();
    expect(()=>encodeMemoryPatch({...channel(),status:'unknown'},{name:'TEST'})).toThrow();
    expect(()=>encodeMemoryPatch({...channel(),status:'empty'},{name:'TEST'})).toThrow();
    expect(()=>encodeMemoryPatch({...channel(),raw:undefined},{name:'TEST'})).toThrow();
  });
  it.each([30000,56000000,118000000,164000000,420000000,470000000])('accepts a receive-union boundary %s Hz',frequencyHz=>{
    expect(decodeMemoryReply(encodeMemoryPatch(channel(),{frequencyHz}),99).frequencyHz).toBe(frequencyHz);
  });
  it.each([0,29999,56000001,117999999,164000001,419999999,470000001,145500000.1,NaN,Infinity,'145500000'])('rejects invalid RX or noninteger input %s',frequencyHz=>{
    expect(()=>encodeMemoryPatch(channel(),{frequencyHz:frequencyHz as number})).toThrow();
  });
  it.each(MEMORY_MODES)('encodes the documented mode %s',mode=>{
    if(mode==='FM')expect(diffMemoryPatch(channel(),{mode})).toEqual({});
    else expect(decodeMemoryReply(encodeMemoryPatch(channel(),{mode}),99).mode).toBe(mode);
  });
  it.each(['1234567890123','SEMI;TX1;','BAD\nNAME','ŻÓŁĆ','BAD\0NAME'])('refuses malformed or injected names %s',name=>{
    expect(()=>encodeMemoryPatch(channel(),{name})).toThrow();
  });
  it('allows a blank name and rejects other patch fields rather than interpreting them',()=>{
    expect(decodeMemoryReply(encodeMemoryPatch(channel(),{name:''}),99).name).toBe('');
    for(const patch of [{mode:'FM;TX1;'}, {name:undefined}, {shift:'+'}, {toneMode:0}, {raw}, null, []]) expect(()=>encodeMemoryPatch(channel(),patch as never)).toThrow();
  });
  it('compares P1/P7 independently from all setting bytes and rejects malformed data',()=>{
    const changedContext='MT099'+raw.slice(5,22)+'0'+raw.slice(23);
    expect(memoryRepliesEquivalent(99,raw,changedContext)).toBe(true);
    expect(normalizeMemoryReply(99,raw)).toBe(changedContext);
    for(const different of [raw.slice(0,14)+'-1234'+raw.slice(19),raw.slice(0,23)+'3'+raw.slice(24),raw.slice(0,26)+'1'+raw.slice(27),raw.slice(0,28)+'DIFFERENT   ;']) expect(memoryRepliesEquivalent(99,raw,different)).toBe(false);
    expect(memoryRepliesEquivalent(99,raw,'MT099;')).toBe(false);
    expect(memoryRepliesEquivalent(99,raw,raw+'TX1;')).toBe(false);
  });
  it('parses MHz without rounding fractional Hz, scientific notation or missing receive bands',()=>{
    expect(parseMemoryMHz('145.123456')).toBe(145123456);
    expect(parseMemoryMHz('0.030000')).toBe(30000);
    expect(parseMemoryMHz('470')).toBe(470000000);
    for(const value of ['145.1234567','145,5','1e2','145.500.000','056','56.000001','164.000001',' 145.5']) expect(()=>parseMemoryMHz(value)).toThrow();
  });
});

describe('local memory backup files',()=>{
  it('exports exact observations but imports only separate editable file drafts',()=>{
    const json=serializeMemoryJson([channel(),{number:1,status:'empty'},{number:2,status:'rejected'},{number:3,status:'unknown',error:'no reply'}],'2026-11-30T00:00:00Z');
    expect(JSON.parse(json).channels[0].raw).toBe(raw);
    expect(JSON.parse(json).channels[0].status).toBe('read');
    const imported=parseMemoryBackup(json);
    expect(imported).toEqual({drafts:[{number:99,patch:{frequencyHz:145500000,name:'VHF RPT',mode:'FM'},source:'file'}],skipped:3});
    expect(imported.drafts[0]).not.toHaveProperty('raw');
    expect(imported.drafts[0]).not.toHaveProperty('status');
    expect(imported.drafts[0].patch).not.toHaveProperty('toneMode');
  });
  it('rejects invalid envelopes, duplicate channels and unsafe editable values',()=>{
    const backup=JSON.parse(serializeMemoryJson([channel()]));
    for(const value of [null,{},[],{...backup,version:2},{...backup,channels:[...backup.channels,...backup.channels]},{...backup,channels:[{number:100,status:'read'}]},{...backup,channels:[{...backup.channels[0],frequencyHz:100000000}]},{...backup,channels:[{...backup.channels[0],name:'TX1;'}]}]) expect(()=>parseMemoryBackup(JSON.stringify(value))).toThrow();
    expect(()=>parseMemoryBackup('not json')).toThrow();
    expect(()=>parseMemoryBackup(' '.repeat(262145))).toThrow();
  });
  it('exports unknown tone/code/offset/skip as blank CSV fields, without fictional QSO records',()=>{
    const csv=serializeMemoryCsv([channel(),{number:1,status:'unknown'}]);
    expect(csv.split('\r\n')[0]).toBe('channel,status,name,rx_hz,mode,tone_mode,shift,clarifier_hz,clarifier_rx,clarifier_tx,ctcss_hz,dcs_code,offset_hz,scan_skip,error');
    expect(csv).toContain('"99","read","VHF RPT","145500000","FM","1","-","1234","true","true",,,,,');
    expect(csv).toContain('"1","unknown",,,,,,,,,,,,,');
    expect(csv).not.toContain('QSO');
    const named={...channel(),name:'=1+1'};
    expect(serializeMemoryCsv([named])).toContain('"\'=1+1"');
    expect(serializeMemoryCsv([{...channel(),name:'A,"B"'}])).toContain('"A,""B"""');
  });
});
