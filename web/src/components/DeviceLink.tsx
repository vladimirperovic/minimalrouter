import { createContext, useContext, type ReactNode } from "react";
import { isValidIPv4 } from "./deviceReservation";

// Keep the selected address out of browser history and persistent storage.
// An empty address opens the whole inventory, null means ordinary LAN navigation.
export const DeviceNavigation = createContext<{
  address: string | null;
  open: (address: string) => void;
} | null>(null);

export default function DeviceLink({ address = "", className, children }: {
  address?: string;
  className?: string;
  children: ReactNode;
}) {
  const navigation = useContext(DeviceNavigation);
  // DNS history can also contain IPv6 clients. The LAN inventory is IPv4 only.
  if (address && !isValidIPv4(address)) return <span className={className}>{children}</span>;
  return (
    <a href="#network" className={className} title={address ? `View device at ${address}` : undefined}
      onClick={event => {
        if (!navigation || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigation.open(address);
      }}>
      {children}
    </a>
  );
}
