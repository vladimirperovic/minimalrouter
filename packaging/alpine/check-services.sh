#!/bin/sh
# Prove that every program the router depends on can start on this system.
#
# A package can install cleanly and still not run: inadyn 2.13.0-r0 as built
# for Alpine 3.25 dies with SIGILL in a constructor, before main(), so Dynamic
# DNS would be silently missing from every new appliance. The same version from
# the 3.24 community repository works on 3.25.
#
#   check-services.sh [--root DIR]            check only, change nothing
#   check-services.sh --repair [--root DIR]   if inadyn cannot start, install it
#                                             from the 3.24 repository first
#
# --repair adds one *tagged* repository, which apk uses only for the packages
# that name the tag; everything else keeps coming from the system's own
# release. It does nothing once the release ships a working build.
set -eu

FALLBACK_TAG="alpine-3.24"
FALLBACK_BRANCH="v3.24"

ROOT=""
REPAIR=0
while [ "$#" -gt 0 ]; do
    case "$1" in
        --repair) REPAIR=1 ;;
        --root)
            [ "$#" -ge 2 ] && [ -d "$2" ] || { echo "ERROR: --root needs a directory" >&2; exit 2; }
            ROOT="$2"
            shift
            ;;
        *) echo "Usage: $0 [--repair] [--root DIR]" >&2; exit 2 ;;
    esac
    shift
done

# 126/127: not executable, missing, or a missing library; 128 and above: killed
# by a signal. Any smaller status means the program itself ran and answered
# (hostapd reports its version with status 1).
starts() {
    status=0
    if [ -n "$ROOT" ]; then
        chroot "$ROOT" "$@" </dev/null >/dev/null 2>&1 || status=$?
    else
        "$@" </dev/null >/dev/null 2>&1 || status=$?
    fi
    [ "$status" -lt 126 ]
}

if [ "$REPAIR" -eq 1 ] && ! starts inadyn --version; then
    repositories="$ROOT/etc/apk/repositories"
    echo "NOTE: this release's inadyn cannot start; installing it from Alpine $FALLBACK_BRANCH"
    if ! grep -q "^@$FALLBACK_TAG " "$repositories"; then
        # Keep the mirror the system already uses.
        mirror=$(sed -n 's|^\(https\{0,1\}://.*\)/[^/]*/community/*$|\1|p' "$repositories" | head -n 1)
        printf '@%s %s/%s/community\n' "$FALLBACK_TAG" \
            "${mirror:-https://dl-cdn.alpinelinux.org/alpine}" "$FALLBACK_BRANCH" >> "$repositories"
    fi
    # apk 3 also fails for an earlier package whose trigger failed, such as the
    # bootloader triggers in an image root. The check below decides instead: it
    # refuses the system unless inadyn really starts now.
    apk ${ROOT:+--root "$ROOT"} --no-cache add "inadyn@$FALLBACK_TAG" "inadyn-openrc@$FALLBACK_TAG" ||
        echo "NOTE: apk reported an error; checking whether inadyn starts"
fi

failed=""
while read -r program option; do
    starts "$program" "$option" || failed="$failed $program"
done <<'PROGRAMS'
nft --version
ip -V
tc -V
pppd --version
dnsmasq --version
hostapd -v
iw --version
squid -v
inadyn --version
wg --version
chronyd --version
sshd -V
logrotate --version
PROGRAMS
if [ -n "$failed" ]; then
    echo "ERROR: installed but unable to start:$failed" >&2
    case "$failed" in
        *inadyn*) echo "       inadyn is broken in Alpine 3.25; run this installer online, or take inadyn from the 3.24 community repository (docs/TROUBLESHOOTING.md)." >&2 ;;
    esac
    exit 1
fi
echo "Every program the router depends on can start"
