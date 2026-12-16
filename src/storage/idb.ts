import type { QaReport } from '../core/types';

const DB_NAME = 'labelqa_db';
const DB_VERSION = 1;
const STORE_NAME = 'reports';
const TIMESTAMP_INDEX = 'by_timestamp';
const MAX_MEMORY_REPORTS = 2000;

let dbPromise: Promise<IDBDatabase> | null = null;
let memoryFallback: QaReport[] = [];

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { autoIncrement: true });
          store.createIndex(TIMESTAMP_INDEX, 'timestamp', { unique: false });
        } else {
          const store = request.transaction?.objectStore(STORE_NAME);
          if (store && !store.indexNames.contains(TIMESTAMP_INDEX)) {
            store.createIndex(TIMESTAMP_INDEX, 'timestamp', { unique: false });
          }
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        reject(request.error ?? new Error('Failed to open IndexedDB'));
      };

      request.onblocked = () => {
        dbPromise = null;
        reject(new Error('IndexedDB open blocked'));
      };
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
  });

  return dbPromise;
}

function cloneReport(report: QaReport): QaReport {
  return JSON.parse(JSON.stringify(report)) as QaReport;
}

function saveToMemory(report: QaReport): void {
  memoryFallback.push(cloneReport(report));
  if (memoryFallback.length > MAX_MEMORY_REPORTS) {
    memoryFallback = memoryFallback.slice(memoryFallback.length - MAX_MEMORY_REPORTS);
  }
}

function listFromMemory(limit?: number): QaReport[] {
  const sorted = [...memoryFallback].sort((a, b) => b.timestamp - a.timestamp);
  if (typeof limit === 'number') {
    if (limit <= 0) return [];
    return sorted.slice(0, limit).map(cloneReport);
  }
  return sorted.map(cloneReport);
}

/**
 * Persists a single QA report to local IndexedDB (`labelqa_db` / `reports`).
 * Strictly local-only metadata storage (Invariant I4: zero network exfiltration).
 * Gracefully degrades to in-memory storage when IndexedDB is unavailable.
 */
export async function saveReport(report: QaReport): Promise<void> {
  if (!hasIndexedDb()) {
    saveToMemory(report);
    return;
  }

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.add(report);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB saveReport failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB saveReport aborted'));
    });
  } catch {
    saveToMemory(report);
  }
}

/**
 * Lists locally stored QA reports sorted newest-first by `timestamp`.
 */
export async function listReports(limit?: number): Promise<QaReport[]> {
  if (typeof limit === 'number' && limit <= 0) {
    return [];
  }

  if (!hasIndexedDb()) {
    return listFromMemory(limit);
  }

  try {
    const db = await openDb();
    return await new Promise<QaReport[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const source = store.indexNames.contains(TIMESTAMP_INDEX)
        ? store.index(TIMESTAMP_INDEX)
        : store;

      const results: QaReport[] = [];
      const req = source.openCursor(null, 'prev');

      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(results);
          return;
        }
        results.push(cursor.value as QaReport);
        if (typeof limit === 'number' && results.length >= limit) {
          resolve(results);
          return;
        }
        cursor.continue();
      };

      req.onerror = () => reject(req.error ?? new Error('IndexedDB listReports failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB listReports aborted'));
    });
  } catch {
    return listFromMemory(limit);
  }
}

/**
 * Clears all locally stored QA reports.
 */
export async function clearReports(): Promise<void> {
  memoryFallback = [];

  if (!hasIndexedDb()) {
    return;
  }

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB clearReports failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB clearReports aborted'));
    });
  } catch {
    // Memory fallback already cleared above
  }
}
