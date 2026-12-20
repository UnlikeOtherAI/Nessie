import { z } from 'zod'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FinanceDraftMutationResultSchema, FinanceDraftReceiptReadbackSchema,
  FinanceDraftRecordSchema, FinanceDraftWriteSchema, FinanceDraftDeleteSchema,
  type FinanceDraftRecord } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { draftKey, useDraft } from '../../hooks/useDraft'
import { readTeamContentContext, isCurrentTeamContent, runInTeamContent } from '../../lib/team-content-context'
import { readStored, removeStored, writeStored } from '../../lib/draft-storage'
import { useActiveFinanceEntity } from '../finance-entities/active-entity'
import { useFinancePageAdmission } from '../finance-page-read'
import { useFinanceDraftCapabilities, useFinanceDraftRecord, draftFailure } from './reads'
import { buildDraftContent, emptyBuffer, reviveBuffer, DraftBufferSchema, type DraftAttempt, type DraftBuffer } from './model'

export const financeDraftStorageKey = (id: string, entityId?: string | null) =>
  draftKey('finance-document', `${entityId || 'default'}:${id}`)
const financeDraftPreviousStorageKey = (id: string, entityId?: string | null) =>
  draftKey('finance-document-previous', `${entityId || 'default'}:${id}`)

const migrateLegacyDefaultKey = (
  targetKey: string | null,
  legacyKey: string | null,
  validate: (stored: unknown) => boolean,
): void => {
  if (!targetKey || !legacyKey || targetKey === legacyKey) return
  if (readStored(targetKey) !== null) return
  const legacy = readStored(legacyKey)
  if (legacy === null || !validate(legacy)) return
  if (writeStored(targetKey, legacy)) removeStored(legacyKey)
}

export const useDraftEditor = (id: string) => {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const {
    activeEntityId, defaultEntityId, isLoading: entityLoading, entityLoadFailed, entitySelectionInvalid,
  } = useActiveFinanceEntity()
  const entityScope = entitySelectionInvalid ? 'invalid' : (activeEntityId ?? 'default')
  const isDefaultEntity = !entityLoadFailed && !entitySelectionInvalid
    && (!activeEntityId || activeEntityId === defaultEntityId)
  const entityQuery = activeEntityId ? '?' + new URLSearchParams({ entityId: activeEntityId }).toString() : ''
  const capabilities = useFinanceDraftCapabilities()
  const storageKey = entityLoading || entitySelectionInvalid ? null : financeDraftStorageKey(id, activeEntityId)
  const previousStorageKey = entityLoading || entitySelectionInvalid
    ? null
    : financeDraftPreviousStorageKey(id, activeEntityId)
  // Run strictly before useDraft's own effects so legacy pre-multi-entity default drafts/attempts migrate seamlessly.
  useEffect(() => {
    if (entityLoading || !isDefaultEntity) return
    migrateLegacyDefaultKey(
      storageKey,
      draftKey('finance-document', id),
      stored => reviveBuffer(stored, id, admission.organizationId, admission.teamId) !== null,
    )
    migrateLegacyDefaultKey(
      previousStorageKey,
      draftKey('finance-document-previous', id),
      stored => z.array(DraftBufferSchema).max(100).safeParse(stored).success,
    )
  }, [admission.organizationId, admission.teamId, entityLoading, id, isDefaultEntity, previousStorageKey, storageKey])
  const draft = useDraft<DraftBuffer>(storageKey, { initial: emptyBuffer(id),
    isEmpty: value => !value.base && !value.isNew && !value.attempt,
    revive: value => reviveBuffer(value, id, admission.organizationId, admission.teamId) })
  const record = useFinanceDraftRecord(id, Boolean(capabilities.data) && !entityLoading && !entitySelectionInvalid)
  const [state, setState] = useState('')
  const [storageFailure, setStorageFailure] = useState<'buffer' | 'continue' | null>(null)
  const [busy, setBusy] = useState(false)
  const readPrevious = useCallback((key: string | null): DraftBuffer[] => {
    if (!key) return []
    const saved = z.array(DraftBufferSchema).max(100).safeParse(readStored(key))
    return saved.success ? saved.data.flatMap(value => {
      const valid = reviveBuffer(value, id, admission.organizationId, admission.teamId)
      return valid ? [valid] : []
    }) : []
  }, [admission.organizationId, admission.teamId, id])
  const [previousWords, setPreviousWords] = useState<DraftBuffer[]>(() => readPrevious(previousStorageKey))
  useEffect(() => { setPreviousWords(readPrevious(previousStorageKey)) }, [previousStorageKey, readPrevious])
  const [latest, setLatest] = useState<FinanceDraftRecord | null>(null)
  const lock = useRef(false)
  const autoSignature = useRef('')
  const mounted = useRef(true)
  const { readDraft, setDraft, flush } = draft
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const freshNew = draft.draft.isNew && draft.draft.revision === 0 && draftFailure(record.error) === 'notFound'
  const recoveryOnly = Boolean(draft.draft.attempt) && ['notFound', 'gone'].includes(draftFailure(record.error))
  const active = !entityLoading && !entitySelectionInvalid && capabilities.canUse()
    && (record.canUse() || freshNew || recoveryOnly)
  const activeRef = useRef({ active, identity: admission.identity, entityScope })
  activeRef.current = { active, identity: admission.identity, entityScope }
  const allowed = useCallback((identity: string, scope: string) => mounted.current && activeRef.current.active
    && activeRef.current.identity === identity && activeRef.current.entityScope === scope, [])
  useEffect(() => {
    const saved = record.data
    if (!saved) return
    const buffer = readDraft()
    if (!buffer.base && !buffer.attempt && !Object.keys(buffer.edits).length) {
      setDraft({ ...buffer, base: saved.content, revision: saved.revision, isNew: false })
    } else if ((!buffer.attempt || state === 'conflict') && buffer.revision !== saved.revision) {
      setLatest(saved); setState('conflict')
    }
  }, [record.data, readDraft, setDraft, state])

  const settle = async (attempt: DraftAttempt, revision: number, action: string, guard: () => boolean) => {
    // A receipt establishes an old outcome. Only a fresh detail establishes current content.
    if (!guard()) return
    if (action === 'delete') { setState('gone'); return }
    const current = FinanceDraftRecordSchema.parse(await api.get('/api/v1/finance/drafts/' + id + entityQuery))
    if (!guard()) return
    if (current.id !== id || current.organizationId !== admission.organizationId || current.teamId !== admission.teamId)
      throw new Error('Finance scope mismatch')
    if (current.revision !== revision) { setLatest(current); setState('conflict'); return }
    const buffer = readDraft()
    if (JSON.stringify(buffer.attempt) !== JSON.stringify(attempt)) return
    const unchanged = attempt.method === 'put'
      && JSON.stringify(buildDraftContent(buffer)) === JSON.stringify(attempt.body.content)
    const settled = { ...buffer, base: unchanged ? current.content : buffer.base,
      revision: current.revision, isNew: false,
      edits: unchanged ? {} : buffer.edits, lines: unchanged ? null : buffer.lines, attempt: null }
    const storage = financeDraftStorageKey(id, activeEntityId)
    if (!storage || !writeStored(storage, settled)) { setStorageFailure('buffer'); return }
    setDraft(settled); setStorageFailure(null)
    if (guard()) { setLatest(current); setState('saved'); record.refetch() }
  }
  const perform = async (mode: 'check' | 'retry' | 'save' | 'delete') => {
    if (lock.current || !active || (state === 'gone' && mode !== 'check')) return
    const identity = admission.identity; const scope = entityScope
    const context = readTeamContentContext(); const startedAt = Date.now()
    const guard = () => allowed(identity, scope) && isCurrentTeamContent(context)
      && document.visibilityState !== 'hidden' && Date.now() - startedAt < 30_000
    lock.current = true; setBusy(true)
    try {
      let attempt = readDraft().attempt
      if (!attempt) {
        if (mode === 'check' || mode === 'retry') return
        const buffer = readDraft(); const actions = capabilities.data?.actions
        if (mode === 'delete' ? !actions?.revoke || !buffer.revision
          : buffer.revision === 0 ? !actions?.create : !actions?.edit) return
        if (record.data && buffer.revision !== record.data.revision) { setState('conflict'); return }
        const body = mode === 'delete'
          ? FinanceDraftDeleteSchema.parse({ contractVersion: 1, key: crypto.randomUUID(), draftId: id,
            expectedRevision: buffer.revision })
          : FinanceDraftWriteSchema.parse({ contractVersion: 1, key: crypto.randomUUID(), draftId: id,
            expectedRevision: buffer.revision, content: buildDraftContent(buffer) })
        attempt = mode === 'delete' ? { method: 'delete', body: FinanceDraftDeleteSchema.parse(body) }
          : { method: 'put', body: FinanceDraftWriteSchema.parse(body) }
        autoSignature.current = attempt.body.key
        setDraft({ ...buffer, attempt })
      }
      // Persist and read back the complete immutable attempt before *any* effect dispatch.
      if (mode !== 'check') {
        try { await flush({ requireLocal: true }); if (guard()) setStorageFailure(null) } catch { if (guard()) setStorageFailure('buffer'); return }
      }
      if (!guard()) return
      const original = attempt
      const receipt = FinanceDraftReceiptReadbackSchema.parse(await runInTeamContent(context, () =>
        api.get('/api/v1/finance/drafts/receipts/' + original.body.key + entityQuery))).receipt
      if (!guard()) return
      if (receipt) {
        if (receipt.key !== attempt.body.key || receipt.draftId !== id) throw new Error('Receipt mismatch')
        await settle(attempt, receipt.revision, receipt.action, guard); return
      }
      if (mode === 'check') { setState('retry'); return }
      const actions = capabilities.data?.actions
      const canWrite = attempt.method === 'delete' ? actions?.revoke
        : attempt.body.expectedRevision === 0 ? actions?.create : actions?.edit
      if (!canWrite || !guard()) { setState('writeDenied'); return }
      setState('saving')
      const result = FinanceDraftMutationResultSchema.parse(await runInTeamContent(context, () =>
        original.method === 'put' ? api.put('/api/v1/finance/drafts/' + id + entityQuery, original.body)
          : api.delete('/api/v1/finance/drafts/' + id + entityQuery, original.body)))
      if (!guard()) return
      if (result.receipt.key !== attempt.body.key || result.receipt.draftId !== id) throw new Error('Receipt mismatch')
      await settle(attempt, result.receipt.revision, result.receipt.action, guard)
    } catch (error) {
      if (guard()) { setState(draftFailure(error));
        if (draftFailure(error) === 'conflict' || draftFailure(error) === 'gone') record.refetch() }
    } finally {
      lock.current = false
      if (guard()) setBusy(false)
    }
  }
  useEffect(() => {
    if (!active || !draft.draft.base) return
    const identity = admission.identity
    const scope = entityScope
    const timer = window.setTimeout(() => {
      void flush({ requireLocal: true }).then(() => {
        if (allowed(identity, scope)) setStorageFailure(current => current === 'buffer' ? null : current)
      }).catch(() => { if (allowed(identity, scope)) setStorageFailure(current => current === 'continue' ? current : 'buffer') })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [active, admission.identity, allowed, draft.draft, entityScope, flush])
  const performRef = useRef(perform); performRef.current = perform
  useEffect(() => {
    if (!active || lock.current || state === 'gone' || state === 'conflict') return
    if (draft.draft.attempt) {
      const key = draft.draft.attempt.body.key
      if (autoSignature.current !== key) {
        autoSignature.current = key; void performRef.current('check')
      }
      return
    }
    const content = buildDraftContent(draft.draft)
    if (!content || JSON.stringify(content) === JSON.stringify(record.data?.content ?? latest?.content)) return
    const signature = JSON.stringify([draft.draft.revision, content])
    if (signature === autoSignature.current) return
    const timer = window.setTimeout(() => {
      autoSignature.current = signature; void performRef.current('save')
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [active, draft.draft, latest?.content, record.data?.content, state])
  const actions = capabilities.data?.actions
  const canEdit = active && !recoveryOnly && (draft.draft.revision === 0 ? actions?.create : actions?.edit)
  const continueCurrent = async () => {
    if (!active || !latest || lock.current || state !== 'conflict') return
    const previous = readDraft(); const key = financeDraftPreviousStorageKey(id, activeEntityId)
    const history = JSON.stringify(previousWords.at(-1)) === JSON.stringify(previous)
      ? previousWords : [...previousWords, previous]
    if (history.length > 100 || !key || !writeStored(key, history)) { setStorageFailure('continue'); return }
    setPreviousWords(history)
    // Start from current accepted content; old party evidence cannot follow a changed party.
    const next = { ...emptyBuffer(id), revision: latest.revision, base: latest.content }
    const storage = financeDraftStorageKey(id, activeEntityId)
    if (!storage || !writeStored(storage, next)) { setStorageFailure('continue'); return }
    setDraft(next); setStorageFailure(null); setState('saved'); autoSignature.current = ''; record.refetch()
  }
  return { draft, capabilities, record, active, recoveryOnly, canEdit, busy: busy && lock.current, state, latest,
    storageFailure, valid: Boolean(buildDraftContent(draft.draft)), previousWords,
    synchronize: () => perform('save'), check: () => perform('check'), retry: () => perform('retry'), remove: () => perform('delete'),
    continueCurrent, retryStorage: async () => {
      if (!active || lock.current) return
      if (storageFailure === 'continue') return continueCurrent()
      try { await flush({ requireLocal: true }) } catch { setStorageFailure('buffer'); return }
      if (!allowed(admission.identity, entityScope)) return
      setStorageFailure(null)
      if (state !== 'conflict' && state !== 'gone' && buildDraftContent(readDraft()))
        await perform(readDraft().attempt ? 'retry' : 'save')
    },
  }
}
