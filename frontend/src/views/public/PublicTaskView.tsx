import React, { useEffect, useId, useState } from 'react';
import { Download } from 'lucide-react';
import { publicTaskApi, type PublicTask } from '../../api/public-task.api';

const when = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(iso));

/** "2 days 4 hours", "35 minutes": the time left, in words. */
export function timeLeft(dueAt: string, now = Date.now()): string {
  const minutes = Math.floor((new Date(dueAt).getTime() - now) / 60_000);
  if (minutes <= 0) return 'no time';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (days > 0) return hours > 0 ? `${plural(days, 'day')} ${plural(hours, 'hour')}` : plural(days, 'day');
  if (hours > 0) return plural(hours, 'hour');
  return plural(minutes, 'minute');
}

const field = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500';
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.zip,.docx,.xlsx,.pptx';

/** The candidate's task: the instructions, the deadline, and their one answer. */
export const PublicTaskView: React.FC<{ token: string }> = ({ token }) => {
  const ids = useId();
  const [task, setTask] = useState<PublicTask | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.appendChild(meta);
    document.title = 'Your task';
    publicTaskApi.view(token).then(setTask).catch((e: Error) => setLoadError(e.message));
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
  if (!task) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-8">
        <div className="mx-auto h-64 max-w-2xl animate-pulse rounded-2xl bg-slate-200 motion-reduce:animate-none" aria-busy="true">
          <span className="sr-only" role="status">Loading your task</span>
        </div>
      </main>
    );
  }

  const hasAnswer = Boolean(text.trim() || link.trim() || file);
  const tooBig = file !== null && file.size > task.maxFileBytes;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      setTask(await publicTaskApi.submit(token, { text, link, file }));
      setConfirming(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Your answer could not be submitted. Try again.');
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-2xl space-y-5">
        <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">{task.companyName}</p>
          <h1 className="mt-1 text-2xl font-bold break-words">{task.title}</h1>
          <p className="mt-1 text-sm text-slate-600">For {task.candidateName}.</p>
          <p role="status" className={`mt-4 rounded-xl border p-3 text-sm ${task.state === 'OPEN' ? 'border-amber-200 bg-amber-50 text-amber-900' : task.state === 'SUBMITTED' ? 'border-teal-200 bg-teal-50 text-teal-900' : 'border-slate-200 bg-slate-100 text-slate-700'}`}>
            {task.state === 'OPEN' && <>Due {when(task.dueAt)}: <strong>{timeLeft(task.dueAt)} left</strong>. You can submit once.</>}
            {task.state === 'SUBMITTED' && <>Thank you: your answer was received{task.submittedAt ? ` on ${when(task.submittedAt)}` : ''}. We will be in touch.</>}
            {task.state === 'CLOSED' && <>The time for this task ended on {when(task.dueAt)}, so it can no longer be submitted.</>}
          </p>
        </header>

        <section aria-labelledby={`${ids}-instructions`} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 id={`${ids}-instructions`} className="text-sm font-bold text-slate-900">What to do</h2>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">{task.instructions}</p>
          {task.brief && (
            <a href={publicTaskApi.briefUrl(token)} download={task.brief.name} rel="noreferrer"
              className="mt-4 inline-flex max-w-full items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Download the brief: {task.brief.name}</span>
            </a>
          )}
        </section>

        {task.state === 'OPEN' && (
          <form
            aria-labelledby={`${ids}-answer`}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
            onSubmit={(e) => { e.preventDefault(); if (hasAnswer && !tooBig) setConfirming(true); }}
          >
            <h2 id={`${ids}-answer`} className="text-sm font-bold text-slate-900">Your answer</h2>
            {task.allows.link && (
              <div>
                <label htmlFor={`${ids}-link`} className="mb-1 block text-xs font-semibold text-slate-700">Link <span className="font-normal text-slate-500">(optional, e.g. GitHub, Google Drive or Figma)</span></label>
                <input id={`${ids}-link`} type="url" inputMode="url" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} maxLength={1000} className={field} />
              </div>
            )}
            {task.allows.file && (
              <div>
                <label htmlFor={`${ids}-file`} className="mb-1 block text-xs font-semibold text-slate-700">File <span className="font-normal text-slate-500">(optional: PDF, image, Word, Excel, PowerPoint or ZIP, up to 10 MB)</span></label>
                <input id={`${ids}-file`} type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-describedby={tooBig ? `${ids}-file-error` : undefined}
                  className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-teal-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-teal-800 hover:file:bg-teal-100" />
                {tooBig && <p id={`${ids}-file-error`} className="mt-1 text-xs text-red-700">The file is larger than 10 MB. Upload a smaller copy, or share a link instead.</p>}
              </div>
            )}
            {task.allows.text && (
              <div>
                <label htmlFor={`${ids}-text`} className="mb-1 block text-xs font-semibold text-slate-700">Written answer <span className="font-normal text-slate-500">(optional)</span></label>
                <textarea id={`${ids}-text`} rows={8} value={text} onChange={(e) => setText(e.target.value)} maxLength={20000} className={field} />
              </div>
            )}
            {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            {confirming ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm text-amber-900">Submit now? You can submit only once, and it can't be changed afterwards.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={submit} className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60">
                    {busy ? 'Submitting…' : 'Yes, submit my answer'}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                    Keep editing
                  </button>
                </div>
              </div>
            ) : (
              <button type="submit" disabled={!hasAnswer || tooBig} className="w-full rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto">
                Submit answer
              </button>
            )}
            {!hasAnswer && <p className="text-xs text-slate-500">Add your answer above to submit.</p>}
          </form>
        )}
      </div>
    </main>
  );
};
