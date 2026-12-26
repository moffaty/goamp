/** A few large values that localStorage has no room for, kept in IndexedDB. */

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('goamp', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('values')
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

async function run<T>(mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('values', mode)
      const r = job(tx.objectStore('values'))
      tx.oncomplete = () => resolve(r.result)
      tx.onerror = tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export const getStored = (key: string): Promise<unknown> => run('readonly', (s) => s.get(key))
export const putStored = (key: string, value: unknown): Promise<unknown> => run('readwrite', (s) => s.put(value, key))
