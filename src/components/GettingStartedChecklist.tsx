import React from 'react';
import { ArrowRight, CheckCircle2, Circle } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { AppRoute } from './AppShell';
import type { ClaimRecord, ItemRecord, MatchRecord, RecoveryRecord } from '../types/findora';

interface GettingStartedChecklistProps {
  items: ItemRecord[];
  matches: MatchRecord[];
  claims: ClaimRecord[];
  recoveryRecords: RecoveryRecord[];
  onNavigate: (route: AppRoute) => void;
}

export const GettingStartedChecklist: React.FC<GettingStartedChecklistProps> = ({
  items,
  matches,
  claims,
  recoveryRecords,
  onNavigate,
}) => {
  const { t } = useLanguage();

  const steps: {
    id: string;
    label: string;
    done: boolean;
    route: AppRoute;
  }[] = [
    {
      id: 'report',
      label: t('checklist.stepReport'),
      done: items.length > 0,
      route: 'report-lost',
    },
    {
      id: 'match',
      label: t('checklist.stepMatch'),
      done:
        matches.some((m) => Boolean(m.investigation) || m.status !== 'pending') ||
        claims.length > 0,
      route: 'matches',
    },
    {
      id: 'verify',
      label: t('checklist.stepVerify'),
      done: claims.some(
        (c) => c.answers.length > 0 || c.status === 'approved' || c.status === 'rejected'
      ),
      route: 'claims',
    },
    {
      id: 'handover',
      label: t('checklist.stepHandover'),
      done:
        recoveryRecords.some((r) => r.status === 'recovered') ||
        items.some((i) => i.status === 'recovered'),
      route: 'recovery',
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;

  // Hide completely once every real onboarding step is complete
  if (completedCount === steps.length) {
    return null;
  }

  const pct = Math.round((completedCount / steps.length) * 100);

  return (
    <section
      aria-labelledby="getting-started-heading"
      className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="getting-started-heading" className="text-base font-bold text-[#101828]">
          {t('checklist.title')}
        </h3>
        <span className="text-xs font-semibold text-[#101828] tabular-nums">
          {completedCount} / {steps.length} {t('checklist.progress')}
        </span>
      </div>

      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${completedCount} of ${steps.length} getting started steps completed`}
        className="w-full h-2 rounded-full bg-slate-200 overflow-hidden"
      >
        <div
          className="h-full bg-[#22C7B8] transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>

      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {steps.map((step) => (
          <li key={step.id}>
            <button
              type="button"
              onClick={() => onNavigate(step.route)}
              className={`w-full text-left rounded-lg border px-3.5 py-3 flex items-center justify-between gap-3 transition-colors ${
                step.done
                  ? 'bg-[#F5F7FA] border-slate-200 text-[#475467]'
                  : 'bg-white border-slate-300 hover:border-[#101828] text-[#182230]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {step.done ? (
                  <CheckCircle2 className="w-4 h-4 text-[#0D7A70] shrink-0" aria-hidden="true" />
                ) : (
                  <Circle className="w-4 h-4 text-[#475467] shrink-0" aria-hidden="true" />
                )}
                <span className={`text-xs font-medium truncate ${step.done ? 'line-through' : ''}`}>
                  {step.label}
                </span>
              </span>
              {!step.done && (
                <ArrowRight className="w-3.5 h-3.5 text-[#101828] shrink-0" aria-hidden="true" />
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};
