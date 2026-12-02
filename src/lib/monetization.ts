import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type {
  BillingServerStatus,
  LicenseKeyRecord,
  MonetizationConfig,
  MonetizationCurrency,
  MonetizationPlan,
  RevenueEventRecord,
  UserEntitlement,
} from '../types';

export const DEFAULT_MONETIZATION_CONFIG: MonetizationConfig = {
  ownerUid: '',
  currency: 'USD',
  proMonthlyPrice: 9,
  proLifetimePrice: 29,
  freeDailyLimit: 5,
  adsEnabled: true,
  adsenseClientId: '',
  adsenseSlotId: '',
  paymentLinkUrl: '',
  requireProForDownload: false,
  updatedAt: new Date(0).toISOString(),
};

export function getTodayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function formatMoney(amount: number, currency: MonetizationCurrency): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: currency === 'JPY' ? 0 : 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

function sanitizeId(id: string, maxLen = 128): string {
  return id.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, maxLen) || `id_${Date.now()}`;
}

function toIso(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export function isValidHttpsUrl(url: string): boolean {
  if (!url.trim()) return true;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function subscribeMonetizationConfig(
  onData: (config: MonetizationConfig | null) => void
): () => void {
  const ref = doc(db, 'monetization', 'config');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        ownerUid: String(d.ownerUid || ''),
        currency: (d.currency || 'USD') as MonetizationCurrency,
        proMonthlyPrice: Number(d.proMonthlyPrice ?? 9),
        proLifetimePrice: Number(d.proLifetimePrice ?? 29),
        freeDailyLimit: Number(d.freeDailyLimit ?? 5),
        adsEnabled: Boolean(d.adsEnabled),
        adsenseClientId: String(d.adsenseClientId || ''),
        adsenseSlotId: String(d.adsenseSlotId || ''),
        paymentLinkUrl: String(d.paymentLinkUrl || ''),
        requireProForDownload: Boolean(d.requireProForDownload),
        updatedAt: toIso(d.updatedAt),
      });
    },
    (err) => {
      console.warn('Monetization config read skipped:', err.message);
      onData(null);
    }
  );
}

export async function checkIsOwnerDoc(uid: string): Promise<boolean> {
  const safeUid = sanitizeId(uid);
  try {
    const snap = await getDoc(doc(db, 'admins', safeUid));
    return snap.exists() && snap.data()?.role === 'owner';
  } catch {
    return false;
  }
}

export async function verifyServerOwnerStatus(): Promise<{
  envLockActive: boolean;
  isEnvOwner: boolean;
}> {
  const user = auth.currentUser;
  if (!user) return { envLockActive: false, isEnvOwner: false };
  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/billing/verify-owner', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return { envLockActive: false, isEnvOwner: false };
    return (await res.json()) as { envLockActive: boolean; isEnvOwner: boolean };
  } catch {
    return { envLockActive: false, isEnvOwner: false };
  }
}

export async function claimAppOwnership(uid: string): Promise<void> {
  const safeUid = sanitizeId(uid);
  const batch = writeBatch(db);
  batch.set(doc(db, 'admins', safeUid), {
    uid: safeUid,
    role: 'owner',
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'monetization', 'config'), {
    ownerUid: safeUid,
    currency: 'USD',
    proMonthlyPrice: 9,
    proLifetimePrice: 29,
    freeDailyLimit: 5,
    adsEnabled: true,
    adsenseClientId: '',
    adsenseSlotId: '',
    paymentLinkUrl: '',
    requireProForDownload: false,
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'admins/monetization');
  }
}

export async function updateMonetizationConfig(
  config: Omit<MonetizationConfig, 'updatedAt'>
): Promise<void> {
  if (!isValidHttpsUrl(config.paymentLinkUrl)) {
    throw new Error('Payment link URL must start with https://');
  }
  const path = 'monetization/config';
  try {
    await updateDoc(doc(db, 'monetization', 'config'), {
      currency: config.currency,
      proMonthlyPrice: Math.max(0, Math.min(10000, Number(config.proMonthlyPrice) || 0)),
      proLifetimePrice: Math.max(0, Math.min(50000, Number(config.proLifetimePrice) || 0)),
      freeDailyLimit: Math.max(0, Math.min(1000, Math.round(Number(config.freeDailyLimit) || 0))),
      adsEnabled: Boolean(config.adsEnabled),
      adsenseClientId: config.adsenseClientId.trim().slice(0, 40),
      adsenseSlotId: config.adsenseSlotId.trim().slice(0, 40),
      paymentLinkUrl: config.paymentLinkUrl.trim().slice(0, 300),
      requireProForDownload: Boolean(config.requireProForDownload),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function ensureFreeEntitlement(uid: string): Promise<UserEntitlement> {
  const safeUid = sanitizeId(uid);
  const ref = doc(db, 'entitlements', safeUid);
  const path = `entitlements/${safeUid}`;
  const today = getTodayUtcDate();
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const d = snap.data();
      return {
        uid: String(d.uid || safeUid),
        plan: (d.plan || 'free') as MonetizationPlan,
        status: d.status === 'revoked' ? 'revoked' : 'active',
        source: (d.source || 'free') as UserEntitlement['source'],
        licenseCode: String(d.licenseCode || ''),
        dailyUsageCount: Number(d.dailyUsageCount || 0),
        usageDate: String(d.usageDate || today),
        updatedAt: toIso(d.updatedAt),
      };
    }
    await setDoc(ref, {
      uid: safeUid,
      plan: 'free',
      status: 'active',
      source: 'free',
      licenseCode: '',
      dailyUsageCount: 0,
      usageDate: today,
      updatedAt: serverTimestamp(),
    });
    return {
      uid: safeUid,
      plan: 'free',
      status: 'active',
      source: 'free',
      licenseCode: '',
      dailyUsageCount: 0,
      usageDate: today,
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeUserEntitlement(
  uid: string,
  onData: (entitlement: UserEntitlement | null) => void
): () => void {
  const safeUid = sanitizeId(uid);
  return onSnapshot(
    doc(db, 'entitlements', safeUid),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        uid: String(d.uid || safeUid),
        plan: (d.plan || 'free') as MonetizationPlan,
        status: d.status === 'revoked' ? 'revoked' : 'active',
        source: (d.source || 'free') as UserEntitlement['source'],
        licenseCode: String(d.licenseCode || ''),
        dailyUsageCount: Number(d.dailyUsageCount || 0),
        usageDate: String(d.usageDate || getTodayUtcDate()),
        updatedAt: toIso(d.updatedAt),
      });
    },
    (err) => {
      console.warn('Entitlement subscription warning:', err.message);
    }
  );
}

export async function incrementCloudDailyUsage(
  uid: string,
  current: UserEntitlement | null
): Promise<number> {
  const safeUid = sanitizeId(uid);
  const today = getTodayUtcDate();
  const base = current ?? (await ensureFreeEntitlement(safeUid));
  const nextCount = base.usageDate === today ? base.dailyUsageCount + 1 : 1;
  try {
    await updateDoc(doc(db, 'entitlements', safeUid), {
      dailyUsageCount: nextCount,
      usageDate: today,
      updatedAt: serverTimestamp(),
    });
    return nextCount;
  } catch {
    return nextCount;
  }
}

export async function createLicenseKey(
  ownerUid: string,
  plan: 'pro_monthly' | 'pro_lifetime',
  pricePaid: number,
  currency: MonetizationCurrency,
  note: string
): Promise<LicenseKeyRecord> {
  const safeOwnerUid = sanitizeId(ownerUid);
  const randomCode = `SCRIPTA-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${Math.random()
    .toString(36)
    .slice(2, 6)
    .toUpperCase()}`;
  const path = `licenses/${randomCode}`;
  try {
    await setDoc(doc(db, 'licenses', randomCode), {
      id: randomCode,
      ownerUid: safeOwnerUid,
      plan,
      pricePaid: Math.max(0, Math.min(50000, Number(pricePaid) || 0)),
      currency,
      status: 'active',
      note: note.trim().slice(0, 120),
      redeemedBy: '',
      createdAt: serverTimestamp(),
    });
    return {
      id: randomCode,
      ownerUid: safeOwnerUid,
      plan,
      pricePaid,
      currency,
      status: 'active',
      note: note.trim().slice(0, 120),
      redeemedBy: '',
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function revokeLicenseKey(licenseId: string): Promise<void> {
  const safeId = sanitizeId(licenseId, 64);
  try {
    await updateDoc(doc(db, 'licenses', safeId), {
      status: 'revoked',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `licenses/${safeId}`);
  }
}

export async function deleteLicenseKey(licenseId: string): Promise<void> {
  const safeId = sanitizeId(licenseId, 64);
  try {
    await deleteDoc(doc(db, 'licenses', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `licenses/${safeId}`);
  }
}

export async function redeemLicenseKey(uid: string, rawCode: string): Promise<MonetizationPlan> {
  const safeUid = sanitizeId(uid);
  const cleanCode = rawCode.trim().toUpperCase();
  if (!cleanCode || !/^[A-Z0-9_\-]{4,64}$/.test(cleanCode)) {
    throw new Error('Enter a valid license key (letters, numbers, and hyphens only).');
  }

  // Ensure entitlement document exists before atomic batch update
  await ensureFreeEntitlement(safeUid);

  const licenseRef = doc(db, 'licenses', cleanCode);
  let snap;
  try {
    snap = await getDoc(licenseRef);
  } catch {
    throw new Error('License key is invalid, already redeemed, or revoked.');
  }
  if (!snap.exists()) {
    throw new Error('License key not found.');
  }
  const lic = snap.data();
  if (lic.status !== 'active') {
    throw new Error('This license key has already been redeemed or revoked.');
  }

  const plan = lic.plan === 'pro_monthly' ? 'pro_monthly' : 'pro_lifetime';
  const eventId = `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const batch = writeBatch(db);
  batch.update(licenseRef, {
    status: 'redeemed',
    redeemedBy: safeUid,
    redeemedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'entitlements', safeUid), {
    plan,
    status: 'active',
    source: 'license_key',
    licenseCode: cleanCode,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'revenue_events', eventId), {
    id: eventId,
    ownerUid: String(lic.ownerUid),
    actorUid: safeUid,
    eventType: 'license_redeemed',
    amount: Number(lic.pricePaid || 0),
    currency: String(lic.currency || 'USD'),
    refId: cleanCode,
    label: `License ${cleanCode} redeemed (${plan === 'pro_monthly' ? 'Monthly Pro' : 'Lifetime Pro'})`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return plan;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `licenses/${cleanCode}`);
  }
}

export async function grantUserPlanAsOwner(
  ownerUid: string,
  targetUid: string,
  plan: MonetizationPlan,
  status: 'active' | 'revoked',
  currency: MonetizationCurrency,
  amountPaid: number
): Promise<void> {
  const safeTarget = sanitizeId(targetUid);
  const safeOwner = sanitizeId(ownerUid);
  const targetRef = doc(db, 'entitlements', safeTarget);
  const today = getTodayUtcDate();

  try {
    const existing = await getDoc(targetRef);
    if (!existing.exists()) {
      await setDoc(targetRef, {
        uid: safeTarget,
        plan,
        status,
        source: 'owner_grant',
        licenseCode: '',
        dailyUsageCount: 0,
        usageDate: today,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(targetRef, {
        plan,
        status,
        source: 'owner_grant',
        updatedAt: serverTimestamp(),
      });
    }

    if (plan !== 'free' && status === 'active' && amountPaid > 0) {
      const eventId = `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      await setDoc(doc(db, 'revenue_events', eventId), {
        id: eventId,
        ownerUid: safeOwner,
        actorUid: safeOwner,
        eventType: 'checkout',
        amount: Math.max(0, Math.min(50000, amountPaid)),
        currency,
        refId: safeTarget,
        label: `Owner activated ${plan} for user ${safeTarget.slice(0, 10)}`,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `entitlements/${safeTarget}`);
  }
}

export async function logVerifiedAppEvent(
  ownerUid: string,
  actorUid: string,
  eventType: 'ad_impression' | 'app_download' | 'ai_usage',
  currency: MonetizationCurrency,
  label: string
): Promise<void> {
  if (!ownerUid || !actorUid) return;
  const eventId = `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  try {
    await setDoc(doc(db, 'revenue_events', eventId), {
      id: eventId,
      ownerUid: sanitizeId(ownerUid),
      actorUid: sanitizeId(actorUid),
      eventType,
      amount: 0,
      currency,
      refId: '',
      label: label.slice(0, 140),
      createdAt: serverTimestamp(),
    });
  } catch {
    // non-fatal telemetry log
  }
}

export function subscribeOwnerLicenses(
  ownerUid: string,
  onData: (licenses: LicenseKeyRecord[]) => void
): () => void {
  const safeUid = sanitizeId(ownerUid);
  const q = query(collection(db, 'licenses'), where('ownerUid', '==', safeUid));
  return onSnapshot(
    q,
    (snap) => {
      const list: LicenseKeyRecord[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          ownerUid: String(data.ownerUid || safeUid),
          plan: data.plan === 'pro_monthly' ? 'pro_monthly' : 'pro_lifetime',
          pricePaid: Number(data.pricePaid || 0),
          currency: (data.currency || 'USD') as MonetizationCurrency,
          status: (data.status || 'active') as LicenseKeyRecord['status'],
          note: String(data.note || ''),
          redeemedBy: String(data.redeemedBy || ''),
          createdAt: toIso(data.createdAt),
          redeemedAt: data.redeemedAt ? toIso(data.redeemedAt) : undefined,
        };
      });
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(list);
    },
    (err) => console.warn('Owner licenses listener error:', err.message)
  );
}

export function subscribeOwnerRevenueEvents(
  ownerUid: string,
  onData: (events: RevenueEventRecord[]) => void
): () => void {
  const safeUid = sanitizeId(ownerUid);
  const q = query(collection(db, 'revenue_events'), where('ownerUid', '==', safeUid));
  return onSnapshot(
    q,
    (snap) => {
      const list: RevenueEventRecord[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          ownerUid: String(data.ownerUid || safeUid),
          actorUid: String(data.actorUid || ''),
          eventType: data.eventType as RevenueEventRecord['eventType'],
          amount: Number(data.amount || 0),
          currency: (data.currency || 'USD') as MonetizationCurrency,
          refId: String(data.refId || ''),
          label: String(data.label || ''),
          createdAt: toIso(data.createdAt),
        };
      });
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(list);
    },
    (err) => console.warn('Owner revenue listener error:', err.message)
  );
}

export async function fetchBillingServerStatus(): Promise<BillingServerStatus> {
  try {
    const res = await fetch('/api/billing/status');
    if (!res.ok) throw new Error('Billing status unavailable');
    return (await res.json()) as BillingServerStatus;
  } catch {
    return { stripeConfigured: false, webhookConfigured: false, ownerEnvLocked: false };
  }
}

export async function startStripeCheckout(
  plan: 'pro_monthly' | 'pro_lifetime',
  priceAmount: number,
  currency: MonetizationCurrency
): Promise<{ url?: string; error?: string }> {
  const user = auth.currentUser;
  if (!user) return { error: 'Please sign in first to upgrade.' };
  const token = await user.getIdToken();
  const res = await fetch('/api/billing/create-checkout-session', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ plan, priceAmount, currency }),
  });
  const data = (await res.json()) as { url?: string; error?: string };
  if (!res.ok) {
    return { error: data.error || 'Checkout unavailable.' };
  }
  return { url: data.url };
}
