import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsSuperAdmin } from '../../../facades/auth/hooks'
import {
  useDeletePricingProfile, usePricingProfiles, useRepricePastUsage, useSyncModelServicePricing,
} from '../../../facades/usage/hooks'
import type { PricingProfile } from '../../../facades/usage/types'

export const rate = (value: number | null): string => (value == null ? '—' : `$${value}`)

type DialogState = { open: boolean; replacing: PricingProfile | null; serial: number }

export function useModelPricing() {
  const { t } = useTranslation('opsBudget')
  const isSuperAdmin = useIsSuperAdmin()
  const profiles = usePricingProfiles(isSuperAdmin)
  const sync = useSyncModelServicePricing()
  const reprice = useRepricePastUsage()
  const remove = useDeletePricingProfile()
  const [pendingDelete, setPendingDelete] = useState<PricingProfile | null>(null)
  const [dialog, setDialog] = useState<DialogState>({ open: false, replacing: null, serial: 0 })
  const openDialog = (replacing: PricingProfile | null) =>
    setDialog((current) => ({ open: true, replacing, serial: current.serial + 1 }))

  const closeDialog = () => setDialog(current => ({ ...current, open: false }))
  const askDelete = (row: PricingProfile) => { remove.reset(); setPendingDelete(row) }
  return { t, isSuperAdmin, profiles, sync, reprice, remove, pendingDelete, setPendingDelete, dialog,
    openDialog, closeDialog, askDelete }
}
