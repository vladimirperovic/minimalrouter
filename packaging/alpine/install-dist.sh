#!/bin/sh
# Minimal Router OS — self-contained Alpine distribution installer.
set -eu

if [ "$(id -u)" -ne 0 ]; then
    echo "ERROR: install.sh must run as root" >&2
    exit 1
fi
if [ ! -f /etc/alpine-release ] || ! command -v apk >/dev/null 2>&1; then
    echo "ERROR: this distribution installer supports Alpine Linux only" >&2
    exit 1
fi

echo "=== Minimal Router OS Distribution Installer ==="
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

ARCH="$(uname -m)"
case "$ARCH" in
    x86_64)  BIN_ARCH="amd64" ;;
    aarch64) BIN_ARCH="arm64" ;;
    *)       echo "ERROR: Unsupported architecture: $ARCH" >&2; exit 1 ;;
esac
echo "Architecture: $ARCH ($BIN_ARCH)"

for required in \
    "bin/routerd-${BIN_ARCH}" \
    "bin/router-applyd-${BIN_ARCH}" \
    "bin/router-recovery-${BIN_ARCH}" \
    "bin/router-update-${BIN_ARCH}" \
    "bin/router-setup-${BIN_ARCH}" \
    "web/dist/index.html" \
    "slot-exec" \
    "check-services" \
    "compatibility.json" \
    "firstboot-ready" \
    "firstboot" \
    "init.d/minimalrouter-firstboot" \
    "init.d/routerd" \
    "init.d/router-applyd" \
    "init.d/pppoe-wan" \
    "sysctl/99-minimalrouter.conf" \
    "modules/minimalrouter.conf" \
    "logrotate/minimalrouter" \
    "ip-up.d-minimalrouter-qos"
do
    [ -f "$required" ] || {
        echo "ERROR: Missing distribution file: $required" >&2
        exit 1
    }
done

# Trust/version/layout checks precede every package and runtime side effect.
"bin/router-update-${BIN_ARCH}" install-preflight --dir "$SCRIPT_DIR"

# Packages come from the running system's own Alpine release. Moving an
# appliance to another release is an OS upgrade done by the full Golden
# installer, never a side effect of installing the router: pointing a 3.22
# system at 3.24 repositories would mix two releases' packages.
SUPPORTED_ALPINE_BRANCHES="v3.22 v3.24 v3.25"
ALPINE_RELEASE="$(cut -d. -f1,2 /etc/alpine-release 2>/dev/null || true)"
ALPINE_VERSION="v$ALPINE_RELEASE"
IMAGE_BUILD="${MINIMALROUTER_IMAGE_BUILD:-0}"
OFFLINE_MODE=0
if [ "${1:-}" = "--offline" ]; then
    OFFLINE_MODE=1
elif [ -n "${1:-}" ]; then
    echo "Usage: $0 [--offline]" >&2
    exit 1
fi

if [ "${MINIMALROUTER_OFFLINE:-}" = "1" ]; then
    OFFLINE_MODE=1
fi

if [ "$OFFLINE_MODE" -eq 0 ]; then
    case " $SUPPORTED_ALPINE_BRANCHES " in
        *" $ALPINE_VERSION "*) ;;
        *)
            echo "ERROR: unsupported Alpine release '${ALPINE_RELEASE:-unknown}'; supported branches: $SUPPORTED_ALPINE_BRANCHES" >&2
            exit 1
            ;;
    esac
fi

REQUIRED_PACKAGES="nftables ppp ppp-pppoe dnsmasq-dnssec-nftset iproute2 iputils-ping iputils-arping ca-certificates openssh-server wireguard-tools-wg doas squid hostapd hostapd-openrc iw inadyn inadyn-openrc chrony chrony-openrc logrotate"

require_dnsmasq_nftset() {
    dnsmasq_options="$(dnsmasq --version)" || return 1
    if ! printf '%s\n' "$dnsmasq_options" | grep -Eq '(^|[[:space:]])nftset([[:space:]]|$)'; then
        echo "ERROR: dnsmasq lacks required NFTSET support; install dnsmasq-dnssec-nftset" >&2
        return 1
    fi
}

# Appliances provisioned before SSH was limited to root keep the sshd_config
# their firstboot wrote. Without PAM, unpatched musl sshd accepted any 257-1024
# byte password for an account whose shadow field is `*` (OpenSSH 10.6p2,
# Alpine openssh 10.3_p1-r2). SSH is the root recovery path and root always has
# a real hash, so add `AllowUsers root` once, first in the file where no Match
# block can scope it. An operator's own AllowUsers/AllowGroups policy is kept.
# Every failure leaves the file untouched and the installation continues: a
# half-finished install would strand the appliance in local recovery.
restrict_appliance_ssh_to_root() {
    config=/etc/ssh/sshd_config
    candidate="$config.minimalrouter-new"
    [ -f "$config" ] || return 0
    if ! effective="$(/usr/sbin/sshd -T -f "$config" 2>/dev/null)"; then
        echo "WARNING: sshd rejects $config; SSH login policy left unchanged" >&2
        return 0
    fi
    # OpenSSH 10.6 prints `AllowUsers`; earlier releases print `allowusers`.
    if printf '%s\n' "$effective" | grep -Eiq '^(allowusers|allowgroups) '; then
        echo "SSH login policy already set by AllowUsers/AllowGroups; left unchanged"
        return 0
    fi
    rm -f "$candidate"
    # Copy first so the candidate keeps the original owner and mode.
    if cp -p "$config" "$candidate" && {
        echo "# MinimalRouter: SSH is the root recovery path; other accounts may not log in."
        echo "AllowUsers root"
        cat "$config"
    } > "$candidate" && /usr/sbin/sshd -t -f "$candidate" >/dev/null 2>&1 && sync &&
        mv -f "$candidate" "$config"; then
        echo "SSH logins are now limited to root (active after the reboot that completes this installation)"
    else
        rm -f "$candidate"
        echo "WARNING: could not limit SSH logins to root; SSH login policy left unchanged" >&2
    fi
}

# A router installed from the ISO boots through /boot/extlinux/extlinux.conf,
# which names the kernel by a path that every linux-lts package keeps. On a
# kernel update Alpine's syslinux trigger replaces that boot loader with its own,
# which cannot start this image ("Failed to load ldlinux.c32"). Turn the trigger
# off with Alpine's own setting.
protect_appliance_boot_loader() {
    config=/etc/update-extlinux.conf
    candidate="$config.minimalrouter-new"
    grep -qx 'DEFAULT minimalrouter' /boot/extlinux/extlinux.conf 2>/dev/null || return 0
    if grep -q '^disable_trigger=1' "$config" 2>/dev/null; then return 0; fi
    if { { [ ! -f "$config" ] || sed '/^disable_trigger=/d' "$config"; } && echo 'disable_trigger=1'; } > "$candidate" &&
        chmod 0644 "$candidate" && sync && mv -f "$candidate" "$config"; then
        echo "Kernel updates no longer replace this router's boot loader"
    else
        rm -f "$candidate"
        echo "WARNING: could not change $config; do not install a kernel update before this is fixed" >&2
    fi
}

# Only that trigger writes /boot/extlinux.conf. If this system was still started
# by the image's own configuration (rootfstype=), the replacement is untested and
# fails, and this installation would end by asking for a restart. Alpine's
# extlinux cannot put the original back.
refuse_replaced_boot_loader() {
    [ -f /boot/extlinux.conf ] || return 0
    grep -qx 'DEFAULT minimalrouter' /boot/extlinux/extlinux.conf 2>/dev/null || return 0
    grep -q 'rootfstype=ext4' /proc/cmdline || return 0
    echo "ERROR: a kernel update has replaced this router's boot loader. It works now but will not start again." >&2
    echo "       Nothing was installed or changed. Do not restart it. Export an encrypted backup in the" >&2
    echo "       dashboard, then install from the ISO and restore the backup (docs/TROUBLESHOOTING.md)." >&2
    exit 1
}
refuse_replaced_boot_loader

missing_packages() {
    for pkg in $REQUIRED_PACKAGES; do
        apk info -e "$pkg" >/dev/null 2>&1 || printf ' %s' "$pkg"
    done
}

if [ "$OFFLINE_MODE" -eq 1 ]; then
    echo "[1/7] Checking dependencies (offline mode)..."
    MISSING_PKGS="$(missing_packages)"
    if [ -n "$MISSING_PKGS" ]; then
        echo "ERROR: The following required packages are missing for offline installation:" >&2
        echo "$MISSING_PKGS" >&2
        exit 1
    fi
    echo "All required dependencies already installed."
    echo "Continuing offline installation..."
    require_dnsmasq_nftset
    sh ./check-services
else
    # A provisioned appliance already has every package, and its own firewall
    # keeps root off the Internet. So download only when something is missing or
    # cannot start, and reach the repository before the install intent below: a
    # failure after it would leave a working router in local recovery.
    echo "[1/7] Checking dependencies..."
    if [ -z "$(missing_packages)" ] && require_dnsmasq_nftset 2>/dev/null && sh ./check-services >/dev/null 2>&1; then
        echo "All required dependencies already installed; nothing to download."
        OFFLINE_MODE=1
    else
        if ! grep -q "/$ALPINE_VERSION/" /etc/apk/repositories 2>/dev/null; then
            echo "https://dl-cdn.alpinelinux.org/alpine/$ALPINE_VERSION/main" > /etc/apk/repositories
            echo "https://dl-cdn.alpinelinux.org/alpine/$ALPINE_VERSION/community" >> /etc/apk/repositories
        fi
        if ! timeout 120 apk update; then
            echo "ERROR: packages are missing or cannot start, and the Alpine repository is unreachable." >&2
            echo "       Nothing was installed or changed. The firewall of a running router blocks package" >&2
            echo "       downloads; docs/INSTALLATION.md, \"Alpine packages on a running router\", shows how to allow them." >&2
            exit 1
        fi
    fi
fi

"bin/router-update-${BIN_ARCH}" install-begin --dir "$SCRIPT_DIR"

# Install the admission/recovery fence durably before packages or integration
# change, including on appliances whose old dispatcher predates the journal.
install -d -m 0755 /usr/libexec/minimalrouter /etc/init.d /etc/conf.d
for fence in slot-exec firstboot-ready firstboot; do
    install -m 0755 "$fence" "/usr/libexec/minimalrouter/$fence.install-new"
    sync
    mv -f "/usr/libexec/minimalrouter/$fence.install-new" "/usr/libexec/minimalrouter/$fence"
done
install -m 0755 init.d/minimalrouter-firstboot /etc/init.d/minimalrouter-firstboot.install-new
sync
mv -f /etc/init.d/minimalrouter-firstboot.install-new /etc/init.d/minimalrouter-firstboot
if [ -f /etc/minimalrouter/installed ]; then
    for service in networking sshd; do
        if ! grep -q 'minimalrouter-firstboot' "/etc/conf.d/$service" 2>/dev/null; then
            printf '\nrc_need="${rc_need} minimalrouter-firstboot"\n' >> "/etc/conf.d/$service"
        fi
    done
fi
# Only a provisioned Golden appliance has the root-recovery sshd_config this
# changes; a generic Alpine host keeps whatever SSH logins its owner set up.
if [ -f /etc/minimalrouter/installed ] && [ -f /etc/minimalrouter/firstboot-complete ]; then
    restrict_appliance_ssh_to_root
    protect_appliance_boot_loader
fi
sync

# Packages change only from here on, and never in offline mode: an image build
# supplies its own local repository and must not depend on the network.
if [ "$OFFLINE_MODE" -eq 0 ]; then
    apk add --no-cache $REQUIRED_PACKAGES
    require_dnsmasq_nftset
    sh ./check-services --repair
fi

# Log rotation is driven by BusyBox crond (enabled in step 7). Without its
# OpenRC service the service logs would grow without bound, so refuse to
# install rather than finish with rotation silently absent.
if [ ! -x /etc/init.d/crond ]; then
    echo "ERROR: /etc/init.d/crond is missing; the service logs could not be rotated." >&2
    exit 1
fi

# Fail before replacing appliance runtime files if the running kernel cannot
# support a required router feature. Loading an already-available module is
# harmless and avoids a half-installed system whose A/B pointer still claims a
# healthy release after a late module failure.
if [ "$IMAGE_BUILD" != "1" ]; then
while IFS= read -r module; do
    case "$module" in ""|\#*) continue ;; esac
    if ! modprobe "$module" 2>/dev/null && ! find /lib/modules -name "${module}.ko*" 2>/dev/null | grep -q .; then
        if [ "$module" = "pppoe" ]; then
            echo "ERROR: the running Alpine kernel does not provide the required PPPoE module." >&2
        else
            echo "ERROR: required kernel module '$module' could not be loaded." >&2
        fi
        exit 1
    fi
done < modules/minimalrouter.conf
fi

# Router authentication, TLS, schedules, audit ordering, and signed-update
# verification all depend on a trustworthy clock. Run chronyd as a client only:
# no NTP server socket and no remote command socket are exposed.
install -d -m 0755 -o root -g root /etc/chrony
cat > /etc/chrony/chrony.conf <<'CHRONY_CONFIG'
pool pool.ntp.org iburst maxsources 4
driftfile /var/lib/chrony/chrony.drift
makestep 1.0 3
rtcsync
port 0
cmdport 0
noclientlog
CHRONY_CONFIG
chmod 0644 /etc/chrony/chrony.conf
if [ -f /etc/conf.d/chronyd ]; then
    if grep -q '^FAST_STARTUP=' /etc/conf.d/chronyd; then
        sed -i 's/^FAST_STARTUP=.*/FAST_STARTUP=yes/' /etc/conf.d/chronyd
    else
        printf '\nFAST_STARTUP=yes\n' >> /etc/conf.d/chronyd
    fi
fi

echo "[2/7] Creating users and private state directories..."
if ! id -u routerd >/dev/null 2>&1; then
    addgroup -S routerd
    adduser -S -D -H -h /var/lib/minimalrouter -s /sbin/nologin -G routerd routerd
fi
if ! id -u dnsmasq >/dev/null 2>&1; then
    echo "ERROR: the installed dnsmasq package did not create its service account" >&2
    exit 1
fi

# Canonical config/auth state belongs only to routerd; DHCP leases use a
# separate persistent directory owned by dnsmasq so persistence never requires
# weakening the 0700 routerd data directory.
install -d -m 0700 -o routerd -g routerd /var/lib/minimalrouter
install -d -m 0750 -o dnsmasq -g dnsmasq /var/lib/minimalrouter-dhcp
if [ ! -e /var/lib/minimalrouter-dhcp/dnsmasq.leases ]; then
    install -m 0640 -o dnsmasq -g dnsmasq /dev/null /var/lib/minimalrouter-dhcp/dnsmasq.leases
else
    chown dnsmasq:dnsmasq /var/lib/minimalrouter-dhcp/dnsmasq.leases
    chmod 0640 /var/lib/minimalrouter-dhcp/dnsmasq.leases
fi
install -d -m 0700 -o root -g root /var/lib/minimalrouter-applyd

# routerd needs read-only live WireGuard statistics, but `wg show ... dump`
# contains interface private and peer preshared keys. Grant exactly the four
# non-secret projections for wg0/wg1 and no other root command or argument.
# The two nft entries expose only the per-device byte counters used by traffic
# accounting; the argument vector is matched in full, so neither can be turned
# into general ruleset access.
install -d -m 0755 -o root -g root /etc/doas.d
cat > /etc/doas.d/50-minimalrouter.conf <<'DOAS_CONFIG'
permit nopass routerd as root cmd /usr/bin/wg args show wg0 endpoints
permit nopass routerd as root cmd /usr/bin/wg args show wg0 allowed-ips
permit nopass routerd as root cmd /usr/bin/wg args show wg0 latest-handshakes
permit nopass routerd as root cmd /usr/bin/wg args show wg0 transfer
permit nopass routerd as root cmd /usr/bin/wg args show wg1 endpoints
permit nopass routerd as root cmd /usr/bin/wg args show wg1 allowed-ips
permit nopass routerd as root cmd /usr/bin/wg args show wg1 latest-handshakes
permit nopass routerd as root cmd /usr/bin/wg args show wg1 transfer
permit nopass routerd as root cmd /usr/sbin/nft args -j list set inet minimalrouter acct_rx
permit nopass routerd as root cmd /usr/sbin/nft args -j list set inet minimalrouter acct_tx
DOAS_CONFIG
chmod 0400 /etc/doas.d/50-minimalrouter.conf

echo "[3/7] Installing bootstrap payload and stable command dispatcher..."
install -d -m 0750 -o root -g routerd /run/minimalrouter
install -d -m 0750 -o root -g inadyn /etc/inadyn
install -d -m 0755 -o root -g root \
    /usr/libexec/minimalrouter/bootstrap/bin \
    /usr/libexec/minimalrouter/bootstrap/web/dist \
    /usr/share/minimalrouter \
    /etc/minimalrouter \
    /var/lib/minimalrouter-update \
    /var/lib/minimalrouter-update/slots
install -d -m 0700 -o root -g root /etc/ppp/peers /etc/hostapd
install -d -m 0755 -o root -g root /etc/ppp/ip-up.d /etc/ppp/ip-down.d
install -d -m 0755 -o root -g root /etc/dnsmasq.d /etc/modules-load.d /etc/logrotate.d
install -m 0755 ip-up.d-minimalrouter-qos /etc/ppp/ip-up.d/minimalrouter-qos

install -m 0755 "bin/routerd-${BIN_ARCH}" "/usr/libexec/minimalrouter/bootstrap/bin/routerd-${BIN_ARCH}"
install -m 0755 "bin/router-applyd-${BIN_ARCH}" "/usr/libexec/minimalrouter/bootstrap/bin/router-applyd-${BIN_ARCH}"
# The recovery database worker self-execs after dropping all root credentials.
# Recovery's ordinary CLI checks root explicitly; neither binary is set-ID.
install -m 0755 -o root -g root "bin/router-recovery-${BIN_ARCH}" "/usr/libexec/minimalrouter/bootstrap/bin/router-recovery-${BIN_ARCH}"
install -m 0750 -o root -g root "bin/router-update-${BIN_ARCH}" "/usr/libexec/minimalrouter/bootstrap/bin/router-update-${BIN_ARCH}"
install -m 0755 "bin/router-setup-${BIN_ARCH}" /usr/sbin/router-setup
install -m 0644 -o root -g root compatibility.json /etc/minimalrouter/compatibility.json

ln -sf /usr/libexec/minimalrouter/slot-exec /usr/bin/routerd
ln -sf /usr/libexec/minimalrouter/slot-exec /usr/sbin/router-applyd
ln -sf /usr/libexec/minimalrouter/slot-exec /usr/sbin/router-recovery
ln -sf /usr/libexec/minimalrouter/slot-exec /usr/sbin/router-update

if [ -f firmware-signing.pub ]; then
    # Preflight/begin compare decoded keys before any mutation. Keep an existing
    # identical key's encoding instead of rejecting it late after runtime copies.
    if [ ! -f /etc/minimalrouter/firmware-signing.pub ]; then
        install -m 0644 -o root -g root firmware-signing.pub /etc/minimalrouter/firmware-signing.pub
    fi
    # The Golden image writes the installed version here; a signed full install
    # must replace it, or support bundles and the firstboot banner keep naming
    # the release this one replaced. Preflight has verified VERSION's manifest.
    install -m 0644 -o root -g root VERSION /etc/minimalrouter/VERSION
else
    echo "NOTE: unsigned development archive; existing firmware key/version floor are preserved. Signed staging requires a known installed floor."
fi

echo "[4/7] Installing dashboard..."
rm -rf /usr/libexec/minimalrouter/bootstrap/web/dist/*
cp -R web/dist/. /usr/libexec/minimalrouter/bootstrap/web/dist/
chown -R root:root /usr/libexec/minimalrouter/bootstrap/web
chmod -R a+rX /usr/libexec/minimalrouter/bootstrap/web
rm -rf /usr/share/minimalrouter/web
# Web UI prati aktuelni A/B slot (web/dist u slotu, ili web/ za starije sloteve),
# uz bootstrap kao pad za prvi boot pre aktivacije slota.
WEB_TARGET="/var/lib/minimalrouter-update/current/web/dist"
[ -d "$WEB_TARGET" ] || WEB_TARGET="/var/lib/minimalrouter-update/current/web"
if [ -d "$WEB_TARGET" ] && [ -f "$WEB_TARGET/index.html" ]; then
    ln -s "$WEB_TARGET" /usr/share/minimalrouter/web
else
    ln -s /usr/libexec/minimalrouter/bootstrap/web/dist /usr/share/minimalrouter/web
fi

echo "[5/7] Installing service and kernel configuration..."
cp init.d/routerd /etc/init.d/routerd
cp init.d/router-applyd /etc/init.d/router-applyd
cp init.d/pppoe-wan /etc/init.d/pppoe-wan
cp sysctl/99-minimalrouter.conf /etc/sysctl.d/99-minimalrouter.conf
cp modules/minimalrouter.conf /etc/modules-load.d/minimalrouter.conf
cp logrotate/minimalrouter /etc/logrotate.d/minimalrouter
chmod 0755 /etc/init.d/router-applyd /etc/init.d/routerd /etc/init.d/pppoe-wan
chmod 0644 /etc/sysctl.d/99-minimalrouter.conf /etc/modules-load.d/minimalrouter.conf /etc/logrotate.d/minimalrouter

# Alpine runs logrotate only from /etc/periodic/daily, so a log could grow for a
# day past its size limit. Check just the MinimalRouter logs every 15 minutes
# instead, with a state file of their own.
install -d -m 0755 -o root -g root /etc/periodic/15min
cat > /etc/periodic/15min/minimalrouter-logrotate <<'LOGROTATE_JOB'
#!/bin/sh
# Managed by minimalrouter: rotate the service logs that exceed their size limit.
exec /usr/sbin/logrotate -s /var/lib/minimalrouter-logrotate.status /etc/logrotate.d/minimalrouter
LOGROTATE_JOB
chown root:root /etc/periodic/15min/minimalrouter-logrotate
chmod 0755 /etc/periodic/15min/minimalrouter-logrotate

echo "[6/7] Preparing kernel/module configuration..."
if [ "$IMAGE_BUILD" != "1" ]; then
while IFS= read -r module; do
    case "$module" in ""|\#*) continue ;; esac
    grep -qxF "$module" /etc/modules 2>/dev/null || printf '%s\n' "$module" >> /etc/modules
    # Required modules were preflighted before root runtime replacement. Load
    # again here after persistence so the installed state and current kernel
    # are proven together.
    if ! modprobe "$module" 2>/dev/null && [ -z "$(find /lib/modules -name "${module}.ko*" 2>/dev/null | head -1)" ]; then
        echo "ERROR: required kernel module '$module' could not be loaded or found in bundled modules" >&2
        exit 1
    fi
done < modules/minimalrouter.conf

sysctl -p /etc/sysctl.d/99-minimalrouter.conf >/dev/null
[ "$(sysctl -n net.ipv4.ip_forward)" = "0" ] || {
    echo "ERROR: first-run IPv4 forwarding did not remain disabled" >&2
    exit 1
}
[ "$(sysctl -n net.ipv4.conf.all.rp_filter)" = "2" ] || {
    echo "ERROR: loose reverse-path filtering did not activate" >&2
    exit 1
}
if [ "$(sysctl -n net.netfilter.nf_conntrack_max)" != "131072" ]; then
    # nf_conntrack se ucitava tek na ciljnom sistemu (live kernel nema module);
    # provera da modul postoji u bundle-ovanim modulima umesto da se zahteva live.
    if [ -z "$(find /lib/modules -name "nf_conntrack.ko*" 2>/dev/null | head -1)" ]; then
        echo "ERROR: conntrack state ceiling did not activate and nf_conntrack is unavailable" >&2
        exit 1
    fi
fi

fi

# MinimalRouter owns every WAN/LAN/tunnel interface: router-applyd assigns the
# LAN address, pppd owns the WAN, and wg(8) owns the tunnels. A distribution
# /etc/network/interfaces that still carries "iface eth0 inet dhcp" competes
# with all three -- it delays boot on `need net`, can hand the WAN interface an
# unexpected DHCP lease, and can re-run ifup against an address the helper has
# already installed. The isolated lab has always installed this file by hand
# (scripts/lab/payloads/mr-install.sh); shipping it here is what makes a normal
# setup-alpine host match the tested configuration.
if [ -f /etc/network/interfaces ] && [ ! -f /etc/network/interfaces.minimalrouter-backup ]; then
    cp -p /etc/network/interfaces /etc/network/interfaces.minimalrouter-backup
    echo "Saved previous network configuration to /etc/network/interfaces.minimalrouter-backup"
fi
install -d -m 0755 -o root -g root /etc/network
{
    echo "# Managed by minimalrouter. Physical/tunnel interfaces are configured by router-applyd/pppd/wg."
    echo "auto lo"
    echo "iface lo inet loopback"
    if [ "$IMAGE_BUILD" != "1" ]; then
        echo ""
        for managed_interface_path in /sys/class/net/*; do
            [ -e "$managed_interface_path" ] || continue
            managed_interface=${managed_interface_path##*/}
            case "$managed_interface" in lo|ppp*|wg*|ifb*|veth*|docker*|br-*) continue ;; esac
            echo "iface $managed_interface inet manual"
        done
    fi
} > /etc/network/interfaces
chmod 0644 /etc/network/interfaces

# cloud-init re-applies its own network configuration on every boot and will
# undo the file above on cloud images.
if rc-service --exists cloud-init >/dev/null 2>&1; then
    rc-service cloud-init stop >/dev/null 2>&1 || true
    rc-update del cloud-init default >/dev/null 2>&1 || true
fi

echo "[7/7] Enabling services..."
# MinimalRouter owns every router interface. dhcpcd must not race
# router-applyd/pppd for DHCP addresses or default routes at boot.
for svc in dhcpcd dropbear telnetd httpd miniupnpd upnpd rpcbind; do
    rc-service "$svc" stop >/dev/null 2>&1 || true
    rc-update del "$svc" default >/dev/null 2>&1 || true
done
# /etc/modules-load.d/minimalrouter.conf only takes effect through OpenRC's
# modules service. Golden images built from a bare rootfs did not have it in
# the boot runlevel, so ppp_generic was never loaded and /dev/ppp was missing.
rc-update add modules boot
# crond runs the 15-minute log rotation job; make sure it is actually scheduled.
if ! grep -qs '/etc/periodic/15min' /etc/crontabs/root; then
    install -d -m 0700 -o root -g root /etc/crontabs
    printf '%s\n' '*/15 * * * * run-parts /etc/periodic/15min' >> /etc/crontabs/root
    chmod 0600 /etc/crontabs/root
fi
rc-update add crond default
rc-update add chronyd default
rc-update add sshd default
rc-update add router-applyd default
rc-update add routerd default

# Only publish a new baseline after runtime and OpenRC checks succeeded. The
# root updater copies a complete compatibility snapshot, preserves the verified
# version floor and closes the interrupted-install fence. A full install starts
# a new rollback generation; it cannot safely keep an old application-only slot.
# Persist all out-of-slot integration BEFORE the updater commits the baseline
# and removes its journal. The updater fsyncs the complete copied slot itself.
sync
"bin/router-update-${BIN_ARCH}" install-baseline --dir "$SCRIPT_DIR"

echo "=== Installation complete ==="
echo "Reboot now to complete the first-run setup: the installed system finalizes Minimal Router OS on boot."
echo "Or reboot once; all three services are enabled for the default runlevel."
LAN_IP="$(ip -4 addr show 2>/dev/null | grep -o 'inet [0-9.]*' | grep -v '127.0.0.1' | head -1 | cut -d' ' -f2)"
[ -n "$LAN_IP" ] && echo "Current management candidate: https://${LAN_IP}:8443"
echo "Default first-run management address after router-applyd setup reconciliation: https://192.168.1.1:8443"
