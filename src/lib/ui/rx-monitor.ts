import { readingIsFresh, type RadioSnapshot } from '../radio/session-types';
export interface RxSample { at:number; raw:number; hz?:number; mode?:string }
export function rxSample(radio:RadioSnapshot,now:number):RxSample|undefined {
  const meter=radio.sMeter;
  if (!readingIsFresh(radio,meter,now) || !readingIsFresh(radio,radio.tx,now) || radio.tx.value || radio.manualTx.phase!=='idle') return;
  const frequency=radio.operatingFrequency;
  return {at:meter.at,raw:meter.value,hz:readingIsFresh(radio,frequency,now)?frequency.value:undefined,mode:readingIsFresh(radio,radio.mode,now)?radio.mode.value:undefined};
}
export function csvSamples(rows:RxSample[]) {
  return ['utc,sm0_raw,frequency_hz,mode',...rows.map(r=>[new Date(r.at).toISOString(),r.raw,r.hz??'',r.mode??''].join(','))].join('\r\n')+'\r\n';
}
