import { useState, type FormEvent } from "react";
import { useRouter } from "../horizon/router";
import { Changes, Section, Tile } from "../horizon/ui";
import { PRESETS, presetState, setPresets } from "../lib/firewall";

/** Ready-made blocks. Several tiles can be switched before one review applies them together. */
export default function FirewallPresets({ blocked }: { blocked: boolean }) {
  const { config, locked, changePending, applyConfig } = useRouter();
  const [wanted, setWanted] = useState<Record<string, boolean>>({});
  const rules = config.firewall.custom_rules ?? [];
  const busy = blocked || locked || changePending;
  const states = new Map(PRESETS.map(preset => [preset.id, presetState(rules, preset)]));
  // A choice that the router already follows is no longer a change.
  const changes = Object.entries(wanted).filter(([id, on]) => states.get(id) !== (on ? "Active" : "Off"));

  async function apply(event: FormEvent) {
    event.preventDefault();
    if (busy || changes.length === 0) return;
    if (await applyConfig(next => setPresets(next, Object.fromEntries(changes)), changes.length === 1 ? "Suggested block applied." : "Suggested blocks applied.")) setWanted({});
  }

  return <Section id="firewall-suggestions" title="Suggested blocks" lead="What rarely has a reason to leave for the Internet. Your own network and tunnels are not affected.">
    <form className="hz-form" data-unsaved={changes.length > 0} onSubmit={event => void apply(event)}>
      <fieldset className="hz-tiles" disabled={busy}>{PRESETS.map(preset => {
        const state = states.get(preset.id), choice = wanted[preset.id];
        return <Tile key={preset.id} aria-label={preset.title} title={preset.name} checked={choice ?? state !== "Off"} onChange={event => setWanted({ ...wanted, [preset.id]: event.target.checked })}
          note={preset.note} meta={state === "Modified" && choice === undefined ? "Changed by hand. Switch it off and on to restore it." : preset.caution} />;
      })}</fieldset>
      <Changes amount={changes.length} busy={busy} onUndo={() => setWanted({})} />
    </form>
  </Section>;
}
