import type { AnswerPayload, ViolationType } from '@karizmi/shared';

const DB_NAME = 'karizmi_exam_queue_v1';
const DB_VERSION = 2;
const STORE_NAME = 'pending_answers';
const LEASE_STORE = 'attempt_leases';
const LOCK_STORE = 'offline_locks';

export interface LocalAnswerRecord {
  key: string; // `${attemptId}:${questionSnapshotId}`
  attemptId: string;
  questionSnapshotId: string;
  revision: number;
  idempotencyKey: string;
  answer: AnswerPayload;
  synced: boolean;
  updatedAt: string;
}

export interface OfflineLockRecord {
  clientEventId?: string;
  pending?: OfflineLockRecord[];
  details?: Record<string, string | number | boolean | null>;
  attemptId: string;
  violationType: ViolationType;
  reason: string;
  occurredAt: string;
  idleDurationMs?: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB tidak tersedia pada browser ini.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('by_attempt', 'attemptId', { unique: false });
      }
      if (!db.objectStoreNames.contains(LEASE_STORE)) {
        db.createObjectStore(LEASE_STORE, { keyPath: 'examId' });
      }
      if (!db.objectStoreNames.contains(LOCK_STORE)) {
        db.createObjectStore(LOCK_STORE, { keyPath: 'attemptId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Gagal membuka penyimpanan lokal.'));
  });
}

export async function testIndexedDbAvailable(): Promise<boolean> {
  try {
    const db = await openDb();
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function saveLocalAnswer(
  record: LocalAnswerRecord,
): Promise<{ ok: boolean; quotaError: boolean }> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return { ok: true, quotaError: false };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    return { ok: false, quotaError: name === 'QuotaExceededError' };
  }
}

export async function loadLocalAnswers(attemptId: string): Promise<LocalAnswerRecord[]> {
  try {
    const db = await openDb();
    const rows = await new Promise<LocalAnswerRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const idx = tx.objectStore(STORE_NAME).index('by_attempt');
      const req = idx.getAll(attemptId);
      req.onsuccess = () => resolve((req.result as LocalAnswerRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows;
  } catch {
    return [];
  }
}

export async function saveAttemptLease(examId: string, leaseToken: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(LEASE_STORE, 'readwrite');
      tx.objectStore(LEASE_STORE).put({ examId, leaseToken, updatedAt: new Date().toISOString() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal fallback
  }
}

export async function loadAttemptLease(examId: string): Promise<string | null> {
  try {
    const db = await openDb();
    const row = await new Promise<{ leaseToken?: string } | undefined>((resolve, reject) => {
      const tx = db.transaction(LEASE_STORE, 'readonly');
      const req = tx.objectStore(LEASE_STORE).get(examId);
      req.onsuccess = () => resolve(req.result as { leaseToken?: string } | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return row?.leaseToken ?? null;
  } catch {
    return null;
  }
}

export async function saveOfflineLock(record: OfflineLockRecord): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(LOCK_STORE, 'readwrite');
      tx.objectStore(LOCK_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Fallback to sessionStorage if IndexedDB blocked
    try {
      sessionStorage.setItem(`krz_offline_lock_${record.attemptId}`, JSON.stringify(record));
    } catch {
      // Ignore
    }
  }
}

export async function loadOfflineLock(attemptId: string): Promise<OfflineLockRecord | null> {
  try {
    const db = await openDb();
    const row = await new Promise<OfflineLockRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(LOCK_STORE, 'readonly');
      const req = tx.objectStore(LOCK_STORE).get(attemptId);
      req.onsuccess = () => resolve(req.result as OfflineLockRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (row) return row;
  } catch {
    // Fall through to sessionStorage fallback
  }
  try {
    const raw = sessionStorage.getItem(`krz_offline_lock_${attemptId}`);
    return raw ? (JSON.parse(raw) as OfflineLockRecord) : null;
  } catch {
    return null;
  }
}

export async function clearOfflineLock(attemptId: string): Promise<void> {
  try {
    sessionStorage.removeItem(`krz_offline_lock_${attemptId}`);
  } catch {
    // Ignore
  }
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(LOCK_STORE, 'readwrite');
      tx.objectStore(LOCK_STORE).delete(attemptId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

/** Explicit cleanup on finish or logout for shared school lab computers */
export async function wipeAllLocalExamData(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, LEASE_STORE, LOCK_STORE], 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.objectStore(LEASE_STORE).clear();
      tx.objectStore(LOCK_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore cleanup errors if storage blocked
  }
}
