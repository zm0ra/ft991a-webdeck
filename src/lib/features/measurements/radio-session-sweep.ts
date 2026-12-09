import { admitTx } from '../../safety/admission';
import type { StationBinding, TxPath, TxProfile } from '../../safety/tx-profile';
import type { RadioSession } from '../../radio/session';
import type { RadioSnapshot } from '../../radio/session-types';
import type { SweepIo, SweepMeterSample, SweepRadioState } from './tx-sweep';

export interface SweepAuthority {
  binding: StationBinding | null;
  profile: TxProfile | null;
  confirmed: boolean;
  inhibited: boolean;
  now: () => number;
}

export interface OperatorSweepAuthority {
  operatorRangeHz: readonly [number, number];
  mode: 'FM' | 'CW-U';
  powerW?: () => 5 | 50;
  now: () => number;
}

/** Binds the SWR engine to the live session writer and repeats admission at TX1. */
export function radioSessionSweep(session: RadioSession, authority: SweepAuthority | OperatorSweepAuthority, token:symbol): SweepIo & { canTune(state: SweepRadioState): boolean } {
  let originBound=false;
  const admit = (state: SweepRadioState, path: TxPath = 'swr') => {
    const radio: RadioSnapshot = session.state;
    const fresh = (reading: {epoch:string;at:number}|undefined) => Boolean(reading && reading.epoch===state.epoch && reading.at<=authority.now() && authority.now()-reading.at<=6000);
    const position=radio.position?.value;
    const vfoA = fresh(radio.vfoMode) && radio.vfoMode?.value===0 && fresh(radio.txVfo) && radio.txVfo?.value==='A';
    const simplex = fresh(radio.position) && position !== undefined && (position.mode === 'CW-U' || position.shift===0) && !position.rit && !position.xit;
    const powerW = path === 'swr' && 'operatorRangeHz' in authority ? authority.powerW?.() ?? 5 : 5;
    if (!vfoA || !simplex || !fresh(radio.xitEnabled) || radio.xitEnabled?.value!==false || !fresh(radio.frequencyA) || !fresh(radio.mode) || !['FM','CW-U'].includes(radio.mode?.value ?? '') || !fresh(radio.rfPower) || !fresh(radio.tx) || !fresh(radio.vox) || radio.rfPower!.value !== powerW || radio.frequencyA!.value!==position?.frequencyHz) return false;
    const observed={...state,receivedAtMs:Math.min(radio.frequencyA!.at,radio.mode!.at,radio.rfPower!.at,radio.tx!.at,radio.vox!.at),frequencyHz:radio.frequencyA!.value,mode:radio.mode!.value,powerW:radio.rfPower!.value,ptt:radio.tx!.value,vox:radio.vox!.value};
    if ('operatorRangeHz' in authority) {
      const [low, high] = authority.operatorRangeHz;
      return radio.status === 'ready' && radio.epoch === state.epoch && radio.manualTx.phase !== 'unknown' &&
        !session.isTxSweepCancelled(token) && observed.ptt === false && observed.vox === false &&
        observed.mode === authority.mode && observed.frequencyHz === state.frequencyHz &&
        observed.frequencyHz >= low && observed.frequencyHz <= high;
    }
    return admitTx({
      connected: radio.status==='ready', owner: session.state.status==='ready', epoch: state.epoch,
      binding: authority.binding, profile: authority.profile, profileConfirmed: authority.confirmed,
      radio: {epoch:state.epoch,queryId:'swr-session',receivedAtMs:observed.receivedAtMs,ptt:observed.ptt,vox:observed.vox,effectiveTxHz:observed.frequencyHz,mode:observed.mode,powerW:observed.powerW},
      audio:{microphone:false,txOutput:false,generator:false}, inhibited:authority.inhibited,
      stopUnconfirmed:radio.manualTx.phase==='unknown', busy:false, now:authority.now()
    },path).allowed;
  };
  return {
    canTune: state => admit(state, 'tune'),
    ownsEpoch: epoch => session.state.status==='ready' && session.state.epoch===epoch,
    observe: async () => {
      const state=await session.readSweepState();
      if(!originBound){session.bindSweepOrigin(token,state.frequencyHz);originBound=true;}
      return state;
    },
    tune: async (frequencyHz, canSubmit) => {
      const state=await session.readSweepState();
      if(session.isTxSweepCancelled(token)){
        await session.tuneSweepFrequency(token,frequencyHz,state.frequencyHz,()=>canSubmit()&&session.state.epoch===state.epoch&&session.state.frequencyA?.value===state.frequencyHz&&session.state.mode?.value===state.mode&&session.state.position?.value.mode===state.mode);
      }else{
        if(!canSubmit()||!admit(state))throw new Error('Dostrojenie SWR wymaga świeżego RX i zgodnych nastaw.');
        await session.tuneSweepFrequency(token,frequencyHz,state.frequencyHz,()=>canSubmit()&&admit(state)&&session.state.epoch===state.epoch&&session.state.frequencyA?.value===state.frequencyHz);
      }
    },
    key: async canSubmit => {
      const state=await session.readSweepState();
      if(!canSubmit()||!admit(state))throw new Error('TX SWR zablokowany: radio nie potwierdziło warunków pomiaru.');
      await session.keySweep(token,()=>canSubmit()&&admit(state)&&session.state.epoch===state.epoch&&session.state.frequencyA?.value===state.frequencyHz);
    },
    readSWR: async ():Promise<SweepMeterSample> => {
      const state=session.state;
      if(!state.epoch)throw new Error('Brak epoki CAT dla pomiaru SWR.');
      return session.readSweepMeter(state.epoch);
    },
    stop: epoch => session.stopSweep(epoch,token)
  };
}
