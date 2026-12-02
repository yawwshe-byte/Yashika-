import React, { useState } from 'react';
import { X, Check, KeyRound, CreditCard, ExternalLink, Sparkles } from 'lucide-react';
import {
  DEFAULT_MONETIZATION_CONFIG,
  formatMoney,
  isValidHttpsUrl,
  redeemLicenseKey,
  startStripeCheckout,
} from '../lib/monetization';
import type {
  BillingServerStatus,
  MonetizationConfig,
  MonetizationPlan,
  UserEntitlement,
} from '../types';

interface UpgradeModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: MonetizationConfig | null;
  entitlement: UserEntitlement | null;
  billingStatus: BillingServerStatus;
  userUid: string | null;
  onOpenSignIn: () => void;
  onPlanActivated: (plan: MonetizationPlan) => void;
}

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  isOpen,
  onClose,
  config,
  entitlement,
  billingStatus,
  userUid,
  onOpenSignIn,
  onPlanActivated,
}) => {
  const effectiveConfig = config || DEFAULT_MONETIZATION_CONFIG;
  const [licenseInput, setLicenseInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  if (!isOpen) return null;

  const isPro =
    entitlement?.status === 'active' &&
    (entitlement.plan === 'pro_monthly' || entitlement.plan === 'pro_lifetime');

  const handleCheckout = async (plan: 'pro_monthly' | 'pro_lifetime') => {
    setFeedback(null);
    setCheckoutUrl('');
    if (!userUid) {
      onClose();
      onOpenSignIn();
      return;
    }

    if (!billingStatus.stripeConfigured) {
      if (effectiveConfig.paymentLinkUrl && isValidHttpsUrl(effectiveConfig.paymentLinkUrl)) {
        setCheckoutUrl(effectiveConfig.paymentLinkUrl);
        setFeedback({
          type: 'ok',
          msg: 'Click "Continue to Checkout" below, then enter the Pro License Key you receive.',
        });
      } else {
        setFeedback({
          type: 'err',
          msg: 'Online card checkout is not connected yet. Redeem a Pro License Key from the app owner below.',
        });
      }
      return;
    }

    setBusy(true);
    try {
      const amount =
        plan === 'pro_monthly'
          ? effectiveConfig.proMonthlyPrice
          : effectiveConfig.proLifetimePrice;
      const result = await startStripeCheckout(plan, amount, effectiveConfig.currency);
      if (result.error) {
        setFeedback({ type: 'err', msg: result.error });
      } else if (result.url) {
        setCheckoutUrl(result.url);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRedeemKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!userUid) {
      onClose();
      onOpenSignIn();
      return;
    }
    setBusy(true);
    try {
      const plan = await redeemLicenseKey(userUid, licenseInput);
      onPlanActivated(plan);
      setLicenseInput('');
      setFeedback({
        type: 'ok',
        msg: `Pro unlocked (${plan === 'pro_monthly' ? 'Monthly Pro' : 'Lifetime Pro'}). Unlimited scans and ad-free mode are active.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Unable to redeem license key.',
      });
    } finally {
      setBusy(false);
    }
  };

  const safePaymentHref =
    checkoutUrl ||
    (effectiveConfig.paymentLinkUrl && isValidHttpsUrl(effectiveConfig.paymentLinkUrl)
      ? effectiveConfig.paymentLinkUrl
      : '');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 overflow-y-auto">
      <div className="w-full max-w-3xl rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-6 shadow-xl my-8">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div>
            <h2 className="font-display text-2xl font-semibold">
              {isPro ? 'Your Pro Membership is Active' : 'Upgrade to Scripta Atelier Pro'}
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Unlock unlimited handwriting transcription, document intelligence, live speech translation, voice sessions, and ad-free offline exports.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upgrade modal"
            className="p-1.5 rounded-lg border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Plan Comparison Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Free Tier */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 flex flex-col justify-between space-y-4">
            <div className="space-y-2">
              <div className="text-xs font-medium text-[var(--text-muted)]">For Casual Notes</div>
              <div className="font-display text-xl font-semibold">Free Explorer</div>
              <div className="font-mono tabular-nums text-2xl font-bold">
                {formatMoney(0, effectiveConfig.currency)}
              </div>
              <ul className="text-xs space-y-1.5 pt-2 text-[var(--text-muted)]">
                <li className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span>{effectiveConfig.freeDailyLimit} AI scans / live actions per day</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span>Offline IndexedDB notes &amp; music</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span>Ad-supported online studio</span>
                </li>
              </ul>
            </div>
            <div className="text-[11px] font-mono text-[var(--text-muted)] pt-2 border-t border-[var(--border-hairline)]">
              {!isPro ? 'Current Plan' : 'Included'}
            </div>
          </div>

          {/* Pro Monthly */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 flex flex-col justify-between space-y-4">
            <div className="space-y-2">
              <div className="text-xs font-medium text-[var(--text-muted)]">For Daily Study &amp; Work</div>
              <div className="font-display text-xl font-semibold">Pro Monthly</div>
              <div className="font-mono tabular-nums text-2xl font-bold">
                {formatMoney(effectiveConfig.proMonthlyPrice, effectiveConfig.currency)}
                <span className="text-xs font-normal text-[var(--text-muted)]"> / mo</span>
              </div>
              <ul className="text-xs space-y-1.5 pt-2 text-[var(--text-muted)]">
                <li className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span>Unlimited scans &amp; OCR correction</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span>Unlimited PDF/Office Doc analysis</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span>Zero ads &amp; all export formats</span>
                </li>
              </ul>
            </div>
            <button
              type="button"
              disabled={busy || entitlement?.plan === 'pro_monthly'}
              onClick={() => void handleCheckout('pro_monthly')}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold border border-[var(--accent)] text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50 whitespace-nowrap"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>
                {entitlement?.plan === 'pro_monthly' ? 'Active Monthly Plan' : 'Get Monthly Pro'}
              </span>
            </button>
          </div>

          {/* Pro Lifetime */}
          <div className="rounded-xl border-2 border-[var(--accent)] bg-[var(--accent-soft)]/35 p-4 flex flex-col justify-between space-y-4">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--accent)]">Best Value · One-Time</div>
              <div className="font-display text-xl font-semibold">Pro Lifetime</div>
              <div className="font-mono tabular-nums text-2xl font-bold">
                {formatMoney(effectiveConfig.proLifetimePrice, effectiveConfig.currency)}
                <span className="text-xs font-normal text-[var(--text-muted)]"> once</span>
              </div>
              <ul className="text-xs space-y-1.5 pt-2 text-[var(--text-muted)]">
                <li className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span>Everything in Pro forever</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span>Live Translation &amp; Voice Studio</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span>Offline Pro Pack &amp; PWA downloads</span>
                </li>
              </ul>
            </div>
            <button
              type="button"
              disabled={busy || entitlement?.plan === 'pro_lifetime'}
              onClick={() => void handleCheckout('pro_lifetime')}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {entitlement?.plan === 'pro_lifetime' ? 'Lifetime Unlocked' : 'Unlock Lifetime Pro'}
              </span>
            </button>
          </div>
        </div>

        {/* External Payment Link / Stripe Redirect CTA */}
        {safePaymentHref && (
          <div className="rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)]/40 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              <div className="font-semibold">Checkout Link Ready</div>
              <div className="text-[var(--text-muted)]">
                Complete your payment securely in a new tab, then return here.
              </div>
            </div>
            <a
              href={safePaymentHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] whitespace-nowrap"
            >
              <span>Continue to Checkout</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {/* License Key Redemption */}
        <form
          onSubmit={handleRedeemKey}
          className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-3"
        >
          <div className="flex items-center gap-2 text-xs font-semibold">
            <KeyRound className="w-4 h-4 text-[var(--accent)]" />
            <span>Have a Pro License Key? Redeem it instantly</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={licenseInput}
              onChange={(e) => setLicenseInput(e.target.value)}
              placeholder="e.g. SCRIPTA-XXXX-YYYY"
              className="flex-1 min-w-[200px] px-3 py-2 text-xs font-mono uppercase rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            />
            <button
              type="submit"
              disabled={busy || !licenseInput.trim()}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
            >
              {busy ? 'Activating...' : 'Activate Key'}
            </button>
          </div>
          {!userUid && (
            <p className="text-[11px] text-[var(--text-muted)]">
              You will be asked to sign in with Google or Phone OTP so your Pro license syncs across devices.
            </p>
          )}
        </form>

        {feedback && (
          <div
            className={`rounded-lg border p-3 text-xs ${
              feedback.type === 'ok'
                ? 'border-emerald-300 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                : 'border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
            }`}
          >
            {feedback.msg}
          </div>
        )}
      </div>
    </div>
  );
};
