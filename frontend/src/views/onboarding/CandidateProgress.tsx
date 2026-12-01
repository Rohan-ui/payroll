import React from 'react';
import { Check, ArrowRight, Hourglass } from 'lucide-react';
import type { CandidateDetail } from '../../api/onboarding.api';
import { PROGRESS_STEPS, progressOf, type NextAction, type NextStep } from './candidate-next-step';

/** Where the candidate is in the process, and the one thing to do next. */
export const CandidateProgress: React.FC<{ candidate: CandidateDetail; step: NextStep; onAction: (action: NextAction) => void }> = ({ candidate, step, onAction }) => {
  const { index, closed } = progressOf(candidate);
  return (
    <section aria-label="Hiring progress" className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-[#2B293E] dark:bg-[#181724]">
      <ol className="grid grid-cols-6 gap-1">
        {PROGRESS_STEPS.map((s, i) => {
          const done = i < index || (i === index && candidate.status === 'JOINED');
          const current = i === index && !done;
          const stopped = current && Boolean(closed);
          const state = done ? 'done' : stopped ? 'stopped' : current ? 'current' : 'upcoming';
          return (
            <li key={s.id} aria-current={current ? 'step' : undefined} className="flex min-w-0 flex-col items-center gap-1.5 text-center">
              <div className="flex w-full items-center">
                <span aria-hidden="true" className={`h-0.5 flex-1 ${i === 0 ? 'invisible' : i <= index ? 'bg-teal-500' : 'bg-slate-200 dark:bg-white/10'}`} />
                <span
                  aria-hidden="true"
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    state === 'done' ? 'bg-teal-600 text-white'
                      : state === 'stopped' ? 'bg-red-600 text-white'
                      : state === 'current' ? 'bg-white text-teal-700 ring-2 ring-teal-600 dark:bg-[#181724] dark:text-teal-300'
                      : 'bg-slate-100 text-slate-400 dark:bg-white/10'
                  }`}
                >
                  {state === 'done' ? <Check className="h-3.5 w-3.5" /> : i + 1}
                </span>
                <span aria-hidden="true" className={`h-0.5 flex-1 ${i === PROGRESS_STEPS.length - 1 ? 'invisible' : i < index ? 'bg-teal-500' : 'bg-slate-200 dark:bg-white/10'}`} />
              </div>
              <span className={`w-full truncate text-[11px] sm:text-xs ${current ? 'font-semibold text-slate-900 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'}`} title={s.label}>
                {s.label}
              </span>
              <span className="sr-only">{done ? 'done' : stopped ? `stopped here: ${closed}` : current ? 'current step' : 'not reached'}</span>
            </li>
          );
        })}
      </ol>

      <div className={`mt-4 flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between ${closed ? 'border-slate-200 bg-slate-50 dark:border-[#2B293E] dark:bg-white/5' : 'border-teal-200 bg-teal-50/60 dark:border-teal-900/60 dark:bg-teal-950/20'}`}>
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{closed ? 'Status' : 'Next step'}</p>
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{step.title}</p>
          <p className="text-xs text-slate-600 dark:text-slate-300">{step.detail}</p>
        </div>
        {step.action ? (
          <button
            type="button"
            onClick={() => step.action && onAction(step.action.to)}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-lg bg-teal-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 sm:self-center"
          >
            {step.action.label} <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          !closed && candidate.status !== 'JOINED' && (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Hourglass className="h-3.5 w-3.5" aria-hidden="true" /> Waiting, or needs someone with access
            </span>
          )
        )}
      </div>
    </section>
  );
};
