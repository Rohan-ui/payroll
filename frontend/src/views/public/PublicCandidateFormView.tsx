import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Briefcase, Check, CheckCircle2, FileText, GraduationCap, HeartPulse, Lock, MapPin, MessageSquare, Plus, Trash2, Upload, User, Users } from 'lucide-react';
import { SearchSelect } from '../../components/ui/SearchSelect';
import type { FormAddress, FormEducation, FormExperience, FormReference } from '../../api/onboarding.api';
import {
  FormLinkError,
  publicCandidateFormApi,
  type CandidateFormSubmission,
  type FormDocument,
  type PublicCandidateForm,
} from '../../api/public-candidate-form.api';
import { COUNTRY_CODES } from '../../lib/countryCodes';

const field = 'w-full min-h-[2.75rem] rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 shadow-sm transition-colors hover:border-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-500/30 aria-[invalid=true]:border-red-500 aria-[invalid=true]:bg-red-50/40';
const label = 'mb-1.5 block text-sm font-medium text-slate-700';
const COUNTRIES = [...new Map(COUNTRY_CODES.map((c) => [c.iso, c.name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
const MAX_EDUCATION = 10;
const MAX_EXPERIENCE = 15;
const MAX_REFERENCES = 5;

const emptyAddress = (): FormAddress => ({ addressLine1: '', addressLine2: '', city: '', stateRegion: '', postalCode: '', countryCode: 'IN' });
const emptyEducation = (): FormEducation => ({ qualification: '', institution: '', university: '', passingYear: null, score: '' });
const emptyExperience = (): FormExperience => ({ companyName: '', designation: '', startDate: '', endDate: '', isCurrent: false, lastSalary: '', responsibilities: '' });
const emptyReference = (): FormReference => ({ name: '', relationship: '', companyName: '', phone: '', email: '' });

/** Optional text is sent only when filled in. */
const opt = (value: string | null | undefined) => (value && value.trim() ? value.trim() : undefined);
const cleanAddress = (a: FormAddress): FormAddress => ({
  addressLine1: a.addressLine1.trim(), addressLine2: opt(a.addressLine2), city: a.city.trim(), stateRegion: opt(a.stateRegion), postalCode: opt(a.postalCode), countryCode: a.countryCode,
});

/**
 * The candidate's information form, opened from their emailed link without
 * signing in. It is filled in from any earlier answers, checked here for
 * clear messages, checked again by the server, and submitted once.
 */
export const PublicCandidateFormView: React.FC<{ token: string }> = ({ token }) => {
  const ids = useId();
  const [form, setForm] = useState<PublicCandidateForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inFlight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [showErrors, setShowErrors] = useState(false);

  const [personal, setPersonal] = useState({ fullName: '', dateOfBirth: '', genderCode: '', phone: '', alternatePhone: '' });
  const [current, setCurrent] = useState<FormAddress>(emptyAddress);
  const [hasPermanent, setHasPermanent] = useState(false);
  const [permanent, setPermanent] = useState<FormAddress>(emptyAddress);
  const [education, setEducation] = useState<FormEducation[]>([emptyEducation()]);
  const [experience, setExperience] = useState<FormExperience[]>([]);
  const [work, setWork] = useState({ totalExperienceYears: '', expectedSalary: '', noticePeriodDays: '', lastWorkingDate: '', skills: '' });
  const [emergency, setEmergency] = useState({ name: '', relationship: '', phone: '' });
  const [references, setReferences] = useState<FormReference[]>([]);
  const [additional, setAdditional] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    // The link carries the token: keep it out of requests to other sites.
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.appendChild(meta);
    document.title = 'Your details';
    publicCandidateFormApi.get(token)
      .then((loaded) => {
        setForm(loaded);
        const d = loaded.details;
        setPersonal({ fullName: d.fullName, dateOfBirth: d.dateOfBirth ?? '', genderCode: d.genderCode ?? '', phone: d.phone ?? '', alternatePhone: d.alternatePhone ?? '' });
        if (d.currentAddress) setCurrent({ ...emptyAddress(), ...d.currentAddress });
        if (d.permanentAddress) { setHasPermanent(true); setPermanent({ ...emptyAddress(), ...d.permanentAddress }); }
        if (d.education.length) setEducation(d.education);
        setExperience(d.experience);
        setWork({
          totalExperienceYears: d.totalExperienceYears ?? '', expectedSalary: d.expectedSalary ?? '',
          noticePeriodDays: d.noticePeriodDays?.toString() ?? '', lastWorkingDate: d.lastWorkingDate ?? '', skills: d.skills ?? '',
        });
        setEmergency({ name: d.emergencyContactName ?? '', relationship: d.emergencyContactRelationship ?? '', phone: d.emergencyContactPhone ?? '' });
        setReferences(d.references);
        setAdditional(d.additionalInformation ?? '');
      })
      .catch((e: Error) => setError(e.message));
    return () => meta.remove();
  }, [token]);

  /** The first problem, in the order the form reads, so the candidate can fix it. */
  const problem = (): string | null => {
    if (personal.fullName.trim().length < 2) return 'Enter your full name.';
    if (!personal.dateOfBirth) return 'Enter your date of birth.';
    if (!personal.phone.trim()) return 'Enter your mobile number.';
    if (!current.addressLine1.trim() || !current.city.trim()) return 'Enter your current address and city.';
    if (hasPermanent && (!permanent.addressLine1.trim() || !permanent.city.trim())) return 'Enter your permanent address and city, or untick the separate permanent address.';
    if (education.some((e) => !e.qualification.trim() || !e.institution.trim())) return 'Each education entry needs a qualification and an institution.';
    if (experience.some((x) => !x.companyName.trim() || !x.designation.trim())) return 'Each job needs a company and a designation.';
    if (experience.some((x) => !x.isCurrent && x.startDate && x.endDate && x.endDate < x.startDate)) return 'A job’s end date is before its start date.';
    if (!emergency.name.trim() || !emergency.phone.trim()) return 'Enter an emergency contact’s name and phone number.';
    if (references.some((r) => !r.name.trim() || (!r.phone?.trim() && !r.email?.trim()))) return 'Each reference needs a name and a phone number or email.';
    if (!confirmed) return 'Confirm that your details are correct.';
    return null;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (inFlight.current) return;
    const found = problem();
    if (found) {
      setShowErrors(true);
      setSubmitError(found);
      // After the highlight renders, take the candidate to the first field to fix.
      window.setTimeout(() => {
        const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        first?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        first?.focus({ preventScroll: true });
      }, 0);
      return;
    }
    inFlight.current = true;
    setIsSubmitting(true);
    setSubmitError(null);
    const body: CandidateFormSubmission = {
      fullName: personal.fullName.trim(),
      dateOfBirth: personal.dateOfBirth,
      genderCode: opt(personal.genderCode),
      phone: personal.phone.trim(),
      alternatePhone: opt(personal.alternatePhone),
      currentAddress: cleanAddress(current),
      permanentAddress: hasPermanent ? cleanAddress(permanent) : undefined,
      education: education.map((e) => ({ qualification: e.qualification.trim(), institution: e.institution.trim(), university: opt(e.university), passingYear: e.passingYear || undefined, score: opt(e.score) })),
      experience: experience.map((x) => ({
        companyName: x.companyName.trim(), designation: x.designation.trim(), startDate: opt(x.startDate), endDate: x.isCurrent ? undefined : opt(x.endDate),
        isCurrent: Boolean(x.isCurrent), lastSalary: opt(x.lastSalary), responsibilities: opt(x.responsibilities),
      })),
      totalExperienceYears: opt(work.totalExperienceYears),
      expectedSalary: opt(work.expectedSalary),
      noticePeriodDays: work.noticePeriodDays ? Number(work.noticePeriodDays) : undefined,
      lastWorkingDate: opt(work.lastWorkingDate),
      skills: opt(work.skills),
      emergencyContactName: emergency.name.trim(),
      emergencyContactRelationship: opt(emergency.relationship),
      emergencyContactPhone: emergency.phone.trim(),
      references: references.map((r) => ({ name: r.name.trim(), relationship: opt(r.relationship), companyName: opt(r.companyName), phone: opt(r.phone), email: opt(r.email) })),
      additionalInformation: opt(additional),
      confirmed: true,
    };
    try {
      await publicCandidateFormApi.submit(token, body);
      setSubmitted(true);
      window.scrollTo({ top: 0 });
    } catch (e) {
      if (e instanceof FormLinkError && e.isClosed) setError(e.message);
      else setSubmitError(e instanceof Error ? e.message : 'That did not work. Try again.');
    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  };

  const update = <T,>(list: T[], set: (next: T[]) => void, index: number, change: Partial<T>) => set(list.map((item, i) => (i === index ? { ...item, ...change } : item)));
  /** Required and still empty, once the candidate has tried to submit. */
  const missing = (value: string | null | undefined) => showErrors && !value?.trim();

  if (error) {
    return (
      <Shell>
        <StateCard tone="error" icon={<AlertTriangle className="h-6 w-6" aria-hidden="true" />} title="This form can't be opened">
          <p role="alert">{error}</p>
          <p className="mt-2">If you think this is a mistake, reply to the email you received and ask for a new link.</p>
        </StateCard>
      </Shell>
    );
  }
  if (!form) {
    return (
      <Shell>
        <div aria-busy="true" className="space-y-4">
          <span className="sr-only" role="status">Loading your form</span>
          {[40, 64, 48].map((h) => <div key={h} className="animate-pulse rounded-2xl bg-slate-200/70 motion-reduce:animate-none" style={{ height: `${h * 4}px` }} />)}
        </div>
      </Shell>
    );
  }
  if (submitted) {
    return (
      <Shell company={form.companyName}>
        <StateCard tone="ok" icon={<CheckCircle2 className="h-6 w-6" aria-hidden="true" />} title="Thank you, your details have been sent">
          <p role="status">{form.companyName} will review them and contact you about the next steps. You can close this page.</p>
        </StateCard>
      </Shell>
    );
  }

  const expires = new Date(form.linkExpiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  const done = {
    personal: Boolean(personal.fullName.trim() && personal.dateOfBirth && personal.phone.trim() && current.addressLine1.trim() && current.city.trim()),
    education: education.every((e) => e.qualification.trim() && e.institution.trim()),
    work: experience.every((x) => x.companyName.trim() && x.designation.trim()),
    emergency: Boolean(emergency.name.trim() && emergency.phone.trim()),
    references: references.every((r) => r.name.trim() && (r.phone?.trim() || r.email?.trim())),
    documents: (form.documents ?? []).every((d) => !d.isRequired || d.state !== 'MISSING'),
  };
  const sections = [
    { id: 'personal', title: 'Personal information', done: done.personal },
    { id: 'education', title: 'Education', done: done.education },
    { id: 'work', title: 'Work experience', done: done.work },
    { id: 'emergency', title: 'Emergency contact', done: done.emergency },
    { id: 'references', title: 'References', done: done.references },
    ...(form.documents?.length ? [{ id: 'documents', title: 'Documents', done: done.documents }] : []),
    { id: 'other', title: 'Anything else', done: true },
  ];
  const sectionNo = (id: string) => sections.findIndex((x) => x.id === id) + 1;
  const completed = sections.filter((x) => x.done).length;

  return (
    <Shell company={form.companyName}>
      <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-teal-700">Candidate information</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Your details for the {form.position} role</h1>
        <p className="mt-2 text-sm text-slate-600">
          It takes about 10 minutes. Fields marked <span className="text-red-600">*</span> are required. You can submit this form once, until <strong className="font-semibold text-slate-800">{expires}</strong>.
        </p>
        {form.message && (
          <p role="note" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <strong>From {form.companyName}:</strong> {form.message}
          </p>
        )}
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label="Form sections" className="hidden lg:block">
          <div className="sticky top-6 space-y-3">
            <div>
              <p className="text-xs font-semibold text-slate-500">{completed} of {sections.length} sections complete</p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
                <div className="h-full rounded-full bg-teal-600 transition-all motion-reduce:transition-none" style={{ width: `${(completed / sections.length) * 100}%` }} />
              </div>
            </div>
            <ol className="space-y-0.5">
              {sections.map((x, i) => (
                <li key={x.id}>
                  <a href={`#${ids}-${x.id}`} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm text-slate-600 hover:bg-white hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                    <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${x.done ? 'bg-teal-600 text-white' : 'border border-slate-300 text-slate-500'}`}>
                      {x.done ? <Check className="h-3 w-3" aria-hidden="true" /> : i + 1}
                    </span>
                    {x.title}
                    {x.done && <span className="sr-only">(complete)</span>}
                  </a>
                </li>
              ))}
            </ol>
          </div>
        </nav>

        <form onSubmit={submit} noValidate className="min-w-0 space-y-5" ref={formRef}>
          <Section id={`${ids}-personal`} no={sectionNo('personal')} icon={<User className="h-4 w-4" aria-hidden="true" />} title="Personal information">
            <Grid>
              <Input label="Full name" required invalid={missing(personal.fullName)} value={personal.fullName} onChange={(v) => setPersonal({ ...personal, fullName: v })} autoComplete="name" />
              <Input label="Date of birth" required invalid={missing(personal.dateOfBirth)} type="date" value={personal.dateOfBirth} onChange={(v) => setPersonal({ ...personal, dateOfBirth: v })} autoComplete="bday" max={new Date().toISOString().slice(0, 10)} />
              <Choice label="Gender" value={personal.genderCode} onChange={(v) => setPersonal({ ...personal, genderCode: v })}
                options={[['', 'Prefer not to say'], ['MALE', 'Male'], ['FEMALE', 'Female'], ['OTHER', 'Other']]} />
              <ReadOnly label="Email" value={form.details.email} hint="To change it, reply to the email you received." />
              <Input label="Mobile number" required invalid={missing(personal.phone)} type="tel" value={personal.phone} onChange={(v) => setPersonal({ ...personal, phone: v })} autoComplete="tel" placeholder="+91 98765 43210" />
              <Input label="Alternate number" type="tel" value={personal.alternatePhone} onChange={(v) => setPersonal({ ...personal, alternatePhone: v })} />
            </Grid>
            <AddressFields legend="Current address" required showErrors={showErrors} address={current} onChange={setCurrent} />
            <Toggle checked={hasPermanent} onChange={setHasPermanent}>My permanent address is different</Toggle>
            {hasPermanent && <AddressFields legend="Permanent address" required showErrors={showErrors} address={permanent} onChange={setPermanent} />}
          </Section>

          <Section id={`${ids}-education`} no={sectionNo('education')} icon={<GraduationCap className="h-4 w-4" aria-hidden="true" />} title="Education" description="Start with your highest qualification.">
            {education.map((e, i) => (
              <Entry key={i} title={`Qualification ${i + 1}`} onRemove={education.length > 1 ? () => setEducation(education.filter((_, j) => j !== i)) : undefined}>
                <Input label="Qualification" required invalid={missing(e.qualification)} value={e.qualification} onChange={(v) => update(education, setEducation, i, { qualification: v })} placeholder="e.g. B.Com" />
                <Input label="Institution" required invalid={missing(e.institution)} value={e.institution} onChange={(v) => update(education, setEducation, i, { institution: v })} placeholder="College or school" />
                <Input label="University" value={e.university ?? ''} onChange={(v) => update(education, setEducation, i, { university: v })} />
                <div className="grid grid-cols-2 gap-4">
                  <Input label="Passing year" inputMode="numeric" value={e.passingYear?.toString() ?? ''} onChange={(v) => { const digits = v.replace(/\D/g, '').slice(0, 4); update(education, setEducation, i, { passingYear: digits ? Number(digits) : null }); }} placeholder="2018" />
                  <Input label="Percentage or CGPA" value={e.score ?? ''} onChange={(v) => update(education, setEducation, i, { score: v })} placeholder="72% or 8.1" />
                </div>
              </Entry>
            ))}
            {education.length < MAX_EDUCATION && <AddButton onClick={() => setEducation([...education, emptyEducation()])}>Add qualification</AddButton>}
          </Section>

          <Section id={`${ids}-work`} no={sectionNo('work')} icon={<Briefcase className="h-4 w-4" aria-hidden="true" />} title="Work experience" description="Leave the job list empty if this is your first job.">
            <Grid>
              <Input label="Total experience" suffix="years" inputMode="decimal" value={work.totalExperienceYears} onChange={(v) => setWork({ ...work, totalExperienceYears: v })} placeholder="4.5" />
              <Input label="Expected salary" prefix="₹" suffix="per year" inputMode="decimal" value={work.expectedSalary} onChange={(v) => setWork({ ...work, expectedSalary: v })} placeholder="1200000" />
              <Input label="Notice period" suffix="days" inputMode="numeric" value={work.noticePeriodDays} onChange={(v) => setWork({ ...work, noticePeriodDays: v.replace(/\D/g, '') })} placeholder="30" />
              <Input label="Last working date, if known" type="date" value={work.lastWorkingDate} onChange={(v) => setWork({ ...work, lastWorkingDate: v })} />
            </Grid>
            <Textarea label="Relevant skills" value={work.skills} onChange={(v) => setWork({ ...work, skills: v })} placeholder="e.g. Tally, GST filing, Excel" />
            {experience.map((x, i) => (
              <Entry key={i} title={`Job ${i + 1}`} onRemove={() => setExperience(experience.filter((_, j) => j !== i))}>
                <Input label="Company" required invalid={missing(x.companyName)} value={x.companyName} onChange={(v) => update(experience, setExperience, i, { companyName: v })} />
                <Input label="Designation" required invalid={missing(x.designation)} value={x.designation} onChange={(v) => update(experience, setExperience, i, { designation: v })} />
                <Input label="From" type="date" value={x.startDate ?? ''} onChange={(v) => update(experience, setExperience, i, { startDate: v })} />
                {x.isCurrent
                  ? <ReadOnly label="To" value="Present" />
                  : <Input label="To" type="date" value={x.endDate ?? ''} onChange={(v) => update(experience, setExperience, i, { endDate: v })} />}
                <Input label="Last salary" prefix="₹" suffix="per year" inputMode="decimal" value={x.lastSalary ?? ''} onChange={(v) => update(experience, setExperience, i, { lastSalary: v })} />
                <div className="flex items-end pb-2.5">
                  <Toggle checked={Boolean(x.isCurrent)} onChange={(checked) => update(experience, setExperience, i, { isCurrent: checked })}>I work here now</Toggle>
                </div>
              </Entry>
            ))}
            {experience.length < MAX_EXPERIENCE && <AddButton onClick={() => setExperience([...experience, emptyExperience()])}>Add job</AddButton>}
          </Section>

          <Section id={`${ids}-emergency`} no={sectionNo('emergency')} icon={<HeartPulse className="h-4 w-4" aria-hidden="true" />} title="Emergency contact" description="Someone we can call if something happens to you at work.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Input label="Name" required invalid={missing(emergency.name)} value={emergency.name} onChange={(v) => setEmergency({ ...emergency, name: v })} />
              <Input label="Relationship" value={emergency.relationship} onChange={(v) => setEmergency({ ...emergency, relationship: v })} placeholder="e.g. Spouse" />
              <Input label="Phone" required invalid={missing(emergency.phone)} type="tel" value={emergency.phone} onChange={(v) => setEmergency({ ...emergency, phone: v })} />
            </div>
          </Section>

          <Section id={`${ids}-references`} no={sectionNo('references')} icon={<Users className="h-4 w-4" aria-hidden="true" />} title="References" description="Optional, unless the company asked for them. Each needs a phone number or an email.">
            {references.length === 0 && <p className="text-sm text-slate-500">No references added.</p>}
            {references.map((r, i) => (
              <Entry key={i} title={`Reference ${i + 1}`} onRemove={() => setReferences(references.filter((_, j) => j !== i))}>
                <Input label="Name" required invalid={missing(r.name)} value={r.name} onChange={(v) => update(references, setReferences, i, { name: v })} />
                <Input label="How you know them" value={r.relationship ?? ''} onChange={(v) => update(references, setReferences, i, { relationship: v })} placeholder="e.g. Former manager" />
                <Input label="Company" value={r.companyName ?? ''} onChange={(v) => update(references, setReferences, i, { companyName: v })} />
                <Input label="Phone" type="tel" invalid={showErrors && !r.phone?.trim() && !r.email?.trim()} value={r.phone ?? ''} onChange={(v) => update(references, setReferences, i, { phone: v })} />
                <Input label="Email" type="email" invalid={showErrors && !r.phone?.trim() && !r.email?.trim()} value={r.email ?? ''} onChange={(v) => update(references, setReferences, i, { email: v })} />
              </Entry>
            ))}
            {references.length < MAX_REFERENCES && <AddButton onClick={() => setReferences([...references, emptyReference()])}>Add reference</AddButton>}
          </Section>

          {form.documents?.length > 0 && (
            <Section id={`${ids}-documents`} no={sectionNo('documents')} icon={<FileText className="h-4 w-4" aria-hidden="true" />} title="Documents" description="PDF, JPG or PNG, up to 10 MB each. Each upload is saved straight away.">
              <ul className="space-y-2">
                {form.documents.map((d) => (
                  <DocumentRow key={d.id} token={token} document={d} onUploaded={(documents) => setForm({ ...form, documents })} />
                ))}
              </ul>
            </Section>
          )}

          <Section id={`${ids}-other`} no={sectionNo('other')} icon={<MessageSquare className="h-4 w-4" aria-hidden="true" />} title="Anything else">
            <Textarea label="Other information you'd like to share" value={additional} onChange={setAdditional} />
          </Section>

          <div className="sticky bottom-0 z-10 -mx-4 border-t border-slate-200 bg-white/95 px-4 py-4 shadow-[0_-4px_12px_rgba(15,23,42,0.06)] backdrop-blur sm:mx-0 sm:rounded-2xl sm:border">
            {submitError && <p id={`${ids}-error`} role="alert" className="mb-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{submitError}</p>}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <label className={`flex items-start gap-2.5 text-sm ${showErrors && !confirmed ? 'text-red-800' : 'text-slate-700'}`}>
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-teal-600" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} aria-invalid={showErrors && !confirmed} />
                I confirm that the details I've given are correct and complete.
              </label>
              <button type="submit" disabled={isSubmitting} aria-describedby={submitError ? `${ids}-error` : undefined}
                className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-teal-700 px-6 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 disabled:opacity-60">
                {isSubmitting ? 'Sending…' : 'Submit my details'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </Shell>
  );
};

const Shell: React.FC<{ company?: string; children: React.ReactNode }> = ({ company, children }) => (
  <div className="min-h-screen bg-slate-50 text-slate-900">
    <div className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
        <span className="flex min-w-0 items-center gap-2.5">
          {company && <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-700 text-sm font-bold text-white" aria-hidden="true">{company.trim().charAt(0).toUpperCase()}</span>}
          <span className="truncate text-sm font-semibold">{company ?? 'Candidate form'}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-slate-500"><Lock className="h-3.5 w-3.5" aria-hidden="true" /> Private link</span>
      </div>
    </div>
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:py-8">{children}</main>
  </div>
);

const StateCard: React.FC<{ tone: 'ok' | 'error'; icon: React.ReactNode; title: string; children: React.ReactNode }> = ({ tone, icon, title, children }) => (
  <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
    <span className={`mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full ${tone === 'ok' ? 'bg-teal-50 text-teal-700' : 'bg-red-50 text-red-700'}`}>{icon}</span>
    <h1 className="mt-4 text-lg font-bold">{title}</h1>
    <div className="mt-2 text-sm text-slate-600">{children}</div>
  </div>
);

const Section: React.FC<{ id: string; no: number; icon: React.ReactNode; title: string; description?: string; children: React.ReactNode }> = ({ id, no, icon, title, description, children }) => (
  <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 rounded-2xl border border-slate-200 bg-white shadow-sm">
    <div className="flex items-start gap-3 border-b border-slate-100 px-5 py-4">
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">{icon}</span>
      <div className="min-w-0">
        <h2 id={`${id}-title`} className="text-base font-semibold text-slate-900"><span className="text-slate-400">{no}.</span> {title}</h2>
        {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
      </div>
    </div>
    <div className="space-y-4 p-5">{children}</div>
  </section>
);

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>;

const Entry: React.FC<{ title: string; onRemove?: () => void; children: React.ReactNode }> = ({ title, onRemove, children }) => (
  <fieldset className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
    <legend className="sr-only">{title}</legend>
    <div className="mb-3 flex items-center justify-between gap-2">
      <p className="text-sm font-semibold text-slate-800" aria-hidden="true">{title}</p>
      {onRemove && (
        <button type="button" onClick={onRemove} className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500">
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Remove<span className="sr-only"> {title.toLowerCase()}</span>
        </button>
      )}
    </div>
    <Grid>{children}</Grid>
  </fieldset>
);

const AddButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button type="button" onClick={onClick} className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 text-sm font-semibold text-teal-800 hover:border-teal-400 hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
    <Plus className="h-4 w-4" aria-hidden="true" /> {children}
  </button>
);

const Toggle: React.FC<{ checked: boolean; onChange: (checked: boolean) => void; children: React.ReactNode }> = ({ checked, onChange, children }) => (
  <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
    <input type="checkbox" className="h-4 w-4 accent-teal-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    {children}
  </label>
);

const Label: React.FC<{ htmlFor: string; text: string; required?: boolean }> = ({ htmlFor, text, required }) => (
  <label htmlFor={htmlFor} className={label}>{text}{required && <span aria-hidden="true" className="text-red-600"> *</span>}</label>
);

const Input: React.FC<{
  label: string; value: string; onChange: (value: string) => void; required?: boolean; invalid?: boolean; type?: string; placeholder?: string;
  autoComplete?: string; inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']; prefix?: string; suffix?: string; max?: string;
}> = ({ label: text, value, onChange, required, invalid, type = 'text', placeholder, autoComplete, inputMode, prefix, suffix, max }) => {
  const id = useId();
  return (
    <div className="min-w-0">
      <Label htmlFor={id} text={text} required={required} />
      <div className="relative">
        {prefix && <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-500" aria-hidden="true">{prefix}</span>}
        <input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} required={required} placeholder={placeholder} max={max}
          autoComplete={autoComplete} inputMode={inputMode} aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-error` : undefined}
          className={`${field} ${prefix ? 'pl-7' : ''} ${suffix ? 'pr-20' : ''}`} maxLength={type === 'text' ? 200 : undefined} />
        {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-slate-500" aria-hidden="true">{suffix}</span>}
      </div>
      {invalid && <p id={`${id}-error`} className="mt-1 text-xs text-red-700">{required ? 'Required' : 'Add a phone number or an email'}</p>}
    </div>
  );
};

const ReadOnly: React.FC<{ label: string; value: string; hint?: string }> = ({ label: text, value, hint }) => {
  const id = useId();
  return (
    <div className="min-w-0">
      <Label htmlFor={id} text={text} />
      <input id={id} value={value} readOnly className={`${field} cursor-default border-slate-200 bg-slate-50 text-slate-600 focus:ring-0`} />
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
};

const Textarea: React.FC<{ label: string; value: string; onChange: (value: string) => void; placeholder?: string }> = ({ label: text, value, onChange, placeholder }) => {
  const id = useId();
  return (
    <div>
      <Label htmlFor={id} text={text} />
      <textarea id={id} rows={3} maxLength={2000} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={`${field} resize-y`} />
      <p className="mt-1 text-right text-[11px] text-slate-400" aria-hidden="true">{value.length}/2000</p>
    </div>
  );
};

/** A dropdown with search for long lists (country), plain for short ones. */
const Choice: React.FC<{ label: string; value: string; onChange: (value: string) => void; options: [string, string][]; required?: boolean; invalid?: boolean }> = ({ label: text, value, onChange, options, required, invalid }) => {
  const id = useId();
  const empty = options.find(([v]) => v === '');
  return (
    <div className="min-w-0">
      <Label htmlFor={id} text={text} required={required} />
      <SearchSelect
        id={id}
        value={value}
        onChange={onChange}
        clearable={Boolean(empty)}
        placeholder={empty?.[1] ?? 'Select…'}
        searchPlaceholder={`Search ${text.toLowerCase()}`}
        options={options.filter(([v]) => v !== '').map(([v, name]) => ({ value: v, label: name }))}
        invalid={invalid}
        className={field}
      />
    </div>
  );
};

const AddressFields: React.FC<{ legend: string; required?: boolean; showErrors: boolean; address: FormAddress; onChange: (a: FormAddress) => void }> = ({ legend, required, showErrors, address, onChange }) => (
  <fieldset className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
    <legend className="sr-only">{legend}</legend>
    <p className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-slate-800" aria-hidden="true"><MapPin className="h-4 w-4 text-slate-400" />{legend}</p>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Input label="Address line 1" required={required} invalid={required && showErrors && !address.addressLine1.trim()} value={address.addressLine1} onChange={(v) => onChange({ ...address, addressLine1: v })} autoComplete="address-line1" placeholder="House, street" />
      <Input label="Address line 2" value={address.addressLine2 ?? ''} onChange={(v) => onChange({ ...address, addressLine2: v })} autoComplete="address-line2" placeholder="Area, landmark" />
      <Input label="City" required={required} invalid={required && showErrors && !address.city.trim()} value={address.city} onChange={(v) => onChange({ ...address, city: v })} autoComplete="address-level2" />
      <Input label="State" value={address.stateRegion ?? ''} onChange={(v) => onChange({ ...address, stateRegion: v })} autoComplete="address-level1" />
      <Input label="PIN / postal code" value={address.postalCode ?? ''} onChange={(v) => onChange({ ...address, postalCode: v })} autoComplete="postal-code" inputMode="numeric" />
      <Choice label="Country" value={address.countryCode} onChange={(v) => onChange({ ...address, countryCode: v })} options={COUNTRIES} />
    </div>
  </fieldset>
);

const DOCUMENT_STATE: Record<FormDocument['state'], string> = {
  MISSING: 'Not uploaded',
  INCOMPLETE: 'More files needed',
  PENDING_REVIEW: 'Uploaded',
  PARTIALLY_VERIFIED: 'Uploaded',
  VERIFIED: 'Accepted',
  REJECTED: 'Please upload again',
};
const DOCUMENT_TONE: Record<FormDocument['state'], string> = {
  MISSING: 'bg-slate-100 text-slate-700',
  INCOMPLETE: 'bg-amber-100 text-amber-900',
  PENDING_REVIEW: 'bg-sky-100 text-sky-900',
  PARTIALLY_VERIFIED: 'bg-sky-100 text-sky-900',
  VERIFIED: 'bg-emerald-100 text-emerald-900',
  REJECTED: 'bg-red-100 text-red-800',
};

/** One requested document: its state, the files already sent, and an upload button. */
const DocumentRow: React.FC<{ token: string; document: FormDocument; onUploaded: (documents: FormDocument[]) => void }> = ({ token, document: d, onUploaded }) => {
  const id = useId();
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const rejected = d.files.find((f) => f.reviewStatus === 'REJECTED' && f.rejectionReason);
  const canUpload = d.state !== 'VERIFIED' && d.state !== 'PARTIALLY_VERIFIED';

  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsUploading(true);
    setUploadError(null);
    try {
      onUploaded(await publicCandidateFormApi.upload(token, d.id, [...files]));
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : 'The file could not be uploaded. Try again.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500"><FileText className="h-4 w-4" aria-hidden="true" /></span>
        <div className="min-w-0">
          <p className="text-sm font-semibold">{d.label}{d.isRequired ? <span className="text-red-600" aria-hidden="true"> *</span> : <span className="font-normal text-slate-500"> (optional)</span>}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-600">
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${DOCUMENT_TONE[d.state]}`}>{DOCUMENT_STATE[d.state]}</span>
            <span className="break-all">
              {d.files.length > 0 && ` · ${d.files.map((f) => f.filename).join(', ')}`}
              {d.slots?.length ? ` · needs: ${d.slots.join(', ')}` : d.maxFiles > 1 ? ` · up to ${d.maxFiles} files` : ''}
            </span>
          </p>
          {rejected && <p className="mt-1 text-xs text-red-700">Reason: {rejected.rejectionReason}</p>}
          {uploadError && <p role="alert" className="mt-1 text-xs text-red-700">{uploadError}</p>}
        </div>
      </div>
      {canUpload && (
        <label htmlFor={id} className={`inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold hover:bg-slate-50 focus-within:ring-2 focus-within:ring-teal-500 ${isUploading ? 'pointer-events-none opacity-50' : ''}`}>
          <Upload className="h-4 w-4" aria-hidden="true" />
          {isUploading ? 'Uploading…' : d.files.length ? 'Upload again' : 'Upload'}
          <span className="sr-only"> {d.label}</span>
          <input id={id} type="file" className="sr-only" accept="application/pdf,image/jpeg,image/png" multiple={d.maxFiles > 1} disabled={isUploading}
            onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
        </label>
      )}
    </li>
  );
};
