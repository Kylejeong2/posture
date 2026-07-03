#!/usr/bin/env bash
# Compiles the Swift keyboard-blocker helper. No-ops if already up to date.
set -euo pipefail

cd "$(dirname "$0")/.."

SRC="native/keyblocker.swift"
BIN="native/keyblocker"

if ! command -v swiftc >/dev/null 2>&1; then
  echo "warning: swiftc not found (install Xcode Command Line Tools); keyboard blocking will be disabled" >&2
  exit 0
fi

if [[ -f "$BIN" && "$BIN" -nt "$SRC" ]]; then
  exit 0
fi

echo "Building keyblocker helper..."
swiftc -O -o "$BIN" "$SRC"
echo "Built $BIN"
