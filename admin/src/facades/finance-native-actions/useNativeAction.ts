import { useEffect, useRef, useState } from 'react'
import type { FinanceNativeReceipt } from '@nessie/schemas'
import { readNativeActionJournal, writeNativeActionJournal } from './journal'
import { useDraft, draftKey } from '../../hooks/useDraft'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import { isCurrentTeamContent, readTeamContentContext, runInTeamContent } from '../../lib/team-content-context'
import { NativeActionContextSchema, NativeActionReviewSchema, parseNativeRecovery,
  type FinanceNativeActionGateway, type NativeActionKind, type NativeActionReview,
  type NativeActionAttempt } from './contracts'
import { actionName, buildNativeActionCommand, emptyNativeActionBuffer, nativeContextMatches,
  receiptMatches, reviveNativeActionBuffer } from './model'

export const nativeActionStorageKey = (kind: NativeActionKind, ledgerId: string, targetId: string) =>
  draftKey('finance-native-' + kind, ledgerId + ':' + targetId)
export const nativeActionJournalKey = (kind: NativeActionKind, ledgerId: string, targetId: string) =>
  draftKey('finance-native-operation', kind + ':' + ledgerId + ':' + targetId)
export type NativeActionState = 'idle' | 'invalid' | 'unavailable' | 'reviewing' | 'reviewed' | 'refused'
  | 'pending' | 'retry' | 'committed' | 'storage' | 'mismatch' | 'failed'

export const useNativeAction = (kind: NativeActionKind, ledgerId: string, targetId: string,
  gateway: FinanceNativeActionGateway | undefined, open: boolean) => {
  const admission = useFinancePageAdmission()
  const key = nativeActionStorageKey(kind, ledgerId, targetId)
  const journalKey = nativeActionJournalKey(kind, ledgerId, targetId)
  const revive = (value: unknown) => reviveNativeActionBuffer(value, kind, ledgerId, targetId)
  const [journal] = useState(() => {
    try {
      if (!journalKey) return null
      const stored = readNativeActionJournal(journalKey)
      const valid = revive({ ...emptyNativeActionBuffer(kind, ledgerId, targetId),
        attempt: stored.active, history: stored.history })
      return valid ? stored : null
    } catch { return null }
  })
  const [corrupt] = useState(() => {
    if (!key || !journal) return true
    try { const value = window.localStorage.getItem(key); return value !== null && !revive(JSON.parse(value)) }
    catch { return true }
  })
  const draft = useDraft(key, { initial: emptyNativeActionBuffer(kind, ledgerId, targetId),
    isEmpty: value => !value.attempt && !value.history.length && !value.lines.length
      && !Object.keys(value.fields).length,
    revive: value => {
      const restored = revive(value)
      return restored ? { ...restored, attempt: journal?.active ?? null } : null
    } })
  const { setDraft } = draft
  useEffect(() => {
    if (journal?.active) setDraft(current => ({ ...current, attempt: journal.active }))
  }, [setDraft, journal])
  const source = useFinancePageRead(['native-action', kind, ledgerId, targetId], async () => {
    if (!gateway || !admission.organizationId || !admission.teamId) throw new Error('FINANCE_NATIVE_ACTION_UNAVAILABLE')
    const context = NativeActionContextSchema.parse(await gateway.load(kind, ledgerId, targetId))
    if (!nativeContextMatches(context, kind, ledgerId, targetId, admission.organizationId, admission.teamId))
      throw new Error('FINANCE_NATIVE_ACTION_MISMATCH')
    return context
  }, Boolean(gateway && open))
  const [review, setReview] = useState<NativeActionReview | null>(null)
  const [state, setState] = useState<NativeActionState>('idle')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const mounted = useRef(false)
  const live = useRef({ identity: admission.identity, enabled: admission.enabled, covered: admission.covered,
    open, gateway })
  live.current = { identity: admission.identity, enabled: admission.enabled, covered: admission.covered, open, gateway }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { setReview(null) }, [source.data])
  const guardFor = () => {
    const identity = admission.identity; const content = readTeamContentContext(); const startedAt = Date.now()
    return { content, current: () => mounted.current && live.current.identity === identity && live.current.enabled
      && !live.current.covered && live.current.open && live.current.gateway === gateway
      && document.visibilityState !== 'hidden' && isCurrentTeamContent(content) && Date.now() - startedAt < 30_000 }
  }
  const update = (change: Parameters<typeof draft.setDraft>[0]) => {
    if (corrupt || !source.canUse() || !open) return
    draft.setDraft(change); setReview(null); setState('idle')
  }
  const prepare = async () => {
    if (lock.current || corrupt || !gateway || !source.canUse() || !source.data || draft.readDraft().attempt) return
    const guard = guardFor()
    lock.current = true; setBusy(true); setReview(null)
    try {
      const buffer = draft.readDraft()
      let input
      try { input = buildNativeActionCommand(source.data, buffer, crypto.randomUUID()) }
      catch { setState('invalid'); return }
      try { await draft.flush({ requireLocal: true }) } catch { setState('storage'); return }
      if (!guard.current() || !source.canUse()) return
      setState('reviewing')
      const result = NativeActionReviewSchema.parse(await runInTeamContent(guard.content, () => gateway.review(input)))
      if (!guard.current() || !source.canUse()) return
      const current = draft.readDraft()
      if (JSON.stringify([current.fields, current.lines]) !== JSON.stringify([buffer.fields, buffer.lines])) return
      if (result.kind !== input.kind || JSON.stringify(result.command) !== JSON.stringify(input.command)) {
        setState('mismatch'); return
      }
      if (result.kind === 'invoice' && source.data.kind === 'invoice'
        && JSON.stringify(result.preparation.draft) !== JSON.stringify(source.data.draft.content)) {
        setState('mismatch'); return
      }
      if (result.kind === 'credit' && source.data.kind === 'credit'
        && (JSON.stringify(result.originalReview.originalInvoice.content)
          !== JSON.stringify(source.data.original.content)
          || result.originalReview.originalInvoice.number !== source.data.original.number)) {
        setState('mismatch'); return
      }
      setReview(result); setState('reviewed')
    } catch { if (guard.current()) setState('failed') }
    finally { lock.current = false; if (mounted.current) setBusy(false) }
  }
  const settle = async (attempt: NativeActionAttempt, receipt: FinanceNativeReceipt, current: () => boolean) => {
    if (!receiptMatches(attempt.reviewed, receipt)) throw new Error('FINANCE_NATIVE_ACTION_MISMATCH')
    const buffer = draft.readDraft()
    if (buffer.attempt?.reviewed.command.key !== attempt.reviewed.command.key) throw new Error('FINANCE_NATIVE_ACTION_MISMATCH')
    // Receipt recovery updates only this attempt. Newer edits are never replaced with submitted fields.
    const settled = { ...buffer.attempt, receipt }
    if (!journalKey) throw new Error('FINANCE_NATIVE_ACTION_STORAGE')
    await writeNativeActionJournal(journalKey, settled)
    if (!current()) return
    draft.setDraft({ ...draft.readDraft(), attempt: settled })
    await draft.flush({ requireLocal: true })
    if (current()) setState('committed')
  }
  const perform = async (mode: 'submit' | 'check' | 'retry') => {
    if (lock.current || corrupt || !gateway) return
    const guard = guardFor()
    if (!guard.current()) return
    lock.current = true; setBusy(true)
    try {
      const attempt = draft.readDraft().attempt
      // Current service reviews are source/preparation only. No new operation is dispatched.
      if (!attempt) { setState('unavailable'); return }
      try {
        if (!journalKey) throw new Error('FINANCE_NATIVE_ACTION_STORAGE')
        await writeNativeActionJournal(journalKey, attempt)
      } catch {
        if (journalKey) {
          try {
            const other = readNativeActionJournal(journalKey).active
            if (other) draft.setDraft(current => ({ ...current, attempt: other }))
          } catch { /* An unreadable journal must remain blocked. */ }
        }
        setState('storage'); return
      }
      // Verify the whole exact original attempt in durable storage before recovery and every effect dispatch.
      try { await draft.flush({ requireLocal: true }) } catch { setState('storage'); return }
      if (!guard.current()) return
      const original = attempt
      setState('pending')
      const recovered = parseNativeRecovery(await runInTeamContent(guard.content, () => gateway.recover({
        ledgerId: original.reviewed.command.ledgerId, key: original.reviewed.command.key,
        action: actionName(original.reviewed.kind),
      })))
      if (!guard.current()) return
      if (recovered.receipt) { await settle(original, recovered.receipt, guard.current); return }
      // Missing readback does not erase an accepted receipt or establish a failed financial operation.
      if (original.receipt) { setState('mismatch'); return }
      if (mode === 'check') { setState('retry'); return }
      // A null receipt is not proof of non-commit. These source reviews cannot admit an exact retry either.
      setState('unavailable')
    } catch { if (guard.current()) setState('pending') }
    finally { lock.current = false; if (mounted.current) setBusy(false) }
  }
  const nextCredit = async () => {
    if (kind !== 'credit' || busy || !source.canUse()) return
    const buffer = draft.readDraft()
    if (!buffer.attempt?.receipt || buffer.history.length >= 100) return
    try {
      if (!journalKey) throw new Error('FINANCE_NATIVE_ACTION_STORAGE')
      await writeNativeActionJournal(journalKey, buffer.attempt, true)
      draft.setDraft({ ...draft.readDraft(), attempt: null, history: [...buffer.history, buffer.attempt] })
      await draft.flush({ requireLocal: true }); setReview(null); setState('idle'); source.refetch() }
    catch { setState('storage') }
  }
  return { admission, source, draft, review, state, busy, corrupt, update, prepare, nextCredit,
    canSubmit: false as const,
    check: () => perform('check'), retry: () => perform('retry'), submit: () => perform('submit') }
}
