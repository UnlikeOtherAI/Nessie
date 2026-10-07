import { hashJsonValue } from '@deep/agent'
import type { ConsumedSourceSink } from './disclosure-basis.js'
import type { ContextSourceReceipt } from './context-state-store.js'

/** Snapshot the sources admitted by this adapter, independently of unrelated prompt components. */
export const sourceReceiptFromSink = (id: string, sink: ConsumedSourceSink): ContextSourceReceipt => {
  const basis = sink.list()
  const privateSources = sink.privateConversationSources()
  const versions = sink.admittedVersions?.() ?? []
  const sharedScopes = sink.roomSharedScopes().map(row => row.scope)
  const hash = hashJsonValue({ basis, privateSources, versions, sharedScopes })
  return { source: { id: `${id}:${hash}`, version: '1', hash }, basis, privateSources, versions, sharedScopes }
}
