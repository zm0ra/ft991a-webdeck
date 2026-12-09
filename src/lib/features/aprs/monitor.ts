export interface AprsPoint {lat:number;lon:number}
export interface HeardFrame {text:string;source:'WAV'|'USB RX';at:number;call:string;point?:AprsPoint}
export function packetPosition(info:string):AprsPoint|undefined {
  if(!'!=/@'.includes(info[0]) || !info) return;
  const timed=info[0]==='/'||info[0]==='@';
  if(timed && !/^\d{6}[zh/]/.test(info.slice(1))) return;
  const body=info.slice(timed?8:1);
  const position=/^(\d{2})(\d{2}\.\d{2})([NS])([/\\A-Za-z0-9])(\d{3})(\d{2}\.\d{2})([EW])([!-~])/.exec(body);
  if(position){
    const [,degreesN,minutesN,ns,,degreesE,minutesE,ew]=position;
    const lat=+degreesN + +minutesN/60,lon=+degreesE + +minutesE/60;
    if(+minutesN<60 && +minutesE<60 && lat<=90 && lon<=180) return {lat:ns==='N'?lat:-lat,lon:ew==='E'?lon:-lon};
    return;
  }
  // Compressed reports use four base-91 digits per coordinate.
  if(!/^[/\\A-Za-j][!-{]{8}[!-~][ !-{]{3}/.test(body)) return;
  const base91=(s:string)=>Array.from(s).reduce((n,c)=>91*n+c.charCodeAt(0)-33,0);
  const lat=90-base91(body.slice(1,5))/380926,lon=-180+base91(body.slice(5,9))/190463;
  if(Math.abs(lat)<=90 && Math.abs(lon)<=180) return {lat,lon};
}
export function heardFrame(text:string,source:HeardFrame['source'],at:number):HeardFrame|undefined {
  const match=/^([A-Z0-9]+(?:-\d{1,2})?)>[^:]+:([\s\S]*)$/i.exec(text);
  if(!match) return;
  return {text,source,at,call:match[1].toUpperCase(),point:packetPosition(match[2])};
}
export function heardStations(rows:HeardFrame[]) {
  const stations=new Map<string,{call:string;source:HeardFrame['source'];count:number;at:number;point?:AprsPoint}>();
  for(const row of rows){
    const key=row.call+' '+row.source,old=stations.get(key);
    stations.set(key,{call:row.call,source:row.source,count:(old?.count??0)+1,at:row.at,point:row.point??old?.point});
  }
  return [...stations.values()].sort((a,b)=>b.at-a.at);
}
