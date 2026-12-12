import { z } from 'zod'
import { canonicalExecutorJson } from '@nessie/schemas'
import { writeStored } from '../../lib/draft-storage'
import { NativeActionAttemptSchema, type NativeActionAttempt } from './contracts'

const JournalSchema = z.object({ version: z.literal(1), active: NativeActionAttemptSchema.nullable(),
  history: z.array(NativeActionAttemptSchema).max(100) }).strict()
export const readNativeActionJournal = (key: string) => {
  const raw = window.localStorage.getItem(key)
  return raw === null ? { version: 1 as const, active: null, history: [] } : JournalSchema.parse(JSON.parse(raw))
}
/** The operation journal is separate from the editable form. Form autosave cannot erase an attempt.
 * Every cooperating tab serializes this journal through the browser's named storage lock.
 * Browsers without that primitive refuse effects instead of weakening the write-before-effect fence. */
export const writeNativeActionJournal = async (key: string, attempt: NativeActionAttempt,
  retire = false): Promise<void> => {
  if (!navigator.locks) throw new Error('FINANCE_NATIVE_ACTION_STORAGE')
  await navigator.locks.request(key, { mode: 'exclusive' }, () => {
    attempt = NativeActionAttemptSchema.parse(attempt)
    const journal = readNativeActionJournal(key)
    if (journal.history.some(row => row.reviewed.command.key === attempt.reviewed.command.key))
      throw new Error('FINANCE_NATIVE_ACTION_RETIRED_ATTEMPT')
    const old = journal.active
    if (old && canonicalExecutorJson(old.reviewed) !== canonicalExecutorJson(attempt.reviewed))
      throw new Error('FINANCE_NATIVE_ACTION_COMPETING_ATTEMPT')
    if (old?.receipt && canonicalExecutorJson(old.receipt) !== canonicalExecutorJson(attempt.receipt))
      throw new Error('FINANCE_NATIVE_ACTION_RECEIPT_MISMATCH')
    if (retire && (!old?.receipt || journal.history.length >= 100))
      throw new Error('FINANCE_NATIVE_ACTION_STORAGE')
    const next = retire ? { ...journal, active: null, history: [...journal.history, attempt] }
      : { ...journal, active: attempt }
    if (!writeStored(key, JournalSchema.parse(next))) throw new Error('FINANCE_NATIVE_ACTION_STORAGE')
  })
}

/** A definite server refusal can release this exact, uncommitted review for editing. */
export const releaseNativeActionJournal = async (key: string, attempt: NativeActionAttempt): Promise<void> => {
  if (!navigator.locks) throw new Error('FINANCE_NATIVE_ACTION_STORAGE')
  await navigator.locks.request(key, { mode: 'exclusive' }, () => {
    const journal = readNativeActionJournal(key)
    if (!journal.active || journal.active.receipt
      || canonicalExecutorJson(journal.active.reviewed) !== canonicalExecutorJson(attempt.reviewed))
      throw new Error('FINANCE_NATIVE_ACTION_COMPETING_ATTEMPT')
    if (!writeStored(key, JournalSchema.parse({ ...journal, active: null })))
      throw new Error('FINANCE_NATIVE_ACTION_STORAGE')
  })
}
