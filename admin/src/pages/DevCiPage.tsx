import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useOverlayLayerCovered } from '../navigation/overlay-layer'
import { useGitHubCiConnection } from '../facades/github-ci/hooks'
import { CiConnectedPanel } from '../components/features/dev/ci/CiConnectedPanel'
import { EmptyState } from '../components/shared/EmptyState'
import { QueryState } from '../components/shared/QueryState'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { Icon } from '../components/primitives/icons'

/** GitHub apps own CI. This surface never requests computer monitor reports. */
export const DevCiPage = () => {
  const { t } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const covered = useOverlayLayerCovered()
  const source = useGitHubCiConnection(!covered)
  const connection = source.data
  return <div className="flex h-full min-h-0 flex-col" data-testid="failing-ci-page">
    <ScreenHeader title={t('dashboard.ci')} leading={<Icon name="code" />}
      backLabel={t('dashboard.back')} onBack={() => openRoute('/dev')} />
    <PageBody>
      <QueryState query={source} errorLabel={t('ciPage.connectionError')} loadingLabel={t('ciPage.loading')}>
        {() => connection?.status === 'ready'
          ? <CiConnectedPanel key={connection.preferenceScope} connection={connection} />
          : <div className="mx-auto flex min-h-[60dvh] w-full max-w-[608px] items-center px-5 py-8 text-center">
            <EmptyState className="w-full"
              illustration={<img alt="" aria-hidden="true" className="h-auto w-full max-w-[300px]"
                width={600} height={548} src="/illustrations/github-connect.png" />}
              title={<h2 className="text-xl font-semibold">{t('ciPage.connectTitle')}</h2>}
              action={<button className="admin-button admin-button-primary min-h-11" type="button"
                onClick={() => openRoute(connection?.appPath ?? '/admin/apps?query=GitHub')}>
                {t(connection?.status === 'disconnected' ? 'ciPage.connect' : 'ciPage.manageConnection')}
              </button>}>
              {t(connection?.status === 'reconnect' ? 'ciPage.reconnect'
                : connection?.status === 'unsupported' ? 'ciPage.unsupported' : 'ciPage.connectDescription')}
            </EmptyState>
          </div>}
      </QueryState>
    </PageBody>
  </div>
}
