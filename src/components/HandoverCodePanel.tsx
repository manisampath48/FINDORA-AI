import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { apiIssueHandoverCode } from '../lib/apiClient';
import { confirmRecoveryWithHandoverCode } from '../lib/dataService';
import { toUserSafeMessage } from '../lib/errors';
import type { RecoveryRecord, UserRole } from '../types/findora';

interface HandoverCodePanelProps {
  record: RecoveryRecord;
  currentUid: string;
  currentRole: UserRole;
  onRecovered: (updated: RecoveryRecord) => void;
}

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, '0')}`;
}

export const HandoverCodePanel: React.FC<HandoverCodePanelProps> = ({
  record,
  currentUid,
  currentRole,
  onRecovered,
}) => {
  const { t } = useLanguage();
  const isOwner = currentUid === record.claimantId;
  const canVerify = !isOwner && (currentUid === record.finderId || currentRole === 'hubStaff');

  // Owner code state
  const [issuedCode, setIssuedCode] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  // Verifier state
  const [codeInput, setCodeInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!expiresAt) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  if (record.status === 'recovered' || record.status === 'cancelled') {
    return null;
  }

  const remainingMs = expiresAt ? Math.max(0, expiresAt - nowMs) : 0;
  const isExpired = expiresAt !== null && remainingMs <= 0;

  const handleGenerate = async () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const res = await apiIssueHandoverCode(record.id);
      setIssuedCode(res.code);
      setExpiresAt(res.expiresAt);
      setNowMs(Date.now());
      const dataUrl = await QRCode.toDataURL(res.qrPayload, {
        width: 180,
        margin: 2,
        color: { dark: '#17243B', light: '#FFFFFF' },
      });
      setQrDataUrl(dataUrl);
    } catch (err) {
      setError(toUserSafeMessage(err, 'Unable to generate handover code.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!issuedCode) return;
    try {
      await navigator.clipboard.writeText(issuedCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeInput.trim()) return;
    setBusy(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await confirmRecoveryWithHandoverCode({
        record,
        rawCode: codeInput,
        verifierId: currentUid,
        verifierRole: currentRole,
      });
      setSuccessMsg(t('handover.verifiedSuccess'));
      setCodeInput('');
      onRecovered(updated);
    } catch (err) {
      setError(toUserSafeMessage(err, 'Handover code verification failed.'));
    } finally {
      setBusy(false);
    }
  };

  if (isOwner) {
    return (
      <div className="findora-surface-teal p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 text-teal-ink" aria-hidden="true" />
            <h5 className="text-xs font-bold text-ink">{t('handover.ownerTitle')}</h5>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGenerate()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-60 text-ink text-xs font-semibold transition-colors whitespace-nowrap"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : issuedCode ? (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{issuedCode ? t('handover.regenerateCode') : t('handover.generateCode')}</span>
          </button>
        </div>

        <p className="text-xs text-muted">{t('handover.ownerNotice')}</p>

        {error && (
          <div
            role="alert"
            aria-live="assertive"
            className="text-xs text-error-text flex items-center gap-1.5"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {issuedCode && (
          <div className="bg-surface border border-border rounded-xl p-4 flex flex-col sm:flex-row items-center gap-5">
            {qrDataUrl && (
              <img
                src={qrDataUrl}
                alt={`One-time handover QR code for ${record.itemTitle}`}
                className="w-36 h-36 rounded-lg border border-border shrink-0"
              />
            )}
            <div className="space-y-2 text-center sm:text-left">
              <p className="text-[11px] font-semibold text-muted uppercase tracking-wider">
                Single-Use Handover Code
              </p>
              <div className="flex items-center justify-center sm:justify-start gap-2">
                <code className="text-2xl font-mono font-bold tracking-widest text-ink tabular-nums">
                  {issuedCode}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border-strong text-xs font-medium text-ink hover:bg-canvas transition-colors"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-teal-ink" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{copied ? t('handover.copied') : t('handover.copyCode')}</span>
                </button>
              </div>
              <p
                role="status"
                aria-live="polite"
                className={`text-xs font-medium tabular-nums ${
                  isExpired ? 'text-error-text' : 'text-muted'
                }`}
              >
                {isExpired
                  ? t('handover.expired')
                  : `${t('handover.expiresIn')}: ${formatCountdown(remainingMs)}`}
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (canVerify) {
    return (
      <form
        onSubmit={(e) => void handleVerify(e)}
        className="rounded-xl border border-border-cool bg-surface-cool/60 p-4 space-y-3"
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-blue-ink" aria-hidden="true" />
          <h5 className="text-xs font-bold text-ink">{t('handover.verifierTitle')}</h5>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <label htmlFor={`handover-code-${record.id}`} className="sr-only">
            {t('handover.verifierTitle')}
          </label>
          <input
            id={`handover-code-${record.id}`}
            type="text"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder={t('handover.verifierPlaceholder')}
            autoComplete="one-time-code"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `handover-code-error-${record.id}` : undefined}
            className="findora-input flex-1 px-3 py-2 text-sm font-mono"
          />
          <button
            type="submit"
            disabled={busy || codeInput.trim().length < 4}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-50 text-ink text-xs font-semibold transition-colors whitespace-nowrap"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{t('handover.verifyButton')}</span>
          </button>
        </div>

        {error && (
          <div
            id={`handover-code-error-${record.id}`}
            role="alert"
            aria-live="assertive"
            className="text-xs text-error-text flex items-center gap-1.5"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div
            role="status"
            aria-live="polite"
            className="text-xs text-teal-ink font-semibold flex items-center gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{successMsg}</span>
          </div>
        )}
      </form>
    );
  }

  return null;
};
