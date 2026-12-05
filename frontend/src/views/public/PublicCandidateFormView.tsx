import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Briefcase, Check, CheckCircle2, FileText, GraduationCap, HeartPulse, Languages, Lock, MapPin, MessageSquare, Plus, ShieldCheck, Trash2, Upload, User, Users } from 'lucide-react';
import { SearchSelect } from '../../components/ui/SearchSelect';
import type { EducationLevel, FormAddress, FormLanguage, FormReference } from '../../api/onboarding.api';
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
const MAX_EXPERIENCE = 15;
const MAX_REFERENCES = 5;
const MAX_LANGUAGES = 10;
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
/** As the server checks it: digits, spaces, brackets or hyphens, with at least 7 digits. */
const isPhone = (value: string) => /^\+?[0-9 ()-]{6,24}$/.test(value.trim()) && value.replace(/\D/g, '').length >= 7;
const isIndianPin = (a: FormAddress) => a.countryCode !== 'IN' || /^\d{6}$/.test((a.postalCode ?? '').trim());
type ExperienceLevel = '' | 'FRESHER' | 'EXPERIENCED';

/** The rows of the walk-in form's education table, in its order. */
const EDUCATION_ROWS: { level: EducationLevel; label: string }[] = [
  { level: 'TENTH', label: '10th' },
  { level: 'TWELFTH', label: '12th' },
  { level: 'GRADUATION', label: 'Graduation' },
  { level: 'POST_GRADUATION', label: 'Post graduation' },
  { level: 'OTHER', label: 'Any other' },
];
const levelLabel = (level: EducationLevel) => EDUCATION_ROWS.find((r) => r.level === level)?.label ?? 'Diploma';

interface EducationRow { level: EducationLevel; qualification: string; institution: string; university: string; studyMode: '' | 'REGULAR' | 'PART_TIME'; passed: string; attempts: string; score: string }
interface JobRow { from: string; to: string; isCurrent: boolean; companyName: string; designation: string; leavingReason: string }
type YesNo = boolean | null;

const emptyAddress = (): FormAddress => ({ addressLine1: '', addressLine2: '', city: '', stateRegion: '', postalCode: '', countryCode: 'IN' });
const emptyEducationRow = (level: EducationLevel): EducationRow => ({ level, qualification: '', institution: '', university: '', studyMode: '', passed: '', attempts: '', score: '' });
const emptyJob = (isCurrent = false): JobRow => ({ from: '', to: '', isCurrent, companyName: '', designation: '', leavingReason: '' });
const emptyReference = (): FormReference => ({ name: '', relationship: '', companyName: '', phone: '', email: '' });
const isFilledEducation = (r: EducationRow) => Boolean(r.qualification.trim() || r.institution.trim() || r.university.trim() || r.passed || r.attempts || r.score.trim());
const isFilledJob = (j: JobRow) => Boolean(j.companyName.trim() || j.designation.trim() || j.from || j.to || j.leavingReason.trim());

/** Optional text is sent only when filled in. */
const opt = (value: string | null | undefined) => (value && value.trim() ? value.trim() : undefined);
const cleanAddress = (a: FormAddress): FormAddress => ({
  addressLine1: a.addressLine1.trim(), addressLine2: opt(a.addressLine2), city: a.city.trim(), stateRegion: (a.stateRegion ?? '').trim(), postalCode: (a.postalCode ?? '').trim(), countryCode: a.countryCode,
});
/** "2019-07" from a stored "2019-07-01". */
const month = (date: string | null | undefined) => (date ? date.slice(0, 7) : '');
const formDate = () => new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * The candidate's information form, laid out as the walk-in interview
 * application form, opened from their emailed link without signing in. It is
 * filled in from any earlier answers, checked here for clear messages, checked
 * again by the server, and submitted once.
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

  const [personal, setPersonal] = useState({
    fullName: '', dateOfBirth: '', genderCode: '', maritalStatus: '', nativePlace: '', currentLocation: '', phone: '', whatsappPhone: '', alternatePhone: '',
  });
  const [whatsappSame, setWhatsappSame] = useState(false);
  const [current, setCurrent] = useState<FormAddress>(emptyAddress);
  const [hasPermanent, setHasPermanent] = useState(false);
  const [permanent, setPermanent] = useState<FormAddress>(emptyAddress);
  const [declarations, setDeclarations] = useState<Record<'hasMajorIllness' | 'isSmoker' | 'isAlcoholConsumer' | 'isDifferentlyAbled' | 'hasPoliceRecord', YesNo>>({
    hasMajorIllness: null, isSmoker: null, isAlcoholConsumer: null, isDifferentlyAbled: null, hasPoliceRecord: null,
  });
  const [languages, setLanguages] = useState<FormLanguage[]>([{ name: 'English' }, { name: 'Hindi' }]);
  const [education, setEducation] = useState<EducationRow[]>(EDUCATION_ROWS.map((r) => emptyEducationRow(r.level)));
  const [academic, setAcademic] = useState<{ hasGap: YesNo; backlogs: string }>({ hasGap: null, backlogs: '' });
  const [jobs, setJobs] = useState<JobRow[]>([emptyJob(true)]);
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>('');
  const [work, setWork] = useState({
    reportsToDesignation: '', reportsToName: '', directReportsCount: '', totalExperienceYears: '', currentFixedSalary: '', currentVariablePay: '',
    currentTotalSalary: '', expectedSalary: '', noticePeriodDays: '', lastWorkingDate: '', skills: '', careerGapDetails: '',
  });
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
        setPersonal({
          fullName: d.fullName, dateOfBirth: d.dateOfBirth ?? '', genderCode: d.genderCode ?? '', maritalStatus: d.maritalStatus ?? '', nativePlace: d.nativePlace ?? '',
          currentLocation: d.currentLocation ?? '', phone: d.phone ?? '', whatsappPhone: d.whatsappPhone ?? '', alternatePhone: d.alternatePhone ?? '',
        });
        setWhatsappSame(Boolean(d.whatsappPhone && d.phone && d.whatsappPhone === d.phone));
        if (d.currentAddress) setCurrent({ ...emptyAddress(), ...d.currentAddress });
        if (d.permanentAddress) { setHasPermanent(true); setPermanent({ ...emptyAddress(), ...d.permanentAddress }); }
        setDeclarations({
          hasMajorIllness: d.hasMajorIllness ?? null, isSmoker: d.isSmoker ?? null, isAlcoholConsumer: d.isAlcoholConsumer ?? null,
          isDifferentlyAbled: d.isDifferentlyAbled ?? null, hasPoliceRecord: d.hasPoliceRecord ?? null,
        });
        if (d.languages?.length) setLanguages(d.languages);
        // Earlier answers go to their own row; ones without a level (older forms) fill "Any other" rows.
        if (d.education.length) {
          const rows = EDUCATION_ROWS.map((r) => emptyEducationRow(r.level));
          for (const e of d.education) {
            const row: EducationRow = {
              level: e.level ?? 'OTHER', qualification: e.qualification, institution: e.institution, university: e.university ?? '', studyMode: e.studyMode ?? '',
              passed: e.passingYear ? `${e.passingYear}-${String(e.passingMonth ?? 1).padStart(2, '0')}` : '', attempts: e.attempts?.toString() ?? '', score: e.score ?? '',
            };
            const slot = rows.findIndex((r) => r.level === row.level && !isFilledEducation(r));
            if (slot >= 0) rows[slot] = row; else rows.push({ ...row, level: 'OTHER' });
          }
          setEducation(rows);
        }
        setAcademic({ hasGap: d.hasAcademicGap ?? null, backlogs: d.backlogCount?.toString() ?? '' });
        if (d.experience.length) {
          setJobs(d.experience.map((x) => ({ from: month(x.startDate), to: month(x.endDate), isCurrent: Boolean(x.isCurrent), companyName: x.companyName, designation: x.designation, leavingReason: x.leavingReason ?? '' })));
          setExperienceLevel('EXPERIENCED');
        }
        setWork({
          reportsToDesignation: d.reportsToDesignation ?? '', reportsToName: d.reportsToName ?? '', directReportsCount: d.directReportsCount?.toString() ?? '',
          totalExperienceYears: d.totalExperienceYears ?? '', currentFixedSalary: d.currentFixedSalary ?? '', currentVariablePay: d.currentVariablePay ?? '',
          currentTotalSalary: d.currentTotalSalary ?? '', expectedSalary: d.expectedSalary ?? '', noticePeriodDays: d.noticePeriodDays?.toString() ?? '',
          lastWorkingDate: d.lastWorkingDate ?? '', skills: d.skills ?? '', careerGapDetails: d.careerGapDetails ?? '',
        });
        setEmergency({ name: d.emergencyContactName ?? '', relationship: d.emergencyContactRelationship ?? '', phone: d.emergencyContactPhone ?? '' });
        setReferences(d.references);
        setAdditional(d.additionalInformation ?? '');
      })
      .catch((e: Error) => setError(e.message));
    return () => meta.remove();
  }, [token]);

  const filledEducation = education.filter(isFilledEducation);
  const isExperienced = experienceLevel === 'EXPERIENCED';
  // A fresher's job rows and current pay are left out, even if typed before switching.
  const filledJobs = isExperienced ? jobs.filter(isFilledJob) : [];
  const amounts = (isExperienced ? [work.currentFixedSalary, work.currentVariablePay, work.currentTotalSalary, work.expectedSalary] : [work.expectedSalary]).filter((v) => v.trim());

  /** The first problem, in the order the form reads, so the candidate can fix it. */
  const problem = (): string | null => {
    const address = (a: FormAddress, name: string) =>
      !a.addressLine1.trim() || !a.city.trim() || !(a.stateRegion ?? '').trim() || !(a.postalCode ?? '').trim() ? `Enter your ${name} address, city, state and PIN code.`
        : !isIndianPin(a) ? `Enter the 6-digit PIN code of your ${name} address.` : null;
    if (personal.fullName.trim().length < 2) return 'Enter your full name.';
    if (!personal.dateOfBirth) return 'Enter your date of birth.';
    if (personal.dateOfBirth >= new Date().toISOString().slice(0, 10)) return 'Enter your real date of birth.';
    if (!personal.genderCode) return 'Choose your gender, or Prefer not to say.';
    if (!personal.maritalStatus) return 'Choose your marital status, or Prefer not to say.';
    if (personal.currentLocation.trim().length < 2) return 'Enter the city you live in now.';
    if (!isPhone(personal.phone)) return 'Enter your mobile number, with at least 7 digits.';
    if (!whatsappSame && personal.whatsappPhone.trim() && !isPhone(personal.whatsappPhone)) return 'Check your WhatsApp number.';
    if (personal.alternatePhone.trim() && !isPhone(personal.alternatePhone)) return 'Check your alternate number.';
    const currentProblem = address(current, 'current');
    if (currentProblem) return currentProblem;
    if (hasPermanent) { const permanentProblem = address(permanent, 'permanent'); if (permanentProblem) return permanentProblem; }
    if (Object.values(declarations).some((v) => v === null)) return 'Answer every health and declaration question.';
    if (languages.some((l) => !l.name.trim() && (l.canSpeak || l.canRead || l.canWrite))) return 'Name each language you add.';
    if (!languages.some((l) => l.name.trim() && (l.canSpeak || l.canRead || l.canWrite))) return 'Tick speak, read or write for at least one language.';
    if (filledEducation.length === 0) return 'Fill in at least one row of your education.';
    if (filledEducation.some((e) => !e.institution.trim())) return 'Each education row you fill needs the school or college.';
    if (filledEducation.some((e) => !e.passed)) return 'Each education row you fill needs the month and year of passing.';
    if (academic.hasGap === null) return 'Say whether you have an academic gap.';
    if (academic.backlogs && !/^\d{1,2}$/.test(academic.backlogs)) return 'Enter the number of backlogs as a whole number.';
    if (!experienceLevel) return 'Say whether you are a fresher or have work experience.';
    if (isExperienced) {
      if (!work.totalExperienceYears.trim() || !/^\d{1,2}(\.\d)?$/.test(work.totalExperienceYears.trim()) || Number(work.totalExperienceYears) <= 0) return 'Enter your total experience in years, like 4 or 4.5.';
      if (!work.currentFixedSalary.trim()) return 'Enter your current fixed salary.';
      if (!work.noticePeriodDays.trim()) return 'Enter your notice period in days (0 if you can join now).';
      if (filledJobs.length === 0) return 'Add your present or last job.';
      if (filledJobs.some((x) => !x.companyName.trim() || !x.designation.trim())) return 'Each job needs a company and a designation.';
      if (filledJobs.some((x) => !x.from || (!x.isCurrent && !x.to))) return 'Each job needs its start and end month, or tick “I work here now”.';
      if (filledJobs.some((x) => !x.isCurrent && x.from && x.to && x.to < x.from)) return 'A job’s end date is before its start date.';
    }
    if (!work.expectedSalary.trim()) return 'Enter your expected salary.';
    if (amounts.some((v) => !AMOUNT.test(v.trim()))) return 'Enter salaries as numbers like 540000, without commas.';
    if (work.skills.trim().length < 2) return 'List your relevant skills.';
    if (!emergency.name.trim() || !emergency.relationship.trim() || !emergency.phone.trim()) return 'Enter your emergency contact’s name, relationship and phone number.';
    if (!isPhone(emergency.phone)) return 'Check your emergency contact’s phone number.';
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
    const yesNo = (value: YesNo) => (value === null ? undefined : value);
    const body: CandidateFormSubmission = {
      fullName: personal.fullName.trim(),
      dateOfBirth: personal.dateOfBirth,
      genderCode: personal.genderCode,
      maritalStatus: personal.maritalStatus,
      nativePlace: opt(personal.nativePlace),
      currentLocation: opt(personal.currentLocation),
      phone: personal.phone.trim(),
      whatsappPhone: whatsappSame ? personal.phone.trim() : opt(personal.whatsappPhone),
      alternatePhone: opt(personal.alternatePhone),
      currentAddress: cleanAddress(current),
      permanentAddress: hasPermanent ? cleanAddress(permanent) : undefined,
      hasMajorIllness: yesNo(declarations.hasMajorIllness),
      isSmoker: yesNo(declarations.isSmoker),
      isAlcoholConsumer: yesNo(declarations.isAlcoholConsumer),
      isDifferentlyAbled: yesNo(declarations.isDifferentlyAbled),
      hasPoliceRecord: yesNo(declarations.hasPoliceRecord),
      languages: languages
        .filter((l) => l.name.trim() && (l.canSpeak || l.canRead || l.canWrite))
        .map((l) => ({ name: l.name.trim(), canSpeak: Boolean(l.canSpeak), canRead: Boolean(l.canRead), canWrite: Boolean(l.canWrite) })),
      education: filledEducation.map((e) => {
        const [year, mon] = e.passed ? e.passed.split('-').map(Number) : [];
        return {
          qualification: e.qualification.trim() || levelLabel(e.level), institution: e.institution.trim(), university: opt(e.university), score: opt(e.score),
          level: e.level, studyMode: e.studyMode || undefined, passingYear: year || undefined, passingMonth: mon || undefined, attempts: e.attempts ? Number(e.attempts) : undefined,
        };
      }),
      hasAcademicGap: yesNo(academic.hasGap),
      backlogCount: academic.backlogs ? Number(academic.backlogs) : undefined,
      experienceLevel: isExperienced ? 'EXPERIENCED' : 'FRESHER',
      experience: filledJobs.map((x) => ({
        companyName: x.companyName.trim(), designation: x.designation.trim(), startDate: x.from ? `${x.from}-01` : undefined,
        endDate: x.isCurrent || !x.to ? undefined : `${x.to}-01`, isCurrent: x.isCurrent, leavingReason: opt(x.leavingReason),
      })),
      reportsToDesignation: isExperienced ? opt(work.reportsToDesignation) : undefined,
      reportsToName: isExperienced ? opt(work.reportsToName) : undefined,
      directReportsCount: isExperienced && work.directReportsCount ? Number(work.directReportsCount) : undefined,
      totalExperienceYears: isExperienced ? opt(work.totalExperienceYears) : undefined,
      currentFixedSalary: isExperienced ? opt(work.currentFixedSalary) : undefined,
      currentVariablePay: isExperienced ? opt(work.currentVariablePay) : undefined,
      currentTotalSalary: isExperienced ? opt(work.currentTotalSalary) : undefined,
      expectedSalary: work.expectedSalary.trim(),
      noticePeriodDays: isExperienced && work.noticePeriodDays ? Number(work.noticePeriodDays) : undefined,
      lastWorkingDate: isExperienced ? opt(work.lastWorkingDate) : undefined,
      skills: work.skills.trim(),
      careerGapDetails: opt(work.careerGapDetails),
      emergencyContactName: emergency.name.trim(),
      emergencyContactRelationship: emergency.relationship.trim(),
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
    personal: Boolean(personal.fullName.trim() && personal.dateOfBirth && personal.genderCode && personal.maritalStatus && personal.currentLocation.trim() && isPhone(personal.phone)
      && current.addressLine1.trim() && current.city.trim() && current.stateRegion?.trim() && isIndianPin(current)),
    declarations: Object.values(declarations).every((v) => v !== null) && languages.some((l) => l.name.trim() && (l.canSpeak || l.canRead || l.canWrite)),
    education: filledEducation.length > 0 && filledEducation.every((e) => e.institution.trim() && e.passed) && academic.hasGap !== null,
    work: Boolean(experienceLevel && work.expectedSalary.trim() && work.skills.trim()) && (!isExperienced || Boolean(
      work.totalExperienceYears.trim() && work.currentFixedSalary.trim() && work.noticePeriodDays.trim() && filledJobs.length > 0
      && filledJobs.every((x) => x.companyName.trim() && x.designation.trim() && x.from && (x.isCurrent || x.to)))),
    emergency: Boolean(emergency.name.trim() && emergency.relationship.trim() && isPhone(emergency.phone)),
    references: references.every((r) => r.name.trim() && (r.phone?.trim() || r.email?.trim())),
    documents: (form.documents ?? []).every((d) => !d.isRequired || d.state !== 'MISSING'),
  };
  const sections = [
    { id: 'personal', title: 'Personal details', done: done.personal },
    { id: 'declarations', title: 'Health & declarations', done: done.declarations },
    { id: 'education', title: 'Education', done: done.education },
    { id: 'work', title: 'Work experience', done: done.work },
    { id: 'emergency', title: 'Emergency contact', done: done.emergency },
    { id: 'references', title: 'References', done: done.references },
    ...(form.documents?.length ? [{ id: 'documents', title: 'Documents', done: done.documents }] : []),
    { id: 'other', title: 'Anything else', done: true },
  ];
  const sectionNo = (id: string) => sections.findIndex((x) => x.id === id) + 1;
  const completed = sections.filter((x) => x.done).length;
  const setDeclaration = (key: keyof typeof declarations) => (value: boolean) => setDeclarations({ ...declarations, [key]: value });

  return (
    <Shell company={form.companyName}>
      <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-teal-700">Walk-in interview application form</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Your details for the {form.position} role</h1>
        <dl className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <div className="flex gap-2 rounded-lg bg-slate-50 px-3 py-2"><dt className="text-slate-500">Date</dt><dd className="font-medium text-slate-900">{formDate()}</dd></div>
          <div className="flex gap-2 rounded-lg bg-slate-50 px-3 py-2"><dt className="text-slate-500">Position applied</dt><dd className="font-medium text-slate-900">{form.position}</dd></div>
        </dl>
        <p className="mt-3 text-sm text-slate-600">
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
          <Section id={`${ids}-personal`} no={sectionNo('personal')} icon={<User className="h-4 w-4" aria-hidden="true" />} title="Personal details">
            <Grid>
              <Input label="Full name" required invalid={missing(personal.fullName)} value={personal.fullName} onChange={(v) => setPersonal({ ...personal, fullName: v })} autoComplete="name" />
              <Input label="Date of birth" required invalid={missing(personal.dateOfBirth)} type="date" value={personal.dateOfBirth} onChange={(v) => setPersonal({ ...personal, dateOfBirth: v })} autoComplete="bday" max={new Date().toISOString().slice(0, 10)} />
              <Input label="Native place" value={personal.nativePlace} onChange={(v) => setPersonal({ ...personal, nativePlace: v })} placeholder="Your home town" />
              <Choice label="Gender" required invalid={missing(personal.genderCode)} value={personal.genderCode} onChange={(v) => setPersonal({ ...personal, genderCode: v })}
                options={[['MALE', 'Male'], ['FEMALE', 'Female'], ['OTHER', 'Other'], ['UNDISCLOSED', 'Prefer not to say']]} />
              <Choice label="Marital status" required invalid={missing(personal.maritalStatus)} value={personal.maritalStatus} onChange={(v) => setPersonal({ ...personal, maritalStatus: v })}
                options={[['SINGLE', 'Single'], ['MARRIED', 'Married'], ['DIVORCED', 'Divorced'], ['WIDOWED', 'Widowed'], ['UNDISCLOSED', 'Prefer not to say']]} />
              <Input label="Current location" required invalid={missing(personal.currentLocation)} value={personal.currentLocation} onChange={(v) => setPersonal({ ...personal, currentLocation: v })} placeholder="City you live in now" />
              <Input label="Mobile number" required invalid={showErrors && !isPhone(personal.phone)} error={personal.phone.trim() ? 'Enter at least 7 digits' : undefined} type="tel" value={personal.phone} onChange={(v) => setPersonal({ ...personal, phone: v })} autoComplete="tel" placeholder="+91 98765 43210" />
              <div className="min-w-0">
                <Input label="WhatsApp number" type="tel" invalid={showErrors && !whatsappSame && Boolean(personal.whatsappPhone.trim()) && !isPhone(personal.whatsappPhone)} error="Enter at least 7 digits" value={whatsappSame ? personal.phone : personal.whatsappPhone} onChange={(v) => setPersonal({ ...personal, whatsappPhone: v })} disabled={whatsappSame} />
                <div className="mt-1.5"><Toggle checked={whatsappSame} onChange={setWhatsappSame}>Same as mobile number</Toggle></div>
              </div>
              <ReadOnly label="Email" value={form.details.email} hint="To change it, reply to the email you received." />
              <Input label="Alternate number" type="tel" invalid={showErrors && Boolean(personal.alternatePhone.trim()) && !isPhone(personal.alternatePhone)} error="Enter at least 7 digits" value={personal.alternatePhone} onChange={(v) => setPersonal({ ...personal, alternatePhone: v })} />
            </Grid>
            <AddressFields legend="Current address" required showErrors={showErrors} address={current} onChange={setCurrent} />
            <Toggle checked={hasPermanent} onChange={setHasPermanent}>My permanent address is different</Toggle>
            {hasPermanent && <AddressFields legend="Permanent address" required showErrors={showErrors} address={permanent} onChange={setPermanent} />}
          </Section>

          <Section id={`${ids}-declarations`} no={sectionNo('declarations')} icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />} title="Health & declarations" description="Answered honestly, these never decide a role on their own. They are seen only by the hiring team.">
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              <YesNoQuestion question="Do you have a history of any major illness?" invalid={showErrors && declarations.hasMajorIllness === null} value={declarations.hasMajorIllness} onChange={setDeclaration('hasMajorIllness')} />
              <YesNoQuestion question="Do you smoke?" invalid={showErrors && declarations.isSmoker === null} value={declarations.isSmoker} onChange={setDeclaration('isSmoker')} />
              <YesNoQuestion question="Do you consume alcohol?" invalid={showErrors && declarations.isAlcoholConsumer === null} value={declarations.isAlcoholConsumer} onChange={setDeclaration('isAlcoholConsumer')} />
              <YesNoQuestion question="Are you differently abled?" invalid={showErrors && declarations.isDifferentlyAbled === null} value={declarations.isDifferentlyAbled} onChange={setDeclaration('isDifferentlyAbled')} />
              <YesNoQuestion question="Do you have a police record?" invalid={showErrors && declarations.hasPoliceRecord === null} value={declarations.hasPoliceRecord} onChange={setDeclaration('hasPoliceRecord')} />
            </div>

            <fieldset className="rounded-xl border border-slate-200">
              <legend className="sr-only">Languages known</legend>
              <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
                <Languages className="h-4 w-4 text-slate-400" aria-hidden="true" />
                <p className="text-sm font-semibold text-slate-800" aria-hidden="true">Languages known<span className="text-red-600"> *</span></p>
                <span className={`text-xs ${showErrors && !languages.some((l) => l.name.trim() && (l.canSpeak || l.canRead || l.canWrite)) ? 'font-semibold text-red-700' : 'text-slate-500'}`}>Tick at least one</span>
              </div>
              <ul className="divide-y divide-slate-100">
                {languages.map((l, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5">
                    <div className="w-full min-w-0 sm:w-44">
                      {i < 2 ? <span className="text-sm font-medium text-slate-800">{l.name}</span> : (
                        <Input label="Language" compactLabel value={l.name} onChange={(v) => update(languages, setLanguages, i, { name: v })} placeholder="e.g. Gujarati" />
                      )}
                    </div>
                    <span className="text-xs font-semibold text-slate-500" aria-hidden="true">Fluent to</span>
                    {(['canSpeak', 'canRead', 'canWrite'] as const).map((ability) => (
                      <label key={ability} className="inline-flex cursor-pointer items-center gap-1.5 text-sm text-slate-700">
                        <input type="checkbox" className="h-4 w-4 accent-teal-600" checked={Boolean(l[ability])} onChange={(e) => update(languages, setLanguages, i, { [ability]: e.target.checked })} />
                        {ability === 'canSpeak' ? 'Speak' : ability === 'canRead' ? 'Read' : 'Write'}
                        <span className="sr-only"> {l.name || `language ${i + 1}`}</span>
                      </label>
                    ))}
                    {i >= 2 && (
                      <button type="button" onClick={() => setLanguages(languages.filter((_, j) => j !== i))} className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-red-700 hover:bg-red-50">
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Remove<span className="sr-only"> {l.name || `language ${i + 1}`}</span>
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {languages.length < MAX_LANGUAGES && (
                <div className="border-t border-slate-100 p-3"><AddButton onClick={() => setLanguages([...languages, { name: '' }])}>Add language</AddButton></div>
              )}
            </fieldset>
          </Section>

          <Section id={`${ids}-education`} no={sectionNo('education')} icon={<GraduationCap className="h-4 w-4" aria-hidden="true" />} title="Educational qualifications" description="Fill in at least one row: the school or college and the month of passing are needed for each row you fill. Leave the others empty.">
            <div className="hidden grid-cols-[7rem_repeat(3,minmax(0,1fr))_7.5rem_8.5rem_5rem_5rem] gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 2xl:grid" aria-hidden="true">
              <span>Class</span><span>Degree</span><span>School / college</span><span>Board / university</span><span>Regular / part time</span><span>Month & year of passing</span><span>Attempts</span><span>%</span>
            </div>
            <ul className="space-y-3 2xl:space-y-2">
              {education.map((e, i) => {
                const rowLabel = levelLabel(e.level);
                const needsInstitution = showErrors && isFilledEducation(e) && !e.institution.trim();
                const needsPassing = showErrors && isFilledEducation(e) && !e.passed;
                return (
                  <li key={i} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 2xl:grid 2xl:grid-cols-[7rem_repeat(3,minmax(0,1fr))_7.5rem_8.5rem_5rem_5rem] 2xl:items-start 2xl:gap-2 2xl:border-0 2xl:bg-transparent 2xl:p-0">
                    <p className="mb-2 flex items-center justify-between text-sm font-semibold text-slate-800 2xl:mb-0 2xl:pt-3">
                      {rowLabel}
                      {i >= EDUCATION_ROWS.length && (
                        <button type="button" onClick={() => setEducation(education.filter((_, j) => j !== i))} className="inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-xs font-semibold text-red-700 hover:bg-red-50">
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /><span className="sr-only">Remove this {rowLabel} row</span>
                        </button>
                      )}
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:contents">
                      <Input label={`Degree (${rowLabel})`} compactLabel value={e.qualification} onChange={(v) => update(education, setEducation, i, { qualification: v })} placeholder={e.level === 'TENTH' ? 'SSC' : e.level === 'TWELFTH' ? 'HSC' : 'e.g. B.Com'} />
                      <Input label={`School / college (${rowLabel})`} compactLabel invalid={needsInstitution} value={e.institution} onChange={(v) => update(education, setEducation, i, { institution: v })} />
                      <Input label={`Board / university (${rowLabel})`} compactLabel value={e.university} onChange={(v) => update(education, setEducation, i, { university: v })} />
                      <Choice label={`Regular or part time (${rowLabel})`} compactLabel value={e.studyMode} onChange={(v) => update(education, setEducation, i, { studyMode: v as EducationRow['studyMode'] })} options={[['', 'Select'], ['REGULAR', 'Regular'], ['PART_TIME', 'Part time']]} />
                      <Input label={`Month & year of passing (${rowLabel})`} compactLabel type="month" invalid={needsPassing} value={e.passed} onChange={(v) => update(education, setEducation, i, { passed: v })} placeholder="YYYY-MM" />
                      <Input label={`Attempts (${rowLabel})`} compactLabel inputMode="numeric" value={e.attempts} onChange={(v) => update(education, setEducation, i, { attempts: v.replace(/\D/g, '').slice(0, 2) })} placeholder="1" />
                      <Input label={`Percentage (${rowLabel})`} compactLabel value={e.score} onChange={(v) => update(education, setEducation, i, { score: v })} placeholder="72" />
                    </div>
                  </li>
                );
              })}
            </ul>
            <AddButton onClick={() => setEducation([...education, emptyEducationRow('OTHER')])}>Add another qualification</AddButton>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <YesNoQuestion question="Academic gap?" required invalid={showErrors && academic.hasGap === null} value={academic.hasGap} onChange={(v) => setAcademic({ ...academic, hasGap: v })} boxed />
              <Input label="Number of backlogs / ATKTs, if any" inputMode="numeric" value={academic.backlogs} onChange={(v) => setAcademic({ ...academic, backlogs: v.replace(/\D/g, '').slice(0, 2) })} placeholder="0" />
            </div>
          </Section>

          <Section id={`${ids}-work`} no={sectionNo('work')} icon={<Briefcase className="h-4 w-4" aria-hidden="true" />} title="Work experience">
            <fieldset>
              <legend className={label}>Your work experience<span aria-hidden="true" className="text-red-600"> *</span></legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {([['FRESHER', 'Fresher', 'This will be my first job'], ['EXPERIENCED', 'Experienced', 'I have worked before']] as const).map(([value, title, hint], i) => (
                  <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors focus-within:ring-2 focus-within:ring-teal-500 ${experienceLevel === value ? 'border-teal-600 bg-teal-50' : showErrors && !experienceLevel ? 'border-red-400 bg-red-50/40' : 'border-slate-300 bg-white hover:bg-slate-50'}`}>
                    <input type="radio" name={`${ids}-experience-level`} className="mt-0.5 h-4 w-4 accent-teal-600" checked={experienceLevel === value} onChange={() => setExperienceLevel(value)}
                      aria-invalid={(i === 0 && showErrors && !experienceLevel) || undefined} />
                    <span><span className="block text-sm font-semibold text-slate-900">{title}</span><span className="block text-xs text-slate-500">{hint}</span></span>
                  </label>
                ))}
              </div>
              {showErrors && !experienceLevel && <p className="mt-1 text-xs text-red-700">Required</p>}
            </fieldset>

            {isExperienced && (
              <>
                <Grid>
                  <Input label="Total experience" required invalid={missing(work.totalExperienceYears)} suffix="years" inputMode="decimal" value={work.totalExperienceYears} onChange={(v) => setWork({ ...work, totalExperienceYears: v })} placeholder="4.5" />
                  <Input label="Notice period" required invalid={missing(work.noticePeriodDays)} suffix="days" inputMode="numeric" value={work.noticePeriodDays} onChange={(v) => setWork({ ...work, noticePeriodDays: v.replace(/\D/g, '').slice(0, 3) })} placeholder="30" />
                  <Input label="Current fixed salary" required invalid={missing(work.currentFixedSalary)} prefix="₹" suffix="per year" inputMode="decimal" value={work.currentFixedSalary} onChange={(v) => setWork({ ...work, currentFixedSalary: v })} placeholder="540000" />
                  <Input label="Bonus / incentive" prefix="₹" suffix="per year" inputMode="decimal" value={work.currentVariablePay} onChange={(v) => setWork({ ...work, currentVariablePay: v })} placeholder="60000" />
                  <Input label="Total salary" prefix="₹" suffix="per year" inputMode="decimal" value={work.currentTotalSalary} onChange={(v) => setWork({ ...work, currentTotalSalary: v })} placeholder="600000" />
                  <Input label="Last working date, if known" type="date" value={work.lastWorkingDate} onChange={(v) => setWork({ ...work, lastWorkingDate: v })} />
                  <Input label="Whom do you report to? (designation)" value={work.reportsToDesignation} onChange={(v) => setWork({ ...work, reportsToDesignation: v })} placeholder="e.g. Project Manager" />
                  <Input label="Their name" value={work.reportsToName} onChange={(v) => setWork({ ...work, reportsToName: v })} />
                  <Input label="People reporting to you" inputMode="numeric" value={work.directReportsCount} onChange={(v) => setWork({ ...work, directReportsCount: v.replace(/\D/g, '').slice(0, 4) })} placeholder="0" />
                </Grid>

                <div>
                  <p className="text-sm font-semibold text-slate-800">Employment history<span aria-hidden="true" className="text-red-600"> *</span></p>
                  <p className="text-xs text-slate-500">Begin with your present or last organisation.</p>
                </div>
                {jobs.map((x, i) => {
                  // The first job is required; later rows only once something is typed in them.
                  const needed = i === 0 || isFilledJob(x);
                  return (
                    <Entry key={i} title={i === 0 ? 'Present / last organisation' : `Previous organisation ${i}`} onRemove={jobs.length > 1 ? () => setJobs(jobs.filter((_, j) => j !== i)) : undefined}>
                      <Input label="Organisation" required={needed} invalid={showErrors && needed && !x.companyName.trim()} value={x.companyName} onChange={(v) => update(jobs, setJobs, i, { companyName: v })} />
                      <Input label="Designation" required={needed} invalid={showErrors && needed && !x.designation.trim()} value={x.designation} onChange={(v) => update(jobs, setJobs, i, { designation: v })} />
                      <Input label="From (month, year)" required={needed} invalid={showErrors && needed && !x.from} type="month" value={x.from} onChange={(v) => update(jobs, setJobs, i, { from: v })} placeholder="YYYY-MM" />
                      {x.isCurrent
                        ? <ReadOnly label="To (month, year)" value="Present" />
                        : <Input label="To (month, year)" required={needed} invalid={showErrors && needed && (!x.to || Boolean(x.from && x.to < x.from))} error={x.to ? 'Must be after the start' : undefined} type="month" value={x.to} onChange={(v) => update(jobs, setJobs, i, { to: v })} placeholder="YYYY-MM" />}
                      <Input label="Reason for leaving" value={x.leavingReason} onChange={(v) => update(jobs, setJobs, i, { leavingReason: v })} placeholder={x.isCurrent ? 'Why you want to move' : 'e.g. Better role'} />
                      <div className="flex items-end pb-2.5">
                        <Toggle checked={x.isCurrent} onChange={(checked) => update(jobs, setJobs, i, { isCurrent: checked })}>I work here now</Toggle>
                      </div>
                    </Entry>
                  );
                })}
                {jobs.length < MAX_EXPERIENCE && <AddButton onClick={() => setJobs([...jobs, emptyJob()])}>Add previous organisation</AddButton>}
                <Textarea label="Please mention career gap, if any" value={work.careerGapDetails} onChange={(v) => setWork({ ...work, careerGapDetails: v })} placeholder="e.g. Jan–Jun 2021: preparing for exams" max={1000} />
              </>
            )}

            {experienceLevel && (
              <Grid>
                <Input label="Expected salary" required invalid={missing(work.expectedSalary)} prefix="₹" suffix="per year" inputMode="decimal" value={work.expectedSalary} onChange={(v) => setWork({ ...work, expectedSalary: v })} placeholder="720000" />
              </Grid>
            )}
            {experienceLevel && <Textarea label="Relevant skills" required invalid={showErrors && work.skills.trim().length < 2} value={work.skills} onChange={(v) => setWork({ ...work, skills: v })} placeholder="e.g. Tally, GST filing, Excel" />}
          </Section>

          <Section id={`${ids}-emergency`} no={sectionNo('emergency')} icon={<HeartPulse className="h-4 w-4" aria-hidden="true" />} title="Emergency contact" description="Someone we can call if something happens to you at work.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Input label="Name" required invalid={missing(emergency.name)} value={emergency.name} onChange={(v) => setEmergency({ ...emergency, name: v })} />
              <Input label="Relationship" required invalid={missing(emergency.relationship)} value={emergency.relationship} onChange={(v) => setEmergency({ ...emergency, relationship: v })} placeholder="e.g. Spouse" />
              <Input label="Phone" required invalid={showErrors && !isPhone(emergency.phone)} error={emergency.phone.trim() ? 'Enter at least 7 digits' : undefined} type="tel" value={emergency.phone} onChange={(v) => setEmergency({ ...emergency, phone: v })} />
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
                I confirm that the details I've given are correct and complete. Ticking this is my signature.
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

/** A yes / no question as two radio pills; unanswered until one is picked. */
const YesNoQuestion: React.FC<{ question: string; value: YesNo; onChange: (value: boolean) => void; boxed?: boolean; required?: boolean; invalid?: boolean }> = ({ question, value, onChange, boxed, required = true, invalid }) => {
  const name = useId();
  return (
    <fieldset className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 ${boxed ? 'rounded-xl border' : ''} ${invalid ? 'border-red-400 bg-red-50/40' : 'border-slate-200'}`}>
      <legend className={`float-left text-sm ${invalid ? 'text-red-800' : 'text-slate-800'}`}>
        {question}{required && <span aria-hidden="true" className="text-red-600"> *</span>}
        {invalid && <span className="ml-2 text-xs font-semibold text-red-700">Answer this</span>}
      </legend>
      <div className="flex gap-1.5">
        {[true, false].map((option) => (
          <label key={String(option)} className={`inline-flex h-9 cursor-pointer items-center rounded-lg border px-4 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-teal-500 ${value === option ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>
            <input type="radio" name={name} className="sr-only" checked={value === option} onChange={() => onChange(option)} aria-invalid={(option && invalid) || undefined} />
            {option ? 'Yes' : 'No'}
          </label>
        ))}
      </div>
    </fieldset>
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

/** A field's label; compact labels sit over table columns on wide screens, so they are only read out there. */
const Label: React.FC<{ htmlFor: string; text: string; required?: boolean; compact?: boolean }> = ({ htmlFor, text, required, compact }) => (
  <label htmlFor={htmlFor} className={compact ? `${label} 2xl:sr-only` : label}>{text}{required && <span aria-hidden="true" className="text-red-600"> *</span>}</label>
);

const Input: React.FC<{
  label: string; value: string; onChange: (value: string) => void; required?: boolean; invalid?: boolean; type?: string; placeholder?: string;
  autoComplete?: string; inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']; prefix?: string; suffix?: string; max?: string;
  compactLabel?: boolean; disabled?: boolean; error?: string;
}> = ({ label: text, value, onChange, required, invalid, type = 'text', placeholder, autoComplete, inputMode, prefix, suffix, max, compactLabel, disabled, error }) => {
  const id = useId();
  return (
    <div className="min-w-0">
      <Label htmlFor={id} text={text} required={required} compact={compactLabel} />
      <div className="relative">
        {prefix && <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-500" aria-hidden="true">{prefix}</span>}
        <input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} required={required} placeholder={placeholder} max={max} disabled={disabled}
          autoComplete={autoComplete} inputMode={inputMode} aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-error` : undefined}
          className={`${field} ${prefix ? 'pl-7' : ''} ${suffix ? 'pr-20' : ''} disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500`} maxLength={type === 'text' ? 200 : undefined} />
        {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-slate-500" aria-hidden="true">{suffix}</span>}
      </div>
      {invalid && <p id={`${id}-error`} className="mt-1 text-xs text-red-700">{error ?? (required ? 'Required' : 'Add a phone number or an email')}</p>}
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

const Textarea: React.FC<{ label: string; value: string; onChange: (value: string) => void; placeholder?: string; max?: number; required?: boolean; invalid?: boolean }> = ({ label: text, value, onChange, placeholder, max = 2000, required, invalid }) => {
  const id = useId();
  return (
    <div>
      <Label htmlFor={id} text={text} required={required} />
      <textarea id={id} rows={3} maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={`${field} resize-y`}
        required={required} aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-error` : undefined} />
      <div className="mt-1 flex justify-between gap-2">
        <span id={`${id}-error`} className="text-xs text-red-700">{invalid ? 'Required' : ''}</span>
        <span className="text-[11px] text-slate-400" aria-hidden="true">{value.length}/{max}</span>
      </div>
    </div>
  );
};

/** A dropdown with search for long lists (country), plain for short ones. */
const Choice: React.FC<{ label: string; value: string; onChange: (value: string) => void; options: [string, string][]; required?: boolean; invalid?: boolean; compactLabel?: boolean }> = ({ label: text, value, onChange, options, required, invalid, compactLabel }) => {
  const id = useId();
  const empty = options.find(([v]) => v === '');
  return (
    <div className="min-w-0">
      <Label htmlFor={id} text={text} required={required} compact={compactLabel} />
      <SearchSelect
        id={id}
        value={value}
        onChange={onChange}
        clearable={Boolean(empty)}
        placeholder={empty?.[1] ?? 'Select…'}
        searchPlaceholder={`Search ${text.toLowerCase()}`}
        options={options.filter(([v]) => v !== '').map(([v, name]) => ({ value: v, label: name }))}
        invalid={invalid}
        describedBy={invalid ? `${id}-error` : undefined}
        className={field}
      />
      {invalid && <p id={`${id}-error`} className="mt-1 text-xs text-red-700">Required</p>}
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
      <Input label="State" required={required} invalid={required && showErrors && !address.stateRegion?.trim()} value={address.stateRegion ?? ''} onChange={(v) => onChange({ ...address, stateRegion: v })} autoComplete="address-level1" />
      <Input label="PIN / postal code" required={required} invalid={required && showErrors && (!address.postalCode?.trim() || !isIndianPin(address))} error={address.postalCode?.trim() ? 'Enter the 6-digit PIN code' : undefined} value={address.postalCode ?? ''} onChange={(v) => onChange({ ...address, postalCode: v })} autoComplete="postal-code" inputMode="numeric" />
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
