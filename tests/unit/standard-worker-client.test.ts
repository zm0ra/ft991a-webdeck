import {expect, it, vi} from 'vitest';
import {FskCancelledError,StandardWorkerClient, type FskWorkerPeer} from '../../src/lib/features/rtty/standard-worker-client';

class FakeWorker implements FskWorkerPeer {
  messages: any[] = [];
  listeners = new Map<string, ((event: any) => void)[]>();
  postMessage(message: unknown) { this.messages.push(message); }
  addEventListener(name: 'message' | 'error', callback: (event: any) => void) {
    this.listeners.set(name, [...this.listeners.get(name) ?? [], callback]);
  }
  terminate() {}
  emit(data: unknown) { for (const listener of this.listeners.get('message') ?? []) listener({data}); }
  result(command: any, value?: unknown) { this.emit({kind: 'result', id: command.id, ok: true, value}); }
  fail(command:any,error:string){this.emit({kind:'result',id:command.id,ok:false,error});}
  crash(message:string){for(const listener of this.listeners.get('error')??[])listener({message});}
  command(action: string) { return this.messages.filter(message => message.kind === 'command' && message.action === action).at(-1); }
  callback(sendId: number, id: number, action: string) { this.emit({kind: 'callback', sendId, id, action}); }
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function connected() {
  const worker = new FakeWorker();
  const client = new StandardWorkerClient(() => worker);
  const connecting = client.connect(7, 'DTR', 'separate');
  worker.result(worker.command('connect'));
  await connecting;
  return {worker, client};
}

it('creates the worker only for an explicit operation and exposes its listed IDs', async () => {
  const worker = new FakeWorker(); let created = 0;
  const client = new StandardWorkerClient(() => { created++; return worker; });
  expect(created).toBe(0);
  const listing = client.list();
  worker.result(worker.command('list'), [{id: 7, label: 'USB 1', usbVendorId: 0x10c4, usbProductId: 0xea70}]);
  expect(await listing).toMatchObject([{id: 7}]);
  expect(created).toBe(1);
});

it('starts CAT release without waiting for the worker STOP acknowledgement', async () => {
  const {worker, client} = await connected();
  let released = 0;
  const sending = client.send([{mark: true, halfBits: 16}], 'DTR', 'separate', false, async () => {}, async () => {}, async () => { released++; });
  const command = worker.command('send');
  worker.callback(command.id, 100, 'key');
  await tick();
  await client.stop();
  expect(released).toBe(1);
  const stop = worker.command('stop');
  expect(stop).toBeDefined();
  // The fake worker has not answered STOP, yet CAT release has completed.
  worker.result(stop);
  worker.result(command);
  await sending;
});

it('rejects a late key callback after STOP and never invokes the CAT key', async () => {
  const {worker, client} = await connected();
  let keyed = 0;
  const sending = client.send([{mark: true, halfBits: 16}], 'DTR', 'separate', false, async () => {}, async () => { keyed++; }, async () => {});
  const command = worker.command('send');
  await client.stop();
  worker.callback(command.id, 100, 'key');
  await tick();
  expect(keyed).toBe(0);
  expect(worker.messages.find(message => message.kind === 'callback-result' && message.id === 100)).toMatchObject({ok: false});
  worker.result(worker.command('stop'));
  worker.result(command);
  await sending;
});

it('invalidates a pending list result when close is requested', async () => {
  const worker = new FakeWorker(); const client = new StandardWorkerClient(() => worker);
  const listing = client.list(); const outcome = expect(listing).rejects.toThrow('Anulowano');
  const closing = client.close();
  await tick();
  worker.result(worker.command('close'));
  worker.result(worker.command('list'), []);
  await closing; await outcome;
  expect(client.ready).toBe(false);
});

it('never restores readiness after close during pending connect', async () => {
  const worker = new FakeWorker(); const client = new StandardWorkerClient(() => worker);
  const connecting = client.connect(7, 'DTR', 'separate');
  const outcome = expect(connecting).rejects.toThrow('Anulowano');
  const closing = client.close();
  await tick();
  worker.result(worker.command('close'));
  worker.result(worker.command('connect'));
  await closing; await outcome;
  expect(client.ready).toBe(false);
});

it('invalidates and closes a worker connect which exceeds its deadline', async () => {
  vi.useFakeTimers();
  try {
    const worker = new FakeWorker(); const client = new StandardWorkerClient(() => worker);
    const connecting = client.connect(7, 'DTR', 'separate');
    const outcome = expect(connecting).rejects.toThrow('Upłynął czas');
    const original = worker.command('connect');
    await vi.advanceTimersByTimeAsync(20001);
    await outcome;
    expect(worker.command('close')).toBeDefined();
    worker.result(original);
    expect(client.ready).toBe(false);
  } finally { vi.useRealTimers(); }
});


it('reports typed operator cancellation only after CAT release succeeds',async()=>{
 const {worker,client}=await connected();
 let confirm!:()=>void,settled=false;
 const sending=client.send([{mark:true,halfBits:16}],'DTR','separate',false,async()=>{},async()=>{},()=>new Promise<void>(resolve=>{confirm=resolve;}));
 const outcome=sending.then(()=>null,error=>error);void outcome.then(()=>{settled=true;});
 const send=worker.command('send');worker.callback(send.id,100,'key');await tick();
 const stopping=client.stopByOperator();
 worker.fail(send,'Error: Error: FSK zatrzymane.');await tick();
 expect(settled).toBe(false);
 confirm();await stopping;worker.result(worker.command('stop'));
 expect(await outcome).toBeInstanceOf(FskCancelledError);
});

it('does not turn lifecycle cancellation into an operator STOP result',async()=>{
 const {worker,client}=await connected();
 const outcome=client.send([{mark:true,halfBits:16}],'DTR','separate',false,async()=>{},async()=>{},async()=>{}).catch(error=>error);
 const send=worker.command('send');worker.callback(send.id,100,'key');await tick();
 await client.stop();worker.result(worker.command('stop'));worker.fail(send,'Error: FSK zatrzymane.');
 const error=await outcome;expect(error).not.toBeInstanceOf(FskCancelledError);expect(String(error)).toContain('FSK zatrzymane.');
});

it.each(['Error: Przekroczono czas SHIFT: zegar +12.0 ms.','AbortError: Hardware abort'])('preserves %s when operator STOP races the failure',async failure=>{
 const {worker,client}=await connected();
 const outcome=client.send([{mark:true,halfBits:16}],'DTR','separate',false,async()=>{},async()=>{},async()=>{}).catch(error=>error);
 const send=worker.command('send');worker.callback(send.id,100,'key');await tick();
 await client.stopByOperator();worker.result(worker.command('stop'));worker.fail(send,failure);
 const error=await outcome;expect(error).not.toBeInstanceOf(FskCancelledError);expect(String(error)).toContain(failure);
});

it('preserves an unconfirmed CAT release instead of reporting successful STOP',async()=>{
 const {worker,client}=await connected();
 const outcome=client.send([{mark:true,halfBits:16}],'DTR','separate',false,async()=>{},async()=>{},async()=>{throw Error('CAT RX not confirmed');}).catch(error=>error);
 const send=worker.command('send');worker.callback(send.id,100,'key');await tick();
 const stopping=client.stopByOperator().catch(error=>error);
 worker.fail(send,'Error: FSK zatrzymane.');worker.result(worker.command('stop'));
 expect(String(await stopping)).toContain('CAT RX not confirmed');
 const error=await outcome;expect(error).not.toBeInstanceOf(FskCancelledError);expect(String(error)).toContain('CAT RX not confirmed');
});

it('does not classify a worker crash as cancellation even if its message resembles STOP',async()=>{
 const {worker,client}=await connected();
 const outcome=client.send([{mark:true,halfBits:16}],'DTR','separate',false,async()=>{},async()=>{},async()=>{}).catch(error=>error);
 const send=worker.command('send');worker.callback(send.id,100,'key');await tick();
 await client.stopByOperator();worker.crash('FSK zatrzymane.');
 const error=await outcome;expect(error).not.toBeInstanceOf(FskCancelledError);expect(String(error)).toContain('FSK zatrzymane.');
});
