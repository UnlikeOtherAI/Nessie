import type { OrganisationCycles, OrganisationCycle } from './organisation-types'
import { downloadBillingCycleDocument } from './document-download'
import { useBillingCycleReads } from './document-reads'
import { formatCreditCount } from './credit-display'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { mergeBillingCyclePage } from '../../lib/billing-cycle-pagination'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { saveDownloadBlob } from '../../lib/uploads'

export const cycleStateLabels = {
  open_preview: 'openPreview',
  pending_reconciliation: 'pendingReconciliation',
  finalized: 'finalized',
  adjusted: 'adjusted',
  voided: 'voided',
} as const

export const useBillingCycles = () => {
  const { t, i18n } = useTranslation('billing')
  const credits = (value: string | null) => value === null ? t('cycles.pending')
    : formatCreditCount(value, i18n.resolvedLanguage ?? i18n.language)
  const utcDate = (value: string) => new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(value))
  const { token } = useAuthSession()
  const teamContext = useTeamContentContext()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const { capability, scopeKey, canRead, list, detail, billingMode, introduced, statedMode } =
    useBillingCycleReads(cursor, selectedId)
  const [pagedCycles, setPagedCycles] = useState<{ scopeKey: string; cycles: OrganisationCycles['cycles'] }>({ scopeKey: '', cycles: [] })
  const olderCycles = pagedCycles.scopeKey === scopeKey ? pagedCycles.cycles : []
  const [downloadError, setDownloadError] = useState(false)
  const [pendingDocument, setPendingDocument] = useState<string | null>(null)

  // Before the page is taken over below: a list that is still held answers in the same pass.
  useEffect(() => {
    setCursor(null)
    setPagedCycles({ scopeKey, cycles: [] })
    setSelectedId(null)
    setPendingDocument(null)
    setDownloadError(false)
  }, [scopeKey])
  useEffect(() => {
    if (!list.data || selectedId) return
    const page = list.data
    setPagedCycles((prior) => {
      const existing = prior.scopeKey === scopeKey ? prior.cycles : []
      return { scopeKey, cycles: mergeBillingCyclePage(existing, page.cycles, cursor === null) }
    })
  }, [cursor, list.data, scopeKey, selectedId])

  const download = async (document: OrganisationCycle['documents'][number]) => {
    if (!token || !selectedId || pendingDocument || !document.download_action) return
    const context = teamContext
    setPendingDocument(document.document_id)
    setDownloadError(false)
    try {
      const blob = await downloadBillingCycleDocument(selectedId, document.document_id, { token, context, billingMode })
      await saveDownloadBlob(blob, `billing-${detail.data?.period.month ?? 'cycle'}-${document.kind}.${document.format}`, context)
    } catch {
      if (!context.signal.aborted) setDownloadError(true)
    } finally {
      if (!context.signal.aborted) setPendingDocument(null)
    }
  }

  const cycle = selectedId ? detail.data : null
  return { t, credits, utcDate, selectedId, setSelectedId, setCursor, capability, canRead, list, detail, billingMode,
    introduced, statedMode, olderCycles, downloadError, pendingDocument, download, cycle }
}
