import {describe,it,expect} from 'vitest';
import {cloneImageSize,parseCloneImage,serializeCloneImage} from '../../src/lib/features/clone/image';
import {createCloneRestorePlan,restoreCloneImage,type CloneRestoreIO,type CloneGate} from '../../src/lib/features/clone/transaction';

const accepted:CloneGate={status:'accepted',profileHash:'fixture-profile-sha256',hardwareProofId:'fixture-proof'};
const snapshots=()=>({live:parseCloneImage(new Uint8Array(cloneImageSize)),file:parseCloneImage(new Uint8Array(cloneImageSize))});

describe('FT-991A binary clone image',()=>{
  it('accepts only a raw 32 KiB image and returns an isolated copy',()=>{
    expect(()=>parseCloneImage(new Uint8Array(cloneImageSize-1))).toThrow('32 KiB');
    const bytes=new Uint8Array(cloneImageSize);bytes[0x125]=5;
    const image=parseCloneImage(bytes);bytes[0x125]=9;
    expect(serializeCloneImage(image)[0x125]).toBe(5);
  });

  it('compares the complete image but plans only the source-backed writable words',()=>{
    const {live,file}=snapshots();
    file.bytes[0x0100]=1;file.bytes[0x125]=2;file.bytes[0x127]=3;file.bytes[0x128]=4;file.bytes[0x7feb]=5;
    const plan=createCloneRestorePlan(live,file);
    expect(plan.byteDifferences).toBe(5);
    expect(plan.protectedDifferences).toBe(2);
    expect(plan.words.map(word=>word.address)).toEqual([0x125,0x127]);
    expect(plan.words.every(word=>word.before.length===2&&word.after.length===2)).toBe(true);
  });

  it('blocks every radio call when no accepted hardware profile proof is supplied',async()=>{
    const {live,file}=snapshots();file.bytes[0x125]=1;
    const plan=createCloneRestorePlan(live,file);let calls=0;
    const io:CloneRestoreIO={readWord:async()=>{calls++;return Uint8Array.of(0,0);},writeWord:async()=>{calls++;return 'acked';}};
    await expect(restoreCloneImage(plan,io,{status:'locked'},new AbortController().signal))
      .resolves.toMatchObject({status:'blocked',completed:0,total:1});
    expect(calls).toBe(0);
  });

  it('stops without SPW if the radio changed after the preview',async()=>{
    const {live,file}=snapshots();file.bytes[0x125]=1;
    const plan=createCloneRestorePlan(live,file);let writes=0;
    const io:CloneRestoreIO={readWord:async()=>Uint8Array.of(7,0),writeWord:async()=>{writes++;return 'acked';}};
    await expect(restoreCloneImage(plan,io,accepted,new AbortController().signal))
      .resolves.toMatchObject({status:'conflict',completed:0,nextAddress:0x125});
    expect(writes).toBe(0);
  });

  it('writes each changed word once and requires exact readback before continuing',async()=>{
    const {live,file}=snapshots();file.bytes[0x125]=1;file.bytes[0x128]=2;
    const plan=createCloneRestorePlan(live,file),radio=new Uint8Array(cloneImageSize),written:number[]=[];
    const io:CloneRestoreIO={
      readWord:async address=>radio.slice(address,address+2),
      writeWord:async(address,word)=>{written.push(address);radio.set(word,address);return 'acked';}
    };
    await expect(restoreCloneImage(plan,io,accepted,new AbortController().signal))
      .resolves.toMatchObject({status:'restored',completed:2,total:2});
    expect(written).toEqual([0x125,0x127]);
  });

  it('reads back the submitted word after STOP and leaves later words untouched',async()=>{
    const {live,file}=snapshots();file.bytes[0x125]=1;file.bytes[0x127]=2;
    const plan=createCloneRestorePlan(live,file),radio=new Uint8Array(cloneImageSize),controller=new AbortController(),writes:number[]=[];
    const io:CloneRestoreIO={
      readWord:async address=>radio.slice(address,address+2),
      writeWord:async(address,word)=>{writes.push(address);radio.set(word,address);controller.abort();return 'acked';}
    };
    await expect(restoreCloneImage(plan,io,accepted,controller.signal))
      .resolves.toMatchObject({status:'interrupted',completed:1,nextAddress:0x127});
    expect(radio.slice(0x125,0x127)).toEqual(Uint8Array.of(1,0));
    expect(writes).toEqual([0x125]);
  });

  it('retains unknown on an ambiguous SPW outcome and never retries or reads forward',async()=>{
    const {live,file}=snapshots();file.bytes[0x125]=1;file.bytes[0x127]=2;
    const plan=createCloneRestorePlan(live,file);let writes=0,reads=0;
    const io:CloneRestoreIO={readWord:async()=>{reads++;return Uint8Array.of(0,0);},writeWord:async()=>{writes++;return 'unknown';}};
    await expect(restoreCloneImage(plan,io,accepted,new AbortController().signal))
      .resolves.toMatchObject({status:'unknown',completed:0,unknownAddress:0x125});
    expect(writes).toBe(1);expect(reads).toBe(1);
  });

  it('keeps failed verification unknown and prevents the remaining writes',async()=>{
    const {live,file}=snapshots();file.bytes[0x125]=1;file.bytes[0x127]=2;
    const plan=createCloneRestorePlan(live,file);let writes=0,reads=0;
    const io:CloneRestoreIO={readWord:async()=>{reads++;return Uint8Array.of(0,0);},writeWord:async()=>{writes++;return 'acked';}};
    await expect(restoreCloneImage(plan,io,accepted,new AbortController().signal))
      .resolves.toMatchObject({status:'unknown',completed:0,unknownAddress:0x125});
    expect(writes).toBe(1);expect(reads).toBe(2);
  });
});
