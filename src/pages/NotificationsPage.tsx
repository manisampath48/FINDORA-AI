import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellRing,
  Check,
  CheckCircle2,
  CircleDot,
  Info,
  RotateCcw,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { fetchUserNotifications, markNotificationRead } from '../lib/dataService';
import { toUserSafeMessage } from '../lib/errors';
import { isFcmConfigured, requestFcmToken } from '../lib/firebase';
import { EmptyState, PageSkeleton } from '../components/Skeletons';
import type { AppRoute } from '../components/AppShell';
import type { NotificationRecord } from '../types/findora';

interface NotificationsPageProps {
  onNavigate: (route: AppRoute) => void;
  onUnreadChange: (count: number) => void;
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  onNavigate,
  onUnreadChange,
}) => {
  const { user, saveFcmToken } = useAuth();
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const fcmReady = isFcmConfigured();

  const loadNotifications = useCallback(async () => {
    if (!user?.uid) return;
    setLoading(true);
    setError(null);
    try {
      const list = await fetchUserNotifications(user.uid);
      setNotifications(list);
      onUnreadChange(list.filter((n) => !n.read).length);
    } catch (err) {
      setError(toUserSafeMessage(err, 'Unable to load notifications from Firestore.'));
    } finally {
      setLoading(false);
    }
  }, [user?.uid, onUnreadChange]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const handleMarkRead = async (notif: NotificationRecord) => {
    if (notif.read) return;
    setError(null);
    try {
      await markNotificationRead(notif.id);
      setNotifications((prev) => {
        const next = prev.map((n) => (n.id === notif.id ? { ...n, read: true } : n));
        onUnreadChange(next.filter((n) => !n.read).length);
        return next;
      });
    } catch (err) {
      setError(toUserSafeMessage(err, 'Could not update notification status.'));
    }
  };

  const handleEnablePush = async () => {
    setError(null);
    try {
      const res = await requestFcmToken();
      setPushMessage(res.message);
      if (res.status === 'enabled' && res.token) {
        await saveFcmToken(res.token);
      }
    } catch (err) {
      setPushMessage(
        toUserSafeMessage(
          err,
          'Browser push setup could not be completed. In-app Firestore alerts remain active.'
        )
      );
    }
  };

  if (loading) return <PageSkeleton />;

  return (
    <div className="space-y-6">
      <div className="bg-gradient-to-r from-surface via-surface to-surface-cool/70 border border-border rounded-2xl shadow-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-ink">Notifications</h2>
          <p className="text-sm text-muted mt-1 leading-relaxed">
            Firestore-backed in-app notifications deduplicated transactionally per match and event
            type with a 10-minute cooldown.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleEnablePush()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-surface border border-border-strong hover:border-teal/70 text-xs font-semibold text-ink transition-colors shadow-xs whitespace-nowrap self-start"
        >
          <BellRing className="w-4 h-4 text-teal-ink" aria-hidden="true" />
          {fcmReady ? 'Enable Browser Push (FCM)' : 'Browser Push (Setup Required)'}
        </button>
      </div>

      {!fcmReady && (
        <div className="rounded-2xl bg-warning-bg border border-warning-border p-4 text-xs text-warning-ink flex items-start gap-2.5 shadow-card">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-warning-ink" aria-hidden="true" />
          <span>
            Firebase Cloud Messaging (FCM) Web Push requires configuring{' '}
            <code className="font-mono font-semibold text-ink">VITE_FIREBASE_VAPID_KEY</code>.
            Real-time in-app Firestore notifications are active now.
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          aria-live="assertive"
          className="bg-error-bg border border-error/50 rounded-2xl p-4 text-sm text-error-text flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadNotifications()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface border border-border-strong text-xs font-semibold text-ink hover:border-teal/70 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {pushMessage && (
        <div role="status" aria-live="polite" className="findora-card p-4 text-xs text-ink">
          {pushMessage}
        </div>
      )}

      {notifications.length === 0 ? (
        <EmptyState
          icon={<Bell className="w-6 h-6" aria-hidden="true" />}
          title="No notifications yet"
          description="You will receive real deduplicated alerts here when a match is found, a claim is submitted or reviewed, or a Recovery Hub handover is updated."
          actionLabel="Go to Dashboard"
          onAction={() => onNavigate('dashboard')}
        />
      ) : (
        <div className="findora-card overflow-hidden divide-y divide-border/80">
          {notifications.map((notif) => {
            const targetRoute: AppRoute =
              notif.linkPath === '/recovery'
                ? 'recovery'
                : notif.linkPath === '/claims'
                  ? 'claims'
                  : 'matches';
            return (
              <div
                key={notif.id}
                className={`p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                  notif.read
                    ? 'bg-surface hover:bg-canvas/50'
                    : 'bg-surface-teal/55 hover:bg-surface-teal/75'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <p className="text-xs text-muted flex items-center gap-1.5 flex-wrap">
                    <span>{notif.eventType.replace('_', ' ')}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        notif.read ? 'text-muted' : 'text-teal-ink'
                      }`}
                    >
                      {notif.read ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <CircleDot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>{notif.read ? 'Read' : 'Unread'}</span>
                    </span>
                  </p>
                  <h3 className="text-sm font-semibold text-ink">{notif.title}</h3>
                  <p className="text-sm text-muted leading-relaxed">{notif.body}</p>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {!notif.read && (
                    <button
                      type="button"
                      onClick={() => void handleMarkRead(notif)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-border-strong bg-surface text-xs font-medium text-ink hover:border-teal/70 transition-colors whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5 text-teal-ink" aria-hidden="true" />
                      Mark Read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void handleMarkRead(notif);
                      onNavigate(targetRoute);
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-teal hover:bg-teal-hover text-ink text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
                  >
                    Open &rarr;
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
