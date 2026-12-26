# Dashboard design

Minimal Router uses a calm, minimal appliance UI: clear hierarchy, restrained
color and technical detail only where it helps the operator make a decision.

## Principles

- **Status before statistics.** Say online, degraded or offline before showing raw numbers.
- **One clear action.** Avoid competing primary buttons.
- **Progressive detail.** Keep the overview concise; configuration belongs in dedicated sections.
- **Semantic color only.** Blue = action/selection, green = healthy, amber = warning, red = failure/destructive.
- **No fake telemetry.** Missing data is shown as unavailable, never simulated.
  A status element must be driven by a measurement, not by the presence of
  configuration: a service being *enabled* is not evidence that it is *working*.
  A failed probe is drawn as a gap, never as a zero.
- **Safe changes are visible.** Confirmation, rollback and recovery states must be obvious.

## Overview and page headers

Horizon and Silver share a top bar, a landscape header and a grid of cards.
The first line describes the connection. If a health check needs attention,
its explanation and a link to the relevant page belong near the status.
Only an actual measurement can establish health.

Hourly traffic gives the landscape its outline. The chart uses the router's
time. Keep the contour lines quiet and reflect the mountains in the water.
The sun indicates time of day. Readers can inspect a point with the pointer
or the keyboard. Respect reduced motion when moving between samples.

After the header, pair health with device usage. Keep live bandwidth and
gateway quality on separate axes. Follow them with links to services,
system readings, active devices and the most recent start. Use text to
distinguish a configured service from one that has answered a probe.

## Connected devices

The device view should support quick scanning and actions without becoming a
full network-management table. It combines hostname/IP/MAC and lease data
with **Online**, **Last seen**, and **New** state derived from bounded DHCP and
accounting evidence. Static leases are clearly marked, Wake-on-LAN remains
available where applicable, and a device can be paused from Internet access for
15 minutes, 1 hour, or until resumed.

Search filters by device name, IP or MAC.

## Navigation and responsive behavior

| Group | Pages |
| --- | --- |
| Overview | Overview |
| Internet | Gateway Quality, QoS / SQM, DynDNS |
| Network | LAN & DHCP, Wi-Fi AP, WireGuard |
| Protection | Firewall, DNS Filter, Squid Proxy |
| Activity | Traffic, DNS Activity |
| System | Security, Recovery, Logs, About |

On desktop, pointer and keyboard users can open a list of pages in each
group. On a phone, six fixed bottom tabs open the first page of each group.
The other pages are linked beside the heading. Search runs locally and
includes shortcuts to individual settings.

On narrow screens, stack the cards and start-up milestones. Tables can
scroll horizontally when stacking would hide important network data.
Keep actions reachable above the bottom tabs, particularly during setup,
confirmation and recovery.

## Typography and accessibility

Use Geologica for Horizon and Inter for Silver, with system fallbacks.
Do not bundle proprietary fonts.

Requirements:

- readable contrast in light and dark themes;
- visible keyboard focus;
- labels not dependent on color alone;
- semantic HTML for tables/forms/status messages;
- reduced motion respected where motion exists.

## Implementation rule

The React source should keep presentation in CSS rather than runtime inline style
objects. CI enforces this boundary. Visual changes should preserve the current
information hierarchy unless there is a clear usability reason to change it.

## Page layout

Use two adjacent cards for settings that divide naturally into Configuration
and Preferences. Stack them on narrow screens. Retain every supported field,
action, validation step, and recovery flow when reorganizing a page.

Use one editor for each group of related settings. Validate changes, show
a preview and keep the draft if the operator cancels. If a poll reports a
different saved value while an edit is in progress, let the operator review
the conflict and explicitly load the newer settings. Only offer a change
when the current configuration is available.

Keep large device lists, usage tables, firewall rules and audit tables full
width. Give each WireGuard peer its own controls. Clear one-time client
configurations on dismissal, navigation and sign-out.

Horizon and Silver are independent of Light and Dark. Shared panels must work
in all four combinations. Theme changes must preserve unsaved form drafts.

Traffic insights use UTC hourly/daily byte aggregates, retained for 32 days;
monthly accounting and its retention control remain available. The three
panels share a single snapshot and period. Distribution means share by device,
not inferred application categories. The peak is an average over a collection
interval, not a line-speed measurement. Samples are taken every five minutes.
Disabling accounting deletes the byte history. There is no historical backfill.

Firewall activity uses aggregate input/forward packet counters collected every
minute, independently of per-device accounting. The chart covers the most
recent 24 hours; active connections is a current conntrack measurement.
Observation chains bracket the existing default-deny chains without changing
their verdicts. The privileged helper exposes only sanitized aggregates from
a fixed read operation. Boot/table generations and collection gaps establish
new baselines. At most 25 hours of minute aggregates remain stored.

Missing samples are gaps, never fabricated zeros. A successful idle sample is
zero. Request failures and stale collections must be distinguishable from
healthy or empty data. Demo data belongs only in the explicit demo build.

Scrollable panels must have bounded height so long histories never stretch
a neighbouring card. Public-IP history supports keyboard scrolling. Sticky
table headers use opaque theme surfaces. Keep status text at 4.5:1 contrast
and preserve warning/off labels. Align the desktop toolbar and pages to one
centred 1480px measure, including on ultrawide displays. Device identities
stay on one desktop line with full names available through their title;
keep common actions adjacent and scroll dense columns within the table.

Overview uses Active devices: addresses with a positive routed-byte delta
recorded within the last ten minutes, sorted by latest collection time. The
collector samples every five minutes; Last seen labels collection time, not
a connectivity probe. Quiet and local-only devices may be absent. Use the
appliance clock, include recent activity across month boundaries, and expire
old observations even when no newer history arrives. Disabled accounting or
a failed request shows an unavailable state, never a zero-connected claim.
View all devices leads to the complete LAN/DHCP Known devices list, with its
leases, history, reservations and actions preserved.
