import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  FolderSearch,
  RotateCcw,
  SearchCheck,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  fetchNearbyOpenReports,
  fetchRecoveryRecords,
  fetchUserClaims,
  fetchUserItemsPaginated,
  fetchUserMatches,
  fetchUserNotifications,
} from '../lib/dataService';
import { fetchServiceHealth, type ServiceHealth } from '../lib/apiClient';
import { computeImpactStats, deriveCaseStage } from '../lib/analytics';
import { categoryLabel } from '../lib/matching';
import { CaseProgressStepper } from '../components/CaseProgressStepper';
import { ImpactStatsPanel } from '../components/ImpactStatsPanel';
import { EmptyState, PageSkeleton } from '../components/Skeletons';
import type { AppRoute } from '../components/AppShell';
import type {
  ClaimRecord,
  ItemRecord,
  MatchRecord,
  NotificationRecord,
  RecoveryRecord,
} from '../types/findora';

const NearbyReportsMap = lazy(() =>
  import('../components/NearbyReportsMap').then((m) => ({ default: m.NearbyReportsMap }))
);

interface DashboardPageProps {
  onNavigate: (route: AppRoute) => void;
  onUnreadChange: (count: number) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate, onUnreadChange }) => {
  const { user, profile, isHubStaff } = useAuth();
  const { t } = useLanguage();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<ItemRecord[]>([]);
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [recoveryRecords, setRecoveryRecords] = useState<RecoveryRecord[]>([]);
  const [nearbyReports, setNearbyReports] = useState<ItemRecord[]>([]);
  const [health, setHealth] = useState<ServiceHealth | null>(null);

  const loadDashboard = useCallback(async () => {
    const uid = user?.uid;
    if (!uid) return;
    setLoading(true);
    setError(null);
    try {
      const results = await Promise.allSettled([
        fetchUserItemsPaginated(uid, 15),
        fetchUserMatches(uid),
        fetchUserClaims(uid),
        fetchUserNotifications(uid),
        fetchRecoveryRecords(uid, isHubStaff),
        fetchNearbyOpenReports(30),
        fetchServiceHealth(),
      ]);

      const [itemRes, matchRes, claimRes, notifRes, recRes, openRes, healthRes] = results;
      let coreFailures = 0;

      if (itemRes.status === 'fulfilled') setItems(itemRes.value.items);
      else coreFailures += 1;

      if (matchRes.status === 'fulfilled') setMatches(matchRes.value);
      else coreFailures += 1;

      if (claimRes.status === 'fulfilled') setClaims(claimRes.value);
      else coreFailures += 1;

      if (notifRes.status === 'fulfilled') {
        setNotifications(notifRes.value);
        onUnreadChange(notifRes.value.filter((n) => !n.read).length);
      } else {
        coreFailures += 1;
      }

      if (recRes.status === 'fulfilled') setRecoveryRecords(recRes.value);
      if (openRes.status === 'fulfilled') setNearbyReports(openRes.value);
      if (healthRes.status === 'fulfilled') setHealth(healthRes.value);

      if (coreFailures > 0) {
        setError(
          'Some dashboard records could not be loaded from Firestore. Verify your connection and retry.'
        );
      }
    } catch {
      setError('Could not load your dashboard records from Firestore. Verify connection and retry.');
    } finally {
      setLoading(false);
    }
  }, [user?.uid, isHubStaff, onUnreadChange]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const impactStats = useMemo(
    () =>
      computeImpactStats({
        items,
        matches,
        claims,
        recoveryRecords,
      }),
    [items, matches, claims, recoveryRecords]
  );

  if (loading) return <PageSkeleton />;

  const pendingClaimsCount = claims.filter(
    (c) => c.status === 'questions_ready' || c.status === 'submitted'
  ).length;
  const unreadCount = notifications.filter((n) => !n.read).length;

  const recentActivity: { id: string; kind: string; title: string; detail: string; route: AppRoute }[] = [
    ...notifications.slice(0, 4).map((n) => ({
      id: `n-${n.id}`,
      kind: 'Notification',
      title: n.title,
      detail: n.body,
      route: (n.linkPath === '/recovery'
        ? 'recovery'
        : n.linkPath === '/claims'
          ? 'claims'
          : 'matches') as AppRoute,
    })),
    ...items.slice(0, 4).map((it) => ({
      id: `i-${it.id}`,
      kind: it.type === 'lost' ? 'Lost Report' : 'Found Report',
      title: it.title,
      detail: `${it.locationArea} · Status: ${it.status.replace('_', ' ')}`,
      route: 'my-reports' as AppRoute,
    })),
  ].slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Welcome Section: White card with subtle cool-blue visual treatment */}
      <section className="bg-gradient-to-r from-surface via-surface to-surface-cool/75 border border-border rounded-2xl shadow-card p-6 sm:p-7">
        <div className="max-w-2xl space-y-1.5">
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-ink">
            {t('dashboard.welcome')}, {profile?.name || user?.displayName || 'Member'}
          </h2>
          <p className="text-sm text-muted leading-relaxed">
            {isHubStaff ? t('dashboard.subtitleStaff') : t('dashboard.subtitleUser')}
          </p>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          aria-live="assertive"
          className="bg-error-bg border border-error/40 rounded-2xl p-4 text-sm text-error-text flex flex-wrap items-center justify-between gap-3 shadow-card"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface border border-border-strong text-xs font-semibold text-ink hover:border-teal/70 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Honest Service Configuration Warnings (only shown if a service credential is missing) */}
      {health && (!health.geminiConfigured || !health.mapsConfigured) && (
        <div
          role="status"
          aria-live="polite"
          className="bg-warning-bg border border-warning-border rounded-2xl p-4 text-xs text-warning-ink space-y-1 shadow-card"
        >
          <p className="font-semibold text-ink flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-warning-ink" aria-hidden="true" />
            <span>Integration setup notice</span>
          </p>
          {!health.geminiConfigured && (
            <p>
              Gemini API setup required: add <code className="font-mono font-semibold">GEMINI_API_KEY</code> in
              Settings &gt; Secrets to enable AI attribute extraction, match reasoning, and
              verification questions.
            </p>
          )}
          {!health.mapsConfigured && (
            <p>
              Google Maps setup required: add{' '}
              <code className="font-mono font-semibold">VITE_GOOGLE_MAPS_API_KEY</code> to enable Places
              autocomplete and interactive map pinning.
            </p>
          )}
        </div>
      )}

      {/* Real-Data KPI Row: White surfaces, soft shadows, teal/blue icon containers */}
      <section
        aria-label="Account summary metrics"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        {[
          {
            label: t('dashboard.kpiReports'),
            value: items.length,
            sub: t('dashboard.kpiReportsSub'),
            icon: FolderSearch,
            tone: 'cool' as const,
            route: 'my-reports' as AppRoute,
          },
          {
            label: t('dashboard.kpiMatches'),
            value: matches.length,
            sub: t('dashboard.kpiMatchesSub'),
            icon: SearchCheck,
            tone: 'teal' as const,
            route: 'matches' as AppRoute,
          },
          {
            label: t('dashboard.kpiClaims'),
            value: pendingClaimsCount,
            sub: t('dashboard.kpiClaimsSub'),
            icon: ShieldCheck,
            tone: 'teal' as const,
            route: 'claims' as AppRoute,
          },
          {
            label: t('dashboard.kpiUnread'),
            value: unreadCount,
            sub: t('dashboard.kpiUnreadSub'),
            icon: Bell,
            tone: 'cool' as const,
            route: 'notifications' as AppRoute,
          },
        ].map((kpi) => {
          const Icon = kpi.icon;
          const iconBg =
            kpi.tone === 'teal'
              ? 'bg-surface-teal text-teal-ink'
              : 'bg-surface-cool text-blue-ink';

          return (
            <button
              key={kpi.label}
              type="button"
              onClick={() => onNavigate(kpi.route)}
              className="findora-card-interactive text-left p-5 flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <span className="text-xs font-semibold text-muted leading-snug pt-0.5">
                  {kpi.label}
                </span>
                <span
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconBg}`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                </span>
              </div>
              <div>
                <p className="text-3xl font-bold tracking-tight text-ink tabular-nums leading-none">
                  {kpi.value}
                </p>
                <p className="text-xs text-muted mt-2">{kpi.sub}</p>
              </div>
            </button>
          );
        })}
      </section>

      {/* Real Impact Stats (Hidden completely until real impact data exists) */}
      <ImpactStatsPanel stats={impactStats} />

      {/* Case Progress Stepper on User Reports */}
      {items.length > 0 && (
        <section aria-labelledby="case-progress-heading" className="space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 id="case-progress-heading" className="text-base font-bold tracking-tight text-ink">
              {t('dashboard.myCases')}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('my-reports')}
              className="text-xs font-semibold text-teal-ink hover:text-ink transition-colors whitespace-nowrap"
            >
              View all &rarr;
            </button>
          </div>
          <div className="space-y-3">
            {items.slice(0, 5).map((item) => {
              const { stage, isClosed } = deriveCaseStage(
                item,
                matches,
                claims,
                recoveryRecords
              );
              return (
                <article
                  key={item.id}
                  className="findora-card p-5 space-y-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs text-muted">
                        <span className="font-semibold text-ink uppercase">{item.type}</span> ·{' '}
                        {categoryLabel(item.category)} · {item.locationArea}
                      </p>
                      <h4 className="text-sm font-bold text-ink truncate">
                        {item.title}
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('my-reports')}
                      className="text-xs font-semibold text-teal-ink hover:text-ink transition-colors whitespace-nowrap"
                    >
                      Details &rarr;
                    </button>
                  </div>
                  <div className="pt-1 border-t border-border/70">
                    <CaseProgressStepper currentStage={stage} isClosed={isClosed} />
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Lazy-Loaded Nearby Open Reports Map (Tinted Secondary Section + Crisp White Surfaces) */}
      <Suspense
        fallback={
          <div className="findora-section-cool p-6 text-xs text-muted">
            Loading nearby open reports...
          </div>
        }
      >
        <NearbyReportsMap reports={nearbyReports} />
      </Suspense>

      {/* Recent Activity (Real Data Only, Single Empty-State CTA when empty) */}
      <section className="space-y-3.5">
        <h3 className="text-base font-bold tracking-tight text-ink">{t('dashboard.recentActivity')}</h3>
        {recentActivity.length === 0 ? (
          <EmptyState
            icon={<FolderSearch className="w-6 h-6" aria-hidden="true" />}
            title={t('dashboard.emptyTitle')}
            description={t('dashboard.emptyDesc')}
            actionLabel={t('dashboard.emptyAction')}
            onAction={() => onNavigate('report-lost')}
            headingLevel="h4"
          />
        ) : (
          <div className="findora-card overflow-hidden divide-y divide-border/75">
            {recentActivity.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => onNavigate(entry.route)}
                className="w-full text-left px-5 py-4 hover:bg-canvas/75 transition-colors flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted">{entry.kind}</p>
                  <p className="text-sm font-semibold text-ink truncate mt-0.5">{entry.title}</p>
                  <p className="text-xs text-muted truncate mt-0.5">{entry.detail}</p>
                </div>
                <span className="text-xs font-semibold text-teal-ink whitespace-nowrap shrink-0">
                  Open &rarr;
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
