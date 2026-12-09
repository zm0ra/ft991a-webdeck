import type { RadioSnapshot } from '../../radio/session-types';
import type { BrowserAudioSnapshot } from '../../audio/browser-audio';

type Statuses = {
  cat: RadioSnapshot['status'];
  ptt: RadioSnapshot['manualTx']['phase'];
  rxAudio: BrowserAudioSnapshot['status'];
};

type Event = { ms: number; source: keyof Statuses; status: Statuses[keyof Statuses]; fault: boolean };

export class DiagnosticTimeline {
  private start: number | null = null;
  private events: Event[] = [];
  private latest = new Map<keyof Statuses, string>();
  private truncated = false;

  mark(now = performance.now()) {
    this.start = now;
    this.events = [];
    this.truncated = false;
  }

  observe<K extends keyof Statuses>(source: K, status: Statuses[K], fault: boolean, now = performance.now()) {
    const signature = status + String(fault);
    if (this.latest.get(source) === signature) return;
    this.latest.set(source, signature);
    if (this.start === null) return;
    if (this.events.length === 128) {
      this.events.shift();
      this.truncated = true;
    }
    this.events.push({ ms: Math.round(Math.max(0, now - this.start)), source, status, fault });
  }

  report() {
    return { truncated: this.truncated, events: this.events.slice() };
  }
}
