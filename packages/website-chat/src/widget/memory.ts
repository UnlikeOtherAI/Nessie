import { WebsiteChatStartInputSchema } from '@nessie/schemas/website-chat'
/*
 * What the browser remembers under `localStorage['nessie-chat:' + key]`: the
 * visitor id (so a new conversation is the same visitor), the conversation
 * and its token (so a reload resumes it), and what the pre-chat form was
 * told (so the next conversation's form is filled in — the agreement only
 * beside the same sentence it was given to). Previews pass `storage: false`
 * and remember nothing.
 */

export type Memory = {
  visitorId: string
  pendingStart: import('@nessie/schemas').WebsiteChatStartInput | null
  conversationId: string | null
  visitorToken: string | null
  name: string | null
  email: string | null
  consentAcceptedAt: string | null
  /** The sentence that agreement was given to. */
  consentText: string | null
}

export const memoryKey = (key: string): string => `nessie-chat:${key}`

/** 16 random bytes as hex: a visitor id, a message client id. */
export const randomId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const text = (record: Record<string, unknown>, field: string): string | null => {
  const value = record[field]
  return typeof value === 'string' && value.length > 0 ? value : null
}

const parse = (raw: string | null): Memory | null => {
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record: Record<string, unknown> = { ...parsed }
  const visitorId = text(record, 'visitorId')
  if (!visitorId) return null
  const conversationId = text(record, 'conversationId')
  const visitorToken = text(record, 'visitorToken')
  return {
    visitorId,
    conversationId: conversationId && visitorToken ? conversationId : null,
    visitorToken,
    pendingStart: WebsiteChatStartInputSchema.safeParse(record.pendingStart).data ?? null,
    name: text(record, 'name'),
    email: text(record, 'email'),
    consentAcceptedAt: text(record, 'consentAcceptedAt'),
    consentText: text(record, 'consentText'),
  }
}

export type MemoryStore = {
  read(): Memory
  /** Merges and writes; a storage that refuses the write (full, blocked) just forgets. */
  save(patch: Partial<Memory>): Memory
  /** Forgets the conversation and keeps the visitor and the form's answers. */
  clearConversation(): Memory
}

export const createMemory = (storage: Storage | false, key: string): MemoryStore => {
  const slot = memoryKey(key)
  const fresh = (): Memory => ({
    visitorId: randomId(),
    pendingStart: null,
    conversationId: null,
    visitorToken: randomId() + randomId(),
    name: null,
    email: null,
    consentAcceptedAt: null,
    consentText: null,
  })
  let current: Memory | null = null
  const read = (): Memory => {
    let saved: Memory | null = null
    try { saved = storage ? parse(storage.getItem(slot)) : null } catch { /* Storage may be blocked. */ }
    current = saved ?? current ?? fresh()
    try { if (storage) storage.setItem(slot, JSON.stringify(current)) } catch { /* Keep in-memory proof. */ }
    return current
  }
  const write = (memory: Memory): Memory => {
    current = memory
    if (storage) {
      try {
        storage.setItem(slot, JSON.stringify(memory))
      } catch {
        // A full or blocked storage: the conversation is still live, only the reload forgets it.
      }
    }
    return memory
  }
  return {
    read,
    save: (patch) => write({ ...read(), ...patch }),
    clearConversation: () => write({ ...read(), conversationId: null, pendingStart: null }),
  }
}
