/**
 * Existing-slot memory edits only. Based on WebControl shack/cat/memory.go and
 * shack/radio/serial.go WriteMemory (GPLv3), plus CAT1711D printed page 12.
 * A transport must guard RX/VOX, compare a fresh MT, confirm readback and restore
 * the operator's VFO after MT when required. This module performs no I/O.
 */
import { decodeMemoryReply, type MemoryChannel } from './memory-codec';
import { encodeControl } from './control-codec';

export interface MemoryPatch { frequencyHz?: number; name?: string; mode?: string }
export interface MemoryFileDraft { number: number; patch: Required<MemoryPatch>; source: 'file' }
export const MEMORY_MODES: readonly string[] = Object.freeze(['LSB','USB','CW-U','FM','AM','RTTY-L','CW-L','DATA-L','RTTY-U','DATA-FM','FM-N','DATA-U','AM-N','C4FM']);
const PATCH_KEYS = new Set(['frequencyHz','name','mode']);
const STATUSES = new Set(['read','empty','rejected','unknown']);

function validatePatch(patch: MemoryPatch): void {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch) || Object.keys(patch).some(key => !PATCH_KEYS.has(key))) throw new Error('Unsupported memory patch fields');
  if (Object.hasOwn(patch,'frequencyHz')) encodeControl('frequencyA',patch.frequencyHz);
  if (Object.hasOwn(patch,'mode')) encodeControl('mode',patch.mode);
  if (Object.hasOwn(patch,'name') && (typeof patch.name !== 'string' || patch.name.length > 12 || /[^\x20-\x3A\x3C-\x7E]/.test(patch.name))) throw new Error('Memory name requires at most 12 printable ASCII characters without a semicolon');
}
function confirmed(channel: MemoryChannel): MemoryChannel {
  if (channel?.status !== 'read' || typeof channel.raw !== 'string' || channel.number < 1 || channel.number > 99) throw new Error('Editing requires an existing user memory from 001 to 099');
  const observed = decodeMemoryReply(channel.raw,channel.number);
  if (observed.status !== 'read') throw new Error('Empty or unresolved memories cannot be edited');
  return observed;
}
/** P1 echoes current MC; P7 is receive context, but the MT setter requires 0. */
export function normalizeMemoryReply(number: number,frame: string): string {
  decodeMemoryReply(frame,number);
  return `MT${String(number).padStart(3,'0')}${frame.slice(5,22)}0${frame.slice(23)}`;
}
export function memoryRepliesEquivalent(number: number,a: string,b: string): boolean {
  try { return normalizeMemoryReply(number,a) === normalizeMemoryReply(number,b); } catch { return false; }
}
/** Return only operator-requested fields which differ from the observed block. */
export function diffMemoryPatch(channel: MemoryChannel,desired: MemoryPatch): MemoryPatch {
  const observed=confirmed(channel);
  validatePatch(desired);
  const patch:MemoryPatch={};
  if (Object.hasOwn(desired,'frequencyHz') && desired.frequencyHz !== observed.frequencyHz) patch.frequencyHz=desired.frequencyHz;
  if (Object.hasOwn(desired,'mode') && desired.mode !== observed.mode) patch.mode=desired.mode;
  // MT names are right-padded; trailing spaces have no distinct stored meaning.
  if (Object.hasOwn(desired,'name') && desired.name!.replace(/ +$/,'') !== observed.name) patch.name=desired.name;
  return patch;
}
export function encodeMemoryPatch(channel: MemoryChannel,patch: MemoryPatch): string {
  const observed=confirmed(channel);
  const changed=diffMemoryPatch(channel,patch);
  if (!Object.keys(changed).length) throw new Error('No memory fields changed');
  // Validate the whole resulting RX/mode, including preserved data sent by MT.
  const frequency=encodeControl('frequencyA',changed.frequencyHz ?? observed.frequencyHz).slice(2,-1);
  const mode=encodeControl('mode',changed.mode ?? observed.mode).slice(3,-1);
  const raw=normalizeMemoryReply(channel.number,channel.raw!);
  const name=changed.name===undefined ? raw.slice(28,40) : changed.name.padEnd(12,' ');
  const frame=`MT${String(channel.number).padStart(3,'0')}${frequency}${raw.slice(14,21)}${mode}0${raw.slice(23,28)}${name};`;
  decodeMemoryReply(frame,channel.number);
  return frame;
}
/** Decimal MHz is parsed with integer arithmetic, never rounded into another Hz. */
export function parseMemoryMHz(text: string): number {
  if (typeof text!=='string' || !/^(?:0|[1-9][0-9]{0,2})(?:\.[0-9]{1,6})?$/.test(text)) throw new Error('RX requires MHz with at most six decimal places');
  const [whole,fraction='']=text.split('.');
  const hz=Number(whole)*1_000_000+Number(fraction.padEnd(6,'0'));
  encodeControl('frequencyA',hz);
  return hz;
}
export function serializeMemoryJson(channels: readonly MemoryChannel[],exportedAt=new Date().toISOString()): string {
  return JSON.stringify({schema:'ft991a-webdeck-memory',version:1,exportedAt,channels:channels.map(channel=>({
    number:channel.number,status:channel.status,frequencyHz:channel.frequencyHz,mode:channel.mode,name:channel.name,
    toneMode:channel.toneMode,ctcssHz:channel.ctcssHz,dcsCode:channel.dcsCode,
    shift:channel.shift,repeaterOffsetHz:channel.repeaterOffsetHz,clarifierOffsetHz:channel.clarifierOffsetHz,
    rxClarifier:channel.rxClarifier,txClarifier:channel.txClarifier,raw:channel.raw,error:channel.error
  }))},null,2)+'\n';
}
/** Files supply proposed editable fields, never raw radio observations or baselines. */
export function parseMemoryBackup(text: string): { drafts: MemoryFileDraft[]; skipped: number } {
  if (typeof text!=='string' || text.length>262144) throw new Error('Memory backup is too large');
  let value:unknown;
  try {value=JSON.parse(text);} catch {throw new Error('Invalid JSON memory backup');}
  if (typeof value!=='object' || value===null || Array.isArray(value)) throw new Error('Invalid memory backup envelope');
  const data=value as Record<string,unknown>;
  if (data.schema!=='ft991a-webdeck-memory' || data.version!==1 || !Array.isArray(data.channels) || data.channels.length>99) throw new Error('Unsupported memory backup format');
  const seen=new Set<number>();
  const drafts:MemoryFileDraft[]=[];
  let skipped=0;
  for (const item of data.channels) {
    if (typeof item!=='object' || item===null || Array.isArray(item)) throw new Error('Invalid memory backup row');
    const row=item as Record<string,unknown>;
    if (!Number.isInteger(row.number) || Number(row.number)<1 || Number(row.number)>99 || seen.has(Number(row.number)) || !STATUSES.has(String(row.status))) throw new Error('Invalid or duplicate memory backup channel');
    const number=Number(row.number);seen.add(number);
    if (row.status!=='read') {skipped++;continue;}
    const patch={frequencyHz:row.frequencyHz,name:row.name,mode:row.mode} as Required<MemoryPatch>;
    validatePatch(patch);
    drafts.push({number,patch,source:'file'});
  }
  return {drafts,skipped};
}
function csvCell(value: unknown): string {
  if (value===undefined || value===null) return '';
  let text=String(value);
  // A channel tag remains spreadsheet text, including tags beginning with '='.
  if (typeof value==='string' && /^(?:[=+@]|-.+)/.test(text)) text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
export function serializeMemoryCsv(channels: readonly MemoryChannel[]): string {
  const header=['channel','status','name','rx_hz','mode','tone_mode','shift','clarifier_hz','clarifier_rx','clarifier_tx','ctcss_hz','dcs_code','offset_hz','scan_skip','error'];
  return header.join(',')+'\r\n'+channels.map(ch=>[
    ch.number,ch.status,ch.name,ch.frequencyHz,ch.mode,ch.toneMode,ch.shift,ch.clarifierOffsetHz,ch.rxClarifier,ch.txClarifier,
    ch.ctcssHz,ch.dcsCode,ch.repeaterOffsetHz,undefined,ch.error
  ].map(csvCell).join(',')).join('\r\n')+'\r\n';
}
