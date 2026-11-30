import { apiClient } from './client';

export type OrgUnitKind = 'department' | 'designation';

export interface OrgUnit {
  id: string;
  code: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
  /** People currently in this department or designation. */
  employees: number;
}

const path = (kind: OrgUnitKind) => (kind === 'department' ? '/tenant/departments' : '/tenant/designations');

export const orgStructureApi = {
  list: (kind: OrgUnitKind) => apiClient.get<{ data: OrgUnit[] }>(path(kind)).then((r) => r.data),
  create: (kind: OrgUnitKind, name: string) => apiClient.post<{ data: OrgUnit }>(path(kind), { name }).then((r) => r.data),
  update: (kind: OrgUnitKind, id: string, input: { name?: string; status?: OrgUnit['status'] }) =>
    apiClient.patch<{ data: OrgUnit }>(`${path(kind)}/${id}`, input).then((r) => r.data),
};
