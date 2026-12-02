import React, { useEffect, useMemo, useState } from 'react';
import {
  DollarSign,
  KeyRound,
  Copy,
  Check,
  ShieldCheck,
  UserPlus,
  Trash2,
  Ban,
} from 'lucide-react';
import {
  DEFAULT_MONETIZATION_CONFIG,
  createLicenseKey,
  deleteLicenseKey,
  formatMoney,
  grantUserPlanAsOwner,
  isValidHttpsUrl,
  revokeLicenseKey,
  subscribeOwnerLicenses,
  subscribeOwnerRevenueEvents,
  updateMonetizationConfig,
} from '../lib/monetization';
import { auth } from '../lib/firebase';
import type {
  BillingServerStatus,
  LicenseKeyRecord,
  MonetizationConfig,
  MonetizationCurrency,
  MonetizationPlan,
  RevenueEventRecord,
} from '../types';

interface OwnerEarningsPanelProps {
  ownerUid: string;
  config: MonetizationConfig | null;
  billingStatus: BillingServerStatus;
  envLockStatus: { envLockActive: boolean; isEnvOwner: boolean };
}

interface StripeTxItem {
  uid: string;
  plan: string;
  amountPaid: number;
  currency: string;
  transactionId: string;
  createdAt: string;
}

const CURRENCIES: MonetizationCurrency[] = ['USD', 'EUR', 'GBP', 'INR', 'JPY', 'CAD', 'AUD'];

export const OwnerEarningsPanel: React.FC<OwnerEarningsPanelProps> = ({
  ownerUid,
  config,
  billingStatus,
  envLockStatus,
}) => {
  const effectiveConfig = config || { ...DEFAULT_MONETIZATION_CONFIG, ownerUid };

  const [currency, setCurrency] = useState<MonetizationCurrency>(effectiveConfig.currency);
  const [proMonthlyPrice, setProMonthlyPrice] = useState(String(effectiveConfig.proMonthlyPrice));
  const [proLifetimePrice, setProLifetimePrice] = useState(
    String(effectiveConfig.proLifetimePrice)
  );
  const [freeDailyLimit, setFreeDailyLimit] = useState(String(effectiveConfig.freeDailyLimit));
  const [adsEnabled, setAdsEnabled] = useState(effectiveConfig.adsEnabled);
  const [adsenseClientId, setAdsenseClientId] = useState(effectiveConfig.adsenseClientId);
  const [adsenseSlotId, setAdsenseSlotId] = useState(effectiveConfig.adsenseSlotId);
  const [paymentLinkUrl, setPaymentLinkUrl] = useState(effectiveConfig.paymentLinkUrl);
  const [requireProForDownload, setRequireProForDownload] = useState(
    effectiveConfig.requireProForDownload
  );

  const [licenses, setLicenses] = useState<LicenseKeyRecord[]>([]);
  const [events, setEvents] = useState<RevenueEventRecord[]>([]);
  const [stripeTx, setStripeTx] = useState<StripeTxItem[]>([]);

  // License generator state
  const [newKeyPlan, setNewKeyPlan] = useState<'pro_monthly' | 'pro_lifetime'>('pro_lifetime');
  const [newKeyPrice, setNewKeyPrice] = useState(String(effectiveConfig.proLifetimePrice));
  const [newKeyNote, setNewKeyNote] = useState('');

  // Manual user activation state
  const [grantUid, setGrantUid] = useState('');
  const [grantPlan, setGrantPlan] = useState<MonetizationPlan>('pro_lifetime');
  const [grantAmount, setGrantAmount] = useState(String(effectiveConfig.proLifetimePrice));

  const [copiedCode, setCopiedCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  useEffect(() => {
    if (!config) return;
    setCurrency(config.currency);
    setProMonthlyPrice(String(config.proMonthlyPrice));
    setProLifetimePrice(String(config.proLifetimePrice));
    setFreeDailyLimit(String(config.freeDailyLimit));
    setAdsEnabled(config.adsEnabled);
    setAdsenseClientId(config.adsenseClientId);
    setAdsenseSlotId(config.adsenseSlotId);
    setPaymentLinkUrl(config.paymentLinkUrl);
    setRequireProForDownload(config.requireProForDownload);
  }, [config]);

  useEffect(() => {
    const unsubLicenses = subscribeOwnerLicenses(ownerUid, setLicenses);
    const unsubEvents = subscribeOwnerRevenueEvents(ownerUid, setEvents);

    void (async () => {
      try {
        const token = await auth.currentUser?.getIdToken();
        if (!token) return;
        const res = await fetch('/api/billing/owner-stripe-ledger', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = (await res.json()) as { transactions?: StripeTxItem[] };
          setStripeTx(data.transactions || []);
        }
      } catch {
        // non-fatal
      }
    })();

    return () => {
      unsubLicenses();
      unsubEvents();
    };
  }, [ownerUid]);

  const metrics = useMemo(() => {
    const firestoreRevenue = events
      .filter((e) => e.eventType === 'checkout' || e.eventType === 'license_redeemed')
      .reduce((sum, e) => sum + e.amount, 0);
    const stripeRevenue = stripeTx.reduce((sum, tx) => sum + tx.amountPaid, 0);
    const totalDownloads = events.filter((e) => e.eventType === 'app_download').length;
    const totalAdImpressions = events.filter((e) => e.eventType === 'ad_impression').length;
    const redeemedLicenses = licenses.filter((l) => l.status === 'redeemed').length;

    return {
      totalRevenue: firestoreRevenue + stripeRevenue,
      totalDownloads,
      totalAdImpressions,
      redeemedLicenses,
      activeKeys: licenses.filter((l) => l.status === 'active').length,
    };
  }, [events, licenses, stripeTx]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!isValidHttpsUrl(paymentLinkUrl)) {
      setNotice({ type: 'err', msg: 'Payment link URL must start with https://.' });
      return;
    }
    setSaving(true);
    try {
      await updateMonetizationConfig({
        ownerUid,
        currency,
        proMonthlyPrice: Number(proMonthlyPrice) || 0,
        proLifetimePrice: Number(proLifetimePrice) || 0,
        freeDailyLimit: Number(freeDailyLimit) || 0,
        adsEnabled,
        adsenseClientId,
        adsenseSlotId,
        paymentLinkUrl,
        requireProForDownload,
      });
      setNotice({ type: 'ok', msg: 'Storefront pricing, AdSense & payout settings saved.' });
    } catch (err) {
      setNotice({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save configuration.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setSaving(true);
    try {
      const created = await createLicenseKey(
        ownerUid,
        newKeyPlan,
        Number(newKeyPrice) || 0,
        currency,
        newKeyNote
      );
      setNewKeyNote('');
      setNotice({ type: 'ok', msg: `Created Pro license key: ${created.id}` });
    } catch (err) {
      setNotice({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to generate license key.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleGrantUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!grantUid.trim()) return;
    setSaving(true);
    try {
      await grantUserPlanAsOwner(
        ownerUid,
        grantUid.trim(),
        grantPlan,
        'active',
        currency,
        Number(grantAmount) || 0
      );
      setGrantUid('');
      setNotice({ type: 'ok', msg: `Activated ${grantPlan} for user account.` });
    } catch (err) {
      setNotice({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to update user plan.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Owner Security & Payout Readiness Notice */}
      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-semibold">Owner-Only Monetization Console</h2>
            <p className="text-xs text-[var(--text-muted)] mt-1 max-w-2xl">
              Only your verified owner account can open this dashboard, collect revenue via Stripe / Payment Links / Google AdSense, issue Pro license keys, or manage subscriber plans.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
          <span>
            Stripe: {billingStatus.stripeConfigured ? 'Live Connected' : 'Not Set (.env)'}
          </span>
          <span aria-hidden="true">&middot;</span>
          <span>
            Owner Lock:{' '}
            {envLockStatus.envLockActive ? 'Locked via OWNER_EMAIL' : 'Claimed in Firestore'}
          </span>
        </div>
      </div>

      {/* 4 KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="text-xs text-[var(--text-muted)]">Total Tracked Revenue</div>
          <div className="font-mono tabular-nums text-2xl font-bold mt-1">
            {formatMoney(metrics.totalRevenue, currency)}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="text-xs text-[var(--text-muted)]">Pro Licenses Redeemed</div>
          <div className="font-mono tabular-nums text-2xl font-bold mt-1">
            {metrics.redeemedLicenses + stripeTx.length}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="text-xs text-[var(--text-muted)]">App Installs &amp; Downloads</div>
          <div className="font-mono tabular-nums text-2xl font-bold mt-1">
            {metrics.totalDownloads}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="text-xs text-[var(--text-muted)]">Free-Tier Ad Impressions</div>
          <div className="font-mono tabular-nums text-2xl font-bold mt-1">
            {metrics.totalAdImpressions}
          </div>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border p-3.5 text-xs ${
            notice.type === 'ok'
              ? 'border-emerald-300 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
              : 'border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
          }`}
        >
          {notice.msg}
        </div>
      )}

      {/* Pricing, Ads & Payout Link Settings */}
      <form
        onSubmit={handleSaveConfig}
        className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-5"
      >
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2">
            <DollarSign className="w-4 h-4 text-[var(--accent)]" />
            <h3 className="font-display text-lg font-semibold">
              Pricing, Free Quota, AdSense &amp; Payout Links
            </h3>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Monetization Settings'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="space-y-1 text-xs">
            <span className="text-[var(--text-muted)] font-medium">Currency</span>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as MonetizationCurrency)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-[var(--text-muted)] font-medium">Monthly Pro Price</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={proMonthlyPrice}
              onChange={(e) => setProMonthlyPrice(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono tabular-nums"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-[var(--text-muted)] font-medium">Lifetime Pro Price</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={proLifetimePrice}
              onChange={(e) => setProLifetimePrice(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono tabular-nums"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-[var(--text-muted)] font-medium">Free Daily AI Quota</span>
            <input
              type="number"
              min="0"
              max="1000"
              value={freeDailyLimit}
              onChange={(e) => setFreeDailyLimit(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono tabular-nums"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-[var(--border-hairline)]">
          <label className="space-y-1 text-xs">
            <span className="text-[var(--text-muted)] font-medium">
              Owner Checkout / Payment Link (https://...)
            </span>
            <input
              type="url"
              value={paymentLinkUrl}
              onChange={(e) => setPaymentLinkUrl(e.target.value)}
              placeholder="https://buy.stripe.com/... or https://gumroad.com/..."
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-[var(--text-muted)] font-medium">
              Google AdSense Publisher ID
            </span>
            <input
              type="text"
              value={adsenseClientId}
              onChange={(e) => setAdsenseClientId(e.target.value)}
              placeholder="ca-pub-1234567890123456"
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="text-[var(--text-muted)] font-medium">Google AdSense Slot ID</span>
            <input
              type="text"
              value={adsenseSlotId}
              onChange={(e) => setAdsenseSlotId(e.target.value)}
              placeholder="1234567890"
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-6 text-xs pt-1">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={adsEnabled}
              onChange={(e) => setAdsEnabled(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <span>Show AdSense / Upgrade Banner to Free Online Users</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={requireProForDownload}
              onChange={(e) => setRequireProForDownload(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <span>Require Pro Plan for Offline App &amp; Document Pack Downloads</span>
          </label>
        </div>
      </form>

      {/* License Key Generator + Manual Pro Activation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Generate License Key */}
        <form
          onSubmit={handleGenerateKey}
          className="lg:col-span-6 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[var(--accent)]" />
            <h3 className="font-display text-lg font-semibold">Generate Customer License Key</h3>
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            Sell access via Stripe Payment Links, Gumroad, PayPal, or direct invoice and issue a one-time redeemable key here.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <select
              value={newKeyPlan}
              onChange={(e) =>
                setNewKeyPlan(e.target.value as 'pro_monthly' | 'pro_lifetime')
              }
              className="px-3 py-2 text-xs rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
            >
              <option value="pro_lifetime">Pro Lifetime</option>
              <option value="pro_monthly">Pro Monthly</option>
            </select>
            <input
              type="number"
              min="0"
              step="0.01"
              value={newKeyPrice}
              onChange={(e) => setNewKeyPrice(e.target.value)}
              placeholder="Sale amount"
              className="px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
            />
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newKeyNote}
              onChange={(e) => setNewKeyNote(e.target.value)}
              placeholder="Customer email or order memo (optional)"
              className="flex-1 px-3 py-2 text-xs rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
            />
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] whitespace-nowrap"
            >
              Generate Key
            </button>
          </div>
        </form>

        {/* Direct User Pro Grant */}
        <form
          onSubmit={handleGrantUser}
          className="lg:col-span-6 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[var(--accent)]" />
            <h3 className="font-display text-lg font-semibold">Activate User Plan by UID</h3>
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            Directly upgrade or revoke a customer&apos;s Firebase UID after confirming payment outside the app.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <select
              value={grantPlan}
              onChange={(e) => setGrantPlan(e.target.value as MonetizationPlan)}
              className="px-3 py-2 text-xs rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
            >
              <option value="pro_lifetime">Pro Lifetime</option>
              <option value="pro_monthly">Pro Monthly</option>
              <option value="free">Downgrade to Free</option>
            </select>
            <input
              type="number"
              min="0"
              step="0.01"
              value={grantAmount}
              onChange={(e) => setGrantAmount(e.target.value)}
              placeholder="Amount paid"
              className="px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
            />
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={grantUid}
              onChange={(e) => setGrantUid(e.target.value)}
              placeholder="Paste customer Firebase UID..."
              className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
            />
            <button
              type="submit"
              disabled={saving || !grantUid.trim()}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] whitespace-nowrap disabled:opacity-50"
            >
              Update Plan
            </button>
          </div>
        </form>
      </div>

      {/* License Keys Ledger */}
      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-semibold">
            Issued Pro License Keys ({licenses.length})
          </h3>
          <span className="text-xs font-mono text-[var(--text-muted)]">
            {metrics.activeKeys} ready to redeem
          </span>
        </div>

        {licenses.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)] py-4">
            No license keys generated yet. Create one above to sell or distribute Pro access.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                  <th className="py-2 pr-4 font-medium">Key Code</th>
                  <th className="py-2 pr-4 font-medium">Plan</th>
                  <th className="py-2 pr-4 font-medium">Price</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Memo / Redeemed By</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {licenses.map((lic) => (
                  <tr key={lic.id} className="hover:bg-[var(--bg-canvas)]">
                    <td className="py-2.5 pr-4 font-mono font-semibold">{lic.id}</td>
                    <td className="py-2.5 pr-4">
                      {lic.plan === 'pro_monthly' ? 'Monthly Pro' : 'Lifetime Pro'}
                    </td>
                    <td className="py-2.5 pr-4 font-mono tabular-nums">
                      {formatMoney(lic.pricePaid, lic.currency)}
                    </td>
                    <td className="py-2.5 pr-4 font-mono capitalize">{lic.status}</td>
                    <td className="py-2.5 pr-4 text-[var(--text-muted)] truncate max-w-[200px]">
                      {lic.redeemedBy ? `User: ${lic.redeemedBy}` : lic.note || '—'}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(lic.id);
                          setCopiedCode(lic.id);
                          window.setTimeout(() => setCopiedCode(''), 1500);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]"
                      >
                        {copiedCode === lic.id ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedCode === lic.id ? 'Copied' : 'Copy'}</span>
                      </button>
                      {lic.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => void revokeLicenseKey(lic.id)}
                          title="Revoke key"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-hairline)] text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                        >
                          <Ban className="w-3 h-3" />
                          <span>Revoke</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void deleteLicenseKey(lic.id)}
                        title="Delete record"
                        className="inline-flex items-center p-1 rounded border border-[var(--border-hairline)] text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Revenue & Usage Activity Log */}
      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
        <h3 className="font-display text-lg font-semibold">
          Revenue, Downloads &amp; Ad Impressions Log
        </h3>
        {events.length === 0 && stripeTx.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)] py-4">
            Tracked checkouts, license redemptions, PWA downloads, and ad impressions will appear here in real time.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] text-xs">
            {stripeTx.map((tx) => (
              <div
                key={tx.transactionId}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <span className="font-semibold">Stripe Checkout ({tx.plan})</span>
                  <span className="text-[var(--text-muted)] ml-2 font-mono">{tx.uid}</span>
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                    +{tx.amountPaid.toFixed(2)} {tx.currency}
                  </span>
                  <span className="text-[var(--text-muted)]">
                    {new Date(tx.createdAt).toLocaleString()}
                  </span>
                </div>
              </div>
            ))}
            {events.slice(0, 40).map((evt) => (
              <div
                key={evt.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <span className="font-medium">{evt.label}</span>
                  <span className="text-[var(--text-muted)] ml-2 font-mono">
                    {evt.eventType}
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  {evt.amount > 0 && (
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                      +{formatMoney(evt.amount, evt.currency)}
                    </span>
                  )}
                  <span className="text-[var(--text-muted)]">
                    {new Date(evt.createdAt).toLocaleString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
