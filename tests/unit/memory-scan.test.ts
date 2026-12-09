import { describe, expect, it } from 'vitest';
import { MemoryScanner, selectMemoryScanChannels, type MemoryScanParams } from '../../src/lib/features/scan/memory';
import type { MemoryChannel } from '../../src/lib/cat/memory-codec';

const channels: MemoryChannel[] = [
  { number: 1, status: 'read', frequencyHz: 145_500_000, mode: 'FM' },
  { number: 2, status: 'read', frequencyHz: 433_500_000, mode: 'FM' },
  { number: 3, status: 'empty', frequencyHz: 145_600_000 },
  { number: 4, status: 'unknown', frequencyHz: 145_700_000 },
  { number: 100, status: 'read', frequencyHz: 145_800_000, mode: 'FM' }
];
const params: MemoryScanParams = { filter: 'ALL', dwellMs: 100, resumeMs: 0, threshold: 40, stopMode: 'Timed', priorityChannel: 0, direction: 1 };

describe('memory scan selection', () => {
  it('uses only read user memories and respects band boundaries', () => {
    expect(selectMemoryScanChannels(channels, '2M').map(channel => channel.number)).toEqual([1]);
    expect(selectMemoryScanChannels(channels, '70CM').map(channel => channel.number)).toEqual([2]);
    expect(selectMemoryScanChannels(channels, 'PMS')).toEqual([]);
  });
  it('rejects PMS until the radio provides confirmed P-L/P-U bounds', async () => {
    const scanner = new MemoryScanner({ recall: async () => {}, readSignal: async () => 0, available: () => true, onState: () => {} });
    await expect(scanner.start(channels, { ...params, filter: 'PMS' })).rejects.toThrow('P-L/P-U');
  });
});

describe('MemoryScanner', () => {
  it('waits for recall acknowledgement before dwell and meter sampling', async () => {
    const events: string[] = [];
    const scanner = new MemoryScanner({
      recall: async channel => { events.push(`recall:${channel}`); },
      readSignal: async () => { events.push('meter'); scanner.stop(); return 0; },
      available: () => true, delay: async () => { events.push('dwell'); }, onState: () => {}
    });
    await scanner.start(selectMemoryScanChannels(channels, 'ALL'), params);
    expect(events).toEqual(['recall:1', 'dwell', 'meter']);
  });

  it('does not continue after Stop while recall acknowledgement is pending', async () => {
    let resolve!: () => void;
    const events: string[] = [];
    const scanner = new MemoryScanner({
      recall: async () => { events.push('recall'); await new Promise<void>(yes => { resolve = yes; }); },
      readSignal: async () => { events.push('meter'); return 0; }, available: () => true, onState: () => {}
    });
    const running = scanner.start(selectMemoryScanChannels(channels, 'ALL'), params);
    await Promise.resolve();
    const drained = scanner.stop();
    resolve();
    await Promise.all([running, drained]);
    expect(events).toEqual(['recall']);
    expect(scanner.state.phase).toBe('stopped');
  });

  it('stops instead of treating an invalid meter as silence', async () => {
    const scanner = new MemoryScanner({ recall: async () => {}, readSignal: async () => null, available: () => true, delay: async () => {}, onState: () => {} });
    await scanner.start(selectMemoryScanChannels(channels, 'ALL'), params);
    expect(scanner.state.phase).toBe('error');
    expect(scanner.state.error).toContain('świeżego odczytu');
  });

  it('checks the recalled channel after dwell before reading a meter', async () => {
    const events: string[] = [];
    const scanner = new MemoryScanner({
      recall: async () => {}, readSignal: async () => { events.push('meter'); return 0; },
      available: expected => expected !== 1, delay: async () => {}, onState: () => {}
    });
    await scanner.start(selectMemoryScanChannels(channels, 'ALL'), params);
    expect(events).toEqual([]);
    expect(scanner.state.phase).toBe('error');
  });
});
