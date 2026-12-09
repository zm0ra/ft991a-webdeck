import {describe,it,expect} from 'vitest';
import {FtQso,cqStation,selectableStation,estimatedFtReport,type FtExchange} from '../../src/lib/features/ftx/qso';
import {slotSeconds} from '../../src/lib/features/ftx/rx';
import {exportAdif} from '../../src/lib/features/logbook/formats';

describe.each(['FT8','FT4'] as const)('%s one-contact sequencer',mode=>{
  const period=slotSeconds(mode)*1000, base=Date.UTC(2026,11,4,0,0);
  const exchange:FtExchange={mode,own:'SP4UBW',peer:'K1ABC',grid:'JO94',peerGrid:'FN42',report:'-07',hz:1200,dialHz:14074000,context:'radio-a',cqUtc:base};
  const msg=(text:string,hz=1200)=>({text,hz,timeSec:.4,score:20});
  it('sends grid, report and terminal only after confirmed transmissions and addressed replies',()=>{
    const q=new FtQso(exchange,base+period);
    const grid=q.transmit(base+period)!;
    expect(grid.text).toBe('K1ABC SP4UBW JO94');
    expect((grid.slot-base)/period%2).toBe(1);
    expect(q.transmit(base+period)).toBeUndefined();
    const reportSlot=grid.slot+period, received=[msg('SP4UBW K1ABC -13')];
    expect(q.receive(reportSlot,received,reportSlot)).toBe(false);
    expect(q.sent(grid.slot+period-100)).toBeUndefined();
    expect(q.receive(reportSlot-period,received,reportSlot)).toBe(false);
    expect(q.receive(reportSlot,[msg('W9XYZ K1ABC -13')],reportSlot)).toBe(false);
    expect(q.receive(reportSlot,received,reportSlot)).toBe(false);
    const good=reportSlot+2*period;
    expect(q.receive(good,received,good)).toBe(true);
    const report=q.transmit(good+period-900)!;
    expect(report).toEqual({text:'K1ABC SP4UBW R-07',slot:good+period});
    q.sent(report.slot+period-300);
    expect(q.receive(report.slot+period,[msg('SP4UBW K1ABC RR73')],report.slot+period)).toBe(true);
    const end=q.transmit(report.slot+2*period-800)!;
    expect(end.text).toBe('K1ABC SP4UBW 73');
    const record=q.sent(end.slot+period-100)!;
    expect(record.stationCallsign).toBe('SP4UBW');
    expect(record.receivedReport).toBe('-13');
    expect(record.sentReport).toBe('-07');
    expect(record.frequencyMHz).toBe(14.0752);
    expect(exportAdif([record]).content).toContain(mode==='FT4'?'<SUBMODE:3>FT4':'<MODE:3>FT8');
    expect(q.sent(end.slot+period)).toBeUndefined();
    expect(q.transmit(end.slot+period)).toBeUndefined();
  });
  it('logs once after confirmed RR73 transmission, including when a later farewell arrives',()=>{
    for (const ending of ['73','RR73']) {
      const q=new FtQso({...exchange,directed:true},base+period);
      const tx=q.transmit(base+period)!;
      expect(tx.text).toBe('K1ABC SP4UBW -07');
      expect(q.sent(tx.slot+period-100)).toBeUndefined();
      let rx=tx.slot+period;
      expect(q.receive(rx,[msg('SP4UBW K1ABC 73')],rx)).toBe(false);
      rx+=2*period;
      expect(q.receive(rx,[msg('SP4UBW K1ABC R+03')],rx)).toBe(true);
      const ack=q.transmit(rx+period-900)!;
      expect(ack.text).toBe('K1ABC SP4UBW RR73');
      rx=ack.slot+period;
      expect(q.receive(rx,[msg('SP4UBW K1ABC '+ending)],rx)).toBe(false);
      expect(q.sent(ack.slot+period-100)).toMatchObject({call:'K1ABC',receivedReport:'+03',sentReport:'-07'});
      expect(q.sent(ack.slot+period)).toBeUndefined();
      expect(q.receive(rx,[msg('SP4UBW K1ABC '+ending)],rx)).toBe(false);
    }
  });
  it('never completes a directed contact if the closing transmission fails to finish',()=>{
    const q=new FtQso({...exchange,directed:true},base+period);
    const tx=q.transmit(base+period)!;
    q.sent(tx.slot+period-100);
    const rx=tx.slot+period;
    expect(q.receive(rx,[msg('SP4UBW K1ABC R-10')],rx)).toBe(true);
    const ack=q.transmit(rx+period-900)!;
    expect(()=>q.sent(q.expires)).toThrow('czas');
    expect(()=>q.receive(ack.slot+period,[],q.expires)).toThrow('czas');
  });
  it('limits quiet-slot retries, rejects stale CQ, far-away or ambiguous reports and enforces expiry',()=>{
    const q=new FtQso(exchange,base+period);
    let at=base+period;
    for(let i=0;i<3;i++){
      const tx=q.transmit(at)!;q.sent(tx.slot+period-200);
      const rx=tx.slot+period;
      expect(q.receive(rx,[],rx+period-700)).toBe(true);
      at=rx+period-700;
    }
    expect(()=>q.transmit(at)).toThrow('Brak potwierdzenia');
    expect(()=>new FtQso(exchange,base+6*period)).toThrow('świeże wywołanie');
    const other=new FtQso(exchange,base+period);
    const tx=other.transmit(base+period)!;other.sent(tx.slot+period-200);
    expect(other.receive(tx.slot+period,[msg('SP4UBW K1ABC -07'),msg('SP4UBW K1ABC -11')],tx.slot+period)).toBe(false);
    expect(other.receive(tx.slot+3*period,[msg('SP4UBW K1ABC RR73',1450)],tx.slot+3*period)).toBe(false);
    expect(other.transmit(tx.slot+3*period)!.text).toBe('K1ABC SP4UBW JO94');
    expect(()=>other.receive(base+22*period,[],base+22*period)).toThrow('czas');
  });
});
it('selects standard CQ senders with or without a grid',()=>{
  expect(cqStation('CQ W9XYZ')).toEqual({call:'W9XYZ',grid:''});
  expect(cqStation('CQ DX W9XYZ EN37')).toEqual({call:'W9XYZ',grid:'EN37'});
  expect(cqStation('SP4UBW W9XYZ 73')).toBeUndefined();
});

it('formats measured S/N as a signed report and leaves an unknown measurement empty',()=>{
  expect([undefined,NaN,Infinity,-75,-12.1,-.4,6.6,55].map(estimatedFtReport)).toEqual(['','','','-50','-12','+00','+07','+49']);
});

it('offers addressed grids only for the current operator and valid senders',()=>{
  expect(selectableStation('N0ABC W9XYZ EN37','n0abc')).toEqual({call:'W9XYZ',grid:'EN37',directed:true});
  for (const text of ['W1XYZ W9XYZ EN37','N0ABC W9XYZ RR73','N0ABC N0ABC EN37'])
    expect(selectableStation(text,'N0ABC')).toBeUndefined();
});
