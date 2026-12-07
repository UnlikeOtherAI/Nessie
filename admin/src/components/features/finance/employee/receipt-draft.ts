import type { CashValues } from '../../../../facades/finance-cash/form'

export type ReceiptDraft = { values: CashValues; file?: File; edited: string[]; uncertain: boolean; updated: number }

// A different sign-in or team never reopens this device's draft. The opaque address identifies only local input.
function draftDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('nessie-employee-receipt-drafts', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('receipts').createIndex('updated', 'updated')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function readReceiptDraft(slot: string) {
  const db = await draftDatabase()
  try {
    return await new Promise<ReceiptDraft | undefined>((resolve, reject) => {
      const tx = db.transaction('receipts', 'readwrite')
      const store = tx.objectStore('receipts')
      const expired = store.index('updated').openCursor(IDBKeyRange.upperBound(Date.now() - 7 * 86400_000))
      expired.onsuccess = () => {
        const cursor = expired.result
        if (cursor) { cursor.delete(); cursor.continue() }
      }
      const read = store.get(slot)
      tx.oncomplete = () => {
        const draft: ReceiptDraft | undefined = read.result
        resolve(draft && draft.updated > Date.now() - 7 * 86400_000 ? draft : undefined)
      }
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}
export async function writeReceiptDraft(slot: string, draft?: ReceiptDraft) {
  const db = await draftDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('receipts', 'readwrite')
      const store = tx.objectStore('receipts')
      if (draft) store.put(draft, slot)
      else store.delete(slot)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}
