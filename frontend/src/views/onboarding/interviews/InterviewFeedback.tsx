import React from 'react';
import { MessageSquareText, Star } from 'lucide-react';
import { Avatar } from '../../../components/ui/Avatar';
import { cn } from '../../../utils/cn';
import type { InterviewPanelist } from '../../../api/onboarding.api';
import { formatDateTime, RECOMMENDATION_LABELS } from '../onboarding-format';

export type FeedbackEntry = Pick<InterviewPanelist, 'memberId' | 'name' | 'rating' | 'recommendation' | 'notes' | 'submittedAt'>;
type Recommendation = NonNullable<InterviewPanelist['recommendation']>;

const ORDER: Recommendation[] = ['STRONG_YES', 'YES', 'NO', 'STRONG_NO'];
const TONE: Record<Recommendation, string> = {
  STRONG_YES: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200',
  YES: 'bg-teal-100 text-teal-900 dark:bg-teal-500/15 dark:text-teal-200',
  NO: 'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200',
  STRONG_NO: 'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-200',
};

/** The feedback given, how many gave it, the average rating to one decimal, and each recommendation's count. */
export function summarise(entries: FeedbackEntry[]) {
  const given = entries.filter((e) => e.submittedAt && e.rating && e.recommendation);
  const average = given.length ? Math.round((given.reduce((sum, e) => sum + (e.rating ?? 0), 0) / given.length) * 10) / 10 : null;
  const tally = ORDER.map((r) => [r, given.filter((e) => e.recommendation === r).length] as const).filter(([, n]) => n > 0);
  return { given: given.length, total: entries.length, average, tally };
}

export const Stars: React.FC<{ value: number; size?: 'sm' | 'md' }> = ({ value, size = 'sm' }) => (
  <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${value} out of 5`}>
    {[1, 2, 3, 4, 5].map((n) => (
      <Star key={n} aria-hidden="true" className={cn(size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4', n <= Math.round(value) ? 'fill-amber-400 text-amber-400' : 'text-slate-300 dark:text-slate-600')} />
    ))}
  </span>
);

export const RecommendationBadge: React.FC<{ value: Recommendation; count?: number }> = ({ value, count }) => (
  <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold', TONE[value])}>
    {RECOMMENDATION_LABELS[value]}{count !== undefined ? ` × ${count}` : ''}
  </span>
);

/** A one-line summary for lists: "2/3 · ★ 4.5 · Strong yes × 2". */
export const FeedbackSummary: React.FC<{ entries: FeedbackEntry[] }> = ({ entries }) => {
  const s = summarise(entries);
  if (s.total === 0) return <span className="text-xs text-slate-400">No panel</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
      <span className="tabular-nums">{s.given}/{s.total} given</span>
      {s.average !== null && <span className="inline-flex items-center gap-1 tabular-nums"><Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />{s.average.toFixed(1)}<span className="sr-only"> average rating</span></span>}
      {s.tally.map(([r, n]) => <RecommendationBadge key={r} value={r} count={n} />)}
    </span>
  );
};

/** Every interviewer's feedback on one round, given or still awaited. */
export const InterviewFeedback: React.FC<{ entries: FeedbackEntry[]; className?: string }> = ({ entries, className }) => {
  const s = summarise(entries);
  return (
    <section aria-label="Interview feedback" className={cn('rounded-xl border border-slate-200 dark:border-[#2B293E]', className)}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 dark:border-[#2B293E]">
        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
          <MessageSquareText className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          Feedback · {s.given} of {s.total} interviewer{s.total === 1 ? '' : 's'}
        </h4>
        {s.average !== null && (
          <span className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1"><Stars value={s.average} /> <span className="tabular-nums font-semibold">{s.average.toFixed(1)}</span> average</span>
            {s.tally.map(([r, n]) => <RecommendationBadge key={r} value={r} count={n} />)}
          </span>
        )}
      </header>
      {entries.length === 0 ? (
        <p className="px-3 py-3 text-xs text-slate-500">No interviewers on this round yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-[#2B293E]">
          {entries.map((e) => {
            const done = Boolean(e.submittedAt && e.rating && e.recommendation);
            return (
              <li key={e.memberId} className="flex gap-3 px-3 py-2.5">
                <Avatar name={e.name ?? 'Interviewer'} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{e.name ?? 'Interviewer'}</span>
                    {done ? (
                      <>
                        <RecommendationBadge value={e.recommendation as Recommendation} />
                        <Stars value={e.rating as number} />
                        <span className="text-xs tabular-nums text-slate-500">{e.rating}/5</span>
                      </>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300">Awaiting feedback</span>
                    )}
                    {done && e.submittedAt && <span className="ml-auto text-[11px] text-slate-400">{formatDateTime(e.submittedAt)}</span>}
                  </div>
                  {done && (e.notes
                    ? <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-700 dark:text-slate-300">{e.notes}</p>
                    : <p className="mt-1 text-xs italic text-slate-400">No comments.</p>)}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
