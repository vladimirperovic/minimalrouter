import type { ReactNode } from "react";

// One hand for every sign: a 24 unit grid, one line weight, round ends.
const icons = {
  /* Actions */
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  chevron: <path d="m6 9 6 6 6-6" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></>,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M5.5 15H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5h8.5A1.5 1.5 0 0 1 15 5v.5" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  grip: <path strokeWidth="2.6" d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" />,
  external: <path d="M8 6h10v10M18 6 6.5 17.5" />,
  edit: <path d="m4 20 .9-4.3L16.2 4.4a2 2 0 0 1 2.9 0l.5.5a2 2 0 0 1 0 2.9L8.3 19.1zM14 6.6l3.4 3.4" />,
  trash: <path d="M4.5 7h15M9.5 7V4.5h5V7M6.4 7l.9 11.8A1.9 1.9 0 0 0 9.2 20.5h5.6a1.9 1.9 0 0 0 1.9-1.7L17.6 7M10.2 11v5.5M13.8 11v5.5" />,
  refresh: <path d="M19.8 4.8v5h-5M4.2 19.2v-5h5M19.2 9.8A7.7 7.7 0 0 0 5.6 7.4M4.8 14.2a7.7 7.7 0 0 0 13.6 2.4" />,
  power: <path d="M12 3.5v8.2M6.9 6.9a7.6 7.6 0 1 0 10.2 0" />,
  pause: <path strokeWidth="2.2" d="M9 6v12M15 6v12" />,
  play: <path d="M8.2 5.6v12.8L18.6 12z" />,
  pin: <path d="M12 20.8v-5.6M8.2 3.6h7.6l-1 5.9 3.4 3.6v2H5.8v-2l3.4-3.6z" />,
  download: <path d="M12 4v11.5M7 11l5 5 5-5M4.5 20h15" />,
  upload: <path d="M12 16V4.5M7 9l5-5 5 5M4.5 20h15" />,
  down: <path d="M12 4.5v15M6 13.5l6 6 6-6" />,
  up: <path d="M12 19.5v-15M6 10.5l6-6 6 6" />,
  updown: <path d="M8 4.5v15M4 15.5l4 4 4-4M16 19.5v-15M12 8.5l4-4 4 4" />,

  /* Header */
  bell: <path d="M18 9a6 6 0 0 0-12 0c0 6-2.5 7-2.5 8.5h17C20.5 16 18 15 18 9zM10 21h4" />,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.6 9.4a2.5 2.5 0 1 1 3.5 2.4c-.8.3-1.1.8-1.1 1.6M12 16.4v.01" /></>,
  account: <><circle cx="12" cy="8.2" r="3.6" /><path d="M5 20c.4-3.6 3.3-6 7-6s6.6 2.4 7 6" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>,
  moon: <path d="M20.5 14.7A8.5 8.5 0 0 1 9.3 3.5a8.5 8.5 0 1 0 11.2 11.2z" />,

  /* Places */
  overview: <><circle cx="12" cy="9" r="4" /><path d="M2.5 17.5h19M7 21h10" /></>,
  internet: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 2.6 4.2 5.7 4.2 9S15 18.4 12 21M12 3c-3 2.6-4.2 5.7-4.2 9S9 18.4 12 21" /></>,
  network: <><path d="M4 11 12 4.5 20 11" /><path d="M6 9.7V19.5h12V9.7" /><path d="M10 19.5V14h4v5.5" /></>,
  protection: <path d="M12 21.5c4.7-1.6 8-5 8-10V5.5l-8-3-8 3v6c0 5 3.3 8.4 8 10z" />,
  activity: <path d="M2.5 18.5h19M4 18.5c2.5 0 3-7 5-7s2.5 3.5 4 3.5 2-10 4-10 1.5 13.5 3 13.5" />,
  system: <path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5" />,

  /* Devices */
  router: <path d="M6 13 4.4 4.2M18 13l1.6-8.8M5.4 13h13.2A2.4 2.4 0 0 1 21 15.4v2.2a2.4 2.4 0 0 1-2.4 2.4H5.4A2.4 2.4 0 0 1 3 17.6v-2.2A2.4 2.4 0 0 1 5.4 13zM7 16.5h.01M14 16.5h3.4" />,
  devices: <path d="M17.5 7V6a1.8 1.8 0 0 0-1.8-1.8H4.3A1.8 1.8 0 0 0 2.5 6v7.2A1.8 1.8 0 0 0 4.3 15H12M7 19h5M10 15v4M16.8 9.5h3a1.7 1.7 0 0 1 1.7 1.7v7.1a1.7 1.7 0 0 1-1.7 1.7h-3a1.7 1.7 0 0 1-1.7-1.7v-7.1a1.7 1.7 0 0 1 1.7-1.7z" />,
  phone: <path d="M9.2 2.8h5.6A2.2 2.2 0 0 1 17 5v14a2.2 2.2 0 0 1-2.2 2.2H9.2A2.2 2.2 0 0 1 7 19V5a2.2 2.2 0 0 1 2.2-2.2zM11 18.2h2" />,
  tablet: <path d="M7 3.2h10A2 2 0 0 1 19 5.2v13.6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5.2a2 2 0 0 1 2-2zM10.8 17.8h2.4" />,
  laptop: <path d="M6.3 5h11.4a1.8 1.8 0 0 1 1.8 1.8v8.7h-15V6.8A1.8 1.8 0 0 1 6.3 5zM2.5 19h19" />,
  desktop: <path d="M4.8 4h14.4A1.8 1.8 0 0 1 21 5.8v8.4a1.8 1.8 0 0 1-1.8 1.8H4.8A1.8 1.8 0 0 1 3 14.2V5.8A1.8 1.8 0 0 1 4.8 4zM12 16v4M8.5 20h7" />,
  tv: <path d="M4.6 5h14.8a1.8 1.8 0 0 1 1.8 1.8v8.4a1.8 1.8 0 0 1-1.8 1.8H4.6a1.8 1.8 0 0 1-1.8-1.8V6.8A1.8 1.8 0 0 1 4.6 5zM7.5 20.5h9" />,
  console: <path d="M7.6 7.5h8.8a5 5 0 0 1 4.9 4.1l.6 3.5a2.6 2.6 0 0 1-4.6 2.1L15.7 15H8.3l-1.6 2.2a2.6 2.6 0 0 1-4.6-2.1l.6-3.5a5 5 0 0 1 4.9-4.1zM8.3 9.8v2.8M6.9 11.2h2.8M15.3 10.4h.01M17.3 12.2h.01" />,
  printer: <path d="M7 8.5V4h10v4.5M7 16H5.3a1.8 1.8 0 0 1-1.8-1.8v-3.9a1.8 1.8 0 0 1 1.8-1.8h13.4a1.8 1.8 0 0 1 1.8 1.8v3.9a1.8 1.8 0 0 1-1.8 1.8H17M7 13.5h10V20H7z" />,
  server: <path d="M6 4h12a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM6 13h12a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2zM7.5 7.5h.01M7.5 16.5h.01M11.5 7.5h5M11.5 16.5h5" />,
  camera: <><path d="M4.6 8H7l1.6-2.5h6.8L17 8h2.4A1.6 1.6 0 0 1 21 9.6v7.8a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 17.4V9.6A1.6 1.6 0 0 1 4.6 8z" /><circle cx="12" cy="13.2" r="3.3" /></>,
  chip: <path d="M8 5.5h8A2.5 2.5 0 0 1 18.5 8v8a2.5 2.5 0 0 1-2.5 2.5H8A2.5 2.5 0 0 1 5.5 16V8A2.5 2.5 0 0 1 8 5.5zM9.5 9.5h5v5h-5zM9.5 2.8v2.7M14.5 2.8v2.7M9.5 18.5v2.7M14.5 18.5v2.7M2.8 9.5h2.7M2.8 14.5h2.7M18.5 9.5h2.7M18.5 14.5h2.7" />,

  /* Functions */
  wifi: <path d="M2.8 9.3a13.5 13.5 0 0 1 18.4 0M6 12.9a8.9 8.9 0 0 1 12 0M9.1 16.4a4.4 4.4 0 0 1 5.8 0M12 19.6h.01" />,
  tunnel: <path d="M2.5 19.5h19M4 19.5V13a8 8 0 0 1 16 0v6.5M8.5 19.5v-6a3.5 3.5 0 0 1 7 0v6" />,
  key: <><circle cx="8" cy="15.8" r="4.3" /><path d="M11.1 12.7 19.6 4.2M15.8 8l3 3M13.3 10.5l1.7 1.7" /></>,
  lock: <path d="M7.4 10.5h9.2A2.4 2.4 0 0 1 19 12.9v5.2a2.4 2.4 0 0 1-2.4 2.4H7.4A2.4 2.4 0 0 1 5 18.1v-5.2a2.4 2.4 0 0 1 2.4-2.4zM8 10.5V7.7a4 4 0 0 1 8 0v2.8M12 14.5v2" />,
  code: <path d="M9.2 2.8h5.6A2.2 2.2 0 0 1 17 5v14a2.2 2.2 0 0 1-2.2 2.2H9.2A2.2 2.2 0 0 1 7 19V5a2.2 2.2 0 0 1 2.2-2.2zM10 9.5h.01M12 9.5h.01M14 9.5h.01M10 12.5h.01M12 12.5h.01M14 12.5h.01" />,
  filter: <path d="M3.8 5h16.4l-6.4 7.7v6.2l-3.6 1.7v-7.9z" />,
  stop: <><circle cx="12" cy="12" r="8.7" /><path d="m5.9 5.9 12.2 12.2" /></>,
  pass: <><circle cx="12" cy="12" r="8.7" /><path d="m8.2 12.3 2.7 2.7 5-5.6" /></>,
  clock: <><circle cx="12" cy="12" r="8.7" /><path d="M12 7v5.2l3.4 2" /></>,
  calendar: <path d="M6 5h12a2.3 2.3 0 0 1 2.3 2.3V18a2.3 2.3 0 0 1-2.3 2.3H6A2.3 2.3 0 0 1 3.7 18V7.3A2.3 2.3 0 0 1 6 5zM3.7 10h16.6M8.2 3v4M15.8 3v4" />,
  history: <path d="M4 12.2A8.2 8.2 0 1 0 6.5 6M4 3.8v4.4h4.4M12 7.6v4.7l3.1 1.9" />,
  tag: <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h5.6a2 2 0 0 1 1.4.6l7.3 7.3a2 2 0 0 1 0 2.8l-5.1 5.1a2 2 0 0 1-2.8 0l-7.3-7.3A2 2 0 0 1 4 11.1zM8.2 8.2h.01" />,
  link: <path d="M10 13.8a4.1 4.1 0 0 0 5.8 0l3-3A4.1 4.1 0 0 0 13 5l-1 1M14 10.2a4.1 4.1 0 0 0-5.8 0l-3 3A4.1 4.1 0 0 0 11 19l1-1" />,
  gauge: <path d="M4.6 18.5a9 9 0 1 1 14.8 0M12 13.8l3.9-4.9M12 13.8h.01M7 13h.01M9 8.9h.01M17 13h.01" />,
  pulse: <path d="M2.5 12.5h4l2.7-7.2 4.3 13.4 2.9-8.2 1.3 2h3.8" />,
  route: <><circle cx="6" cy="18.5" r="2.3" /><circle cx="18" cy="5.5" r="2.3" /><path d="M8.3 18.5H15a3.3 3.3 0 0 0 0-6.5H9a3.3 3.3 0 0 1 0-6.5h6.7" /></>,
  plug: <path d="M6 5h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM8 18v-4h8v4M8.5 5v2.8M12 5v2.8M15.5 5v2.8" />,
  list: <path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />,
  addresses: <path d="M3 17.5h18M5.5 17.5V13M9 17.5V8M12.5 17.5V8M16 17.5V8M19 17.5V13M9 8h7" />,
  book: <path d="M5 5.3A2.3 2.3 0 0 1 7.3 3H19v14.5H7.3A2.3 2.3 0 0 0 5 19.8zM5 19.8A1.9 1.9 0 0 0 6.9 21H19M9 7.5h6" />,
  mail: <path d="M5 5.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM3.6 7l8.4 6 8.4-6" />,
  folder: <path d="M3.5 7a2 2 0 0 1 2-2h3.8l2.2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
  terminal: <path d="M5.5 4.5h13A2.5 2.5 0 0 1 21 7v10a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17V7a2.5 2.5 0 0 1 2.5-2.5zM7 9.5l3 2.5-3 2.5M12.5 15H17" />,
  bug: <path d="M8.2 9V8a3.8 3.8 0 0 1 7.6 0v1M7 9h10v5.5a5 5 0 0 1-10 0zM12 9v10.5M3.5 7.5 7 10.3M20.5 7.5 17 10.3M3 14h4M17 14h4M4.2 20.2l3.5-3M19.8 20.2l-3.5-3" />,
  megaphone: <path d="M4 9.8v4.4h3.5L17 19V5L7.5 9.8zM20.3 9.8v4.4M7.7 14.3l1.2 5.2h2.6l-1-4" />,
  hidden: <path d="m4 4 16 16M9.8 5.8A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.8 3.6M6.3 7.5A16.7 16.7 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.2-1M9.9 9.9a3 3 0 0 0 4.2 4.2" />,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  dice: <path d="M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01" />,
  mask: <path d="M3 8.5c3-1.7 6-1.7 9 0 3-1.7 6-1.7 9 0 .4 5-1.7 8.5-5 8.5-1.9 0-3-1.3-4-1.3S9.9 17 8 17c-3.3 0-5.4-3.5-5-8.5zM7 11.8c1-.7 2-.7 3 0M14 11.8c1-.7 2-.7 3 0" />,
  film: <path d="M5.5 4.5h13a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2zM10 8.8v6.4l5.2-3.2z" />,
  bolt: <path d="M13 2.8 5 13.5h6l-1 7.7 8-10.7h-6z" />,

  /* Keeping */
  archive: <path d="M4.5 4.5h15A1.5 1.5 0 0 1 21 6v2a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 8V6a1.5 1.5 0 0 1 1.5-1.5zM4.8 9.5V18a2 2 0 0 0 2 2h10.4a2 2 0 0 0 2-2V9.5M9.8 13.2h4.4" />,
  file: <path d="M6.5 3h7L19 8.5V19a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM13.5 3v5.5H19M8 13h7.5M8 16.8h5" />,
  disk: <><ellipse cx="12" cy="6" rx="7.5" ry="2.8" /><path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" /></>,
  scale: <path d="M12 4v16M7.5 20h9M4.5 6.5h15M4.5 6.5 2 13a3 3 0 0 0 5 0zM19.5 6.5 17 13a3 3 0 0 0 5 0z" />,
  heart: <path d="M12 20s-8-4.7-8-10.6A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 8 2.4C20 15.3 12 20 12 20z" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof icons;

export function Icon({ name }: { name: IconName }) {
  return <svg className="hz-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg>;
}

const kinds: Array<[RegExp, IconName]> = [
  [/iphone|android|pixel|galaxy|phone|oneplus|xiaomi|redmi|mobile/i, "phone"],
  [/ipad|tablet|kindle/i, "tablet"],
  [/tv|chromecast|roku|shield|fire ?stick|bravia/i, "tv"],
  [/xbox|playstation|\bps[345]\b|switch|console|steam ?deck/i, "console"],
  [/print|laserjet|deskjet|epson|brother/i, "printer"],
  [/nas|server|synology|truenas|unraid|proxmox|raspberry|\bpi\b/i, "server"],
  [/cam(era)?\b|doorbell|nvr/i, "camera"],
  [/macbook|laptop|notebook|thinkpad|\bbook\b|xps/i, "laptop"],
  [/imac|desktop|studio|workstation|\bpc\b|\bmac\b/i, "desktop"],
  [/esp|shelly|sonoff|tasmota|sensor|plug|bulb|hue|thermo|chip/i, "chip"],
];
/** A sign for a device, guessed from its name. It only helps the eye: the name always stands beside it. */
export const deviceIcon = (name: string | undefined): IconName => kinds.find(([pattern]) => pattern.test((name ?? "").replaceAll(/[-_.]/g, " ")))?.[1] ?? "devices";
