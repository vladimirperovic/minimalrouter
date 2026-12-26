import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { moment } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { Field, Section, State, type Tone } from "../horizon/ui";
import { apiFetch, responseError } from "../lib/api";
import { routerMoment } from "../lib/deviceProfiles";
import { dnsCategories, type DNSDomainCheck, type DNSStatus } from "../lib/dnsProtection";
import DeviceOptions from "./DeviceOptions";

const verdicts: Record<string, [Tone, string]> = {
  "Block": ["bad", "Blocked"], "Scheduled block": ["bad", "Blocked by a schedule"], "No category block": ["good", "Not blocked"],
  "Allow exception": ["good", "Always allowed"], "Local DNS record": ["neutral", "Answered by this router"],
};
const sources: Record<string, string> = {
  ...Object.fromEntries(dnsCategories.map(category => [category.id, category.label])), bundled: "Built-in list", exception: "Always allowed", local_record: "Local name",
  dhcp_name: "Device name", device_exemption: "Device without filtering", device_schedule: "Device schedule", lists: "Lists", demo: "Demo",
};
const effects: Record<string, [Tone, string]> = {
  block: ["bad", "Blocks"], inactive: ["off", "Category is off"], allow: ["good", "Allows"], local: ["neutral", "Answers"], no_match: ["neutral", "No match"],
  blocked: ["bad", "Blocks now"], allowed: ["good", "Allows now"], paused: ["off", "Paused"], filter_off: ["off", "Off"], unverified: ["neutral", "Not verified"],
};

/** Asks the router which of its rules decides about one name. The question never leaves the router. */
export default function DomainCheck({ status, disabled, refresh, onAllow, allowed }: {
  status: DNSStatus | null; disabled: boolean; refresh: () => void;
  /** Adds the domain to the exceptions that wait to be applied. */
  onAllow?: (domain: string) => void; allowed: (domain: string) => boolean;
}) {
  const { config } = useRouter();
  const options = useId();
  const [domain, setDomain] = useState("");
  const [device, setDevice] = useState("");
  const [answer, setAnswer] = useState<{ question: string; result: DNSDomainCheck } | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const request = useRef<AbortController | null>(null);
  // An answer belongs to one question, one policy and one saved configuration.
  const question = [domain.trim().toLowerCase(), device, status?.policy.revision, config.revision].join("|");
  useEffect(() => { request.current?.abort(); setChecking(false); return () => request.current?.abort(); }, [question]);
  const result = answer?.question === question ? answer.result : null;

  async function check(event: FormEvent) {
    event.preventDefault();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setChecking(true); setAnswer(null); setError("");
    try {
      const query = new URLSearchParams({ domain: domain.trim(), ...(device.trim() && { device_ip: device.trim() }) });
      const response = await apiFetch(`/api/v1/dns-filter/check?${query}`, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new Error(await responseError(response, "This name could not be checked."));
      const body = await response.json() as DNSDomainCheck;
      if (controller.signal.aborted) return;
      if (!body || typeof body.action !== "string" || !Array.isArray(body.matches)) throw new Error("The router returned an invalid answer.");
      if ((body.policy_revision !== undefined && body.policy_revision !== status?.policy.revision) || (body.config_revision !== undefined && body.config_revision !== config.revision)) {
        refresh();
        throw new Error("The settings changed during this check. Check again.");
      }
      setAnswer({ question, result: body });
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "The check is unavailable."); }
    finally { if (!controller.signal.aborted) setChecking(false); }
  }
  const [tone, verdict] = verdicts[result?.action ?? ""] ?? ["neutral", result?.action ?? ""];
  const layers = result?.layers ?? result?.matches.map(match => ({ source: match.category, action: match.enabled ? "block" : "inactive", reason: `Matches ${match.domain}` }));

  return <Section id="dns-check" title="Check a domain" span={6} lead="Why does a site not open? The name is checked on the router and sent nowhere.">
    <form onSubmit={event => void check(event)}>
      <div className="hz-adder is-double">
        <Field label="Domain name"><input name="check_domain" required maxLength={253} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="example.com" value={domain} onChange={event => { setDomain(event.target.value); setError(""); }} /></Field>
        <Field label="Device (optional)"><input list={options} maxLength={15} inputMode="decimal" autoComplete="off" placeholder="Every device" value={device} onChange={event => { setDevice(event.target.value); setError(""); }} /></Field>
        <button type="submit" className="button secondary" aria-label="Check domain" disabled={disabled || checking}>{checking ? "Checking" : "Check"}</button>
      </div>
      <DeviceOptions id={options} />
    </form>
    {error && <p className="hz-error" role="alert">{error}</p>}
    {result && <div className="hz-verdict" role="status">
      <h3><State tone={tone}>{verdict}</State></h3>
      <p><strong>{result.domain}</strong></p>
      <ul className="hz-reasons">{layers?.map((layer, i) => { const [tone, word] = effects[layer.action] ?? ["neutral", layer.action.replaceAll("_", " ")]; return <li key={i}><State tone={tone}>{word}</State><span><b>{sources[layer.source] ?? layer.source.replaceAll("_", " ")}</b> {layer.reason}</span></li>; })}</ul>
      {result.profile && <p>This device follows the profile <strong>{result.profile.name}</strong>{result.profile.next_change_at && `. Its next change is at ${routerMoment(result.profile.next_change_at, status?.router_time)}`}.</p>}
      {onAllow && result.action === "Block" && (allowed(result.domain) ? <p>Allowed as soon as you apply the change.</p> : <p><button type="button" className="button secondary small" disabled={disabled} onClick={() => onAllow(result.domain)}>Always allow this domain</button></p>)}
      <p className="hz-hint">{result.healthy ? "A check of the saved policy, which the resolver runs" : "It is not verified that the resolver runs this policy"}. It is no proof of a visit.{result.checked_at && ` ${moment(new Date(result.checked_at))}, revision ${result.policy_revision ?? status?.policy.revision}.`}</p>
    </div>}
  </Section>;
}
