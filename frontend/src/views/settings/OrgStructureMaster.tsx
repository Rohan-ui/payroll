import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, Briefcase, Building2, Check, Pencil, Plus, Search, X } from 'lucide-react';
import { orgStructureApi, type OrgUnit, type OrgUnitKind } from '../../api/org-structure.api';
import { toast } from '../../lib/toast';
import { cn } from '../../utils/cn';

const COPY: Record<OrgUnitKind, { title: string; one: string; hint: string; icon: React.ReactNode }> = {
  department: { title: 'Departments', one: 'department', hint: 'Teams people belong to, such as Finance or Sales.', icon: <Building2 className="h-4 w-4" aria-hidden="true" /> },
  designation: { title: 'Designations', one: 'designation', hint: 'Job titles, such as Accountant or Sales Manager.', icon: <Briefcase className="h-4 w-4" aria-hidden="true" /> },
};

const fieldClass =
  'h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20 dark:border-[#2B293E] dark:bg-[#181724] dark:text-slate-100';
const smallButton =
  'inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:opacity-50';

const errorMessage = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

const OrgUnitPanel: React.FC<{ kind: OrgUnitKind; canEdit: boolean }> = ({ kind, canEdit }) => {
  const ids = useId();
  const copy = COPY[kind];
  const [rows, setRows] = useState<OrgUnit[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [newName, setNewName] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string; error?: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const addInput = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    setLoadError(null);
    orgStructureApi.list(kind).then(setRows).catch((e: unknown) => setLoadError(errorMessage(e, `The ${copy.one}s could not be loaded.`)));
  }, [kind, copy.one]);
  useEffect(load, [load]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (rows ?? []).filter((r) => (showInactive || r.status === 'ACTIVE') && (!term || r.name.toLowerCase().includes(term) || r.code.toLowerCase().includes(term)));
  }, [rows, search, showInactive]);
  const activeCount = rows?.filter((r) => r.status === 'ACTIVE').length ?? 0;
  const inactiveCount = (rows?.length ?? 0) - activeCount;

  const replace = (row: OrgUnit) => setRows((prev) => (prev ?? []).map((r) => (r.id === row.id ? row : r)));

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) {
      setAddError(`Enter a ${copy.one} name.`);
      return;
    }
    setBusyId('new');
    setAddError(null);
    try {
      const created = await orgStructureApi.create(kind, name);
      setRows((prev) => [...(prev ?? []), created].sort((a, b) => a.name.localeCompare(b.name)));
      setNewName('');
      toast.success(`${created.name} added`);
      addInput.current?.focus();
    } catch (e) {
      setAddError(errorMessage(e, `The ${copy.one} could not be added.`));
    } finally {
      setBusyId(null);
    }
  };

  const rename = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const name = editing.name.trim();
    if (!name) {
      setEditing({ ...editing, error: 'The name cannot be empty.' });
      return;
    }
    setBusyId(editing.id);
    try {
      replace(await orgStructureApi.update(kind, editing.id, { name }));
      setEditing(null);
    } catch (e) {
      setEditing({ ...editing, error: errorMessage(e, 'The name could not be changed.') });
    } finally {
      setBusyId(null);
    }
  };

  const toggle = async (row: OrgUnit) => {
    const status = row.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    setBusyId(row.id);
    try {
      replace(await orgStructureApi.update(kind, row.id, { status }));
      toast.success(status === 'ACTIVE' ? `${row.name} can be picked again` : `${row.name} is hidden from new picks`);
    } catch (e) {
      toast.error(errorMessage(e, 'The change could not be saved.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-labelledby={`${ids}-title`} className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white dark:border-[#2B293E] dark:bg-[#181724]">
      <header className="space-y-1 border-b border-slate-200 px-4 py-3 dark:border-[#2B293E]">
        <h3 id={`${ids}-title`} className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
          <span className="text-teal-600 dark:text-teal-400">{copy.icon}</span>
          {copy.title}
          {rows && <span className="text-xs font-medium tabular-nums text-slate-500">{activeCount} active</span>}
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">{copy.hint}</p>
      </header>

      {canEdit && (
        <form onSubmit={add} noValidate className="border-b border-slate-100 px-4 py-3 dark:border-[#2B293E]">
          <label htmlFor={`${ids}-new`} className="sr-only">New {copy.one} name</label>
          <div className="flex gap-2">
            <input
              ref={addInput}
              id={`${ids}-new`}
              value={newName}
              onChange={(e) => { setNewName(e.target.value); setAddError(null); }}
              maxLength={160}
              placeholder={`New ${copy.one} name`}
              aria-invalid={Boolean(addError)}
              aria-describedby={addError ? `${ids}-new-error` : undefined}
              className={fieldClass}
            />
            <button type="submit" disabled={busyId === 'new'} className={cn(smallButton, 'h-9 shrink-0 bg-teal-600 px-3 text-white hover:bg-teal-700')}>
              <Plus className="h-4 w-4" aria-hidden="true" /> {busyId === 'new' ? 'Adding…' : 'Add'}
            </button>
          </div>
          {addError && <p id={`${ids}-new-error`} role="alert" className="mt-1 text-xs text-red-700">{addError}</p>}
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <div className="relative min-w-[10rem] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <label htmlFor={`${ids}-search`} className="sr-only">Search {copy.title.toLowerCase()}</label>
          <input id={`${ids}-search`} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" className={cn(fieldClass, 'h-8 pl-8 text-xs')} />
        </div>
        {inactiveCount > 0 && (
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500" />
            Show inactive ({inactiveCount})
          </label>
        )}
      </div>

      {loadError ? (
        <div role="alert" className="m-4 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />{loadError}</span>
          <button type="button" onClick={load} className="font-semibold underline">Try again</button>
        </div>
      ) : rows === null ? (
        <ul aria-label={`Loading ${copy.title.toLowerCase()}`} className="space-y-2 px-4 pb-4">
          {Array.from({ length: 4 }).map((_, i) => <li key={i} className="h-10 animate-pulse rounded-lg bg-slate-100 dark:bg-white/5" />)}
        </ul>
      ) : visible.length === 0 ? (
        <p className="px-4 pb-6 pt-2 text-center text-sm text-slate-500">
          {rows.length === 0
            ? `No ${copy.one}s yet. ${canEdit ? 'Add the first one above. It becomes available in onboarding and employee forms straight away.' : 'Ask an admin to add them.'}`
            : `No ${copy.one}s match “${search}”.`}
        </p>
      ) : (
        <ul className="max-h-[28rem] divide-y divide-slate-100 overflow-y-auto dark:divide-[#2B293E]" aria-label={copy.title}>
          {visible.map((row) => {
            const isEditing = editing?.id === row.id;
            const isActive = row.status === 'ACTIVE';
            return (
              <li key={row.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                {isEditing ? (
                  <form onSubmit={rename} noValidate className="flex w-full flex-wrap items-start gap-2">
                    <label htmlFor={`${ids}-${row.id}`} className="sr-only">New name for {row.name}</label>
                    <input
                      id={`${ids}-${row.id}`}
                      autoFocus
                      value={editing.name}
                      onChange={(e) => setEditing({ id: row.id, name: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Escape') setEditing(null); }}
                      maxLength={160}
                      aria-invalid={Boolean(editing.error)}
                      aria-describedby={editing.error ? `${ids}-${row.id}-error` : undefined}
                      className={cn(fieldClass, 'h-8 min-w-0 flex-1')}
                    />
                    <button type="submit" disabled={busyId === row.id} className={cn(smallButton, 'bg-teal-600 text-white hover:bg-teal-700')}><Check className="h-3.5 w-3.5" aria-hidden="true" />Save</button>
                    <button type="button" onClick={() => setEditing(null)} className={cn(smallButton, 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10')}><X className="h-3.5 w-3.5" aria-hidden="true" />Cancel</button>
                    {editing.error && <p id={`${ids}-${row.id}-error`} role="alert" className="w-full text-xs text-red-700">{editing.error}</p>}
                  </form>
                ) : (
                  <>
                    <div className="min-w-0 flex-1">
                      <p className={cn('truncate text-sm font-medium', isActive ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 line-through decoration-slate-300')}>{row.name}</p>
                      <p className="truncate text-[11px] text-slate-500">
                        <span className="font-mono">{row.code}</span> · {row.employees} {row.employees === 1 ? 'employee' : 'employees'}
                        {!isActive && <> · <span className="font-semibold text-slate-600">Inactive</span></>}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button type="button" onClick={() => setEditing({ id: row.id, name: row.name })} aria-label={`Rename ${row.name}`} className={cn(smallButton, 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10')}>
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Rename
                        </button>
                        <button type="button" disabled={busyId === row.id} onClick={() => toggle(row)} aria-label={`${isActive ? 'Deactivate' : 'Activate'} ${row.name}`} className={cn(smallButton, isActive ? 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10' : 'text-teal-700 hover:bg-teal-50')}>
                          {isActive ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

/** Settings → Departments & designations. Onboarding, employees and payroll read these lists. */
export const OrgStructureMaster: React.FC<{ canEdit: boolean }> = ({ canEdit }) => (
  <div className="space-y-3">
    <p className="text-xs text-slate-500 dark:text-slate-400">
      Deactivating hides a {COPY.department.one} or {COPY.designation.one} from new candidates, offers and employees. People already in it keep it.
    </p>
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <OrgUnitPanel kind="department" canEdit={canEdit} />
      <OrgUnitPanel kind="designation" canEdit={canEdit} />
    </div>
  </div>
);
