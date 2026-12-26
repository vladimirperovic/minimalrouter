# Current validation status

This is the short source of truth for what is proven today. Automated CI
evidence, lab evidence and real owner-Proxmox/ISP evidence are kept separate.
Per-release history is in [`CHANGELOG.md`](../CHANGELOG.md); older dated reports
are in the git history.

## Release line: v0.6.1 candidate

The [v0.6.1 candidate](releases/v0.6.1.md) fixes offline migration and
early PPPoE notifications during startup. Qualification of the
[published v0.6.0 release](https://github.com/vladimirperovic/minimalrouter/releases/tag/v0.6.0)
does not transfer. Before publication, run all [release checks](RELEASE_PROCESS.md)
on the final commit, including the full Appliance ISO workflow and the
unfiltered Lab using that ISO.

## Earlier v0.5.1 candidate

The v0.5.1 preparation contains the dashboard work merged on
2026-12-15, fixes in `routerd` and the bootstrap tools, a confined privileged
helper and the move to Alpine 3.25.1 with Linux 7.3.10. Release qualification
requires the exact-commit checks in [the release process](RELEASE_PROCESS.md), the
complete unfiltered Lab and the full install test against the signed release ISO.

### Local checks on 2026-12-21 and 2026-12-22

The working tree was based on `40b5553`. These results include uncommitted
changes and do not identify a releasable commit.

- The Rust workspace tests passed on Windows with the slow cases enabled (272
  passed) and on Alpine 3.25.1, x86-64 musl (307 passed). The opt-in capacity and
  performance tests were not run. Formatting and Clippy with warnings as errors
  passed on Windows with Rust 1.99.1.
- The Dashboard passed lint, type checking, production build, its unit tests and
  328 Chromium desktop tests, with 6 skipped.
- All packaging and installer tests passed on Alpine.

### QEMU installation and network lab on 2026-12-22

An ISO built from this working tree and signed with a throwaway lab key was
installed on a blank 8 GiB disk in QEMU. The router ran Alpine 3.25.1 with
`linux-lts` 7.3.10-0 against a lab PPPoE provider.

- The complete GitHub lab suite passed: 39 passed, none failed or skipped. It
  includes a scan of all 65,535 TCP ports on the WAN address, rollback of an
  unconfirmed change, killed daemons, PPPoE reconnects, a one-minute soak, a warm
  reboot and an abrupt reset. The regular workflow soaks for five minutes.
- Every thread of `router-applyd`, and dnsmasq, pppd, Squid and inadyn, ran with
  the reduced capabilities, no new privileges and the system-call filter. hostapd
  was checked in an earlier build on a simulated radio.
- From inside the confinement, attempts to change programs, init scripts, cron,
  SSH, doas, the trust key, the database, update slots or raw disks were refused.
  So were attempts to load a module, mount, change namespaces or create set-ID
  files, and to read the database, slots or raw disks. Reading `/etc/shadow` and
  the SSH host keys still works.
- Squid, QoS with CAKE and fq_codel, WireGuard, DNS activity, device pause, static
  leases and Dynamic DNS worked while confined. CAKE returned after a PPPoE
  reconnect. The WireGuard network reached the dashboard only while it was trusted.
  Dynamic DNS used a provider inside the lab.
- The `inadyn` package of Alpine 3.25 ended with an illegal instruction on every
  start, also outside the confinement. The image and installer checks now cover it.

- 500 hostile configurations sent to the API, repeated WAN link flaps, a kill of
  every daemon and a scan for crashes passed, as did three reboots and two power
  cuts. The API contracts, the frozen helper and the DNS flood were not run here:
  their safety check accepts only the GitHub lab.
- On an emulated ARM64 machine with Alpine 3.25.1, the confinement tests passed and
  `router-applyd` ran with the same limits.

### Upgrade from the published v0.5.0 on 2026-12-22

The published v0.5.0 ISO was installed in QEMU, configured with PPPoE, Squid and
QoS, and upgraded with a distribution signed by the lab key.

- The first installer stopped at `apk update`, which the router's own firewall
  blocks, after it had recorded the installation as started. The corrected one
  finished without Internet access, also over that interrupted installation.
- `apk upgrade` on v0.5.0 replaced the boot loader, and the router did not start
  again. After the v0.5.1 installer the same update to Linux 6.18.70 started, and so
  did a later move to Alpine 3.25.1 with Linux 7.3.10.
- The configuration was the same after each step. PPPoE, Squid, CAKE and the
  confinement were active.
- With the boot loader already replaced, the installer stopped and changed nothing.
- The first Appliance ISO run of the pull request failed its SSH check, because
  OpenSSH 10.6 prints `AllowUsers` with capitals. Logins were limited to `root` as
  intended, but the installer no longer recognized an operator's own policy. Both
  now ignore case, and a policy of the operator stayed unchanged on the router.

These results are not the exact-commit Appliance ISO and Lab workflows, and no
physical router, real provider or real Wi-Fi hardware was used.

## Published v0.5.0 evidence

v0.5.0 was published on 2026-12-13 with the unpublished v0.4.2 changes. Its
[signed release workflow](https://github.com/vladimirperovic/minimalrouter/actions/runs/49081863343)
passed, including the production boot of the release ISO.

### Local checks on 2026-12-12

The working tree was based on `28c7af3`. These results include uncommitted
changes and do not identify a releasable commit.

- Windows Rust tests with the slow cases enabled passed, including the
  90-second rollback, 3,000 API contract requests, all 38 MCP tools, competing
  saves, process exits around SQLite commit and interrupted firmware preparation.
  The truncated gzip regression failed before the fix. The memory and disk
  cases exercised SQLite allocation and page limits in isolated tests.
- The [capacity tests](DEVELOPMENT.md#local-reliability-and-capacity-tests)
  covered 500, 512 and 1,000 simulated devices, one million DNS records and
  300,000 filter entries. The inventory reports its 512-row activity limit.
  The larger test exercises stored counters, without certifying live forwarding
  for 1,000 clients. The first local 24-hour API run stopped after 35 minutes
  without a final result. It does not count as a completed soak.
- The Dashboard passed lint, type checking, production build, 107 unit tests,
  precompression and 298 Chromium desktop-project tests. The prior checkout
  also differed from 29 Windows screenshots. Compared on the same machine, 21
  of those captures matched byte for byte across the two builds. Reviewed and
  refreshed references cover the current UI and corrected fixture fields.
  A second run passed without updating references. Mobile Chromium passed 30
  targeted cases. The mobile demo passed in Chromium and WebKit.
- On an isolated QEMU appliance, local x86-64 musl test binaries ran as an
  unprivileged account. The selected engine, SQLite, interrupted update,
  device inventory and TLS/MCP regressions passed.

### QEMU installation and network scope

The available development ISO identified itself as **v0.4.2** from CI
commit `0e42e2c81e05c94e10cdf7ba0a580faa6facd554`. It was flashed to a
blank virtual disk, rebooted through firstboot and checked over serial, SSH
and HTTPS. The installed kernel was `6.18.65-0-lts`.

Separate Linux guests provided the PPPoE service, synthetic upstream DNS
and a LAN client. Checks covered a DHCP lease with gateway and DNS options,
local and forwarded IPv4 DNS, NAT across PPPoE, a WireGuard handshake and
a DNS query through the tunnel. An encrypted export was restored after a
hostname change. The DNS restore completed, the redacted configuration
matched apart from revision and timestamp, and routing still worked.

On a fresh disk overlay, the VM was stopped through QMP while a LAN address
change awaited confirmation. After cold boot the complete redacted API
configuration matched the previous revision, the pending change was gone
and management and firewall checks passed. This simulates an abrupt guest
stop. Physical storage failure, real ISP authentication and a signed v0.5.0
ISO remain untested.

## Historical v0.4.2 preparation evidence

Prepared 2026-11-15. The [archived release notes](https://github.com/vladimirperovic/minimalrouter/blob/28c7af3d389516f7f91377d19ae2e96b9213d6cd/docs/releases/v0.4.2.md) describe the
candidate. This includes the unpublished v0.4.1 preparation plus the HTTP,
SSH/logging, firmware-staging, service-state, PPPoE and login-limit audit fixes.
No v0.4.2 release has been published. Earlier green commits do not qualify the
final release commit.

Evidence collected during this preparation:

- Firmware staging candidate `d817f00` passed its 19 PR checks and the
  [Appliance ISO gate](https://github.com/vladimirperovic/minimalrouter/actions/runs/43648317082).
  This is evidence for that commit, not the later audit fixes or version bump.
- Targeted Windows regressions passed for PPPoE indirection, login-budget
  isolation and bounded manifest reads. The service-state race protections
  require Unix execution; Windows checks and Linux cross-compilation alone
  do not prove their runtime behavior.
- The earlier complete [QEMU Lab](https://github.com/vladimirperovic/minimalrouter/actions/runs/43647770627)
  failed: baseline networking and 3,000 API contracts passed, but nine chaos
  cases failed after fuzzing. Inspection found a harness restore using redacted
  credentials and ignoring restore errors. Snapshot-based restoration and a
  replay seed (`1794696162`) were added; they are not yet proof that every
  appliance failure is resolved. Six targeted Python harness regressions and
  the Rust speed-test request-body regression passed locally.

- Audit-fix commit `fe7a5e9` passed all 20 PR checks and its Appliance ISO gate.
  Linux CI executed the file-descriptor inode replacement and symlink/special-file
  regressions successfully.
- The complete [Lab replay on `c10a18b`](https://github.com/vladimirperovic/minimalrouter/actions/runs/43685930114)
  passed 3,000/3,000 contracts and all 17 chaos cases with no skipped cases,
  using seed `1794696162`. The subsequent
  [0.4.2 candidate Lab on `00b0ce8`](https://github.com/vladimirperovic/minimalrouter/actions/runs/43689319370)
  also passed. Both used their exact successful Appliance ISO artifacts.

The final architecture review added confirmation for WAN edits under
WireGuard-only management, constrained disabled tunnel cleanup and guarded
WireGuard text rendering. Narrower library dependency boundaries are documented
as follow-up work in `ARCHITECTURE.md`; the existing privileged IPC boundary is
preserved. Targeted local checks passed: five audit regressions, disabled-tunnel
cleanup, rejection of whitespace in keys, 502 configuration parity cases and
1,401 service parity cases with the two documented unsafe-text deviations.
Commit `02610c1` also passed the Rust/dashboard/fuzz/mutation checks, both
CodeQL language analyses, both secret scans and the
[Appliance ISO gate](https://github.com/vladimirperovic/minimalrouter/actions/runs/43696274245).
These results do not replace the complete Lab on the final merged commit.

Merged commit `5374e94` then passed CI, Appliance ISO, CodeQL, Secret scan,
Deep validation, Performance, Service supervision, parser fuzzing, safety
mutation tests and a complete QEMU Lab. The final candidate adds five changes
on top of it, so that evidence no longer qualifies the release commit:

- SSH is limited to `root` against the OpenSSH musl password bypass (Alpine
  advisory of 2026-11-05), and the rootfs build refuses an `openssh-server`
  below `10.3_p1-r2`. The `5374e94` image already shipped `10.3_p1-r2` with
  `linux-lts` 6.18.63, because the builder resolves current 3.24 packages.
- DNS Filter devices outside DNS protection (`adguard.exempt_devices`).
- The Golden image and installer ISO are built from Alpine 3.24.4.
- Dynamic DNS drift reporting (`resolved_ip`, `in_sync`) and a weekly forced
  update, ported from the unmerged Go change; the speed test with QoS enabled.
- Dashboard tooling, pinned Actions and the `mr-core` clippy cleanup (with
  `rustix` 1.1.6 for RUSTSEC-2026-0486).

Checked locally on Windows: the Rust workspace tests, `cargo fmt --check`, a
`-D warnings` x86_64-musl build, `cargo audit` (no advisories in 216 crates), the
firstboot, OpenSSH floor, kernel floor and installer shell tests (the
installer's NTFS-incompatible `0750` mode assertion skipped), the dashboard
type-check, lint, 95 unit tests, build and 269 chromium Playwright tests. The
exemption check previously crashed the DNS Filter page when the router sent
`device_profiles` as `null`; a regression test now covers it. The DDNS lookup
cache is unit-tested on Windows (interval, one lookup at a time, stale results
discarded on a hostname change, unsafe names never resolved) and the services
parity test applies the weekly forced update as a documented deviation; the
lookup against a real resolver on the appliance is not proven locally.

The first four changes, as PR #209 head `92bb18d`, passed all 25 PR checks,
its [Appliance ISO run](https://github.com/vladimirperovic/minimalrouter/actions/runs/43777712800)
and a complete [QEMU Lab](https://github.com/vladimirperovic/minimalrouter/actions/runs/43780236461):
suite 39/39, 3,000/3,000 API contracts and 17/17 chaos cases, none skipped.
The DDNS and QoS-page change came after it. None of this replaces the
exact-commit workflows and Lab.

Before publication, validate the final merged commit. All required PR workflows, parser fuzzing, safety mutation
tests, Appliance ISO and the unfiltered QEMU Lab must pass on that exact commit.
The signed release must then repeat full installation against its signed ISO.
No real ISP, physical NIC, power-cut or unattended-production validation is
claimed for this candidate.

## Historical v0.4.1 preparation evidence

Prepared 2026-10-31. The [changelog](../CHANGELOG.md) and
[finding-by-finding review](SECURITY-REVIEW-0.4.1.md) describe the changes.
No v0.4.0 tag was present when the public remote was fetched for this review.

Parser fuzzing and scheduled QEMU Lab coverage were added during preparation.
Targeted safety mutation coverage is also required. Fuzz campaign results
must be checked on the final candidate; a Windows
no-link harness type-check is not an ASan/libFuzzer run.

Local verification collected during preparation:

- The Rust workspace tests passed, including the HTTPS contract suite, MCP TLS
  integration, frozen Go fixtures and the added regressions. The explicit
  performance benchmark remains ignored in the ordinary unit-test run.
- The targeted mutation gate detected all 20 generated WG/IPC mutations locally;
  no missed, timeout or compiler-rejected mutations were reported.
- The HTTP overflow reproducer failed before the fix and all four HTTP tests
  (including the in-memory harness) passed afterwards.
- Clippy completed successfully with existing style warnings; formatting is
  checked separately. No blanket warning suppression or new -D warnings gate.
- Dashboard Vitest: 86 passed; dashboard production build and lint passed.
  The separate precompression test is blocked by Windows symlink privilege
  (EPERM); it remains mandatory in Linux CI.
- Linux musl workspace and test binaries cross-compiled with the installed Zig
  toolchain. This proves compilation, not Linux execution or ISO behavior.
- The Windows Git Bash installer check passed its first eight mock cases but
  exited nonzero later; no complete local packaging pass is claimed.

The initial sandbox refused TLS temporary-file operations; the Rust tests were
rerun with normal local filesystem/loopback access. These environment failures
were not bypassed by weakening production checks.

This preparation was not published as v0.4.1. Its local results do not qualify
the subsequent v0.4.2 candidate. No real-lab validation is claimed.

## Historical v0.4.0 preparation evidence

**Minimal Router OS v0.4.0 — Beta**, prepared 2026-10-30
([historical notes](https://github.com/vladimirperovic/minimalrouter/blob/3aae5c4fc3437d6c857dc4139c772392b0877609/docs/releases/v0.4.0.md)). All router executables are built from
the Rust workspace; the React/TypeScript dashboard remains the same application.
New Golden images use Alpine 3.24 and the Linux 6.18 series, with a mandatory
minimum of 6.18.56 for CVE-2026-98432. Both the live ISO kernel and the installed
kernel are checked. The actual image releases are recorded in BUILD-INFO.

### Qualification and evidence

Publication requires all seven release workflows plus the complete installed
QEMU Lab on the exact commit, then a successful Signed release workflow against
the signed production ISO. A previous green build or a filtered lab run is not
evidence for a later candidate. Resolve the published tag to its commit and
inspect [Actions](https://github.com/vladimirperovic/minimalrouter/actions)
for the final run results and retained artifacts.

Evidence collected while preparing this release:

- Candidate `b1861dd` passed the seven workflows and the earlier QEMU Lab.
  Its [Appliance ISO run](https://github.com/vladimirperovic/minimalrouter/actions/runs/40579436378)
  installed and booted `6.18.59-0-lts`, with firstboot, real SSH, service recovery
  and installer refusal checks.
- The later `b7968ec` validation branch added a canonical-metadata fix and
  stricter observers. Its seven release workflows passed. Its
  [Lab run](https://github.com/vladimirperovic/minimalrouter/actions/runs/40876109782)
  passed all 3,000 API contracts and reported 17 chaos passes, but failed the soak
  observer. The retained samples show the same daemon PID and increasing CPU
  ticks throughout; the unanchored process search could match its own SSH shell.
  The release fixes that observer, requires one anchored daemon identity with
  its process start time, and adds real Linux-process regressions. This earlier
  failed run is not accepted as release qualification.
- Candidate `eb790f6` passed all seven release workflows. Its
  [Lab run](https://github.com/vladimirperovic/minimalrouter/actions/runs/40987250444)
  passed all 3,000 API contracts and the soak, but the helper restart check
  accepted stale socket/readiness files before OpenRC started the replacement
  process. Inspection also found that the simultaneous-kill scenario could kill
  its own SSH shell and report success without restarting every service. Its
  17 reported chaos passes therefore do not establish a complete mass-kill
  recovery. This run is not accepted as release qualification.
  Restart checks now require a changed live PID/start-time identity, a listener
  owned by that replacement process, and a successful HTTPS readiness probe.
  The simultaneous-kill test checks all four identities, signals their exact
  PIDs, rejects dispatch failures, and retains before/after process evidence.
- The merged candidate `1c1a801`
  [passed the full Golden installation check](https://github.com/vladimirperovic/minimalrouter/actions/runs/40987439082),
  booting `6.18.59-0-lts` from disk with a `6.18.58-0-lts` live installer.
  Both exceed the enforced security floor. Its queued Lab was cancelled before
  execution so the observer fixes could be qualified together; it supplies no
  Lab evidence.
- Merged candidate `e6889cb` passed all seven release workflows. Its
  [Appliance ISO run](https://github.com/vladimirperovic/minimalrouter/actions/runs/40997439461)
  proved the full installation with live kernel `6.18.58-0-lts` and installed
  kernel `6.18.59-0-lts`. Its unfiltered
  [Lab run](https://github.com/vladimirperovic/minimalrouter/actions/runs/41000366814)
  passed all 39 baseline scenarios, all 3,000 distinct API contracts and the
  300-second soak with unchanged daemon identities. Chaos reported 16 passes:
  the simultaneous-kill check stopped before dispatch because BusyBox's
  `pgrep -x` did not find the full-path `dnsmasq` process. No four-daemon
  restart was attempted or proven. Review also found that inline memory
  observers could select their own SSH shell. The next candidate must include
  portable exact-name discovery, memory samples bound to live PID/start-time
  identities, Alpine regressions and a complete successful Lab.
  This failed Lab is not release qualification.
- Local Windows checks on the included Rust source passed formatting, all 118
  tests (including all 3,000 HTTPS API contract cases) and `make vet`'s Clippy
  command. Clippy emitted 110 warnings and no errors. Dashboard lint, 86 unit
  tests and the production build passed; its separate symlink regression could
  not create a Windows symlink and must pass on Linux CI.
- Kernel policy tests cover old, malformed and unsupported kernel releases,
  actual x86 boot headers, and refusal to accept missing installed-boot evidence.
- Five new native journal regressions pass, including four that reproduced a
  missing recovery version-floor check before its fix. Linux additionally runs
  nine persisted-filesystem regressions, with the complete selection repeated
  25 times alongside API operation-store recovery. Local release-mode API
  benchmarks produced nine valid samples; Linux CI must also execute the six
  real slot-state samples. Benchmark tests are deliberately selected separately
  from ordinary unit tests.

### Upgrade and remaining limits

Every v0.3.3-or-earlier appliance needs the full signed distribution installer
for the Rust bootstrap transition. It does not upgrade the existing Alpine
branch or kernel. Moving to the new Golden OS uses a blank replacement disk;
existing OS installations need a separate vendor kernel update and reboot.
See [installation](INSTALLATION.md#upgrading-to-v061).

The QEMU lab uses synthetic credentials, network namespaces and disposable
disks. It does not establish owner-ISP PPPoE compatibility, physical NIC
qualification, installed UEFI boot, external Internet scans, prolonged hardware
soak or real power-loss reliability. Earlier owner-appliance observations below
belong to the Go releases and are not Rust production validation.

## Previous release: v0.3.3

**Minimal Router OS v0.3.3 — Beta**, 2026-10-15
([release notes](https://github.com/vladimirperovic/minimalrouter/releases/tag/v0.3.3)). It closes a gap in the **Encrypted DNS,
VPN & proxy bypass** DNS filter category: the category now also blocks the
iCloud Private Relay CNAME target `mask.apple-dns.net`, the `mask-canary`
alias chain and Firefox's canary domain `use-application-dns.net`.

The bootstrap tools and installed integration files are unchanged since v0.3.1
(`scripts/ci/bootstrap-compatibility.sh`: `WEB_UPDATE_SUPPORTED=true`). v0.3.1
and v0.3.2 appliances take v0.3.3 as an ordinary signed dashboard update.

### CI evidence

The release requires every required workflow to pass on the merged changes,
including the Golden ISO blank-disk flash, reboot and firstboot E2E, followed by
the signed release workflow. This is CI evidence, not lab validation.

### Owner-appliance finding (2026-10-15, v0.3.2)

The owner's production appliance (Proxmox VM) was updated from v0.3.1 to v0.3.2
and reported healthy. With the bypass category on and DNS enforcement applied,
router DNS answered NXDOMAIN for `mask.icloud.com`, `mask-h2.icloud.com`,
`dns.apple.com` and the blocked adult domain. An iPhone still opened that domain
in Safari Private Browsing.

- The router's DNS activity showed two phones and a Mac querying
  `mask.apple-dns.net` directly after enforcement, and no query for
  `mask.icloud.com`.
- `mask.icloud.com` is a CNAME (TTL about 20,000 s) to `mask.apple-dns.net`
  (TTL 120 s), and the upstream list does not contain the target.
- The Mac's unified log showed mDNSResponder opening its Oblivious DoH
  connection to `mask.icloud.com:443` from cached, unexpired records.

A follow-up check resolved the CNAME chains of about 2,000 resolver, relay and
VPN names and asked the router for every hop; see
[`DNS_FILTER.md`](DNS_FILTER.md). The same check confirmed that DNS-over-HTTPS
sent straight to `1.1.1.1`, `8.8.8.8`, `9.9.9.9` and `94.140.14.14` still
answers from the LAN.

Whether Safari Private Browsing falls back to router DNS once the relay is
unreachable has **not yet been verified** on a device. No v0.3.3 lab, ISP or
physical-hardware evidence has been collected yet, and no signed A/B dashboard
update to v0.3.3 has been performed on an appliance yet.

## Previous release: v0.3.2

**Minimal Router OS v0.3.2 — Beta**, published 2026-10-15. It fixes the findings of the v0.3.1
Hyper-V live test listed below and adds the **Encrypted DNS, VPN & proxy
bypass** DNS filter category. **Force all devices through router DNS** now also
blocks DNS-over-QUIC (UDP 853).

The bootstrap tools and installed integration files are unchanged since v0.3.1
(`scripts/ci/bootstrap-compatibility.sh`: `WEB_UPDATE_SUPPORTED=true`). v0.3.1
appliances take v0.3.2 as an ordinary signed dashboard update.

### CI evidence

The release requires every required workflow to pass on the merged changes,
including the Golden ISO blank-disk flash, reboot and firstboot E2E, followed by
the signed release workflow. This is CI evidence, not lab validation.

### Owner-appliance finding (2026-10-15)

On a production v0.3.1 appliance (Proxmox VM), a domain blocked by the adult
category opened in Safari Private Browsing on macOS 27, on a Mac without
iCloud+. The router answered NXDOMAIN and never saw the page's own lookup.
The Mac's unified log showed WebKit's private-session queries going to an
mDNSResponder Oblivious DoH service through Apple's relay. Normal-session
queries used router DNS.

The new category returns NXDOMAIN for `mask.icloud.com`/`mask-h2.icloud.com`.
Whether that makes Safari fall back to router DNS has **not yet been verified**
on a device.

No v0.3.2 lab, ISP or physical-hardware evidence has been collected. The owner's
v0.3.1 production appliance was updated to v0.3.2 (finding above).

## Earlier release: v0.3.1

**Minimal Router OS v0.3.1 — Beta**, published 2026-10-14. It fixed what a live test of v0.3.0
found, added the **Force all devices through router DNS** switch and the
narrow-screen dashboard layouts.

v0.3.1 changed `router-recovery` and `router-setup`, so v0.3.0 and earlier
appliances take it once through the signed full distribution installer; the
dashboard updater refuses that transition by design (see
[`WEB-UPDATE.md`](WEB-UPDATE.md)).

### CI evidence

Every required workflow passed for the release, including the signed release
workflow and **Build, flash and boot minimalrouter golden ISO**, whose blank-disk
flash uses an emulated e1000 LAN port. This is CI evidence, not lab validation.

### Hyper-V lab evidence (2026-10-14)

Windows 11 Hyper-V, Gen 1 (BIOS) VMs with 2 vCPU and 2 GiB, a simulated PPPoE
ISP VM and a LAN client VM. Hyper-V is **not** a qualified platform, and none of
this is physical-router, real-ISP or Proxmox evidence.

Release and upgrade:

- all published assets match `SHA256SUMS`; the tag carries a good signature
  from the release signing key;
- full signed installer on an existing v0.3.0-line appliance: preflight refuses a
  tampered web file, binary, manifest or key; the upgrade keeps the configuration
  byte-identical and all snapshots, and installs the firmware trust key;
- downgrade to v0.3.0 refused by preflight and by `install.sh`;
- the dashboard refuses downgrade, same-version, tampered-signature, wrong-
  architecture and corrupt uploads without leaving a staged slot.

Fresh install from the v0.3.1 ISO:

- serial `boot:` prompt and installer; invalid disk paths, the CD-ROM and a
  shell-injection attempt rejected; lowercase `erase` cancels with the disk
  untouched; the ISO refuses an occupied disk;
- Hyper-V NICs found without manual steps; PPPoE discovery picks the WAN; Enter
  alone does not accept a PPPoE-based suggestion; short or mismatched Dashboard
  passwords rejected;
- encrypted backup from the old appliance restored onto the fresh install.

Function, resilience and security:

- DNS filter with 516,295 domains applied in about 4 s; WAN MTU, upstream DNS,
  device-profile and domain changes all applied without rollback; DNS
  enforcement blocks other resolvers and DNS-over-TLS; device pause survives a
  power cut; DNS risk alerts raised for gambling and adult lookups;
- Internet-only outage recorded with cause `internet`, PPPoE loss with cause
  `pppoe_link`; auto-recovery after 3 minutes; a 2-hour clock step leaves
  snapshots and gateway history correctly ordered;
- unconfirmed trusted-network change rolled back after 90 s; self-lockout and
  WAN exposure changes refused; port forwards only through WireGuard;
- hard power-off: journal replay, healthy again in about 75 s with all state
  intact; `kill -9` of `routerd`/`router-applyd` recovered in about 1 s;
  conntrack table full (131,072) with the API still responsive; at 97 % and
  100 % disk usage routing, DHCP and DNS continue and configuration writes are
  refused;
- WAN scan: all 65,535 TCP ports filtered, no ICMP reply; LAN: TCP 22/53/8443
  and UDP 53/67 only; TLS 1.0/1.1 refused; sessions, CSRF, Origin and Host checks,
  login rate limiting, TOTP with replay protection, password change and the
  `router-recovery reset-auth` path all behave as documented;
- measured through PPPoE + NAT + firewall: about 0.78 Gbit/s upload and
  1.07 Gbit/s download; CAKE QoS held 96.5/19.3 Mbit/s at a 100/20 setting;
  24,000 DNS queries in 19 s without a timeout.

Findings from this test that v0.3.2 fixes: sign-in
refused at ≥90 % disk, WireGuard peers unable to sign in with the default trusted
networks, an off-centre confirmation dialog, a stale `/etc/minimalrouter/VERSION`
after the full installer, and a misleading DNS risk message while lists download.
Three findings needed a release with the full installer. Firstboot now requires a
recovery/SSH root password of 12 characters, and v0.5.1 orders the audit log by
insertion instead of wall-clock time. Still open: killed service supervisors leave
orphans that an OpenRC restart cannot clear.

An earlier Hyper-V run on 2026-10-13 established the v0.3.0 findings that v0.3.1
fixed.

No v0.3.1 owner-Proxmox, ISP or physical-hardware evidence has been collected,
and no signed A/B dashboard update to a newer release has been performed on an
appliance yet.

## Golden Appliance ISO: automated evidence

The `Appliance ISO` workflow boots the production ISO and proves, on every
candidate:

- the Golden image checksum and gzip integrity; the flasher starts by itself;
- one clearly virtual QEMU disk is auto-selected and raw-copied (8 GiB VirtIO);
- the VM boots the installed `linux-lts` appliance and loads non-VirtIO NIC
  drivers (e1000 LAN);
- firstboot completes over `ttyS0`; serial root login and a real
  password-authenticated SSH login work;
- LAN `192.168.1.1/24`, the trusted-LAN SSH rule, `routerd` readiness and the
  Dashboard listener on TCP/8443;
- installed cold boot without the ISO, no firstboot re-entry, supervised
  recovery of a forced `routerd` crash, warm reboot to the same ready state;
- an existing installation is refused, and an undersized 4 GiB target is rejected
  before any destructive write.

The fully exercised installed-disk target is AMD64, QEMU/KVM, SeaBIOS, MBR +
ExtLinux, an 8 GiB VirtIO disk and a serial-driven E2E. The ISO carries UEFI boot
metadata, but the installed Golden disk is **not** qualified for UEFI.

## Real Proxmox evidence (2026-08-01)

A controlled owner-Proxmox pilot carried real Internet traffic through Minimal
Router for about 27 minutes and then returned to pfSense.

| Test | Minimal Router | pfSense |
|---|---:|---:|
| Download | **570 Mbps** | 543 Mbps |
| Upload | **327 Mbps** | 318 Mbps |
| Packet loss (600 packets) | **0%** | **0%** |
| Ping 1.1.1.1 | 2.77 ms | **1.94 ms** |
| Ping 8.8.8.8 | 8.54 ms | **7.61 ms** |
| DNS (200 queries) | **12.65 ms, 200/200** | 13.00 ms, 200/200 |
| RAM after test | **172 MB** | — |

Real PPPoE and forwarding, an external phone WireGuard handshake, Dashboard
access through WireGuard and the pfSense fallback (about 93 s) all passed. The
`linux-virt` guest lacked the PPPoE module; `linux-lts` provided it, which is why
the appliance standardises on `linux-lts`. MinimalRouter-managed No-IP and later
public-IP propagation still need a real-provider rerun.

## Isolated Proxmox lab evidence (2026-08-06 and 2026-08-08)

- PPPoE CHAP and PAP negotiation, private/CGNAT WAN address with safe local
  egress, and reboot with PPPoE session recovery: **PASS**.
- Torture scenarios 18–25: WireGuard recovery after an endpoint blackhole,
  extra-LAN isolation, full reboot recovery, `routerd` + `router-applyd` crash
  recovery, transaction fault-hook power-loss phases, signed update with
  rollback, and an interrupted activation cold-booting to last-good: **PASS**.

## Automated validation outside the ISO path

Repository workflows cover the Rust format, warning-free build, workspace tests,
clippy, dependency-advisory and secret scans, CodeQL, frontend lint/unit/build/Playwright, clean Alpine install and
update/rollback, transaction crash/recovery, ARM64 QEMU smoke tests, an isolated
WAN-router-LAN network lab, storage pressure, appliance health, service
supervision and control-plane benchmarks. They do not replace real ISP, NIC,
thermal, power-loss or endurance validation.

## Remaining gates before unattended production use

1. install the current Golden ISO from blank disk on owner Proxmox and repeat the
   real WAN cutover;
2. repeated guest/host cold boots with stable WAN/LAN mapping;
3. repeated real PPPoE disconnect/reconnect and reboot recovery;
4. MinimalRouter-managed No-IP update and a later public-IP change;
5. WireGuard recovery after real PPPoE reconnect and reboot;
6. timed device-pause expiry on a real LAN client;
7. encrypted backup restore into a fresh VM on the target platform;
8. external IPv4/IPv6 scanning from the real Internet;
9. full-disk, inode, read-only-filesystem and abrupt-power tests on the target
   platform;
10. sustained throughput, packet rate, latency/loss and thermal measurements;
11. installed-disk UEFI qualification if UEFI is to be supported;
12. at least seven days of stable unattended operation;
13. an independent focused security review.

Items 7–9 have Hyper-V lab evidence (above), which does not substitute for the
target platform.

## Recommendation

v0.3.1 is suitable for a **controlled Proxmox pilot** with noVNC or serial
recovery and a known-good router ready for rollback. It is not an unattended
pfSense/OpenWrt replacement until the gates above pass.

Detailed procedures: [`GOLDEN-IMAGE.md`](GOLDEN-IMAGE.md),
[`INSTALLATION.md`](INSTALLATION.md), [`FAILURE_SCENARIOS.md`](FAILURE_SCENARIOS.md),
[`RECOVERY.md`](RECOVERY.md).
