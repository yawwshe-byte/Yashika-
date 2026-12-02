import { openDB, type IDBPDatabase } from 'idb';
import type { HandwrittenNote, UserPrivacySettings } from '../types';

const DB_NAME = 'scripta_atelier_db';
const DB_VERSION = 1;
const NOTES_STORE = 'notes';
const SETTINGS_STORE = 'settings';

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(NOTES_STORE)) {
          const store = db.createObjectStore(NOTES_STORE, { keyPath: 'id' });
          store.createIndex('updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
          db.createObjectStore(SETTINGS_STORE, { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
}

export const DEFAULT_SETTINGS: UserPrivacySettings = {
  theme: 'parchment',
  darkMode: false,
  encryptionEnabled: false,
  encryptionSalt: '',
  encryptionVerifier: '',
  storageMode: 'cloud_and_local',
};

export async function loadLocalNotes(): Promise<HandwrittenNote[]> {
  try {
    const db = await getDb();
    const notes = await db.getAll(NOTES_STORE);
    return (notes as HandwrittenNote[]).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
  } catch (err) {
    console.error('Failed to read local notes:', err);
    return [];
  }
}

export async function saveLocalNote(note: HandwrittenNote): Promise<void> {
  const db = await getDb();
  await db.put(NOTES_STORE, note);
}

export async function saveLocalNotesBatch(notes: HandwrittenNote[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(NOTES_STORE, 'readwrite');
  for (const note of notes) {
    await tx.store.put(note);
  }
  await tx.done;
}

export async function deleteLocalNote(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(NOTES_STORE, id);
}

export async function clearAllLocalNotes(): Promise<void> {
  const db = await getDb();
  await db.clear(NOTES_STORE);
}

export async function loadLocalSettings(): Promise<UserPrivacySettings> {
  try {
    const db = await getDb();
    const record = await db.get(SETTINGS_STORE, 'user_settings');
    if (record?.value) {
      return { ...DEFAULT_SETTINGS, ...(record.value as Partial<UserPrivacySettings>) };
    }
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
  return DEFAULT_SETTINGS;
}

export async function saveLocalSettings(settings: UserPrivacySettings): Promise<void> {
  const db = await getDb();
  await db.put(SETTINGS_STORE, { key: 'user_settings', value: settings });
}
