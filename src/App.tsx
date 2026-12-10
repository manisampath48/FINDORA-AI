import React, { lazy, Suspense, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { DetectiveAgentProvider } from './contexts/DetectiveAgentContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppShell, type AppRoute } from './components/AppShell';
import { ProtectedRoute } from './components/ProtectedRoute';
import { PageSkeleton } from './components/Skeletons';

const LandingPage = lazy(() =>
  import('./pages/LandingPage').then((m) => ({ default: m.LandingPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const ReportItemPage = lazy(() =>
  import('./pages/ReportItemPage').then((m) => ({ default: m.ReportItemPage }))
);
const MyReportsPage = lazy(() =>
  import('./pages/MyReportsPage').then((m) => ({ default: m.MyReportsPage }))
);
const MatchesPage = lazy(() =>
  import('./pages/MatchesPage').then((m) => ({ default: m.MatchesPage }))
);
const ClaimsPage = lazy(() =>
  import('./pages/ClaimsPage').then((m) => ({ default: m.ClaimsPage }))
);
const NotificationsPage = lazy(() =>
  import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage }))
);
const RecoveryHubsPage = lazy(() =>
  import('./pages/RecoveryHubsPage').then((m) => ({ default: m.RecoveryHubsPage }))
);

const VALID_ROUTES: AppRoute[] = [
  'dashboard',
  'report-lost',
  'report-found',
  'my-reports',
  'matches',
  'claims',
  'notifications',
  'recovery',
];

function readHashRoute(): AppRoute {
  const raw = window.location.hash.replace(/^#\/?/, '') as AppRoute;
  return VALID_ROUTES.includes(raw) ? raw : 'dashboard';
}

const AuthenticatedRouter: React.FC = () => {
  const { user, authReady } = useAuth();
  const [route, setRoute] = useState<AppRoute>(readHashRoute);
  const [reportsFilter, setReportsFilter] = useState<'all' | 'lost' | 'found'>('all');
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    const onHash = () => setRoute(readHashRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = (next: AppRoute) => {
    if (next === 'my-reports') {
      setReportsFilter('all');
    }
    setRoute(next);
    window.location.hash = `#/${next}`;
  };

  const viewReportsByType = (filter: 'all' | 'lost' | 'found') => {
    setReportsFilter(filter);
    setRoute('my-reports');
    window.location.hash = '#/my-reports';
  };

  return (
    <ProtectedRoute
      isAuthenticated={Boolean(user)}
      isLoading={!authReady}
      loadingFallback={
        <div className="min-h-screen bg-canvas p-8 max-w-5xl mx-auto">
          <PageSkeleton />
        </div>
      }
      unauthenticatedFallback={
        <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
          <LandingPage />
        </Suspense>
      }
    >
      <AppShell activeRoute={route} onNavigate={navigate} unreadCount={unreadCount}>
        <Suspense fallback={<PageSkeleton />}>
          {route === 'dashboard' && (
            <DashboardPage onNavigate={navigate} onUnreadChange={setUnreadCount} />
          )}
          {route === 'report-lost' && (
            <ReportItemPage
              key="report-lost"
              mode="lost"
              onNavigate={navigate}
              onViewReportsByType={viewReportsByType}
            />
          )}
          {route === 'report-found' && (
            <ReportItemPage
              key="report-found"
              mode="found"
              onNavigate={navigate}
              onViewReportsByType={viewReportsByType}
            />
          )}
          {route === 'my-reports' && (
            <MyReportsPage onNavigate={navigate} initialFilter={reportsFilter} />
          )}
          {route === 'matches' && <MatchesPage onNavigate={navigate} />}
          {route === 'claims' && <ClaimsPage onNavigate={navigate} />}
          {route === 'notifications' && (
            <NotificationsPage onNavigate={navigate} onUnreadChange={setUnreadCount} />
          )}
          {route === 'recovery' && <RecoveryHubsPage />}
        </Suspense>
      </AppShell>
    </ProtectedRoute>
  );
};

export default function App() {
  const [mapsQuotaReached, setMapsQuotaReached] = useState(false);

  useEffect(() => {
    const onQuota = () => setMapsQuotaReached(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  return (
    <ErrorBoundary>
      {mapsQuotaReached && (
        <div
          role="status"
          aria-live="polite"
          className="bg-warning-bg border-b border-warning-border text-warning-ink px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm"
        >
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-navy hover:text-blue-ink"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      <LanguageProvider>
        <DetectiveAgentProvider>
          <AuthProvider>
            <AuthenticatedRouter />
          </AuthProvider>
        </DetectiveAgentProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
