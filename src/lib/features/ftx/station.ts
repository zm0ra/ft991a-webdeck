import { stationDirectories, stationProfileCall } from '../logbook/stations';
import { locatorCenter } from '../../ui/maidenhead';
import cty from './dxcc/cty.dat?raw';
import isoCountries from './dxcc/iso.json';

interface Entity {
  country:string;
  continent:string;
  cqZone:number;
}

const iso:Record<string,string> = isoCountries;
const prefixes = new Map<string,Entity>();
const exact = new Map<string,Entity>();

function entityFor(call:string) {
  if (!prefixes.size) {
    for (const record of cty.trim().split(';')) {
      const [country,zone,,continent,,,,primary,aliases] = record.trim().split(':').map(s=>s.trim());
      // An asterisk denotes an additional WAE-only entity.
      if (!primary || primary.startsWith('*')) continue;
      const entity = {country,continent,cqZone:Number(zone)};
      for (const token of [primary,...aliases.split(',')]) {
        const match = /^(=?)([A-Z0-9/]+)(.*)$/.exec(token.trim());
        if (!match) continue;
        const [,equal,key,modifiers] = match;
        const cq = /\((\d+)\)/.exec(modifiers);
        const area = /\{([A-Z]{2})\}/.exec(modifiers);
        const table = equal ? exact : prefixes;
        if (!table.has(key) || equal || cq || area) {
          table.set(key, cq || area ? {...entity, cqZone:cq ? Number(cq[1]) : entity.cqZone, continent:area?.[1] ?? continent} : entity);
        }
      }
    }
  }
  if (exact.has(call)) return exact.get(call);
  if (/\/(?:MM|AM)$/.test(call)) return undefined;
  const parts = call.split('/').filter(s=>! /^(P|M|QRP|A|R|LH|LT|LGT|FF|PM|\d+)$/.test(s));
  // A location prefix can precede or follow the base call (EA8/K1ABC, K1AB/VP2E).
  parts.sort((a,b)=>a.length-b.length || Number(prefixes.has(b))-Number(prefixes.has(a)));
  const base = parts[0] ?? call;
  if (exact.has(base)) return exact.get(base);
  for (let n=base.length;n>0;n--) {
    const entity=prefixes.get(base.slice(0,n));
    if (entity) return entity;
  }
}

function stationCall(token:string) {
  const clean = token.replace(/^<([^<>]+)>$/,'$1');
  return /[0-9][A-Z]/.test(clean) && stationProfileCall(clean) ? clean : undefined;
}

const gridPattern = /^(?!RR73$)[A-R]{2}\d{2}(?:[A-X]{2}(?:\d{2})?)?$/;

export function ftSender(text:string):{call:string;grid?:string}|undefined {
  const words=text.trim().toUpperCase().split(/\s+/);
  const [to,next] = words;
  if (!next) return;
  let from=1;
  if (to==='CQ' && /^(?:[A-Z]{1,4}|\d{3})$/.test(next)) from++;
  else if (!['CQ','QRZ','DE','<...>'].includes(to) && !stationCall(to)) return;
  const call=stationCall(words[from] ?? '');
  const suffix=words.slice(from+1).join(' ');
  if (!call || (suffix && !gridPattern.test(suffix) && !/^(?:R?[+-]\d{2}|RRR|RR73|73)$/.test(suffix))) return;
  return {call, grid:gridPattern.test(suffix) ? suffix : undefined};
}

export function ftStation(text:string, ownGrid?:string, knownGrid?:string) {
  const station=ftSender(text);
  if (!station) return;
  const {call}=station;
  const grid=station.grid ?? (knownGrid && gridPattern.test(knownGrid) ? knownGrid : undefined);
  const entity=entityFor(call);
  const isoCode=entity && iso[entity.country];
  const flag=isoCode && String.fromCodePoint(...Array.from(isoCode,c=>0x1f1e6+c.charCodeAt(0)-65));
  const origin=locatorCenter(ownGrid ?? ''), target=locatorCenter(grid ?? '');
  let distanceKm:number|undefined;
  let bearingDeg:number|undefined;
  if (origin && target) {
    const rad=Math.PI/180, a=origin.lat*rad, b=target.lat*rad, dl=(target.lon-origin.lon)*rad;
    const h=Math.sin((b-a)/2)**2 + Math.cos(a)*Math.cos(b)*Math.sin(dl/2)**2;
    distanceKm=Math.round(12742*Math.asin(Math.sqrt(Math.min(1,h))));
    if (distanceKm) bearingDeg=(Math.round(Math.atan2(Math.sin(dl)*Math.cos(b), Math.cos(a)*Math.sin(b)-Math.sin(a)*Math.cos(b)*Math.cos(dl))/rad)+360)%360;
  }
  const links=stationDirectories.map(link=>({name:link.name,url:link.url+encodeURIComponent(call)}));
  return {call,grid,country:entity?.country,flag,continent:entity?.continent,cqZone:entity?.cqZone,distanceKm,bearingDeg,links};
}
