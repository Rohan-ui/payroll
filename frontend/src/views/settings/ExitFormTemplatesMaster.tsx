import React, { useCallback, useEffect, useId, useState } from 'react';
import { ArrowDown, ArrowUp, ClipboardCheck, Pencil, Plus, Trash2 } from 'lucide-react';
import { offboardingApi, type ExitFormQuestionInput, type ExitFormQuestionKind, type ExitFormTemplate, type ExitFormTemplateInput } from '../../api/offboarding.api';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { toast } from '../../lib/toast';
import { useAuth } from '../../context/AuthContext';
import { fieldClass, labelClass } from '../onboarding/onboarding-format';

export const KIND_LABEL: Record<ExitFormQuestionKind, string> = {
  SHORT_TEXT: 'Short answer',
  LONG_TEXT: 'Paragraph',
  RATING: 'Rating 1–5',
  YES_NO: 'Yes / no',
  CHOICE: 'One choice',
};
const MAX_QUESTIONS = 30;

/** A starting point for a new form; every question can be changed or removed. */
const STARTER: ExitFormQuestionInput[] = [
  { label: 'What is the main reason you are leaving?', kind: 'LONG_TEXT', isRequired: true },
  { label: 'How would you rate your manager?', kind: 'RATING', isRequired: true },
  { label: 'How would you rate the work environment?', kind: 'RATING', isRequired: true },
  { label: 'Would you recommend us as a place to work?', kind: 'YES_NO', isRequired: false },
  { label: 'Is there anything we could have done to keep you?', kind: 'LONG_TEXT', isRequired: false },
];
const EMPTY: ExitFormTemplateInput = { name: 'Exit interview', intro: 'Thank you for your time with us. Your honest answers help us make this a better place to work.', questions: STARTER };

/** Exit interview forms kept ready to send to people leaving, from their exit in Offboarding. */
export const ExitFormTemplatesMaster: React.FC<{ canEdit?: boolean }> = ({ canEdit: canEditProp }) => {
  const { can } = useAuth();
  // Editing needs the permission that manages exits; the server checks the same.
  const canEdit = canEditProp ?? can('offboarding.manage');
  const [rows, setRows] = useState<ExitFormTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; input: ExitFormTemplateInput } | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(() => {
    setError(null);
    offboardingApi.exitFormTemplates().then(setRows).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const visible = (rows ?? []).filter((r) => showArchived || r.status === 'ACTIVE');
  const archivedCount = (rows ?? []).filter((r) => r.status === 'ARCHIVED').length;
  const inputOf = (row: ExitFormTemplate): ExitFormTemplateInput => ({
    name: row.name, intro: row.intro ?? '', questions: row.questions.map(({ label, kind, isRequired, options }) => ({ label, kind, isRequired, ...(options ? { options } : {}) })),
  });
  const upsert = (saved: ExitFormTemplate) => setRows((prev) => {
    const list = prev ?? [];
    return list.some((r) => r.id === saved.id) ? list.map((r) => (r.id === saved.id ? saved : r)) : [...list, saved];
  });

  const setStatus = async (row: ExitFormTemplate, status: ExitFormTemplate['status']) => {
    try {
      upsert(await offboardingApi.updateExitFormTemplate(row.id, { ...inputOf(row), status }));
      toast.success(status === 'ARCHIVED' ? `${row.name} archived` : `${row.name} restored`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The form could not be updated.');
    }
  };

  return (
    <section className="space-y-4" aria-labelledby="exit-forms-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="exit-forms-title" className="text-base font-bold text-slate-900 dark:text-slate-100">Exit interview forms</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">Questions you send to people leaving, from their exit in Offboarding. They answer once through a personal link; the answers show on the exit.</p>
        </div>
        {canEdit && <Button onClick={() => setEditing({ id: null, input: EMPTY })} className="shrink-0 gap-1.5 whitespace-nowrap"><Plus className="h-4 w-4" aria-hidden="true" /> New form</Button>}
      </div>

      {error ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          The forms could not be loaded: {error} <button type="button" onClick={load} className="font-semibold underline">Try again</button>
        </div>
      ) : !rows ? (
        <div className="h-32 animate-pulse rounded-2xl bg-slate-100 motion-reduce:animate-none dark:bg-[#1E1D2D]" aria-busy="true"><span className="sr-only" role="status">Loading forms</span></div>
      ) : visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center dark:border-[#2B293E]">
          <ClipboardCheck className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-slate-200">No exit interview forms yet</p>
          <p className="text-sm text-slate-500 dark:text-slate-400">{canEdit ? 'Add one to send it to people leaving in a click. A standard set of questions is filled in to start from.' : 'Someone who manages exits can add one here.'}</p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {visible.map((row) => (
            <li key={row.id} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#2B293E] dark:bg-[#181724]">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words text-sm font-semibold text-slate-900 dark:text-slate-100">{row.name}</h3>
                    {row.status === 'ARCHIVED' && <Badge variant="neutral" size="sm">Archived</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {row.questions.length} question{row.questions.length === 1 ? '' : 's'} · {row.questions.filter((q) => q.isRequired).length} required
                  </p>
                  <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-sm text-slate-600 dark:text-slate-300">
                    {row.questions.slice(0, 3).map((q) => <li key={q.key} className="break-words">{q.label} <span className="text-xs text-slate-400">({KIND_LABEL[q.kind]})</span></li>)}
                  </ol>
                  {row.questions.length > 3 && <p className="mt-0.5 pl-5 text-xs text-slate-500">and {row.questions.length - 3} more</p>}
                </div>
                {canEdit && (
                  <div className="flex shrink-0 flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing({ id: row.id, input: inputOf(row) })} aria-label={`Edit ${row.name}`}><Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit</Button>
                    <Button size="sm" variant="outline" onClick={() => setStatus(row, row.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE')}>{row.status === 'ACTIVE' ? 'Archive' : 'Restore'}</Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {archivedCount > 0 && (
        <button type="button" onClick={() => setShowArchived((v) => !v)} className="text-xs font-semibold text-slate-600 underline underline-offset-2 dark:text-slate-300">
          {showArchived ? 'Hide archived' : `Show archived (${archivedCount})`}
        </button>
      )}

      {editing && (
        <FormDialog
          initial={editing.input}
          isNew={editing.id === null}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            const saved = editing.id ? await offboardingApi.updateExitFormTemplate(editing.id, input) : await offboardingApi.createExitFormTemplate(input);
            upsert(saved);
            setEditing(null);
            toast.success(`${saved.name} saved`);
          }}
        />
      )}
    </section>
  );
};

/** The first thing to fix, in the order the form reads; the server checks the same. */
export const formProblem = (input: ExitFormTemplateInput): { message: string; index?: number } | null => {
  if (input.name.trim().length < 2) return { message: 'Name the form.' };
  if (input.questions.length === 0) return { message: 'Add at least one question.' };
  for (const [i, q] of input.questions.entries()) {
    if (q.label.trim().length < 3) return { message: `Write question ${i + 1} (at least 3 characters).`, index: i };
    if (q.kind === 'CHOICE' && new Set((q.options ?? []).map((o) => o.trim()).filter(Boolean)).size < 2) return { message: `Give question ${i + 1} at least two different choices.`, index: i };
  }
  return null;
};

const FormDialog: React.FC<{ initial: ExitFormTemplateInput; isNew: boolean; onClose: () => void; onSave: (input: ExitFormTemplateInput) => Promise<void> }> = ({ initial, isNew, onClose, onSave }) => {
  const ids = useId();
  const [input, setInput] = useState(initial);
  // Choices are edited as lines of text and split only when saving.
  const [choiceText, setChoiceText] = useState(() => initial.questions.map((q) => (q.options ?? []).join('\n')));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; index?: number } | null>(null);

  const withChoices = (): ExitFormTemplateInput => ({
    name: input.name.trim(),
    intro: input.intro?.trim() || undefined,
    questions: input.questions.map((q, i) => (q.kind === 'CHOICE'
      ? { label: q.label.trim(), kind: q.kind, isRequired: q.isRequired, options: choiceText[i].split('\n').map((o) => o.trim()).filter(Boolean) }
      : { label: q.label.trim(), kind: q.kind, isRequired: q.isRequired })),
  });
  const setQuestion = (index: number, change: Partial<ExitFormQuestionInput>) =>
    setInput((prev) => ({ ...prev, questions: prev.questions.map((q, i) => (i === index ? { ...q, ...change } : q)) }));
  const move = (index: number, by: -1 | 1) => {
    const swap = <T,>(list: T[]) => { const next = [...list]; [next[index], next[index + by]] = [next[index + by], next[index]]; return next; };
    setInput((prev) => ({ ...prev, questions: swap(prev.questions) }));
    setChoiceText(swap);
  };
  const remove = (index: number) => {
    setInput((prev) => ({ ...prev, questions: prev.questions.filter((_, i) => i !== index) }));
    setChoiceText((prev) => prev.filter((_, i) => i !== index));
  };
  const add = () => {
    setInput((prev) => ({ ...prev, questions: [...prev.questions, { label: '', kind: 'SHORT_TEXT', isRequired: false }] }));
    setChoiceText((prev) => [...prev, '']);
  };

  const save = async () => {
    const cleaned = withChoices();
    const problem = formProblem(cleaned);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      await onSave(cleaned);
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : 'The form could not be saved.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={isNew ? 'New exit interview form' : 'Edit exit interview form'}
      description="The employee sees the introduction and the questions. Changes apply to forms sent from now on; forms already sent keep their questions."
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={busy} disabled={busy}>Save form</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label htmlFor={`${ids}-name`} className={labelClass}>Form name *</label>
          <input id={`${ids}-name`} value={input.name} onChange={(e) => setInput({ ...input, name: e.target.value })} maxLength={160} className={fieldClass} />
        </div>
        <div>
          <label htmlFor={`${ids}-intro`} className={labelClass}>Introduction (optional)</label>
          <textarea id={`${ids}-intro`} rows={2} value={input.intro ?? ''} onChange={(e) => setInput({ ...input, intro: e.target.value })} maxLength={2000} className={fieldClass} />
        </div>

        <fieldset>
          <legend className={labelClass}>Questions *</legend>
          <ol className="space-y-3">
            {input.questions.map((q, i) => {
              const invalid = error?.index === i;
              return (
                <li key={i} className={`rounded-xl border p-3 ${invalid ? 'border-red-400 bg-red-50/40 dark:bg-red-950/20' : 'border-slate-200 dark:border-[#2B293E]'}`}>
                  <div className="flex items-start gap-2">
                    <span className="mt-2 w-5 shrink-0 text-xs font-bold text-slate-400" aria-hidden="true">{i + 1}.</span>
                    <div className="min-w-0 flex-1 space-y-2">
                      <label htmlFor={`${ids}-q${i}`} className="sr-only">Question {i + 1}</label>
                      <input id={`${ids}-q${i}`} value={q.label} onChange={(e) => setQuestion(i, { label: e.target.value })} maxLength={300} placeholder="Write the question" aria-invalid={invalid || undefined} className={fieldClass} />
                      <div className="flex flex-wrap items-center gap-3">
                        <label htmlFor={`${ids}-k${i}`} className="sr-only">Answer type for question {i + 1}</label>
                        <select id={`${ids}-k${i}`} value={q.kind} onChange={(e) => setQuestion(i, { kind: e.target.value as ExitFormQuestionKind })} className={`${fieldClass} w-auto`}>
                          {(Object.keys(KIND_LABEL) as ExitFormQuestionKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                        </select>
                        <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                          <input type="checkbox" checked={q.isRequired} onChange={(e) => setQuestion(i, { isRequired: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500" />
                          Required
                        </label>
                      </div>
                      {q.kind === 'CHOICE' && (
                        <div>
                          <label htmlFor={`${ids}-o${i}`} className="text-xs font-medium text-slate-600 dark:text-slate-300">Choices, one per line (2 to 10)</label>
                          <textarea id={`${ids}-o${i}`} rows={3} value={choiceText[i]} onChange={(e) => setChoiceText((prev) => prev.map((t, j) => (j === i ? e.target.value : t)))} className={fieldClass} placeholder={'Pay\nGrowth\nCommute'} />
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-col gap-1">
                      <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move question ${i + 1} up`} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-white/10"><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
                      <button type="button" onClick={() => move(i, 1)} disabled={i === input.questions.length - 1} aria-label={`Move question ${i + 1} down`} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-white/10"><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
                      <button type="button" onClick={() => remove(i)} aria-label={`Remove question ${i + 1}`} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
          {input.questions.length < MAX_QUESTIONS && (
            <button type="button" onClick={add} className="mt-3 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 text-sm font-semibold text-teal-700 hover:border-teal-400 hover:bg-teal-50 dark:border-[#2B293E] dark:text-teal-300 dark:hover:bg-teal-950/30">
              <Plus className="h-4 w-4" aria-hidden="true" /> Add question
            </button>
          )}
        </fieldset>
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-800">{error.message}</p>}
      </div>
    </Dialog>
  );
};
