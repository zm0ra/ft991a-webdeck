// A modal makes the header inert. Keep the same button at its header coordinates
// while giving it the active dialog's focus and pointer handling.
export function anchorStop(button: HTMLButtonElement, stop: () => void) {
  const slot = button.parentElement!;
  const stack: HTMLDialogElement[] = [];

  function sync() {
    const modal = stack.filter(dialog => dialog.matches(':modal') && dialog.isConnected).at(-1);
    const parent = modal ?? slot;
    if (button.parentElement !== parent) parent.append(button);
    button.classList.toggle('anchored-stop', Boolean(modal));
    if (modal) {
      const box = slot.getBoundingClientRect();
      button.style.top = box.top + 'px';
      button.style.left = box.left + 'px';
    }
  }

  function track(dialog: HTMLDialogElement) {
    const index = stack.indexOf(dialog);
    if (index >= 0) stack.splice(index, 1);
    if (dialog.matches(':modal')) stack.push(dialog);
  }

  document.querySelectorAll<HTMLDialogElement>('dialog:modal').forEach(track);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes' && record.target instanceof HTMLDialogElement) track(record.target);
    }
    for (let i = stack.length - 1; i >= 0; i--) {
      if (!stack[i].isConnected) stack.splice(i, 1);
    }
    if (stack.length || button.parentElement !== slot) sync();
  });
  observer.observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:['open']});
  const resize = new ResizeObserver(sync);
  resize.observe(slot.closest('header')!);
  window.addEventListener('resize', sync);
  button.addEventListener('click', stop);
  sync();
  return {destroy() {
    observer.disconnect();
    resize.disconnect();
    window.removeEventListener('resize', sync);
    button.removeEventListener('click', stop);
    if (button.parentElement !== slot) slot.append(button);
  }};
}
