# Security policy

Minimal Router OS is a network security boundary. Security defects can affect
every device behind the router, so the project treats secure defaults, least
privilege, recovery, and honest limitation reporting as core requirements.

The current candidate is **Beta v0.6.0**, not yet published. It is intended for controlled
pilots with console access and a known-good rollback router. No version is
supported as an unattended production firewall unless a future release
explicitly states that it has reached that level and publishes the corresponding
validation evidence.

## Supported versions

There is no stable/LTS supported release yet.

| Version | Security support |
|---|---|
| `v0.6.0` Beta candidate | Unpublished development line; best-effort security fixes; controlled pilots only; no SLA |
| `v0.5.0` Beta | Latest published release; fixes arrive in the next version; controlled pilots only; no SLA |
| `main` | Active development; may contain unreleased changes |
| Unofficial forks or modified images | Not supported by this project |

Security fixes may require incompatible configuration, update, or installation
changes while the project remains in Beta.

## Reporting a vulnerability

Do not disclose a vulnerability in a public issue, discussion, pull request,
commit message, screenshot, or log attachment.

Preferred reporting method:

1. Use GitHub's **Report a vulnerability** / private security advisory feature
   for this repository.
2. Include the affected commit or version, impact, reproduction steps, and a
   minimal proof of concept.
3. Remove real credentials, keys, public IP addresses, hostnames, MAC addresses,
   device names, and private network inventory.
4. State whether the issue is exploitable from WAN, LAN, an authenticated admin
   session, local console, or only after root access.

When private vulnerability reporting is unavailable, open a public issue that
contains only a request for private contact. Do not include technical details.

The maintainer will acknowledge reports when practical, assess severity, prepare
a fix, and coordinate disclosure. There is currently no guaranteed response or
remediation time.

## Security objectives

The project aims to:

- deny unsolicited WAN traffic by default;
- keep management unavailable directly from WAN;
- require WireGuard before remote management outside trusted local networks;
- keep packet forwarding in the Linux kernel rather than the web application;
- separate the unprivileged management process from privileged network changes;
- validate configuration at multiple trust boundaries;
- generate deterministic service configuration rather than executing arbitrary
  shell fragments;
- journal privileged intent before side effects and persist a validated result
  afterward;
- make ambiguous outcomes block later mutations instead of guessing commit or
  rollback;
- snapshot and roll back disruptive changes;
- avoid default credentials and require administrator/recovery passwords during
  setup (firstboot refuses a recovery password shorter than 12 characters);
- generate unique SSH host keys on first boot rather than cloning image-wide identity;
- redact secrets from normal API responses, logs, diagnostics, audit events, and
  aggregate health telemetry;
- keep optional network-facing features disabled until explicitly configured;
- bound local logs and histories so appliance storage is treated as finite;
- reject durable mutations when critical storage pressure means their evidence
  cannot be safely persisted;
- fail closed when a feature, state record, or required runtime adapter is unavailable.

These are design objectives and tested properties in specific environments, not
a guarantee that the software contains no vulnerabilities.

## Trust boundaries

| Component or zone | Trust assumption | Security expectation |
|---|---|---|
| WAN | Untrusted | Default deny; no web or SSH management |
| LAN clients | Partially trusted | Only required DHCP, DNS, ICMP, and authenticated management paths |
| Admin browser | Authenticated but exposed to hostile web content | HTTPS, secure cookies, same-origin checks, CSRF protection, bounded sessions |
| `routerd` | Network-facing and potentially compromisable | Runs unprivileged; no arbitrary command execution or direct service-file writes; blocks mutations after ambiguous privileged outcomes or critical storage pressure |
| `router-applyd` | Highly privileged local helper | No network listener; typed, bounded, allowlisted operations over a protected Unix socket; durable intent/result records and fail-closed replay |
| SQLite state | Sensitive canonical state | Restrictive ownership, transactions, bounded access, secret-aware exports, canonical source for reconciliation |
| Helper journals | Sensitive recovery metadata | Restrictive ownership, structural validation, hashes, atomic replacement, never treated as authoritative over SQLite canonical state |
| Health telemetry | Read-only operational metadata | Authenticated only; no credentials/private keys; unknown evidence is not promoted to healthy; no automatic remediation |
| Build and release pipeline | High trust | Pinned dependencies, CI/security checks, SSH-signed tags, Ed25519 firmware manifests, tested Golden ISO, checksums and attestations |

## Secure defaults

The default and first-run configuration is intended to provide:

- WAN input policy `drop`;
- stateful firewalling and NAT only where generated policy permits it;
- management HTTPS on the selected LAN address, not on WAN, and accepted by the
  firewall only from the IPv4 members of `trusted_networks`, with a per-source
  limit on new connections. New connections from any other source are dropped
  before they reach `routerd`;
- password-protected SSH recovery enabled only after firstboot and permitted by
  generated policy only from the IPv4 members of `trusted_networks` on the LAN
  (and WireGuard) interface, never by a WAN accept rule. The accept is followed by
  an unconditional drop of new tcp/22 on the same interface, ahead of any custom
  firewall rule, so a custom input rule (tcp/22 or any protocol) cannot widen SSH
  beyond those networks. There is deliberately no
  packet-level rate limit on new SSH connections, because scripted administration
  opens one connection per command; `sshd` is configured with `MaxAuthTries 4`,
  `LoginGraceTime 30` and `PerSourceMaxStartups 4` and keeps OpenSSH's default
  global `MaxStartups` and its default per-source penalties. With no IPv4 trusted
  network, SSH is closed;
- UPnP, plaintext management, Cloudflare integrations, Wi-Fi AP, Squid, QoS, and
  WireGuard disabled until explicitly configured;
- IPv6 disabled and blocked until it has policy parity with IPv4;
- no WAN port forwards in the current secure appliance profile;
- DNS and DHCP bound to the selected LAN interface;
- unique per-device TLS/SSH material rather than image-wide private keys;
- no shipped administrator or recovery password.

## Golden ISO installation boundary

The v0.6.0 Golden ISO is part of the security boundary.

- The user VM is a flasher target, not a package/build host.
- The live flasher verifies the embedded Golden image before writing it.
- It may automatically erase only a single clearly virtual QEMU/Proxmox disk;
  ambiguous layouts require exact target selection and `ERASE` confirmation.
- Existing MinimalRouter markers stop reinstall before overwrite.
- The live flasher does not run `apk`, `setup-disk`, `mkinitfs`, target chroots or
  the MinimalRouter distribution installer.
- Firstboot runs before networking, SSH or MinimalRouter services and creates the
  unique router identity and credentials.
- Release ISOs are built from the already signed AMD64 release distribution and
  are required to contain `firmware-signing.pub`.
- The release workflow performs a blank-disk QEMU flash/reboot/firstboot/serial/
  SSH/runtime test, then cold-boot, supervision-recovery, warm-reboot and
  destructive installer-safety checks before publishing the ISO.

See [`docs/GOLDEN-IMAGE.md`](docs/GOLDEN-IMAGE.md) and
[`docs/RELEASE_SECURITY.md`](docs/RELEASE_SECURITY.md).

## Authentication and browser security

The management plane uses:

- Argon2id password hashing with random salts;
- server-side opaque sessions;
- `Secure`, `HttpOnly`, and `SameSite=Strict` cookies in production;
- idle and absolute session expiration;
- per-source and global login rate limiting;
- a limit on password checks inside a session: after 5 wrong passwords in a
  minute, password changes, TOTP changes and backup export or preview answer 429,
  so a stolen session cannot be used to guess the password;
- CSRF tokens for state-changing browser requests;
- same-origin checks, and a JSON content-type check on request bodies: a request
  whose `Content-Type` is present and not `application/json` is refused, while an
  absent `Content-Type` is accepted, so the content type is not a CSRF defence;
  the CSRF token stays mandatory for every state-changing request;
- optional TOTP two-factor authentication. Each code works once, also across a
  restart, and 20 wrong codes in an hour block further codes until the hour ends
  or the password changes. Reaching that limit takes the correct password;
- session revocation after password or TOTP changes;
- restrictive security headers and host/destination validation;
- source-network gating: the administrative Web UI/API accepts requests only from
  peers in `trusted_networks`; a loopback peer also passes this source gate. The
  check uses the real TCP peer address, never forwarded headers, and is a first
  gate before authentication, never a replacement for it. Separately,
  `routerd` serves only requests addressed to the active LAN or WireGuard
  management address (and a matching host name), so a request to a loopback
  destination is answered with 404. Validation refuses an empty
  `trusted_networks` list, and applying a change that would remove the caller's
  own source network is rejected to prevent operator lockout. WireGuard clients are
  trusted only when the tunnel network is listed explicitly; WireGuard-only
  management is refused unless it is, because nobody could reach it afterwards.

Authentication errors should not reveal whether a password, session, or TOTP
component was specifically correct.

## Privileged operations

API handlers and the UI must never:

- execute user-controlled text through a shell;
- accept arbitrary command names, arguments, service names, or file paths;
- write Linux service configuration directly;
- load a caller-supplied nftables program;
- restart arbitrary services;
- treat AI-generated output as trusted administrator authority.

All configuration changes must follow the typed pipeline:

```text
input → validation → model → generation → preflight → snapshot
      → durable intent → apply → verification → durable result
      → SQLite canonical commit or verified rollback
      → helper last-good acknowledgement
```

For disruptive changes, runtime confirmation and durable commit are separate:

1. `CONFIRM` verifies that the candidate management path and runtime are active.
2. `routerd` commits the exact candidate revision to SQLite.
3. `COMMIT_CONFIRMED` verifies runtime again, records helper `last-good`, and
   clears pending state.

An incomplete privileged intent, unreadable journal, contradictory RPC outcome,
unverified rollback, or failed helper acknowledgement produces
`RecoveryRequired`. Ordinary mutations remain blocked until typed canonical
`RECONCILE` applies and verifies the SQLite configuration. Unknown state must not
be converted into a successful rollback or commit.

Transport retries for one logical operation reuse the same transaction ID so the
helper can replay its idempotent result. A later explicit retry after a recorded
final helper storage failure uses a fresh ID so the failure is not permanently
cached.

`router-applyd` runs as root because it configures interfaces, firewall rules,
sysctls and system services. Its authority is reduced at the application
boundary, and before it accepts a request it gives up the rights it does not
need. The services it starts (dnsmasq, pppd, hostapd, inadyn and Squid) inherit
the same limits:

- **Files (Landlock).** Only the paths listed in `applyd/confine.rs` can be
  changed: helper state, generated service configuration, service caches and
  logs, `/run`, `/tmp`, network sysctls, OpenRC's control groups and a few device
  nodes. Programs, init scripts, cron, SSH keys, doas rules, the firmware trust
  anchor, update slots, the canonical database and raw disks cannot. Outside those
  paths only programs, libraries, `/etc`, `/proc` and `/sys` can be read, so the
  database, update slots, raw disks, `/root` and `/boot` stay unreadable.
- **System calls (seccomp).** No kernel modules, mounts, namespaces, BPF,
  io_uring, kexec or debugging of other processes, no set-ID files, and only
  UNIX, IPv4, IPv6, netlink, packet and PPP sockets.
- **Capabilities.** Eleven remain; `CAP_SYS_ADMIN`, `CAP_SYS_MODULE`,
  `CAP_SYS_PTRACE`, `CAP_SYS_RAWIO` and `CAP_MKNOD` are not among them.

If a limit cannot be applied, the helper refuses to start. The one exception is a
kernel without Landlock 3 (Linux 6.2): the helper logs a warning and keeps the
other two.

This contains a compromised service; it does not make root harmless. A process
inside still controls the network configuration, can signal other processes, can
change OpenRC's runtime state in `/run/openrc`, can change the owner or mode of
existing files, which Landlock does not cover, and can read all of `/etc`,
including the password hashes in `/etc/shadow` and the SSH host keys. `routerd` is unprivileged but
not confined this way, because it starts its three allowlisted commands through
`doas`.

## Privileged persistence rules

PPPoE passwords beginning with `@/` are refused at configuration admission and
generation because pppd interprets that prefix as a secret-file reference even
inside quotes. Such credentials must be changed at the provider before use.
DHCP lease and DDNS cache ownership/mode repair uses checked open descriptors,
not path-based changes after a separate check. Symlinks, special files and
multiply linked state files are refused; recovery remains fail-closed.
Firmware manifests are opened without following Unix symlinks and limited to
1 MiB at the privileged read boundary, including a bounded read if they grow.

Firmware staging directories are created atomically with mode `0700` and stay
private until the copied payload passes signature, hash, architecture and runtime
layout checks. Only verified content becomes readable with the published slot's
`0755` directory mode. Failed staging removes the private temporary tree.
On Unix, firmware hashing and copying open each path component relative to a
pinned directory descriptor, reject symlinks (including ancestor directories),
and check the opened file is regular. Nonblocking opens reject FIFO substitutions
without waiting for a writer. Each file is capped at 256 MiB, matching the
management plane's expanded release limit; reads also reject size changes.
Operator-supplied source paths must therefore use real directories rather than
symlink aliases. Full-install baseline copies remain private until their copied
inventory has been checked as well.

The helper's transaction journal, pending-confirmation state, and `last-good`
configuration are security-sensitive recovery metadata.

- The transaction intent must be durably written before side effects.
- Completed results must include a matching request fingerprint, valid
  timestamps, a matching response ID, and a valid non-contradictory outcome.
- Pending-confirmation state must validate and its hash must match the complete
  configuration.
- Corrupt, valid-but-empty, unreadable, or incomplete records fail closed.
- Helper `last-good` must not advance before SQLite canonical commit.
- Only `RECONCILE` may supersede unresolved journal state. `router-applyd`
  re-validates and regenerates whatever configuration it is given, and applies
  only artifacts it generated itself, so it bounds *what kind* of configuration
  can be applied (a valid one, never arbitrary commands or files). It cannot
  verify that the configuration is the SQLite canonical one: it trusts `routerd`
  to decide *which* valid configuration is canonical, and `RECONCILE` is applied
  without the confirmation window.
- Recovery metadata must use restrictive permissions and atomic file replacement.

## Storage exhaustion and bounded persistence

The appliance treats storage exhaustion as a safety boundary rather than a
normal application error.

- The canonical data filesystem is Warning at 80% used and Critical at 90% used.
- At Critical pressure, management operations that require durable state return
  HTTP 507 before mutation instead of applying runtime changes that cannot be
  safely recorded. Sign-in, sign-out, backup export and previews stay available
  so the operator can see the pressure; on a completely full disk the login
  rate-limit counter cannot be stored and sign-in is refused.
- Recovery mutations are not exempt: recovery must not claim success unless its
  durable evidence can be stored.
- Existing forwarding, nftables, PPPoE, DHCP/DNS, and WireGuard runtime are not
  automatically restarted or torn down merely because disk pressure is high.
- Read-only status, verification/preview paths, and encrypted backup export stay
  available where they do not require a new durable appliance mutation.
- Gateway sampling history is nonessential and is shed under Critical pressure;
  live probing and the in-memory gateway summary continue.
- Configuration revisions, snapshots, audit events, gateway history, SQLite WAL
  growth, and router service logs are bounded by explicit retention/rotation policy.
- Each service log call is one line: control characters in logged text are
  escaped, so a request path cannot forge a line, and a line is capped at 2 KiB.
  Log lines for unauthenticated requests are rate-limited per source and in
  total, with a single suppression line per window, and echo a short path only.
- The installers enable BusyBox `crond` and a 15-minute job that checks the four
  service logs against their 1 MiB limit (four compressed generations are kept).
  The job arrives with the full installer or a new Golden image; an A/B web update
  does not install it.

A full disk, inode exhaustion, or a read-only filesystem can still create failure
modes beyond percentage-based pressure detection. Those remain destructive
target-appliance release gates and must not be inferred from unit tests alone.

## Aggregate health telemetry

`GET /api/v1/health` is an authenticated, read-only operational summary. It
aggregates recovery state, storage, memory, conntrack, time synchronization,
WAN/gateway quality, supervised process state, the apply socket, configured
DNS/DHCP and PPPoE services, configured WireGuard interface state, signed-update
state, and the age of the last recorded successful encrypted backup export.

Security rules for health telemetry:

- it does not return PPPoE passwords, administrator credentials, session secrets,
  TOTP secrets, WireGuard private/preshared keys, provider tokens, backup
  payloads, packet captures, or raw private configuration;
- it does not execute remediation, restart services, reconnect PPPoE, rewrite
  firewall rules, or modify canonical state;
- missing or unreliable evidence remains `Unknown` rather than being silently
  reported as `Healthy`;
- `Recovery required` has higher severity than normal resource-health signals;
- it uses the same authenticated session and response-security boundary as other
  protected management APIs.

## Secret handling

Never commit or publish:

- PPPoE usernames or passwords;
- administrator passwords or hashes;
- session identifiers or CSRF tokens;
- WireGuard private or preshared keys;
- Cloudflare or other provider tokens;
- Wi-Fi or Squid passwords;
- encrypted-backup passwords or plaintext backups;
- runtime SQLite databases, configuration files, journals, or snapshots;
- real pfSense XML exports;
- packet captures containing private traffic;
- screenshots or logs containing public IPs, hostnames, MAC addresses, device
  names, QR codes, or network inventory.

Runtime state belongs under the appliance data directory and must not be stored
in the source repository.

If a secret is committed, removing the latest file is not sufficient. Rotate the
secret. If the repository also contains private pull requests, issues, workflow
logs, or artifacts, rewriting Git history may still be insufficient for safe
publication. Preserve that repository privately and publish from a brand-new,
reviewed repository instead.

## Backups and diagnostics

Backup exports can contain credentials and private keys. They must be encrypted,
handled as secrets, and never attached to public issues.

Diagnostics and logs should be metadata-focused and redacted. A bug report
should include only the minimum information required to reproduce the issue.

## AI and MCP boundary

AI output is untrusted input. A prompt injection or compromised client must not
become router administrator authority by default.

- MCP access is read-only unless the operator deliberately enables an
  administrator mode.
- State-changing API requests still require normal authorization and validation.
- Configuration returned to tools must redact secrets.
- The MCP process must not listen on WAN.
- Unattended administrator-mode AI control is not a supported secure deployment.

## Supply-chain security

The public repository uses:

- a committed `Cargo.lock` with every build run with `--locked`, and a
  RustSec advisory scan (`cargo audit`) in CI;
- all `unsafe` code confined to one audited module and rejected elsewhere by
  the compiler and by a CI check;
- a locked frontend dependency graph;
- CI for tests, warning-free builds, linting, production builds, repository hygiene,
  clean Alpine installation and Golden ISO E2E installation;
- CodeQL analysis;
- Dependabot update pull requests;
- current-tree and full-history secret scanning;
- SSH-signed annotated release tags;
- Ed25519-signed firmware/update manifests with a pinned appliance trust anchor;
- SHA-256 release checksums;
- SPDX SBOMs and GitHub attestations;
- a release Golden ISO built from the already signed AMD64 payload and tested
  from blank disk before publication.

A CI pass does not replace code review, threat analysis, hardware testing, or
external security assessment.

## Out-of-scope or incomplete protections

The current project does not claim complete protection against:

- persistent physical access;
- compromised firmware, bootloader, hypervisor, kernel, or root account;
- malicious hardware;
- denial of service that saturates the WAN link;
- traffic analysis by the ISP;
- LAN Layer-2 attacks such as rogue DHCP or ARP spoofing;
- unsupported IPv6 traffic, VLAN topologies, multi-WAN, or high availability;
- supply-chain compromise outside the project's verified build inputs;
- weak administrator operational practices, including a weak recovery/SSH root
  password: firstboot refuses one shorter than 12 characters but enforces no
  other strength rule, and a later `passwd` is not checked at all;
- undiscovered implementation defects.

Disk encryption, Secure Boot enforcement, owner-qualified recovery media,
production update rollback qualification, system-call and file confinement of
`routerd`, full installed-disk UEFI qualification and independent penetration testing remain
release work.

## Public repository release gates

Before a private development tree is published as a new public repository:

- preserve the complete original development repository as a private archive;
- export only the reviewed source tree into a brand-new repository with one root
  commit and no inherited pull requests, issues, tags, workflow logs, or artifacts;
- rotate every credential that appeared in private history or metadata;
- verify that no runtime state, internal handoff material, private remote URL, or
  real network inventory is present;
- pass a current-tree and full-history secret scan;
- pass repository-hygiene checks, Rust tests, clippy, dashboard lint/build,
  CodeQL, and a clean Alpine installation test on the exact release commit;
- review the rendered README, license, support policy, contribution guide,
  security policy, and comparison claims;
- keep the new repository private until all checks pass and the owner explicitly
  approves the separate visibility change.

The maintainer procedure is documented in
[`docs/RELEASE_PROCESS.md`](docs/RELEASE_PROCESS.md).

## Production-readiness gates

Public source availability and a Beta release do not make the router
production-ready. Before a future release is recommended as a household
production router, the project must also:

- verify PPPoE, DHCP, DNS, NAT, WireGuard, boot reconciliation, backup restore,
  rollback, and recovery on supported physical/owner hardware;
- perform independent external IPv4 and IPv6 scanning from an unrelated network;
- run fault injection for full disk, inode exhaustion, read-only filesystem,
  service crash, helper-process crash, interrupted transaction, corrupted helper
  metadata, and corrupted snapshot;
- interrupt apply, confirmation, SQLite commit, final helper commit, and reconcile
  at controlled power-loss boundaries;
- publish measured sustained throughput, latency, memory, thermals, and failure
  behavior on reference hardware;
- boot and verify owner-qualified recovery media and all claimed firmware modes;
- complete an independent focused penetration test;
- document known limitations without comparison-based security claims.

## Security acknowledgements

Responsible reporters may be credited in release notes with their permission.
The project does not currently operate a bug bounty program.
