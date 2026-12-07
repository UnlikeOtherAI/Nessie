import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceClientRef } from '@nessie/schemas'
import { writeStored } from '../../../../lib/draft-storage'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { emptyBuffer, draftPath } from '../../../../facades/finance-drafts/model'
import type { useFinanceDraftCapabilities } from '../../../../facades/finance-drafts/reads'
import { financeDraftStorageKey } from '../../../../facades/finance-drafts/useDraftEditor'

export function useNewInvoice(
  capabilities: ReturnType<typeof useFinanceDraftCapabilities>, client?: FinanceClientRef | null,
) {
  const { t } = useTranslation('finance')
  const [storageFailed, setStorageFailed] = useState(false)
  const open = useOpenRoute()
  const start = () => {
    if (!capabilities.canUse() || !capabilities.data?.actions.create) return
    const id = crypto.randomUUID()
    const key = financeDraftStorageKey(id)
    const initial = emptyBuffer(id, true)
    initial.clientIntent = client ?? null
    if (!key || !writeStored(key, initial)) { setStorageFailed(true); return }
    setStorageFailed(false)
    void open(draftPath(id))
  }
  const action = capabilities.data?.actions.create && capabilities.canUse()
    ? { id: 'new-finance-draft', label: t('headerActions.newInvoice'), priority: 100, primary: true, onSelect: start }
    : null
  return { action, storageFailed }
}
