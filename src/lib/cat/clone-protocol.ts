export const cloneReadReplyBytes=9;
export const cloneWriteAckBytes=2;

function checksum(bytes:Uint8Array):number {
  return bytes.reduce((sum,byte)=>(sum+byte)&255,0);
}

function validateWordAddress(address:number):void {
  if(!Number.isInteger(address)||address<0||address>0x7ffe)throw new RangeError('Adres SPR/SPW poza obrazem 32 KiB.');
}

export function cloneReadRequest(address:number):Uint8Array<ArrayBuffer> {
  validateWordAddress(address);
  const request=Uint8Array.of(0x53,0x50,0x52,address>>>8,address&255,0,0x3b);
  request[5]=checksum(request.subarray(0,5));
  return request;
}

export function parseCloneReadReply(address:number,reply:Uint8Array):readonly [number,number] {
  validateWordAddress(address);
  const request=cloneReadRequest(address);
  if(reply.length!==cloneReadReplyBytes||reply[0]!==0x53||reply[1]!==0x50||reply[2]!==0x52||
    reply[3]!==request[3]||reply[4]!==request[4]||reply[8]!==0x3b||
    reply[7]!==checksum(reply.subarray(0,7)))throw new Error('Nieprawidłowa odpowiedź SPR.');
  return [reply[5]!,reply[6]!];
}

export function cloneWriteRequest(address:number,word:Uint8Array):Uint8Array<ArrayBuffer> {
  validateWordAddress(address);
  if(word.length!==2)throw new Error('SPW zapisuje dokładnie dwa bajty.');
  const request=Uint8Array.of(0x53,0x50,0x57,address>>>8,address&255,word[0]!,word[1]!,0,0x3b);
  request[7]=checksum(request.subarray(0,7));
  return request;
}

export function parseCloneWriteAck(reply:Uint8Array):void {
  if(reply.length!==cloneWriteAckBytes||reply[0]!==0x41||reply[1]!==0x3b)throw new Error('Nieprawidłowe potwierdzenie SPW.');
}
