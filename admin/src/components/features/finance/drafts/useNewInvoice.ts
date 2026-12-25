import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceClientRef } from '@nessie/schemas'
import { writeStored } from '../../../../lib/draft-storage'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useActiveFinanceEntity, withFinanceEntityParam } from '../../../../facades/finance-entities/active-entity'
import { emptyBuffer, draftPath } from '../../../../facades/finance-drafts/model'
import type { useFinanceDraftCapabilities } from '../../../../facades/finance-drafts/reads'
import { financeDraftStorageKey } from '../../../../facades/finance-drafts/useDraftEditor'
import { useFinanceNativeIntegration } from '../native-summary/integration'

const addDaysIso = (isoDate: string, days: number): string =>
  new Date(Date.parse(isoDate + 'T00:00:00.000Z') + days * 86_400_000).toISOString().slice(0, 10)

export function useNewInvoice(
  capabilities: ReturnType<typeof useFinanceDraftCapabilities>, client?: FinanceClientRef | null,
) {
  const { t } = useTranslation('finance')
  const { activeEntity, activeEntityId, isLoading: entityLoading, entitySelectionInvalid } = useActiveFinanceEntity()
  const integration = useFinanceNativeIntegration()
  const [storageFailed, setStorageFailed] = useState(false)
  const open = useOpenRoute()
  const startingRef = useRef(false)
  const activeEntityIdRef = useRef(activeEntityId)
  const entitySelectionInvalidRef = useRef(entitySelectionInvalid)
  activeEntityIdRef.current = activeEntityId
  entitySelectionInvalidRef.current = entitySelectionInvalid

  const finalize = (
    entityId: string | null,
    defaults: { currency?: string | null; defaultDueDays?: number | null; defaultTerms?: string | null },
  ) => {
    if (entitySelectionInvalidRef.current || activeEntityIdRef.current !== entityId) return
    const id = crypto.randomUUID()
    const key = financeDraftStorageKey(id, entityId)
    const initial = emptyBuffer(id, true)
    initial.clientIntent = client ?? null
    const today = new Date().toISOString().slice(0, 10)
    const edits: Record<string, string> = {}
    if (defaults.currency) edits.currency = defaults.currency
    if (defaults.defaultDueDays !== undefined && defaults.defaultDueDays !== null) {
      edits.issueDate = today
      edits.dueDate = addDaysIso(today, defaults.defaultDueDays)
    }
    if (defaults.defaultTerms?.trim()) edits.terms = defaults.defaultTerms.trim()
    if (Object.keys(edits).length > 0) initial.edits = edits
    if (!key || !writeStored(key, initial)) { setStorageFailed(true); return }
    setStorageFailed(false)
    void open(withFinanceEntityParam(draftPath(id), entityId))
  }

  const start = () => {
    if (startingRef.current || entityLoading || entitySelectionInvalid
      || !capabilities.canUse() || !capabilities.data?.actions.create) return
    const entityId = activeEntityId
    const entityCurrency = activeEntity?.currency ?? null
    const gateway = integration.issuer?.gateway
    if (!gateway) {
      finalize(entityId, { currency: entityCurrency })
      return
    }
    startingRef.current = true
    void (async () => {
      let currency = entityCurrency
      let defaultDueDays: number | null = null
      let defaultTerms: string | null = null
      try {
        const ctx = await gateway.context()
        if (ctx.ledgerId) {
          const issuerState = await gateway.issuer(ctx.ledgerId)
          if (issuerState) {
            currency = issuerState.configuration.defaultCurrencyCode ?? currency
            defaultDueDays = issuerState.appearance?.defaultDueDays ?? null
            defaultTerms = issuerState.appearance?.defaultTerms ?? null
          }
        }
      } catch {
        // Proceed with entity defaults if issuer defaults cannot be read right now.
      } finally {
        startingRef.current = false
      }
      finalize(entityId, { currency, defaultDueDays, defaultTerms })
    })()
  }

  const action = capabilities.data?.actions.create && capabilities.canUse() && !entityLoading && !entitySelectionInvalid
    ? { id: 'new-finance-draft', icon: 'plus' as const,
        label: t('headerActions.newInvoice'), priority: 100, primary: true, onSelect: start }
    : null
  return { action, storageFailed }
}
