import { useEffect, useRef, useState } from "react";
import { Entry } from "../horizon/Entry";
import { Field, Icon, Notice, Reading, Readings, State } from "../horizon/ui";
import "./SetupWizard.css";

interface SetupWizardProps {
  onComplete: () => void;
}

type InterfaceInfo = {
  name: string;
  mac_address?: string;
  up: boolean;
  carrier: boolean;
  physical: boolean;
  default_route: boolean;
  score: number;
};

type InterfaceDiscovery = {
  wan?: string;
  lan?: string;
  interfaces?: InterfaceInfo[];
  warnings?: string[];
};

const totalSteps = 5;
const stepTitles = ["Welcome", "Interfaces", "PPPoE", "Security", "Review"];

export default function SetupWizard({ onComplete }: SetupWizardProps) {
  const [step, setStep] = useState(1);
  const [wanIf, setWanIf] = useState("eth0");
  const [lanIf, setLanIf] = useState("eth1");
  const [interfaces, setInterfaces] = useState<InterfaceInfo[]>([]);
  const [interfaceWarnings, setInterfaceWarnings] = useState<string[]>([]);
  const [interfacesLoading, setInterfacesLoading] = useState(true);
  const [pppoeUser, setPppoeUser] = useState("");
  const [pppoePass, setPppoePass] = useState("");
  const [adminPass, setAdminPass] = useState("");
  const [adminPassConfirm, setAdminPassConfirm] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const lanIP = "192.168.1.1";

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [statusResponse, interfacesResponse] = await Promise.all([
          fetch("/api/v1/setup/status", { cache: "no-store", credentials: "same-origin" }),
          fetch("/api/v1/setup/interfaces", { cache: "no-store", credentials: "same-origin" }),
        ]);
        if (statusResponse.ok) {
          const status = await statusResponse.json();
          if (active && typeof status.wan_interface === "string") setWanIf(status.wan_interface);
          if (active && typeof status.lan_interface === "string") setLanIf(status.lan_interface);
        }
        if (interfacesResponse.ok) {
          const discovery = await interfacesResponse.json() as InterfaceDiscovery;
          if (!active) return;
          setInterfaces(Array.isArray(discovery.interfaces) ? discovery.interfaces : []);
          setInterfaceWarnings(Array.isArray(discovery.warnings) ? discovery.warnings : []);
          if (discovery.wan) setWanIf(discovery.wan);
          if (discovery.lan) setLanIf(discovery.lan);
        }
      } catch {
        if (active) {
          setInterfaceWarnings(["Automatic discovery is unavailable. Confirm the Linux interface names on the local console."]);
        }
      } finally {
        if (active) setInterfacesLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, []);

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [step]);
  const manual = interfaces.length < 2;
  function port(label: string, value: string, change: (name: string) => void) {
    return <Field label={label}>{manual
      ? <input value={value} onChange={event => change(event.target.value.trim())} required disabled={interfacesLoading} autoComplete="off" spellCheck={false} />
      : <select value={value} onChange={event => change(event.target.value)} required>
        {!interfaces.some(item => item.name === value) && <option value={value} disabled>Select a port</option>}
        {interfaces.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
      </select>}</Field>;
  }

  const next = () => {
    setErrorMsg("");
    if (step === 2) {
      if (interfacesLoading || !wanIf || !lanIf || (!manual && [wanIf, lanIf].some(name => !interfaces.some(item => item.name === name)))) {
        setErrorMsg("Select both a WAN and a LAN interface.");
        return;
      }
      if (wanIf === lanIf) {
        setErrorMsg("WAN and LAN must be two different interfaces.");
        return;
      }
    }
    if (step === 3 && ((pppoeUser && !pppoePass) || (!pppoeUser && pppoePass))) {
      setErrorMsg("Enter both PPPoE credentials, or leave both fields empty.");
      return;
    }
    if (step === 4) {
      if (adminPass.length < 12) {
        setErrorMsg("The administrator password must be at least 12 characters.");
        return;
      }
      if (adminPass !== adminPassConfirm) {
        setErrorMsg("The administrator passwords do not match.");
        return;
      }
    }
    setStep((current) => Math.min(totalSteps, current + 1));
  };

  const previous = () => {
    setErrorMsg("");
    setStep((current) => Math.max(1, current - 1));
  };

  const finish = async () => {
    setSubmitting(true);
    setErrorMsg("");
    try {
      const response = await fetch("/api/v1/setup/apply", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wan_interface: wanIf,
          lan_interface: lanIf,
          pppoe_username: pppoeUser,
          pppoe_password: pppoePass,
          admin_password: adminPass,
          lan_ip_address: lanIP,
        }),
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || "Applying the configuration failed");
      }
      setPppoePass("");
      setAdminPass("");
      setAdminPassConfirm("");
      setStep(6);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : "Setup could not be applied");
    } finally {
      setSubmitting(false);
    }
  };

  const titles = ["Welcome to your new router.", "Confirm the WAN and LAN interfaces", "Enter your PPPoE credentials",
    "Create the administrator password", "Review your setup", "The router is initialised."];
  return <Entry wide>
    <section className="hz-setup hz-card" aria-labelledby="setup-title">
      {step <= totalSteps && <div className="hz-setup-track">
        <span>{step} / {totalSteps} · {stepTitles[step - 1]}</span>
        <progress aria-label="Setup progress" max={totalSteps} value={step} />
      </div>}
      <h1 id="setup-title" ref={heading} tabIndex={-1}>{titles[step - 1]}</h1>
      {step === 1 && <>
        <p>Choose the internet and local ports, connect to your provider and protect the dashboard with a password.</p>
        <Notice title="Nothing changes until you confirm.">You can review every choice before applying it. Keep the local console available during setup.</Notice>
      </>}
      {step === 2 && <>
        {interfacesLoading ? <p role="status">Discovering interfaces…</p> : manual
          ? <Notice tone="warning">Check both interface names at the local console and enter them below.</Notice>
          : <p>Check the suggested ports against your cabling before continuing.</p>}
        {interfaceWarnings.map(warning => <Notice tone="warning" key={warning}>{warning}</Notice>)}
        <div className="hz-fields">
          {port("WAN — internet", wanIf, setWanIf)}
          {port("LAN — local network", lanIf, setLanIf)}
        </div>
        <ul className="hz-rows is-tight">{interfaces.map(item => <li key={item.name}>
          <div><strong>{item.name}</strong><small>{item.mac_address || "MAC unavailable"}{item.physical && " · Physical"}{item.default_route && " · Default route"}</small></div>
          <State tone={item.carrier ? "good" : "off"}>{item.carrier ? "Link" : "No link"}{item.name === wanIf && " · WAN"}{item.name === lanIf && " · LAN"}</State>
        </li>)}</ul>
        <p className="hz-hint">The local gateway will be <code>{lanIP}/24</code>.</p>
      </>}
      {step === 3 && <>
        <p>Use the credentials from your internet provider. For an isolated lab, leave both fields empty.</p>
        <div className="hz-fields">
          <Field label="PPPoE username"><input autoComplete="username" onChange={event => setPppoeUser(event.target.value)} value={pppoeUser} /></Field>
          <Field label="PPPoE password"><input autoComplete="current-password" onChange={event => setPppoePass(event.target.value)} type="password" value={pppoePass} /></Field>
        </div>
      </>}
      {step === 4 && <>
        <p>Choose at least 12 characters. There is no factory password. You can reset access at the local console.</p>
        <div className="hz-fields">
          <Field label="Administrator password"><input autoComplete="new-password" onChange={event => setAdminPass(event.target.value)} type="password" value={adminPass} /></Field>
          <Field label="Confirm password"><input autoComplete="new-password" onChange={event => setAdminPassConfirm(event.target.value)} type="password" value={adminPassConfirm} /></Field>
        </div>
        <State tone={adminPass.length >= 12 ? "good" : "neutral"}>{adminPass.length >= 12 ? "Minimum length met" : `${adminPass.length}/12 characters`}</State>
      </>}
      {step === 5 && <>
        <Readings label="Setup summary">
          <Reading label="WAN">{wanIf}</Reading><Reading label="LAN">{lanIf}</Reading>
          <Reading label="Internet">{pppoeUser ? `PPPoE · ${pppoeUser}` : "PPPoE disabled"}</Reading>
          <Reading label="LAN gateway">{lanIP}/24</Reading><Reading label="DHCP">192.168.1.100–192.168.1.200</Reading><Reading label="Recovery">Local console</Reading>
        </Readings>
        <Notice tone="warning">Check the cables. If the two ports are reversed, you may need the local console to regain access.</Notice>
      </>}
      {step > totalSteps && <Notice tone="good" title={`https://${lanIP}:8443`}>Verify the TLS fingerprint at the console before signing in.</Notice>}
      {errorMsg && <Notice tone="bad">{errorMsg}</Notice>}
      <div className="hz-actions">
        {step > 1 && step <= totalSteps && <button className="button secondary" disabled={submitting} type="button" onClick={previous}>Back</button>}
        <button className="button primary" disabled={submitting || (step === 2 && interfacesLoading)} type="button"
          onClick={step > totalSteps ? onComplete : step === totalSteps ? () => void finish() : next}>
          {submitting ? "Applying…" : step === 1 ? "Start setup" : step === 4 ? "Review" : step === 5 ? "Apply setup" : step === 6 ? "Continue to sign-in" : "Continue"}
          <Icon name="arrow" />
        </button>
      </div>
    </section>
  </Entry>;
}
