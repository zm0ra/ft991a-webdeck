import { getExDescriptor } from '../cat/ex-profile';
import { readDevicePreference } from '../platform/device-preferences';

export interface PreviewBand { frequency:number; gain:number; width:number }
export function previewBand(base:number, raw:(n:number)=>string): PreviewBand {
  const hz = getExDescriptor(base)?.choices?.find(c => c.value === raw(base))?.label;
  return { frequency:parseInt(hz ?? '',10) || 0, gain:Number(raw(base+1)), width:Number(raw(base+2)) };
}

export function previewFilters(context:BaseAudioContext, bands:PreviewBand[]) {
  return bands.filter(b => b.frequency > 0 && b.gain !== 0).map(band => {
    const filter = context.createBiquadFilter();
    filter.type = 'peaking';
    filter.frequency.value = band.frequency;
    filter.gain.value = band.gain;
    filter.Q.value = band.width;
    return filter;
  });
}

export function operatorOutputs(devices:MediaDeviceInfo[]) {
  const radioInput = devices.find(d => d.deviceId === readDevicePreference('rx.input') && d.kind === 'audioinput');
  const radioId = readDevicePreference('tx.output');
  return devices.filter(d => d.kind === 'audiooutput' && !!d.label && !['','default','communications',radioId].includes(d.deviceId)
    && !/USB\s*Audio\s*(CODEC|Device)|Yaesu|FT[- ]?991/i.test(d.label)
    && !(radioInput && (d.deviceId === radioInput.deviceId || radioInput.groupId && radioInput.groupId === d.groupId)));
}
