import { useRouter } from "../horizon/router";
import { knownDevices } from "../lib/knownDevices";

/** Suggestions for a field that takes a local address: the devices this router knows by name. */
export default function DeviceOptions({ id }: { id: string }) {
  const { config, leases } = useRouter();
  return <datalist id={id}>{[...knownDevices(config, leases)].map(([ip, name]) => <option key={ip} value={ip}>{name}</option>)}</datalist>;
}
