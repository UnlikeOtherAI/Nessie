import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { SettingsLinkRow } from '../../components/shared/SettingsRows'
import { useRedirect } from '../../navigation/redirect'

export const CommsCrmSettingsPage = () => {
  const { t } = useTranslation('shell')
  const redirect = useRedirect()
  const [params] = useSearchParams()
  const providerBookmark = params.has('provider')
  useEffect(() => {
    if (providerBookmark) redirect('/admin/apps/deep-crm')
  }, [providerBookmark, redirect])
  if (providerBookmark) return null
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('adminNav.adminNavigation.items.customerRecords')} />
    <PageBody>
      <SettingsLinkRow title={t('adminNav.adminNavigation.items.clientSalesLifecycle')} to="/comms/sales-lifecycle" />
      <SettingsLinkRow title={t('adminNav.adminNavigation.items.deepCrmConnection')} to="/admin/apps/deep-crm" />
    </PageBody>
  </div>
}
