#!/usr/bin/env python3
"""Rebuild the bundled Go and Zig WASM outputs in a disposable directory."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

def run(args: list[str], env: dict[str, str], cwd: Path | None = None) -> str:
    result = subprocess.run(args, cwd=cwd, env=env, check=True, text=True, capture_output=True)
    if result.stdout:
        print(result.stdout.rstrip())
    if result.stderr:
        print(result.stderr.rstrip())
    return result.stdout.strip()


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--go", default="go", help="Host Go executable")
    parser.add_argument("--zig", default="zig", help="Host Zig executable")
    parser.add_argument("--node", default="node", help="Node executable")
    parser.add_argument("--python", default="python3", help="Python executable")
    args = parser.parse_args()
    archive = args.archive.resolve()
    if not archive.is_file():
        raise SystemExit(f"SDK source archive not found: {archive}")

    host_env = os.environ.copy()
    host_env.pop("GOROOT", None)
    host_env.pop("ZIG_LIB_DIR", None)
    host_go_root = Path(run([args.go, "env", "GOROOT"], host_env)).resolve()
    host_os = run([args.go, "env", "GOOS"], host_env)
    host_arch = run([args.go, "env", "GOARCH"], host_env)
    go_version = run([args.go, "version"], host_env)
    zig_version = run([args.zig, "version"], host_env)
    if "go1.26.2" not in go_version or zig_version != "0.16.0":
        raise SystemExit(f"Unexpected host tools: {go_version}; Zig {zig_version}")

    work = Path(tempfile.mkdtemp(prefix="webdeck-sdk-verify-"))
    try:
        with tarfile.open(archive, "r:gz") as tar:
            tar.extractall(work, filter="data")
        root = work / "ft991a-webdeck-sdk-source"
        manifest_path = root / "SOURCE-MANIFEST.json"
        manifest = json.loads(manifest_path.read_text())
        expected_files = {item["path"]: item for item in manifest["files"]}
        for rel, item in expected_files.items():
            path = root / rel
            if not path.is_file() or path.stat().st_size != item["bytes"] or digest(path) != item["sha256"]:
                raise SystemExit(f"Bundled source hash mismatch: {rel}")

        goroot = root / "sdk/go"
        tool_dir = host_go_root / "pkg/tool" / f"{host_os}_{host_arch}"
        if not tool_dir.is_dir():
            raise SystemExit(f"Host compiler tools not found: {tool_dir}")
        (goroot / "pkg/tool").mkdir(parents=True, exist_ok=True)
        (goroot / "pkg/tool" / f"{host_os}_{host_arch}").symlink_to(tool_dir, target_is_directory=True)

        env = host_env.copy()
        env.update({
            "GOROOT": str(goroot), "GOTOOLCHAIN": "local", "GOWORK": "off",
            "GOPROXY": "off", "GOSUMDB": "off", "CGO_ENABLED": "0",
            "GOFLAGS": "-mod=readonly", "GOCACHE": str(work / "go-cache"),
            "GOPATH": str(work / "go-path"), "ZIG_BIN": args.zig,
            "ZIG_LIB_DIR": str(root / "sdk/zig/lib/zig"),
            "ZIG_GLOBAL_CACHE_DIR": str(work / "zig-global-cache"),
            "ZIG_LOCAL_CACHE_DIR": str(work / "zig-local-cache"),
        })
        print(f"Host Go: {go_version}")
        print(f"Host Zig: {zig_version}")
        print(f"Source GOROOT: {goroot}")
        print(f"Source ZIG_LIB_DIR: {env['ZIG_LIB_DIR']}")
        print("Caches: fresh temporary GOCACHE, GOPATH and Zig caches")
        run([args.node, "scripts/build-modem.mjs"], env, root)
        run([args.python, "scripts/build-ftx.py"], env, root)

        expected_outputs = {item["path"]: item["sha256"] for item in manifest["artifacts"]}
        for rel, expected in expected_outputs.items():
            actual = digest(root / rel)
            if actual != expected:
                raise SystemExit(f"WASM SHA mismatch for {rel}: expected {expected}, got {actual}")
            print(f"PASS {rel} sha256={actual}")
    finally:
        shutil.rmtree(work)


if __name__ == "__main__":
    main()
