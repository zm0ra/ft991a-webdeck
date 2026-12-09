#!/usr/bin/env python3
"""Create a deterministic offline source bundle for the Go and Zig WASM SDKs."""
from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import subprocess
from pathlib import Path
import stat
import tarfile

ROOT = Path(__file__).resolve().parents[1]


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def collect(source: Path, archive_prefix: str) -> list[tuple[str, Path]]:
    if not source.exists():
        raise SystemExit(f"Required SDK input does not exist: {source}")
    paths = [source] if source.is_file() else sorted(source.rglob("*"))
    result: list[tuple[str, Path]] = []
    for path in paths:
        if path.is_symlink():
            raise SystemExit(f"Symlink in source input must be resolved explicitly: {path}")
        if path.is_file():
            rel = path.name if source.is_file() else path.relative_to(source).as_posix()
            result.append((f"{archive_prefix}/{rel}", path))
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--goroot", type=Path)
    parser.add_argument("--go-license", type=Path)
    parser.add_argument("--zig-root", type=Path, required=True, help="Zig library directory")
    parser.add_argument("--zig-license", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    go_root = args.goroot or Path(subprocess.check_output(["go", "env", "GOROOT"], text=True).strip())
    go_license = args.go_license or go_root / "LICENSE"
    output = args.output.resolve()

    inputs: list[tuple[str, Path]] = []
    inputs += collect(go_root / "src", "sdk/go/src")
    inputs += collect(go_root / "pkg/include", "sdk/go/pkg/include")
    inputs += collect(go_root / "VERSION", "sdk/go")
    inputs += collect(go_root / "go.env", "sdk/go")
    inputs += collect(go_root / "lib/wasm/wasm_exec.js", "sdk/go/lib/wasm")
    inputs += collect(go_license, "sdk/go")
    inputs += collect(go_root / "PATENTS", "sdk/go")
    zoneinfo = go_root / "lib/time/zoneinfo.zip"
    if zoneinfo.exists():
        inputs += collect(zoneinfo, "sdk/go/lib/time")
    inputs += collect(args.zig_root, "sdk/zig/lib/zig")
    inputs += collect(args.zig_license, "sdk/zig")
    inputs += collect(ROOT / "core", "core")
    for rel in (
        "scripts/build-modem.mjs", "scripts/build-ftx.py", "scripts/verify-sdk-bundle.py",
        "vendor/ftx", "static/wasm/manifest.json", "static/wasm/modem.wasm",
        "static/wasm/wasm_exec.js", "static/wasm/GO-LICENSE.txt",
        "static/licenses/go-patents.txt", "static/ftx/codec.wasm",
        "static/ftx/codec.js", "NOTICE",
        "static/licenses/ftx-zig-LICENSE.txt",
        "static/licenses/wasi-LICENSE-APACHE-LLVM.txt",
        "static/licenses/wasi-LICENSE-APACHE.txt",
        "static/licenses/wasi-LICENSE-MIT.txt",
        "static/licenses/wasi-LICENSE.txt",
        "static/licenses/wasi-cloudlibc-LICENSE.txt",
        "static/licenses/wasi-musl-COPYRIGHT.txt",
        "static/licenses/ftx-sdk-file-notices.txt",
    ):
        path = ROOT / rel
        if path.is_dir():
            inputs += collect(path, rel)
        else:
            inputs += collect(path, str(Path(rel).parent))

    inputs.sort(key=lambda item: item[0])
    seen: set[str] = set()
    records = []
    for name, path in inputs:
        if name in seen:
            raise SystemExit(f"Duplicate archive path: {name}")
        seen.add(name)
        records.append({"path": name, "bytes": path.stat().st_size, "sha256": sha256(path)})

    metadata = {
        "schema_version": 1,
        "package_version": json.loads((ROOT / "package.json").read_text())["version"],
        "purpose": "Exact local Go and Zig SDK source inputs, rebuild recipe, notices, and corresponding WASM artifacts.",
        "toolchains": {
            "go": {"version": "1.26.2", "source": "GOROOT/src", "sdk_license": "sdk/go/LICENSE", "patents": "sdk/go/PATENTS"},
            "zig": {"version": "0.16.0", "source": "sdk/zig/lib/zig", "sdk_license": "sdk/zig/LICENSE", "target": "wasm32-wasi reactor"},
        },
        "artifacts": [
            {"path": "static/wasm/modem.wasm", "sha256": sha256(ROOT / "static/wasm/modem.wasm")},
            {"path": "static/ftx/codec.wasm", "sha256": sha256(ROOT / "static/ftx/codec.wasm")},
        ],
        "files": records,
        "rebuild": [
            "Install the matching Go 1.26.2 host toolchain and Zig 0.16.0 host toolchain; this bundle contains SDK source inputs, not executable compilers.",
            "The Go GOROOT source root includes VERSION and go.env. The verifier sets GOROOT to this root and temporarily links the installed host compiler tools under pkg/tool.",
            "Verify from the application source root with: python3 scripts/verify-sdk-bundle.py <path-to-this-archive>.",
            "From the application source root run: node scripts/build-modem.mjs",
            "From the application source root run: python3 scripts/build-ftx.py",
            "Compare generated SHA-256 values with artifacts in this manifest.",
        ],
        "limitations": [
            "This is a source and notice bundle for the two WebDeck WASM build paths, not a complete compiler-toolchain source distribution.",
            "The Go and Zig executable toolchains must be obtained separately from their corresponding upstream distributions.",
        ],
    }
    manifest = (json.dumps(metadata, indent=2, sort_keys=True) + "\n").encode()
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0, compresslevel=9) as gz:
            with tarfile.open(fileobj=gz, mode="w|", format=tarfile.PAX_FORMAT) as archive:
                for name, path in inputs:
                    info = archive.gettarinfo(str(path), arcname=f"ft991a-webdeck-sdk-source/{name}")
                    info.uid = info.gid = 0
                    info.uname = info.gname = ""
                    info.mtime = 0
                    info.mode = stat.S_IMODE(path.stat().st_mode) & 0o755
                    with path.open("rb") as stream:
                        archive.addfile(info, stream)
                info = tarfile.TarInfo("ft991a-webdeck-sdk-source/SOURCE-MANIFEST.json")
                info.size = len(manifest)
                info.uid = info.gid = 0
                info.uname = info.gname = ""
                info.mtime = 0
                info.mode = 0o644
                archive.addfile(info, io.BytesIO(manifest))

    sidecar = output.with_name("source-manifest.json")
    sidecar.write_bytes(manifest)
    archive_sha = sha256(output)
    output.with_suffix(output.suffix + ".sha256").write_text(f"{archive_sha}  {output.name}\n")

    print(json.dumps({"archive": str(output), "bytes": output.stat().st_size, "sha256": archive_sha, "manifest": str(sidecar), "file_count": len(records), "artifacts": metadata["artifacts"]}, indent=2))


if __name__ == "__main__":
    main()
