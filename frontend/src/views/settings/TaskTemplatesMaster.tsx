import React, { useCallback, useEffect, useId, useState } from 'react';
import { ClipboardList, Download, Paperclip, Pencil, Plus, X } from 'lucide-react';
import { onboardingApi, type TaskTemplate, type TaskTemplateInput } from '../../api/onboarding.api';
import { saveFile } from '../../utils/download';
import { Badge } from '../../components/ui/Badge';
import { Dialog } from '../../components/ui/Dialog';
import { toast } from '../../lib/toast';
import { fieldClass, labelClass } from '../onboarding/onboarding-format';

const actionClass = 'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#2B293E] hover:bg-slate-50 dark:hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:opacity-50';
const primaryClass = 'inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg bg-teal-600 hover:bg-teal-700 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 disabled:opacity-50';

/** "48 hours", "3 days", "2 days 6 hours". */
export const durationText = (hours: number) => {
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (days === 0 || hours <= 48) return plural(hours, 'hour');
  return rest ? `${plural(days, 'day')} ${plural(rest, 'hour')}` : plural(days, 'day');
};

export const answerKinds = (t: { allowsFile: boolean; allowsLink: boolean; allowsText: boolean }) =>
  [t.allowsFile && 'File', t.allowsLink && 'Link', t.allowsText && 'Written answer'].filter(Boolean).join(' · ');

/** What the server accepts for a brief, checked here first for a quick answer. */
const BRIEF_ACCEPT = '.pdf,.jpg,.jpeg,.png,.docx,.xlsx,.pptx,.zip';
const MAX_BRIEF_BYTES = 10 * 1024 * 1024;
const briefProblem = (file: File) =>
  file.size > MAX_BRIEF_BYTES ? 'The brief is larger than 10 MB.'
  : !/\.(pdf|jpe?g|png|docx|xlsx|pptx|zip)$/i.test(file.name) ? 'Attach a PDF, JPG, PNG, Word, Excel, PowerPoint or ZIP file.'
  : null;
const sizeText = (bytes: number | null) => (bytes == null ? '' : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** The brief chosen in the dialog: a new file, removal of the current one, or no change. */
type BriefChange = { file: File } | { remove: true } | null;

const EMPTY: TaskTemplateInput = { title: '', instructions: '', durationHours: 48, allowsFile: true, allowsLink: true, allowsText: true };

/** Take-home tasks kept ready to send to candidates during interviews. */
export const TaskTemplatesMaster: React.FC<{ canEdit: boolean }> = ({ canEdit }) => {
  const [rows, setRows] = useState<TaskTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; input: TaskTemplateInput } | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(() => {
    setError(null);
    onboardingApi.listTaskTemplates().then(setRows).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const visible = (rows ?? []).filter((r) => showArchived || r.status === 'ACTIVE');
  const archivedCount = (rows ?? []).filter((r) => r.status === 'ARCHIVED').length;

  const downloadBrief = async (row: TaskTemplate) => {
    if (!row.brief) return;
    try {
      saveFile(await onboardingApi.downloadTemplateBrief(row.id), row.brief.name, row.brief.contentType ?? undefined);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The brief could not be downloaded.');
    }
  };

  const setStatus = async (row: TaskTemplate, status: TaskTemplate['status']) => {
    try {
      const saved = await onboardingApi.updateTaskTemplate(row.id, { title: row.title, instructions: row.instructions, durationHours: row.durationHours, allowsFile: row.allowsFile, allowsLink: row.allowsLink, allowsText: row.allowsText, status });
      setRows((prev) => (prev ?? []).map((r) => (r.id === saved.id ? saved : r)));
      toast.success(status === 'ARCHIVED' ? `${row.title} archived` : `${row.title} restored`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The template could not be updated.');
    }
  };

  return (
    <section className="space-y-4" aria-labelledby="task-templates-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="task-templates-title" className="text-base font-bold text-slate-900 dark:text-slate-100">Interview task templates</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">Take-home tasks you send to candidates from their interviews tab. They answer through a personal link before the deadline.</p>
        </div>
        {canEdit && (
          <button type="button" onClick={() => setEditing({ id: null, input: EMPTY })} className={primaryClass}>
            <Plus className="h-4 w-4" aria-hidden="true" /> New template
          </button>
        )}
      </div>

      {error ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          The templates could not be loaded: {error} <button type="button" onClick={load} className="font-semibold underline">Try again</button>
        </div>
      ) : !rows ? (
        <div className="h-32 animate-pulse rounded-2xl bg-slate-100 motion-reduce:animate-none dark:bg-[#1E1D2D]" aria-busy="true"><span className="sr-only" role="status">Loading templates</span></div>
      ) : visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center dark:border-[#2B293E]">
          <ClipboardList className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-slate-200">No task templates yet</p>
          <p className="text-sm text-slate-500 dark:text-slate-400">Add one, such as “Build a small API” or “Design a landing page”, to send it to candidates in a click.</p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {visible.map((row) => (
            <li key={row.id} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#2B293E] dark:bg-[#181724]">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words text-sm font-semibold text-slate-900 dark:text-slate-100">{row.title}</h3>
                    {row.status === 'ARCHIVED' && <Badge variant="neutral" size="sm">Archived</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{durationText(row.durationHours)} to answer · {answerKinds(row)}</p>
                  <p className="mt-2 line-clamp-2 whitespace-pre-wrap break-words text-sm text-slate-600 dark:text-slate-300">{row.instructions}</p>
                  {row.brief && (
                    <button type="button" onClick={() => downloadBrief(row)} className="mt-2 inline-flex max-w-full items-center gap-1.5 text-xs font-semibold text-teal-700 hover:underline dark:text-teal-300">
                      <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{row.brief.name}</span>
                      <span className="shrink-0 font-normal text-slate-500">{sizeText(row.brief.sizeBytes)}</span>
                      <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span className="sr-only">Download</span>
                    </button>
                  )}
                </div>
                {canEdit && (
                  <div className="flex shrink-0 gap-1.5">
                    <button type="button" onClick={() => setEditing({ id: row.id, input: { title: row.title, instructions: row.instructions, durationHours: row.durationHours, allowsFile: row.allowsFile, allowsLink: row.allowsLink, allowsText: row.allowsText } })} className={actionClass} aria-label={`Edit ${row.title}`}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit
                    </button>
                    <button type="button" onClick={() => setStatus(row, row.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE')} className={actionClass}>
                      {row.status === 'ACTIVE' ? 'Archive' : 'Restore'}
                    </button>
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
        <TemplateDialog
          initial={editing.input}
          currentBrief={(rows ?? []).find((r) => r.id === editing.id)?.brief ?? null}
          isNew={editing.id === null}
          onClose={() => setEditing(null)}
          onSave={async (input, brief) => {
            let saved = editing.id ? await onboardingApi.updateTaskTemplate(editing.id, input) : await onboardingApi.createTaskTemplate(input);
            // A new template gets its id first, so the brief follows the save; if it fails the template is still kept, and Edit retries.
            if (brief && 'file' in brief) {
              try {
                saved = await onboardingApi.attachTaskBrief(saved.id, brief.file);
              } catch (e) {
                setRows((prev) => upsert(prev, saved));
                setEditing({ id: saved.id, input });
                throw new Error(`The template was saved, but the brief was not attached: ${e instanceof Error ? e.message : 'try again'}.`);
              }
            } else if (brief) {
              saved = await onboardingApi.removeTaskBrief(saved.id);
            }
            setRows((prev) => upsert(prev, saved));
            setEditing(null);
            toast.success(`${saved.title} saved`);
          }}
        />
      )}
    </section>
  );
};

const upsert = (prev: TaskTemplate[] | null, saved: TaskTemplate) => {
  const list = prev ?? [];
  return list.some((r) => r.id === saved.id) ? list.map((r) => (r.id === saved.id ? saved : r)) : [...list, saved];
};

const TemplateDialog: React.FC<{
  initial: TaskTemplateInput; currentBrief: TaskTemplate['brief']; isNew: boolean; onClose: () => void; onSave: (input: TaskTemplateInput, brief: BriefChange) => Promise<void>;
}> = ({ initial, currentBrief, isNew, onClose, onSave }) => {
  const ids = useId();
  const [input, setInput] = useState(initial);
  const [brief, setBrief] = useState<BriefChange>(null);
  const [briefError, setBriefError] = useState<string | null>(null);
  const shownBrief = brief && 'file' in brief ? { name: brief.file.name, sizeBytes: brief.file.size } : brief ? null : currentBrief;
  const pickBrief = (file: File | undefined) => {
    if (!file) return;
    const problem = briefProblem(file);
    setBriefError(problem);
    if (!problem) setBrief({ file });
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof TaskTemplateInput>(key: K, value: TaskTemplateInput[K]) => setInput((prev) => ({ ...prev, [key]: value }));

  const problem =
    input.title.trim().length < 2 ? 'Give the task a title.'
    : input.instructions.trim().length < 10 ? 'Write the instructions the candidate will read (at least 10 characters).'
    : !Number.isInteger(input.durationHours) || input.durationHours < 1 || input.durationHours > 720 ? 'Give between 1 and 720 hours (30 days).'
    : !input.allowsFile && !input.allowsLink && !input.allowsText ? 'Allow at least one way to answer.'
    : null;

  const save = async () => {
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      await onSave({ ...input, title: input.title.trim(), instructions: input.instructions.trim() }, brief);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The template could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={isNew ? 'New task template' : 'Edit task template'}
      description="Candidates see the title and instructions. Changes apply to tasks sent from now on; tasks already sent keep their wording."
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" onClick={onClose} className={actionClass}>Cancel</button>
          <button type="button" onClick={save} disabled={busy} className={primaryClass}>{busy ? 'Saving…' : 'Save template'}</button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label htmlFor={`${ids}-title`} className={labelClass}>Title</label>
          <input id={`${ids}-title`} value={input.title} onChange={(e) => set('title', e.target.value)} maxLength={200} className={fieldClass} />
        </div>
        <div>
          <label htmlFor={`${ids}-instructions`} className={labelClass}>Instructions for the candidate</label>
          <textarea id={`${ids}-instructions`} rows={8} value={input.instructions} onChange={(e) => set('instructions', e.target.value)} maxLength={20000} className={fieldClass} />
        </div>
        <div>
          <label htmlFor={`${ids}-hours`} className={labelClass}>Time to answer (hours)</label>
          <input id={`${ids}-hours`} type="number" inputMode="numeric" min={1} max={720} value={Number.isNaN(input.durationHours) ? '' : input.durationHours} onChange={(e) => set('durationHours', e.target.valueAsNumber)} className={`${fieldClass} max-w-[10rem]`} aria-describedby={`${ids}-hours-hint`} />
          <p id={`${ids}-hours-hint`} className="mt-1 text-xs text-slate-500">The deadline is counted from when you send it; you can change it while sending.</p>
        </div>
        <div>
          <p id={`${ids}-brief-label`} className={labelClass}>Brief file (optional)</p>
          <p id={`${ids}-brief-hint`} className="mb-2 text-xs text-slate-500">A file the candidate downloads with the task, such as the assignment or sample data. PDF, image, Word, Excel, PowerPoint or ZIP, up to 10 MB.</p>
          {shownBrief ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-[#2B293E]">
              <Paperclip className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-medium text-slate-800 dark:text-slate-100">{shownBrief.name}</span>
              <span className="text-xs text-slate-500">{sizeText(shownBrief.sizeBytes)}</span>
              <label className={`${actionClass} cursor-pointer focus-within:ring-2 focus-within:ring-teal-500`}>
                Replace<input type="file" accept={BRIEF_ACCEPT} className="sr-only" aria-describedby={`${ids}-brief-hint`} onChange={(e) => { pickBrief(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
              <button type="button" onClick={() => { setBrief(currentBrief ? { remove: true } : null); setBriefError(null); }} className={`${actionClass} text-red-700`} aria-label={`Remove ${shownBrief.name}`}>
                <X className="h-3.5 w-3.5" aria-hidden="true" /> Remove
              </button>
            </div>
          ) : (
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-3 text-sm font-semibold text-teal-700 hover:border-teal-400 hover:bg-teal-50 focus-within:ring-2 focus-within:ring-teal-500 dark:border-[#2B293E] dark:text-teal-300 dark:hover:bg-teal-950/30">
              <Paperclip className="h-4 w-4" aria-hidden="true" /> Attach a file
              <input type="file" accept={BRIEF_ACCEPT} className="sr-only" aria-labelledby={`${ids}-brief-label`} aria-describedby={`${ids}-brief-hint`} onChange={(e) => { pickBrief(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          )}
          {brief && 'remove' in brief && <p className="mt-1 text-xs text-slate-600">The brief is removed when you save. Tasks already sent keep theirs.</p>}
          {briefError && <p role="alert" className="mt-1 text-xs text-red-700">{briefError}</p>}
        </div>
        <fieldset>
          <legend className={labelClass}>The candidate can answer with</legend>
          <div className="flex flex-wrap gap-4 text-sm text-slate-700 dark:text-slate-200">
            {([['allowsFile', 'A file'], ['allowsLink', 'A link'], ['allowsText', 'Written text']] as const).map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-2">
                <input type="checkbox" checked={input[key]} onChange={(e) => set(key, e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-800">{error}</p>}
      </div>
    </Dialog>
  );
};
