import {
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  BLUEPRINT_LIMITS,
  type CloudBackupRecord,
  type HandwrittenNote,
  type UserPrivacySettings,
} from '../types';
import { sha256Hex } from './crypto';

function sanitizeId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, BLUEPRINT_LIMITS.MAX_ID_LEN);
  return cleaned || `id_${Date.now()}`;
}

function clampString(val: string, maxLen: number): string {
  return (val ?? '').slice(0, maxLen);
}

function sanitizeTags(tags: string[]): string[] {
  return Array.from(
    new Set(
      tags
        .map((t) => t.trim().toLowerCase().replace(/^#/, '').slice(0, BLUEPRINT_LIMITS.MAX_TAG_LEN))
        .filter(Boolean)
    )
  ).slice(0, BLUEPRINT_LIMITS.MAX_TAGS);
}

function toIsoTimestamp(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export async function ensureUserSettingsDoc(
  uid: string,
  displayName: string,
  defaults: UserPrivacySettings
): Promise<UserPrivacySettings> {
  const safeUid = sanitizeId(uid);
  const userRef = doc(db, 'users', safeUid);
  const path = `users/${safeUid}`;

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data();
      return {
        theme: data.theme ?? defaults.theme,
        darkMode: Boolean(data.darkMode),
        encryptionEnabled: Boolean(data.encryptionEnabled),
        encryptionSalt: typeof data.encryptionSalt === 'string' ? data.encryptionSalt : '',
        encryptionVerifier: typeof data.encryptionVerifier === 'string' ? data.encryptionVerifier : '',
        storageMode: data.storageMode === 'local_only' ? 'local_only' : 'cloud_and_local',
      };
    }

    await setDoc(userRef, {
      uid: safeUid,
      displayName: clampString(displayName || 'Studio User', BLUEPRINT_LIMITS.MAX_DISPLAY_NAME_LEN),
      theme: defaults.theme,
      darkMode: defaults.darkMode,
      encryptionEnabled: defaults.encryptionEnabled,
      encryptionSalt: clampString(defaults.encryptionSalt, 128),
      encryptionVerifier: clampString(defaults.encryptionVerifier, 256),
      storageMode: defaults.storageMode,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return defaults;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateCloudUserSettings(
  uid: string,
  settings: UserPrivacySettings
): Promise<void> {
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}`;
  try {
    await updateDoc(doc(db, 'users', safeUid), {
      theme: settings.theme,
      darkMode: settings.darkMode,
      encryptionEnabled: settings.encryptionEnabled,
      encryptionSalt: clampString(settings.encryptionSalt, 128),
      encryptionVerifier: clampString(settings.encryptionVerifier, 256),
      storageMode: settings.storageMode,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function upsertCloudNote(uid: string, note: HandwrittenNote): Promise<void> {
  const safeUid = sanitizeId(uid);
  const safeNoteId = sanitizeId(note.id);
  const path = `users/${safeUid}/notes/${safeNoteId}`;
  const noteRef = doc(db, 'users', safeUid, 'notes', safeNoteId);

  const safeThumbnail =
    note.thumbnailDataUrl && note.thumbnailDataUrl.length <= BLUEPRINT_LIMITS.MAX_THUMBNAIL_LEN
      ? note.thumbnailDataUrl
      : '';

  const payload = {
    id: safeNoteId,
    ownerId: safeUid,
    title: clampString(note.title.trim() || 'Untitled Handwritten Note', BLUEPRINT_LIMITS.MAX_TITLE_LEN),
    rawTranscript: clampString(note.rawTranscript, BLUEPRINT_LIMITS.MAX_TRANSCRIPT_LEN),
    correctedTranscript: clampString(note.correctedTranscript, BLUEPRINT_LIMITS.MAX_TRANSCRIPT_LEN),
    summary: clampString(note.summary, BLUEPRINT_LIMITS.MAX_SUMMARY_LEN),
    tags: sanitizeTags(note.tags),
    correctionsCount: Math.max(0, Math.min(500, Math.round(note.correctionsCount))),
    confidenceScore: Math.max(0, Math.min(100, Number(note.confidenceScore) || 0)),
    isEncrypted: Boolean(note.isEncrypted),
    encryptedPayload: clampString(note.encryptedPayload ?? '', BLUEPRINT_LIMITS.MAX_ENCRYPTED_LEN),
    thumbnailDataUrl: safeThumbnail,
    enhancementPreset: note.enhancementPreset,
    isPinned: Boolean(note.isPinned),
  };

  try {
    const existing = await getDoc(noteRef);
    if (!existing.exists()) {
      await setDoc(noteRef, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(noteRef, {
        title: payload.title,
        rawTranscript: payload.rawTranscript,
        correctedTranscript: payload.correctedTranscript,
        summary: payload.summary,
        tags: payload.tags,
        correctionsCount: payload.correctionsCount,
        confidenceScore: payload.confidenceScore,
        isEncrypted: payload.isEncrypted,
        encryptedPayload: payload.encryptedPayload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function toggleCloudNotePin(uid: string, noteId: string, isPinned: boolean): Promise<void> {
  const safeUid = sanitizeId(uid);
  const safeNoteId = sanitizeId(noteId);
  const path = `users/${safeUid}/notes/${safeNoteId}`;
  try {
    await updateDoc(doc(db, 'users', safeUid, 'notes', safeNoteId), {
      isPinned,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCloudNote(uid: string, noteId: string): Promise<void> {
  const safeUid = sanitizeId(uid);
  const safeNoteId = sanitizeId(noteId);
  const path = `users/${safeUid}/notes/${safeNoteId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'notes', safeNoteId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeToCloudNotes(
  uid: string,
  onData: (notes: HandwrittenNote[]) => void,
  onError: (err: Error) => void
): () => void {
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}/notes`;
  const q = query(
    collection(db, 'users', safeUid, 'notes'),
    where('ownerId', '==', safeUid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list: HandwrittenNote[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          ownerId: String(data.ownerId || safeUid),
          title: String(data.title || 'Untitled Note'),
          rawTranscript: String(data.rawTranscript || ''),
          correctedTranscript: String(data.correctedTranscript || ''),
          summary: String(data.summary || ''),
          tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
          corrections: [],
          correctionsCount: Number(data.correctionsCount || 0),
          confidenceScore: Number(data.confidenceScore || 0),
          isEncrypted: Boolean(data.isEncrypted),
          encryptedPayload: typeof data.encryptedPayload === 'string' ? data.encryptedPayload : undefined,
          thumbnailDataUrl: typeof data.thumbnailDataUrl === 'string' ? data.thumbnailDataUrl : undefined,
          enhancementPreset: data.enhancementPreset || 'auto',
          isPinned: Boolean(data.isPinned),
          createdAt: toIsoTimestamp(data.createdAt),
          updatedAt: toIsoTimestamp(data.updatedAt),
          syncedToCloud: true,
        };
      });
      list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createCloudBackupCheckpoint(
  uid: string,
  notes: HandwrittenNote[],
  label: string,
  isEncrypted: boolean
): Promise<CloudBackupRecord> {
  const safeUid = sanitizeId(uid);
  const backupId = `bkp_${Date.now()}`;
  const path = `users/${safeUid}/backups/${backupId}`;

  const noteIds = notes.map((n) => sanitizeId(n.id)).slice(0, 200);
  const totalWords = notes.reduce(
    (sum, n) => sum + (n.correctedTranscript.trim() ? n.correctedTranscript.trim().split(/\s+/).length : 0),
    0
  );
  const checksum = await sha256Hex(noteIds.join(',') + ':' + totalWords + ':' + notes.length);

  try {
    await setDoc(doc(db, 'users', safeUid, 'backups', backupId), {
      id: backupId,
      ownerId: safeUid,
      label: clampString(label.trim() || 'Manual Cloud Backup', 120),
      noteCount: notes.length,
      totalWords,
      noteIds,
      isEncrypted,
      checksum,
      createdAt: serverTimestamp(),
    });
    return {
      id: backupId,
      ownerId: safeUid,
      label,
      noteCount: notes.length,
      totalWords,
      noteIds,
      isEncrypted,
      checksum,
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeToCloudBackups(
  uid: string,
  onData: (backups: CloudBackupRecord[]) => void,
  onError: (err: Error) => void
): () => void {
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}/backups`;
  const q = query(
    collection(db, 'users', safeUid, 'backups'),
    where('ownerId', '==', safeUid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list: CloudBackupRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          ownerId: String(data.ownerId || safeUid),
          label: String(data.label || 'Cloud Checkpoint'),
          noteCount: Number(data.noteCount || 0),
          totalWords: Number(data.totalWords || 0),
          noteIds: Array.isArray(data.noteIds) ? data.noteIds.map(String) : [],
          isEncrypted: Boolean(data.isEncrypted),
          checksum: String(data.checksum || ''),
          createdAt: toIsoTimestamp(data.createdAt),
        };
      });
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}
