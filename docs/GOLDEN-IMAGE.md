# MinimalRouter v0.1.6 Golden Appliance ISO — source of truth

This document records **how and why** the current Golden ISO is built. It exists so
a future maintainer or AI agent does not accidentally return to the fragile
installer model that preceded it.

If the ISO is ever rebuilt, refactored or debugged, read this file before changing
`packaging/alpine/`, `.github/workflows/iso.yml`, `scripts/ci/iso-full-install.exp`
or the release workflow.

## The invariant

**The user's Proxmox VM is a flasher target, not an Alpine build host.**

All operating-system construction happens before the user boots the ISO:

```text
CI / trusted build host
  ├─ build Rust binaries + Dashboard
  ├─ assemble the pinned Alpine rootfs (3.25, linux-lts 7.3) and prune unused kernel modules
  ├─ install MinimalRouter into that rootfs
  ├─ create one bootable 8 GiB MBR/ext4 Golden disk image
  ├─ compress + SHA256 the image
  └─ inject it into a verified Alpine Extended ISO with a tiny flasher

User Proxmox VM
  ├─ boot ISO
  ├─ verify Golden image
  ├─ raw-copy Golden image to safe target disk
  ├─ persist selected console marker
  ├─ reboot
  └─ installed firstboot collects router-specific state
```

The live flasher must never become a second OS installer.

## Why the old model was abandoned

### 1. Offline APK/repository failures

The original all-in-one installer tried to perform package transactions from the
live environment. Real recovery sessions hit failures such as temporary CDN
errors, wrong `/media/cdrom/...` repository paths, missing `APKINDEX` discovery
and packages such as `sfdisk` not being selectable.

That made a router installer depend on networking and package-manager state before
WAN/PPPoE was working — exactly when it must be most self-contained.

**Golden rule:** `live-installer.sh` performs no `apk` transaction.

### 2. Live-kernel / target-kernel mismatch

The Alpine Extended ISO can boot one `linux-lts` patch release while the rootfs
builder resolves a newer v3.22 `linux-lts`. During development we observed a live
kernel and installed kernel with different patch releases. Trying to build or
repair target initramfs/modules from the live kernel produced missing-module
behavior and made the install depend on whichever package version happened to be
resolved that day.

**Golden rule:** kernel, initramfs and `/lib/modules/<release>` are assembled and
validated together in CI. The live flasher never runs `mkinitfs`.

### 3. Too many destructive steps on the user VM

A traditional live installer had to partition, format, resolve packages, chroot,
install MinimalRouter, build boot files and then configure networking. Every step
created another failure/recovery branch and forced long commands through noVNC.

The Golden model reduces the destructive target operation to essentially:

```sh
gzip -dc golden.img.gz | dd of=/dev/<safe-target> bs=4M
sync
reboot
```

The flasher checks both halves of that pipeline. A shell pipeline reports only
the exit status of its last command, so a decompressor that fails after partial
output would otherwise leave `dd` — and the installer — reporting success over a
truncated disk. The decompressor's status is captured separately, and the bytes
`dd` wrote are compared against `/minimalrouter/golden.img.bytes`, the
uncompressed size recorded when the image was built.

### 4. CI harness false negatives

Two late v0.1.4 failures were test-harness defects rather than appliance defects:

- an `sshd` runlevel marker assumed whitespace before `sshd`, which is not
  guaranteed by Alpine's `rc-update` formatting;
- `INSTALLED_SSH_OK` had already been consumed after proving a real SSH login and
  was incorrectly expected a second time later.

These were fixed without weakening the real install checks. Future agents should
never “solve” a failing E2E by deleting a real runtime assertion; first establish
whether the failure is the appliance or the observer.

## Authoritative source files

Read these in order:

```text
packaging/alpine/build-iso.sh
packaging/alpine/build-rootfs.sh
packaging/alpine/build-golden-image.sh
packaging/alpine/live-installer.sh
packaging/alpine/firstboot.sh
packaging/alpine/firstboot.initd
scripts/ci/iso-full-install.exp
.github/workflows/iso.yml
.github/workflows/release.yml
```

User-facing guides:

```text
docs/INSTALLATION.md
```

## Stage A — build MinimalRouter distribution

`build-iso.sh` normally builds AMD64 with release metadata:

```text
BUILD_VERSION = VERSION
BUILD_COMMIT  = source commit
BUILD_DATE    = build timestamp
```

For ordinary CI, the distribution is created by the ISO builder.

For a **GitHub release**, the order is different and security-sensitive:

1. build release AMD64/ARM64 distributions;
2. sign them with the protected firmware signing key;
3. embed `firmware-signing.pub` into each distribution;
4. call `build-iso.sh` with:

```text
MINIMALROUTER_USE_EXISTING_DIST=1
MINIMALROUTER_REQUIRE_SIGNED_DIST=1
```

This prevents the ISO builder from overwriting the signed AMD64 payload with an
unsigned development rebuild. A release ISO must fail if
`build/dist/minimalrouter-linux-amd64/firmware-signing.pub` is absent.

## Stage B — build Alpine rootfs

`packaging/alpine/build-rootfs.sh` builds a clean x86-64 rootfs of the Alpine release pinned in
`packaging/alpine/alpine-release` (3.25) in a
trusted builder/container.

Important packages include:

```text
alpine-base alpine-conf linux-lts linux-firmware-none
e2fsprogs e2fsprogs-extra grub grub-efi syslinux dosfstools util-linux
nftables ppp ppp-pppoe dnsmasq-dnssec-nftset iproute2 iputils-ping iputils-arping
ca-certificates openssh-server wireguard-tools-wg doas squid hostapd iw
inadyn chrony logrotate
```

`resize2fs` is explicitly required because firstboot expands/verifies the Golden
filesystem against the real VM disk.

The rootfs builder:

- seeds current official Alpine keys before target-root package operations;
- installs packages into the target root;
- runs `check-services.sh --repair`, which starts every program the router depends
  on and fails the build if one cannot run. The `inadyn` build of Alpine 3.25
  crashes before `main()`, so it is replaced from a tagged 3.24 community
  repository that apk uses for `inadyn` only. The tag stays in the image's
  `/etc/apk/repositories`, so a later `apk upgrade` keeps the working package;
- runs MinimalRouter's distribution installer in image-build/offline mode, which
  also enables `crond` (without starting it) and writes the 15-minute logrotate
  job for the service logs;
- removes build staging files;
- enables the stock Alpine `sysinit` services (`devfs dmesg mdev hwdrivers`) and
  `shutdown` services (`killprocs mount-ro savecache`), which `apk --root --initdb`
  does not create. Without `mdev`/`hwdrivers` only NIC drivers already loaded by
  the initramfs (VirtIO) appear, and firstboot finds a single port on Hyper-V,
  e1000 or physical Intel/Realtek hardware;
- removes `/etc/machine-id` and SSH host keys so clones do not share identity;
- writes the installed console/MOTD guidance;
- produces `minimalrouter-rootfs-<version>-amd64.tar.gz`.

Package installation happens here, never in the user's live flasher.

## Stage C — build the bootable Golden disk

`packaging/alpine/build-golden-image.sh` creates a logical 8 GiB raw image.

Current v0.1.6 layout:

```text
DOS/MBR partition table
└─ partition 1
   ├─ start: 1 MiB
   ├─ type: Linux (83)
   ├─ bootable
   ├─ ext4
   └─ label: minimalrouter-root
```

The builder reads the ext4 UUID and writes the same UUID into `/etc/fstab` and
ExtLinux:

```text
root=UUID=<UUID> rootfstype=ext4
```

This makes the copied appliance independent of whether the target disk later
appears as `/dev/vda`, `/dev/sda` or another supported block name.

The image contains the exact matching set:

```text
/boot/vmlinuz-lts
/boot/initramfs-lts
/lib/modules/<same-kernel-release>
```

It also installs:

```text
/usr/libexec/minimalrouter/firstboot
/etc/init.d/minimalrouter-firstboot
/usr/sbin/router-setup
```

and records:

```text
/etc/minimalrouter/installed
  installed_by=golden-image
  image_layout=mbr-ext4
  root_uuid=<UUID>
```

ExtLinux is installed once in CI, and Syslinux MBR code is written to the raw disk.
The raw 8 GiB disk is then gzip-compressed; sparse/zero blocks compress heavily.

The build sets `disable_trigger=1` in `/etc/update-extlinux.conf` and fails if that
does not hold. Otherwise Alpine's `syslinux` trigger replaces the boot loader on the
next kernel update, and the appliance stops at `Failed to load ldlinux.c32`. The
ExtLinux configuration names `/boot/vmlinuz-lts`, so a new kernel needs no change.
The full installer applies the same setting to appliances from earlier images.

## Stage D — build the live ISO shell

`packaging/alpine/build-iso.sh` downloads the exact Alpine Extended base ISO and
verifies its published SHA-256 before remastering it.

The final ISO injects:

```text
/minimalrouter/VERSION
/minimalrouter/BUILD_COMMIT
/minimalrouter/BUILD_DATE
/minimalrouter/BUILD-INFO
/minimalrouter/golden.img.gz
/minimalrouter/golden.img.gz.sha256
/minimalrouter/golden.img.bytes
/minimalrouter.apkovl.tar.gz
/boot/syslinux/syslinux.cfg
/boot/grub/grub.cfg
```

The live overlay adds one OpenRC service: `minimalrouter-installer`.

Production boot entries:

```text
MinimalRouter Installer (VGA/noVNC)
MinimalRouter Installer (serial ttyS0 115200)
```

VGA/noVNC is the default. On BIOS boot ISOLINUX shows a five-second `boot:`
prompt on VGA and `ttyS0` (`PROMPT 1`, `TIMEOUT 50`) where the operator can type
the `minimalrouter-serial` label; before that the default booted immediately and
the serial entry was unreachable. Any keystroke cancels `TIMEOUT`, so
`TOTALTIMEOUT 300` still boots the default after 30 seconds; the first CI run of
the prompt stalled at `boot:` until that cap existed. Serial passes:

```text
minimalrouter.console=ttyS0 console=ttyS0,115200
```

## Stage E — live flasher safety contract

`packaging/alpine/live-installer.sh` may:

- locate the Golden image;
- verify SHA-256 and gzip integrity;
- verify minimum memory and target-disk size;
- enumerate non-removable disks;
- detect a previous MinimalRouter installation;
- automatically erase only a single, clearly virtual QEMU/Proxmox disk;
- require an exact manual disk path plus `ERASE` when selection is ambiguous;
- raw-copy the Golden image;
- write the console marker;
- sync and reboot.

It must **not**:

```text
apk add / apk update / apk fix
setup-disk
sfdisk / mkfs.*
mkinitfs
chroot
install-core.sh
unpack a target rootfs
mount and patch the flashed target
```

`.github/workflows/iso.yml` contains static guards that fail when these forbidden
patterns are reintroduced.

## Target-disk protection

Automatic erase is allowed only when all are true:

1. QEMU/KVM/Proxmox is detected;
2. exactly one candidate installation disk exists;
3. it is non-removable;
4. it is clearly a virtual disk type accepted by the safety check.

Existing MinimalRouter installations are detected by an exact `tty1`/`ttyS0`
marker in the post-MBR gap, with filesystem-label fallback for older images.

If detected, the ISO stops before overwrite.

v0.1.6 CI adds destructive-safety regressions that explicitly prove an existing
MinimalRouter target is refused and a 4 GiB undersized disk is rejected before
destructive writes begin.

## Console marker design

The flasher must remember whether the operator chose VGA or serial without
mounting the freshly copied root filesystem.

It writes exactly one string at byte offset 32768 in the unused post-MBR gap:

```text
tty1
```

or:

```text
ttyS0
```

Installed `firstboot.sh` reads that marker and binds its full interactive session
to the selected console.

## Stage F — installed firstboot

`minimalrouter-firstboot` is ordered:

```text
before networking sshd router-applyd routerd
```

Nothing network-facing may start with cloned/default state.

Firstboot:

1. verifies/expands the ext4 root filesystem with `resize2fs`;
2. runs `router-setup collect` for WAN/LAN, optional PPPoE and Dashboard password;
3. applies the reviewed config offline to canonical state;
4. sets a separate recovery/root password: it is read twice without echo
   (`New password:` / `Retype password:`, the prompts the E2E harness waits for),
   must be at least 12 characters, and is hashed by `chpasswd -c sha512` from
   stdin; firstboot stops with an error if echo cannot be switched off;
5. generates unique SSH host keys and limits SSH logins to `root`;
6. restores `tty1` and `ttyS0` recovery gettys and adds `ttyS0` to `securetty`;
7. writes `/etc/minimalrouter/firstboot-complete`;
8. returns control to OpenRC so networking and MinimalRouter services may start.

Expected management endpoints:

```text
https://192.168.1.1:8443
ssh root@192.168.1.1
ttyS0 @ 115200
```

## E2E test — what “green Appliance ISO” means

`scripts/ci/iso-full-install.exp` and the surrounding workflow boot QEMU with:

- one blank 8 GiB VirtIO disk;
- a VirtIO WAN NIC and an emulated Intel e1000 LAN NIC, so the gate fails if the
  installed image stops coldplugging drivers that are not in the initramfs;
- serial stdio;
- a host-forward used for a **real** SSH login after install.

CI changes only the ISO boot-menu default to the existing serial entry so Expect
can drive the same production flasher.

The v0.1.6 gate proves:

- Golden checksum/gzip verification;
- safe VM disk auto-selection;
- raw image copy and reboot;
- installed `linux-lts` boot;
- firstboot completion over `ttyS0`;
- recovery root login on the installed `ttyS0` getty;
- real password-authenticated SSH login;
- LAN `192.168.1.1/24`;
- nftables trusted-LAN SSH accept rule;
- SSH TCP/22 listener;
- `sshd` enabled in OpenRC;
- BusyBox `crond` enabled in OpenRC and the executable 15-minute
  `/etc/periodic/15min/minimalrouter-logrotate` job, scheduled from
  `/etc/crontabs/root`, which the distribution installer writes (the two
  `CHECK_CROND_ENABLED` / `CHECK_LOGROTATE_JOB_OK` markers);
- effective `sshd` configuration allows `root` only;
- firstboot-complete marker and SQLite state DB;
- kernel and `/lib/modules/$(uname -r)` match;
- `routerd` service and readiness marker;
- Dashboard/API TCP/8443 readiness;
- valid main/community repositories for the pinned Alpine branch;
- cold boot of the installed disk with the ISO removed;
- proof that completed firstboot does not re-enter;
- `routerd` supervision recovery after a forced crash;
- warm reboot back to the same ready state;
- existing-install overwrite refusal;
- undersized-disk refusal before destructive writes.

`FULL_ISO_INSTALL_OK` is emitted only after every required marker succeeds.

The signed release workflow repeats this full install test against the release
ISO after firmware signing and before publication.

## Release artifacts

v0.1.6 release publication includes the production ISO and verification material:

```text
minimalrouter-0.1.6-amd64.iso
minimalrouter-0.1.6-amd64.iso.sha256
SHA256SUMS
```

The release also carries signed AMD64/ARM64 distributions and manifests, SPDX
SBOMs and GitHub attestations. The appliance inside the ISO is constructed from
the signed AMD64 distribution and contains the pinned `firmware-signing.pub`
trust anchor used by `router-update`.

## What CI does not prove

Do not turn automated evidence into a broader claim. v0.1.6 still needs separate
real evidence for:

- real ISP PPPoE authentication/reconnect behavior;
- physical NICs;
- installed-disk UEFI boot;
- external IPv4/IPv6 scans;
- thermals and sustained throughput;
- abrupt power-loss behavior;
- long unattended operation.

The installer ISO contains UEFI boot metadata, but the current Golden target disk
is MBR + ExtLinux and the full E2E target is SeaBIOS.

## Kernel modules and moving to a newer Alpine release

After the packages are installed, `packaging/alpine/prune-kernel-modules.sh`
removes kernel subsystems a headless router never loads (sound, media,
Bluetooth, NFC, InfiniBand, staging, IIO, large GPU drivers, KVM, unused
filesystems). It first proves from `modules.dep` that no kept module depends on
a removed one, then runs `depmod` and fails unless every module in
`minimalrouter.modules` and `kernel-modules.required` still resolves. The
builder then regenerates the initramfs from that same tree, so kernel,
initramfs and `/lib/modules` remain one validated set.

The Alpine release is pinned only in `packaging/alpine/alpine-release`;
`scripts/ci/alpine-release_test.sh` fails if anything else pins a release. To
move to a newer release run `sh scripts/alpine-bump.sh <version>`: it checks
every package, the installer ISO and the builder image first, then updates the
pin and the installers' supported branches. Installers always use the running
system's own release and never switch an existing appliance to another one.
The Appliance ISO workflow must pass before such a change is merged.

`check-kernel-security.sh` additionally requires Linux 7.3.9 or newer within the
7.3 branch, the baseline fixing CVE-2026-98432. It checks the
rootfs kernel and the distinct live ISO kernel without modifying the live
flasher or replacing individual kernel/initramfs/modloop components. Kernel
build evidence is retained with the image, and the full installation test
requires the booted installed kernel to pass the same check. A new kernel
branch requires an explicit review of the baseline rather than an unchecked
major-version comparison.

`check-openssh-security.sh` applies the same fail-closed rule to the
`openssh-server` package recorded in the finished rootfs archive's apk database.
Alpine's build has no PAM, and on musl an unpatched `sshd` accepted any
257–1024 byte password for an account whose shadow field is `*` (Alpine advisory
of 2026-11-05, OpenSSH 10.6p2). The floor is Alpine's `10.3_p1-r2`; another
upstream series fails the build until its floor is reviewed. Installed appliances
also limit SSH logins to `root`, which always carries a real password hash, so
the bypass has no account to reach even on an unpatched package.

## Future-agent checklist

Before changing the ISO architecture:

1. identify whether the failure is build, live flasher, firstboot, installed
   runtime or test harness;
2. do not add live package installation as a shortcut;
3. do not regenerate target initramfs from the live kernel;
4. keep one source of truth for kernel/modules inside the Golden image;
5. preserve safe disk auto-selection and reinstall guard;
6. preserve both VGA and `ttyS0` recovery;
7. preserve firstboot-before-networking ordering;
8. preserve signed release payload/trust anchor;
9. keep real SSH/serial/runtime assertions in E2E;
10. update this document and user install docs with any architecture change.

If a future design cannot satisfy these invariants, document the reason and add
equivalent or stronger safety/evidence before replacing them.

## Current checkout hardening — full CI validation required

These source changes preserve the Golden raw-copy invariant. The release path
still uses the already signed AMD64 distribution with `firmware-signing.pub`;
VERSION is included before signing, and the detached `release-manifest.json` is
embedded when repacking. Firstboot scripts are also taken from that distribution.
The ordinary Appliance ISO build may use development payloads; it does not
establish release provenance for an unsigned artifact.

All Alpine install/rootfs dependency lists select `dnsmasq-dnssec-nftset`
explicitly. The installer requires the standalone `nftset` compile-option token;
`no-nftset` is refused. Offline checks precede the install intent. Online
installation downloads only what is missing or cannot start, reaches the
repository before the install intent and validates the selected package's
executable before runtime replacement. The builder accepts APK metadata and keys only through the official
image's existing trust chain; the previous `--allow-untrusted` keyring bootstrap
has been removed. Alpine builder tags/repositories remain external mutable inputs;
this change is not a claim of bit-for-bit reproducible OS construction.

Firstboot completion requires a private root marker plus valid canonical setup,
configured root recovery credentials and SSH configuration. Networking/SSH depend
on successful firstboot rather than ordering alone. A corrupt completion marker
or interrupted installation/migration enters local recovery; exiting that shell
returns failure and restores local gettys. Startup admission keeps both router
daemons stopped while a maintenance journal exists. Finishing the full installer
establishes a durable complete baseline; it does not preserve application rollback
into an older OS integration generation. See `docs/WEB-UPDATE.md` for the version
floor, role table and full-install compatibility contract.

Both workflows invoke `scripts/ci/iso-validate.sh` against their exact production
ISO. It makes a separate serial-menu test ISO and requires full install, firstboot,
serial and actual SSH login, installed cold boot, routerd crash recovery, warm
reboot, existing-install refusal and undersized-disk refusal. Production ISO and
refused target disk hashes must remain unchanged. The signed release cannot
publish until the same gates succeed; validation logs and digests are uploaded.

Local Rust, shell/mock and packaging-parity tests are necessary but do not satisfy
this gate. Before merge/release, run the changed **Appliance ISO** workflow and
repeat the complete gate on the actual signed release ISO, retaining its digest,
build commit and logs. Earlier tests of the published v0.1.7 ISO (different source)
or a development distribution installed over its disk cannot prove this checkout's
new firstboot/fence/package behavior. Hardware and power-cut limits above remain.
