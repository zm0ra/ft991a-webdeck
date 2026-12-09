import {expect,it} from 'vitest';
import {ftSender,ftStation} from '../../src/lib/features/ftx/station';

it('attributes a grid or a report to the sender, not the addressee',()=>{
  expect(ftStation('SP1ZMO M7FSE IO94','JO73HL')).toMatchObject({call:'M7FSE',country:'England',flag:'🇬🇧',grid:'IO94',continent:'EU'});
  const report=ftStation('SP1ZMO M7FSE R+09','JO73HL','IO94')!;
  expect(report.distanceKm).toBeGreaterThan(900);
  expect(report.bearingDeg).toBeGreaterThan(260);
  expect(report.links[0].url).toBe('https://www.qrz.com/db/M7FSE');
  expect(ftSender('SP1ZMO M7FSE RR73')).toEqual({call:'M7FSE',grid:undefined});
  expect(ftSender('CQ DX TF/DL1ABC HP94')?.call).toBe('TF/DL1ABC');
  expect(ftStation('CQ DX TF/DL1ABC HP94')?.country).toBe('Iceland');
  expect(ftStation('CQ EA8/K1ABC')?.country).toBe('Canary Islands');
});
it('keeps unresolved hashes and free text out of the directory and uses exact exceptions',()=>{
  expect(ftStation('SP1ZMO <...> -03')).toBeUndefined();
  expect(ftStation('TNX 73')).toBeUndefined();
  expect(ftStation('CQ 9M6/LA7XK')?.country).toBe('Spratly Islands');
  expect(ftStation('CQ 000 SP1ZMO')?.cqZone).toBe(15);
  expect(ftStation('CQ M7FSE','JO73','RR73')?.distanceKm).toBeUndefined();
});
