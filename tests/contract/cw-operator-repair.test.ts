import { describe, expect, it } from 'vitest';
import { cwCallingText, operatorCallsign } from '../../src/lib/features/cw-decode/operator';

describe('canonical station identity in CW calling macro', () => {
  it('uses the supplied station call and preserves portable suffixes', () => {
    expect(operatorCallsign(' sp9test/p ')).toBe('SP9TEST/P');
    expect(cwCallingText(' sp9test/p ')).toBe('CQ CQ CQ DE SP9TEST/P SP9TEST/P K');
    expect(cwCallingText('N0CALL')).toBe('CQ CQ CQ DE N0CALL N0CALL K');
  });
  it('does not replace a missing or invalid station call with a default', () => {
    for (const call of ['', ' ', 'TEST', '1234', 'SP9//TEST', 'SP9 TEST', 'A'.repeat(21)]) {
      expect(operatorCallsign(call)).toBe('');
      expect(() => cwCallingText(call)).toThrow('Najpierw zapisz poprawny znak');
    }
  });
});
