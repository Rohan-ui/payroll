import 'reflect-metadata';
import { jest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { OrgStructureService, codeFromName } from '@/modules/tenants/org-structure.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { AuditService } from '@/modules/audit/audit.service';
import type { AuthenticatedTenantUser } from '@/common/interfaces/authenticated-user.interface';

const actor = { userId: 'u1', tenantMemberId: 'm1' } as AuthenticatedTenantUser;

function setup(existing: { clash?: boolean; codes?: string[] } = {}) {
  const designations = {
    findFirst: jest.fn(async (_args: { where: Record<string, unknown> }) => (existing.clash ? { id: 'x' } : null)),
    findMany: jest.fn(async () => (existing.codes ?? []).map((designation_code) => ({ designation_code }))),
    create: jest.fn(async (_args: { data: Record<string, unknown> }) => ({})),
  };
  const prisma = { rndtechnosoft_designations: designations } as unknown as PrismaService;
  const audit = { log: jest.fn(async () => undefined) } as unknown as AuditService;
  return { service: new OrgStructureService(prisma, audit), designations, audit };
}

describe('OrgStructureService', () => {
  it('builds codes from names', () => {
    expect(codeFromName('  Human Resources & Admin ')).toBe('HUMAN_RESOURCES_ADMIN');
    expect(codeFromName('***')).toBe('UNIT');
  });

  it('creates a designation scoped to the tenant, with a free code, and audits it', async () => {
    const { service, designations, audit } = setup({ codes: ['SALES_LEAD', 'SALES_LEAD_2'] });
    const row = await service.create('t1', 'designation', { name: 'Sales Lead' }, actor);
    expect(row).toMatchObject({ name: 'Sales Lead', code: 'SALES_LEAD_3', status: 'ACTIVE' });
    expect(designations.findFirst.mock.calls[0][0].where).toMatchObject({ tenant_id: 't1', archived_at: null });
    expect(designations.create.mock.calls[0][0].data).toMatchObject({ tenant_id: 't1', designation_code: 'SALES_LEAD_3' });
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 't1', actionCode: 'DESIGNATION_CREATED' }));
  });

  it('refuses a duplicate name in the same workspace', async () => {
    const { service, designations } = setup({ clash: true });
    await expect(service.create('t1', 'designation', { name: 'sales lead' }, actor)).rejects.toBeInstanceOf(ConflictException);
    expect(designations.create).not.toHaveBeenCalled();
  });
});
