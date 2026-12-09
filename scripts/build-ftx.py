"""Build the FT8/FT4 browser reactor with Zig 0.16 and its bundled WASI libc."""
from pathlib import Path
import os
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
src = root / 'vendor/ftx'
output = root / 'static/ftx/codec.wasm'
sources = [src / 'bridge.c', src / 'common/monitor.c', *sorted((src / 'ft8').glob('*.c')), *sorted((src / 'fft').glob('*.c'))]
exports = ('ftx_pcm', 'ftx_text', 'ftx_hz', 'ftx_time', 'ftx_score', 'ftx_snr', 'ftx_read', 'ftx_tx_text', 'ftx_encode_pcm')
env = os.environ.copy()
env.setdefault('ZIG_GLOBAL_CACHE_DIR', str(root / 'node_modules/.cache/zig-ftx'))
with tempfile.TemporaryDirectory(dir=output.parent) as temp:
    artifact = Path(temp) / 'codec.wasm'
    subprocess.run([os.environ.get('ZIG_BIN', 'zig'), 'cc', '-target', 'wasm32-wasi',
                    '-mexec-model=reactor', '-O2', '-DNDEBUG', '-DLOG_PRINTF(...)=((void)0)',
                    '-Wl,-z,stack-size=2097152', '-Wl,--strip-all', '-I', str(src),
                    *['-Wl,--export=' + name for name in exports], *sources, '-o', artifact], check=True, env=env)
    artifact.replace(output)
