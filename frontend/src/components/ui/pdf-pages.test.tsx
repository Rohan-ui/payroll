import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fake: { current: ReturnType<typeof import('../../test-support/fakePdfjs').fakePdfjs> | null } = { current: null };
vi.mock('../../lib/pdfjs', () => ({ loadPdfjs: async () => fake.current!.module }));
const { fakePdfjs } = await import('../../test-support/fakePdfjs');
const { PdfPages } = await import('./PdfPages');

let container: HTMLDivElement;
let root: Root;
const settle = () => act(async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); });

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('a PDF shown in the page', () => {
  it('draws each page with a name, and points to the full PDF past the inline limit', async () => {
    fake.current = fakePdfjs(14);
    await act(async () => root.render(<PdfPages label="Offer letter" load={async () => new Uint8Array([1, 2, 3]).buffer} />));
    await settle();
    const pages = container.querySelectorAll('canvas[role=img]');
    expect(pages).toHaveLength(12);
    expect(pages[0].getAttribute('aria-label')).toBe('Offer letter, page 1 of 14');
    expect(fake.current.drawn).toHaveLength(12);
    expect(container.textContent).toContain('2 more pages: open the PDF to read the rest.');
  });

  it('says when the letter cannot be shown, and tries again', async () => {
    fake.current = fakePdfjs(2);
    let fail = true;
    const load = vi.fn(async () => {
      if (fail) throw new Error('The offer letter could not be loaded.');
      return new Uint8Array([1]).buffer;
    });
    await act(async () => root.render(<PdfPages label="Offer letter" load={load} />));
    await settle();
    expect(container.querySelector('[role=alert]')?.textContent).toContain('The offer letter could not be loaded.');
    fail = false;
    await act(async () => (container.querySelector('[role=alert] button') as HTMLButtonElement).click());
    await settle();
    expect(container.querySelector('[role=alert]')).toBeNull();
    expect(container.querySelectorAll('canvas[role=img]')).toHaveLength(2);
  });
});
