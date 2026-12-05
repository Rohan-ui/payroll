import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The attendance page opens on today, a filter picked goes to the server, and
 * leaving the page takes its filters along so they aren't there next time.
 */

vi.mock('../../context/PayrollContext', () => ({ usePayroll: () => ({ selectedEmployeeId: null, setSelectedEmployeeId: () => undefined, setCurrentView: () => undefined }) }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ can: () => true }) }));
vi.mock('./CosecRefresh', () => ({ useCosecRefresh: () => ({ status: 'idle' }), CosecRefreshNote: () => null }));
const counts = { presentCount: 7, absentCount: 2, halfDayCount: 1, leaveCount: 1, lateCount: 3 };
vi.mock('../../api/attendance.api', () => ({
  attendanceApi: {
    getDepartmentSummary: vi.fn(async () => ({ departments: [{ departmentId: 'd1', departmentName: 'Design', headcount: 4, ...counts, lateCount: 1 }], overall: { headcount: 11, ...counts } })),
    getEmployeeDayList: vi.fn(async () => ({ items: [] })),
    getRosterMatrix: vi.fn(async () => null),
    getEmployeeMonth: vi.fn(),
    getEmployeeYear: vi.fn(),
  },
}));
vi.mock('./layouts/CommandCenterLayout', () => ({ CommandCenterLayout: () => null }));
vi.mock('./layouts/DepartmentBoardsLayout', () => ({ DepartmentBoardsLayout: () => null }));
vi.mock('./layouts/RosterMatrixLayout', () => ({ RosterMatrixLayout: () => null }));

const { AttendanceModule } = await import('./AttendanceModule');
const { attendanceApi } = await import('../../api/attendance.api');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  vi.mocked(attendanceApi.getEmployeeDayList).mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  container.remove();
});
const flush = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
const chip = (group: string, text: string) =>
  [...container.querySelectorAll(`[aria-label="${group}"] button`)].find((b) => b.textContent?.startsWith(text)) as HTMLButtonElement;
const lastListCall = () => vi.mocked(attendanceApi.getEmployeeDayList).mock.calls.at(-1)?.[0];

describe('attendance filters', () => {
  it('opens on today, even when the address still has a future date', async () => {
    window.history.replaceState({}, '', '/attendance?date=2999-01-01');
    await act(async () => root.render(<AttendanceModule />));
    await flush();
    expect((container.querySelector('#attendance-date') as HTMLInputElement).value).toBe(today());
    expect(lastListCall()?.date).toBe(today());
    expect(container.textContent).toContain('Today');
    // Today stays out of the address, so a tab left open shows the new day tomorrow.
    expect(new URLSearchParams(window.location.search).get('date')).toBeNull();
    act(() => root.unmount());
  });

  it('filters by status on the server, with counts for the department picked, and clears every filter at once', async () => {
    window.history.replaceState({}, '', '/attendance');
    await act(async () => root.render(<AttendanceModule />));
    await flush();
    expect(chip('Status on this day', 'Late').textContent).toBe('Late3');

    await act(async () => chip('Status on this day', 'Late').click());
    await flush();
    expect(lastListCall()).toMatchObject({ status: 'LATE', date: today() });
    expect(new URLSearchParams(window.location.search).get('status')).toBe('LATE');
    expect(chip('Status on this day', 'Late').getAttribute('aria-pressed')).toBe('true');

    await act(async () => chip('Department', 'Design').click());
    await flush();
    expect(lastListCall()).toMatchObject({ status: 'LATE', departmentId: 'd1' });
    expect(chip('Status on this day', 'Late').textContent).toBe('Late1');

    await act(async () => ([...container.querySelectorAll('button')].find((b) => b.textContent === 'Clear filters') as HTMLButtonElement).click());
    await flush();
    expect(lastListCall()).toMatchObject({ status: undefined, departmentId: undefined, search: '' });
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Clear filters')).toBe(false);

    // Leaving the page takes its filters with it.
    await act(async () => chip('Status on this day', 'Absent').click());
    await flush();
    window.history.pushState({}, '', `/employees${window.location.search}&tab=x`);
    act(() => root.unmount());
    expect(window.location.pathname + window.location.search).toBe('/employees?tab=x');
  });

  it('loads the next page of employees on request, adding to the list', async () => {
    window.history.replaceState({}, '', '/attendance');
    const person = (n: number) => ({ employeeId: `e${n}`, fullName: `Person ${n}` });
    const list = vi.mocked(attendanceApi.getEmployeeDayList);
    list.mockImplementation(async (p) => (p?.page === 2
      ? { total: 102, page: 2, limit: 100, items: [person(101), person(102)] }
      : { total: 102, page: 1, limit: 100, items: Array.from({ length: 100 }, (_, i) => person(i + 1)) }) as never);
    await act(async () => root.render(<AttendanceModule />));
    await flush();
    expect(container.textContent).toContain('Showing 100 of 102 employees');

    await act(async () => ([...container.querySelectorAll('button')].find((b) => b.textContent === 'Load 2 more') as HTMLButtonElement).click());
    await flush();
    expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ page: 2, limit: 100, date: today() });
    expect(container.textContent).toContain('Showing 102 of 102 employees');
    expect([...container.querySelectorAll('button')].some((b) => b.textContent?.startsWith('Load '))).toBe(false);
    list.mockImplementation(async () => ({ items: [] }) as never);
    act(() => root.unmount());
  });

  it('searches once typing pauses, not on every key, and clears at once', async () => {
    window.history.replaceState({}, '', '/attendance');
    await act(async () => root.render(<AttendanceModule />));
    await flush();
    const list = vi.mocked(attendanceApi.getEmployeeDayList);
    const before = list.mock.calls.length;
    const box = container.querySelector('input[type=search]') as HTMLInputElement;
    for (const value of ['d', 'de', 'des']) {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, value);
        box.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    await flush();
    expect(list.mock.calls.length).toBe(before);
    expect(box.value).toBe('des');

    await act(async () => { await new Promise((r) => setTimeout(r, 350)); });
    await flush();
    expect(list.mock.calls.length).toBe(before + 1);
    expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'des' });

    await act(async () => (container.querySelector('button[aria-label="Clear search"]') as HTMLButtonElement).click());
    await flush();
    expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ search: '' });
    expect(box.value).toBe('');
    act(() => root.unmount());
  });
});
