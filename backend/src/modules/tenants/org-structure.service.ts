import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '@/prisma/prisma.service';
import { AuditService } from '@/modules/audit/audit.service';
import { AuthenticatedTenantUser } from '@/common/interfaces/authenticated-user.interface';
import { CreateOrgUnitDto, UpdateOrgUnitDto } from './dto/org-structure.dto';

export type OrgUnitKind = 'department' | 'designation';

export interface OrgUnitRow {
  id: string;
  code: string;
  name: string;
  status: string;
  employees: number;
}

const LABEL: Record<OrgUnitKind, string> = { department: 'Department', designation: 'Designation' };

/** Code from a name, e.g. "Human Resources" → "HUMAN_RESOURCES". */
export function codeFromName(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 56) || 'UNIT';
}

/**
 * Departments and designations managed from Settings. Everything else (onboarding,
 * employees, payroll policies) only reads them, so a change here shows up there.
 */
@Injectable()
export class OrgStructureService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, kind: OrgUnitKind): Promise<OrgUnitRow[]> {
    const where = { tenant_id: tenantId, archived_at: null };
    const count = { _count: { select: { rndtechnosoft_employee_employments: { where: { effective_to: null } } } } } as const;
    if (kind === 'department') {
      const rows = await this.prisma.rndtechnosoft_departments.findMany({ where, orderBy: { department_name: 'asc' }, include: count });
      return rows.map((r) => ({ id: r.id, code: r.department_code, name: r.department_name, status: r.department_status, employees: r._count.rndtechnosoft_employee_employments }));
    }
    const rows = await this.prisma.rndtechnosoft_designations.findMany({ where, orderBy: { designation_name: 'asc' }, include: count });
    return rows.map((r) => ({ id: r.id, code: r.designation_code, name: r.designation_name, status: r.designation_status, employees: r._count.rndtechnosoft_employee_employments }));
  }

  async create(tenantId: string, kind: OrgUnitKind, input: CreateOrgUnitDto, actor: AuthenticatedTenantUser) {
    const name = input.name.trim();
    await this.assertNameFree(tenantId, kind, name);
    const code = await this.freeCode(tenantId, kind, codeFromName(name));
    const id = randomUUID();
    if (kind === 'department') {
      await this.prisma.rndtechnosoft_departments.create({ data: { id, tenant_id: tenantId, department_code: code, department_name: name, department_status: 'ACTIVE' } });
    } else {
      await this.prisma.rndtechnosoft_designations.create({ data: { id, tenant_id: tenantId, designation_code: code, designation_name: name, designation_status: 'ACTIVE' } });
    }
    await this.log(tenantId, actor, kind, 'CREATED', id, undefined, { code, name });
    return { id, code, name, status: 'ACTIVE', employees: 0 };
  }

  async update(tenantId: string, kind: OrgUnitKind, id: string, input: UpdateOrgUnitDto, actor: AuthenticatedTenantUser) {
    const current = (await this.list(tenantId, kind)).find((r) => r.id === id);
    if (!current) throw new NotFoundException(`${LABEL[kind]} not found.`);
    const name = input.name?.trim();
    if (name && name.toLowerCase() !== current.name.toLowerCase()) await this.assertNameFree(tenantId, kind, name, id);
    const now = new Date();
    const where = { tenant_id_id: { tenant_id: tenantId, id } };
    if (kind === 'department') {
      await this.prisma.rndtechnosoft_departments.update({ where, data: { ...(name ? { department_name: name } : {}), ...(input.status ? { department_status: input.status } : {}), updated_at: now } });
    } else {
      await this.prisma.rndtechnosoft_designations.update({ where, data: { ...(name ? { designation_name: name } : {}), ...(input.status ? { designation_status: input.status } : {}), updated_at: now } });
    }
    const next = { ...current, name: name ?? current.name, status: input.status ?? current.status };
    await this.log(tenantId, actor, kind, 'UPDATED', id, { name: current.name, status: current.status }, { name: next.name, status: next.status });
    return next;
  }

  private async assertNameFree(tenantId: string, kind: OrgUnitKind, name: string, exceptId?: string) {
    const base = { tenant_id: tenantId, archived_at: null, ...(exceptId ? { id: { not: exceptId } } : {}) };
    const clash = kind === 'department'
      ? await this.prisma.rndtechnosoft_departments.findFirst({ where: { ...base, department_name: { equals: name, mode: 'insensitive' } }, select: { id: true } })
      : await this.prisma.rndtechnosoft_designations.findFirst({ where: { ...base, designation_name: { equals: name, mode: 'insensitive' } }, select: { id: true } });
    if (clash) throw new ConflictException(`A ${kind} called "${name}" already exists. Use that one or pick another name.`);
  }

  /** Codes are unique per workspace, archived rows included, so suffix until free. */
  private async freeCode(tenantId: string, kind: OrgUnitKind, base: string): Promise<string> {
    const taken = kind === 'department'
      ? (await this.prisma.rndtechnosoft_departments.findMany({ where: { tenant_id: tenantId, department_code: { startsWith: base } }, select: { department_code: true } })).map((r) => r.department_code)
      : (await this.prisma.rndtechnosoft_designations.findMany({ where: { tenant_id: tenantId, designation_code: { startsWith: base } }, select: { designation_code: true } })).map((r) => r.designation_code);
    const used = new Set(taken);
    if (!used.has(base)) return base;
    for (let n = 2; ; n += 1) if (!used.has(`${base}_${n}`)) return `${base}_${n}`;
  }

  private log(tenantId: string, actor: AuthenticatedTenantUser, kind: OrgUnitKind, action: 'CREATED' | 'UPDATED', id: string, oldValues?: Record<string, string>, newValues?: Record<string, string>) {
    return this.audit.log({
      tenantId,
      actorUserId: actor.userId,
      actorTenantMemberId: actor.tenantMemberId,
      actionCode: `${kind.toUpperCase()}_${action}`,
      entityType: kind.toUpperCase(),
      entityId: id,
      oldValues,
      newValues,
    });
  }
}
