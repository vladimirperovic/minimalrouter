/** A router at sunrise: two short antennas, two lights, and the sun of the landscape rising behind it. */
export function Logo() {
  return <><svg viewBox="0 2.5 32 32" aria-hidden="true">
    <path className="is-antennas" d="M6.4 22V9.6M25.6 22V9.6" /><path className="is-sun" d="M9.6 18.1a6.4 6.4 0 0 1 12.8 0z" />
    <rect x="2.4" y="20" width="27.2" height="8.6" rx="4.3" /><circle className="is-lamp" cx="8" cy="24.3" r="1.45" /><circle cx="12.6" cy="24.3" r="1.3" />
  </svg><span>minimal<b>router</b></span></>;
}
