import { PageHeader } from '../../components/ui/PageHeader';
import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { MyExitTab } from './MyExitTab';
import { ExitsTab } from './ExitsTab';
import { TeamExitsTab } from './TeamExitsTab';
import { OffboardingReportsTab } from './OffboardingReportsTab';
import { ASSET_PERMISSIONS, CLEARANCE_PERMISSIONS, MyChecklistTab } from './MyChecklistTab';

type Tab = 'exits' | 'reports' | 'team' | 'checklist' | 'mine';


const TABS: { id: Tab; label: string; permission: string | string[] }[] = [
  { id: 'exits', label: 'Exits', permission: 'offboarding.view' },
  { id: 'reports', label: 'Reports', permission: 'offboarding.view' },
  { id: 'team', label: 'My team', permission: 'offboarding.team.view' },
  { id: 'checklist', label: 'My checklist', permission: [...CLEARANCE_PERMISSIONS, ...ASSET_PERMISSIONS] },
  { id: 'mine', label: 'My resignation', permission: 'offboarding.my.view' },
];

/** Offboarding: HR's exits and their checklists, a manager's team's exits, and everyone's own resignation. */
export const OffboardingView: React.FC = () => {
  const { can } = useAuth();
  const tabs = TABS.filter((t) => (Array.isArray(t.permission) ? t.permission.some((p) => can(p)) : can(t.permission)));
  const [chosen, setChosen] = useState<Tab | null>(null);
  const tab = tabs.find((t) => t.id === chosen)?.id ?? tabs[0]?.id;

  if (!tab) return <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 dark:border-[#2B293E] dark:bg-[#181724]">You don’t have access to offboarding. Ask an administrator for an offboarding permission.</p>;
  if (tabs.length === 1) return tab === 'mine' ? <MyExitTab /> : tab === 'team' ? <TeamExitsTab /> : tab === 'checklist' ? <MyChecklistTab /> : <ExitsTab />;

  // Arrow keys, Home and End move between tabs, as on Onboarding.
  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const index = tabs.findIndex((t) => t.id === tab);
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : step ? (index + step + tabs.length) % tabs.length : -1;
    if (target < 0) return;
    event.preventDefault();
    setChosen(tabs[target].id);
    document.getElementById(`offboarding-tab-${tabs[target].id}`)?.focus();
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Offboarding" description="Resignations and exits, from notice to the final settlement and exit letters." />
      <div role="tablist" aria-label="Offboarding" className="flex gap-1 border-b border-slate-200 dark:border-[#2B293E] overflow-x-auto">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`offboarding-tab-${t.id}`} aria-selected={tab === t.id} aria-controls="offboarding-panel"
            tabIndex={tab === t.id ? 0 : -1} onClick={() => setChosen(t.id)} onKeyDown={onTabKeyDown}
            className={`px-4 py-2 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap rounded-t-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 ${tab === t.id ? 'border-teal-500 text-teal-700 dark:text-teal-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="offboarding-panel" aria-labelledby={`offboarding-tab-${tab}`}>
        {tab === 'exits' && <ExitsTab />}
        {tab === 'reports' && <OffboardingReportsTab />}
        {tab === 'team' && <TeamExitsTab />}
        {tab === 'checklist' && <MyChecklistTab />}
        {tab === 'mine' && <MyExitTab />}
      </div>
    </div>
  );
};
