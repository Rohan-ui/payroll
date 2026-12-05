import React, { useCallback, useEffect, useId, useState } from 'react';
import { ClipboardList, Download, ExternalLink, Paperclip, Send } from 'lucide-react';
import { fetchFile, onboardingApi, type CandidateStatus, type CandidateTask, type CandidateTaskStatus, type TaskTemplate } from '../../api/onboarding.api';
import { Badge } from '../../components/ui/Badge';
import { Dialog } from '../../components/ui/Dialog';
import { useAuth } from '../../context/AuthContext';
import { toast } from '../../lib/toast';
import { saveFile } from '../../utils/download';
import { fieldClass, formatDateTime, labelClass, selectClass } from './onboarding-format';
import { describeEmails } from './InterviewDialogs';
import { Stars } from './interviews/InterviewFeedback';
import { answerKinds, durationText } from '../settings/TaskTemplatesMaster';

const actionClass = 'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#2B293E] hover:bg-slate-50 dark:hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:opacity-50';
const primaryClass = 'inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-xl bg-teal-600 hover:bg-teal-700 text-white disabled:opacity-50';

/** Statuses in which a task can be sent: while the candidate is being assessed (as on the server). */
export const TASKABLE: CandidateStatus[] = ['NEW', 'FORM_SENT', 'FORM_SUBMITTED', 'SCREENING', 'ELIGIBLE', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'];

const STATUS: Record<CandidateTaskStatus, { label: string; variant: 'info' | 'warning' | 'success' | 'neutral' | 'danger' | 'purple' }> = {
  SENT: { label: 'Waiting for answer', variant: 'purple' },
  OVERDUE: { label: 'Not submitted in time', variant: 'danger' },
  SUBMITTED: { label: 'Submitted, to review', variant: 'warning' },
  REVIEWED: { label: 'Reviewed', variant: 'success' },
  CANCELLED: { label: 'Cancelled', variant: 'neutral' },
};

/** A local "YYYY-MM-DDTHH:mm" for a datetime-local input. */
const localInput = (ms: number) => {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Take-home tasks sent to this candidate: send one, see the answer, rate it. */
export const CandidateTasks: React.FC<{ candidateId: string; candidateName: string; candidateStatus: CandidateStatus; archived: boolean }> = ({ candidateId, candidateName, candidateStatus, archived }) => {
  const ids = useId();
  const { can } = useAuth();
  const [tasks, setTasks] = useState<CandidateTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ kind: 'send' } | { kind: 'review' | 'cancel'; task: CandidateTask } | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    onboardingApi.candidateTasks(candidateId).then(setTasks).catch((e: Error) => setError(e.message));
  }, [candidateId]);
  useEffect(load, [load]);

  const canSend = can('onboarding.interviews.schedule') && !archived && TASKABLE.includes(candidateStatus);
  const replace = (task: CandidateTask) => setTasks((prev) => {
    const list = prev ?? [];
    return list.some((t) => t.id === task.id) ? list.map((t) => (t.id === task.id ? task : t)) : [task, ...list];
  });

  const download = async (task: CandidateTask) => {
    if (!task.answer?.file) return;
    setBusyId(task.id);
    try {
      saveFile(await fetchFile(`${onboardingApi.taskFileUrl(task.id)}?download=1`), task.answer.file.name, task.answer.file.contentType ?? undefined);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The file could not be downloaded.');
    } finally {
      setBusyId(null);
    }
  };

  const downloadBrief = async (task: CandidateTask) => {
    if (!task.brief) return;
    setBusyId(task.id);
    try {
      saveFile(await fetchFile(`${onboardingApi.taskBriefUrl(task.id)}?download=1`), task.brief.name);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The brief could not be downloaded.');
    } finally {
      setBusyId(null);
    }
  };

  const resend = async (task: CandidateTask) => {
    setBusyId(task.id);
    try {
      const result = await onboardingApi.resendTask(task.id);
      replace(result.task);
      setNotice(describeEmails(result.notifications));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The email could not be sent.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-labelledby={`${ids}-title`} className="p-4 rounded-2xl border border-slate-200 dark:border-[#2B293E] bg-white dark:bg-[#181724]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${ids}-title`} className="text-sm font-bold text-slate-900 dark:text-slate-100">Take-home tasks</h2>
        {canSend && (
          <button type="button" onClick={() => setOpen({ kind: 'send' })} className={actionClass}>
            <Send className="h-3.5 w-3.5" aria-hidden="true" /> Send a task
          </button>
        )}
      </div>

      {notice && (
        <p role="status" className={`mt-3 rounded-lg border p-2.5 text-xs ${notice.tone === 'ok' ? 'border-teal-200 bg-teal-50 text-teal-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>{notice.text}</p>
      )}

      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-700">The tasks could not be loaded: {error} <button type="button" onClick={load} className="font-semibold underline">Try again</button></p>
      ) : !tasks ? (
        <div className="mt-3 h-16 animate-pulse rounded-xl bg-slate-100 motion-reduce:animate-none dark:bg-[#1E1D2D]" aria-busy="true"><span className="sr-only" role="status">Loading tasks</span></div>
      ) : tasks.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          {canSend ? 'No task sent yet. Send one from your templates; the candidate answers through a personal link before the deadline.' : 'No task sent.'}
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {tasks.map((task) => (
            <li key={task.id} className="rounded-xl border border-slate-200 p-3 dark:border-[#2B293E]">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words font-semibold text-slate-900 dark:text-slate-100">{task.title}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {task.status === 'SUBMITTED' || task.status === 'REVIEWED'
                      ? `Submitted ${formatDateTime(task.submittedAt)} · was due ${formatDateTime(task.dueAt)}`
                      : `Due ${formatDateTime(task.dueAt)}`}
                    {task.sentBy ? ` · sent by ${task.sentBy}` : ''}
                  </p>
                </div>
                <Badge variant={STATUS[task.status].variant} size="sm">{STATUS[task.status].label}</Badge>
              </div>

              {task.status === 'SENT' && !task.emailed && (
                <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">The email with the link did not go out.</p>
              )}
              {task.cancelReason && <p className="mt-2 text-xs text-slate-600">Cancelled: {task.cancelReason}</p>}
              {task.brief && (
                <button type="button" disabled={busyId === task.id} onClick={() => downloadBrief(task)} className={`${actionClass} mt-2 max-w-full`}>
                  <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> <span className="truncate">Brief: {task.brief.name}</span>
                </button>
              )}

              {task.answer && (
                <div className="mt-3 space-y-2 rounded-lg bg-slate-50 p-3 text-sm dark:bg-white/5">
                  {task.answer.link && (
                    <a href={task.answer.link} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 break-all text-teal-700 hover:underline dark:text-teal-300">
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {task.answer.link}
                    </a>
                  )}
                  {task.answer.file && (
                    <button type="button" disabled={busyId === task.id} onClick={() => download(task)} className={actionClass}>
                      <Download className="h-3.5 w-3.5" aria-hidden="true" /> {task.answer.file.name}
                    </button>
                  )}
                  {task.answer.text && <p className="whitespace-pre-wrap break-words text-slate-700 dark:text-slate-200">{task.answer.text}</p>}
                </div>
              )}

              {task.rating !== null && (
                <div className="mt-2 text-xs text-slate-700 dark:text-slate-300">
                  <span className="inline-flex items-center gap-1.5"><Stars value={task.rating} /> {task.rating}/5{task.reviewedBy ? ` by ${task.reviewedBy}` : ''}</span>
                  {task.reviewNotes && <p className="mt-1 whitespace-pre-wrap break-words">“{task.reviewNotes}”</p>}
                </div>
              )}

              <div className="mt-3 flex flex-wrap gap-2">
                {(task.status === 'SUBMITTED' || task.status === 'REVIEWED') && can('onboarding.interviews.feedback') && (
                  <button type="button" onClick={() => setOpen({ kind: 'review', task })} className={actionClass}>{task.status === 'REVIEWED' ? 'Change rating' : 'Review'}</button>
                )}
                {task.status === 'SENT' && !task.emailed && can('onboarding.interviews.schedule') && (
                  <button type="button" disabled={busyId === task.id} onClick={() => resend(task)} className={actionClass}>Send the email again</button>
                )}
                {task.status === 'SENT' && can('onboarding.interviews.schedule') && (
                  <button type="button" onClick={() => setOpen({ kind: 'cancel', task })} className={`${actionClass} text-red-700`}>Cancel task</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {open?.kind === 'send' && (
        <SendTaskDialog candidateId={candidateId} candidateName={candidateName} onClose={() => setOpen(null)}
          onSent={(task, outcome) => { replace(task); setOpen(null); setNotice(outcome); toast.success('Task sent'); }} />
      )}
      {open?.kind === 'review' && <ReviewTaskDialog task={open.task} onClose={() => setOpen(null)} onDone={(t) => { replace(t); setOpen(null); toast.success('Review saved'); }} />}
      {open?.kind === 'cancel' && <CancelTaskDialog task={open.task} onClose={() => setOpen(null)} onDone={(t) => { replace(t); setOpen(null); toast.success('Task cancelled'); }} />}
    </section>
  );
};

const SendTaskDialog: React.FC<{ candidateId: string; candidateName: string; onClose: () => void; onSent: (task: CandidateTask, notice: ReturnType<typeof describeEmails>) => void }> = ({ candidateId, candidateName, onClose, onSent }) => {
  const ids = useId();
  const [templates, setTemplates] = useState<TaskTemplate[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    onboardingApi.listTaskTemplates().then((rows) => setTemplates(rows.filter((t) => t.status === 'ACTIVE'))).catch((e: Error) => setLoadError(e.message));
  }, []);
  const chosen = templates?.find((t) => t.id === templateId) ?? null;
  const choose = (id: string) => {
    setTemplateId(id);
    const t = templates?.find((x) => x.id === id);
    if (t) setDue(localInput(Date.now() + t.durationHours * 3600_000));
  };

  const send = async () => {
    if (!chosen) return setError('Choose a task.');
    const dueMs = new Date(due).getTime();
    if (!due || Number.isNaN(dueMs)) return setError('Choose when it is due.');
    if (dueMs < Date.now() + 3600_000) return setError('Give the candidate at least an hour.');
    setBusy(true);
    setError(null);
    try {
      const result = await onboardingApi.sendTask(candidateId, { templateId: chosen.id, dueAt: new Date(dueMs).toISOString() });
      onSent(result.task, describeEmails(result.notifications));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The task could not be sent.');
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={`Send a task to ${candidateName}`}
      description="They get an email with a personal link to read the task and submit one answer before the due time."
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={actionClass}>Cancel</button>
          <button type="button" onClick={send} disabled={busy || !chosen} className={primaryClass}>{busy ? 'Sending…' : 'Send task'}</button>
        </>
      }
    >
      {loadError ? (
        <p role="alert" className="text-sm text-red-700">The templates could not be loaded: {loadError}</p>
      ) : !templates ? (
        <p className="text-sm text-slate-500" role="status">Loading templates…</p>
      ) : templates.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-600 dark:border-[#2B293E] dark:text-slate-300">
          <ClipboardList className="mx-auto h-5 w-5 text-slate-400" aria-hidden="true" />
          <p className="mt-1">No task templates yet. Add them in Settings → Interview tasks.</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <label htmlFor={`${ids}-template`} className={labelClass}>Task</label>
            <select id={`${ids}-template`} value={templateId} onChange={(e) => choose(e.target.value)} className={selectClass}>
              <option value="">Choose a task</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </div>
          {chosen && (
            <>
              <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600 dark:bg-white/5 dark:text-slate-300">
                <p>{durationText(chosen.durationHours)} to answer · {answerKinds(chosen)}</p>
                <p className="mt-1 line-clamp-4 whitespace-pre-wrap break-words">{chosen.instructions}</p>
                {chosen.brief && <p className="mt-1 font-medium">Sent with the brief {chosen.brief.name}</p>}
              </div>
              <div>
                <label htmlFor={`${ids}-due`} className={labelClass}>Due</label>
                <input id={`${ids}-due`} type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className={fieldClass} aria-describedby={`${ids}-due-hint`} />
                <p id={`${ids}-due-hint`} className="mt-1 text-xs text-slate-500">Your local time. Set from the template; change it if needed (at most 30 days away).</p>
              </div>
            </>
          )}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </div>
      )}
    </Dialog>
  );
};

const ReviewTaskDialog: React.FC<{ task: CandidateTask; onClose: () => void; onDone: (task: CandidateTask) => void }> = ({ task, onClose, onDone }) => {
  const ids = useId();
  const [rating, setRating] = useState(task.rating ?? 0);
  const [notes, setNotes] = useState(task.reviewNotes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (rating < 1) return setError('Choose a rating.');
    setBusy(true);
    try {
      onDone(await onboardingApi.reviewTask(task.id, { rating, notes: notes.trim() || undefined }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The review could not be saved.');
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Review: ${task.title}`} description="The rating sits next to the interview feedback for the hiring decision. The candidate never sees it." onClose={onClose}
      footer={<><button type="button" onClick={onClose} className={actionClass}>Cancel</button><button type="button" onClick={save} disabled={busy} className={primaryClass}>{busy ? 'Saving…' : 'Save review'}</button></>}>
      <div className="space-y-4">
        <fieldset>
          <legend className={labelClass}>Rating</legend>
          <div className="flex gap-1.5" role="radiogroup">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} out of 5`} onClick={() => setRating(n)}
                className={`h-10 w-10 rounded-lg border text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 ${rating >= n ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-slate-200 text-slate-500 dark:border-[#2B293E]'}`}>
                {n}
              </button>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor={`${ids}-notes`} className={labelClass}>Notes (optional)</label>
          <textarea id={`${ids}-notes`} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} className={fieldClass} />
        </div>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
    </Dialog>
  );
};

const CancelTaskDialog: React.FC<{ task: CandidateTask; onClose: () => void; onDone: (task: CandidateTask) => void }> = ({ task, onClose, onDone }) => {
  const ids = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = async () => {
    if (reason.trim().length < 3) return setError('Say why the task is cancelled.');
    setBusy(true);
    try {
      onDone(await onboardingApi.cancelTask(task.id, reason.trim()));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The task could not be cancelled.');
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Cancel “${task.title}”?`} description="The candidate's link stops working straight away. They are not emailed about it." onClose={onClose} size="sm"
      footer={<><button type="button" onClick={onClose} className={actionClass}>Keep it</button><button type="button" onClick={cancel} disabled={busy} className="px-4 py-2 text-sm font-semibold rounded-xl bg-red-600 hover:bg-red-700 text-white disabled:opacity-50">{busy ? 'Cancelling…' : 'Cancel task'}</button></>}>
      <label htmlFor={`${ids}-reason`} className={labelClass}>Reason</label>
      <input id={`${ids}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={fieldClass} />
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </Dialog>
  );
};
