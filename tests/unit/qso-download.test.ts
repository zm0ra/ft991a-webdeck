import { crc32 } from 'node:zlib';
import { expect, it } from 'vitest';
import { makeQsoZip } from '../../src/lib/features/logbook/download';

it('indexes both QSO files and preserves their checksums', async () => {
  const members = [
    { name: 'W1AW.adi', data: new Blob(['<CALL:4>W1AW<EOR>']) },
    { name: 'W1AW_rx.wav', data: new Blob([Uint8Array.of(82, 73, 70, 70, 0, 128, 255)]) }
  ];
  const zip = Buffer.from(await (await makeQsoZip(members)).arrayBuffer());
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  expect(zip.readUInt16LE(end + 10)).toBe(members.length);
  let index = zip.readUInt32LE(end + 16);
  for (const member of members) {
    expect(zip.readUInt32LE(index)).toBe(0x02014b50);
    const nameSize = zip.readUInt16LE(index + 28);
    expect(zip.toString('ascii', index + 46, index + 46 + nameSize)).toBe(member.name);
    const local = zip.readUInt32LE(index + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26);
    const payload = zip.subarray(start, start + zip.readUInt32LE(index + 24));
    expect(payload).toEqual(Buffer.from(await member.data.arrayBuffer()));
    expect(zip.readUInt32LE(index + 16)).toBe(crc32(payload));
    index += 46 + nameSize;
  }
  expect(index).toBe(end);
});
