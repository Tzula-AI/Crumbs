export function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))
}

export function overlayOpen(): boolean {
  return !!document.querySelector('[data-radix-popper-content-wrapper], [role="dialog"][data-state="open"], [role="menu"]')
}
