#!/bin/sh
set -eu

script_dir="$(cd "$(dirname "$0")" && pwd)"
workspace="$(mktemp -d)"
trap 'rm -rf "$workspace"' EXIT
cd "$workspace"

mkdir build
iso=build/minimalrouter-test-amd64.iso
printf 'test ISO\n' > "$iso"
sh "$script_dir/checksum-file.sh" "$iso" "$iso.sha256"
sh "$script_dir/checksum-file.sh" --check "$iso.sha256"

printf 'changed ISO\n' > "$iso"
if sh "$script_dir/checksum-file.sh" --check "$iso.sha256" > /dev/null 2>&1; then
    echo "Checksum verification accepted the changed ISO" >&2
    exit 1
fi
