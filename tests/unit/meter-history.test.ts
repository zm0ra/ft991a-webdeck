import { expect, it } from 'vitest';
import { emptySnapshot } from '../../src/lib/radio/session-types';
import { meterSample } from '../../src/lib/ui/meter-history';

it('keeps the time and unit of each confirmed TX reading and skips absent or stale readings', () => {
  const radio = emptySnapshot();
  radio.status = 'ready';
  radio.epoch = 'connected';
  const reading = (value: number, at: number) => ({ value, at, epoch: radio.epoch });
  radio.tx = { value: true, at: 100, epoch: radio.epoch };
  radio.powerOutputRaw = reading(150, 101);
  radio.swrRaw = reading(65, 102);
  expect(meterSample('PO', radio, 200)).toMatchObject({ at: 101, value: 54 });
  expect(meterSample('SWR', radio, 200)).toMatchObject({ at: 102, value: 1.5 });
  expect(meterSample('ALC', radio, 200)).toBeUndefined();
  radio.alcRaw = reading(255, 103);
  expect(meterSample('ALC', radio, 200)).toMatchObject({ at: 103, value: 100 });
  radio.alcRaw = reading(0, 104);
  expect(meterSample('ALC', radio, 200)?.value).toBe(0);
  expect(meterSample('PO', radio, 9000)).toBeUndefined();
  radio.tx.value = false;
  expect(meterSample('SWR', radio, 200)).toBeUndefined();
});
