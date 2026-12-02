import React, { useCallback, useEffect, useRef, useState } from 'react';
import { loadPdfjs } from '../../lib/pdfjs';

/** Pages drawn inline; a longer document is read in the full viewer. */
const MAX_INLINE_PAGES = 12;
/** Largest canvas drawn for one page, as in the full viewer. */
const MAX_CANVAS_PIXELS = 16_777_216;

type Status = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; pages: number; more: number };

/**
 * A PDF shown in the page, each page at the width of its container, for
 * reading a document where it belongs (an offer's letter) without opening the
 * viewer. Drawn with pdf.js on canvases, as the full viewer is.
 */
export const PdfPages: React.FC<{ load: () => Promise<ArrayBuffer>; label: string }> = ({ load, label }) => {
  const holder = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | undefined;
    setStatus({ kind: 'loading' });
    (async () => {
      const bytes = await loadRef.current();
      const pdfjs = await loadPdfjs();
      const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) });
      destroy = () => { void task.destroy(); };
      const doc = await task.promise;
      const target = holder.current;
      if (cancelled || !target) return;
      target.replaceChildren();
      const width = Math.max(240, target.clientWidth);
      const count = Math.min(doc.numPages, MAX_INLINE_PAGES);
      for (let number = 1; number <= count; number += 1) {
        const page = await doc.getPage(number);
        if (cancelled) return;
        const fit = width / page.getViewport({ scale: 1 }).width;
        const cssViewport = page.getViewport({ scale: fit });
        const sharpness = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, cssViewport.width * cssViewport.height)));
        const viewport = page.getViewport({ scale: fit * sharpness });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = '100%';
        canvas.style.height = 'auto';
        canvas.className = 'block rounded-md bg-white shadow-sm ring-1 ring-slate-200 dark:ring-[#2B293E]';
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', `${label}, page ${number} of ${doc.numPages}`);
        target.appendChild(canvas);
        await page.render({ canvas, viewport }).promise;
      }
      if (!cancelled) setStatus({ kind: 'ready', pages: doc.numPages, more: doc.numPages - count });
    })().catch((error: unknown) => {
      if (!cancelled) setStatus({ kind: 'error', message: error instanceof Error ? error.message : 'The letter could not be shown.' });
    });
    return () => { cancelled = true; destroy?.(); };
  }, [attempt, label]);

  return (
    <div aria-busy={status.kind === 'loading'}>
      {status.kind === 'loading' && (
        <div className="aspect-[1/1.414] w-full animate-pulse rounded-md bg-slate-100 motion-reduce:animate-none dark:bg-[#1E1D2D]">
          <span className="sr-only" role="status">Loading {label}</span>
        </div>
      )}
      {status.kind === 'error' && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {status.message}{' '}
          <button type="button" onClick={retry} className="font-semibold underline">Try again</button>
        </div>
      )}
      <div ref={holder} className="space-y-4" />
      {status.kind === 'ready' && status.more > 0 && (
        <p className="mt-3 text-xs text-slate-500">{status.more} more page{status.more === 1 ? '' : 's'}: open the PDF to read the rest.</p>
      )}
    </div>
  );
};
