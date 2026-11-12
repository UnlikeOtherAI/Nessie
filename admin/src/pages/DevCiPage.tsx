import '../components/features/dev/ci/ci.css'
import { useTranslation } from 'react-i18next'
import { useOverlayLayerCovered } from '../navigation/overlay-layer'
import { useGitHubCiConnection } from '../facades/github-ci/hooks'
import { CiConnectedPanel } from '../components/features/dev/ci/CiConnectedPanel'
import { QueryState } from '../components/shared/QueryState'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { SETUP_DOORWAY_BODY_CLASS, SETUP_DOORWAY_PAGE_CLASS, SetupDoorway } from '../components/shared/SetupDoorway'
import { Skeleton } from '../components/primitives/Skeleton'
import { Icon } from '../components/primitives/icons'

/** GitHub apps own CI. This surface never requests computer monitor reports. */
export const DevCiPage = () => {
  const { t } = useTranslation('dev')
  const { t: shell } = useTranslation('shell')
  const covered = useOverlayLayerCovered()
  const source = useGitHubCiConnection(!covered)
  const connection = source.data
  const emptyLayout = connection && connection.status !== 'ready'
  return <div className={`flex h-full min-h-0 flex-col ${emptyLayout ? SETUP_DOORWAY_PAGE_CLASS : ''}`}
    data-testid="failing-ci-page">
    <ScreenHeader title={t('dashboard.ci')} leading={<Icon name="code" />} />
    <PageBody className={emptyLayout ? SETUP_DOORWAY_BODY_CLASS : undefined}>
      {source.isLoading ? <div data-testid="github-ci-connection-loading"><Skeleton variant="detail" /></div>
        : <QueryState className="github-ci-query py-8" query={source}
        errorLabel={t('ciPage.connectionError')} loadingLabel={t('ciPage.loading')}>
        {() => connection?.status === 'ready'
          ? <CiConnectedPanel key={connection.preferenceScope} connection={connection} />
          : <SetupDoorway
            // A connection that exists and needs repair is managed, not set up.
            actionLabel={connection?.status === 'disconnected' ? undefined : t('ciPage.manageConnection')}
            home={{
              place: [shell('navigation.admin'), shell('adminNav.adminNavigation.groups.connections')],
              to: connection?.appPath ?? '/admin/apps?tier=all&filter=all',
            }}
            mark={<img alt="" aria-hidden="true" className="h-auto w-full max-w-[300px]"
              width={600} height={548} src="/illustrations/github-connect.png" />}
            testId="github-ci-connect"
            title={t('ciPage.connectTitle')}>
            {t(connection?.status === 'reconnect' ? 'ciPage.reconnect'
              : connection?.status === 'unsupported' ? 'ciPage.unsupported' : 'ciPage.connectDescription')}
          </SetupDoorway>}
      </QueryState>}
    </PageBody>
  </div>
}
