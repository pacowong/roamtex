import type { DocumentKey, StoredDraft } from "./document-model";

const DATABASE_NAME = "paper-anywhere";
const DATABASE_VERSION = 1;
const DRAFTS_STORE = "drafts";

class DraftStore {
  private databasePromise: Promise<IDBDatabase> | null = null;

  async read(key: DocumentKey): Promise<StoredDraft | null> {
    const database = await this.open();
    return new Promise((resolve, reject) => {
      let transaction: IDBTransaction;
      try {
        transaction = database.transaction(DRAFTS_STORE, "readonly");
      } catch (error) {
        reject(error);
        return;
      }

      const request = transaction.objectStore(DRAFTS_STORE).get(key);
      request.onsuccess = () => resolve((request.result as StoredDraft | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error("Could not read the local draft."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Could not read the local draft."));
    });
  }

  async readAll(): Promise<StoredDraft[]> {
    const database = await this.open();
    return new Promise((resolve, reject) => {
      let transaction: IDBTransaction;
      try {
        transaction = database.transaction(DRAFTS_STORE, "readonly");
      } catch (error) {
        reject(error);
        return;
      }

      const request = transaction.objectStore(DRAFTS_STORE).getAll();
      request.onsuccess = () => resolve(request.result as StoredDraft[]);
      request.onerror = () => reject(request.error ?? new Error("Could not read local documents."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Could not read local documents."));
    });
  }

  save(draft: StoredDraft): Promise<void> {
    const snapshot: StoredDraft = { ...draft, updatedAt: Date.now() };
    return this.open().then((database) => new Promise((resolve, reject) => {
      let transaction: IDBTransaction;
      try {
        transaction = database.transaction(DRAFTS_STORE, "readwrite");
      } catch (error) {
        reject(error);
        return;
      }

      transaction.objectStore(DRAFTS_STORE).put(snapshot);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the local draft."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Could not save the local draft."));
    }));
  }

  private open(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise;

    const databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      let settled = false;
      try {
        request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      } catch (error) {
        reject(error);
        return;
      }

      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(DRAFTS_STORE)) {
          database.createObjectStore(DRAFTS_STORE, { keyPath: "key" });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        if (settled) {
          database.close();
          return;
        }
        settled = true;
        database.onversionchange = () => {
          database.close();
          if (this.databasePromise === databasePromise) this.databasePromise = null;
        };
        resolve(database);
      };
      request.onerror = () => {
        if (settled) return;
        settled = true;
        reject(request.error ?? new Error("Could not open local storage."));
      };
      request.onblocked = () => {
        if (settled) return;
        settled = true;
        reject(new Error("Local storage is open in another tab. Close the other tab and try again."));
      };
    });

    this.databasePromise = databasePromise;
    void databasePromise.catch(() => {
      if (this.databasePromise === databasePromise) this.databasePromise = null;
    });
    return databasePromise;
  }
}

export const draftStore = new DraftStore();
