import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceClientRef } from '@nessie/schemas'
import type { useFinanceDraftCapabilities } from '../../../../facades/finance-drafts/reads'
import { draftFilterPath } from '../../../../facades/finance-drafts/model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceDraftState } from './FinanceDraftState'
/** Retained documents remain reachable when the current CRM projection cannot be read. */
export const ClientDraftDoorway = ({ reference, capabilities }: {
  reference?: FinanceClientRef; capabilities: ReturnType<typeof useFinanceDraftCapabilities>
}) => {
  const { t } = useTranslation('finance'); const open = useOpenRoute()
  const [failed, setFailed] = useState(false)
  const navigate = async () => {
    if (!capabilities.canUse()) return
    try { await open(reference ? draftFilterPath(reference) : '/finance/live/drafts') }
    catch { setFailed(true) }
  }
  if (!capabilities.data || !capabilities.canUse()) return null
  return <div className="grid min-w-0 gap-3 [overflow-wrap:anywhere]">
    <button className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start" type="button"
      onClick={() => { void navigate() }}>{t(reference ? 'drafts.clientDrafts' : 'drafts.allDrafts')}</button>
    {failed ? <FinanceDraftState state="unavailable" /> : null}
  </div>
}
