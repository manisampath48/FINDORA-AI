import React from 'react';
import {
  ArrowLeftRight,
  Check,
  CheckCircle2,
  FileText,
  SearchCheck,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { CASE_STAGES, type CaseStageId } from '../lib/analytics';
import type { TranslationKey } from '../lib/i18n';

export { deriveCaseStage, CASE_STAGES, type CaseStageId } from '../lib/analytics';

interface CaseProgressStepperProps {
  currentStage: CaseStageId;
  isClosed?: boolean;
  compact?: boolean;
}

const STAGE_META: Record<
  CaseStageId,
  {
    labelKey: TranslationKey;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  reported: { labelKey: 'stepper.reported', icon: FileText },
  matched: { labelKey: 'stepper.matched', icon: SearchCheck },
  verifying: { labelKey: 'stepper.verifying', icon: ShieldCheck },
  handover: { labelKey: 'stepper.handover', icon: ArrowLeftRight },
  recovered: { labelKey: 'stepper.recovered', icon: CheckCircle2 },
};

export const CaseProgressStepper: React.FC<CaseProgressStepperProps> = ({
  currentStage,
  isClosed = false,
  compact = false,
}) => {
  const { t } = useLanguage();
  const currentIdx = CASE_STAGES.indexOf(currentStage);

  return (
    <div className="pt-1.5">
      <ol
        aria-label="Case progress"
        className={`flex flex-wrap items-center ${compact ? 'gap-1.5' : 'gap-2'}`}
      >
        {CASE_STAGES.map((stage, idx) => {
          const meta = STAGE_META[stage];
          const Icon = meta.icon;
          const isCompleted = idx < currentIdx || (currentStage === 'recovered' && idx === 4);
          const isCurrent = idx === currentIdx && !isClosed;
          const label = t(meta.labelKey);

          let stepClasses =
            'bg-canvas border border-border text-muted';
          if (isCurrent) {
            stepClasses =
              'bg-teal border border-teal text-ink font-semibold shadow-xs';
          } else if (isCompleted) {
            stepClasses =
              'bg-surface-teal border border-teal/35 text-teal-ink font-semibold';
          }

          return (
            <li
              key={stage}
              aria-current={isCurrent ? 'step' : undefined}
              className="flex items-center gap-1.5"
            >
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg transition-colors ${
                  compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
                } ${stepClasses}`}
              >
                {isCompleted && !isCurrent ? (
                  <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{label}</span>
                <span className="sr-only">
                  {isCurrent ? ' (Current step)' : isCompleted ? ' (Completed)' : ' (Upcoming)'}
                </span>
              </span>
              {idx < CASE_STAGES.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`text-xs select-none ${
                    idx < currentIdx ? 'text-teal-ink font-semibold' : 'text-border-strong'
                  }`}
                >
                  &rarr;
                </span>
              )}
            </li>
          );
        })}

        {isClosed && (
          <li className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold bg-canvas text-muted border border-border-strong">
            <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t('stepper.closed')}</span>
          </li>
        )}
      </ol>
    </div>
  );
};
