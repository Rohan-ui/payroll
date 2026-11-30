import { act } from 'react';

/** Opens a SearchSelect (by its button) and returns the option labels shown. */
export async function openOptions(trigger: HTMLElement): Promise<string[]> {
  if (trigger.getAttribute('aria-expanded') !== 'true') await act(async () => trigger.click());
  const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
  return [...(list?.querySelectorAll('[role="option"]') ?? [])].map((o) => o.textContent?.trim() ?? '');
}

/** Picks the option whose label starts with `label`. */
export async function chooseOption(trigger: HTMLElement, label: string): Promise<void> {
  await openOptions(trigger);
  const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
  const option = [...(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])].find((o) => o.textContent?.trim().startsWith(label));
  if (!option) throw new Error(`No option "${label}" in #${trigger.id}`);
  await act(async () => option.click());
}
