import { Prisma } from '@prisma/client';
import { inspectPdf } from '../../../test/support/pdf-content';
import { DocumentPdfService } from './document-pdf.service';
import { HR_COMMON_PLACEHOLDERS, formatInrFigure, salaryPlaceholders, sampleValues } from './document-templates';
import { DocNode, defaultDocument, documentText, fillDocument, parseDocument } from './rich-document';

const A4_HEIGHT = 841.89;
const keysIn = (node: DocNode, out = new Set<string>()): Set<string> => {
  for (const m of JSON.stringify(node).matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)) out.add(m[1]);
  return out;
};

describe('standard onboarding letters', () => {
  const known = new Set(HR_COMMON_PLACEHOLDERS.map((p) => p.key));

  it.each([
    ['OFFER_LETTER', ['OFFER LETTER', 'Annexure - A', 'Annexure - B', 'Acceptance of offer']],
    ['APPOINTMENT_LETTER', ['Letter of Appointment', '7. NOTICE PERIOD', "EMPLOYEE'S ACKNOWLEDGEMENT"]],
    ['NDA', ['NON-DISCLOSURE AGREEMENT', '9. NON-COMPETE CLAUSE', 'Accepted and Acknowledged']],
  ])('%s passes the template checks, uses only listed placeholders, and fills completely', (kind, headings) => {
    const doc = defaultDocument(kind) as DocNode;
    expect(() => parseDocument(kind, doc)).not.toThrow();
    const unknown = [...keysIn(doc)].filter((k) => !known.has(k));
    expect(unknown).toEqual([]);

    const filled = fillDocument(parseDocument(kind, doc), { ...sampleValues(kind), candidate_name: 'Sahil Bhanushali', company_name: 'RnD Technosoft' });
    const text = `${documentText(filled).title}\n${documentText(filled).body}`;
    expect(text).not.toMatch(/\{\{|\}\}/);
    expect(text).toContain('Sahil Bhanushali');
    expect(text).toContain('RnD Technosoft');
    for (const h of headings) expect(text).toContain(h);
  });

  it('names no company of its own: the company comes from the workspace', () => {
    for (const kind of ['OFFER_LETTER', 'APPOINTMENT_LETTER', 'NDA']) {
      expect(JSON.stringify(defaultDocument(kind))).not.toMatch(/RnD|Technosoft|Vapi|Ravi Shah/i);
    }
  });

  it('prints the appointment letter as a multi-page PDF with every value in place', async () => {
    const doc = fillDocument(parseDocument('APPOINTMENT_LETTER', defaultDocument('APPOINTMENT_LETTER')), {
      ...sampleValues('APPOINTMENT_LETTER'), candidate_name: 'Sahil Bhanushali', first_name: 'Sahil', notice_period: '2 months', probation_period: '6 months',
    });
    const pages = inspectPdf(await new DocumentPdfService().render({ companyName: 'RnD Technosoft', reference: '', dateText: '', title: 'LOA', body: '', document: doc }), A4_HEIGHT);
    expect(pages.length).toBeGreaterThan(3);
    const all = pages.flatMap((p) => p.texts.map((t) => t.text)).join(' ');
    expect(all).toMatch(/Dear\s+Sahil\s*,/);
    // Straight quotes: the PDF standard fonts drop curly ones.
    expect(all).toMatch(/company's/);
    expect(all).toContain('2 months');
  });
});

describe('salary placeholders from offer pay lines', () => {
  const d = (v: string) => new Prisma.Decimal(v);

  it('reads the Annexure A figures from the lines by name, monthly with annual twins', () => {
    const values = salaryPlaceholders(
      [
        { label: 'Basic Salary', annualAmount: d('156000') },
        { label: 'House Rent Allowance', annualAmount: d('58320') },
        { label: 'Employer PF (12%)', annualAmount: d('18720') },
        { label: 'Employer ESIC', annualAmount: d('6960') },
        { label: 'Employee PF', annualAmount: d('18720') },
        { label: 'Professional Tax', annualAmount: d('2400') },
      ],
      d('240000'),
    );
    expect(values).toMatchObject({
      basic_salary: '13,000', basic_salary_annual: '1,56,000', hra: '4,860', gross_salary: '17,860',
      pf_employer: '1,560', esic_employer: '580', total_b: '2,140',
      pf_employee: '1,560', pt: '200', total_c: '1,760', net_salary: '16,100',
      monthly_ctc: '20,000', annual_ctc: '2,40,000',
    });
    // Nothing is made up for a line that isn't there.
    expect(values.special_allowance).toBeUndefined();
    expect(values.esic_employee).toBeUndefined();
  });

  it('keeps paise exactly, with no floating point drift', () => {
    expect(salaryPlaceholders([{ label: 'Basic', annualAmount: d('100000.10') }], null)).toMatchObject({ basic_salary: '8,333.34', basic_salary_annual: '1,00,000.10' });
    expect(formatInrFigure(d('0.1').add(d('0.2')))).toBe('0.30');
  });

  it('returns nothing without pay lines or CTC', () => {
    expect(salaryPlaceholders([], null)).toEqual({});
  });
});
