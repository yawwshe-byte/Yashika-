export type StudioTheme = 'parchment' | 'matcha' | 'sakura' | 'lavender' | 'sky';
export type EnhancementPreset = 'auto' | 'high_contrast' | 'ink_only' | 'invert' | 'original';
export type StorageMode = 'cloud_and_local' | 'local_only';
export type NoteContextMode = 'academic' | 'meeting' | 'journal' | 'math';

export const BLUEPRINT_LIMITS = {
  ID_REGEX: /^[a-zA-Z0-9_\-]+$/,
  MAX_ID_LEN: 128,
  MAX_TITLE_LEN: 200,
  MAX_TRANSCRIPT_LEN: 100000,
  MAX_SUMMARY_LEN: 2000,
  MAX_TAGS: 15,
  MAX_TAG_LEN: 40,
  MAX_THUMBNAIL_LEN: 200000,
  MAX_ENCRYPTED_LEN: 220000,
  MAX_DISPLAY_NAME_LEN: 100,
} as const;

export interface CorrectionItem {
  original: string;
  corrected: string;
  reason: string;
}

export interface HandwrittenNote {
  id: string;
  ownerId: string;
  title: string;
  rawTranscript: string;
  correctedTranscript: string;
  summary: string;
  tags: string[];
  corrections: CorrectionItem[];
  correctionsCount: number;
  confidenceScore: number;
  isEncrypted: boolean;
  encryptedPayload?: string;
  thumbnailDataUrl?: string;
  fullEnhancedDataUrl?: string;
  enhancementPreset: EnhancementPreset;
  isPinned: boolean;
  createdAt: string;
  updatedAt: string;
  syncedToCloud?: boolean;
}

export interface UserPrivacySettings {
  theme: StudioTheme;
  darkMode: boolean;
  encryptionEnabled: boolean;
  encryptionSalt: string;
  encryptionVerifier: string;
  storageMode: StorageMode;
}

export interface CloudBackupRecord {
  id: string;
  ownerId: string;
  label: string;
  noteCount: number;
  totalWords: number;
  noteIds: string[];
  isEncrypted: boolean;
  checksum: string;
  createdAt: string;
}

export interface ImageAdjustments {
  preset: EnhancementPreset;
  contrast: number;
  brightness: number;
  sharpness: number;
  threshold: number;
  rotation: number;
  invert: boolean;
}

export type MonetizationCurrency = 'USD' | 'EUR' | 'GBP' | 'INR' | 'JPY' | 'CAD' | 'AUD';
export type MonetizationPlan = 'free' | 'pro_monthly' | 'pro_lifetime';

export interface MonetizationConfig {
  ownerUid: string;
  currency: MonetizationCurrency;
  proMonthlyPrice: number;
  proLifetimePrice: number;
  freeDailyLimit: number;
  adsEnabled: boolean;
  adsenseClientId: string;
  adsenseSlotId: string;
  paymentLinkUrl: string;
  requireProForDownload: boolean;
  updatedAt: string;
}

export interface UserEntitlement {
  uid: string;
  plan: MonetizationPlan;
  status: 'active' | 'revoked';
  source: 'free' | 'license_key' | 'owner_grant' | 'stripe';
  licenseCode: string;
  dailyUsageCount: number;
  usageDate: string;
  updatedAt: string;
}

export interface LicenseKeyRecord {
  id: string;
  ownerUid: string;
  plan: 'pro_monthly' | 'pro_lifetime';
  pricePaid: number;
  currency: MonetizationCurrency;
  status: 'active' | 'redeemed' | 'revoked';
  note: string;
  redeemedBy: string;
  createdAt: string;
  redeemedAt?: string;
}

export interface RevenueEventRecord {
  id: string;
  ownerUid: string;
  actorUid: string;
  eventType: 'checkout' | 'license_redeemed' | 'ad_impression' | 'app_download' | 'ai_usage';
  amount: number;
  currency: MonetizationCurrency;
  refId: string;
  label: string;
  createdAt: string;
}

export interface BillingServerStatus {
  stripeConfigured: boolean;
  webhookConfigured: boolean;
  ownerEnvLocked: boolean;
}

