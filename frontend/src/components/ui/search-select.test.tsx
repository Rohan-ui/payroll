import React, { act, useState } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SearchSelect, type SearchSelectOption } from './SearchSelect';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let last = '';

const Harness: React.FC<{ options: SearchSelectOption[]; initial?: string }> = ({ options, initial = '' }) => {
  const [value, setValue] = useState(initial);
  return <SearchSelect id="pick" value={value} onChange={(v) => { last = v; setValue(v); }} options={options} placeholder="Anyone" />;
};
const people = ['Asha', 'Bilal', 'Chitra', 'Dev', 'Esha', 'Farhan', 'Gita'].map((n, i) => ({ value: `p${i}`, label: n, hint: `EMP00${i}` }));
const trigger = () => container.querySelector('#pick') as HTMLButtonElement;
const options = () => [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });
const type = (el: HTMLInputElement, v: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

beforeEach(() => {
  last = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('SearchSelect', () => {
  it('filters by label or hint, picks with the keyboard, and returns focus', async () => {
    await act(async () => root.render(<Harness options={people} />));
    expect(trigger().textContent).toBe('Anyone');
    await act(async () => trigger().click());
    const search = document.querySelector('input[role="combobox"]') as HTMLInputElement;
    expect(document.activeElement).toBe(search);
    expect(options()).toHaveLength(8); // "Anyone" + 7 people

    type(search, 'emp003');
    expect(options()).toEqual(['DevEMP003']);
    type(search, 'sha');
    expect(options()).toEqual(['AshaEMP000', 'EshaEMP004']);
    key(search, 'ArrowDown');
    key(search, 'Enter');
    expect(last).toBe('p4');
    expect(trigger().textContent).toBe('Esha');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('clears back to the placeholder, and Escape closes without changing the value', async () => {
    await act(async () => root.render(<Harness options={people} initial="p1" />));
    await act(async () => trigger().click());
    const search = document.querySelector('input[role="combobox"]') as HTMLInputElement;
    key(search, 'Escape');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger().textContent).toBe('Bilal');

    await act(async () => trigger().click());
    await act(async () => (document.querySelector('[role="option"]') as HTMLElement).click());
    expect(last).toBe('');
    expect(trigger().textContent).toBe('Anyone');
  });

  it('skips the search box for short lists and caps long lists at 100 rows', async () => {
    await act(async () => root.render(<Harness options={people.slice(0, 3)} />));
    await act(async () => trigger().click());
    expect(document.querySelector('input[role="combobox"]')).toBeNull();
    expect(options()).toHaveLength(4);
    await act(async () => trigger().click());

    const many = Array.from({ length: 250 }, (_, i) => ({ value: `e${i}`, label: `Employee ${i}` }));
    await act(async () => root.render(<Harness options={many} />));
    await act(async () => trigger().click());
    expect(options()).toHaveLength(101);
    expect(document.body.textContent).toContain('Showing 100 of 250. Type to narrow it down.');
    type(document.querySelector('input[role="combobox"]') as HTMLInputElement, 'Employee 24');
    expect(options()).toEqual(['Employee 24', ...Array.from({ length: 10 }, (_, i) => `Employee 24${i}`)]);
  });
});
