/** True when a keyboard event comes from a control where the user is typing. */
export function isEditingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    Boolean((target as HTMLElement | null)?.isContentEditable)
  );
}

/** True while a modal dialog is open, so global shortcuts should stand down. */
export function isModalOpen(): boolean {
  return Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
}
