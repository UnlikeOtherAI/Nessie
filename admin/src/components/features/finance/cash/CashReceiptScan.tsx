import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FinanceReceiptScanSchema } from '@nessie/schemas/finance-cash'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { receiptOriginal } from '../../../../facades/finance-cash/commands'
import type { CashValues } from '../../../../facades/finance-cash/form'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { readTeamContentContext } from '../../../../lib/team-content-context'

export function CashReceiptScan({ file, scope, path = '/api/v1/finance/cash/receipts/scan', canUse, onRead, onBusy }: {
  scope: { organizationId?: string | null; teamId?: string | null }; path?: string; onBusy?: (busy: boolean) => void
  file: File; canUse: () => boolean; onRead: (values: CashValues) => void
}) {
  const { t } = useTranslation('finance')
  const api = useApiClient()
  const latest = useRef({ file, canUse, onRead, onBusy })
  latest.current = { file, canUse, onRead, onBusy }
  const active = useRef<AbortController | null>(null)
  const [status, setStatus] = useState<'idle' | 'reading' | 'review' | 'manual' | 'receiptCredits'>('idle')
  useEffect(() => {
    setStatus('idle')
    return () => {
      if (!active.current) return
      active.current.abort()
      active.current = null
      latest.current.onBusy?.(false)
    }
  }, [file, scope.organizationId, scope.teamId, path])
  const scan = async () => {
    if (active.current || !canUse()) return
    const job = new AbortController()
    active.current = job
    const signal = AbortSignal.any([job.signal, readTeamContentContext().signal])
    onBusy?.(true)
    setStatus('reading')
    try {
      const source = await receiptOriginal(file)
      signal.throwIfAborted()
      if (latest.current.file !== file || !latest.current.canUse()) throw new Error('unavailable')
      const result = await api.post(path, source, undefined, FinanceReceiptScanSchema, { signal })
      signal.throwIfAborted()
      // The scan response has its own server-side delivery check. A long model call can outlive
      // the list read that opened this draft. Keep its result only for the same file and team.
      if (latest.current.file !== file || result.organizationId !== scope.organizationId ||
        result.teamId !== scope.teamId)
        throw new Error('unavailable')
      const facts = result.facts
      if (!facts || !(facts.supplier || facts.date || facts.money)) { setStatus('manual'); return }
      latest.current.onRead({ merchant: facts.supplier ?? '', date: facts.date ?? '',
        description: facts.supplier ?? '', currency: facts.money?.currency ?? '', amount: facts.money?.amount ?? '',
        vatAmount: facts.vatAmount ?? '' })
      setStatus('review')
    } catch (error) {
      if (active.current === job) setStatus(cashErrorKey(error) === 'receiptCredits' ? 'receiptCredits' : 'manual')
    } finally {
      if (active.current === job) {
        latest.current.onBusy?.(false)
        active.current = null
      }
    }
  }
  return <div className="grid justify-items-start gap-2">
    {status === 'idle' ? <p className="text-sm">{t('cash.scanConsent')}</p> : null}
    {status !== 'idle' ? <p role="status">{status === 'receiptCredits' ? t('cash.receiptCredits')
      : t('cash.scanState.' + status)}</p> : null}
    {status !== 'review' && <button type="button" className="admin-button admin-button-secondary min-h-11"
      disabled={status === 'reading' || !canUse()} onClick={() => { void scan() }}>{t('cash.scanDetails')}</button>}
  </div>
}
