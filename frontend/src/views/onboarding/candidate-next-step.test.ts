import { describe, expect, it } from 'vitest';
import type { CandidateDetail, CandidateInterview } from '../../api/onboarding.api';
import { nextStep, progressOf } from './candidate-next-step';

const all = () => true;
const none = () => false;
const round = (over: Partial<CandidateInterview> = {}): CandidateInterview => ({
  id: 'i1', roundNumber: 1, roundName: null, interviewType: 'ONLINE', startsAt: '2026-11-01T05:00:00Z', durationMinutes: 45, timezone: 'Asia/Kolkata',
  location: null, meetingLink: null, instructions: null, status: 'COMPLETED', cancelReason: null, decision: null, decisionNotes: null, decidedBy: null,
  decidedAt: null, isMine: false, panel: [{ memberId: 'm1', name: 'Ravi', rating: null, recommendation: null, notes: null, submittedAt: null }], ...over,
});
const candidate = (over: Partial<CandidateDetail>): CandidateDetail => ({
  id: 'c1', candidateCode: 'CAN-1', fullName: 'Priya Rao', email: 'p@x.test', phone: null, appliedPosition: 'Engineer', departmentId: null, departmentName: null,
  hiringSource: null, expectedSalary: null, experienceYears: null, expectedJoiningDate: null, recruiterMemberId: null, recruiterName: null, status: 'NEW',
  archivedAt: null, createdAt: '', updatedAt: '', designationId: null, designationName: null, employmentTypeId: null, employmentTypeName: null, address: null,
  notes: null, employeeId: null, manualMoves: [], timeline: [], interviews: [], offers: [], ...over,
});
const offer = (status: 'DRAFT' | 'PENDING_APPROVAL' | 'SENT') => ({ id: 'o1', offerCode: 'OFR-1', status, jobTitle: 'Engineer', annualCtc: '600000', joiningDate: '2026-12-01', updatedAt: '' });

describe('the next step for a candidate', () => {
  it('walks the interview: feedback first, then the decision, each only for who may do it', () => {
    const held = candidate({ status: 'INTERVIEW_COMPLETED', interviews: [round()] });
    expect(nextStep(held, all).action?.to.kind).toBe('feedback');

    const withFeedback = candidate({ status: 'INTERVIEW_COMPLETED', interviews: [round({ panel: [{ memberId: 'm1', name: 'Ravi', rating: 4, recommendation: 'YES', notes: null, submittedAt: '2026-11-01T06:00:00Z' }] })] });
    expect(nextStep(withFeedback, all)).toMatchObject({ title: 'Decide on round 1', action: { label: 'Record decision' } });
    expect(nextStep(withFeedback, none).action).toBeUndefined();

    const advanced = candidate({ status: 'INTERVIEW_COMPLETED', interviews: [round({ status: 'PASSED', decision: 'ADVANCE' })] });
    expect(nextStep(advanced, all).action?.to.kind).toBe('schedule');
  });

  it('after selection, creates the offer, then follows the open one', () => {
    expect(nextStep(candidate({ status: 'SELECTED' }), all).action?.to.kind).toBe('create-offer');
    expect(nextStep(candidate({ status: 'SELECTED', offers: [offer('PENDING_APPROVAL')] }), all)).toMatchObject({
      title: 'Offer OFR-1: waiting for approval', action: { to: { kind: 'open-offer', offerId: 'o1' } },
    });
    expect(nextStep(candidate({ status: 'OFFER_SENT', offers: [offer('SENT')] }), all).title).toBe('Waiting for Priya to accept the offer');
  });

  it('places the candidate on the progress steps, and where a closed one stopped', () => {
    expect(progressOf(candidate({ status: 'ELIGIBLE' }))).toEqual({ index: 0, closed: null });
    expect(progressOf(candidate({ status: 'SELECTED' }))).toEqual({ index: 2, closed: null });
    expect(progressOf(candidate({ status: 'REJECTED', interviews: [round({ status: 'FAILED', decision: 'REJECT' })] }))).toEqual({ index: 1, closed: 'Rejected' });
    expect(progressOf(candidate({ status: 'OFFER_DECLINED', offers: [offer('SENT')] }))).toEqual({ index: 3, closed: 'Offer declined' });
  });
});
