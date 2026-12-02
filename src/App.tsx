import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Moon,
  Sun,
  Search,
  Download,
  LogOut,
  User as UserIcon,
  Lock,
  WifiOff,
  FileText,
  ExternalLink,
  Copy,
  Check,
  Plus,
} from 'lucide-react';
import { auth, testFirestoreConnection } from './lib/firebase';
import {
  DEFAULT_SETTINGS,
  clearAllLocalNotes,
  deleteLocalNote,
  loadLocalNotes,
  loadLocalSettings,
  saveLocalNote,
  saveLocalNotesBatch,
  saveLocalSettings,
} from './lib/storage';
import {
  createCloudBackupCheckpoint,
  deleteCloudNote,
  ensureUserSettingsDoc,
  subscribeToCloudBackups,
  subscribeToCloudNotes,
  toggleCloudNotePin,
  updateCloudUserSettings,
  upsertCloudNote,
} from './lib/firestoreSync';
import {
  createPassphraseVerifier,
  decryptText,
  deriveAesKey,
  encryptText,
  generateSaltBase64,
  verifyPassphrase,
} from './lib/crypto';
import {
  buildMarkdownContent,
  buildNoteHtmlSnippet,
  buildObsidianUri,
  exportNoteAsDocx,
  exportNoteAsEvernoteEnex,
  exportNoteAsHtml,
  exportNoteAsMarkdown,
  exportNoteAsPdf,
  exportNoteAsTxt,
} from './lib/exportUtils';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import { HandwritingStudio, type TranscriptionOutput } from './components/HandwritingStudio';
import { NoteWorkspace } from './components/NoteWorkspace';
import { PrivacyBackupPanel } from './components/PrivacyBackupPanel';
import { FocusAudioBar } from './components/FocusAudioBar';
import { AuthModal } from './components/AuthModal';
import { DocAnalyzerPanel } from './components/DocAnalyzerPanel';
import { LiveStudioPanel } from './components/LiveStudioPanel';
import { UpgradeModal } from './components/UpgradeModal';
import { AdBanner } from './components/AdBanner';
import { OwnerEarningsPanel } from './components/OwnerEarningsPanel';
import {
  DEFAULT_MONETIZATION_CONFIG,
  checkIsOwnerDoc,
  claimAppOwnership,
  ensureFreeEntitlement,
  fetchBillingServerStatus,
  getTodayUtcDate,
  incrementCloudDailyUsage,
  logVerifiedAppEvent,
  subscribeMonetizationConfig,
  subscribeUserEntitlement,
  verifyServerOwnerStatus,
} from './lib/monetization';
import {
  BLUEPRINT_LIMITS,
  type BillingServerStatus,
  type CloudBackupRecord,
  type HandwrittenNote,
  type MonetizationConfig,
  type StorageMode,
  type StudioTheme,
  type UserEntitlement,
  type UserPrivacySettings,
} from './types';

type ActiveTab = 'studio' | 'notes' | 'live_docs' | 'privacy' | 'integrations' | 'owner';
type LiveDocsSubTab = 'docs' | 'translate' | 'voice';

const THEMES: { id: StudioTheme; label: string; swatch: string }[] = [
  { id: 'parchment', label: 'Parchment', swatch: '#0F766E' },
  { id: 'matcha', label: 'Matcha', swatch: '#3F6E42' },
  { id: 'sakura', label: 'Sakura', swatch: '#B83B64' },
  { id: 'lavender', label: 'Lavender', swatch: '#5B4BC4' },
  { id: 'sky', label: 'Sky', swatch: '#1D5FA8' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('studio');
  const [notes, setNotes] = useState<HandwrittenNote[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [settings, setSettings] = useState<UserPrivacySettings>(DEFAULT_SETTINGS);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [backups, setBackups] = useState<CloudBackupRecord[]>([]);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // Search & tag filtering
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTagFilter, setActiveTagFilter] = useState<string>('all');

  // Client-side encryption key held in memory only
  const [vaultKey, setVaultKey] = useState<CryptoKey | null>(null);
  const vaultKeyRef = useRef<CryptoKey | null>(null);
  vaultKeyRef.current = vaultKey;

  // Live & Docs sub-tab + monetization / owner state
  const [liveDocsTab, setLiveDocsTab] = useState<LiveDocsSubTab>('docs');
  const [monetizationConfig, setMonetizationConfig] = useState<MonetizationConfig | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [entitlement, setEntitlement] = useState<UserEntitlement | null>(null);
  const [stripeProActive, setStripeProActive] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [envLockStatus, setEnvLockStatus] = useState({ envLockActive: false, isEnvOwner: false });
  const [billingStatus, setBillingStatus] = useState<BillingServerStatus>({
    stripeConfigured: false,
    webhookConfigured: false,
    ownerEnvLocked: false,
  });
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [savedToast, setSavedToast] = useState<{ noteId: string; title: string } | null>(null);
  const [guestUsageCount, setGuestUsageCount] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(`scripta_guest_usage_${getTodayUtcDate()}`);
      return raw ? Math.max(0, Number(raw) || 0) : 0;
    } catch {
      return 0;
    }
  });

  // PWA & connectivity
  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSInstallGuide, setShowIOSInstallGuide] = useState(false);
  const [copiedId, setCopiedId] = useState('');

  // Apply theme, dark mode, and browser theme-color to <html>
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', settings.theme);
    if (settings.darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.content = settings.darkMode ? '#121110' : '#FAF8F5';
    }
  }, [settings.theme, settings.darkMode]);

  // Initial offline boot + Firestore connection check
  useEffect(() => {
    void testFirestoreConnection();
    void (async () => {
      const [localNotes, localSettings] = await Promise.all([
        loadLocalNotes(),
        loadLocalSettings(),
      ]);
      setNotes(localNotes);
      setSettings(localSettings);
      if (localNotes.length > 0) {
        setSelectedNoteId(localNotes[0].id);
      }
    })();
  }, []);

  // Decrypt helper when receiving notes
  const decodeNoteIfUnlocked = useCallback(
    async (note: HandwrittenNote, key: CryptoKey | null): Promise<HandwrittenNote> => {
      if (!note.isEncrypted || !note.encryptedPayload || !key) {
        return note;
      }
      try {
        const json = await decryptText(note.encryptedPayload, key);
        const parsed = JSON.parse(json) as {
          title?: string;
          rawTranscript?: string;
          correctedTranscript?: string;
          summary?: string;
        };
        return {
          ...note,
          title: parsed.title ?? note.title,
          rawTranscript: parsed.rawTranscript ?? note.rawTranscript,
          correctedTranscript: parsed.correctedTranscript ?? note.correctedTranscript,
          summary: parsed.summary ?? note.summary,
        };
      } catch {
        return note;
      }
    },
    []
  );

  // Encrypt helper before persisting if encryption is enabled & unlocked
  const prepareNoteForPersistence = useCallback(
    async (note: HandwrittenNote): Promise<HandwrittenNote> => {
      if (!settings.encryptionEnabled || !vaultKeyRef.current) {
        return { ...note, isEncrypted: false, encryptedPayload: '' };
      }
      const sensitiveBundle = JSON.stringify({
        title: note.title,
        rawTranscript: note.rawTranscript,
        correctedTranscript: note.correctedTranscript,
        summary: note.summary,
      });
      const encryptedPayload = await encryptText(sensitiveBundle, vaultKeyRef.current);
      return {
        ...note,
        title: 'Encrypted Note',
        rawTranscript: '[Encrypted — unlock vault to view]',
        correctedTranscript: '[Encrypted — unlock vault to view]',
        summary: '',
        isEncrypted: true,
        encryptedPayload,
      };
    },
    [settings.encryptionEnabled]
  );

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Monetization storefront config & server billing status
  useEffect(() => {
    void fetchBillingServerStatus().then(setBillingStatus);
    const unsubConfig = subscribeMonetizationConfig((cfg) => {
      setMonetizationConfig(cfg);
      setConfigLoaded(true);
    });
    return () => unsubConfig();
  }, []);

  // Signed-in user entitlement, owner verification, and Stripe checkout verification
  useEffect(() => {
    if (!authReady || !user) {
      setEntitlement(null);
      setIsOwner(false);
      setStripeProActive(false);
      setEnvLockStatus({ envLockActive: false, isEnvOwner: false });
      return;
    }

    let unsubEnt: (() => void) | null = null;
    let cancelled = false;

    void (async () => {
      const [ownerDocOk, envStatus] = await Promise.all([
        checkIsOwnerDoc(user.uid),
        verifyServerOwnerStatus(),
      ]);
      if (cancelled) return;
      setEnvLockStatus(envStatus);
      const ownerConfirmed =
        envStatus.isEnvOwner ||
        (ownerDocOk && !envStatus.envLockActive);
      setIsOwner(ownerConfirmed);

      if (envStatus.isEnvOwner && !ownerDocOk) {
        void claimAppOwnership(user.uid).catch(() => null);
      }

      await ensureFreeEntitlement(user.uid).catch(() => null);
      if (cancelled) return;

      unsubEnt = subscribeUserEntitlement(user.uid, (ent) => {
        if (!cancelled) setEntitlement(ent);
      });

      // Verify Stripe return session or saved signed receipt
      try {
        const token = await user.getIdToken();
        const params = new URLSearchParams(window.location.search);
        const sessionId = params.get('checkout_session_id');
        if (sessionId) {
          const verifyRes = await fetch('/api/billing/verify-session', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ sessionId }),
          });
          if (verifyRes.ok) {
            const data = (await verifyRes.json()) as { verified?: boolean; receiptToken?: string };
            if (data.verified && data.receiptToken) {
              localStorage.setItem('scripta_stripe_receipt', data.receiptToken);
              setStripeProActive(true);
            }
          }
          window.history.replaceState({}, '', window.location.pathname);
        } else {
          if (params.has('checkout_cancelled')) {
            window.history.replaceState({}, '', window.location.pathname);
          }
          const savedReceipt = localStorage.getItem('scripta_stripe_receipt') || '';
          const checkRes = await fetch('/api/billing/my-stripe-entitlement', {
            headers: {
              Authorization: `Bearer ${token}`,
              ...(savedReceipt ? { 'x-stripe-receipt': savedReceipt } : {}),
            },
          });
          if (checkRes.ok) {
            const checkData = (await checkRes.json()) as { active?: boolean };
            if (checkData.active) setStripeProActive(true);
          }
        }
      } catch {
        // ignore stripe network check error offline
      }
    })();

    return () => {
      cancelled = true;
      unsubEnt?.();
    };
  }, [authReady, user]);

  // Firestore real-time subscriptions when signed in and cloud mode enabled
  useEffect(() => {
    if (!authReady || !user || settings.storageMode !== 'cloud_and_local') {
      return;
    }

    let unsubNotes: (() => void) | null = null;
    let unsubBackups: (() => void) | null = null;
    let cancelled = false;

    const displayName =
      user.displayName || user.email || user.phoneNumber || 'Studio User';

    void (async () => {
      try {
        const cloudSettings = await ensureUserSettingsDoc(
          user.uid,
          displayName,
          settings
        );
        if (cancelled) return;
        setSettings((prev) => {
          const merged = { ...prev, ...cloudSettings };
          void saveLocalSettings(merged);
          return merged;
        });

        unsubNotes = subscribeToCloudNotes(
          user.uid,
          async (cloudNotes) => {
            const decoded = await Promise.all(
              cloudNotes.map((n) => decodeNoteIfUnlocked(n, vaultKeyRef.current))
            );
            setNotes((prevLocal) => {
              const localMap = new Map(prevLocal.map((n) => [n.id, n]));
              const merged: HandwrittenNote[] = decoded.map((cn) => {
                const existing = localMap.get(cn.id);
                return {
                  ...cn,
                  fullEnhancedDataUrl: existing?.fullEnhancedDataUrl ?? cn.thumbnailDataUrl ?? '',
                  corrections: existing?.corrections ?? cn.corrections,
                };
              });
              // Keep unsynced local-only notes too
              const cloudIds = new Set(decoded.map((d) => d.id));
              for (const ln of prevLocal) {
                if (!cloudIds.has(ln.id) && !ln.syncedToCloud) {
                  merged.push(ln);
                }
              }
              merged.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
              void saveLocalNotesBatch(merged);
              return merged;
            });
          },
          (err) => {
            console.error('Notes sync error:', err.message);
          }
        );

        unsubBackups = subscribeToCloudBackups(
          user.uid,
          (list) => setBackups(list),
          (err) => console.error('Backup sync error:', err.message)
        );
      } catch (err) {
        console.error('Firebase sync setup error:', err);
      }
    })();

    return () => {
      cancelled = true;
      unsubNotes?.();
      unsubBackups?.();
    };
  }, [authReady, user, settings.storageMode, decodeNoteIfUnlocked]);

  const persistSettings = async (next: UserPrivacySettings) => {
    setSettings(next);
    await saveLocalSettings(next);
    if (user && next.storageMode === 'cloud_and_local') {
      try {
        await updateCloudUserSettings(user.uid, next);
      } catch (err) {
        console.error('Failed to sync settings:', err);
      }
    }
  };

  const handleTranscribed = async (output: TranscriptionOutput) => {
    const now = new Date().toISOString();
    const id = `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const newNote: HandwrittenNote = {
      id,
      ownerId: user?.uid || 'local',
      title: output.title,
      rawTranscript: output.rawTranscript,
      correctedTranscript: output.correctedTranscript,
      summary: output.summary,
      tags: output.tags,
      corrections: output.corrections,
      correctionsCount: output.corrections.length,
      confidenceScore: output.confidenceScore,
      isEncrypted: settings.encryptionEnabled && Boolean(vaultKeyRef.current),
      thumbnailDataUrl: output.thumbnailDataUrl,
      fullEnhancedDataUrl: output.fullEnhancedDataUrl,
      enhancementPreset: output.enhancementPreset,
      isPinned: false,
      createdAt: now,
      updatedAt: now,
      syncedToCloud: false,
    };

    const persisted = await prepareNoteForPersistence(newNote);
    await saveLocalNote({ ...newNote, encryptedPayload: persisted.encryptedPayload });
    setNotes((prev) => [newNote, ...prev]);
    setSelectedNoteId(newNote.id);
    setActiveTab('notes');

    if (user && settings.storageMode === 'cloud_and_local') {
      await upsertCloudNote(user.uid, persisted);
      setNotes((prev) =>
        prev.map((n) => (n.id === newNote.id ? { ...n, syncedToCloud: true } : n))
      );
    }
  };

  const handleSaveGeneratedNote = async (payload: {
    title: string;
    content: string;
    summary?: string;
    tags: string[];
  }) => {
    const now = new Date().toISOString();
    const id = `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const cleanTags = Array.from(
      new Set(
        payload.tags
          .map((t) => t.trim().toLowerCase().replace(/^#/, '').slice(0, BLUEPRINT_LIMITS.MAX_TAG_LEN))
          .filter(Boolean)
      )
    ).slice(0, BLUEPRINT_LIMITS.MAX_TAGS);

    const newNote: HandwrittenNote = {
      id,
      ownerId: user?.uid || 'local',
      title: (payload.title.trim() || 'Studio Session Note').slice(0, BLUEPRINT_LIMITS.MAX_TITLE_LEN),
      rawTranscript: payload.content.slice(0, BLUEPRINT_LIMITS.MAX_TRANSCRIPT_LEN),
      correctedTranscript: payload.content.slice(0, BLUEPRINT_LIMITS.MAX_TRANSCRIPT_LEN),
      summary: (payload.summary || '').slice(0, BLUEPRINT_LIMITS.MAX_SUMMARY_LEN),
      tags: cleanTags,
      corrections: [],
      correctionsCount: 0,
      confidenceScore: 100,
      isEncrypted: settings.encryptionEnabled && Boolean(vaultKeyRef.current),
      thumbnailDataUrl: '',
      fullEnhancedDataUrl: '',
      enhancementPreset: 'original',
      isPinned: false,
      createdAt: now,
      updatedAt: now,
      syncedToCloud: false,
    };

    const persisted = await prepareNoteForPersistence(newNote);
    await saveLocalNote({ ...newNote, encryptedPayload: persisted.encryptedPayload });
    setNotes((prev) => [newNote, ...prev]);
    setSelectedNoteId(newNote.id);

    if (user && settings.storageMode === 'cloud_and_local') {
      await upsertCloudNote(user.uid, persisted);
      setNotes((prev) =>
        prev.map((n) => (n.id === newNote.id ? { ...n, syncedToCloud: true } : n))
      );
    }

    setSavedToast({ noteId: newNote.id, title: newNote.title });
    window.setTimeout(() => {
      setSavedToast((prev) => (prev?.noteId === newNote.id ? null : prev));
    }, 5000);
  };

  const handleUpdateNote = async (updated: HandwrittenNote) => {
    setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    const persisted = await prepareNoteForPersistence(updated);
    await saveLocalNote({ ...updated, encryptedPayload: persisted.encryptedPayload });

    if (user && settings.storageMode === 'cloud_and_local') {
      try {
        await upsertCloudNote(user.uid, persisted);
      } catch (err) {
        console.error('Cloud note update failed:', err);
      }
    }
  };

  const handleTogglePin = async (note: HandwrittenNote) => {
    const updated = {
      ...note,
      isPinned: !note.isPinned,
      updatedAt: new Date().toISOString(),
    };
    setNotes((prev) => prev.map((n) => (n.id === note.id ? updated : n)));
    await saveLocalNote(updated);
    if (user && settings.storageMode === 'cloud_and_local') {
      await toggleCloudNotePin(user.uid, note.id, updated.isPinned);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    setNotes((prev) => {
      const next = prev.filter((n) => n.id !== noteId);
      if (selectedNoteId === noteId) {
        setSelectedNoteId(next[0]?.id ?? null);
      }
      return next;
    });
    await deleteLocalNote(noteId);
    if (user && settings.storageMode === 'cloud_and_local') {
      try {
        await deleteCloudNote(user.uid, noteId);
      } catch (err) {
        console.error('Cloud delete failed:', err);
      }
    }
  };

  // Privacy: AES-GCM Encryption controls
  const handleEnableEncryption = async (passphrase: string) => {
    const salt = generateSaltBase64();
    const key = await deriveAesKey(passphrase, salt);
    const verifier = await createPassphraseVerifier(key);
    setVaultKey(key);
    vaultKeyRef.current = key;

    const nextSettings: UserPrivacySettings = {
      ...settings,
      encryptionEnabled: true,
      encryptionSalt: salt,
      encryptionVerifier: verifier,
    };
    await persistSettings(nextSettings);

    // Re-encrypt existing notes
    for (const note of notes) {
      const sensitive = JSON.stringify({
        title: note.title,
        rawTranscript: note.rawTranscript,
        correctedTranscript: note.correctedTranscript,
        summary: note.summary,
      });
      const encryptedPayload = await encryptText(sensitive, key);
      const localDecrypted = { ...note, isEncrypted: true, encryptedPayload };
      await saveLocalNote(localDecrypted);

      if (user && settings.storageMode === 'cloud_and_local') {
        await upsertCloudNote(user.uid, {
          ...note,
          title: 'Encrypted Note',
          rawTranscript: '[Encrypted]',
          correctedTranscript: '[Encrypted]',
          summary: '',
          isEncrypted: true,
          encryptedPayload,
        });
      }
    }
  };

  const handleUnlockVault = async (passphrase: string): Promise<boolean> => {
    if (!settings.encryptionSalt || !settings.encryptionVerifier) return false;
    const key = await deriveAesKey(passphrase, settings.encryptionSalt);
    const ok = await verifyPassphrase(settings.encryptionVerifier, key);
    if (!ok) return false;
    setVaultKey(key);
    vaultKeyRef.current = key;

    const decoded = await Promise.all(notes.map((n) => decodeNoteIfUnlocked(n, key)));
    setNotes(decoded);
    return true;
  };

  const handleDisableEncryption = async () => {
    const nextSettings: UserPrivacySettings = {
      ...settings,
      encryptionEnabled: false,
      encryptionSalt: '',
      encryptionVerifier: '',
    };
    setVaultKey(null);
    vaultKeyRef.current = null;
    await persistSettings(nextSettings);

    for (const note of notes) {
      const plain = { ...note, isEncrypted: false, encryptedPayload: '' };
      await saveLocalNote(plain);
      if (user && settings.storageMode === 'cloud_and_local') {
        await upsertCloudNote(user.uid, plain);
      }
    }
    setNotes((prev) => prev.map((n) => ({ ...n, isEncrypted: false, encryptedPayload: '' })));
  };

  const handleCreateCloudBackup = async (label: string) => {
    if (!user) return;
    await createCloudBackupCheckpoint(
      user.uid,
      notes,
      label,
      settings.encryptionEnabled
    );
  };

  const handleImportArchive = async (imported: HandwrittenNote[]) => {
    const merged = [...imported, ...notes.filter((n) => !imported.some((imp) => imp.id === n.id))];
    setNotes(merged);
    await saveLocalNotesBatch(merged);
    if (merged[0]) setSelectedNoteId(merged[0].id);
  };

  const handleClearLocalCache = async () => {
    await clearAllLocalNotes();
    setNotes([]);
    setSelectedNoteId(null);
  };

  // Search & tag computation
  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of notes) {
      for (const tag of note.tags) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...notes]
      .sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      })
      .filter((note) => {
        if (activeTagFilter !== 'all' && !note.tags.includes(activeTagFilter)) {
          return false;
        }
        if (!q) return true;
        const haystack = [
          note.title,
          note.correctedTranscript,
          note.rawTranscript,
          note.summary,
          note.tags.map((t) => `#${t}`).join(' '),
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      });
  }, [notes, searchQuery, activeTagFilter]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === selectedNoteId) || filteredNotes[0] || null,
    [notes, selectedNoteId, filteredNotes]
  );

  const isVaultLocked = settings.encryptionEnabled && !vaultKey;

  const isPro = Boolean(
    isOwner ||
      stripeProActive ||
      (entitlement?.status === 'active' &&
        (entitlement.plan === 'pro_monthly' || entitlement.plan === 'pro_lifetime'))
  );

  const effectiveDailyLimit =
    monetizationConfig?.freeDailyLimit ?? DEFAULT_MONETIZATION_CONFIG.freeDailyLimit;

  const todayDate = getTodayUtcDate();
  const usedToday = user
    ? entitlement?.usageDate === todayDate
      ? entitlement.dailyUsageCount
      : 0
    : guestUsageCount;
  const remainingFreeActions = Math.max(0, effectiveDailyLimit - usedToday);

  const canClaimOwner = Boolean(
    configLoaded &&
      !monetizationConfig?.ownerUid &&
      user &&
      (!envLockStatus.envLockActive || envLockStatus.isEnvOwner)
  );

  const handleBeforeAiAction = useCallback((): boolean => {
    if (isPro || isOwner) return true;
    if (usedToday >= effectiveDailyLimit) {
      setUpgradeModalOpen(true);
      return false;
    }

    if (user) {
      void incrementCloudDailyUsage(user.uid, entitlement).then((nextCount) => {
        setEntitlement((prev) =>
          prev
            ? { ...prev, dailyUsageCount: nextCount, usageDate: todayDate }
            : prev
        );
      });
      if (monetizationConfig?.ownerUid) {
        void logVerifiedAppEvent(
          monetizationConfig.ownerUid,
          user.uid,
          'ai_usage',
          monetizationConfig.currency,
          'AI Studio action used'
        );
      }
    } else {
      const nextCount = guestUsageCount + 1;
      setGuestUsageCount(nextCount);
      try {
        localStorage.setItem(`scripta_guest_usage_${todayDate}`, String(nextCount));
      } catch {
        // ignore storage failure
      }
    }
    return true;
  }, [
    isPro,
    isOwner,
    usedToday,
    effectiveDailyLimit,
    user,
    entitlement,
    todayDate,
    monetizationConfig,
    guestUsageCount,
  ]);

  const handleInstallApp = async () => {
    if (monetizationConfig?.requireProForDownload && !isPro && !isOwner) {
      setUpgradeModalOpen(true);
      return;
    }
    await install();
    if (user && monetizationConfig?.ownerUid) {
      void logVerifiedAppEvent(
        monetizationConfig.ownerUid,
        user.uid,
        'app_download',
        monetizationConfig.currency,
        'Offline PWA installed / downloaded'
      );
    }
  };

  const handleClaimOwnership = async () => {
    if (!user) {
      setAuthModalOpen(true);
      return;
    }
    await claimAppOwnership(user.uid);
    setIsOwner(true);
    setActiveTab('owner');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors duration-150">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-sm">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('studio')}
            className="font-display text-2xl sm:text-[26px] tracking-wide whitespace-nowrap shrink-0 text-left bg-gradient-to-r from-[var(--text-primary)] via-[var(--accent)] to-[var(--text-primary)] bg-clip-text text-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
          >
            Scripta Atelier
          </button>

          {/* Zone 2: 5 clean single-line text nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                { id: 'studio', label: 'Scan Studio' },
                { id: 'notes', label: `Saved Notes (${notes.length})` },
                { id: 'live_docs', label: 'Live & Docs' },
                { id: 'privacy', label: 'Privacy & Backup' },
                { id: 'integrations', label: 'Exports & Pro' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                  activeTab === item.id
                    ? 'border-[var(--accent)] text-[var(--text-primary)] font-semibold'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => void signOut(auth)}
                title="Sign out"
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0"
              >
                <UserIcon className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span className="max-w-[130px] truncate">
                  {user.displayName || user.phoneNumber || user.email || 'Account'}
                </span>
                <LogOut className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                Sign In (OTP / Google)
              </button>
            )}
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="md:hidden flex items-center gap-4 px-4 py-2 border-t border-[var(--border-hairline)] overflow-x-auto text-xs font-medium">
          {(
            [
              { id: 'studio', label: 'Scan Studio' },
              { id: 'notes', label: `Notes (${notes.length})` },
              { id: 'live_docs', label: 'Live & Docs' },
              { id: 'privacy', label: 'Privacy' },
              { id: 'integrations', label: 'Exports & Pro' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 ${
                activeTab === item.id
                  ? 'border-[var(--accent)] text-[var(--text-primary)] font-semibold'
                  : 'border-transparent text-[var(--text-muted)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* Workspace Utility Strip: Custom Themes, Dark Mode, Focus Music, PWA Install */}
      <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[var(--text-muted)] mr-1">Theme:</span>
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => void persistSettings({ ...settings, theme: t.id })}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                  settings.theme === t.id
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: t.swatch }}
                  aria-hidden="true"
                />
                <span>{t.label}</span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => void persistSettings({ ...settings, darkMode: !settings.darkMode })}
              aria-label={settings.darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              {settings.darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{settings.darkMode ? 'Light' : 'Dark Mode'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <FocusAudioBar />

            {isOwner ? (
              <button
                type="button"
                onClick={() => setActiveTab('owner')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap ${
                  activeTab === 'owner'
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                }`}
              >
                Owner Earnings
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setUpgradeModalOpen(true)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] whitespace-nowrap font-mono tabular-nums"
              >
                {isPro
                  ? 'Pro Active'
                  : `Free (${remainingFreeActions}/${effectiveDailyLimit} left) · Upgrade`}
              </button>
            )}

            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={() => void handleInstallApp()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Install Offline App</span>
              </button>
            )}

            {!isInstalled && !isInstallable && isIOS && (
              <button
                type="button"
                onClick={() => setShowIOSInstallGuide(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] bg-[var(--bg-surface)] whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Install on iOS</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Viewport */}
      <main className="flex-1 max-w-[1380px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {isVaultLocked && (
          <div className="rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-[var(--accent)] shrink-0" />
              <span>
                Your notes are encrypted with AES-256-GCM. Unlock your vault in Privacy & Backup to view and edit decrypted text.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('privacy')}
              className="px-3 py-1.5 rounded-md font-semibold bg-[var(--accent)] text-[var(--accent-fg)] whitespace-nowrap"
            >
              Unlock Vault
            </button>
          </div>
        )}

        {activeTab === 'studio' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-3xl sm:text-4xl font-semibold text-balance">
                  Handwriting to Clean Digital Text
                </h1>
                <p className="text-sm text-[var(--text-muted)] mt-1 max-w-2xl">
                  Enhance contrast and isolate ink before transcription, then refine spelling automatically and export to PDF, Word, Markdown, or your favorite workspace.
                </p>
              </div>
              <div className="text-xs text-[var(--text-muted)] font-mono">
                {user
                  ? settings.storageMode === 'cloud_and_local'
                    ? 'Cloud Sync Active · Offline Ready'
                    : 'Local-Only Storage'
                  : 'Offline IndexedDB Mode'}
              </div>
            </div>

            <HandwritingStudio
              onTranscribed={handleTranscribed}
              onBeforeAiAction={handleBeforeAiAction}
              isOnline={isOnline}
            />
          </section>
        )}

        {activeTab === 'live_docs' && (
          <section className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-3xl font-semibold">
                  Live Audio Studio &amp; Document Intelligence
                </h1>
                <p className="text-sm text-[var(--text-muted)] mt-1">
                  Analyze PDF and Office documents, translate live speech in real time, or brainstorm with a voice assistant.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                {(
                  [
                    { id: 'docs', label: 'Analyze Docs & Files' },
                    { id: 'translate', label: 'Live Translation' },
                    { id: 'voice', label: 'Voice Conversations' },
                  ] as const
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setLiveDocsTab(sub.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      liveDocsTab === sub.id
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
            </div>

            {liveDocsTab === 'docs' && (
              <DocAnalyzerPanel
                isOnline={isOnline}
                onBeforeAiAction={handleBeforeAiAction}
                onSaveAsNote={handleSaveGeneratedNote}
              />
            )}
            {liveDocsTab === 'translate' && (
              <LiveStudioPanel
                mode="translate"
                isOnline={isOnline}
                onBeforeAiAction={handleBeforeAiAction}
                onSaveTranscriptAsNote={handleSaveGeneratedNote}
              />
            )}
            {liveDocsTab === 'voice' && (
              <LiveStudioPanel
                mode="voice"
                activeNoteContext={
                  activeNote ? `${activeNote.title}\n${activeNote.correctedTranscript}` : undefined
                }
                isOnline={isOnline}
                onBeforeAiAction={handleBeforeAiAction}
                onSaveTranscriptAsNote={handleSaveGeneratedNote}
              />
            )}
          </section>
        )}

        {activeTab === 'notes' && (
          <section className="space-y-5">
            {/* Search & Tag Filter Bar */}
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[240px]">
                  <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search handwritten text, titles, or #tags..."
                    aria-label="Search handwritten notes and tags"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('studio')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>New Scan</span>
                </button>
              </div>

              {allTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setActiveTagFilter('all')}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                      activeTagFilter === 'all'
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    All ({notes.length})
                  </button>
                  {allTags.map(([tag, count]) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() =>
                        setActiveTagFilter((prev) => (prev === tag ? 'all' : tag))
                      }
                      className={`px-2.5 py-1 rounded-md text-xs font-mono transition-colors whitespace-nowrap ${
                        activeTagFilter === tag
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      #{tag} ({count})
                    </button>
                  ))}
                </div>
              )}
            </div>

            {filteredNotes.length === 0 ? (
              <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-12 text-center space-y-3">
                <h2 className="font-display text-xl font-semibold">
                  {notes.length === 0 ? 'No transcribed notes yet' : 'No matching notes found'}
                </h2>
                <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto">
                  {notes.length === 0
                    ? 'Scan your first handwritten page or try a sample notebook in Scan Studio.'
                    : 'Try clearing your search filter or searching for a different handwritten tag.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (notes.length === 0) {
                      setActiveTab('studio');
                    } else {
                      setSearchQuery('');
                      setActiveTagFilter('all');
                    }
                  }}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)]"
                >
                  {notes.length === 0 ? 'Open Scan Studio' : 'Reset Search'}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Note List */}
                <aside className="lg:col-span-4 space-y-2 max-h-[760px] overflow-y-auto pr-1">
                  {filteredNotes.map((note) => {
                    const isSelected = activeNote?.id === note.id;
                    return (
                      <button
                        key={note.id}
                        type="button"
                        onClick={() => setSelectedNoteId(note.id)}
                        className={`w-full text-left p-4 rounded-xl border transition-colors ${
                          isSelected
                            ? 'border-[var(--accent)] bg-[var(--bg-surface)] shadow-xs'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]/65 hover:bg-[var(--bg-surface)]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold line-clamp-1">
                            {note.title}
                          </h3>
                          {note.isPinned && (
                            <span className="text-[11px] font-mono text-[var(--accent)] shrink-0">
                              Pinned
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[var(--text-muted)] line-clamp-2 mt-1">
                          {note.correctedTranscript}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)] font-mono mt-2.5">
                          <span>{new Date(note.updatedAt).toLocaleDateString()}</span>
                          <span aria-hidden="true">&middot;</span>
                          <span>{Math.round(note.confidenceScore)}%</span>
                          {note.tags.length > 0 && (
                            <>
                              <span aria-hidden="true">&middot;</span>
                              <span className="truncate max-w-[160px]">
                                {note.tags.slice(0, 3).map((t) => `#${t}`).join(' ')}
                              </span>
                            </>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </aside>

                {/* Active Note Workspace */}
                <div className="lg:col-span-8">
                  {activeNote && (
                    <NoteWorkspace
                      note={activeNote}
                      onUpdate={handleUpdateNote}
                      onTogglePin={handleTogglePin}
                      onDelete={handleDeleteNote}
                      isOnline={isOnline}
                    />
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {activeTab === 'privacy' && (
          <section className="space-y-4">
            <div>
              <h1 className="font-display text-3xl font-semibold">
                Privacy, Encryption & Cloud Backup
              </h1>
              <p className="text-sm text-[var(--text-muted)] mt-1">
                Manage client-side AES-256 encryption, offline local storage, and multi-device cloud checkpoints.
              </p>
            </div>
            <PrivacyBackupPanel
              settings={settings}
              notes={notes}
              backups={backups}
              isSignedIn={Boolean(user)}
              isVaultUnlocked={!isVaultLocked}
              onEnableEncryption={handleEnableEncryption}
              onUnlockVault={handleUnlockVault}
              onDisableEncryption={handleDisableEncryption}
              onChangeStorageMode={(mode: StorageMode) =>
                persistSettings({ ...settings, storageMode: mode })
              }
              onCreateCloudBackup={handleCreateCloudBackup}
              onImportArchive={handleImportArchive}
              onClearLocalCache={handleClearLocalCache}
              onOpenSignIn={() => setAuthModalOpen(true)}
            />
          </section>
        )}

        {activeTab === 'integrations' && (
          <section className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-3xl font-semibold">
                  Platform Integrations, Exports &amp; Pro Access
                </h1>
                <p className="text-sm text-[var(--text-muted)] mt-1">
                  Export or bridge your transcribed notes into Notion, Obsidian, Evernote, Microsoft Word, PDF, or Markdown, or manage your Pro plan.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canClaimOwner && (
                  <button
                    type="button"
                    onClick={() => void handleClaimOwnership()}
                    className="px-4 py-2 rounded-lg text-xs font-semibold border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] whitespace-nowrap"
                  >
                    Claim Owner Earnings Portal
                  </button>
                )}
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('owner')}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] whitespace-nowrap"
                  >
                    Open Owner Earnings Console
                  </button>
                )}
                {!isOwner && (
                  <button
                    type="button"
                    onClick={() => setUpgradeModalOpen(true)}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] whitespace-nowrap"
                  >
                    {isPro ? 'View Pro Membership' : 'Upgrade / Redeem Key'}
                  </button>
                )}
              </div>
            </div>

            {!activeNote ? (
              <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center space-y-3">
                <p className="text-sm text-[var(--text-muted)]">
                  Transcribe or select a note first to export it directly to your favorite productivity platforms.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('studio')}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)]"
                >
                  Scan a Note
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs">
                    <span className="text-[var(--text-muted)] mr-2">Active Note:</span>
                    <span className="font-semibold">{activeNote.title}</span>
                  </div>
                  <select
                    aria-label="Choose note to export"
                    value={activeNote.id}
                    onChange={(e) => setSelectedNoteId(e.target.value)}
                    className="text-xs rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5"
                  >
                    {notes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <IntegrationCard
                    title="Obsidian Vault"
                    description="Create a new Markdown note with YAML frontmatter and tags directly inside your Obsidian vault."
                    actionLabel="Open in Obsidian"
                    href={buildObsidianUri(activeNote)}
                  />
                  <IntegrationCard
                    title="Notion Workspace"
                    description="Copy structured Markdown with headings, checkboxes, and metadata formatted for instant Notion pasting."
                    actionLabel={copiedId === 'notion-card' ? 'Copied Markdown' : 'Copy for Notion'}
                    onClick={async () => {
                      await navigator.clipboard.writeText(buildMarkdownContent(activeNote));
                      setCopiedId('notion-card');
                      window.setTimeout(() => setCopiedId(''), 1800);
                    }}
                  />
                  <IntegrationCard
                    title="Evernote (.enex)"
                    description="Download a standard Evernote XML export package preserving tags and line structure."
                    actionLabel="Download .enex"
                    onClick={() => exportNoteAsEvernoteEnex(activeNote)}
                  />
                  <IntegrationCard
                    title="Microsoft Word (.docx)"
                    description="Generate a formatted Word document with styled headings, summary callout, and bullet lists."
                    actionLabel="Download .docx"
                    onClick={() => {
                      if (monetizationConfig?.requireProForDownload && !isPro && !isOwner) {
                        setUpgradeModalOpen(true);
                        return;
                      }
                      void exportNoteAsDocx(activeNote);
                      if (user && monetizationConfig?.ownerUid) {
                        void logVerifiedAppEvent(
                          monetizationConfig.ownerUid,
                          user.uid,
                          'app_download',
                          monetizationConfig.currency,
                          'Exported DOCX document'
                        );
                      }
                    }}
                  />
                  <IntegrationCard
                    title="Printable PDF"
                    description="Export a clean multi-page A4 PDF ready for offline study, printing, or sharing."
                    actionLabel="Download PDF"
                    onClick={() => {
                      if (monetizationConfig?.requireProForDownload && !isPro && !isOwner) {
                        setUpgradeModalOpen(true);
                        return;
                      }
                      exportNoteAsPdf(activeNote);
                      if (user && monetizationConfig?.ownerUid) {
                        void logVerifiedAppEvent(
                          monetizationConfig.ownerUid,
                          user.uid,
                          'app_download',
                          monetizationConfig.currency,
                          'Exported PDF document'
                        );
                      }
                    }}
                  />
                  <IntegrationCard
                    title="Plain Text & Markdown"
                    description="Save lightweight .md or .txt files for offline reading in any text editor or code workspace."
                    actionLabel="Download .md"
                    secondaryLabel="Download .txt"
                    onClick={() => exportNoteAsMarkdown(activeNote)}
                    onSecondaryClick={() => exportNoteAsTxt(activeNote)}
                  />
                  <IntegrationCard
                    title="Website & Blog HTML"
                    description="Publish a standalone styled webpage (.html) or copy clean semantic HTML directly into any website or CMS."
                    actionLabel="Download .html"
                    secondaryLabel={copiedId === 'html-card' ? 'Copied HTML' : 'Copy HTML'}
                    onClick={() => exportNoteAsHtml(activeNote)}
                    onSecondaryClick={async () => {
                      await navigator.clipboard.writeText(buildNoteHtmlSnippet(activeNote));
                      setCopiedId('html-card');
                      window.setTimeout(() => setCopiedId(''), 1800);
                    }}
                  />
                </div>
              </div>
            )}
          </section>
        )}

        {activeTab === 'owner' && isOwner && user && (
          <section className="space-y-4">
            <OwnerEarningsPanel
              ownerUid={user.uid}
              config={monetizationConfig}
              billingStatus={billingStatus}
              envLockStatus={envLockStatus}
            />
          </section>
        )}

        {/* Free-Tier AdSense / Pro Banner (hidden for Pro subscribers & Owner) */}
        <AdBanner
          config={monetizationConfig}
          isPro={isPro}
          isOwner={isOwner}
          isOnline={isOnline}
          onUpgradeClick={() => setUpgradeModalOpen(true)}
          onAdImpression={() => {
            if (user && monetizationConfig?.ownerUid) {
              void logVerifiedAppEvent(
                monetizationConfig.ownerUid,
                user.uid,
                'ad_impression',
                monetizationConfig.currency,
                'Free-tier online ad impression'
              );
            }
          }}
        />
      </main>

      {/* Quiet Website Footer */}
      <footer className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] mt-8">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[var(--text-primary)]">Scripta Atelier</span>
            <span aria-hidden="true">&middot;</span>
            <span>Handwriting to Text Web Studio &amp; Offline PWA</span>
          </div>
          <nav className="flex flex-wrap items-center gap-5">
            <button type="button" onClick={() => setActiveTab('studio')} className="hover:text-[var(--text-primary)]">
              Scan Studio
            </button>
            <button type="button" onClick={() => setActiveTab('notes')} className="hover:text-[var(--text-primary)]">
              Saved Notes
            </button>
            <button type="button" onClick={() => setActiveTab('live_docs')} className="hover:text-[var(--text-primary)]">
              Live &amp; Docs
            </button>
            <button type="button" onClick={() => setActiveTab('privacy')} className="hover:text-[var(--text-primary)]">
              Privacy &amp; Backup
            </button>
            <button type="button" onClick={() => setActiveTab('integrations')} className="hover:text-[var(--text-primary)]">
              Exports &amp; Pro
            </button>
            {isOwner && (
              <button type="button" onClick={() => setActiveTab('owner')} className="text-[var(--accent)] font-semibold hover:underline">
                Owner Earnings
              </button>
            )}
            {canClaimOwner && (
              <button type="button" onClick={() => void handleClaimOwnership()} className="text-[var(--accent)] font-semibold hover:underline">
                Claim Owner Access
              </button>
            )}
          </nav>
        </div>
      </footer>

      {/* Offline Indicator */}
      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-lg border border-amber-400 bg-amber-50 dark:bg-amber-950 px-3.5 py-2 text-xs font-medium text-amber-900 dark:text-amber-200 shadow-lg">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>Offline Mode — Saved notes & exports work offline</span>
        </div>
      )}

      {/* Quick-Jump Toast for Saved Generated Notes */}
      {savedToast && (
        <div className="fixed bottom-4 right-4 z-40 flex items-center gap-3 rounded-xl border border-[var(--accent)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs shadow-lg">
          <span className="font-medium truncate max-w-[200px]">
            Saved &ldquo;{savedToast.title}&rdquo;
          </span>
          <button
            type="button"
            onClick={() => {
              setSelectedNoteId(savedToast.noteId);
              setActiveTab('notes');
              setSavedToast(null);
            }}
            className="px-2.5 py-1 rounded-md font-semibold bg-[var(--accent)] text-[var(--accent-fg)] whitespace-nowrap"
          >
            View Note
          </button>
        </div>
      )}

      {/* iOS Safari Install Guide Modal */}
      {showIOSInstallGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-3 shadow-xl">
            <h3 className="font-display text-lg font-semibold">Install on iPhone or iPad</h3>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.
              <br />
              2. Scroll down and tap <strong>Add to Home Screen</strong> to use Scripta Atelier offline.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSInstallGuide(false)}
              className="w-full py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)]"
            >
              Close
            </button>
          </div>
        </div>
      )}

      <AuthModal isOpen={authModalOpen} onClose={() => setAuthModalOpen(false)} />
      <UpgradeModal
        isOpen={upgradeModalOpen}
        onClose={() => setUpgradeModalOpen(false)}
        config={monetizationConfig}
        entitlement={entitlement}
        billingStatus={billingStatus}
        userUid={user?.uid || null}
        onOpenSignIn={() => setAuthModalOpen(true)}
        onPlanActivated={() => {
          setUpgradeModalOpen(false);
        }}
      />
    </div>
  );
}

interface IntegrationCardProps {
  title: string;
  description: string;
  actionLabel: string;
  secondaryLabel?: string;
  href?: string;
  onClick?: () => void;
  onSecondaryClick?: () => void;
}

const IntegrationCard: React.FC<IntegrationCardProps> = ({
  title,
  description,
  actionLabel,
  secondaryLabel,
  href,
  onClick,
  onSecondaryClick,
}) => (
  <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 flex flex-col justify-between gap-4">
    <div>
      <h3 className="font-display text-lg font-semibold">{title}</h3>
      <p className="text-xs text-[var(--text-muted)] mt-1.5 leading-relaxed">
        {description}
      </p>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {href ? (
        <a
          href={href}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          <span>{actionLabel}</span>
        </a>
      ) : (
        <button
          type="button"
          onClick={onClick}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90"
        >
          {actionLabel.includes('Copied') ? (
            <Check className="w-3.5 h-3.5" />
          ) : actionLabel.includes('Copy') ? (
            <Copy className="w-3.5 h-3.5" />
          ) : (
            <FileText className="w-3.5 h-3.5" />
          )}
          <span>{actionLabel}</span>
        </button>
      )}
      {secondaryLabel && onSecondaryClick && (
        <button
          type="button"
          onClick={onSecondaryClick}
          className="px-3.5 py-2 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]"
        >
          {secondaryLabel}
        </button>
      )}
    </div>
  </div>
);
