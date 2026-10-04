import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { BudgetDialog } from '../../components/features/usage/BudgetDialog'
import { BudgetsSection } from '../../components/features/usage/BudgetsSection'
import { LocalUsageSection } from '../../components/features/usage/LocalUsageSection'
import { OrganizationAdminGate } from '../../components/shared/OrganizationAdminGate'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { PageBody } from '../../components/shared/PageBody'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useBudgets } from '../../facades/usage/hooks'
import type { BudgetStatus } from '../../facades/usage/types'
import { useAuthSession } from '../../providers/AuthSessionProvider'

type BudgetDialogState = { budget: BudgetStatus | null; open: boolean; serial: number }

/**
 * Admin › Usage and limits (`/admin/usage`): what the organisation used, from
 * Nessie's technical records are visible only to a verified instance operator.
 * Customer managers retain the existing budget controls until the UOA credit
 * budget relay replaces them; UOA's customer charges are never inferred here.
 */
export const UsagePage = () => {
  const { t } = useTranslation('operations')
  const { me } = useAuthSession()
  // The reads below stay disabled for anyone the gate refuses.
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const isSuperAdmin = useIsSuperAdmin()
  const budgets = useBudgets(isOrganizationAdmin)
  const [dialog, setDialog] = useState<BudgetDialogState>({ budget: null, open: false, serial: 0 })
  const openDialog = (budget: BudgetStatus | null) =>
    setDialog((current) => ({ budget, open: true, serial: current.serial + 1 }))

  const actions: PageHeaderAction[] = isOrganizationAdmin
    ? [{
      icon: 'plus',
      id: 'new-budget',
      label: 'New budget',
      onSelect: () => openDialog(null),
      primary: true,
      priority: 100,
    }]
    : []

  return (
    <section className="flex h-full min-h-0 flex-col">
      {/* The header is always rendered: a refusal is a state of this screen,
          not a screen of its own, so Back never disappears with it. */}
      <ScreenHeader actions={actions} eyebrow={t('rootPages.organisation')} title={t('rootPages.usageTitle')} />
      <OrganizationAdminGate>
        <PageBody>
          {isSuperAdmin ? <LocalUsageSection enabled /> : null}
          <BudgetsSection budgets={budgets} onEdit={openDialog} />
        </PageBody>
        {me ? (
          <BudgetDialog
            budget={dialog.budget}
            onClose={() => setDialog((current) => ({ ...current, open: false }))}
            open={dialog.open}
            organizationId={me.context.organizationId}
            serial={dialog.serial}
          />
        ) : null}
      </OrganizationAdminGate>
    </section>
  )
}
