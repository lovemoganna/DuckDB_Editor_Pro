export function moveMenuFocus(popup: HTMLElement, event: KeyboardEvent) {
  const items = Array.from(popup.querySelectorAll<HTMLButtonElement>('button:enabled'));
  if (!items.length) return;
  event.preventDefault();
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
    : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  items[next].focus();
}
