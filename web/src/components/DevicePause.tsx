import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

const durations = [[900, "15 min"], [3600, "1 hour"], [0, "Until resumed"]] as const;

export default function DevicePause({ disabled, paused, onPause, onResume, className = "device-pause-button" }: {
  disabled: boolean;
  paused: boolean;
  onPause: (seconds: number) => Promise<void>;
  onResume: () => Promise<void>;
  className?: string;
}) {
  const id = useId();
  const control = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const open = !paused && !disabled && expanded;
  if (expanded && !open) setExpanded(false);

  function change(seconds?: number) {
    restoreFocus.current = true;
    setExpanded(false);
    if (seconds === undefined) void onResume();
    else void onPause(seconds);
  }

  useEffect(() => {
    if (disabled || !restoreFocus.current) return;
    restoreFocus.current = false;
    if (document.activeElement === document.body || control.current?.contains(document.activeElement)) {
      trigger.current?.focus({ preventScroll: true });
    }
  }, [disabled, paused]);

  // Keep the last row's options above clipping and scrolling table containers.
  useLayoutEffect(() => {
    const panel = options.current;
    const button = trigger.current;
    if (!open || !panel || !button || !panel.showPopover) return;
    panel.showPopover();
    const position = () => {
      const rect = button.getBoundingClientRect();
      const gap = 6;
      if (rect.bottom < 0 || rect.top > window.innerHeight) return setExpanded(false);
      const height = panel.offsetHeight;
      const below = rect.bottom + gap;
      const above = rect.top - gap - height;
      panel.style.top = `${below + height <= window.innerHeight || above < 0 ? below : above}px`;
      panel.style.left = `${Math.max(gap, rect.right - panel.offsetWidth)}px`;
    };
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!control.current?.contains(event.target as Node)) setExpanded(false);
    }
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss, true);
    };
  }, [open]);

  return <div ref={control} className="device-pause-control" onKeyDown={event => {
    if (open && event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      setExpanded(false);
      trigger.current?.focus();
    }
  }}>
    <button type="button" className={`${className}${paused ? " is-resume" : ""}`} ref={trigger} disabled={disabled}
      aria-expanded={paused ? undefined : open} aria-controls={open ? id : undefined}
      onClick={event => {
        if (paused) return void change();
        event.currentTarget.focus({ preventScroll: true });
        setExpanded(!open);
      }}>{paused ? "Resume" : "Pause Internet"}</button>
    {open && <div className="device-pause-menu" id={id} ref={options} popover="manual" role="group" aria-label="Pause duration">
      {durations.map(([seconds, label]) => <button key={seconds} type="button"
        onClick={() => void change(seconds)}>{label}</button>)}
    </div>}
  </div>;
}
