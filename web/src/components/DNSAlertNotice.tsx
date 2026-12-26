import { count } from "../horizon/format";
import { Notice, PageLink } from "../horizon/ui";
import { useDNSRisk } from "../lib/dnsRisk";

/** Points to alerts nobody has looked at yet, on the pages where they matter. */
export default function DNSAlertNotice() {
  const { summary } = useDNSRisk(), waiting = summary?.new_count ?? 0;
  if (waiting === 0) return null;
  return <Notice tone="warning" title={count(waiting, "new DNS alert")} action={<PageLink to="dns-activity" className="button secondary small">Review in DNS Activity</PageLink>}>
    A device looked up a name that is on a list of risky sites.</Notice>;
}
