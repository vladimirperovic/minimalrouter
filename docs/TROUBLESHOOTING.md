# Troubleshooting

Minimal Router OS is **Beta (v0.6.1)** networking software for controlled pilots.
Troubleshooting must not leave the active network exposed or unavailable. Restore
the known-good router first when a test causes an outage, then investigate on an
isolated network.

## First response

1. Keep or regain local console access.
2. Disconnect the candidate WAN if firewall state is uncertain.
3. Restore the established router when normal connectivity is required.
4. Record the exact Minimal Router commit and Alpine version.
5. Preserve only the minimum redacted evidence needed to reproduce the problem.

Never publish administrator credentials, PPPoE secrets, provider tokens,
WireGuard profiles or QR codes, backup archives, session cookies, CSRF tokens,
public IP addresses, real hostnames, MAC addresses, or device inventory.

## Collect a safe baseline

Run these commands from the local console:

```sh
cat /etc/alpine-release
uname -a
ip -brief link
ip -brief address
rc-service router-applyd status
rc-service routerd status
rc-update show | grep -E 'routerd|router-applyd'
df -h
free -m
```

Before sharing output, replace interface-adjacent identifying data with synthetic
labels and remove all addresses that are not documentation examples.

## Dashboard does not open

Check, in order:

- the client is attached to the isolated LAN, not the WAN bridge;
- the selected LAN interface is up;
- the client received an address and route;
- `routerd` is running;
- the browser is using HTTPS;
- the Host header or destination address matches the configured management path;
- another service is not already using the management port;
- the client address is inside one of the **Trusted networks**. The firewall drops
  dashboard connections from any other source without an answer.

```sh
rc-service routerd status
ip -brief address
ss -lntp
```

Do not expose the dashboard on WAN as a workaround. Remote administration should
use WireGuard after local setup.

## `router-applyd` is not running

```sh
rc-service router-applyd status
rc-service router-applyd restart
```

If it stops again, inspect the local service log and file ownership. The helper and
the services it starts can change only the files they need, so a local change that
moves a service configuration, cache or log elsewhere ends in "Permission denied".
`/etc/resolv.conf` is rewritten whenever the helper starts. Do not run
`routerd` as root to bypass the helper boundary. That removes a core security
control and is not a supported diagnostic step.

## Configuration remains pending

Disruptive changes may enter an awaiting-confirmation state. Confirm the change
only after verifying management and expected connectivity from the intended LAN.
If confirmation is not possible, allow the transaction to roll back.

Do not repeatedly reapply the same change without understanding why verification
or confirmation failed.

## No DHCP lease on LAN

Check:

- the correct interface was assigned to LAN;
- no other DHCP server is active on the isolated segment;
- the interface has carrier and is up;
- `dnsmasq` is running;
- the configured subnet and pool are valid and non-overlapping.

```sh
ip -brief link
rc-service dnsmasq status
```

Avoid connecting the test LAN to a production segment with an existing DHCP
server.

## DNS fails but IP connectivity works

Check the generated DNS service state, upstream reachability, and whether the
global blocklist is affecting the requested name. Use a neutral test domain and
compare a direct address test with a DNS lookup.

Do not disable the firewall broadly to diagnose DNS. Change one bounded variable
at a time and preserve rollback.

## No outbound internet connectivity

Verify:

- WAN has the expected test-network address or PPPoE state;
- the default route is present;
- IPv4 forwarding is enabled;
- the generated `nftables` policy loaded successfully;
- NAT applies to the intended WAN interface;
- the upstream test router allows traffic from the candidate WAN.

```sh
ip route
sysctl net.ipv4.ip_forward
nft list ruleset
```

Treat firewall output as potentially sensitive. Redact public addresses,
interface descriptions, hostnames, and comments before sharing.

## PPPoE does not connect

Use test credentials where possible. Verify the physical or virtual WAN path,
VLAN requirements outside the current supported profile, MTU expectations, and
that credentials were entered through the application rather than stored in the
repository or shell history.

A first real owner-Proxmox PPPoE/Internet pilot has passed. The remaining target
validation is repeatability: explicit disconnect/reconnect, reboot recovery,
longer stability, and recovery together with WireGuard/DDNS. Keep the known-good
router ready for immediate restoration while those gates remain open.

## WireGuard peer cannot connect

Check:

- WireGuard was explicitly enabled;
- the peer has a unique address;
- the client uses the correct public key and endpoint;
- the external UDP path reaches the router;
- management is attempted through the tunnel, not directly from WAN;
- system time is correct.

Never attach a client profile or QR code to a public issue. Generate a new peer if
a private key or preshared key may have been exposed.

## "Failed to load ldlinux.c32" after an Alpine update

A kernel update on a router installed from the ISO of v0.5.0 or earlier replaces
its boot loader with one that cannot start it. The router keeps working until it
restarts. Installers since v0.6.0 turn this off, so run it before any kernel update.

If the update is already installed and the router still runs, do not restart it.
Export an encrypted backup in the dashboard first. Then, as also after a failed
start, install from the v0.6.1 ISO on a blank disk and restore the backup.

## Dynamic DNS stopped after moving to Alpine 3.25

The `inadyn` package in Alpine 3.25 crashes as soon as it starts, and saving
Dynamic DNS settings ends with `Cloudflare DDNS: inadyn failed`. Images and
installers from v0.5.1 use the package from Alpine 3.24. After an operating
system upgrade of your own, check it and switch once. First
[allow package downloads](INSTALLATION.md#alpine-packages-on-a-running-router):

```sh
inadyn --version                     # "Illegal instruction" means it is affected
echo '@alpine-3.24 https://dl-cdn.alpinelinux.org/alpine/v3.24/community' >> /etc/apk/repositories
apk update
apk add inadyn@alpine-3.24 inadyn-openrc@alpine-3.24
```

Only the packages that name the tag come from that repository. Then save the
Dynamic DNS settings again or restart the router.

## High disk use

Check logs, snapshots, build artifacts, and temporary files. Do not delete the
canonical state database or current transaction markers while the services are
running.

```sh
df -h
du -x -h /var/lib/minimalrouter /var/log 2>/dev/null | sort -h | tail
```

From 90 % usage the dashboard refuses configuration changes (HTTP 507) while
routing, DHCP and DNS keep working; you can still sign in, read the status and
export an encrypted backup. On a completely full disk sign-in is refused too, so
use SSH from the LAN or the console to free space. Take an encrypted backup
before manual cleanup. Real full-disk, inode-exhaustion and read-only-filesystem
behaviour on the target platform remain validation gates.

## Reboot or power-loss recovery problem

Disconnect WAN if policy state is uncertain and use the local console. Record:

- whether both services started;
- whether the last committed configuration loaded;
- whether a pending transaction was reconciled or rolled back;
- filesystem errors or read-only mounts;
- interface renaming or missing kernel modules.

Do not repeatedly power-cycle a system with filesystem errors. Restore from a
known-good snapshot or reinstall on a clean test disk.

## Reporting a bug

Use the GitHub bug-report template and follow [SUPPORT.md](../SUPPORT.md). Include:

- exact commit;
- Alpine version and architecture;
- generic hardware or VM layout;
- expected and actual behavior;
- minimal reproduction steps;
- redacted logs;
- whether console access and rollback were available.

Security vulnerabilities must be reported privately according to
[SECURITY.md](../SECURITY.md).
