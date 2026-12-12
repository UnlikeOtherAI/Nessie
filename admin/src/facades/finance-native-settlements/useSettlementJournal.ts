import { useEffect, useRef, useState } from 'react'
import { readStored, writeStored } from '../../lib/draft-storage'
import { scopedContentStorageKey, readTeamContentContext, isCurrentTeamContent,
  runInTeamContent } from '../../lib/team-content-context'
import { inspectSettlementJournal, SettlementAttemptSchema, SettlementRefusal, submitSettlementAttempt,
  recoverSettlementAttempt, type SettlementAttempt, type SettlementJournalEntry } from './attempts'
import type { FinanceNativeSettlementAdapter } from './contracts'

export const settlementJournalKey = (ledgerId: string) => scopedContentStorageKey('finance-native-settlements:' + ledgerId)
export const useSettlementJournal = (ledgerId: string, adapter: FinanceNativeSettlementAdapter,
  canUse: () => boolean, canMutate: (action: SettlementAttempt['action']) => boolean) => {
  const key = settlementJournalKey(ledgerId)
  const [entries, setEntries] = useState<SettlementJournalEntry[]>([])
  const [ready, setReady] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [absent, setAbsent] = useState<string | null>(null)
  const currentKey = useRef(key); currentKey.current = key
  const locked = useRef(false)
  const mounted = useRef(false)
  const active = useRef(canUse); active.current = canUse
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    setReady(false); setEntries([]); setProblem(null); setAbsent(null)
    if (!key) { setProblem('storage'); return }
    try {
      const raw = window.localStorage.getItem(key)
      const previous = raw === null ? [] : inspectSettlementJournal(readStored(key), ledgerId)
      setEntries(previous); setReady(true)
    } catch { setProblem('storage') }
  }, [key, ledgerId])
  const persist = (next: SettlementJournalEntry[]) => {
    try { inspectSettlementJournal(next, ledgerId) } catch { setProblem('storage'); return false }
    if (!key || !writeStored(key, next)) { setProblem('storage'); return false }
    setEntries(next); return true
  }
  const pending = entries.find(entry => entry.state === 'pending')
  const run = async (mode: 'submit' | 'recover' | 'retry', input?: SettlementAttempt) => {
    if (locked.current || !ready || !active.current() || !key) return
    // The origin-scoped Web Lock protects this account/team/ledger journal across tabs.
    // Unsupported storage/lock environments refuse effects; the server remains the authority.
    if (!navigator.locks) { setProblem('storage'); return }
    const context = readTeamContentContext()
    const currentPage = () => mounted.current && currentKey.current === key && isCurrentTeamContent(context)
    locked.current = true; setBusy(true)
    try {
      await navigator.locks.request(key, { ifAvailable: true }, async lock => {
        if (!currentPage() || !active.current()) return
        if (!lock) { setProblem('changed'); return }
        let current: SettlementJournalEntry[]
        try {
          const raw = window.localStorage.getItem(key)
          current = inspectSettlementJournal(raw === null ? [] : readStored(key), ledgerId)
        } catch { setProblem('storage'); return }
        if (JSON.stringify(current) !== JSON.stringify(entries)) {
          setEntries(current); setProblem('changed'); return
        }
        const original = current.find(entry => entry.state === 'pending')
        if ((mode === 'submit' && original) || (mode !== 'submit' && !original)) return
        const attempt = mode === 'submit' ? SettlementAttemptSchema.parse(input) : original!.attempt
        if (mode !== 'recover' && !canMutate(attempt.action)) { setProblem('unavailable'); return }
        if (mode === 'retry' && absent !== attempt.command.key) return
        setProblem(null); setAbsent(null)
        if (mode === 'submit') {
          current = [...current, { attempt, state: 'pending', receipt: null }]
          if (!persist(current)) return
        }
        try {
          const receipt = await runInTeamContent(context, () => mode === 'recover'
            ? recoverSettlementAttempt(adapter, attempt) : submitSettlementAttempt(adapter, attempt))
          if (!currentPage()) return
          if (receipt) persist(current.map(entry => entry.attempt.command.key === attempt.command.key
            ? { ...entry, state: 'committed', receipt } : entry))
          else if (active.current()) { setAbsent(attempt.command.key); setProblem('absent') }
        } catch (error) {
          if (!currentPage()) return
          if (error instanceof SettlementRefusal && mode !== 'recover') {
            persist(current.map(entry => entry.attempt.command.key === attempt.command.key
              ? { ...entry, state: 'refused', receipt: null } : entry))
            if (active.current()) setProblem(error.reason)
          } else if (active.current()) setProblem('unknown')
        }
      })
    } catch { if (currentPage()) setProblem('unknown') }
    finally { locked.current = false; if (currentPage()) setBusy(false) }
  }
  return { entries, pending, busy, problem, ready, canRetry: Boolean(pending && absent === pending.attempt.command.key
      && canMutate(pending.attempt.action)),
    submit: (attempt: SettlementAttempt) => run('submit', attempt),
    recover: () => run('recover'), retry: () => run('retry') }
}
