import { hashJsonValue } from '@deep/agent'
import type { ConsumedSourceSink } from './disclosure-basis.js'
import type { ContextSourceReceipt } from './context-state-store.js'

/** Ordinary receipts keep their existing hash; Goal archives bind their exact revision authority. */
export const contextSourceReceiptHash = (receipt: Pick<ContextSourceReceipt,
  'basis' | 'privateSources' | 'versions' | 'sharedScopes' | 'goalRevision'>): string => hashJsonValue({
  basis: receipt.basis, privateSources: receipt.privateSources, versions: receipt.versions,
  sharedScopes: receipt.sharedScopes, ...(receipt.goalRevision ? { goalRevision: receipt.goalRevision } : {}),
})

/** Snapshot the sources admitted by this adapter, independently of unrelated prompt components. */
export const sourceReceiptFromSink = (id: string, sink: ConsumedSourceSink): ContextSourceReceipt => {
  const basis = sink.list()
  const privateSources = sink.privateConversationSources()
  const versions = sink.admittedVersions?.() ?? []
  const sharedScopes = sink.roomSharedScopes().map(row => row.scope)
  const hash = contextSourceReceiptHash({ basis, privateSources, versions, sharedScopes })
  return { source: { id: `${id}:${hash}`, version: '1', hash }, basis, privateSources, versions, sharedScopes }
}
