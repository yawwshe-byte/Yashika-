import React, { useRef, useState } from 'react';
import {
  Lock,
  Unlock,
  Cloud,
  HardDrive,
  Download,
  Upload,
  Trash2,
  Shield,
  Check,
} from 'lucide-react';
import type {
  CloudBackupRecord,
  HandwrittenNote,
  StorageMode,
  UserPrivacySettings,
} from '../types';
import { exportAllNotesArchive } from '../lib/exportUtils';

interface PrivacyBackupPanelProps {
  settings: UserPrivacySettings;
  notes: HandwrittenNote[];
  backups: CloudBackupRecord[];
  isSignedIn: boolean;
  isVaultUnlocked: boolean;
  onEnableEncryption: (passphrase: string) => Promise<void>;
  onUnlockVault: (passphrase: string) => Promise<boolean>;
  onDisableEncryption: () => Promise<void>;
  onChangeStorageMode: (mode: StorageMode) => Promise<void>;
  onCreateCloudBackup: (label: string) => Promise<void>;
  onImportArchive: (imported: HandwrittenNote[]) => Promise<void>;
  onClearLocalCache: () => Promise<void>;
  onOpenSignIn: () => void;
}

export const PrivacyBackupPanel: React.FC<PrivacyBackupPanelProps> = ({
  settings,
  notes,
  backups,
  isSignedIn,
  isVaultUnlocked,
  onEnableEncryption,
  onUnlockVault,
  onDisableEncryption,
  onChangeStorageMode,
  onCreateCloudBackup,
  onImportArchive,
  onClearLocalCache,
  onOpenSignIn,
}) => {
  const [passphrase, setPassphrase] = useState('');
  const [unlockInput, setUnlockInput] = useState('');
  const [backupLabel, setBackupLabel] = useState(
    `Study Checkpoint · ${new Date().toLocaleDateString()}`
  );
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const handleEnableEncryption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passphrase.length < 6) {
      setErrorMsg('Use a passphrase of at least 6 characters.');
      return;
    }
    setErrorMsg('');
    setBusy(true);
    try {
      await onEnableEncryption(passphrase);
      setPassphrase('');
      setStatusMsg('AES-256-GCM encryption enabled for all notes.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Encryption setup failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setBusy(true);
    try {
      const ok = await onUnlockVault(unlockInput);
      if (!ok) {
        setErrorMsg('Incorrect vault passphrase.');
      } else {
        setUnlockInput('');
        setStatusMsg('Vault unlocked.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCloudBackup = async () => {
    setErrorMsg('');
    setBusy(true);
    try {
      await onCreateCloudBackup(backupLabel);
      setStatusMsg('Cloud backup checkpoint saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Cloud backup failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const list = Array.isArray(parsed.notes) ? (parsed.notes as HandwrittenNote[]) : [];
        if (!list.length) throw new Error('No notes found in backup file.');
        await onImportArchive(list);
        setStatusMsg(`Imported ${list.length} notes into your studio.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Invalid backup JSON file.');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Privacy & Encryption Controls */}
      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-semibold">Privacy & Data Encryption</h2>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Control whether notes sync to the cloud or remain strictly local, and protect transcriptions with client-side AES-256-GCM encryption.
            </p>
          </div>
        </div>

        {/* Storage Mode */}
        <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
          <label className="block text-xs font-semibold text-[var(--text-primary)]">
            Storage & Sync Mode
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void onChangeStorageMode('cloud_and_local')}
              className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-colors ${
                settings.storageMode === 'cloud_and_local'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <Cloud className="w-4 h-4 shrink-0 text-[var(--accent)]" />
              <div>
                <div className="text-xs font-semibold">Cloud Sync + Offline</div>
                <div className="text-[11px] text-[var(--text-muted)]">Multi-device Firestore sync</div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => void onChangeStorageMode('local_only')}
              className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-colors ${
                settings.storageMode === 'local_only'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <HardDrive className="w-4 h-4 shrink-0 text-[var(--accent)]" />
              <div>
                <div className="text-xs font-semibold">Local-Only Mode</div>
                <div className="text-[11px] text-[var(--text-muted)]">Browser IndexedDB only</div>
              </div>
            </button>
          </div>
        </div>

        {/* Client-side AES-GCM Encryption */}
        <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Client-Side AES-256 Encryption</span>
            <span className="text-xs font-mono text-[var(--text-muted)]">
              {settings.encryptionEnabled
                ? isVaultUnlocked
                  ? 'Enabled · Unlocked'
                  : 'Enabled · Locked'
                : 'Off'}
            </span>
          </div>

          {!settings.encryptionEnabled ? (
            <form onSubmit={handleEnableEncryption} className="flex flex-wrap gap-2">
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Set vault passphrase (min 6 chars)"
                className="flex-1 min-w-[180px] text-xs px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Encrypt Notes</span>
              </button>
            </form>
          ) : !isVaultUnlocked ? (
            <form onSubmit={handleUnlock} className="flex flex-wrap gap-2">
              <input
                type="password"
                value={unlockInput}
                onChange={(e) => setUnlockInput(e.target.value)}
                placeholder="Enter passphrase to decrypt notes"
                className="flex-1 min-w-[180px] text-xs px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Unlock Vault</span>
              </button>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-[var(--bg-subtle)] p-3">
              <div className="flex items-center gap-2 text-xs">
                <Check className="w-4 h-4 text-[var(--accent)]" />
                <span>Your notes are encrypted before leaving this device.</span>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDisableEncryption()}
                className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-canvas)] whitespace-nowrap"
              >
                Turn Off
              </button>
            </div>
          )}
        </div>

        {/* Local Archive & Reset */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={() => exportAllNotesArchive(notes)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Offline Archive</span>
          </button>

          <input
            ref={importInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportFile(f);
            }}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Restore Archive</span>
          </button>

          <button
            type="button"
            onClick={() => void onClearLocalCache()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 border border-[var(--border-hairline)] hover:bg-red-50 dark:hover:bg-red-950/40 ml-auto"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Local Cache</span>
          </button>
        </div>
      </div>

      {/* Cloud Backup Checkpoints */}
      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
            <Cloud className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-semibold">Cloud Backup Checkpoints</h2>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Real-time multi-device sync keeps notes updated everywhere. Create verified SHA-256 cloud checkpoints anytime.
            </p>
          </div>
        </div>

        {!isSignedIn ? (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-5 text-center space-y-3">
            <p className="text-sm text-[var(--text-muted)]">
              Sign in with your Phone Number (OTP) or Google Account to enable multi-device cloud sync and cloud backup checkpoints.
            </p>
            <button
              type="button"
              onClick={onOpenSignIn}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90"
            >
              Sign In to Enable Cloud Backup
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={backupLabel}
                onChange={(e) => setBackupLabel(e.target.value)}
                placeholder="Checkpoint label"
                className="flex-1 min-w-[180px] text-xs px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              />
              <button
                type="button"
                disabled={busy || settings.storageMode === 'local_only'}
                onClick={handleCloudBackup}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                {busy ? 'Saving...' : 'Create Cloud Backup'}
              </button>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto">
              {backups.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-4 text-center">
                  No cloud checkpoints created yet.
                </p>
              ) : (
                backups.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{b.label}</div>
                      <div className="text-[11px] text-[var(--text-muted)] font-mono mt-0.5">
                        {b.noteCount} notes · {b.totalWords} words · {new Date(b.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                      {b.checksum.slice(0, 8)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {(statusMsg || errorMsg) && (
          <div
            className={`rounded-xl p-3 text-xs border ${
              errorMsg
                ? 'border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
            }`}
          >
            {errorMsg || statusMsg}
          </div>
        )}
      </div>
    </div>
  );
};
