import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Building2,
  FilePlus2,
  FolderSearch,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  Search,
  SearchCheck,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useDetectiveAgent } from '../contexts/DetectiveAgentContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { LANGUAGE_OPTIONS, type TranslationKey } from '../lib/i18n';
import type { SupportedLanguage } from '../types/findora';

const GlobalSearchModal = lazy(() =>
  import('./GlobalSearchModal').then((m) => ({ default: m.GlobalSearchModal }))
);

export type AppRoute =
  | 'dashboard'
  | 'report-lost'
  | 'report-found'
  | 'my-reports'
  | 'matches'
  | 'claims'
  | 'notifications'
  | 'recovery';

interface AppShellProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  unreadCount: number;
  children: React.ReactNode;
}

const NAV_ITEMS: {
  id: AppRoute;
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard },
  { id: 'report-lost', labelKey: 'nav.reportLost', icon: FilePlus2 },
  { id: 'report-found', labelKey: 'nav.reportFound', icon: PackageCheck },
  { id: 'my-reports', labelKey: 'nav.myReports', icon: FolderSearch },
  { id: 'matches', labelKey: 'nav.matches', icon: SearchCheck },
  { id: 'claims', labelKey: 'nav.claims', icon: ShieldCheck },
  { id: 'notifications', labelKey: 'nav.notifications', icon: Bell },
  { id: 'recovery', labelKey: 'nav.recovery', icon: Building2 },
];

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeRoute,
  onNavigate,
  unreadCount,
  children,
}) => {
  const { profile, user, isHubStaff, signOutUser } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const { lastMessage } = useDetectiveAgent();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const mobileDrawerRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap({
    active: mobileMenuOpen,
    containerRef: mobileDrawerRef,
    onClose: () => setMobileMenuOpen(false),
  });

  // Global "/" keyboard shortcut to open report search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isTypingTarget(e.target)) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const currentNav = NAV_ITEMS.find((i) => i.id === activeRoute);
  const currentLabel = currentNav ? t(currentNav.labelKey) : t('nav.dashboard');

  const handleSelect = (route: AppRoute) => {
    onNavigate(route);
    setMobileMenuOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-sidebar text-white">
      <div className="px-6 py-5 border-b border-white/10 flex items-center justify-between">
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="text-left focus-visible:outline-teal"
        >
          <span className="text-lg font-bold tracking-tight text-white whitespace-nowrap">
            FINDORA AI
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-lg text-slate-200 hover:text-white hover:bg-white/10 transition-colors"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <nav
        aria-label="Main workspace navigation"
        className="flex-1 px-3 py-4 space-y-1 overflow-y-auto"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors duration-150 whitespace-nowrap ${
                active
                  ? 'bg-teal text-ink font-semibold shadow-xs'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t(item.labelKey)}</span>
              </span>
              {item.id === 'notifications' && unreadCount > 0 && (
                <span
                  className={`text-xs font-mono tabular-nums px-1.5 py-0.5 rounded-md ${
                    active ? 'bg-sidebar text-white' : 'bg-teal text-ink font-semibold'
                  }`}
                >
                  {unreadCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/10 space-y-3">
        <div className="flex items-center gap-3">
          {profile?.photoURL || user?.photoURL ? (
            <img
              src={profile?.photoURL || user?.photoURL || ''}
              alt={profile?.name || 'User avatar'}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover border border-white/20 shrink-0"
            />
          ) : (
            <div
              aria-hidden="true"
              className="w-9 h-9 rounded-full bg-teal text-ink font-semibold text-sm flex items-center justify-center shrink-0"
            >
              {(profile?.name || user?.email || 'U').charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-white truncate">
              {profile?.name || user?.displayName || 'Verified Member'}
            </p>
            <p className="text-xs text-slate-300 truncate">
              {isHubStaff ? 'Role: Hub Staff' : 'Role: Member'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void signOutUser()}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-slate-200 hover:text-white bg-white/5 hover:bg-white/15 border border-white/10 transition-colors whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
          {t('nav.signOut')}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas text-ink flex">
      {/* Skip-to-content link for keyboard & screen-reader users */}
      <a href="#main-content" className="skip-to-content">
        Skip to main content
      </a>

      {/* Live region announcing Detective Agent step progress */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {lastMessage}
      </div>

      {/* Desktop Sidebar */}
      <aside
        aria-label="Workspace sidebar"
        className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen"
      >
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Over Drawer (Focus-trapped dialog) */}
      {mobileMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
          className="fixed inset-0 z-50 lg:hidden flex"
        >
          <div
            className="fixed inset-0 bg-sidebar/55 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div
            ref={mobileDrawerRef}
            tabIndex={-1}
            className="relative w-64 max-w-[80vw] h-full z-10 outline-none"
          >
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-[#17243B] border-b border-[#334155] px-4 sm:px-6 min-h-16 py-2 sm:py-0 sm:h-16 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3 sticky top-0 z-30 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              className="lg:hidden p-2 rounded-xl text-[#F8FAFC] hover:bg-[#1E293B] border border-transparent hover:border-[#334155] transition-colors cursor-pointer"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <h1 className="text-base sm:text-lg font-semibold tracking-tight text-[#F8FAFC] truncate">
              {currentLabel}
            </h1>
          </div>

          <div className="flex items-center flex-wrap sm:flex-nowrap justify-end gap-1.5 sm:gap-2.5 sm:shrink-0">
            {/* Global Search Trigger ("/" shortcut) */}
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label={`${t('search.title')} (${t('nav.searchShortcut')})`}
              className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl border border-[#334155] bg-[#1E293B] hover:bg-[#26354C] hover:border-[#19BCAF]/70 text-xs text-slate-200 hover:text-[#F8FAFC] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 text-slate-300" aria-hidden="true" />
              <span className="hidden md:inline">{t('nav.searchPlaceholder')}</span>
              <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono font-semibold text-slate-200 bg-[#17243B] border border-[#334155] rounded-md">
                /
              </kbd>
            </button>

            {/* UI Language Switcher (EN / HI / TE) */}
            <div className="relative inline-flex items-center">
              <Globe
                className="w-3.5 h-3.5 text-slate-300 absolute left-2.5 pointer-events-none"
                aria-hidden="true"
              />
              <select
                aria-label={t('header.language')}
                value={language}
                onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
                className="pl-7 pr-2.5 py-1.5 rounded-xl border border-[#334155] bg-[#1E293B] hover:bg-[#26354C] hover:border-[#19BCAF]/70 text-xs font-medium text-[#F8FAFC] cursor-pointer transition-colors"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code} className="bg-[#1E293B] text-[#F8FAFC]">
                    {opt.nativeLabel}
                  </option>
                ))}
              </select>
            </div>

            {/* Canonical Report Lost / Report Found Header Pair */}
            <button
              type="button"
              onClick={() => onNavigate('report-lost')}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#19BCAF] hover:bg-[#14A599] text-[#172033] transition-colors shadow-xs whitespace-nowrap cursor-pointer"
            >
              {t('header.reportLost')}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('report-found')}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#1E293B] hover:bg-[#26354C] text-[#F8FAFC] border border-[#334155] hover:border-[#475569] transition-colors shadow-xs whitespace-nowrap cursor-pointer"
            >
              {t('header.reportFound')}
            </button>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 p-4 sm:p-8 max-w-6xl w-full mx-auto outline-none"
        >
          {children}
        </main>

        <footer className="border-t border-border bg-surface/85 px-4 sm:px-8 py-4 text-xs text-muted">
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
            <span className="font-semibold text-ink">FINDORA AI</span>
            <span>Explainable matching · Blind ownership verification · Staffed Recovery Hubs</span>
          </div>
        </footer>
      </div>

      {searchOpen && (
        <Suspense fallback={null}>
          <GlobalSearchModal
            open={searchOpen}
            onClose={() => setSearchOpen(false)}
            onNavigate={onNavigate}
          />
        </Suspense>
      )}
    </div>
  );
};
