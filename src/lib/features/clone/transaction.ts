import {cloneImageSize, type CloneImage} from './image';

export const cloneWritableStart = 0x0125;
export const cloneWritableEnd = 0x6368;

export interface CloneDifference {
  address:number;
  live:number;
  file:number;
  writable:boolean;
}

export interface CloneRestoreWord {
  address:number;
  before:Uint8Array<ArrayBuffer>;
  after:Uint8Array<ArrayBuffer>;
}

export interface CloneRestorePlan {
  imageSize:number;
  byteDifferences:number;
  protectedDifferences:number;
  words:CloneRestoreWord[];
}

export type CloneGate =
  | {status:'locked'}
  | {status:'accepted'; profileHash:string; hardwareProofId:string};

export interface CloneRestoreIO {
  readWord(address:number):Promise<Uint8Array>;
  writeWord(address:number,word:Uint8Array,signal:AbortSignal):Promise<'acked'|'not-submitted'|'unknown'>;
}

export interface CloneRestoreProgress {
  status:'blocked'|'running'|'restored'|'interrupted'|'conflict'|'unknown';
  completed:number;
  total:number;
  nextAddress?:number;
  unknownAddress?:number;
  reason?:string;
}

function exactImage(image:CloneImage):void {
  if(image.bytes.length!==cloneImageSize)throw new Error('Obraz clone musi zawierać dokładnie 32 KiB.');
}

export function compareCloneImages(live:CloneImage,file:CloneImage):CloneDifference[] {
  exactImage(live);exactImage(file);
  const differences:CloneDifference[]=[];
  for(let address=0;address<cloneImageSize;address++) {
    const before=live.bytes[address]!,after=file.bytes[address]!;
    if(before!==after)differences.push({address,live:before,file:after,
      writable:address>=cloneWritableStart&&address<=cloneWritableEnd});
  }
  return differences;
}

/** Prepare only changed two-byte words in the source-backed configuration span. */
export function createCloneRestorePlan(live:CloneImage,file:CloneImage):CloneRestorePlan {
  const differences=compareCloneImages(live,file);
  const words:CloneRestoreWord[]=[];
  for(let address=cloneWritableStart;address+1<=cloneWritableEnd;address+=2) {
    const before=live.bytes.slice(address,address+2),after=file.bytes.slice(address,address+2);
    if(before[0]!==after[0]||before[1]!==after[1])words.push({address,before,after});
  }
  return {imageSize:cloneImageSize,byteDifferences:differences.length,
    protectedDifferences:differences.filter(difference=>!difference.writable).length,words};
}

/**
 * Execute a previewed plan only under an accepted device profile. Each changed
 * word is freshly compared, written once, acknowledged and read back before the
 * next word. An unknown write is never retried; recovery starts with a new read.
 */
export async function restoreCloneImage(plan:CloneRestorePlan,io:CloneRestoreIO,gate:CloneGate,
  signal:AbortSignal,onProgress:(value:CloneRestoreProgress)=>void=()=>{}):Promise<CloneRestoreProgress> {
  const progress=(value:CloneRestoreProgress)=>{onProgress(value);return value;};
  if(gate.status!=='accepted'||!gate.profileHash||!gate.hardwareProofId)
    return progress({status:'blocked',completed:0,total:plan.words.length,reason:'Brak zaakceptowanego profilu sprzętu i proof dla zapisu clone.'});
  if(plan.imageSize!==cloneImageSize||plan.words.some(word=>word.address<cloneWritableStart||word.address+1>cloneWritableEnd||
      word.before.length!==2||word.after.length!==2))throw new Error('Plan restore clone narusza kontrakt obrazu lub zakres zapisu.');
  let completed=0;
  for(const word of plan.words) {
    if(signal.aborted)return progress({status:'interrupted',completed,total:plan.words.length,nextAddress:word.address});
    const current=await io.readWord(word.address);
    if(current.length!==2) return progress({status:'unknown',completed,total:plan.words.length,unknownAddress:word.address,reason:'Niepełny odczyt przed zapisem.'});
    if(current[0]!==word.before[0]||current[1]!==word.before[1])
      return progress({status:'conflict',completed,total:plan.words.length,nextAddress:word.address,reason:'Radio zmieniło się po podglądzie. Wykonaj nowy pełny odczyt.'});
    if(signal.aborted)return progress({status:'interrupted',completed,total:plan.words.length,nextAddress:word.address});
    let outcome:'acked'|'not-submitted'|'unknown';
    try {outcome=await io.writeWord(word.address,word.after,signal);}
    catch(error) {return progress({status:'unknown',completed,total:plan.words.length,unknownAddress:word.address,reason:error instanceof Error?error.message:'Wynik zapisu jest nieznany.'});}
    if(outcome==='not-submitted')return progress({status:signal.aborted?'interrupted':'conflict',completed,total:plan.words.length,nextAddress:word.address});
    if(outcome==='unknown')return progress({status:'unknown',completed,total:plan.words.length,unknownAddress:word.address,reason:'Nie potwierdzono zapisu. Nie ponawiaj bez nowego odczytu.'});
    let readback:Uint8Array;
    try {readback=await io.readWord(word.address);}
    catch(error) {return progress({status:'unknown',completed,total:plan.words.length,unknownAddress:word.address,reason:error instanceof Error?error.message:'Nie udało się odczytać zapisu.'});}
    if(readback.length!==2||readback[0]!==word.after[0]||readback[1]!==word.after[1])
      return progress({status:'unknown',completed,total:plan.words.length,unknownAddress:word.address,reason:'Readback nie odpowiada plikowi. Wykonaj nowy pełny odczyt.'});
    completed++;
    progress({status:'running',completed,total:plan.words.length,...(plan.words[completed]?{nextAddress:plan.words[completed]!.address}:{})});
    if(signal.aborted&&completed<plan.words.length)return {status:'interrupted',completed,total:plan.words.length,nextAddress:plan.words[completed]!.address};
  }
  return progress({status:'restored',completed,total:plan.words.length});
}
