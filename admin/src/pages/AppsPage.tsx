import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AppsCatalogue } from '../components/features/apps/AppsCatalogue'
import { CustomAppDialog } from '../components/features/apps/CustomAppDialog'
import { IntegrationsShelf } from '../components/features/apps/IntegrationsShelf'
import { appDetailHref } from '../components/features/apps/app-card-presentation'
import { TabBar } from '../components/primitives/TabBar'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useTabParam } from '../navigation/useTabParam'

const APP_TIERS = ['integrations', 'all'] as const

const TIER_ITEMS = [
  { label: 'Integrations', value: 'integrations' },
  { label: 'All apps', value: 'all' },
] as const

/**
 * Apps, in two tiers (docs/plans/2026-09-26-admin-ux-overhaul.md §6.3):
 * Integrations — the services corporate teams connect, one card each, grouped
 * by purpose — and All apps, the whole catalogue behind search with its
 * Installed filter and "Add a custom app". The tier is `?tier=`; All apps keeps
 * its own `?filter=`, which a tier change clears.
 */
export const AppsPage = () => {
  const navigate = useNavigate()
  const [tier, selectTier] = useTabParam('tier', APP_TIERS, 'integrations', { clears: ['filter'] })
  const [customAppDialogOpen, setCustomAppDialogOpen] = useState(false)
  const openCustomAppDialog = () => setCustomAppDialogOpen(true)

  // Adding an app by address belongs to the tier that lists every app.
  const actions: PageHeaderAction[] = tier === 'all'
    ? [{
      icon: faPlus,
      id: 'apps-add-custom',
      label: 'Add a custom app',
      onSelect: openCustomAppDialog,
      primary: true,
      priority: 0,
    }]
    : []

  return (
    <div className="flex h-full flex-col">
      <ScreenHeader
        actions={actions}
        eyebrow="Agents"
        tabs={<TabBar ariaLabel="Apps" items={TIER_ITEMS} onChange={selectTier} value={tier} />}
        title="Apps"
      />
      {tier === 'all'
        ? <AppsCatalogue onAddCustomApp={openCustomAppDialog} />
        : <IntegrationsShelf onBrowseAll={() => selectTier('all')} />}
      <CustomAppDialog
        onAdded={(app) => {
          void navigate(`${appDetailHref(app)}?connect=true`)
        }}
        onClose={() => setCustomAppDialogOpen(false)}
        open={customAppDialogOpen}
      />
    </div>
  )
}
