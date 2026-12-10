import React from 'react';
import { Award, CheckCircle2, Clock, ShieldCheck } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { formatDurationHours, type RealImpactStats } from '../lib/analytics';

interface ImpactStatsPanelProps {
  stats: RealImpactStats;
}

export const ImpactStatsPanel: React.FC<ImpactStatsPanelProps> = ({ stats }) => {
  const { t } = useLanguage();

  // Strictly show nothing until real impact data exists
  if (!stats.hasAnyData) {
    return null;
  }

  const cards: {
    id: string;
    label: string;
    value: string;
    detail: string;
    tone: 'teal' | 'cool';
    icon: React.ComponentType<{ className?: string }>;
  }[] = [];

  if (stats.itemsRecovered > 0) {
    cards.push({
      id: 'recovered',
      label: t('impact.recovered'),
      value: String(stats.itemsRecovered),
      detail: 'Owner- or code-confirmed recoveries',
      tone: 'teal',
      icon: CheckCircle2,
    });
  }

  if (stats.avgTimeToMatchHours !== null) {
    cards.push({
      id: 'avg-match-time',
      label: t('impact.avgMatchTime'),
      value: formatDurationHours(stats.avgTimeToMatchHours),
      detail: 'From report filing to candidate match',
      tone: 'cool',
      icon: Clock,
    });
  }

  if (stats.verificationPassRate !== null) {
    cards.push({
      id: 'pass-rate',
      label: t('impact.passRate'),
      value: `${stats.verificationPassRate}%`,
      detail: `Across ${stats.finalizedClaimsCount} finalized claim${stats.finalizedClaimsCount === 1 ? '' : 's'}`,
      tone: 'teal',
      icon: ShieldCheck,
    });
  }

  if (cards.length === 0) return null;

  return (
    <section aria-labelledby="impact-stats-heading" className="space-y-3.5">
      <div className="flex items-center gap-2">
        <span className="w-7 h-7 rounded-lg bg-surface-teal text-teal-ink flex items-center justify-center shrink-0">
          <Award className="w-4 h-4" aria-hidden="true" />
        </span>
        <h3 id="impact-stats-heading" className="text-base font-bold tracking-tight text-ink">
          {t('impact.title')}
        </h3>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {cards.map((card) => {
          const Icon = card.icon;
          const iconBg =
            card.tone === 'teal'
              ? 'bg-surface-teal text-teal-ink'
              : 'bg-surface-cool text-blue-ink';

          return (
            <div
              key={card.id}
              className="findora-card p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-muted">{card.label}</span>
                <span
                  className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${iconBg}`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                </span>
              </div>
              <div>
                <p className="text-2xl font-bold tracking-tight text-ink tabular-nums">
                  {card.value}
                </p>
                <p className="text-xs text-muted mt-1">{card.detail}</p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
