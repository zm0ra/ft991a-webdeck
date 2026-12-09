const widths = [20, 2, 1/12, 1/120];
export function maidenhead(lon:number,lat:number,precision:number):string {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon)>180 || Math.abs(lat)>90 || ![4,6,8].includes(precision)) throw new RangeError('Nieprawidłowe współrzędne lub dokładność.');
  let x = Math.min(360-1e-10,lon+180), y = Math.min(360-1e-10,(lat+90)*2), out='';
  for (let i=0;i<precision/2;i++) {
    const w=widths[i], a=Math.floor(x/w+1e-12), b=Math.floor(y/w+1e-12);
    const base=i%2 ? 48 : 65;
    out+=String.fromCharCode(base+a,base+b);
    x-=a*w; y-=b*w;
  }
  return out;
}
export function locatorCenter(input:string) {
  const code=input.trim().toUpperCase();
  if (!/^[A-R]{2}[0-9]{2}(?:[A-X]{2}(?:[0-9]{2})?)?$/.test(code)) return null;
  let lon=-180,lat=-90;
  for(let i=0;i<code.length/2;i++){
    const base=i%2 ? 48 : 65;
    lon+=(code.charCodeAt(2*i)-base)*widths[i];
    lat+=(code.charCodeAt(2*i+1)-base)*widths[i]/2;
  }
  const w=widths[code.length/2-1];
  return {lon:lon+w/2,lat:lat+w/4};
}
