#!/bin/sh
set -eu

checksum() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$@"
    elif command -v shasum >/dev/null 2>&1; then
        shasum -a 256 "$@"
    else
        echo "ERROR: sha256sum or shasum is required" >&2
        exit 1
    fi
}

[ "$#" -eq 2 ] || { echo "Usage: checksum-file.sh FILE OUTPUT | --check CHECKSUM_FILE" >&2; exit 2; }
if [ "$1" = "--check" ]; then
    cd "$(dirname "$2")"
    checksum -c "$(basename "$2")"
    exit
fi

file="$1"
output="$2"
dir="$(cd "$(dirname "$file")" && pwd)"
name="$(basename "$file")"
output_dir="$(dirname "$output")"
mkdir -p "$output_dir"
output_abs="$(cd "$output_dir" && pwd)/$(basename "$output")"

cd "$dir"
checksum "$name" > "$output_abs"
