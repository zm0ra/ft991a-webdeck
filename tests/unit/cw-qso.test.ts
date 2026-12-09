import { describe, expect, it } from 'vitest';
import { createCwQso, cwExchange, cwQsoRecord, directedToUs, editCwQso, restoreCwQso } from '../../src/lib/features/logbook/cw-qso';

describe('CW QSO draft', () => {
  const hz = 7038100, start = Date.parse('2026-12-03T23:59:50Z');
  const contact = () => createCwQso('track-a','sp2abc',hz,'CW',start);
  it('restores a separate manual RTTY draft and exports it as RTTY', () => {
    const draft = createCwQso('', 'SP2ABC', hz, 'RTTY', start);
    expect(restoreCwQso(JSON.stringify(draft))).toBeNull();
    expect(restoreCwQso(JSON.stringify(draft), 'RTTY')).toEqual(draft);
    expect(cwQsoRecord(draft, start).adifMode).toBe('RTTY');
  });
  it('pins CAT frequency and uses confirmed exchanges for UTC times across midnight', () => {
    const sent = cwExchange(contact(),'sentReport','SP2ABC DE SP1ZMO UR 5NN',start);
    const received = cwExchange(sent,'receivedReport','SP1ZMO DE SP2ABC RST 579 K',start+20000);
    expect(cwQsoRecord(received,start+3600000)).toMatchObject({call:'SP2ABC',mode:'CW',frequencyMHz:7.0381,band:'40m',date:'2026-12-03',timeOn:'23:59',dateOff:'2026-12-04',timeOff:'00:00',sentReport:'599',receivedReport:'579'});
  });
  it('requires both addresses and matching RF or the original track for received reports', () => {
    const draft = contact();
    expect(directedToUs(draft,'new-track','SP2ABC','SP1ZMO','SP1ZMO',hz+12)).toBe(true);
    expect(directedToUs(draft,'track-a','SP2ABC','SP1ZMO','SP1ZMO',hz+200)).toBe(false);
    expect(directedToUs(draft,'track-a','SP2ABC','SP3XYZ','SP1ZMO',hz)).toBe(false);
    expect(directedToUs(draft,'track-a','SP4ABC','SP1ZMO','SP1ZMO',hz)).toBe(false);
    expect(directedToUs(draft,'track-a','SP2ABC','','',hz)).toBe(false);
  });
  it('preserves manual overrides, even blanks, across persistence', () => {
    let draft = editCwQso(contact(),'receivedReport','');
    draft = restoreCwQso(JSON.stringify(draft))!;
    expect(cwExchange(draft,'receivedReport','5NN',start+1000).receivedReport).toBe('');
    expect(cwExchange(contact(),'receivedReport','NR 123',start+1000).receivedReport).toBe('');
    expect(cwExchange(contact(),'receivedReport','599 579',start+1000).receivedReport).toBe('');
    expect(cwExchange(contact(),'sentReport','SP4ABC DE SP1ZMO UR 599',start+1000).sentReport).toBe('');
    expect(restoreCwQso('{"trackId":"a"}')).toBeNull();
  });
});
