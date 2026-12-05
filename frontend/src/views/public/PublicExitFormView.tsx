import React, { useEffect, useId, useRef, useState } from 'react';
import type { ExitFormAnswer, ExitFormQuestion } from '../../api/offboarding.api';
import { publicExitFormApi, type PublicExitForm } from '../../api/public-exit-form.api';

const field = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500 aria-[invalid=true]:border-red-500 aria-[invalid=true]:bg-red-50/40';
const pill = (selected: boolean) => `inline-flex h-10 min-w-[2.75rem] cursor-pointer items-center justify-center rounded-lg border px-3 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-teal-500 ${selected ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`;
const MAX_TEXT = { SHORT_TEXT: 300, LONG_TEXT: 4000 } as const;
const when = (iso: string) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));

const isEmpty = (a: ExitFormAnswer | undefined) => a === undefined || (typeof a === 'string' && !a.trim());

/** The leaving employee's exit interview form, opened from their emailed link without signing in, sent in once. */
export const PublicExitFormView: React.FC<{ token: string }> = ({ token }) => {
  const ids = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState<PublicExitForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, ExitFormAnswer>>({});
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // The link carries the token: keep it out of requests to other sites.
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.appendChild(meta);
    document.title = 'Exit interview';
    publicExitFormApi.view(token).then(setForm).catch((e: Error) => setLoadError(e.message));
    return () => meta.remove();
  }, [token]);

  if (loadError) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900">
        <div role="alert" className="mx-auto max-w-2xl rounded-2xl border border-red-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-lg font-bold text-red-900">This link can't be opened</h1>
          <p className="mt-2 text-sm text-slate-600">{loadError} If you think this is a mistake, reply to the email you received.</p>
        </div>
      </main>
    );
  }
  if (!form) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-8">
        <div className="mx-auto h-64 max-w-2xl animate-pulse rounded-2xl bg-slate-200 motion-reduce:animate-none" aria-busy="true">
          <span className="sr-only" role="status">Loading your form</span>
        </div>
      </main>
    );
  }

  const missing = form.questions.filter((q) => q.isRequired && isEmpty(answers[q.key]));
  const set = (key: string, value: ExitFormAnswer | undefined) => setAnswers((prev) => {
    const next = { ...prev };
    if (value === undefined) delete next[key]; else next[key] = value;
    return next;
  });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (missing.length > 0) {
      setShowErrors(true);
      setError(`Answer “${missing[0].label}”${missing.length > 1 ? ` and ${missing.length - 1} more required question${missing.length > 2 ? 's' : ''}` : ''}.`);
      window.setTimeout(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const sent = Object.fromEntries(Object.entries(answers).filter(([, a]) => !isEmpty(a)).map(([k, a]) => [k, typeof a === 'string' ? a.trim() : a]));
      setForm(await publicExitFormApi.submit(token, sent));
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Your answers could not be sent. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-2xl space-y-5">
        <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">{form.companyName}</p>
          <h1 className="mt-1 break-words text-2xl font-bold">{form.title}</h1>
          <p className="mt-1 text-sm text-slate-600">For {form.employeeName}.</p>
          {form.intro && form.state === 'OPEN' && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">{form.intro}</p>}
          <p role="status" className={`mt-4 rounded-xl border p-3 text-sm ${form.state === 'OPEN' ? 'border-slate-200 bg-slate-50 text-slate-700' : form.state === 'SUBMITTED' ? 'border-teal-200 bg-teal-50 text-teal-900' : 'border-slate-200 bg-slate-100 text-slate-700'}`}>
            {form.state === 'OPEN' && <>Fields marked <span className="text-red-600">*</span> are required. You can send your answers once, until {when(form.expiresAt)}.</>}
            {form.state === 'SUBMITTED' && <>Thank you: your answers were received{form.submittedAt ? ` on ${when(form.submittedAt)}` : ''}. We wish you all the best.</>}
            {form.state === 'CLOSED' && <>This link expired on {when(form.expiresAt)}. If you'd still like to answer, ask HR for a new one.</>}
          </p>
        </header>

        {form.state === 'OPEN' && (
          <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
            {form.questions.map((q, i) => (
              <Question key={q.key} id={`${ids}-${q.key}`} no={i + 1} question={q} value={answers[q.key]} onChange={(v) => set(q.key, v)} invalid={showErrors && q.isRequired && isEmpty(answers[q.key])} />
            ))}
            <div className="sticky bottom-0 -mx-4 border-t border-slate-200 bg-white/95 px-4 py-4 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border">
              {error && <p id={`${ids}-error`} role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
              <button type="submit" disabled={busy} aria-describedby={error ? `${ids}-error` : undefined}
                className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-teal-700 px-6 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 disabled:opacity-60 sm:w-auto">
                {busy ? 'Sending…' : 'Send my answers'}
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
};

const Question: React.FC<{ id: string; no: number; question: ExitFormQuestion; value: ExitFormAnswer | undefined; onChange: (value: ExitFormAnswer | undefined) => void; invalid: boolean }> = ({ id, no, question: q, value, onChange, invalid }) => {
  const title = (
    <>
      <span className="text-slate-400">{no}.</span> {q.label}
      {q.isRequired && <span aria-hidden="true" className="text-red-600"> *</span>}
    </>
  );
  const errorLine = invalid && <p id={`${id}-error`} className="mt-1.5 text-xs text-red-700">Required</p>;
  const box = `rounded-2xl border bg-white p-5 shadow-sm ${invalid ? 'border-red-300' : 'border-slate-200'}`;

  if (q.kind === 'SHORT_TEXT' || q.kind === 'LONG_TEXT') {
    const text = typeof value === 'string' ? value : '';
    const common = {
      id, value: text, maxLength: MAX_TEXT[q.kind], required: q.isRequired, className: field,
      'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? `${id}-error` : undefined,
    };
    return (
      <div className={box}>
        <label htmlFor={id} className="mb-2 block text-sm font-semibold text-slate-900">{title}</label>
        {q.kind === 'SHORT_TEXT'
          ? <input {...common} onChange={(e) => onChange(e.target.value)} />
          : <textarea {...common} rows={4} onChange={(e) => onChange(e.target.value)} />}
        {errorLine}
      </div>
    );
  }

  const choices: [ExitFormAnswer, string][] = q.kind === 'RATING' ? [1, 2, 3, 4, 5].map((n) => [n, String(n)])
    : q.kind === 'YES_NO' ? [[true, 'Yes'], [false, 'No']]
    : (q.options ?? []).map((o) => [o, o]);
  return (
    <fieldset className={box} aria-describedby={invalid ? `${id}-error` : undefined}>
      <legend className="float-left mb-2 w-full text-sm font-semibold text-slate-900">{title}</legend>
      <div className={`clear-both flex flex-wrap gap-2 ${q.kind === 'CHOICE' ? 'flex-col sm:flex-row' : ''}`}>
        {choices.map(([v, text], i) => (
          <label key={String(v)} className={pill(value === v)}>
            <input type="radio" name={id} className="sr-only" checked={value === v} onChange={() => onChange(v)} aria-invalid={(invalid && i === 0) || undefined} />
            {text}
          </label>
        ))}
        {!q.isRequired && value !== undefined && (
          <button type="button" onClick={() => onChange(undefined)} className="h-10 px-2 text-xs font-semibold text-slate-500 underline">Clear</button>
        )}
      </div>
      {q.kind === 'RATING' && <p className="mt-1.5 text-xs text-slate-500">1 is poor, 5 is excellent.</p>}
      {errorLine}
    </fieldset>
  );
};
