import { Icon } from "../horizon/ui";
import { useMenu } from "../lib/useMenu";
import { DASHBOARD_DESIGNS, type DashboardDesign } from "../theme/preferences";

type Props = {
  open: boolean; setOpen: (value: boolean) => void;
  design: DashboardDesign; onDesign: (value: DashboardDesign) => void;
  dark: boolean; onDark: (value: boolean) => void;
};

/** A small landscape in the colours of the palette it stands for. */
function Swatch() {
  return <svg viewBox="0 0 152 92" aria-hidden="true">
    <rect className="hz-swatch-sky" width="152" height="92" /><circle className="hz-swatch-disc" cx="112" cy="30" r="10" />
    <path className="hz-swatch-far" d="M0 66V50C22 44 34 30 52 36s26 20 44 14 28-22 56-12v28z" />
    <path className="hz-swatch-near" d="M0 66V56C16 54 24 42 38 44s16 10 28-4 18-24 30-22 14 38 26 48z" />
    <rect className="hz-swatch-water" y="66" width="152" height="26" />
  </svg>;
}

export default function AppearancePicker({ open, setOpen, design, onDesign, dark, onDark }: Props) {
  const [host, trigger] = useMenu(open, setOpen);
  const current = DASHBOARD_DESIGNS.find(({ id }) => id === design)!.name;
  return <div className="hz-menu" ref={host}>
    <button ref={trigger} type="button" className="hz-round" title="Appearance" aria-label={`Appearance: ${current}, ${dark ? "dark" : "light"}`}
      aria-expanded={open} aria-controls="appearance-options" onClick={() => setOpen(!open)}><Icon name={dark ? "moon" : "sun"} /></button>
    {open && <section id="appearance-options" className="hz-panel hz-appearance" aria-label="Appearance preferences">
      <fieldset><legend>Palette</legend><div className="hz-swatches">{DASHBOARD_DESIGNS.map(({ id, name, note }) => <label key={id} className={`hz-swatch palette-${id}`}>
        <input type="radio" name="dashboard-design" value={id} checked={design === id} onChange={() => onDesign(id)} />
        <Swatch /><strong>{name}</strong><small>{note}</small></label>)}</div></fieldset>
      <fieldset><legend>Time of day</legend><div className="hz-choice">{(["Light", "Dark"] as const).map(label => <label key={label}>
        <input type="radio" name="color-mode" checked={dark === (label === "Dark")} onChange={() => onDark(label === "Dark")} /><Icon name={label === "Dark" ? "moon" : "sun"} />{label}</label>)}</div></fieldset>
      <p>Saved in this browser.</p>
    </section>}
  </div>;
}
