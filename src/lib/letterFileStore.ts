/**
 * Client-side binary file store for uploaded letters (PDF / DOCX / images).
 * Uses IndexedDB so staff can store and retrieve uploaded letter files up to 10 MB
 * without bloating Firestore documents beyond the 1 MiB limit, while compact files
 * (<= 350 KB) can also be stored inline for cross-device availability.
 */

const DB_NAME = 'tpms_letter_vault_v1';
const STORE_NAME = 'letter_files';
const DB_VERSION = 1;

export const MAX_UPLOAD_LETTER_BYTES = 10 * 1024 * 1024; // 10 MB max upload
export const MAX_INLINE_FIRESTORE_BYTES = 350 * 1024; // 350 KB (~470 KB base64, safe under 1 MiB Firestore doc cap)

interface StoredLetterFile {
  key: string;
  name: string;
  mime: string;
  size: number;
  blob: Blob;
  savedAt: number;
}

function openLetterDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local letter vault.'));
  });
}

export async function saveLetterFileToVault(key: string, file: File): Promise<void> {
  try {
    const db = await openLetterDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredLetterFile = {
        key,
        name: file.name,
        mime: file.type || 'application/octet-stream',
        size: file.size,
        blob: file,
        savedAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to store file in browser vault.'));
    });
    db.close();
  } catch {
    // Non-fatal if browser blocks IndexedDB (e.g. private iframe); inline dataUrl / attachmentUrl still works
  }
}

export async function getLetterFileFromVault(key: string): Promise<StoredLetterFile | null> {
  if (!key) return null;
  try {
    const db = await openLetterDb();
    const record = await new Promise<StoredLetterFile | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as StoredLetterFile | undefined) ?? null);
      req.onerror = () => reject(req.error || new Error('Failed to read file from local vault.'));
    });
    db.close();
    return record;
  } catch {
    return null;
  }
}

export async function deleteLetterFileFromVault(key: string): Promise<void> {
  if (!key) return;
  try {
    const db = await openLetterDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore vault cleanup errors
  }
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Unsupported file read result.'));
      }
    };
    reader.readAsDataURL(file);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const header = dataUrl.slice(0, commaIdx);
    const base64 = dataUrl.slice(commaIdx + 1);
    const mimeMatch = /^data:([^;]+);base64$/i.exec(header);
    const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function generateLetterFileStorageKey(clientId: string): string {
  const cleanClient = (clientId || 'LTR').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const rand = Math.random().toString(36).slice(2, 8);
  return `ltr_${cleanClient}_${Date.now()}_${rand}`;
}

export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'letter-document';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
