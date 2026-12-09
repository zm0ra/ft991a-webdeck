import type { AudioDeviceChoice } from './browser-audio';

export function isRadioCodec(device: AudioDeviceChoice): boolean {
  return Boolean(device.deviceId) && !['default', 'communications'].includes(device.deviceId) &&
    /\b(?:USB Audio CODEC|PCM2903B)\b/i.test(device.label);
}

export function isNamedAudioOutput(device: AudioDeviceChoice): boolean {
  return device.kind === 'audiooutput' && Boolean(device.label) &&
    !['', 'default', 'communications'].includes(device.deviceId);
}

export function suggestedAudioRoutes(devices: AudioDeviceChoice[], preferredRadioInput = '') {
  const radioInputs = devices.filter(device => device.kind === 'audioinput' && isRadioCodec(device));
  const input = radioInputs.find(device => device.deviceId === preferredRadioInput)
    ?? (radioInputs.length === 1 ? radioInputs[0] : undefined);
  const outputs = devices.filter(isNamedAudioOutput);
  const paired = input?.groupId ? outputs.filter(device => device.groupId === input.groupId) : [];
  const codecs = outputs.filter(isRadioCodec);
  const radioOutput = paired.length === 1 ? paired[0] :
    input && radioInputs.length === 1 && codecs.length === 1 ? codecs[0] : undefined;
  const monitors = outputs.filter(device => !isRadioCodec(device) && device !== radioOutput);
  return {
    radioInput: input?.deviceId ?? '',
    radioOutput: radioOutput?.deviceId ?? '',
    monitor: monitors.length === 1 ? monitors[0].deviceId : ''
  };
}

export function selectRadioOutput(devices: AudioDeviceChoice[], preferredId: string, radioInputId: string): string {
  const outputs = devices.filter(isNamedAudioOutput);
  if (preferredId) return outputs.find(device => device.deviceId === preferredId)?.deviceId ?? '';

  const input = devices.find(device => device.kind === 'audioinput' && device.deviceId === radioInputId);
  if (!input?.groupId) return '';
  const paired = outputs.filter(device => device.groupId === input.groupId);
  return paired.length === 1 ? paired[0].deviceId : '';
}
