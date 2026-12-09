import { describe, expect, it } from 'vitest';
import { colorAddress, compareImages, imageSize } from '../../src/lib/features/backup/image-comparison';

function fixture(first:number, second=0x32) {
  const bytes = new Uint8Array(imageSize);
  bytes.set([first,second],colorAddress);
  return bytes;
}

describe('binary backup comparison', () => {
  it('includes every difference and offers only grey to blue', () => {
    const live = fixture(0x12), file = fixture(0x02);
    live[0x126] = 9;
    expect(compareImages(live,file)).toEqual({eligible:true,reverse:false,wordMatches:false,differences:[
      {address:0x126,live:9,file:0},{address:colorAddress,live:0x12,file:0x02}
    ]});
    expect(compareImages(file,live)).toMatchObject({eligible:false,reverse:true});
    live[colorAddress] = 2;
    expect(compareImages(live,file)).toMatchObject({eligible:false,wordMatches:true,differences:[{address:0x126,live:9,file:0}]});
  });
  it('rejects unknown words and incomplete images', () => {
    expect(compareImages(fixture(0x12,0xff),fixture(2)).eligible).toBe(false);
    expect(compareImages(fixture(0x12),fixture(3)).eligible).toBe(false);
    expect(()=>compareImages(new Uint8Array(2),fixture(2))).toThrow('32 KiB');
  });
});
