#!/usr/bin/env python3
"""Verify vendored JS checksums against static/vendor/VENDOR.md and optionally
check npm for newer releases of dompurify, markdown-it, and lit-html.

Usage:
    python3 scripts/check_vendor.py                  # verify local SHA-256 hashes
    python3 scripts/check_vendor.py --check-upstream # also query npm registry
"""

import argparse
import hashlib
import json
import re
import sys
import urllib.request
from pathlib import Path

VENDOR_DIR = Path(__file__).resolve().parent.parent / "static" / "vendor"
VENDOR_MD = VENDOR_DIR / "VENDOR.md"

PACKAGES = {
    "dompurify": re.compile(r"purify-([0-9.]+)\.min\.js"),
    "markdown-it": re.compile(r"markdown-it-([0-9.]+)\.min\.js"),
    "lit-html": re.compile(r"`lit-html/lit-html\.js`\s*\|\s*([0-9.]+)"),
}


def parse_expected_hashes(md_text: str) -> dict[str, str]:
    hashes = {}
    for line in md_text.splitlines():
        m = re.match(r"^([0-9a-f]{64})\s{2}(.+)$", line.strip())
        if m:
            hashes[m.group(2).strip()] = m.group(1)
    return hashes


def verify_hashes(md_text: str) -> bool:
    expected = parse_expected_hashes(md_text)
    if not expected:
        print("ERROR: no SHA-256 entries found in VENDOR.md", file=sys.stderr)
        return False
    ok = True
    for rel, want in expected.items():
        path = VENDOR_DIR / rel
        if not path.exists():
            print(f"MISSING: {rel}")
            ok = False
            continue
        got = hashlib.sha256(path.read_bytes()).hexdigest()
        if got != want:
            print(f"MISMATCH: {rel} (got {got}, want {want})")
            ok = False
        else:
            print(f"OK: {rel}")
    return ok


def check_upstream(md_text: str) -> None:
    print("\nUpstream npm check:")
    for pkg, pat in PACKAGES.items():
        m = pat.search(md_text)
        current = m.group(1) if m else "unknown"
        url = f"https://registry.npmjs.org/{pkg}/latest"
        try:
            with urllib.request.urlopen(url, timeout=10) as resp:
                latest = json.loads(resp.read().decode("utf-8")).get("version", "?")
            status = "up to date" if latest == current else f"UPDATE AVAILABLE ({current} -> {latest})"
            print(f"  {pkg:12s}: vendored={current:8s}  latest={latest:8s}  [{status}]")
        except Exception as exc:
            print(f"  {pkg:12s}: vendored={current:8s}  upstream check failed: {exc}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify vendored JS files and check upstream versions.")
    parser.add_argument("--check-upstream", action="store_true", help="Query npm registry for latest versions")
    args = parser.parse_args()

    md_text = VENDOR_MD.read_text(encoding="utf-8")
    ok = verify_hashes(md_text)
    if args.check_upstream:
        check_upstream(md_text)
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
