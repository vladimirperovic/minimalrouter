import type { DNSActivity, DNSRecentLookups } from "../api-types";
import { byHour } from "./periods";

// Synthetic lookups for the public demo. Every number is made from one list, so totals, devices and sites agree.
const devices: Record<string, [address: string, hostname: string]> = {
  mac: ["192.168.1.20", "studio-mac"], printer: ["192.168.1.21", "office-printer"], nas: ["192.168.1.30", "home-nas"],
  tv: ["192.168.1.42", "living-room-tv"], tablet: ["192.168.1.61", "kids-tablet"], console: ["192.168.1.64", "gaming-console"],
};
const sites: Array<[site: string, category: string, weight: number, used: string, host: string]> = [
  ["googlevideo.com", "youtube", 150, "tv tablet", "rr2---sn-demo"], ["apple.com", "", 118, "mac", "gateway"], ["github.com", "", 92, "mac", "api"], ["roblox.com", "roblox", 74, "console tablet", "apis"],
  ["youtube.com", "youtube", 66, "tv tablet mac", "www"], ["icloud.com", "", 61, "mac", "p52-content"], ["gstatic.com", "", 58, "mac tv tablet", "fonts"], ["netflix.com", "", 52, "tv", "api-global"], ["nflxvideo.net", "", 47, "tv", "occ-0-demo"],
  ["cloudflare.com", "", 39, "mac nas", "cdnjs"], ["steampowered.com", "steam", 36, "console", "store"], ["steamcontent.com", "steam", 31, "console", "cache3-demo"], ["twitch.tv", "twitch", 29, "console", "gql"], ["googleapis.com", "", 28, "mac tablet tv", "www"],
  ["microsoft.com", "", 24, "mac", "login"], ["spotify.com", "", 22, "mac", "spclient"], ["whatsapp.net", "", 21, "mac", "media"], ["wikipedia.org", "wiki", 17, "mac tablet", "en"], ["instagram.com", "instagram", 16, "mac", "i"], ["mozilla.org", "", 15, "mac", "push"],
  ["ntp.org", "", 14, "nas printer tv", "pool"], ["docker.io", "", 13, "nas", "registry-1"], ["npmjs.org", "", 12, "mac", "registry"], ["rbxcdn.com", "roblox", 12, "console tablet", "tr"], ["duckduckgo.com", "", 11, "mac", "duckduckgo"], ["openstreetmap.org", "", 9, "mac", "tile"],
  ["debian.org", "", 9, "nas", "deb"], ["bbc.co.uk", "", 8, "mac tv", "www"], ["reddit.com", "", 8, "mac", "www"], ["crates.io", "", 6, "mac", "static"], ["plex.tv", "", 6, "nas tv", "plex"], ["hp.com", "", 5, "printer", "connectivity"], ["letsencrypt.org", "", 3, "nas", "acme-v02.api"], ["kernel.org", "", 2, "nas", "cdn"],
];
const parts = sites.flatMap(([site, category, weight, used]) => used.split(" ").map((device, i, all) => ({ site, category: category || undefined, device, share: weight / all.length * (1 + (i - (all.length - 1) / 2) * .3) })));
const whole = parts.reduce((sum, part) => sum + part.share, 0);

/** Lookups follow the use of the line, on top of what devices ask for while nobody is around. */
export function demoLookupHistory(url: URL, settings: { enabled: boolean; retention_days: number }, cleared: boolean, usage: (start: number, seconds: number) => { rx: number }): DNSActivity {
  const period = url.searchParams.get("period") || "today", address = url.searchParams.get("device") || "", search = url.searchParams.get("q") || "";
  const now = new Date(), day = new Date(now).setUTCHours(0, 0, 0, 0), kept = period === "30d" ? 30 : period === "7d" ? 7 : 1, step = byHour(period) ? 3_600_000 : 86_400_000;
  const from = day - (period === "yesterday" ? 1 : kept - 1) * 86_400_000, until = period === "yesterday" ? day : now.getTime(), last = Math.floor(until / 1000) - 60;
  const mine = settings.enabled && !cleared ? parts.filter(part => !address || devices[part.device][0] === address) : [], fraction = mine.reduce((sum, part) => sum + part.share, 0) / whole;
  const points = Array.from({ length: Math.max(1, Math.ceil((until - from) / step)) }, (_, i) => {
    const start = from + i * step, seconds = Math.min(step, until - start) / 1000;
    return { start: new Date(start).toISOString(), lookups: Math.round((usage(start, seconds).rx / 1.6e9 * 520 + seconds / 40) * fraction), observed: settings.enabled && !cleared };
  });
  const total = points.reduce((sum, point) => sum + point.lookups, 0);
  const lookups = (share: number) => fraction > 0 ? Math.max(1, Math.round(total * share / whole / fraction)) : 0;
  const all = sites.flatMap(([site, category]) => {
    const used = mine.filter(part => part.site === site);
    return used.length ? [{ site, category: category || undefined, lookups: lookups(used.reduce((sum, part) => sum + part.share, 0)), devices: used.length, first_seen: Math.floor(from / 1000) + 1500 + site.length * 210, last_seen: last - site.length * 97 }] : [];
  }).sort((a, b) => b.lookups - a.lookups);
  return {
    available: true, enabled: settings.enabled, retention_days: settings.retention_days, period, from: new Date(from).toISOString(), until: new Date(until).toISOString(), device: address || undefined, search: search || undefined,
    collection: { state: settings.enabled ? "active" : "disabled", last_success: now.toISOString() }, history_started_at: mine.length ? new Date(day - 21 * 86_400_000).toISOString() : null, collected_at: now.toISOString(),
    total_lookups: total, unitemized_lookups: 0, site_count: all.length, points, sites: all.filter(item => item.site.includes(search)),
    devices: Object.entries(devices).flatMap(([id, [ip, hostname]]) => {
      const used = mine.filter(part => part.device === id);
      return used.length ? [{ address: ip, hostname, lookups: lookups(used.reduce((sum, part) => sum + part.share, 0)), sites: used.length, last_seen: last }] : [];
    }).sort((a, b) => b.lookups - a.lookups),
    flagged: mine.filter(part => part.category).map(part => ({ address: devices[part.device][0], hostname: devices[part.device][1], site: part.site, category: part.category, lookups: lookups(part.share), first_seen: Math.floor(from / 1000) + 2400, last_seen: last - part.site.length * 97 })),
  };
}

export function demoRecentLookups(url: URL, enabled: boolean, cleared: boolean): DNSRecentLookups {
  const address = url.searchParams.get("device") || "", now = Date.now();
  const entries = enabled && !cleared ? Array.from({ length: 60 }, (_, i) => {
    // Walks through the list in uneven steps, so that busy names come more often and nothing looks sorted.
    const [site, category, , used, host] = sites[(i * 7 + (i % 3) * 5) % (i % 4 ? 12 : sites.length)], names = used.split(" "), [ip, hostname] = devices[names[i % names.length]];
    return { at: new Date(now - i * 31_000 - i % 5 * 9_000).toISOString(), address: ip, hostname, name: site.startsWith(`${host}.`) ? site : `${host}.${site}`, site, category: category || undefined, count: i % 4 === 1 ? 2 + i % 3 : 1 };
  }).filter(entry => !address || entry.address === address) : [];
  return { available: true, enabled, entries };
}
