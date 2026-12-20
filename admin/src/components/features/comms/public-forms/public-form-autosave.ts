import { useCallback, useEffect, useRef, useState } from 'react'

export type PublicFormFieldsUpdater<TField> = (current: readonly TField[]) => TField[] | null

type Waiter<TForm> = {
  reject: (error: unknown) => void
  resolve: (form: TForm) => void
}

type QueuedBatch<TForm, TPatch> = {
  hasFields: boolean
  patch: TPatch
  waiters: Waiter<TForm>[]
}

export type PublicFormAutosaveController<TForm, TField, TPatch> = {
  /** Enqueues a non-field patch (title, channel, sender, etc.) onto the same serialized lane. */
  enqueue: (patch: TPatch) => Promise<TForm>
  /** True when another coalesced patch is waiting behind the active request. */
  hasQueuedFollowUp: () => boolean
  /** Applies a functional field-list update synchronously against the latest local fields and saves it. */
  mutateFields: (updater: PublicFormFieldsUpdater<TField>) => Promise<TForm> | null
  /** Reads the latest local fields synchronously. */
  readFields: () => readonly TField[]
  /** Syncs server fields into local state only when no local writes are in flight or queued. */
  syncFromServer: (serverFields: readonly TField[]) => void
}

/**
 * Serializes and coalesces autosave PATCH writes for a public form (contact or
 * newsletter signup) while keeping an authoritative local fields list.
 *
 * Rapid adjacent edits — such as toggling `required` on a field and immediately
 * adding another field — each apply functionally against the latest local
 * `fields` snapshot rather than stale React props or cache, coalesce into the
 * next serialized PATCH, and refuse to let an earlier PATCH's response or a
 * background GET refetch overwrite newer unsaved local edits.
 */
export const createPublicFormAutosave = <
  TForm extends { fields: readonly TField[] },
  TField,
  TPatch extends { fields?: TField[] },
>(options: {
  initialFields: readonly TField[]
  onFieldsChange: (fields: TField[]) => void
  onFieldsError?: (error: unknown) => void
  onPendingChange?: (pending: boolean) => void
  send: (patch: TPatch, hasQueuedFollowUp: () => boolean) => Promise<TForm>
}): PublicFormAutosaveController<TForm, TField, TPatch> => {
  let latestFields: TField[] = [...options.initialFields]
  let confirmedFields: TField[] = [...options.initialFields]
  let lastSyncedServerFields: readonly TField[] = options.initialFields
  let inFlight = false
  let queued: QueuedBatch<TForm, TPatch> | null = null
  let fieldsRevision = 0

  const hasQueuedFollowUp = () => queued !== null

  // The queue is read through a call: `enqueue` refills it while `drain` is
  // awaiting a send, which narrowing of a plain read in `drain` cannot see.
  const takeQueued = (): QueuedBatch<TForm, TPatch> | null => {
    const taken = queued
    queued = null
    return taken
  }

  const drain = async (): Promise<void> => {
    inFlight = true
    options.onPendingChange?.(true)
    try {
      for (let batch = takeQueued(); batch !== null; batch = takeQueued()) {
        const sentFieldsRevision = fieldsRevision
        try {
          const saved = await options.send(batch.patch, hasQueuedFollowUp)
          confirmedFields = [...saved.fields]
          // Only adopt the server snapshot when no newer local field edit
          // arrived while this PATCH was in flight.
          if (sentFieldsRevision === fieldsRevision && queued === null) {
            latestFields = [...saved.fields]
            lastSyncedServerFields = saved.fields
            options.onFieldsChange(latestFields)
          }
          for (const waiter of batch.waiters) waiter.resolve(saved)
        } catch (error) {
          const dropped = takeQueued()
          if (batch.hasFields || dropped?.hasFields) {
            latestFields = [...confirmedFields]
            fieldsRevision += 1
            options.onFieldsChange(latestFields)
            options.onFieldsError?.(error)
          }
          for (const waiter of batch.waiters) waiter.reject(error)
          if (dropped) {
            for (const waiter of dropped.waiters) waiter.reject(error)
          }
        }
      }
    } finally {
      inFlight = false
      options.onPendingChange?.(false)
    }
  }

  const enqueueInternal = (patch: TPatch, hasFields: boolean): Promise<TForm> =>
    new Promise<TForm>((resolve, reject) => {
      const waiter: Waiter<TForm> = { reject, resolve }
      if (queued) {
        queued.patch = { ...queued.patch, ...patch }
        queued.hasFields = queued.hasFields || hasFields
        queued.waiters.push(waiter)
      } else {
        queued = { hasFields, patch: { ...patch }, waiters: [waiter] }
      }
      if (!inFlight) void drain()
    })

  return {
    enqueue: (patch) => enqueueInternal(patch, 'fields' in patch && patch.fields !== undefined),
    hasQueuedFollowUp,
    mutateFields: (updater) => {
      const next = updater(latestFields)
      if (next === null) return null
      latestFields = [...next]
      fieldsRevision += 1
      options.onFieldsChange(latestFields)
      return enqueueInternal({ fields: [...next] } as unknown as TPatch, true)
    },
    readFields: () => latestFields,
    syncFromServer: (serverFields) => {
      if (inFlight || queued !== null) return
      if (serverFields === lastSyncedServerFields) return
      lastSyncedServerFields = serverFields
      confirmedFields = [...serverFields]
      latestFields = [...serverFields]
      options.onFieldsChange(latestFields)
    },
  }
}

export const usePublicFormAutosave = <
  TForm extends { fields: readonly TField[] },
  TField,
  TPatch extends { fields?: TField[] },
>(options: {
  fields: readonly TField[]
  onFieldsError?: (error: unknown) => void
  send: (patch: TPatch, hasQueuedFollowUp: () => boolean) => Promise<TForm>
}) => {
  const [fields, setFields] = useState<TField[]>(() => [...options.fields])
  const [saving, setSaving] = useState(false)
  const mountedRef = useRef(true)
  const handlersRef = useRef({ onFieldsError: options.onFieldsError, send: options.send })
  handlersRef.current = { onFieldsError: options.onFieldsError, send: options.send }

  const controllerRef = useRef<PublicFormAutosaveController<TForm, TField, TPatch> | null>(null)
  if (!controllerRef.current) {
    controllerRef.current = createPublicFormAutosave<TForm, TField, TPatch>({
      initialFields: options.fields,
      onFieldsChange: (next) => { if (mountedRef.current) setFields(next) },
      onFieldsError: (error) => { if (mountedRef.current) handlersRef.current.onFieldsError?.(error) },
      onPendingChange: (pending) => { if (mountedRef.current) setSaving(pending) },
      send: (patch, hasQueuedFollowUp) => handlersRef.current.send(patch, hasQueuedFollowUp),
    })
  }

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    controllerRef.current?.syncFromServer(options.fields)
  }, [options.fields])

  const save = useCallback((patch: TPatch) => controllerRef.current!.enqueue(patch), [])
  const mutateFields = useCallback(
    (updater: PublicFormFieldsUpdater<TField>) => controllerRef.current!.mutateFields(updater),
    [],
  )

  return { fields, mutateFields, save, saving }
}
