import React, { useCallback, useEffect, useId, useState } from 'react';
import { ClipboardCheck, Send } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { offboardingApi, type ExitForm, type ExitFormAnswer, type ExitFormQuestion, type ExitFormTemplate } from '../../api/offboarding.api';
import { useOptionalPayroll } from '../../context/PayrollContext';
import { toast } from '../../lib/toast';
import { cardClass, errorText, fieldClass, labelClass } from '../payroll/payroll-format';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const STATUS: Record<ExitForm['status'], { text: (f: ExitForm) => string; tone: string }> = {
  SENT: { text: (f) => `Waiting for answers until ${when(f.expiresAt)}`, tone: 'bg-sky-50 text-sky-900 ring-sky-200 dark:bg-sky-950/30 dark:text-sky-100 dark:ring-sky-800/50' },
  EXPIRED: { text: () => 'Link expired without answers', tone: 'bg-amber-50 text-amber-900 ring-amber-200 dark:bg-amber-950/30 dark:text-amber-100 dark:ring-amber-800/50' },
  SUBMITTED: { text: (f) => `Answered ${f.submittedAt ? when(f.submittedAt) : ''}`, tone: 'bg-emerald-50 text-emerald-900 ring-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-100 dark:ring-emerald-800/50' },
  CANCELLED: { text: () => 'Cancelled', tone: 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-white/5 dark:text-slate-300 dark:ring-[#2B293E]' },
};

export const answerText = (q: ExitFormQuestion, a: ExitFormAnswer | undefined) =>
  a === undefined ? 'Not answered' : q.kind === 'YES_NO' ? (a ? 'Yes' : 'No') : q.kind === 'RATING' ? `${a} of 5` : String(a);

/**
 * The exit interview form on an exit: send one of the workspace's forms to the
 * leaver, see whether it was answered, and read the answers. Only for those
 * who manage exits; the server holds the same rule.
 */
export const ExitFormsPanel: React.FC<{ separationId: string; canSend: boolean }> = ({ separationId, canSend }) => {
  const [forms, setForms] = useState<ExitForm[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    offboardingApi.exitForms(separationId).then(setForms).catch((e) => setError(errorText(e)));
  }, [separationId]);
  useEffect(load, [load]);

  const waiting = (forms ?? []).some((f) => f.status === 'SENT');
  const cancel = async (form: ExitForm) => {
    setCancelling(form.id);
    try {
      const next = await offboardingApi.cancelExitForm(form.id);
      setForms((prev) => (prev ?? []).map((f) => (f.id === next.id ? next : f)));
      toast.success('Form cancelled; its link no longer works');
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setCancelling(null);
    }
  };

  return (
    <section className={`${cardClass} p-5`} aria-labelledby={`${separationId}-forms-heading`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 id={`${separationId}-forms-heading`} className="text-sm font-bold text-slate-900 dark:text-slate-100">Exit interview form</h3>
          <p className="text-xs text-slate-500">The employee answers through a personal link; the answers show here.</p>
        </div>
        {canSend && !waiting && (
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setSending(true)}><Send className="h-3.5 w-3.5" aria-hidden="true" /> Send form</Button>
        )}
      </div>

      {error ? (
        <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          The forms could not be loaded: {error} <button type="button" onClick={load} className="font-semibold underline">Try again</button>
        </p>
      ) : !forms ? (
        <div className="mt-3 h-16 animate-pulse rounded-lg bg-slate-100 motion-reduce:animate-none dark:bg-white/5" aria-busy="true"><span className="sr-only" role="status">Loading forms</span></div>
      ) : forms.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">No form sent yet.{canSend ? ' Send one to collect their feedback in writing.' : ''}</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {forms.map((form) => (
            <li key={form.id} className="rounded-lg border border-slate-200 p-3 dark:border-[#2B293E]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold text-slate-900 dark:text-slate-100">{form.title}</p>
                  <p className="text-xs text-slate-500">Sent {when(form.sentAt)}{form.sentBy ? ` by ${form.sentBy}` : ''}</p>
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${STATUS[form.status].tone}`}>{STATUS[form.status].text(form)}</span>
              </div>
              {form.status === 'SENT' && !form.emailed && (
                <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">The email with the link did not go out. Cancel this form and send it again once email is working.</p>
              )}
              {form.status === 'SENT' && canSend && (
                <Button size="sm" variant="ghost" className="mt-2 text-red-700" onClick={() => cancel(form)} loading={cancelling === form.id} disabled={cancelling === form.id}>Cancel form</Button>
              )}
              {form.answers && (
                <dl className="mt-3 space-y-2">
                  {form.questions.map((q) => (
                    <div key={q.key} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-white/5">
                      <dt className="text-xs text-slate-500">{q.label}</dt>
                      <dd className="whitespace-pre-wrap break-words text-sm text-slate-900 dark:text-slate-100">{answerText(q, form.answers?.[q.key])}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          ))}
        </ul>
      )}

      {sending && (
        <SendFormDialog
          separationId={separationId}
          onClose={() => setSending(false)}
          onSent={(form, emailed) => {
            setForms((prev) => [form, ...(prev ?? [])]);
            setSending(false);
            if (emailed) toast.success('Form sent to the employee');
            else toast.error('The form was saved, but the email did not go out.');
          }}
        />
      )}
    </section>
  );
};

const SendFormDialog: React.FC<{ separationId: string; onClose: () => void; onSent: (form: ExitForm, emailed: boolean) => void }> = ({ separationId, onClose, onSent }) => {
  const ids = useId();
  const payroll = useOptionalPayroll();
  const [templates, setTemplates] = useState<ExitFormTemplate[] | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    offboardingApi.exitFormTemplates()
      .then((rows) => {
        const active = rows.filter((t) => t.status === 'ACTIVE');
        setTemplates(active);
        if (active.length === 1) setTemplateId(active[0].id);
      })
      .catch((e) => setError(errorText(e)));
  }, []);
  const chosen = templates?.find((t) => t.id === templateId);

  const openSettings = () => {
    window.history.pushState(null, '', '/organization?tab=exit-forms');
    payroll?.setCurrentView('organization');
    onClose();
  };

  const send = async () => {
    if (!templateId) return setError('Choose a form to send.');
    setBusy(true);
    setError(null);
    try {
      const result = await offboardingApi.sendExitForm(separationId, templateId);
      onSent(result.form, result.notifications.every((n) => n.status === 'SENT'));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Send an exit interview form"
      description="The employee gets a personal link by email. It works for 14 days and takes one set of answers."
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={send} loading={busy} disabled={busy || !templateId}>Send form</Button>
        </>
      }
    >
      {!templates && !error ? (
        <div className="h-16 animate-pulse rounded-lg bg-slate-100 motion-reduce:animate-none dark:bg-white/5" aria-busy="true"><span className="sr-only" role="status">Loading forms</span></div>
      ) : templates && templates.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-sm dark:border-[#2B293E]">
          <ClipboardCheck className="mx-auto h-5 w-5 text-slate-400" aria-hidden="true" />
          <p className="mt-1 font-semibold text-slate-800 dark:text-slate-200">No exit interview forms yet</p>
          <p className="text-slate-500">Add one in Settings, then send it from here.</p>
          <button type="button" onClick={openSettings} className="mt-2 font-semibold text-teal-700 underline dark:text-teal-300">Open Settings → Exit interview forms</button>
        </div>
      ) : (
        <div className="space-y-3">
          {templates && (
            <div>
              <label htmlFor={`${ids}-template`} className={labelClass}>Form *</label>
              <select id={`${ids}-template`} value={templateId} onChange={(e) => setTemplateId(e.target.value)} className={fieldClass}>
                <option value="">Choose a form</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          )}
          {chosen && (
            <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600 dark:bg-white/5 dark:text-slate-300">
              <p className="font-semibold">{chosen.questions.length} question{chosen.questions.length === 1 ? '' : 's'}</p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                {chosen.questions.slice(0, 5).map((q) => <li key={q.key} className="break-words">{q.label}</li>)}
              </ol>
              {chosen.questions.length > 5 && <p className="mt-0.5 pl-4">and {chosen.questions.length - 5} more</p>}
            </div>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-800">{error}</p>}
    </Dialog>
  );
};
