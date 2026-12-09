import { describe, expect, it } from 'vitest';
import { canonicalExReadValue, compareExFactoryDefault, decodeExReply, encodeExRead, encodeExWrite, exDescriptors, formatExValue, getExDescriptor } from '../../src/lib/cat/ex-profile';

describe('FT-991A source-backed EX profile', () => {
  it('has exactly manual menu IDs 001-153, without copying the legacy 154th descriptor', () => {
    expect(exDescriptors.map(row => row.number)).toEqual(Array.from({ length: 153 }, (_, i) => i + 1));
    expect(encodeExRead(1)).toBe('EX001;');
    expect(encodeExRead(153)).toBe('EX153;');
    expect(getExDescriptor(153)?.label).toBe('WIRES DG-ID');
    for (const value of [0, 154, -1, 1.5, NaN, Infinity, '006', null]) {
      expect(() => encodeExRead(value as number)).toThrow();
      expect(getExDescriptor(value as number)).toBeUndefined();
    }
  });

  it('uses exact P2 widths and enumerated wire choices, not display labels', () => {
    expect(encodeExWrite(6, '3')).toBe('EX0063;');
    expect(encodeExWrite(7, '1')).toBe('EX0071;');
    expect(encodeExWrite(8, '05')).toBe('EX00805;');
    expect(encodeExWrite(26, '050')).toBe('EX026050;');
    expect(encodeExWrite(116, '03')).toBe('EX11603;');
    expect(decodeExReply('EX0063;', 6)).toEqual({ number: 6, raw: '3' });
    expect(formatExValue(6, '3')).toBe('ORANGE');
    expect(formatExValue(7, '1')).toBe('2');
    expect(formatExValue(116, '03')).toBe('50 kHz');
    for (const [number, raw] of [[6, '03'], [8, '5'], [26, '50'], [116, '3'], [6, 'BLUE'], [7, '2'], [116, '00']] as const) {
      expect(() => encodeExWrite(number, raw)).toThrow();
    }
  });

  it('uses the observed FM packet port codes for display, default comparison and writes', () => {
    expect(getExDescriptor(77)?.choices).toEqual([
      { value: '0', label: 'DATA' }, { value: '1', label: 'USB' }
    ]);
    for (const [raw, label] of [['0', 'DATA'], ['1', 'USB']]) {
      const frame = encodeExWrite(77, raw);
      expect(frame).toBe(`EX077${raw};`);
      expect(formatExValue(77, decodeExReply(frame, 77).raw)).toBe(label);
    }
    expect(compareExFactoryDefault(77, '0')).toBe('same');
    expect(canonicalExReadValue(77, '2')).toBeNull();
    expect(() => encodeExWrite(77, '2')).toThrow();
  });

  it('enforces AGC 20 ms steps and bounds instead of accepting arbitrary integers', () => {
    for (const n of [1, 2, 3]) {
      expect(encodeExWrite(n, '0020')).toBe(`EX00${n}0020;`);
      expect(encodeExWrite(n, '4000')).toBe(`EX00${n}4000;`);
      expect(formatExValue(n, '0300')).toBe('300 ms');
      for (const raw of ['0000', '0019', '0021', '3999', '4020', '300']) expect(() => encodeExWrite(n, raw)).toThrow();
    }
    expect(encodeExWrite(23, '2')).toBe('EX0232;');
    expect(formatExValue(23, '2')).toBe('10 ms');
    expect(encodeExWrite(24, '2')).toBe('EX0242;');
    expect(encodeExWrite(25, '10')).toBe('EX02510;');
    expect(() => encodeExWrite(25, '11')).toThrow();
    expect(() => encodeExWrite(26, '101')).toThrow();
  });

  it('refuses unverified, live-link and keying routes regardless of valid wire values', () => {
    for (const [number, raw] of [[15, '000'], [31, '3'], [32, '3'], [33, '0'], [36, '01'], [47, '0'], [55, '1'], [60, '0'], [71, '0'], [76, '0'], [108, '0'], [149, '0']] as const) {
      expect(getExDescriptor(number)?.writable).toBe(false);
      expect(() => encodeExWrite(number, raw)).toThrow();
    }
    expect(decodeExReply('EX03601;', 36)).toEqual({ number: 36, raw: '01' });
    expect(formatExValue(36, '00')).toBe('OFF');
    expect(formatExValue(31, '3')).toBe('38400 bps');
    expect(decodeExReply('EX03699;', 36).raw).toBe('99');
    expect(canonicalExReadValue(36,'99')).toBeNull();
    expect(decodeExReply('EX0314;', 31).raw).toBe('4');
    expect(canonicalExReadValue(31,'4')).toBeNull();
    expect(decodeExReply('EX0361;', 36).raw).toBe('1');
    expect(canonicalExReadValue(36,'1')).toBe('01');
  });

  it('rejects query echo, alternate IDs, framing suffixes, whitespace and command injection', () => {
    for (const frame of ['EX006;', 'EX006', 'EX0073;', 'EX0063;TX1;', 'EX0063;\n', ' EX0063;', 'ex0063;', 'EX0063;;', '?;', 'EX0063\0;']) {
      expect(() => decodeExReply(frame, 6), frame).toThrow();
    }
    for (const raw of ['3;TX1;', '3\n', ' 3', '3 ', '\0', '', '0'.repeat(65)]) expect(() => encodeExWrite(6, raw)).toThrow();
  });

  it('keeps documented conflicting/unspecified P2 fields raw and read-only', () => {
    expect(getExDescriptor(68)?.width).toBeNull();
    expect(getExDescriptor(69)?.width).toBeNull();
    expect(getExDescriptor(87)?.width).toBeNull();
    expect(decodeExReply('EX06867;', 68).raw).toBe('67');
    expect(decodeExReply('EX0691;', 69).raw).toBe('1');
    expect(decodeExReply('EX0870123456789;', 87).raw).toBe('0123456789');
    expect(formatExValue(87, '0123456789')).toBe('0123456789');
    expect(() => decodeExReply('EX068;', 68)).toThrow();
    expect(() => decodeExReply('EX0681;TX1;', 68)).toThrow();
    expect(() => encodeExWrite(68, '67')).toThrow();
    expect(() => encodeExWrite(69, '1')).toThrow();
  });

  it('preserves signed readback formats and the one-digit slope field at the page boundary', () => {
    expect(decodeExReply('EX035+00;', 35).raw).toBe('+00');
    expect(decodeExReply('EX035-00;', 35).raw).toBe('-00');
    expect(decodeExReply('EX064-3000;', 64).raw).toBe('-3000');
    expect(decodeExReply('EX03500;', 35).raw).toBe('00');
    expect(canonicalExReadValue(35,'00')).toBe('+00');
    expect(getExDescriptor(42)?.width).toBe(1);
    expect(decodeExReply('EX0421;', 42).raw).toBe('1');
    expect(decodeExReply('EX04218;', 42).raw).toBe('18');
    expect(canonicalExReadValue(42,'18')).toBeNull();
    expect(decodeExReply('EX15399;', 153).raw).toBe('99');
  });

  it('cannot widen the write allowlist by mutating exported descriptors or choice objects', () => {
    expect(Object.isFrozen(exDescriptors)).toBe(true);
    expect(Object.isFrozen(getExDescriptor(31))).toBe(true);
    expect(Object.isFrozen(getExDescriptor(6)?.choices)).toBe(true);
    expect(Object.isFrozen(getExDescriptor(6)?.choices?.[0])).toBe(true);
    expect(() => Object.assign(getExDescriptor(31)!, { writable: true })).toThrow();
    expect(() => encodeExWrite(31, '3')).toThrow();
  });
});


describe('EX read observations, source metadata and factory comparison',()=>{
  it('preserves short AGC answers while requiring full-width setters',()=>{
    expect(decodeExReply('EX001300;',1)).toEqual({number:1,raw:'300'});
    expect(canonicalExReadValue(1,'300')).toBe('0300');
    expect(formatExValue(1,'300')).toBe('300 ms');
    expect(encodeExWrite(1,'0300')).toBe('EX0010300;');
    expect(()=>encodeExWrite(1,'300')).toThrow();
    expect(compareExFactoryDefault(1,'300')).toBe('same');
  });
  it('never rejects a bounded ASCII read just because its domain or width is unfamiliar',()=>{
    for(const [number,raw] of [[153,'AUTO'],[153,'000'],[6,'03'],[6,'9'],[27,'+01:00'],[68,'FIRMWARE-VARIANT']] as const){
      expect(decodeExReply(`EX${String(number).padStart(3,'0')}${raw};`,number).raw).toBe(raw);
      expect(formatExValue(number,raw)).toBe(raw);
      expect(canonicalExReadValue(number,raw)).toBeNull();
      expect(compareExFactoryDefault(number,raw)).toBe('unknown');
    }
    expect(()=>decodeExReply('EX153AUTO;TX1;',153)).toThrow();
    expect(()=>decodeExReply('EX153   ;',153)).toThrow();
    expect(()=>encodeExWrite(6,'03')).toThrow();
  });
  it('has descriptions and manual provenance for every menu, without treating defaults as reads',()=>{
    for(const d of exDescriptors){
      expect(d.description.length).toBeGreaterThan(10);
      expect(d.sources.some(source=>source.id==='OM2111A'&&source.printedPage!==null)).toBe(true);
      expect(d.sources.every(source=>source.url.startsWith('https://'))).toBe(true);
      expect(Object.isFrozen(d.sources)).toBe(true);
      if(d.factoryDefaultRaw!==undefined) expect(canonicalExReadValue(d.number,d.factoryDefaultRaw)).toBe(d.factoryDefaultRaw);
    }
    expect(getExDescriptor(6)?.factoryDefault).toBe('BLUE');
    expect(getExDescriptor(6)?.factoryDefaultRaw).toBe('0');
    expect(compareExFactoryDefault(6,'0')).toBe('same');
    expect(compareExFactoryDefault(6,'3')).toBe('different');
  });
  it('does not invent comparable defaults for regional TOT, device ID, conflicting preset or RTTY code',()=>{
    for(const number of [36,68,69,87,100,151]){
      expect(getExDescriptor(number)?.factoryDefaultRaw).toBeUndefined();
      expect(compareExFactoryDefault(number,'0')).toBe('unknown');
    }
    expect(getExDescriptor(36)?.factoryDefaultNote).toContain('EU');
    expect(getExDescriptor(87)?.factoryDefault).toBeNull();
    expect(getExDescriptor(151)?.factoryDefault).toBeNull();
  });
  it('maps front panel choices to their encoded indexes and stepped wire values',()=>{
    expect(getExDescriptor(8)?.choices).toHaveLength(16);
    expect(getExDescriptor(8)?.factoryDefaultRaw).toBe('08');
    expect(getExDescriptor(25)?.choices).toHaveLength(11);
    expect(getExDescriptor(25)?.factoryDefaultRaw).toBe('05');
    expect(getExDescriptor(5)?.choices).toHaveLength(6);
    expect(getExDescriptor(1)?.choices).toHaveLength(200);
    expect(getExDescriptor(26)?.choices).toHaveLength(101);
    expect(getExDescriptor(50)?.factoryDefaultRaw).toBe('04');
    expect(formatExValue(50,'04')).toBe('250 Hz');
    expect(getExDescriptor(104)?.factoryDefaultRaw).toBe('47');
    expect(formatExValue(104,'47')).toBe('3000 Hz');
    expect(getExDescriptor(116)?.factoryDefaultRaw).toBe('04');
    expect(formatExValue(14,'30')).toBe('3.0');
    for (const [number, raw] of [[59, '1'], [110, '3'], [128, '02'], [131, '02'], [134, '07']] as const) {
      expect(compareExFactoryDefault(number, raw)).toBe('same');
    }
    expect(getExDescriptor(12)?.writable).toBe(true);
  });
  it('round-trips every option in all 153 descriptors and enumerates every writable menu', () => {
    for (const descriptor of exDescriptors) {
      const options = descriptor.choices ?? [];
      if (descriptor.writable) expect(options.length, descriptor.id).toBeGreaterThan(0);
      expect(new Set(options.map(option => option.value)).size).toBe(options.length);
      for (const { value, label, readOnly } of options) {
        expect(canonicalExReadValue(descriptor.number, value)).toBe(value);
        expect(formatExValue(descriptor.number, value)).toBe(label);
        if (descriptor.writable && !readOnly) expect(encodeExWrite(descriptor.number, value)).toBe(descriptor.id + value + ';');
        if (readOnly) expect(() => encodeExWrite(descriptor.number, value)).toThrow();
      }
    }
    expect(formatExValue(5, '0')).toBe('OFF');
    expect(getExDescriptor(15)?.choices?.at(-1)).toEqual({ value: '690', label: '690 s' });
    expect(canonicalExReadValue(15, '241')).toBeNull();
    expect(canonicalExReadValue(83, '00001')).toBeNull();
    expect(getExDescriptor(58)?.choices?.map(choice => choice.label)).toEqual(['2 ms', '4 ms']);
    expect(canonicalExReadValue(110, '0')).toBe('0');
  });
  it('enumerates local UTC offsets in half hours and preserves the observed signed HHMM format', () => {
    expect(getExDescriptor(27)?.choices).toHaveLength(53);
    expect(formatExValue(27, '+0200')).toBe('+02:00');
    expect(compareExFactoryDefault(27, '+0200')).toBe('different');
    expect(compareExFactoryDefault(27, '+0000')).toBe('same');
    expect(formatExValue(27, '-0030')).toBe('-00:30');
    for (const raw of ['+0200', '-0030', '+1400', '-1200', '+0000']) expect(encodeExWrite(27, raw)).toBe('EX027' + raw + ';');
    for (const raw of ['+0215', '0200', '+200', '-1230', '+1430', '+0160', '+02:00']) {
      expect(canonicalExReadValue(27, raw)).toBeNull();
      expect(() => encodeExWrite(27, raw)).toThrow();
    }
    expect(formatExValue(28, '3')).toBe('RS232C');
    for (const raw of ['0', '1', '3']) expect(encodeExWrite(28, raw)).toBe('EX028' + raw + ';');
    expect(() => encodeExWrite(28, '2')).toThrow();
    expect(getExDescriptor(141)?.choices).toEqual([
      { value: '0', label: 'OFF' }, { value: '1', label: 'INTERNAL' }, { value: '2', label: 'EXTERNAL' },
      { value: '3', label: 'ATAS' }, { value: '4', label: 'LAMP' }
    ]);
    expect(['0','1','2','3','4'].map(raw => formatExValue(141, raw))).toEqual(['OFF','INTERNAL','EXTERNAL','ATAS','LAMP']);
    expect(canonicalExReadValue(141, '5')).toBeNull();
  });
  it('allows the documented EQ, routing and shift setters while preserving exact widths', () => {
    for (const [number, raw] of [[74, '1'],[81, '0600'],[82, '0600'],[83, '07600'],[89, '0'],
      [106, '1'],[110, '4'],[119, '02'],[120, '-20'],[121, '10'],[129, '+10'],[136, '01']] as const) {
      expect(encodeExWrite(number, raw)).toBe(getExDescriptor(number)!.id + raw + ';');
    }
    for (const [number, raw] of [[81,'600'],[83,'07605'],[101,'0'],[110,'0'],[120,'-21'],[129,'10']] as const) {
      expect(() => encodeExWrite(number, raw)).toThrow();
    }
  });
  it('names the specific reason for every remaining read-only menu', () => {
    const blocked = exDescriptors.filter(d => !d.writable);
    expect(blocked.map(d => d.number)).toEqual([15,31,32,33,36,47,55,60,68,69,71,76,87,100,101,108,147,149,151]);
    expect(blocked.every(d => d.reason && d.reason !== 'Pozycja tylko do odczytu.')).toBe(true);
  });
});

it('keeps firmware-dependent MARK codes explicit after live rejection of EX1012',()=>{
 expect(getExDescriptor(101)?.writable).toBe(false);
 expect(formatExValue(101,'1')).toContain('ton niepotwierdzony');
 expect(()=>encodeExWrite(101,'2')).toThrow();
});
