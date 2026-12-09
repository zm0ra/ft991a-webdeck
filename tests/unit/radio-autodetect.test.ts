import { describe, it, expect, vi, afterEach } from 'vitest';
import type { BrowserPort } from '../../src/lib/radio/session';
import { RadioSession } from '../../src/lib/radio/session';
import { CONTROL_READ_COMMANDS } from '../../src/lib/cat/control-codec';
import { READ_COMMANDS } from '../../src/lib/cat/state-codec';
import { CatDetectionError } from '../../src/lib/serial/detect-cat';

const { detect } = vi.hoisted(() => ({ detect: vi.fn() }));
vi.mock('../../src/lib/serial/detect-cat', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/serial/detect-cat')>(), detectCatProfile: detect
}));
const sessions: RadioSession[] = [];
afterEach(async () => { for (const session of sessions.splice(0)) await session.disconnect(); vi.clearAllMocks(); });
function fixture() {
  const enc = new TextEncoder(); const dec = new TextDecoder(); const opens: unknown[] = [];
  const replies: Record<string, string> = {
    'ID;': 'ID0670;', 'TX;': 'TX0;', 'VX;': 'VX0;', 'FA;': 'FA014250000;', 'FB;': 'FB145500000;',
    'MD0;': 'MD02;', 'FT;': 'FT0;', 'SM0;': 'SM0000;', 'PC;': 'PC010;', 'AG0;': 'AG0030;',
    'RG0;': 'RG0128;', 'SQ0;': 'SQ0000;', 'MG;': 'MG050;', 'GT0;': 'GT01;'
  };
  let scanState = 'SC1;';
  let source!: ReadableStreamDefaultController<Uint8Array>;
  const port: BrowserPort = {
    getInfo: () => ({ usbVendorId: 0x10c4, usbProductId: 0xea70 }), readable: null, writable: null,
    open: vi.fn(async options => {
      opens.push(options);
      port.readable = new ReadableStream({ start(controller) { source = controller; } });
      port.writable = new WritableStream({ write(bytes) {
        const command = dec.decode(bytes);
        if (command === 'SC0;') { scanState = 'SC0;'; return; }
        if (command === 'SC;') { source.enqueue(enc.encode(scanState)); return; }
        const documentedRead = command === 'IF;' || [...READ_COMMANDS, ...CONTROL_READ_COMMANDS].some(read => read === command);
        const reply = replies[command] ?? (documentedRead ? '?;' : undefined);
        if (!reply) throw new Error('Unexpected synthetic command');
        source.enqueue(enc.encode(reply));
      } });
    }),
    close: vi.fn(async () => { port.readable = null; port.writable = null; })
  };
  const serial = { requestPort: vi.fn(async () => port) };
  const session = new RadioSession({ serial, commandGapMs: 0, hasUserGesture: () => true, onState() {}, pollIntervalMs: 0 });
  sessions.push(session);
  return { session, serial, port, opens };
}
describe('radio autodetection integration', () => {
  it('selects once and opens normal CAT with the confirmed profile instead of the form guess', async () => {
    detect.mockResolvedValue({ baudRate: 38400, flowControl: 'none' });
    const { session, serial, port, opens } = fixture();
    await session.connect({ baudRate: 4800, flowControl: 'hardware', autodetect: true });
    expect(detect).toHaveBeenCalledOnce();
    expect(detect.mock.calls[0]?.[0]).toBe(port);
    expect(serial.requestPort).toHaveBeenCalledOnce();
    expect(opens).toEqual([{ baudRate: 38400, dataBits: 8, stopBits: 2, parity: 'none', flowControl: 'none' }]);
    expect(session.state.connectionProfile).toEqual({ baudRate: 38400, flowControl: 'none', source: 'detected' });
    expect(session.state.status).toBe('ready');
    expect(session.state.pmsScan?.value).toBe('unknown');
    await expect(session.setControl('afGain', 31)).rejects.toThrow();
    await session.stopPmsScan();
    expect(session.state.pmsScan?.value).toBe('off');
    expect(session.state.status).toBe('ready');
  });
  it('disconnect aborts detection and waits for captured ownership before allowing normal open', async () => {
    let finish!: (value: { baudRate: number; flowControl: 'none' }) => void;
    let signal: AbortSignal | undefined;
    detect.mockImplementationOnce((_port, options) => {
      signal = options.signal;
      return new Promise(resolve => { finish = resolve; });
    });
    const { session, port } = fixture();
    const connecting = session.connect({ baudRate: 38400, flowControl: 'none', autodetect: true }).catch(error => error);
    await vi.waitFor(() => expect(detect).toHaveBeenCalledOnce());
    const closing = session.disconnect();
    await vi.waitFor(() => expect(signal?.aborted).toBe(true));
    expect(port.open).not.toHaveBeenCalled();
    finish({ baudRate: 38400, flowControl: 'none' });
    await closing;
    expect(await connecting).toBeInstanceOf(Error);
    expect(port.open).not.toHaveBeenCalled();
    expect(session.state.status).toBe('disconnected');
  });
  it('unconfirmed detector cleanup blocks a new connection instead of releasing ownership', async () => {
    detect.mockRejectedValueOnce(new CatDetectionError('close-unconfirmed'));
    const { session, port } = fixture();
    await expect(session.connect({ baudRate: 38400, flowControl: 'none', autodetect: true })).rejects.toThrow('zamknięcia');
    expect(port.open).not.toHaveBeenCalled();
    await expect(session.connect({ baudRate: 38400, flowControl: 'none' })).rejects.toThrow('zamknięcia');
  });

});
