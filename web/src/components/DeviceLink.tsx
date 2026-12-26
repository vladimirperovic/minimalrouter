import { createContext, useContext, type ReactNode } from "react";
import { isValidIPv4 } from "./deviceReservation";

/** Opens the window of a device over the page that is open. The address never reaches the browser history. */
export const DeviceNavigation = createContext<(address: string) => void>(() => undefined);
export const useDevice = () => useContext(DeviceNavigation);

export default function DeviceLink({ address, className = "", children }: { address: string; className?: string; children: ReactNode }) {
  const open = useDevice();
  // DNS history can also contain IPv6 clients. The LAN inventory is IPv4 only.
  if (!isValidIPv4(address)) return <span className={className}>{children}</span>;
  return <button type="button" className={`hz-device ${className}`} title={`Open ${address}`} onClick={event => { event.currentTarget.focus({ preventScroll: true }); open(address); }}>{children}</button>;
}
