import type { FormEvent } from "react";
import { confirmAction } from "./confirmAction";

// Uncontrolled service forms are remounted when their saved settings change.
// Mark only the form, without copying credentials into state or storage.
export function trackFormEdits(event: FormEvent<HTMLFormElement>) {
  const form = event.currentTarget;
  const dirty = Array.from(form.elements).some(field => {
    if (field instanceof HTMLInputElement) {
      return ["checkbox", "radio"].includes(field.type)
        ? field.checked !== field.defaultChecked
        : field.value !== field.defaultValue;
    }
    if (field instanceof HTMLTextAreaElement) return field.value !== field.defaultValue;
    if (field instanceof HTMLSelectElement) {
      const original = Array.from(field.options).find(option => option.defaultSelected) ?? field.options[0];
      return field.value !== (field.dataset.initial ?? original?.value);
    }
    return false;
  });
  form.dataset.unsaved = String(dirty);
}

export function hasUnsavedChanges() {
  return Boolean(document.querySelector('[data-unsaved="true"]'));
}

export function confirmDiscard(message = "Leaving this page will discard your unsaved edits.") {
  return confirmAction(message, {
    title: "Discard unsaved changes?", confirmLabel: "Discard changes", cancelLabel: "Keep editing", danger: true,
  });
}
