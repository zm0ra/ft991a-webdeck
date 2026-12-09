#!/usr/bin/env python3
"""Package the build's corresponding application source without local project records."""
from pathlib import Path
from datetime import datetime, timezone
import gzip
import hashlib
import io
import json
import os
import re
import tarfile

ROOT = Path(__file__).resolve().parents[1]
ROOT_FILES = (
    '.dockerignore', '.gitattributes', '.gitignore', 'Dockerfile', 'compose.yaml',
    'LICENSE', 'NOTICE', 'README.md', 'package.json', 'pnpm-lock.yaml',
    'tsconfig.json', 'vite.config.ts', 'playwright.config.ts',
)
SOURCE_DIRECTORIES = ('core', 'deploy', 'docs/legal', 'scripts', 'src', 'static', 'tests', 'vendor')
SKIP = {'node_modules', '.git', '.svelte-kit', 'build', 'dist', 'cache', '__pycache__'}
GENERATED_STATIC = {'version.json', 'third-party-notices.txt'}
STATIC_AUDIO = {
    'static/audio/eq-reference.wav': '247c48ef1b76c2d0825c2b320a3232a29a651d2d62d3f7269bffaacc24973102',
}


def application_files(root):
    selected = [root / name for name in ROOT_FILES if (root / name).is_file()]
    for directory in SOURCE_DIRECTORIES:
        for path in (root / directory).rglob('*'):
            if not path.is_file() or path.is_symlink():
                continue
            relative = path.relative_to(root)
            if any(part in SKIP or part.startswith('.') for part in relative.parts):
                continue
            if directory == 'static':
                if relative.parts[1] in {'source', 'wasm'} or path.name in GENERATED_STATIC:
                    continue
                if path.suffix.lower() == '.wav':
                    expected_hash = STATIC_AUDIO.get(relative.as_posix())
                    if expected_hash != hashlib.sha256(path.read_bytes()).hexdigest():
                        raise ValueError(f'Unreviewed audio: {relative.as_posix()}')
            if path.suffix in {'.wasm', '.pyc', '.log', '.orig', '.rej'}:
                continue
            selected.append(path)
    return sorted(selected)


def notices(root):
    entries = []
    package_files = list((root / 'node_modules/.pnpm').glob('*/node_modules/*/package.json'))
    package_files += list((root / 'node_modules/.pnpm').glob('*/node_modules/@*/*/package.json'))
    seen = set()
    for package in package_files:
        data = json.loads(package.read_text())
        identity = (data.get('name'), data.get('version'))
        if identity in seen:
            continue
        seen.add(identity)
        texts = []
        for path in package.parent.iterdir():
            if path.is_file() and path.name.lower().split('.')[0] in {'license', 'licence', 'copying', 'notice'}:
                texts.append(path.read_text(errors='replace'))
        entries.append(f"{identity[0]} {identity[1]}\nDeclared license: {data.get('license', 'not stated')}\n" + '\n'.join(texts))
    for name in ['Inter-OFL.txt', 'JetBrainsMono-OFL.txt']:
        font_license = root / 'static/fonts' / name
        if font_license.is_file():
            entries.append(name + '\n' + font_license.read_text())
    for license_file in sorted((root / 'static/licenses').glob('*.txt')):
        entries.append(license_file.name + '\n' + license_file.read_text())
    return 'FT-991A WebDeck application and build dependencies\n\n' + '\n\n'.join(sorted(entries)) + '\n'


def main():
    epoch = os.environ.get('SOURCE_DATE_EPOCH')
    if epoch is not None and not re.fullmatch(r'[0-9]+', epoch):
        raise SystemExit('SOURCE_DATE_EPOCH must be a non-negative Unix timestamp in seconds')
    prepared_at = datetime.fromtimestamp(int(epoch), timezone.utc) if epoch is not None else datetime.now(timezone.utc)
    source_files = application_files(ROOT)
    source_manifest = {}
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w') as archive:
        for path in source_files:
            content = path.read_bytes()
            relative = path.relative_to(ROOT).as_posix()
            if re.search(rb'/' + rb'Users/[A-Za-z0-9_.-]+/', content) or (b'/data/' + b'ssd/docker/projects/') in content:
                raise SystemExit('Private working path in source delivery: ' + relative)
            source_manifest[relative] = hashlib.sha256(content).hexdigest()
            info = tarfile.TarInfo('ft991a-webdeck-src/' + relative)
            info.size = len(content)
            info.mode = 0o644
            archive.addfile(info, io.BytesIO(content))
        instructions = (
            b'FT-991A WebDeck corresponding source\n\n'
            b'See README.md for Docker Compose and local build instructions.\n'
            b'Set SOURCE_DATE_EPOCH to the release manifest timestamp in Unix seconds for '
            b'reproducible archive metadata.\n'
        )
        info = tarfile.TarInfo('ft991a-webdeck-src/SOURCE-README.txt')
        info.size = len(instructions)
        info.mode = 0o644
        archive.addfile(info, io.BytesIO(instructions))
    content = gzip.compress(buffer.getvalue(), mtime=0)
    static = ROOT / 'static'
    target = static / 'source/ft991a-webdeck-source.tar.gz'
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    target.with_suffix('.gz.sha256').write_text(hashlib.sha256(content).hexdigest() + '  ' + target.name + '\n')
    (static / 'third-party-notices.txt').write_text(notices(ROOT))
    version = json.loads((ROOT / 'package.json').read_text())['version']
    manifest = {
        'version': version,
        'channel': 'development',
        'prepared_at': prepared_at.isoformat(),
        'hardware_acceptance': 'not_performed',
        'enabled_tx_paths': ['manual-cat-ptt', 'cw-message-keyer'],
        'manual_ptt': {
            'scope': 'operator-initiated CAT PTT with radio microphone, USB voice or USB audio file',
            'hardware_accepted': False,
            'browser_audio': True,
            'automatic_tx': False,
        },
        'cw_message_keyer': {
            'scope': 'operator-initiated playback of CW text via radio keyer memory 5',
            'hardware_accepted': False,
        },
        'source_url': '/source/ft991a-webdeck-source.tar.gz',
        'source_sha256': hashlib.sha256(content).hexdigest(),
        'source_files': source_manifest,
    }
    (static / 'version.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print(json.dumps({'source_files': len(source_files), 'source_bytes': len(content), 'version': version, 'hardware_acceptance': 'not_performed'}))


if __name__ == '__main__':
    main()
