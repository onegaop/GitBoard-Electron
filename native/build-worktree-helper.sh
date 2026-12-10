#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
source_dir="native/vendor"
mkdir -p dist
sdk="$(xcrun --sdk macosx --show-sdk-path)"
xcrun swiftc -O -target arm64-apple-macosx14.0 -sdk "$sdk" \
    "$source_dir/WorktreeRemovalService.swift" "$source_dir/GitProcessPool.swift" \
    native/WorktreeRemovalCLI.swift -o dist/gitboard-remove-worktree
