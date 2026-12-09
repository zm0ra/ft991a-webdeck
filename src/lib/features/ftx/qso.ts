import { bandFor } from '../logbook/radio-frequency';
import type { Qso } from '../logbook/model';
import { slotSeconds, type FtMessage, type FtMode } from './rx';

const callPattern = /^(?=[A-Z0-9]{3,6}$)[A-Z0-9]{1,2}[0-9][A-Z]{1,3}$/;
const gridPattern = /^(?!RR73$)[A-R]{2}[0-9]{2}$/;
const reportPattern = /^[+-]\d{2}$/;
function validReport(value:string) {
  return reportPattern.test(value) && Number(value)>=-50 && Number(value)<=49;
}

export function estimatedFtReport(snrDb:number|undefined) {
  if (snrDb===undefined || !Number.isFinite(snrDb)) return '';
  const db=Math.max(-50,Math.min(49,Math.round(snrDb)));
  return (db<0?'-':'+')+Math.abs(db).toString().padStart(2,'0');
}

export function cqStation(text:string) {
  const match = /^CQ (?:[A-Z]{1,4} )?([A-Z0-9]+)(?: ([A-R]{2}\d{2}))?$/.exec(text);
  return match && callPattern.test(match[1]) ? { call:match[1], grid:match[2] ?? '' } : undefined;
}

export function selectableStation(text:string, own:string) {
  const cq=cqStation(text);
  if (cq) return {...cq,directed:false};
  const words=text.split(' '), ourCall=own.trim().toUpperCase();
  if (words.length!==3 || !callPattern.test(ourCall) || words[0]!==ourCall ||
      words[1]===ourCall || !callPattern.test(words[1]) || !gridPattern.test(words[2])) return;
  return {call:words[1],grid:words[2],directed:true};
}

export interface FtExchange {
  stationGrid?:string; directed?:boolean; mode: FtMode; own:string; grid:string; report:string; peer:string; peerGrid:string;
  hz:number; dialHz:number; cqUtc:number; context:string;
}

export class FtQso {
  private phase:'grid'|'report'|'final'|'sendReport'|'sendRR73';
  private attempts = 0;
  private sending = false;
  private confirmed = false;
  private complete = false;
  private received = '';
  private receivedHz:number;
  private lastTx = -1;
  private lastRx = -1;
  readonly id = crypto.randomUUID();
  readonly period:number;
  readonly expires:number;
  constructor(readonly exchange:FtExchange, readonly started:number) {
    const {own,peer,grid,peerGrid,report,cqUtc,mode,hz,dialHz,context}=exchange;
    this.receivedHz=hz;
    this.phase=exchange.directed ? 'sendReport' : 'grid';
    this.period = slotSeconds(mode)*1000;
    this.expires = started + 20*this.period;
    if (!callPattern.test(own) || !callPattern.test(peer) || own===peer ||
        !gridPattern.test(grid) || (!!peerGrid && !gridPattern.test(peerGrid)) || !validReport(report))
      throw new Error('Sprawdź znak stacji, czteroznakowy lokator i raport ze znakiem.');
    if (!context || !Number.isSafeInteger(cqUtc) || cqUtc%this.period!==0 || cqUtc>started ||
        started-cqUtc>4*this.period || !Number.isFinite(hz) || hz<200 || hz>3000 ||
        !Number.isSafeInteger(dialHz) || dialHz<=0) throw new Error('Wybierz świeże wywołanie z bieżącego odbioru USB.');
  }
  transmit(now:number) {
    if (this.complete || this.sending) return;
    if (this.attempts>=3 || now>=this.expires) throw new Error('Brak potwierdzenia połączenia. QSO zakończone bez wpisu.');
    const {peer,own,grid,report,cqUtc}=this.exchange;
    let slot=Math.max(this.lastTx+2*this.period, cqUtc+this.period);
    while(slot<now+700) slot+=2*this.period;
    if(slot>=this.expires) throw new Error('Upłynął czas QSO.');
    const payload = {grid, report:'R'+report, final:'73', sendReport:report, sendRR73:'RR73'}[this.phase];
    this.sending=true;
    this.lastTx=slot;
    this.attempts++;
    return {text:peer+' '+own+' '+payload,slot};
  }
  sent(at:number):Qso | undefined {
    if (!this.sending || this.complete) return;
    if (at>=this.expires) throw new Error('Upłynął czas QSO.');
    this.sending=false;
    this.confirmed=true;
    if (this.phase!=='final' && this.phase!=='sendRR73') return;
    return this.finish(at);
  }
  private finish(at:number):Qso {
    this.complete=true;
    const {mode,peer,peerGrid,hz,dialHz,report}=this.exchange;
    const start=new Date(this.started).toISOString(), end=new Date(at).toISOString();
    const rf=dialHz+hz;
    return {id:this.id,call:peer,grid:peerGrid || undefined,stationCallsign:this.exchange.own,myGrid:this.exchange.stationGrid ?? this.exchange.grid,mode,adifMode:mode==='FT4'?'MFSK':'FT8',
      adifSubmode:mode==='FT4'?'FT4':undefined, date:start.slice(0,10),timeOn:start.slice(11,16),
      dateOff:end.slice(0,10),timeOff:end.slice(11,16),band:bandFor(rf),frequencyMHz:rf/1e6,
      rxFrequencyMHz:(dialHz+this.receivedHz)/1e6,sentReport:report,receivedReport:this.received,createdAt:at};
  }
  receive(slot:number,rows:FtMessage[],now:number) {
    if (now>=this.expires) throw new Error('Upłynął czas QSO.');
    if (this.complete || this.sending || !this.confirmed || slot<=this.lastRx || slot<=this.lastTx ||
        slot%this.period!==0 || (slot-this.exchange.cqUtc)%(2*this.period)!==0) return false;
    this.lastRx=slot;
    const {own,peer,hz}=this.exchange;
    const matches=rows.flatMap(row=>{
      const words=row.text.trim().split(/\s+/);
      return words.length===3 && words[0]===own && words[1]===peer && Number.isFinite(row.hz)
        ? [{token:words[2],hz:row.hz}] : [];
    });
    if (!matches.length) return !rows.some(row=>Math.abs(row.hz-hz)<=50);
    const [first]=matches;
    if (matches.some(row=>row.token!==first.token || Math.abs(row.hz-first.hz)>50)) return false;
    const token=first.token;
    if (this.phase==='sendReport' && token.startsWith('R') && validReport(token.slice(1))) {
      this.receivedHz=Math.round(first.hz);
      this.received=token.slice(1); this.phase='sendRR73'; this.attempts=0;
      return true;
    }
    if (this.phase==='grid' && validReport(token)) {
      this.receivedHz=Math.round(first.hz);
      this.received=token;
      this.phase='report'; this.attempts=0;
      return true;
    }
    if (this.phase==='report' && ['RRR','RR73','73'].includes(token)) {
      this.receivedHz=Math.round(first.hz);
      this.phase='final'; this.attempts=0;
      return true;
    }
    return this.phase==='report' && token===this.received;
  }
}
