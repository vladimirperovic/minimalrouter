import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { clock } from "../horizon/format";
import { Dialog } from "../horizon/Dialog";
import { useRouter } from "../horizon/router";
import { Field, Setting, State, type Tone } from "../horizon/ui";
import { apiFetch, responseError } from "../lib/api";
import DeviceOptions from "./DeviceOptions";

type Explanation = { revision: number; verdict: string; reason: string; basis: string; source_zone: string; destination_zone: string; limitations: string[]; checked_at: string; rule_id?: string };

const verdicts: Record<string, [Tone, string]> = { allow: ["good", "Allowed"], deny: ["bad", "Blocked"], not_routed: ["neutral", "Does not pass the router"], unknown: ["neutral", "Cannot be told"] };
const zones: Record<string, string> = { lan: "Local network", wan: "Internet", router: "This router", wireguard: "WireGuard", tunnel: "Outgoing tunnel", unknown: "Unknown network" };

/** Asks the router how its saved policy would treat one new connection. Nothing is sent. */
function CheckWindow({ onClose }: { onClose: () => void }) {
  const { config } = useRouter();
  const devices = useId();
  const [source, setSource] = useState("");
  const [destination, setDestination] = useState("");
  const [protocol, setProtocol] = useState("tcp");
  const [port, setPort] = useState("");
  const [answer, setAnswer] = useState<{ question: string; result?: Explanation; error?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  // An answer belongs to exactly one question and one saved configuration.
  const question = [source, destination, protocol, port, config.revision].join("|");
  useEffect(() => { request.current?.abort(); setLoading(false); return () => request.current?.abort(); }, [question]);
  const shown = answer?.question === question ? answer : null, result = shown?.result;

  async function check(event: FormEvent) {
    event.preventDefault();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true); setAnswer(null);
    try {
      const query = new URLSearchParams({ source_ip: source.trim(), destination_ip: destination.trim(), protocol, port: protocol === "icmp" ? "0" : port });
      const response = await apiFetch(`/api/v1/firewall/explain?${query}`, { signal: controller.signal });
      if (!response.ok) throw new Error(await responseError(response, "This connection could not be checked."));
      const body = await response.json() as Explanation;
      if (!body.basis || !Array.isArray(body.limitations)) throw new Error("This firmware cannot explain connections.");
      if (!controller.signal.aborted) setAnswer({ question, result: body });
    } catch (e) { if (!controller.signal.aborted) setAnswer({ question, error: e instanceof Error ? e.message : "The check is unavailable." }); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }
  const zone = (name: string) => zones[name] ?? config.firewall.extra_lans?.find(network => name === `segment:${network.id}`)?.name ?? name;
  const rule = result?.rule_id ? config.firewall.custom_rules.find(item => item.id === result.rule_id) : undefined;
  const [tone, verdict] = verdicts[result?.verdict ?? ""] ?? ["neutral", "Cannot be told"];

  return <Dialog icon="route" tone={tone === "good" || tone === "bad" ? tone : "neutral"} title="Check a connection" lead="Would the firewall let a new connection pass, and which rule decides? Nothing is sent." onClose={onClose}>
    <form onSubmit={event => void check(event)}>
      <div className="hz-dialog-body">
        <div className="hz-fields">
          <Field label="Source IP"><input required list={devices} autoComplete="off" inputMode="decimal" placeholder={config.lan.ip_address.replace(/\d+$/, "50")} value={source} onChange={event => setSource(event.target.value)} /></Field>
          <Field label="Destination IP"><input required list={devices} autoComplete="off" inputMode="decimal" placeholder="1.1.1.1" value={destination} onChange={event => setDestination(event.target.value)} /></Field>
          <Field label="Protocol"><select value={protocol} onChange={event => setProtocol(event.target.value)}><option value="tcp">TCP</option><option value="udp">UDP</option><option value="icmp">ICMP (ping)</option></select></Field>
          <Field label="Destination port"><input type="number" min={1} max={65535} required={protocol !== "icmp"} disabled={protocol === "icmp"} placeholder={protocol === "icmp" ? "Not applicable" : "443"} value={protocol === "icmp" ? "" : port} onChange={event => setPort(event.target.value)} /></Field>
        </div>
        <DeviceOptions id={devices} />
        {shown?.error && <p className="hz-error" role="alert">{shown.error}</p>}
        {result && <div className="hz-verdict" role="status">
          <h3><State tone={tone}>{verdict}</State></h3>
          <p>{zone(result.source_zone)} to {zone(result.destination_zone)}{rule ? <>, decided by your rule <strong>{rule.name}</strong></> : ""}.</p>
          <p className="hz-hint">{result.reason}</p>
          <p className="hz-hint">{result.limitations.join(" ")} Revision {result.revision}, {clock(Date.parse(result.checked_at))}.</p>
        </div>}
      </div>
      <footer><span className="hz-spacer" /><button type="submit" className="button primary" disabled={loading}>{loading ? "Checking" : "Explain connection"}</button></footer>
    </form>
  </Dialog>;
}

export default function ConnectionCheck() {
  const [open, setOpen] = useState(false);
  return <>
    <Setting id="connection-check" icon="route" title="Check a connection" value="Would it pass?" action="Ask" onOpen={() => setOpen(true)}>And which rule decides</Setting>
    {open && <CheckWindow onClose={() => setOpen(false)} />}
  </>;
}
