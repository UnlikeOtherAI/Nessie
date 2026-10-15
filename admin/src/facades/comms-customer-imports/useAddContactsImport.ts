import { useEffect, useState } from 'react'
import type { CommsCustomerImportCreate } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { cancelAbandonedImport } from './api'
import { addContactsPhase, type AddPhase } from './lifecycle'
import { useCustomerImport } from './useCustomerImport'

export type ImportSourceInput = CommsCustomerImportCreate['source']

/**
 * One import as Add contacts drives it (docs/client-import.md): the source is
 * staged, read to its end and prepared without the person pressing anything,
 * because none of that writes; then it waits for them to check the people and
 * press Add. Reading another service is a page per request, asked again while
 * the dialog is open; a failure stops the asking until they try again.
 */
export const useAddContactsImport = ({ importId, onBatchId, onReset, open, scope, teamId }: {
  importId: string | null
  onBatchId: (id: string) => void
  /** Forget the import the address refers to. */
  onReset: () => void
  open: boolean
  scope: string
  teamId: string
}) => {
  const client = useApiClient()
  const state = useCustomerImport({ importId, onBatchId, open, scope })
  const { abandon, api, batch, busy, error, perform } = state
  const [starting, setStarting] = useState(false)

  // Nothing advances until the address names the import this dialog holds:
  // staging one writes its id there, and that arrival reads the import back
  // once. Advancing before it would race that read for the import's claim.
  useEffect(() => {
    if (!open || !batch || busy || error || importId !== batch.id) return
    if (batch.state === 'reading') void perform(() => api.continueReading(batch.id))
    else if (batch.state === 'source') void perform(() => api.prepare(batch.id))
  }, [api, batch, busy, error, importId, open, perform])

  /** Stages a source. Nothing reaches the CRM until the person adds the people it holds. */
  const start = async (source: ImportSourceInput): Promise<boolean> => {
    if (starting || !teamId) return false
    setStarting(true)
    const next = await perform(() => api.create({ teamId, destinationConfirmed: true, source }))
    setStarting(false)
    if (next) onBatchId(next.id)
    return next !== null
  }

  /** Walks away from an import nothing was written from: its staged contents are erased. */
  const discard = () => {
    const live = batch && !['completed', 'cancelled', 'expired'].includes(batch.state) ? batch.id : null
    abandon()
    setStarting(false)
    onReset()
    if (live) void cancelAbandonedImport(client, live)
  }

  /** Saves who is added and the list they join, then begins writing. */
  const add = async (includedOrdinals: number[], listId: string | null): Promise<void> => {
    if (!batch) return
    const chosen = await perform(() => api.choose(batch.id, { includedOrdinals, listId }))
    if (chosen) await state.begin()
  }

  // A referenced import is being read back: it is not "nothing chosen yet".
  const restoring = !batch && busy && Boolean(importId)
  const phase: AddPhase = starting || restoring ? 'reading' : addContactsPhase(batch)
  return { ...state, add, discard, phase, start }
}
