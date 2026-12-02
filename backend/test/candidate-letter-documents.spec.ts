import { ForbiddenException } from '@nestjs/common';
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import { CandidateLetterDocumentsService } from '@/modules/onboarding/candidate-letter-documents.service';
import { TemplatesService } from '@/modules/documents/templates.service';
import { DocumentPdfService } from '@/modules/documents/document-pdf.service';
import { DocumentDocxService } from '@/modules/documents/document-docx.service';
import { LetterheadsService } from '@/modules/documents/letterheads.service';
import { AuditService } from '@/modules/audit/audit.service';
import { AuthenticatedTenantUser } from '@/common/interfaces/authenticated-user.interface';
import { DocNode } from '@/modules/documents/rich-document';

import { createLetterFixture } from './support/letter-fixture';

describe('Candidate Letter Documents System', () => {
  const prisma = new PrismaClient();
  let service: CandidateLetterDocumentsService;
  let audit: AuditService;
  let templates: TemplatesService;
  let pdf: DocumentPdfService;
  let docx: DocumentDocxService;
  let letterheads: LetterheadsService;

  // Its own workspace and candidate, so the suite never depends on a developer's database.
  let fixture: Awaited<ReturnType<typeof createLetterFixture>>;
  let tenantId = '';
  let harshitCandidateId = '';
  let actor: AuthenticatedTenantUser;
  let approver: AuthenticatedTenantUser;
  const mailed: { to: string; templateCode: string; subject: string }[] = [];
  let permissionsOf: (memberId: string) => string[] = () => ['onboarding.candidates.override'];
  let testTemplateId: string;
  let createdDocId: string;

  beforeAll(async () => {
    await prisma.$connect();
    fixture = await createLetterFixture(prisma);
    tenantId = fixture.tenantId;
    harshitCandidateId = fixture.candidateId;

    // Find an active tenant member to act as the actor
    const member = await prisma.rndtechnosoft_tenant_members.findFirst({
      where: { tenant_id: tenantId, id: fixture.memberId },
      include: { rndtechnosoft_users: true },
    });
    if (!member) throw new Error('Active tenant member not found.');

    actor = {
      userId: member.user_id,
      email: member.rndtechnosoft_users.email,
      displayName: member.rndtechnosoft_users.display_name,
      sessionId: randomUUID(),
      tenantId: member.tenant_id,
      tenantMemberId: member.id,
      roles: ['ADMIN'],
      mustChangePassword: false,
    };
    approver = { ...actor, userId: fixture.approverUserId, tenantMemberId: fixture.approverMemberId, email: (await prisma.rndtechnosoft_users.findUniqueOrThrow({ where: { id: fixture.approverUserId } })).email, displayName: 'Letters Approver' };

    audit = new AuditService(prisma as any);
    pdf = new DocumentPdfService();
    docx = new DocumentDocxService();
    letterheads = new LetterheadsService(prisma as any, audit, { read: async () => Buffer.from('') } as any);
    templates = new TemplatesService(prisma as any, audit, letterheads, pdf);

    const mockMailer = {
      send: async (opts: any) => (mailed.push(opts), {
        recipient: opts.to,
        status: 'SENT',
        duplicate: false,
        error: null,
        sentFrom: 'hr@rndtechnosoft.com',
      }),
    };

    const mockAccess = {
      assertHoldsAll: async () => undefined,
      getMemberPermissions: async (_tenantId: string, memberId: string) => permissionsOf(memberId),
    };

    service = new CandidateLetterDocumentsService(
      prisma as any,
      audit,
      mockAccess as any,
      templates,
      pdf,
      docx,
      letterheads,
      mockMailer as any,
    );

    // Create a test appointment letter template if none exists
    const existing = await prisma.rndtechnosoft_document_templates.findFirst({
      where: { tenant_id: tenantId, template_kind: 'APPOINTMENT_LETTER' },
    });

    if (existing) {
      testTemplateId = existing.id;
    } else {
      const templateId = randomUUID();
      const versionId = randomUUID();
      await prisma.rndtechnosoft_document_templates.create({
        data: {
          id: templateId,
          tenant_id: tenantId,
          template_name: 'Standard Appointment Letter',
          template_kind: 'APPOINTMENT_LETTER',
          rndtechnosoft_document_template_versions: {
            create: {
              id: versionId,
              version_number: 1,
              version_status: 'APPROVED',
              approved_by_tenant_member_id: member.id,
              approved_at: new Date(),
              title: 'Appointment as {{designation}}',
              body: 'Dear {{candidate_name}}, we are pleased to appoint you as {{designation}}.',
              body_document: {
                type: 'doc',
                content: [
                  {
                    type: 'heading',
                    attrs: { level: 1 },
                    content: [{ type: 'text', text: 'Appointment Letter' }],
                  },
                  {
                    type: 'paragraph',
                    content: [
                      { type: 'text', text: 'Dear ' },
                      { type: 'placeholder', attrs: { key: 'candidate_name' } },
                      { type: 'text', text: ' (ID: ' },
                      { type: 'placeholder', attrs: { key: 'candidate_id' } },
                      { type: 'text', text: '), you are appointed as ' },
                      { type: 'placeholder', attrs: { key: 'designation' } },
                      { type: 'text', text: ' in the ' },
                      { type: 'placeholder', attrs: { key: 'department' } },
                      { type: 'text', text: ' department.' },
                    ],
                  },
                ],
              },
              page_size: 'A4',
              margin_top_mm: 20,
              margin_right_mm: 20,
              margin_bottom_mm: 20,
              margin_left_mm: 20,
              show_page_numbers: true,
              created_by_tenant_member_id: member.id,
            },
          },
        },
      });
      testTemplateId = templateId;
    }
  });

  afterAll(async () => {
    if (createdDocId) {
      await prisma.rndtechnosoft_candidate_document_emails.deleteMany({
        where: { tenant_id: tenantId, document_id: createdDocId },
      });
      await prisma.rndtechnosoft_candidate_document_status_history.deleteMany({
        where: { tenant_id: tenantId, document_id: createdDocId },
      });
      await prisma.rndtechnosoft_candidate_document_versions.deleteMany({
        where: { tenant_id: tenantId, document_id: createdDocId },
      });
      await prisma.rndtechnosoft_candidate_documents.deleteMany({
        where: { tenant_id: tenantId, id: createdDocId },
      });
    }
    await fixture?.cleanup();
    await prisma.$disconnect();
  });

  it('never offers or makes a candidate letter from an employee-only template', async () => {
    const exitTemplateId = randomUUID();
    await prisma.rndtechnosoft_document_templates.create({
      data: {
        id: exitTemplateId, tenant_id: tenantId, template_name: 'Exit letter', template_kind: 'OFFBOARDING_LETTER',
        rndtechnosoft_document_template_versions: { create: { id: randomUUID(), version_number: 1, version_status: 'APPROVED', approved_at: new Date(), title: 'Exit', body: 'Bye',
          body_document: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bye {{employee_name}}' }] }] } } },
      },
    });
    expect((await service.listAvailableTemplates(tenantId)).some((t) => t.id === exitTemplateId)).toBe(false);
    await expect(service.generateDocument(tenantId, harshitCandidateId, { templateId: exitTemplateId })).rejects.toThrow(/for employees, not candidates/);
    await prisma.rndtechnosoft_document_template_versions.deleteMany({ where: { template_id: exitTemplateId } });
    await prisma.rndtechnosoft_document_templates.delete({ where: { id: exitTemplateId } });
  });

  it('Requirement 1: lists all available templates dynamically across multiple document kinds', async () => {
    const list = await service.listAvailableTemplates(tenantId);
    expect(Array.isArray(list)).toBe(true);
    expect(list.length).toBeGreaterThan(0);

    // Verify properties
    const sample = list[0];
    expect(sample).toHaveProperty('id');
    expect(sample).toHaveProperty('name');
    expect(sample).toHaveProperty('kind');
    expect(sample).toHaveProperty('kindLabel');
    expect(sample).toHaveProperty('category');
    expect(sample).toHaveProperty('hasWording');
  });

  it('Requirement 2: resolves candidate placeholders and detects missing fields gracefully', async () => {
    const info = await service.getCandidatePlaceholderValues(tenantId, harshitCandidateId);
    expect(info).toHaveProperty('placeholders');
    expect(info).toHaveProperty('missingFields');

    // Harshit Dhodi data verification
    expect(info.placeholders.candidate_name).toBe('Harshit Dhodi');
    expect(info.placeholders.candidate_id).toBe('CAN-2026-243723');
    expect(info.placeholders.candidate_email).toBe('harshit@rndtechnosoft.com');
    expect(info.placeholders.candidate_phone).toBe('1234567890');
    expect(info.placeholders.department).toBe('TECH');
    expect(info.placeholders.designation).toBe('Frontend Developer');
  });

  it('Requirement 2: generates candidate document with replaced placeholders', async () => {
    const generated = await service.generateDocument(tenantId, harshitCandidateId, {
      templateId: testTemplateId,
    });

    expect(generated).toHaveProperty('documentTitle');
    expect(generated).toHaveProperty('document');
    expect(generated.document).toHaveProperty('type', 'doc');

    // Verify document contains Harshit's name in replaced text
    const docString = JSON.stringify(generated.document);
    expect(docString).toContain('Harshit Dhodi');
    expect(docString).toContain('CAN-2026-243723');
  });

  it('Requirement 4: saves the edited document permanently in the database', async () => {
    const generated = await service.generateDocument(tenantId, harshitCandidateId, {
      templateId: testTemplateId,
    });

    // Simulate rich-text edits by user
    const editedDoc: DocNode = JSON.parse(JSON.stringify(generated.document));
    editedDoc.content = [
      {
        type: 'heading',
        attrs: { level: 1 },
        content: [{ type: 'text', text: 'Official Appointment Letter - Harshit Dhodi' }],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Dear Harshit Dhodi, welcome to Rndtechnosoft as Lead Full Stack Engineer. We are thrilled to have you.' },
        ],
      },
    ];

    const saved = await service.saveDocument(
      tenantId,
      harshitCandidateId,
      {
        templateId: generated.templateId,
        templateVersionId: generated.templateVersionId,
        documentTitle: 'Harshit Dhodi - Appointment Letter',
        documentType: generated.documentType,
        document: editedDoc as any,
      },
      actor,
    );

    expect(saved).toHaveProperty('id');
    expect(saved.documentTitle).toBe('Harshit Dhodi - Appointment Letter');
    expect(saved.versionNumber).toBe(1);
    createdDocId = saved.id;

    // Verify persistence in database
    const inDb = await prisma.rndtechnosoft_candidate_documents.findFirst({
      where: { id: createdDocId, tenant_id: tenantId },
    });
    expect(inDb).not.toBeNull();
    expect(inDb?.document_title).toBe('Harshit Dhodi - Appointment Letter');
    expect(inDb?.candidate_id).toBe(harshitCandidateId);
  });

  it('Requirement 4: reopening a saved document loads the latest saved edits, not the template', async () => {
    const retrieved = await service.get(tenantId, harshitCandidateId, createdDocId);
    expect(retrieved.id).toBe(createdDocId);
    expect(retrieved.documentTitle).toBe('Harshit Dhodi - Appointment Letter');

    const docString = JSON.stringify(retrieved.document);
    expect(docString).toContain('Official Appointment Letter - Harshit Dhodi');
    expect(docString).toContain('We are thrilled to have you');
  });

  it('Requirement 4: updating the saved document increments version and preserves history without creating duplicate documents', async () => {
    const updatedDoc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'Official Appointment Letter - Harshit Dhodi (Revised)' }],
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Updated terms: reporting date confirmed.' }],
        },
      ],
    };

    const updated = await service.updateDocument(
      tenantId,
      harshitCandidateId,
      createdDocId,
      {
        documentTitle: 'Harshit Dhodi - Appointment Letter (Revised)',
        document: updatedDoc as any,
        changelogNote: 'Revised appointment letter',
      },
      actor,
    );

    expect(updated.id).toBe(createdDocId); // Same document ID (no duplicate created!)
    expect(updated.versionNumber).toBe(2);

    // Verify version snapshot was created
    const versions = await prisma.rndtechnosoft_candidate_document_versions.findMany({
      where: { document_id: createdDocId, tenant_id: tenantId },
    });
    expect(versions.length).toBeGreaterThanOrEqual(1);

    // Verify doc count for candidate did not increase
    const docs = await service.listForCandidate(tenantId, harshitCandidateId);
    const matches = docs.filter((d) => d.id === createdDocId);
    expect(matches.length).toBe(1);
  });

  it('Requirement 3: duplicate version suppression when saving unchanged content', async () => {
    const current = await service.get(tenantId, harshitCandidateId, createdDocId);
    const versionCountBefore = (await service.listVersions(tenantId, harshitCandidateId, createdDocId)).length;

    // Save identical content without changes
    const updated = await service.updateDocument(
      tenantId,
      harshitCandidateId,
      createdDocId,
      {
        documentTitle: current.documentTitle,
        document: current.document as any,
        expectedVersionNumber: current.versionNumber,
      },
      actor,
    );

    expect(updated.versionNumber).toBe(current.versionNumber); // Not incremented!
    const versionCountAfter = (await service.listVersions(tenantId, harshitCandidateId, createdDocId)).length;
    expect(versionCountAfter).toBe(versionCountBefore);
  });

  it('Requirement 3: optimistic concurrency protection against stale edits', async () => {
    const current = await service.get(tenantId, harshitCandidateId, createdDocId);
    // Provide a stale expectedVersionNumber (e.g. 999)
    await expect(
      service.updateDocument(
        tenantId,
        harshitCandidateId,
        createdDocId,
        {
          documentTitle: 'Conflicting Edit',
          document: { type: 'doc', content: [] } as any,
          expectedVersionNumber: 999,
        },
        actor,
      ),
    ).rejects.toThrow();
  });

  it('Requirement 2: a letter is submitted, then approved or rejected by someone else, with history', async () => {
    const change = (toStatus: string, by: AuthenticatedTenantUser, reason?: string) =>
      service.changeStatus(tenantId, harshitCandidateId, createdDocId, { toStatus, reason }, by);

    // A draft can't skip approval.
    await expect(change('APPROVED', actor)).rejects.toThrow(/Invalid status transition/);
    expect((await change('IN_REVIEW', actor, 'Please review')).currentStatus).toBe('IN_REVIEW');

    // Whoever submitted it can't approve it.
    await expect(change('APPROVED', actor)).rejects.toThrow(/someone else has to approve/);
    // Rejecting takes a reason.
    await expect(change('REJECTED', approver)).rejects.toThrow(/reason is required/);
    expect((await change('REJECTED', approver, 'Salary expectations mismatch')).currentStatus).toBe('REJECTED');

    const history = await service.getStatusHistory(tenantId, harshitCandidateId, createdDocId);
    expect(history.map((h: { toStatus: string }) => h.toStatus).slice(0, 2)).toEqual(['REJECTED', 'IN_REVIEW']);
    expect(history[0].reason).toBe('Salary expectations mismatch');
  });

  it('Requirement 2b: editing an approved letter sends it back for approval; a sent letter is withdrawn before it is edited', async () => {
    const extra = await prisma.rndtechnosoft_candidate_documents.findFirstOrThrow({ where: { tenant_id: tenantId, candidate_id: harshitCandidateId, document_type: 'NDA' } });
    const change = (toStatus: string, by: AuthenticatedTenantUser) => service.changeStatus(tenantId, harshitCandidateId, extra.id, { toStatus }, by);
    const edit = (text: string) =>
      service.updateDocument(tenantId, harshitCandidateId, extra.id, { documentTitle: extra.document_title, document: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } }, actor);

    // Not approved yet: it can't be emailed.
    await expect(service.sendEmail(tenantId, harshitCandidateId, extra.id, { recipientEmail: 'harshit@rndtechnosoft.com', subject: 'NDA', bodyHtml: '<p>NDA</p>' } as any, actor)).rejects.toThrow(/Submit this letter for approval/);

    permissionsOf = () => ['onboarding.offers.approve', 'onboarding.documents.manage'];
    mailed.length = 0;
    await change('IN_REVIEW', actor);
    // Approvers are told, and see it in their list; whoever submitted it does not.
    expect(mailed.map((m) => [m.templateCode, m.to])).toEqual([['LETTER_APPROVAL_REQUEST', approver.email]]);
    expect((await service.lettersAwaitingApprovalBy(tenantId, fixture.approverMemberId)).map((l: { id: string }) => l.id)).toContain(extra.id);
    expect((await service.lettersAwaitingApprovalBy(tenantId, fixture.memberId)).map((l: { id: string }) => l.id)).not.toContain(extra.id);
    permissionsOf = () => ['onboarding.view'];
    expect(await service.lettersAwaitingApprovalBy(tenantId, fixture.approverMemberId)).toEqual([]);

    mailed.length = 0;
    await change('APPROVED', approver);
    // The submitter hears it was approved; it leaves the approver's list.
    expect(mailed.map((m) => [m.templateCode, m.to])).toEqual([['LETTER_APPROVAL_OUTCOME', actor.email]]);
    expect(mailed[0].subject).toMatch(/^Letter approved/);
    permissionsOf = () => ['onboarding.offers.approve', 'onboarding.documents.manage'];
    expect((await service.lettersAwaitingApprovalBy(tenantId, fixture.approverMemberId)).map((l: { id: string }) => l.id)).not.toContain(extra.id);
    expect((await edit('A changed clause')).documentStatus).toBe('DRAFT');

    await change('IN_REVIEW', actor);
    await change('APPROVED', approver);
    await change('SENT', actor);
    await expect(edit('Another change')).rejects.toThrow(/Withdraw it first/);
  });

  it('Requirement 3: non-destructive version restoration creates a new version', async () => {
    const versions = await service.listVersions(tenantId, harshitCandidateId, createdDocId);
    expect(versions.length).toBeGreaterThanOrEqual(1);

    const oldest = versions[versions.length - 1]; // Version 1
    const restoreResult = await service.restoreVersion(
      tenantId,
      harshitCandidateId,
      createdDocId,
      oldest.id,
      actor,
      { note: 'Restoring back to initial appointment draft' },
    );

    expect(restoreResult.versionNumber).toBeGreaterThan(oldest.versionNumber);
    // Historical version remains intact
    const historicalVer = await service.getVersion(tenantId, harshitCandidateId, createdDocId, oldest.id);
    expect(historicalVer.id).toBe(oldest.id);
  });

  it('Requirement 5 & 6: email templates management and dynamic placeholder preview', async () => {
    // Ensure default email templates exist
    await service.ensureDefaultEmailTemplates(tenantId);
    const emailTemplates = await service.listEmailTemplates(tenantId);
    expect(emailTemplates.length).toBeGreaterThan(0);

    const offerEmailTpl = emailTemplates.find((t) => t.document_kind === 'OFFER_LETTER') || emailTemplates[0];
    expect(offerEmailTpl).toBeDefined();

    // Dynamic preview resolves candidate and document tokens
    const preview = await service.previewEmail(
      tenantId,
      harshitCandidateId,
      createdDocId,
      { templateId: offerEmailTpl.id },
    );

    expect(preview.subject).toContain('Harshit Dhodi');
    expect(preview.bodyHtml).toContain('Harshit Dhodi');
    expect(preview.recipientEmail).toBe('harshit@rndtechnosoft.com');
    expect(preview.unresolvedPlaceholders).toEqual([]);
    expect(preview.hasUnresolvedPlaceholders).toBe(false);
  });

  it('Requirement 4: sending email attaches PDF snapshot and records delivery audit', async () => {
    // Put document into APPROVED status so sending is permitted
    await service.changeStatus(tenantId, harshitCandidateId, createdDocId, { toStatus: 'DRAFT', reason: 'Reset for sending test' }, actor);
    await service.changeStatus(tenantId, harshitCandidateId, createdDocId, { toStatus: 'IN_REVIEW' }, actor);
    await service.changeStatus(tenantId, harshitCandidateId, createdDocId, { toStatus: 'APPROVED', reason: 'Approved for sending' }, approver);

    const emailTemplates = await service.listEmailTemplates(tenantId);
    const tpl = emailTemplates[0];

    // Ensure preview yields valid version ID and sendEmail succeeds with it
    const emailPreview = await service.previewEmail(tenantId, harshitCandidateId, createdDocId);
    expect(emailPreview.versionId).toBeDefined();

    const sendResult = await service.sendEmail(
      tenantId,
      harshitCandidateId,
      createdDocId,
      {
        emailTemplateId: tpl.id,
        recipientEmail: 'harshit@rndtechnosoft.com',
        subject: 'Your Official Letter',
        bodyHtml: '<p>Dear Harshit Dhodi, please find your letter attached.</p>',
        versionId: emailPreview.versionId,
      },
      actor,
    );

    expect(sendResult).toHaveProperty('emailId');
    expect(sendResult.deliveryStatus).toBe('SENT');
    expect(sendResult.documentStatus).toBe('SENT');
    expect(sendResult.attachmentFilename).toContain('.pdf');

    // Verify email history
    const emailHistory = await service.listEmails(tenantId, harshitCandidateId, createdDocId);
    expect(emailHistory.length).toBeGreaterThanOrEqual(1);
    expect(emailHistory[0].id).toBe(sendResult.emailId);
    expect(emailHistory[0].recipientEmail).toBe('harshit@rndtechnosoft.com');
  });

  it('Requirement 5: exports real Microsoft Word .docx file with valid Word header', async () => {
    const result = await service.exportDocx(tenantId, harshitCandidateId, createdDocId);
    expect(result).toHaveProperty('bytes');
    expect(result).toHaveProperty('filename');
    expect(result.filename).toContain('Harshit_Dhodi');
    expect(result.filename.endsWith('.docx')).toBe(true);

    // Valid DOCX is a zip archive starting with PK\x03\x04
    expect(result.bytes.length).toBeGreaterThan(100);
    expect(result.bytes[0]).toBe(0x50); // 'P'
    expect(result.bytes[1]).toBe(0x4b); // 'K'
    expect(result.bytes[2]).toBe(0x03);
    expect(result.bytes[3]).toBe(0x04);
  });

  it('Requirement 5: exports high-fidelity PDF with %PDF header', async () => {
    const result = await service.exportPdf(tenantId, harshitCandidateId, createdDocId);
    expect(result).toHaveProperty('bytes');
    expect(result).toHaveProperty('filename');
    expect(result.filename).toContain('Harshit_Dhodi');
    expect(result.filename.endsWith('.pdf')).toBe(true);

    // Valid PDF starts with %PDF-
    const header = result.bytes.subarray(0, 5).toString('ascii');
    expect(header).toBe('%PDF-');
  });

  it('Requirement 6: candidate existing offers remain intact and untouched', async () => {
    const offers = await prisma.rndtechnosoft_offers.findMany({
      where: { candidate_id: harshitCandidateId, tenant_id: tenantId },
      orderBy: { offer_code: 'asc' },
    });

    expect(offers.length).toBe(2);

    const offer316 = offers.find((o) => o.offer_code === 'OFR-2026-316053');
    expect(offer316).toBeDefined();
    expect(offer316?.offer_status).toBe('WITHDRAWN');

    const offer504 = offers.find((o) => o.offer_code === 'OFR-2026-504320');
    expect(offer504).toBeDefined();
    expect(offer504?.offer_status).toBe('EXPIRED');
  });

  it('installs the standard offer, appointment and NDA letters once, with their variables filled from the latest offer and changeable', async () => {
    const first = await service.installStandardTemplates(tenantId, actor);
    expect(first.created.length + first.skipped.length).toBe(3);
    const again = await service.installStandardTemplates(tenantId, actor);
    expect(again).toEqual({ created: [], skipped: ['Offer Letter', 'Letter of Appointment', 'Employee NDA'] });

    // The latest offer's pay lines become the Annexure A figures.
    const latest = await prisma.rndtechnosoft_offers.findFirstOrThrow({ where: { tenant_id: tenantId, candidate_id: harshitCandidateId }, orderBy: { created_at: 'desc' } });
    await prisma.rndtechnosoft_offers.update({ where: { id: latest.id }, data: { work_location: 'Vapi', probation_months: 6 } });
    await prisma.rndtechnosoft_offer_components.createMany({
      data: [['Basic Salary', '156000'], ['House Rent Allowance', '58320'], ['Employer PF', '18720'], ['Professional Tax', '2400']].map(([label, amount], i) => ({
        id: randomUUID(), tenant_id: tenantId, offer_id: latest.id, component_label: label, annual_amount: amount, sort_order: i,
      })),
    });

    const offerTemplate = await prisma.rndtechnosoft_document_templates.findFirstOrThrow({ where: { tenant_id: tenantId, template_kind: 'OFFER_LETTER', template_name: 'Offer Letter' } });
    // Added templates start as drafts: no letter is made from wording nobody approved.
    const installed = await prisma.rndtechnosoft_document_templates.findMany({ where: { tenant_id: tenantId, template_name: { in: ['Offer Letter', 'Letter of Appointment', 'Employee NDA'] } } });
    const listed = await service.listAvailableTemplates(tenantId);
    for (const tpl of installed) {
      if (first.created.some((c) => c.id === tpl.id)) {
        expect(listed.find((t) => t.id === tpl.id)?.isApproved).toBe(false);
        await expect(service.generateDocument(tenantId, harshitCandidateId, { templateId: tpl.id })).rejects.toThrow(/no approved wording/);
        await templates.approveDraft(tenantId, tpl.id, actor);
      }
    }
    expect((await service.listAvailableTemplates(tenantId)).filter((t) => installed.some((i) => i.id === t.id)).every((t) => t.isApproved)).toBe(true);
    const info = await service.getCandidatePlaceholders(tenantId, harshitCandidateId, offerTemplate.id);
    const field = (key: string) => info.templateFields?.find((f) => f.key === key)?.value;
    expect(field('first_name')).toBe('Harshit');
    expect(field('basic_salary')).toBe('13,000');
    expect(field('hra')).toBe('4,860');
    expect(field('pf_employer')).toBe('1,560');
    expect(field('pt')).toBe('200');
    expect(field('probation_period')).toBe('6 months');
    expect(field('work_location')).toBe('Vapi');
    // Nothing provides the notice period: it is offered empty, never guessed.
    expect(field('notice_period')).toBe('');
    await expect(service.getCandidatePlaceholders(tenantId, harshitCandidateId, randomUUID())).rejects.toThrow('Document template not found.');

    // Changed values win; unknown keys, non-text and prototype keys are ignored.
    const generated = await service.generateDocument(tenantId, harshitCandidateId, {
      templateId: offerTemplate.id,
      customValues: JSON.parse('{"notice_period":"2 months","signatory_name":"Ravi Shah","__proto__":"x","nope":"y","designation":5}'),
    });
    const text = JSON.stringify(generated.document);
    expect(text).toContain('2 months');
    expect(text).toContain('Ravi Shah');
    expect(text).toContain('13,000');
    expect(text).not.toMatch(/\{\{/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    await expect(service.generateDocument(tenantId, harshitCandidateId, { templateId: offerTemplate.id, customValues: { special_terms: 'x'.repeat(2001) } })).rejects.toThrow(/too long/);

    for (const name of ['Letter of Appointment', 'Employee NDA']) {
      const tpl = await prisma.rndtechnosoft_document_templates.findFirstOrThrow({ where: { tenant_id: tenantId, template_name: name } });
      const doc = await service.generateDocument(tenantId, harshitCandidateId, { templateId: tpl.id });
      expect(JSON.stringify(doc.document)).toContain('Harshit');
    }
  });

  it('refuses to add the standard letters without permission to manage templates', async () => {
    const denying = { assertHoldsAll: async () => { throw new ForbiddenException('no'); } };
    const strict = new CandidateLetterDocumentsService(prisma as any, audit, denying as any, templates, pdf, docx, letterheads, {} as any);
    await expect(strict.installStandardTemplates(tenantId, actor)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('Tenant Isolation: cannot read or update candidate document from another tenant', async () => {
    const otherTenantId = randomUUID();
    await expect(
      service.get(otherTenantId, harshitCandidateId, createdDocId),
    ).rejects.toThrow();
  });
});
