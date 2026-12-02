import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomInt, randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { AuditService } from '@/modules/audit/audit.service';
import { AccessService } from '@/common/access/access.service';
import { AuthenticatedTenantUser } from '@/common/interfaces/authenticated-user.interface';
import { TemplatesService } from '@/modules/documents/templates.service';
import { DocumentPdfService, LetterPdf, PageMargins, PdfLayout, uniformMargins } from '@/modules/documents/document-pdf.service';
import { DocumentDocxService } from '@/modules/documents/document-docx.service';
import { LetterheadsService } from '@/modules/documents/letterheads.service';
import { OnboardingMailerService, escapeHtml } from './onboarding-mailer.service';
import {
  formatInr,
  formatLetterDate,
  HR_COMMON_PLACEHOLDERS,
  salaryPlaceholders,
  PLACEHOLDERS,
  TemplateKind,
} from '@/modules/documents/document-templates';
import {
  defaultDocument,
  DocNode,
  documentText,
  fillDocument,
  legacyDocument,
  parseDocument,
} from '@/modules/documents/rich-document';
import {
  ChangeDocumentStatusDto,
  CreateEmailTemplateDto,
  GenerateCandidateDocumentDto,
  ListAllDocumentsQueryDto,
  RestoreDocumentVersionDto,
  SaveCandidateDocumentDto,
  SendCandidateDocumentEmailDto,
  UpdateCandidateDocumentDto,
  UpdateEmailTemplateDto,
} from './dto/onboarding.dto';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KIND_DISPLAY_NAMES: Record<string, string> = {
  OFFER_LETTER: 'Offer Letter',
  APPOINTMENT_LETTER: 'Appointment Letter',
  EMPLOYMENT_CONTRACT: 'Employment Contract',
  EMPLOYMENT_AGREEMENT: 'Employment Agreement',
  JOINING_LETTER: 'Joining Letter',
  WELCOME_LETTER: 'Welcome Letter',
  NDA: 'NDA / Confidentiality Agreement',
  SALARY_REVISION: 'Salary Revision Letter',
  EXPERIENCE_LETTER: 'Experience Letter',
  RELIEVING_LETTER: 'Relieving Letter',
  CERTIFICATE: 'Certificate',
  CUSTOM_HR: 'Custom HR Document',
  QUOTATION: 'Quotation',
  APPRAISAL_LETTER: 'Appraisal Letter',
};

/**
 * A letter is drafted, submitted for approval (IN_REVIEW), approved or sent
 * back by someone other than whoever submitted it, and only then sent.
 */
export const VALID_STATUS_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['IN_REVIEW', 'WITHDRAWN'],
  IN_REVIEW: ['DRAFT', 'APPROVED', 'REJECTED', 'WITHDRAWN'],
  APPROVED: ['SENT', 'DRAFT', 'WITHDRAWN'],
  SENT: ['DELIVERED', 'VIEWED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'WITHDRAWN'],
  DELIVERED: ['VIEWED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'WITHDRAWN'],
  VIEWED: ['ACCEPTED', 'REJECTED', 'EXPIRED', 'WITHDRAWN'],
  ACCEPTED: ['WITHDRAWN'],
  REJECTED: ['DRAFT'],
  EXPIRED: ['DRAFT', 'WITHDRAWN'],
  WITHDRAWN: ['DRAFT'],
};

/** Statuses a letter reaches once it has gone to the candidate. */
const SENT_STATUSES = ['SENT', 'DELIVERED', 'VIEWED', 'ACCEPTED'];
/** Statuses whose approval (or pending review) an edit cancels. */
/** Template kinds made from an employee's or a client's records, never offered as a candidate's letter. */
const NOT_CANDIDATE_LETTERS = ['QUOTATION', 'APPRAISAL_LETTER', 'SALARY_REVISION', 'OFFBOARDING_LETTER', 'EXPERIENCE_LETTER', 'RELIEVING_LETTER'] as const;
const APPROVAL_VOIDED_BY_EDIT = ['IN_REVIEW', 'APPROVED'];
/** Who may approve a letter: the same people who approve offers. */
const LETTER_APPROVE_PERMISSION = 'onboarding.offers.approve';

/** A sent letter is a record of what the candidate received; it is withdrawn before it changes. */
function assertEditable(status: string) {
  if (SENT_STATUSES.includes(status)) {
    throw new ConflictException('This letter has already been sent to the candidate. Withdraw it first, then edit it and submit it for approval again.');
  }
}

export function sanitizeFilename(name: string): string {
  return name.trim().replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_{2,}/g, '_');
}

export function stripHtml(html: string): string {
  return html.replace(/<[^>]*>?/gm, ' ').replace(/\s+/g, ' ').trim();
}

@Injectable()
export class CandidateLetterDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly templates: TemplatesService,
    private readonly pdf: DocumentPdfService,
    private readonly docx: DocumentDocxService,
    private readonly letterheads: LetterheadsService,
    private readonly onboardingMailer: OnboardingMailerService,
  ) {}

  /**
   * Helper to compute a SHA-256 digest of document content and layout to prevent duplicate versions.
   */
  private computeContentHash(doc: unknown, title: string, layout: unknown): string {
    return createHash('sha256')
      .update(JSON.stringify({ doc, title: title.trim(), layout }))
      .digest('hex');
  }

  /**
   * List all available document templates in the workspace for onboarding document generation.
   * Dynamically loads from the database and template management system.
   */
  async listAvailableTemplates(tenantId: string) {
    const rows = await this.prisma.rndtechnosoft_document_templates.findMany({
      // Letters to candidates only: quotations belong to CRM, appraisal and salary letters to employees, and exit
      // letters to offboarding; none of them fills from a candidate.
      where: { tenant_id: tenantId, is_archived: false, template_kind: { notIn: [...NOT_CANDIDATE_LETTERS] } },
      orderBy: [{ template_kind: 'asc' }, { template_name: 'asc' }],
      take: 200,
      include: {
        rndtechnosoft_document_template_versions: {
          // Letters use only wording approved in Settings, never a draft in progress.
          where: { version_status: 'APPROVED' },
          orderBy: { version_number: 'desc' },
          take: 1,
          select: {
            id: true,
            version_number: true,
            version_status: true,
            title: true,
            letterhead_id: true,
            page_size: true,
            margin_top_mm: true,
            margin_right_mm: true,
            margin_bottom_mm: true,
            margin_left_mm: true,
            show_page_numbers: true,
            approved_at: true,
          },
        },
      },
    });

    return rows.map((tpl) => {
      const latestVer = tpl.rndtechnosoft_document_template_versions[0] ?? null;
      return {
        id: tpl.id,
        name: tpl.template_name,
        kind: tpl.template_kind,
        kindLabel: KIND_DISPLAY_NAMES[tpl.template_kind] ?? tpl.template_kind.replace(/_/g, ' '),
        category: 'EMPLOYMENT_LETTERS',
        hasVersion: Boolean(latestVer),
        hasWording: Boolean(latestVer),
        latestVersionId: latestVer?.id ?? null,
        latestVersionNumber: latestVer?.version_number ?? null,
        isApproved: latestVer?.version_status === 'APPROVED',
        defaultEmailTemplateId: tpl.default_email_template_id,
        layout: latestVer
          ? {
              letterheadId: latestVer.letterhead_id,
              pageSize: latestVer.page_size,
              marginsMm: {
                top: latestVer.margin_top_mm,
                right: latestVer.margin_right_mm,
                bottom: latestVer.margin_bottom_mm,
                left: latestVer.margin_left_mm,
              },
              showPageNumbers: latestVer.show_page_numbers,
            }
          : null,
      };
    });
  }

  /**
   * Adds the standard onboarding letters (offer, appointment, NDA) as templates,
   * skipping any this workspace already has under the same name. They start from
   * the standard wording and the letterhead the workspace already uses, and are
   * then edited like any other template.
   */
  async installStandardTemplates(tenantId: string, actor: AuthenticatedTenantUser) {
    // It creates templates, so it needs the template permission too, never less than Settings asks for.
    await this.access.assertHoldsAll(tenantId, actor.tenantMemberId, ['documents.templates.manage'], 'Adding letter templates needs permission to manage document templates.');
    const wanted: { kind: TemplateKind; name: string }[] = [
      { kind: 'OFFER_LETTER', name: 'Offer Letter' },
      { kind: 'APPOINTMENT_LETTER', name: 'Letter of Appointment' },
      { kind: 'NDA', name: 'Employee NDA' },
    ];
    const [existing, usedLetterhead, letterheads] = await Promise.all([
      this.prisma.rndtechnosoft_document_templates.findMany({
        where: { tenant_id: tenantId, OR: wanted.map((w) => ({ template_kind: w.kind, template_name: w.name })) },
        select: { template_kind: true, template_name: true },
      }),
      this.prisma.rndtechnosoft_document_template_versions.findFirst({
        where: { tenant_id: tenantId, letterhead_id: { not: null } },
        orderBy: { created_at: 'desc' },
        select: { letterhead_id: true },
      }),
      this.prisma.rndtechnosoft_letterheads.findMany({ where: { tenant_id: tenantId }, select: { id: true }, take: 2 }),
    ]);
    const letterheadId = usedLetterhead?.letterhead_id ?? (letterheads.length === 1 ? letterheads[0].id : null);
    const has = new Set(existing.map((t) => `${t.template_kind}:${t.template_name}`));

    const created: { id: string; kind: string; name: string }[] = [];
    const skipped: string[] = [];
    for (const w of wanted) {
      if (has.has(`${w.kind}:${w.name}`)) {
        skipped.push(w.name);
        continue;
      }
      const template = await this.templates.create(tenantId, { kind: w.kind, name: w.name, letterheadId }, actor);
      created.push({ id: template.id, kind: w.kind, name: w.name });
    }
    await this.audit.log({
      tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId,
      actionCode: 'STANDARD_LETTER_TEMPLATES_ADDED', entityType: 'DOCUMENT_TEMPLATE', entityId: created[0]?.id ?? tenantId,
      metadata: { created: created.map((c) => c.name), skipped },
    });
    return { created, skipped };
  }

  /**
   * Every value a candidate letter can use, from the candidate, their latest
   * offer (pay lines included) and the company profile. With a template, also
   * the variables that template uses, so they can be checked and changed before
   * the letter is generated. Values nothing provides are left empty, never guessed.
   */
  async getCandidatePlaceholders(tenantId: string, candidateId: string, templateId?: string) {
    if (!UUID_REGEX.test(candidateId)) throw new NotFoundException('Candidate not found.');
    if (templateId !== undefined && !UUID_REGEX.test(templateId)) throw new BadRequestException('Invalid template ID.');

    const [candidate, tenant, settingsRow, template] = await Promise.all([
      this.prisma.rndtechnosoft_candidates.findFirst({
        where: { tenant_id: tenantId, id: candidateId },
        include: {
          rndtechnosoft_departments: { select: { department_name: true } },
          rndtechnosoft_designations: { select: { designation_name: true } },
          rndtechnosoft_employment_types: { select: { employment_type_name: true } },
          recruiter: { select: { rndtechnosoft_users: { select: { display_name: true, email: true } } } },
          rndtechnosoft_offers: {
            orderBy: { created_at: 'desc' },
            take: 1,
            select: {
              offer_code: true,
              annual_ctc: true,
              joining_date: true,
              job_title: true,
              work_location: true,
              probation_months: true,
              expires_on: true,
              special_terms: true,
              reporting_manager_employee_id: true,
              rndtechnosoft_offer_components: { orderBy: { sort_order: 'asc' }, select: { component_label: true, annual_amount: true } },
            },
          },
        },
      }),
      this.prisma.rndtechnosoft_tenants.findUnique({ where: { id: tenantId }, select: { display_name: true, legal_name: true } }),
      this.prisma.rndtechnosoft_tenant_settings.findUnique({ where: { tenant_id: tenantId }, select: { settings: true } }),
      templateId
        ? this.prisma.rndtechnosoft_document_templates.findFirst({
            where: { tenant_id: tenantId, id: templateId, is_archived: false },
            select: { template_kind: true, rndtechnosoft_document_template_versions: { where: { version_status: 'APPROVED' }, orderBy: { version_number: 'desc' }, take: 1, select: { title: true, body: true, body_document: true } } },
          })
        : null,
    ]);
    if (!candidate) throw new NotFoundException('Candidate not found.');
    if (templateId && !template) throw new NotFoundException('Document template not found.');

    const offer = candidate.rndtechnosoft_offers[0] ?? null;
    const manager = offer?.reporting_manager_employee_id
      ? await this.prisma.rndtechnosoft_employees.findFirst({ where: { tenant_id: tenantId, id: offer.reporting_manager_employee_id }, select: { first_name: true, last_name: true } })
      : null;
    const settings = settingsRow?.settings && typeof settingsRow.settings === 'object' && !Array.isArray(settingsRow.settings) ? (settingsRow.settings as Record<string, unknown>) : {};
    const profile = settings.profile && typeof settings.profile === 'object' && !Array.isArray(settings.profile) ? (settings.profile as Record<string, unknown>) : {};
    const profileText = (key: string) => (typeof profile[key] === 'string' && (profile[key] as string).trim() ? (profile[key] as string).trim() : null);

    const salaryValue = offer?.annual_ctc ? formatInr(offer.annual_ctc) : candidate.expected_salary ? formatInr(candidate.expected_salary) : null;
    const joiningDate = offer?.joining_date ? formatLetterDate(offer.joining_date) : candidate.expected_joining_date ? formatLetterDate(candidate.expected_joining_date) : null;
    const designation = offer?.job_title || candidate.rndtechnosoft_designations?.designation_name || candidate.applied_position || null;
    const companyName = profileText('company_name') || tenant?.display_name || tenant?.legal_name || 'Company';
    const recruiterName = candidate.recruiter?.rndtechnosoft_users?.display_name || candidate.recruiter?.rndtechnosoft_users?.email || null;
    const today = formatLetterDate(new Date());
    const experience = candidate.experience_years ? String(candidate.experience_years) : null;
    const salaryTable = salaryPlaceholders(
      (offer?.rndtechnosoft_offer_components ?? []).map((c) => ({ label: c.component_label, annualAmount: c.annual_amount })),
      offer?.annual_ctc ?? null,
    );

    const values: Record<string, string | null> = {
      candidate_name: candidate.full_name,
      employee_name: candidate.full_name,
      first_name: candidate.full_name.trim().split(/\s+/)[0] || candidate.full_name,
      candidate_email: candidate.email,
      email: candidate.email,
      candidate_phone: candidate.phone,
      phone: candidate.phone,
      candidate_address: candidate.address,
      address: candidate.address,
      candidate_code: candidate.candidate_code,
      candidate_id: candidate.candidate_code,
      employee_code: candidate.candidate_code,
      job_title: designation,
      designation,
      department: candidate.rndtechnosoft_departments?.department_name || null,
      employment_type: candidate.rndtechnosoft_employment_types?.employment_type_name || null,
      joining_date: joiningDate,
      expected_joining_date: candidate.expected_joining_date ? formatLetterDate(candidate.expected_joining_date) : null,
      annual_salary: salaryValue,
      salary: salaryValue,
      expected_salary: candidate.expected_salary ? formatInr(candidate.expected_salary) : null,
      experience_years: experience,
      experience: experience ? `${experience} years` : null,
      hiring_source: candidate.hiring_source,
      recruiter_name: recruiterName,
      recruiter: recruiterName,
      work_location: offer?.work_location || null,
      reporting_manager: manager ? [manager.first_name, manager.last_name].filter(Boolean).join(' ') : null,
      probation_period: offer?.probation_months ? `${offer.probation_months} month${offer.probation_months === 1 ? '' : 's'}` : null,
      offer_reference: offer?.offer_code ?? null,
      offer_expiry_date: offer?.expires_on ? formatLetterDate(offer.expires_on) : null,
      special_terms: offer?.special_terms || null,
      company_name: companyName,
      company_address: profileText('company_address'),
      company_phone: profileText('company_phone') ?? profileText('primary_contact_phone'),
      company_email: profileText('company_email') ?? profileText('primary_contact_email'),
      company_website: profileText('website_url'),
      signatory_name: profileText('primary_contact_name'),
      signatory_designation: null,
      notice_period: null,
      acceptance_days: null,
      today,
      date: today,
      current_date: today,
      ...salaryTable,
    };

    const missingFields: { key: string; label: string; current: string | null }[] = [];
    for (const [k, lbl] of [
      ['designation', 'Designation / Job Title'],
      ['department', 'Department'],
      ['joining_date', 'Expected Joining Date'],
      ['annual_salary', 'Annual Compensation / CTC'],
    ] as const) {
      if (!values[k]) missingFields.push({ key: k, label: lbl, current: null });
    }

    // The variables the chosen template uses, in the order they first appear, each with its current value.
    const describe = new Map(HR_COMMON_PLACEHOLDERS.map((p) => [p.key, p.description]));
    const version = template?.rndtechnosoft_document_template_versions[0];
    const templateFields = version
      ? [...new Set([...JSON.stringify(version.body_document ?? '').concat(version.title, version.body).matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}|"key":"([A-Za-z0-9_]+)"/g)].map((m) => m[1] ?? m[2]))]
          .filter((key) => describe.has(key))
          .map((key) => ({ key, label: describe.get(key) as string, value: values[key] ?? '' }))
      : undefined;

    return {
      candidate: {
        id: candidate.id,
        code: candidate.candidate_code,
        fullName: candidate.full_name,
        email: candidate.email,
        phone: candidate.phone,
        status: candidate.candidate_status,
      },
      resolvedPlaceholders: values,
      placeholders: values,
      missingFields,
      supportedPlaceholders: HR_COMMON_PLACEHOLDERS,
      ...(templateFields ? { templateFields } : {}),
    };
  }

  async getCandidatePlaceholderValues(tenantId: string, candidateId: string) {
    return this.getCandidatePlaceholders(tenantId, candidateId);
  }

  /**
   * Generates a populated document for a candidate from a chosen template.
   */
  async generateDocument(tenantId: string, candidateId: string, dto: GenerateCandidateDocumentDto) {
    if (!UUID_REGEX.test(candidateId)) throw new NotFoundException('Candidate not found.');
    if (!UUID_REGEX.test(dto.templateId)) throw new BadRequestException('Invalid template ID.');

    const tpl = await this.prisma.rndtechnosoft_document_templates.findFirst({
      where: { tenant_id: tenantId, id: dto.templateId, is_archived: false },
      include: {
        rndtechnosoft_document_template_versions: {
          where: { version_status: 'APPROVED' },
          orderBy: { version_number: 'desc' },
          take: 1,
        },
      },
    });

    if (!tpl) throw new NotFoundException('Document template not found.');
    if ((NOT_CANDIDATE_LETTERS as readonly string[]).includes(tpl.template_kind)) {
      throw new BadRequestException('That template is for employees, not candidates. Choose a candidate letter template.');
    }
    const version = tpl.rndtechnosoft_document_template_versions[0];
    if (!version) {
      throw new BadRequestException('This template has no approved wording yet. Approve it in Settings → Documents & letterheads → Document templates first.');
    }

    const { resolvedPlaceholders } = await this.getCandidatePlaceholders(tenantId, candidateId);
    const combinedValues: Record<string, string> = {};
    for (const [k, v] of Object.entries(resolvedPlaceholders)) {
      if (v !== null) combinedValues[k] = v;
    }
    if (dto.customValues) {
      // Untrusted input: only known placeholders, only text, of a sane length (never keys like __proto__).
      const known = new Set(HR_COMMON_PLACEHOLDERS.map((p) => p.key));
      for (const [k, v] of Object.entries(dto.customValues)) {
        if (!known.has(k) || typeof v !== 'string') continue;
        if (v.length > 2000) throw new BadRequestException(`The value for {{${k}}} is too long.`);
        if (v.trim()) combinedValues[k] = v.trim();
      }
    }

    const sourceDoc: DocNode = version.body_document
      ? parseDocument(tpl.template_kind, version.body_document)
      : legacyDocument(tpl.template_kind as TemplateKind, version.title, version.body);

    const filledDoc = fillDocument(sourceDoc, combinedValues);

    const candidate = await this.prisma.rndtechnosoft_candidates.findFirst({
      where: { tenant_id: tenantId, id: candidateId },
      select: { full_name: true },
    });

    const defaultTitle = `${candidate?.full_name || 'Candidate'} - ${tpl.template_name}`;

    return {
      templateId: tpl.id,
      templateName: tpl.template_name,
      templateKind: tpl.template_kind,
      templateVersionId: version.id,
      versionNumber: version.version_number,
      documentTitle: defaultTitle,
      documentType: tpl.template_kind,
      document: filledDoc,
      layout: {
        letterheadId: version.letterhead_id,
        pageSize: (version.page_size === 'LETTER' ? 'LETTER' : 'A4') as 'A4' | 'LETTER',
        marginsMm: {
          top: version.margin_top_mm,
          right: version.margin_right_mm,
          bottom: version.margin_bottom_mm,
          left: version.margin_left_mm,
        },
        showPageNumbers: version.show_page_numbers,
      },
    };
  }

  /**
   * Saves a new or modified document permanently for a candidate.
   * Handles optimistic concurrency, version incrementing, and prevents duplicate versions when content is unchanged.
   */
  async saveDocument(
    tenantId: string,
    candidateId: string,
    dto: SaveCandidateDocumentDto,
    actor: AuthenticatedTenantUser,
  ) {
    if (!UUID_REGEX.test(candidateId)) throw new NotFoundException('Candidate not found.');

    const parsedDoc = parseDocument(dto.documentType || 'OFFER_LETTER', dto.document);
    const text = documentText(parsedDoc);
    const renderedTitle = text.title || dto.documentTitle.trim();
    const renderedBody = text.body || '';

    const layout = dto.layout;
    const margins = layout?.marginsMm ?? { top: 20, right: 20, bottom: 20, left: 20 };
    const contentHash = this.computeContentHash(parsedDoc, dto.documentTitle, { layout, margins });

    // Updating existing document
    if (dto.documentId) {
      if (!UUID_REGEX.test(dto.documentId)) throw new BadRequestException('Invalid document ID.');

      const existing = await this.prisma.rndtechnosoft_candidate_documents.findFirst({
        where: { tenant_id: tenantId, candidate_id: candidateId, id: dto.documentId },
      });
      if (!existing) throw new NotFoundException('Existing document not found.');

      // Optimistic concurrency check
      if (dto.expectedVersionNumber !== undefined && existing.version_number !== dto.expectedVersionNumber) {
        throw new ConflictException(
          `This document was modified by another user (current version is v${existing.version_number}). Please refresh to review the latest changes before saving.`,
        );
      }

      // Check if content actually changed compared to latest version
      const latestVersion = await this.prisma.rndtechnosoft_candidate_document_versions.findFirst({
        where: { tenant_id: tenantId, document_id: existing.id },
        orderBy: { version_number: 'desc' },
      });

      const isUnchanged = latestVersion && latestVersion.content_hash === contentHash;

      if (isUnchanged) {
        // Content did not change: update metadata only without creating duplicate version
        const updated = await this.prisma.rndtechnosoft_candidate_documents.update({
          where: { id: existing.id },
          data: {
            document_title: dto.documentTitle.trim(),
            updated_by_tenant_member_id: actor.tenantMemberId,
            updated_at: new Date(),
          },
        });

        if (existing.document_type === 'OFFER_LETTER' || dto.documentType === 'OFFER_LETTER') {
          await this.syncOfferForDocument(this.prisma, tenantId, candidateId, {
            id: existing.id,
            documentTitle: dto.documentTitle.trim(),
            documentStatus: existing.document_status,
            renderedTitle: renderedTitle || dto.documentTitle.trim(),
            renderedBody,
            renderedDocument: parsedDoc,
            templateVersionId: existing.template_version_id ?? dto.templateVersionId,
            createdByTenantMemberId: actor.tenantMemberId,
          }, actor);
        }

        return {
          id: updated.id,
          documentTitle: updated.document_title,
          documentType: updated.document_type,
          documentStatus: updated.document_status,
          versionNumber: updated.version_number,
          updatedAt: updated.updated_at,
          document: updated.rendered_document,
          isDuplicateSuppressed: true,
        };
      }

      assertEditable(existing.document_status);
      const newVersionNumber = existing.version_number + 1;

      const result = await this.prisma.$transaction(async (tx) => {
        const nextStatus = await this.statusAfterEdit(tx, tenantId, existing, actor.tenantMemberId);
        // Create new immutable version record
        await tx.rndtechnosoft_candidate_document_versions.create({
          data: {
            id: randomUUID(),
            tenant_id: tenantId,
            document_id: existing.id,
            version_number: newVersionNumber,
            title: renderedTitle || dto.documentTitle.trim(),
            body: renderedBody,
            document_data: parsedDoc as object,
            changelog_note: dto.changelogNote ?? `Edited ${dto.documentTitle.trim()}`,
            content_hash: contentHash,
            layout_data: layout ? (layout as object) : undefined,
            created_by_tenant_member_id: actor.tenantMemberId,
          },
        });

        // Update main document record
        const updated = await tx.rndtechnosoft_candidate_documents.update({
          where: { id: existing.id },
          data: {
            document_title: dto.documentTitle.trim(),
            document_type: dto.documentType || existing.document_type,
            document_status: nextStatus,
            rendered_title: renderedTitle || dto.documentTitle.trim(),
            rendered_body: renderedBody,
            rendered_document: parsedDoc as object,
            version_number: newVersionNumber,
            letterhead_id: layout?.letterheadId !== undefined ? layout.letterheadId : existing.letterhead_id,
            page_size: layout?.pageSize ?? existing.page_size,
            margin_top_mm: margins.top,
            margin_right_mm: margins.right,
            margin_bottom_mm: margins.bottom,
            margin_left_mm: margins.left,
            show_page_numbers: layout?.showPageNumbers !== undefined ? layout.showPageNumbers : existing.show_page_numbers,
            updated_by_tenant_member_id: actor.tenantMemberId,
            updated_at: new Date(),
          },
        });

        if (existing.document_type === 'OFFER_LETTER' || dto.documentType === 'OFFER_LETTER') {
          await this.syncOfferForDocument(tx, tenantId, candidateId, {
            id: existing.id,
            documentTitle: dto.documentTitle.trim(),
            documentStatus: nextStatus,
            renderedTitle: renderedTitle || dto.documentTitle.trim(),
            renderedBody,
            renderedDocument: parsedDoc,
            templateVersionId: existing.template_version_id ?? dto.templateVersionId,
            createdByTenantMemberId: actor.tenantMemberId,
          }, actor);
        }

        return updated;
      });

      await this.audit.log({
        tenantId,
        actorTenantMemberId: actor.tenantMemberId,
        actionCode: 'CANDIDATE_DOCUMENT_UPDATED',
        entityType: 'candidate_document',
        entityId: result.id,
        newValues: {
          documentTitle: result.document_title,
          versionNumber: result.version_number,
          candidateId,
          changelogNote: dto.changelogNote,
        },
      });

      return {
        id: result.id,
        documentTitle: result.document_title,
        documentType: result.document_type,
        documentStatus: result.document_status,
        versionNumber: result.version_number,
        updatedAt: result.updated_at,
        document: result.rendered_document,
      };
    }

    // Creating a brand-new document
    const newDocId = randomUUID();
    const result = await this.prisma.$transaction(async (tx) => {
      const created = await tx.rndtechnosoft_candidate_documents.create({
        data: {
          id: newDocId,
          tenant_id: tenantId,
          candidate_id: candidateId,
          template_id: dto.templateId ?? null,
          template_version_id: dto.templateVersionId ?? null,
          document_title: dto.documentTitle.trim(),
          document_type: dto.documentType,
          document_status: 'DRAFT',
          rendered_title: renderedTitle || dto.documentTitle.trim(),
          rendered_body: renderedBody,
          rendered_document: parsedDoc as object,
          version_number: 1,
          letterhead_id: layout?.letterheadId ?? null,
          page_size: layout?.pageSize ?? 'A4',
          margin_top_mm: margins.top,
          margin_right_mm: margins.right,
          margin_bottom_mm: margins.bottom,
          margin_left_mm: margins.left,
          show_page_numbers: layout?.showPageNumbers ?? false,
          created_by_tenant_member_id: actor.tenantMemberId,
          updated_by_tenant_member_id: actor.tenantMemberId,
        },
      });

      await tx.rndtechnosoft_candidate_document_versions.create({
        data: {
          id: randomUUID(),
          tenant_id: tenantId,
          document_id: newDocId,
          version_number: 1,
          title: renderedTitle || dto.documentTitle.trim(),
          body: renderedBody,
          document_data: parsedDoc as object,
          changelog_note: dto.changelogNote ?? 'Initial generation from template',
          content_hash: contentHash,
          layout_data: layout ? (layout as object) : undefined,
          created_by_tenant_member_id: actor.tenantMemberId,
        },
      });

      if (dto.documentType === 'OFFER_LETTER') {
        await this.syncOfferForDocument(tx, tenantId, candidateId, {
          id: newDocId,
          documentTitle: dto.documentTitle.trim(),
          documentStatus: 'DRAFT',
          renderedTitle: renderedTitle || dto.documentTitle.trim(),
          renderedBody,
          renderedDocument: parsedDoc,
          templateVersionId: dto.templateVersionId,
          createdByTenantMemberId: actor.tenantMemberId,
        }, actor);
      }

      return created;
    });

    await this.audit.log({
      tenantId,
      actorTenantMemberId: actor.tenantMemberId,
      actionCode: 'CANDIDATE_DOCUMENT_CREATED',
      entityType: 'candidate_document',
      entityId: result.id,
      newValues: {
        documentTitle: result.document_title,
        documentType: result.document_type,
        candidateId,
      },
    });

    return {
      id: result.id,
      documentTitle: result.document_title,
      documentType: result.document_type,
      documentStatus: result.document_status,
      versionNumber: result.version_number,
      createdAt: result.created_at,
      updatedAt: result.updated_at,
      document: result.rendered_document,
    };
  }

  /**
   * List saved generated documents belonging to a candidate.
   */
  async listForCandidate(tenantId: string, candidateId: string) {
    if (!UUID_REGEX.test(candidateId)) throw new NotFoundException('Candidate not found.');

    const rows = await this.prisma.rndtechnosoft_candidate_documents.findMany({
      where: { tenant_id: tenantId, candidate_id: candidateId },
      orderBy: { updated_at: 'desc' },
      take: 100,
      include: {
        rndtechnosoft_document_templates: { select: { template_name: true } },
        created_by: {
          select: { rndtechnosoft_users: { select: { display_name: true, email: true } } },
        },
        updated_by: {
          select: { rndtechnosoft_users: { select: { display_name: true, email: true } } },
        },
        last_sent_by: {
          select: { rndtechnosoft_users: { select: { display_name: true, email: true } } },
        },
        _count: { select: { rndtechnosoft_candidate_document_versions: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      documentTitle: row.document_title,
      documentType: row.document_type,
      typeLabel: KIND_DISPLAY_NAMES[row.document_type] ?? row.document_type.replace(/_/g, ' '),
      documentStatus: row.document_status,
      versionNumber: row.version_number,
      versionCount: row._count.rndtechnosoft_candidate_document_versions,
      templateId: row.template_id,
      templateName: row.rndtechnosoft_document_templates?.template_name ?? null,
      createdByName: row.created_by?.rndtechnosoft_users.display_name || row.created_by?.rndtechnosoft_users.email || null,
      updatedByName: row.updated_by?.rndtechnosoft_users.display_name || row.updated_by?.rndtechnosoft_users.email || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastSentAt: row.last_sent_at,
      lastSentByName: row.last_sent_by?.rndtechnosoft_users.display_name || row.last_sent_by?.rndtechnosoft_users.email || null,
      emailStatus: row.email_status,
    }));
  }

  /**
   * Retrieve a single saved document with its full content and layout for editing or viewing.
   */
  async get(tenantId: string, candidateId: string, documentId: string) {
    if (!UUID_REGEX.test(candidateId) || !UUID_REGEX.test(documentId)) {
      throw new NotFoundException('Document not found.');
    }

    const doc = await this.prisma.rndtechnosoft_candidate_documents.findFirst({
      where: { tenant_id: tenantId, candidate_id: candidateId, id: documentId },
      include: {
        rndtechnosoft_document_templates: { select: { id: true, template_name: true, template_kind: true } },
        rndtechnosoft_letterheads: { select: { id: true, letterhead_name: true, company_name: true } },
        created_by: {
          select: { rndtechnosoft_users: { select: { display_name: true, email: true } } },
        },
        updated_by: {
          select: { rndtechnosoft_users: { select: { display_name: true, email: true } } },
        },
        last_sent_by: {
          select: { rndtechnosoft_users: { select: { display_name: true, email: true } } },
        },
        rndtechnosoft_candidate_document_versions: {
          orderBy: { version_number: 'desc' },
          take: 20,
          select: {
            id: true,
            version_number: true,
            title: true,
            changelog_note: true,
            created_at: true,
            created_by: {
              select: { rndtechnosoft_users: { select: { display_name: true, email: true } } },
            },
          },
        },
      },
    });

    if (!doc) throw new NotFoundException('Saved document not found.');

    const parsedDoc: DocNode = doc.rendered_document
      ? parseDocument(doc.document_type || 'OFFER_LETTER', doc.rendered_document)
      : ({ type: 'doc', content: [] } as DocNode);

    return {
      id: doc.id,
      documentTitle: doc.document_title,
      documentType: doc.document_type,
      typeLabel: KIND_DISPLAY_NAMES[doc.document_type] ?? doc.document_type.replace(/_/g, ' '),
      documentStatus: doc.document_status,
      versionNumber: doc.version_number,
      templateId: doc.template_id,
      templateName: doc.rndtechnosoft_document_templates?.template_name ?? null,
      templateVersionId: doc.template_version_id,
      createdAt: doc.created_at,
      updatedAt: doc.updated_at,
      createdByName: doc.created_by?.rndtechnosoft_users.display_name || doc.created_by?.rndtechnosoft_users.email || null,
      updatedByName: doc.updated_by?.rndtechnosoft_users.display_name || doc.updated_by?.rndtechnosoft_users.email || null,
      lastSentAt: doc.last_sent_at,
      lastSentByName: doc.last_sent_by?.rndtechnosoft_users.display_name || doc.last_sent_by?.rndtechnosoft_users.email || null,
      emailStatus: doc.email_status,
      document: parsedDoc,
      renderedTitle: doc.rendered_title,
      renderedBody: doc.rendered_body,
      layout: {
        letterheadId: doc.letterhead_id,
        letterheadName: doc.rndtechnosoft_letterheads?.letterhead_name ?? null,
        pageSize: (doc.page_size === 'LETTER' ? 'LETTER' : 'A4') as 'A4' | 'LETTER',
        marginsMm: {
          top: doc.margin_top_mm,
          right: doc.margin_right_mm,
          bottom: doc.margin_bottom_mm,
          left: doc.margin_left_mm,
        },
        showPageNumbers: doc.show_page_numbers,
      },
      versions: doc.rndtechnosoft_candidate_document_versions.map((v) => ({
        id: v.id,
        versionNumber: v.version_number,
        title: v.title,
        changelogNote: v.changelog_note,
        createdAt: v.created_at,
        createdByName: v.created_by?.rndtechnosoft_users.display_name || v.created_by?.rndtechnosoft_users.email || null,
      })),
    };
  }

  /**
   * Update an existing candidate document's title, body, status, or layout.
   */
  async updateDocument(
    tenantId: string,
    candidateId: string,
    documentId: string,
    dto: UpdateCandidateDocumentDto,
    actor: AuthenticatedTenantUser,
  ) {
    return this.saveDocument(
      tenantId,
      candidateId,
      {
        documentId,
        documentTitle: dto.documentTitle ?? 'Document',
        documentType: 'CUSTOM_HR',
        document: dto.document,
        layout: dto.layout,
        changelogNote: dto.changelogNote,
        expectedVersionNumber: dto.expectedVersionNumber,
      },
      actor,
    );
  }

  /** Approving (or rejecting) a letter takes an approver who is not the person who submitted it. */
  private async assertMayDecideApproval(tenantId: string, documentId: string, memberId: string) {
    await this.access.assertHoldsAll(tenantId, memberId, [LETTER_APPROVE_PERMISSION], 'Only someone allowed to approve offers can approve or reject a letter.');
    const submitted = await this.prisma.rndtechnosoft_candidate_document_status_history.findFirst({
      where: { tenant_id: tenantId, document_id: documentId, to_status: 'IN_REVIEW' },
      orderBy: { created_at: 'desc' },
      select: { changed_by_tenant_member_id: true },
    });
    if (submitted?.changed_by_tenant_member_id === memberId) {
      throw new ForbiddenException('You submitted this letter for approval, so someone else has to approve or reject it.');
    }
  }

  /** An edit voids an approval or a pending review, so the new wording is approved before it is sent. */
  private async statusAfterEdit(tx: Prisma.TransactionClient, tenantId: string, doc: { id: string; document_status: string }, memberId: string) {
    if (!APPROVAL_VOIDED_BY_EDIT.includes(doc.document_status)) return doc.document_status;
    await tx.rndtechnosoft_candidate_document_status_history.create({
      data: {
        id: randomUUID(), tenant_id: tenantId, document_id: doc.id, from_status: doc.document_status, to_status: 'DRAFT',
        reason: 'The letter was edited, so it needs approval again.', is_override: false, changed_by_tenant_member_id: memberId,
      },
    });
    return 'DRAFT';
  }

  /**
   * Manage document lifecycle status transitions with strict rules and audit recording.
   */
  async changeStatus(
    tenantId: string,
    candidateId: string,
    documentId: string,
    dto: ChangeDocumentStatusDto,
    actor: AuthenticatedTenantUser,
  ) {
    if (!UUID_REGEX.test(candidateId) || !UUID_REGEX.test(documentId)) {
      throw new NotFoundException('Document not found.');
    }

    const doc = await this.prisma.rndtechnosoft_candidate_documents.findFirst({
      where: { tenant_id: tenantId, candidate_id: candidateId, id: documentId },
    });
    if (!doc) throw new NotFoundException('Candidate document not found.');

    const currentStatus = doc.document_status;
    const targetStatus = dto.newStatus || (dto as any).toStatus || (dto as any).status;

    if (currentStatus === targetStatus) {
      return { success: true, status: currentStatus, message: 'Status already set to ' + currentStatus };
    }

    const isOverride = Boolean(dto.isOverride);
    if (isOverride) {
      await this.access.assertHoldsAll(
        tenantId,
        actor.tenantMemberId,
        ['onboarding.candidates.override'],
        'You do not have permission to override document status.',
      );
      if (!dto.reason || dto.reason.trim().length < 10) {
        throw new BadRequestException('An override reason of at least 10 characters is required.');
      }
    } else {
      const allowed = VALID_STATUS_TRANSITIONS[currentStatus] || [];
      if (!allowed.includes(targetStatus)) {
        throw new BadRequestException(
          `Invalid status transition: Cannot change status from ${currentStatus} to ${targetStatus}. Permitted next statuses: ${allowed.join(', ') || 'None'}`,
        );
      }

      if (['REJECTED', 'WITHDRAWN'].includes(targetStatus) && !dto.reason?.trim()) {
        throw new BadRequestException(`A reason is required when transitioning status to ${targetStatus}.`);
      }
      if (currentStatus === 'IN_REVIEW' && ['APPROVED', 'REJECTED'].includes(targetStatus)) {
        await this.assertMayDecideApproval(tenantId, doc.id, actor.tenantMemberId);
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      // 1. Update document status
      const updatedDoc = await tx.rndtechnosoft_candidate_documents.update({
        where: { id: doc.id },
        data: {
          document_status: targetStatus,
          updated_by_tenant_member_id: actor.tenantMemberId,
          updated_at: new Date(),
        },
      });

      // 2. Record status history
      await tx.rndtechnosoft_candidate_document_status_history.create({
        data: {
          id: randomUUID(),
          tenant_id: tenantId,
          document_id: doc.id,
          from_status: currentStatus,
          to_status: targetStatus,
          reason: dto.reason?.trim() ?? null,
          is_override: isOverride,
          changed_by_tenant_member_id: actor.tenantMemberId,
        },
      });

      // 3. Record candidate timeline event
      // Candidate recruitment stage is NOT altered: from_status & to_status remain null.
      await tx.rndtechnosoft_candidate_events.create({
        data: {
          id: randomUUID(),
          tenant_id: tenantId,
          candidate_id: candidateId,
          event_type: isOverride ? 'DOCUMENT_STATUS_OVERRIDDEN' : 'DOCUMENT_STATUS_CHANGED',
          from_status: null,
          to_status: null,
          is_override: isOverride,
          summary: isOverride
            ? `Document "${doc.document_title}" status overridden to ${targetStatus}`
            : `Document "${doc.document_title}" status changed to ${targetStatus}`,
          notes: dto.reason?.trim() ?? null,
          actor_tenant_member_id: actor.tenantMemberId,
          metadata: {
            documentId: doc.id,
            documentTitle: doc.document_title,
            fromStatus: currentStatus,
            toStatus: targetStatus,
            isOverride,
          },
        },
      });

      // 4. Sync linked offer status if this is an offer letter
      if (doc.document_type === 'OFFER_LETTER') {
        const linkedOffer = await tx.rndtechnosoft_offers.findFirst({
          where: { tenant_id: tenantId, candidate_document_id: doc.id },
        });
        if (linkedOffer) {
          const newOfferStatus = this.mapDocStatusToOfferStatus(targetStatus);
          const needsSentLetter = ['SENT', 'ACCEPTED', 'DECLINED'].includes(newOfferStatus);
          const now = new Date();
          await tx.rndtechnosoft_offers.update({
            where: { tenant_id_id: { tenant_id: tenantId, id: linkedOffer.id } },
            data: {
              offer_status: newOfferStatus,
              updated_at: now,
              ...(needsSentLetter && !linkedOffer.sent_at
                ? { sent_at: now, sent_by_tenant_member_id: linkedOffer.sent_by_tenant_member_id ?? actor.tenantMemberId }
                : {}),
              ...(needsSentLetter && linkedOffer.rendered_body === null
                ? {
                    rendered_title: doc.rendered_title || doc.document_title,
                    rendered_body: doc.rendered_body || 'Offer of employment',
                    rendered_document: (doc.rendered_document ?? Prisma.DbNull) as Prisma.InputJsonValue | typeof Prisma.DbNull,
                  }
                : {}),
              ...(newOfferStatus === 'ACCEPTED' && !linkedOffer.responded_at
                ? {
                    responded_at: now,
                    accepted_name:
                      linkedOffer.accepted_name ??
                      (await tx.rndtechnosoft_candidates.findFirst({
                        where: { tenant_id: tenantId, id: candidateId },
                        select: { full_name: true },
                      }))?.full_name ??
                      'Candidate',
                  }
                : {}),
              ...(newOfferStatus === 'DECLINED'
                ? {
                    ...(dto.reason ? { decline_reason: dto.reason } : {}),
                    ...(!linkedOffer.responded_at ? { responded_at: now } : {}),
                  }
                : {}),
              ...(newOfferStatus === 'WITHDRAWN' && dto.reason
                ? { withdrawn_reason: dto.reason }
                : {}),
            },
          });
        }
      }

      return updatedDoc;
    });

    await this.audit.log({
      tenantId,
      actorUserId: actor.userId,
      actorTenantMemberId: actor.tenantMemberId,
      actionCode: isOverride ? 'CANDIDATE_DOCUMENT_STATUS_OVERRIDDEN' : 'CANDIDATE_DOCUMENT_STATUS_CHANGED',
      entityType: 'candidate_document',
      entityId: doc.id,
      oldValues: { document_status: currentStatus },
      newValues: { document_status: targetStatus, isOverride },
      metadata: {
        reason: dto.reason?.trim() ?? null,
        documentTitle: doc.document_title,
        candidateId,
      },
    });

    const notifications = isOverride ? [] : await this.notifyApproval(tenantId, { ...doc, document_status: targetStatus }, currentStatus, updated.updated_at, dto.reason, actor);

    return {
      id: updated.id,
      documentStatus: updated.document_status,
      currentStatus: updated.document_status,
      status: updated.document_status,
      updatedAt: updated.updated_at,
      notifications,
    };
  }

  /**
   * Who to tell about an approval step: every approver (but the submitter) when
   * a letter is submitted, and the submitter when it is approved, rejected or
   * sent back. An email that fails is recorded by the mailer, never thrown.
   */
  private async notifyApproval(
    tenantId: string,
    doc: { id: string; candidate_id: string | null; document_title: string; document_status: string },
    fromStatus: string,
    at: Date,
    reason: string | undefined,
    actor: AuthenticatedTenantUser,
  ) {
    const submitted = doc.document_status === 'IN_REVIEW';
    const decided = fromStatus === 'IN_REVIEW' && ['APPROVED', 'REJECTED', 'DRAFT'].includes(doc.document_status);
    if (!doc.candidate_id || (!submitted && !decided)) return [];
    const candidate = await this.prisma.rndtechnosoft_candidates.findFirst({ where: { tenant_id: tenantId, id: doc.candidate_id }, select: { full_name: true } });
    const about = `${doc.document_title} for ${candidate?.full_name ?? 'a candidate'}`;

    let recipients: { id: string; email: string }[];
    let subject: string;
    let text: string;
    if (submitted) {
      recipients = (await this.letterApprovers(tenantId)).filter((m) => m.id !== actor.tenantMemberId);
      subject = `Letter awaiting your approval: ${candidate?.full_name ?? doc.document_title}`;
      text = `${actor.displayName || 'A colleague'} submitted ${about} for approval. Open Onboarding > Letters awaiting approval to review it.`;
    } else {
      const submitter = await this.prisma.rndtechnosoft_candidate_document_status_history.findFirst({
        where: { tenant_id: tenantId, document_id: doc.id, to_status: 'IN_REVIEW' },
        orderBy: { created_at: 'desc' },
        select: { changed_by: { select: { id: true, rndtechnosoft_users: { select: { email: true } } } } },
      });
      const member = submitter?.changed_by;
      recipients = member && member.id !== actor.tenantMemberId ? [{ id: member.id, email: member.rndtechnosoft_users.email }] : [];
      const outcome = doc.document_status === 'APPROVED' ? 'approved' : doc.document_status === 'REJECTED' ? 'rejected' : 'sent back for changes';
      subject = `Letter ${outcome}: ${candidate?.full_name ?? doc.document_title}`;
      text = `${actor.displayName || 'An approver'} ${outcome} ${about}.${reason?.trim() ? ` Note: ${reason.trim()}` : ''}${doc.document_status === 'APPROVED' ? ' It can now be sent to the candidate.' : ''}`;
    }

    const outcomes = [];
    for (const r of recipients) {
      outcomes.push(await this.onboardingMailer.send({
        tenantId,
        idempotencyKey: `letter:${doc.id}:${doc.document_status}:${at.getTime()}:${r.id}`,
        templateCode: submitted ? 'LETTER_APPROVAL_REQUEST' : 'LETTER_APPROVAL_OUTCOME',
        initiatedBy: actor,
        to: r.email,
        subject,
        text,
        html: `<p>${escapeHtml(text)}</p>`,
        candidateId: doc.candidate_id,
      }));
    }
    return outcomes;
  }

  /** Active members who can approve letters: they hold the approve permission and can manage documents. */
  private async letterApprovers(tenantId: string): Promise<{ id: string; email: string }[]> {
    const holds = (code: string) => ({
      rndtechnosoft_tenant_member_roles: {
        some: { tenant_id: tenantId, rndtechnosoft_roles: { role_status: 'ACTIVE', rndtechnosoft_role_permissions: { some: { rndtechnosoft_permissions: { permission_code: code } } } } },
      },
    });
    const members = await this.prisma.rndtechnosoft_tenant_members.findMany({
      where: { tenant_id: tenantId, membership_status: 'ACTIVE', archived_at: null, AND: [holds(LETTER_APPROVE_PERMISSION), holds('onboarding.documents.manage')] },
      select: { id: true, rndtechnosoft_users: { select: { email: true } } },
      take: 50,
    });
    return members.map((m) => ({ id: m.id, email: m.rndtechnosoft_users.email }));
  }

  /**
   * Letters submitted for approval that this member may approve: not ones they
   * submitted themselves. Empty for someone who can't approve letters.
   */
  async lettersAwaitingApprovalBy(tenantId: string, memberId: string) {
    const held = await this.access.getMemberPermissions(tenantId, memberId);
    if (!held.includes(LETTER_APPROVE_PERMISSION) || !held.includes('onboarding.documents.manage')) return [];
    const docs = await this.prisma.rndtechnosoft_candidate_documents.findMany({
      where: { tenant_id: tenantId, document_status: 'IN_REVIEW', candidate_id: { not: null }, rndtechnosoft_candidates: { archived_at: null } },
      orderBy: { updated_at: 'asc' },
      take: 100,
      select: { id: true, candidate_id: true, document_title: true, document_type: true, updated_at: true, rndtechnosoft_candidates: { select: { full_name: true, candidate_code: true } } },
    });
    if (docs.length === 0) return [];
    const submissions = await this.prisma.rndtechnosoft_candidate_document_status_history.findMany({
      where: { tenant_id: tenantId, document_id: { in: docs.map((d) => d.id) }, to_status: 'IN_REVIEW' },
      orderBy: { created_at: 'desc' },
      select: { document_id: true, created_at: true, changed_by_tenant_member_id: true, changed_by: { select: { rndtechnosoft_users: { select: { display_name: true } } } } },
    });
    const latest = new Map<string, (typeof submissions)[number]>();
    for (const row of submissions) if (!latest.has(row.document_id)) latest.set(row.document_id, row);
    return docs
      .filter((d) => latest.get(d.id)?.changed_by_tenant_member_id !== memberId)
      .map((d) => {
        const by = latest.get(d.id);
        return {
          id: d.id,
          candidateId: d.candidate_id as string,
          candidateName: d.rndtechnosoft_candidates?.full_name ?? '',
          candidateCode: d.rndtechnosoft_candidates?.candidate_code ?? '',
          documentTitle: d.document_title,
          typeLabel: KIND_DISPLAY_NAMES[d.document_type] ?? d.document_type,
          submittedBy: by?.changed_by?.rndtechnosoft_users.display_name ?? null,
          submittedAt: (by?.created_at ?? d.updated_at).toISOString(),
        };
      });
  }

  /**
   * Retrieve status transition history for a document.
   */
  async getStatusHistory(tenantId: string, candidateId: string, documentId: string) {
    if (!UUID_REGEX.test(candidateId) || !UUID_REGEX.test(documentId)) {
      throw new NotFoundException('Document not found.');
    }

    const history = await this.prisma.rndtechnosoft_candidate_document_status_history.findMany({
      where: { tenant_id: tenantId, document_id: documentId },
      orderBy: { created_at: 'desc' },
      take: 50,
      include: {
        changed_by: {
          select: { rndtechnosoft_users: { select: { display_name: true, email: true } } },
        },
      },
    });

    return history.map((h) => ({
      id: h.id,
      fromStatus: h.from_status,
      toStatus: h.to_status,
      reason: h.reason,
      isOverride: h.is_override ?? false,
      createdAt: h.created_at,
      changedAt: h.created_at,
      changedByName: h.changed_by?.rndtechnosoft_users.display_name || h.changed_by?.rndtechnosoft_users.email || 'System',
    }));
  }

  /**
   * List all versions of a document.
   */
  async listVersions(tenantId: string, candidateId: string, documentId: string) {
    if (!UUID_REGEX.test(candidateId) || !UUID_REGEX.test(documentId)) {
      throw new NotFoundException('Document not found.');
    }

    const doc = await this.prisma.rndtechnosoft_candidate_documents.findFirst({
      where: { tenant_id: tenantId, candidate_id: candidateId, id: documentId },
      select: { version_number: true },
    });
    if (!doc) throw new NotFoundException('Document not found.');

    const versions = await this.prisma.rndtechnosoft_candidate_document_versions.findMany({
      where: { tenant_id: tenantId, document_id: documentId },
      orderBy: { version_number: 'desc' },
      include: {
        created_by: {
          select: { rndtechnosoft_users: { select: { display_name: true, email: true } } },
        },
      },
    });

    return versions.map((v) => ({
      id: v.id,
      versionNumber: v.version_number,
      title: v.title,
      changelogNote: v.changelog_note,
      isCurrent: v.version_number === doc.version_number,
      createdAt: v.created_at,
      createdByName: v.created_by?.rndtechnosoft_users.display_name || v.created_by?.rndtechnosoft_users.email || null,
    }));
  }

  /**
   * Get a specific historical version of a candidate document.
   */
  async getVersion(tenantId: string, candidateId: string, documentId: string, versionId: string) {
    if (!UUID_REGEX.test(candidateId) || !UUID_REGEX.test(documentId) || !UUID_REGEX.test(versionId)) {
      throw new NotFoundException('Version not found.');
    }

    const version = await this.prisma.rndtechnosoft_candidate_document_versions.findFirst({
      where: { tenant_id: tenantId, document_id: documentId, id: versionId },
      include: {
        created_by: {
          select: { rndtechnosoft_users: { select: { display_name: true, email: true } } },
        },
      },
    });

    if (!version) throw new NotFoundException('Document version not found.');

    return {
      id: version.id,
      versionNumber: version.version_number,
      title: version.title,
      body: version.body,
      changelogNote: version.changelog_note,
      document: version.document_data ? parseDocument('CUSTOM_HR', version.document_data) : ({ type: 'doc', content: [] } as DocNode),
      layout: version.layout_data,
      createdAt: version.created_at,
      createdByName: version.created_by?.rndtechnosoft_users.display_name || version.created_by?.rndtechnosoft_users.email || null,
    };
  }

  /**
   * Restores an earlier version by creating a NEW version based on that historical content.
   * Never overwrites or mutates past version records.
   */
  async restoreVersion(
    tenantId: string,
    candidateId: string,
    documentId: string,
    versionId: string,
    actor: AuthenticatedTenantUser,
    dto?: RestoreDocumentVersionDto,
  ) {
    if (!UUID_REGEX.test(candidateId) || !UUID_REGEX.test(documentId) || !UUID_REGEX.test(versionId)) {
      throw new NotFoundException('Version not found.');
    }

    const doc = await this.prisma.rndtechnosoft_candidate_documents.findFirst({
      where: { tenant_id: tenantId, candidate_id: candidateId, id: documentId },
    });
    if (!doc) throw new NotFoundException('Document not found.');

    const historical = await this.prisma.rndtechnosoft_candidate_document_versions.findFirst({
      where: { tenant_id: tenantId, document_id: documentId, id: versionId },
    });
    if (!historical) throw new NotFoundException('Historical version not found.');

    const newVersionNumber = doc.version_number + 1;
    const note = dto?.note?.trim() || `Restored from version v${historical.version_number}`;
    const parsedDoc = historical.document_data
      ? parseDocument(doc.document_type || 'OFFER_LETTER', historical.document_data)
      : ({ type: 'doc', content: [] } as DocNode);

    assertEditable(doc.document_status);
    const result = await this.prisma.$transaction(async (tx) => {
      const nextStatus = await this.statusAfterEdit(tx, tenantId, doc, actor.tenantMemberId);
      // 1. Create a brand new version snapshot
      await tx.rndtechnosoft_candidate_document_versions.create({
        data: {
          id: randomUUID(),
          tenant_id: tenantId,
          document_id: doc.id,
          version_number: newVersionNumber,
          title: historical.title,
          body: historical.body,
          document_data: historical.document_data as object,
          changelog_note: note,
          content_hash: historical.content_hash,
          layout_data: historical.layout_data as object,
          created_by_tenant_member_id: actor.tenantMemberId,
        },
      });

      // 2. Update active document
      const updated = await tx.rndtechnosoft_candidate_documents.update({
        where: { id: doc.id },
        data: {
          document_title: historical.title,
          rendered_title: historical.title,
          rendered_body: historical.body,
          rendered_document: historical.document_data as object,
          version_number: newVersionNumber,
          document_status: nextStatus,
          updated_by_tenant_member_id: actor.tenantMemberId,
          updated_at: new Date(),
        },
      });

      if (doc.document_type === 'OFFER_LETTER') {
        const linkedOffer = await tx.rndtechnosoft_offers.findFirst({
          where: { tenant_id: tenantId, candidate_document_id: doc.id },
        });
        if (linkedOffer) {
          await tx.rndtechnosoft_offers.update({
            where: { tenant_id_id: { tenant_id: tenantId, id: linkedOffer.id } },
            data: {
              rendered_title: historical.title,
              rendered_body: historical.body,
              rendered_document: historical.document_data as object,
              updated_at: new Date(),
            },
          });
        }
      }

      return updated;
    });

    await this.audit.log({
      tenantId,
      actorTenantMemberId: actor.tenantMemberId,
      actionCode: 'CANDIDATE_DOCUMENT_VERSION_RESTORED',
      entityType: 'candidate_document',
      entityId: doc.id,
      newValues: {
        restoredFromVersion: historical.version_number,
        newVersionNumber,
        note,
      },
    });

    return {
      id: result.id,
      documentTitle: result.document_title,
      versionNumber: result.version_number,
      updatedAt: result.updated_at,
      message: `Document restored to v${historical.version_number} as new version v${newVersionNumber}`,
    };
  }

  /**
   * Export the latest saved document as a high-fidelity PDF file.
   */
  async exportPdf(tenantId: string, candidateId: string, documentId: string) {
    const docData = await this.get(tenantId, candidateId, documentId);
    const candidate = await this.prisma.rndtechnosoft_candidates.findFirst({
      where: { tenant_id: tenantId, id: candidateId },
      select: { full_name: true, candidate_code: true },
    });
    if (!candidate) throw new NotFoundException('Candidate not found.');

    const layout = await this.letterheads.layoutFor(tenantId, {
      letterhead_id: docData.layout.letterheadId,
      page_size: docData.layout.pageSize,
      margin_top_mm: docData.layout.marginsMm.top,
      margin_right_mm: docData.layout.marginsMm.right,
      margin_bottom_mm: docData.layout.marginsMm.bottom,
      margin_left_mm: docData.layout.marginsMm.left,
      show_page_numbers: docData.layout.showPageNumbers ?? false,
    });

    const letter: LetterPdf = {
      companyName: layout.letterhead?.companyName || 'Company',
      reference: candidate.candidate_code,
      dateText: formatLetterDate(docData.updatedAt),
      title: docData.documentTitle,
      body: docData.renderedBody || '',
      document: docData.document,
    };

    const bytes = await this.pdf.render(letter, layout);
    const filename = `${sanitizeFilename(candidate.full_name)}_${sanitizeFilename(docData.documentTitle)}_v${docData.versionNumber}.pdf`;

    return { bytes, filename };
  }

  /**
   * Export a specific historical version as PDF.
   */
  async exportVersionPdf(tenantId: string, candidateId: string, documentId: string, versionId: string) {
    const docData = await this.get(tenantId, candidateId, documentId);
    const ver = await this.getVersion(tenantId, candidateId, documentId, versionId);
    const candidate = await this.prisma.rndtechnosoft_candidates.findFirst({
      where: { tenant_id: tenantId, id: candidateId },
      select: { full_name: true, candidate_code: true },
    });
    if (!candidate) throw new NotFoundException('Candidate not found.');

    const layoutConfig = (ver.layout as { pageSize?: 'A4' | 'LETTER'; letterheadId?: string; marginsMm?: PageMargins; showPageNumbers?: boolean }) || docData.layout;

    const layout = await this.letterheads.layoutFor(tenantId, {
      letterhead_id: layoutConfig.letterheadId ?? null,
      page_size: layoutConfig.pageSize ?? 'A4',
      margin_top_mm: layoutConfig.marginsMm?.top ?? 20,
      margin_right_mm: layoutConfig.marginsMm?.right ?? 20,
      margin_bottom_mm: layoutConfig.marginsMm?.bottom ?? 20,
      margin_left_mm: layoutConfig.marginsMm?.left ?? 20,
      show_page_numbers: layoutConfig.showPageNumbers ?? false,
    });

    const letter: LetterPdf = {
      companyName: layout.letterhead?.companyName || 'Company',
      reference: candidate.candidate_code,
      dateText: formatLetterDate(ver.createdAt),
      title: ver.title,
      body: ver.body,
      document: ver.document,
    };

    const bytes = await this.pdf.render(letter, layout);
    const filename = `${sanitizeFilename(candidate.full_name)}_${sanitizeFilename(ver.title)}_v${ver.versionNumber}.pdf`;

    return { bytes, filename };
  }

  /**
   * Export the latest saved document as a real Microsoft Word .docx file.
   */
  async exportDocx(tenantId: string, candidateId: string, documentId: string) {
    const docData = await this.get(tenantId, candidateId, documentId);
    const candidate = await this.prisma.rndtechnosoft_candidates.findFirst({
      where: { tenant_id: tenantId, id: candidateId },
      select: { full_name: true, candidate_code: true },
    });
    if (!candidate) throw new NotFoundException('Candidate not found.');

    const layout = await this.letterheads.layoutFor(tenantId, {
      letterhead_id: docData.layout.letterheadId,
      page_size: docData.layout.pageSize,
      margin_top_mm: docData.layout.marginsMm.top,
      margin_right_mm: docData.layout.marginsMm.right,
      margin_bottom_mm: docData.layout.marginsMm.bottom,
      margin_left_mm: docData.layout.marginsMm.left,
      show_page_numbers: docData.layout.showPageNumbers ?? false,
    });

    const bytes = await this.docx.render(docData.document, {
      title: docData.documentTitle,
      companyName: layout.letterhead?.companyName || 'Company',
      reference: candidate.candidate_code,
      layout: {
        pageSize: docData.layout.pageSize,
        marginsMm: docData.layout.marginsMm,
        showPageNumbers: docData.layout.showPageNumbers,
        companyName: layout.letterhead?.companyName,
      },
    });

    const filename = `${sanitizeFilename(candidate.full_name)}_${sanitizeFilename(docData.documentTitle)}_v${docData.versionNumber}.docx`;

    return { bytes, filename };
  }

  /**
   * Export a specific historical version as DOCX.
   */
  async exportVersionDocx(tenantId: string, candidateId: string, documentId: string, versionId: string) {
    const docData = await this.get(tenantId, candidateId, documentId);
    const ver = await this.getVersion(tenantId, candidateId, documentId, versionId);
    const candidate = await this.prisma.rndtechnosoft_candidates.findFirst({
      where: { tenant_id: tenantId, id: candidateId },
      select: { full_name: true, candidate_code: true },
    });
    if (!candidate) throw new NotFoundException('Candidate not found.');

    const layoutConfig = (ver.layout as { pageSize?: 'A4' | 'LETTER'; letterheadId?: string; marginsMm?: PageMargins; showPageNumbers?: boolean }) || docData.layout;

    const layout = await this.letterheads.layoutFor(tenantId, {
      letterhead_id: layoutConfig.letterheadId ?? null,
      page_size: layoutConfig.pageSize ?? 'A4',
      margin_top_mm: layoutConfig.marginsMm?.top ?? 20,
      margin_right_mm: layoutConfig.marginsMm?.right ?? 20,
      margin_bottom_mm: layoutConfig.marginsMm?.bottom ?? 20,
      margin_left_mm: layoutConfig.marginsMm?.left ?? 20,
      show_page_numbers: layoutConfig.showPageNumbers ?? false,
    });

    const bytes = await this.docx.render(ver.document, {
      title: ver.title,
      companyName: layout.letterhead?.companyName || 'Company',
      reference: candidate.candidate_code,
      layout: {
        pageSize: layoutConfig.pageSize ?? 'A4',
        marginsMm: layoutConfig.marginsMm ?? { top: 20, right: 20, bottom: 20, left: 20 },
        showPageNumbers: layoutConfig.showPageNumbers ?? false,
        companyName: layout.letterhead?.companyName,
      },
    });

    const filename = `${sanitizeFilename(candidate.full_name)}_${sanitizeFilename(ver.title)}_v${ver.versionNumber}.docx`;

    return { bytes, filename };
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // REUSABLE EMAIL TEMPLATES MANAGEMENT
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Ensures default email templates exist for the workspace if none are found.
   */
  async ensureDefaultEmailTemplates(tenantId: string) {
    const count = await this.prisma.rndtechnosoft_email_templates.count({
      where: { tenant_id: tenantId },
    });

    if (count === 0) {
      const defaults = [
        {
          id: randomUUID(),
          tenant_id: tenantId,
          template_name: 'Standard Offer Letter Email',
          category: 'ONBOARDING',
          document_kind: 'OFFER_LETTER',
          subject: 'Job Offer: {{document_title}} — {{company_name}}',
          description: 'Standard template sent with candidate offer letters.',
          body_text: `<p>Dear {{candidate_name}},</p>
<p>We are delighted to extend this formal offer of employment for the position of <strong>{{designation}}</strong> in the <strong>{{department}}</strong> department at <strong>{{company_name}}</strong>.</p>
<p>Please find attached your official <strong>{{document_type}}</strong> (Version {{document_version}}). This document contains complete details regarding your compensation package of <strong>{{annual_salary}}</strong>, expected date of joining (<strong>{{joining_date}}</strong>), and key terms of employment.</p>
<p>Please review the attached document carefully. Should you have any questions, feel free to reach out to your recruiter, {{recruiter_name}}.</p>
<p>We look forward to welcoming you to the team!</p>
<p>Warm regards,<br/><strong>{{sender_name}}</strong><br/>{{company_name}}</p>`,
          is_active: true,
        },
        {
          id: randomUUID(),
          tenant_id: tenantId,
          template_name: 'Appointment Letter Email',
          category: 'ONBOARDING',
          document_kind: 'APPOINTMENT_LETTER',
          subject: 'Letter of Appointment — {{candidate_name}} | {{company_name}}',
          description: 'Sent when issuing formal appointment letters.',
          body_text: `<p>Dear {{candidate_name}},</p>
<p>Congratulations! Following your successful onboarding process, we are pleased to issue your formal <strong>{{document_title}}</strong> as <strong>{{designation}}</strong> with <strong>{{company_name}}</strong>.</p>
<p>Please review the attached PDF document for your official terms of employment, reporting structure, and guidelines starting from {{joining_date}}.</p>
<p>Please sign and return an acknowledged copy at your earliest convenience.</p>
<p>Sincerely,<br/><strong>{{sender_name}}</strong><br/>{{company_name}}</p>`,
          is_active: true,
        },
        {
          id: randomUUID(),
          tenant_id: tenantId,
          template_name: 'Employment Contract Email',
          category: 'ONBOARDING',
          document_kind: 'EMPLOYMENT_CONTRACT',
          subject: 'Employment Agreement & Contract — {{company_name}}',
          description: 'Sent with employment contracts or agreements.',
          body_text: `<p>Dear {{candidate_name}},</p>
<p>Please find attached your official <strong>{{document_title}}</strong> for your role as <strong>{{designation}}</strong> with <strong>{{company_name}}</strong>.</p>
<p>Kindly review the contract clauses, intellectual property guidelines, and confidentiality terms detailed in the attached document.</p>
<p>Best regards,<br/><strong>{{sender_name}}</strong><br/>{{company_name}}</p>`,
          is_active: true,
        },
        {
          id: randomUUID(),
          tenant_id: tenantId,
          template_name: 'Non-Disclosure Agreement Email',
          category: 'ONBOARDING',
          document_kind: 'NDA',
          subject: 'Non-Disclosure & Confidentiality Agreement — {{company_name}}',
          description: 'Sent when asking candidates to review and sign NDAs.',
          body_text: `<p>Dear {{candidate_name}},</p>
<p>As part of your onboarding at <strong>{{company_name}}</strong>, please find attached the <strong>Non-Disclosure Agreement</strong> for your review and signature.</p>
<p>This agreement outlines the confidentiality obligations and standards associated with your employment.</p>
<p>Regards,<br/><strong>{{sender_name}}</strong><br/>{{company_name}}</p>`,
          is_active: true,
        },
        {
          id: randomUUID(),
          tenant_id: tenantId,
          template_name: 'Joining & Welcome Instructions Email',
          category: 'ONBOARDING',
          document_kind: 'JOINING_LETTER',
          subject: 'Welcome to {{company_name}}! Joining Instructions',
          description: 'Sent before joining with first-day details and instructions.',
          body_text: `<p>Dear {{candidate_name}},</p>
<p>A very warm welcome to <strong>{{company_name}}</strong>! We are excited to have you join us on <strong>{{joining_date}}</strong> as <strong>{{designation}}</strong>.</p>
<p>Please find attached your <strong>{{document_title}}</strong> containing day-one orientation details, reporting timings, and office contacts.</p>
<p>See you soon!</p>
<p>Warm regards,<br/><strong>{{sender_name}}</strong><br/>{{company_name}}</p>`,
          is_active: true,
        },
        {
          id: randomUUID(),
          tenant_id: tenantId,
          template_name: 'General HR Document Email',
          category: 'GENERAL',
          document_kind: 'GENERAL',
          subject: '{{document_title}} — {{company_name}}',
          description: 'Fallback email template for generic HR letters and certificates.',
          body_text: `<p>Dear {{candidate_name}},</p>
<p>Please find attached your official document: <strong>{{document_title}}</strong> (Version {{document_version}}) from <strong>{{company_name}}</strong>.</p>
<p>If you have any questions or require clarifications, please reply to this email or contact the HR department.</p>
<p>Regards,<br/><strong>{{sender_name}}</strong><br/>{{company_name}}</p>`,
          is_active: true,
        },
      ];

      await this.prisma.rndtechnosoft_email_templates.createMany({
        data: defaults,
        skipDuplicates: true,
      });
    }

    // Ensure document templates have their default_email_template_id linked if currently unset
    const unassociatedDocTemplates = await this.prisma.rndtechnosoft_document_templates.findMany({
      where: { tenant_id: tenantId, default_email_template_id: null },
      select: { id: true, template_kind: true, template_name: true },
    });

    if (unassociatedDocTemplates.length > 0) {
      const activeEmailTpls = await this.prisma.rndtechnosoft_email_templates.findMany({
        where: { tenant_id: tenantId, is_active: true },
        select: { id: true, document_kind: true, template_name: true },
      });

      for (const docTpl of unassociatedDocTemplates) {
        const match =
          activeEmailTpls.find((e) => e.document_kind === docTpl.template_kind) ||
          activeEmailTpls.find((e) => e.document_kind === 'GENERAL') ||
          activeEmailTpls[0];
        if (match) {
          await this.prisma.rndtechnosoft_document_templates.update({
            where: { id: docTpl.id },
            data: { default_email_template_id: match.id },
          });
        }
      }
    }
  }

  /**
   * Update the email template associated with a document template.
   */
  async updateDocumentTemplateEmailAssociation(
    tenantId: string,
    templateId: string,
    emailTemplateId: string | null,
    actor: AuthenticatedTenantUser,
  ) {
    if (!UUID_REGEX.test(templateId)) throw new NotFoundException('Document template not found.');
    if (emailTemplateId && !UUID_REGEX.test(emailTemplateId)) {
      throw new BadRequestException('Invalid email template ID.');
    }

    const docTpl = await this.prisma.rndtechnosoft_document_templates.findFirst({
      where: { tenant_id: tenantId, id: templateId },
    });
    if (!docTpl) throw new NotFoundException('Document template not found.');

    if (emailTemplateId) {
      const emailTpl = await this.prisma.rndtechnosoft_email_templates.findFirst({
        where: { tenant_id: tenantId, id: emailTemplateId, is_active: true },
      });
      if (!emailTpl) throw new NotFoundException('Email template not found in this workspace.');
    }

    const updated = await this.prisma.rndtechnosoft_document_templates.update({
      where: { id: docTpl.id },
      data: {
        default_email_template_id: emailTemplateId,
        updated_at: new Date(),
      },
    });

    await this.audit.log({
      tenantId,
      actorTenantMemberId: actor.tenantMemberId,
      actionCode: 'DOCUMENT_TEMPLATE_EMAIL_ASSOCIATION_UPDATED',
      entityType: 'document_template',
      entityId: docTpl.id,
      newValues: {
        templateName: docTpl.template_name,
        defaultEmailTemplateId: emailTemplateId,
      },
    });

    return {
      id: updated.id,
      templateName: updated.template_name,
      defaultEmailTemplateId: updated.default_email_template_id,
    };
  }

  /**
   * List reusable email templates.
   */
  async listEmailTemplates(tenantId: string, category?: string, documentKind?: string) {
    await this.ensureDefaultEmailTemplates(tenantId);

    const where: { tenant_id: string; is_active?: boolean; category?: string; document_kind?: string } = {
      tenant_id: tenantId,
      is_active: true,
    };
    if (category) where.category = category;
    if (documentKind) where.document_kind = documentKind;

    const list = await this.prisma.rndtechnosoft_email_templates.findMany({
      where,
      include: {
        rndtechnosoft_document_templates: {
          select: {
            id: true,
            template_name: true,
            template_kind: true,
          },
        },
      },
      orderBy: [{ category: 'asc' }, { template_name: 'asc' }],
    });

    return list.map((t) => ({
      ...t,
      templateName: t.template_name,
      documentKind: t.document_kind,
      bodyText: t.body_text,
      isActive: t.is_active,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
      linkedDocumentTemplates: t.rndtechnosoft_document_templates.map((d) => ({
        id: d.id,
        name: d.template_name,
        kind: d.template_kind,
      })),
    }));
  }

  /**
   * Get single email template.
   */
  async getEmailTemplate(tenantId: string, id: string) {
    if (!UUID_REGEX.test(id)) throw new NotFoundException('Email template not found.');

    const tpl = await this.prisma.rndtechnosoft_email_templates.findFirst({
      where: { tenant_id: tenantId, id },
    });
    if (!tpl) throw new NotFoundException('Email template not found.');
    return tpl;
  }

  /**
   * Create new reusable email template.
   */
  async createEmailTemplate(tenantId: string, dto: CreateEmailTemplateDto, actor: AuthenticatedTenantUser) {
    const created = await this.prisma.rndtechnosoft_email_templates.create({
      data: {
        id: randomUUID(),
        tenant_id: tenantId,
        template_name: dto.templateName.trim(),
        category: dto.category.trim(),
        document_kind: dto.documentKind?.trim() || 'GENERAL',
        subject: dto.subject.trim(),
        description: dto.description?.trim() || null,
        body_text: dto.bodyText,
        is_active: dto.isActive ?? true,
      },
    });

    await this.audit.log({
      tenantId,
      actorTenantMemberId: actor.tenantMemberId,
      actionCode: 'EMAIL_TEMPLATE_CREATED',
      entityType: 'email_template',
      entityId: created.id,
      newValues: { templateName: created.template_name },
    });

    return created;
  }

  /**
   * Update existing email template.
   */
  async updateEmailTemplate(tenantId: string, id: string, dto: UpdateEmailTemplateDto, actor: AuthenticatedTenantUser) {
    if (!UUID_REGEX.test(id)) throw new NotFoundException('Email template not found.');

    const existing = await this.prisma.rndtechnosoft_email_templates.findFirst({
      where: { tenant_id: tenantId, id },
    });
    if (!existing) throw new NotFoundException('Email template not found.');

    const updated = await this.prisma.rndtechnosoft_email_templates.update({
      where: { id: existing.id },
      data: {
        template_name: dto.templateName !== undefined ? dto.templateName.trim() : existing.template_name,
        category: dto.category !== undefined ? dto.category.trim() : existing.category,
        document_kind: dto.documentKind !== undefined ? dto.documentKind.trim() : existing.document_kind,
        subject: dto.subject !== undefined ? dto.subject.trim() : existing.subject,
        description: dto.description !== undefined ? dto.description?.trim() || null : existing.description,
        body_text: dto.bodyText !== undefined ? dto.bodyText : existing.body_text,
        is_active: dto.isActive !== undefined ? dto.isActive : existing.is_active,
        updated_at: new Date(),
      },
    });

    await this.audit.log({
      tenantId,
      actorTenantMemberId: actor.tenantMemberId,
      actionCode: 'EMAIL_TEMPLATE_UPDATED',
      entityType: 'email_template',
      entityId: updated.id,
      newValues: { templateName: updated.template_name },
    });

    return updated;
  }

  /**
   * Duplicate existing email template.
   */
  async duplicateEmailTemplate(tenantId: string, id: string, actor: AuthenticatedTenantUser) {
    const existing = await this.getEmailTemplate(tenantId, id);

    const duplicated = await this.prisma.rndtechnosoft_email_templates.create({
      data: {
        id: randomUUID(),
        tenant_id: tenantId,
        template_name: `${existing.template_name} (Copy)`,
        category: existing.category,
        document_kind: existing.document_kind,
        subject: existing.subject,
        description: existing.description,
        body_text: existing.body_text,
        is_active: true,
      },
    });

    await this.audit.log({
      tenantId,
      actorTenantMemberId: actor.tenantMemberId,
      actionCode: 'EMAIL_TEMPLATE_DUPLICATED',
      entityType: 'email_template',
      entityId: duplicated.id,
      newValues: { originalId: id, newName: duplicated.template_name },
    });

    return duplicated;
  }

  /**
   * Delete or deactivate email template.
   */
  async deleteEmailTemplate(tenantId: string, id: string, actor: AuthenticatedTenantUser) {
    if (!UUID_REGEX.test(id)) throw new NotFoundException('Email template not found.');

    const existing = await this.prisma.rndtechnosoft_email_templates.findFirst({
      where: { tenant_id: tenantId, id },
    });
    if (!existing) throw new NotFoundException('Email template not found.');

    await this.prisma.rndtechnosoft_email_templates.update({
      where: { id: existing.id },
      data: { is_active: false, updated_at: new Date() },
    });

    await this.audit.log({
      tenantId,
      actorTenantMemberId: actor.tenantMemberId,
      actionCode: 'EMAIL_TEMPLATE_DEACTIVATED',
      entityType: 'email_template',
      entityId: existing.id,
    });

    return { success: true, message: 'Email template deactivated successfully' };
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // DYNAMIC EMAIL PREVIEW AND SENDING
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Dynamic placeholder resolution for email subject and body.
   */
  resolveEmailPlaceholders(text: string, values: Record<string, string>): { resolved: string; unresolvedPlaceholders: string[] } {
    const resolved = text.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (match, key) => {
      if (values[key] !== undefined && values[key] !== null) {
        return escapeHtml(values[key]);
      }
      return match;
    });

    const unresolved: string[] = [];
    const matches = resolved.matchAll(/\{\{([a-zA-Z0-9_]+)\}\}/g);
    for (const m of matches) {
      if (!unresolved.includes(m[1])) {
        unresolved.push(m[1]);
      }
    }

    return { resolved, unresolvedPlaceholders: unresolved };
  }

  /**
   * Previews an email composition for a candidate document with all placeholders evaluated.
   */
  async previewEmail(
    tenantId: string,
    candidateId: string,
    documentId: string,
    options?: { templateId?: string; versionId?: string },
  ) {
    if (!UUID_REGEX.test(candidateId) || !UUID_REGEX.test(documentId)) {
      throw new NotFoundException('Document not found.');
    }

    await this.ensureDefaultEmailTemplates(tenantId);

    const doc = await this.get(tenantId, candidateId, documentId);
    const candidateData = await this.getCandidatePlaceholders(tenantId, candidateId);

    // Pick target version: prefer the latest saved version record from rndtechnosoft_candidate_document_versions
    const latestVer = await this.prisma.rndtechnosoft_candidate_document_versions.findFirst({
      where: { tenant_id: tenantId, document_id: doc.id },
      orderBy: { version_number: 'desc' },
    });

    let targetVersion = {
      id: latestVer?.id || doc.id,
      versionNumber: latestVer?.version_number || doc.versionNumber,
      title: latestVer?.title || doc.documentTitle,
    };
    if (options?.versionId && UUID_REGEX.test(options.versionId)) {
      const ver = await this.prisma.rndtechnosoft_candidate_document_versions.findFirst({
        where: { tenant_id: tenantId, document_id: doc.id, id: options.versionId },
      });
      if (ver) {
        targetVersion = {
          id: ver.id,
          versionNumber: ver.version_number,
          title: ver.title,
        };
      }
    }

    // Determine email template
    let template = null;
    let associatedTemplateId: string | null = null;
    if (doc.templateId) {
      const docTpl = await this.prisma.rndtechnosoft_document_templates.findFirst({
        where: { tenant_id: tenantId, id: doc.templateId },
        select: { default_email_template_id: true },
      });
      associatedTemplateId = docTpl?.default_email_template_id ?? null;
    }

    if (options?.templateId && UUID_REGEX.test(options.templateId)) {
      template = await this.prisma.rndtechnosoft_email_templates.findFirst({
        where: { tenant_id: tenantId, id: options.templateId, is_active: true },
      });
    }

    if (!template && associatedTemplateId) {
      template = await this.prisma.rndtechnosoft_email_templates.findFirst({
        where: { tenant_id: tenantId, id: associatedTemplateId, is_active: true },
      });
    }

    if (!template) {
      // Find template matching document kind
      template = await this.prisma.rndtechnosoft_email_templates.findFirst({
        where: { tenant_id: tenantId, document_kind: doc.documentType, is_active: true },
      });
    }

    if (!template) {
      // Fallback to general template or first available template
      template = await this.prisma.rndtechnosoft_email_templates.findFirst({
        where: { tenant_id: tenantId, is_active: true },
        orderBy: { created_at: 'asc' },
      });
    }

    const availableTemplates = await this.listEmailTemplates(tenantId);

    // Build values dictionary
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(candidateData.resolvedPlaceholders)) {
      if (v !== null) values[k] = v;
    }
    values.document_title = doc.documentTitle;
    values.document_type = doc.typeLabel;
    values.document_version = `v${targetVersion.versionNumber}`;
    values.document_status = doc.documentStatus;
    values.current_date = formatLetterDate(new Date());
    values.sender_name = values.sender_name || values.recruiter_name || 'HR Team';
    values.recruiter_name = values.recruiter_name || 'your recruiter';

    const subjectTemplate = template?.subject || `{{document_title}} — {{company_name}}`;
    const bodyTemplate = template?.body_text || `<p>Dear {{candidate_name}},</p><p>Please find attached your {{document_title}}.</p>`;

    const { resolved: resolvedSubject, unresolvedPlaceholders: subjUnresolved } = this.resolveEmailPlaceholders(subjectTemplate, values);
    const { resolved: resolvedBody, unresolvedPlaceholders: bodyUnresolved } = this.resolveEmailPlaceholders(bodyTemplate, values);

    const allUnresolved = Array.from(new Set([...subjUnresolved, ...bodyUnresolved]));
    const candidate = candidateData.candidate;
    const attachmentFilename = `${sanitizeFilename(candidate.fullName)}_${sanitizeFilename(doc.documentTitle)}_v${targetVersion.versionNumber}.pdf`;

    return {
      templateId: template?.id ?? null,
      templateName: template?.template_name ?? null,
      associatedTemplateId,
      documentTemplateId: doc.templateId ?? null,
      recipientEmail: candidate.email,
      candidateName: candidate.fullName,
      subject: resolvedSubject,
      bodyHtml: resolvedBody,
      attachmentFilename,
      versionNumber: targetVersion.versionNumber,
      versionId: targetVersion.id,
      unresolvedPlaceholders: allUnresolved,
      hasUnresolvedPlaceholders: allUnresolved.length > 0,
      availableTemplates: availableTemplates.map((t) => ({
        id: t.id,
        name: t.template_name,
        category: t.category,
        documentKind: t.document_kind,
      })),
      supportedPlaceholders: [
        'candidate_name',
        'candidate_email',
        'candidate_id',
        'designation',
        'department',
        'joining_date',
        'annual_salary',
        'company_name',
        'recruiter_name',
        'document_title',
        'document_type',
        'document_version',
        'document_status',
        'current_date',
        'sender_name',
      ],
    };
  }

  /**
   * Sends the candidate document as a high-fidelity PDF attachment via email.
   * Records sending history, snapshot attachment, and transitions document status to SENT.
   */
  async sendEmail(
    tenantId: string,
    candidateId: string,
    documentId: string,
    dto: SendCandidateDocumentEmailDto,
    actor: AuthenticatedTenantUser,
  ) {
    if (!UUID_REGEX.test(candidateId) || !UUID_REGEX.test(documentId)) {
      throw new NotFoundException('Document not found.');
    }

    const doc = await this.prisma.rndtechnosoft_candidate_documents.findFirst({
      where: { tenant_id: tenantId, candidate_id: candidateId, id: documentId },
    });
    if (!doc) throw new NotFoundException('Candidate document not found.');

    const candidate = await this.prisma.rndtechnosoft_candidates.findFirst({
      where: { tenant_id: tenantId, id: candidateId },
    });
    if (!candidate) throw new NotFoundException('Candidate not found.');

    // Workflow validation: Prevent sending a rejected, withdrawn, or in-review document
    if (['REJECTED', 'WITHDRAWN'].includes(doc.document_status)) {
      throw new BadRequestException(
        `Cannot send a document with status ${doc.document_status}. Please reopen or update the document first.`,
      );
    }
    if (doc.document_status !== 'APPROVED' && !SENT_STATUSES.includes(doc.document_status)) {
      throw new BadRequestException(
        doc.document_status === 'IN_REVIEW'
          ? 'This letter is waiting for approval. It can be sent once it is approved.'
          : 'Submit this letter for approval first. It can be sent once someone else approves it.',
      );
    }

    // Determine target version
    let targetVersionId: string | null = null;
    let targetVersionNumber = doc.version_number;

    if (dto.versionId && UUID_REGEX.test(dto.versionId)) {
      const ver = await this.prisma.rndtechnosoft_candidate_document_versions.findFirst({
        where: { tenant_id: tenantId, document_id: doc.id, id: dto.versionId },
      });
      if (ver) {
        targetVersionId = ver.id;
        targetVersionNumber = ver.version_number;
      }
    }

    if (!targetVersionId) {
      const latestVer = await this.prisma.rndtechnosoft_candidate_document_versions.findFirst({
        where: { tenant_id: tenantId, document_id: doc.id },
        orderBy: { version_number: 'desc' },
      });
      if (latestVer) {
        targetVersionId = latestVer.id;
        targetVersionNumber = latestVer.version_number;
      }
    }

    // Generate exact PDF snapshot for the version
    let pdfExport: { bytes: Buffer; filename: string };
    if (targetVersionId) {
      try {
        pdfExport = await this.exportVersionPdf(tenantId, candidateId, documentId, targetVersionId);
      } catch {
        pdfExport = await this.exportPdf(tenantId, candidateId, documentId);
      }
    } else {
      pdfExport = await this.exportPdf(tenantId, candidateId, documentId);
    }

    const idempotencyKey = dto.idempotencyKey?.trim() || `cand-doc-${doc.id}-v${targetVersionNumber}-${Date.now()}`;

    // Send email using OnboardingMailerService
    const outcome = await this.onboardingMailer.send({
      tenantId,
      idempotencyKey,
      templateCode: `CANDIDATE_DOC_${doc.document_type}`,
      to: dto.recipientEmail.trim().toLowerCase(),
      subject: dto.subject.trim(),
      text: stripHtml(dto.bodyHtml),
      html: dto.bodyHtml,
      candidateId,
      initiatedBy: {
        tenantMemberId: actor.tenantMemberId,
        userId: actor.userId,
      },
      attachments: [
        {
          filename: pdfExport.filename,
          content: Buffer.from(pdfExport.bytes),
          contentType: 'application/pdf',
        },
      ],
    });

    const isSuccess = outcome.status === 'SENT' || (outcome as any).success === true;

    const emailRecord = await this.prisma.$transaction(async (tx) => {
      // 1. Record sending in rndtechnosoft_candidate_document_emails
      const createdEmail = await tx.rndtechnosoft_candidate_document_emails.create({
        data: {
          id: randomUUID(),
          tenant_id: tenantId,
          candidate_id: candidateId,
          document_id: doc.id,
          version_id: targetVersionId ?? null,
          version_number: targetVersionNumber,
          email_template_id: (dto.emailTemplateId || dto.templateId) ?? null,
          sender_tenant_member_id: actor.tenantMemberId,
          sender_email: outcome.sentFrom ?? null,
          recipient_email: dto.recipientEmail.trim().toLowerCase(),
          cc_emails: dto.ccEmails?.trim() || null,
          bcc_emails: dto.bccEmails?.trim() || null,
          subject: dto.subject.trim(),
          body_html: dto.bodyHtml,
          attachment_filename: pdfExport.filename,
          delivery_status: isSuccess ? 'SENT' : 'FAILED',
          error_message: outcome.error,
          idempotency_key: idempotencyKey,
        },
      });

      // 2. Update document metadata
      if (isSuccess) {
        await tx.rndtechnosoft_candidate_documents.update({
          where: { id: doc.id },
          data: {
            document_status: 'SENT',
            email_status: 'SENT',
            last_sent_at: new Date(),
            last_sent_by_tenant_member_id: actor.tenantMemberId,
            updated_at: new Date(),
          },
        });

        // Sync linked offer if OFFER_LETTER
        if (doc.document_type === 'OFFER_LETTER') {
          const linkedOffer = await tx.rndtechnosoft_offers.findFirst({
            where: { tenant_id: tenantId, candidate_document_id: doc.id },
          });
          if (linkedOffer) {
            await tx.rndtechnosoft_offers.update({
              where: { tenant_id_id: { tenant_id: tenantId, id: linkedOffer.id } },
              data: {
                offer_status: 'SENT',
                sent_at: new Date(),
                sent_by_tenant_member_id: actor.tenantMemberId,
                updated_at: new Date(),
              },
            });
          }
        }

        // 3. Status history entry
        if (doc.document_status !== 'SENT') {
          await tx.rndtechnosoft_candidate_document_status_history.create({
            data: {
              id: randomUUID(),
              tenant_id: tenantId,
              document_id: doc.id,
              from_status: doc.document_status,
              to_status: 'SENT',
              reason: `Document sent via email to ${dto.recipientEmail}`,
              changed_by_tenant_member_id: actor.tenantMemberId,
            },
          });
        }

        // 4. Candidate timeline event
        await tx.rndtechnosoft_candidate_events.create({
          data: {
            id: randomUUID(),
            tenant_id: tenantId,
            candidate_id: candidateId,
            event_type: 'DOCUMENT_SENT',
            summary: `Document "${doc.document_title}" (v${targetVersionNumber}) sent to ${dto.recipientEmail}`,
            notes: `Subject: ${dto.subject}`,
            actor_tenant_member_id: actor.tenantMemberId,
            metadata: {
              documentId: doc.id,
              versionNumber: targetVersionNumber,
              recipient: dto.recipientEmail,
            },
          },
        });
      } else {
        await tx.rndtechnosoft_candidate_documents.update({
          where: { id: doc.id },
          data: {
            email_status: 'FAILED',
            updated_at: new Date(),
          },
        });
      }

      return createdEmail;
    });

    await this.audit.log({
      tenantId,
      actorTenantMemberId: actor.tenantMemberId,
      actionCode: isSuccess ? 'CANDIDATE_DOCUMENT_EMAIL_SENT' : 'CANDIDATE_DOCUMENT_EMAIL_FAILED',
      entityType: 'candidate_document',
      entityId: doc.id,
      newValues: {
        recipient: dto.recipientEmail,
        versionNumber: targetVersionNumber,
        status: outcome.status,
        error: outcome.error,
      },
    });

    return {
      success: isSuccess,
      outcome,
      emailId: emailRecord.id,
      deliveryStatus: emailRecord.delivery_status,
      documentStatus: isSuccess ? 'SENT' : doc.document_status,
      attachmentFilename: emailRecord.attachment_filename,
    };
  }

  /**
   * Retrieve email sending history for a candidate document.
   */
  async listEmails(tenantId: string, candidateId: string, documentId: string) {
    if (!UUID_REGEX.test(candidateId) || !UUID_REGEX.test(documentId)) {
      throw new NotFoundException('Document not found.');
    }

    const emails = await this.prisma.rndtechnosoft_candidate_document_emails.findMany({
      where: { tenant_id: tenantId, document_id: documentId },
      orderBy: { sent_at: 'desc' },
      take: 50,
      include: {
        sender: {
          select: { rndtechnosoft_users: { select: { display_name: true, email: true } } },
        },
      },
    });

    return emails.map((e) => ({
      id: e.id,
      versionNumber: e.version_number,
      recipientEmail: e.recipient_email,
      ccEmails: e.cc_emails,
      bccEmails: e.bcc_emails,
      subject: e.subject,
      deliveryStatus: e.delivery_status,
      errorMessage: e.error_message,
      sentAt: e.sent_at,
      attachmentFilename: e.attachment_filename,
      senderName: e.sender?.rndtechnosoft_users.display_name || e.sender?.rndtechnosoft_users.email || e.sender_email || 'System',
      canRetry: e.delivery_status === 'FAILED',
    }));
  }

  /**
   * Retry sending a previously failed email.
   */
  async retryEmail(
    tenantId: string,
    candidateId: string,
    documentId: string,
    emailId: string,
    actor: AuthenticatedTenantUser,
  ) {
    if (!UUID_REGEX.test(candidateId) || !UUID_REGEX.test(documentId) || !UUID_REGEX.test(emailId)) {
      throw new NotFoundException('Email record not found.');
    }

    const email = await this.prisma.rndtechnosoft_candidate_document_emails.findFirst({
      where: { tenant_id: tenantId, id: emailId, document_id: documentId },
    });
    if (!email) throw new NotFoundException('Email delivery record not found.');

    return this.sendEmail(
      tenantId,
      candidateId,
      documentId,
      {
        versionId: email.version_id ?? undefined,
        recipientEmail: email.recipient_email,
        ccEmails: email.cc_emails ?? undefined,
        bccEmails: email.bcc_emails ?? undefined,
        subject: email.subject,
        bodyHtml: email.body_html,
        idempotencyKey: `retry-${email.id}-${Date.now()}`,
      },
      actor,
    );
  }

  // ── Central Document Listing ────────────────────────────────

  async listAll(tenantId: string, query: ListAllDocumentsQueryDto, actor: AuthenticatedTenantUser) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));

    const where: Prisma.rndtechnosoft_candidate_documentsWhereInput = {
      tenant_id: tenantId,
      // Candidates' letters only; exit letters are listed on the exit.
      candidate_id: { not: null },
      ...(query.type ? { document_type: query.type } : {}),
      ...(query.status ? { document_status: query.status } : {}),
      ...(query.emailStatus ? { email_status: query.emailStatus } : {}),
      ...(query.templateId ? { template_id: query.templateId } : {}),
      ...(query.candidateId ? { candidate_id: query.candidateId } : {}),
      ...(query.employeeId ? { employee_id: query.employeeId } : {}),
    };

    if (query.search && query.search.trim()) {
      const s = query.search.trim();
      where.OR = [
        { document_title: { contains: s, mode: 'insensitive' } },
        { rendered_title: { contains: s, mode: 'insensitive' } },
        { rndtechnosoft_candidates: { full_name: { contains: s, mode: 'insensitive' } } },
        { rndtechnosoft_candidates: { candidate_code: { contains: s, mode: 'insensitive' } } },
        { rndtechnosoft_employees: { first_name: { contains: s, mode: 'insensitive' } } },
        { rndtechnosoft_employees: { last_name: { contains: s, mode: 'insensitive' } } },
        { rndtechnosoft_employees: { employee_code: { contains: s, mode: 'insensitive' } } },
      ];
    }

    const [rows, total, statusGroups, typeGroups, totalAll] = await Promise.all([
      this.prisma.rndtechnosoft_candidate_documents.findMany({
        where,
        orderBy: [{ updated_at: 'desc' }, { created_at: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          rndtechnosoft_candidates: { select: { id: true, full_name: true, candidate_code: true, email: true } },
          rndtechnosoft_employees: { select: { id: true, first_name: true, last_name: true, employee_code: true } },
          rndtechnosoft_document_templates: { select: { id: true, template_name: true, template_kind: true } },
          rndtechnosoft_offers: { select: { id: true, offer_code: true, offer_status: true } },
          created_by: { select: { rndtechnosoft_users: { select: { display_name: true, email: true } } } },
          updated_by: { select: { rndtechnosoft_users: { select: { display_name: true, email: true } } } },
          last_sent_by: { select: { rndtechnosoft_users: { select: { display_name: true, email: true } } } },
          _count: {
            select: {
              rndtechnosoft_candidate_document_versions: true,
              rndtechnosoft_candidate_document_emails: true,
            },
          },
        },
      }),
      this.prisma.rndtechnosoft_candidate_documents.count({ where }),
      this.prisma.rndtechnosoft_candidate_documents.groupBy({
        by: ['document_status'],
        where: { tenant_id: tenantId, candidate_id: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.rndtechnosoft_candidate_documents.groupBy({
        by: ['document_type'],
        where: { tenant_id: tenantId, candidate_id: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.rndtechnosoft_candidate_documents.count({ where: { tenant_id: tenantId, candidate_id: { not: null } } }),
    ]);

    const statusCounts: Record<string, number> = {
      ALL: totalAll,
      DRAFT: 0,
      IN_REVIEW: 0,
      APPROVED: 0,
      SENT: 0,
      DELIVERED: 0,
      VIEWED: 0,
      ACCEPTED: 0,
      REJECTED: 0,
      EXPIRED: 0,
      WITHDRAWN: 0,
    };
    for (const g of statusGroups) {
      statusCounts[g.document_status] = g._count._all;
    }

    // ALL is every type together, so the "All documents" tab never shows 0 beside a full list.
    const typeCounts: Record<string, number> = { ALL: 0 };
    for (const g of typeGroups) {
      typeCounts[g.document_type] = g._count._all;
      typeCounts.ALL += g._count._all;
    }

    return {
      items: rows.map((row) => ({
        id: row.id,
        documentTitle: row.document_title,
        documentType: row.document_type,
        typeLabel: KIND_DISPLAY_NAMES[row.document_type] ?? row.document_type.replace(/_/g, ' '),
        documentStatus: row.document_status,
        versionNumber: row.version_number,
        versionsCount: row._count.rndtechnosoft_candidate_document_versions,
        emailsCount: row._count.rndtechnosoft_candidate_document_emails,
        candidate: row.rndtechnosoft_candidates && {
          id: row.rndtechnosoft_candidates.id,
          name: row.rndtechnosoft_candidates.full_name,
          code: row.rndtechnosoft_candidates.candidate_code,
          email: row.rndtechnosoft_candidates.email,
        },
        employee: row.rndtechnosoft_employees
          ? {
              id: row.rndtechnosoft_employees.id,
              name: [row.rndtechnosoft_employees.first_name, row.rndtechnosoft_employees.last_name].filter(Boolean).join(' '),
              code: row.rndtechnosoft_employees.employee_code,
            }
          : null,
        template: row.rndtechnosoft_document_templates
          ? {
              id: row.rndtechnosoft_document_templates.id,
              name: row.rndtechnosoft_document_templates.template_name,
              kind: row.rndtechnosoft_document_templates.template_kind,
            }
          : null,
        offer: row.rndtechnosoft_offers[0]
          ? {
              id: row.rndtechnosoft_offers[0].id,
              code: row.rndtechnosoft_offers[0].offer_code,
              status: row.rndtechnosoft_offers[0].offer_status,
            }
          : null,
        emailStatus: row.email_status,
        lastSentAt: row.last_sent_at?.toISOString() ?? null,
        lastSentByName: row.last_sent_by?.rndtechnosoft_users.display_name || row.last_sent_by?.rndtechnosoft_users.email || null,
        createdByName: row.created_by?.rndtechnosoft_users.display_name || row.created_by?.rndtechnosoft_users.email || null,
        updatedByName: row.updated_by?.rndtechnosoft_users.display_name || row.updated_by?.rndtechnosoft_users.email || null,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
      statusCounts,
      typeCounts,
    };
  }

  // ── Offer & Document Lifecycle Synchronization ─────────────

  mapDocStatusToOfferStatus(docStatus: string): string {
    switch (docStatus) {
      case 'DRAFT': return 'DRAFT';
      case 'IN_REVIEW': return 'PENDING_APPROVAL';
      case 'APPROVED': return 'APPROVED';
      case 'SENT':
      case 'DELIVERED':
      case 'VIEWED': return 'SENT';
      case 'ACCEPTED': return 'ACCEPTED';
      case 'REJECTED': return 'DECLINED';
      case 'EXPIRED': return 'EXPIRED';
      case 'WITHDRAWN': return 'WITHDRAWN';
      default: return 'DRAFT';
    }
  }

  mapOfferStatusToDocStatus(offerStatus: string): string {
    switch (offerStatus) {
      case 'DRAFT': return 'DRAFT';
      case 'PENDING_APPROVAL': return 'IN_REVIEW';
      case 'APPROVED': return 'APPROVED';
      case 'SENT': return 'SENT';
      case 'ACCEPTED': return 'ACCEPTED';
      case 'DECLINED': return 'REJECTED';
      case 'EXPIRED': return 'EXPIRED';
      case 'WITHDRAWN': return 'WITHDRAWN';
      default: return 'DRAFT';
    }
  }

  private async generateOfferCode(tenantId: string): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const year = new Date().getFullYear();
      const num = randomInt(100000, 1000000);
      const code = `OFR-${year}-${num}`;
      const existing = await this.prisma.rndtechnosoft_offers.findFirst({
        where: { tenant_id: tenantId, offer_code: code },
        select: { id: true },
      });
      if (!existing) return code;
    }
    return `OFR-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;
  }

  private async syncOfferForDocument(
    tx: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    candidateId: string,
    doc: {
      id: string;
      documentTitle: string;
      documentStatus: string;
      renderedTitle: string;
      renderedBody: string;
      renderedDocument: unknown;
      templateVersionId?: string | null;
      createdByTenantMemberId?: string | null;
    },
    actor: AuthenticatedTenantUser,
  ) {
    const linkedOffer = await tx.rndtechnosoft_offers.findFirst({
      where: { tenant_id: tenantId, candidate_document_id: doc.id },
    });

    if (linkedOffer) {
      const newOfferStatus = doc.documentStatus ? this.mapDocStatusToOfferStatus(doc.documentStatus) : linkedOffer.offer_status;
      const needsSentLetter = ['SENT', 'ACCEPTED', 'DECLINED'].includes(newOfferStatus);
      await tx.rndtechnosoft_offers.update({
        where: { tenant_id_id: { tenant_id: tenantId, id: linkedOffer.id } },
        data: {
          rendered_title: doc.renderedTitle || doc.documentTitle,
          rendered_body: doc.renderedBody || 'Offer of employment',
          rendered_document: doc.renderedDocument as Prisma.InputJsonValue,
          offer_status: newOfferStatus,
          updated_at: new Date(),
          ...(needsSentLetter && !linkedOffer.sent_at
            ? { sent_at: new Date(), sent_by_tenant_member_id: linkedOffer.sent_by_tenant_member_id ?? actor.tenantMemberId }
            : {}),
          ...(newOfferStatus === 'ACCEPTED' && !linkedOffer.responded_at
            ? { responded_at: new Date() }
            : {}),
        },
      });
      return;
    }

    // Check if candidate already has an open offer without document
    const openWithoutDoc = await tx.rndtechnosoft_offers.findFirst({
      where: {
        tenant_id: tenantId,
        candidate_id: candidateId,
        candidate_document_id: null,
        offer_status: { in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'] },
      },
      orderBy: { created_at: 'desc' },
    });

    if (openWithoutDoc) {
      await tx.rndtechnosoft_offers.update({
        where: { tenant_id_id: { tenant_id: tenantId, id: openWithoutDoc.id } },
        data: {
          candidate_document_id: doc.id,
          rendered_title: doc.renderedTitle || doc.documentTitle,
          rendered_body: doc.renderedBody || 'Offer of employment',
          rendered_document: doc.renderedDocument as Prisma.InputJsonValue,
          updated_at: new Date(),
        },
      });
      return;
    }

    // Fetch candidate
    const candidate = await tx.rndtechnosoft_candidates.findFirst({
      where: { tenant_id: tenantId, id: candidateId },
      include: {
        rndtechnosoft_designations: true,
        rndtechnosoft_departments: true,
        rndtechnosoft_employment_types: true,
        rndtechnosoft_offers: {
          where: { offer_status: { in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'] } },
        },
      },
    });
    if (!candidate) return;

    // Resolve template version
    let templateVersionId = doc.templateVersionId;
    if (!templateVersionId) {
      const defaultVer = await tx.rndtechnosoft_document_template_versions.findFirst({
        where: {
          tenant_id: tenantId,
          version_status: 'APPROVED',
          rndtechnosoft_document_templates: { template_kind: 'OFFER_LETTER', is_archived: false },
        },
        orderBy: { version_number: 'desc' },
        select: { id: true },
      });
      templateVersionId = defaultVer?.id;
    }
    if (!templateVersionId) {
      const anyVer = await tx.rndtechnosoft_document_template_versions.findFirst({
        where: { tenant_id: tenantId },
        select: { id: true },
      });
      templateVersionId = anyVer?.id;
    }
    if (!templateVersionId) return;

    const initialStatus = this.mapDocStatusToOfferStatus(doc.documentStatus || 'DRAFT');

    // If candidate has an open offer, we cannot violate uq_offers_one_open
    if (candidate.rndtechnosoft_offers.length > 0 && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'].includes(initialStatus)) {
      const priorWithoutDoc = candidate.rndtechnosoft_offers.find((p) => !p.candidate_document_id);
      if (priorWithoutDoc) {
        await tx.rndtechnosoft_offers.update({
          where: { tenant_id_id: { tenant_id: tenantId, id: priorWithoutDoc.id } },
          data: {
            candidate_document_id: doc.id,
            rendered_title: doc.renderedTitle || doc.documentTitle,
            rendered_body: doc.renderedBody || 'Offer of employment',
            rendered_document: doc.renderedDocument as Prisma.InputJsonValue,
            template_version_id: templateVersionId,
            updated_at: new Date(),
          },
        });
        return;
      }

      // If existing open offer is DRAFT, update it to link to this document
      const draftOffer = candidate.rndtechnosoft_offers.find((p) => p.offer_status === 'DRAFT');
      if (draftOffer) {
        await tx.rndtechnosoft_offers.update({
          where: { tenant_id_id: { tenant_id: tenantId, id: draftOffer.id } },
          data: {
            candidate_document_id: doc.id,
            rendered_title: doc.renderedTitle || doc.documentTitle,
            rendered_body: doc.renderedBody || 'Offer of employment',
            rendered_document: doc.renderedDocument as Prisma.InputJsonValue,
            template_version_id: templateVersionId,
            updated_at: new Date(),
          },
        });
        return;
      }

      // An open offer already exists (e.g. PENDING_APPROVAL, APPROVED, or SENT)
      // Do not create another open offer to preserve uq_offers_one_open
      return;
    }

    const offerCode = await this.generateOfferCode(tenantId);
    const offerId = randomUUID();
    const annualCtc = candidate.expected_salary ?? new Prisma.Decimal(0);
    const joiningDate = candidate.expected_joining_date ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const expiresOn = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const jobTitle = candidate.applied_position || candidate.rndtechnosoft_designations?.designation_name || doc.documentTitle;

    const isSentOrAnswered = ['SENT', 'ACCEPTED', 'DECLINED'].includes(initialStatus);

    await tx.rndtechnosoft_offers.create({
      data: {
        id: offerId,
        tenant_id: tenantId,
        candidate_id: candidateId,
        candidate_document_id: doc.id,
        offer_code: offerCode,
        template_version_id: templateVersionId,
        job_title: jobTitle.slice(0, 160),
        department_id: candidate.department_id,
        designation_id: candidate.designation_id,
        employment_type_id: candidate.employment_type_id,
        annual_ctc: annualCtc,
        currency_code: 'INR',
        joining_date: joiningDate,
        expires_on: expiresOn,
        offer_status: initialStatus,
        rendered_title: doc.renderedTitle || doc.documentTitle,
        rendered_body: doc.renderedBody || 'Offer of employment',
        rendered_document: doc.renderedDocument as Prisma.InputJsonValue,
        sent_at: isSentOrAnswered ? new Date() : null,
        sent_by_tenant_member_id: isSentOrAnswered ? actor.tenantMemberId : null,
        responded_at: initialStatus === 'ACCEPTED' ? new Date() : null,
        accepted_name: initialStatus === 'ACCEPTED' ? candidate.full_name : null,
        created_by_tenant_member_id: actor.tenantMemberId,
      },
    });

    await tx.rndtechnosoft_offer_components.create({
      data: {
        id: randomUUID(),
        tenant_id: tenantId,
        offer_id: offerId,
        component_label: 'Basic Salary',
        annual_amount: annualCtc,
        sort_order: 1,
      },
    });

    await tx.rndtechnosoft_candidate_events.create({
      data: {
        id: randomUUID(),
        tenant_id: tenantId,
        candidate_id: candidateId,
        event_type: 'OFFER_DRAFTED',
        summary: `Offer ${offerCode} created from document "${doc.documentTitle}"`,
        actor_tenant_member_id: actor.tenantMemberId,
        metadata: { offerId, offerCode, documentId: doc.id },
      },
    });
  }
}
