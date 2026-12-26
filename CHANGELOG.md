# Changelog

## [0.6.1] — candidate

- Queue early PPPoE notifications until startup completes. A fast connection
  could terminate `router-applyd` repeatedly before it registered for SIGUSR1.
- Fix `router-recovery migrate-config` failing with “Operation not permitted”
  after dropping privileges. The database worker still rejects supplementary
  groups and inherited capabilities.
- Existing appliances, including v0.6.0, require the full signed distribution
  installer once because the recovery program lives outside the update slots.

## [0.6.0] — 2026-12-26

- Replace Noema and Studio with Horizon and Silver. The dashboard has six
  navigation groups, a searchable set of sixteen pages, an About page and
  a new first-run wizard. The graphs support keyboard input and reduced motion.
- Open device actions directly from usage and network lists. Review and
  apply multiple firewall moves together by dragging or using the keyboard.
  Existing configurations keep deny-first behavior until ordered rules
  are saved. A custom allow never disables the separate device policies.
- Show the administrator whether a second factor is enabled. Generate the
  enrollment QR code on the router and keep the manual setup option.
- Add monthly traffic retention controls, adjustable audit log pages and
  a comparison of the five most recent starts.
- Finish deleting traffic and DNS history after a confirmed disable, even
  across a restart or an immediate re-enable. Ignore late samples and lookups.
- Keep valid DHCP ranges and reservations when changing the LAN adapter in
  recovery. List displaced reservations and the undo snapshot on the console.
- Keep unsaved Dynamic DNS, Wi-Fi, Squid, WireGuard client and QoS edits
  when another session changes the same settings. Offer to load the saved
  values before making further changes.

## [0.5.1] — unpublished candidate included in 0.6.0

- Record a dashboard update as complete only after the new version is running
  and ready to serve. An update that failed later in startup and was rolled back
  could stay recorded as complete. Record a failure when the updater stops
  before the restart, which used to leave the update open and block the next one.
- Delete lookups still waiting at the privileged helper with **Delete history**.
  They could reappear within a minute. A partly failed deletion is reported.
- Keep DNS history when the DNS Activity setting cannot be read after a start.
  A failed first read was treated as "recording off" and deleted the history.
- Every existing appliance needs the full signed installer once: the update,
  recovery and setup tools changed. The bootstrap baseline is the published v0.5.0.
- Confine `router-applyd` and the services it starts (dnsmasq, pppd, hostapd,
  inadyn, Squid) before it accepts a request: Landlock limits which files can be
  changed or read, seccomp refuses kernel modules, mounts, namespaces, BPF, debugging and
  set-ID files, and 11 capabilities remain. A limit that cannot be applied stops
  the helper; only a kernel without Landlock 3 is accepted with a warning.
- Accept the dashboard port only from `trusted_networks`, with the limit on new
  connections per source address. Any device on the LAN or in the WireGuard tunnel
  could open connections before.
- Limit wrong passwords to 5 a minute in a session and wrong TOTP codes to 20 an
  hour, and answer 429 with `Retry-After`. Remember used TOTP codes across restarts.
- Build new installations from Alpine 3.25.1 with `linux-lts` 7.3. The kernel floor
  for CVE-2026-98432 is 7.3.9 and the OpenSSH floor is 10.6p2. Existing appliances
  keep their Alpine release and kernel; the installer accepts 3.22, 3.24 and 3.25.
- Install `inadyn` from the Alpine 3.24 repository when the release's own build
  cannot start. The one in Alpine 3.25 crashes at once, so Dynamic DNS would not
  work. The image build and the installer now fail if any program the router
  depends on cannot start.
- Keep a router bootable after a kernel update. On every router installed from an
  earlier ISO, `apk upgrade` replaced the boot loader with one that cannot start
  it. New images and the full installer turn that off. The installer refuses a
  router where it has already happened, because it must not be restarted.
- Install over a running router without Internet access. The router's firewall
  blocks package downloads, so the full installer stopped halfway and left local
  recovery for the next start. It now downloads only missing packages and checks the
  repository before it changes anything.
- Recognize an existing `AllowUsers` or `AllowGroups` policy with OpenSSH 10.6,
  which prints these names with capitals. The installer would have added
  `AllowUsers root` to an operator's own policy, which can lock that operator out.
- Stage a version again after a power loss between storing its slot and saving the
  pending state. Choose the last good snapshot by revision, and order audit events
  by insertion, so that a clock correction cannot reorder them.
- Restore QoS after a PPPoE reconnect. The hook was installed where Alpine never
  runs it, so shaping stayed off until the next configuration change.
- Raise the dnsmasq cache from 1,000 to 10,000 names.
- Use documentation address ranges in the Dynamic DNS and gateway tests.
- Find dashboard pages, appearance, account settings, updates or devices from the navigation
  menu with **Find settings**, **Ctrl+K** or **Command+K**.
- Align controls and device actions across both dashboard designs. Keep
  monthly traffic, audit events and activity filters readable on narrow screens.
- Search monthly usage by name or IP and sort by download, upload or total.
  Open an IPv4 address in the device list from Traffic, DNS Activity or risk alerts.
- Page through long tables, load older months on demand and export all matching
  traffic rows to a local CSV file.
- Keep recovery warnings and monitoring edits during failed refreshes. Confirm
  disruptive service actions and warn before discarding unsaved settings.
- Preserve unrelated changes by other administrators across DNS and trusted
  network edits. Keep DNS exemptions visible after a reservation disappears.
- Reduce background requests on idle pages and pause update checks in hidden tabs.
- Show top traffic consumers, line speed and device actions in both layouts.
  Use the router's sample intervals and a smaller WAN response for live rates.
- Open an address directly from Overview, copy IP and MAC addresses and filter
  the device list by conflicts, recent traffic or newly observed IPs. Sort
  addresses by monthly usage and search locally without another API request.

## [v0.5.0] — 2026-12-13

- Add a persistent confirmation banner for pending network changes, including
  explicit rollback. Dashboard controls honor read-only sessions. QoS and Squid
  settings have dedicated panels, and speed tests report progress and errors.
- Keep the canonical configuration revision and timestamp consistent across
  the management API, the privileged helper and a restart. Reject conflicting
  saves and allow retry after an interrupted confirmation.
- Document all 92 REST operations and expose 35 read-only MCP tools by default.
  New readers cover LAN devices, paused devices, WAN measurements and recovery,
  plus cached and local firmware status. Admin mode adds three tools.
- Report partial per-device traffic explicitly when more than 512 records are
  available. Keep traffic totals separate from the bounded activity list.
- Add regression tests for competing saves, process interruption, SQLite
  corruption and resource limits. Add repeatable capacity tests for one million
  DNS rows, 300,000 filter domains and up to 1,000 simulated devices.
- Include the earlier unpublished v0.4.2 preparation below. Installations
  through v0.4.2 need the full signed installer for bootstrap changes.

## [0.4.2] — unpublished preparation

- Require confirmation for WAN changes when management uses WireGuard only.
  Constrain disabled tunnel cleanup to appliance-owned interface names, reject
  line breaks in WireGuard keys and guard rendering of disabled sections.
- Restore Lab fuzz mutations from a server-side snapshot including secrets,
  check every restore and transaction identity, distinguish missing WAN
  prerequisites, and allow deterministic seed replay. Reject unexpected bodies
  on the bodyless speed-test action before it changes QoS or uses the network.
- Reject PPP secrets-file indirection in passwords; keep source-rejected login
  attempts out of the global login budget; update service-state ownership and
  modes through checked file descriptors; bound and protect manifest reads.
- Keep firmware and baseline staging private until copied content is verified.
  Reject source symlinks in all path components, special files and oversized
  files through descriptor-based reads; reject size changes during reads.
- Bound the management HTTP server: every socket read has an absolute deadline
  (a trickling client no longer extends it byte by byte), the TLS handshake has a
  total deadline, chunked trailers and header counts are limited, and each source
  address has a connection limit.
- The static dashboard redirect from `.../index.html` is the relative `./`. It no
  longer echoes the decoded request path, which could start with `//host` and
  send a browser to another origin.
- Validate the port of a WireGuard server peer endpoint and reject line breaks in
  generated WireGuard configuration values.
- **SSH follows `trusted_networks`.** The generated firewall accepts SSH on the
  LAN and WireGuard interfaces only from the IPv4 members of `trusted_networks`,
  and the firewall explanation reports other sources as denied. Each of those
  accepts is followed by an explicit drop of new tcp/22 on the same interface,
  placed before the custom input rules, so a custom firewall rule (tcp/22 or any
  protocol) cannot widen SSH beyond `trusted_networks`; without it such a rule
  reopened SSH to the whole LAN. There is no
  packet-level rate limit on new SSH connections, because scripted administration
  opens one connection per command. New appliances start `sshd` with
  `MaxAuthTries 4`, `LoginGraceTime 30` and `PerSourceMaxStartups 4` (OpenSSH's
  default global `MaxStartups` and per-source penalties are kept).
- **Firstboot enforces a recovery (root) password of at least 12 characters.** It
  reads the password twice without echo (the prompts are still `New password: `
  and `Retype password: `), refuses a shorter one or a mismatch, and sets the
  hash with `chpasswd -c sha512` from stdin. If echo cannot be switched off,
  firstboot stops with an error instead of reading the password in the clear.
  Before this it called BusyBox `passwd`, which accepted very short passwords.
- Service log lines are sanitised (control characters are escaped, so a request
  path cannot forge a log line) and capped at 2 KiB. Log lines written for
  unauthenticated requests are rate-limited per source and in total, with one
  suppression line per minute, and echo at most 128 characters of the path.
- Service logs are now rotated every 15 minutes: the installers enable BusyBox
  `crond` and install `/etc/periodic/15min/minimalrouter-logrotate`, which
  checks only the MinimalRouter logs against their 1 MiB limit. Before this,
  rotation could only run from Alpine's daily job, and `crond` was not enabled.
- Two new integration test files check the generated and in-process surface, not
  a running appliance: `rust/tests/exposure_invariants.rs` renders a matrix of
  valid configurations and asserts network-exposure invariants on the generated
  nftables text (including that custom input rules cannot widen SSH, with
  mutation self-checks), and `rust/tests/preauth_surface.rs` asserts what the
  management API serves without credentials, in-process.
- Upgrade notes: SSH from the LAN or WireGuard is now refused for sources outside
  `trusted_networks`. An appliance whose `trusted_networks` has no IPv4 network
  has no SSH access until one is added (local console access is unchanged). The
  `crond` and log-rotation job arrive with the full installer or a new Golden
  image, not with an A/B web update; the sshd limits and the 12-character
  recovery-password minimum apply to appliances installed or first booted after
  this change.
- Close the OpenSSH musl password bypass (Alpine advisory of 2026-11-05,
  OpenSSH 10.6p2): firstboot limits SSH logins to `root`, the full installer
  adds `AllowUsers root` to already provisioned appliances, and the rootfs
  build fails unless `openssh-server` is at least Alpine's `10.3_p1-r2`.
- DNS Filter: **Devices outside DNS protection**. A reserved LAN device can be
  exempted from the network DNS categories (adult, gambling, ads, threats and
  bypass). dnsmasq blocks globally, so the router redirects that device's DNS
  lookups to the first upstream resolver and leaves it out of the DNS
  enforcement presets; every other firewall rule still applies. Applies and
  rolls back like any network change. Exempt devices lose router-only names
  and DNS Activity coverage. The shared configuration model changes, so the
  installed `router-recovery` and `router-setup` differ from v0.4.1 (amd64
  checked with `scripts/ci/bootstrap-compatibility.sh bc79bce`); like the rest
  of 0.4.2 it arrives with the full signed installer, not a web update. Documented in [DNS_FILTER.md](docs/DNS_FILTER.md#devices-outside-dns-protection);
  `adguard.exempt_devices` in the configuration API, `exempt_devices` in the
  DNS filter status, and a `device_exemption` layer in domain checks.
- The Golden image and installer ISO are built from Alpine 3.24.4 (was 3.24.3),
  whose release carries the fixed `openssh-server` 10.3_p1-r2; the installed
  kernel stays `linux-lts` 6.18.63. New installations only: existing appliances
  keep their Alpine packages.
- **Dynamic DNS reports drift instead of trusting inadyn's cache.** inadyn only
  compares the WAN address with its own cache file, so a lost or overwritten
  update could leave public DNS on an old address while the service looked
  healthy. `routerd` now resolves the hostname at most once a minute on a
  background thread and reports `resolved_ip` and `in_sync`; the dashboard shows
  **In sync** only when they agree and **Public DNS differs** when they do not.
  The generated `forced-update` interval drops from 30 days to 7.
- The QoS page offers the speed test while QoS is enabled: the router already
  pauses the shaper for the measurement and restores it through a canonical
  reconcile. The demo dashboard's TOTP enrolment uses the real `qr_uri` field,
  and the documentation-screenshot mocks use the current API shapes.
- Correct three statements in `SECURITY.md` that did not match the code: the
  content-type check accepts an absent `Content-Type`; loopback passes only the
  source gate while `routerd` serves only the management addresses, and an empty
  `trusted_networks` is refused by validation; `router-applyd` bounds what kind
  of configuration it applies but trusts `routerd` for which valid one is
  canonical (and `RECONCILE` has no confirmation window).
- Includes the earlier unpublished v0.4.1 preparation below. Publication still
  requires all exact-commit checks, the complete QEMU Lab and signed ISO E2E.
  Appliances at or below v0.4.1 require the full signed distribution installer
  because bootstrap validation and firmware reads changed outside the A/B slot.

## [0.4.1] — unpublished preparation

- Require a new post-activation WireGuard client handshake and share confirmation
  freshness rules across routerd and router-applyd.
- Harden trusted CIDRs, applyd panic capacity/IPC limits, HTTP writes and framing,
  persisted session identifiers, sensitive buffers and private/durable writes.
- Snapshot DNS risk feeds outside the publication lock; cache DNS filter catalogs
  and recover operation bookkeeping after worker panics.
- Validate archive roots/modes and checked revision arithmetic.
- Add targeted regressions and document every supplied audit finding in
  [SECURITY-REVIEW-0.4.1.md](docs/SECURITY-REVIEW-0.4.1.md).
- Record the full signed installer requirement for v0.4.0 and earlier; retain
  all Golden ISO, signed-update and rollback gates.


All notable user-visible changes are documented here. The project intends to use
semantic versioning when the first stable release is published. During beta,
compatibility may still change between releases.

## [v0.4.0] — 2026-10-30

Rust runtime and a new Alpine Golden image. Publication requires the exact
release commit to pass all release workflows and the complete installed QEMU
lab, followed by the signed ISO installation gate. Evidence and remaining
hardware limits are recorded in `docs/CURRENT_VALIDATION.md`.

### Changed

- **The runtime is written in Rust.** `routerd`, `router-applyd`,
  `router-recovery`, `router-update`, `router-setup`, `firmware-sign`,
  `firmware-keygen` and `minimalrouter-mcp` are built from the workspace under
  `rust/` as static musl binaries for AMD64 and ARM64. The Go implementation is
  removed (it remains in git history; v0.3.3 is its last release). Behaviour
  is held to Go v0.3.3 by frozen fixtures: 502 configurations, 1,401 generated
  service files, 500 signed firmware manifests and 2,000 version comparisons.
  Measured on a lab router with the first port, `routerd` used about a third
  less memory at idle and returned the 64 MiB password-hashing buffer at once;
  the event-driven build has not been re-measured.
- All `unsafe` code is confined to one audited module, and the build rejects it
  anywhere else.
- New installations use **Alpine 3.24** with the **linux-lts 6.18** kernel
  (was Alpine 3.22, linux-lts 6.12). Kernel subsystems a router never loads
  are removed from the image after a dependency check (about 38% of the module
  tree on the 6.18.58 package), and the initramfs is rebuilt from the same
  module tree.
- The Alpine release is pinned in one file, `packaging/alpine/alpine-release`;
  `scripts/alpine-bump.sh` checks and performs moves to newer releases.
- The installers install packages from the running system's own Alpine
  release and refuse unsupported releases, instead of rewriting the
  repositories to a fixed release.

### Fixed

- **CVE-2026-98432 kernel baseline.** New Golden images require Linux 6.18.56
  or newer in the 6.18 branch. Both the live installer kernel and installed
  image kernel are checked, and the installation E2E checks the booted kernel.
  Older images and existing OS installations need their own kernel update;
  changing the MinimalRouter application version does not patch Linux.
- Canonical configuration timestamps survive saving and reloading unchanged,
  including transactions that require confirmation. The privileged helper,
  active engine and persistent store now retain the same committed metadata.
- Interrupted firmware recovery rejects malformed or decreasing version floors
  and non-forward activation journals. Explicit rollback still keeps the
  highest verified version as the minimum for future upgrades.
- Development tooling uses Vitest 4.1.12, including the fixes for
  GHSA-qxg6-89mg-rqv8 and GHSA-xp26-3454-mjgp; Vite is 8.1.6.
- **Time intervals no longer follow the wall clock.** The Rust port compared
  timestamps by wall clock only, where Go's `time.Now()` also carries a
  monotonic reading. Found by the GitHub lab: the router's clock was moved two
  hours forward and back, and a login recorded in between left the per-source
  login window "in the future", so the administrator stayed rate limited
  (HTTP 429) long after the 60 s window. Values from `Time::now()` now carry a
  monotonic reading again (`sub`, `before`, `after` use it), and a rate limit
  bucket read back from the database that starts in the future counts as
  expired. This also covers session timeouts and confirmation deadlines, which
  use the same type. Regression tests: `rust/tests/rate_limit_clock.rs` and the
  `monotonic_time_tests` in `goish/time.rs`.
- An unauthenticated `Expect: 100-continue` request announcing a 100 MB body
  is answered with 413 at once instead of being invited to send the body.

### Upgrade compatibility

- **Every appliance running v0.3.3 or earlier needs the full signed
  installer once.** The bootstrap programs (`router-update`, `router-recovery`,
  `router-setup`) are different programs, so the dashboard updater refuses the
  transition by design. Releases after v0.4.0 are compared against it.
- Existing appliances keep Alpine 3.22; neither the dashboard update nor the
  full installer changes their release or installs a replacement kernel. Use
  the new Golden ISO on a blank replacement disk to move to Alpine 3.24, or
  separately update the existing OS kernel. See `docs/INSTALLATION.md`.

### Not carried over from the Go test suite

The Go race detector, coverage-guided fuzzers, coverage measurement, the live
DNS-filter and privilege-drop tests were not ported one-for-one.
The Rust suite is not a one-for-one port of the Go unit tests. Frozen parity
fixtures, 3,000 API request contracts and installed network/chaos scenarios
provide complementary coverage. Explicit crash-boundary and corrupt-journal
tests, a deterministic malformed-journal corpus, and API/update runtime
benchmarks run in Rust; see `docs/TESTING.md` for their boundaries.

## [v0.3.3] — 2026-10-15

Closes a gap in the encrypted-DNS bypass DNS filter category after an iPhone on a
production v0.3.2 appliance still opened a blocked domain in Safari Private
Browsing.

### Upgrade compatibility

- `router-update`, `router-recovery` and `router-setup` are byte-identical to
  v0.3.1 on AMD64 and ARM64, and the installed integration files are
  unchanged, so v0.3.1 and v0.3.2 appliances take this release as an ordinary
  signed dashboard update. v0.3.0 and earlier still need the full signed
  installer once. The bootstrap baseline stays v0.3.1.

### Fixed

- The **Encrypted DNS, VPN & proxy bypass** category now also blocks
  `mask.apple-dns.net`, and always blocks `mask.icloud.com` and
  `mask-h2.icloud.com` even if the upstream list drops them. Both documented
  names are CNAMEs to `mask.apple-dns.net` with a TTL of about 5.5 hours, and
  the upstream list does not include it. On a v0.3.2 appliance with the category
  on, iPhones and a Mac that had cached the CNAME kept resolving the target
  through the router, so Safari Private Browsing still reached Apple's relay
  and a blocked adult domain still opened. The category also blocks
  `mask-canary.icloud.com` and its alias `mask-canary.v.aaplimg.com`, and
  Firefox's canary domain `use-application-dns.net`, which turns off Firefox's
  default-on DNS-over-HTTPS. The names are added when a list is downloaded, so
  after updating use **Refresh lists** or wait for the next automatic refresh.

## [v0.3.2] — 2026-10-15

Fixes from a live test of the published v0.3.1 ISO and of the full-installer
upgrade from v0.3.0, on Hyper-V with a PPPoE "ISP" VM and a LAN client, and a
DNS filter category for encrypted-DNS bypass after Safari Private Browsing on a
production appliance resolved a blocked domain around the router.

### Upgrade compatibility

- `router-update`, `router-recovery` and `router-setup` are byte-identical to
  v0.3.1 on AMD64 and ARM64, and the installed integration files are
  unchanged, so v0.3.1 appliances take this release as an ordinary signed
  dashboard update. v0.3.0 and earlier still need the full signed installer
  once. The bootstrap baseline moves to v0.3.1.

### Added

- DNS Filter has a fifth category, **Encrypted DNS, VPN & proxy bypass**
  (HaGeZi DoH/VPN/TOR/Proxy Bypass). It blocks known encrypted-DNS resolvers,
  iCloud Private Relay ingress, VPN, Tor and proxy services by name, so devices
  cannot quietly resolve around the other categories. It is off by default and
  also blocks commercial VPN apps.

### Fixed

- **Force all devices through router DNS** blocked DNS-over-TLS on TCP 853
  but not DNS-over-QUIC on UDP 853, so a device could still reach an outside
  resolver that way. The preset now blocks both. Existing installs show the
  enforcement as partial until it is applied again, which adds the UDP rule.
- Signing in to the dashboard was refused while the disk was 90 % full or
  more, so nobody could open the page that reports the full disk. Sign-in now
  stays available; only a completely full disk, where no session can be
  stored, still refuses it.
- WireGuard clients could open the dashboard page but every request was
  refused, because the default trusted networks only cover the LAN. The
  Security page now says so while WireGuard is on and offers **Trust WireGuard
  network**, and WireGuard-only management is refused unless the tunnel network
  is trusted (it would otherwise lock everyone out until the change rolled back).
- Confirmation dialogs opened in the top-left corner instead of the centre.
- After the full signed installer, `/etc/minimalrouter/VERSION` still named the
  release it replaced, so support bundles and the console banner reported the
  old version.
- DNS Activity alerts said "checks failed" for lookups seen while the category
  lists were still downloading after the feature was switched on; the message
  now says the lists are still downloading.

## [v0.3.1] — 2026-10-13

Fixes from a live test of the published v0.3.0 ISO on Hyper-V with a PPPoE
"ISP" VM and a LAN client.

### Upgrade compatibility

- The snapshot-ordering and restore-preview fixes live in the shared
  configuration store, and the LAN address check reads the ARP table through the
  shared network package. Both are compiled into `router-recovery` and
  `router-setup`, which run outside the A/B slot, so v0.3.1 requires the full
  signed distribution installer once for existing v0.3.0 and earlier
  appliances; the dashboard updater correctly refuses the transition and its
  byte-identity check is unchanged. `router-update` itself is unchanged. See
  `docs/WEB-UPDATE.md`.
- The Golden image and live ISO change (driver loading, boot prompt, modloop),
  so new installations use the v0.3.1 ISO.

### Fixed

- With the DNS filter categories enabled (~510k domains), every WAN, upstream
  DNS or device-profile change — including pausing a profile — was rolled back
  with "connection refused" because the DNS check ran before dnsmasq had loaded
  its lists. router-applyd now waits up to 15 seconds for the resolver.
- Installed appliances only detected VirtIO network cards. Hyper-V, emulated
  Intel e1000 and physical Intel/Realtek ports were invisible and first boot
  stopped with "at least two usable network interfaces are required". The image
  now loads drivers for the hardware it finds (`mdev` + `hwdrivers`) and runs
  the stock shutdown services, so reboots remount the root filesystem read-only.
  The ISO end-to-end test uses an e1000 LAN port to keep this proven.
- The ISO's serial installer entry could not be selected on BIOS boots. A
  five-second `boot:` prompt now appears on VGA and the serial console (Tab lists
  the entries); the default still starts on its own, at the latest after 30 s.
- The live ISO no longer prints `/lib/modules` errors; it mounts its own module
  image.
- Gateway Quality records Internet outages while PPPoE stays connected, and each
  outage shows whether the link or the Internet was down.
- After the router clock was corrected, older samples and snapshots stamped "in
  the future" were shown as the newest; history and snapshots now ignore or order
  them correctly.
- The address check treats devices the router has recently seen on the LAN as
  conflicts, even without a DHCP lease.
- A backup restore preview no longer reports a phantom isolated-segment change.
- Page headers wrap instead of squeezing the title (Logs showed one word per
  line).
- The dashboard no longer requests the configuration before sign-in.
- Release archives get a build-provenance attestation, so `gh attestation verify`
  works as documented.

### Changed

- The DNS Filter page leads with **Force all devices through router DNS**, which
  blocks direct DNS and DNS-over-TLS to other resolvers so categories and device
  schedules cannot be skipped with a manual DNS server. Device profiles that are
  saved while schedules are off show an **Activate device schedules** button.
- Confirmations open in an in-page dialog instead of the browser's native box,
  which some embedded browsers dismissed automatically.
- Narrow screens: Traffic and DNS Activity show one card per device or site
  instead of a squeezed table (device names had collapsed to one letter per
  line on phones), the Logs startup timeline reads top to bottom when it no
  longer fits side by side, and the Overview gives line speed the full width on
  phones.
- Page-by-page density pass: side-by-side cards on Security and Gateway Quality
  end on the same line, LAN device actions stay on one line, and on wide screens
  Firewall suggestions and WireGuard peers use three columns and QoS settings
  share one row. On phones the Overview status chips flow at their natural
  width, LAN facts and Firewall suggestions take less height, and the Security
  events and Logs audit tables show one card per event. Long hostnames, SSIDs
  and WireGuard endpoints wrap at dots and dashes instead of overflowing.
- Header controls line up: Overview status chips keep one height when WireGuard
  or DHCP show a count, the topbar buttons share one height on every screen, and
  on phones the menu button is a circle in the same row at the page edge. In the
  phone menu DNS Activity stays centred with its alert count beside it.

## [v0.3.0] — 2026-10-12

### Upgrade compatibility

- These changes alter the shared configuration store used by `router-recovery`
  and `router-setup`, and update the Go build toolchain and dependencies.
  v0.3.0 requires the full signed distribution installer once for existing
  v0.2.1 and earlier appliances; ordinary dashboard A/B activation remains
  blocked by the existing byte-identity safety check. See `docs/WEB-UPDATE.md`.
- Configuration validation now rejects a LAN address that is the network,
  broadcast, loopback or multicast address, requires explicit upstream DNS
  resolvers even when DHCP allocation is disabled, and requires custom-rule
  source CIDRs to lie entirely inside the LAN.

### Fixed

- Gateway Quality now distinguishes unavailable/stale measurements from disabled
  monitoring, validates diagnostic responses and clears failed history loads.
  Fresh manual checks, per-target results, time-based charts and bounded outage
  and recovery histories are available in a compact layout. Detected link
  outages are sampled at least every 30 seconds even with a five-minute normal
  interval, preserving the existing recovery freshness and safety gates.
- Firewall presets now have stable ownership, report modified matches, preserve
  manually named rules and can be reviewed/applied as one batch. New presets
  restrict LAN-to-WAN traffic; existing all-network denies retain their scope.
  External DNS covers TCP and UDP 53, with accurate encrypted-DNS limitations.
- Firewall now distinguishes configured policy from sampled base-chain/revision
  observations, exposes generation-scoped rule counters and adds a read-only
  connection policy explanation. Unknown live routes and dynamic schedules are
  never presented as verified access. MCP exposes the same observations and
  rejects unadvertised legacy mutation handlers even in admin mode.
- Redesigned Firewall cards, rule search/filtering, policy notes, detailed change
  previews and recent transaction outcomes. Hidden pages stop polling and stale
  connection checks are cancelled. Delayed collection retains historical charts;
  allowed and blocked traffic have separate views. Tunnel forwards use the
  configured tunnel address and preserve concurrent edits to other rules.
- Require Go 1.26.9 and update `golang.org/x/net` to v0.60.0 (with its
  `x/crypto`/`x/sys` dependencies) to address the October 2026 HTTP/TLS
  vulnerabilities reported by the mandatory Go vulnerability scan.
- Keep Overview's active devices in aligned columns at desktop and tablet
  widths, combining IP/MAC details and using compact cards only on narrow screens.
- Preserve DNS policy drafts across navigation and asynchronous failures; cancel
  obsolete domain checks and never report HTTP 202 or a failed status read as
  success. Keep profile errors inside the editor and preserve minute-precise
  schedule intervals when painting hours. Policy edits reuse installed catalogs
  offline. DNS status probes no longer hold the global network apply lock.
- Bind backup, pfSense and snapshot restores to the reviewed configuration
  revision; cancel stale previews and diagnostic downloads. Persist restore/DNS
  continuation and require network confirmation before DNS restoration, tracking
  asynchronous failure and verified completion instead of treating HTTP 202 as success.
- Retain backup export timestamps independently of audit pruning, backfilling
  from all retained history. Distinguish unavailable snapshot history and corrupt
  restore points; normalize nullable DNS policy collections.

- Prevent nullable audit metadata and startup sample arrays from crashing Logs.
  Distinguish ready, timed-out, interrupted and legacy unknown startup outcomes;
  record management readiness after listener binding. Refresh bypasses stale
  caches and remains available after a failed initial load.
- Persist sanitized configuration transaction outcomes, including automatic
  confirmation-timeout rollback, with transaction IDs and revision metadata.

### Added

- Redesigned DNS Filter with applied-protection overview, theme-native cards,
  searchable profiles/exceptions, DHCP device selection, precise accessible
  schedule editing and visible-page polling. Persist the last 20 DNS operations
  and audit requested/terminal outcomes. Add read-only domain explanation,
  profile-context and operation-history MCP tools with revisions and explicit
  configured-policy versus runtime-enforcement limits.
- Consistent subtle card hover borders and shadows across dashboard pages,
  respecting theme, mouse capability and reduced-motion preferences.

- Redesigned Recovery overview, restore progress and change assessments, named
  manual/automatic snapshots with visible 20-per-kind retention. Snapshot polling
  is owned by the visible Recovery page; network confirmation monitoring remains global.
- Recovery status, snapshot preview and DNS continuation APIs; six read-only MCP
  recovery tools and diagnostics containing current health, resource usage and
  bounded audit/startup context. Snapshot restore now requires `expected_revision`.

- Server-side audit search, category/actor/event/time filters and cursor
  pagination over retained history, with retention bounds and suppression notes.
- Visible-page polling with cancellation, a pause control, startup summaries
  with selected-boot sample retrieval, CPU/RAM charts and structured current
  disk usage. Scoped audit and diagnostic JSON exports describe their coverage.
- Read-only MCP startup summary/detail tools and expanded audit query filters.

## [v0.2.1] — 2026-10-08

### Fixed

- Retry the DNS filter generation probe until a bounded deadline instead of a
  single exchange, so activating protection with a real-size catalog no longer
  rolls back when the restarted resolver needs a moment to serve. The failing
  activation stage is now logged on the appliance for diagnosis.
- Move the DNS protection Apply action into the Network protection header so
  categories can be applied without scrolling past the domain checker and
  exceptions. The list-refresh panel now explains why refresh is unavailable
  instead of leaving a dead button.

## [v0.2.0] — release candidate

### Added

- Opt-in network DNS category blocking with maintained HaGeZi compact lists,
  explicit subtree exceptions, a local domain checker, list freshness and
  resolver-generation verification. Failed/interrupted activation retains or
  restores the prior policy.
- Redesigned Recovery with a single dashboard password for encrypted exports,
  legacy backup import and portable network DNS policy restoration.
- Minute-precise schedule editing and visible DHCP-reservation guidance.

- Network-wide DNS risk alerts for adult, phishing, malware, fraud and gambling
  domains, using locally indexed Block List Project lists. Monitoring follows
  the existing DNS activity opt-in and works across changing client addresses.
- New/all/category alert filters, pagination, review state, removable exact
  domain/category exceptions and visible list freshness/update failures.
  Alerts appear in the dashboard bell, sidebar and cross-page summary.
- Daily HTTPS list refresh, validated replacement with last-good fallback,
  bounded disk indexes, storage-pressure checks and visible coverage gaps.
- Operator documentation and a review of every sidebar page, with prioritized
  follow-up functions in `docs/DASHBOARD_REVIEW_v0.2.0.md`.

### Fixed

- Concurrent DNS profile edits retain their original revision; renaming retains
  exact schedule times and editing no longer enables the global filter.
- DNS blocking returns NXDOMAIN for all record types, and the broad Facebook
  Graph API host is removed from the bundled list. Dynamic service sets preserve
  unexpired destinations through atomic firewall replacement and have size limits.
- Consistent card spacing across every sidebar page: 24 px desktop and 16 px
  mobile, including the Overview charts/device-list boundary.

- Golden-image appliances installed without PPPoE could not enable it later:
  OpenRC's `modules` service was not in the boot runlevel, so `ppp_generic`
  never loaded, `/dev/ppp` was missing and router-applyd's pppd preflight
  rejected the configuration ("Couldn't open the /dev/ppp device"). The
  installer now enables the `modules` service, and router-applyd loads the
  router's fixed kernel module list before every component preflight, which
  also repairs existing v0.1.9 appliances through a web update. The installed
  cold-boot E2E now asserts `/dev/ppp` and the boot-runlevel service.

- DNS collection failures no longer create fake observed-zero history. The
  dashboard reports actual collection status and storage failures; clearing
  history invalidates work that was already in flight.
- DNS device choices remain available after selecting one address, site search
  is debounced, and history/settings actions refresh the visible data.
- WAN status uses measured connectivity; DHCP, Wi-Fi and proxy configuration
  labels no longer imply a measured running service. DynDNS distinguishes a
  running updater from proof that an external DNS record is in sync.

### Privacy and upgrade

- Matched list domains and last observed IPs are retained locally as risk alerts,
  following DNS retention and a 10,000-record bound. Raw individual queries
  remain in memory. Disabling/clearing deletes alerts; saved exceptions remain.
  No observed queries are sent to a classification provider. See `PRIVACY.md`.
- Bootstrap binaries remain byte-identical to v0.1.9 on amd64 and arm64 in
  deterministic local builds. Golden installation and signing behavior remain
  unchanged. Publication still requires the exact-candidate release gates.

## [v0.1.9] — 2026-10-07

### Upgrade

- v0.1.9 keeps the bootstrap tools outside the A/B slot byte-identical to
  v0.1.8, so v0.1.8 appliances take it as a dashboard web update. v0.1.7 and
  older appliances still need the signed full distribution installer once.

### Added

- Opt-in DNS activity statistics (Operate → DNS Activity). Enabling installs a
  fixed dnsmasq drop-in that logs queries to tmpfs; router-applyd drains the
  log every minute over a dedicated socket, and routerd keeps daily lookup
  counts per device and registrable site, hourly totals for the chart, and
  highlights sites from the device-profile categories (Adult includes common
  adult CDNs for highlighting). Individual lookups and full hostnames stay in
  memory only. History is kept for up to 90 days (30 by default), written once
  every five minutes, bounded per day and in total, skipped under critical disk
  pressure, and deleted when recording is turned off or from Delete history.
  The setting lives in routerd's local store, so this release stays
  web-updatable from v0.1.8.
- Read-only MCP tools for DNS activity, recent lookups, the audit log, firewall
  activity, traffic insights and appliance health.

### Changed

- Read-only sessions, which the MCP bridge uses, may read the metadata-only
  audit log. Every mutation from such a session is still rejected.

### Security

- Dashboard build tooling overrides `brace-expansion` (≥ 5.0.11) and
  `source-map-js` (≥ 1.2.2) for GHSA-qhr7-859c-m2p7, GHSA-6j4f-fj2g-mc7p and
  GHSA-68fv-2mgg-jv7q. The shipped bundle is unaffected.

## [v0.1.8] — 2026-09-27

### Upgrade

- v0.1.8 changes the bootstrap tools outside the A/B slot (`router-update`,
  `router-recovery`, `router-setup`). A v0.1.7 appliance installs it once with
  the signed full distribution installer; the dashboard updater refuses it by
  design. Configuration is preserved; the A/B rollback generation restarts.

### Added

- Independent Noema and Studio dashboard themes, each with light and dark modes.
- Traffic insights with time history, most active devices and per-device usage
  distribution; bounded local firewall activity with allowed/blocked packets.
- Overview Active devices based on recent routed traffic, collection-time Last
  seen labels and a link to the complete LAN/DHCP Known devices list.

### Changed

- Pair related configuration cards on wide screens while retaining large tables;
  preserve Security, DNS, WireGuard and network controls in both themes.
- Keep expanded health checks in document flow and render Boot activity once.
- Bound public-IP history scrolling, make sticky table headers opaque, improve
  status contrast and TOTP spacing, and align device actions and wide-screen
  navigation. DHCP reservations retain editable device names.
- Render measured charts with SVG geometry and external CSS under the existing
  Content Security Policy. Missing measurements remain gaps or unavailable.
- Manual restore points are retained separately from the automatic pre-apply
  snapshots, so routine saves no longer prune a snapshot the operator took.
- The speed test measures each phase for a bounded time, so slow lines report
  a smaller sample instead of failing.

### Fixed

- After `router-recovery reset-auth`, password change, TOTP management and
  backup export/import accepted only the revoked password until routerd
  restarted. Every credential check now reads the canonical store.
- A correct password combined with a wrong TOTP code produced a different login
  response than a wrong password, revealing the password. All credential
  failures now answer identically.
- Requests rejected before authentication were each written to the audit log,
  so any LAN client could churn it. They are now rate-limited with suppression
  counts and kept in a bounded share of the log.
- The setup wizard failed permanently with a stale revision after any recovery
  console change made before first-run setup.
- Offline firmware, backup and pfSense uploads were cut off by the 10 second
  request read timeout on slower links.
- Wake-on-LAN rejects non-48-bit addresses instead of sending a malformed
  packet; an unreadable snapshot history is reported instead of shown empty.
- WireGuard preshared keys and peer actions resolve only a unique peer.
- Lab fault-injection hooks run only from files that nobody but root (or the
  service user) can write.
- pfSense imports map the common `tcp/udp` port-forward protocol and skip
  alias-targeted or non-TCP/UDP forwards with a warning instead of rejecting
  the whole file.
- Encrypted backups taken by older releases receive the same legacy migration
  as the stored configuration, so they can be restored again.
- `router-recovery restore-last-good` compares snapshot times as instants;
  mixed local-offset and UTC timestamps could select an older snapshot.
- Release-list pagination only follows links on the release API origin.
- Provisioning a WireGuard peer that awaits confirmation answers 202, like
  reissue and delete.
- Audit appends use indexes instead of sorting the whole retained log.
- Diagnostic exports no longer include the PPPoE username or the WireGuard
  public keys and endpoints of remote devices and the outbound tunnel.
- The suggested firewall rules could never be switched on: the theme gave
  their selection checkboxes zero width in both designs.
- A wrong current password (backup, password change, 2FA) no longer signs the
  dashboard out; the router's own reason is shown instead of a status code.
- Backup restore and pfSense migration show their confirmation banner at once,
  the banner clears itself after an automatic rollback instead of offering to
  confirm a transaction that no longer exists, and a refused confirmation
  (for example a WireGuard client without a handshake) states why.

### Removed

- A stray Windows helper script with an embedded account password and an
  obsolete code-generation script were removed from the repository root.


## [v0.1.7] — 2026-09-06

### Highlights

- The dashboard tells you when a new release exists and installs it for you.
- One appearance, rebuilt: **Studio**, and the four others are gone.
- Eleven findings from the 2026-09-05 technical review are repaired, including
  two that could lose a committed configuration or accept a revoked password.

### Added

- **Updating from the dashboard.** A *New version* button appears at the foot
  of the sidebar when a newer signed release is published. It states what it
  found, what it will do and what it cannot do; the install runs behind a
  confirmation, into the inactive slot, and is verified against the release's
  Ed25519 manifest before anything is switched over. An update is offered only
  when both the archive and its signed manifest are present, so the button can
  never lead to a download that cannot be verified.
- **Bootstrap binaries are byte-identical between builds of the same source.**
  `router-update` and `router-recovery` embedded the commit hash and build
  time, so two builds of one tree produced different bytes and an A/B slot
  update could not prove it was installing the same bootstrap it was running.
  They are now built without VCS stamping, and a CI job holds the property
  against a recorded baseline.
- **The dashboard has one look.** Studio — warm paper ground, bronze accent,
  serif display type — is no longer one appearance among five; it is the
  dashboard's design, rebuilt underneath as six small stylesheets: tokens, the
  palette, typography, surfaces, controls and the Overview. The display face is
  a system serif stack rather than a webfont, because the dashboard is served
  from the appliance and is routinely opened while the WAN is down.

### Changed

- **Overview reads as one page rather than three stacked boxes.** The status
  card was a card holding a card holding tiles, all at the same weight. It is
  now a single card carrying one grid: the verdict, the three readings checked
  next, three groups of equal weight (Connection, Load, Trust & access) and the
  appliance identity, all on the same columns.
- **Text meets the contrast it is required to meet.** Section copy was measured
  at 1.65:1 against the page ground — a third of the 4.5:1 that normal text
  requires — and set two steps below body size; the small-caps labels sat at
  4.18:1. Both are corrected and the copy is at the body step.
- **The dashboard stopped rewriting its own markup after rendering.** A
  presentation layer patched the DOM after React drew it, which is a race with
  every re-render. The patches it carried are in the components.
- **Sign-in is built like the cards it leads to.** The sign-in page was the
  last screen from before Studio: one white box with a brand row, a heading and
  a stacked form, and a focus ring still drawn from the old blue token. It now
  carries the bronze spine, the display serif in the accent, a mono meta line
  and three hairline-separated bands — who is asking, what it wants, and the
  one action. The sign-in behaviour, its labels and its error handling are
  unchanged.
- **The appliance health drawer is inset and has its gap back.** It is meant to
  read as a drawer sliding out from under the status card, but it was the full
  width of that card, and the rule that pulls it up by one radius also zeroed
  its bottom margin — so it shared an edge with the Boot activity card below.
  It is now 90% of the card's width, centred, with the ordinary card gap
  beneath it.

### Removed

- The four appearances that were not chosen — Console, Atelier, Topology and
  the previous default — along with the topbar control that selected them.
- The standalone LAN & DHCP design gallery published at `/design/` on the
  GitHub Pages site. It existed to compare candidate appearances against each
  other; the comparison is over, and a page still offering them would advertise
  a control the dashboard no longer has.

### Fixed

- **Recovery no longer reverts a committed configuration.** When the canonical
  SQLite commit succeeded but the privileged helper's last-good acknowledgement
  failed, the engine kept the pre-transaction configuration in memory while the
  database and the running system held the new one. The recovery reconcile that
  the failure triggers then rebuilt its request from the stale copy and pushed
  the previous settings back onto a correctly applied revision.
- **Traffic accounting counts every counter generation.** Each apply recreates
  the nftables table, restarting the kernel counters. A reset was detected only
  when the new counter was still below the last reading, so a counter that had
  already climbed past it silently dropped a whole generation of traffic (100
  recorded plus 200 after the reset totalled 200 instead of 300). Cursors now
  carry the configuration revision they were sampled in.
- **Disabling accounting deletes history even across a restart.** The decision
  lived in a process flag that starts false, so disabling and then restarting
  routerd before the next collection tick left the history on disk forever. The
  outcome is now recorded durably and retried until the deletion succeeds, and
  the API stops serving history while accounting is off.
- **Automatic WAN recovery ignores stale and unmeasurable samples.** The
  gateway monitor keeps its last summary when a collection round fails, so an
  hour-old offline reading could still satisfy the "link has been down for
  three minutes" condition. Recovery now requires a fresh, available sample and
  treats `unknown` as unknown rather than as an outage.
- **The speed test rejects failed measurements instead of turning them into QoS
  suggestions.** Neither direction checked the HTTP status, and the upload rate
  divided the *planned* byte count by the elapsed time, so a server answering
  before reading the body produced absurd results (an HTTP 503 measured tens of
  millions of Mbps). Both directions now require a successful status and a
  sufficiently complete sample, and measure the bytes that actually moved.
- **The Golden-image flasher verifies the whole pipeline.** `gzip -dc | dd`
  reports only `dd`'s exit status, so a decompressor that failed after partial
  output finished with "Golden image copied successfully" over a truncated
  disk. Both stages are now checked, and the written byte count is compared
  against the uncompressed size recorded at build time
  (`/minimalrouter/golden.img.bytes` in the ISO).
- **The privileged helper no longer loses the reply to a long operation.** The
  response write deadline started when the connection was accepted, so a
  legitimate multi-second apply could consume it before the first response byte
  and force a transport replay. It is armed immediately before the reply, and a
  failed delivery is logged instead of discarded.
- **The MCP server survives router errors instead of misreporting them.** API
  responses are status-checked, so an authentication error body can no longer be
  decoded as configuration; a missing configuration section is refused instead
  of panicking the process; an expired session is re-authenticated once (never
  by replaying a single-use TOTP code); a change awaiting confirmation is
  reported as awaiting confirmation rather than as applied; and a malformed
  stdin stream ends the process instead of spinning forever in a decoder that
  cannot resynchronize.
- **TLS certificate validity is re-checked on cache hits.** The cached
  certificate was keyed on configuration alone, so a long-running appliance
  could keep serving an expired — or, after a clock correction, not-yet-valid —
  certificate. The parsed validity window is now checked per handshake without
  re-reading PEM from disk.

### Security

- **Session issuance is bound atomically to the credential that was verified.**
  A login that read the password hash, was preempted by a password change, and
  then created its session picked up the *new* authentication generation, so a
  session proving only the revoked password passed validation. The hash and
  generation are now read as one snapshot and the session row is inserted only
  while that generation is still current.
- **Concurrent Argon2id derivations are admission-controlled.** Every
  derivation reserves 64 MiB against a 128 MiB process budget, and the login
  rate limits bound attempts per minute, not attempts in flight. Logins,
  password changes, recovery resets and encrypted backups now share one
  bounded-wait gate, and an exhausted gate answers with a retryable 503 rather
  than an incorrect-password error.

### Fixed

- **Recovery no longer reverts a committed configuration.** When the canonical
  SQLite commit succeeded but the privileged helper's last-good acknowledgement
  failed, the engine kept the pre-transaction configuration in memory while the
  database and the running system held the new one. The recovery reconcile that
  the failure triggers then rebuilt its request from the stale copy and pushed
  the previous settings back onto a correctly applied revision.
- **Traffic accounting counts every counter generation.** Each apply recreates
  the nftables table, restarting the kernel counters. A reset was detected only
  when the new counter was still below the last reading, so a counter that had
  already climbed past it silently dropped a whole generation of traffic (100
  recorded plus 200 after the reset totalled 200 instead of 300). Cursors now
  carry the configuration revision they were sampled in.
- **Disabling accounting deletes history even across a restart.** The decision
  lived in a process flag that starts false, so disabling and then restarting
  routerd before the next collection tick left the history on disk forever. The
  outcome is now recorded durably and retried until the deletion succeeds, and
  the API stops serving history while accounting is off.
- **Automatic WAN recovery ignores stale and unmeasurable samples.** The
  gateway monitor keeps its last summary when a collection round fails, so an
  hour-old offline reading could still satisfy the "link has been down for
  three minutes" condition. Recovery now requires a fresh, available sample and
  treats `unknown` as unknown rather than as an outage.
- **The speed test rejects failed measurements instead of turning them into QoS
  suggestions.** Neither direction checked the HTTP status, and the upload rate
  divided the *planned* byte count by the elapsed time, so a server answering
  before reading the body produced absurd results (an HTTP 503 measured tens of
  millions of Mbps). Both directions now require a successful status and a
  sufficiently complete sample, and measure the bytes that actually moved.
- **The Golden-image flasher verifies the whole pipeline.** `gzip -dc | dd`
  reports only `dd`'s exit status, so a decompressor that failed after partial
  output finished with "Golden image copied successfully" over a truncated
  disk. Both stages are now checked, and the written byte count is compared
  against the uncompressed size recorded at build time
  (`/minimalrouter/golden.img.bytes` in the ISO).
- **The privileged helper no longer loses the reply to a long operation.** The
  response write deadline started when the connection was accepted, so a
  legitimate multi-second apply could consume it before the first response byte
  and force a transport replay. It is armed immediately before the reply, and a
  failed delivery is logged instead of discarded.
- **The MCP server survives router errors instead of misreporting them.** API
  responses are status-checked, so an authentication error body can no longer be
  decoded as configuration; a missing configuration section is refused instead
  of panicking the process; an expired session is re-authenticated once (never
  by replaying a single-use TOTP code); a change awaiting confirmation is
  reported as awaiting confirmation rather than as applied; and a malformed
  stdin stream ends the process instead of spinning forever in a decoder that
  cannot resynchronize.
- **TLS certificate validity is re-checked on cache hits.** The cached
  certificate was keyed on configuration alone, so a long-running appliance
  could keep serving an expired — or, after a clock correction, not-yet-valid —
  certificate. The parsed validity window is now checked per handshake without
  re-reading PEM from disk.

### Security

- **Session issuance is bound atomically to the credential that was verified.**
  A login that read the password hash, was preempted by a password change, and
  then created its session picked up the *new* authentication generation, so a
  session proving only the revoked password passed validation. The hash and
  generation are now read as one snapshot and the session row is inserted only
  while that generation is still current.
- **Concurrent Argon2id derivations are admission-controlled.** Every
  derivation reserves 64 MiB against a 128 MiB process budget, and the login
  rate limits bound attempts per minute, not attempts in flight. Logins,
  password changes, recovery resets and encrypted backups now share one
  bounded-wait gate, and an exhausted gate answers with a retryable 503 rather
  than an incorrect-password error.

## [v0.1.6] — 2026-08-22

### Highlights

- Added a selectable dashboard appearance. Alongside the default look the
  topbar offers **Console** (dense operator console, monospaced figures,
  hairline grid), **Atelier** (spacious, settings-app rows, soft elevation) and
  **Topology** (network-first, teal, addressing in mono). The choice is stored
  per browser and is independent of the light/dark control, so each appearance
  has both a light and a dark form.
- Implemented appearances as a CSS layer keyed off `data-skin`, remapping the
  `--classic-*` tokens the shell already reads. The default appearance ships no
  stylesheet, so an appliance with nothing selected renders as v0.1.5 did.
- Unified the table standard across the remaining pages so connected devices,
  reservations, port forwards, firewall rules, WireGuard peers, snapshots and
  audit events share one row, header and action presentation.
- Applied a compact form standard across all pages and grouped LAN & DHCP into
  labelled WAN / LAN / DHCP / DNS sections with per-section save actions.
- Added Wake-on-LAN for offline devices, plus in-place editing of firewall
  rules, WireGuard peers and DHCP reservations.
- Added a per-device traffic column to connected devices, and service recovery
  action tiles with public-IP history to Gateway Health.
- Reported application memory separately from reclaimable file cache.
- Added snapshot deletion from the dashboard and one-second boot sampling.
- Published a standalone LAN & DHCP design gallery at `/design/` on the GitHub
  Pages site, alongside the unchanged demo at the site root.

### Fixes

- Fixed the WAN / PPPoE field grid collapsing to zero width. The floated
  fieldset heading was cleared by the element immediately after it, which in the
  demo build is the hidden WAN toggle and therefore cleared nothing. Headings
  now sit in normal flow inside the card and the float is removed.
- Restored accessible names on fieldset groups whose `<legend>` became a heading
  element; each group is now named with `aria-labelledby`.
- Restored the `Online` state on connected devices, which the unified table work
  had replaced with the lease countdown alone.
- Kept device tables inside their containers.
- Moved inline style objects out of runtime React source into stylesheets.
- Preserved executable bits for distribution integration files.

### Compatibility

No routing, firewall, DHCP, WireGuard or update-trust behaviour changed in this
release. An appliance qualified on v0.1.5 does not need to repeat the full
network validation matrix.

## [v0.1.5] — 2026-08-19

### Highlights

- Promoted the approved v0.1.5 dashboard visual system into the production
  appliance frontend while keeping the GitHub Pages demo on the same shared
  components and CSS; demo mode now differs only in mocked/demo-only state.
- Reworked mobile navigation around a fixed top-right control and pushed/scaled
  foreground-page interaction, with same-button close, Escape close,
  exposed-page close, route navigation close and scroll restoration.
- Locked the desktop frame to an exact 37 px gutter at the viewport/sidebar edge,
  between sidebar and content, and at the far-right content edge.
- Removed the redundant `Gateway healthy` Overview ribbon chip while retaining
  the separate topbar health control.
- Redesigned Logs startup diagnostics as a horizontal milestone timeline with a
  horizontally scrollable mobile presentation.
- Added per-device Internet pause for 15 minutes, 1 hour or until resumed, using
  a router-applyd-owned nftables timeout set and trusted-LAN address validation.
- Added sampled 30-day gateway availability/outage insights and bounded local
  public-IP transition history.
- Added fixed Gateway Health recovery actions for WAN reconnect, DNS/DHCP restart
  and WireGuard restart without exposing arbitrary service names or shell access.
- Moved Recovery/backup/pfSense migration tools to the Recovery workspace while
  keeping authentication/security controls in Security.
- Expanded connected-device state with Online, Last seen and New indicators from
  existing bounded DHCP/accounting data.
- Expanded production and GitHub Pages Playwright coverage across all mobile
  dashboard routes, pushed-menu behavior, overflow, desktop frame geometry and
  horizontal startup timeline behavior.
- Expanded the Golden Appliance ISO matrix with installed cold boot, firstboot
  non-reentry, SSH/API readiness, forced routerd supervision recovery, warm
  reboot, existing-install overwrite refusal and undersized-disk refusal.
- Updated release-facing README, installation, Proxmox, validation, release
  security and v0.1.5 release documentation for the new ISO and signed artifacts.

### Release artifacts

The signed release workflow publishes the tested AMD64 Golden ISO and checksum,
signed AMD64/ARM64 distribution archives and manifests, SPDX SBOMs,
`SHA256SUMS`, and GitHub attestations after the exact tagged release passes its
release E2E gate.

## [v0.1.4] — 2026-08-18

### Highlights

- **Golden Appliance ISO for AMD64/Proxmox.** Alpine 3.22, the matching
  `linux-lts` kernel/modules/initramfs, MinimalRouter, Dashboard and runtime
  dependencies are assembled in CI into a bootable 8 GiB Golden disk image.
  The user VM only verifies and raw-copies that image, then reboots into a
  one-shot firstboot wizard.
- **Offline installation by construction.** The live flasher no longer runs
  `apk`, `setup-disk`, `mkinitfs`, target chroots or the MinimalRouter installer.
  This removes the repository-path/package-resolution and live-kernel/target-
  kernel mismatch failure classes found in earlier ISO work.
- **End-to-end appliance validation.** CI flashes a blank VirtIO disk, reboots,
  completes firstboot over `ttyS0`, proves an installed serial root login and a
  real password-authenticated SSH login, then verifies LAN, nftables, kernel/
  modules, canonical state, routerd readiness and Dashboard `:8443`.
- **Release ISO carries update trust.** The signed release workflow builds the
  Golden ISO from the already signed AMD64 payload, requires
  `firmware-signing.pub`, repeats the full QEMU install test, and publishes the
  ISO with SHA-256 verification and GitHub attestation.
- **Serial recovery is first-class.** A dedicated `ttyS0 @ 115200` installer
  entry is available, firstboot follows the selected console, and the installed
  appliance restores a password-protected serial recovery getty.
- Startup diagnostics are anchored to the actual Linux boot ID, retain only the
  last five boots, stop network probes after each milestone succeeds, and become
  completely read-only after the boot capture is complete.
- The local recovery console remains an on-demand tool rather than a daemon and
  no longer keeps an idle refresh goroutine or timer running while waiting for
  operator input.
- Passive appliance work is reduced: per-device accounting collects every five
  minutes, passive SQLite maintenance runs hourly, and WireGuard telemetry avoids
  repeated helper processes when an interface is absent and caches stable state.
- Dashboard polling is visibility-aware. Live WAN byte counters sample every five
  seconds only while the tab is visible; the coherent dashboard snapshot refreshes
  every 30 seconds and immediately refreshes when the operator returns to the tab.
- The Overview can make one lightweight post-connect WAN estimate outside the boot
  critical path and displays it as an approximate download/upload line rate. A
  later full Speed Test replaces that estimate automatically.
- Speed Test temporarily removes QoS only from the active runtime, never from the
  canonical configuration or durable last-good state, and always reconciles the
  canonical runtime before returning. Restore failure enters `RecoveryRequired`.
- Smart Change Preview, conservative PPPoE auto-recovery, one-click network
  diagnostics, Startup Timeline, the local recovery console, and the complete
  English operator guide are part of the same appliance reliability baseline.
- Large unreferenced duplicate dashboard screenshots were removed; the numbered
  documentation screenshot set remains canonical.

### Fixed

- Ambiguous login failures no longer make the optional TOTP field mandatory for
  users who do not have two-factor authentication enabled.
- Runtime status and diagnostic exports now report build-injected release
  version, source commit and build date instead of the stale `v0.1-alpha` label.
- Firmware API preflight and A/B staging now share one signed-appliance candidate
  validation boundary, including executable/layout checks in addition to hashes.
- Normal A/B staging is forward-only. Returning to an older verified slot remains
  available through the explicit rollback command rather than signed-release
  replay through the ordinary stage path.
- GitHub Beta releases use a draft-first flow, with release build metadata
  embedded in the Go binaries. The workflow reports when repository-level
  release immutability is not enabled.
- Golden ISO build metadata now carries the real version, source commit and build
  date instead of producing `unknown` commit/date values in appliance binaries.
- The final ISO CI harness no longer falsely fails when Alpine prints `sshd` at
  the start of an `rc-update` line or when the real `INSTALLED_SSH_OK` marker has
  already been consumed by the authenticated SSH verification step.

## [v0.1.2] — 2026-08-15

First repository-native signed Beta release. The release contains AMD64 and ARM64
install archives, Ed25519-signed appliance manifests, SHA-256 checksums, SPDX
SBOMs and GitHub attestations, built from an SSH-signed release tag.

### Added

- Public, interactive GitHub Pages dashboard demo with synthetic documentation
  data. It never connects to a router or contains production credentials.

### Fixed

- **Boot ordering: forwarding is no longer enabled before the firewall exists.**
  `applyKernelHardening` used to set `net.ipv4.ip_forward=1` before `nft -f` ran.
  On a cold boot the `inet minimalrouter` table does not exist yet, so there was
  a window where routing was on and the kernel default ACCEPT policy was the only
  thing between WAN and LAN. Forwarding is now switched on by a separate
  `enableIPForwarding()` call that runs only after the policy is proven loaded,
  on the apply, startup-reconcile and rollback paths alike.
- **Boot ordering: `router-applyd` now declares `after net`.** Only `routerd`
  depended on `net`, so OpenRC left the relative order of the network service and
  the privileged helper undefined; `ifup` could re-run against a LAN address
  `configureRuntimeLAN()` had just installed.
- **Installer now owns `/etc/network/interfaces`.** A stock `setup-alpine` host
  keeps `iface eth0 inet dhcp`, which competes with pppd for the WAN and delays
  boot on `need net`. The isolated lab has always written a `manual`-only file by
  hand (`scripts/lab/payloads/mr-install.sh`), so every lab result was produced on
  a host where this was already fixed and no installed system got the benefit.
  The previous file is saved to `/etc/network/interfaces.minimalrouter-backup`.
- **QoS is no longer applied before the PPPoE restart that destroys it.** In
  `installAndActivate` shaping was attached to `ppp0` and then the same apply
  restarted pppd, which recreates the interface and drops every qdisc; the
  verification immediately below therefore always logged a missing qdisc. The
  startup-reconcile and rollback paths already had the correct order.
- **Graceful shutdown.** Neither daemon handled SIGTERM, so OpenRC always killed
  them hard after the 10-second retry window and every deferred close in
  `routerd` was unreachable — SQLite never got a clean close on reboot.
- **Canonical reconcile budget.** `routerd` gave `Reconcile` 150s while the
  privileged apply budget is 2 minutes x 2 attempts, so a transport retry could
  be cancelled halfway and turned into a fatal start. The budget is now derived
  from the helper constants (`apply.ReconcileBudget`), and `routerd.initd`
  `start_post` waits longer than it.
- **Telemetry cost.** `RuntimeSnapshot` spawns eight short-lived `doas wg show`
  processes per call, and the Overview polls `/api/v1/system` every two seconds
  for the bandwidth chart. Snapshots are now shared behind a one-second cache.
- Readiness marker is opened with `O_CREATE`, so a manual start no longer fails
  fatally when the OpenRC `start_pre` hook has not pre-created the file.
- Management certificate is cached instead of being re-read and re-parsed from
  disk on every TLS handshake.
- Speed test: uploads are timed from the first body byte rather than from before
  connection setup, the run is bound to the request context, and concurrent runs
  are rejected instead of halving each other's result.
- `applyKernelHardening` reasserts `nf_conntrack_max` and the default
  `rp_filter`, which previously existed only in the boot-time sysctl file.

### Fixed (dashboard)

- **Appliance health is now actually displayed.** `/api/v1/health` and the whole
  `internal/health` package existed, and `ApplianceHealth` was even declared in
  `api-types.ts`, but nothing in the dashboard ever called the endpoint —
  including while `docs/APPLIANCE_HEALTH.md` described the banner in the present
  tense. Overview now renders it, and the DNS chip and notification bell are
  driven by it.
- **Removed status elements that were green regardless of state:** the hardcoded
  DNS chip, the unconditional "Within normal operating range" resource note, the
  notification bell that always reported no alerts, and the static
  "Setup complete" pill.
- **Storage pressure is visible.** `runtime.storage` was populated by the backend
  and rendered nowhere, so the first sign of trouble was a configuration save
  failing with HTTP 507 at 90% usage. There is now a chip plus warning and
  critical banners.
- **Gateway latency outages are drawn as gaps.** A failed probe has no latency;
  substituting `0` rendered an outage as the best possible result.
- Dynamic DNS status card reports the configured provider instead of whichever
  tab is open, and the enable toggle can no longer switch on a provider other
  than the one shown.
- The LAN prefix selector, which the state machine rejects on every submit
  ("live LAN subnet changes are unsupported"), is now read-only, and the netmask
  is derived from the prefix instead of a `/16`-or-`/24` branch that produced a
  netmask disagreeing with the CIDR for every other length.
- Theme choice persists across reloads and honours `prefers-color-scheme`.
- Confirmation countdown no longer restarts on every 15-second poll.

- Proxmox live-cutover DDNS reliability: `router-applyd` now raises the
  loopback interface/address when generic networking is intentionally disabled
  and enforces `root:inadyn 0640` for the generated No-IP/Cloudflare config in
  both normal apply and boot reconciliation. This prevents local DNS failure
  and the misleading inadyn “Missing .conf file” state.

### Added

- **Port forwards now work, over the WireGuard tunnel.** Rules were stored,
  validated, imported from pfSense, counted in the UI and editable — but the
  nftables generator contained no `dnat` or `prerouting` chain at all, and
  validation rejected every enabled rule, so the panel could only ever produce an
  error. The generator now emits a `prerouting` DNAT chain in which every rule is
  bound to the WireGuard server interface. WAN exposure remains unsupported:
  a DNAT rule matching `ppp0` or the WAN interface is impossible to generate, and
  a regression test asserts it.
- **Per-device traffic accounting** (`accounting.enabled`, opt-in). Two dynamic
  nftables sets count forwarded bytes per LAN address; `routerd` folds them into
  calendar-month buckets, treating the counter reset caused by every apply as a
  reset rather than as negative traffic. Only byte totals per address are stored —
  no ports, destinations or payload. New `GET /api/v1/accounting` and a Traffic
  dashboard section.
- **DHCP reservations in the dashboard.** dnsmasq already received `dhcp-host=`
  for every static lease; there was simply no way to create one outside a
  hand-written API call. The device table now has a reservation editor that warns
  when the chosen address falls inside the dynamic pool.
- **Firewall custom-rule editor.** The generator has always emitted custom rules
  into all four input/forward x allow/deny positions; the capability had no UI.
- **30-day gateway history.** Raw samples are pruned after 7 days, so proving an
  ISP problem from last month was impossible. Samples are now also rolled up
  hourly (400-day bound, ~10k rows) and `?window=30d` is served from that table.
- Static DNS records (`dns.records`): fixed name → IP entries served by the
  local resolver via `host-record=` regardless of DHCP, for hosts with static
  addressing (e.g. `immich.local` on the isolated media network).
- Isolated extra LAN segments (`firewall.extra_lans`): a second network behind a
  dedicated router interface with no WAN/LAN egress and no router services
  (no DHCP/DNS). Only the listed source networks may reach the single exposed
  service (`dst_ip:dst_port`); input is anti-spoofed and ICMP-only, everything
  else is dropped by the default policy. Used for the isolated Immich media
  network (`10.20.30.0/24`).

## [v0.1.0] — 2026-08-03

Beta milestone: the full system is validated and running in production on
Proxmox VM 108. See the GitHub release on `minimalrouterhome`.

### Added

- WireGuard peer provisioning by name only: the router auto-assigns the next
  free client IP in the subnet and defaults the server endpoint to the DDNS
  domain (`nextFreeWireGuardIP` with subnet-bound allocation).
- Central Security page: firewall posture, failed-login and CSRF/origin-reject
  counters, and a bounded live security-events feed; account controls moved into
  the VP profile dropdown.
- Overview security chips (firewall, rejected requests, previous login) and a
  router-icon sidebar with the revision pinned at the bottom.

### Fixed

- Production deploy procedure hardened: binary swap now stops services first
  (avoiding `Text file busy`) and gunzips on the guest before install.

## [v0.1.1] — 2026-08-03

### Added

- `trusted_networks` management access gate: only source networks listed in the
  config (plus loopback) can reach the administrative Web UI/API; enforced on the
  real TCP peer address before authentication, never via forwarded headers, with
  an operator-lockout guard on configuration changes and a Security-tab panel for
  adding/removing CIDR networks. Does not replace the administrator password.
- Bounded storage-pressure policy with explicit 80% warning and 90% critical
  thresholds, authenticated runtime telemetry, and HTTP 507 rejection of durable
  management mutations when safe persistence cannot be guaranteed.
- Periodic SQLite retention maintenance and passive WAL checkpoints without
  `VACUUM` or forwarding-plane interruption.
- Bounded `routerd` and `router-applyd` log rotation (1 MiB active logs, four
  compressed rotations) in Alpine installation and distribution paths.
- Central authenticated appliance-health model with Healthy, Warning, Degraded,
  Recovery required, and Unknown states covering recovery, storage, memory,
  conntrack, time, WAN/gateway, core supervision, DNS/DHCP, PPPoE, WireGuard,
  update state, and encrypted-backup age.
- Overview appliance-health banner with independent 15-second refresh and concise
  explanations for non-healthy signals.
- Durable update-operation journal for crash-safe A/B activation and rollback.
- Durable privileged-operation intent and completed-result records written around
  each `router-applyd` side-effect boundary.
- Recovery-safe bootstrap executables independent of the candidate firmware slot.
- Failure-injection coverage for interrupted activation, rollback, corrupt
  journals, state-write failures, and concurrent update operations.
- Deterministic router failure scenarios covering lost privileged responses,
  confirmation-response loss, simulated power loss during pending changes,
  WireGuard-only management changes, failed automatic rollback, SQLite commit
  failure, unverified helper results, boot reconciliation, incomplete helper
  intents, corrupt helper metadata, and two-phase confirmation ordering.
- Explicit `RecoveryRequired` transaction and RPC outcome for runtime states whose
  commit or rollback has not been verified.
- Allowlisted `RECONCILE` privileged operation that may supersede unresolved
  helper journal state only by applying and verifying SQLite canonical state.
- Separate `COMMIT_CONFIRMED` phase after runtime confirmation and SQLite commit.
- Failure-scenario matrix for IPC, power, process, storage, firewall, DHCP/DNS,
  PPPoE, WireGuard, update, backup, restore, and target-Proxmox testing.
- Fuzz targets for malformed unauthenticated API requests and update journals.
- Isolated WAN-router-LAN network namespace laboratory covering DHCP, DNS, NAT,
  firewall, TCP, UDP, parallel flows, packet loss, latency, and WAN port checks.
- API and update-state performance workflows with `ns/op`, `B/op`, and
  `allocs/op` artifacts.
- ARM64 QEMU smoke testing for recovery-safe commands.
- High-confidence `gosec`, `shellcheck`, `actionlint`, Linux binary inspection,
  and executable-stack rejection.
- Current validation document separating automated evidence from target-host
  Proxmox and hardware gates.
- Expanded Proxmox pilot, testing, recovery, and evidence documentation.
- Professional project README, documentation index, governance, privacy,
  contribution, support, release, and community documentation.
- Dashboard screenshot and synthetic documentation data.
- Local recovery console for credential reset, LAN repair, snapshot restore, and
  factory reset with session revocation and undo snapshots.
- DNS Filter device profiles and scheduled Kids profile workflow.
- Frontend unit and Playwright E2E coverage.
- Ed25519 release manifests, SHA-256 checksums, SPDX SBOMs, provenance, and
  explicit A/B staging/activation/rollback.

### Changed

- Nonessential gateway sample/reconnect history is shed under critical storage
  pressure while live probing and in-memory gateway health continue.
- Recovery and configuration writes remain fail-closed under critical storage
  pressure; read-only status, previews, verification and encrypted backup export
  stay available.
- Ambiguous `routerd` to `router-applyd` transport failures retry the exact same
  transaction ID so the helper can return its persisted idempotent result.
- Privileged mutations write an intent record before side effects and a validated
  final result afterward; an incomplete intent blocks ordinary mutation.
- Privileged transaction, pending-confirmation, and last-good records are
  structurally validated and fail closed when unreadable or inconsistent.
- WireGuard key, port, address, peer, and route changes require commit-confirm
  while management is WireGuard-only.
- Commit-confirm now follows a two-phase persistence order: verify candidate
  runtime, commit the exact candidate revision to SQLite, then record helper
  `last-good` and clear pending state.
- A failed explicit final helper commit retry uses a fresh transaction ID while
  transport retries inside the same attempt retain the same ID.
- A failed automatic commit-confirm rollback retains pending/candidate access,
  blocks overlapping configuration, schedules another attempt, and uses a fresh
  rollback transaction ID rather than replaying a cached failed response.
- Core GitHub CI actions and artifact upload use v7.
- Dashboard development uses TypeScript 6.0.3 and Node.js type definitions 26.1.2.
- TypeScript 6 CSS side-effect import checks are satisfied with the Vite client
  declaration rather than disabling the stricter compiler behavior.
- Active A/B slots now supply `routerd`, `router-applyd`, and dashboard assets
  through stable dispatchers.
- Update and recovery commands always execute from an independent bootstrap
  payload, preventing a candidate slot from replacing rollback tooling.
- Update staging now re-verifies copied files against the signed manifest and
  performs atomic, synchronized filesystem operations.
- Recovery authentication reset, LAN change, snapshot restore, and factory reset
  use transactional SQLite operations.
- CLI help and read-only status commands avoid privileged side effects.
- The release signer safely handles raw Ed25519 keys and can emit the public trust
  anchor covered by the signed manifest.
- Documentation now treats dated resource/security reports as historical evidence
  and uses `docs/CURRENT_VALIDATION.md` for current repository status.
- Proxmox guidance explicitly requires read-only VM discovery, isolated LAN,
  test/NAT WAN, graceful lifecycle handling, and pfSense rollback.
- The first-run wizard uses discovered interface choices and external CSS.
- `router-applyd` starts with no-new-privileges, disabled dumpability, bounded
  resources, fixed executable path, and sanitized loader environment.
- Node.js remains build-time only; the router runtime is Bash-free.

### Fixed

- Lost IPC responses after a completed apply or confirmation no longer force an
  unnecessary unknown outcome when the helper can return its saved result.
- A helper restart after an incomplete privileged operation can no longer treat
  the same request as fresh and repeat side effects.
- A different transaction can no longer bypass an unresolved helper intent or
  `RecoveryRequired` result.
- Corrupt or valid-but-empty helper metadata is no longer treated as absent state.
- Privileged RPC responses with contradictory success, verification, rollback, or
  recovery flags are rejected.
- Privileged confirmation now recognizes WireGuard control-plane changes that can
  break a WireGuard-only management path.
- A rollback that fails verification is no longer falsely reported as
  `RolledBack`; it is reported as `RecoveryRequired`.
- SQLite commit failure reports `RolledBack` only after a successful, verified
  privileged restoration of the previous configuration.
- Helper `last-good` no longer advances before the corresponding SQLite canonical
  commit during disruptive confirmation.
- Failure to acknowledge helper `last-good` after SQLite commit no longer enables
  timeout rollback of the now-canonical candidate.
- A crash between update pointer changes can no longer silently lose the intended
  activation/rollback transition; journal reconciliation restores consistency.
- Corrupt state no longer leaves a blocking partially staged version.
- State-save failures remove incomplete final slots.
- Unsafe, broken, absolute, or traversal update pointers are rejected.
- Recovery session-deletion failures roll back the entire credential/configuration
  transaction.
- Raw 64-byte signing keys no longer risk scanner-reported ignored close errors.
- Dashboard TypeScript 6 builds accept reviewed CSS module side effects.
- Clean Alpine CI exercises the signed update, active slot, dashboard marker, and
  rollback path.
- TOTP disable validates the request, current password, code, and session
  revocation in the correct order.
- Distribution builds create staging directories before copying binaries and
  dashboard assets.

### Security

- Critical disk pressure blocks durable management mutations rather than allowing
  runtime changes to be reported successful without persistent evidence.
- Health collection is read-only and does not inspect or return PPPoE passwords,
  WireGuard private keys, provider tokens, administrator credentials, backups, or
  other secret material.
- Signed staging rejects untrusted keys, unsafe paths, symlinks, non-regular
  files, hash mismatches, duplicate versions, and package-supplied hooks.
- The verify-to-copy window is closed by re-verification of staged files.
- Update/recovery dispatchers use a fixed PATH and remove loader/environment hooks.
- Privileged side effects are never started without a durable intent marker.
- Unknown privileged outcomes block future mutation until canonical
  reconciliation succeeds.
- Only the typed `RECONCILE` path may override unresolved helper journal state;
  ordinary apply and confirmation operations remain blocked.
- Runtime data, credentials, private keys, backups, packet captures, databases,
  VM images, and private network inventory are rejected by repository hygiene.
- Recovery has no WAN endpoint and credential changes revoke sessions.
- Device-profile rules are evaluated before established-connection acceptance so
  expired policy flows are not grandfathered.
- QoS activation is non-fatal everywhere: a missing or inactive qdisc no longer
  aborts apply, verify, or boot reconciliation; it is logged and retried on the
  next apply cycle.
- Squid shuts down cleanly on service stop via a bounded `shutdown_lifetime`.
- Minimum administrator password length is 12 characters (was 15) to match the
  deployed first-run credentials.

### Known limitations

- Beta; not yet supported as an unattended production firewall.
- v0.1.4 now has a tested, checksummed and attested AMD64 Golden release ISO, but
  the fully qualified installed-disk target is still SeaBIOS/MBR; UEFI target
  qualification and owner-qualified recovery media remain open gates.
- Real owner-Proxmox Golden-ISO cutover, repeated PPPoE/reboot testing, external
  scans, long-duration, full-disk, inode-exhaustion, read-only-filesystem,
  process-kill, and destructive power-loss evidence is still required.
- IPv6 parity, VLAN workflows, multi-WAN, HA, IDS/IPS, and a broad package
  ecosystem are not current stable features.
- Same-kernel namespace throughput is not a physical or VirtIO performance claim.
