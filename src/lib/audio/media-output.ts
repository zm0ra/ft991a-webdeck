type SinkElement = HTMLAudioElement & {
  sinkId?: string;
  setSinkId?: (id: string) => Promise<void>;
};

export function outputPicker() {
  if (typeof navigator === 'undefined') return undefined;
  const media = navigator.mediaDevices as (MediaDevices & {
    selectAudioOutput?: () => Promise<MediaDeviceInfo>;
  }) | undefined;
  return media?.selectAudioOutput?.bind(media);
}

/** Routes a Web Audio stream to an explicitly authorized sink without an edge to context.destination. */
export class MediaOutput {
  private readonly element: SinkElement;
  readonly destination: MediaStreamAudioDestinationNode;
  private closed = false;

  constructor(context: AudioContext, private readonly deviceId: string) {
    if (typeof document === 'undefined') throw new Error('Wybór konkretnego wyjścia audio jest niedostępny.');
    this.element = document.createElement('audio');
    if (!deviceId || ['default', 'communications'].includes(deviceId) || typeof this.element.setSinkId !== 'function') {
      throw new Error('Przeglądarka nie może otworzyć wskazanego wyjścia audio.');
    }
    this.element.muted = true;
    this.destination = context.createMediaStreamDestination();
  }

  get ready(): boolean {
    return !this.closed && this.element.sinkId === this.deviceId && !this.element.paused && !this.element.error;
  }

  async start(): Promise<void> {
    await this.element.setSinkId!(this.deviceId);
    if (this.closed || this.element.sinkId !== this.deviceId) throw new Error('Wybrane wyjście audio nie zostało potwierdzone.');
    this.element.srcObject = this.destination.stream;
    await this.element.play();
    if (!this.ready) throw new Error('Wybrane wyjście audio nie rozpoczęło odtwarzania.');
  }

  setMuted(muted: boolean): void {
    if (!muted && !this.ready) throw new Error('Utracono wybrane wyjście audio.');
    this.element.muted = muted;
  }

  watch(onFault: () => void): () => void {
    const events = ['pause', 'error', 'ended', 'waiting'] as const;
    for (const event of events) this.element.addEventListener(event, onFault);
    return () => { for (const event of events) this.element.removeEventListener(event, onFault); };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.element.muted = true;
    this.element.pause();
    this.element.srcObject = null;
    this.destination.stream.getTracks().forEach(track => track.stop());
  }
}
