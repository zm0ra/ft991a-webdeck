import {expect,it} from 'vitest';
import {heardFrame,heardStations,packetPosition} from '../../src/lib/features/aprs/monitor';
it('decodes plain, timestamped and base-91 positions and rejects invalid minute fields',()=>{
  expect(packetPosition('!4903.50N/07201.75W-Test')?.lat).toBeCloseTo(49.058333);
  expect(packetPosition('@021231z4903.50S/07201.75E-Test')?.lon).toBeCloseTo(72.029167);
  expect(packetPosition('!/!!!!!!!!>!!!')).toEqual({lat:90,lon:-180});
  expect(packetPosition('!4963.50N/07201.75W-Test')).toBeUndefined();
  expect(packetPosition('>normal status')).toBeUndefined();
});
it('keeps the previous station position for status packets and separates WAV from live',()=>{
  const texts=['!4903.50N/07201.75W-Test','>OK','>WAV'];
  const rows=texts.map((t,i)=>heardFrame('N0CALL-1>APRS:'+t,i===2?'WAV':'USB RX',i)!);
  const stations=heardStations(rows);
  expect(stations).toHaveLength(2);expect(stations[1].count).toBe(2);expect(stations[1].point?.lat).toBeGreaterThan(49);
});
