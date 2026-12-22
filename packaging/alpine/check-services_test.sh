#!/bin/sh
# check-services.sh against mock programs; no real package manager is used.
set -eu
SOURCE=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
WORK=$(mktemp -d "${TMPDIR:-/tmp}/minimalrouter-services-test.XXXXXX")
trap 'rm -rf "$WORK"' EXIT HUP INT TERM
export WORK
mkdir -p "$WORK/bin" "$WORK/etc/apk"
export PATH="$WORK/bin:$PATH"

for program in nft ip tc pppd dnsmasq hostapd iw squid inadyn wg chronyd sshd logrotate; do
    printf '#!/bin/sh\nexit 0\n' > "$WORK/bin/$program"
done
# hostapd reports its version with status 1.
printf '#!/bin/sh\nexit 1\n' > "$WORK/bin/hostapd"
cat > "$WORK/bin/apk" <<'MOCK'
#!/bin/sh
printf '%s\n' "$*" >> "$WORK/apk.log"
[ "${APK_FIXES:-1}" = 1 ] || exit "${APK_RC:-0}"
printf '#!/bin/sh\nexit 0\n' > "$WORK/bin/inadyn"
exit "${APK_RC:-0}"
MOCK
chmod 0755 "$WORK/bin/"*
sed "s|\$ROOT/etc/apk|$WORK/etc/apk|g" "$SOURCE/check-services.sh" > "$WORK/check"

repositories() {
    printf '%s\n' https://mirror.example/alpine/v3.25/main https://mirror.example/alpine/v3.25/community > "$WORK/etc/apk/repositories"
    cp "$WORK/etc/apk/repositories" "$WORK/original"
    : > "$WORK/apk.log"
}
broken_inadyn() {
    printf '#!/bin/sh\nkill -ILL $$\n' > "$WORK/bin/inadyn"
    chmod 0755 "$WORK/bin/inadyn"
}

repositories
sh "$WORK/check" --repair > /dev/null
[ ! -s "$WORK/apk.log" ]
cmp -s "$WORK/original" "$WORK/etc/apk/repositories"
echo 'PASS working programs leave packages and repositories alone'

broken_inadyn
if sh "$WORK/check" > "$WORK/output" 2>&1; then exit 1; fi
grep -q 'unable to start: inadyn$' "$WORK/output"
[ ! -s "$WORK/apk.log" ]
cmp -s "$WORK/original" "$WORK/etc/apk/repositories"
echo 'PASS a program killed by a signal is refused without changing anything'

sh "$WORK/check" --repair > /dev/null
grep -qx '@alpine-3.24 https://mirror.example/alpine/v3.24/community' "$WORK/etc/apk/repositories"
grep -qx -- '--no-cache add inadyn@alpine-3.24 inadyn-openrc@alpine-3.24' "$WORK/apk.log"
[ "$(grep -vc '^@' "$WORK/etc/apk/repositories")" = 2 ]
echo 'PASS repair adds one tagged repository on the same mirror, for inadyn only'

broken_inadyn
sh "$WORK/check" --repair > /dev/null
[ "$(grep -c '^@alpine-3.24 ' "$WORK/etc/apk/repositories")" = 1 ]
echo 'PASS repeated repair does not duplicate the repository'

broken_inadyn
APK_RC=1 sh "$WORK/check" --repair > /dev/null
echo 'PASS an unrelated apk error does not hide a working repair'

for rc in 0 1; do
    broken_inadyn
    if APK_FIXES=0 APK_RC=$rc sh "$WORK/check" --repair > "$WORK/output" 2>&1; then exit 1; fi
    grep -q 'unable to start: inadyn$' "$WORK/output"
done
echo 'PASS an ineffective repair still fails'

repositories
printf '#!/bin/sh\nexit 0\n' > "$WORK/bin/inadyn"
rm "$WORK/bin/squid"
if PATH="$WORK/bin:/bin" sh "$WORK/check" --repair > "$WORK/output" 2>&1; then exit 1; fi
grep -q 'unable to start: squid$' "$WORK/output"
[ ! -s "$WORK/apk.log" ]
echo 'PASS a missing program is refused'
if sh "$WORK/check" --unknown > /dev/null 2>&1; then exit 1; fi
echo 'PASS unknown argument refusal'
