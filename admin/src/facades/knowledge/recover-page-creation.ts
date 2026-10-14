import { ApiClientError } from '@nessie/client-core'
import { canonicalExecutorJson } from '@nessie/schemas'
import { z } from 'zod'
import type { ApiClient } from '../../lib/api-client'
import { readStored, writeStored } from '../../navigation/draft-storage'
import {
  PageCreationInputSchema, pageCreationContentHash, type PageCreationRecovery,
} from './page-creation-recovery-state'
import type { KnowledgePageRecord, SavePageInput } from './hooks'

const AckSchema = z.object({
  pageId: z.string().uuid(), revision: z.number().int().nonnegative(),
  versionId: z.string().uuid().nullable(), versionNumber: z.number().int().nonnegative().nullable(),
  values: PageCreationInputSchema,
}).strict()
const StateSchema = z.object({
  ack: AckSchema,
  pending: z.object({ kind: z.enum(['update', 'move', 'publish']), values: PageCreationInputSchema }).strict().optional(),
}).strict()
type State = z.infer<typeof StateSchema>
type Receipt = { page: KnowledgePageRecord; creation: {
  key: string; contentHash: string; parentPageId: string | null
  createdRevision: number; createdVersionId: string | null
} }
type Store = { read: () => unknown; write: (state: State) => boolean }
export const creationRecoveryStore = (key: string): Store => ({
  read: () => readStored(key), write: (state) => writeStored(key, state),
})
const conflict = (): never => {
  throw new ApiClientError('This document changed. Your words are retained; reopen the document before saving.',
    'KNOWLEDGE_PAGE_REVISION_CONFLICT', 409)
}
const jsonEqual = (left: unknown, right: unknown) => canonicalExecutorJson(left) === canonicalExecutorJson(right)
const matchesValues = (page: KnowledgePageRecord, values: SavePageInput): boolean =>
  page.title === values.title
  && (!('body' in values) || page.latestVersion?.body === values.body)
  && (!('changeComment' in values) || page.latestVersion?.changeComment === values.changeComment)
  && (!('labels' in values) || jsonEqual(page.labels, values.labels))
  && (!('summary' in values) || page.summary === values.summary)
  && (!('metadata' in values) || jsonEqual(page.metadata, values.metadata))
const acknowledgement = (page: KnowledgePageRecord, values: SavePageInput): State['ack'] => {
  if (page.revision === undefined) return conflict()
  return AckSchema.parse({ pageId: page.id, revision: page.revision, versionId: page.latestVersion?.id ?? null,
    versionNumber: page.latestVersion?.versionNumber ?? null, values })
}
const matchesAck = (page: KnowledgePageRecord, ack: State['ack']): boolean =>
  page.id === ack.pageId && page.revision === ack.revision && (page.latestVersion?.id ?? null) === ack.versionId
  && page.parentPageId === (ack.values.parentPageId ?? null) && matchesValues(page, ack.values)

/** Explicit human retry only. Receipts authorize the page; local IDs never select it. */
export const recoverPageCreation = async ({ api, spaceId, recovery, values, publish, store }: {
  api: Pick<ApiClient, 'get' | 'post' | 'patch'>; spaceId: string; recovery: PageCreationRecovery
  values: SavePageInput; publish: boolean; store: Store
}): Promise<KnowledgePageRecord> => {
  const receiptPath = `/api/knowledge-base/spaces/${spaceId}/page-creations/${recovery.key}`
  const stored = store.read()
  let state = stored === null ? undefined : StateSchema.parse(stored)
  const persist = (next: State) => {
    if (!store.write(next)) throw new Error('Could not save document recovery. Your words are retained; try again.')
    state = next
  }
  let receipt: Receipt
  try { receipt = await api.get<Receipt>(receiptPath) } catch (error) {
    if (!(error instanceof ApiClientError) || error.code !== 'KNOWLEDGE_CREATION_NOT_FOUND' || state) throw error
    await api.post<KnowledgePageRecord>(`/api/knowledge-base/spaces/${spaceId}/pages`, recovery.originalInput,
      { 'Idempotency-Key': recovery.key })
    receipt = await api.get<Receipt>(receiptPath)
  }
  let page = receipt.page
  if (receipt.creation.key.toLowerCase() !== recovery.key.toLowerCase()
    || receipt.creation.contentHash !== await pageCreationContentHash(recovery.originalInput)) return conflict()
  if (!state) {
    if (page.revision !== receipt.creation.createdRevision
      || (page.latestVersion?.id ?? null) !== receipt.creation.createdVersionId
      || page.parentPageId !== receipt.creation.parentPageId
      || !matchesValues(page, recovery.originalInput)) return conflict()
    persist({ ack: acknowledgement(page, recovery.originalInput) })
  }
  let current = state!
  const pending = current.pending
  if (pending && !matchesAck(page, current.ack)) {
    const samePage = page.id === current.ack.pageId
    const nextRevision = samePage && page.revision === current.ack.revision + 1
    const completedUpdate = pending.kind === 'update' && nextRevision
      && page.latestVersion?.versionNumber === (current.ack.versionNumber ?? 0) + 1
      && page.parentPageId === (current.ack.values.parentPageId ?? null) && matchesValues(page, pending.values)
    const completedMove = pending.kind === 'move' && nextRevision
      && (page.latestVersion?.id ?? null) === current.ack.versionId
      && page.parentPageId === (pending.values.parentPageId ?? null) && matchesValues(page, current.ack.values)
    if (pending.kind === 'publish' && samePage && page.publishedVersionId === current.ack.versionId
      && publish && await pageCreationContentHash(values) === await pageCreationContentHash(current.ack.values)
      && (values.parentPageId ?? null) === (current.ack.values.parentPageId ?? null)) return page
    if (!completedUpdate && !completedMove) return conflict()
    persist({ ack: acknowledgement(page, pending.values) })
    current = state!
  }
  if (!matchesAck(page, current.ack)) return conflict()

  // Resolve the prior command first, even if the person typed different words meanwhile.
  const execute = async (kind: 'update' | 'move' | 'publish', nextValues: SavePageInput) => {
    const ack = state!.ack
    persist({ ack, pending: { kind, values: nextValues } })
    const path = `/api/knowledge-base/pages/${ack.pageId}`
    const headers = { 'If-Match': String(ack.revision) }
    if (kind === 'update') {
      const body = { ...nextValues }
      delete body.parentPageId
      delete body.kind
      page = await api.patch<KnowledgePageRecord>(path, body, headers)
    } else if (kind === 'move') {
      page = await api.post<KnowledgePageRecord>(`${path}/move`, { parentPageId: nextValues.parentPageId ?? null }, headers)
    } else {
      if (!ack.versionId) return conflict()
      page = await api.post<KnowledgePageRecord>(`${path}/publish`, { expectedVersionId: ack.versionId }, headers)
    }
    persist({ ack: acknowledgement(page, nextValues) })
  }
  if (state!.pending) {
    if (state!.pending.kind === 'publish' && (!publish || page.publishedVersionId === state!.ack.versionId)) {
      persist({ ack: state!.ack })
    } else await execute(state!.pending.kind, state!.pending.values)
  }
  const ack = state!.ack
  if (await pageCreationContentHash(values) !== await pageCreationContentHash(ack.values)) {
    await execute('update', { ...values, parentPageId: ack.values.parentPageId ?? null })
  }
  if ((values.parentPageId ?? null) !== (state!.ack.values.parentPageId ?? null)) await execute('move', values)
  if (publish && page.publishedVersionId !== state!.ack.versionId) await execute('publish', values)
  return page
}
