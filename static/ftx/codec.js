// SPDX-License-Identifier: GPL-3.0-only
// One instance per worker.
export async function createFtxCodec(bytes) {
  if (!bytes) {
    const response = await fetch(new URL('./codec.wasm', import.meta.url));
    if (!response.ok) throw new Error('Nie udało się pobrać kodeka FT8/FT4.');
    bytes = await response.arrayBuffer();
  }
  const { instance } = await WebAssembly.instantiate(bytes, {
    wasi_snapshot_preview1: {
      fd_close: () => 8, fd_seek: () => 8, fd_write: () => 8,
      proc_exit: code => { throw new Error('Błąd kodeka WASM (' + code + ').'); }
    }
  });
  const wasm = instance.exports;
  wasm._initialize();
  const reader = new TextDecoder();
  const protocol = mode => {
    if (mode === 'FT4') return 1;
    if (mode === 'FT8') return 0;
    throw new RangeError('Nieznany protokół.');
  };
  return {
    encode(mode, text, toneHz) {
      const ft4 = protocol(mode);
      if (typeof text !== 'string' || !/^[A-Z0-9 +.<>/?-]{1,34}$/.test(text) ||
          !Number.isFinite(toneHz) || toneHz < 50 || toneHz > 4400)
        throw new RangeError('Nieprawidłowa wiadomość lub ton FT8/FT4.');
      const input = new TextEncoder().encode(text + '\0');
      new Uint8Array(wasm.memory.buffer, wasm.ftx_tx_text(), 35).set(input);
      const samples = wasm.ftx_encode_pcm(ft4, toneHz);
      if (!samples) throw new RangeError('Tej wiadomości nie można wiernie zakodować.');
      return new Float32Array(wasm.memory.buffer, wasm.ftx_pcm(), samples).slice();
    },
    decode(mode, pcm, replyPriority = false, replyHz = NaN) {
      const ft4 = protocol(mode);
      if (!(pcm instanceof Float32Array) || pcm.length !== (ft4 ? 90000 : 180000))
        throw new RangeError('Dekoder wymaga pełnej szczeliny mono 12 kHz.');
      new Float32Array(wasm.memory.buffer, wasm.ftx_pcm(), pcm.length).set(pcm);
      const count = wasm.ftx_read(ft4, pcm.length, replyPriority ? 1 : 0, replyHz);
      return Array.from({length: count}, (_, i) => {
        const data = new Uint8Array(wasm.memory.buffer, wasm.ftx_text(i), 35);
        return {text: reader.decode(data.subarray(0, data.indexOf(0))), hz: wasm.ftx_hz(i),
          timeSec: wasm.ftx_time(i), score: wasm.ftx_score(i), snrDb: wasm.ftx_snr(i)};
      });
    }
  };
}
