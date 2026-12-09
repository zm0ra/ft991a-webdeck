import { expect, it, vi } from 'vitest';
import { RejectedCommand } from '../../src/lib/radio/session';
import { exDescriptors } from '../../src/lib/cat/ex-profile';
import { exportExBackup, importExBackup, previewExBackup, restoreExBackup } from '../../src/lib/features/backup/ex-backup';
import { type ExReading, type RadioSnapshot } from '../../src/lib/radio/session-types';

it('exports 153 raw readings, validates the file, previews and restores the verified difference', async () => {
  const state = {epoch:'now',status:'ready',manualTx:{phase:'idle'}} as RadioSnapshot;
  const raw = new Map(exDescriptors.map(d=>[d.number,d.factoryDefaultRaw ?? '0']));
  const sent: number[] = [];
  const port = {
    state,
    readEx: async (number:number):Promise<ExReading> => ({number,raw:raw.get(number)!,display:'',at:10,epoch:state.epoch,status:'read'}),
    writeEx: async (number:number, value:string, before:string):Promise<ExReading> => {
      expect(raw.get(number)).toBe(before);
      sent.push(number); raw.set(number,value);
      return {number,raw:value,display:value,at:11,epoch:state.epoch,status:'confirmed'};
    }
  };
  const signal = new AbortController().signal;
  const progress = () => {};
  const text = await exportExBackup(port,signal,progress);
  expect(JSON.parse(text).format).toBe('webdeck-ex-v1');
  const rows = await importExBackup(text);
  expect(rows).toHaveLength(153);
  const bad = JSON.parse(text); bad.entries[0].raw='20';
  await expect(importExBackup(JSON.stringify(bad))).rejects.toThrow('Suma');
  raw.set(6,'5'); raw.set(31,'2');
  const diff = await previewExBackup(port,rows,signal,progress);
  expect(diff.changes).toEqual([{number:6,before:'5',after:'0'}]);
  await restoreExBackup(port,diff,signal,progress);
  expect(sent).toEqual([6]);
  state.epoch = 'new';
  await expect(restoreExBackup(port,diff,signal,progress)).rejects.toThrow('Przerwano');
});

it('archives rejected positions explicitly and skips source and target rejections during restore planning', async () => {
  const state = {epoch:'now',status:'ready',manualTx:{phase:'idle'}} as RadioSnapshot;
  const rejected = new Set([26, 149]);
  const reads: number[] = [];
  const port = {
    state,
    readEx: async (number: number): Promise<ExReading> => {
      reads.push(number);
      if (rejected.has(number)) throw new RejectedCommand('odmowa');
      return {number,raw:exDescriptors[number - 1].factoryDefaultRaw ?? '0',display:'',at:10,epoch:'now',status:'read'};
    },
    writeEx: vi.fn()
  };
  const signal = new AbortController().signal;
  const text = await exportExBackup(port, signal, () => {});
  expect(JSON.parse(text).format).toBe('webdeck-ex-v2');
  const entries = await importExBackup(text);
  expect(reads).toEqual(exDescriptors.map(d => d.number));
  expect(entries.filter(entry => entry.raw === null)).toEqual([
    {number:26, raw:null, status:'rejected'}, {number:149, raw:null, status:'rejected'}
  ]);
  reads.length = 0;
  rejected.clear(); rejected.add(6);
  const plan = await previewExBackup(port, entries, signal, () => {});
  expect(reads).not.toContain(26);
  expect(reads).toContain(6);
  expect(plan.changes).toEqual([]);
  expect(plan.skipped + plan.unchanged).toBe(153);

  const corrupt = JSON.parse(text);
  corrupt.entries[25].status = 'read';
  await expect(importExBackup(JSON.stringify(corrupt))).rejects.toThrow('EX026');
  corrupt.format = 'webdeck-ex-v1'; corrupt.entries[25].status = 'rejected';
  await expect(importExBackup(JSON.stringify(corrupt))).rejects.toThrow('EX026');
});

it('aborts on transport failures and on a rejection from a cancelled operation', async () => {
  const state = {epoch:'now',status:'ready',manualTx:{phase:'idle'}} as RadioSnapshot;
  const controller = new AbortController();
  const readEx = vi.fn<() => Promise<ExReading>>()
    .mockRejectedValueOnce(new Error('transport'))
    .mockImplementationOnce(async () => { controller.abort(); throw new RejectedCommand('odmowa'); });
  const port = {state,readEx,writeEx:vi.fn()};
  await expect(exportExBackup(port, controller.signal, () => {})).rejects.toThrow('transport');
  await expect(exportExBackup(port, controller.signal, () => {})).rejects.toThrow('Przerwano');
  expect(readEx).toHaveBeenCalledTimes(2);
});
