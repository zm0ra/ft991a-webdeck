import { expect,it } from 'vitest';
import { csvSamples,rxSample } from '../../src/lib/ui/rx-monitor';
import { emptySnapshot } from '../../src/lib/radio/session-types';
it('uses fresh RX evidence from the current session and preserves the sample timestamp in CSV',()=>{
  const radio=emptySnapshot();radio.status='ready';radio.epoch='test';
  const at=1700000000000;
  radio.tx={at,epoch:radio.epoch,value:false};radio.sMeter={at,epoch:radio.epoch,value:89};
  const sample=rxSample(radio,at+120)!;
  expect(csvSamples([sample])).toContain('2023-11-14T22:13:20.000Z,89,,');
  expect(rxSample(radio,at+6100)).toBeUndefined();
  radio.tx.value=true;expect(rxSample(radio,at)).toBeUndefined();
  radio.tx.value=false;radio.sMeter.epoch='old';expect(rxSample(radio,at)).toBeUndefined();
});
