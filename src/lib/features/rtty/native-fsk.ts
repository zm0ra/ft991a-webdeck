// SPDX-License-Identifier: GPL-3.0-only
// Transport boundary for qualification with an independently observed SHIFT line.
export type ShiftRun = {mark:boolean; halfBits:number};
export function nativeFskModes(a:string|undefined, b:string|undefined, txVfo:string|undefined) {
  const native=(mode:string|undefined)=>mode==='RTTY-L'||mode==='RTTY-U';
  return {rx:native(a),tx:native(txVfo==='A'?a:txVfo==='B'?b:undefined)};
}

export interface FskTransport {
  verifyTxRoute():Promise<void>;
  key():Promise<void>;
  shift(mark:boolean):Promise<void>;
  releaseAndConfirmRx():Promise<void>;
  now():number;
  waitUntil(deadline:number,signal:AbortSignal):Promise<void>;
}

// One instance owns one operator intent. STOP starts CAT release independently
// of a blocked SHIFT write. No further data transitions may start after abort.
export class NativeFskIntent {
  private readonly cancel=new AbortController();
  private used=false;
  private possibleTx=false;
  private release?:Promise<void>;
  constructor(private readonly io:FskTransport) {}
  stop():Promise<void> {
    this.cancel.abort(new Error('FSK zatrzymane.'));
    if (this.possibleTx) this.release??=this.io.releaseAndConfirmRx();
    return this.release??Promise.resolve();
  }
  async send(runs:readonly ShiftRun[], maxLatenessMs:number):Promise<void> {
    if(this.used || !Number.isFinite(maxLatenessMs) || maxLatenessMs<=0 || maxLatenessMs>=11 ||
       !runs.length || runs.some(run=>typeof run.mark!=='boolean'||!Number.isSafeInteger(run.halfBits)||run.halfBits<=0))
      throw Error('Niepoprawna intencja FSK.');
    this.used=true;
    const signal=this.cancel.signal;
    await this.io.verifyTxRoute();
    signal.throwIfAborted();
    try {
      await this.io.shift(true);
      signal.throwIfAborted();
      this.possibleTx=true;
      await this.io.key();
      signal.throwIfAborted();
      let deadline=this.io.now(), previous=true;
      for(const {mark,halfBits} of runs){
        signal.throwIfAborted();
        if(mark!==previous){
          const started=this.io.now();
          if(started-deadline>maxLatenessMs) throw Error(`Przekroczono czas SHIFT: zegar +${(started-deadline).toFixed(1)} ms.`);
          await this.io.shift(mark);
          signal.throwIfAborted();
          const completed=this.io.now();
          if(completed-deadline>maxLatenessMs) throw Error(`Przekroczono czas SHIFT: USB ${(completed-started).toFixed(1)} ms, zegar +${(started-deadline).toFixed(1)} ms.`);
          previous=mark;
        }
        deadline+=halfBits*11;
        await this.io.waitUntil(deadline,signal);
      }
    } finally {
      try { await this.stop(); } finally { await this.io.shift(true); }
    }
  }
}

// The caller must supply the already identified Standard UART and the two
// read-back assignments. Opening or probing candidate ports is not a line test.
export function standardShift(
  port:{setSignals(signals:{dataTerminalReady?:boolean;requestToSend?:boolean}):Promise<void>},
  shift:'DTR'|'RTS', ptt:'DTR'|'RTS'|'separate', markHigh:boolean
): (mark:boolean)=>Promise<void> {
  if ((shift!=='DTR' && shift!=='RTS') || !['DTR','RTS','separate'].includes(ptt) || shift===ptt)
    throw Error('Niepotwierdzone lub wspólne przypisanie SHIFT i PTT.');
  return mark=>{
    const level=mark===markHigh;
    return port.setSignals(shift==='DTR'?{dataTerminalReady:level}:{requestToSend:level});
  };
}
