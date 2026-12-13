import { useState } from 'react'

import { useTranslation } from 'react-i18next'
import { AppsCatalogue } from '../components/features/apps/AppsCatalogue'
import { CustomAppDialog } from '../components/features/apps/CustomAppDialog'
import { IntegrationsShelf } from '../components/features/apps/IntegrationsShelf'
import { appDetailHref } from '../components/features/apps/app-card-presentation'
import { PageBody } from '../components/shared/PageBody'
import { CatalogueSearchInput } from '../components/shared/catalogue/CatalogueSearchInput'
import { TabBar } from '../components/primitives/TabBar'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTabParam } from '../navigation/useTabParam'
import { appText } from '../i18n/apps'

const APP_TIERS = ['integrations', 'all'] as const

/**
 * Apps, in two tiers (docs/plans/2026-09-26-admin-ux-overhaul.md §6.3):
 * Integrations — the services corporate teams connect, one card each — and All apps, the whole catalogue behind search with its
 * Installed filter and "Add a custom app". The tier is `?tier=`; All apps keeps
 * its own `?filter=`, which a tier change clears.
 */
export const AppsPage = () => {
  const { t } = useTranslation('apps')
  const navigate = useOpenRoute()
  const tierItems = [
    { label: t('page.integrations'), value: 'integrations' },
    { label: t('page.allApps'), value: 'all' },
  ] as const
  const [tier, selectTier] = useTabParam('tier', APP_TIERS, 'integrations', { clears: ['filter'] })
  const [query, setQuery] = useState('')
  const [customAppDialogOpen, setCustomAppDialogOpen] = useState(false)
  const openCustomAppDialog = () => setCustomAppDialogOpen(true)

  // Adding an app by address belongs to the tier that lists every app.
  const actions: PageHeaderAction[] = tier === 'all'
    ? [{
      icon: 'plus',
      id: 'apps-add-custom',
      label: appText('catalogue.addCustom'),
      onSelect: openCustomAppDialog,
      primary: true,
      priority: 0,
    }]
    : []

  return (
    <div className="flex h-full flex-col">
      <ScreenHeader actions={actions} title={appText('catalogue.title')} />
      <PageBody className="apps-catalogue">
        <div className="apps-catalogue-controls" data-testid="apps-toolbar">
          <CatalogueSearchInput
            ariaLabel={appText('catalogue.search')}
            clearLabel={appText('catalogue.clearSearch')}
            onChange={setQuery}
            placeholder={appText('catalogue.searchPlaceholder')}
            testIdPrefix={tier === 'all' ? 'apps' : 'integrations-more-apps'}
            value={query}
          />
          <TabBar ariaLabel={appText('catalogue.title')} fullWidth items={tierItems} onChange={selectTier} value={tier} />
        </div>
        {tier === 'all'
          ? <AppsCatalogue onAddCustomApp={openCustomAppDialog} query={query} />
          : <IntegrationsShelf onBrowseAll={() => selectTier('all')} query={query} />}
      </PageBody>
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
