import '../components/features/dev/ci/ci.css'
import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useOverlayLayerCovered } from '../navigation/overlay-layer'
import { useGitHubCiConnection } from '../facades/github-ci/hooks'
import { CiConnectedPanel } from '../components/features/dev/ci/CiConnectedPanel'
import { EmptyState } from '../components/shared/EmptyState'
import { QueryState } from '../components/shared/QueryState'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { Skeleton } from '../components/primitives/Skeleton'
import { Icon } from '../components/primitives/icons'

/** GitHub apps own CI. This surface never requests computer monitor reports. */
export const DevCiPage = () => {
  const { t } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const covered = useOverlayLayerCovered()
  const source = useGitHubCiConnection(!covered)
  const connection = source.data
  const emptyLayout = connection && connection.status !== 'ready'
  return <div className={['flex h-full min-h-0 flex-col',
    emptyLayout ? '[&_.page-arrival]:h-full [&_.page-arrival-content]:h-full' : '',
  ].join(' ')} data-testid="failing-ci-page">
    <ScreenHeader title={t('dashboard.ci')} leading={<Icon name="code" />} />
    <PageBody className={emptyLayout ? 'h-full' : undefined}>
      {source.isLoading ? <div data-testid="github-ci-connection-loading"><Skeleton variant="detail" /></div>
        : <QueryState className="github-ci-query py-8" query={source}
        errorLabel={t('ciPage.connectionError')} loadingLabel={t('ciPage.loading')}>
        {() => connection?.status === 'ready'
          ? <CiConnectedPanel key={connection.preferenceScope} connection={connection} />
          : <div className="mx-auto my-auto w-full max-w-[608px] px-5 py-8 text-center"
            data-testid="github-ci-connect">
            <EmptyState className="w-full"
              illustration={<img alt="" aria-hidden="true" className="h-auto w-full max-w-[300px]"
                width={600} height={548} src="/illustrations/github-connect.png" />}
              title={<h2 className="text-xl font-semibold">{t('ciPage.connectTitle')}</h2>}
              action={<button className="admin-button admin-button-primary min-h-11" type="button"
                onClick={() => openRoute(connection?.appPath ?? '/admin/apps?tier=all&filter=all')}>
                {t(connection?.status === 'disconnected' ? 'ciPage.connect' : 'ciPage.manageConnection')}
              </button>}>
              {t(connection?.status === 'reconnect' ? 'ciPage.reconnect'
                : connection?.status === 'unsupported' ? 'ciPage.unsupported' : 'ciPage.connectDescription')}
            </EmptyState>
          </div>}
      </QueryState>}
    </PageBody>
  </div>
}
