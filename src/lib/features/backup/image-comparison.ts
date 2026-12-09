export const imageSize = 32768;
export const colorAddress = 0x01e2;

export function compareImages(live: Uint8Array, file: Uint8Array) {
  if (live.length !== imageSize || file.length !== imageSize) throw new Error('Obraz musi mieć dokładnie 32 KiB.');
  const differences: {address:number; live:number; file:number}[] = [];
  for (let address = 0; address < imageSize; address++) {
    if (live[address] !== file[address]) differences.push({address,live:live[address],file:file[address]});
  }
  const wordIs = (bytes: Uint8Array, first:number) => bytes[colorAddress] === first && bytes[colorAddress+1] === 0x32;
  const eligible = wordIs(live,0x12) && wordIs(file,0x02);
  const reverse = wordIs(live,0x02) && wordIs(file,0x12);
  return {differences, eligible, reverse, wordMatches:live[colorAddress] === file[colorAddress] && live[colorAddress+1] === file[colorAddress+1]};
}

export function hex(value:number, width=2) { return value.toString(16).toUpperCase().padStart(width,'0'); }
