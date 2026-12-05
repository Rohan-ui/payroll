import React, { useId, useRef, useState } from 'react';
import { ArrowLeft, Briefcase, ExternalLink, Mail, MessageCircle, Plus, StickyNote, Timer, UserRound, Users } from 'lucide-react';
import { onboardingApi, type CandidateDetail, type CandidateInput, type OnboardingMeta } from '../../api/onboarding.api';
import { employmentTypesApi } from '../../api/employment-types.api';
import { useAuth } from '../../context/AuthContext';
import { useOptionalPayroll } from '../../context/PayrollContext';
import { Dialog } from '../../components/ui/Dialog';
import { toast } from '../../lib/toast';
import { fieldClass, labelClass } from './onboarding-format';
import { describeDeliveries } from './CandidateFormPanel';
import { SearchSelect } from '../../components/ui/SearchSelect';

interface Props {
  candidate: CandidateDetail | null;
  meta: OnboardingMeta | null;
  onCancel: () => void;
  onSaved: (candidate: CandidateDetail) => void;
  onRefreshMeta?: () => Promise<void> | void;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MONEY = /^\d{1,12}(\.\d{1,2})?$/;
const YEARS = /^\d{1,2}(\.\d)?$/;

/** Adding a candidate, or editing one. Their stage is not edited here: it moves through the workflow. */
const SOURCES = ['Referral', 'LinkedIn', 'Naukri', 'Indeed', 'Company website', 'Campus', 'Walk-in', 'Agency'];
const linkClass = 'inline-flex items-center gap-0.5 rounded text-[11px] font-semibold text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 dark:text-teal-300';

/** Recruiter options for employees with no login carry this prefix; they can't be saved. */
const NO_LOGIN = 'employee:';
const TYPED_POSITION = 'typed:';

export const CandidateForm: React.FC<Props> = ({ candidate, meta, onCancel, onSaved, onRefreshMeta }) => {
  const ids = useId();
  const { can } = useAuth();
  const payroll = useOptionalPayroll();
  const canManageEmploymentTypes = can('organization.update') || can('organization.view');

  const [values, setValues] = useState<Record<keyof CandidateInput, string>>({
    fullName: candidate?.fullName ?? '',
    email: candidate?.email ?? '',
    phone: candidate?.phone ?? '',
    address: candidate?.address ?? '',
    appliedPosition: candidate?.appliedPosition ?? '',
    departmentId: candidate?.departmentId ?? '',
    designationId: candidate?.designationId ?? '',
    employmentTypeId: candidate?.employmentTypeId ?? '',
    hiringSource: candidate?.hiringSource ?? '',
    expectedSalary: candidate?.expectedSalary ?? '',
    experienceYears: candidate?.experienceYears ?? '',
    expectedJoiningDate: candidate?.expectedJoiningDate ?? '',
    recruiterMemberId: candidate?.recruiterMemberId ?? '',
    notes: candidate?.notes ?? '',
  });
  const isNew = !candidate;
  // A new candidate can be sent their information form straight away.
  const [sendBy, setSendBy] = useState({ email: true, whatsapp: false });
  const [showErrors, setShowErrors] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  // Quick add employment type modal
  const [showQuickAddModal, setShowQuickAddModal] = useState(false);
  const [quickAddName, setQuickAddName] = useState('');
  const [quickAddDescription, setQuickAddDescription] = useState('');
  const [quickAddSaving, setQuickAddSaving] = useState(false);
  const [quickAddError, setQuickAddError] = useState<string | null>(null);

  const errors: Partial<Record<keyof CandidateInput, string>> = {};
  if (!values.fullName.trim()) errors.fullName = 'Enter the candidate’s full name.';
  if (!EMAIL.test(values.email.trim())) errors.email = 'Enter a valid email address.';
  if (!values.appliedPosition.trim()) errors.appliedPosition = 'Choose the position applied for.';
  if (values.expectedSalary && !MONEY.test(values.expectedSalary.trim())) errors.expectedSalary = 'Enter an amount like 1200000 or 1200000.50, without commas.';
  if (values.experienceYears && !YEARS.test(values.experienceYears.trim())) errors.experienceYears = 'Enter the years, like 4 or 4.5.';
  const recruiterWithoutLogin = values.recruiterMemberId.startsWith(NO_LOGIN)
    ? meta?.employeesWithoutLogin?.find((e) => `${NO_LOGIN}${e.id}` === values.recruiterMemberId)
    : undefined;
  if (values.recruiterMemberId.startsWith(NO_LOGIN)) {
    errors.recruiterMemberId = `${recruiterWithoutLogin?.name ?? 'This employee'} can't be a recruiter until they have a login. Add them in Settings → Team members, then pick them here.`;
  }

  const field = (name: keyof CandidateInput) => ({
    id: `${ids}-${name}`,
    value: values[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setValues((v) => ({ ...v, [name]: e.target.value })),
    'aria-invalid': showErrors && Boolean(errors[name]),
    'aria-describedby': showErrors && errors[name] ? `${ids}-${name}-error` : undefined,
    className: fieldClass,
  });
  const error = (name: keyof CandidateInput) =>
    showErrors && errors[name] ? <p id={`${ids}-${name}-error`} className="mt-1 text-xs text-red-700">{errors[name]}</p> : null;

  const openSettings = (tab: 'employment-types' | 'org-structure' | 'users') => {
    const url = `/organization?tab=${tab}`;
    try {
      window.history.pushState(null, '', url);
    } catch {
      // ignore
    }
    if (payroll?.setCurrentView) {
      payroll.setCurrentView('organization');
    } else {
      try {
        window.location.assign(url);
      } catch {
        // ignore
      }
    }
  };

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickAddName.trim()) {
      setQuickAddError('Name is required');
      return;
    }
    setQuickAddSaving(true);
    setQuickAddError(null);
    try {
      const created = await employmentTypesApi.create({
        name: quickAddName.trim(),
        description: quickAddDescription.trim() || undefined,
      });
      toast.success(`Employment type "${created.name}" created`);
      if (onRefreshMeta) {
        await onRefreshMeta();
      }
      setValues((prev) => ({ ...prev, employmentTypeId: created.id }));
      setShowQuickAddModal(false);
      setQuickAddName('');
      setQuickAddDescription('');
    } catch (err) {
      setQuickAddError(err instanceof Error ? err.message : 'Failed to create employment type');
    } finally {
      setQuickAddSaving(false);
    }
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (inFlight.current) return;
    setShowErrors(true);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    const input: CandidateInput = {
      fullName: values.fullName.trim(),
      email: values.email.trim(),
      appliedPosition: values.appliedPosition.trim(),
    };
    for (const key of Object.keys(values) as (keyof CandidateInput)[]) {
      const value = values[key].trim();
      if (value && !(key in input)) (input as unknown as Record<string, string>)[key] = value;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      const saved = candidate ? await onboardingApi.updateCandidate(candidate.id, input) : await onboardingApi.createCandidate(input);
      toast.success(candidate ? 'Candidate updated' : `Candidate ${saved.candidateCode} added`);
      const channels = [...(sendBy.email ? ['EMAIL' as const] : []), ...(sendBy.whatsapp && input.phone ? ['WHATSAPP' as const] : [])];
      if (isNew && channels.length > 0) {
        // The candidate is saved either way; a failed send is reported and can be retried from their page.
        try {
          const sent = await onboardingApi.sendForm(saved.id, undefined, channels);
          const summary = describeDeliveries(sent.notifications);
          if (summary) (summary.tone === 'ok' ? toast.success : toast.error)(`Candidate form: ${summary.text}`);
          onSaved(sent.candidate);
          return;
        } catch (e) {
          toast.error(`The candidate was added, but the form wasn't sent: ${e instanceof Error ? e.message : 'try again from their page.'}`);
        }
      }
      onSaved(saved);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : 'The candidate could not be saved.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const orgSettingsLink = canManageEmploymentTypes ? (
    <button type="button" onClick={() => openSettings('org-structure')} title="Manage departments and designations in Settings"
      className={linkClass}>
      <ExternalLink className="h-3 w-3" aria-hidden="true" /> Settings
    </button>
  ) : null;

  const hasConfiguredTypes = Boolean(meta && meta.employmentTypes && meta.employmentTypes.length > 0);
  const candidateHasInactiveAssignedType = Boolean(
    candidate?.employmentTypeId &&
    !meta?.employmentTypes.some((t) => t.id === candidate.employmentTypeId)
  );

  const sendsForm = sendBy.email || (sendBy.whatsapp && Boolean(values.phone.trim()));
  const hasPhone = Boolean(values.phone.trim());
  const pick = (name: keyof CandidateInput) => ({
    id: `${ids}-${name}`,
    value: values[name],
    onChange: (next: string) => setValues((v) => ({ ...v, [name]: next })),
    invalid: showErrors && Boolean(errors[name]),
    describedBy: showErrors && errors[name] ? `${ids}-${name}-error` : undefined,
    className: fieldClass,
  });
  const named = (rows: { id: string; name: string }[] | undefined) => (rows ?? []).map((r) => ({ value: r.id, label: r.name }));
  const openQuickAdd = () => { setQuickAddName(''); setQuickAddDescription(''); setQuickAddError(null); setShowQuickAddModal(true); };
  const recruiterBlocked = values.recruiterMemberId.startsWith(NO_LOGIN);

  return (
    <form onSubmit={save} noValidate className="mx-auto w-full max-w-4xl space-y-5" aria-labelledby={`${ids}-title`}>
      <header className="flex items-start gap-3">
        <button type="button" onClick={onCancel} aria-label="Back" className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 dark:border-[#2B293E] dark:bg-transparent dark:text-slate-300 dark:hover:bg-white/10">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <div className="min-w-0">
          <h1 id={`${ids}-title`} className="truncate text-xl font-bold text-slate-900 dark:text-slate-100">{candidate ? `Edit ${candidate.fullName}` : 'Add candidate'}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {isNew ? 'Just the essentials. The candidate fills in the rest through their form.' : 'Update the details below.'}{' '}
            Fields marked <span className="text-red-600">*</span> are required.
          </p>
        </div>
      </header>

      {serverError && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200">{serverError}</div>}

      <FormSection icon={<UserRound className="h-4 w-4" aria-hidden="true" />} title="Candidate" description="Who they are and how to reach them.">
        <Cell label="Full name" htmlFor={`${ids}-fullName`} required error={error('fullName')} span="full"><input {...field('fullName')} maxLength={200} autoComplete="off" placeholder="e.g. Priya Sharma" /></Cell>
        <Cell label="Email" htmlFor={`${ids}-email`} required error={error('email')}><input {...field('email')} type="email" inputMode="email" autoComplete="off" maxLength={320} placeholder="name@example.com" /></Cell>
        <Cell label="Mobile number" htmlFor={`${ids}-phone`} hint="Needed to send the form on WhatsApp."><input {...field('phone')} type="tel" inputMode="tel" maxLength={32} placeholder="+91 98765 43210" /></Cell>
        {!isNew && <Cell label="Address" htmlFor={`${ids}-address`} span="full"><textarea {...field('address')} rows={2} maxLength={2000} /></Cell>}
      </FormSection>

      <FormSection icon={<Briefcase className="h-4 w-4" aria-hidden="true" />} title="Role applied for" description="Positions, departments and employment types are managed in Settings.">
        <Cell label="Position" htmlFor={`${ids}-appliedPosition`} required error={error('appliedPosition')} extra={orgSettingsLink} span="full"
          hint={meta && meta.designations.length === 0 ? 'No positions yet. Add designations in Settings → Departments & designations.' : 'Positions are the designations set up in Settings.'}>
          <SearchSelect
            {...pick('appliedPosition')}
            value={values.designationId || (values.appliedPosition ? TYPED_POSITION : '')}
            onChange={(next) => setValues((v) => (next === TYPED_POSITION ? v : { ...v, designationId: next, appliedPosition: meta?.designations.find((d) => d.id === next)?.name ?? '' }))}
            clearable={false}
            placeholder="Choose a position"
            searchPlaceholder="Search positions"
            options={[
              ...named(meta?.designations),
              // A position typed before positions came from Settings, or since archived, stays until another is chosen.
              ...(candidate?.appliedPosition && !meta?.designations.some((d) => d.id === candidate.designationId)
                ? [{ value: candidate.designationId || TYPED_POSITION, label: candidate.appliedPosition, hint: 'Not among the current positions' }]
                : []),
            ]}
            emptyText="No position matches"
          />
        </Cell>
        <Cell label="Department" htmlFor={`${ids}-departmentId`} extra={orgSettingsLink} hint={meta && meta.departments.length === 0 ? 'No departments yet. Add them in Settings → Departments & designations.' : undefined}>
          <SearchSelect {...pick('departmentId')} placeholder="Not decided" searchPlaceholder="Search departments" options={named(meta?.departments)} emptyText="No department matches" />
        </Cell>
        <Cell
          label="Employment type"
          htmlFor={`${ids}-employmentTypeId`}
          hint={!hasConfiguredTypes ? (
            <>No employment types have been configured.{canManageEmploymentTypes && (
              <>{' '}<button type="button" className="font-semibold text-teal-700 hover:underline dark:text-teal-300" onClick={openQuickAdd}>Create one now</button></>
            )}</>
          ) : undefined}
          extra={canManageEmploymentTypes && (
            <span className="flex items-center gap-2.5">
              <button type="button" onClick={openQuickAdd} className={linkClass}>
                <Plus className="h-3 w-3" aria-hidden="true" /> Add new
              </button>
              <button type="button" onClick={() => openSettings('employment-types')} title="Manage employment types in Settings" className={linkClass}>
                <ExternalLink className="h-3 w-3" aria-hidden="true" /> Settings
              </button>
            </span>
          )}
        >
          <SearchSelect
            {...pick('employmentTypeId')}
            disabled={!hasConfiguredTypes && !candidateHasInactiveAssignedType}
            placeholder={hasConfiguredTypes ? 'Not decided' : 'No employment types have been configured.'}
            searchPlaceholder="Search employment types"
            options={[
              ...named(meta?.employmentTypes),
              ...(candidateHasInactiveAssignedType && candidate?.employmentTypeId
                ? [{ value: candidate.employmentTypeId, label: `${candidate.employmentTypeName || 'Assigned type'} (Inactive)` }]
                : []),
            ]}
          />
        </Cell>
      </FormSection>

      <FormSection icon={<Users className="h-4 w-4" aria-hidden="true" />} title="Sourcing" description="Where they came from and who owns the hire.">
        <Cell label="Recruitment source" htmlFor={`${ids}-hiringSource`} hint="Pick a suggestion or type your own.">
          <input {...field('hiringSource')} maxLength={64} placeholder="e.g. Referral, LinkedIn" list={`${ids}-sources`} />
          <datalist id={`${ids}-sources`}>{SOURCES.map((x) => <option key={x} value={x} />)}</datalist>
        </Cell>
        <Cell
          label="Recruiter"
          htmlFor={`${ids}-recruiterMemberId`}
          hint={recruiterBlocked ? undefined : 'Gets this candidate’s tasks and reminders.'}
          error={recruiterBlocked ? (
            <p id={`${ids}-recruiterMemberId-error`} role="alert" className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
              {errors.recruiterMemberId}{' '}
              {can('users.create') && <button type="button" onClick={() => openSettings('users')} className="font-semibold text-teal-700 underline dark:text-teal-300">Open Team members</button>}
            </p>
          ) : null}
        >
          <SearchSelect
            {...pick('recruiterMemberId')}
            describedBy={recruiterBlocked ? `${ids}-recruiterMemberId-error` : undefined}
            placeholder="Unassigned"
            searchPlaceholder="Search people"
            emptyText="No one matches"
            options={[
              ...(meta?.members ?? []).map((m) => ({ value: m.id, label: m.name, hint: m.email, group: 'Team members' })),
              ...(meta?.employeesWithoutLogin ?? []).map((e) => ({ value: `${NO_LOGIN}${e.id}`, label: `${e.name} · no login`, hint: e.code, group: 'Employees without a login' })),
            ]}
          />
        </Cell>
      </FormSection>

      {!isNew && (
        <FormSection icon={<Timer className="h-4 w-4" aria-hidden="true" />} title="Experience and expectations">
          <Cell label="Experience" htmlFor={`${ids}-experienceYears`} error={error('experienceYears')}><Affixed suffix="years"><input {...field('experienceYears')} inputMode="decimal" placeholder="4.5" /></Affixed></Cell>
          <Cell label="Expected salary" htmlFor={`${ids}-expectedSalary`} error={error('expectedSalary')}><Affixed prefix="₹" suffix="per year"><input {...field('expectedSalary')} inputMode="decimal" placeholder="1200000" /></Affixed></Cell>
          <Cell label="Expected joining date" htmlFor={`${ids}-expectedJoiningDate`}><input {...field('expectedJoiningDate')} type="date" /></Cell>
        </FormSection>
      )}

      <FormSection icon={<StickyNote className="h-4 w-4" aria-hidden="true" />} title="Remarks" description="Only your team sees this.">
        <Cell label="Remarks" htmlFor={`${ids}-notes`} span="full" hideLabel>
          <textarea {...field('notes')} rows={3} maxLength={5000} placeholder="Anything the team should know, e.g. where you met them" />
        </Cell>
      </FormSection>

      {isNew && (
        <FormSection icon={<Mail className="h-4 w-4" aria-hidden="true" />} title="Send the candidate form now" description="They fill in their address, education, experience and salary from a personal link. Leave both off to send it later from their page.">
          <ChoiceCard
            icon={<Mail className="h-4 w-4" aria-hidden="true" />}
            title="By email"
            detail={values.email.trim() || 'To the email above'}
            checked={sendBy.email}
            onChange={(checked) => setSendBy((v) => ({ ...v, email: checked }))}
          />
          <ChoiceCard
            icon={<MessageCircle className="h-4 w-4" aria-hidden="true" />}
            title="By WhatsApp"
            detail={hasPhone ? values.phone.trim() : 'Add a mobile number first'}
            checked={sendBy.whatsapp && hasPhone}
            disabled={!hasPhone}
            onChange={(checked) => setSendBy((v) => ({ ...v, whatsapp: checked }))}
          />
        </FormSection>
      )}

      <div className="sticky bottom-0 z-10 flex flex-col-reverse gap-2 rounded-xl border border-slate-200 bg-white/95 px-4 py-3 shadow-sm backdrop-blur sm:flex-row sm:items-center sm:justify-end dark:border-[#2B293E] dark:bg-[#12111A]/95">
        {showErrors && Object.keys(errors).length > 0 && (
          <p className="text-xs text-red-700 sm:mr-auto dark:text-red-300">Fix the highlighted {Object.keys(errors).length === 1 ? 'field' : 'fields'} to continue.</p>
        )}
        <button type="button" onClick={onCancel} disabled={saving} className="h-10 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:opacity-50 dark:border-[#2B293E] dark:bg-transparent dark:text-slate-200 dark:hover:bg-white/5">Cancel</button>
        <button type="submit" disabled={saving} className="h-10 rounded-lg bg-teal-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 disabled:opacity-50">
          {saving ? 'Saving…' : candidate ? 'Save changes' : sendsForm ? 'Add candidate and send form' : 'Add candidate'}
        </button>
      </div>

      {showQuickAddModal && (
        <Dialog
          title="Add an employment type"
          description="Create a new employment type option for candidates and employees."
          onClose={() => {
            if (!quickAddSaving) setShowQuickAddModal(false);
          }}
          size="md"
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowQuickAddModal(false)}
                disabled={quickAddSaving}
                className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-[#2B293E] hover:bg-slate-50 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleQuickAdd}
                disabled={quickAddSaving || !quickAddName.trim()}
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-teal-500 hover:bg-teal-600 text-white disabled:opacity-50"
              >
                {quickAddSaving ? 'Creating…' : 'Create & Select'}
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            {quickAddError && (
              <div role="alert" className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-800">
                {quickAddError}
              </div>
            )}
            <div>
              <label htmlFor={`${ids}-quick-et-name`} className={labelClass}>
                Name <span className="text-red-500">*</span>
              </label>
              <input
                id={`${ids}-quick-et-name`}
                type="text"
                value={quickAddName}
                onChange={(e) => setQuickAddName(e.target.value)}
                placeholder="e.g. Full-time, Probationary, Consultant"
                maxLength={100}
                className={fieldClass}
                autoFocus
              />
            </div>
            <div>
              <label htmlFor={`${ids}-quick-et-desc`} className={labelClass}>
                Description (Optional)
              </label>
              <textarea
                id={`${ids}-quick-et-desc`}
                value={quickAddDescription}
                onChange={(e) => setQuickAddDescription(e.target.value)}
                placeholder="Brief description of this employment category"
                rows={2}
                maxLength={500}
                className={fieldClass}
              />
            </div>
          </div>
        </Dialog>
      )}
    </form>
  );
};

/** One titled group of fields on a responsive grid: one column on phones, two on tablets, three on wide screens. */
const FormSection: React.FC<{ title: string; description?: string; icon?: React.ReactNode; children: React.ReactNode }> = ({ title, description, icon, children }) => (
  <fieldset className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-[#2B293E] dark:bg-[#181724]">
    <legend className="sr-only">{title}</legend>
    <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-3 sm:px-5 dark:border-[#2B293E]">
      {icon && <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700 dark:bg-teal-500/10 dark:text-teal-300">{icon}</span>}
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100" aria-hidden="true">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{description}</p>}
      </div>
    </div>
    <div className="grid grid-cols-1 gap-x-5 gap-y-4 p-4 sm:grid-cols-2 sm:p-5">{children}</div>
  </fieldset>
);

/** A text field with a fixed unit before or after it, such as ₹ or "years". */
const Affixed: React.FC<{ prefix?: string; suffix?: string; children: React.ReactElement<{ className?: string }> }> = ({ prefix, suffix, children }) => (
  <div className="relative">
    {prefix && <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-500" aria-hidden="true">{prefix}</span>}
    {React.cloneElement(children, { className: `${fieldClass} ${prefix ? 'pl-7' : ''} ${suffix ? 'pr-20' : ''}` })}
    {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-slate-500" aria-hidden="true">{suffix}</span>}
  </div>
);

/** A checkbox drawn as a card, for a short list of on/off choices. */
const ChoiceCard: React.FC<{ icon: React.ReactNode; title: string; detail: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }> = ({ icon, title, detail, checked, disabled, onChange }) => (
  <label
    className={`flex min-w-0 items-center gap-3 rounded-lg border p-3 transition-colors focus-within:ring-2 focus-within:ring-teal-500 ${
      disabled
        ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400 dark:border-[#2B293E] dark:bg-white/5'
        : checked
          ? 'cursor-pointer border-teal-500 bg-teal-50/60 dark:bg-teal-500/10'
          : 'cursor-pointer border-slate-200 hover:border-slate-300 dark:border-[#2B293E]'
    }`}
  >
    <input type="checkbox" className="h-4 w-4 shrink-0 accent-teal-600" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${checked && !disabled ? 'bg-teal-600 text-white' : 'bg-slate-100 text-slate-500 dark:bg-white/10'}`}>{icon}</span>
    <span className="min-w-0">
      <span className={`block text-sm font-medium ${disabled ? '' : 'text-slate-900 dark:text-slate-100'}`}>{title}</span>
      <span className="block truncate text-xs text-slate-500">{detail}</span>
    </span>
  </label>
);

/** A label, its field and its message, aligned with the other cells in the row. */
const Cell: React.FC<{
  label: string;
  htmlFor: string;
  required?: boolean;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  extra?: React.ReactNode;
  span?: 'full';
  hideLabel?: boolean;
  children: React.ReactNode;
}> = ({ label, htmlFor, required, hint, error, extra, span, hideLabel, children }) => (
  <div className={`flex min-w-0 flex-col ${span === 'full' ? 'sm:col-span-2' : ''}`}>
    <div className={`mb-1.5 flex min-h-[1.25rem] items-center justify-between gap-2 ${hideLabel ? 'sr-only' : ''}`}>
      <label htmlFor={htmlFor} className="text-xs font-semibold text-slate-700 dark:text-slate-300">
        {label}{required && <span className="text-red-600" aria-hidden="true"> *</span>}
      </label>
      {extra}
    </div>
    {children}
    {hint && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    {error}
  </div>
);
