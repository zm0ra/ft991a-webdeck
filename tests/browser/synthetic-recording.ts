import type { Page } from '@playwright/test';

export async function installSilentRecordingDevices(page: Page) {
  await page.addInitScript(() => {
    const NativeContext = window.AudioContext;
    const silentContext = (options?: AudioContextOptions) =>
      new NativeContext({ ...options, sinkId: { type: 'none' } } as AudioContextOptions);
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: function (options: AudioContextOptions) {
      const context = silentContext(options);
      let sink = '';
      Object.defineProperties(context, {
        setSinkId: { value: async (id: string) => { if (id !== 'silent-output') throw new Error('Unexpected sink'); sink = id; } },
        sinkId: { get: () => sink }
      });
      return context;
    } });
    const devices = Object.assign(new EventTarget(), {
      enumerateDevices: async () => [
        { kind: 'audioinput', deviceId: 'synthetic-rx', groupId: 'rx', label: 'Synthetic RX' },
        { kind: 'audiooutput', deviceId: 'silent-output', groupId: 'output', label: 'Silent sink' }
      ],
      async getUserMedia(request: MediaStreamConstraints) {
        if (JSON.stringify((request.audio as MediaTrackConstraints).deviceId) !== '{"exact":"synthetic-rx"}') {
          throw new Error('Only synthetic audio is allowed');
        }
        const source = silentContext({ sampleRate: 48000 });
        const destination = source.createMediaStreamDestination();
        const oscillator = source.createOscillator();
        oscillator.frequency.value = 700;
        oscillator.connect(destination);
        oscillator.start();
        await source.resume();
        const track = destination.stream.getAudioTracks()[0];
        const stop = track.stop.bind(track);
        track.getSettings = () => ({deviceId: 'synthetic-rx'});
        track.stop = () => { stop(); void source.close(); };
        return destination.stream;
      }
    });
    Object.defineProperty(navigator, 'mediaDevices', { value: devices, configurable: true });
    Object.defineProperty(navigator, 'serial', { value: { requestPort() { throw new Error('Physical serial forbidden'); } }, configurable: true });
  });
}
