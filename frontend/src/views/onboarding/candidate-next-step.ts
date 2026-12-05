import type { CandidateDetail, CandidateInterview, CandidateStatus } from '../../api/onboarding.api';
import { isLiveInterview } from '../../api/onboarding.api';

/** The steps a candidate goes through, in order, and the stages inside each. */
export const PROGRESS_STEPS: { id: string; label: string; stages: CandidateStatus[] }[] = [
  { id: 'apply', label: 'Application', stages: ['NEW', 'FORM_SENT', 'FORM_SUBMITTED', 'SCREENING', 'ELIGIBLE'] },
  { id: 'interview', label: 'Interview', stages: ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'] },
  { id: 'selected', label: 'Selected', stages: ['SELECTED'] },
  { id: 'offer', label: 'Offer', stages: ['OFFER_SENT'] },
  { id: 'documents', label: 'Documents & letters', stages: ['OFFER_ACCEPTED', 'DOCUMENT_COLLECTION', 'VERIFICATION', 'READY_TO_JOIN'] },
  { id: 'joined', label: 'Joined', stages: ['JOINED'] },
];

const CLOSED_LABELS: Partial<Record<CandidateStatus, string>> = {
  NOT_ELIGIBLE: 'Not eligible',
  REJECTED: 'Rejected',
  OFFER_DECLINED: 'Offer declined',
  WITHDRAWN: 'Withdrawn',
};

/** Where the candidate is: the step reached, and whether the process stopped there. */
export function progressOf(candidate: Pick<CandidateDetail, 'status' | 'interviews' | 'offers'>): { index: number; closed: string | null } {
  const at = PROGRESS_STEPS.findIndex((s) => s.stages.includes(candidate.status));
  if (at >= 0) return { index: at, closed: null };
  // A closed candidate stopped at the furthest step they reached.
  const reached = candidate.status === 'OFFER_DECLINED' || candidate.offers.some((o) => o.status === 'SENT' || o.status === 'DECLINED') ? 3
    : candidate.interviews.some((i) => i.status !== 'CANCELLED') ? 1
    : 0;
  return { index: reached, closed: CLOSED_LABELS[candidate.status] ?? 'Closed' };
}

export type NextAction =
  | { kind: 'tab'; tab: 'form' | 'interviews' | 'documents' }
  | { kind: 'schedule' }
  | { kind: 'feedback' | 'decide'; interview: CandidateInterview }
  | { kind: 'create-offer' }
  | { kind: 'open-offer'; offerId: string }
  | { kind: 'convert' };

export interface NextStep {
  title: string;
  detail: string;
  action?: { label: string; to: NextAction };
}

const OPEN_OFFER = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'];
const OFFER_NEXT: Record<string, { title: string; detail: string }> = {
  DRAFT: { title: 'submit it for approval', detail: 'Open the draft, check the terms, and submit it to the approvers.' },
  PENDING_APPROVAL: { title: 'waiting for approval', detail: 'The approvers see it in their offers list. Once approved, it can be sent.' },
  APPROVED: { title: 'approved, send it', detail: 'Open the offer and send it. The candidate gets the letter and a link to accept or decline.' },
};

/**
 * What to do next for this candidate, in plain words, with the one action that
 * moves them on. `can` is the viewer's permission check: an action they may not
 * take is described but not offered.
 */
export function nextStep(candidate: CandidateDetail, can: (permission: string) => boolean, now = Date.now()): NextStep {
  const name = candidate.fullName.split(' ')[0] || candidate.fullName;
  const live = candidate.interviews.find((i) => isLiveInterview(i.status));
  const undecided = [...candidate.interviews].reverse().find((i) => i.status === 'COMPLETED' && !i.decision);
  const openOffer = candidate.offers.find((o) => OPEN_OFFER.includes(o.status));
  const offerAction = openOffer && { label: `Open offer ${openOffer.offerCode}`, to: { kind: 'open-offer', offerId: openOffer.id } as const };
  const schedule = can('onboarding.interviews.schedule') ? { label: 'Schedule interview', to: { kind: 'schedule' } as const } : undefined;

  if (candidate.archivedAt) return { title: 'Archived', detail: 'Restore the candidate to continue their process.' };

  switch (candidate.status) {
    case 'NEW':
      return { title: 'Send the application form', detail: `Send ${name} the form to collect their details, education and experience.`, action: { label: 'Go to the form', to: { kind: 'tab', tab: 'form' } } };
    case 'FORM_SENT':
      return { title: `Waiting for ${name} to fill in the form`, detail: 'They have the link. You can send it again from the form tab if they lost it.', action: { label: 'View the form', to: { kind: 'tab', tab: 'form' } } };
    case 'FORM_SUBMITTED':
      return { title: 'Review the form and decide eligibility', detail: 'Read what they submitted, then mark them eligible (to interview) or not eligible.', action: { label: 'Review the form', to: { kind: 'tab', tab: 'form' } } };
    case 'SCREENING':
      return {
        title: 'Screen the candidate, then schedule the first interview',
        detail: 'Check their profile (and form, if sent). If they fit, schedule the first round.',
        action: schedule ?? { label: 'Go to the form', to: { kind: 'tab', tab: 'form' } },
      };
    case 'ELIGIBLE':
      return { title: 'Schedule the first interview', detail: 'Pick a time and the panel. Everyone on it gets an invitation.', action: schedule };
    case 'INTERVIEW_SCHEDULED': {
      if (!live) return { title: 'Interview scheduled', detail: 'Open the interviews tab to see the round.', action: { label: 'View interviews', to: { kind: 'tab', tab: 'interviews' } } };
      const round = `Round ${live.roundNumber}${live.roundName ? ` (${live.roundName})` : ''}`;
      if (new Date(live.startsAt).getTime() > now) {
        return { title: `${round} is coming up`, detail: 'Interviewers give feedback once it starts.', action: { label: 'View interviews', to: { kind: 'tab', tab: 'interviews' } } };
      }
      return {
        title: `${round} has started: record feedback`,
        detail: 'Each interviewer rates the candidate and recommends yes or no. Saving feedback marks the interview as held.',
        action: can('onboarding.interviews.feedback') ? { label: 'Give feedback', to: { kind: 'feedback', interview: live } } : undefined,
      };
    }
    case 'INTERVIEW_COMPLETED': {
      if (undecided) {
        const given = undecided.panel.filter((p) => p.submittedAt).length;
        if (given === 0) {
          return {
            title: `Record feedback for round ${undecided.roundNumber}`,
            detail: 'A decision needs at least one interviewer’s feedback.',
            action: can('onboarding.interviews.feedback') ? { label: 'Give feedback', to: { kind: 'feedback', interview: undecided } } : undefined,
          };
        }
        return {
          title: `Decide on round ${undecided.roundNumber}`,
          detail: `${given} of ${undecided.panel.length} interviewers gave feedback. Select the candidate (they move to Selected, ready for an offer), reject them, or hold another round.${can('onboarding.candidates.decide') ? '' : ' Someone allowed to decide on candidates records this.'}`,
          action: can('onboarding.candidates.decide') ? { label: 'Record decision', to: { kind: 'decide', interview: undecided } } : undefined,
        };
      }
      return { title: 'Schedule the next round', detail: 'The last round was passed to another round.', action: schedule };
    }
    case 'SELECTED':
      if (openOffer) {
        const next = OFFER_NEXT[openOffer.status] ?? { title: 'open', detail: 'Open the offer to continue.' };
        return { title: `Offer ${openOffer.offerCode}: ${next.title}`, detail: `${next.detail} Meanwhile you can ask for joining documents.`, action: offerAction };
      }
      return {
        title: 'Prepare the offer',
        detail: `Set the CTC, joining date and terms. It goes for approval, then to the candidate. You can already ask for joining documents.${can('onboarding.offers.manage') ? '' : ' Someone allowed to manage offers creates it.'}`,
        action: can('onboarding.offers.manage') ? { label: 'Create offer', to: { kind: 'create-offer' } } : undefined,
      };
    case 'OFFER_SENT':
      return { title: `Waiting for ${name} to accept the offer`, detail: 'They accept or decline from the link in the email. Meanwhile, ask for documents and prepare the appointment letter and NDA.', action: offerAction ?? { label: 'Go to documents', to: { kind: 'tab', tab: 'documents' } } };
    case 'OFFER_ACCEPTED':
    case 'DOCUMENT_COLLECTION':
      return { title: 'Collect documents and send the joining letters', detail: 'Send the upload link, verify each document, and send the appointment letter and NDA after approval.', action: { label: 'Go to documents', to: { kind: 'tab', tab: 'documents' } } };
    case 'VERIFICATION':
      return { title: 'Verify the uploaded documents', detail: 'Approve or reject each file. Rejected ones go back to the candidate to upload again.', action: { label: 'Go to documents', to: { kind: 'tab', tab: 'documents' } } };
    case 'READY_TO_JOIN':
      return { title: 'Ready to join: create the employee', detail: 'Converting copies their details and verified documents into a new employee record.', action: can('onboarding.candidates.manage') ? { label: 'Convert to employee', to: { kind: 'convert' } } : undefined };
    case 'JOINED':
      return { title: 'Joined', detail: 'The candidate is now an employee.' };
    default:
      return { title: `Closed: ${CLOSED_LABELS[candidate.status] ?? candidate.status}`, detail: 'Nothing more to do. Override the stage if this was a mistake.' };
  }
}
