export type ConfirmOptions = {
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Destructive actions get a warning-coloured confirm button. */
  danger?: boolean;
  /** One word about the change, for example its risk. */
  state?: { tone: "good" | "warning" | "bad" | "neutral"; text: string };
  /** Lists above the message, for a change with several parts. */
  details?: { title?: string; items: string[] }[];
};

// An in-page replacement for window.confirm(). Embedded and locked-down
// browsers dismiss native dialogs on their own, which silently cancelled every
// change in such a browser, and native boxes cannot show a longer review
// legibly. A modal <dialog> keeps focus inside, closes on Escape as "cancel",
// and is announced as an alertdialog.
let active: Promise<boolean> | null = null;

export function confirmAction(message: string, options: ConfirmOptions = {}): Promise<boolean> {
  // One decision at a time: a second request waits for the first to settle.
  const run = (): Promise<boolean> => new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = `hz-dialog hz-confirm${options.details ? " is-review" : ""}`;
    dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.dataset.mrConfirm = "";
    const id = `mr-confirm-${Math.random().toString(36).slice(2)}`;
    dialog.setAttribute("aria-labelledby", `${id}-title`);
    dialog.setAttribute("aria-describedby", `${id}-message`);

    const title = document.createElement("h2");
    title.id = `${id}-title`;
    title.textContent = options.title ?? "Please confirm";
    const body = document.createElement("div");
    body.id = `${id}-message`;
    body.className = "hz-confirm-body";
    body.dataset.mrConfirmMessage = "";
    for (const { title, items } of options.details ?? []) {
      if (title) { const heading = document.createElement("h3"); heading.textContent = title; body.append(heading); }
      const list = document.createElement("ul");
      list.className = "hz-bullets";
      list.append(...items.map(text => { const item = document.createElement("li"); item.textContent = text; return item; }));
      body.append(list);
    }
    if (message) { const text = document.createElement("p"); text.textContent = message; body.append(text); }

    const actions = document.createElement("div");
    actions.className = "hz-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "button secondary";
    cancel.textContent = options.cancelLabel ?? "Cancel";
    cancel.dataset.mrConfirmCancel = "";
    const accept = document.createElement("button");
    accept.type = "button";
    accept.className = `button ${options.danger ? "danger" : "primary"}`;
    accept.textContent = options.confirmLabel ?? "Confirm";
    accept.dataset.mrConfirmAccept = "";
    if (options.state) {
      const state = document.createElement("p"), dot = document.createElement("i");
      state.className = `hz-state is-${options.state.tone}`;
      state.id = `${id}-state`;
      dot.setAttribute("aria-hidden", "true");
      state.append(dot, options.state.text);
      actions.append(state);
      dialog.setAttribute("aria-describedby", `${id}-message ${id}-state`);
    }
    actions.append(cancel, accept);
    dialog.append(title, body, actions);

    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(value);
    };
    cancel.addEventListener("click", () => finish(false));
    accept.addEventListener("click", () => finish(true));
    dialog.addEventListener("keydown", event => {
      if (event.key !== "Tab") return;
      event.preventDefault();
      (document.activeElement === cancel ? accept : cancel).focus();
    });
    // Escape fires "cancel"; treat it, and any other close, as a refusal.
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(false); });
    dialog.addEventListener("close", () => finish(false));

    // showModal() renders it in the top layer above every page element.
    document.body.append(dialog);
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    // Cancel is the safe default for an accidental Enter.
    cancel.focus();
  });

  const next = (active ?? Promise.resolve(false)).then(run, run);
  active = next;
  void next.then(() => { if (active === next) active = null; });
  return next;
}
